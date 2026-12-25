/**
 * AssistSpriteAtlas.ts
 * Lightweight on-demand 4x2 (8-cell) Assist sprite sheet loader & normalizer.
 *
 * Cell layout (4 cols x 2 rows):
 * - [0] ENTER / Intro pose
 * - [1, 2] Move slot 0 (startup, active/recovery)
 * - [3, 4] Move slot 1 (startup, active/recovery)
 * - [5, 6] Move slot 2 (startup, active/recovery)
 * - [7] EXIT / Hit-interrupted tumble
 *
 * Lazy-bakes ONLY the assists selected in the active match (~1.84 MB VRAM per assist),
 * degrading gracefully to `null` before Phase 3 PNG sheets exist.
 */

import type { AssistId, AssistMoveSlot, AssistPhase } from '../fight/types';
import { packRegistry } from '../packs/registry';

const FRAME_SIZE = 240;
const FOOT_ORIGIN_X = 120;
const FOOT_ORIGIN_Y = 218;
const MAX_FRAME_W = 240;
const MAX_FRAME_H = 224;

interface NormalizedAssistCell {
  normal: HTMLCanvasElement;
  flash: HTMLCanvasElement | null;
}

interface AssistAtlasBucket {
  status: 'loading' | 'ready' | 'unavailable';
  cells: Array<NormalizedAssistCell | null>;
  portrait: HTMLCanvasElement | null;
  vramBytes: number;
}

function createCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (ctx) ctx.imageSmoothingEnabled = false;
  return c;
}

function removeGrayBackground(imgData: ImageData): void {
  const { width: w, height: h, data } = imgData;
  const total = w * h;
  // Imported sheets are already cut out; keying them again would eat grey costumes and metal
  if ([0, w - 1, (h - 1) * w, total - 1].every((p) => data[p * 4 + 3] === 0)) return;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x >= 4 && x < w - 4 && y >= 4 && y < h - 4) continue;
      const i = (y * w + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const sat = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
      const avg = (r + g + b) / 3;
      if (sat <= 36 && avg >= 36 && avg <= 220) {
        data[i + 3] = 0;
      }
    }
  }

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let samples = 0;
  const coords = [
    [6, 6],
    [w - 7, 6],
    [6, h - 7],
    [w - 7, h - 7],
    [Math.floor(w / 2), 6],
  ];
  for (let k = 0; k < coords.length; k++) {
    const sx = coords[k][0];
    const sy = coords[k][1];
    if (sx < 0 || sx >= w || sy < 0 || sy >= h) continue;
    const idx = (sy * w + sx) * 4;
    if (data[idx + 3] === 0) continue;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const sat = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
    const avg = (r + g + b) / 3;
    if (sat <= 20 && avg >= 92 && avg <= 168) {
      sumR += r;
      sumG += g;
      sumB += b;
      samples++;
    }
  }
  const bgR = samples > 0 ? sumR / samples : 128;
  const bgG = samples > 0 ? sumG / samples : 128;
  const bgB = samples > 0 ? sumB / samples : 128;

  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const isBg = (p: number): boolean => {
    const i = p * 4;
    if (data[i + 3] === 0) return true;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const sat = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
    if (sat > 26) return false;
    const avg = (r + g + b) / 3;
    if (avg < 72 || avg > 190) return false;
    return Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB) <= 64;
  };

  const enqueue = (p: number) => {
    if (visited[p] || !isBg(p)) return;
    visited[p] = 1;
    queue[tail++] = p;
  };

  for (let x = 0; x < w; x++) {
    for (let ring = 0; ring < 5 && ring < h; ring++) {
      enqueue(ring * w + x);
      enqueue((h - 1 - ring) * w + x);
    }
  }
  for (let y = 0; y < h; y++) {
    for (let ring = 0; ring < 5 && ring < w; ring++) {
      enqueue(y * w + ring);
      enqueue(y * w + (w - 1 - ring));
    }
  }

  while (head < tail) {
    const p = queue[head++];
    data[p * 4 + 3] = 0;
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) enqueue(p - 1);
    if (x < w - 1) enqueue(p + 1);
    if (y > 0) enqueue(p - w);
    if (y < h - 1) enqueue(p + w);
  }
}

function buildFlashCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const dst = createCanvas(src.width, src.height);
  const ctx = dst.getContext('2d');
  if (!ctx) return dst;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, src.width, src.height);
  ctx.globalCompositeOperation = 'source-over';
  return dst;
}

export function resolveAssistCellIndex(
  phase: AssistPhase,
  moveSlot: AssistMoveSlot,
  isInterrupted: boolean,
): number {
  if (isInterrupted || phase === 'EXIT') return 7;
  if (phase === 'ENTER') return 0;
  const base = 1 + moveSlot * 2;
  if (phase === 'STARTUP') return base;
  return base + 1; // ACTIVE / RECOVERY
}

export interface AssistSpriteAtlasLike {
  ensureAssistLoaded?(assistId: AssistId): void;
  getAssistFrameCanvas(
    assistId: AssistId,
    phase: AssistPhase,
    moveSlot: AssistMoveSlot,
    isInterrupted?: boolean,
  ): HTMLCanvasElement | null;
  getAssistFlashCanvas?(
    assistId: AssistId,
    phase: AssistPhase,
    moveSlot: AssistMoveSlot,
    isInterrupted?: boolean,
  ): HTMLCanvasElement | null;
  getAssistPortraitCanvas?(assistId: AssistId): HTMLCanvasElement | null;
}

export class AssistSpriteAtlas implements AssistSpriteAtlasLike {
  private readonly buckets = new Map<AssistId, AssistAtlasBucket>();

  public ensureAssistLoaded(assistId: AssistId): void {
    if (typeof document === 'undefined' || typeof fetch !== 'function') return;
    if (this.buckets.has(assistId)) return;

    const bucket: AssistAtlasBucket = {
      status: 'loading',
      cells: new Array<NormalizedAssistCell | null>(8).fill(null),
      portrait: null,
      vramBytes: 0,
    };
    this.buckets.set(assistId, bucket);
    void this.loadSheetInternal(assistId, bucket);
  }

  private async loadSheetInternal(assistId: AssistId, bucket: AssistAtlasBucket): Promise<void> {
    const url = packRegistry.getAssistManifest(assistId)?.visuals?.sheetUrl;
    if (!url) {
      bucket.status = 'unavailable';
      return;
    }
    try {
      const res = await fetch(url);
      if (!res.ok) {
        bucket.status = 'unavailable';
        return;
      }
      const contentType = res.headers?.get('content-type') ?? '';
      if (contentType && !contentType.startsWith('image/')) {
        bucket.status = 'unavailable';
        return;
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('decode error'));
          el.src = objUrl;
        });
        this.bake4x2Sheet(assistId, img, bucket);
        bucket.status = 'ready';
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    } catch {
      bucket.status = 'unavailable';
    }
  }

  private bake4x2Sheet(assistId: AssistId, img: HTMLImageElement, bucket: AssistAtlasBucket): void {
    const cols = 4;
    const rows = 2;
    const cellW = Math.floor(img.width / cols);
    const cellH = Math.floor(img.height / rows);
    if (cellW < 16 || cellH < 16) {
      bucket.status = 'unavailable';
      return;
    }

    const insetX = Math.max(8, Math.round(cellW * 0.036));
    const insetY = Math.max(8, Math.round(cellH * 0.036));
    const cropW = Math.max(8, cellW - insetX * 2);
    const cropH = Math.max(8, cellH - insetY * 2);

    const tempCanvas = createCanvas(cropW, cropH);
    const tempCtx = tempCanvas.getContext('2d');
    if (!tempCtx) return;

    interface RawCell {
      canvas: HTMLCanvasElement;
      bw: number;
      bh: number;
      footX: number;
    }
    const rawCells: Array<RawCell | null> = new Array(8).fill(null);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        tempCtx.clearRect(0, 0, cropW, cropH);
        tempCtx.drawImage(img, c * cellW + insetX, r * cellH + insetY, cropW, cropH, 0, 0, cropW, cropH);
        const imgData = tempCtx.getImageData(0, 0, cropW, cropH);
        removeGrayBackground(imgData);
        tempCtx.putImageData(imgData, 0, 0);

        const d = imgData.data;
        let minX = cropW;
        let minY = cropH;
        let maxX = -1;
        let maxY = -1;
        for (let y = 0; y < cropH; y++) {
          for (let x = 0; x < cropW; x++) {
            if (d[(y * cropW + x) * 4 + 3] > 18) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        if (maxX >= minX && maxY >= minY) {
          const bw = maxX - minX + 1;
          const bh = maxY - minY + 1;
          const footStartY = minY + Math.floor(bh * 0.7);
          let sumFootX = 0;
          let footWeight = 0;
          for (let y = footStartY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
              if (d[(y * cropW + x) * 4 + 3] >= 128) {
                sumFootX += x - minX;
                footWeight++;
              }
            }
          }
          const tight = createCanvas(bw, bh);
          const tctx = tight.getContext('2d');
          if (tctx) {
            tctx.imageSmoothingEnabled = false;
            tctx.drawImage(tempCanvas, minX, minY, bw, bh, 0, 0, bw, bh);
          }
          rawCells[idx] = {
            canvas: tight,
            bw,
            bh,
            footX: footWeight > 0 ? sumFootX / footWeight : bw / 2,
          };
        }
      }
    }

    const refCell = rawCells[0] ?? rawCells[1];
    const targetH =
      packRegistry.getAssistManifest(assistId)?.visuals?.targetHeight ??
      160;
    const baseScale = refCell && refCell.bh > 0 ? targetH / refCell.bh : 1;

    let bytes = 0;
    for (let i = 0; i < 8; i++) {
      const raw = rawCells[i];
      if (!raw) continue;
      const clampedScale = Math.min(baseScale, MAX_FRAME_W / raw.bw, MAX_FRAME_H / raw.bh);
      const dw = Math.max(1, Math.round(raw.bw * clampedScale));
      const dh = Math.max(1, Math.round(raw.bh * clampedScale));
      const norm = createCanvas(FRAME_SIZE, FRAME_SIZE);
      const nctx = norm.getContext('2d');
      if (nctx) {
        nctx.imageSmoothingEnabled = false;
        const dx = Math.round(FOOT_ORIGIN_X - raw.footX * clampedScale);
        const dy = Math.round(FOOT_ORIGIN_Y - dh);
        nctx.drawImage(raw.canvas, 0, 0, raw.bw, raw.bh, dx, dy, dw, dh);
      }
      bucket.cells[i] = { normal: norm, flash: null };
      bytes += FRAME_SIZE * FRAME_SIZE * 4;
    }

    const enterNorm = bucket.cells[0]?.normal ?? bucket.cells[1]?.normal ?? null;
    if (enterNorm) {
      const p = createCanvas(128, 128);
      const pctx = p.getContext('2d');
      if (pctx) {
        pctx.imageSmoothingEnabled = false;
        pctx.drawImage(enterNorm, 40, 26, 160, 140, 0, 0, 128, 128);
      }
      bucket.portrait = p;
      bytes += 128 * 128 * 4;
    }

    bucket.vramBytes = bytes;
  }

  public getEstimatedVramBytes(): number {
    let total = 0;
    for (const b of this.buckets.values()) total += b.vramBytes;
    return total;
  }

  public getAssistFrameCanvas(
    assistId: AssistId,
    phase: AssistPhase,
    moveSlot: AssistMoveSlot,
    isInterrupted = false,
  ): HTMLCanvasElement | null {
    const bucket = this.buckets.get(assistId);
    if (!bucket || bucket.status !== 'ready') return null;
    const idx = resolveAssistCellIndex(phase, moveSlot, isInterrupted);
    return bucket.cells[idx]?.normal ?? bucket.cells[0]?.normal ?? null;
  }

  public getAssistFlashCanvas(
    assistId: AssistId,
    phase: AssistPhase,
    moveSlot: AssistMoveSlot,
    isInterrupted = false,
  ): HTMLCanvasElement | null {
    const bucket = this.buckets.get(assistId);
    if (!bucket || bucket.status !== 'ready') return null;
    const idx = resolveAssistCellIndex(phase, moveSlot, isInterrupted);
    const cell = bucket.cells[idx] ?? bucket.cells[0];
    if (!cell) return null;
    if (!cell.flash) {
      cell.flash = buildFlashCanvas(cell.normal);
      bucket.vramBytes += cell.flash.width * cell.flash.height * 4;
    }
    return cell.flash;
  }

  public getAssistPortraitCanvas(assistId: AssistId): HTMLCanvasElement | null {
    const bucket = this.buckets.get(assistId);
    if (!bucket || bucket.status !== 'ready') return null;
    return bucket.portrait;
  }
}

export const assistSpriteAtlas = new AssistSpriteAtlas();
