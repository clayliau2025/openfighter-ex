import { describe, expect, it } from 'vitest';
import { FightAI } from '../fight/ai';
import { getCharacterSpec } from '../fight/frameData';
import { createEmptyRawInput } from '../fight/motionParser';
import { FightSimulator } from '../fight/simulation';
import {
  MAX_METER,
  MAX_PLAYER_SEPARATION,
  STAGE_WIDTH,
  type AssistId,
  type Btn,
  type CharacterId,
  type Dir,
  type FightRules,
  type FightWorld,
  type FighterRuntime,
  type RawInputFrame,
} from '../fight/types';
import { ASSISTS, CINEMATIC, FIGHTERS, MEDIC, PAL, makeRules as baseRules } from './helpers/arena';

type FighterState = FighterRuntime['state'];

const ALL_CHARS: CharacterId[] = [...FIGHTERS, CINEMATIC];

const INVOLUNTARY_LOCK_STATES = new Set<FighterState>([
  'HITSTUN',
  'GUARD_STUN',
  'GUARD_CRUSH',
  'LAUNCHED',
  'KNOCKDOWN_FALL',
  'KNOCKDOWN_LIE',
  'WAKEUP',
  'KO_FALL',
  'THROW_TECH',
]);

const NEUTRAL_IDLE_STATES = new Set<FighterState>([
  'IDLE',
  'CROUCH',
  'WALK_FWD',
  'WALK_BACK',
  'GUARD_STAND',
  'GUARD_CROUCH',
  'INTRO_POSE',
  'WIN_POSE',
]);

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeInput(
  absDir: Dir = 5,
  pressed: Partial<Record<Btn, boolean>> = {},
  held: Partial<Record<Btn, boolean>> = {},
  macroThrow = false,
  macroAssist = false
): RawInputFrame {
  const f = createEmptyRawInput();
  f.absDir = absDir;
  for (const k of Object.keys(pressed) as Btn[]) {
    if (pressed[k]) {
      f.pressed[k] = true;
      f.held[k] = true;
    }
  }
  for (const k of Object.keys(held) as Btn[]) {
    if (held[k]) f.held[k] = true;
  }
  f.macroThrow = macroThrow;
  f.macroAssist = macroAssist;
  return f;
}

const makeRules = (overrides: Partial<FightRules> = {}): FightRules => baseRules({ cpuDifficulty: 'hard', ...overrides });

interface FuzzQueue {
  steps: RawInputFrame[];
}

function enqueueMotionFuzz(q: FuzzQueue, facing: 1 | -1, rand: () => number): void {
  const fwd: Dir = facing === 1 ? 6 : 4;
  const back: Dir = facing === 1 ? 4 : 6;
  const df: Dir = facing === 1 ? 3 : 1;
  const db: Dir = facing === 1 ? 1 : 3;
  const r = rand();

  if (r < 0.25) {
    // 236 + P or K (M6 / M13, including LP/MP/HP/HK)
    const pRoll = rand();
    const btn: Btn = pRoll < 0.22 ? 'LP' : pRoll < 0.44 ? 'MP' : pRoll < 0.68 ? 'HP' : 'HK';
    const ex = rand() < 0.22;
    const held: Partial<Record<Btn, boolean>> = ex
      ? btn === 'HK'
        ? { LK: true, HK: true }
        : { LP: true, HP: true }
      : { [btn]: true };
    q.steps.push(makeInput(2), makeInput(df), makeInput(fwd, held));
  } else if (r < 0.48) {
    // 214 + P or K (M9 / M8)
    const btn: Btn = rand() < 0.3 ? 'LP' : rand() < 0.65 ? 'HP' : 'HK';
    const ex = rand() < 0.22;
    const held: Partial<Record<Btn, boolean>> = ex
      ? btn === 'HK'
        ? { LK: true, HK: true }
        : { LP: true, HP: true }
      : { [btn]: true };
    q.steps.push(makeInput(2), makeInput(db), makeInput(back, held));
  } else if (r < 0.65) {
    // 623 + P (DP)
    q.steps.push(makeInput(fwd), makeInput(2), makeInput(df, { HP: true }));
  } else if (r < 0.8) {
    // 236236 + P (Super M10)
    q.steps.push(
      makeInput(2),
      makeInput(df),
      makeInput(fwd),
      makeInput(2),
      makeInput(df),
      makeInput(fwd, { HP: true })
    );
  } else if (r < 0.92) {
    // 6 + MP / 6 + HP / 6 + MK / 6 + HK command normals
    const cr = rand();
    const cmdBtn: Btn = cr < 0.25 ? 'MP' : cr < 0.5 ? 'HP' : cr < 0.75 ? 'MK' : 'HK';
    q.steps.push(makeInput(fwd, { [cmdBtn]: true }));
  } else {
    // Simultaneous Throw / Command Throw / Counter Stance
    const s = rand();
    if (s < 0.34) q.steps.push(makeInput(5, { LP: true, LK: true }));
    else if (s < 0.67) q.steps.push(makeInput(5, { HP: true, HK: true }));
    else q.steps.push(makeInput(5, { MP: true, MK: true }));
  }
}

const ALL_DIRS: Dir[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const ALL_BTNS: Btn[] = ['LP', 'MP', 'HP', 'LK', 'MK', 'HK'];

function nextMonkeyInput(q: FuzzQueue, facing: 1 | -1, rand: () => number, heavyProjBias = false): RawInputFrame {
  if (q.steps.length > 0) {
    return q.steps.shift()!;
  }
  const r = rand();
  if (r < (heavyProjBias ? 0.55 : 0.3)) {
    enqueueMotionFuzz(q, facing, rand);
    return q.steps.shift()!;
  }
  if (rand() < 0.14) {
    // Brief neutral frame so fighters are not artificially held in frame-1 jump/attack loops forever
    return makeInput(5);
  }
  const dir = ALL_DIRS[Math.floor(rand() * ALL_DIRS.length)];
  const pressed: Partial<Record<Btn, boolean>> = {};
  if (rand() < 0.55) {
    const b1 = ALL_BTNS[Math.floor(rand() * ALL_BTNS.length)];
    pressed[b1] = true;
    if (rand() < 0.15) {
      const b2 = ALL_BTNS[Math.floor(rand() * ALL_BTNS.length)];
      pressed[b2] = true;
    }
  }
  return makeInput(dir, pressed, {}, rand() < 0.05, rand() < 0.05);
}

interface StallMonitor {
  prevPhase: FightWorld['roundPhase'];
  phaseRealTicks: number;
  prevTimer: number;
  timerStallTicks: number;
  lockedTicks: [number, number];
  sameNonNeutralKey: [string | null, string | null];
  sameStateTicks: [number, number];
  maxPhaseTicks: Record<string, number>;
  maxLockedTicks: number;
  maxSameStateTicks: number;
}

function createStallMonitor(world: FightWorld): StallMonitor {
  return {
    prevPhase: world.roundPhase,
    phaseRealTicks: 0,
    prevTimer: world.roundTimerTicks,
    timerStallTicks: 0,
    lockedTicks: [0, 0],
    sameNonNeutralKey: [null, null],
    sameStateTicks: [0, 0],
    maxPhaseTicks: {},
    maxLockedTicks: 0,
    maxSameStateTicks: 0,
  };
}

function assertWorldInvariants(world: FightWorld, mon: StallMonitor, checkTimerStall = true): void {
  // 1. Finite numeric checks
  expect(Number.isFinite(world.camera.x)).toBe(true);
  expect(Number.isFinite(world.camera.y)).toBe(true);
  expect(Number.isFinite(world.worldTick)).toBe(true);
  expect(Number.isFinite(world.realTick)).toBe(true);

  const [p1, p2] = world.fighters;
  for (let idx = 0; idx < 2; idx++) {
    const f = world.fighters[idx];
    expect(Number.isFinite(f.x)).toBe(true);
    expect(Number.isFinite(f.y)).toBe(true);
    expect(Number.isFinite(f.xFx)).toBe(true);
    expect(Number.isFinite(f.yFx)).toBe(true);
    expect(Number.isFinite(f.vxFx)).toBe(true);
    expect(Number.isFinite(f.vyFx)).toBe(true);
    expect(Number.isFinite(f.hp)).toBe(true);
    expect(Number.isFinite(f.guard)).toBe(true);
    expect(Number.isFinite(f.meter)).toBe(true);
    expect(Number.isFinite(f.stateTick)).toBe(true);
    expect(Number.isFinite(f.moveTick)).toBe(true);
    expect(Number.isFinite(f.hitstopTicks)).toBe(true);

    // Spatial & stat bounds
    expect(f.x).toBeGreaterThanOrEqual(0);
    expect(f.x).toBeLessThanOrEqual(STAGE_WIDTH);
    expect(f.y).toBeGreaterThanOrEqual(0);
    const spec = getCharacterSpec(f.characterId);
    expect(f.hp).toBeGreaterThanOrEqual(0);
    expect(f.hp).toBeLessThanOrEqual(f.maxHp);
    expect(f.guard).toBeGreaterThanOrEqual(0);
    expect(f.guard).toBeLessThanOrEqual(spec.guardMax);
    expect(f.meter).toBeGreaterThanOrEqual(0);
    expect(f.meter).toBeLessThanOrEqual(MAX_METER);

    // 1. Involuntary stun/combo/knockdown lockup detection (> 600 ticks = FAIL)
    if (world.roundPhase === 'FIGHT' && INVOLUNTARY_LOCK_STATES.has(f.state)) {
      mon.lockedTicks[idx]++;
      if (mon.lockedTicks[idx] > mon.maxLockedTicks) {
        mon.maxLockedTicks = mon.lockedTicks[idx];
      }
      expect(
        mon.lockedTicks[idx],
        `stun-lock char=${f.characterId} state=${f.state} move=${f.currentMoveId} realTick=${world.realTick}`
      ).toBeLessThanOrEqual(600);
    } else {
      mon.lockedTicks[idx] = 0;
    }

    // 2. Same non-neutral (state, move) freeze/clash-deadlock detection (> 600 ticks = FAIL)
    if (world.roundPhase === 'FIGHT' && !NEUTRAL_IDLE_STATES.has(f.state)) {
      const key = `${f.state}:${f.currentMoveId ?? ''}`;
      if (mon.sameNonNeutralKey[idx] === key) {
        mon.sameStateTicks[idx]++;
        if (mon.sameStateTicks[idx] > mon.maxSameStateTicks) {
          mon.maxSameStateTicks = mon.sameStateTicks[idx];
        }
        expect(
          mon.sameStateTicks[idx],
          `stuck-state char=${f.characterId} key=${key} stateTick=${f.stateTick} moveTick=${f.moveTick} hs=${f.hitstopTicks} realTick=${world.realTick}`
        ).toBeLessThanOrEqual(600);
      } else {
        mon.sameNonNeutralKey[idx] = key;
        mon.sameStateTicks[idx] = 1;
      }
    } else {
      mon.sameNonNeutralKey[idx] = null;
      mon.sameStateTicks[idx] = 0;
    }
  }
  expect(Math.abs(p1.x - p2.x)).toBeLessThanOrEqual(MAX_PLAYER_SEPARATION + 1);

  for (const p of world.projectiles) {
    expect(Number.isFinite(p.x)).toBe(true);
    expect(Number.isFinite(p.y)).toBe(true);
    expect(Number.isFinite(p.xFx)).toBe(true);
    expect(Number.isFinite(p.yFx)).toBe(true);
    expect(Number.isFinite(p.vxFx)).toBe(true);
    expect(Number.isFinite(p.vyFx)).toBe(true);
    expect(Number.isFinite(p.lifeTicks)).toBe(true);
    expect(Number.isFinite(p.durability)).toBe(true);
  }

  for (const as of world.assists) {
    expect(Number.isFinite(as.x)).toBe(true);
    expect(Number.isFinite(as.y)).toBe(true);
    expect(Number.isFinite(as.xFx)).toBe(true);
    expect(Number.isFinite(as.yFx)).toBe(true);
    expect(Number.isFinite(as.cooldownRemaining)).toBe(true);
    expect(Number.isFinite(as.phaseTick)).toBe(true);
    expect(as.x).toBeGreaterThanOrEqual(0);
    expect(as.x).toBeLessThanOrEqual(STAGE_WIDTH);
    expect(as.y).toBeGreaterThanOrEqual(0);
    expect(as.cooldownRemaining).toBeGreaterThanOrEqual(0);
  }

  // 2. Bounded collection hard caps
  expect(world.projectiles.length).toBeLessThanOrEqual(24);
  expect(world.slowZones.length).toBeLessThanOrEqual(6);
  expect(world.pushbackJobs.length).toBeLessThanOrEqual(8);
  expect(world.vfxEvents.length).toBeLessThanOrEqual(64);
  expect(world.audioEvents.length).toBeLessThanOrEqual(32);
  if (world.trainingInputHistory) {
    expect(world.trainingInputHistory.length).toBeLessThanOrEqual(14);
  }

  // 3. Round phase dwell caps in realTicks
  if (world.roundPhase === mon.prevPhase) {
    mon.phaseRealTicks++;
  } else {
    mon.prevPhase = world.roundPhase;
    mon.phaseRealTicks = 1;
  }
  mon.maxPhaseTicks[world.roundPhase] = Math.max(
    mon.maxPhaseTicks[world.roundPhase] ?? 0,
    mon.phaseRealTicks
  );

  if (world.roundPhase === 'INTRO') expect(mon.phaseRealTicks).toBeLessThanOrEqual(120);
  if (world.roundPhase === 'SUPER_FLASH') expect(mon.phaseRealTicks).toBeLessThanOrEqual(36);
  if (world.roundPhase === 'KO_SLOWMO') expect(mon.phaseRealTicks).toBeLessThanOrEqual(120);
  if (world.roundPhase === 'ROUND_END') expect(mon.phaseRealTicks).toBeLessThanOrEqual(120);

  if (checkTimerStall && world.roundPhase === 'FIGHT' && !world.rules.infiniteTime && !world.superCinematic.active) {
    if (world.roundTimerTicks === mon.prevTimer) {
      mon.timerStallTicks++;
      expect(mon.timerStallTicks).toBeLessThanOrEqual(180);
    } else {
      mon.timerStallTicks = 0;
      mon.prevTimer = world.roundTimerTicks;
    }
  } else {
    mon.timerStallTicks = 0;
    mon.prevTimer = world.roundTimerTicks;
  }
}

function hashWorld(world: FightWorld): number {
  let h = 2166136261 >>> 0;
  const mix = (v: number) => {
    h ^= v | 0;
    h = Math.imul(h, 16777619) >>> 0;
  };
  const mixStr = (s: string | null) => {
    if (!s) {
      mix(0);
      return;
    }
    for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i));
  };

  mix(world.worldTick);
  mix(world.realTick);
  mix(world.roundTimerTicks);
  mixStr(world.roundPhase);
  mix(world.roundWins[0]);
  mix(world.roundWins[1]);
  for (const f of world.fighters) {
    mix(f.xFx);
    mix(f.yFx);
    mix(f.vxFx);
    mix(f.vyFx);
    mix(f.hp);
    mix(f.guard);
    mix(f.meter);
    mixStr(f.state);
    mix(f.stateTick);
    mix(f.moveTick);
    mixStr(f.currentMoveId);
    mix(f.zoneBuffTicks);
  }
  mix(world.projectiles.length);
  for (const p of world.projectiles) {
    mix(p.id);
    mix(p.xFx);
    mix(p.yFx);
    mix(p.lifeTicks);
    mix(p.durability);
    mixStr(p.kind);
  }
  mix(world.slowZones.length);
  for (const as of world.assists) {
    mixStr(as.assistId);
    mixStr(as.phase);
    mix(as.phaseTick);
    mix(as.activeMoveIdx);
    mix(as.cooldownRemaining);
    mix(as.xFx);
    mix(as.yFx);
  }
  return h >>> 0;
}

describe('random input stress', () => {
  it('survives 60,000+ ticks of random input within bounds, fast, and without leaking memory', { timeout: 90000 }, () => {
    const rand = makeRng(0x56324d4b);
    const stepTimesMs: number[] = [];
    const heapSamples: { tick: number; mb: number }[] = [];
    const procMem = (globalThis as { process?: { memoryUsage: () => { heapUsed: number } } }).process;
    const hasGc = typeof (globalThis as { gc?: () => void }).gc === 'function';
    const forceGc = () => {
      const gcFn = (globalThis as { gc?: () => void }).gc;
      if (gcFn) {
        gcFn();
        gcFn();
      }
    };

    let globalTick = 0;
    const maybeSampleHeap = () => {
      if (globalTick >= 5000 && globalTick % 2500 === 0 && procMem) {
        if (hasGc) forceGc();
        const mb = procMem.memoryUsage().heapUsed / (1024 * 1024);
        heapSamples.push({ tick: globalTick, mb });
      }
    };

    // Phase 1: 32,000 ticks of random input, 8 pairings covering the whole test cast
    const pairs = Array.from({ length: 8 }, (_, i) => [ALL_CHARS[i % ALL_CHARS.length], ALL_CHARS[(i * 3 + 1) % ALL_CHARS.length]]);

    for (const [p1Char, p2Char] of pairs) {
      const sim = new FightSimulator(
        makeRules({ mode: 'training', p1Char, p2Char, infiniteTime: true }),
        Math.floor(rand() * 0x7fffffff)
      );
      const mon = createStallMonitor(sim.world);
      const q0: FuzzQueue = { steps: [] };
      const q1: FuzzQueue = { steps: [] };

      for (let t = 0; t < 4000; t++) {
        const in0 = nextMonkeyInput(q0, sim.world.fighters[0].facing, rand);
        const in1 = nextMonkeyInput(q1, sim.world.fighters[1].facing, rand);
        const t0 = performance.now();
        sim.step([in0, in1]);
        stepTimesMs.push(performance.now() - t0);
        assertWorldInvariants(sim.world, mon, false);
        globalTick++;
        maybeSampleHeap();
      }
    }

    // Phase 2: 18,000 ticks with unlimited meter and projectile-heavy input
    for (let block = 0; block < 18; block++) {
      const p1Char = ALL_CHARS[block % ALL_CHARS.length];
      const p2Char = ALL_CHARS[(block + 1) % ALL_CHARS.length];
      const sim = new FightSimulator(
        makeRules({ mode: 'training', p1Char, p2Char, infiniteTime: true }),
        0x102030 + block
      );
      sim.setTrainingConfig({ autoHeal: true, infiniteMeter: true });
      const mon = createStallMonitor(sim.world);
      const q0: FuzzQueue = { steps: [] };
      const q1: FuzzQueue = { steps: [] };

      for (let t = 0; t < 1000; t++) {
        if (t === 500) sim.resetTrainingPositions();
        const in0 = nextMonkeyInput(q0, sim.world.fighters[0].facing, rand, true);
        const in1 = nextMonkeyInput(q1, sim.world.fighters[1].facing, rand, true);
        const t0 = performance.now();
        sim.step([in0, in1]);
        stepTimesMs.push(performance.now() - t0);
        assertWorldInvariants(sim.world, mon, false);
        globalTick++;
        maybeSampleHeap();
      }
    }

    // Phase 3: 15,000+ ticks of complete best-of-three matches, including boss rules and partners
    let m3Ticks = 0;
    let matchIdx = 0;
    while (m3Ticks < 15000) {
      const p1Char = ALL_CHARS[matchIdx % ALL_CHARS.length];
      const p2Char = matchIdx % 3 === 0 ? 'test_boss' : ALL_CHARS[(matchIdx * 5 + 1) % ALL_CHARS.length];
      const seed = (0x771100 + matchIdx) >>> 0;
      const sim = new FightSimulator(
        makeRules({
          mode: '1p_cpu',
          p1Char,
          p2Char,
          roundsToWin: 2,
          cpuDifficulty: 'hard',
          isBoss: p2Char === 'test_boss',
          p1Assist: ASSISTS[matchIdx % ASSISTS.length],
          p2Assist: ASSISTS[(matchIdx + 3) % ASSISTS.length],
        }),
        seed
      );
      const ai0 = new FightAI(0, 'hard', seed ^ 0x1111);
      const ai1 = new FightAI(1, 'hard', seed ^ 0x2222);
      const mon = createStallMonitor(sim.world);
      const q0: FuzzQueue = { steps: [] };

      for (let t = 0; t < 6000 && m3Ticks < 15500; t++) {
        const in0 = rand() < 0.6 ? ai0.decide(sim.world) : nextMonkeyInput(q0, sim.world.fighters[0].facing, rand);
        const in1 = ai1.decide(sim.world);
        const t0 = performance.now();
        sim.step([in0, in1]);
        stepTimesMs.push(performance.now() - t0);
        assertWorldInvariants(sim.world, mon, true);
        globalTick++;
        m3Ticks++;
        maybeSampleHeap();
        if (sim.world.roundPhase === 'MATCH_END') break;
      }
      matchIdx++;
    }

    expect(globalTick).toBeGreaterThanOrEqual(60000);

    // Node step P99.9 < 4.0 ms
    stepTimesMs.sort((a, b) => a - b);
    const p999Idx = Math.min(stepTimesMs.length - 1, Math.floor(stepTimesMs.length * 0.999));
    const p999Ms = stepTimesMs[p999Idx];
    expect(p999Ms).toBeLessThan(4.0);

    // Post-GC Linear Regression Heap Slope (< 0.5 MB / 10k ticks & delta <= 4.0 MB when --expose-gc enabled)
    let slopePer10k = 0;
    let deltaMb = 0;
    if (hasGc && heapSamples.length >= 10) {
      const n = heapSamples.length;
      let sumX = 0;
      let sumY = 0;
      let sumXY = 0;
      let sumXX = 0;
      for (const s of heapSamples) {
        sumX += s.tick;
        sumY += s.mb;
        sumXY += s.tick * s.mb;
        sumXX += s.tick * s.tick;
      }
      const slopePerTick = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
      slopePer10k = slopePerTick * 10000;
      deltaMb = heapSamples[n - 1].mb - heapSamples[0].mb;
      expect(slopePer10k).toBeLessThan(0.5);
      expect(deltaMb).toBeLessThanOrEqual(4.0);
    }
    console.info(
      `[monkey-metrics] ticks=${globalTick} matches=${matchIdx} p999StepMs=${p999Ms.toFixed(4)} gc=${hasGc} samples=${heapSamples.length} slopeMBPer10k=${slopePer10k.toFixed(4)} deltaMB=${deltaMb.toFixed(4)}`
    );
  });

  it.each([
    [0x56324d4b, 'test_grappler', 'test_zoner', null, null],
    [0x48414f50, 'test_rushdown', 'test_trickster', PAL, MEDIC],
    [0x09090909, CINEMATIC, 'test_boss', MEDIC, PAL],
  ] as Array<[number, CharacterId, CharacterId, AssistId | null, AssistId | null]>)(
    'replays 10,000 ticks bit for bit (seed %i, %s vs %s)',
    { timeout: 30000 },
    (seed, p1Char, p2Char, p1Assist, p2Assist) => {
      const replay = (): number[] => {
        const rand = makeRng(seed);
        const rules = makeRules({ mode: '1p_cpu', p1Char, p2Char, roundsToWin: 3, isBoss: p2Char === 'test_boss', p1Assist, p2Assist });
        const sim = new FightSimulator(rules, seed);
        const ai0 = new FightAI(0, 'hard', seed ^ 0xabcdef);
        const ai1 = new FightAI(1, 'hard', seed ^ 0x123456);
        const q0: FuzzQueue = { steps: [] };
        const hashes: number[] = [];
        for (let t = 1; t <= 10000; t++) {
          const in0 = rand() < 0.5 ? ai0.decide(sim.world) : nextMonkeyInput(q0, sim.world.fighters[0].facing, rand);
          sim.step([in0, ai1.decide(sim.world)]);
          if (t % 1000 === 0) hashes.push(hashWorld(sim.world));
        }
        return hashes;
      };
      const first = replay();
      expect(new Set(first).size).toBeGreaterThan(1);
      expect(replay()).toEqual(first);
    }
  );
});
