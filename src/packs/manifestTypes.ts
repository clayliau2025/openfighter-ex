import type { CinematicSuperScript } from '../fight/frameData';
import type {
  AssistSpec,
  AudioEventType,
  CharacterId,
  FighterId,
  FighterRuntime,
  FightWorld,
  GuardLevel,
  HurtboxSpec,
  InvulnSpec,
  MobilitySpec,
  MoveId,
  MoveSpec,
  OnHitBehavior,
  ProjectileKind,
  ProjectileTag,
  TargetComboRoute,
} from '../fight/types';
import type {
  AssistUiMeta,
  FighterAiPolicy,
  FighterAudioProfile,
  FighterThemeTokens,
  FighterUiMeta,
  StageSelectInfo,
} from './registry';

export type FighterArchetype = 'shoto' | 'rushdown' | 'zoner' | 'grappler' | 'trickster' | 'boss';

export interface ProjectileVariantDsl {
  vx: number;
  vy?: number;
  gravity?: number;
  width: number;
  height: number;
  durability: number;
  lifeTicks: number;
  damage: number;
  guardDamage?: number;
  chipDamage?: number;
  level?: GuardLevel;
  onHit?: OnHitBehavior;
  launch?: { vx: number; vy: number };
  groundBounce?: boolean;
  slowTicks?: number;
  noHitstun?: boolean;
  spawnsOnEnd?: ProjectileKind;
}

export interface ProjectileDslSpec {
  spawnTick?: number;
  exSpawnTicks?: number[];
  kind: ProjectileKind;
  tags?: ProjectileTag[];
  cap?: number;
  offsetX?: number;
  offsetY?: number;
  variants?: Partial<Record<'L' | 'M' | 'H' | 'EX', ProjectileVariantDsl>>;
}

export interface ExOverrideDslSpec {
  damage?: number;
  guardDamage?: number;
  chipDamage?: number;
  hitTicks?: number[];
  hits?: number[];
  onHit?: OnHitBehavior;
  launch?: { vx: number; vy: number };
  armorHits?: number;
  armorWindow?: [number, number];
  invuln?: InvulnSpec;
  pushbackHit?: number;
  sideSwitchOnHit?: boolean;
}

export interface MoveTickFxDsl {
  tick: number;
  exOnly?: boolean;
  normalOnly?: boolean;
  vfxClipId?: string;
  offsetX?: number;
  offsetY?: number;
  scale?: number;
  sfx?: AudioEventType;
  sfxPitch?: number;
  sfxVolume?: number;
  shake?: number;
  armorSet?: number;
  vxSet?: number;
  vySet?: number;
}

export interface MoveDslSpec extends Partial<MoveSpec> {
  projectileDsl?: ProjectileDslSpec;
  exOverride?: ExOverrideDslSpec;
  onTickFx?: MoveTickFxDsl[];
}

export interface SuperStageSpawnDsl {
  tick: number;
  kind: ProjectileKind;
  vx: number;
  vy?: number;
  width: number;
  height: number;
  damage: number;
  durability?: number;
  lifeTicks: number;
  offsetX?: number;
  offsetY?: number;
  sfx?: AudioEventType;
}

export interface FighterSuperSpec {
  mode: 'action' | 'cinematic';
  durationTicks?: number;
  cinematicScript?: CinematicSuperScript;
  onStageSpawns?: SuperStageSpawnDsl[];
}

export interface FighterManifest {
  packSchemaVersion: 1;
  id: string;
  packId?: string;
  name: string;
  enName: string;
  archetype: FighterArchetype;
  isBoss?: boolean;
  bio?: {
    role?: string;
    story?: string;
    winQuotes?: Partial<Record<CharacterId | 'default', string>>;
    vsTaunt?: string;
    highlights?: string[];
    skills?: Array<{ icon: string; name: string }>;
  };
  stats: {
    hp: number;
    guardMax: number;
    meterMult: number;
    mobility?: Partial<MobilitySpec>;
    hurtbox?: Partial<HurtboxSpec>;
  };
  scaling?: {
    dmgMult?: number;
    guardMult?: number;
    reachMult?: number;
    startupOffset?: number;
  };
  animHolds?: {
    idle?: number[];
    walkFwd?: number[];
    walkBack?: number[];
  };
  moves?: Partial<Record<MoveId, MoveDslSpec>>;
  targetCombos?: TargetComboRoute[];
  superSpec?: FighterSuperSpec;
  audio?: Partial<FighterAudioProfile>;
  aiPolicy?: FighterAiPolicy;
  uiMeta?: FighterUiMeta;
}

export interface FighterBehaviorContext {
  world: FightWorld;
  fighter: FighterRuntime;
  opponent: FighterRuntime;
  fighterId: FighterId;
  nextRng: () => number;
  emitSfx: (type: AudioEventType, pitchScale?: number, volume?: number) => void;
  triggerShake: (amp: number) => void;
}

export interface FighterBehaviorHook {
  onRoundStart?: (ctx: FighterBehaviorContext) => void;
  onMoveStart?: (ctx: FighterBehaviorContext, moveId: MoveId, isEX: boolean) => void;
  onMoveTick?: (ctx: FighterBehaviorContext, moveId: MoveId, moveTick: number, isEX: boolean) => void;
  onHitConfirm?: (
    ctx: FighterBehaviorContext,
    moveId: MoveId,
    outcome: 'block' | 'normal' | 'counter' | 'punish_counter'
  ) => void;
}

export interface ManifestSheetSpec {
  id: string;
  url: string;
  cols: number;
  rows: number;
  rowBounds?: ReadonlyArray<readonly [number, number]>;
  optional?: boolean;
  preKeyed?: boolean;
  isIdleSource?: boolean;
  standRefCell?: number;
  /** Use the scale of this sheet instead of measuring standRefCell, for sheets drawn at one common scale. */
  scaleFrom?: string;
}

export interface ManifestCellRef {
  sheetId: string;
  index: number;
}

export interface ManifestVfxSheetDef {
  id: string;
  url: string;
  cols: number;
  rows: number;
  outSize?: number;
}

export interface ManifestVfxClipDef {
  clipId: string;
  sheetId: string;
  cells: number[];
}

export interface FighterVisualManifest {
  id: string;
  targetHeight?: number;
  portraitUrl?: string;
  heroArtUrl?: string;
  conceptUrls?: string[];
  theme?: FighterThemeTokens;
  sheets: ManifestSheetSpec[];
  frameMap: Record<string, ManifestCellRef[]>;
  v4ExtraPoseMap?: Record<string, ManifestCellRef[]>;
  vfxSheets?: ManifestVfxSheetDef[];
  vfxClips?: ManifestVfxClipDef[];
}

export interface StageManifest {
  packSchemaVersion: 1;
  id: string;
  packId?: string;
  name: string;
  badge: string;
  desc: string;
  source: {
    url: string;
    thumbUrl?: string;
    sx?: number;
    sy?: number;
    sw: number;
    sh: number;
    mode?: 'opaque' | 'sky_cutout';
  };
  topFill?: string;
  visualConfig: {
    horizonY: number;
    groundY: number;
    floorTopY: number;
    reflectionAlpha: number;
    worldWidth?: number;
    viewportWidth?: number;
    viewportHeight?: number;
  };
  depthSpec?: {
    farParallax: number;
    midParallax: number;
    floorTopY: number;
    horizonLineY: number;
    fgParallax: number;
    hazeColor: string;
    hazeAlpha: number;
    fgKind: 'curtain' | 'trees' | 'classroom' | 'pillar' | 'lantern' | 'skyline' | 'chalk' | 'speaker';
  };
  metrics?: {
    groundY: number;
    horizonY: number;
    floorTopY: number;
    reflectionAlpha: number;
    shadowScaleX: number;
    shadowScaleY: number;
  };
  lighting?: {
    shadowRgb: string;
    ambientTint?: string;
    ambientAlpha?: number;
    rimColor?: string;
    rimAlpha?: number;
  };
  bgmTrack?: string;
  bgmUrl?: string;
  selectInfo?: StageSelectInfo;
  thumbUrl?: string;
}

export interface AssistManifest {
  packSchemaVersion: 1;
  id: string;
  packId?: string;
  spec: AssistSpec;
  uiMeta?: AssistUiMeta;
  visuals?: {
    sheetUrl: string;
    portraitUrl?: string;
    targetHeight?: number;
    /** 4x2 flight loop for the partner's shots. Moves use it with `projectile.kind: "<id>_shot"`. */
    vfxUrl?: string;
  };
}
