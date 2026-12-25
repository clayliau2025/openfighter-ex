import { describe, expect, it } from 'vitest';
import { AudioEngine } from '../audio/AudioEngine';
import { DEFAULT_P1_KEYS, DEFAULT_P2_KEYS, InputManager } from '../engine/input';
import { MotionParser } from '../fight/motionParser';
import { FightSimulator } from '../fight/simulation';
import type { Btn, Dir, MoveId } from '../fight/types';
import { buildFightRulesFromSelection } from '../ui/FightingUI';
import { MEDIC, PAL, STAGE, SUPER, collect, idle, macro, makeInput, makeRules, motion, press, runUntil, startFight } from './helpers/arena';

describe('reading motions', () => {
  /** Feeds directions one per tick, then the button with the last direction. */
  function read(dirs: Dir[], btn: Btn, meter = 0): { moveId: MoveId; superLevel?: number } | null | undefined {
    const parser = new MotionParser();
    let t = 1;
    dirs.forEach((d, i) => parser.recordFrame(i === dirs.length - 1 ? press(btn, d) : makeInput(d), t++, 1, meter, true));
    return parser.consumeBestCommand(t - 1) as never;
  }

  it.each([
    ['236+P', [2, 3, 6], 'HP', 0, 'M6'],
    ['623+P', [6, 2, 3], 'LP', 0, 'M7'],
    ['41236+P', [4, 1, 2, 3, 6], 'HP', 0, 'M6'],
    ['walk, then 236+P', [6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 2, 3, 6], 'HP', 0, 'M6'],
    ['236236+P', [2, 3, 6, 2, 3, 6], 'HP', 3000, 'M10'],
    ['214214+P', [2, 1, 4, 2, 1, 4], 'HP', 3000, 'M10'],
  ] as Array<[string, Dir[], Btn, number, MoveId]>)('%s', (_n, dirs, btn, meter, move) => {
    expect(read(dirs, btn, meter)?.moveId).toBe(move);
  });

  it('uses the punch strength to choose the super level', () => {
    expect((['LP', 'MP', 'HP'] as Btn[]).map((b) => read(SUPER, b, 3000)?.superLevel)).toEqual([1, 2, 3]);
  });

  it('ignores sloppy input that only looks like a motion', () => {
    expect(read([1, 2, 5, 6], 'LP')?.moveId).not.toBe('M6');
    expect(read([2, 4, 2, 4], 'LP', 3000)?.moveId).not.toBe('M10');
  });

  it('reads LP+LK as a throw only when pressed together', () => {
    const gap = (ticks: number) => {
      const parser = new MotionParser();
      parser.recordFrame(press('LP'), 1, 1, 0, true);
      for (let t = 2; t < 1 + ticks; t++) parser.recordFrame(makeInput(), t, 1, 0, true);
      parser.recordFrame(press('LK'), 1 + ticks, 1, 0, true);
      return parser.consumeBestCommand(1 + ticks)?.moveId;
    };
    expect(gap(1)).toBe('M5');
    expect(gap(3)).not.toBe('M5');
  });
});

describe('controllers', () => {
  it('keeps roll, MAX, throw and partner on separate gamepad buttons', () => {
    const read = (InputManager.prototype as unknown as { readSlotHeld: (slot: 0 | 1) => Record<string, boolean> }).readSlotHeld;
    const held = (...idx: number[]) => {
      const none = { LP: false, MP: false, HP: false, LK: false, MK: false, HK: false, macroThrow: false, macroAssist: false, macroRoll: false, maxBurst: false };
      const out = read.call({
        settings: { p1Device: 'gamepad0', p2Device: 'cpu', p1Keys: DEFAULT_P1_KEYS, p2Keys: DEFAULT_P2_KEYS },
        keysDown: new Set<string>(),
        touchButtons: none,
        connectedGamepads: [{ axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: idx.includes(i), value: +idx.includes(i) })) }],
        setInputSource: () => {},
        hasBinding: () => false,
      }, 0);
      return ['macroRoll', 'maxBurst', 'macroThrow', 'macroAssist'].filter((k) => out[k]);
    };
    expect(held(10)).toEqual(['macroRoll']);
    expect(held(11)).toEqual(['maxBurst']);
    expect(held(4, 6)).toEqual(['macroThrow', 'macroAssist']);
  });

  it('gives the two keyboard players no shared key', () => {
    const keys = [...Object.values(DEFAULT_P1_KEYS), ...Object.values(DEFAULT_P2_KEYS)];
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('match flow and options', () => {
  it('announces the round, then plays to the needed number of wins', () => {
    const sim = new FightSimulator(makeRules(), 7);
    const intro = collect(sim, 120);
    expect(intro.audio.has('voice_round1') && intro.audio.has('voice_fight')).toBe(true);
    expect(intro.states[0].has('INTRO_POSE')).toBe(true);
    for (let round = 1; round <= 2; round++) {
      runUntil(sim, () => sim.world.roundPhase === 'FIGHT' && sim.world.roundNumber === round, `round ${round}`, 600);
      sim.world.fighters[1].hp = 1;
      motion(sim, 0, [2, 3, 6], { HP: true });
      runUntil(sim, () => sim.world.roundPhase !== 'FIGHT', 'KO', 200);
    }
    runUntil(sim, () => sim.world.roundPhase === 'MATCH_END', 'match end', 600);
  });

  it('ends the round on time and cleans up what was in the air', () => {
    const sim = startFight({}, 400);
    sim.world.fighters[1].hp -= 100;
    sim.world.roundTimerTicks = 12;
    motion(sim, 0, [2, 3, 6], { LP: true });
    runUntil(sim, () => sim.world.roundPhase !== 'FIGHT', 'time up', 60);
    runUntil(sim, () => sim.world.roundNumber === 2, 'round 2', 600);
    expect(sim.world.projectiles).toHaveLength(0);
  });

  it('applies starting meter, starting MAX and round length', () => {
    const meters = (bars: 2 | 3 | 'infinite') => new FightSimulator(makeRules({ startingSuperBars: bars }), 1).world.fighters.map((f) => f.meter);
    expect(meters(2)).toEqual([2000, 2000]);
    expect(meters(3)).toEqual([3000, 3000]);
    const inf = startFight({ startingSuperBars: 'infinite' });
    inf.world.fighters[0].meter = 0;
    inf.stepWithEmptyInputs();
    expect(inf.world.fighters[0].meter).toBe(3000);

    expect(new FightSimulator(makeRules({ startingMaxPct: 50 }), 1).world.fighters[0].maxGauge).toBe(500);
    const max = startFight({ startingMaxPct: 100 });
    max.step([macro({ maxBurst: true }), makeInput()]);
    expect(max.world.fighters[0].maxModeTicks).toBeGreaterThan(0);
  });

  it('carries every menu choice into the match', () => {
    const rules = buildFightRulesFromSelection({
      mode: '2p_local', cpuDifficulty: 'hard', roundsToWin: 3, roundSeconds: 60, infiniteTime: false, comebackMeterAid: false,
      startingSuperBars: 'infinite', startingMaxPct: 100, p1Char: 'test_shoto', p2Char: 'test_zoner', p1Assist: PAL, p2Assist: MEDIC, stageId: STAGE,
    });
    expect(rules).toMatchObject({
      roundsToWin: 3, roundSeconds: 60, startingSuperBars: 'infinite', startingMaxPct: 100, p1Char: 'test_shoto', p2Char: 'test_zoner', p1Assist: PAL, p2Assist: MEDIC, stageId: STAGE,
    });
    expect(new FightSimulator(rules, 1).world.roundTimerTicks).toBe(60 * 48);
  });

  it('training keeps an input history and resets positions, health and projectiles', () => {
    const sim = startFight({ mode: 'training' }, 300);
    motion(sim, 0, [2, 3, 6], { HP: true });
    runUntil(sim, () => sim.world.projectiles.length > 0, 'projectile', 40);
    const history = sim.world.trainingInputHistory ?? [];
    expect(history.length).toBeGreaterThan(0);
    expect(history.length).toBeLessThanOrEqual(14);
    sim.setTrainingConfig({ autoHeal: false, infiniteMeter: false });
    expect(sim.world.trainingConfig).toEqual({ autoHeal: false, infiniteMeter: false });
    sim.world.fighters[1].hp = 100;
    sim.resetTrainingPositions();
    expect(sim.world.projectiles).toHaveLength(0);
    expect(sim.world.fighters[1].hp).toBe(sim.world.fighters[1].maxHp);
    expect(sim.world.fighters.map((f) => f.x)).toEqual([360, 600]);
  });
});

describe('audio without a sound device', () => {
  it('accepts every event a busy match emits', () => {
    const audio = new AudioEngine();
    const sim = startFight({ p1Assist: PAL, startingSuperBars: 3 }, 60);
    const types = new Set<string>();
    motion(sim, 0, SUPER, { HP: true });
    for (let i = 0; i < 200; i++) {
      sim.step([i === 2 ? macro({ macroAssist: true }) : makeInput(), makeInput()]);
      for (const e of sim.world.audioEvents) types.add(e.type);
      expect(() => audio.playEvents(sim.world.audioEvents)).not.toThrow();
    }
    idle(sim, 1);
    expect(types.size).toBeGreaterThan(4);
  });
});
