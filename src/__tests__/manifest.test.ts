import { afterEach, describe, expect, it } from 'vitest';
import { FightAI } from '../fight/ai';
import { getAssistSpec } from '../fight/assistData';
import { createEmptyRawInput } from '../fight/motionParser';
import { FightSimulator, stepFightWorld } from '../fight/simulation';
import type { AssistSpec, RawInputFrame } from '../fight/types';
import type {
  AssistManifest,
  FighterBehaviorHook,
  FighterManifest,
  FighterVisualManifest,
  StageManifest,
} from '../packs/manifestTypes';
import { packRegistry } from '../packs/registry';
import { stageRenderer2D } from '../render/StageRenderer2D';
import { PAL } from './helpers/arena';

function emptyInput(): RawInputFrame {
  return createEmptyRawInput();
}

function stepFrames(
  sim: FightSimulator,
  n: number,
  p1Fn?: (t: number) => RawInputFrame,
  p2Fn?: (t: number) => RawInputFrame
): { sawAudio: Set<string>; maxShake: number; maxWaves: number; sawBolt: boolean; sawCin: boolean } {
  const sawAudio = new Set<string>();
  let maxShake = 0;
  let maxWaves = 0;
  let sawBolt = false;
  let sawCin = false;
  for (let t = 0; t < n; t++) {
    stepFightWorld(sim.world, sim.parsers, [
      p1Fn ? p1Fn(t) : emptyInput(),
      p2Fn ? p2Fn(t) : emptyInput(),
    ]);
    for (const a of sim.world.audioEvents) sawAudio.add(a.type);
    if (sim.world.camera.shakeAmp > maxShake) maxShake = sim.world.camera.shakeAmp;
    const kw = sim.world.projectiles.filter((p) => p.kind === 'a_wave').length;
    if (kw > maxWaves) maxWaves = kw;
    if (sim.world.projectiles.some((p) => p.kind === 'b_bolt')) sawBolt = true;
    if (sim.world.superCinematic.active && sim.world.superCinematic.characterId === 'test_dsl_a') {
      sawCin = true;
    }
  }
  return { sawAudio, maxShake, maxWaves, sawBolt, sawCin };
}

function skipIntroToFight(sim: FightSimulator): void {
  stepFrames(sim, 95);
  expect(sim.world.roundPhase).toBe('FIGHT');
}

function qcfSequence(t: number, btn: 'LP' | 'MP' | 'HP' | 'LK' | 'MK' | 'HK', exSecondBtn?: 'MP' | 'MK'): RawInputFrame {
  const inp = emptyInput();
  if (t === 0) inp.absDir = 2;
  else if (t === 1) inp.absDir = 3;
  else if (t === 2) {
    inp.absDir = 6;
    inp.pressed[btn] = true;
    inp.held[btn] = true;
    if (exSecondBtn) {
      inp.pressed[exSecondBtn] = true;
      inp.held[exSecondBtn] = true;
    }
  }
  return inp;
}

function qcbKickSequence(t: number, btn: 'LK' | 'MK' | 'HK', isEX = false): RawInputFrame {
  const inp = emptyInput();
  if (t === 0) inp.absDir = 2;
  else if (t === 1) inp.absDir = 1;
  else if (t === 2) {
    inp.absDir = 4;
    inp.pressed[btn] = true;
    inp.held[btn] = true;
    if (isEX) {
      const other = btn === 'HK' ? 'MK' : 'HK';
      inp.pressed[other] = true;
      inp.held[other] = true;
    }
  }
  return inp;
}

function superSequence(t: number): RawInputFrame {
  const inp = emptyInput();
  if (t === 0) inp.absDir = 2;
  else if (t === 1) inp.absDir = 3;
  else if (t === 2) inp.absDir = 6;
  else if (t === 3) inp.absDir = 2;
  else if (t === 4) inp.absDir = 3;
  else if (t === 5) {
    inp.absDir = 6;
    inp.pressed.HP = true;
    inp.held.HP = true;
  }
  return inp;
}

function makeTestContent() {
  const manifestA: FighterManifest = {
    packSchemaVersion: 1,
    id: 'test_dsl_a',
    packId: 'test-pack',
    name: '測試甲',
    enName: 'A',
    archetype: 'shoto',
    bio: {
      role: '全能波動測試型',
      vsTaunt: '「準備就緒！」',
      winQuotes: { default: '「宣告式 DSL 測試通過！」' },
    },
    stats: {
      hp: 1000,
      guardMax: 800,
      meterMult: 1.04,
    },
    scaling: {
      dmgMult: 1.0,
      guardMult: 1.0,
      reachMult: 1.0,
    },
    moves: {
      M6: {
        name: '測試彈',
        kind: 'P',
        startup: 10,
        active: 4,
        recovery: 22,
        projectileDsl: {
          spawnTick: 8,
          exSpawnTicks: [8, 12],
          kind: 'a_wave',
          tags: ['pellet'],
          cap: 1,
          offsetX: 38,
          offsetY: 46,
          variants: {
            L: { vx: 5.5, width: 26, height: 26, durability: 1, lifeTicks: 100, damage: 55 },
            M: { vx: 6.8, width: 28, height: 28, durability: 1, lifeTicks: 100, damage: 65 },
            H: { vx: 8.2, width: 30, height: 30, durability: 1, lifeTicks: 100, damage: 75 },
            EX: { vx: 9.5, width: 36, height: 36, durability: 2, lifeTicks: 110, damage: 95 },
          },
        },
      },
      M8: {
        name: '裝甲突進',
        kind: 'R',
        startup: 9,
        active: 8,
        recovery: 16,
        onTickFx: [{ tick: 4, sfx: 'dash', shake: 5 }],
        exOverride: {
          armorHits: 1,
          armorWindow: [1, 10],
          onHit: 'wallBounce',
        },
      },
      M10: {
        name: '測試電影超必殺',
        kind: 'S',
        startup: 8,
        active: 14,
        recovery: 24,
        reach: 96,
        hits: [20],
        hitTicks: [8],
        damage: 20,
      },
    },
    superSpec: {
      mode: 'cinematic',
      durationTicks: 120,
      cinematicScript: {
        duration: 120,
        openerDamage: 20,
        beats: [
          { tick: 30, damage: 60, strength: 'superMid' },
          { tick: 70, damage: 80, strength: 'superMid' },
          { tick: 110, damage: 110, strength: 'superFinal', isFinal: true },
        ],
      },
    },
  };

  const visualsA: FighterVisualManifest = {
    id: 'test_dsl_a',
    targetHeight: 170,
    theme: {
      accent: '#22d3ee',
      bg1: '#0e7490',
      bg2: '#082f49',
      glow: 'rgba(34, 211, 238, 0.5)',
    },
    sheets: [],
    frameMap: { IDLE: [] },
  };

  const manifestB: FighterManifest = {
    packSchemaVersion: 1,
    id: 'test_dsl_b',
    packId: 'test-pack',
    name: '測試乙',
    enName: 'B',
    archetype: 'rushdown',
    stats: {
      hp: 940,
      guardMax: 740,
      meterMult: 1.08,
    },
    moves: {
      M10: {
        name: '電光連彈',
        kind: 'S',
        startup: 8,
        active: 16,
        recovery: 22,
        reach: 80,
        hits: [40],
        hitTicks: [8],
        damage: 40,
      },
    },
    superSpec: {
      mode: 'action',
      onStageSpawns: [
        { tick: 10, kind: 'b_bolt', vx: 8.5, width: 32, height: 32, damage: 80, lifeTicks: 90, sfx: 'dash' },
      ],
    },
  };

  const behaviorB: FighterBehaviorHook = {
    onRoundStart: (ctx) => {
      ctx.fighter.customVars[0] += 1;
      ctx.fighter.customVars[3] = Math.floor(ctx.nextRng() * 1000);
    },
    onMoveStart: (ctx) => {
      ctx.fighter.customVars[1] += 1;
    },
    onHitConfirm: (ctx) => {
      ctx.fighter.customVars[2] += 1;
    },
  };

  const rooftopStage: StageManifest = {
    packSchemaVersion: 1,
    id: 'test_rooftop_dojo',
    packId: 'test-pack',
    name: '屋頂道場',
    badge: 'ROOFTOP DOJO',
    desc: '宣告式場地測試舞台',
    source: {
      url: './stage_bg.png',
      sw: 1344,
      sh: 756,
      mode: 'opaque',
    },
    topFill: '#0f172a',
    visualConfig: {
      horizonY: 204,
      groundY: 314,
      floorTopY: 244,
      reflectionAlpha: 0.14,
    },
    metrics: {
      groundY: 314,
      horizonY: 204,
      floorTopY: 244,
      reflectionAlpha: 0.14,
      shadowScaleX: 1,
      shadowScaleY: 0.3,
    },
    lighting: {
      shadowRgb: '15, 23, 42',
    },
  };

  const droneSpec: AssistSpec = {
    ...getAssistSpec(PAL),
    id: 'test_robo_drone',
    name: '偵察無人機',
    crossoverTitle: 'DRONE BARRAGE!!',
  };

  const droneManifest: AssistManifest = {
    packSchemaVersion: 1,
    id: 'test_robo_drone',
    packId: 'test-pack',
    spec: droneSpec,
    visuals: {
      sheetUrl: './sheet.png',
      targetHeight: 140,
    },
  };

  return { manifestA, visualsA, manifestB, behaviorB, rooftopStage, droneManifest };
}

// Counted up front: the creator may have their own packs switched on.
const baseline = {
  fighters: packRegistry.getFighterOrder().length,
  stages: packRegistry.getStageOrder().length,
  assists: packRegistry.getAssistOrder().length,
};

describe('content described in JSON', () => {
  afterEach(() => {
    packRegistry.unregisterFighter('test_dsl_a');
    packRegistry.unregisterFighter('test_dsl_b');
    packRegistry.unregisterStage('test_rooftop_dojo');
    packRegistry.unregisterAssist('test_robo_drone');
  });

  it('becomes playable fighters, stages and partners, and unloads without a trace', () => {
    const { manifestA, visualsA, manifestB, behaviorB, rooftopStage, droneManifest } = makeTestContent();

    packRegistry.compileAndRegisterFighter(manifestA, visualsA);
    packRegistry.compileAndRegisterFighter(manifestB, undefined, behaviorB);
    packRegistry.compileAndRegisterStage(rooftopStage);
    packRegistry.compileAndRegisterAssist(droneManifest);

    // Visual & stage manifest queries
    expect(stageRenderer2D.getConfig('test_rooftop_dojo').groundY).toBe(314);
    expect(packRegistry.buildThemeCssString()).toContain('.theme-test_dsl_a');
    expect(packRegistry.getFighterOrder()).toHaveLength(baseline.fighters + 2);
    expect(packRegistry.getStageOrder()).toHaveLength(baseline.stages + 1);
    expect(packRegistry.getAssistOrder()).toHaveLength(baseline.assists + 1);

    // 1. M6 projectileDsl (L variant + cap: 1 + damage) and EX variant
    const simProj = new FightSimulator(
      {
        mode: 'training',
        roundsToWin: 2,
        roundSeconds: 99,
        infiniteTime: true,
        cpuDifficulty: 'normal',
        p1Char: 'test_dsl_a',
        p2Char: 'test_dsl_b',
        p1Assist: 'test_robo_drone',
        p2Assist: 'test_robo_drone',
        stageId: 'test_rooftop_dojo',
        comebackMeterAid: false,
      },
      12345
    );
    skipIntroToFight(simProj);
    const p2StartHp = simProj.world.fighters[1].hp;
    const lpRes = stepFrames(simProj, 50, (t) => (t < 3 ? qcfSequence(t, 'LP') : emptyInput()));
    expect(lpRes.maxWaves).toBe(1);
    expect(simProj.world.fighters[1].hp).toBeLessThan(p2StartHp);

    // Re-fire EX M6 far apart: verify EX variant spawns & respects cap: 1
    simProj.world.fighters[0].x = 120;
    simProj.world.fighters[0].xFx = 120 * 256;
    simProj.world.fighters[1].x = 640;
    simProj.world.fighters[1].xFx = 640 * 256;
    simProj.world.fighters[0].meter = 3000;
    simProj.world.projectiles = [];
    let sawExProj = false;
    let exMaxCount = 0;
    for (let t = 0; t < 25; t++) {
      stepFightWorld(simProj.world, simProj.parsers, [
        t < 3 ? qcfSequence(t, 'LP', 'MP') : emptyInput(),
        emptyInput(),
      ]);
      const waves = simProj.world.projectiles.filter((p) => p.kind === 'a_wave');
      if (waves.length > exMaxCount) exMaxCount = waves.length;
      if (waves.some((p) => p.isEX && p.damage === 95)) sawExProj = true;
    }
    expect(sawExProj).toBe(true);
    expect(exMaxCount).toBe(1);

    // 2. M8 onTickFx (sfx/shake) & EX armorWindow [1, 10]
    const simM8 = new FightSimulator(
      {
        mode: '2p_local',
        roundsToWin: 2,
        roundSeconds: 99,
        infiniteTime: false,
        cpuDifficulty: 'normal',
        p1Char: 'test_dsl_a',
        p2Char: 'test_dsl_b',
        stageId: 'test_rooftop_dojo',
        comebackMeterAid: false,
      },
      12345
    );
    skipIntroToFight(simM8);
    simM8.world.fighters[0].meter = 3000;
    let sawArmorInsideWindow = false;
    let armorAfterWindow = -1;
    let sawDashFx = false;
    let maxShakeM8 = 0;
    for (let t = 0; t < 24; t++) {
      stepFightWorld(simM8.world, simM8.parsers, [
        t < 3 ? qcbKickSequence(t, 'HK', true) : emptyInput(),
        emptyInput(),
      ]);
      const f0 = simM8.world.fighters[0];
      if (f0.moveTick >= 1 && f0.moveTick <= 10 && f0.superArmorHits === 1) {
        sawArmorInsideWindow = true;
      }
      if (f0.moveTick === 11) {
        armorAfterWindow = f0.superArmorHits;
      }
      if (simM8.world.audioEvents.some((a) => a.type === 'dash')) sawDashFx = true;
      if (simM8.world.camera.shakeAmp > maxShakeM8) maxShakeM8 = simM8.world.camera.shakeAmp;
    }
    expect(sawDashFx).toBe(true);
    expect(maxShakeM8).toBeGreaterThanOrEqual(4);
    expect(sawArmorInsideWindow).toBe(true);
    expect(armorAfterWindow).toBe(0);

    // 3. Hit-Confirm Cinematic M10: Lv1 < Lv2 < Lv3 damage + 560px whiff = 0 dmg
    const runCinSuper = (meter: number, distPx: number): { dmg: number; sawCin: boolean } => {
      const s = new FightSimulator(
        {
          mode: '2p_local',
          roundsToWin: 2,
          roundSeconds: 99,
          infiniteTime: true,
          cpuDifficulty: 'normal',
          p1Char: 'test_dsl_a',
          p2Char: 'test_dsl_b',
          stageId: 'test_rooftop_dojo',
          comebackMeterAid: false,
        },
        777
      );
      skipIntroToFight(s);
      s.world.fighters[0].x = 200;
      s.world.fighters[0].xFx = 200 * 256;
      s.world.fighters[1].x = 200 + distPx;
      s.world.fighters[1].xFx = (200 + distPx) * 256;
      s.world.fighters[0].meter = meter;
      const beforeHp = s.world.fighters[1].hp;
      const r = stepFrames(s, 200, (t) => (t < 6 ? superSequence(t) : emptyInput()));
      return { dmg: beforeHp - s.world.fighters[1].hp, sawCin: r.sawCin };
    };
    const cinLv1 = runCinSuper(1000, 90);
    const cinLv2 = runCinSuper(2000, 90);
    const cinLv3 = runCinSuper(3000, 90);
    const cinWhiff = runCinSuper(2000, 560);
    expect(cinLv1.sawCin).toBe(true);
    expect(cinLv2.sawCin).toBe(true);
    expect(cinLv3.sawCin).toBe(true);
    expect(cinLv1.dmg).toBeGreaterThan(0);
    expect(cinLv2.dmg).toBeGreaterThan(cinLv1.dmg);
    expect(cinLv3.dmg).toBeGreaterThan(cinLv2.dmg);
    expect(cinWhiff.sawCin).toBe(false);
    expect(cinWhiff.dmg).toBe(0);

    // 4. Action M10 onStageSpawns + deterministic FighterBehaviorHook customVars
    const runBehaviorTest = (seed: number) => {
      const s = new FightSimulator(
        {
          mode: '2p_local',
          roundsToWin: 2,
          roundSeconds: 99,
          infiniteTime: true,
          cpuDifficulty: 'normal',
          p1Char: 'test_dsl_b',
          p2Char: 'test_dsl_a',
          stageId: 'test_rooftop_dojo',
          comebackMeterAid: false,
        },
        seed
      );
      skipIntroToFight(s);
      s.world.fighters[0].meter = 2000;
      const res = stepFrames(s, 95, (t) => (t < 6 ? superSequence(t) : emptyInput()));
      return { sawBolt: res.sawBolt, vars: Array.from(s.world.fighters[0].customVars) };
    };
    const vRun1 = runBehaviorTest(2026);
    const vRun2 = runBehaviorTest(2026);
    expect(vRun1.sawBolt).toBe(true);
    expect(vRun1.vars[0]).toBe(1); // onRoundStart fired once
    expect(vRun1.vars[1]).toBeGreaterThanOrEqual(1); // onMoveStart fired
    expect(vRun1.vars[2]).toBeGreaterThanOrEqual(1); // onHitConfirm fired
    expect(vRun1.vars).toEqual(vRun2.vars); // deterministic RNG + customVars!

    // 5. 600-tick FightAI vs FightAI on custom stage with custom assists
    const fuzzSim = new FightSimulator(
      {
        mode: '1p_cpu',
        roundsToWin: 2,
        roundSeconds: 99,
        infiniteTime: false,
        cpuDifficulty: 'hard',
        p1Char: 'test_dsl_a',
        p2Char: 'test_dsl_b',
        p1Assist: 'test_robo_drone',
        p2Assist: 'test_robo_drone',
        stageId: 'test_rooftop_dojo',
        comebackMeterAid: true,
      },
      999
    );
    const ai1 = new FightAI(0, 'hard', 11);
    const ai2 = new FightAI(1, 'hard', 22);
    for (let t = 0; t < 600; t++) {
      stepFightWorld(fuzzSim.world, fuzzSim.parsers, [ai1.decide(fuzzSim.world), ai2.decide(fuzzSim.world)]);
    }

    // 6. Clean teardown restores exact baseline counts
    expect(packRegistry.unregisterFighter('test_dsl_a')).toBe(true);
    expect(packRegistry.unregisterFighter('test_dsl_b')).toBe(true);
    expect(packRegistry.unregisterStage('test_rooftop_dojo')).toBe(true);
    expect(packRegistry.unregisterAssist('test_robo_drone')).toBe(true);
    expect(packRegistry.getFighterOrder()).toHaveLength(baseline.fighters);
    expect(packRegistry.getStageOrder()).toHaveLength(baseline.stages);
    expect(packRegistry.getAssistOrder()).toHaveLength(baseline.assists);
    expect(packRegistry.buildThemeCssString()).not.toContain('.theme-test_dsl_a');
  });
});
