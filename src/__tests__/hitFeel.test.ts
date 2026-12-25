import { afterEach, describe, expect, it } from 'vitest';
import { checkHitFeel, resolveHitstop, type HitFeel, type HitOutcomeKind } from '../features/hit-feel/hitFeel';
import type { HitStrength } from '../fight/types';
import { packRegistry } from '../packs/registry';
import { buildTestFighter, buildTestVisuals, makeInput, press, runUntil, startFight } from './helpers/arena';

const ID = 'test_feel';
const stop = (strength: HitStrength, outcome: HitOutcomeKind, base: number, more = {}) =>
  resolveHitstop({ strength, outcome, base, midHit: false, isProjectile: false, ...more });

function use(feel?: HitFeel): void {
  const manifest = buildTestFighter('shoto', ID);
  if (feel) manifest.moves!['5HP'] = { feel };
  packRegistry.compileAndRegisterFighter(manifest, buildTestVisuals('shoto', ID));
}
/** One clean 5HP: how long both freeze, where the opponent ends up, and the ticks between both being free. */
function heavy(guard = false) {
  const sim = startFight({ p1Char: ID }, 60);
  const [p1, p2] = sim.world.fighters;
  const p2Input = () => makeInput(guard ? 6 : 5);
  sim.step([press('HP'), p2Input()]);
  runUntil(sim, () => p2.hitstopTicks > 0, 'hit', 30, () => [makeInput(), p2Input()]);
  const freeze = [p1.hitstopTicks, p2.hitstopTicks];
  const spark = sim.world.vfxEvents.find((e) => e.type === 'hit_spark');
  const from = p2.x;
  const path: number[] = [];
  let free1 = 0;
  let free2 = 0;
  for (let t = 1; t < 90; t++) {
    sim.step([makeInput(), makeInput()]);
    if (p2.hitstopTicks === 0) path.push(p2.x - from);
    if (!free1 && p1.state === 'IDLE') free1 = t;
    if (!free2 && p2.state === 'IDLE') free2 = t;
  }
  return { freeze, spark, path, advantage: free2 - free1 };
}

describe('hit feel', () => {
  afterEach(() => void packRegistry.unregisterFighter(ID));

  it('pauses longer on counters the heavier the attack is', () => {
    const row = (s: HitStrength, base: number) => [stop(s, 'normal', base), stop(s, 'counter', base), stop(s, 'punish_counter', base)];
    expect([row('light', 6), row('medium', 8), row('heavy', 11)]).toEqual([[6, 7, 8], [8, 11, 13], [11, 16, 18]]);
  });

  it('keeps projectile and in-between hits short', () => {
    expect(stop('heavy', 'counter', 11, { isProjectile: true })).toBe(13);
    expect(stop('heavy', 'counter', 5, { midHit: true, feel: { hitstop: 15 } })).toBe(7);
  });

  it('uses the pause of the move for hits and blocks, and never shortens it on a counter', () => {
    expect(stop('heavy', 'normal', 11, { feel: { hitstop: 15 } })).toBe(15);
    expect(stop('heavy', 'block', 9, { feel: { hitstop: 15 } })).toBe(13);
    expect(stop('heavy', 'counter', 11, { feel: { hitstop: 20 } })).toBe(20);
    expect(stop('heavy', 'normal', 11, { feel: { hitstop: 'x' } })).toBe(11);
  });

  it('changes the pause but not who recovers first, on hit and on block', () => {
    use();
    const [plain, plainBlock] = [heavy(), heavy(true)];
    expect(plain.freeze).toEqual([10, 11]);
    use({ hitstop: 16, sparkAngle: 70 });
    const [slow, slowBlock] = [heavy(), heavy(true)];
    expect(slow.freeze).toEqual([15, 16]);
    expect(slow.advantage).toBe(plain.advantage);
    expect(slowBlock.advantage).toBe(plainBlock.advantage);
    expect(slow.spark).toMatchObject({ feel: { sparkAngle: 70 } });
  });

  it('snaps the opponent back sooner but not further', () => {
    use();
    const smooth = heavy().path;
    use({ pushback: 'snap' });
    const snap = heavy().path;
    expect(snap[2]).toBeGreaterThan(smooth[2]);
    expect(Math.abs(snap[snap.length - 1] - smooth[smooth.length - 1])).toBeLessThanOrEqual(1);
  });

  it('names every mistake, also through move overrides', () => {
    expect(checkHitFeel({ hitstop: 12, shake: 5, shakeDir: 'x', sparkAngle: -70, sparkScale: 1.2, pushback: 'snap' })).toEqual([]);
    expect(checkHitFeel({ hitstop: 99, shakeDir: 'z', sprk: 1 })).toHaveLength(3);
    use();
    const file = (feel: unknown) => ({ schemaVersion: 1, fighters: { [ID]: { moves: { '5HP': { feel } } } } });
    expect(packRegistry.applyMoveOverridesFile(file({ hitstop: 99 }))[0]).toContain('feel.hitstop');
    expect(packRegistry.applyMoveOverridesFile(file({ hitstop: 14 }))).toEqual([]);
    expect(heavy().freeze).toEqual([13, 14]);
  });
});
