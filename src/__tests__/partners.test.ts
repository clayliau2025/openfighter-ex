import { describe, expect, it } from 'vitest';
import { getAssistSpec } from '../fight/assistData';
import type { Dir } from '../fight/types';
import { ASSISTS, CINEMATIC, HEAL, MEDIC, PAL, SUPER, collect, idle, macro, makeInput, motion, place, press, runUntil, startFight } from './helpers/arena';

const call = (dir: Dir = 5) => macro({ macroAssist: true }, dir);

describe('partner calls', () => {
  it('picks the move from the direction held', () => {
    for (const [dir, idx] of [[5, 0], [6, 1], [4, 2]] as Array<[Dir, number]>) {
      const sim = startFight({ p1Assist: PAL });
      sim.step([call(dir), makeInput()]);
      expect(sim.world.assists[0].activeMoveIdx).toBe(idx);
    }
  });

  it('runs a full visit: enter, attack, leave, cool down, ready', () => {
    for (const id of ASSISTS) {
      const sim = startFight({ p1Assist: id }, 90);
      const p2 = sim.world.fighters[1];
      sim.step([call(), makeInput()]);
      const phases = new Set<string>();
      const seen = collect(sim, 90, () => (phases.add(sim.world.assists[0].phase), [makeInput(), makeInput()]));
      expect([...phases], id).toEqual(expect.arrayContaining(['ENTER', 'STARTUP', 'ACTIVE', 'EXIT', 'COOLDOWN']));
      expect(seen.vfx.has('assist_exit')).toBe(true);
      expect(p2.hp, `${id} hits`).toBeLessThan(p2.maxHp);
      runUntil(sim, () => sim.world.assists[0].phase === 'STANDBY', 'ready again', getAssistSpec(id).cooldownTicks + 20);
    }
  });

  it('never repeats a move twice in a row in random mode, and is the same for the same seed', () => {
    const draw = (seed: number) => {
      const sim = startFight({ mode: 'training', p1Assist: PAL, assistControlMode: 'random' }, 200, seed);
      return Array.from({ length: 12 }, () => {
        runUntil(sim, () => sim.world.assists[0].phase === 'STANDBY', 'standby', 160);
        sim.step([call(), makeInput()]);
        return sim.world.assists[0].activeMoveIdx;
      });
    };
    const a = draw(30301);
    expect(draw(30301)).toEqual(a);
    expect(new Set(a).size).toBe(3);
    a.slice(1).forEach((v, i) => expect(v).not.toBe(a[i]));
  });

  it('is sent away by one hit, pays a longer cooldown, and rewards the attacker', () => {
    const sim = startFight({ p1Assist: PAL }, 300);
    const p2 = sim.world.fighters[1];
    const slot = sim.world.assists[0];
    sim.step([call(), makeInput()]);
    runUntil(sim, () => slot.phase === 'STARTUP', 'startup', 20);
    place(sim, Math.max(40, slot.x - 96), slot.x + 42);
    const meter = p2.meter;
    sim.step([makeInput(), press('LP')]);
    expect(collect(sim, 30).vfx.has('assist_interrupt')).toBe(true);
    expect(slot.phase).toBe('COOLDOWN');
    expect(slot.cooldownMax).toBe(getAssistSpec(PAL).cooldownTicks + 144);
    expect(p2.meter).toBeGreaterThanOrEqual(meter + 80);
  });

  it('armor absorbs exactly one hit', () => {
    const sim = startFight({ p1Assist: PAL }, 300);
    const slot = sim.world.assists[0];
    sim.step([call(4), makeInput()]);
    runUntil(sim, () => slot.phase === 'STARTUP', 'startup', 20);
    expect(slot.armorHits).toBe(1);
    place(sim, slot.x + 250, slot.x - 45);
    sim.world.fighters[1].facing = 1;
    sim.step([makeInput(), press('LP')]);
    runUntil(sim, () => slot.armorHits === 0, 'armor used', 14);
    expect(slot.isInterrupted).toBe(false);
    expect(slot.phase).toBe('STARTUP');
  });

  it('heals the owner without passing the maximum', () => {
    const sim = startFight({ p1Assist: MEDIC }, 300);
    const p1 = sim.world.fighters[0];
    Object.assign(p1, { hp: 700, guard: 500, guardRegenDelay: 120 });
    sim.step([call(4), makeInput()]);
    expect(collect(sim, 45).vfx.has('assist_heal')).toBe(true);
    expect([p1.hp, p1.guard]).toEqual([700 + HEAL.hp, 500 + HEAL.guard]);

    const full = startFight({ p1Assist: MEDIC }, 300);
    full.step([call(4), makeInput()]);
    idle(full, 45);
    expect(full.world.fighters[0].hp).toBe(full.world.fighters[0].maxHp);
  });

  it('starts combos at 80% and does not freeze its owner', () => {
    const sim = startFight({ p1Assist: PAL }, 90);
    const [p1, p2] = sim.world.fighters;
    sim.step([call(), makeInput()]);
    runUntil(sim, () => p2.comboCountOnMe >= 1, 'partner hits', 40);
    expect(sim.world.comboHud[0].scalePct).toBe(80);
    expect(p2.hitstopTicks).toBeGreaterThan(0);
    expect(p1.hitstopTicks).toBe(0);
  });

  it('cannot be called in the air or while being hit', () => {
    const air = startFight({ p1Assist: PAL });
    air.step([makeInput(8), makeInput()]);
    runUntil(air, () => air.world.fighters[0].y > 0, 'airborne', 10);
    air.step([call(), makeInput()]);
    expect(air.world.assists[0].phase).toBe('STANDBY');

    const hit = startFight({ p1Assist: PAL }, 46);
    hit.step([makeInput(), press('LP')]);
    runUntil(hit, () => hit.world.fighters[0].state === 'HITSTUN', 'hitstun', 12);
    hit.step([call(), makeInput()]);
    expect(hit.world.assists[0].phase).toBe('STANDBY');
  });

  it('answers a blocked attack for one bar and never kills', () => {
    const sim = startFight({ p1Assist: PAL }, 54);
    const [p1, p2] = sim.world.fighters;
    p1.meter = 1500;
    p2.hp = 20;
    sim.step([makeInput(4), press('LP')]);
    runUntil(sim, () => p1.state === 'GUARD_STUN', 'guard stun', 12, () => [makeInput(4), makeInput()]);
    const meter = p1.meter;
    sim.step([call(6), makeInput()]);
    const slot = sim.world.assists[0];
    expect([slot.isGuardCancel, slot.activeMoveIdx, p1.meter]).toEqual([true, 2, meter - 1000]);
    runUntil(sim, () => slot.phase === 'COOLDOWN', 'cooldown', 100);
    expect(slot.cooldownMax).toBe(Math.round(getAssistSpec(PAL).cooldownTicks * 1.25));
    expect(p2.hp).toBeGreaterThanOrEqual(1);
  });

  it('stands still during a cinematic super and is reset for the next round', () => {
    const sim = startFight({ p1Char: CINEMATIC, p1Assist: PAL, p2Assist: PAL }, 60);
    const [p1, p2] = sim.world.fighters;
    p1.meter = 2000;
    sim.step([makeInput(), call(4)]);
    motion(sim, 0, SUPER, { HP: true });
    runUntil(sim, () => sim.world.superCinematic.active, 'cinematic', 80);
    sim.stepWithEmptyInputs();
    const slot = sim.world.assists[1];
    const tick = slot.phaseTick;
    idle(sim, 10);
    expect(sim.world.superCinematic.active).toBe(true);
    expect([slot.phaseTick, slot.hasActiveHitbox, slot.hasActiveHurtbox]).toEqual([tick, false, false]);
    p2.hp = 1;
    runUntil(sim, () => sim.world.roundNumber === 2 && sim.world.roundPhase === 'FIGHT', 'round 2', 900);
    for (const a of sim.world.assists) expect([a.phase, a.cooldownRemaining]).toEqual(['STANDBY', 0]);
  });

  it('plays without partners: calling one does nothing', () => {
    for (const none of [null, undefined, '']) {
      const sim = startFight({ p1Assist: none, p2Assist: none }, 100);
      sim.step([call(), call()]);
      idle(sim, 60);
      expect(sim.world.fighters.map((f) => f.hp)).toEqual(sim.world.fighters.map((f) => f.maxHp));
    }
  });
});

describe('crossover super', () => {
  function superWith(meter: number, btn: 'LP' | 'MP' | 'HP', setup?: (s: ReturnType<typeof startFight>) => void) {
    const sim = startFight({ p1Assist: PAL }, 60);
    sim.world.fighters[0].meter = meter;
    setup?.(sim);
    motion(sim, 0, SUPER, { [btn]: true });
    expect(sim.world.roundPhase).toBe('SUPER_FLASH');
    return sim;
  }

  it('is free at level 3, costs a bar at level 2, and needs a ready partner', () => {
    expect(superWith(3000, 'HP').world.crossoverWindowOpen[0]).toBe(true);
    expect(superWith(2000, 'MP').world.crossoverWindowOpen[0]).toBe(false);
    const resting = superWith(3000, 'HP', (s) => Object.assign(s.world.assists[0], { phase: 'COOLDOWN', cooldownRemaining: 120 }));
    expect(resting.world.crossoverWindowOpen[0]).toBe(false);

    const paid = superWith(3000, 'MP');
    const p1 = paid.world.fighters[0];
    expect([p1.meter, paid.world.crossoverWindowOpen[0]]).toEqual([1000, true]);
    paid.step([call(), makeInput()]);
    expect([p1.meter, p1.crossoverSuperActive, paid.world.crossoverWindowOpen[0]]).toEqual([0, true, false]);
  });

  it('adds damage, brings an untouchable partner, and costs 1.5x cooldown', () => {
    const run = (cross: boolean) => {
      const sim = superWith(3000, 'HP');
      const p2 = sim.world.fighters[1];
      const slot = sim.world.assists[0];
      const vfx = new Set<string>();
      let followUp = false;
      let cooldown = 0;
      for (let i = 0; i < 300; i++) {
        sim.step([cross && i === 2 ? call() : makeInput(), makeInput()]);
        for (const e of sim.world.vfxEvents) vfx.add(e.type);
        if (slot.isCrossoverFollowup && (slot.phase === 'STARTUP' || slot.phase === 'ACTIVE')) {
          followUp = true;
          expect(slot.hasActiveHurtbox).toBe(false);
        }
        if (slot.phase === 'COOLDOWN') cooldown = Math.max(cooldown, slot.cooldownMax);
      }
      return { dmg: p2.maxHp - p2.hp, vfx, followUp, cooldown };
    };
    const cross = run(true);
    expect(cross.vfx.has('crossover_super')).toBe(true);
    expect(cross.followUp).toBe(true);
    expect(cross.cooldown).toBe(Math.round(getAssistSpec(PAL).cooldownTicks * 1.5));
    expect(cross.dmg).toBeGreaterThan(run(false).dmg);
  });

  it('keeps the victim alive until the last beat of a cinematic crossover', () => {
    const sim = startFight({ p1Char: CINEMATIC, p1Assist: PAL }, 60);
    const [p1, p2] = sim.world.fighters;
    p1.meter = 3000;
    p2.hp = 100;
    motion(sim, 0, SUPER, { MP: true });
    sim.step([call(), makeInput()]);
    runUntil(sim, () => Boolean(sim.world.superCinematic.crossoverTriggered), 'partner beat', 260);
    expect(p2.hp).toBeGreaterThanOrEqual(1);
    expect(sim.world.superCinematic.duration).toBe(120 + 48);
    runUntil(sim, () => p2.hp === 0, 'final blow', 200);
  });
});
