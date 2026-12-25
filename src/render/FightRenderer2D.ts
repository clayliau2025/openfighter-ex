/**
 * FightRenderer2D.ts
 * OpenFighter EX 640×360 2.5D 像素格鬥 8 層渲染管線與追蹤攝影機
 */

import {
  VfxRenderer2D,
  type FighterId,
  type VfxHitPayload,
  type VfxProjectileRenderItem,
  type VfxSuperFlashState,
  type VfxCrossoverFinaleState,
  type VfxCalloutKind,
} from './VfxRenderer2D';
import type {
  AssistId,
  AssistMoveSlot,
  AssistPhase,
  AssistSlotState,
  FightWorld,
  FighterRuntime,
  ProjectileRuntime,
  HitStrength,
} from '../fight/types';
import type { SlowZoneRuntime, StageId } from '../fight/types';
import { getAssistSpec } from '../fight/assistData';
import { getMoveSpec } from '../fight/frameData';
import type { StageManifest } from '../packs/manifestTypes';
import { packRegistry } from '../packs/registry';
import { assistSpriteAtlas, type AssistSpriteAtlasLike } from './AssistSpriteAtlas';
import { COUNTER_CAMERA, weightOf } from '../features/hit-feel/hitFeel';
import { getThrowStyle, type AttackerCell, type FlowPose, type ThrowFx, type ThrowPose } from './throwStyles';
import { vfxAtlas, type VfxClipId } from './VfxAtlas';

export const LOGICAL_WIDTH = 640;
export const LOGICAL_HEIGHT = 360;
export const STAGE_WIDTH = 960;
export const SPRITE_ORIGIN_X = 48;
export const SPRITE_ORIGIN_Y = 88;

export interface StageVisualMetrics {
  horizonY: number;
  groundY: number;
}

const DEFAULT_STAGE_METRICS: StageVisualMetrics = { horizonY: 170, groundY: 312 };

function getStageMetrics(stageId: StageId): StageVisualMetrics {
  const manifest = packRegistry.getStageManifest(stageId);
  return manifest?.metrics ?? manifest?.visualConfig ?? DEFAULT_STAGE_METRICS;
}

interface StageFighterLightingSpec {
  ambient: string;
  rim: string;
  rimDir: 'top' | 'top-left';
  shadowRgb: string;
}

const DEFAULT_SHADOW_RGB = '15, 23, 42';

const packStageLighting = new WeakMap<StageManifest, StageFighterLightingSpec>();

/** `#RRGGBB` plus opacity, or any CSS colour as written (which then carries its own alpha). */
function toLightColor(color: string | undefined, alpha: number): string {
  if (!color) return 'rgba(0, 0, 0, 0)';
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (!hex) return color;
  const n = parseInt(hex[1], 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Stage lighting on fighters. Every field is filled in: an unset fillStyle would paint fighters black. */
function getStageFighterLighting(stageId: StageId): StageFighterLightingSpec | undefined {
  const manifest = packRegistry.getStageManifest(stageId);
  if (!manifest) return undefined;
  let spec = packStageLighting.get(manifest);
  if (!spec) {
    const l = manifest.lighting;
    spec = {
      ambient: toLightColor(l?.ambientTint, l?.ambientAlpha ?? 0.1),
      rim: toLightColor(l?.rimColor, l?.rimAlpha ?? 0.16),
      rimDir: 'top',
      shadowRgb: l?.shadowRgb ?? DEFAULT_SHADOW_RGB,
    };
    packStageLighting.set(manifest, spec);
  }
  return spec;
}

export interface BoxRect {
  x: number; // 世界座標中心或左緣皆可，以下規定為世界左下或左上座標由呼叫端轉為中心寬高
  y: number;
  w: number;
  h: number;
}

export interface FighterRenderView {
  slot: 1 | 2;
  id: FighterId;
  x: number;
  y: number;
  vy?: number;
  facing: 1 | -1;
  useAltColor: boolean;
  actionState: string;
  moveName?: string;
  animFrameIdx: number;
  animTotalFrames: number;
  animPhase?: 'flash' | 'startup' | 'active' | 'recovery';
  hitZone?: 'head' | 'body' | 'legs' | 'limb' | null;
  hasContacted?: boolean;
  hitstopTicks: number;
  hitShakeAmplitude?: number;
  isHitFlash?: boolean;
  isGuardFlash?: boolean;
  isCrouch?: boolean;
  isCrouchAttack?: boolean;
  isExActive?: boolean;
  isGuardCrush?: boolean;
  isKO?: boolean;
  isZoneActive?: boolean;
  isMaxMode?: boolean;
  knockdownPhaseTick?: number;
  stateTick?: number;
  chargeReadyRatio?: number;
  isPunishCounter?: boolean;
  crumpleTicks?: number;
  isTcFinisher?: boolean;
  isChargeMove?: boolean;
  poseHint?: string;
  /** Position inside the poseHint frames. */
  poseHintIdx?: number;
  poseHintTotal?: number;
  emitAfterimage?: boolean;
  pushboxWidth?: number;
  isThrowExec?: boolean;
  throwTargetId?: 0 | 1 | null;
  throwMoveId?: 'M5' | 'M11' | null;
  throwStyle?: string;
  throwImpactTick?: number;
  /** Progress from the previous to the current tick, 0..1. */
  throwAlpha?: number;
  throwImpactApplied?: boolean;
  throwTotalTicks?: number;
  debugBoxes?: {
    pushbox?: BoxRect;
    hurtboxes?: readonly BoxRect[];
    hitboxes?: readonly BoxRect[];
    throwbox?: BoxRect;
  };
}

/**
 * 4-phase throw choreography keyframe: [t, attX, attY, attAngle, attSqX, attSqY, vicRelX, vicY, vicAngle, vicSqX, vicSqY, vicBehind(0|1)]
 */
type ThrowKf = readonly [number, number, number, number, number, number, number, number, number, number, number, 0 | 1];

interface ThrowChoreoSample {
  active: boolean;
  attackerSlot: 1 | 2;
  victimSlot: 1 | 2;
  attX: number;
  attY: number;
  attAngle: number;
  attSqX: number;
  attSqY: number;
  vicWorldX: number;
  vicY: number;
  vicAngle: number;
  vicSqX: number;
  vicSqY: number;
  vicBehind: boolean;
  progress: number;
  /** Picture of the attacker, or null when that fighter has no throw art. */
  attCell: AttackerCell | null;
  attFacing: 1 | -1;
  /** Cell of the victim's THROWN frames, or -1. */
  vicPose: number;
  vicFacing: 1 | -1;
  /** Victim without throw art: already flat for the landing. */
  vicFlat: boolean;
  /** Point the picture turns around, in its own direction, from the feet. */
  attPivotX: number;
  attPivotY: number;
  vicPivotX: number;
  vicPivotY: number;
  /** Flow throws: middle of both bodies, height above the floor. */
  attMidX: number;
  attMidY: number;
  vicMidX: number;
  vicMidY: number;
  fx: ThrowFx | null;
  /** Size of the magic bubble around the victim, 0 = none. */
  bubble: number;
}

const THROWN_STATES = new Set(['LAUNCHED', 'KO_FALL', 'KNOCKDOWN_FALL']);
/** Direction from the feet to the head in each THROWN cell, degrees clockwise from upright. */
const VICTIM_AXIS = [0, 68, 180, 90] as const;
/** Direction of the attacker's body in a cell as it is drawn, degrees. */
const cellTurn = (cell: AttackerCell, face: 1 | -1): number => (cell === 'lie' ? 90 * face : cell === 'flip' ? 180 : 0);
const DEFAULT_MIDDLE: readonly [number, number] = [0, 40];

/** -180..180 */
const halfTurn = (deg: number): number => ((((deg + 180) % 360) + 360) % 360) - 180;
const victimCell = (rot: number): 0 | 1 | 2 => {
  const lean = Math.abs(halfTurn(rot));
  return lean < 36 ? 0 : lean < 126 ? 1 : 2;
};

/** Smooth curve through key poses: no stop between them, no overshoot, and a hard hit on 'in' poses. */
function flowValue(flow: readonly FlowPose[], i: number, u: number, get: (p: FlowPose) => number): number {
  const a = flow[i];
  const b = flow[i + 1];
  const dt = b.t - a.t;
  const v0 = get(a);
  const v1 = get(b);
  const d = (v1 - v0) / dt;
  let m0 = i === 0 || a.ease === 'in' ? 0 : d;
  if (i > 0 && a.ease !== 'in') {
    const before = (v0 - get(flow[i - 1])) / (a.t - flow[i - 1].t);
    m0 = before * d > 0 ? (2 * before * d) / (before + d) : 0;
  }
  let m1 = b.ease === 'in' ? d * 2 : 0;
  if (b.ease !== 'in' && i + 2 < flow.length) {
    const after = (get(flow[i + 2]) - v1) / (flow[i + 2].t - b.t);
    m1 = after * d > 0 ? (2 * after * d) / (after + d) : 0;
  }
  const u2 = u * u;
  const u3 = u2 * u;
  return v0 * (2 * u3 - 3 * u2 + 1) + v1 * (3 * u2 - 2 * u3) + dt * (m0 * (u3 - 2 * u2 + u) + m1 * (u3 - u2));
}

/** Turn of a victim without THROWN frames, per cell. */
const VICTIM_TURN = [0.1, 1.57, 3.1, 2.4] as const;

/** Fallback motion for fighters without THROW frames: turns their ordinary poses. */
const THROW_CHOREOGRAPHY: Record<'M5' | 'M11', readonly [ThrowKf, ThrowKf, ThrowKf, ThrowKf]> = {
  // Shoulder throw: pull in, lift, slam
  M5: [
    [0.0, 6, 0, 0.08, 1.05, 0.96, 36, 0, -0.08, 1.0, 1.0, 0],
    [0.35, 10, 4, -0.22, 0.94, 1.08, 12, 46, -1.55, 1.02, 0.96, 0],
    [0.72, 16, 12, 0.25, 1.08, 0.94, 24, 58, -2.95, 0.98, 1.02, 1],
    [1.0, 22, 0, 0.36, 1.14, 0.88, 56, 8, -4.4, 1.12, 0.88, 0],
  ],
  // Overhead lift and inverted drop
  M11: [
    [0.0, 8, 0, -0.1, 1.06, 0.95, 34, 6, -0.2, 1.0, 1.0, 0],
    [0.36, 4, 16, -0.26, 0.92, 1.12, 6, 72, -3.14, 0.96, 1.04, 1],
    [0.72, 12, 24, 0.14, 1.04, 0.96, 22, 86, -3.14, 1.0, 1.0, 0],
    [1.0, 20, 0, 0.42, 1.18, 0.84, 52, 4, -4.71, 1.18, 0.82, 0],
  ],
};

export type FightRenderEvent =
  | { type: 'hit_spark'; payload: VfxHitPayload; shakeA0?: number }
  | { type: 'ex_flash'; worldX: number; worldY: number; shakeA0?: number }
  | { type: 'smear'; fighterId: FighterId; worldX: number; worldY: number; facing: 1 | -1; angle?: number; size?: number }
  | { type: 'dust'; worldX: number; facing: 1 | -1; count?: number }
  | { type: 'pack_clip'; clipId: string; worldX: number; worldY: number; facing: 1 | -1; scale: number }
  | { type: 'burst_ring'; worldX: number; worldY: number; color?: string; maxRadius?: number }
  | { type: 'floor_glow'; worldX: number; color: 'green' | 'blue' | 'pink' | 'cyan' | 'orange' | 'gold' | 'purple'; radiusX: number; alpha: number; maxLife?: number }
  | { type: 'callout'; kind: VfxCalloutKind; screenX: number; screenY: number }
  | { type: 'guard_crush_burst'; worldX: number; worldY: number; screenX?: number; screenY?: number; shakeA0?: number }
  | { type: 'counter_parry'; worldX: number; worldY: number; screenX?: number; screenY?: number }
  | { type: 'ground_impact'; worldX: number; heavy: boolean }
  | { type: 'assist_spawn'; assistId: AssistId; worldX: number; worldY: number; facing: 1 | -1 }
  | { type: 'assist_exit'; assistId: AssistId; worldX: number; worldY: number }
  | { type: 'assist_interrupt'; assistId: AssistId; worldX: number; worldY: number }
  | { type: 'assist_heal'; worldX: number; worldY: number; screenX: number; screenY: number; healHp: number }
  | {
      type: 'crossover_super';
      casterId: FighterId;
      assistId: AssistId;
      title: string;
      callout: string;
      worldX: number;
      worldY: number;
      facing: 1 | -1;
      casterPortrait?: HTMLCanvasElement | null;
      assistPortrait?: HTMLCanvasElement | null;
    }
  | { type: 'punish_counter'; worldX: number; worldY: number; screenX: number; screenY: number; strength?: HitStrength }
  | { type: 'cancel_flash'; worldX: number; worldY: number; kind: 'tc' | 'sc' | 'assist' }
  | { type: 'charge_ready'; worldX: number; worldY: number }
  | { type: 'guard_cancel_assist'; assistId: AssistId; worldX: number; worldY: number; screenX: number; screenY: number }
  | { type: 'assist_ready_ring'; ownerId: 0 | 1; worldX: number; worldY: number }
  | { type: 'max_burst'; worldX: number; worldY: number; screenX: number; screenY: number }
  | { type: 'screen_shake'; a0: number };

export interface AssistRenderView {
  slot: 1 | 2;
  assistId: AssistId;
  phase: AssistPhase;
  phaseTick: number;
  activeMoveIdx: AssistMoveSlot;
  moveName: string;
  x: number;
  y: number;
  facing: 1 | -1;
  hitstopTicks: number;
  armorHits: number;
  isInterrupted: boolean;
  isCrossoverFollowup?: boolean;
  isGuardCancel?: boolean;
  alphaFade: number;
  useAltColor: boolean;
  hurtboxW: number;
  hurtboxH: number;
  hasActiveHitbox: boolean;
  debugHitbox: BoxRect;
  hasActiveHurtbox: boolean;
  debugHurtbox: BoxRect;
}

export interface FightWorldRenderView {
  stageId: StageId;
  stageTick?: number;
  fighters: readonly [FighterRenderView, FighterRenderView];
  assists?: readonly [AssistRenderView | null, AssistRenderView | null];
  projectiles: readonly VfxProjectileRenderItem[];
  slowZones?: readonly SlowZoneRuntime[];
  superFlash?: VfxSuperFlashState | null;
  crossoverFinale?: VfxCrossoverFinaleState | null;
  events?: readonly FightRenderEvent[];
}

export interface SpriteAtlasLike {
  getFrameCanvas(
    fighterId: FighterId,
    stateOrMove: string,
    frameIdx: number,
    totalFrames: number,
    useAltColor: boolean,
    animPhase?: 'flash' | 'startup' | 'active' | 'recovery',
  ): HTMLCanvasElement | null;
  getFlashFrameCanvas?(
    fighterId: FighterId,
    stateOrMove: string,
    frameIdx: number,
    totalFrames: number,
    animPhase?: 'flash' | 'startup' | 'active' | 'recovery',
  ): HTMLCanvasElement | null;
  hasFrames?(fighterId: FighterId, key: string): boolean;
  /** Standing height in frame pixels (170 is an average adult). */
  getStandHeight?(fighterId: FighterId): number;
  getSuperPortrait?(fighterId: FighterId, useAltColor: boolean): HTMLCanvasElement | null;
  getSuperFlashBanner?(fighterId: FighterId): HTMLCanvasElement | null;
}

export interface StageRenderer2DLike {
  renderBackground(
    ctx: CanvasRenderingContext2D,
    stageId: StageId,
    cameraX: number,
    cameraY: number,
  ): void;
  renderFloor(
    ctx: CanvasRenderingContext2D,
    stageId: StageId,
    cameraX: number,
    cameraY: number,
  ): void;
}

export interface FightRendererOptions {
  spriteAtlas?: SpriteAtlasLike | null;
  assistAtlas?: AssistSpriteAtlasLike | null;
  stageRenderer?: StageRenderer2DLike | null;
  vfxRenderer?: VfxRenderer2D;
  shakeScale?: number; // 1.0 (開), 0.5 (弱), 0.0 (關)
  showDebugBoxes?: boolean;
  onRenderHud?: (ctx: CanvasRenderingContext2D, world: FightWorldRenderView) => void;
}

export class FightRenderer2D {
  public readonly vfx: VfxRenderer2D;

  private spriteAtlas: SpriteAtlasLike | null;
  private assistAtlas: AssistSpriteAtlasLike | null;
  private stageRenderer: StageRenderer2DLike | null;
  private onRenderHud?: (ctx: CanvasRenderingContext2D, world: FightWorldRenderView) => void;

  private shakeScale: number;
  private showDebugBoxes: boolean;

  private cameraX = 480;
  private cameraY = 0;
  private prevCameraX = 480;
  private prevCameraY = 0;
  private presentationTick = 0;
  private activeStageId: StageId = '';

  // 畫面震動狀態：A(t) = A0 * 0.80^t
  private shakeAmplitude = 0;
  private shakeDir: 'x' | 'y' | 'both' = 'both';
  private shakeRng = 0x13579bdf;
  private isHitstopFrozen = false;

  // Heavy/EX/Counter Contrast Dim, Micro-Zoom Punch & Directional Camera Kick (Zero-Allocation)
  private impactContrastDimTicks = 0;
  private zoomPunch = 1.0;
  private zoomFocusWorldX = 480;
  private zoomFocusWorldY = 48;
  private camKickX = 0;
  private readonly prevHitstopTicks: [number, number] = [0, 0];
  private readonly fighterHitFlashRemain: [number, number] = [0, 0];
  private readonly fighterGuardFlashRemain: [number, number] = [0, 0];
  private readonly prevAnimPhase: [string | undefined, string | undefined] = [undefined, undefined];
  private readonly prevMoveTick: [number, number] = [0, 0];
  private readonly prevKeyframe: [number, number] = [0, 0];
  private readonly prevAssistPhase: [AssistPhase, AssistPhase] = ['STANDBY', 'STANDBY'];
  private readonly scratchAssistViews: [AssistRenderView, AssistRenderView] = [
    {
      slot: 1,
      assistId: '',
      phase: 'STANDBY',
      phaseTick: 0,
      activeMoveIdx: 0,
      moveName: '',
      x: 0,
      y: 0,
      facing: 1,
      hitstopTicks: 0,
      armorHits: 0,
      isInterrupted: false,
      isCrossoverFollowup: false,
      isGuardCancel: false,
      alphaFade: 1,
      useAltColor: false,
      hurtboxW: 38,
      hurtboxH: 54,
      hasActiveHitbox: false,
      debugHitbox: { x: 0, y: 0, w: 0, h: 0 },
      hasActiveHurtbox: false,
      debugHurtbox: { x: 0, y: 0, w: 0, h: 0 },
    },
    {
      slot: 2,
      assistId: '',
      phase: 'STANDBY',
      phaseTick: 0,
      activeMoveIdx: 0,
      moveName: '',
      x: 0,
      y: 0,
      facing: 1,
      hitstopTicks: 0,
      armorHits: 0,
      isInterrupted: false,
      isCrossoverFollowup: false,
      isGuardCancel: false,
      alphaFade: 1,
      useAltColor: true,
      hurtboxW: 46,
      hurtboxH: 64,
      hasActiveHitbox: false,
      debugHitbox: { x: 0, y: 0, w: 0, h: 0 },
      hasActiveHurtbox: false,
      debugHurtbox: { x: 0, y: 0, w: 0, h: 0 },
    },
  ];
  private readonly scratchAssistTuple: [AssistRenderView | null, AssistRenderView | null] = [null, null];
  private prevCrossoverHitStage = 0;
  private readonly scratchCrossoverFinale: VfxCrossoverFinaleState = {
    active: false,
    assistId: '',
    moveSlot: 0,
    moveName: '',
    phaseTick: 0,
    hitStage: 0,
    worldX: 0,
    targetWorldX: 0,
    facing: 1,
    slot: 1,
    frameCanvas: null,
    flashCanvas: null,
    screenX: 320,
    screenY: 294,
    targetScreenX: 320,
  };

  // 預烘焙多段羽化腳底接觸陰影快取（key: `${stageId}:${quantizedW}`）
  private readonly shadowCache = new Map<string, HTMLCanvasElement>();
  // 快取 fallback 背景漸層避免未完成關卡烘焙時每幀 createLinearGradient
  private fallbackBgGrad: CanvasGradient | null = null;
  // 零配置主角環境光 / 輪廓邊緣光合成暫存畫布（懶載入單次配置 240×240）
  private fighterTintCanvas: HTMLCanvasElement | null = null;
  private fighterTintCtx: CanvasRenderingContext2D | null = null;
  private fighterRimCanvas: HTMLCanvasElement | null = null;
  private fighterRimCtx: CanvasRenderingContext2D | null = null;
  // 暫存上一個渲染的攻擊者順序（後手攻擊者繪於上層）
  private frontSlot: 1 | 2 = 2;

  /** Set at the slam and kept until the thrown fighter lies on the ground. */
  private readonly thrown: [boolean, boolean] = [false, false];
  /** Side (towards the landing) where the opponent was grabbed: -1 for a back throw. */
  private grabSide: 1 | -1 = 1;
  /** The last throw dropped the opponent on their back, head away from the thrower. */
  private fallsAway = false;

  private readonly throwChoreoScratch: ThrowChoreoSample = {
    active: false,
    attackerSlot: 1,
    victimSlot: 2,
    attX: 0,
    attY: 0,
    attAngle: 0,
    attSqX: 1,
    attSqY: 1,
    vicWorldX: 0,
    vicY: 0,
    vicAngle: 0,
    vicSqX: 1,
    vicSqY: 1,
    vicBehind: false,
    progress: 0,
    attCell: null,
    attFacing: 1,
    vicPose: -1,
    vicFacing: 1,
    vicFlat: false,
    attPivotX: 0,
    attPivotY: 42,
    vicPivotX: 0,
    vicPivotY: 42,
    attMidX: 0,
    attMidY: 0,
    vicMidX: 0,
    vicMidY: 0,
    fx: null,
    bubble: 0,
  };

  // Zero-Allocation Scratch Buffers
  private readonly scratchProjectiles: VfxProjectileRenderItem[] = [];
  private readonly scratchEvents: FightRenderEvent[] = [];
  private readonly scratchDebugHurtboxes: [BoxRect[], BoxRect[]] = [[], []];
  private readonly scratchDebugHitboxes: [BoxRect[], BoxRect[]] = [[], []];
  constructor(options: FightRendererOptions = {}) {
    this.spriteAtlas = options.spriteAtlas ?? null;
    this.assistAtlas = options.assistAtlas === undefined ? assistSpriteAtlas : options.assistAtlas;
    this.stageRenderer = options.stageRenderer ?? null;
    this.vfx = options.vfxRenderer ?? new VfxRenderer2D();
    this.shakeScale = options.shakeScale ?? 1.0;
    this.showDebugBoxes = options.showDebugBoxes ?? false;
    this.onRenderHud = options.onRenderHud;
  }

  public setShowDebugBoxes(enabled: boolean): void {
    this.showDebugBoxes = enabled;
  }

  public getCameraPosition(): { cameraX: number; cameraY: number } {
    return { cameraX: Math.round(this.cameraX), cameraY: Math.round(this.cameraY) };
  }

  public snapCamera(p1X: number, p2X: number): void {
    const cx = Math.max(320, Math.min(640, (p1X + p2X) / 2));
    this.cameraX = cx;
    this.prevCameraX = cx;
    this.cameraY = 0;
    this.prevCameraY = 0;
  }

  public reset(): void {
    this.cameraX = 480;
    this.prevCameraX = 480;
    this.cameraY = 0;
    this.prevCameraY = 0;
    this.shakeAmplitude = 0;
    this.isHitstopFrozen = false;
    this.impactContrastDimTicks = 0;
    this.zoomPunch = 1.0;
    this.zoomFocusWorldX = 480;
    this.zoomFocusWorldY = 48;
    this.camKickX = 0;
    this.prevHitstopTicks[0] = 0;
    this.prevHitstopTicks[1] = 0;
    this.fighterHitFlashRemain[0] = 0;
    this.fighterHitFlashRemain[1] = 0;
    this.fighterGuardFlashRemain[0] = 0;
    this.fighterGuardFlashRemain[1] = 0;
    this.prevAnimPhase[0] = undefined;
    this.prevAnimPhase[1] = undefined;
    this.prevMoveTick[0] = 0;
    this.prevMoveTick[1] = 0;
    this.prevAssistPhase[0] = 'STANDBY';
    this.prevAssistPhase[1] = 'STANDBY';
    this.scratchAssistTuple[0] = null;
    this.scratchAssistTuple[1] = null;
    this.scratchProjectiles.length = 0;
    this.scratchEvents.length = 0;
    this.vfx.reset();
  }

  public triggerShake(a0: number, dir: 'x' | 'y' | 'both' = 'both'): void {
    if (a0 > this.shakeAmplitude) {
      this.shakeAmplitude = a0;
      this.shakeDir = dir;
    }
  }

  private nextShakeSign(): 1 | -1 {
    let x = this.shakeRng;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.shakeRng = x >>> 0;
    return (this.shakeRng & 1) === 0 ? 1 : -1;
  }

  /**
   * 推進 1 個真實表現時鐘 tick（48Hz）：更新粒子、殘影、Super 粒子與畫面震動衰減
   */
  public stepPresentation(events?: readonly FightRenderEvent[], hitstopMax = 0): void {
    this.presentationTick++;
    if (events) {
      this.consumeEvents(events);
    }
    const inHitstop = hitstopMax > 0;
    this.isHitstopFrozen = inHitstop;
    this.vfx.stepPresentationTick(inHitstop);
    const pendingShake = this.vfx.consumePendingShake();
    if (pendingShake > 0) {
      this.triggerShake(pendingShake);
    }

    if (this.impactContrastDimTicks > 0) {
      this.impactContrastDimTicks--;
    }

    if (!inHitstop) {
      if (this.shakeAmplitude >= 0.5) {
        this.shakeAmplitude *= 0.8;
        if (this.shakeAmplitude < 0.5) this.shakeAmplitude = 0;
      }
      if (this.zoomPunch > 1.0005) {
        this.zoomPunch = 1 + (this.zoomPunch - 1) * 0.78;
        if (this.zoomPunch < 1.001) this.zoomPunch = 1.0;
      }
      if (Math.abs(this.camKickX) >= 0.25) {
        this.camKickX *= 0.75;
        if (Math.abs(this.camKickX) < 0.25) this.camKickX = 0;
      }
    }
  }

  private consumeEvents(events: readonly FightRenderEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'hit_spark': {
          this.vfx.triggerHitSpark(ev.payload);
          const p = ev.payload;
          const feel = p.feel;
          const counterCam = p.isCounter ? COUNTER_CAMERA.counter[weightOf(p.strength)] : null;
          if (p.isKO || p.isPunishCounter) {
            this.triggerShake(9);
          } else if (counterCam) {
            this.triggerShake(Math.max(counterCam.shake, feel?.shake ?? 0), feel?.shakeDir);
          } else if (!p.isGuard && feel?.shake !== undefined) {
            this.triggerShake(feel.shake, feel.shakeDir);
          } else if (p.isGuard) {
            if (p.strength !== 'light') this.triggerShake(1);
          } else if (ev.shakeA0 !== undefined) {
            this.triggerShake(ev.shakeA0);
          } else if (p.strength === 'superFinal') {
            this.triggerShake(9);
          } else if (p.strength === 'ex') {
            this.triggerShake(6);
          } else if (p.strength === 'heavy' || p.strength === 'special') {
            this.triggerShake(5, feel?.shakeDir);
          } else if (p.strength === 'medium' || p.strength === 'superMid') {
            this.triggerShake(2, feel?.shakeDir);
          } else if (p.strength === 'light') {
            this.triggerShake(1, feel?.shakeDir);
          }

          if (!p.isGuard && !p.isThrowTech) {
            if (counterCam) {
              this.impactContrastDimTicks = Math.max(this.impactContrastDimTicks, counterCam.dim);
            } else if (p.isKO || p.isPunishCounter || p.strength === 'ex' || p.strength === 'superFinal') {
              this.impactContrastDimTicks = Math.max(this.impactContrastDimTicks, 2);
            } else if (p.strength === 'heavy' || p.strength === 'special') {
              this.impactContrastDimTicks = Math.max(this.impactContrastDimTicks, 1);
            }

            const targetZoom =
              p.isKO || p.strength === 'superFinal'
                ? 1.08
                : p.isPunishCounter
                  ? 1.07
                  : counterCam
                    ? counterCam.zoom
                    : p.strength === 'ex'
                    ? 1.05
                    : p.strength === 'heavy' || p.strength === 'special'
                      ? 1.03
                      : 1.0;
            if (targetZoom > this.zoomPunch) {
              this.zoomPunch = targetZoom;
              this.zoomFocusWorldX = p.worldX;
              this.zoomFocusWorldY = p.worldY;
            }

            const kickMag =
              p.isPunishCounter
                ? 7
                : p.isKO || p.strength === 'superFinal'
                  ? 6
                  : counterCam
                    ? counterCam.kick
                    : p.strength === 'ex'
                      ? 4
                      : p.strength === 'heavy' || p.strength === 'special'
                        ? 3
                        : 0;
            if (kickMag > 0 && kickMag >= Math.abs(this.camKickX)) {
              this.camKickX = p.facing * kickMag;
            }
          }
          break;
        }
        case 'ex_flash':
          this.vfx.triggerExFlash(ev.worldX, ev.worldY);
          this.triggerShake(ev.shakeA0 ?? 2);
          break;
        case 'smear':
          this.vfx.spawnSmearArc(ev.fighterId, ev.worldX, ev.worldY, ev.facing, ev.angle, ev.size);
          break;
        case 'pack_clip':
          this.vfx.spawnBurst(ev.clipId as VfxClipId, ev.worldX, ev.worldY, ev.facing, ev.scale, 0, 18, false);
          break;
        case 'dust':
          this.vfx.spawnDust(ev.worldX, ev.facing, ev.count);
          break;
        case 'burst_ring':
          this.vfx.triggerBurstRing(ev.worldX, ev.worldY, ev.color, ev.maxRadius);
          break;
        case 'floor_glow':
          this.vfx.spawnFloorGlow(ev.worldX, ev.color, ev.radiusX, ev.alpha, ev.maxLife ?? 12);
          break;
        case 'callout':
          this.vfx.spawnCallout(ev.kind, ev.screenX, ev.screenY);
          break;
        case 'guard_crush_burst':
          this.vfx.triggerGuardCrushBurst(ev.worldX, ev.worldY, ev.screenX, ev.screenY);
          this.triggerShake(ev.shakeA0 ?? 5);
          break;
        case 'counter_parry':
          this.vfx.triggerCounterParry(ev.worldX, ev.worldY, ev.screenX, ev.screenY);
          this.triggerShake(6);
          break;
        case 'ground_impact':
          this.vfx.triggerGroundImpact(ev.worldX, ev.heavy);
          break;
        case 'assist_spawn':
          this.vfx.triggerAssistSpawn(ev.worldX, ev.worldY, ev.facing);
          break;
        case 'assist_exit':
          this.vfx.triggerAssistExit(ev.worldX, ev.worldY);
          break;
        case 'assist_interrupt':
          this.vfx.triggerAssistInterrupt(ev.worldX, ev.worldY);
          this.triggerShake(4);
          break;
        case 'assist_heal':
          this.vfx.triggerAssistHeal(ev.worldX, ev.worldY, ev.screenX, ev.screenY, ev.healHp);
          break;
        case 'crossover_super':
          this.vfx.triggerCrossoverCutin(
            ev.casterId,
            ev.assistId,
            ev.title,
            ev.facing,
            ev.casterPortrait ?? null,
            ev.assistPortrait ?? null,
          );
          this.triggerShake(7);
          this.zoomPunch = Math.max(this.zoomPunch, 1.07);
          this.zoomFocusWorldX = ev.worldX;
          this.zoomFocusWorldY = ev.worldY;
          break;
        case 'punish_counter': {
          this.vfx.triggerPunishCounter(ev.worldX, ev.worldY, ev.screenX, ev.screenY);
          const cam = COUNTER_CAMERA.punish[weightOf(ev.strength ?? 'heavy')];
          this.triggerShake(cam.shake, this.shakeDir);
          this.impactContrastDimTicks = Math.max(this.impactContrastDimTicks, cam.dim);
          this.zoomPunch = Math.max(this.zoomPunch, cam.zoom);
          this.zoomFocusWorldX = ev.worldX;
          this.zoomFocusWorldY = ev.worldY + 38;
          if (Math.abs(this.camKickX) > 0) this.camKickX = Math.sign(this.camKickX) * cam.kick;
          break;
        }
        case 'cancel_flash':
          this.vfx.triggerCancelFlash(ev.worldX, ev.worldY, ev.kind);
          break;
        case 'charge_ready':
          this.vfx.triggerChargeReady(ev.worldX, ev.worldY);
          break;
        case 'guard_cancel_assist':
          this.vfx.triggerGuardCancelAssist(ev.worldX, ev.worldY, ev.screenX, ev.screenY);
          this.triggerShake(5);
          break;
        case 'assist_ready_ring':
          this.vfx.triggerAssistReadyRing(ev.worldX, ev.worldY, ev.ownerId);
          break;
        case 'max_burst':
          this.vfx.triggerMaxBurst(ev.worldX, ev.worldY, ev.screenX, ev.screenY);
          this.triggerShake(7);
          break;
        case 'screen_shake':
          this.triggerShake(ev.a0);
          break;
      }
    }
  }

  private getShadowCanvas(width: number, stageId: StageId = this.activeStageId): HTMLCanvasElement | null {
    const quantizedW = width <= 36 ? 38 : width <= 40 ? 44 : width <= 44 ? 48 : 54;
    const key = `${stageId}:${quantizedW}`;
    const cached = this.shadowCache.get(key);
    if (cached) return cached;
    if (typeof document === 'undefined') return null;

    const h = 14;
    const c = document.createElement('canvas');
    c.width = quantizedW;
    c.height = h;
    const sctx = c.getContext('2d');
    if (!sctx) return null;

    const rgb = getStageFighterLighting(stageId)?.shadowRgb ?? DEFAULT_SHADOW_RGB;

    // 外圈柔邊半影（羽化進地面紋理）
    sctx.save();
    sctx.translate(quantizedW / 2, h / 2);
    sctx.scale(1, h / quantizedW);
    const outerGrad = sctx.createRadialGradient(0, 0, 2, 0, 0, quantizedW / 2);
    outerGrad.addColorStop(0, `rgba(${rgb}, 0.36)`);
    outerGrad.addColorStop(0.6, `rgba(${rgb}, 0.18)`);
    outerGrad.addColorStop(1, `rgba(${rgb}, 0)`);
    sctx.fillStyle = outerGrad;
    sctx.beginPath();
    sctx.arc(0, 0, quantizedW / 2, 0, Math.PI * 2);
    sctx.fill();
    sctx.restore();

    // 內圈緊貼鞋底的環境遮蔽接觸影 (Contact AO)
    sctx.save();
    sctx.translate(quantizedW / 2, h / 2);
    sctx.scale(1, 0.28);
    const innerR = quantizedW * 0.36;
    const innerGrad = sctx.createRadialGradient(0, 0, 1, 0, 0, innerR);
    innerGrad.addColorStop(0, `rgba(${rgb}, 0.58)`);
    innerGrad.addColorStop(0.7, `rgba(${rgb}, 0.28)`);
    innerGrad.addColorStop(1, `rgba(${rgb}, 0)`);
    sctx.fillStyle = innerGrad;
    sctx.beginPath();
    sctx.arc(0, 0, innerR, 0, Math.PI * 2);
    sctx.fill();
    sctx.restore();

    this.shadowCache.set(key, c);
    return c;
  }

  private ensureFighterLightingScratches(w: number, h: number): boolean {
    if (typeof document === 'undefined') return false;
    if (!this.fighterTintCanvas || this.fighterTintCanvas.width < w || this.fighterTintCanvas.height < h) {
      this.fighterTintCanvas = document.createElement('canvas');
      this.fighterTintCanvas.width = Math.max(240, w);
      this.fighterTintCanvas.height = Math.max(240, h);
      this.fighterTintCtx = this.fighterTintCanvas.getContext('2d');
      if (this.fighterTintCtx) this.fighterTintCtx.imageSmoothingEnabled = false;

      this.fighterRimCanvas = document.createElement('canvas');
      this.fighterRimCanvas.width = Math.max(240, w);
      this.fighterRimCanvas.height = Math.max(240, h);
      this.fighterRimCtx = this.fighterRimCanvas.getContext('2d');
      if (this.fighterRimCtx) this.fighterRimCtx.imageSmoothingEnabled = false;
    }
    return Boolean(this.fighterTintCtx && this.fighterRimCtx && this.fighterTintCanvas && this.fighterRimCanvas);
  }

  private sampleThrowChoreography(
    attacker: FighterRenderView,
    victim: FighterRenderView,
    out: ThrowChoreoSample,
  ): void {
    out.active = false;
    if (!attacker.isThrowExec || attacker.throwImpactApplied || attacker.throwTargetId == null) {
      return;
    }
    const moveId: 'M5' | 'M11' = attacker.throwMoveId === 'M11' ? 'M11' : 'M5';
    const track = THROW_CHOREOGRAPHY[moveId];
    const total = Math.max(1, attacker.throwImpactTick ?? 16);
    // Between two ticks the throw moves on as well, so it stays smooth on 60 and 120 Hz screens
    const t = Math.max(0, Math.min(1, ((attacker.stateTick ?? 1) - 1 + (attacker.throwAlpha ?? 1)) / Math.max(1, total - 1)));
    out.vicFacing = attacker.facing === 1 ? -1 : 1;
    out.vicFlat = false;
    out.attCell = null;
    out.attFacing = attacker.facing;
    out.vicPose = -1;
    out.fx = null;
    out.bubble = 0;
    out.attPivotX = out.vicPivotX = 0;
    out.attPivotY = out.vicPivotY = 42;
    const victimHasArt = Boolean(this.spriteAtlas?.hasFrames?.(victim.id, 'THROWN'));
    if (this.spriteAtlas?.hasFrames?.(attacker.id, 'THROW')) {
      const style = getThrowStyle(attacker.throwStyle, moveId);
      if (style.flow) this.sampleThrowFlow(style.flow, style.under === true, t, attacker, victim, victimHasArt, out);
      else if (style.poses) this.sampleThrowPoses(style.poses, t, attacker, victim, victimHasArt, out);
      return;
    }

    let k0 = track[0];
    let k1 = track[track.length - 1];
    for (let i = 0; i < track.length - 1; i++) {
      if (t >= track[i][0] && t <= track[i + 1][0]) {
        k0 = track[i];
        k1 = track[i + 1];
        break;
      }
    }
    const span = Math.max(0.0001, k1[0] - k0[0]);
    const rawU = Math.max(0, Math.min(1, (t - k0[0]) / span));
    const u = rawU * rawU * (3 - 2 * rawU); // Smoothstep cubic ease

    const lerp = (a: number, b: number) => a + (b - a) * u;

    out.active = true;
    out.attackerSlot = attacker.slot;
    out.victimSlot = victim.slot;
    out.progress = t;
    out.attX = Math.round(lerp(k0[1], k1[1]));
    out.attY = Math.round(lerp(k0[2], k1[2]));
    out.attAngle = lerp(k0[3], k1[3]);
    out.attSqX = lerp(k0[4], k1[4]);
    out.attSqY = lerp(k0[5], k1[5]);
    // Leave from and arrive at the real distance, so the victim never jumps
    const real = (victim.x - attacker.x) * attacker.facing;
    const leave = Math.min(1, t / 0.2);
    const arrive = Math.max(0, (t - 0.75) / 0.25);
    const trackX = lerp(k0[6], k1[6]);
    const vicRelX = (real + (trackX - real) * leave) * (1 - arrive) + Math.abs(real) * arrive;
    out.vicWorldX = attacker.x + attacker.facing * vicRelX;
    out.vicY = lerp(k0[7], k1[7]);
    out.vicAngle = lerp(k0[8], k1[8]);
    out.vicSqX = lerp(k0[9], k1[9]);
    out.vicSqY = lerp(k0[10], k1[10]);
    out.vicBehind = (u < 0.5 ? k0[11] : k1[11]) === 1;
    if (victimHasArt) {
      const turn = Math.abs(out.vicAngle);
      out.vicPose = t >= 0.88 ? 3 : turn < 0.7 ? 0 : turn < 2.2 ? 1 : 2;
      out.vicAngle = 0;
    } else if (t >= 0.88) {
      out.vicFlat = true;
      out.vicAngle = 0;
    }
    out.vicY *= 1 - arrive;
  }

  /** Screen direction of the attacker. */
  private throwFacing(facing: 1 | -1, face: 1 | -1, toGrab: boolean): 1 | -1 {
    const side = toGrab ? face * this.grabSide : face;
    return facing * side === 1 ? 1 : -1;
  }

  private readonly bodyMiddles = new WeakMap<HTMLCanvasElement, readonly [number, number]>();

  /** Centre of the drawn body, logical pixels from the feet: [forward, up]. Measured once per picture. */
  private bodyMiddle(frame: HTMLCanvasElement | null | undefined): readonly [number, number] {
    if (!frame) return DEFAULT_MIDDLE;
    const known = this.bodyMiddles.get(frame);
    if (known) return known;
    let middle = DEFAULT_MIDDLE;
    const { width, height } = frame;
    const data = width > 0 ? frame.getContext('2d')?.getImageData?.(0, 0, width, height)?.data : undefined;
    if (data) {
      let n = 0;
      let sx = 0;
      let sy = 0;
      for (let y = 0; y < height; y += 2) {
        for (let x = 0; x < width; x += 2) {
          if (data[(y * width + x) * 4 + 3] < 128) continue;
          n++;
          sx += x;
          sy += y;
        }
      }
      if (n > 0) middle = [((sx / n) * 120) / width - 60, 109 - ((sy / n) * 120) / height];
    }
    this.bodyMiddles.set(frame, middle);
    return middle;
  }

  private attackerMiddle(f: FighterRenderView, cell: AttackerCell): readonly [number, number] {
    const atlas = this.spriteAtlas;
    if (!atlas) return DEFAULT_MIDDLE;
    if (cell === 'lie' || cell === 'flip') return this.bodyMiddle(atlas.getFrameCanvas(f.id, 'THROWN', cell === 'lie' ? 3 : 2, 4, f.useAltColor));
    if (typeof cell === 'number') return this.bodyMiddle(atlas.getFrameCanvas(f.id, 'THROW', cell, 4, f.useAltColor));
    return this.bodyMiddle(atlas.getFrameCanvas(f.id, cell[0], cell[1], cell[2], f.useAltColor));
  }

  private victimMiddle(f: FighterRenderView, cell: number): readonly [number, number] {
    return this.spriteAtlas?.hasFrames?.(f.id, 'THROWN')
      ? this.bodyMiddle(this.spriteAtlas.getFrameCanvas(f.id, 'THROWN', cell, 4, f.useAltColor))
      : DEFAULT_MIDDLE;
  }

  private flowAtt!: FighterRenderView;
  private flowVic!: FighterRenderView;
  private flowReal = 0;
  private readonly flowTracks = {
    attX: (p: FlowPose) => p.x ?? 0,
    attY: (p: FlowPose) => p.y ?? 0,
    attMidX: (p: FlowPose) =>
      p.amid !== undefined ? p.x ?? 0 : (p.x ?? 0) + this.attackerMiddle(this.flowAtt, p.att)[0] * (p.face ?? 1),
    attMidY: (p: FlowPose) => p.amid ?? (p.y ?? 0) + this.attackerMiddle(this.flowAtt, p.att)[1],
    turn: (p: FlowPose) => p.turn ?? cellTurn(p.att, p.face ?? 1),
    vicX: (p: FlowPose) => {
      if (typeof p.vx === 'number') return p.vx;
      const cell = p.vic ?? victimCell(p.rot);
      const forward = this.victimMiddle(this.flowVic, cell)[0];
      return p.vx === 'start'
        ? this.flowReal - Math.sign(this.flowReal) * forward
        : Math.abs(this.flowReal) + Math.sign(halfTurn(p.rot)) * forward;
    },
    vicY: (p: FlowPose) => p.vy ?? this.victimMiddle(this.flowVic, p.vic ?? victimCell(p.rot))[1],
    rot: (p: FlowPose) => p.rot,
    yaw: (p: FlowPose) => p.yaw ?? 0,
  };

  /** One curve through all key poses: both bodies turn around their own middle and never stop between poses. */
  private sampleThrowFlow(
    flow: readonly FlowPose[],
    under: boolean,
    t: number,
    attacker: FighterRenderView,
    victim: FighterRenderView,
    victimHasArt: boolean,
    out: ThrowChoreoSample,
  ): void {
    const real = (victim.x - attacker.x) * attacker.facing;
    this.grabSide = real < 0 ? -1 : 1;
    // Back throw: the opponent is swung around to the landing side while the throw begins
    const swing = real < 0 && !under ? Math.max(0, 1 - t / 0.36) : 0;
    const swingX = 2 * real * swing * swing * (3 - 2 * swing);
    this.flowReal = real < 0 && !under ? -real : real;
    this.flowAtt = attacker;
    this.flowVic = victim;
    let i = 0;
    while (i < flow.length - 2 && t >= flow[i + 1].t) i++;
    const a = flow[i];
    const b = flow[i + 1];
    const u = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t)));
    const shown = u < 0.5 ? a : b;
    const tracks = this.flowTracks;
    const facing = attacker.facing;
    const { cos, PI } = Math;

    out.active = true;
    out.attackerSlot = attacker.slot;
    out.victimSlot = victim.slot;
    out.progress = t;

    const face = shown.face ?? 1;
    const attMiddle = this.attackerMiddle(attacker, shown.att);
    const attMidX = flowValue(flow, i, u, tracks.attMidX);
    const attMidY = flowValue(flow, i, u, tracks.attMidY);
    out.attCell = shown.att;
    out.attFacing = facing * face === 1 ? 1 : -1;
    out.attX = shown.amid !== undefined ? attMidX - attMiddle[0] * face : flowValue(flow, i, u, tracks.attX);
    out.attY = shown.amid !== undefined ? attMidY - attMiddle[1] : flowValue(flow, i, u, tracks.attY);
    out.attAngle = ((flowValue(flow, i, u, tracks.turn) - cellTurn(shown.att, face)) * face * PI) / 180;
    out.attPivotX = attMiddle[0];
    out.attPivotY = attMiddle[1];
    out.attSqX = out.attSqY = 1;
    out.attMidX = attacker.x + facing * attMidX;
    out.attMidY = attMidY;

    const rot = flowValue(flow, i, u, tracks.rot);
    const lying = halfTurn(rot);
    const vicMidX = flowValue(flow, i, u, tracks.vicX) + swingX;
    const vicMidY = flowValue(flow, i, u, tracks.vicY);
    const yaw = cos((flowValue(flow, i, u, tracks.yaw) * PI) / 180);
    const cell = shown.vic ?? victimCell(rot);
    let dir: number = victimHasArt && (cell === 1 || cell === 3) ? (lying < 0 ? -1 : 1) : vicMidX < attMidX ? 1 : -1;
    dir = shown.vdir ?? dir;
    const base = victimHasArt ? VICTIM_AXIS[cell] * (cell === 2 ? 1 : dir) : 0;
    out.vicAngle = ((rot - base) * dir * PI) / 180;
    // Turning around the upright axis: the picture narrows, flips and widens again
    if (yaw < 0) dir = -dir;
    const middle = this.victimMiddle(victim, cell);
    out.vicPose = victimHasArt ? cell : -1;
    out.vicFlat = !victimHasArt && t >= 0.95;
    if (out.vicFlat) out.vicAngle = 0;
    out.vicFacing = facing * dir === 1 ? 1 : -1;
    out.vicPivotX = middle[0];
    out.vicPivotY = middle[1];
    out.vicWorldX = attacker.x + facing * (vicMidX - middle[0] * dir);
    out.vicY = vicMidY - middle[1];
    out.vicSqX = Math.max(0.22, Math.abs(yaw));
    out.vicSqY = 1;
    out.vicMidX = attacker.x + facing * vicMidX;
    out.vicMidY = vicMidY;
    // On the far side of a spin the opponent passes behind the thrower
    out.vicBehind = swing > 0 || shown.behind === true;
    out.fx = shown.fx ?? null;
    out.bubble = 0;
  }

  private sampleThrowPoses(
    poses: readonly ThrowPose[],
    t: number,
    attacker: FighterRenderView,
    victim: FighterRenderView,
    victimHasArt: boolean,
    out: ThrowChoreoSample,
  ): void {
    let i = 0;
    while (i < poses.length - 2 && t >= poses[i + 1].t) i++;
    const a = poses[i];
    const b = poses[i + 1];
    const raw = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t)));
    const u = b.ease === 'in' ? raw * raw : b.ease === 'even' ? raw : 1 - (1 - raw) * (1 - raw);
    const lerp = (x: number, y: number) => x + (y - x) * u;
    const real = (victim.x - attacker.x) * attacker.facing;
    this.grabSide = real < 0 ? -1 : 1;
    const at = (p: ThrowPose) =>
      p.vx === 'start' ? real : p.vx === 'land' ? Math.abs(real) : p.toGrab ? p.vx * this.grabSide : p.vx;
    const shown = raw < 0.4 ? a : b;
    const slam = b.ease === 'in' ? raw : 0;
    // vy counts from the thrower's feet; a short thrower holds the opponent lower, exactly in their raised hands
    const reach = (this.spriteAtlas?.getStandHeight?.(attacker.id) ?? 170) / 170;

    out.active = true;
    out.attackerSlot = attacker.slot;
    out.victimSlot = victim.slot;
    out.progress = t;
    out.attCell = shown.att;
    out.attX = Math.round(lerp(a.x ?? 0, b.x ?? 0));
    out.attY = Math.round(lerp(a.y ?? 0, b.y ?? 0));
    out.attFacing = this.throwFacing(attacker.facing, shown.face ?? 1, shown.toGrab ?? false);
    out.attAngle = lerp(a.turn ?? 0, b.turn ?? 0) * attacker.facing * out.attFacing;
    out.attSqX = 1 + 0.05 * slam;
    out.attSqY = 1 - 0.05 * slam;
    out.vicPose = victimHasArt ? shown.vic : -1;
    out.vicWorldX = attacker.x + attacker.facing * lerp(at(a), at(b));
    const heightOf = (p: ThrowPose) => (p.y ?? 0) + p.vy * reach;
    out.vicY = lerp(heightOf(a), heightOf(b));
    out.vicFacing = attacker.facing * (shown.vface ?? 1) === 1 ? -1 : 1;
    out.vicFlat = !victimHasArt && t >= 0.92;
    out.vicAngle = victimHasArt
      ? lerp(a.vturn ?? 0, b.vturn ?? 0) * attacker.facing * out.vicFacing
      : out.vicFlat
        ? 0
        : -lerp(VICTIM_TURN[a.vic], VICTIM_TURN[b.vic]);
    out.vicSqX = 1 - 0.06 * slam;
    out.vicSqY = 1 + 0.06 * slam;
    out.vicBehind = shown.behind === true;
    out.bubble = t > 0.95 ? 0 : lerp(a.bubble ?? 0, b.bubble ?? a.bubble ?? 0);
  }

  /** Magic bubble, rope between hand and opponent, or the fire around a human wheel. */
  private renderThrowFx(
    ctx: CanvasRenderingContext2D,
    attacker: FighterRenderView,
    tc: ThrowChoreoSample,
    camX: number,
    camY: number,
    groundY: number,
  ): void {
    const vx = tc.vicMidX - camX + 320;
    const vy = groundY - tc.vicMidY + camY;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (tc.bubble > 0.05) {
      // It pops when the fall begins
      const popping = tc.progress > 0.8;
      const frame = vfxAtlas.getFrame('throw_bubble', popping ? (tc.progress > 0.88 ? 7 : 6) : Math.floor(this.presentationTick / 3) % 6);
      if (frame) {
        const size = Math.round(118 * tc.bubble);
        const x = Math.round(tc.vicWorldX - camX + 320);
        const y = Math.round(groundY - tc.vicY + camY);
        ctx.drawImage(frame, x - (size >> 1), y - 38 - (size >> 1), size, size);
      }
    }
    if (tc.fx === 'fireWheel') {
      const frame = vfxAtlas.getFrame('throw_fire_wheel', Math.floor(this.presentationTick / 2));
      if (frame) {
        const ax = tc.attMidX - camX + 320;
        const ay = groundY - tc.attMidY + camY;
        ctx.translate(Math.round((ax + vx) / 2), Math.round((ay + vy) / 2));
        ctx.scale(attacker.facing, 1);
        ctx.drawImage(frame, -62, -62, 124, 124);
      }
    } else if (tc.fx === 'rope') {
      const strand = vfxAtlas.getFrame('throw_rope', 0);
      const coil = vfxAtlas.getFrame('throw_rope', 2 + (Math.floor(this.presentationTick / 2) % 6));
      if (strand && coil) {
        const reach = (this.spriteAtlas?.getStandHeight?.(attacker.id) ?? 170) / 170;
        const handX = attacker.x + attacker.facing * (tc.attX + (tc.attCell === 2 ? 0 : 29) * tc.attFacing * attacker.facing) - camX + 320;
        const handY = groundY - tc.attY - (tc.attCell === 2 ? 92 : 58) * reach + camY;
        const length = Math.min(strand.width, Math.round(Math.hypot(vx - handX, vy - handY)));
        ctx.save();
        ctx.translate(handX, handY);
        ctx.rotate(Math.atan2(vy - handY, vx - handX));
        if (length > 2) ctx.drawImage(strand, 0, (strand.height >> 1) - 5, length, 10, 0, -3, length, 6);
        ctx.restore();
        ctx.translate(vx, vy);
        ctx.rotate(tc.vicAngle * tc.vicFacing);
        ctx.drawImage(coil, -26, -26, 52, 52);
      }
    }
    ctx.restore();
  }

  /**
   * 執行完整 8 層 2.5D 渲染管線（於 640×360 邏輯畫布繪製，可選傳入獨立 1280×720 HD vfxCtx 解耦特效圖層）
   */
  public render(
    ctx: CanvasRenderingContext2D,
    world: FightWorldRenderView,
    advancePresentation = false,
    vfxCtx?: CanvasRenderingContext2D | null,
    alpha = 1,
  ): void {
    const [p1, p2] = world.fighters;
    const hitstopMax = Math.max(p1.hitstopTicks, p2.hitstopTicks);
    if (advancePresentation) {
      this.stepPresentation(world.events, hitstopMax);
    } else {
      this.isHitstopFrozen = hitstopMax > 0;
      if (world.events && world.events.length > 0) {
        this.consumeEvents(world.events);
      }
    }

    this.vfx.setSuperFlash(world.superFlash ?? null);
    if (world.crossoverFinale !== undefined) {
      this.vfx.setCrossoverFinale(world.crossoverFinale);
    }
    this.activeStageId = world.stageId;

    const metrics = getStageMetrics(world.stageId);

    // 1. 動態追蹤攝影機（§7.4：水平阻尼 0.25、垂直僅於 maxY > 120 上移最多 40px，並套用 48->60/120Hz 插值）
    const targetCamX = Math.max(320, Math.min(640, (p1.x + p2.x) / 2));
    this.cameraX += (targetCamX - this.cameraX) * 0.25;

    const maxY = Math.max(p1.y, p2.y);
    const targetCamY = maxY > 120 ? Math.min(40, (maxY - 120) * 0.5) : 0;
    this.cameraY += (targetCamY - this.cameraY) * 0.25;

    const interpCamX = this.prevCameraX + (this.cameraX - this.prevCameraX) * alpha;
    const interpCamY = this.prevCameraY + (this.cameraY - this.prevCameraY) * alpha;

    // 畫面震動整數偏移（Hitstop 期間保持微弱張力抖動，結束瞬間釋放全額振幅）
    const rawShakeMag = this.shakeAmplitude * this.shakeScale;
    const shakeMag = this.isHitstopFrozen ? Math.min(1.5, rawShakeMag) : rawShakeMag;
    const shakeX = shakeMag >= 0.5 && this.shakeDir !== 'y' ? Math.round(shakeMag * this.nextShakeSign()) : 0;
    const shakeY = shakeMag >= 0.5 && this.shakeDir !== 'x' ? Math.round((this.shakeDir === 'y' ? 1 : 0.5) * shakeMag * this.nextShakeSign()) : 0;

    const camX = Math.round(interpCamX + this.camKickX) + shakeX;
    const camY = Math.round(interpCamY) + shakeY;

    const vfxTarget = vfxCtx ?? ctx;
    if (vfxCtx) {
      vfxCtx.save();
      vfxCtx.imageSmoothingEnabled = true;
      vfxCtx.clearRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    }

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    // Micro-Zoom Punch transform around impact focus point (zero allocation)
    const hasZoomPunch = this.zoomPunch > 1.0005;
    if (hasZoomPunch) {
      const focusSx = Math.max(80, Math.min(LOGICAL_WIDTH - 80, Math.round(this.zoomFocusWorldX - camX + 320)));
      const focusSy = Math.max(60, Math.min(LOGICAL_HEIGHT - 40, Math.round(metrics.groundY - this.zoomFocusWorldY + camY)));
      ctx.save();
      ctx.translate(focusSx, focusSy);
      ctx.scale(this.zoomPunch, this.zoomPunch);
      ctx.translate(-focusSx, -focusSy);
      if (vfxCtx) {
        vfxCtx.save();
        vfxCtx.translate(focusSx, focusSy);
        vfxCtx.scale(this.zoomPunch, this.zoomPunch);
        vfxCtx.translate(-focusSx, -focusSy);
      }
    }

    // ── Layer 1 & 2：遠景與中景視差背景 ──────────────────────────────
    if (this.stageRenderer) {
      this.stageRenderer.renderBackground(ctx, world.stageId, camX, camY);
    } else {
      this.renderFallbackBackground(ctx, metrics);
    }

    // ── Layer 3：2.5D Scanline 透視地板 ─────────────────────────────
    if (this.stageRenderer) {
      this.stageRenderer.renderFloor(ctx, world.stageId, camX, camY);
    } else {
      this.renderFallbackScanlineFloor(ctx, metrics, camX, camY);
    }

    // ── Layer 4：角色動態橢圓影 + additive 地板光斑反光（解耦於 vfxTarget）─
    const tc = this.throwChoreoScratch;
    tc.active = false;
    if (p1.isThrowExec && !p1.throwImpactApplied && p1.throwTargetId === 1) {
      this.sampleThrowChoreography(p1, p2, tc);
    } else if (p2.isThrowExec && !p2.throwImpactApplied && p2.throwTargetId === 0) {
      this.sampleThrowChoreography(p2, p1, tc);
    }

    for (const [f, thrower] of [[p1, p2], [p2, p1]] as const) {
      const i = f.slot - 1;
      if (thrower.isThrowExec && thrower.throwImpactApplied && thrower.throwTargetId === i) {
        this.thrown[i] = true;
        this.fallsAway =
          Boolean(this.spriteAtlas?.hasFrames?.(thrower.id, 'THROW')) &&
          getThrowStyle(thrower.throwStyle, thrower.throwMoveId === 'M11' ? 'M11' : 'M5').landsAway === true;
      }
      if (!THROWN_STATES.has(f.actionState)) this.thrown[i] = false;
    }

    this.renderFighterShadows(ctx, world.fighters, camX, camY, metrics.groundY, tc.active ? tc : null, world.assists);
    if (world.slowZones) this.renderSlowZones(ctx, world.slowZones, camX, camY, metrics.groundY);
    this.vfx.renderFloorReflections(vfxTarget, camX, camY, metrics.groundY);

    // Heavy/EX/Counter 1-2t Contrast Dim layer under fighters & VFX
    if (this.impactContrastDimTicks > 0) {
      ctx.fillStyle = 'rgba(8, 10, 20, 0.30)';
      ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    }

    // ── Layer 5：殘影 + 角色本體（依攻擊或摔技前後景層決定順序，幫手置於舞台/陰影之上、進攻主角之下）────────
    this.vfx.renderAfterimages(ctx, camX, camY, metrics.groundY);

    if (tc.active) {
      const att = tc.attackerSlot === 1 ? p1 : p2;
      const vic = tc.victimSlot === 1 ? p1 : p2;
      if (tc.vicBehind) {
        this.renderFighter(ctx, vic, camX, camY, metrics.groundY, tc);
        if (world.assists) {
          if (world.assists[0] && !world.assists[0].isCrossoverFollowup) {
            this.renderAssist(ctx, world.assists[0], camX, camY, metrics.groundY);
          }
          if (world.assists[1] && !world.assists[1].isCrossoverFollowup) {
            this.renderAssist(ctx, world.assists[1], camX, camY, metrics.groundY);
          }
        }
        this.renderFighter(ctx, att, camX, camY, metrics.groundY, tc);
      } else {
        if (world.assists) {
          if (world.assists[0] && !world.assists[0].isCrossoverFollowup) {
            this.renderAssist(ctx, world.assists[0], camX, camY, metrics.groundY);
          }
          if (world.assists[1] && !world.assists[1].isCrossoverFollowup) {
            this.renderAssist(ctx, world.assists[1], camX, camY, metrics.groundY);
          }
        }
        this.renderFighter(ctx, att, camX, camY, metrics.groundY, tc);
        this.renderFighter(ctx, vic, camX, camY, metrics.groundY, tc);
      }
      if (tc.fx || tc.bubble > 0) this.renderThrowFx(ctx, att, tc, camX, camY, metrics.groundY);
    } else {
      if (p1.actionState !== 'IDLE' && p2.actionState === 'IDLE') {
        this.frontSlot = 1;
      } else if (p2.actionState !== 'IDLE' && p1.actionState === 'IDLE') {
        this.frontSlot = 2;
      }
      const backFighter = this.frontSlot === 1 ? p2 : p1;
      const frontFighter = this.frontSlot === 1 ? p1 : p2;
      this.renderFighter(ctx, backFighter, camX, camY, metrics.groundY);
      if (world.assists) {
        if (world.assists[0] && !world.assists[0].isCrossoverFollowup) {
          this.renderAssist(ctx, world.assists[0], camX, camY, metrics.groundY);
        }
        if (world.assists[1] && !world.assists[1].isCrossoverFollowup) {
          this.renderAssist(ctx, world.assists[1], camX, camY, metrics.groundY);
        }
      }
      this.renderFighter(ctx, frontFighter, camX, camY, metrics.groundY);
    }

    if (this.showDebugBoxes) {
      this.renderDebugCollisionBoxes(ctx, p1, camX, camY, metrics.groundY);
      this.renderDebugCollisionBoxes(ctx, p2, camX, camY, metrics.groundY);
      if (world.assists) {
        if (world.assists[0]) this.renderAssistDebugBoxes(ctx, world.assists[0], camX, camY, metrics.groundY);
        if (world.assists[1]) this.renderAssistDebugBoxes(ctx, world.assists[1], camX, camY, metrics.groundY);
      }
    }

    // ── Layer 6：獨立 HD 前景 VFX（飛道、粒子、字標、武器弧光，支援 48->60/120Hz alpha 插值）──
    this.vfx.renderForegroundVfx(vfxTarget, world.projectiles, camX, camY, metrics.groundY, alpha);

    // ── Layer 6.5：圖層提權 — 非電影式 Crossover 接力幫手繪於主角色與前景 VFX 之上（含聚光外框）──
    if (world.assists && !world.crossoverFinale?.active) {
      const a0 = world.assists[0];
      const a1 = world.assists[1];
      if ((a0 && a0.isCrossoverFollowup) || (a1 && a1.isCrossoverFollowup)) {
        vfxTarget.save();
        vfxTarget.imageSmoothingEnabled = false;
        if (a0 && a0.isCrossoverFollowup) {
          this.renderAssist(vfxTarget, a0, camX, camY, metrics.groundY);
        }
        if (a1 && a1.isCrossoverFollowup) {
          this.renderAssist(vfxTarget, a1, camX, camY, metrics.groundY);
        }
        vfxTarget.restore();
      }
    }

    if (hasZoomPunch) {
      ctx.restore();
      if (vfxCtx) vfxCtx.restore();
    }

    // ── Layer 7：全螢幕演出（Super Flash 22f 暗轉、Counter 閃、KO 白閃）────────
    let portrait: HTMLCanvasElement | null = null;
    let banner: HTMLCanvasElement | null = null;
    if (world.superFlash && world.superFlash.active) {
      const attackerId = world.superFlash.attackerId;
      const initiator =
        world.fighters[0].id === attackerId
          ? world.fighters[0]
          : world.fighters[1].id === attackerId
            ? world.fighters[1]
            : undefined;
      if (this.spriteAtlas?.getSuperPortrait) {
        portrait = this.spriteAtlas.getSuperPortrait(world.superFlash.attackerId, initiator?.useAltColor ?? false);
      }
      if (this.spriteAtlas?.getSuperFlashBanner) {
        banner = this.spriteAtlas.getSuperFlashBanner(world.superFlash.attackerId);
      }
    }
    this.vfx.renderFullScreenOverlay(vfxTarget, portrait, banner);

    // ── Layer 8：HUD（DOM 為主，亦提供可選 Canvas Hook）──────────────
    if (this.onRenderHud) {
      this.onRenderHud(ctx, world);
    }

    ctx.restore();
    if (vfxCtx) {
      vfxCtx.restore();
    }
  }

  private updateWorldPresentationTrackers(world: FightWorld): void {
    for (let i = 0; i < 2; i++) {
      const f = world.fighters[i];
      const isHitState =
        f.state === 'HITSTUN' ||
        f.state === 'LAUNCHED' ||
        f.state === 'KNOCKDOWN_FALL' ||
        f.state === 'KO_FALL';
      const isGuardState = f.state === 'GUARD_STUN';
      const newHitstop =
        f.hitstopTicks > this.prevHitstopTicks[i] || (f.hitstopTicks > 0 && this.prevHitstopTicks[i] === 0);
      if (newHitstop) {
        if (isHitState) {
          this.fighterHitFlashRemain[i] = f.hitstopTicks >= 8 ? 2 : 1;
          this.fighterGuardFlashRemain[i] = 0;
        } else if (isGuardState) {
          this.fighterGuardFlashRemain[i] = f.hitstopTicks >= 8 ? 2 : 1;
          this.fighterHitFlashRemain[i] = 0;
        }
      } else {
        if (this.fighterHitFlashRemain[i] > 0) this.fighterHitFlashRemain[i]--;
        if (this.fighterGuardFlashRemain[i] > 0) this.fighterGuardFlashRemain[i]--;
      }
      this.prevHitstopTicks[i] = f.hitstopTicks;

      const moveId = f.currentMoveId;
      const phase = f.currentAnimPhase;
      const isActiveEntry =
        Boolean(moveId) &&
        phase === 'active' &&
        (this.prevAnimPhase[i] !== 'active' || f.moveTick < this.prevMoveTick[i]);
      if (moveId && isActiveEntry) {
        const isAntiAir = moveId === '2HP';
        const isSweep = moveId === '2HK';
        const isCrouchNormal = f.currentMoveCrouchVariant || moveId.startsWith('2');
        const isHeavy =
          moveId.endsWith('HP') ||
          moveId.endsWith('HK') ||
          moveId === 'M12' ||
          moveId === 'M14P' ||
          moveId === 'M14K' ||
          f.state === 'COUNTER_STRIKE';
        const isMed = moveId.endsWith('MP') || moveId.endsWith('MK');
        const isCommand = moveId.startsWith('6') || moveId.startsWith('4');
        const isTcHit = Boolean(f.tcActiveRouteId);
        if (isHeavy || isMed || isCommand || isTcHit || moveId === 'M7' || moveId === 'M8') {
          const arcY = isSweep ? f.y + 18 : isAntiAir ? f.y + 72 : isCrouchNormal ? f.y + 34 : f.y + 54;
          const arcAngle = isAntiAir ? -0.9 : isSweep ? 0.45 : moveId.startsWith('4') ? -0.35 : -0.15;
          this.vfx.spawnSmearArc(
            f.characterId,
            f.x + f.facing * 24,
            arcY,
            f.facing,
            arcAngle,
            isHeavy || isTcHit ? 40 : 28,
          );
        }
      }
      // Track A: 1-tick keyframe transition motion ghost on fast/command/TC/charge moves (zero VRAM cost)
      if (
        moveId &&
        this.spriteAtlas &&
        f.currentKeyframe !== this.prevKeyframe[i] &&
        (phase === 'active' || (phase === 'startup' && (moveId === 'M14P' || moveId === 'M14K' || Boolean(f.tcActiveRouteId))))
      ) {
        const isFastOrSpecial =
          moveId.startsWith('6') ||
          moveId.startsWith('4') ||
          moveId === 'M14P' ||
          moveId === 'M14K' ||
          moveId === 'M7' ||
          moveId === 'M8' ||
          moveId === 'M12' ||
          Boolean(f.tcActiveRouteId);
        if (isFastOrSpecial) {
          const specTotal = getMoveSpec(f.characterId, moveId).keyframes;
          const ghostCanvas = this.spriteAtlas.getFrameCanvas(
            f.characterId,
            moveId,
            Math.max(0, this.prevKeyframe[i] - 1),
            specTotal,
            f.useAltColor,
            phase,
          );
          if (ghostCanvas) {
            this.vfx.spawnAfterimage(
              ghostCanvas,
              f.x - f.facing * 3,
              f.y,
              f.facing,
              f.characterId,
              Boolean(f.currentMoveIsEX || moveId === 'M14P' || moveId === 'M14K'),
            );
          }
        }
      }
      this.prevAnimPhase[i] = moveId ? phase : undefined;
      this.prevMoveTick[i] = f.moveTick;
      this.prevKeyframe[i] = f.currentKeyframe;

      // Track assist transitions -> trigger per-assist move active VFX & lazy-load 4x2 sheet
      const aSlot = world.assists?.[i];
      if (aSlot && aSlot.assistId) {
        this.assistAtlas?.ensureAssistLoaded?.(aSlot.assistId);
        if (aSlot.phase === 'ACTIVE' && this.prevAssistPhase[i] !== 'ACTIVE' && aSlot.isCrossoverFollowup) {
          this.vfx.triggerCrossoverImpact(aSlot.x, aSlot.y);
        }
        this.prevAssistPhase[i] = aSlot.phase;
      } else {
        this.prevAssistPhase[i] = 'STANDBY';
      }
    }

    const cin = world.superCinematic;
    if (cin?.active && cin.crossoverActive && cin.crossoverAssistId && (cin.crossoverPhaseTick ?? 0) > 0) {
      const hitStage = cin.crossoverHitStage ?? 0;
      if (hitStage > this.prevCrossoverHitStage) {
        this.vfx.triggerCrossoverImpact(cin.targetWorldX, 0);
        this.zoomPunch = Math.max(this.zoomPunch, 1.08);
        this.zoomFocusWorldX = cin.targetWorldX;
        this.zoomFocusWorldY = 52;
        this.impactContrastDimTicks = Math.max(this.impactContrastDimTicks, 2);
      }
      this.prevCrossoverHitStage = hitStage;
    } else {
      this.prevCrossoverHitStage = 0;
    }
  }

  /**
   * 僅推進一個模擬邏輯 tick 的表現狀態（事件消費、粒子、殘影、鏡頭震動衰減），不直接觸發畫布重繪
   */
  public stepFightWorldPresentation(world: FightWorld): void {
    this.prevCameraX = this.cameraX;
    this.prevCameraY = this.cameraY;
    if (world.camera) {
      this.cameraX = world.camera.x;
      this.cameraY = world.camera.y;
    }
    this.updateWorldPresentationTrackers(world);
    const hitstopMax = Math.max(world.fighters[0].hitstopTicks, world.fighters[1].hitstopTicks);
    const events = this.mapWorldVfxEvents(world);
    this.stepPresentation(events, hitstopMax);
    this.vfx.setSuperFlash(this.mapSuperFlash(world));
    this.vfx.setCrossoverFinale(this.mapCrossoverFinale(world));
    world.vfxEvents.length = 0;
  }

  /**
   * 直接接駁 src/fight/types.ts 的 FightWorld 狀態（支援 48Hz -> 60/120Hz 位置插值）
   */
  public renderFightWorld(
    ctx: CanvasRenderingContext2D,
    world: FightWorld,
    advancePresentation = true,
    vfxCtx?: CanvasRenderingContext2D | null,
    alpha = 1,
  ): void {
    const f0 = world.fighters[0];
    const f1 = world.fighters[1];
    if (world.camera) {
      this.cameraX = world.camera.x;
      this.cameraY = world.camera.y;
    }
    if (advancePresentation) {
      this.updateWorldPresentationTrackers(world);
    }

    const view: FightWorldRenderView = {
      stageId: world.rules.stageId,
      stageTick: world.realTick,
      fighters: [this.mapFighterRuntime(f0, alpha), this.mapFighterRuntime(f1, alpha)],
      assists: this.mapAssistSlots(world, alpha),
      projectiles: this.mapProjectiles(world),
      slowZones: world.slowZones,
      superFlash: this.mapSuperFlash(world),
      crossoverFinale: this.mapCrossoverFinale(world),
      events: this.mapWorldVfxEvents(world),
    };

    this.render(ctx, view, advancePresentation, vfxCtx, alpha);
    world.vfxEvents.length = 0;
  }

  private mapAssistSlots(world: FightWorld, alpha = 1): readonly [AssistRenderView | null, AssistRenderView | null] {
    for (let i = 0; i < 2; i++) {
      const s: AssistSlotState | undefined = world.assists?.[i];
      if (!s || !s.assistId || s.phase === 'STANDBY' || s.phase === 'COOLDOWN') {
        this.scratchAssistTuple[i] = null;
        continue;
      }
      const spec = getAssistSpec(s.assistId);
      const move = spec.moves[s.activeMoveIdx];
      const out = this.scratchAssistViews[i];
      out.slot = i === 0 ? 1 : 2;
      out.assistId = s.assistId;
      out.phase = s.phase;
      out.phaseTick = s.phaseTick;
      out.activeMoveIdx = s.activeMoveIdx;
      out.moveName = move.name;
      out.x = s.prevX + (s.x - s.prevX) * alpha;
      out.y = s.prevY + (s.y - s.prevY) * alpha;
      out.facing = s.facing;
      out.hitstopTicks = s.hitstopTicks;
      out.armorHits = s.armorHits;
      out.isInterrupted = s.isInterrupted;
      out.isCrossoverFollowup = Boolean(s.isCrossoverFollowup);
      out.isGuardCancel = Boolean(s.isGuardCancel);
      out.useAltColor = world.fighters[i].useAltColor;
      out.hurtboxW = spec.hurtbox.w;
      out.hurtboxH = spec.hurtbox.h;
      out.hasActiveHitbox = s.hasActiveHitbox;
      out.debugHitbox.x = s.activeHitboxWorld.x;
      out.debugHitbox.y = s.activeHitboxWorld.y;
      out.debugHitbox.w = s.activeHitboxWorld.w;
      out.debugHitbox.h = s.activeHitboxWorld.h;
      out.hasActiveHurtbox = s.hasActiveHurtbox;
      out.debugHurtbox.x = s.activeHurtboxWorld.x;
      out.debugHurtbox.y = s.activeHurtboxWorld.y;
      out.debugHurtbox.w = s.activeHurtboxWorld.w;
      out.debugHurtbox.h = s.activeHurtboxWorld.h;

      if (s.phase === 'ENTER') {
        out.alphaFade = Math.min(1, s.phaseTick / Math.max(1, spec.enterTicks));
      } else if (s.phase === 'EXIT') {
        out.alphaFade = Math.max(0.12, 1 - s.phaseTick / Math.max(1, spec.exitTicks));
      } else {
        out.alphaFade = 1;
      }

      this.scratchAssistTuple[i] = out;
    }
    return this.scratchAssistTuple;
  }

  private mapFighterRuntime(f: FighterRuntime, alpha = 1): FighterRenderView {
    const isMoveState =
      f.currentMoveId !== null &&
      (f.state === 'ATTACK' ||
        f.state === 'SPECIAL' ||
        f.state === 'EX_SPECIAL' ||
        f.state === 'SUPER' ||
        f.state === 'THROW_STARTUP' ||
        f.state === 'THROW_WHIFF' ||
        f.state === 'THROW_EXEC' ||
        f.state === 'COUNTER_STRIKE' ||
        f.state === 'AIRBORNE');

    const stateOrMove = isMoveState ? f.currentMoveId! : f.state;

    let animTotalFrames = 12;
    let animFrameIdx = Math.max(0, f.currentKeyframe - 1);
    if (isMoveState && f.currentMoveId) {
      animTotalFrames = getMoveSpec(f.characterId, f.currentMoveId).keyframes;
    } else if (f.state === 'WALK_FWD' || f.state === 'WALK_BACK' || f.state === 'DASH_BACK' || f.state === 'AIRBORNE') {
      animTotalFrames = 6;
    } else if (f.state === 'DASH_FWD' || f.state === 'GUARD_CRUSH' || f.state === 'LAUNCHED') {
      animTotalFrames = 4;
    } else if (f.state === 'KNOCKDOWN_FALL') {
      animTotalFrames = 9;
    } else if (f.state === 'KO_FALL') {
      animTotalFrames = 16;
    } else if (f.state === 'INTRO_POSE' || f.state === 'COUNTER_STRIKE') {
      animTotalFrames = 24;
    } else if (f.state === 'COUNTER_STANCE') {
      animTotalFrames = 8;
    } else if (f.state === 'HITSTUN') {
      animTotalFrames = 2;
    } else if (f.state === 'KNOCKDOWN_LIE') {
      animTotalFrames = 10;
      animFrameIdx = Math.max(0, f.currentKeyframe - 10);
    } else if (f.state === 'WAKEUP') {
      animTotalFrames = 4;
      animFrameIdx = Math.max(0, f.currentKeyframe - 21);
    }

    const isDefenderStunState =
      f.state === 'HITSTUN' ||
      f.state === 'LAUNCHED' ||
      f.state === 'KNOCKDOWN_FALL' ||
      f.state === 'KO_FALL' ||
      f.state === 'GUARD_STUN';
    const isHitFlashState =
      f.state === 'HITSTUN' ||
      f.state === 'LAUNCHED' ||
      f.state === 'KNOCKDOWN_FALL' ||
      f.state === 'KO_FALL';

    const isCrouch =
      f.state === 'CROUCH' ||
      f.state === 'GUARD_CROUCH' ||
      (f.state === 'GUARD_STUN' && f.isCrouchHeld);

    const interpX = f.prevX + (f.x - f.prevX) * alpha;
    const interpY = f.prevY + (f.y - f.prevY) * alpha;

    let debugBoxes: FighterRenderView['debugBoxes'];
    if (this.showDebugBoxes) {
      const hurtArr = this.scratchDebugHurtboxes[f.id];
      const hitArr = this.scratchDebugHitboxes[f.id];
      hurtArr.length = 0;
      hitArr.length = 0;
      for (let i = 0; i < f.activeHurtboxes.length; i++) hurtArr.push(f.activeHurtboxes[i].rect);
      for (let i = 0; i < f.activeHitboxes.length; i++) hitArr.push(f.activeHitboxes[i].rect);
      debugBoxes = {
        pushbox: f.activePushbox,
        hurtboxes: hurtArr,
        hitboxes: hitArr,
        throwbox: f.activeThrowBox ?? undefined,
      };
    }

    const isTcFinisher = Boolean(f.tcActiveRouteId && (f.tcStepIndex ?? 0) >= 2);
    const isChargeMove = f.currentMoveId === 'M14P' || f.currentMoveId === 'M14K';
    let poseHint: string | undefined;
    let poseHintIdx = 0;
    let poseHintTotal = 1;
    // Multi-hit moves can show another pose for every hit: frameMap key "<move>_HITS"
    if (isMoveState && f.currentMoveId && f.currentAnimPhase === 'active') {
      const hitTicks = getMoveSpec(f.characterId, f.currentMoveId).hitTicks ?? [];
      if (hitTicks.length > 1 && this.spriteAtlas?.hasFrames?.(f.characterId, `${f.currentMoveId}_HITS`)) {
        poseHint = `${f.currentMoveId}_HITS`;
        poseHintTotal = hitTicks.length;
        while (poseHintIdx < hitTicks.length - 1 && f.moveTick >= hitTicks[poseHintIdx + 1]) poseHintIdx++;
      }
    }

    return {
      slot: f.id === 0 ? 1 : 2,
      id: f.characterId,
      x: interpX,
      y: interpY,
      vy: f.vyFx / 256,
      facing: f.facing,
      useAltColor: f.useAltColor,
      actionState: stateOrMove,
      animFrameIdx,
      animTotalFrames,
      animPhase: isMoveState ? f.currentAnimPhase : undefined,
      hitZone: f.hitZone ?? null,
      hasContacted: f.hasContacted,
      hitstopTicks: f.hitstopTicks,
      hitShakeAmplitude: isDefenderStunState ? Math.abs(f.hitShakeOffset) : 0,
      isHitFlash:
        f.hitstopTicks > 0 &&
        isHitFlashState &&
        (this.fighterHitFlashRemain[f.id] > 0 || this.prevHitstopTicks[f.id] === 0),
      isGuardFlash:
        f.state === 'GUARD_STUN' &&
        f.hitstopTicks > 0 &&
        (this.fighterGuardFlashRemain[f.id] > 0 || this.prevHitstopTicks[f.id] === 0),
      isCrouch,
      isCrouchAttack: isMoveState && (f.currentMoveCrouchVariant || (f.currentMoveId?.startsWith('2') ?? false)),
      isExActive: f.currentMoveIsEX || f.state === 'EX_SPECIAL',
      isGuardCrush: f.state === 'GUARD_CRUSH',
      isKO: f.hp <= 0,
      isZoneActive: f.zoneBuffTicks > 0,
      isMaxMode: (f.maxModeTicks ?? 0) > 0,
      knockdownPhaseTick: f.knockdownPhaseTick,
      stateTick: f.stateTick,
      chargeReadyRatio: f.chargeReadyRatio ?? 0,
      isPunishCounter: Boolean(f.isPunishCounter),
      crumpleTicks: f.crumpleTicks ?? 0,
      isTcFinisher,
      isChargeMove,
      poseHint,
      poseHintIdx,
      poseHintTotal,
      emitAfterimage:
        (f.currentMoveIsEX ||
        f.state === 'EX_SPECIAL' ||
        f.state === 'DASH_FWD' ||
        ((f.state === 'ROLL_FWD' || f.state === 'ROLL_BACK') && f.stateTick <= 15) ||
        f.state === 'SUPER' ||
        (isChargeMove && f.moveTick <= 8)) ||
        (f.state === 'KO_FALL' && this.presentationTick % 3 === 0),
      pushboxWidth: f.activePushbox.w,
      isThrowExec: f.state === 'THROW_EXEC',
      throwTargetId: f.throwTargetId,
      throwMoveId: f.currentMoveId === 'M5' || f.currentMoveId === 'M11' ? f.currentMoveId : null,
      throwStyle: f.state === 'THROW_EXEC' && f.currentMoveId ? getMoveSpec(f.characterId, f.currentMoveId).throwStyle : undefined,
      throwImpactTick: f.throwImpactTick,
      throwAlpha: f.hitstopTicks > 0 ? 1 : alpha,
      throwImpactApplied: f.throwImpactApplied,
      throwTotalTicks: f.throwSequenceTotalTicks,
      debugBoxes,
    };
  }

  private mapProjectiles(world: FightWorld): VfxProjectileRenderItem[] {
    const list = this.scratchProjectiles;
    list.length = 0;

    for (let i = 0; i < world.projectiles.length; i++) {
      const p: ProjectileRuntime = world.projectiles[i];
      const owner = world.fighters[p.ownerId];
      list.push({
        id: String(p.id),
        ownerId: owner.characterId,
        kind: p.kind,
        x: p.x,
        y: p.y,
        prevX: p.prevX,
        prevY: p.prevY,
        facing: p.vxFx >= 0 ? 1 : -1,
        width: p.width,
        height: p.height,
        radius: Math.round(Math.max(p.width, p.height) / 2),
        ageTicks: p.spinTick ?? p.lifeTicks,
        isEx: p.isEX,
        fromAssist: p.fromAssist,
      });
    }

    return list;
  }

  private mapSuperFlash(world: FightWorld): VfxSuperFlashState | null {
    const sf = world.superFlash;
    if (!sf.active || sf.casterId === null) return null;
    const caster = world.fighters[sf.casterId];
    return {
      active: true,
      tick: Math.max(1, 23 - sf.ticksRemaining),
      totalTicks: 22,
      attackerId: caster.characterId,
      moveName: sf.moveName,
      superLevel: sf.superLevel,
      worldX: caster.x - this.cameraX + 320,
      worldY: caster.y,
      facing: caster.facing,
    };
  }

  private mapCrossoverFinale(world: FightWorld): VfxCrossoverFinaleState | null {
    const cin = world.superCinematic;
    const phaseTick = cin?.crossoverPhaseTick ?? 0;
    if (!cin?.active || !cin.crossoverActive || !cin.crossoverAssistId || phaseTick <= 0) {
      this.scratchCrossoverFinale.active = false;
      return null;
    }
    const casterIdx = cin.casterId ?? 0;
    const aSlot = world.assists?.[casterIdx];
    const assistId = cin.crossoverAssistId;
    const spec = getAssistSpec(assistId);
    const moveSlot = aSlot?.activeMoveIdx ?? 0;
    const phase = aSlot?.phase ?? 'ACTIVE';
    const worldX = aSlot?.x ?? Math.max(24, Math.min(STAGE_WIDTH - 24, cin.targetWorldX - cin.facing * 42));
    const worldY = aSlot?.y ?? 0;
    const stageMetric = getStageMetrics(world.rules.stageId);
    const out = this.scratchCrossoverFinale;
    out.active = true;
    out.assistId = assistId;
    out.moveSlot = moveSlot;
    out.moveName = spec.crossoverTitle;
    out.phaseTick = phaseTick;
    out.hitStage = cin.crossoverHitStage ?? 1;
    out.worldX = worldX;
    out.targetWorldX = cin.targetWorldX;
    out.facing = cin.facing;
    out.slot = casterIdx === 0 ? 1 : 2;
    this.assistAtlas?.ensureAssistLoaded?.(assistId);
    out.frameCanvas = this.assistAtlas?.getAssistFrameCanvas(assistId, phase, moveSlot, false) ?? null;
    out.flashCanvas = this.assistAtlas?.getAssistFlashCanvas?.(assistId, phase, moveSlot, false) ?? null;
    out.screenX = Math.round(worldX - this.cameraX + 320);
    out.screenY = Math.round(stageMetric.groundY - worldY + this.cameraY);
    out.targetScreenX = Math.round(cin.targetWorldX - this.cameraX + 320);
    return out;
  }

  private mapWorldVfxEvents(world: FightWorld): FightRenderEvent[] {
    const out = this.scratchEvents;
    out.length = 0;
    const stageMetric = getStageMetrics(world.rules.stageId);
    for (let i = 0; i < world.vfxEvents.length; i++) {
      const ev = world.vfxEvents[i];
      switch (ev.type) {
        case 'hit_spark': {
          const isGuard = ev.level === 4;
          const isThrowTech = ev.level === 5;
          const isKO = ev.level === 6;
          const fallbackStrength =
            ev.level === 1 ? 'light' : ev.level === 6 ? 'superFinal' : ev.counter ? 'heavy' : 'special';
          const strength = ev.strength ?? fallbackStrength;
          out.push({
            type: 'hit_spark',
            payload: {
              worldX: ev.x,
              worldY: ev.y,
              screenX: Math.round(ev.x - this.cameraX + 320),
              screenY: Math.round(stageMetric.groundY - ev.y - 36),
              facing: ev.facing ?? 1,
              strength,
              isCounter: ev.counter,
              isPunishCounter: ev.punishCounter,
              isGuard,
              isGuardLow: ev.isGuardLow,
              isThrowTech,
              isKO,
              defenderId: ev.characterId,
              feel: ev.feel,
            },
          });
          break;
        }
        case 'punish_counter':
          out.push({
            type: 'punish_counter',
            worldX: ev.x,
            worldY: ev.y,
            screenX: Math.round(ev.x - this.cameraX + 320),
            screenY: Math.round(stageMetric.groundY - ev.y - 44),
            strength: ev.strength,
          });
          break;
        case 'cancel_flash':
          out.push({
            type: 'cancel_flash',
            worldX: ev.x,
            worldY: ev.y,
            kind: ev.kind,
          });
          break;
        case 'charge_ready':
          out.push({
            type: 'charge_ready',
            worldX: ev.x,
            worldY: ev.y,
          });
          break;
        case 'guard_cancel_assist':
          out.push({
            type: 'guard_cancel_assist',
            assistId: ev.assistId,
            worldX: ev.x,
            worldY: ev.y,
            screenX: Math.round(ev.x - this.cameraX + 320),
            screenY: Math.round(stageMetric.groundY - ev.y - 44),
          });
          break;
        case 'assist_ready_ring':
          out.push({
            type: 'assist_ready_ring',
            ownerId: ev.ownerId,
            worldX: ev.x,
            worldY: ev.y,
          });
          break;
        case 'max_burst':
          out.push({
            type: 'max_burst',
            worldX: ev.x,
            worldY: ev.y,
            screenX: Math.round(ev.x - this.cameraX + 320),
            screenY: Math.round(stageMetric.groundY - ev.y - 44),
          });
          break;
        case 'smear': {
          const f = world.fighters[ev.fighterId];
          out.push({
            type: 'smear',
            fighterId: f.characterId,
            worldX: ev.x,
            worldY: ev.y,
            facing: ev.facing,
          });
          break;
        }
        case 'ko_burst':
          if (ev.loserId !== null) {
            const loser = world.fighters[ev.loserId];
            out.push({
              type: 'hit_spark',
              payload: {
                worldX: loser.x,
                worldY: loser.y + 44,
                facing: loser.facing,
                strength: 'superFinal',
                isKO: true,
                defenderId: ev.loserChar ?? undefined,
              },
            });
          }
          if (ev.isPerfect) {
            out.push({ type: 'callout', kind: 'PERFECT!', screenX: 320, screenY: 135 });
          }
          break;
        case 'guard_crush':
          out.push({
            type: 'guard_crush_burst',
            worldX: ev.x,
            worldY: 48,
            screenX: Math.round(ev.x - this.cameraX + 320),
            screenY: 130,
            shakeA0: 5,
          });
          break;
        case 'counter_parry':
          out.push({
            type: 'counter_parry',
            worldX: ev.x,
            worldY: ev.y,
            screenX: Math.round(ev.x - this.cameraX + 320),
            screenY: 128,
          });
          break;
        case 'ground_impact':
          out.push({
            type: 'ground_impact',
            worldX: ev.x,
            heavy: ev.heavy,
          });
          break;
        case 'assist_spawn':
          out.push({
            type: 'assist_spawn',
            assistId: ev.assistId,
            worldX: ev.x,
            worldY: ev.y,
            facing: ev.facing,
          });
          break;
        case 'assist_exit':
          out.push({
            type: 'assist_exit',
            assistId: ev.assistId,
            worldX: ev.x,
            worldY: ev.y,
          });
          break;
        case 'assist_interrupt':
          out.push({
            type: 'assist_interrupt',
            assistId: ev.assistId,
            worldX: ev.x,
            worldY: ev.y,
          });
          break;
        case 'assist_heal':
          out.push({
            type: 'assist_heal',
            worldX: ev.x,
            worldY: ev.y,
            screenX: Math.round(ev.x - this.cameraX + 320),
            screenY: Math.round(stageMetric.groundY - ev.y - 24),
            healHp: ev.healHp,
          });
          break;
        case 'assist_callout':
          out.push({
            type: 'callout',
            kind: ev.text,
            screenX: Math.max(96, Math.min(544, Math.round(ev.x - this.cameraX + 320))),
            screenY: Math.max(88, Math.min(200, Math.round(stageMetric.groundY - ev.y))),
          });
          break;
        case 'crossover_super': {
          const caster = world.fighters[ev.casterId];
          this.assistAtlas?.ensureAssistLoaded?.(ev.assistId);
          const casterPortrait = this.spriteAtlas?.getSuperPortrait?.(caster.characterId, caster.useAltColor) ?? null;
          const assistPortrait = this.assistAtlas?.getAssistPortraitCanvas?.(ev.assistId) ?? null;
          out.push({
            type: 'crossover_super',
            casterId: caster.characterId,
            assistId: ev.assistId,
            title: ev.title,
            callout: ev.callout,
            worldX: ev.x,
            worldY: ev.y,
            facing: ev.facing,
            casterPortrait,
            assistPortrait,
          });
          break;
        }
        case 'tech_throw':
          out.push({
            type: 'hit_spark',
            payload: { worldX: ev.x, worldY: ev.y, facing: 1, strength: 'light', isThrowTech: true },
          });
          out.push({
            type: 'callout',
            kind: 'TECH!',
            screenX: Math.round(ev.x - this.cameraX + 320),
            screenY: 145,
          });
          break;
        case 'wall_bounce':
          out.push({ type: 'burst_ring', worldX: ev.x, worldY: ev.y, color: '#FACC15', maxRadius: 42 });
          out.push({ type: 'screen_shake', a0: 5 });
          break;
        case 'projectile_break':
          out.push({ type: 'burst_ring', worldX: ev.x, worldY: ev.y, color: '#FFFFFF', maxRadius: 32 });
          break;
        case 'pack_clip':
          out.push({ type: 'pack_clip', clipId: ev.clipId, worldX: ev.x, worldY: ev.y, facing: ev.facing, scale: ev.scale });
          break;
        case 'dust':
          out.push({ type: 'dust', worldX: ev.x, facing: ev.facing, count: 3 });
          break;
        case 'roll_dodge':
          out.push({
            type: 'dust',
            worldX: ev.x,
            facing: (ev.facing * ev.dir) as 1 | -1,
            count: ev.guardCancel ? 5 : 4,
          });
          if (ev.guardCancel) {
            out.push({ type: 'burst_ring', worldX: ev.x, worldY: 44, color: '#FACC15', maxRadius: 48 });
          }
          break;
        case 'floor_glow': {
          const validColors = ['green', 'blue', 'pink', 'cyan', 'orange', 'gold', 'purple'] as const;
          const matched = validColors.find((c) => ev.color.includes(c)) ?? 'gold';
          out.push({
            type: 'floor_glow',
            worldX: ev.x,
            color: matched,
            radiusX: Math.max(24, Math.round(ev.width / 2)),
            alpha: Math.min(1, ev.intensity),
          });
          break;
        }
        case 'afterimage':
          break;
      }
    }
    return out;
  }

  private renderSlowZones(
    ctx: CanvasRenderingContext2D,
    zones: readonly SlowZoneRuntime[],
    camX: number,
    camY: number,
    groundY: number,
  ): void {
    if (zones.length === 0) return;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    const sy = Math.round(groundY + camY);
    for (const z of zones) {
      const left = Math.round(z.x - camX + 320);
      const w = Math.round(z.width);
      ctx.globalAlpha = Math.min(0.84, z.remainingTicks / 60);
      ctx.fillStyle = '#0EA5E9';
      ctx.fillRect(left, sy - 3, w, 6);
      ctx.fillStyle = '#BAE6FD';
      ctx.fillRect(left + 2, sy - 2, Math.max(4, w - 4), 2);
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(left + ((this.presentationTick * 2) % Math.max(8, w - 8)), sy - 3, 6, 2);
    }
    ctx.restore();
  }

  private renderFighterShadows(
    ctx: CanvasRenderingContext2D,
    fighters: readonly [FighterRenderView, FighterRenderView],
    camX: number,
    camY: number,
    groundY: number,
    tc: ThrowChoreoSample | null = null,
    assists?: readonly [AssistRenderView | null, AssistRenderView | null],
  ): void {
    const prevAlpha = ctx.globalAlpha;
    const prevSmoothing = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = true;
    for (const f of fighters) {
      const shadow = this.getShadowCanvas(f.pushboxWidth ?? 40, this.activeStageId);
      if (!shadow) continue;
      let fx = f.x;
      let fy = f.y;
      if (tc && tc.active) {
        if (f.slot === tc.attackerSlot) {
          fx = f.x + f.facing * tc.attX;
          fy = tc.attY;
        } else if (f.slot === tc.victimSlot) {
          fx = tc.vicWorldX;
          fy = tc.vicY;
        }
      }
      const heightScale = Math.max(0.45, 1 - Math.max(0, fy) / 160);
      const isLying = f.actionState === 'KNOCKDOWN_LIE';
      const isFalling =
        f.actionState === 'KO_FALL' ||
        f.actionState === 'KNOCKDOWN_FALL' ||
        f.actionState === 'LAUNCHED';
      const widthMult = isLying ? 1.55 : isFalling ? 1.25 : 1.0;
      const sx = Math.round(fx - camX + 320 + (isLying ? -f.facing * 6 : 0));
      const sy = Math.round(groundY + camY + 1);
      const dw = Math.round(shadow.width * heightScale * widthMult);
      const dh = Math.round(shadow.height * Math.max(0.65, heightScale));

      ctx.globalAlpha = Math.max(0.24, heightScale);
      ctx.drawImage(shadow, sx - Math.round(dw / 2), sy - Math.round(dh / 2), dw, dh);
    }
    if (assists) {
      for (let i = 0; i < 2; i++) {
        const a = assists[i];
        if (!a) continue;
        const shadow = this.getShadowCanvas(a.hurtboxW, this.activeStageId);
        if (!shadow) continue;
        const heightScale = Math.max(0.45, 1 - Math.max(0, a.y) / 160);
        const sx = Math.round(a.x - camX + 320);
        const sy = Math.round(groundY + camY + 1);
        const dw = Math.round(shadow.width * heightScale);
        const dh = Math.round(shadow.height * Math.max(0.65, heightScale));
        ctx.globalAlpha = Math.max(0.2, heightScale * a.alphaFade * 0.85);
        ctx.drawImage(shadow, sx - Math.round(dw / 2), sy - Math.round(dh / 2), dw, dh);
      }
    }
    ctx.imageSmoothingEnabled = prevSmoothing;
    ctx.globalAlpha = prevAlpha;
  }

  private renderFighter(
    ctx: CanvasRenderingContext2D,
    f: FighterRenderView,
    camX: number,
    camY: number,
    groundY: number,
    tc: ThrowChoreoSample | null = null,
  ): void {

    // Hitstop 期間受擊抖動（僅套用於受擊／防禦方，攻方維持 0 鎖定出拳姿勢）
    let hitShakeX = 0;
    const isDefenderShakeState =
      f.actionState === 'HITSTUN' ||
      f.actionState === 'LAUNCHED' ||
      f.actionState === 'KNOCKDOWN_FALL' ||
      f.actionState === 'KO_FALL' ||
      f.actionState === 'GUARD_STUN';
    if (isDefenderShakeState && f.hitstopTicks > 0 && (f.hitShakeAmplitude ?? 0) > 0) {
      const sign = Math.floor(f.hitstopTicks / 2) % 2 === 0 ? 1 : -1;
      hitShakeX = sign * (f.hitShakeAmplitude ?? 1);
    }

    const isThrowAttacker = Boolean(tc && tc.active && f.slot === tc.attackerSlot);
    const isThrowVictim = Boolean(tc && tc.active && f.slot === tc.victimSlot);

    const sx = isThrowVictim && tc
      ? Math.round(tc.vicWorldX - camX + 320)
      : Math.round(f.x - camX + 320 + hitShakeX);
    const sy = isThrowVictim && tc
      ? Math.round(groundY - tc.vicY + camY)
      : Math.round(groundY - f.y + camY);

    // Throw art: [frame list, cell]
    let throwKey: string | null = null;
    let throwCell = 0;
    let throwCells = 4;
    let stepBackX = 0;
    let stepBackY = 0;
    let stepBackTurn = 0;
    let drawFacing = f.facing;
    const hasThrownArt = Boolean(this.spriteAtlas?.hasFrames?.(f.id, 'THROWN'));
    const slammed = this.thrown[f.slot - 1];
    const throwRecovery = Boolean(f.isThrowExec && f.throwImpactApplied) && Boolean(this.spriteAtlas?.hasFrames?.(f.id, 'THROW'));
    let flat = false;
    let attCell: AttackerCell | null = null;
    if (isThrowAttacker && tc && tc.attCell !== null) {
      attCell = tc.attCell;
      drawFacing = tc.attFacing;
    } else if (isThrowVictim && tc) {
      drawFacing = tc.vicFacing;
      flat = tc.vicFlat;
      if (tc.vicPose >= 0) {
        throwKey = 'THROWN';
        throwCell = tc.vicPose;
      }
    } else if (throwRecovery) {
      // Stay bent over the opponent for a moment after the slam, then straighten up
      const since = (f.stateTick ?? 0) - (f.throwImpactTick ?? 0);
      if (since <= 12) {
        const style = getThrowStyle(f.throwStyle, f.throwMoveId === 'M11' ? 'M11' : 'M5');
        // From lying or a headstand they get up through a crouch
        attCell = since <= 7 ? style.after : typeof style.after === 'number' ? null : 1;
        if (since <= 7) stepBackTurn = ((style.afterTurn ?? 0) * Math.PI) / 180;
        stepBackX = (style.afterX ?? 0) * Math.max(0, 1 - since / 8);
        stepBackY = (style.afterY ?? 0) * Math.max(0, 1 - since / 3);
        if (attCell !== null) drawFacing = this.throwFacing(f.facing, 1, false);
      }
    } else if (slammed && hasThrownArt) {
      throwKey = 'THROWN';
      throwCell = f.hitstopTicks > 0 ? 3 : 1;
      // Bounces away head first, which matches the lying pose that follows
      if (throwCell === 1 || this.fallsAway) drawFacing = f.facing === 1 ? -1 : 1;
    } else if (slammed) {
      flat = true;
    }
    if (attCell === 'lie' || attCell === 'flip') {
      throwKey = 'THROWN';
      throwCell = attCell === 'lie' ? 3 : 2;
    } else if (typeof attCell === 'number') {
      throwKey = 'THROW';
      throwCell = attCell;
    } else if (attCell) {
      throwKey = attCell[0];
      throwCell = attCell[1];
      throwCells = attCell[2];
    }

    let frameCanvas: HTMLCanvasElement | null = null;
    if (this.spriteAtlas) {
      if (throwKey) {
        frameCanvas = this.spriteAtlas.getFrameCanvas(f.id, throwKey, throwCell, throwCells, f.useAltColor);
      } else if (flat) {
        frameCanvas = this.spriteAtlas.getFrameCanvas(f.id, 'KNOCKDOWN_LIE', 0, 1, f.useAltColor);
      } else if (throwRecovery) {
        frameCanvas = this.spriteAtlas.getFrameCanvas(f.id, 'IDLE', 0, 4, f.useAltColor);
      } else if (f.isHitFlash && this.spriteAtlas.getFlashFrameCanvas) {
        frameCanvas = this.spriteAtlas.getFlashFrameCanvas(
          f.id,
          f.actionState,
          f.animFrameIdx,
          f.animTotalFrames,
          f.animPhase,
        );
      } else {
        const stateKey = f.poseHint ?? f.actionState;
        frameCanvas = this.spriteAtlas.getFrameCanvas(
          f.id,
          stateKey,
          f.poseHint ? (f.poseHintIdx ?? 0) : f.animFrameIdx,
          f.poseHint ? (f.poseHintTotal ?? 1) : f.animTotalFrames,
          f.useAltColor,
          f.poseHint ? undefined : f.animPhase,
        );
      }
    }

    // Upright knockdown sprites rotate smoothly onto floor
    let bodyAngle = 0;
    let squashX = 1;
    let squashY = 1;
    let lungeX = 0;
    let bobY = 0;

    if (
      (f.actionState === 'HITSTUN' ||
        f.actionState === 'LAUNCHED' ||
        f.actionState === 'KNOCKDOWN_FALL' ||
        f.actionState === 'KO_FALL') &&
      f.hitstopTicks > 0
    ) {
      // Impact-Onset Squash/Stretch + 3-Zone Hit-Reel along blow axis while frozen in Hitstop
      if (f.hitZone === 'head') {
        bodyAngle = -0.24;
        lungeX = -4;
        squashX = 0.86;
        squashY = 1.14;
      } else if (f.hitZone === 'legs') {
        bodyAngle = 0.14;
        lungeX = -2;
        squashX = 1.16;
        squashY = 0.82;
        bobY = 4;
      } else {
        bodyAngle = 0.12;
        lungeX = 2;
        squashX = 0.82;
        squashY = 1.16;
      }
    } else if (f.actionState === 'KO_FALL' || f.actionState === 'KNOCKDOWN_FALL' || f.actionState === 'LAUNCHED') {
      const vy = f.vy ?? 0;
      const fallT = Math.min(1, Math.max(0, (6.0 - vy) / 11.5));
      if ((f.knockdownPhaseTick ?? 0) >= 1) {
        // Phase 4 Ground Bounce secondary hop wobble
        bodyAngle = -0.24 * Math.sin(fallT * Math.PI);
      } else {
        bodyAngle = -(0.22 + 0.55 * fallT);
      }
      squashX = 0.94 + 0.08 * fallT;
      squashY = 1.06 - 0.08 * fallT;
    } else if (f.actionState === 'KNOCKDOWN_LIE') {
      // Phase 3 Impact squash -> Phase 5 Lying breathing rhythm
      const kt = f.knockdownPhaseTick ?? 99;
      bodyAngle = 0;
      if (kt <= 6) {
        const sqT = (6 - kt) / 6;
        squashX = 1 + 0.12 * sqT;
        squashY = 1 - 0.14 * sqT;
      } else {
        const breathe = Math.sin(kt * 0.16);
        squashX = 1 + breathe * 0.015;
        squashY = 1 - breathe * 0.02;
      }
    } else if (f.actionState === 'WAKEUP') {
      const wT = Math.min(1, Math.max(0, ((f.knockdownPhaseTick ?? 1) - 1) / 12));
      bodyAngle = -0.22 * Math.sin(wT * Math.PI);
        bobY = Math.round(-4 * Math.sin(wT * Math.PI));
    } else if (f.actionState === 'HITSTUN') {
      const st = f.stateTick ?? 1;
      const recoil = Math.max(0, 1 - (st - 1) / 10);
      if ((f.crumpleTicks ?? 0) > 0) {
        // Punish Counter heavy crumple: progressive knee buckle
        const cT = Math.min(1, st / 18);
        bodyAngle = 0.28 * Math.sin(cT * Math.PI * 0.65);
        squashX = 1 + 0.1 * cT;
        squashY = 1 - 0.14 * cT;
        bobY = Math.round(10 * cT);
      } else if (f.hitZone === 'head') {
        bodyAngle = -0.24 * recoil;
        lungeX = Math.round(-7 * recoil);
        squashX = 1 - 0.05 * recoil;
        squashY = 1 + 0.05 * recoil;
      } else if (f.hitZone === 'legs') {
        bodyAngle = 0.16 * recoil;
        lungeX = Math.round(-5 * recoil);
        squashX = 1 + 0.08 * recoil;
        squashY = 1 - 0.08 * recoil;
        bobY = Math.round(3 * recoil);
      } else {
        bodyAngle = -0.18 * recoil;
        lungeX = Math.round(-6 * recoil);
        squashX = 1 - 0.06 * recoil;
        squashY = 1 + 0.06 * recoil;
      }
    } else if (f.actionState === 'GUARD_STUN') {
      // Zero-art procedural block recoil so blocking heavy hits reads clearly vs static GUARD_STAND
      // Keep |bodyAngle| < 0.1 so fighter pivots smoothly on grounded feet without crossing the knockdown pivot branch
      const st = f.stateTick ?? 1;
      const recoil = f.hitstopTicks > 0 ? 1 : Math.max(0.25, 1 - (st - 1) / 10);
      const amp = Math.min(1, Math.max(0, ((f.hitShakeAmplitude ?? 1) - 0.5) / 2.5));
      bodyAngle = -(0.055 + 0.04 * amp) * recoil;
      squashX = 1 - 0.06 * recoil;
      squashY = 1 + 0.05 * recoil;
      lungeX = Math.round(-(2 + 2 * amp) * recoil);
    } else if (f.actionState === 'INTRO_POSE') {
      const st = f.stateTick ?? 1;
      const bounce = Math.abs(Math.sin(st * 0.15));
      squashX = 1 - bounce * 0.03;
      squashY = 1 + bounce * 0.04;
      bobY = Math.round(-bounce * 3);
    } else if (f.actionState === 'COUNTER_STANCE') {
      const pulse = Math.sin(this.presentationTick * 0.45);
      squashX = 1.04 + pulse * 0.02;
      squashY = 0.94 - pulse * 0.02;
      bobY = 3;
    } else if (f.actionState === 'WIN_POSE') {
      const st = f.stateTick ?? 1;
      const hop = Math.max(0, Math.sin(st * 0.18));
      bobY = Math.round(-hop * 6);
      squashX = 1 - hop * 0.03;
      squashY = 1 + hop * 0.04;
    } else if (f.actionState === 'IDLE') {
      const breath = Math.sin(this.presentationTick * 0.14);
      squashX = 1 - breath * 0.018;
      squashY = 1 + breath * 0.024;
      bobY = Math.round(-breath);
    } else if (f.actionState === 'WALK_FWD' || f.actionState === 'WALK_BACK') {
      const stride = Math.sin(this.presentationTick * 0.28);
      bobY = Math.round(-Math.abs(stride) * 1.5);
      bodyAngle = f.actionState === 'WALK_FWD' ? 0.035 : -0.035;
    } else if (f.actionState === 'ROLL_FWD' || f.actionState === 'ROLL_BACK') {
      const tRoll = Math.min(1, Math.max(0, ((f.stateTick ?? 1) - 1) / 21));
      const rollDir = f.actionState === 'ROLL_FWD' ? 1 : -1;
      const eased = 1 - Math.pow(1 - tRoll, 1.35);
      const tuck = Math.sin(tRoll * Math.PI);
      bodyAngle = eased * Math.PI * 2 * rollDir;
      squashX = 0.88 + 0.1 * tuck;
      squashY = 0.86 - 0.1 * tuck;
      bobY = Math.round(-6 * tuck);
    } else if (f.actionState === 'LANDING') {
      // Track A: 4-tick damped knee compression rebound on landing
      const lt = Math.max(1, Math.min(4, f.stateTick ?? 1));
      const damp = (5 - lt) / 4;
      squashX = 1 + 0.12 * damp;
      squashY = 1 - 0.14 * damp;
      bobY = Math.round(4 * damp);
    } else if (f.actionState === 'AIRBORNE' && (f.vy ?? 0) > 1.2) {
      squashX = 0.94;
      squashY = 1.06;
    } else if (
      f.actionState.startsWith('M') ||
      f.actionState === 'COUNTER_STRIKE' ||
      /^([2456j](LP|MP|HP|LK|MK|HK))$/.test(f.actionState) ||
      f.actionState === 'J_P' ||
      f.actionState === 'J_K'
    ) {
      const totalF = Math.max(1, f.animTotalFrames);
      const phaseT = (f.animFrameIdx + 0.5) / totalF;
      const isStartup = f.animPhase ? (f.animPhase === 'startup' || f.animPhase === 'flash') : phaseT < 0.26;
      const isActiveWindow = f.animPhase ? f.animPhase === 'active' : (phaseT >= 0.26 && phaseT < 0.58);
      const isRecovery = f.animPhase ? f.animPhase === 'recovery' : (!isStartup && !isActiveWindow);
      const isCrouchNormal = f.actionState.startsWith('2') || f.isCrouchAttack;
      const isAntiAir = f.actionState === '2HP';
      const isSweep = f.actionState === '2HK';
      const isHeavy =
        f.actionState.endsWith('HP') ||
        f.actionState.endsWith('HK') ||
        f.actionState === 'COUNTER_STRIKE' ||
        f.actionState === 'M12' ||
        Boolean(f.isChargeMove) ||
        Boolean(f.isTcFinisher);
      const isMed = f.actionState.endsWith('MP') || f.actionState.endsWith('MK');
      const isWhiffRecovery = isRecovery && f.hasContacted === false;
      const recProgress = Math.max(0, Math.min(1, (phaseT - 0.52) / 0.48));
      const recT = 1 - recProgress * recProgress * recProgress; // easeOutCubic settle curve

      // Fallback smear arc for direct FightRenderer2D.render() callers without FightWorld
      if (
        !f.animPhase &&
        (isHeavy || isMed || f.actionState === 'M7' || f.actionState === 'M8') &&
        f.animFrameIdx === Math.max(1, Math.floor(totalF * 0.26)) &&
        this.presentationTick % 2 === 0
      ) {
        const arcY = isSweep ? f.y + 18 : isAntiAir ? f.y + 72 : isCrouchNormal ? f.y + 34 : f.y + 54;
        const arcAngle = isAntiAir ? -0.9 : isSweep ? 0.45 : -0.15;
        this.vfx.spawnSmearArc(f.id, f.x + f.facing * 24, arcY, f.facing, arcAngle, isHeavy ? 38 : 26);
      }

      if (isAntiAir) {
        if (isStartup) {
          squashX = 1.06;
          squashY = 0.86;
          bobY = 6;
        } else if (isActiveWindow) {
          squashX = 0.96;
          squashY = 1.08;
          bodyAngle = -0.18;
          bobY = -4;
          lungeX = 3;
        } else if (isWhiffRecovery) {
          lungeX = Math.round(5 * (0.4 + 0.6 * recT));
          bodyAngle = 0.11 * recT;
        }
      } else if (isSweep) {
        squashX = isActiveWindow ? 1.14 : 1.06;
        squashY = 0.78;
        bobY = 8;
        lungeX = isActiveWindow ? 6 : isWhiffRecovery ? Math.round(8 * (0.4 + 0.6 * recT)) : 0;
        if (isWhiffRecovery) bodyAngle = 0.10 * recT;
      } else if (isCrouchNormal) {
        squashX = isActiveWindow ? 1.08 : 1.04;
        squashY = 0.84;
        bobY = 6;
        lungeX = isActiveWindow ? (isMed ? 4 : 2) : isWhiffRecovery ? Math.round((isHeavy ? 6 : 3) * recT) : -1;
        if (isWhiffRecovery) bodyAngle = (isHeavy ? 0.08 : 0.04) * recT;
      } else if (isStartup) {
        // Track A: 2-stage nonlinear Anticipation (0..75% easeOutQuad coil back -> 75..100% snap forward)
        const sNorm = Math.min(1, phaseT / 0.28);
        if (sNorm <= 0.75) {
          const tq = sNorm / 0.75;
          const pull = 1 - (1 - tq) * (1 - tq);
          squashX = 1 - 0.07 * pull;
          squashY = 1 + 0.07 * pull;
          bodyAngle = (isHeavy ? -0.06 : -0.03) * pull;
          lungeX = Math.round((isHeavy ? -5 : -2) * pull);
        } else {
          const snap = (sNorm - 0.75) / 0.25;
          const burst = snap * snap;
          squashX = 0.93 + 0.12 * burst;
          squashY = 1.07 - 0.1 * burst;
          lungeX = Math.round(-4 + 8 * burst);
        }
      } else if (isActiveWindow) {
        const activeSpan = f.animPhase ? Math.min(1, Math.max(0.15, phaseT)) : (phaseT - 0.26) / 0.32;
        const thrust = Math.sin(Math.min(1, Math.max(0, activeSpan)) * Math.PI);
        if (isHeavy) {
          squashX = 1 + 0.12 * thrust;
          squashY = 1 - 0.08 * thrust;
          lungeX = Math.round(11 * thrust);
        } else if (isMed) {
          squashX = 1 + 0.07 * thrust;
          squashY = 1 - 0.05 * thrust;
          lungeX = Math.round(7 * thrust);
        } else {
          squashX = 1 + 0.04 * thrust;
          squashY = 1 - 0.03 * thrust;
          lungeX = Math.round(3 * thrust);
        }
      } else if (isWhiffRecovery) {
        // Track A: Damped Whiff Overshoot wobble vs crisp contact recovery
        const wobble = Math.sin(recProgress * Math.PI * 1.5) * Math.exp(-recProgress * 2.2);
        const overFactor = 0.42 + 0.58 * recT;
        lungeX = Math.round((isHeavy ? 11 : isMed ? 6 : 3) * overFactor + wobble * 3);
        bodyAngle = (isHeavy ? 0.14 : isMed ? 0.08 : 0.04) * (0.35 + 0.65 * recT) + wobble * 0.04;
        squashX = 1 + (isHeavy ? 0.06 : 0.03) * recT;
        squashY = 1 - (isHeavy ? 0.05 : 0.025) * recT;
      } else {
        lungeX = Math.round((isHeavy ? 3 : 1) * recT);
      }
    }

    if (slammed) {
      const held = f.hitstopTicks > 0;
      bodyAngle = 0;
      lungeX = 0;
      squashX = held ? 1.1 : 1;
      squashY = held ? 0.9 : 1;
      bobY = held ? f.y : 0; // the simulator starts the bounce 12px up; the impact itself is on the floor
    }

    if (throwRecovery) {
      lungeX += Math.round(stepBackX * f.facing * drawFacing);
      bobY -= Math.round(stepBackY);
      bodyAngle = stepBackTurn;
    }

    // 若啟用殘影發射，同步儲存變形參數讓 KO_FALL 旋轉與壓扁殘影完全貼合本體
    if (isThrowAttacker && tc) {
      lungeX = tc.attX * f.facing * drawFacing;
      bobY = -tc.attY;
      bodyAngle = tc.attAngle;
      squashX = tc.attSqX;
      squashY = tc.attSqY;
    } else if (isThrowVictim && tc) {
      lungeX = 0;
      bobY = 0;
      bodyAngle = tc.vicAngle;
      squashX = tc.vicSqX;
      squashY = tc.vicSqY;
    }

    if (frameCanvas && isThrowVictim && tc && tc.vicPose >= 0 && tc.progress > 0.84 && tc.vicPivotY === 42 && this.presentationTick % 2 === 0) {
      this.vfx.spawnAfterimage(frameCanvas, tc.vicWorldX, tc.vicY, drawFacing, f.id, Boolean(f.isExActive), {
        bodyAngle, squashX, squashY, bobY: 0, lungeX: 0,
      });
    }

    if (frameCanvas && f.emitAfterimage && this.presentationTick % 2 === 0) {
      this.vfx.spawnAfterimage(frameCanvas, f.x, f.y, f.facing, f.id, Boolean(f.isExActive), {
        bodyAngle,
        squashX,
        squashY,
        bobY,
        lungeX,
      });
    }

    if (f.isZoneActive && this.presentationTick % 12 === 0) {
      this.vfx.spawnFloorGlow(f.x, 'cyan', 46, 0.44, 14);
    }

    ctx.save();
    ctx.translate(sx, sy + bobY);
    if (f.isMaxMode) {
      const auraIdx = Math.floor(this.presentationTick / 3) % 8;
      const auraFrame = vfxAtlas.getFrame('max_burst_aura', auraIdx);
      if (auraFrame) {
        const aw = 148;
        const ah = 148;
        const footY = Math.round((238 / 256) * ah);
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.88 + 0.1 * Math.sin(this.presentationTick * 0.45);
        ctx.drawImage(auraFrame, -(aw >> 1), -footY, aw, ah);
        ctx.restore();
      }
    } else if (f.isZoneActive) {
      ctx.save();
      ctx.strokeStyle = this.presentationTick % 8 < 4 ? '#5ED1C8' : '#FACC15';
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.72;
      ctx.beginPath();
      ctx.ellipse(0, 0, 26, 7, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else if ((f.chargeReadyRatio ?? 0) >= 1 && (f.actionState === 'WALK_BACK' || f.actionState === 'CROUCH' || f.actionState === 'GUARD_CROUCH' || f.actionState === 'GUARD_STAND' || f.actionState === 'IDLE')) {
      // Subtle Charge Ready cyan pulse ring under feet
      ctx.save();
      ctx.strokeStyle = this.presentationTick % 6 < 3 ? '#22D3EE' : '#38BDF8';
      ctx.lineWidth = 1.6;
      ctx.globalAlpha = 0.36 + 0.16 * Math.sin(this.presentationTick * 0.32);
      ctx.beginPath();
      ctx.ellipse(0, 0, 22, 5.5, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.scale(drawFacing, 1);

    const isRolling = f.actionState === 'ROLL_FWD' || f.actionState === 'ROLL_BACK';
    if (isThrowAttacker || stepBackTurn !== 0 || (isThrowVictim && !flat)) {
      let pivotX = 0;
      let pivotY = 42;
      if (tc && isThrowAttacker) {
        pivotX = tc.attPivotX;
        pivotY = tc.attPivotY;
      } else if (tc && isThrowVictim) {
        pivotX = tc.vicPivotX;
        pivotY = tc.vicPivotY;
      } else if (frameCanvas) {
        const mid = this.bodyMiddle(frameCanvas);
        pivotX = mid[0];
        pivotY = mid[1];
      }
      if (lungeX !== 0) ctx.translate(lungeX, 0);
      ctx.translate(pivotX, -pivotY);
      ctx.scale(squashX, squashY);
      if (bodyAngle !== 0) ctx.rotate(bodyAngle);
      ctx.translate(-pivotX, pivotY);
    } else if (isRolling) {
      // Pivot cleanly around tucked center-of-mass for smooth 360-deg somersault
      ctx.translate(0, -34);
      ctx.scale(squashX, squashY);
      ctx.rotate(bodyAngle);
      ctx.translate(0, 34);
    } else if (Math.abs(bodyAngle) >= 0.1) {
      const lieT = Math.min(1, Math.abs(bodyAngle) / 1.54);
      const pivotY = -44 + 30 * lieT;
      ctx.translate(0, pivotY);
      ctx.scale(squashX, squashY);
      ctx.rotate(bodyAngle);
      ctx.translate(0, 44);
    } else {
      if (lungeX !== 0) ctx.translate(lungeX, 0);
      if (bodyAngle !== 0) ctx.rotate(bodyAngle);
      if (squashX !== 1 || squashY !== 1) ctx.scale(squashX, squashY);
    }

    if (frameCanvas) {
      // 以 (120, 218) 腳底中心為原點，將 240×240 HD 畫格映至 120×120 邏輯座標（2× 畫布下剛好 1:1 像素清晰）
      const drawW = frameCanvas.width / 2;
      const drawH = frameCanvas.height / 2;
      const ox = (SPRITE_ORIGIN_X === 48 ? 60 : SPRITE_ORIGIN_X);
      const oy = (SPRITE_ORIGIN_Y === 88 ? 109 : SPRITE_ORIGIN_Y);
      const light = getStageFighterLighting(this.activeStageId);

      if (
        light &&
        !f.isHitFlash &&
        this.ensureFighterLightingScratches(frameCanvas.width, frameCanvas.height) &&
        this.fighterTintCtx &&
        this.fighterTintCanvas &&
        this.fighterRimCtx &&
        this.fighterRimCanvas
      ) {
        const fw = frameCanvas.width;
        const fh = frameCanvas.height;
        const ft = this.fighterTintCtx;
        const fr = this.fighterRimCtx;
        // 內層邊緣光位移：依舞台方向光切換上光或左上光，抵銷 f.facing 翻轉
        const rimShiftX = light.rimDir === 'top-left' ? 3 * f.facing : 0;
        const rimShiftY = 3;

        fr.clearRect(0, 0, fw, fh);
        fr.globalCompositeOperation = 'source-over';
        fr.drawImage(frameCanvas, 0, 0);
        fr.globalCompositeOperation = 'destination-out';
        fr.drawImage(frameCanvas, rimShiftX, rimShiftY);
        fr.globalCompositeOperation = 'source-in';
        fr.fillStyle = light.rim;
        fr.fillRect(0, 0, fw, fh);
        fr.globalCompositeOperation = 'source-over';

        ft.clearRect(0, 0, fw, fh);
        ft.globalCompositeOperation = 'source-over';
        ft.drawImage(frameCanvas, 0, 0);
        ft.globalCompositeOperation = 'source-atop';
        ft.fillStyle = light.ambient;
        ft.fillRect(0, 0, fw, fh);
        ft.drawImage(this.fighterRimCanvas, 0, 0);
        ft.globalCompositeOperation = 'source-over';

        ctx.drawImage(this.fighterTintCanvas, 0, 0, fw, fh, -ox, -oy, drawW, drawH);
      } else {
        ctx.drawImage(frameCanvas, -ox, -oy, drawW, drawH);
      }
      if (f.isGuardFlash && this.spriteAtlas?.getFlashFrameCanvas) {
        const flashCanvas = this.spriteAtlas.getFlashFrameCanvas(
          f.id,
          f.actionState,
          f.animFrameIdx,
          f.animTotalFrames,
          f.animPhase,
        );
        if (flashCanvas) {
          ctx.save();
          if (
            this.ensureFighterLightingScratches(flashCanvas.width, flashCanvas.height) &&
            this.fighterTintCtx &&
            this.fighterTintCanvas
          ) {
            const fw = flashCanvas.width;
            const fh = flashCanvas.height;
            const ft = this.fighterTintCtx;
            ft.clearRect(0, 0, fw, fh);
            ft.globalCompositeOperation = 'source-over';
            ft.drawImage(flashCanvas, 0, 0);
            ft.globalCompositeOperation = 'source-atop';
            ft.fillStyle = '#BAE6FD';
            ft.fillRect(0, 0, fw, fh);
            ft.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = 0.62;
            ctx.drawImage(this.fighterTintCanvas, 0, 0, fw, fh, -ox, -oy, drawW, drawH);
          } else {
            ctx.globalAlpha = 0.48;
            ctx.drawImage(flashCanvas, -ox, -oy, drawW, drawH);
          }
          ctx.restore();
        }
      }
    } else {
      // 尚未載入 SpriteAtlas 時的乾淨高對比像素人偶佔位（嚴格鎖定 (48, 88) 原點）
      const bodyH = f.isCrouch ? 52 : 82;
      const bodyW = f.pushboxWidth ?? 38;
      const fallback = { p1: '#38BDF8', p2: '#F97316' };
      const color = f.useAltColor ? fallback.p2 : fallback.p1;
      ctx.fillStyle = '#1A1625';
      ctx.fillRect(-Math.round(bodyW / 2) - 1, -bodyH - 1, bodyW + 2, bodyH + 2);
      ctx.fillStyle = f.isHitFlash ? '#FFFFFF' : color;
      ctx.fillRect(-Math.round(bodyW / 2), -bodyH, bodyW, bodyH);
      ctx.fillStyle = '#FDBA74';
      ctx.fillRect(-10, -bodyH + 4, 20, 18);
    }

    if (f.isMaxMode && this.presentationTick % 10 < 4) {
      // Super Saiyan 2 crackling blue lightning overlay flashes intermittently in front of fighter
      const boltIdx = (Math.floor(this.presentationTick / 2) + 3) % 8;
      const boltFrame = vfxAtlas.getFrame('max_burst_aura', boltIdx);
      if (boltFrame) {
        const aw = 142;
        const ah = 142;
        const footY = Math.round((238 / 256) * ah);
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = this.presentationTick % 4 === 0 ? 0.44 : 0.24;
        ctx.drawImage(boltFrame, -(aw >> 1), -footY, aw, ah);
        ctx.restore();
      }
    }

    ctx.restore();

    // 緊急翻滾專屬 8 格像素風旋與地面揚塵特效（vfx_roll_dodge_8f.png）
    if (isRolling) {
      const tRoll = Math.min(1, Math.max(0, ((f.stateTick ?? 1) - 1) / 21));
      const rollDir = f.actionState === 'ROLL_FWD' ? 1 : -1;
      const rollCount = vfxAtlas.getFrameCount('roll_dodge');
      const rollFrame = rollCount > 0 ? vfxAtlas.getFrame('roll_dodge', Math.min(rollCount - 1, Math.floor(tRoll * rollCount))) : null;
      if (rollFrame) {
        const size = 116;
        const baseOffset = Math.round(size * (236 / 256));
        ctx.save();
        ctx.translate(sx, sy);
        ctx.scale(f.facing * rollDir, 1);
        ctx.imageSmoothingEnabled = false;
        ctx.globalAlpha = tRoll < 0.72 ? 0.94 : Math.max(0.2, (1 - tRoll) / 0.28);
        ctx.drawImage(rollFrame, -Math.round(size / 2), -baseOffset, size, size);
        ctx.restore();
      }
    }

    // 防禦護盾與 Counter 當身光牆（GUARD_* / COUNTER_STANCE）
    if (
      f.actionState === 'GUARD_STAND' ||
      f.actionState === 'GUARD_CROUCH' ||
      f.actionState === 'GUARD_STUN' ||
      f.actionState === 'COUNTER_STANCE'
    ) {
      this.renderGuardBarrier(
        ctx,
        sx + f.facing * 24,
        sy,
        f.facing,
        Boolean(f.isCrouch),
        f.actionState === 'COUNTER_STANCE',
        f.actionState === 'GUARD_STUN' || Boolean(f.isGuardFlash),
      );
    }

    // EX 閃爍金光邊框脈衝
    if (f.isExActive && this.presentationTick % 4 < 2) {
      this.vfx.spawnFloorGlow(f.x, 'gold', 34, 0.5, 4);
    }

    // Guard Crush 60t 眩暈或倒地躺平頭頂 3 顆旋轉眩暈星星
    if (f.isGuardCrush) {
      this.renderGuardCrushStars(ctx, sx, sy - 86);
    } else if (f.actionState === 'KNOCKDOWN_LIE') {
      this.renderGuardCrushStars(ctx, sx - f.facing * 28, sy - 24);
    }
  }

  private renderGuardBarrier(
    ctx: CanvasRenderingContext2D,
    bx: number,
    by: number,
    facing: 1 | -1,
    isCrouch: boolean,
    isCounterStance: boolean,
    isGuardImpact = false,
  ): void {
    const topY = isCrouch ? by - 54 : by - 84;
    const botY = by - 6;
    const midY = (topY + botY) / 2;
    const radiusY = (botY - topY) / 2;
    ctx.save();
    if (isGuardImpact) {
      ctx.strokeStyle = '#E0F2FE';
      ctx.fillStyle = 'rgba(186, 230, 253, 0.36)';
      ctx.lineWidth = 3;
    } else if (isCounterStance) {
      ctx.strokeStyle = '#FEF08A';
      ctx.fillStyle = 'rgba(250, 204, 21, 0.24)';
      ctx.lineWidth = 3;
    } else {
      ctx.strokeStyle = '#38BDF8';
      ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
      ctx.lineWidth = 2;
    }
    ctx.beginPath();
    ctx.ellipse(bx, midY, 10, radiusY, 0, facing > 0 ? -Math.PI * 0.45 : Math.PI * 0.55, facing > 0 ? Math.PI * 0.45 : Math.PI * 1.45);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private renderGuardCrushStars(ctx: CanvasRenderingContext2D, headX: number, headY: number): void {
    ctx.save();
    for (let i = 0; i < 3; i++) {
      const a = this.presentationTick * 0.18 + (Math.PI * 2 * i) / 3;
      const ox = Math.round(headX + Math.cos(a) * 16);
      const oy = Math.round(headY + Math.sin(a) * 5);
      ctx.fillStyle = '#1A1625';
      ctx.fillRect(ox - 3, oy - 3, 6, 6);
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(ox - 2, oy - 1, 4, 2);
      ctx.fillRect(ox - 1, oy - 2, 2, 4);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(ox - 1, oy - 1, 2, 2);
    }
    ctx.restore();
  }

  private renderDebugCollisionBoxes(
    ctx: CanvasRenderingContext2D,
    f: FighterRenderView,
    camX: number,
    camY: number,
    groundY: number,
  ): void {
    const boxes = f.debugBoxes;
    if (!boxes) return;

    const drawRect = (rect: BoxRect, stroke: string, fill: string) => {
      const rx = Math.round(rect.x - camX + 320);
      const ry = Math.round(groundY - (rect.y + rect.h) + camY);
      ctx.fillStyle = fill;
      ctx.fillRect(rx, ry, Math.round(rect.w), Math.round(rect.h));
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.strokeRect(rx + 0.5, ry + 0.5, Math.round(rect.w) - 1, Math.round(rect.h) - 1);
    };

    if (boxes.pushbox) drawRect(boxes.pushbox, '#FACC15', 'rgba(250, 204, 21, 0.15)');
    if (boxes.hurtboxes) {
      for (const hb of boxes.hurtboxes) drawRect(hb, '#4ADE80', 'rgba(74, 222, 128, 0.18)');
    }
    if (boxes.throwbox) drawRect(boxes.throwbox, '#C084FC', 'rgba(192, 132, 252, 0.20)');
    if (boxes.hitboxes) {
      for (const ab of boxes.hitboxes) drawRect(ab, '#EF4444', 'rgba(239, 68, 68, 0.28)');
    }
  }

  private renderAssist(
    ctx: CanvasRenderingContext2D,
    a: AssistRenderView,
    camX: number,
    camY: number,
    groundY: number,
  ): void {
    const hitShakeX =
      a.hitstopTicks > 0 ? (Math.floor(a.hitstopTicks / 2) % 2 === 0 ? 2 : -2) : 0;
    const sx = Math.round(a.x - camX + 320 + hitShakeX);
    const sy = Math.round(groundY - a.y + camY);

    let bobY = 0;
    let bodyAngle = 0;
    let squashX = 1;
    let squashY = 1;
    let lungeX = 0;

    if (a.phase === 'ENTER') {
      const t = 1 - a.alphaFade;
      bobY = Math.round(-10 * t);
      lungeX = Math.round(-12 * t);
    } else if (a.phase === 'STARTUP') {
      squashX = 0.94;
      squashY = 1.06;
      lungeX = -3;
    } else if (a.phase === 'ACTIVE') {
      squashX = 1.08;
      squashY = 0.94;
      lungeX = 5;
      {}
    } else if (a.phase === 'EXIT') {
      bobY = a.isInterrupted ? -Math.round(a.phaseTick * 2.2) : -Math.round(a.phaseTick * 1.4);
      bodyAngle = a.isInterrupted ? -0.38 - a.phaseTick * 0.14 : -0.18;
    }

    const isFlash = a.hitstopTicks > 0 && a.hitstopTicks >= 2 && a.hitstopTicks % 2 === 1;
    const frameCanvas = isFlash
      ? this.assistAtlas?.getAssistFlashCanvas?.(a.assistId, a.phase, a.activeMoveIdx, a.isInterrupted) ?? null
      : this.assistAtlas?.getAssistFrameCanvas(a.assistId, a.phase, a.activeMoveIdx, a.isInterrupted) ?? null;

    if (
      frameCanvas &&
      (a.phase === 'ENTER' || a.phase === 'EXIT' || (a.isCrossoverFollowup && a.phase === 'ACTIVE')) &&
      this.presentationTick % 2 === 0
    ) {
      this.vfx.spawnAfterimage(
        frameCanvas,
        a.x,
        a.y,
        a.facing,
        a.assistId,
        Boolean(a.armorHits > 0 || a.isCrossoverFollowup),
        {
          bodyAngle,
          squashX,
          squashY,
          bobY,
          lungeX,
        },
      );
    }

    ctx.save();
    ctx.globalAlpha = a.alphaFade;
    ctx.translate(sx, sy + bobY);

    // Subtle ring on floor distinguishing Assist from Main Fighters (gold-cyan dual aura + spotlight vignette on Crossover / Guard Cancel)
    const accentHex = a.isCrossoverFollowup ? '#FACC15' : a.isGuardCancel ? '#38BDF8' : a.slot === 1 ? '#22D3EE' : '#FACC15';
    if (a.isCrossoverFollowup || a.isGuardCancel) {
      ctx.save();
      ctx.fillStyle = a.isGuardCancel ? 'rgba(14, 116, 144, 0.28)' : 'rgba(10, 15, 30, 0.38)';
      ctx.beginPath();
      ctx.ellipse(0, -Math.round(a.hurtboxH * 0.56), Math.round(a.hurtboxW * 0.95), Math.round(a.hurtboxH * 0.68), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = a.isGuardCancel ? 'rgba(56, 189, 248, 0.78)' : 'rgba(250, 204, 21, 0.58)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
    ctx.save();
    ctx.strokeStyle = a.armorHits > 0 ? '#F59E0B' : accentHex;
    ctx.lineWidth = a.isCrossoverFollowup ? 3 : a.armorHits > 0 ? 2.5 : 1.5;
    ctx.globalAlpha = a.alphaFade * (a.isCrossoverFollowup ? 0.92 : 0.72);
    ctx.beginPath();
    ctx.ellipse(0, 0, Math.round(a.hurtboxW * (a.isCrossoverFollowup ? 0.72 : 0.52)), a.isCrossoverFollowup ? 7 : 5, 0, 0, Math.PI * 2);
    ctx.stroke();
    if (a.isCrossoverFollowup) {
      ctx.strokeStyle = '#22D3EE';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.round(a.hurtboxW * 0.92), 9, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.scale(a.facing, 1);
    if (a.isCrossoverFollowup) ctx.scale(1.14, 1.14);
    if (lungeX !== 0) ctx.translate(lungeX, 0);
    if (bodyAngle !== 0) {
      ctx.translate(0, -Math.round(a.hurtboxH * 0.5));
      ctx.rotate(bodyAngle);
      ctx.translate(0, Math.round(a.hurtboxH * 0.5));
    }
    if (squashX !== 1 || squashY !== 1) ctx.scale(squashX, squashY);

    if (frameCanvas) {
      const drawW = frameCanvas.width / 2;
      const drawH = frameCanvas.height / 2;
      const ox = 60;
      const oy = 109;
      if (
        !isFlash &&
        this.ensureFighterLightingScratches(frameCanvas.width, frameCanvas.height) &&
        this.fighterTintCtx &&
        this.fighterTintCanvas
      ) {
        const fw = frameCanvas.width;
        const fh = frameCanvas.height;
        if (a.isCrossoverFollowup && this.fighterRimCtx && this.fighterRimCanvas) {
          const fr = this.fighterRimCtx;
          fr.clearRect(0, 0, fw, fh);
          fr.globalCompositeOperation = 'source-over';
          fr.drawImage(frameCanvas, 0, 0);
          fr.globalCompositeOperation = 'source-in';
          fr.fillStyle = this.presentationTick % 4 < 2 ? '#FACC15' : '#22D3EE';
          fr.fillRect(0, 0, fw, fh);
          fr.globalCompositeOperation = 'source-over';
          ctx.drawImage(this.fighterRimCanvas, 0, 0, fw, fh, -ox - 1.5, -oy, drawW, drawH);
          ctx.drawImage(this.fighterRimCanvas, 0, 0, fw, fh, -ox + 1.5, -oy, drawW, drawH);
          ctx.drawImage(this.fighterRimCanvas, 0, 0, fw, fh, -ox, -oy - 1.5, drawW, drawH);
          ctx.drawImage(this.fighterRimCanvas, 0, 0, fw, fh, -ox, -oy + 1.5, drawW, drawH);
        }
        const ft = this.fighterTintCtx;
        ft.clearRect(0, 0, fw, fh);
        ft.globalCompositeOperation = 'source-over';
        ft.drawImage(frameCanvas, 0, 0);
        ft.globalCompositeOperation = 'source-atop';
        ft.fillStyle = a.isCrossoverFollowup
          ? 'rgba(250, 204, 21, 0.18)'
          : a.slot === 1
            ? 'rgba(34, 211, 238, 0.14)'
            : 'rgba(250, 204, 21, 0.16)';
        ft.fillRect(0, 0, fw, fh);
        ft.globalCompositeOperation = 'source-over';
        ctx.drawImage(this.fighterTintCanvas, 0, 0, fw, fh, -ox, -oy, drawW, drawH);
      } else {
        ctx.drawImage(frameCanvas, -ox, -oy, drawW, drawH);
      }
    } else {
      this.renderAssistFallbackSilhouette(ctx, a, isFlash, accentHex);
    }
    ctx.restore();

    // Upright overhead move nameplate during ENTER / STARTUP / ACTIVE (never mirrored!)
    if (a.phase === 'ENTER' || a.phase === 'STARTUP' || a.phase === 'ACTIVE') {
      const pillY = a.isCrossoverFollowup ? -Math.round(a.hurtboxH * 1.14) - 18 : -a.hurtboxH - 14;
      ctx.save();
      ctx.font = 'bold 9px "Noto Sans TC", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = a.isCrossoverFollowup ? `★ CROSSOVER・${a.moveName}` : `★ ${a.moveName}`;
      const maxW = a.isCrossoverFollowup ? 168 : 136;
      const tw = Math.min(maxW, Math.max(46, Math.ceil(ctx.measureText(label).width) + 10));
      const halfTw = Math.round(tw / 2);
      const minCenter = halfTw + 6;
      const maxCenter = LOGICAL_WIDTH - halfTw - 6;
      const clampedScreenX = Math.max(minCenter, Math.min(maxCenter, sx));
      const pillOffsetX = clampedScreenX - sx;
      ctx.fillStyle = a.isCrossoverFollowup ? 'rgba(15, 23, 42, 0.94)' : 'rgba(15, 23, 42, 0.86)';
      ctx.strokeStyle = accentHex;
      ctx.lineWidth = a.isCrossoverFollowup ? 1.8 : 1.2;
      ctx.fillRect(pillOffsetX - halfTw, pillY - 7, tw, 14);
      ctx.strokeRect(pillOffsetX - halfTw + 0.5, pillY - 6.5, tw - 1, 13);
      ctx.fillStyle = '#FEF08A';
      ctx.fillText(label, pillOffsetX, pillY + 0.5, tw - 6);
      ctx.restore();
    }

    ctx.restore();
  }

  private renderAssistFallbackSilhouette(
    ctx: CanvasRenderingContext2D,
    a: AssistRenderView,
    isFlash: boolean,
    accentHex: string,
  ): void {
    const w = a.hurtboxW;
    const h = a.hurtboxH;

    ctx.fillStyle = accentHex;
    ctx.fillRect(-Math.round(w / 2) - 2, -h - 2, w + 4, h + 3);
    ctx.fillStyle = isFlash ? '#FFFFFF' : '#0F172A';
    ctx.fillRect(-Math.round(w / 2), -h, w, h);
  }

  private renderAssistDebugBoxes(
    ctx: CanvasRenderingContext2D,
    a: AssistRenderView,
    camX: number,
    camY: number,
    groundY: number,
  ): void {
    const drawRect = (rect: BoxRect, stroke: string, fill: string) => {
      if (rect.w <= 0 || rect.h <= 0) return;
      const rx = Math.round(rect.x - camX + 320);
      const ry = Math.round(groundY - (rect.y + rect.h) + camY);
      ctx.fillStyle = fill;
      ctx.fillRect(rx, ry, Math.round(rect.w), Math.round(rect.h));
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.strokeRect(rx + 0.5, ry + 0.5, Math.round(rect.w) - 1, Math.round(rect.h) - 1);
    };
    if (a.hasActiveHurtbox) drawRect(a.debugHurtbox, '#22D3EE', 'rgba(34, 211, 238, 0.22)');
    if (a.hasActiveHitbox) drawRect(a.debugHitbox, '#F97316', 'rgba(249, 115, 22, 0.30)');
  }

  private renderFallbackBackground(ctx: CanvasRenderingContext2D, metrics: StageVisualMetrics): void {
    if (!this.fallbackBgGrad) {
      this.fallbackBgGrad = ctx.createLinearGradient(0, 0, 0, metrics.horizonY);
      this.fallbackBgGrad.addColorStop(0, '#0B1020');
      this.fallbackBgGrad.addColorStop(1, '#1E3A5F');
    }
    ctx.fillStyle = this.fallbackBgGrad;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, metrics.horizonY);
  }

  private renderFallbackScanlineFloor(
    ctx: CanvasRenderingContext2D,
    metrics: StageVisualMetrics,
    camX: number,
    camY: number,
  ): void {
    const hy = metrics.horizonY + camY;
    const gy = metrics.groundY + camY;
    const denom = Math.max(1, gy - hy);

    for (let row = Math.max(0, Math.round(hy)); row < LOGICAL_HEIGHT; row++) {
      const t = (row - hy) / denom;
      const scale = 0.68 + 0.32 * t;
      const tileW = Math.max(8, Math.round(48 * scale));
      const offset = Math.round(camX * scale);

      ctx.fillStyle = Math.floor((row - hy) / 14) % 2 === 0 ? '#334155' : '#1E293B';
      ctx.fillRect(0, row, LOGICAL_WIDTH, 1);

      // 透視磚縫線
      ctx.fillStyle = 'rgba(26, 22, 37, 0.25)';
      for (let x = -(offset % tileW); x < LOGICAL_WIDTH; x += tileW) {
        ctx.fillRect(x, row, 1, 1);
      }
    }
  }
}
