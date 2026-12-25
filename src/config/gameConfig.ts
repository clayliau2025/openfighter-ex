import rawConfig from '../../game.config.json';

export type PerformancePreset = 'console_mobile' | 'desktop_hd' | 'unlimited';
export type VramEnforcement = 'error' | 'warn' | 'off';

export interface PerformanceConfig {
  preset: PerformancePreset;
  vramBudgetMB: number | null;
  enforcement: VramEnforcement;
  maxResidentFighters: number;
  maxResidentStages: number;
  maxResidentAssists: number;
  vfxOutSize: number;
  eagerPreloadAll: boolean;
}

export interface GameConfig {
  title: string;
  subtitle: string;
  /** Maker's name on the title screen; leave it out to show none. */
  studio?: string;
  slug: string;
  locale: string;
  activePacks: string[];
  defaults: {
    p1Char: string;
    p2Char: string;
    p1Assist: string;
    p2Assist: string;
    stageId: string;
    bossCharId: string;
  };
  performance: {
    preset: PerformancePreset;
    vramBudgetMB: number | null;
    enforcement: VramEnforcement;
    maxResidentFighters: number;
    maxResidentStages: number;
    maxResidentAssists: number;
    vfxOutSize: number;
  };
}

export const VRAM_PRESET_STORAGE_KEY = 'ofex_vram_preset_v1';

export const PERFORMANCE_PRESETS: Record<PerformancePreset, PerformanceConfig> = {
  console_mobile: {
    preset: 'console_mobile',
    vramBudgetMB: 112,
    enforcement: 'error',
    maxResidentFighters: 2,
    maxResidentStages: 1,
    maxResidentAssists: 2,
    vfxOutSize: 192,
    eagerPreloadAll: false,
  },
  desktop_hd: {
    preset: 'desktop_hd',
    vramBudgetMB: 512,
    enforcement: 'warn',
    maxResidentFighters: 6,
    maxResidentStages: 3,
    maxResidentAssists: 7,
    vfxOutSize: 256,
    eagerPreloadAll: false,
  },
  unlimited: {
    preset: 'unlimited',
    vramBudgetMB: null,
    enforcement: 'off',
    maxResidentFighters: 99,
    maxResidentStages: 99,
    maxResidentAssists: 99,
    vfxOutSize: 256,
    eagerPreloadAll: true,
  },
};

export const GAME_CONFIG: GameConfig = rawConfig as GameConfig;

function isPerformancePreset(value: unknown): value is PerformancePreset {
  return value === 'console_mobile' || value === 'desktop_hd' || value === 'unlimited';
}

function readRuntimePresetOverride(): PerformancePreset | null {
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      const q = new URLSearchParams(window.location.search).get('vram');
      if (isPerformancePreset(q)) return q;
    }
  } catch {
    // Ignore non-browser environments
  }

  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem(VRAM_PRESET_STORAGE_KEY);
      if (isPerformancePreset(stored)) return stored;
    }
  } catch {
    // Ignore storage denial
  }

  return null;
}

export function getActivePerformancePreset(): PerformancePreset {
  const override = readRuntimePresetOverride();
  if (override) return override;
  return isPerformancePreset(GAME_CONFIG.performance?.preset)
    ? GAME_CONFIG.performance.preset
    : 'console_mobile';
}

export function getActivePerformanceConfig(): PerformanceConfig {
  const override = readRuntimePresetOverride();
  if (override) {
    return { ...PERFORMANCE_PRESETS[override] };
  }

  const basePreset = isPerformancePreset(GAME_CONFIG.performance?.preset)
    ? GAME_CONFIG.performance.preset
    : 'console_mobile';
  const presetDefaults = PERFORMANCE_PRESETS[basePreset];
  const cfg = GAME_CONFIG.performance;

  return {
    preset: basePreset,
    vramBudgetMB: cfg?.vramBudgetMB !== undefined ? cfg.vramBudgetMB : presetDefaults.vramBudgetMB,
    enforcement: cfg?.enforcement ?? presetDefaults.enforcement,
    maxResidentFighters: cfg?.maxResidentFighters ?? presetDefaults.maxResidentFighters,
    maxResidentStages: cfg?.maxResidentStages ?? presetDefaults.maxResidentStages,
    maxResidentAssists: cfg?.maxResidentAssists ?? presetDefaults.maxResidentAssists,
    vfxOutSize: cfg?.vfxOutSize ?? presetDefaults.vfxOutSize,
    eagerPreloadAll: presetDefaults.eagerPreloadAll,
  };
}

export function setPerformancePresetOverride(preset: PerformancePreset | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (preset === null) {
      localStorage.removeItem(VRAM_PRESET_STORAGE_KEY);
    } else if (isPerformancePreset(preset)) {
      localStorage.setItem(VRAM_PRESET_STORAGE_KEY, preset);
    }
  } catch {
    // Ignore storage denial
  }
}
