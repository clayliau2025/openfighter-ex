import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildTestFighter, buildTestVisuals, makeInput, press, runUntil, startFight } from './helpers/arena';
import { getCharacterSpec, getMoveSpec } from '../fight/frameData';
import { packRegistry } from '../packs/registry';
import { readMoveOverrides } from '../features/move-overrides/moveOverrides';

const ID = 'test_override';
const file = (moves: Record<string, unknown>, id = ID) => ({ schemaVersion: 1, fighters: { [id]: { moves } } });
const hitFor = () => {
  const sim = startFight({ p1Char: ID }, 46);
  const p2 = sim.world.fighters[1];
  sim.step([press('LP'), makeInput()]);
  const ticks = runUntil(sim, () => p2.hp < p2.maxHp, 'jab hits', 40);
  return { ticks, damage: p2.maxHp - p2.hp };
};

describe('move overrides', () => {
  beforeEach(() => {
    const manifest = buildTestFighter('shoto', ID);
    manifest.moves!.M5 = { throwStyle: 'tomoe', throwImpactTick: 33 };
    packRegistry.compileAndRegisterFighter(manifest, buildTestVisuals('shoto', ID));
  });
  afterEach(() => void packRegistry.unregisterFighter(ID));

  it('changes only the written move, in the menus and in the fight', () => {
    const before = hitFor();
    const original = getCharacterSpec(ID);
    const { damage, startup } = original.moves['5LP'];
    expect(packRegistry.applyMoveOverridesFile(file({ '5LP': { damage: damage + 40, startup: startup + 5 } }))).toEqual([]);

    const after = hitFor();
    expect(after.damage).toBeGreaterThan(before.damage);
    expect(after.ticks).toBe(before.ticks + 5);
    expect(packRegistry.getFighterSpec(ID)).toBe(getCharacterSpec(ID));
    expect(getMoveSpec(ID, '5MP')).toBe(original.moves['5MP']);
    expect(original.moves['5LP'].damage).toBe(damage);
  });

  it('keeps a throw’s own timing when only its damage changes', () => {
    packRegistry.applyMoveOverridesFile(file({ M5: { damage: 99 } }));
    expect(getMoveSpec(ID, 'M5')).toMatchObject({ damage: 99, throwStyle: 'tomoe', throwImpactTick: 33 });
  });

  it('reports mistakes and still applies the valid fields', () => {
    const problems = packRegistry.applyMoveOverridesFile(
      file({ '5LP': { damage: 77, startup: 0, damege: 5 }, M99: { damage: 1 }, M8: { onHit: 'explode' } })
    );
    expect(problems.join('\n')).toMatch(/startup[\s\S]*damege[\s\S]*explode[\s\S]*M99/);
    expect(getMoveSpec(ID, '5LP').damage).toBe(77);
    expect(packRegistry.applyMoveOverridesFile(file({}, 'nobody'))).toEqual(['找不到角色 "nobody"']);
  });

  it.each([null, [], {}, { schemaVersion: 2, fighters: {} }, { schemaVersion: 1, fighters: { a: 1 } }])('rejects a broken file: %j', (data) => {
    expect(readMoveOverrides(data).problems).toHaveLength(1);
  });
});
