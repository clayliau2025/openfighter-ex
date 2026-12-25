import type {
  AudioEventType,
  CharacterId,
  CharacterSpec,
  FighterActionState,
  MoveId,
  MoveSpec,
} from './types';

export interface CinematicSuperBeat {
  tick: number;
  damage: number;
  strength: 'light' | 'medium' | 'heavy' | 'superMid' | 'superFinal';
  isFinal?: boolean;
  sfx?: AudioEventType;
  sfxPitch?: number;
  /** Clip declared in the fighter's `vfxClips`. */
  vfxClipId?: string;
}

export interface CinematicSuperScript {
  duration: number;
  openerDamage: number;
  beats: ReadonlyArray<CinematicSuperBeat>;
}

/**
 * 命中確認電影級大絕節拍表（simulation world.superCinematic.tick === VFX activeSuperVfx.tick）
 * 起手必須實戰命中非防禦才啟動，演出期間完全凍結雙方操作／移動／飛行道具，每擊與動畫動作 1:1 扣血。
 */
const DYNAMIC_CHAR_SPECS = new Map<string, CharacterSpec>();
const DYNAMIC_ANIM_HOLDS = new Map<string, { idle?: number[]; walkFwd?: number[]; walkBack?: number[] }>();
const DYNAMIC_CINEMATIC_SCRIPTS = new Map<string, CinematicSuperScript>();

export function registerDynamicCharacterData(
  id: CharacterId,
  spec: CharacterSpec,
  animHolds?: { idle?: number[]; walkFwd?: number[]; walkBack?: number[] },
  cinematicScript?: CinematicSuperScript
): void {
  DYNAMIC_CHAR_SPECS.set(id, spec);
  if (animHolds) DYNAMIC_ANIM_HOLDS.set(id, animHolds);
  if (cinematicScript) DYNAMIC_CINEMATIC_SCRIPTS.set(id, cinematicScript);
}

export function unregisterDynamicCharacterData(id: CharacterId): void {
  DYNAMIC_CHAR_SPECS.delete(id);
  DYNAMIC_ANIM_HOLDS.delete(id);
  DYNAMIC_CINEMATIC_SCRIPTS.delete(id);
}

export function getCinematicSuperScript(charId: string): CinematicSuperScript | null {
  return (
    DYNAMIC_CINEMATIC_SCRIPTS.get(charId) ??
    null
  );
}

export function getCharacterSpec(charId: CharacterId): CharacterSpec {
  return DYNAMIC_CHAR_SPECS.get(charId)!;
}

export function getMoveSpec(charId: CharacterId, moveId: MoveId): MoveSpec {
  return getCharacterSpec(charId).moves[moveId];
}

/**
 * Resolves the 1-based animation keyframe index (F1..F18) for the current tick.
 * Note: `skipStartupDrawings` visually omits F1 by merging its holdTicks into F2
 * while preserving total simulated startup ticks identically to Frame Data.
 */
export function resolveKeyframeAtTick(
  move: MoveSpec,
  tick: number,
  inFlash: boolean,
  skipStartupDrawings: boolean
): { keyframe: number; phase: 'flash' | 'startup' | 'active' | 'recovery' } {
  const { flash, startup, active, recovery } = move.holdTicks;
  if (inFlash && flash && flash.length > 0) {
    let acc = 0;
    for (let i = 0; i < flash.length; i++) {
      acc += flash[i];
      if (tick <= acc) return { keyframe: i + 1, phase: 'flash' };
    }
    return { keyframe: flash.length, phase: 'flash' };
  }

  const flashCount = flash ? flash.length : 0;
  let effectiveStartup = startup;
  if (skipStartupDrawings && startup.length >= 2) {
    effectiveStartup = [0, startup[0] + startup[1], ...startup.slice(2)];
  }

  let acc = 0;
  for (let i = 0; i < effectiveStartup.length; i++) {
    acc += effectiveStartup[i];
    if (tick <= acc) {
      return { keyframe: flashCount + i + 1, phase: 'startup' };
    }
  }
  for (let i = 0; i < active.length; i++) {
    acc += active[i];
    if (tick <= acc) {
      return { keyframe: flashCount + startup.length + i + 1, phase: 'active' };
    }
  }
  for (let i = 0; i < recovery.length; i++) {
    acc += recovery[i];
    if (tick <= acc) {
      return { keyframe: flashCount + startup.length + active.length + i + 1, phase: 'recovery' };
    }
  }

  const totalKeyframes = flashCount + startup.length + active.length + recovery.length;
  return { keyframe: Math.max(1, totalKeyframes), phase: 'recovery' };
}

/** Defaults for fighters whose manifest does not set `animHolds`. */
const DEFAULT_IDLE_HOLDS = [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4];
const DEFAULT_WALK_FWD_HOLDS = [4, 4, 4, 4, 4, 4];
const DEFAULT_WALK_BACK_HOLDS = [5, 5, 5, 5, 5, 5];

function resolveCycleIndex(holds: number[], tick: number): number {
  const total = holds.reduce((a, b) => a + b, 0);
  const t = ((tick - 1) % total + total) % total;
  let acc = 0;
  for (let i = 0; i < holds.length; i++) {
    acc += holds[i];
    if (t < acc) return i + 1;
  }
  return 1;
}

/** Resolves keyframe index (1-based) for non-move states (B1..B4) */
export function computeBasicAnimKeyframe(
  charId: CharacterId,
  state: FighterActionState,
  stateTick: number
): number {
  switch (state) {
    case 'IDLE':
      return resolveCycleIndex(
        DYNAMIC_ANIM_HOLDS.get(charId)?.idle ?? DEFAULT_IDLE_HOLDS,
        Math.max(1, stateTick)
      );
    case 'WALK_FWD':
      return resolveCycleIndex(
        DYNAMIC_ANIM_HOLDS.get(charId)?.walkFwd ?? DEFAULT_WALK_FWD_HOLDS,
        Math.max(1, stateTick)
      );
    case 'WALK_BACK': {
      const idx = resolveCycleIndex(
        DYNAMIC_ANIM_HOLDS.get(charId)?.walkBack ?? DEFAULT_WALK_BACK_HOLDS,
        Math.max(1, stateTick)
      );
      return 7 - idx;
    }
    case 'DASH_FWD':
      return Math.min(4, Math.floor((Math.max(1, stateTick) - 1) / 5) + 1);
    case 'DASH_BACK': {
      const phase = Math.min(4, Math.floor((Math.max(1, stateTick) - 1) / 5) + 1);
      return [2, 3, 5, 6][phase - 1] ?? 2;
    }
    case 'PREJUMP':
    case 'LANDING':
      return 1;
    case 'AIRBORNE': {
      const t = Math.max(1, stateTick);
      const air = getCharacterSpec(charId).mobility.airTicks;
      if (t < air * 0.42) return t < air * 0.21 ? 2 : 3;
      if (t <= air * 0.56) return 4;
      return t < air * 0.78 ? 5 : 6;
    }
    case 'CROUCH':
      return 2;
    case 'GUARD_STAND':
    case 'GUARD_STUN':
      return 1;
    case 'GUARD_CROUCH':
      return 2;
    case 'GUARD_CRUSH':
      return ((Math.floor(Math.max(0, stateTick - 1) / 6)) % 4) + 1;
    case 'HITSTUN':
      return Math.min(2, 1 + Math.floor(Math.max(0, stateTick - 1) / 6));
    case 'LAUNCHED':
      return ((Math.floor(Math.max(0, stateTick - 1) / 3)) % 4) + 1;
    case 'KNOCKDOWN_FALL':
      return Math.min(9, 1 + Math.floor(Math.max(0, stateTick - 1) / 2));
    case 'KNOCKDOWN_LIE':
      return 10 + ((Math.floor(Math.max(0, stateTick - 1) / 4)) % 10);
    case 'WAKEUP':
      return Math.min(24, 21 + Math.floor(Math.max(0, stateTick - 1) / 3));
    case 'THROW_TECH':
      return 1;
    case 'KO_FALL':
      return Math.min(16, 1 + Math.floor(Math.max(0, stateTick - 1) / 2));
    case 'INTRO_POSE':
      return Math.min(24, 1 + Math.floor(Math.max(0, stateTick - 1) / 4));
    case 'COUNTER_STANCE':
      return ((Math.floor(Math.max(0, stateTick - 1) / 3)) % 8) + 1;
    case 'COUNTER_STRIKE':
      return Math.min(24, 1 + Math.floor(Math.max(0, stateTick - 1) * 1.5));
    case 'WIN_POSE':
      return 1 + ((Math.floor(Math.max(0, stateTick - 1) / 6)) % 12);
    default:
      return 1;
  }
}
