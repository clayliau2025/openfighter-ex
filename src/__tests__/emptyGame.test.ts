import { afterEach, describe, expect, it, vi } from 'vitest';
import { fightPacksPlugin } from '../../scripts/vite-plugin-fight-packs';
import { packRegistry } from '../packs/registry';
import { FightingUI } from '../ui/FightingUI';
import { FIGHTERS, buildTestFighter, buildTestVisuals } from './helpers/arena';

afterEach(() => vi.useRealTimers());

describe('games with little or changed content', () => {
  it('has no boss until a pack brings one', () => {
    expect(packRegistry.getBossFighterId()).toBe('');
    packRegistry.compileAndRegisterFighter({ ...buildTestFighter('boss', 'tmp_boss'), isBoss: true }, buildTestVisuals('boss', 'tmp_boss'));
    try {
      expect(packRegistry.getBossFighterId()).toBe('tmp_boss');
    } finally {
      packRegistry.unregisterFighter('tmp_boss');
    }
    expect(packRegistry.getBossFighterId()).toBe('');
  });

  it('replaces a remembered choice that no longer exists and keeps one that does', () => {
    const repair = (FightingUI.prototype as unknown as { repairSelection: (sel: Record<string, string>) => void }).repairSelection;
    const sel = { p1Char: 'removed_fighter', p2Char: FIGHTERS[2], stageId: 'removed_stage', p1Assist: 'removed', p2Assist: '' };
    repair.call({}, sel);
    expect(sel.p1Char).toBe(packRegistry.getFighterOrder()[0]);
    expect(sel.p2Char).toBe(FIGHTERS[2]);
    expect(sel.stageId).toBe(packRegistry.getStageOrder()[0] ?? '');
    expect(packRegistry.getAssistOrder()).toContain(sel.p1Assist);
    expect(packRegistry.getAssistOrder()).toContain(sel.p2Assist);
  });

  it('restarts the dev server only after the settings update has finished, and only once', () => {
    vi.useFakeTimers();
    const restart = vi.fn(async () => {});
    const hook = fightPacksPlugin().handleHotUpdate as unknown as (ctx: unknown) => unknown;
    const change = (file: string) => hook({ file: `${process.cwd()}/${file}`, server: { restart } });
    expect(change('src/main.ts')).toBeUndefined();
    change('game.config.json');
    change('game.config.json');
    expect(restart).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(restart).toHaveBeenCalledTimes(1);
  });
});
