import { afterEach, describe, expect, it } from 'vitest';
import { AudioEngine } from '../audio/AudioEngine';
import {
  getActivePerformanceConfig,
  getActivePerformancePreset,
  PERFORMANCE_PRESETS,
  setPerformancePresetOverride,
} from '../config/gameConfig';
import { FightAI } from '../fight/ai';
import { getCharacterSpec } from '../fight/frameData';
import { FightSimulator } from '../fight/simulation';
import { packRegistry } from '../packs/registry';
import { STAGE } from './helpers/arena';

const baselineFighters = packRegistry.getFighterOrder().length; // includes packs the creator switched on

describe('game settings, content registry and site access', () => {
  afterEach(() => {
    packRegistry.unregisterFighter('custom_hero_01');
    setPerformancePresetOverride(null);
  });

  it('exposes the 3 VRAM presets with expected budgets and resident caps', () => {
    expect(PERFORMANCE_PRESETS.console_mobile).toMatchObject({
      preset: 'console_mobile',
      vramBudgetMB: 112,
      enforcement: 'error',
      maxResidentFighters: 2,
      maxResidentStages: 1,
      maxResidentAssists: 2,
      vfxOutSize: 192,
      eagerPreloadAll: false,
    });

    expect(PERFORMANCE_PRESETS.desktop_hd).toMatchObject({
      preset: 'desktop_hd',
      vramBudgetMB: 512,
      enforcement: 'warn',
      maxResidentFighters: 6,
      maxResidentStages: 3,
      maxResidentAssists: 7,
      vfxOutSize: 256,
      eagerPreloadAll: false,
    });

    expect(PERFORMANCE_PRESETS.unlimited).toMatchObject({
      preset: 'unlimited',
      vramBudgetMB: null,
      enforcement: 'off',
      maxResidentFighters: 99,
      maxResidentStages: 99,
      maxResidentAssists: 99,
      vfxOutSize: 256,
      eagerPreloadAll: true,
    });

    expect(getActivePerformancePreset()).toBe('console_mobile');
    expect(getActivePerformanceConfig().vramBudgetMB).toBe(112);
  });

  it('dynamically registers custom_hero_01 across order, theme CSS, AudioEngine, and FightAI, then unregisters cleanly', () => {
    expect(packRegistry.hasFighter('custom_hero_01')).toBe(false);

    const clonedSpec = {
      ...getCharacterSpec('test_shoto'),
      id: 'custom_hero_01',
      name: '自創戰士',
    };

    packRegistry.registerFighter({
      id: 'custom_hero_01',
      packId: 'test-pack',
      spec: clonedSpec,
      theme: {
        accent: '#38bdf8',
        bg1: '#0c4a6e',
        bg2: '#082f49',
        glow: 'rgba(56, 189, 248, 0.5)',
      },
      audio: {
        stingerSfx: 'metal_clang',
        voiceUrl: './packs/test-pack/custom_hero_01.mp3',
        superVoiceUrl: './packs/test-pack/super_custom_hero_01.mp3',
      },
      aiPolicy: {
        archetype: 'balanced',
        projMove: 'M6',
        aaMove: 'M7',
        cmdThrowMove: 'M11',
        midRangeMoves: ['M8', 'M13'],
        hasCounterStance: true,
        preferredMinRange: 90,
        preferredMaxRange: 190,
      },
    });

    expect(packRegistry.hasFighter('custom_hero_01')).toBe(true);
    expect(packRegistry.getFighterOrder()).toHaveLength(baselineFighters + 1);
    expect(packRegistry.getFighterOrder()).toContain('custom_hero_01');

    const css = packRegistry.buildThemeCssString();
    expect(css).toContain('.theme-test_shoto');
    expect(css).toContain('.theme-custom_hero_01');
    expect(css).toContain('--char-accent: #38bdf8;');

    const audio = new AudioEngine();
    expect(audio.getCharStingerSfx('custom_hero_01')).toBe('metal_clang');
    expect(audio.getCharStingerSfx('unknown_fighter_xyz')).toBe('ui_confirm');
    expect(audio.resolveVoiceUrl('custom_hero_01')).toBe('./packs/test-pack/custom_hero_01.mp3');
    expect(audio.resolveVoiceUrl('super_custom_hero_01')).toBe('./packs/test-pack/super_custom_hero_01.mp3');
    expect(() => audio.playEvents([{ type: 'voice_super_custom_hero_01' }])).not.toThrow();

    // Run FightAI for 120 ticks with custom_hero_01 using its registered spec & aiPolicy
    const sim = new FightSimulator({
      mode: '1p_cpu',
      p1Char: 'test_shoto',
      p2Char: 'test_grappler',
      stageId: STAGE,
      roundsToWin: 2,
      roundSeconds: 99,
      infiniteTime: false,
      comebackMeterAid: true,
      cpuDifficulty: 'hard',
    });
    sim.world.fighters[1].characterId = 'custom_hero_01';
    const ai = new FightAI(1, 'hard', 42);
    for (let t = 0; t < 120; t++) {
      const input = ai.decide(sim.world);
      expect(input.absDir).toBeGreaterThanOrEqual(1);
      expect(input.absDir).toBeLessThanOrEqual(9);
      if (t % 30 === 0) {
        sim.world.fighters[0].state = 'COUNTER_STANCE';
      } else {
        sim.world.fighters[0].state = 'IDLE';
      }
      sim.world.worldTick++;
    }

    // Unregistering leaves nothing behind
    expect(packRegistry.unregisterFighter('custom_hero_01')).toBe(true);
    expect(packRegistry.hasFighter('custom_hero_01')).toBe(false);
    expect(packRegistry.getFighterOrder()).toHaveLength(baselineFighters);
    expect(packRegistry.buildThemeCssString()).not.toContain('.theme-custom_hero_01');
  });
});
