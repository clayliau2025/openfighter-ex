/**
 * StageRenderer2D.ts
 * 2.5D stage renderer: mid architecture layer plus a scanline perspective floor that shears from the wall seam
 * to the foreground. Stages come from pack manifests; baked surfaces live in an LRU with explicit disposal.
 */

import { GAME_CONFIG, getActivePerformanceConfig } from '../config/gameConfig';
import type { StageId } from '../fight/types';
import { packRegistry } from '../packs/registry';
import type { StageManifest } from '../packs/manifestTypes';

export interface StageVisualConfig {
  id: StageId;
  name: string;
  horizonY: number;
  groundY: number;
  floorTopY: number;
  reflectionAlpha: number;
  worldWidth: number;
  viewportWidth: number;
  viewportHeight: number;
}

const DEFAULT_MID_PARALLAX = 0.9;

const FLOOR_WING_PAD_LOGICAL = 40; // 2080 HD px total width = 1920 + 80px L/R pad for 1.22x shear

interface BakedStage {
  midCanvas: HTMLCanvasElement;
  floorCanvas: HTMLCanvasElement;
  floorTopY: number;
  floorH: number;
  vramBytes: number;
}

function createCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
  }
  return c;
}

function disposeCanvas(c: HTMLCanvasElement | null | undefined): void {
  if (!c) return;
  c.width = 0;
  c.height = 0;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load stage image: ${url}`));
    img.src = url;
  });
}

function clampCamX(camX: number, worldW: number, viewW: number): number {
  return Math.max(0, Math.min(worldW - viewW, camX));
}

function computeLayerCamX(stageCamX: number, parallax: number): number {
  const centered = 160 + (stageCamX - 160) * parallax;
  return Math.max(0, Math.min(320, centered));
}

export class StageRenderer2D {
  /** Strict LRU map (insertion order = least-recently-used first, max 2 resident stages) */
  private stages = new Map<StageId, BakedStage>();
  private inFlight = new Map<StageId, Promise<void>>();
  private dynamicStages = new Map<StageId, StageManifest>();
  private ready = false;
  private loadingPromise: Promise<void> | null = null;

  constructor() {
    packRegistry.onStageManifestRegistered((manifest) => {
      this.registerStageManifest(manifest);
    });
    packRegistry.onStageManifestUnregistered((id) => {
      this.unregisterStageManifest(id);
    });
  }

  public registerStageManifest(manifest: StageManifest): void {
    this.dynamicStages.set(manifest.id as StageId, manifest);
  }

  public unregisterStageManifest(id: StageId): void {
    this.dynamicStages.delete(id);
    const old = this.stages.get(id);
    if (old) {
      disposeCanvas(old.midCanvas);
      disposeCanvas(old.floorCanvas);
      this.stages.delete(id);
    }
  }

  private getMidParallax(stageId: StageId): number {
    return this.dynamicStages.get(stageId)?.depthSpec?.midParallax ?? DEFAULT_MID_PARALLAX;
  }

  private getTopFill(stageId: StageId): string {
    return this.dynamicStages.get(stageId)?.topFill ?? '#0A1628';
  }

  public load(): Promise<void> {
    if (this.ready) return Promise.resolve();
    if (this.loadingPromise) return this.loadingPromise;
    this.loadingPromise = this.loadInternal();
    return this.loadingPromise;
  }

  public getConfig(stageId: StageId): StageVisualConfig {
    const dyn = this.dynamicStages.get(stageId);
    const v = dyn?.visualConfig;
    return {
      id: stageId,
      name: dyn?.name ?? stageId,
      horizonY: v?.horizonY ?? 170,
      groundY: v?.groundY ?? 312,
      floorTopY: v?.floorTopY ?? 262,
      reflectionAlpha: v?.reflectionAlpha ?? 0,
      worldWidth: v?.worldWidth ?? 960,
      viewportWidth: v?.viewportWidth ?? 640,
      viewportHeight: v?.viewportHeight ?? 360,
    };
  }

  public getResidentStageIds(): StageId[] {
    return Array.from(this.stages.keys());
  }

  public getEstimatedVramBytes(): number {
    let total = 0;
    for (const s of this.stages.values()) total += s.vramBytes;
    return total;
  }

  public disposeUnused(): void {
    const maxStages = getActivePerformanceConfig().maxResidentStages;
    while (this.stages.size > maxStages) {
      const oldestKey = this.stages.keys().next().value as StageId | undefined;
      if (!oldestKey) break;
      const old = this.stages.get(oldestKey);
      if (old) {
        disposeCanvas(old.midCanvas);
        disposeCanvas(old.floorCanvas);
      }
      this.stages.delete(oldestKey);
    }
  }

  private async loadInternal(): Promise<void> {
    const first = this.dynamicStages.has(GAME_CONFIG.defaults.stageId)
      ? GAME_CONFIG.defaults.stageId
      : this.dynamicStages.keys().next().value;
    if (first) await this.ensureStageLoaded(first);
    this.ready = true;
  }

  /**
   * Ensures `stageId` is baked and promoted to MRU inside the 2-stage LRU cache.
   */
  public ensureStageLoaded(stageId: StageId): Promise<void> {
    const existing = this.stages.get(stageId);
    if (existing) {
      this.stages.delete(stageId);
      this.stages.set(stageId, existing);
      return Promise.resolve();
    }

    const activePromise = this.inFlight.get(stageId);
    if (activePromise) return activePromise;

    const dyn = this.dynamicStages.get(stageId);
    if (!dyn) return Promise.resolve();

    const p = (async () => {
      const src = { sx: 0, sy: 0, ...dyn.source };
      const img = await loadImage(src.url);
      const sw = Math.min(src.sw, Math.max(1, img.naturalWidth || img.width));
      const sh = Math.min(src.sh, Math.max(1, img.naturalHeight || img.height));
      const baked = this.bakeCropStage(this.getConfig(stageId), img, src.sx, src.sy, sw, sh);
      this.stages.set(stageId, baked);
      this.disposeUnused();
    })().finally(() => {
      this.inFlight.delete(stageId);
    });

    this.inFlight.set(stageId, p);
    return p;
  }

  /**
   * Draws source image proportionally into `destCtx` (1920x720 HD space) with mirrored L/R wings.
   */
  private drawProportionalStageBody(
    destCtx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    fullW: number,
    fullH: number
  ): void {
    destCtx.imageSmoothingEnabled = false;
    const vScale = fullH / Math.max(1, sh);

    const scaledW = Math.round(sw * vScale);
    if (scaledW >= fullW) {
      const cropW = Math.round(fullW / vScale);
      const cropX = sx + Math.max(0, Math.floor((sw - cropW) / 2));
      destCtx.drawImage(img, cropX, sy, cropW, sh, 0, 0, fullW, fullH);
      return;
    }

    const wingW = Math.floor((fullW - scaledW) / 2);
    const rightWingW = fullW - scaledW - wingW;

    // 1. Center undistorted proportional body
    destCtx.drawImage(img, sx, sy, sw, sh, wingW, 0, scaledW, fullH);

    // 2. Seamless mirrored outer-edge fill for left/right wings
    const srcEdgeW = Math.min(Math.floor(sw * 0.28), Math.max(64, Math.ceil(wingW / vScale)));
    if (wingW > 0 && srcEdgeW > 0) {
      destCtx.save();
      destCtx.translate(wingW, 0);
      destCtx.scale(-1, 1);
      destCtx.drawImage(img, sx, sy, srcEdgeW, sh, 0, 0, wingW, fullH);
      destCtx.restore();
    }
    if (rightWingW > 0 && srcEdgeW > 0) {
      destCtx.save();
      destCtx.translate(wingW + scaledW + rightWingW, 0);
      destCtx.scale(-1, 1);
      destCtx.drawImage(img, sx + sw - srcEdgeW, sy, srcEdgeW, sh, 0, 0, rightWingW, fullH);
      destCtx.restore();
    }
  }

  private bakeCropStage(
    cfg: StageVisualConfig,
    img: HTMLImageElement,
    sx: number,
    sy: number,
    sw: number,
    sh: number
  ): BakedStage {
    const S = 2;
    const fullW = cfg.worldWidth * S; // 1920
    const fullH = cfg.viewportHeight * S; // 720
    const floorTopY = cfg.floorTopY;
    const floorH = cfg.viewportHeight - floorTopY;
    const floorH_hd = floorH * S;
    const padHd = FLOOR_WING_PAD_LOGICAL * S; // 80 HD px L/R
    const floorW_hd = fullW + padHd * 2; // 2080 HD px

    // 1. Bake Midground + Base Floor onto midCanvas
    const midCanvas = createCanvas(fullW, fullH);
    const midCtx = midCanvas.getContext('2d');
    if (midCtx) {
      this.drawProportionalStageBody(midCtx, img, sx, sy, sw, sh, fullW, fullH);
    }

    // 2. Bake Scanline Perspective Floor onto padded 2080x(floorH*2) floorCanvas
    const floorCanvas = createCanvas(floorW_hd, floorH_hd);
    const floorCtx = floorCanvas.getContext('2d');
    if (floorCtx) {
      floorCtx.imageSmoothingEnabled = false;
      floorCtx.drawImage(
        midCanvas,
        0,
        floorTopY * S,
        fullW,
        floorH_hd,
        padHd,
        0,
        fullW,
        floorH_hd
      );
      // Mirror outer 80px strip on L/R so 1.22x perspective shear never hits boundary clamps
      floorCtx.save();
      floorCtx.translate(padHd, 0);
      floorCtx.scale(-1, 1);
      floorCtx.drawImage(midCanvas, 0, floorTopY * S, padHd, floorH_hd, 0, 0, padHd, floorH_hd);
      floorCtx.restore();

      floorCtx.save();
      floorCtx.translate(padHd + fullW + padHd, 0);
      floorCtx.scale(-1, 1);
      floorCtx.drawImage(midCanvas, fullW - padHd, floorTopY * S, padHd, floorH_hd, 0, 0, padHd, floorH_hd);
      floorCtx.restore();
    }

    const vramBytes =
      fullW * fullH * 4 +
      floorW_hd * floorH_hd * 4;

    return {
      midCanvas,
      floorCanvas,
      floorTopY,
      floorH,
      vramBytes,
    };
  }

  public renderBackground(
    ctx: CanvasRenderingContext2D,
    stageId: StageId,
    cameraX: number,
    cameraY = 0
  ): void {
    const cfg = this.getConfig(stageId);
    const baked = this.stages.get(stageId);
    if (!baked && typeof document !== 'undefined') {
      void this.ensureStageLoaded(stageId);
    }
    const clampedCam = clampCamX(cameraX, cfg.worldWidth, cfg.viewportWidth);

    ctx.save();
    ctx.imageSmoothingEnabled = false;

    if (!baked) {
      ctx.fillStyle = '#0A1628';
      ctx.fillRect(0, 0, cfg.viewportWidth, cfg.viewportHeight);
      ctx.restore();
      return;
    }

    const S = 2;
    const stageCamX = Math.round(clampedCam);
    const midParallax = this.getMidParallax(stageId);
    const midCamX = computeLayerCamX(stageCamX, midParallax);
    const midCamY = Math.round(cameraY * midParallax);

    // Fill top edge when vertical camera tracking shifts layers downward
    if (midCamY > 0) {
      ctx.fillStyle = this.getTopFill(stageId);
      ctx.fillRect(0, 0, cfg.viewportWidth, midCamY + 2);
    }

    // Layer 2: Mid architecture (0.88-0.92x parallax) + base floor fallback for Title attract screen
    ctx.drawImage(
      baked.midCanvas,
      Math.round(midCamX * S),
      0,
      cfg.viewportWidth * S,
      cfg.viewportHeight * S,
      0,
      midCamY,
      cfg.viewportWidth,
      cfg.viewportHeight
    );

    ctx.restore();
  }

  /**
   * Layer 3: True 2.5D scanline perspective floor strip (zero per-frame allocations).
   * Interpolates smoothly from `midParallax` at `floorTopY` (zero wall/floor seam) to
   * `1.00x` at `groundY` (1:1 fighter foot lock) and `1.22x` at screen bottom.
   */
  public renderFloor(
    ctx: CanvasRenderingContext2D,
    stageId: StageId,
    cameraX: number,
    cameraY: number
  ): void {
    const cfg = this.getConfig(stageId);
    const baked = this.stages.get(stageId);
    if (!baked) return;

    const S = 2;
    const clampedCam = clampCamX(cameraX, cfg.worldWidth, cfg.viewportWidth);
    const midParallax = this.getMidParallax(stageId);
    const floorTopY = baked.floorTopY;
    const groundY = cfg.groundY;
    const viewH = cfg.viewportHeight;
    const upperSpan = Math.max(1, groundY - floorTopY);
    const lowerSpan = Math.max(1, viewH - groundY);
    const camDelta = clampedCam - 160;
    const maxSrcX = baked.floorCanvas.width - cfg.viewportWidth * S;
    const camYOff = Math.round(cameraY);

    ctx.save();
    ctx.imageSmoothingEnabled = false;

    for (let y = floorTopY; y < viewH; y++) {
      let rowParallax: number;
      if (y <= groundY) {
        const t = (y - floorTopY) / upperSpan;
        rowParallax = midParallax + (1.0 - midParallax) * t;
      } else {
        const t = (y - groundY) / lowerSpan;
        rowParallax = 1.0 + 0.22 * t;
      }

      const rowCamX = 160 + camDelta * rowParallax;
      const srcX = Math.max(0, Math.min(maxSrcX, Math.round((rowCamX + FLOOR_WING_PAD_LOGICAL) * S)));
      const srcY = (y - floorTopY) * S;
      const destY = y + camYOff;
      if (destY < 0 || destY >= viewH) continue;

      ctx.drawImage(
        baked.floorCanvas,
        srcX,
        srcY,
        cfg.viewportWidth * S,
        S,
        0,
        destY,
        cfg.viewportWidth,
        1
      );
    }

    // Subtle horizon contact strip for crisp wall-to-floor separation
    const seamY = floorTopY + camYOff;
    if (seamY >= 0 && seamY < viewH) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
      ctx.fillRect(0, seamY, cfg.viewportWidth, 2);
    }

    ctx.restore();
  }

}

export const stageRenderer2D = new StageRenderer2D();
