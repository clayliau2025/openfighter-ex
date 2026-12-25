import { describe, expect, it } from 'vitest';
import { FightAI } from '../fight/ai';
import { getCharacterSpec, getMoveSpec } from '../fight/frameData';
import { STAGE_WIDTH, type Btn, type CharacterId } from '../fight/types';
import { CINEMATIC, FIGHTERS, QCF, SUPER, collect, idle, macro, makeInput, motion, place, press, runUntil, startFight } from './helpers/arena';

const NORMALS = ['5LP', '5MP', '5HP', '5LK', '5MK', '5HK', '2LP', '2MP', '2HP', '2LK', '2MK', '2HK', 'jLP', 'jMP', 'jHP', 'jLK', 'jMK', 'jHK'] as const;

describe('fighter data', () => {
  it.each(FIGHTERS)('%s has a complete, usable move set', (id) => {
    const spec = getCharacterSpec(id);
    expect(spec.hp).toBeGreaterThanOrEqual(850);
    expect(spec.guardMax).toBeGreaterThanOrEqual(650);
    for (const n of NORMALS) {
      const m = getMoveSpec(id, n);
      expect(m.damage, n).toBeGreaterThan(0);
      expect(m.totalTicks, n).toBeGreaterThan(m.startup);
    }
    const m5 = getMoveSpec(id, 'M5');
    expect(m5.damage).toBeGreaterThanOrEqual(88);
    expect(m5.damage).toBeLessThanOrEqual(105);
    expect(m5.throwBoxExtension).toBeGreaterThanOrEqual(36);
    expect(m5.throwBoxExtension).toBeLessThanOrEqual(42);
    expect(spec.moves.M14P.chargeRequired && spec.moves.M14K.chargeRequired).toBe(true);
    for (const tc of spec.targetCombos ?? []) {
      expect(tc.steps.every((s) => s.requireContact), tc.id).toBe(true);
    }
    expect((spec.targetCombos ?? []).length).toBeGreaterThanOrEqual(2);
  });
});

describe('movement and collision', () => {
  it('keeps bodies apart, the screen distance capped, and everyone on the stage', () => {
    const sim = startFight();
    for (let i = 0; i < 120; i++) sim.step([makeInput(6), makeInput(4)]);
    const [p1, p2] = sim.world.fighters;
    const minGap = (getCharacterSpec(p1.characterId).hurtbox.push + getCharacterSpec(p2.characterId).hurtbox.push) / 2;
    expect(p2.x - p1.x).toBeGreaterThanOrEqual(minGap - 1);
    for (let i = 0; i < 240; i++) sim.step([makeInput(4), makeInput(6)]);
    expect(p2.x - p1.x).toBeLessThanOrEqual(560);
    expect(p2.x - p1.x).toBeGreaterThan(540);
    expect(p1.x).toBeGreaterThanOrEqual(0);
    expect(p2.x).toBeLessThanOrEqual(STAGE_WIDTH);
  });

  it('turns a jump forward when the direction is added during take-off, and turns around after crossing up', () => {
    const sim = startFight({}, 58);
    const [p1, p2] = sim.world.fighters;
    sim.step([makeInput(8), makeInput()]);
    expect(p1.state).toBe('PREJUMP');
    sim.step([makeInput(9), makeInput()]);
    sim.step([makeInput(9), makeInput()]);
    idle(sim, 60);
    expect(p1.y).toBe(0);
    expect(p1.x).toBeGreaterThan(p2.x);
    expect(p1.facing).toBe(-1);
  });

  it('pushes the attacker back when the defender is already in the corner', () => {
    const sim = startFight();
    for (let i = 0; i < 400; i++) sim.step([makeInput(6), makeInput(6)]);
    const [p1, p2] = sim.world.fighters;
    const before = p1.x;
    sim.step([press('HP'), makeInput()]);
    idle(sim, 40);
    expect(p2.hp).toBeLessThan(p2.maxHp);
    expect(p1.x).toBeLessThan(before - 6);
  });

  it('faces the opponent at once when attacking from the wrong side', () => {
    const sim = startFight({}, 100);
    const [p1, p2] = sim.world.fighters;
    place(sim, 560, 460);
    p1.facing = 1;
    p2.facing = -1;
    sim.step([press('LP'), makeInput()]);
    expect(p1.currentMoveId).toBe('5LP');
    expect(p1.facing).toBe(-1);
  });

  it('rolls through the opponent, rolls back, and cancels guard for one bar', () => {
    const sim = startFight({}, 60);
    const [p1, p2] = sim.world.fighters;
    sim.step([macro({ macroRoll: true }), makeInput()]);
    expect(p1.state).toBe('ROLL_FWD');
    idle(sim, 28);
    expect(p1.x).toBeGreaterThan(p2.x);
    expect([p1.state, p1.facing]).toEqual(['IDLE', -1]);

    const back = startFight();
    const b = back.world.fighters[0];
    const x = b.x;
    back.step([macro({ macroRoll: true }, 4), makeInput()]);
    expect(b.state).toBe('ROLL_BACK');
    idle(back, 28);
    expect(b.x).toBeLessThan(x - 80);

    b.state = 'GUARD_STUN';
    b.blockstunTicks = 12;
    b.meter = 1500;
    back.step([macro({ macroRoll: true }, 6), makeInput()]);
    expect([b.state, b.meter]).toEqual(['ROLL_FWD', 500]);
  });
});

describe('guarding', () => {
  /** P2 holds `guardDir` (6 = stand guard, 3 = crouch guard) while P1 attacks. */
  function attackInto(guardDir: 3 | 6, btn: Btn, dir: 5 | 2 = 5) {
    const sim = startFight({}, 50);
    sim.step([press(btn, dir), makeInput(guardDir)]);
    const seen = collect(sim, 70, () => [makeInput(), makeInput(guardDir)]);
    return { p2: sim.world.fighters[1], seen };
  }

  it('blocks standing kicks while crouching but not lows while standing', () => {
    const high = attackInto(3, 'LK').p2;
    expect(high.hp).toBe(high.maxHp);
    expect(high.guard).toBeLessThan(high.maxGuard);
    const low = attackInto(6, 'LK', 2).p2;
    expect(low.hp).toBeLessThan(low.maxHp);
    const sweep = attackInto(6, 'HK', 2);
    expect(sweep.p2.hp).toBeLessThan(sweep.p2.maxHp);
    expect(sweep.seen.states[1].has('KNOCKDOWN_LIE')).toBe(true);
  });

  it('hits crouching guard with a jump attack', () => {
    const sim = startFight({}, 98);
    sim.step([makeInput(9), makeInput(3)]);
    collect(sim, 60, (t) => [t === 36 ? press('MK') : makeInput(), makeInput(3)]);
    expect(sim.world.fighters[1].hp).toBeLessThan(sim.world.fighters[1].maxHp);
  });

  it('breaks an empty guard gauge, stuns, then gives half of it back', () => {
    const sim = startFight({}, 50);
    const p2 = sim.world.fighters[1];
    p2.guard = 20;
    p2.guardRegenDelay = 60;
    sim.step([press('HP'), makeInput(6)]);
    runUntil(sim, () => p2.state === 'GUARD_CRUSH', 'guard crush', 40, () => [makeInput(), makeInput(6)]);
    expect(p2.guardCrushTicks).toBeGreaterThanOrEqual(59);
    idle(sim, 80);
    expect(p2.state).toBe('IDLE');
    expect(p2.guard).toBeGreaterThanOrEqual(Math.round(p2.maxGuard * 0.5));
  });

  it('crushes guard through sustained pressure alone', () => {
    const sim = startFight({ p1Char: 'test_grappler', p2Char: 'test_rushdown', infiniteTime: true }, 56);
    const [p1, p2] = sim.world.fighters;
    runUntil(sim, () => p2.state === 'GUARD_CRUSH', 'guard crush', 1200, () => {
      const ready = p1.state === 'IDLE' || p1.state === 'WALK_FWD';
      return [!ready ? makeInput() : p2.x - p1.x > 60 ? makeInput(6) : press('HP'), makeInput(6)];
    });
  });

  it('lets the proximity guard zone keep a standing kick standing', () => {
    const sim = startFight({}, 60);
    sim.step([makeInput(), press('HP')]);
    for (let i = 0; i < 3; i++) sim.step([makeInput(4), makeInput()]);
    expect(sim.world.fighters[1].activeProximityGuard).not.toBeNull();
    sim.step([press('LK', 4), makeInput()]);
    expect(sim.world.fighters[0].currentMoveId).toBe('5LK');
  });
});

describe('hits, combos and counters', () => {
  it('scales hit pause with strength and reports a medium hit as medium', () => {
    const pause = (btn: Btn) => {
      const sim = startFight({}, 48);
      const [p1, p2] = sim.world.fighters;
      sim.step([press(btn), makeInput()]);
      runUntil(sim, () => p1.hitstopTicks > 0, `${btn} hit`, 20);
      return { at: p1.hitstopTicks, def: p2.hitstopTicks, audio: sim.world.audioEvents.map((e) => e.type), vfx: sim.world.vfxEvents };
    };
    const [l, m, h] = [pause('LP'), pause('MP'), pause('HP')];
    expect([l.at, m.at, h.at, h.def]).toEqual([6, 8, 10, 11]);
    expect(m.audio).toContain('hit_medium');
    expect(m.vfx.some((e) => e.type === 'hit_spark' && e.strength === 'medium')).toBe(true);
  });

  it('links light, medium and heavy into a combo with falling damage, only on contact', () => {
    const sim = startFight({}, 44);
    const [p1, p2] = sim.world.fighters;
    const landed = () => p1.hasContacted && p1.hitstopTicks === 0;
    sim.step([press('LP'), makeInput()]);
    runUntil(sim, landed, 'LP lands', 20);
    sim.step([press('MP'), makeInput()]);
    expect(p1.currentMoveId).toBe('5MP');
    runUntil(sim, landed, 'MP lands', 25);
    sim.step([press('HP'), makeInput()]);
    expect(p1.currentMoveId).toBe('5HP');
    runUntil(sim, () => p2.comboCountOnMe >= 3, 'three hit combo', 25);
    expect(sim.world.comboHud[0].scalePct).toBeLessThan(80);

    const far = startFight({}, 300);
    far.step([press('LP'), makeInput()]);
    idle(far, 6);
    far.step([press('MP'), makeInput()]);
    expect(far.world.fighters[0].currentMoveId).toBe('5LP');
  });

  it('cancels a light chain into a kick instead of misreading it as a throw', () => {
    const sim = startFight({}, 46);
    const p1 = sim.world.fighters[0];
    const seen = new Set<string>();
    sim.step([press('LP', 2), makeInput()]);
    for (let i = 0; i < 16; i++) {
      sim.step([i === 3 ? press('LK', 2) : makeInput(2), makeInput()]);
      if (p1.currentMoveId) seen.add(p1.currentMoveId);
    }
    expect(seen.has('2LK')).toBe(true);
    expect(seen.has('M5')).toBe(false);
  });

  it('exposes the limb of a missed heavy and pays extra for punishing it', () => {
    const sim = startFight({}, 132);
    const [p1, p2] = sim.world.fighters;
    p1.meter = 500;
    let limb = false;
    let slow = 0;
    let crumple = 0;
    let hit = false;
    sim.step([press('HP'), makeInput()]);
    for (let i = 0; i < 40; i++) {
      sim.step([makeInput(), i === 6 ? press('HP') : makeInput()]);
      if (p1.currentAnimPhase === 'recovery' && !p1.hasContacted && p1.activeHurtboxes.some((b) => b.part === 'limb')) limb = true;
      if (i === 12 && !hit) place(sim, p1.x, p1.x + 80);
      if (sim.world.lastHitOutcome === 'punish_counter' && sim.world.vfxEvents.some((v) => v.type === 'punish_counter')) hit = true;
      slow = Math.max(slow, sim.world.punishSlowMoTicks ?? 0);
      crumple = Math.max(crumple, p1.crumpleTicks ?? 0);
    }
    expect(limb).toBe(true);
    expect(hit).toBe(true);
    expect(slow).toBe(8);
    expect(crumple).toBeGreaterThan(0);
    expect(p1.meter).toBeLessThan(500);
    const base = getMoveSpec(p2.characterId, '5HP').damage;
    expect(p1.maxHp - p1.hp).toBeGreaterThan(base);
  });

  it('reports animation phases in order and which body part was hit', () => {
    const sim = startFight({}, 46);
    const [p1, p2] = sim.world.fighters;
    const phases: string[] = [];
    sim.step([press('HP'), makeInput()]);
    for (let i = 0; i < 60; i++) {
      const ph = p1.currentAnimPhase;
      if (ph && phases[phases.length - 1] !== ph) phases.push(ph);
      sim.stepWithEmptyInputs();
    }
    expect(phases).toEqual(['startup', 'active', 'recovery']);
    expect(p1.currentAnimPhase).toBeUndefined();
    place(sim, 440, 486);
    sim.step([press('LK', 2), makeInput()]);
    idle(sim, 8);
    expect(p2.hitZone).toBe('legs');
  });
});

describe('knockdown and throws', () => {
  it('cannot be hit while getting up', () => {
    const sim = startFight({}, 56);
    const [, p2] = sim.world.fighters;
    sim.step([press('HK', 2), makeInput()]);
    runUntil(sim, () => p2.state === 'WAKEUP', 'wake up', 160);
    const hp = p2.hp;
    place(sim, 440, 486);
    for (let t = 0; t < 60; t++) sim.step([t % 5 === 0 ? press('LP') : makeInput(), makeInput(6)]);
    expect(p2.hp).toBe(hp);
  });

  it('keeps a sweep down longer than a knockdown the defender can rise from', () => {
    const downTime = (move: 'sweep' | 'soft') => {
      const sim = startFight({}, 56);
      const p2 = sim.world.fighters[1];
      if (move === 'sweep') sim.step([press('HK', 2), makeInput()]);
      else motion(sim, 0, [2, 1, 4], { HK: true });
      let lie = 0;
      runUntil(sim, () => p2.state === 'WAKEUP', `${move} wake up`, 220, () => {
        if (p2.state === 'KNOCKDOWN_LIE') lie++;
        return [makeInput(), makeInput(p2.state === 'KNOCKDOWN_LIE' ? 8 : 5)];
      });
      return lie;
    };
    expect(downTime('sweep')).toBeGreaterThanOrEqual(38);
    expect(downTime('soft')).toBeLessThanOrEqual(22);
  });

  it('deals exact throw damage, and a throw can be escaped with the macro or LP+LK slightly apart', () => {
    const run = (p2At: (t: number) => ReturnType<typeof makeInput>) => {
      const sim = startFight({}, 46);
      sim.step([macro({ macroThrow: true }, 6), makeInput()]);
      const seen = collect(sim, 60, (t) => [makeInput(), p2At(t)]);
      return { p2: sim.world.fighters[1], seen };
    };
    const hit = run(() => makeInput());
    expect(hit.p2.maxHp - hit.p2.hp).toBe(getMoveSpec('test_shoto', 'M5').damage);
    const tech = run((t) => (t === 4 ? macro({ macroThrow: true }) : makeInput()));
    expect(tech.seen.vfx.has('tech_throw')).toBe(true);
    expect(tech.p2.hp).toBe(tech.p2.maxHp);
    for (const [at, escapes] of [[1, true], [12, false]] as const) {
      const late = run((t) => (t === at ? macro({ macroThrow: true }) : makeInput()));
      expect(late.p2.hp === late.p2.maxHp, `escape ${at} ticks later`).toBe(escapes);
    }
    const loose = run((t) => (t === 2 ? press('LP') : t === 4 ? press('LK') : makeInput()));
    expect(loose.seen.states[0].has('THROW_TECH')).toBe(true);
  });

  it('grabs with a back throw and lands the opponent on the other side', () => {
    for (const dir of [6, 4] as const) {
      const sim = startFight({}, 46);
      const [p1, p2] = sim.world.fighters;
      sim.step([macro({ macroThrow: true }, dir), makeInput()]);
      runUntil(sim, () => p1.state === 'THROW_EXEC', `grab ${dir}`, 10);
      const spark = sim.world.vfxEvents.find((e) => e.type === 'hit_spark');
      expect(spark && 'x' in spark ? Math.sign(spark.x - p1.x) : 0, `grab spark side ${dir}`).toBe(p1.facing);
      runUntil(sim, () => p2.hp < p2.maxHp, `slam ${dir}`, 40);
      expect(Math.sign(p2.x - p1.x), `side after ${dir}`).toBe(dir === 6 ? 1 : -1);
      expect(p2.facing).toBe(dir === 6 ? -1 : 1);
    }
  });

  it('slams on the tick the throw asks for, without changing the recovery after it', () => {
    for (const [btns, move] of [[{ LP: true, LK: true }, 'M5'], [{ HP: true, HK: true }, 'M11']] as const) {
      const spec = getMoveSpec('test_shoto', move);
      const sim = startFight({}, 46);
      const [p1, p2] = sim.world.fighters;
      sim.step([makeInput(5, btns), makeInput()]);
      runUntil(sim, () => p1.state === 'THROW_EXEC', 'grab', 10);
      expect(1 + runUntil(sim, () => p2.hp < p2.maxHp, 'slam', 40)).toBe(spec.throwImpactTick);
      const freeze = p1.hitstopTicks;
      const after = runUntil(sim, () => p1.state === 'IDLE', 'free again', 80) - freeze;
      const total = spec.holdTicks.totalTicks;
      const usual = Math.min(18, Math.max((spec.techWindow ?? 0) + 8, Math.round(total * 0.58)));
      expect(after).toBe(total - usual);
    }
  });

  it('grabs through guard with the command throw', () => {
    const sim = startFight({ p1Char: 'test_grappler', p2Char: 'test_shoto' }, 46);
    const p2 = sim.world.fighters[1];
    sim.step([makeInput(5, { HP: true, HK: true }), makeInput(6)]);
    const seen = collect(sim, 70, () => [makeInput(), makeInput(6)]);
    expect(p2.hp).toBeLessThan(p2.maxHp);
    expect(seen.vfx.has('ground_impact')).toBe(true);
  });

  it('parries a normal with the counter stance, but never a super', () => {
    const sim = startFight({}, 48);
    const [p1, p2] = sim.world.fighters;
    sim.step([press('HP'), makeInput(5, { MP: true, MK: true })]);
    expect(collect(sim, 45).vfx.has('counter_parry')).toBe(true);
    expect(p2.hp).toBe(p2.maxHp);
    expect(p1.hp).toBeLessThan(p1.maxHp);

    const sup = startFight({}, 48);
    sup.world.fighters[0].meter = 2000;
    motion(sup, 0, SUPER, { HP: true });
    runUntil(sup, () => sup.world.roundPhase === 'FIGHT', 'super flash ends', 40);
    sup.step([makeInput(), makeInput(5, { MP: true, MK: true })]);
    expect(collect(sup, 60).vfx.has('counter_parry')).toBe(false);
    expect(sup.world.fighters[1].hp).toBeLessThan(sup.world.fighters[1].maxHp);
  });
});

describe('specials, meter and supers', () => {
  it('fires a projectile that hits, and lets two of them cancel out', () => {
    const sim = startFight({}, 200);
    motion(sim, 0, QCF, { HP: true });
    const p2 = sim.world.fighters[1];
    runUntil(sim, () => p2.hp < p2.maxHp, 'projectile hits', 90);

    const clash = startFight({}, 320);
    clash.step([makeInput(2), makeInput(2)]);
    clash.step([makeInput(3), makeInput(1)]);
    clash.step([press('HP', 6), press('HP', 4)]);
    expect(collect(clash, 70).vfx.has('projectile_break')).toBe(true);
    expect(clash.world.fighters.every((f) => f.hp === f.maxHp)).toBe(true);
  });

  it('charges one bar for an EX move, half during MAX, and gives none back', () => {
    const sim = startFight({}, 200);
    const [p1, p2] = sim.world.fighters;
    p1.meter = 1000;
    motion(sim, 0, QCF, { LP: true, HP: true });
    expect(p1.meter).toBe(0);
    runUntil(sim, () => p2.hp < p2.maxHp, 'EX projectile hits', 90);
    expect(p1.meter).toBe(0);

    const max = startFight({}, 200);
    const q = max.world.fighters[0];
    q.maxGauge = 1000;
    max.step([macro({ maxBurst: true }), makeInput()]);
    expect(q.maxModeTicks).toBeGreaterThan(350);
    q.meter = 600;
    motion(max, 0, QCF, { MP: true, HP: true });
    expect(q.meter).toBe(100);
  });

  it('makes the EX version of a move hit harder', () => {
    const damage = (btns: Partial<Record<Btn, boolean>>) => {
      const sim = startFight({}, 200);
      sim.world.fighters[0].meter = 1000;
      motion(sim, 0, QCF, btns);
      idle(sim, 90);
      return sim.world.fighters[1].maxHp - sim.world.fighters[1].hp;
    };
    expect(damage({ LP: true, HP: true })).toBeGreaterThan(damage({ HP: true }) * 1.1);
  });

  it('hits harder during MAX and can start MAX during a roll', () => {
    const damage = (burst: boolean) => {
      const sim = startFight({}, 50);
      const [p1, p2] = sim.world.fighters;
      p1.maxGauge = 1000;
      sim.step([burst ? macro({ maxBurst: true }) : makeInput(), makeInput()]);
      sim.step([press('HP'), makeInput()]);
      idle(sim, 25);
      return p2.maxHp - p2.hp;
    };
    expect(damage(true)).toBeGreaterThan(damage(false));
    const roll = startFight();
    roll.world.fighters[0].maxGauge = 1000;
    roll.step([macro({ macroRoll: true }), makeInput()]);
    roll.step([macro({ maxBurst: true }), makeInput()]);
    expect(roll.world.fighters[0].maxModeTicks).toBeGreaterThan(0);
  });

  it('needs a real charge for charge moves and does not steal other motions', () => {
    const sim = startFight({ infiniteTime: true }, 300);
    const p1 = sim.world.fighters[0];
    const charge = (ticks: number) => {
      place(sim, 440, 740);
      for (let i = 0; i < ticks; i++) sim.step([makeInput(4), makeInput()]);
    };
    const settle = () => runUntil(sim, () => p1.state === 'IDLE' && sim.world.projectiles.length === 0, 'idle again', 200);
    charge(8);
    sim.step([press('HP', 6), makeInput()]);
    expect(p1.currentMoveId).not.toBe('M14P');
    settle();
    charge(24);
    expect(p1.chargeReadyRatio).toBe(1);
    sim.step([press('HP', 6), makeInput()]);
    expect(p1.currentMoveId).toBe('M14P');
    settle();
    charge(24);
    motion(sim, 0, [1, 2, 3, 6], { HP: true });
    expect(p1.currentMoveId).toBe('M6');
    settle();
    charge(24);
    p1.meter = 2000;
    motion(sim, 0, SUPER, { HP: true });
    expect(p1.currentMoveId).toBe('M10');
  });

  it('freezes the clock and projectiles during the super flash', () => {
    const sim = startFight({}, 420);
    sim.world.fighters[1].meter = 2000;
    motion(sim, 0, QCF, { LP: true });
    runUntil(sim, () => sim.world.projectiles.length > 0, 'projectile', 40);
    motion(sim, 1, [2, 1, 4, 2, 1, 4], { HP: true });
    expect(sim.world.roundPhase).toBe('SUPER_FLASH');
    expect(sim.world.superFlash.ticksRemaining).toBe(22);
    const shot = sim.world.projectiles[0];
    const snap = () => [sim.world.roundTimerTicks, shot.xFx, shot.lifeTicks];
    const before = snap();
    for (let i = 0; i < 21; i++) {
      sim.stepWithEmptyInputs();
      expect(sim.world.roundPhase).toBe('SUPER_FLASH');
      expect(snap()).toEqual(before);
    }
    sim.stepWithEmptyInputs();
    expect(sim.world.roundPhase).toBe('FIGHT');
  });

  it.each([...FIGHTERS, CINEMATIC])('%s: each super level does more than the one below', (id: CharacterId) => {
    const run = (bars: 1 | 2 | 3, max = false) => {
      const sim = startFight({ mode: 'training', p1Char: id }, 55);
      sim.setTrainingConfig({ autoHeal: false, infiniteMeter: false });
      const [p1, p2] = sim.world.fighters;
      p1.meter = bars * 1000;
      if (max) Object.assign(p1, { maxModeTicks: 384, maxGauge: 1000 });
      motion(sim, 0, SUPER, { [(['LP', 'MP', 'HP'] as const)[bars - 1]]: true });
      idle(sim, 400);
      expect(p1.meter).toBe(0);
      return p2.maxHp - p2.hp;
    };
    const d = [run(1), run(2), run(3), run(3, true)];
    expect(d[0]).toBeGreaterThan(150);
    expect(d[1]).toBeGreaterThan(d[0]);
    expect(d[2]).toBeGreaterThan(d[1]);
    expect(d[3]).toBeGreaterThan(d[2]);
  });

  it('plays a cinematic super only when it connects, and scales it inside a combo', () => {
    const run = (dist: number, comboHits = 0) => {
      const sim = startFight({ p1Char: CINEMATIC, infiniteTime: true }, dist);
      const [p1, p2] = sim.world.fighters;
      p1.meter = 2000;
      p2.meter = 0;
      if (comboHits) {
        Object.assign(p2, { comboCountOnMe: comboHits, comboMoveIndexOnMe: comboHits, comboStarterIsLight: true, comboScaleOnMe: 0.25, state: 'HITSTUN', hitstunTicks: 30 });
      }
      motion(sim, 0, SUPER, { HP: true });
      let cinematic = false;
      for (let i = 0; i < 260; i++) {
        sim.stepWithEmptyInputs();
        cinematic ||= sim.world.superCinematic.active;
      }
      return { cinematic, dmg: p2.maxHp - p2.hp, victimMeter: p2.meter };
    };
    const raw = run(60);
    expect(raw.cinematic).toBe(true);
    expect(raw.victimMeter).toBeGreaterThan(0);
    const scaled = run(60, 6);
    expect(scaled.dmg).toBeGreaterThan(0);
    expect(scaled.dmg).toBeLessThan(raw.dmg * 0.6);
    expect(run(220).cinematic, 'start-up lunge reaches mid range').toBe(true);
    expect(run(500)).toMatchObject({ cinematic: false, dmg: 0 });
  });
});

describe('CPU', () => {
  it('does not guess a block during the super flash', () => {
    let landed = 0;
    for (let s = 0; s < 20; s++) {
      const sim = startFight({ mode: '1p_cpu', p1Char: CINEMATIC }, 90, 44100 + s);
      const ai = new FightAI(1, 'normal', 7700 + s * 37);
      sim.world.fighters[0].meter = 3000;
      motion(sim, 0, SUPER, { HP: true });
      expect(ai.decide(sim.world).absDir).toBe(5);
      for (let i = 0; i < 55 && !sim.world.superCinematic.active; i++) sim.step([makeInput(), ai.decide(sim.world)]);
      if (sim.world.superCinematic.active) landed++;
    }
    expect(landed).toBeGreaterThanOrEqual(8);
  });
});
