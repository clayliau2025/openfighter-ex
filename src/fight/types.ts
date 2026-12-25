import type { HitFeel } from '../features/hit-feel/hitFeel';
export type FighterId = 0 | 1;
/** Ids come from content packs, so they are open strings rather than a fixed list. */
export type CharacterId = string;
export type StageId = string;
export type CpuDifficulty = 'easy' | 'normal' | 'hard';
export type GameMode = '1p_cpu' | '2p_local' | 'training';

/** 1/256 px fixed-point scale for deterministic cross-browser simulation */
export const FX = 256;

export const STAGE_WIDTH = 960;
export const VIEWPORT_WIDTH = 640;
export const VIEWPORT_HEIGHT = 360;
export const MAX_PLAYER_SEPARATION = 560;

export const SIM_HZ = 48;
export const SUPER_FLASH_TICKS = 22;
export const KO_SLOWMO_TICKS = 24;
export const KO_SLOWMO_SCALE = 0.25;
export const ROUND_SECONDS = 99; // 4752
export const URGENT_TICKS = 15 * SIM_HZ; // 720

export const INPUT_BUFFER_TICKS = 10;
export const JUMP_BUFFER_TICKS = 6;
export const MOTION_WINDOW_SINGLE = 18;
export const MOTION_WINDOW_SUPER = 26;

export const MAX_METER = 3000;
export const EX_METER_COST = 1000;
export const EX_MAX_MODE_COST = 500;
export const SUPER_LV1_METER_COST = 1000;
export const SUPER_METER_COST = 2000;
export const MAX_SUPER_METER_COST = 3000;

export const SUPER_LV1_DMG_MULT = 0.7;
export const SUPER_LV2_DMG_MULT = 1.0;
export const SUPER_LV3_DMG_MULT = 1.42;

export const MAX_GAUGE_MAX = 1000;
export const MAX_MODE_TICKS = 384; // 8.0s @ 48Hz
export const MAX_MODE_DMG_MULT = 1.18;
export const MAX_MODE_SUPER_DMG_MULT = 1.15;
export const MAX_MODE_GUARD_MULT = 1.25;
export const MAX_MODE_SPEED_MULT = 1.1;

/** Numpad notation: 7 8 9 / 4 5 6 / 1 2 3 (6 = screen right) */
export type Dir = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export type Btn = 'LP' | 'MP' | 'HP' | 'LK' | 'MK' | 'HK';

export interface RawInputFrame {
  absDir: Dir;
  held: Record<Btn, boolean>;
  pressed: Record<Btn, boolean>;
  released: Record<Btn, boolean>;
  macroThrow: boolean;
  macroAssist: boolean;
  macroRoll?: boolean;
  maxBurst?: boolean;
}

export type InputMethod = 'motion' | 'normal' | 'macro';

export type NormalMoveId =
  | '5LP' | '5MP' | '5HP' | '5LK' | '5MK' | '5HK'
  | '2LP' | '2MP' | '2HP' | '2LK' | '2MK' | '2HK'
  | 'jLP' | 'jMP' | 'jHP' | 'jLK' | 'jMK' | 'jHK';

export type MoveId =
  | NormalMoveId
  | '6LP'
  | '6MP'
  | '6HP'
  | '6LK'
  | '6MK'
  | '6HK'
  | '4LP'
  | '4MP'
  | '4HP'
  | '4LK'
  | '4MK'
  | '4HK'
  | 'M5'
  | 'M6'
  | 'M7'
  | 'M8'
  | 'M9'
  | 'M10'
  | 'M11'
  | 'M12'
  | 'M13'
  | 'M14P'
  | 'M14K';

export type MoveKind = 'N' | 'P' | 'DP' | 'R' | 'H' | 'S' | 'T';
export type GuardLevel = 'H' | 'M' | 'L' | 'T' | 'UB' | '—';
export type HitStrength = 'light' | 'medium' | 'heavy' | 'special' | 'ex' | 'superMid' | 'superFinal';
export type ProjectileTag =
  'gas'
  | 'lingering'
  | 'pellet'
  | 'sonic'
  | 'super'
  | (string & {});
export type ProjectileKind = string;
export type CancelTag = 'CH' | 'TC' | 'SC' | 'EC' | 'SU';
export type OnHitBehavior = 'stand' | 'launch' | 'knockdown' | 'hardKnockdown' | 'wallBounce' | 'groundBounce';

/** Coordinate rect relative to fighter foot origin, facing right, +y up */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type HurtPart = 'head' | 'body' | 'legs' | 'limb';
export type InvulnFlag = 'strike' | 'throw' | 'projectile' | 'low' | 'antiair' | 'full';

export interface HurtboxDef {
  part: HurtPart;
  rect: Rect;
}

export interface InvulnSpec {
  flags: InvulnFlag[];
  ticks: [number, number];
  exTicks?: [number, number];
  throwInvuln: boolean;
}

export interface JuggleSpec {
  start?: number;
  add: number;
  limit: number;
}

export interface HoldTicksSpec {
  flash?: number[];
  startup: number[];
  active: number[];
  recovery: number[];
  totalTicks: number;
}

export interface ThrowCarry {
  px: number;
  /** Part of the time before the slam (0..1) in which they travel. */
  from: number;
  to: number;
  /** Also on a back throw; otherwise only when the opponent was grabbed in front. */
  always?: boolean;
}

export interface MoveSpec {
  id: MoveId;
  name: string;
  keyframes: number;
  level: GuardLevel;
  kind: MoveKind;
  startup: number;
  active: number;
  recovery: number;
  totalTicks: number;
  flash: number;
  hits: number[];
  hitTicks: number[] | null;
  nonFinalHitstun: number[];
  damage: number;
  maxDamage: number;
  chip: number;
  guardDamage: number;
  meterGain: number;
  hitAdv: number | string | null;
  blockAdv: number | null;
  hitstun: number | null;
  blockstun: number | null;
  cancel: CancelTag[];
  cancelWindow: [number, number] | null;
  onHit: OnHitBehavior | null;
  pushbackHit: number | null;
  pushbackBlock: number | null;
  juggle: JuggleSpec | null;
  invuln: InvulnSpec | null;
  lowProfile: { ticks: [number, number]; heightScale: number } | null;
  wallBonus: { withinPx: number; moveMul: number; damageAdd: number } | null;
  throwBoxExtension: number | null;
  /** Throws only: ticks from the grab to the slam. Recovery after the slam stays the same. */
  throwImpactTick?: number;
  /** Throws only: choreography from src/render/throwStyles.ts, which also sets the two timings around it. */
  throwStyle?: string;
  /** Throws only: both fighters travel this far towards the landing side while the throw plays. */
  throwCarry?: ThrowCarry;
  techWindow: number | null;
  reach: number;
  /** Optional explicit hitbox override (e.g., 2HP anti-air, jMK cross-up) */
  hitboxOverride?: Rect;
  /** Optional override for HitStrength tier (used to distinguish light / medium / heavy normals) */
  strengthOverride?: HitStrength;
  /** Optional strength-button overrides (e.g., L/M/H fireball variants) */
  variants?: Partial<Record<'L' | 'M' | 'H', Partial<MoveSpec>>>;
  /** Explicitly controls whether advancing strike can cross up (false = pushbox remains active) */
  allowCrossup?: boolean;
  /** Placeholder slot disabled in v2.0 (deferred to v2.1 per P1-6) */
  disabled?: boolean;
  /** Requires holding [4] back charge (22t) before pressing [6] + P/K */
  chargeRequired?: boolean;
  /** Explicitly allows Call-Cancel into Assist upon contact */
  /** Visual telegraph hint for overhead command normals */
  isOverhead?: boolean;
  /** Optional strike armor hits & active tick window [start, end] */
  armorHits?: number;
  armorWindow?: [number, number];
  /** Optional guard/projectile-clash point window [start, end] */
  guardPointWindow?: [number, number];
  /** Data-driven horizontal/arc movement during command normals & charge moves */
  motionDisplacement?: {
    startTick: number;
    endTick: number;
    dxPerTick: number;
    dyPeak?: number;
  };
  /** Data-driven single/multi-projectile launch spec (used by M14P charge moves) */
  spawnProjectile?: {
    kind: ProjectileKind;
    vx: number;
    vy?: number;
    width: number;
    height: number;
    durability: number;
    lifeTicks: number;
    fireTick?: number;
    count?: number;
  };
  meterCost: number;
  /** Optional pause, shake and sparks of this move; see src/features/hit-feel/hitFeel.ts */
  feel?: HitFeel;
  holdTicks: HoldTicksSpec;
  note: string;
}

export interface TargetComboStep {
  from: MoveId;
  to: MoveId;
  cancelWindow?: [number, number];
  requireContact: boolean;
  allowOnBlock?: boolean;
  dmgScale?: number;
  meterScale?: number;
  onFinalHit?: OnHitBehavior;
  finalCancel?: CancelTag[];
  finalBlockAdv?: number;
  finalHitstun?: number;
  finalBlockstun?: number;
}

export interface TargetComboRoute {
  id: string;
  name: string;
  sequence: MoveId[];
  steps: TargetComboStep[];
}

export interface MobilitySpec {
  walkFwd: number;
  walkBack: number;
  dashFwd: { ticks: number; dist: number };
  dashBack: { ticks: number; dist: number; invulnTicks: number };
  prejump: number;
  airTicks: number;
  jumpHeight: number;
  gravity: number;
  jumpVy0: number;
  jumpFwd: number;
  jumpBack: number;
  landingLag: number;
}

export interface HurtboxSpec {
  w: number;
  h: number;
  push: number;
  head: [number, number];
  body: [number, number];
  legs: [number, number];
}

export interface CharacterSpec {
  id: CharacterId;
  name: string;
  hp: number;
  guardMax: number;
  meterMult: number;
  mobility: MobilitySpec;
  hurtbox: HurtboxSpec;
  moves: Record<MoveId, MoveSpec>;
  targetCombos?: TargetComboRoute[];
}

export interface HitWindow {
  hitGroup: number;
  startTick: number;
  endTick: number;
  rect: Rect;
  guardLevel: Exclude<GuardLevel, '—'>;
  strength: HitStrength;
  damage: number;
  chip: number;
  guardDamage: number;
  meterGainHit: number;
  meterGainBlock: number;
  hitstun: number;
  blockstun: number;
  pushbackHit: number;
  pushbackBlock: number;
  onHit: OnHitBehavior;
  launch?: { vx: number; vy: number };
  juggle: JuggleSpec | null;
}

export interface ParsedCommand {
  moveId: MoveId;
  inputMethod: InputMethod;
  isEX: boolean;
  superLevel: 0 | 1 | 2 | 3;
  isThrow: boolean;
  throwDirection: 1 | -1;
  crouchVariant: boolean;
  strengthButton?: 'L' | 'M' | 'H';
  priority: number;
  localTick: number;
}

export type FighterActionState =
  | 'IDLE'
  | 'WALK_FWD'
  | 'WALK_BACK'
  | 'DASH_FWD'
  | 'DASH_BACK'
  | 'ROLL_FWD'
  | 'ROLL_BACK'
  | 'PREJUMP'
  | 'AIRBORNE'
  | 'LANDING'
  | 'CROUCH'
  | 'GUARD_STAND'
  | 'GUARD_CROUCH'
  | 'GUARD_STUN'
  | 'GUARD_CRUSH'
  | 'ATTACK'
  | 'SPECIAL'
  | 'EX_SPECIAL'
  | 'SUPER'
  | 'THROW_STARTUP'
  | 'THROW_WHIFF'
  | 'THROW_EXEC'
  | 'THROW_TECH'
  | 'HITSTUN'
  | 'LAUNCHED'
  | 'KNOCKDOWN_FALL'
  | 'KNOCKDOWN_LIE'
  | 'WAKEUP'
  | 'KO_FALL'
  | 'INTRO_POSE'
  | 'COUNTER_STANCE'
  | 'COUNTER_STRIKE'
  | 'WIN_POSE';

export interface FighterRuntime {
  id: FighterId;
  characterId: CharacterId;
  isCpu: boolean;
  useAltColor: boolean;

  // Fixed-point position & velocity (1/256 px)
  xFx: number;
  yFx: number;
  vxFx: number;
  vyFx: number;
  /** Integer pixel coordinates derived from xFx / yFx for rendering */
  x: number;
  y: number;
  /** Previous tick pixel coordinates for 48Hz -> 60/120Hz render interpolation */
  prevX: number;
  prevY: number;
  facing: 1 | -1;
  jumpDir: -1 | 0 | 1;
  jumpOriginSide: -1 | 1;

  // Core combat pools
  hp: number;
  maxHp: number;
  guard: number;
  maxGuard: number;
  guardRegenDelay: number;
  meter: number;
  maxGauge: number;
  maxModeTicks: number;

  // State machine & clocks
  state: FighterActionState;
  stateTick: number;
  localTick: number;

  // Active move tracking
  currentMoveId: MoveId | null;
  currentMoveIsEX: boolean;
  currentMoveSuperLevel: 0 | 1 | 2 | 3;
  crossoverSuperActive?: boolean;
  crossoverAssistId?: AssistId | null;
  currentMoveInputMethod: InputMethod;
  currentMoveCrouchVariant: boolean;
  currentMoveStrength?: 'L' | 'M' | 'H';
  moveTick: number;
  flashTick: number;
  currentKeyframe: number; // 1-based F1..F36
  currentAnimPhase?: 'flash' | 'startup' | 'active' | 'recovery';
  skipStartupDrawings: boolean;
  hasContacted: boolean;
  hitGroupsUsed: Set<number>;

  // Stun & freeze
  hitstunTicks: number;
  blockstunTicks: number;
  hitstopTicks: number;
  hitShakeOffset: number;
  hitShakeAmp?: number;
  hitZone?: 'head' | 'body' | 'legs';
  guardCrushTicks: number;
  isCrouchHeld: boolean;
  guardGraceTicks: number;
  lastGuardPosture: 'stand' | 'crouch' | null;

  // Knockdown & Juggle
  knockdownPhaseTick: number;
  isHardKnockdown: boolean;
  groundBounceCount: number;
  juggleCount: number;
  wallBounceUsed: boolean;

  // Combo state (attacker side)
  comboChainCount: number;
  comboRankUsed: number;
  exCancelUsedInCombo: boolean;
  tcActiveRouteId?: string | null;
  tcStepIndex?: number;
  tcUsedInComboMask?: number;
  currentTcDmgScale?: number;
  currentTcMeterScale?: number;
  currentTcRouteStep?: TargetComboStep | null;
  // Combo state (defender side)
  comboCountOnMe: number;
  comboMoveIndexOnMe: number;
  comboScaleOnMe: number;
  comboStarterIsLight?: boolean;
  isPunishCounter?: boolean;
  crumpleTicks?: number;
  // Input & Cancel Presentation Hooks (for Render/UI)
  chargeBackTicks?: number;
  chargeReadyRatio?: number;

  lastPushDir: 1 | -1;

  // Character-specific & status timers
  slowTimer: number;          // -20% walk speed while > 0
  wallBonusActive: boolean;   // Wall-kick bonus (`wallBonus`) armed
  superArmorHits: number;     // Remaining armored hits
  zoneBuffTicks: number;      // +10% damage & +8% walkFwd while > 0

  // Throw & wakeup protection
  throwTargetId: FighterId | null;
  throwDir: 1 | -1;
  throwTechTimer: number;
  throwSequenceTotalTicks: number;
  throwImpactTick?: number;
  throwCarryFx?: number;
  throwImpactApplied?: boolean;
  postStunThrowProtectTicks: number;
  postWakeupThrowProtectTicks: number;

  /** Zero-GC per-fighter state scratchpad (8 ints) for behavior.ts escape-hatch hooks */
  customVars: Int32Array;

  // Active collision boxes in world-space (for debug/renderer/AI)
  activePushbox: Rect;
  activeHurtboxes: HurtboxDef[];
  activeHitboxes: HitWindow[];
  activeProximityGuard: Rect | null;
  activeThrowBox: Rect | null;
}

export interface ProjectileRuntime {
  id: number;
  ownerId: FighterId;
  moveId: 'M6' | 'M9' | 'M10' | 'M13' | 'M14P' | 'M14K';
  kind: ProjectileKind;
  tags: ProjectileTag[];
  durability: number;
  nullifies: ProjectileTag[];
  nonClashing?: boolean;
  xFx: number;
  yFx: number;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vxFx: number;
  vyFx: number;
  gravityFx?: number;
  groundBounce?: boolean;
  spinTick?: number;
  dotIntervalTicks?: number;
  dotTimer?: number;
  dotDamageDealt?: number;
  dotMaxDamage?: number;
  noHitstun?: boolean;
  width: number;
  height: number;
  lifeTicks: number;
  maxLifeTicks: number;
  hitstopTicks: number;
  damage: number;
  chip: number;
  guardDamage: number;
  meterGain: number;
  hitstun: number;
  blockstun: number;
  pushbackHit: number;
  pushbackBlock: number;
  guardLevel: Exclude<GuardLevel, '—'>;
  strength: HitStrength;
  inputMethod: InputMethod;
  isEX: boolean;
  slowTicks?: number;
  hitUsers: Set<FighterId>;
  fromAssist?: AssistId;
  crossoverBonus?: boolean;
}

/** Floor area that slows the opponent of its owner (assist `leavesSlowZone`). */
export interface SlowZoneRuntime {
  ownerId: FighterId;
  x: number;
  width: number;
  remainingTicks: number;
}

export interface PushbackJob {
  targetId: FighterId;
  sourceId: FighterId;
  totalFx: number;
  durationTicks: number;
  elapsed: number;
  transferToSource: boolean;
  snap?: boolean;
}

export type VfxEvent =
  | {
      type: 'hit_spark';
      level: 1 | 2 | 3 | 4 | 5 | 6;
      strength?: HitStrength;
      facing?: 1 | -1;
      x: number;
      y: number;
      counter?: boolean;
      punishCounter?: boolean;
      isGuardLow?: boolean;
      characterId?: CharacterId;
      feel?: HitFeel;
    }
  | { type: 'punish_counter'; attackerId: FighterId; defenderId: FighterId; x: number; y: number; strength?: HitStrength }
  | { type: 'cancel_flash'; fighterId: FighterId; kind: 'tc' | 'sc' | 'assist'; x: number; y: number }
  | { type: 'charge_ready'; fighterId: FighterId; x: number; y: number }
  | { type: 'guard_cancel_assist'; ownerId: FighterId; assistId: AssistId; x: number; y: number }
  | { type: 'assist_ready_ring'; ownerId: FighterId; assistId: AssistId; x: number; y: number }
  | { type: 'afterimage'; fighterId: FighterId; color: string; isEX: boolean; x: number; y: number; facing: 1 | -1; keyframe: number }
  | { type: 'smear'; fighterId: FighterId; color: string; x: number; y: number; facing: 1 | -1 }
  | { type: 'super_flash'; casterId: FighterId; characterId: CharacterId; moveName: string; superLevel: 1 | 2 | 3 }
  | { type: 'max_burst'; fighterId: FighterId; x: number; y: number }
  | { type: 'ko_burst'; winnerId: FighterId | null; loserId: FighterId | null; loserChar: CharacterId | null; isPerfect: boolean; isTimeOver: boolean }
  | { type: 'wall_bounce'; x: number; y: number }
  | { type: 'guard_crush'; fighterId: FighterId; x: number; y: number }
  | { type: 'counter_parry'; defenderId: FighterId; attackerId: FighterId; x: number; y: number }
  | { type: 'ground_impact'; fighterId: FighterId; x: number; y: number; heavy: boolean }
  | { type: 'tech_throw'; x: number; y: number }
  | { type: 'assist_spawn'; ownerId: FighterId; assistId: AssistId; moveName: string; x: number; y: number; facing: 1 | -1 }
  | { type: 'assist_exit'; ownerId: FighterId; assistId: AssistId; x: number; y: number }
  | { type: 'assist_interrupt'; ownerId: FighterId; assistId: AssistId; x: number; y: number }
  | { type: 'assist_heal'; ownerId: FighterId; assistId: AssistId; x: number; y: number; healHp: number; healGuard: number }
  | { type: 'assist_callout'; ownerId: FighterId; assistId: AssistId; text: string; x: number; y: number }
  | { type: 'crossover_super'; casterId: FighterId; assistId: AssistId; title: string; callout: string; x: number; y: number; facing: 1 | -1 }
  | { type: 'floor_glow'; color: string; x: number; width: number; intensity: number }
  | { type: 'dust'; x: number; y: number; facing: 1 | -1 }
  /** One-shot clip declared in a pack's fighter.visuals.json, fired by `onTickFx.vfxClipId` */
  | { type: 'pack_clip'; clipId: string; x: number; y: number; facing: 1 | -1; scale: number }
  | { type: 'roll_dodge'; fighterId: FighterId; x: number; y: number; facing: 1 | -1; dir: 1 | -1; guardCancel?: boolean }
  | { type: 'projectile_break'; tags: ProjectileTag[]; kind?: ProjectileKind; x: number; y: number };

export type AudioEventType =
  'hit_light'
  | 'hit_medium'
  | 'hit_heavy'
  | 'hit_counter'
  | 'guard_block'
  | 'guard_crush'
  | 'attack_whoosh'
  | 'throw_grab'
  | 'command_throw'
  | 'counter_parry'
  | 'knockdown_thud'
  | 'voice_round1'
  | 'voice_round2'
  | 'voice_final_round'
  | 'voice_fight'
  | 'voice_ko'
  | 'voice_perfect'
  | 'voice_counter'
  | 'voice_you_win'
  | 'throw_whiff'
  | 'throw_tech'
  | 'jump'
  | 'dash'
  | 'land'
  | 'ex_flash'
  | 'super_flash'
  | 'ko_slowmo'
  | 'perfect_fanfare'
  | 'round_announce'
  | 'assist_call'
  | 'assist_exit'
  | 'assist_ready'
  | 'assist_interrupt'
  | 'crossover_super'
  | 'punish_counter'
  | 'charge_ready'
  | 'guard_cancel_assist'
  | 'cancel_flash'
  | 'max_burst'
  | 'ui_move'
  | 'ui_confirm'
  | `voice_super_${string}`
  | (string & {})
  // Extra palette for pack moves
  | 'metal_clang'
  | 'hazard_tick'
  | 'fire_shot'
  | 'stone_snap'
  | 'spin_whoosh'
  | 'crowd_cheer'
  | 'ball_bounce'
  | 'wind_shot'
  | 'dice_roll'
  | 'crit_chime'
  | 'blade_slash'
  | 'ink_slash'
  | 'beat_drop'
  | 'cat_meow'
  | 'horn_beep'
  | 'mini_roar'
  | 'dog_bark'
  | 'trap_pop'
  | 'glass_clink'
  | 'finger_snap'
  | 'radar_beep'
  | 'bell_ding'
  | 'spring_snap'
  | 'drum_crash'
  | 'paddle_pop'
  | 'bass_drop'
  | 'roar';

export interface AudioEvent {
  type: AudioEventType;
  x?: number;
  pan?: number;
  pitchScale?: number;
  volume?: number;
}

export interface TrainingInputHistoryEntry {
  seq: number;
  relDir: Dir;
  btns: Btn[];
  macroThrow: boolean;
  holdTicks: number;
}

export interface TrainingConfig {
  autoHeal: boolean;
  infiniteMeter: boolean;
  infiniteAssistCd?: boolean;
}

export type AssistId = string;

export type AssistMoveSlot = 0 | 1 | 2;
export type AssistPhase =
  | 'STANDBY'
  | 'ENTER'
  | 'STARTUP'
  | 'ACTIVE'
  | 'RECOVERY'
  | 'EXIT'
  | 'COOLDOWN';

export interface AssistProjectileConfig {
  count: number;
  fireTicks: number[];
  vx: number;
  vy?: number[];
  width: number;
  height: number;
  durability: number;
  lifeTicks: number;
  nonClashing?: boolean;
  kind?: ProjectileKind;
  damageEach?: number;
  alsoMeleeHit?: boolean;
  leavesSlowZone?: boolean;
  slowTicks?: number;
}

export type AssistControlMode = 'directional' | 'random';

export interface AssistMoveDef {
  id: string;
  slot: AssistMoveSlot;
  name: string;
  kind: 'melee' | 'projectile' | 'antiair' | 'buff';
  roleTag?: string;
  inputHint?: 'N/↓' | '→' | '←';
  guardLevel: Exclude<GuardLevel, '—' | 'T' | 'UB'>;
  strength: 'medium' | 'heavy' | 'special';
  startupTicks: number;
  activeTicks: number;
  recoveryTicks: number;
  hitTicks: number[];
  hits: number[];
  hitboxLocal: Rect;
  damage: number;
  chip: number;
  guardDamage: number;
  hitstun: number;
  blockstun: number;
  pushbackHit: number;
  pushbackBlock: number;
  onHit: OnHitBehavior;
  launch?: { vx: number; vy: number };
  juggle: JuggleSpec | null;
  spawnOffsetX: number;
  spawnOffsetY: number;
  vxPerTick: number;
  vyPerTick?: number;
  armorHits?: number;
  lowProfile?: boolean;
  healHp?: number;
  healGuard?: number;
  healRangePx?: number;
  calloutText?: string;
  projectile?: AssistProjectileConfig;
}

export interface AssistSpec {
  id: AssistId;
  name: string;
  title: string;
  roleSummary?: string;
  crossoverTitle: string;
  crossoverBonusDamage: number;
  cooldownTicks: number;
  enterTicks: number;
  exitTicks: number;
  hurtbox: { w: number; h: number };
  moves: [AssistMoveDef, AssistMoveDef, AssistMoveDef];
}

export interface AssistSlotState {
  ownerId: FighterId;
  assistId: AssistId | null;
  phase: AssistPhase;
  phaseTick: number;
  activeMoveIdx: AssistMoveSlot;
  lastMoveIdx: AssistMoveSlot | null;
  cooldownRemaining: number;
  cooldownMax: number;
  xFx: number;
  yFx: number;
  vxFx: number;
  vyFx: number;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  facing: 1 | -1;
  hitstopTicks: number;
  armorHits: number;
  hasContacted: boolean;
  isInterrupted: boolean;
  isCrossoverFollowup?: boolean;
  isGuardCancel?: boolean;
  counterCallRefunded?: boolean;
  buffApplied: boolean;
  callBufferTicks: number;
  hitGroupsUsedMask: number;
  activeHitboxWorld: Rect;
  hasActiveHitbox: boolean;
  activeHurtboxWorld: Rect;
  hasActiveHurtbox: boolean;
}

export interface FightRules {
  mode: GameMode;
  roundsToWin: 1 | 2 | 3;
  roundSeconds: number;
  infiniteTime: boolean;
  cpuDifficulty: CpuDifficulty;
  p1Char: CharacterId;
  p2Char: CharacterId;
  p1Assist?: AssistId | null;
  p2Assist?: AssistId | null;
  stageId: StageId;
  comebackMeterAid: boolean;
  startingSuperBars?: 0 | 1 | 2 | 3 | 'infinite';
  startingMaxPct?: 0 | 50 | 100;
  assistControlMode?: AssistControlMode;
  isBoss?: boolean;
}

export type RoundPhase = 'INTRO' | 'FIGHT' | 'SUPER_FLASH' | 'KO_SLOWMO' | 'ROUND_END' | 'MATCH_END';

export interface SuperCinematicState {
  active: boolean;
  casterId: FighterId | null;
  victimId: FighterId | null;
  characterId: CharacterId | null;
  tick: number;
  duration: number;
  superLevel: 1 | 2 | 3;
  casterWorldX: number;
  targetWorldX: number;
  facing: 1 | -1;
  comboScale?: number;
  nextHitIndex: number;
  crossoverActive?: boolean;
  crossoverAssistId?: AssistId | null;
  crossoverStartTick?: number;
  crossoverTriggered?: boolean;
  crossoverPhaseTick?: number;
  crossoverHitStage?: number;
}

export interface FightWorld {
  rules: FightRules;
  roundNumber: number;
  roundPhase: RoundPhase;
  phaseTick: number;
  roundTimerTicks: number;
  worldTick: number;
  realTick: number;

  superFlash: {
    active: boolean;
    casterId: FighterId | null;
    moveId: MoveId | null;
    moveName: string;
    ticksRemaining: number;
    superLevel: 1 | 2 | 3;
  };

  superCinematic: SuperCinematicState;
  crossoverWindowOpen: [boolean, boolean];
  punishSlowMoTicks?: number;
  lastHitOutcome?: 'block' | 'normal' | 'counter' | 'punish_counter' | null;

  koSlowMo: {
    ticksRemaining: number;
    accum: number;
    winnerId: FighterId | null;
    isPerfect: boolean;
    isTimeOver: boolean;
  };

  fighters: [FighterRuntime, FighterRuntime];
  assists: [AssistSlotState, AssistSlotState];
  projectiles: ProjectileRuntime[];
  slowZones: SlowZoneRuntime[];
  pushbackJobs: PushbackJob[];
  nextProjectileId: number;

  roundWins: [number, number];
  matchWinner: FighterId | null;
  lastRoundWinner: FighterId | 'draw' | null;

  camera: {
    x: number;
    y: number;
    shakeAmp: number;
    shakeX: number;
    shakeY: number;
  };

  comboHud: [
    { count: number; scalePct: number; displayTicks: number },
    { count: number; scalePct: number; displayTicks: number }
  ];

  vfxEvents: VfxEvent[];
  audioEvents: AudioEvent[];
  rngState: number;
  matchSeed?: number;
  trainingInputHistory?: ReadonlyArray<TrainingInputHistoryEntry>;
  trainingConfig?: TrainingConfig;
}
