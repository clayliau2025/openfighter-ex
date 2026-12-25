import { describe, expect, it } from 'vitest';
import { getMoveSpec } from '../fight/frameData';
import { compileFighterManifest } from '../packs/compiler';
import { getThrowStyle, THROW_STYLES, throwFxOf, type ThrowStyle } from '../render/throwStyles';
import { packRegistry } from '../packs/registry';
import { ARCHETYPES, buildTestFighter, buildTestVisuals, macro, makeInput, runUntil, startFight } from './helpers/arena';

const STYLES = Object.entries(THROW_STYLES) as [string, ThrowStyle][];

describe('throw library', () => {
  it.each(STYLES)('%s starts at the grab, ends on the floor and lands on the correct side', (id, style) => {
    const poses = style.flow ?? style.poses ?? [];
    expect(poses[0]).toMatchObject({ t: 0, vx: 'start' });
    expect(poses[poses.length - 1]).toMatchObject({ t: 1, vx: 'land', vic: 3 });
    for (let i = 1; i < poses.length; i++) expect(poses[i].t).toBeGreaterThan(poses[i - 1].t);
    if (style.flow) {
      const end = ((style.flow[style.flow.length - 1].rot % 360) + 360) % 360;
      expect(end).toBe(style.landsAway ? 90 : 270);
    }

    const cid = `test_throw_${id.toLowerCase()}`;
    const manifest = buildTestFighter('shoto', cid);
    manifest.moves!.M5 = { throwStyle: id };
    packRegistry.compileAndRegisterFighter(manifest, buildTestVisuals('shoto', cid));
    try {
      for (const dir of [6, 4] as const) {
        const sim = startFight({ p1Char: cid }, 46);
        const [p1, p2] = sim.world.fighters;
        sim.step([macro({ macroThrow: true }, dir), makeInput()]);
        runUntil(sim, () => p1.state === 'THROW_EXEC', 'grab', 10);
        expect(1 + runUntil(sim, () => p2.hp < p2.maxHp, 'slam', 80)).toBe(style.ticks ?? 24);
        expect(Math.sign(p2.x - p1.x)).toBe(dir === 6 ? 1 : -1);
      }
    } finally {
      packRegistry.unregisterFighter(cid);
    }
  });

  it('takes timing from the style unless the pack sets its own', () => {
    const compile = (m5: Record<string, unknown>) => {
      const manifest = buildTestFighter('shoto', 'test_timing');
      manifest.moves!.M5 = m5;
      return compileFighterManifest(manifest).spec.moves.M5;
    };
    expect(compile({ throwStyle: 'humanWheel' })).toMatchObject({ throwImpactTick: 60, throwCarry: { px: 130 } });
    expect(compile({ throwStyle: 'humanWheel', throwImpactTick: 50 }).throwImpactTick).toBe(50);
    // Packs made before the library, and unknown names, still work
    expect(compile({ throwImpactTick: 24 })).toMatchObject({ throwImpactTick: 24 });
    expect(compile({ throwStyle: 'constructor' }).throwCarry).toBeUndefined();
    expect(getThrowStyle('constructor', 'M5')).toBe(THROW_STYLES.lift);
    expect(getThrowStyle(undefined, 'M11')).toBe(THROW_STYLES.power);
  });

  it('keeps a travelling throw inside the stage', () => {
    const manifest = buildTestFighter('shoto', 'test_wheel');
    manifest.moves!.M5 = { throwStyle: 'humanWheel' };
    packRegistry.compileAndRegisterFighter(manifest, buildTestVisuals('shoto', 'test_wheel'));
    try {
      const sim = startFight({ p1Char: 'test_wheel' }, 46);
      const [p1, p2] = sim.world.fighters;
      for (const [f, x] of [[p1, 870], [p2, 916]] as const) {
        f.x = x;
        f.xFx = x * 256;
      }
      sim.step([macro({ macroThrow: true }, 6), makeInput()]);
      runUntil(sim, () => p2.hp < p2.maxHp, 'slam', 80);
      expect(p1.x).toBeGreaterThan(0);
      expect(p1.x).toBeLessThanOrEqual(936);
      expect(p2.x).toBeLessThanOrEqual(960);
    } finally {
      packRegistry.unregisterFighter('test_wheel');
    }
  });

  it('gives every new fighter two different throws, and loads effects only for styles that draw them', () => {
    for (const a of ARCHETYPES) {
      expect(getMoveSpec(`test_${a}`, 'M5').throwStyle).not.toBe(getMoveSpec(`test_${a}`, 'M11').throwStyle);
    }
    expect(throwFxOf(THROW_STYLES.lasso)).toEqual(['rope']);
    expect(throwFxOf(THROW_STYLES.bubble)).toEqual(['bubble']);
    expect(throwFxOf(THROW_STYLES.seoi)).toEqual([]);
  });
});
