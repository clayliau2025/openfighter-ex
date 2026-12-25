/**
 * VfxRenderer2D.ts
 * Zero-allocation presentation effects: SoA TypedArray particles, afterimages that share one scratch canvas,
 * floor glows, callouts, pack flipbook bursts and full-screen overlays, interpolated from 48Hz to the display rate.
 */

import type { HitFeel } from '../features/hit-feel/hitFeel';
import type { AssistId, AssistMoveSlot, CharacterId } from '../fight/types';
import { packRegistry } from '../packs/registry';
import { vfxAtlas, type VfxClipId } from './VfxAtlas';

export type FighterId = CharacterId;
export type HitStrength = 'light' | 'medium' | 'heavy' | 'special' | 'ex' | 'superMid' | 'superFinal';

export interface VfxHitPayload {
  worldX: number;
  worldY: number;
  facing: 1 | -1;
  strength: HitStrength;
  isCounter?: boolean;
  isPunishCounter?: boolean;
  isGuard?: boolean;
  isGuardLow?: boolean;
  isThrowTech?: boolean;
  isKO?: boolean;
  defenderId?: FighterId;
  attackerId?: FighterId;
  screenX?: number;
  screenY?: number;
  feel?: HitFeel;
}

export interface VfxSuperFlashState {
  active: boolean;
  tick: number;
  totalTicks: number;
  attackerId: FighterId;
  moveName: string;
  superLevel: 1 | 2 | 3;
  worldX: number;
  worldY: number;
  facing: 1 | -1;
}

export interface VfxCrossoverFinaleState {
  active: boolean;
  assistId: AssistId;
  moveSlot: AssistMoveSlot;
  moveName: string;
  phaseTick: number;
  hitStage: number;
  worldX: number;
  targetWorldX: number;
  facing: 1 | -1;
  slot: 1 | 2;
  frameCanvas: HTMLCanvasElement | null;
  flashCanvas: HTMLCanvasElement | null;
  screenX: number;
  screenY: number;
  targetScreenX: number;
}

interface VfxCrossoverCutinState {
  active: boolean;
  tick: number;
  duration: number;
  casterId: FighterId;
  assistId: AssistId;
  title: string;
  facing: 1 | -1;
  casterPortrait: HTMLCanvasElement | null;
  assistPortrait: HTMLCanvasElement | null;
}

function getAssistCutinTheme(id: AssistId): { bgA: string; bgB: string; accent: string; label: string } {
  const meta = packRegistry.getAssistUiMeta(id);
  return {
    bgA: meta?.bg1 ?? '#1e3a5f',
    bgB: meta?.bg2 ?? '#0b1020',
    accent: meta?.color ?? '#22D3EE',
    label: packRegistry.getAssistSpec(id)?.name ?? id,
  };
}

export interface VfxProjectileRenderItem {
  id: string;
  ownerId: FighterId;
  /** `projectileDsl.kind`, which doubles as the VFX clip id. */
  kind: string;
  x: number;
  y: number;
  prevX?: number;
  prevY?: number;
  vx?: number;
  vy?: number;
  facing: 1 | -1;
  radius?: number;
  width?: number;
  height?: number;
  originX?: number;
  ageTicks: number;
  isEx?: boolean;
  variant?: string;
  useAltColor?: boolean;
  fromAssist?: AssistId;
  propCanvas?: HTMLCanvasElement | null;
}

export type VfxCalloutKind = 'COUNTER!!' | 'TECH!' | 'K.O.!!' | 'PERFECT!' | 'GUARD CRUSH!' | string;

type ParticleKindName =
  | 'spark_ray'
  | 'spark_dot'
  | 'ring'
  | 'purple_bolt'
  | 'hex_shield'
  | 'flame_chunk'
  | 'star_sparkle'
  | 'dust'
  | 'smear_arc'
  | 'shield_shard'
  | 'streak';

const PARTICLE_KIND_TO_ID: Record<ParticleKindName, number> = {
  spark_ray: 0,
  spark_dot: 1,
  ring: 2,
  purple_bolt: 3,
  hex_shield: 4,
  flame_chunk: 5,
  star_sparkle: 6,
  dust: 7,
  smear_arc: 8,
  shield_shard: 9,
  streak: 10,
};

interface AfterimageSlot {
  active: boolean;
  sourceCanvas: HTMLCanvasElement | null;
  worldX: number;
  worldY: number;
  facing: 1 | -1;
  tint: string;
  isExGold: boolean;
  bodyAngle: number;
  squashX: number;
  squashY: number;
  bobY: number;
  lungeX: number;
  life: number;
  maxLife: number;
}

interface FloorGlowSlot {
  active: boolean;
  worldX: number;
  color: 'green' | 'blue' | 'pink' | 'cyan' | 'orange' | 'gold' | 'purple';
  radiusX: number;
  alpha: number;
  life: number;
  maxLife: number;
  flicker: boolean;
}

interface FloatingCallout {
  active: boolean;
  kind: VfxCalloutKind;
  screenX: number;
  screenY: number;
  life: number;
  maxLife: number;
  scale: number;
}

interface VfxBurstSlot {
  active: boolean;
  clip: VfxClipId;
  worldX: number;
  worldY: number;
  facing: 1 | -1;
  scale: number;
  angle: number;
  life: number;
  maxLife: number;
  additive: boolean;
}

const VFX_BURST_POOL_SIZE = 32;

export const VFX_PARTICLE_POOL_SIZE = 384;
export const VFX_AFTERIMAGE_POOL_SIZE = 64;

const packTrailColors = new Map<FighterId, { primary: string; secondary: string }>();

function getTrailColors(id: FighterId): { primary: string; secondary: string } {
  const known = packTrailColors.get(id);
  if (known) return known;
  const colors = { primary: packRegistry.getFighterTheme(id)?.accent ?? '#38BDF8', secondary: '#F8FAFC' };
  packTrailColors.set(id, colors);
  return colors;
}

function getDisplayName(id: FighterId): string {
  return packRegistry.getFighterSpec(id)?.name ?? id;
}

const GLOW_PALETTES: Record<FloorGlowSlot['color'], [string, string, string, string]> = {
  green: ['rgba(132,204,22,0.55)', 'rgba(74,222,128,0.40)', 'rgba(22,163,74,0.22)', 'rgba(21,128,61,0.08)'],
  blue: ['rgba(186,230,253,0.55)', 'rgba(56,189,248,0.40)', 'rgba(14,165,233,0.22)', 'rgba(3,105,161,0.08)'],
  pink: ['rgba(251,207,232,0.55)', 'rgba(236,72,153,0.40)', 'rgba(219,39,119,0.22)', 'rgba(157,23,77,0.08)'],
  cyan: ['rgba(165,243,252,0.55)', 'rgba(6,182,212,0.40)', 'rgba(8,145,178,0.22)', 'rgba(14,116,144,0.08)'],
  orange: ['rgba(254,215,170,0.58)', 'rgba(249,115,22,0.42)', 'rgba(239,68,68,0.24)', 'rgba(185,28,28,0.08)'],
  gold: ['rgba(254,249,195,0.58)', 'rgba(250,204,21,0.42)', 'rgba(234,179,8,0.22)', 'rgba(161,98,7,0.08)'],
  purple: ['rgba(243,232,255,0.58)', 'rgba(168,85,247,0.42)', 'rgba(126,34,206,0.22)', 'rgba(88,28,135,0.08)'],
};

// Fixed bounded palette table for zero-string-allocation particle storage
const STATIC_COLORS = [
  '#FFFFFF', // 0
  '#FDE047', // 1
  '#FACC15', // 2
  '#FEF08A', // 3
  '#F59E0B', // 4
  '#F97316', // 5
  '#FB923C', // 6
  '#EF4444', // 7
  '#FCA5A5', // 8
  '#4ADE80', // 9
  '#84CC16', // 10
  '#BEF264', // 11
  '#15803D', // 12
  '#38BDF8', // 13
  '#0369A1', // 14
  '#EC4899', // 15
  '#A855F7', // 16
  '#C084FC', // 17
  '#FAF5FF', // 18
  '#E2E8F0', // 19
  '#CBD5E1', // 20
  '#1A1625', // 21
  '#FEF3C7', // 22
  '#D97706', // 23
  '#A3E635', // 24
  '#92400E', // 25
  '#78350F', // 26
  '#EA580C', // 27
  '#1E40AF', // 28
  '#BAE6FD', // 29
  '#0EA5E9', // 30
  '#DC2626', // 31
  '#5ED1C8', // 32
  '#F472B6', // 33
  '#22C55E', // 34
  '#14B8A6', // 35
  '#22D3EE', // 36
  '#EAB308', // 37
  '#F8FAFC', // 38
  '#7E22CE', // 39
  '#FFFBEB', // 40
  '#2563EB', // 41
] as const;

const COLOR_TO_INDEX = new Map<string, number>(STATIC_COLORS.map((c, idx) => [c, idx]));

function resolveColorIndex(hex: string | undefined): number {
  if (!hex) return 0;
  return COLOR_TO_INDEX.get(hex.toUpperCase()) ?? 0;
}

export class VfxRenderer2D {
  // === Zero-Allocation SoA TypedArray Particle Pool (384 slots) ===
  private readonly pActive = new Uint8Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pPriority = new Uint8Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pKind = new Uint8Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pX = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pY = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pPrevX = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pPrevY = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pVx = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pVy = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pGravity = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pDrag = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pSize = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pEndSize = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pAngle = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pSpin = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pLife = new Uint16Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pMaxLife = new Uint16Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pSeed = new Uint16Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pFlipX = new Int8Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pColorIdx = new Uint8Array(VFX_PARTICLE_POOL_SIZE);
  private readonly pCoreColorIdx = new Uint8Array(VFX_PARTICLE_POOL_SIZE);

  // === Lightweight Afterimage Ring + 1 Reusable Scratch Canvas (saves ~10.8 MB VRAM) ===
  private readonly afterimages: AfterimageSlot[] = [];
  private scratchAfterimageCanvas: HTMLCanvasElement | null = null;
  private scratchAfterimageCtx: CanvasRenderingContext2D | null = null;

  private readonly floorGlows: FloorGlowSlot[] = [];
  private readonly callouts: FloatingCallout[] = [];
  private readonly bursts: VfxBurstSlot[] = [];
  private readonly quantizedGlowCache = new Map<FloorGlowSlot['color'], HTMLCanvasElement>();
  private readonly glowSpriteCache = new Map<number, HTMLCanvasElement>();

  private superFlash: VfxSuperFlashState | null = null;
  private crossoverFinale: VfxCrossoverFinaleState | null = null;
  private pendingShakeA0 = 0;

  public consumePendingShake(): number {
    const a = this.pendingShakeA0;
    this.pendingShakeA0 = 0;
    return a;
  }
  private counterFlashTicks = 0;
  private punishFlashTicks = 0;
  private guardCrushFlashTicks = 0;
  private koFlashTicks = 0;
  private readonly crossoverCutin: VfxCrossoverCutinState = {
    active: false,
    tick: 0,
    duration: 20,
    casterId: '',
    assistId: '',
    title: '',
    facing: 1,
    casterPortrait: null,
    assistPortrait: null,
  };
  private tickCounter = 0;
  private rngState = 0x9e3779b9;

  constructor() {
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = 240;
      c.height = 240;
      this.scratchAfterimageCanvas = c;
      this.scratchAfterimageCtx = c.getContext('2d');
    }

    for (let i = 0; i < VFX_AFTERIMAGE_POOL_SIZE; i++) {
      this.afterimages.push({
        active: false,
        sourceCanvas: null,
        worldX: 0,
        worldY: 0,
        facing: 1,
        tint: '#FACC15',
        isExGold: false,
        bodyAngle: 0,
        squashX: 1,
        squashY: 1,
        bobY: 0,
        lungeX: 0,
        life: 0,
        maxLife: 12,
      });
    }

    for (let i = 0; i < 24; i++) {
      this.floorGlows.push({
        active: false,
        worldX: 0,
        color: 'gold',
        radiusX: 40,
        alpha: 0,
        life: 0,
        maxLife: 10,
        flicker: false,
      });
    }

    for (let i = 0; i < 8; i++) {
      this.callouts.push({
        active: false,
        kind: 'COUNTER!!',
        screenX: 120,
        screenY: 120,
        life: 0,
        maxLife: 24,
        scale: 1,
      });
    }

    for (let i = 0; i < VFX_BURST_POOL_SIZE; i++) {
      this.bursts.push({
        active: false,
        clip: 'hit_spark',
        worldX: 0,
        worldY: 0,
        facing: 1,
        scale: 1,
        angle: 0,
        life: 0,
        maxLife: 16,
        additive: false,
      });
    }
  }

  public reset(): void {
    this.pActive.fill(0);
    for (let i = 0; i < this.afterimages.length; i++) {
      this.afterimages[i].active = false;
      this.afterimages[i].sourceCanvas = null;
    }
    for (let i = 0; i < this.floorGlows.length; i++) this.floorGlows[i].active = false;
    for (let i = 0; i < this.callouts.length; i++) this.callouts[i].active = false;
    for (let i = 0; i < this.bursts.length; i++) this.bursts[i].active = false;
    this.superFlash = null;
    this.crossoverFinale = null;
    this.counterFlashTicks = 0;
    this.punishFlashTicks = 0;
    this.guardCrushFlashTicks = 0;
    this.koFlashTicks = 0;
    this.crossoverCutin.active = false;
    this.crossoverCutin.tick = 0;
    this.crossoverCutin.casterPortrait = null;
    this.crossoverCutin.assistPortrait = null;
  }

  public getPoolStats(): { activeParticles: number; activeAfterimages: number; activeGlows: number } {
    let activeParticles = 0;
    for (let i = 0; i < VFX_PARTICLE_POOL_SIZE; i++) {
      if (this.pActive[i]) activeParticles++;
    }
    let activeAfterimages = 0;
    for (let i = 0; i < this.afterimages.length; i++) {
      if (this.afterimages[i].active) activeAfterimages++;
    }
    let activeGlows = 0;
    for (let i = 0; i < this.floorGlows.length; i++) {
      if (this.floorGlows[i].active) activeGlows++;
    }
    return { activeParticles, activeAfterimages, activeGlows };
  }

  public getEstimatedVramBytes(): number {
    let total = 0;
    if (this.scratchAfterimageCanvas) {
      total += this.scratchAfterimageCanvas.width * this.scratchAfterimageCanvas.height * 4;
    }
    for (const c of this.quantizedGlowCache.values()) total += c.width * c.height * 4;
    for (const c of this.glowSpriteCache.values()) total += c.width * c.height * 4;
    total += vfxAtlas.getEstimatedVramBytes();
    return total;
  }

  /** Zero-allocation pixel flipbook burst spawner */
  public spawnBurst(
    clip: VfxClipId,
    worldX: number,
    worldY: number,
    facing: 1 | -1 = 1,
    scale = 1,
    angle = 0,
    maxLife = 16,
    additive = false,
  ): void {
    let slot: VfxBurstSlot | null = null;
    for (let i = 0; i < this.bursts.length; i++) {
      if (!this.bursts[i].active) {
        slot = this.bursts[i];
        break;
      }
    }
    if (!slot) {
      let oldest = this.bursts[0];
      let bestRatio = -1;
      for (let i = 0; i < this.bursts.length; i++) {
        const b = this.bursts[i];
        const r = b.life / Math.max(1, b.maxLife);
        if (r > bestRatio) {
          bestRatio = r;
          oldest = b;
        }
      }
      slot = oldest;
    }
    slot.active = true;
    slot.clip = clip;
    slot.worldX = worldX;
    slot.worldY = worldY;
    slot.facing = facing;
    slot.scale = scale;
    slot.angle = angle;
    slot.life = 0;
    slot.maxLife = Math.max(1, maxLife);
    slot.additive = additive;
  }

  private nextRand(): number {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 0x100000000;
  }

  private allocParticleSlot(priority: number): number {
    let lowestIdx = -1;
    let lowestPriority = priority;
    let oldestRatio = -1;

    for (let i = 0; i < VFX_PARTICLE_POOL_SIZE; i++) {
      if (this.pActive[i] === 0) return i;
      const pPrio = this.pPriority[i];
      const ageRatio = this.pLife[i] / Math.max(1, this.pMaxLife[i]);
      if (pPrio < lowestPriority || (pPrio === lowestPriority && ageRatio > oldestRatio)) {
        lowestPriority = pPrio;
        oldestRatio = ageRatio;
        lowestIdx = i;
      }
    }
    return lowestIdx;
  }

  private spawnParticleFast(
    kind: ParticleKindName,
    x: number,
    y: number,
    vx: number,
    vy: number,
    gravity: number,
    drag: number,
    size: number,
    endSize: number,
    colorHex: string,
    coreHex: string,
    angle: number,
    spin: number,
    maxLife: number,
    priority = 1,
    flipX: 1 | -1 = 1
  ): void {
    const idx = this.allocParticleSlot(priority);
    if (idx < 0) return;
    this.pActive[idx] = 1;
    this.pPriority[idx] = priority;
    this.pKind[idx] = PARTICLE_KIND_TO_ID[kind];
    this.pX[idx] = x;
    this.pY[idx] = y;
    this.pPrevX[idx] = x;
    this.pPrevY[idx] = y;
    this.pVx[idx] = vx;
    this.pVy[idx] = vy;
    this.pGravity[idx] = gravity;
    this.pDrag[idx] = drag;
    this.pSize[idx] = size;
    this.pEndSize[idx] = endSize;
    this.pColorIdx[idx] = resolveColorIndex(colorHex);
    this.pCoreColorIdx[idx] = resolveColorIndex(coreHex);
    this.pAngle[idx] = angle;
    this.pSpin[idx] = spin;
    this.pLife[idx] = 0;
    this.pMaxLife[idx] = Math.max(1, maxLife);
    this.pSeed[idx] = (this.nextRand() * 10000) | 0;
    this.pFlipX[idx] = flipX;
  }

  public spawnFloorGlow(
    worldX: number,
    color: FloorGlowSlot['color'],
    radiusX: number,
    alpha: number,
    maxLife: number,
    flicker = false,
  ): void {
    let target: FloorGlowSlot | null = null;
    for (let i = 0; i < this.floorGlows.length; i++) {
      if (!this.floorGlows[i].active) {
        target = this.floorGlows[i];
        break;
      }
    }
    if (!target) target = this.floorGlows[0];
    target.active = true;
    target.worldX = worldX;
    target.color = color;
    target.radiusX = radiusX;
    target.alpha = alpha;
    target.life = 0;
    target.maxLife = maxLife;
    target.flicker = flicker;
  }

  public spawnCallout(kind: VfxCalloutKind, screenX: number, screenY: number, maxLife = 28): void {
    let slot: FloatingCallout | null = null;
    for (let i = 0; i < this.callouts.length; i++) {
      if (!this.callouts[i].active) {
        slot = this.callouts[i];
        break;
      }
    }
    if (!slot) slot = this.callouts[0];
    slot.active = true;
    slot.kind = kind;
    slot.screenX = screenX;
    slot.screenY = screenY;
    slot.life = 0;
    slot.maxLife = maxLife;
    slot.scale = kind === 'K.O.!!' ? 1.5 : 1.0;
  }

  public triggerHitSpark(payload: VfxHitPayload): void {
    const { worldX, worldY, facing, strength, isCounter, isPunishCounter, isGuard, isGuardLow, isThrowTech, isKO } = payload;

    if (isThrowTech) {
      this.spawnParticleFast('ring', worldX, worldY, 0, 0, 0, 1, 10, 42, '#4ADE80', '#FFFFFF', 0, 0, 12, 2);
      for (let i = 0; i < 8; i++) {
        const a = (Math.PI * 2 * i) / 8;
        this.spawnParticleFast(
          'spark_ray', worldX, worldY, Math.cos(a) * 3.8, Math.sin(a) * 3.8, 0, 0.88,
          8, 2, '#4ADE80', '#FFFFFF', a, 0, 10, 2,
        );
      }
      this.spawnFloorGlow(worldX, 'green', 44, 0.7, 12);
      return;
    }

    if (isGuard) {
      this.spawnParticleFast('hex_shield', worldX + facing * 4, worldY, 0, 0, 0, 1, 26, 34, isGuardLow ? '#EF4444' : '#38BDF8', isGuardLow ? '#FCA5A5' : '#1E40AF', 0, 0, 10, 2, facing);
      this.spawnParticleFast('ring', worldX, worldY, 0, 0, 0, 1, 8, isGuardLow ? 42 : 30, isGuardLow ? '#EF4444' : '#38BDF8', isGuardLow ? '#FCA5A5' : '#BAE6FD', 0, 0, 10, 2);
      if (isGuardLow) {
        for (let i = 0; i < 4; i++) {
          const a = (Math.PI * 2 * i) / 4 + 0.4;
          this.spawnParticleFast('shield_shard', worldX, worldY, Math.cos(a) * 2.2, Math.sin(a) * 2.2 + 0.6, -0.14, 0.92, 6, 3, '#EF4444', '#FCA5A5', a, 0.2, 14, 2);
        }
      }
      for (let i = 0; i < 3; i++) {
        this.spawnParticleFast(
          'dust', worldX - facing * (12 + i * 6), 2, -facing * (1.2 + i * 0.5),
          0.4 + this.nextRand() * 0.6, 0, 0.9, 5, 9, '#E2E8F0', '#FFFFFF', 0, 0, 12, 1,
        );
      }
      this.spawnFloorGlow(worldX, isGuardLow ? 'orange' : 'blue', 38, isGuardLow ? 0.72 : 0.55, 10);
      return;
    }

    if (isKO) {
      this.koFlashTicks = 3;
      this.spawnBurst('hit_spark', worldX, worldY, facing, 1.35, 0, 22, true);
      this.spawnParticleFast('ring', worldX, worldY, 0, 0, 0, 1, 16, 96, '#FFFFFF', '#FACC15', 0, 0, 20, 2);
      const baseAngle = facing >= 0 ? 0 : Math.PI;
      const coneHalf = (55 * Math.PI) / 180;
      for (let i = 0; i < 16; i++) {
        const isForward = i < 11;
        const spread = isForward ? (i / 10) * 2 - 1 : ((i - 11) / 4) * 2 - 1;
        const wa = (isForward ? baseAngle : baseAngle + Math.PI) + spread * coneHalf + (this.nextRand() - 0.5) * 0.14;
        const spd = (isForward ? 4.2 : 2.8) + this.nextRand() * 4.2;
        this.spawnParticleFast(
          'spark_ray', worldX, worldY, Math.cos(wa) * spd, Math.sin(wa) * spd, 0, 0.91,
          16, 4, i % 2 === 0 ? '#EF4444' : '#FACC15', '#FFFFFF', -wa, 0, 22, 2,
        );
      }
      for (let i = 0; i < 18; i++) {
        const wa = baseAngle + (this.nextRand() - 0.5) * coneHalf * 2.2;
        const spd = 2.2 + this.nextRand() * 5;
        this.spawnParticleFast(
          'flame_chunk', worldX, worldY, Math.cos(wa) * spd, Math.sin(wa) * spd + 1.5, -0.15, 1,
          6, 1, i % 3 === 0 ? '#FB923C' : '#FACC15', '#FFFFFF', 0, 0, 24, 2,
        );
      }
      for (let i = 0; i < 4; i++) {
        this.spawnParticleFast(
          'dust', worldX + facing * (6 + i * 5), 2, facing * (1.8 + i * 0.6),
          0.5 + this.nextRand() * 0.7, 0, 0.9, 6, 12, '#E2E8F0', '#FFFFFF', 0, 0, 15, 1,
        );
      }
      this.spawnFloorGlow(worldX, 'orange', 90, 0.9, 26, true);
      this.spawnCallout('K.O.!!', 320, 175, 42);
      return;
    }

    const aim = ((payload.feel?.sparkAngle ?? 0) * Math.PI) / 180;
    const k = payload.feel?.sparkScale ?? 1;
    const baseAngle = facing >= 0 ? aim : Math.PI - aim;
    // A chosen direction only reads as one when the sparks stay closer together
    const coneHalf = ((payload.feel?.sparkAngle === undefined ? 55 : 38) * Math.PI) / 180;

    if (strength === 'light' || strength === 'superMid') {
      this.spawnParticleFast('star_sparkle', worldX, worldY, 0, 0, 0, 1, 12 * k, 4, '#FDE047', '#FFFFFF', 0, 0, 8, 2);
      for (let i = 0; i < 6; i++) {
        const isForward = i < 4;
        const spread = isForward ? (i / 3) * 2 - 1 : (i - 4) * 2 - 1;
        const wa = (isForward ? baseAngle : baseAngle + Math.PI) + spread * coneHalf + (this.nextRand() - 0.5) * 0.14;
        const spd = (isForward ? 3.0 : 2.1) * k;
        this.spawnParticleFast('spark_ray', worldX, worldY, Math.cos(wa) * spd, Math.sin(wa) * spd, 0, 0.86, 7, 2, '#FDE047', '#FFFFFF', -wa, 0, 8, 2);
      }
      this.spawnFloorGlow(worldX, 'gold', 28, 0.4, 8);
    } else if (strength === 'medium') {
      this.spawnBurst('hit_spark', worldX, worldY, facing, 0.58 * k, (this.nextRand() - 0.5) * 0.4 - aim, 12, true);
      this.spawnParticleFast('star_sparkle', worldX, worldY, 0, 0, 0, 1, 18 * k, 6, '#F59E0B', '#FFFFFF', 0, 0, 10, 2);
      this.spawnParticleFast('ring', worldX, worldY, 0, 0, 0, 1, 8, 28 * k, '#FDE047', '#F59E0B', 0, 0, 10, 2);
      for (let i = 0; i < 8; i++) {
        const isForward = i < 6;
        const spread = isForward ? (i / 5) * 2 - 1 : (i - 6) * 2 - 1;
        const wa = (isForward ? baseAngle : baseAngle + Math.PI) + spread * coneHalf + (this.nextRand() - 0.5) * 0.15;
        const spd = (isForward ? 3.6 : 2.3) * k;
        this.spawnParticleFast('spark_ray', worldX, worldY, Math.cos(wa) * spd, Math.sin(wa) * spd, 0, 0.87, 9, 2, '#F59E0B', '#FFFFFF', -wa, 0, 10, 2);
      }
      for (let i = 0; i < 2; i++) {
        this.spawnParticleFast(
          'dust', worldX + facing * (6 + i * 5), 2, facing * (1.2 + i * 0.5),
          0.35 + this.nextRand() * 0.45, 0, 0.9, 5, 9, '#E2E8F0', '#FFFFFF', 0, 0, 12, 1,
        );
      }
      this.spawnFloorGlow(worldX, 'gold', 38, 0.54, 10);
    } else {
      // Heavy / Special / EX / SuperFinal (also layered underneath Counter bolts!)
      this.spawnBurst(
        'hit_spark',
        worldX,
        worldY,
        facing,
        (strength === 'superFinal' ? 1.25 : strength === 'ex' ? 1.05 : 0.85) * k,
        (this.nextRand() - 0.5) * 0.35 - aim,
        strength === 'ex' || strength === 'superFinal' ? 18 : 14,
        true,
      );
      this.spawnParticleFast('star_sparkle', worldX, worldY, 0, 0, 0, 1, 24 * k, 10, strength === 'ex' ? '#FEF08A' : '#FACC15', '#FFFFFF', 0, 0, 12, 2);
      this.spawnParticleFast('ring', worldX, worldY, 0, 0, 0, 1, 10, (strength === 'superFinal' ? 68 : 42) * k, strength === 'ex' ? '#FACC15' : '#FB923C', '#EF4444', 0, 0, 12, 2);
      const rayCount = strength === 'ex' ? 10 : 8;
      const forwardCount = Math.ceil(rayCount * 0.72);
      for (let i = 0; i < rayCount; i++) {
        const isForward = i < forwardCount;
        const groupLen = isForward ? forwardCount : Math.max(1, rayCount - forwardCount);
        const groupIdx = isForward ? i : i - forwardCount;
        const spread = groupLen <= 1 ? 0 : (groupIdx / (groupLen - 1)) * 2 - 1;
        const wa = (isForward ? baseAngle : baseAngle + Math.PI) + spread * coneHalf + (this.nextRand() - 0.5) * 0.16;
        const spd = (strength === 'ex' ? 4.6 : 4.0) * (isForward ? 1.05 : 0.72) * k;
        this.spawnParticleFast(
          'spark_ray', worldX, worldY, Math.cos(wa) * spd, Math.sin(wa) * spd, 0, 0.88,
          (strength === 'ex' ? 13 : 11) * k, 3,
          strength === 'ex' ? (i % 2 === 0 ? '#FEF08A' : '#FACC15') : (i % 2 === 0 ? '#FACC15' : '#EF4444'),
          '#FFFFFF', -wa, 0, 12, 2,
        );
      }
      for (let i = 0; i < 10; i++) {
        const isForward = i < 7;
        const wa = (isForward ? baseAngle : baseAngle + Math.PI) + (this.nextRand() - 0.5) * coneHalf * 2;
        const spd = ((isForward ? 2.4 : 1.5) + this.nextRand() * 3.4) * k;
        this.spawnParticleFast('spark_dot', worldX, worldY, Math.cos(wa) * spd, Math.sin(wa) * spd, -0.1, 1, 2, 1, '#FB923C', '#FFFFFF', 0, 0, 12, 2);
      }
      const dustCount = strength === 'ex' || strength === 'superFinal' ? 4 : 3;
      for (let i = 0; i < dustCount; i++) {
        this.spawnParticleFast(
          'dust', worldX + facing * (6 + i * 4), 2, facing * (1.5 + i * 0.55),
          0.45 + this.nextRand() * 0.65, 0, 0.9, 6, 11, '#E2E8F0', '#FFFFFF', 0, 0, 14, 1,
        );
      }
      this.spawnFloorGlow(worldX, strength === 'ex' ? 'gold' : 'orange', 48, 0.68, 12, true);
    }

    // Long streaks that start outside the glow, so the direction is visible during the freeze
    if (payload.feel?.sparkAngle !== undefined && strength !== 'light' && strength !== 'superMid') {
      const reach = (strength === 'medium' ? 0.75 : 1) * k;
      for (let i = 0; i < 9; i++) {
        const side = (i - 4) / 4;
        const wa = baseAngle + side * 0.62 + (this.nextRand() - 0.5) * 0.16;
        const long = (1 - Math.abs(side) * 0.4) * (0.55 + this.nextRand() * 0.6);
        const [dx, dy] = [Math.cos(wa), Math.sin(wa)];
        const from = (14 + this.nextRand() * 8) * reach;
        const spd = (5 + this.nextRand() * 4) * reach;
        this.spawnParticleFast(
          'streak', worldX + dx * from, worldY + dy * from, dx * spd, dy * spd, 0, 0.84,
          46 * reach * long, 12, i % 2 === 0 ? '#FDE047' : '#FB923C', '#FFFFFF', -wa, 0, 13, 2,
        );
      }
      for (let i = 0; i < 6; i++) {
        const wa = baseAngle + (this.nextRand() - 0.5) * 1.1;
        const spd = (6 + this.nextRand() * 5) * reach;
        const from = 26 * reach;
        this.spawnParticleFast(
          'spark_dot', worldX + Math.cos(wa) * from, worldY + Math.sin(wa) * from, Math.cos(wa) * spd, Math.sin(wa) * spd, -0.2, 0.92,
          2, 1, '#FB923C', '#FFFFFF', 0, 0, 14, 2,
        );
      }
    }

    if (isPunishCounter) {
      this.punishFlashTicks = 3;
      this.spawnParticleFast('ring', worldX, worldY, 0, 0, 0, 1, 14, 68, '#F97316', '#FEF08A', 0, 0, 16, 2);
      for (let i = 0; i < 8; i++) {
        const a = (Math.PI * 2 * i) / 8 + 0.25;
        this.spawnParticleFast('spark_ray', worldX, worldY, Math.cos(a) * 5.2, Math.sin(a) * 5.2, 0, 0.9, 16, 3, i % 2 === 0 ? '#F97316' : '#FACC15', '#FFFFFF', -a, 0, 16, 2);
      }
      this.spawnFloorGlow(worldX, 'orange', 64, 0.88, 18, true);
    } else if (isCounter) {
      this.counterFlashTicks = 2;
      this.spawnParticleFast('ring', worldX, worldY, 0, 0, 0, 1, 12, 52, '#C084FC', '#FAF5FF', 0, 0, 14, 2);
      for (let i = 0; i < 4; i++) {
        const isForward = i < 3;
        const spread = isForward ? (i / 2) * 2 - 1 : 0;
        const wa = (isForward ? baseAngle : baseAngle + Math.PI) + spread * coneHalf + (this.nextRand() - 0.5) * 0.28;
        this.spawnParticleFast('purple_bolt', worldX, worldY, 0, 0, 0, 1, 38, 48, '#A855F7', '#FAF5FF', -wa, 0, 14, 2);
      }
      for (let i = 0; i < 8; i++) {
        const wa = baseAngle + (this.nextRand() - 0.5) * coneHalf * 2.1;
        const spd = 2.6 + this.nextRand() * 3.6;
        this.spawnParticleFast('spark_dot', worldX, worldY, Math.cos(wa) * spd, Math.sin(wa) * spd, 0, 0.9, 3, 1, '#C084FC', '#FFFFFF', 0, 0, 14, 2);
      }
      this.spawnFloorGlow(worldX, 'purple', 54, 0.78, 16);
      const cx = Math.max(96, Math.min(544, Math.round(payload.screenX ?? (facing > 0 ? 150 : 490))));
      const cy = Math.max(125, Math.min(220, Math.round(payload.screenY ?? 150)));
      this.spawnCallout('COUNTER!!', cx, cy, 32);
    }
  }

  public triggerExFlash(worldX: number, worldY: number): void {
    this.spawnParticleFast('ring', worldX, worldY + 42, 0, 0, 0, 1, 12, 40, '#FACC15', '#FEF08A', 0, 0, 10, 2);
    this.spawnParticleFast('star_sparkle', worldX, worldY + 42, 0, 0, 0, 1, 26, 8, '#FEF08A', '#FFFFFF', 0, 0, 10, 2);
    this.spawnFloorGlow(worldX, 'gold', 52, 0.72, 14);
  }

  public spawnSmearArc(
    fighterId: FighterId,
    worldX: number,
    worldY: number,
    facing: 1 | -1,
    angle = 0,
    size = 34,
  ): void {
    const palette = getTrailColors(fighterId);
    this.spawnParticleFast('smear_arc', worldX, worldY, 0, 0, 0, 1, size, size + 8, palette.primary, palette.secondary, angle, 0, 5, 2, facing);
  }

  public triggerGuardCrushBurst(worldX: number, worldY: number, screenX?: number, screenY?: number): void {
    this.guardCrushFlashTicks = 2;
    this.spawnParticleFast('ring', worldX, worldY + 42, 0, 0, 0, 1, 10, 54, '#EF4444', '#FCA5A5', 0, 0, 16, 2);
    for (let i = 0; i < 12; i++) {
      const a = (Math.PI * 2 * i) / 12 + (this.nextRand() - 0.5) * 0.25;
      const spd = 2.6 + this.nextRand() * 3.6;
      this.spawnParticleFast(
        'shield_shard', worldX, worldY + 42, Math.cos(a) * spd, Math.sin(a) * spd + 1.2, -0.18, 0.94,
        7, 3, i % 2 === 0 ? '#EF4444' : '#FCA5A5', '#FFFFFF', a, (i % 2 === 0 ? 1 : -1) * 0.24, 22, 2,
      );
    }
    this.spawnFloorGlow(worldX, 'orange', 64, 0.85, 18, true);
    const cx = Math.max(100, Math.min(540, Math.round(screenX ?? 320)));
    const cy = Math.max(120, Math.min(200, Math.round(screenY ?? 135)));
    this.spawnCallout('GUARD CRUSH!', cx, cy, 34);
  }

  public triggerCounterParry(worldX: number, worldY: number, screenX?: number, screenY?: number): void {
    this.counterFlashTicks = 3;
    this.spawnParticleFast('ring', worldX, worldY, 0, 0, 0, 1, 8, 64, '#38BDF8', '#FEF08A', 0, 0, 16, 2);
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8 + (this.nextRand() - 0.5) * 0.2;
      this.spawnParticleFast('purple_bolt', worldX, worldY, Math.cos(a) * 1.4, Math.sin(a) * 1.4, 0, 1, 38, 56, i % 2 === 0 ? '#38BDF8' : '#FACC15', '#FFFFFF', a, 0, 14, 2);
    }
    this.spawnFloorGlow(worldX, 'cyan', 66, 0.85, 16, true);
    const cx = Math.max(100, Math.min(540, Math.round(screenX ?? 320)));
    const cy = Math.max(115, Math.min(205, Math.round(screenY ?? 130)));
    this.spawnCallout('COUNTER!!', cx, cy, 34);
  }

  public triggerGroundImpact(worldX: number, heavy: boolean): void {
    this.spawnParticleFast('ring', worldX, 4, 0, 0, 0, 1, 10, heavy ? 46 : 28, heavy ? '#FDE047' : '#CBD5E1', '#FFFFFF', 0, 0, 12, 2);
    const count = heavy ? 8 : 4;
    for (let i = 0; i < count; i++) {
      const dir = i % 2 === 0 ? 1 : -1;
      this.spawnParticleFast('dust', worldX + dir * (6 + i * 3), 3, dir * (1.8 + this.nextRand() * 2.2), 0.9 + this.nextRand() * 1.6, -0.06, 0.92, heavy ? 9 : 6, 2, '#E2E8F0', '#FFFFFF', 0, 0, heavy ? 18 : 13, 1);
    }
    if (heavy) this.spawnFloorGlow(worldX, 'gold', 54, 0.65, 12);
  }

  /** Zero-VRAM afterimage slot storing sourceCanvas reference + transform (reuses 1 scratch canvas on render) */
  public spawnAfterimage(
    sourceCanvas: HTMLCanvasElement,
    worldX: number,
    worldY: number,
    facing: 1 | -1,
    fighterId: FighterId,
    isExGold = false,
    transform?: {
      bodyAngle?: number;
      squashX?: number;
      squashY?: number;
      bobY?: number;
      lungeX?: number;
    },
  ): void {
    if (!sourceCanvas || typeof document === 'undefined') return;
    let slot: AfterimageSlot | null = null;
    let oldest = this.afterimages[0];
    for (let i = 0; i < this.afterimages.length; i++) {
      const a = this.afterimages[i];
      if (!a.active) {
        slot = a;
        break;
      }
      if (a.life > oldest.life) oldest = a;
    }
    if (!slot) slot = oldest;

    const palette = getTrailColors(fighterId);
    slot.active = true;
    slot.sourceCanvas = sourceCanvas;
    slot.worldX = worldX;
    slot.worldY = worldY;
    slot.facing = facing;
    slot.tint = isExGold ? '#FACC15' : palette.primary;
    slot.isExGold = isExGold;
    slot.bodyAngle = transform?.bodyAngle ?? 0;
    slot.squashX = transform?.squashX ?? 1;
    slot.squashY = transform?.squashY ?? 1;
    slot.bobY = transform?.bobY ?? 0;
    slot.lungeX = transform?.lungeX ?? 0;
    slot.life = 0;
    slot.maxLife = 12;
  }

  public setSuperFlash(state: VfxSuperFlashState | null): void {
    this.superFlash = state;
  }

  public setCrossoverFinale(state: VfxCrossoverFinaleState | null): void {
    this.crossoverFinale = state;
  }

  public triggerBurstRing(worldX: number, worldY: number, color = '#FFFFFF', maxRadius = 36): void {
    this.spawnParticleFast('ring', worldX, worldY, 0, 0, 0, 1, 8, maxRadius, color, '#FFFFFF', 0, 0, 12, 2);
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI * 2 * i) / 6;
      this.spawnParticleFast('dust', worldX, worldY, Math.cos(a) * 2.2, Math.sin(a) * 2.2, 0, 0.88, 5, 9, color, '#FFFFFF', 0, 0, 12, 1);
    }
  }

  public spawnDust(worldX: number, facing: 1 | -1, count = 3): void {
    for (let i = 0; i < count; i++) {
      this.spawnParticleFast('dust', worldX - facing * (6 + i * 4), 2 + this.nextRand() * 3, -facing * (0.8 + this.nextRand() * 1.2), 0.3 + this.nextRand() * 0.6, 0, 0.9, 4, 8, '#E2E8F0', '#FFFFFF', 0, 0, 12, 0);
    }
  }

  // === Partner / Assist effects ===

  public triggerAssistSpawn(worldX: number, worldY: number, facing: 1 | -1): void {
    this.spawnParticleFast('ring', worldX, worldY + 26, 0, 0, 0, 1, 8, 42, '#22D3EE', '#FFFFFF', 0, 0, 12, 2);
    this.spawnDust(worldX, facing, 4);
    this.spawnFloorGlow(worldX, 'cyan', 44, 0.65, 14);

  }

  public triggerCrossoverCutin(
    casterId: FighterId,
    assistId: AssistId,
    title: string,
    facing: 1 | -1,
    casterPortrait: HTMLCanvasElement | null = null,
    assistPortrait: HTMLCanvasElement | null = null,
    duration = 20,
  ): void {
    const c = this.crossoverCutin;
    c.active = true;
    c.tick = 0;
    c.duration = Math.max(10, duration);
    c.casterId = casterId;
    c.assistId = assistId;
    c.title = title;
    c.facing = facing;
    c.casterPortrait = casterPortrait;
    c.assistPortrait = assistPortrait;
  }

  public triggerCrossoverImpact(worldX: number, worldY: number): void {
    this.spawnFloorGlow(worldX, 'gold', 68, 0.92, 26);
    this.spawnParticleFast('ring', worldX, worldY + 34, 0, 0, 0, 1, 14, 72, '#FACC15', '#22D3EE', 0, 0, 16, 2);
  }

  public triggerAssistExit(worldX: number, worldY: number): void {
    const color = '#BAE6FD';
    this.spawnParticleFast('ring', worldX, worldY + 26, 0, 0, 0, 1, 8, 28, color, '#FFFFFF', 0, 0, 10, 1);
    this.spawnDust(worldX, 1, 2);
  }

  public triggerAssistInterrupt(worldX: number, worldY: number): void {
    this.spawnParticleFast('ring', worldX, worldY + 34, 0, 0, 0, 1, 12, 46, '#EF4444', '#FEF08A', 0, 0, 14, 2);
    this.spawnParticleFast('star_sparkle', worldX, worldY + 34, 0, 0, 0, 1, 22, 6, '#FACC15', '#FFFFFF', 0, 0, 10, 2);
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI * 2 * i) / 6;
      this.spawnParticleFast('spark_ray', worldX, worldY + 34, Math.cos(a) * 3.4, Math.sin(a) * 3.4, 0, 0.88, 10, 2, '#EF4444', '#FFFFFF', -a, 0, 10, 2);
    }
  }

  public triggerAssistHeal(worldX: number, worldY: number, screenX: number, screenY: number, healHp: number): void {
    for (let i = 0; i < 8; i++) {
      this.spawnParticleFast('star_sparkle', worldX + (this.nextRand() - 0.5) * 36, worldY + 14 + this.nextRand() * 34, 0, 1.4 + this.nextRand() * 1.4, 0, 0.96, 8, 3, '#4ADE80', '#FFFFFF', 0, 0, 18, 2);
    }
    this.spawnFloorGlow(worldX, 'green', 46, 0.72, 18);
    this.spawnCallout(`+${healHp} HP`, Math.max(80, Math.min(560, Math.round(screenX))), Math.max(96, Math.min(240, Math.round(screenY))), 28);
  }

  // === v4.0 Hitfeel, Cancel Flash, Charge Ready & Assist Feedback (Zero-GC) ===

  public triggerPunishCounter(worldX: number, worldY: number, screenX?: number, screenY?: number): void {
    this.punishFlashTicks = 3;
    this.spawnParticleFast('ring', worldX, worldY + 38, 0, 0, 0, 1, 14, 72, '#EF4444', '#FEF08A', 0, 0, 18, 2);
    for (let i = 0; i < 10; i++) {
      const a = (Math.PI * 2 * i) / 10;
      this.spawnParticleFast('spark_ray', worldX, worldY + 38, Math.cos(a) * 5.2, Math.sin(a) * 5.2, 0, 0.9, 16, 3, i % 2 === 0 ? '#F97316' : '#FACC15', '#FFFFFF', -a, 0, 16, 2);
    }
    this.spawnFloorGlow(worldX, 'orange', 68, 0.9, 20, true);
    const cx = Math.max(124, Math.min(516, Math.round(screenX ?? 320)));
    const cy = Math.max(88, Math.min(200, Math.round(screenY ?? 138)));
    this.spawnCallout('PUNISH COUNTER!!', cx, cy, 42);
  }

  public triggerCancelFlash(worldX: number, worldY: number, kind: 'tc' | 'sc' | 'assist'): void {
    const ringColor = kind === 'assist' ? '#FACC15' : kind === 'sc' ? '#22D3EE' : '#38BDF8';
    this.spawnParticleFast('star_sparkle', worldX, worldY + 46, 0, 0, 0, 1, 20, 7, ringColor, '#FFFFFF', 0, 0, 10, 2);
    this.spawnParticleFast('ring', worldX, worldY + 46, 0, 0, 0, 1, 6, 30, ringColor, '#FFFFFF', 0, 0, 10, 2);
  }

  public triggerChargeReady(worldX: number, worldY: number): void {
    this.spawnParticleFast('ring', worldX, worldY + 8, 0, 0, 0, 1, 8, 34, '#22D3EE', '#FFFFFF', 0, 0, 12, 1);
    for (let i = 0; i < 4; i++) {
      const ox = (i - 1.5) * 10;
      this.spawnParticleFast('star_sparkle', worldX + ox, worldY + 10, 0, 1.4, 0, 0.94, 7, 2, '#38BDF8', '#FFFFFF', 0, 0, 12, 1);
    }
    this.spawnFloorGlow(worldX, 'cyan', 36, 0.52, 10);
  }

  public triggerGuardCancelAssist(worldX: number, worldY: number, screenX?: number, screenY?: number): void {
    this.spawnParticleFast('ring', worldX, worldY + 36, 0, 0, 0, 1, 10, 62, '#38BDF8', '#FFFFFF', 0, 0, 15, 2);
    this.spawnParticleFast('star_sparkle', worldX, worldY + 36, 0, 0, 0, 1, 24, 7, '#BAE6FD', '#FFFFFF', 0, 0, 12, 2);
    this.spawnFloorGlow(worldX, 'cyan', 56, 0.82, 16, true);
    const cx = Math.max(108, Math.min(532, Math.round(screenX ?? 320)));
    const cy = Math.max(92, Math.min(200, Math.round(screenY ?? 144)));
    this.spawnCallout('GUARD CANCEL!', cx, cy, 32);
  }

  public triggerAssistReadyRing(worldX: number, worldY: number, ownerId: 0 | 1): void {
    const col = ownerId === 0 ? '#22D3EE' : '#FACC15';
    this.spawnParticleFast('ring', worldX, worldY + 6, 0, 0, 0, 1, 10, 38, col, '#FFFFFF', 0, 0, 12, 1);
    this.spawnFloorGlow(worldX, ownerId === 0 ? 'cyan' : 'gold', 38, 0.48, 10);
  }

  public triggerMaxBurst(worldX: number, worldY: number, screenX?: number, screenY?: number): void {
    this.spawnParticleFast('ring', worldX, worldY + 34, 0, 0, 0, 1, 14, 78, '#38BDF8', '#FEF08A', 0, 0, 18, 2);
    this.spawnParticleFast('ring', worldX, worldY + 34, 0, 0, 0, 1, 10, 52, '#F59E0B', '#FFFFFF', 0, 0, 14, 2);
    this.spawnParticleFast('star_sparkle', worldX, worldY + 38, 0, 0, 0, 1, 28, 9, '#FDE047', '#FFFFFF', 0, 0, 16, 2);
    this.spawnFloorGlow(worldX, 'gold', 68, 0.85, 22, true);
    const cx = Math.max(108, Math.min(532, Math.round(screenX ?? 320)));
    const cy = Math.max(92, Math.min(198, Math.round(screenY ?? 138)));
    this.spawnCallout('MAX BURST!!', cx, cy, 38);
  }

  /** Step VFX simulation at fixed 48Hz tick rate */
  public stepPresentationTick(inHitstop = false): void {
    this.tickCounter++;
    if (this.counterFlashTicks > 0) this.counterFlashTicks--;
    if (this.punishFlashTicks > 0) this.punishFlashTicks--;
    if (this.guardCrushFlashTicks > 0) this.guardCrushFlashTicks--;
    if (this.koFlashTicks > 0) this.koFlashTicks--;
    if (this.crossoverCutin.active) {
      this.crossoverCutin.tick++;
      if (this.crossoverCutin.tick >= this.crossoverCutin.duration) {
        this.crossoverCutin.active = false;
      }
    }

    const slowImpactTick = !inHitstop || this.tickCounter % 5 === 0;
    for (let i = 0; i < VFX_PARTICLE_POOL_SIZE; i++) {
      if (this.pActive[i] === 0) continue;
      const kind = this.pKind[i];
      const isImpactParticle =
        kind !== 5 && kind !== 8;
      if (isImpactParticle && !slowImpactTick && this.pLife[i] >= 1) {
        continue;
      }
      this.pLife[i]++;
      if (this.pLife[i] >= this.pMaxLife[i]) {
        this.pActive[i] = 0;
        continue;
      }
      this.pPrevX[i] = this.pX[i];
      this.pPrevY[i] = this.pY[i];
      this.pX[i] += this.pVx[i];
      this.pY[i] += this.pVy[i];
      this.pVy[i] += this.pGravity[i];
      this.pVx[i] *= this.pDrag[i];
      this.pVy[i] *= this.pDrag[i];
      this.pAngle[i] += this.pSpin[i];
    }

    for (let i = 0; i < this.afterimages.length; i++) {
      const a = this.afterimages[i];
      if (!a.active) continue;
      a.life++;
      if (a.life >= a.maxLife) {
        a.active = false;
        a.sourceCanvas = null;
      }
    }

    for (let i = 0; i < this.floorGlows.length; i++) {
      const g = this.floorGlows[i];
      if (!g.active) continue;
      g.life++;
      if (g.life >= g.maxLife) g.active = false;
    }

    for (let i = 0; i < this.callouts.length; i++) {
      const c = this.callouts[i];
      if (!c.active) continue;
      c.life++;
      if (c.life >= c.maxLife) c.active = false;
    }

    for (let i = 0; i < this.bursts.length; i++) {
      const b = this.bursts[i];
      if (!b.active) continue;
      if (inHitstop && b.life >= 1 && this.tickCounter % 4 !== 0) continue;
      b.life++;
      if (b.life >= b.maxLife) b.active = false;
    }
  }

  private getQuantizedFloorGlow(color: FloorGlowSlot['color']): HTMLCanvasElement | null {
    const cached = this.quantizedGlowCache.get(color);
    if (cached) return cached;
    if (typeof document === 'undefined') return null;

    const w = 140;
    const h = 40;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const gctx = c.getContext('2d');
    if (!gctx) return null;

    const stops = GLOW_PALETTES[color];
    const cx = w / 2;
    const cy = h / 2;
    const radii = [1.0, 0.75, 0.5, 0.25];
    for (let i = 0; i < 4; i++) {
      const r = radii[i];
      gctx.fillStyle = stops[3 - i];
      gctx.beginPath();
      gctx.ellipse(cx, cy, Math.round(cx * r), Math.round(cy * r), 0, 0, Math.PI * 2);
      gctx.fill();
    }
    this.quantizedGlowCache.set(color, c);
    return c;
  }

  public renderFloorReflections(
    ctx: CanvasRenderingContext2D,
    cameraX: number,
    cameraY: number,
    groundY: number,
  ): void {
    const prevComp = ctx.globalCompositeOperation;
    const prevAlpha = ctx.globalAlpha;
    ctx.globalCompositeOperation = 'lighter';

    for (let i = 0; i < this.floorGlows.length; i++) {
      const g = this.floorGlows[i];
      if (!g.active) continue;
      const sprite = this.getQuantizedFloorGlow(g.color);
      if (!sprite) continue;
      const t = g.life / Math.max(1, g.maxLife);
      let a = g.alpha * (1 - t);
      if (g.flicker && this.tickCounter % 4 < 2) a *= 0.76;
      if (a <= 0.02) continue;

      const sx = Math.round(g.worldX - cameraX + 320);
      const sy = Math.round(groundY + cameraY + 2);
      const dw = Math.round(g.radiusX * 2);
      const dh = Math.round((g.radiusX * 2) / 3.5);
      ctx.globalAlpha = a;
      ctx.drawImage(sprite, sx - Math.round(dw / 2), sy - Math.round(dh / 2), dw, dh);
    }

    ctx.globalAlpha = prevAlpha;
    ctx.globalCompositeOperation = prevComp;
  }

  public renderAfterimages(
    ctx: CanvasRenderingContext2D,
    cameraX: number,
    cameraY: number,
    groundY: number,
  ): void {
    const scratch = this.scratchAfterimageCanvas;
    const sctx = this.scratchAfterimageCtx;
    if (!scratch || !sctx) return;

    const prevAlpha = ctx.globalAlpha;
    const aw = scratch.width;
    const ah = scratch.height;

    for (let i = 0; i < this.afterimages.length; i++) {
      const a = this.afterimages[i];
      if (!a.active || !a.sourceCanvas) continue;
      const t = a.life / Math.max(1, a.maxLife);
      const alpha = (a.isExGold ? 0.78 : 0.62) * (1 - t);
      if (alpha <= 0.02) continue;

      // Tint using single shared 240x240 scratch canvas (zero per-slot canvas memory)
      sctx.globalCompositeOperation = 'source-over';
      sctx.clearRect(0, 0, aw, ah);
      sctx.imageSmoothingEnabled = false;
      sctx.drawImage(a.sourceCanvas, 0, 0, a.sourceCanvas.width, a.sourceCanvas.height, 0, 0, aw, ah);
      sctx.globalCompositeOperation = 'source-atop';
      sctx.fillStyle = a.tint;
      sctx.fillRect(0, 0, aw, ah);

      const sx = Math.round(a.worldX - cameraX + 320);
      const sy = Math.round(groundY - a.worldY + cameraY);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(sx, sy + a.bobY);
      ctx.scale(a.facing, 1);
      if (Math.abs(a.bodyAngle) >= 0.1) {
        const lieT = Math.min(1, Math.abs(a.bodyAngle) / 1.54);
        const pivotY = -44 + 30 * lieT;
        ctx.translate(0, pivotY);
        ctx.scale(a.squashX, a.squashY);
        ctx.rotate(a.bodyAngle);
        ctx.translate(0, 44);
      } else {
        if (a.lungeX !== 0) ctx.translate(a.lungeX, 0);
        if (a.bodyAngle !== 0) ctx.rotate(a.bodyAngle);
        if (a.squashX !== 1 || a.squashY !== 1) ctx.scale(a.squashX, a.squashY);
      }
      ctx.drawImage(scratch, -60, -109, 120, 120);
      ctx.restore();
    }
    ctx.globalAlpha = prevAlpha;
  }

  public renderForegroundVfx(
    ctx: CanvasRenderingContext2D,
    projectiles: readonly VfxProjectileRenderItem[],
    cameraX: number,
    cameraY: number,
    groundY: number,
    alpha = 1,
  ): void {
    // 1. Projectiles with 48->60/120Hz position interpolation
    for (let i = 0; i < projectiles.length; i++) {
      this.drawProjectile(ctx, projectiles[i], cameraX, cameraY, groundY, alpha);
    }

    // 3. 384 SoA TypedArray particles with alpha interpolation
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < VFX_PARTICLE_POOL_SIZE; i++) {
      if (this.pActive[i] === 0) continue;
      const wx = this.pPrevX[i] + (this.pX[i] - this.pPrevX[i]) * alpha;
      const wy = this.pPrevY[i] + (this.pY[i] - this.pPrevY[i]) * alpha;
      const sx = wx - cameraX + 320;
      const sy = groundY - wy + cameraY;
      this.drawParticleIdx(ctx, i, sx, sy);
    }
    ctx.restore();

    // 3b. Pixel flipbook one-shot burst pool (zero allocation)
    for (let i = 0; i < this.bursts.length; i++) {
      const b = this.bursts[i];
      if (!b.active) continue;
      const count = vfxAtlas.getFrameCount(b.clip);
      if (count <= 0) continue;
      const progress = b.life / Math.max(1, b.maxLife);
      const frameIdx = Math.min(count - 1, Math.floor(progress * count));
      const frame = vfxAtlas.getFrame(b.clip, frameIdx);
      if (!frame) continue;
      const sx = Math.round(b.worldX - cameraX + 320);
      const sy = Math.round(groundY - b.worldY + cameraY);
      const drawSize = Math.round(92 * b.scale);
      ctx.save();
      if (b.additive) ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = progress > 0.78 ? Math.max(0, (1 - progress) / 0.22) : 1;
      ctx.imageSmoothingEnabled = false;
      ctx.translate(sx, sy);
      ctx.scale(b.facing, 1);
      if (b.angle !== 0) ctx.rotate(b.angle);
      ctx.drawImage(frame, -drawSize >> 1, -drawSize >> 1, drawSize, drawSize);
      ctx.restore();
    }

    // 4. Floating callouts
    for (let i = 0; i < this.callouts.length; i++) {
      const c = this.callouts[i];
      if (!c.active) continue;
      this.drawCallout(ctx, c);
    }
  }

  private drawProjectile(
    ctx: CanvasRenderingContext2D,
    proj: VfxProjectileRenderItem,
    cameraX: number,
    cameraY: number,
    groundY: number,
    alpha: number,
  ): void {
    const px = proj.prevX !== undefined ? proj.prevX + (proj.x - proj.prevX) * alpha : proj.x;
    const py = proj.prevY !== undefined ? proj.prevY + (proj.y - proj.prevY) * alpha : proj.y;
    const sx = Math.round(px - cameraX + 320);
    const sy = Math.round(groundY - py + cameraY);

    ctx.save();
    this.drawPackProjectile(ctx, proj, sx, sy);
    ctx.restore();
  }

  /**
   * Declarative pack projectiles: `projectileDsl.kind` doubles as the VFX clip id in
   * `fighter.visuals.json`. Without a matching clip a glowing orb keeps the hit readable.
   */
  private drawPackProjectile(
    ctx: CanvasRenderingContext2D,
    proj: VfxProjectileRenderItem,
    sx: number,
    sy: number,
  ): void {
    const size = Math.max(28, Math.max(proj.width ?? 28, proj.height ?? 28) * (proj.isEx ? 2.3 : 2));
    ctx.translate(sx, sy);
    ctx.scale(proj.facing, 1);
    const frame = vfxAtlas.getFrame(proj.kind, Math.floor(proj.ageTicks / 3));
    if (frame) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(frame, -size / 2, -size / 2, size, size);
      return;
    }
    const pulse = size * (0.3 + 0.03 * Math.sin(proj.ageTicks * 0.8));
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = proj.isEx ? '#FACC15' : '#38BDF8';
    ctx.beginPath();
    ctx.arc(0, 0, pulse * 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(0, 0, pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#F8FAFC';
    ctx.beginPath();
    ctx.arc(0, 0, pulse * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }

  private getRadialGlowSprite(colorIdx: number, coreIdx: number): HTMLCanvasElement | null {
    const key = (colorIdx << 8) | coreIdx;
    const cached = this.glowSpriteCache.get(key);
    if (cached) return cached;
    if (typeof document === 'undefined') return null;

    const size = 32;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const gctx = c.getContext('2d');
    if (!gctx) return null;

    const half = size / 2;
    const grad = gctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, STATIC_COLORS[coreIdx] ?? '#FFFFFF');
    grad.addColorStop(0.45, STATIC_COLORS[colorIdx] ?? '#FFFFFF');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    gctx.fillStyle = grad;
    gctx.fillRect(0, 0, size, size);

    // Hard cap at 24 baked glow LUT sprites
    if (this.glowSpriteCache.size < 24) {
      this.glowSpriteCache.set(key, c);
    }
    return c;
  }

  private drawParticleIdx(ctx: CanvasRenderingContext2D, idx: number, sx: number, sy: number): void {
    const maxLife = Math.max(1, this.pMaxLife[idx]);
    const life = this.pLife[idx];
    const t = life / maxLife;
    const size = this.pSize[idx];
    const endSize = this.pEndSize[idx];
    const curSize = Math.max(1, Math.round(size + (endSize - size) * t));
    const alpha = Math.max(0, 1 - t);
    const kind = this.pKind[idx];
    const color = STATIC_COLORS[this.pColorIdx[idx]] ?? '#FFFFFF';
    const coreColor = STATIC_COLORS[this.pCoreColorIdx[idx]] ?? '#FFFFFF';
    const angle = this.pAngle[idx];
    const flipX = this.pFlipX[idx];

    ctx.save();
    ctx.globalAlpha = alpha;

    switch (kind) {
      case 0: { // spark_ray
        ctx.globalCompositeOperation = 'lighter';
        const dx = Math.cos(angle) * curSize;
        const dy = Math.sin(angle) * curSize;
        ctx.strokeStyle = color;
        ctx.lineWidth = 4.2;
        ctx.beginPath();
        ctx.moveTo(sx - dx, sy - dy);
        ctx.lineTo(sx + dx, sy + dy);
        ctx.stroke();
        ctx.strokeStyle = coreColor;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(sx - dx * 0.65, sy - dy * 0.65);
        ctx.lineTo(sx + dx * 0.65, sy + dy * 0.65);
        ctx.stroke();
        break;
      }
      case 6: { // star_sparkle
        ctx.globalCompositeOperation = 'lighter';
        const sprite = this.getRadialGlowSprite(this.pColorIdx[idx], 0);
        const r = curSize * 1.25;
        if (sprite) ctx.drawImage(sprite, sx - r, sy - r, r * 2, r * 2);
        ctx.strokeStyle = coreColor;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(sx - curSize, sy);
        ctx.lineTo(sx + curSize, sy);
        ctx.moveTo(sx, sy - curSize);
        ctx.lineTo(sx, sy + curSize);
        ctx.stroke();
        break;
      }
      case 2: { // ring
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = color;
        ctx.lineWidth = 4.0 * Math.max(0.35, alpha);
        ctx.beginPath();
        ctx.arc(sx, sy, curSize, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = coreColor;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(1, curSize - 2), 0, Math.PI * 2);
        ctx.stroke();
        break;
      }
      case 3: { // purple_bolt
        ctx.globalCompositeOperation = 'lighter';
        const jitterSeed = Math.floor(life / 2) * 13 + this.pSeed[idx];
        ctx.strokeStyle = color;
        ctx.lineWidth = 4.2;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        for (let s = 1; s <= 5; s++) {
          const dist = (curSize * s) / 5;
          const j = (((jitterSeed + s * 37) % 11) - 5) * 2.4;
          ctx.lineTo(sx + Math.cos(angle) * dist - Math.sin(angle) * j, sy + Math.sin(angle) * dist + Math.cos(angle) * j);
        }
        ctx.stroke();
        ctx.strokeStyle = coreColor;
        ctx.lineWidth = 1.6;
        ctx.stroke();
        break;
      }
      case 4: { // hex_shield
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = coreColor;
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        for (let s = 0; s < 6; s++) {
          const a = (Math.PI * 2 * s) / 6;
          const hx = sx + Math.cos(a) * curSize * 0.55;
          const hy = sy + Math.sin(a) * curSize;
          if (s === 0) ctx.moveTo(hx, hy);
          else ctx.lineTo(hx, hy);
        }
        ctx.closePath();
        ctx.stroke();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        break;
      }
      case 8: { // smear_arc
        ctx.globalCompositeOperation = 'lighter';
        ctx.translate(sx, sy);
        ctx.scale(flipX, 1);
        ctx.rotate(angle);
        const rOuter = curSize;
        const rInner = Math.max(4, curSize - 9);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(0, 0, rOuter, -1.05, 1.05, false);
        ctx.arc(-4, 0, rInner, 1.05, -1.05, true);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = coreColor;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(4, rOuter - 2.5), -0.88, 0.88);
        ctx.stroke();
        break;
      }
      case 9: { // shield_shard
        ctx.translate(sx, sy);
        ctx.rotate(angle);
        ctx.fillStyle = '#1A1625';
        ctx.beginPath();
        ctx.moveTo(0, -curSize - 1);
        ctx.lineTo(curSize * 0.7 + 1, 0);
        ctx.lineTo(0, curSize + 1);
        ctx.lineTo(-curSize * 0.7 - 1, 0);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(0, -curSize);
        ctx.lineTo(curSize * 0.7, 0);
        ctx.lineTo(0, curSize);
        ctx.lineTo(-curSize * 0.7, 0);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = coreColor;
        ctx.fillRect(-1, -1, 2, 2);
        break;
      }
      case 10: { // streak: a needle, widest near the blow and sharp at the tip
        ctx.globalCompositeOperation = 'lighter';
        ctx.translate(sx, sy);
        ctx.rotate(angle);
        const needle = (len: number, half: number): void => {
          ctx.beginPath();
          ctx.moveTo(-len * 0.5, 0);
          ctx.lineTo(-len * 0.2, -half);
          ctx.lineTo(len, 0);
          ctx.lineTo(-len * 0.2, half);
          ctx.closePath();
          ctx.fill();
        };
        ctx.fillStyle = color;
        needle(curSize, Math.max(1.2, curSize * 0.085));
        ctx.fillStyle = coreColor;
        needle(curSize * 0.7, Math.max(0.6, curSize * 0.035));
        break;
      }
      default: {
        const rad = Math.max(2, curSize * 0.85);
        if (kind === 5 || kind === 1) ctx.globalCompositeOperation = 'lighter';
        const sprite = this.getRadialGlowSprite(this.pColorIdx[idx], this.pCoreColorIdx[idx]);
        if (sprite) {
          ctx.drawImage(sprite, sx - rad, sy - rad, rad * 2, rad * 2);
        } else {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(sx, sy, rad, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
    }

    ctx.restore();
  }

  private drawCallout(ctx: CanvasRenderingContext2D, c: FloatingCallout): void {
    const t = c.life / Math.max(1, c.maxLife);
    const popScale = c.life < 4 ? 1 + (4 - c.life) * 0.14 : 1;
    const alpha = t > 0.75 ? (1 - t) / 0.25 : 1;

    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.translate(Math.round(c.screenX), Math.round(c.screenY));
    ctx.scale(c.scale * popScale, c.scale * popScale);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const fontSize =
      c.kind === 'K.O.!!' ? 28 : c.kind === 'DOUBLE SMASH!!' ? 20 : c.kind === 'PUNISH COUNTER!!' ? 18 : 16;
    ctx.font = `900 ${fontSize}px "Press Start 2P", monospace`;

    ctx.lineWidth = 4;
    ctx.strokeStyle = '#1A1625';
    ctx.strokeText(c.kind, 0, 0);

    if (c.kind === 'COUNTER!!') ctx.fillStyle = '#EF4444';
    else if (c.kind === 'PUNISH COUNTER!!') ctx.fillStyle = '#FB923C';
    else if (c.kind === 'GUARD CANCEL!') ctx.fillStyle = '#38BDF8';
    else if (c.kind === 'DOUBLE SMASH!!') ctx.fillStyle = '#FACC15';
    else if (c.kind === 'TECH!') ctx.fillStyle = '#4ADE80';
    else if (c.kind === 'GUARD CRUSH!') ctx.fillStyle = '#FACC15';
    else if (c.kind.startsWith('+')) ctx.fillStyle = '#22C55E';
    else ctx.fillStyle = '#FDE047';

    ctx.fillText(c.kind, 0, 0);
    ctx.restore();
  }

  public renderFullScreenOverlay(
    ctx: CanvasRenderingContext2D,
    portraitCanvas?: HTMLCanvasElement | null,
    bannerCanvas?: HTMLCanvasElement | null,
  ): void {
    if (this.punishFlashTicks > 0) {
      ctx.save();
      ctx.fillStyle = this.punishFlashTicks >= 2 ? 'rgba(45, 12, 8, 0.48)' : 'rgba(30, 8, 6, 0.28)';
      ctx.fillRect(0, 0, 640, 360);
      ctx.strokeStyle = this.punishFlashTicks >= 2 ? '#F97316' : '#FACC15';
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 7;
      ctx.strokeRect(3, 3, 634, 354);
      ctx.strokeStyle = '#FEF08A';
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = 2;
      ctx.strokeRect(9, 9, 622, 342);
      ctx.restore();
    }

    if (this.counterFlashTicks > 0) {
      ctx.save();
      ctx.fillStyle = 'rgba(30, 16, 53, 0.45)';
      ctx.fillRect(0, 0, 640, 360);
      // Subtle crimson/gold border flash on Counter Hit
      ctx.strokeStyle = this.counterFlashTicks >= 2 ? '#EF4444' : '#FACC15';
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = 6;
      ctx.strokeRect(3, 3, 634, 354);
      ctx.strokeStyle = this.counterFlashTicks >= 2 ? '#FACC15' : '#FB923C';
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 2;
      ctx.strokeRect(8, 8, 624, 344);
      ctx.restore();
    }

    if (this.guardCrushFlashTicks > 0) {
      ctx.fillStyle =
        this.guardCrushFlashTicks === 2 ? 'rgba(220, 38, 38, 0.56)' : 'rgba(15, 5, 10, 0.65)';
      ctx.fillRect(0, 0, 640, 360);
    }

    if (this.koFlashTicks > 0) {
      ctx.fillStyle = this.koFlashTicks % 2 === 1 ? 'rgba(255, 255, 255, 0.78)' : 'rgba(250, 204, 21, 0.32)';
      ctx.fillRect(0, 0, 640, 360);
    }

    if (this.crossoverCutin.active) {
      this.renderCrossoverCutinOverlay(ctx);
      if (!this.crossoverFinale?.active) return;
    }

    if (this.crossoverFinale && this.crossoverFinale.active) {
      this.renderCrossoverFinaleOverlay(ctx, this.crossoverFinale);
    }

    const sf = this.superFlash;
    if (!sf || !sf.active) return;

    const tick = sf.tick;
    const focusX = Math.round(sf.worldX);
    const focusY = Math.round(240 - sf.worldY);

    ctx.save();

    const maskAlpha = tick <= 16 ? 0.88 : 0.88 - ((tick - 16) / 6) * 0.53;
    ctx.fillStyle = `rgba(7, 11, 30, ${maskAlpha.toFixed(2)})`;
    ctx.fillRect(0, 0, 640, 360);

    ctx.save();
    const rayCount = 32;
    for (let i = 0; i < rayCount; i++) {
      const a = (Math.PI * 2 * i) / rayCount + (tick % 3) * 0.04;
      const innerR = 26 + ((tick * 12 + i * 19) % 40);
      const outerR = 460;
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(56, 189, 248, 0.55)' : 'rgba(239, 68, 68, 0.40)';
      ctx.lineWidth = i % 4 === 0 ? 3 : 1.5;
      ctx.beginPath();
      ctx.moveTo(focusX + Math.cos(a) * innerR, focusY + Math.sin(a) * innerR);
      ctx.lineTo(focusX + Math.cos(a) * outerR, focusY + Math.sin(a) * outerR);
      ctx.stroke();
    }
    ctx.restore();

    if (tick >= 4 && tick <= 20) {
      let bannerScaleY = 1;
      if (tick < 6) bannerScaleY = (tick - 3) / 3;
      else if (tick > 16) bannerScaleY = Math.max(0, 1 - (tick - 16) / 4);

      const shakeY = tick <= 16 && tick % 2 === 0 ? 2 : -1;
      ctx.save();
      ctx.translate(320, 168 + shakeY);
      ctx.rotate((-8 * Math.PI) / 180);
      ctx.scale(1, bannerScaleY);

      if (bannerCanvas) {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(bannerCanvas, -380, -64, 760, 128);
        ctx.restore();
      } else {
        ctx.fillStyle = '#0284C7';
        ctx.fillRect(-380, -64, 760, 128);
        if (portraitCanvas) {
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(portraitCanvas, -260, -82, 164, 164);
          ctx.restore();
        }
      }

      ctx.fillStyle = '#F97316';
      ctx.fillRect(-380, -64, 760, 5);
      ctx.fillRect(-380, 59, 760, 5);
      ctx.fillStyle = '#FEF08A';
      ctx.fillRect(-380, -60, 760, 2);
      ctx.fillRect(-380, 58, 760, 2);

      ctx.fillStyle = '#FFFFFF';
      for (let s = 0; s < 4; s++) {
        const sx = -270 + s * 45 + (tick % 3) * 4;
        const sy = -38 + (s % 2) * 72;
        ctx.fillRect(sx - 6, sy - 1, 12, 2);
        ctx.fillRect(sx - 1, sy - 6, 2, 12);
      }

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = '900 28px "Press Start 2P", monospace';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#1A1625';
      const title = sf.superLevel === 3 ? 'MAX SUPER!' : 'SUPER ART!';
      ctx.strokeText(title, -50, -18);
      ctx.fillStyle = '#FACC15';
      ctx.fillText(title, -50, -18);

      ctx.font = '900 22px "Noto Sans TC", sans-serif';
      const subText = `${getDisplayName(sf.attackerId)}・${sf.moveName}`;
      ctx.strokeText(subText, -50, 24);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(subText, -50, 24);

      ctx.restore();
    }

    ctx.restore();
  }

  /**
   * Phase 4: 60/40 斜切雙人合體大絕 Cut-in（Zero-GC）
   */
  private renderCrossoverCutinOverlay(ctx: CanvasRenderingContext2D): void {
    const c = this.crossoverCutin;
    const t = c.tick;
    const dur = Math.max(1, c.duration);
    const fadeOut = t > dur - 5 ? Math.max(0, (dur - t) / 5) : 1;
    const slideIn = Math.min(1, t / 4);
    const assistTheme = getAssistCutinTheme(c.assistId);

    ctx.save();
    ctx.globalAlpha = fadeOut;

    // Full-screen dramatic dark backdrop
    ctx.fillStyle = 'rgba(7, 10, 24, 0.88)';
    ctx.fillRect(0, 0, 640, 360);

    // ── Left 60% Diagonal Panel: Main Caster ────────────────────────────────
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(408, 0);
    ctx.lineTo(348, 360);
    ctx.lineTo(0, 360);
    ctx.closePath();
    ctx.clip();

    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, 412, 360);
    ctx.fillStyle = '#0284C7';
    ctx.globalAlpha = fadeOut * 0.42;
    ctx.fillRect(0, 34, 412, 260);
    ctx.globalAlpha = fadeOut;

    // Caster horizontal/diagonal cyan speed lines
    for (let i = 0; i < 12; i++) {
      const ly = 24 + i * 28;
      const offset = ((t * 36 + i * 53) % 240) - 80;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(250, 204, 21, 0.42)' : 'rgba(56, 189, 248, 0.36)';
      ctx.fillRect(offset, ly, 160 + (i % 4) * 45, i % 2 === 0 ? 4 : 2);
    }

    const leftX = Math.round(-64 + 64 * slideIn);
    if (c.casterPortrait) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(c.casterPortrait, leftX + 46, 36, 264, 264);
      ctx.restore();
    } else {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.fillRect(leftX + 76, 72, 200, 200);
      ctx.fillStyle = '#E0F2FE';
      ctx.font = '900 32px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(getDisplayName(c.casterId), leftX + 176, 172);
    }
    ctx.restore();

    // ── Right 40% Diagonal Panel: Assist ──────────────────────────────
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(416, 0);
    ctx.lineTo(640, 0);
    ctx.lineTo(640, 360);
    ctx.lineTo(356, 360);
    ctx.closePath();
    ctx.clip();

    ctx.fillStyle = assistTheme.bgB;
    ctx.fillRect(350, 0, 290, 360);
    ctx.fillStyle = assistTheme.bgA;
    ctx.globalAlpha = fadeOut * 0.55;
    ctx.fillRect(350, 42, 290, 248);
    ctx.globalAlpha = fadeOut;

    // Assist accent speed streaks
    for (let i = 0; i < 12; i++) {
      const ly = 18 + i * 29;
      const offset = 640 - ((t * 34 + i * 47) % 240);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 255, 255, 0.28)' : assistTheme.accent;
      ctx.globalAlpha = fadeOut * (i % 2 === 0 ? 0.35 : 0.28);
      ctx.fillRect(offset - 120, ly, 140 + (i % 3) * 36, i % 2 === 0 ? 3 : 2);
    }
    ctx.globalAlpha = fadeOut;

    const rightX = Math.round(64 - 64 * slideIn);
    if (c.assistPortrait) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(c.assistPortrait, 392 + rightX, 46, 224, 224);
      ctx.restore();
    } else {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.strokeStyle = assistTheme.accent;
      ctx.lineWidth = 4;
      ctx.fillRect(422 + rightX, 76, 176, 176);
      ctx.strokeRect(422 + rightX, 76, 176, 176);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '900 26px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(assistTheme.label, 510 + rightX, 164);
    }
    ctx.restore();

    // ── Glowing 60/40 Diagonal Slash Divider ────────────────────────────────
    ctx.save();
    ctx.strokeStyle = '#FACC15';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(412, -8);
    ctx.lineTo(352, 368);
    ctx.stroke();

    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(412, -8);
    ctx.lineTo(352, 368);
    ctx.stroke();
    ctx.restore();

    // ── Center/Bottom Slanted Crossover Banner ──────────────────────────────
    const shakeY = t % 2 === 0 ? 1 : -1;
    const bannerScaleY = t < 3 ? (t + 1) / 3 : 1;
    ctx.save();
    ctx.translate(320, 294 + shakeY);
    ctx.rotate((-3 * Math.PI) / 180);
    ctx.scale(1, bannerScaleY);

    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.fillRect(-350, -34, 700, 68);
    ctx.fillStyle = '#FACC15';
    ctx.fillRect(-350, -34, 700, 4);
    ctx.fillStyle = '#22D3EE';
    ctx.fillRect(-350, 30, 700, 4);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#090D16';

    ctx.font = '900 18px "Press Start 2P", monospace';
    ctx.strokeText('CROSSOVER SUPER!!', 0, -13);
    ctx.fillStyle = '#FACC15';
    ctx.fillText('CROSSOVER SUPER!!', 0, -13);

    ctx.font = '900 20px "Noto Sans TC", sans-serif';
    const sub = `${getDisplayName(c.casterId)} × ${assistTheme.label}・${c.title}`;
    ctx.strokeText(sub, 0, 14);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(sub, 0, 14);
    ctx.restore();

    ctx.restore();
  }

  /**
   * Phase 4: 電影式 M10 3-Beat Crossover Finale（繪製於 Layer 7 最上層，確保幫手精靈、特寫特效與 DOUBLE SMASH!! 清晰可見）
   */
  private renderCrossoverFinaleOverlay(ctx: CanvasRenderingContext2D, cf: VfxCrossoverFinaleState): void {
    const t = cf.phaseTick;
    const theme = getAssistCutinTheme(cf.assistId);
    const beatOffset = (t - 1) % 14;
    const isHitPulse = beatOffset <= 2 && t <= 32;
    const ax = Math.max(84, Math.min(556, Math.round(cf.screenX)));
    const vx = Math.max(96, Math.min(544, Math.round(cf.targetScreenX)));
    const gy = Math.max(210, Math.min(315, Math.round(cf.screenY)));
    const vy = gy - 54;

    ctx.save();

    // 1. Subtle golden-cyan flash & speed focus lines on hit beats (1, 15, 29)
    if (isHitPulse) {
      ctx.fillStyle = beatOffset === 0 ? 'rgba(255, 255, 255, 0.24)' : 'rgba(250, 204, 21, 0.14)';
      ctx.fillRect(0, 0, 640, 360);
    }

    ctx.save();
    for (let i = 0; i < 16; i++) {
      const a = (Math.PI * 2 * i) / 16 + t * 0.08;
      const r0 = 36 + ((t * 10 + i * 13) % 28);
      ctx.strokeStyle = i % 2 === 0 ? theme.accent : '#22D3EE';
      ctx.globalAlpha = isHitPulse ? 0.65 : 0.34;
      ctx.lineWidth = i % 4 === 0 ? 3 : 1.5;
      ctx.beginPath();
      ctx.moveTo(vx + Math.cos(a) * r0, vy + Math.sin(a) * r0);
      ctx.lineTo(vx + Math.cos(a) * 280, vy + Math.sin(a) * 280);
      ctx.stroke();
    }
    ctx.restore();

    // 2. Enlarged Assist Sprite on Layer 7 (above dark cinematic backdrop!)
    const lunge = isHitPulse ? 14 : Math.sin(t * 0.45) * 4;
    const bounceY = isHitPulse ? -6 : 0;
    const drawScale = 1.42;
    const isFlash = isHitPulse && beatOffset === 0 && cf.flashCanvas !== null;
    const sprite = isFlash ? cf.flashCanvas : cf.frameCanvas;

    ctx.save();
    ctx.translate(ax + cf.facing * lunge, gy + bounceY);

    // Radiant crossover ring
    ctx.save();
    ctx.strokeStyle = '#FACC15';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, 0, 44, 9, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#22D3EE';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(0, 0, 56, 12, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.scale(cf.facing, 1);
    if (sprite) {
      const dw = (sprite.width / 2) * drawScale;
      const dh = (sprite.height / 2) * drawScale;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(sprite, -60 * drawScale, -109 * drawScale, dw, dh);
    } else {
      ctx.fillStyle = theme.bgA;
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 3;
      ctx.fillRect(-30, -96, 60, 96);
      ctx.strokeRect(-30, -96, 60, 96);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '900 13px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(theme.label, 0, -46);
    }
    ctx.restore();
    ctx.restore();

    // 4. Bold Top-Center "DOUBLE SMASH!!" Arcade Banner
    const pop = isHitPulse ? 1.14 : 1.0;
    ctx.save();
    ctx.translate(320, 74);
    ctx.rotate((-2 * Math.PI) / 180);
    ctx.scale(pop, pop);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fillRect(-190, -24, 380, 48);
    ctx.fillStyle = '#FACC15';
    ctx.fillRect(-190, -24, 380, 3);
    ctx.fillStyle = '#EF4444';
    ctx.fillRect(-190, 21, 380, 3);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#090D16';
    ctx.font = '900 18px "Press Start 2P", monospace';
    ctx.strokeText('DOUBLE SMASH!!', 0, -6);
    ctx.fillStyle = '#FACC15';
    ctx.fillText('DOUBLE SMASH!!', 0, -6);

    ctx.font = '900 13px "Noto Sans TC", sans-serif';
    const comboLabel = `${theme.label}・${cf.moveName}  (HIT ${Math.max(1, cf.hitStage)}/3)`;
    ctx.strokeText(comboLabel, 0, 13);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(comboLabel, 0, 13);
    ctx.restore();

    ctx.restore();
  }
}
