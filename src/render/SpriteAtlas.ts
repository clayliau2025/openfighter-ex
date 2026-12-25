/**
 * SpriteAtlas.ts
 * Bakes the sprite sheets declared in each pack's fighter.visuals.json: background removal for un-keyed sheets,
 * foot-origin normalization, P2 palette, hit-flash silhouettes, portraits and the super banner.
 */

import { getActivePerformanceConfig } from '../config/gameConfig';
import type { CharacterId, MoveId } from '../fight/types';
import { packRegistry } from '../packs/registry';
import type { FighterVisualManifest } from '../packs/manifestTypes';

export type FighterId = CharacterId;

export interface MovePreviewMeta {
  frameCount: number;
  durationMs?: number;
}

interface SheetSpec {
  id: string;
  url: string;
  cols: number;
  rows: number;
  rowBounds?: ReadonlyArray<readonly [number, number]>;
  optional?: boolean;
  preKeyed?: boolean;
}

interface CellRef {
  sheetId: string;
  index: number;
}

interface NormalizedFrame {
  normal: HTMLCanvasElement;
  alt: HTMLCanvasElement | null;
  flash: HTMLCanvasElement | null;
  fighterId: FighterId;
}

const FRAME_SIZE = 240;
const FOOT_ORIGIN_X = 120;
const FOOT_ORIGIN_Y = 218;
const DEFAULT_TARGET_HEIGHT = 172;
const MAX_FRAME_W = 240;
const MAX_FRAME_H = 224;

const STATE_ALIASES: Record<string, string> = {
  B1: 'IDLE',
  B2: 'WALK_FWD',
  B3: 'AIRBORNE',
  B4: 'HITSTUN',
  WALK: 'WALK_FWD',
  DASH: 'DASH_FWD',
  ROLL_FWD: 'CROUCH',
  ROLL_BACK: 'CROUCH',
  JUMP: 'AIRBORNE',
  FALL: 'AIRBORNE',
  GUARD: 'GUARD_STAND',
  GUARD_STUN: 'GUARD_STAND',
  HIT: 'HITSTUN',
  LAUNCHED: 'HITSTUN',
  KNOCKDOWN_FALL: 'KNOCKDOWN',
  KNOCKDOWN_LIE: 'KNOCKDOWN',
  KO_FALL: 'KNOCKDOWN',
  STUN: 'GUARD_CRUSH',
  THROW_TECH: 'TECH',
  WIN_POSE: 'WIN',
  INTRO_POSE: 'INTRO_POSE',
  COUNTER_STANCE: 'COUNTER_STANCE',
  COUNTER_STRIKE: 'COUNTER_STRIKE',
  THROW_STARTUP: 'M5',
  THROW_WHIFF: 'M5',
  THROW_EXEC: 'M5',
  ATTACK: 'M1',
  SPECIAL: 'M6',
  EX_SPECIAL: 'M6',
  LP: 'M1',
  MP: 'M2',
  HP: 'M2',
  LK: 'M3',
  MK: 'M4',
  HK: 'M4',
  '5LP': 'M1',
  '2LP': 'M1',
  JLP: 'M1',
  J_LP: 'M1',
  '5MP': 'M2',
  '2MP': 'M2',
  JMP: 'M2',
  J_MP: 'M2',
  '5HP': 'M2',
  '2HP': 'M2',
  JHP: 'M2',
  J_HP: 'M2',
  '5LK': 'M3',
  '2LK': 'M3',
  JLK: 'M3',
  J_LK: 'M3',
  '5MK': 'M4',
  '2MK': 'M4',
  JMK: 'M4',
  J_MK: 'M4',
  '5HK': 'M4',
  '2HK': 'M4',
  JHK: 'M4',
  J_HK: 'M4',
  CR_LP: 'M1',
  CR_HP: 'M2',
  CR_LK: 'M3',
  CR_HK: 'M4',
  J_P: 'M2',
  JP: 'M2',
  J_K: 'M4',
  JK: 'M4',
  THROW: 'M5',
  '6LP': '5LP',
  '6_LP': '5LP',
  '6MP': '5MP',
  '6_MP': '5MP',
  '6HP': '5HP',
  '6_HP': '5HP',
  '6LK': '5LK',
  '6_LK': '5LK',
  '6MK': '5MK',
  '6_MK': '5MK',
  '6HK': '5HK',
  '6_HK': '5HK',
  '4LP': '5LP',
  '4_LP': '5LP',
  '4MP': '5MP',
  '4_MP': '5MP',
  '4HP': '5HP',
  '4_HP': '5HP',
  '4LK': '5LK',
  '4_LK': '5LK',
  '4MK': '5MK',
  '4_MK': '5MK',
  '4HK': '5HK',
  '4_HK': '5HK',
  IDLE_BREATH: 'IDLE',
  HITSTUN_GUT: 'HITSTUN',
  GUARD_BRACE: 'GUARD_STAND',
  WHIFF_OVEREXTEND: '5HP',
  TC_FINISH: '5HP',
  M14P: 'M8',
  M14K: 'M13',
  SPECIAL_A: 'M6',
  SPECIAL_B: 'M7',
  SPECIAL_C: 'M8',
  SPECIAL_D: 'M9',
  SPECIAL_E: 'M13',
  M13: 'M13',
  SUPER: 'M10',
  SUPER_ART: 'M10',
  FINAL_SMASH: 'M10',
};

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

function loadImageOnce(url: string, timeoutMs = 15000): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;
    const timer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => {
            if (settled) return;
            settled = true;
            img.src = '';
            reject(new Error(`Timeout loading concept image: ${url}`));
          }, timeoutMs)
        : null;
    img.onload = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      reject(new Error(`Failed to load concept image: ${url}`));
    };
    img.src = url;
  });
}

async function loadImage(url: string, retries = 2): Promise<HTMLImageElement> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await loadImageOnce(url);
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
    }
  }
  throw lastErr;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const worker = async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx]);
    }
  };
  const workers: Promise<void>[] = [];
  const count = Math.min(limit, items.length);
  for (let i = 0; i < count; i++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

function normalizeStateKey(stateOrMove: string): string {
  const upper = stateOrMove.toUpperCase().replace(/\./g, '_');
  return STATE_ALIASES[upper] ?? upper;
}

/**
 * Removes #808080 neutral gray background via 4-edge BFS flood fill
 * followed by a 1px halo fringe cleanup, preserving all dark #1A1625 outlines
 * and interior colors.
 */
function removeGrayBackground(imgData: ImageData): void {
  const { width: w, height: h, data } = imgData;
  const total = w * h;

  // First scrub any 4px outer grid-line remnants (neutral dark/light grays along slice edge)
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

  // Sample outer corners inside rim to estimate exact neutral gray backdrop
  const sampleCoords = [
    [6, 6],
    [w - 7, 6],
    [6, h - 7],
    [w - 7, h - 7],
    [Math.floor(w / 2), 6],
  ];
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let samples = 0;
  for (const [sx, sy] of sampleCoords) {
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

  const isBgPixel = (pixelIndex: number, tol: number): boolean => {
    const i = pixelIndex * 4;
    if (data[i + 3] === 0) return true;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const sat = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
    if (sat > 26) return false;
    const avg = (r + g + b) / 3;
    if (avg < 72 || avg > 190) return false;
    const dist = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
    return dist <= tol;
  };

  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const enqueue = (p: number) => {
    if (visited[p]) return;
    if (!isBgPixel(p, 64)) return;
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

  // Interior enclosed gray pocket scan (arms-torso / leg gaps trapped inside dark outlines)
  const pocketVisited = new Uint8Array(total);
  const pocketQueue = new Int32Array(total);
  const maxPocketArea = Math.floor(total * 0.22);
  for (let start = 0; start < total; start++) {
    if (visited[start] || pocketVisited[start]) continue;
    const si = start * 4;
    if (data[si + 3] === 0) continue;
    const sr = data[si];
    const sg = data[si + 1];
    const sb = data[si + 2];
    const sSat = Math.max(Math.abs(sr - sg), Math.abs(sg - sb), Math.abs(sr - sb));
    const sAvg = (sr + sg + sb) / 3;
    const sDist = Math.abs(sr - bgR) + Math.abs(sg - bgG) + Math.abs(sb - bgB);
    if (sSat > 16 || sAvg < 88 || sAvg > 172 || sDist > 38) continue;

    let pHead = 0;
    let pTail = 0;
    let touchesBorder = false;
    let surroundedByDarkOrAlpha = true;
    pocketVisited[start] = 1;
    pocketQueue[pTail++] = start;

    while (pHead < pTail) {
      const p = pocketQueue[pHead++];
      const x = p % w;
      const y = (p - x) / w;
      if (x === 0 || x === w - 1 || y === 0 || y === h - 1) {
        touchesBorder = true;
      }
      const neighbors = [
        x > 0 ? p - 1 : -1,
        x < w - 1 ? p + 1 : -1,
        y > 0 ? p - w : -1,
        y < h - 1 ? p + w : -1,
      ];
      for (const np of neighbors) {
        if (np < 0 || pocketVisited[np]) continue;
        const ni = np * 4;
        if (data[ni + 3] === 0) continue;
        const nr = data[ni];
        const ng = data[ni + 1];
        const nb = data[ni + 2];
        const nSat = Math.max(Math.abs(nr - ng), Math.abs(ng - nb), Math.abs(nr - nb));
        const nAvg = (nr + ng + nb) / 3;
        const nDist = Math.abs(nr - bgR) + Math.abs(ng - bgG) + Math.abs(nb - bgB);
        if (nSat <= 18 && nAvg >= 82 && nAvg <= 178 && nDist <= 44) {
          pocketVisited[np] = 1;
          pocketQueue[pTail++] = np;
        } else if (nAvg > 98 && nSat <= 28) {
          // Bordered by bright neutral gray/white clothing rather than dark outline -> abort clearing
          surroundedByDarkOrAlpha = false;
        }
      }
    }

    if (!touchesBorder && surroundedByDarkOrAlpha && pTail >= 8 && pTail <= maxPocketArea) {
      for (let k = 0; k < pTail; k++) {
        data[pocketQueue[k] * 4 + 3] = 0;
      }
    }
  }

  // 2-pass 1px halo cleanup on neutral pixels touching cleared background
  for (let pass = 0; pass < 2; pass++) {
    const fringeClear: number[] = [];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x;
        const i = p * 4;
        if (data[i + 3] === 0) continue;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const avg = (r + g + b) / 3;
        const sat = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
        if (avg < 78 || sat > 28) continue;
        const touchesTransparent =
          data[(p - 1) * 4 + 3] === 0 ||
          data[(p + 1) * 4 + 3] === 0 ||
          data[(p - w) * 4 + 3] === 0 ||
          data[(p + w) * 4 + 3] === 0;
        if (touchesTransparent) {
          const dist = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
          if (dist <= 76) {
            fringeClear.push(p);
          }
        }
      }
    }
    for (const p of fringeClear) {
      data[p * 4 + 3] = 0;
    }
  }
}

/**
 * Smoothly feathers any sprite effects/auras that clip hard against a sprite-sheet cell boundary so no rectangular box cutoffs ever appear in combat.
 */
function featherClippedEdges(imgData: ImageData): void {
  const { width: w, height: h, data } = imgData;
  let topHits = 0;
  let botHits = 0;
  let leftHits = 0;
  let rightHits = 0;

  for (let x = 0; x < w; x++) {
    if (data[x * 4 + 3] > 24 || data[(w + x) * 4 + 3] > 24) topHits++;
    if (data[((h - 1) * w + x) * 4 + 3] > 24 || data[((h - 2) * w + x) * 4 + 3] > 24) botHits++;
  }
  for (let y = 0; y < h; y++) {
    if (data[(y * w) * 4 + 3] > 24 || data[(y * w + 1) * 4 + 3] > 24) leftHits++;
    if (data[(y * w + w - 1) * 4 + 3] > 24 || data[(y * w + w - 2) * 4 + 3] > 24) rightHits++;
  }

  const smoothstep = (t: number): number => {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
  };

  // Full-bleed energy burst (e.g. a super): dissolve outer edges elliptically
  if (topHits >= 12 && botHits >= 12 && leftHits >= 12 && rightHits >= 12) {
    const cx = w / 2;
    const cy = h / 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4 + 3;
        if (data[i] === 0) continue;
        const r = Math.hypot((x - cx) / (cx * 0.96), (y - cy) / (cy * 0.96));
        if (r > 0.58) {
          const factor = 1 - smoothstep((r - 0.58) / 0.40);
          data[i] = Math.round(data[i] * factor);
        }
      }
    }
    return;
  }

  const featherDepth = 20;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4 + 3;
      if (data[i] === 0) continue;
      let mult = 1;
      if (topHits >= 28 && y < featherDepth) mult = Math.min(mult, smoothstep(y / featherDepth));
      if (botHits >= 28 && h - 1 - y < featherDepth) {
        mult = Math.min(mult, smoothstep((h - 1 - y) / featherDepth));
      }
      if (leftHits >= 28 && x < featherDepth) mult = Math.min(mult, smoothstep(x / featherDepth));
      if (rightHits >= 28 && w - 1 - x < featherDepth) {
        mult = Math.min(mult, smoothstep((w - 1 - x) / featherDepth));
      }
      if (mult < 1) {
        data[i] = Math.round(data[i] * mult);
      }
    }
  }
}

/**
 * P2 palette: rotates the hue of saturated clothing colors by 150 degrees while leaving
 * skin tones, hair, outlines and greys untouched.
 */
function applyGenericAltColor(d: Uint8ClampedArray): void {
  const cos = Math.cos((150 * Math.PI) / 180);
  const sin = Math.sin((150 * Math.PI) / 180);
  const third = (1 - cos) / 3;
  const root = Math.sqrt(1 / 3) * sin;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max < 48 || max - min < max * 0.28) continue;
    const isSkin = r > 120 && r > g && g > b && r - b < 130 && g > r * 0.55;
    if (isSkin) continue;
    d[i] = r * (cos + third) + g * (third - root) + b * (third + root);
    d[i + 1] = r * (third + root) + g * (cos + third) + b * (third - root);
    d[i + 2] = r * (third - root) + g * (third + root) + b * (cos + third);
  }
}

function buildAltColorCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const dst = createCanvas(src.width, src.height);
  const sCtx = src.getContext('2d');
  const dCtx = dst.getContext('2d');
  if (!sCtx || !dCtx) return dst;

  const img = sCtx.getImageData(0, 0, src.width, src.height);
  const d = img.data;

  applyGenericAltColor(d);
  dCtx.putImageData(img, 0, 0);
  return dst;
}

/**
 * Generates pure #FFFFFF silhouette canvas for hitstop flash and invulnerability blink
 * using GPU-composited 'source-in' (zero synchronous getImageData readback stall).
 */
function buildFlashCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const dst = createCanvas(src.width, src.height);
  const dCtx = dst.getContext('2d');
  if (!dCtx) return dst;

  dCtx.imageSmoothingEnabled = false;
  dCtx.drawImage(src, 0, 0);
  dCtx.globalCompositeOperation = 'source-in';
  dCtx.fillStyle = '#FFFFFF';
  dCtx.fillRect(0, 0, src.width, src.height);
  dCtx.globalCompositeOperation = 'source-over';
  return dst;
}

/** Sheet ids are namespaced as `<fighterId>:<sheet>` by namespaceVisualSheets(). */
function getSheetOwner(sheetId: string): FighterId {
  const nsEnd = sheetId.indexOf(':');
  return nsEnd > 0 ? sheetId.slice(0, nsEnd) : sheetId;
}

interface RawSlicedCell {
  fighterForCell: FighterId;
  cropCanvas: HTMLCanvasElement | null;
  bw: number;
  bh: number;
  bottomCentroidX: number;
}

async function safeLoadOptionalImage(url: string): Promise<HTMLImageElement | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const ct = res.headers?.get('content-type') ?? '';
    if (ct && !ct.startsWith('image/')) return null;
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    try {
      return await loadImageOnce(objUrl);
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  } catch {
    return null;
  }
}

export class SpriteAtlas {
  private cells = new Map<string, NormalizedFrame[]>();
  private idlePreviewFrames = new Map<FighterId, NormalizedFrame>();
  private spritePortraits = new Map<string, HTMLCanvasElement>();
  private cardPortraits = new Map<FighterId, HTMLCanvasElement>();
  private superFlashBanners = new Map<FighterId, HTMLCanvasElement>();
  private bakedFighters = new Set<FighterId>();
  private residentOrder: FighterId[] = [];
  private readonly dynamicVisuals = new Map<FighterId, FighterVisualManifest>();
  private vramBytes = 0;
  private ready = false;
  private loadingPromise: Promise<void> | null = null;
  private bakeChain: Promise<void> = Promise.resolve();

  constructor() {
    packRegistry.onVisualsRegistered((manifest) => {
      this.registerFighterVisuals(manifest);
    });
    packRegistry.onVisualsUnregistered((id) => {
      this.unregisterFighterVisuals(id);
    });
  }

  public registerFighterVisuals(manifest: FighterVisualManifest): void {
    this.dynamicVisuals.set(manifest.id as FighterId, manifest);
  }

  public unregisterFighterVisuals(fighterId: FighterId): void {
    const manifest = this.dynamicVisuals.get(fighterId);
    if (manifest) {
      for (const s of manifest.sheets) {
        const list = this.cells.get(s.id);
        if (list) {
          for (const frame of list) {
            if (frame.normal) { frame.normal.width = 0; frame.normal.height = 0; }
            if (frame.alt) { frame.alt.width = 0; frame.alt.height = 0; }
            if (frame.flash) { frame.flash.width = 0; frame.flash.height = 0; }
          }
          this.cells.delete(s.id);
        }
      }
    }
    this.evictFighter(fighterId);
    this.dynamicVisuals.delete(fighterId);
    this.idlePreviewFrames.delete(fighterId);
    this.cardPortraits.delete(fighterId);
    this.spritePortraits.delete(`${fighterId}:0`);
    this.spritePortraits.delete(`${fighterId}:1`);
    const idx = this.residentOrder.indexOf(fighterId);
    if (idx >= 0) this.residentOrder.splice(idx, 1);
  }

  private getFrameMap(charId: CharacterId): Record<string, CellRef[]> | undefined {
    return this.dynamicVisuals.get(charId)?.frameMap;
  }

  /** Keeps a private copy of the idle pose so evicting the full sheets never blanks the select screens. */
  private storeIdlePreview(fighterId: FighterId, frame: NormalizedFrame): void {
    if (!frame.normal || frame.normal.width <= 0) return;
    const copy = createCanvas(frame.normal.width, frame.normal.height);
    copy.getContext('2d')?.drawImage(frame.normal, 0, 0);
    const preview: NormalizedFrame = { normal: copy, alt: null, flash: null, fighterId };
    this.idlePreviewFrames.set(fighterId, preview);
    const p1Bust = this.cropBustPortrait(copy, 128);
    const p2Bust = this.cropBustPortrait(this.getOrCreateAlt(preview), 128);
    const cardBust = this.cropBustPortrait(copy, 160);
    if (p1Bust) this.spritePortraits.set(`${fighterId}:0`, p1Bust);
    if (p2Bust) this.spritePortraits.set(`${fighterId}:1`, p2Bust);
    if (cardBust) this.cardPortraits.set(fighterId, cardBust);
  }

  /** Boot phase for pack fighters: slices only IDLE[0] so portraits exist before the first match. */
  private async loadDynamicIdlePreview(manifest: FighterVisualManifest): Promise<void> {
    const idleRef = manifest.frameMap.IDLE?.[0];
    const sheet = idleRef && manifest.sheets.find((s) => s.id === idleRef.sheetId);
    if (!idleRef || !sheet) return;
    try {
      const img = await loadImage(sheet.url, 2);
      const refIdx = sheet.standRefCell ?? 0;
      const sliced = this.sliceSheet(sheet, img, new Set([idleRef.index, refIdx]));
      const refBh = sliced[refIdx]?.bh ?? 0;
      const cell = sliced[idleRef.index];
      if (!cell || refBh <= 0) return;
      const scale = (manifest.targetHeight ?? DEFAULT_TARGET_HEIGHT) / refBh;
      const frame = this.normalizeCellToFrame(
        sheet.id,
        cell,
        new Map([[`${sheet.id}:${manifest.id}`, { scale, refBh }]])
      );
      this.storeIdlePreview(manifest.id as FighterId, frame);
      frame.normal.width = 0;
      frame.normal.height = 0;
      for (const c of sliced) {
        if (c.cropCanvas) c.cropCanvas.width = 0;
      }
    } catch (err) {
      console.warn(`[SpriteAtlas] 自訂角色 ${manifest.id} 待機圖載入失敗: ${sheet.url}`, err);
    }
  }

  private async bakeDynamicFighter(fighterId: FighterId, manifest: FighterVisualManifest): Promise<void> {
    const rawSheets = new Map<string, RawSlicedCell[]>();
    const targetH = manifest.targetHeight ?? DEFAULT_TARGET_HEIGHT;
    const sheetScaleMap = new Map<string, { scale: number; refBh: number }>();

    for (const ms of manifest.sheets) {
      const spec: SheetSpec = {
        id: ms.id,
        url: ms.url,
        cols: ms.cols,
        rows: ms.rows,
        rowBounds: ms.rowBounds,
        optional: ms.optional,
        preKeyed: ms.preKeyed,
      };
      let img: HTMLImageElement | null = null;
      try {
        img = ms.optional ? await safeLoadOptionalImage(ms.url) : await loadImage(ms.url, 2);
      } catch {
        img = null;
      }
      if (!img) continue;
      const sliced = this.sliceSheet(spec, img);
      rawSheets.set(ms.id, sliced);
      const refIdx = ms.standRefCell ?? 0;
      const refBh = sliced[refIdx]?.bh ?? 0;
      const shared = ms.scaleFrom ? sheetScaleMap.get(`${ms.scaleFrom}:${fighterId}`) : undefined;
      if (shared) sheetScaleMap.set(`${ms.id}:${fighterId}`, shared);
      else if (refBh > 0) sheetScaleMap.set(`${ms.id}:${fighterId}`, { scale: targetH / refBh, refBh });
      const frames = sliced.map((cell) => this.normalizeCellToFrame(ms.id, cell, sheetScaleMap));
      this.cells.set(ms.id, frames);
    }

    if (!this.idlePreviewFrames.has(fighterId)) {
      const idleRef = manifest.frameMap.IDLE?.[0];
      const bakedIdle = idleRef ? this.cells.get(idleRef.sheetId)?.[idleRef.index] : undefined;
      if (bakedIdle) this.storeIdlePreview(fighterId, bakedIdle);
    }

    for (const rawList of rawSheets.values()) {
      for (const cell of rawList) {
        if (cell.cropCanvas) {
          cell.cropCanvas.width = 0;
          cell.cropCanvas.height = 0;
          cell.cropCanvas = null;
        }
      }
    }
    rawSheets.clear();

    this.superFlashBanners.set(fighterId, this.buildSuperFlashBanner(fighterId, manifest));
    this.bakedFighters.add(fighterId);
  }

  public isReady(): boolean {
    return this.ready;
  }

  public getEstimatedVramBytes(): number {
    return this.vramBytes;
  }

  public hasFightersLoaded(fighters: readonly FighterId[]): boolean {
    if (!this.ready) return false;
    for (let i = 0; i < fighters.length; i++) {
      if (!this.bakedFighters.has(fighters[i])) return false;
    }
    return true;
  }

  private recomputeVramBytes(): void {
    let total = 0;
    const addNorm = (f: NormalizedFrame) => {
      if (f.normal && f.normal.width > 0) total += f.normal.width * f.normal.height * 4;
      if (f.alt && f.alt.width > 0) total += f.alt.width * f.alt.height * 4;
      if (f.flash && f.flash.width > 0) total += f.flash.width * f.flash.height * 4;
    };
    for (const f of this.idlePreviewFrames.values()) addNorm(f);
    for (const list of this.cells.values()) {
      for (let i = 0; i < list.length; i++) addNorm(list[i]);
    }
    for (const c of this.spritePortraits.values()) total += c.width * c.height * 4;
    for (const c of this.cardPortraits.values()) total += c.width * c.height * 4;
    for (const c of this.superFlashBanners.values()) total += c.width * c.height * 4;
    this.vramBytes = total;
  }

  public load(onProgress?: (loaded: number, total: number) => void): Promise<void> {
    if (this.ready) {
      onProgress?.(1, 1);
      return Promise.resolve();
    }
    if (this.loadingPromise) return this.loadingPromise;

    this.loadingPromise = this.loadInternal(onProgress).catch((err) => {
      console.warn('[SpriteAtlas] loadInternal failed, allowing retry:', err);
      this.loadingPromise = null;
      throw err;
    });
    return this.loadingPromise;
  }

  private sliceSheet(spec: SheetSpec, img: HTMLImageElement, onlyIndices?: ReadonlySet<number>): RawSlicedCell[] {
    const cellW = Math.floor(img.width / spec.cols);
    const cellH = Math.floor(img.height / spec.rows);
    const insetX = spec.preKeyed ? 0 : Math.max(10, Math.round(cellW * 0.036));
    const insetY = spec.preKeyed ? 0 : Math.max(10, Math.round(cellH * 0.036));
    const cropW = Math.max(8, cellW - insetX * 2);
    const defaultCropH = Math.max(8, cellH - insetY * 2);
    let maxCropH = defaultCropH;
    if (spec.rowBounds) {
      for (const [ry0, ry1] of spec.rowBounds) {
        maxCropH = Math.max(maxCropH, Math.max(8, ry1 - ry0 - 4));
      }
    }

    const tempCanvas = createCanvas(cropW, maxCropH);
    const tempCtx = tempCanvas.getContext('2d');
    const fighterForCell = getSheetOwner(spec.id);

    const rawList: RawSlicedCell[] = [];
    for (let r = 0; r < spec.rows; r++) {
      const rb = spec.rowBounds?.[r];
      const cellTop = rb ? rb[0] : r * cellH;
      const thisCellH = rb ? rb[1] - rb[0] : cellH;
      const rowInsetY = rb ? 2 : insetY;
      const rowCropH = Math.max(8, thisCellH - rowInsetY * 2);

      for (let c = 0; c < spec.cols; c++) {
        const flatIdx = r * spec.cols + c;

        if (!tempCtx || (onlyIndices && !onlyIndices.has(flatIdx))) {
          rawList.push({ fighterForCell, cropCanvas: null, bw: 0, bh: 0, bottomCentroidX: 0 });
          continue;
        }

        tempCtx.clearRect(0, 0, cropW, maxCropH);
        tempCtx.drawImage(
          img,
          c * cellW + insetX,
          cellTop + rowInsetY,
          cropW,
          rowCropH,
          0,
          0,
          cropW,
          rowCropH
        );

        const imgData = tempCtx.getImageData(0, 0, cropW, rowCropH);
        if (!spec.preKeyed) {
          removeGrayBackground(imgData);
          featherClippedEdges(imgData);
          tempCtx.putImageData(imgData, 0, 0);
        }

        let minX = cropW;
        let minY = rowCropH;
        let maxX = -1;
        let maxY = -1;
        const d = imgData.data;
        for (let y = 0; y < rowCropH; y++) {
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
              const a = d[(y * cropW + x) * 4 + 3];
              if (a >= 128) {
                sumFootX += x - minX;
                footWeight++;
              }
            }
          }
          const bottomCentroidX = footWeight > 0 ? sumFootX / footWeight : bw / 2;

          const tightCanvas = createCanvas(bw, bh);
          const tCtx = tightCanvas.getContext('2d');
          if (tCtx) {
            tCtx.imageSmoothingEnabled = false;
            tCtx.drawImage(tempCanvas, minX, minY, bw, bh, 0, 0, bw, bh);
          }
          rawList.push({ fighterForCell, cropCanvas: tightCanvas, bw, bh, bottomCentroidX });
        } else {
          rawList.push({ fighterForCell, cropCanvas: null, bw: 0, bh: 0, bottomCentroidX: 0 });
        }
      }
    }
    tempCanvas.width = 0;
    tempCanvas.height = 0;
    return rawList;
  }

  private normalizeCellToFrame(
    specId: string,
    cell: RawSlicedCell,
    sheetScaleMap: Map<string, { scale: number; refBh: number }>
  ): NormalizedFrame {
    const normal = createCanvas(FRAME_SIZE, FRAME_SIZE);
    const nCtx = normal.getContext('2d');
    if (nCtx && cell.cropCanvas && cell.bw > 0 && cell.bh > 0) {
      const sheetInfo = sheetScaleMap.get(`${specId}:${cell.fighterForCell}`);
      const baseScale = sheetInfo?.scale ?? DEFAULT_TARGET_HEIGHT / cell.bh;
      const scale = cell.bh * baseScale > MAX_FRAME_H ? Math.min(baseScale, MAX_FRAME_H / cell.bh) : baseScale;
      const drawW = Math.max(1, Math.round(cell.bw * scale));
      const drawH = Math.max(1, Math.round(cell.bh * scale));
      const rawDrawX = Math.round(FOOT_ORIGIN_X - drawW / 2);
      const drawX = drawW <= MAX_FRAME_W ? Math.max(0, Math.min(FRAME_SIZE - drawW, rawDrawX)) : rawDrawX;
      const drawY = Math.round(FOOT_ORIGIN_Y - drawH);

      nCtx.imageSmoothingEnabled = false;
      nCtx.drawImage(cell.cropCanvas, 0, 0, cell.bw, cell.bh, drawX, drawY, drawW, drawH);
    }
    return { normal, alt: null, flash: null, fighterId: cell.fighterForCell };
  }

  private async loadInternal(onProgress?: (loaded: number, total: number) => void): Promise<void> {
    const manifests = [...this.dynamicVisuals.values()];
    let done = 0;
    onProgress?.(0, Math.max(1, manifests.length));
    await mapWithConcurrency(manifests, 4, async (m) => {
      await this.loadDynamicIdlePreview(m);
      onProgress?.(++done, manifests.length);
    });

    this.recomputeVramBytes();
    this.ready = true;
  }

  private evictFighter(fighterId: FighterId): void {
    for (const [sheetId, list] of this.cells.entries()) {
      if (getSheetOwner(sheetId) !== fighterId) continue;
      for (const e of list) {
        for (const c of [e.normal, e.alt, e.flash]) {
          if (c) { c.width = 0; c.height = 0; }
        }
      }
      this.cells.delete(sheetId);
    }

    const banner = this.superFlashBanners.get(fighterId);
    if (banner) {
      banner.width = 0;
      banner.height = 0;
      this.superFlashBanners.delete(fighterId);
    }

    this.bakedFighters.delete(fighterId);
  }

  private async bakeSingleFighter(fighterId: FighterId): Promise<void> {
    if (this.bakedFighters.has(fighterId)) return;
    const manifest = this.dynamicVisuals.get(fighterId);
    if (manifest) await this.bakeDynamicFighter(fighterId, manifest);
  }

  /**
   * 僅載入並保留目前對戰雙方（LRU maxResident = 2），退出場次的角色與道具立即釋放 GPU 表面
   */
  public ensureFightersLoaded(fighters: readonly FighterId[]): Promise<void> {
    const task = this.bakeChain.then(async () => {
      await this.load();
      const uniqueTargets: FighterId[] = [];
      for (let i = 0; i < fighters.length; i++) {
        const fid = fighters[i];
        if (!uniqueTargets.includes(fid)) uniqueTargets.push(fid);
      }
      const cap = Math.max(getActivePerformanceConfig().maxResidentFighters, uniqueTargets.length);

      for (let i = 0; i < uniqueTargets.length; i++) {
        const fid = uniqueTargets[i];
        const idx = this.residentOrder.indexOf(fid);
        if (idx >= 0) this.residentOrder.splice(idx, 1);
        this.residentOrder.push(fid);
      }

      while (this.residentOrder.length > cap) {
        const oldest = this.residentOrder[0];
        if (uniqueTargets.includes(oldest)) break;
        this.residentOrder.shift();
        this.evictFighter(oldest);
      }

      for (let i = 0; i < uniqueTargets.length; i++) {
        await this.bakeSingleFighter(uniqueTargets[i]);
      }

      // Evict any remaining non-target fighters beyond cap
      for (let i = this.residentOrder.length - 1; i >= 0; i--) {
        if (this.residentOrder.length <= cap) break;
        const fid = this.residentOrder[i];
        if (!uniqueTargets.includes(fid)) {
          this.residentOrder.splice(i, 1);
          this.evictFighter(fid);
        }
      }

      this.recomputeVramBytes();
    });
    this.bakeChain = task.catch(() => undefined);
    return task;
  }

  private cropBustPortrait(frameCanvas: HTMLCanvasElement, outSize = 128): HTMLCanvasElement | null {
    const w = frameCanvas.width;
    const h = frameCanvas.height;
    if (w <= 0 || h <= 0) return null;
    const srcCtx = frameCanvas.getContext('2d');
    if (!srcCtx) return null;

    let data: Uint8ClampedArray;
    try {
      data = srcCtx.getImageData(0, 0, w, h).data;
    } catch {
      return null;
    }
    let topY = h;
    let botY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 20) {
          if (y < topY) topY = y;
          if (y > botY) botY = y;
        }
      }
    }

    // Never poison spritePortraits with an empty/transparent canvas
    if (botY <= topY) {
      return null;
    }

    const out = createCanvas(outSize, outSize);
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = false;

    const bodyH = botY - topY + 1;
    const upperEnd = topY + Math.max(12, Math.round(bodyH * 0.44));
    let sumX = 0;
    let count = 0;
    for (let y = topY; y <= Math.min(h - 1, upperEnd); y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 20) {
          sumX += x;
          count++;
        }
      }
    }
    const cx = count > 0 ? sumX / count : w / 2;
    const box = Math.max(48, Math.round(bodyH * 0.48));
    const sx = Math.max(0, Math.min(w - box, Math.round(cx - box / 2)));
    const sy = Math.max(0, Math.min(h - box, topY - Math.round(bodyH * 0.04)));

    ctx.drawImage(frameCanvas, sx, sy, box, box, 0, 0, outSize, outSize);
    return out;
  }

  /** Pixel speed lines in the fighter's own colours. */
  private drawPackBannerBackdrop(ctx: CanvasRenderingContext2D, bg1: string, bg2: string, accent: string): void {
    for (let y = 0; y < 128; y += 8) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = bg2;
      ctx.fillRect(0, y, 640, 8);
      ctx.globalAlpha = 1 - Math.abs(y - 60) / 68;
      ctx.fillStyle = bg1;
      ctx.fillRect(0, y, 640, 8);
    }
    let seed = 41;
    const next = (n: number): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed >> 8) % n;
    };
    for (let i = 0; i < 54; i++) {
      const y = next(32) * 4;
      const len = 60 + next(260);
      const bright = i % 6 === 0;
      ctx.globalAlpha = bright ? 0.85 : 0.18 + next(30) / 100;
      ctx.fillStyle = bright ? '#FFFFFF' : accent;
      ctx.fillRect(next(640) - 40, y, len, bright ? 2 : 4);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, 640, 4);
    ctx.fillRect(0, 124, 640, 4);
  }

  private buildSuperFlashBanner(fighterId: FighterId, manifest: FighterVisualManifest): HTMLCanvasElement {
    const banner = createCanvas(640, 128);
    const ctx = banner.getContext('2d');
    if (!ctx) return banner;
    ctx.imageSmoothingEnabled = false;

    const theme = packRegistry.getFighterTheme(fighterId);
    const accentColor = theme?.accent ?? '#38BDF8';
    this.drawPackBannerBackdrop(ctx, theme?.bg1 ?? '#1e3a5f', theme?.bg2 ?? '#0b1020', accentColor);

    ctx.save();
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = accentColor;
    ctx.globalAlpha = 0.22;
    ctx.fillRect(0, 0, 640, 128);
    ctx.restore();

    const poseRef = manifest.frameMap.M10?.[0] ?? manifest.frameMap.IDLE?.[0];
    const pose = poseRef && this.cells.get(poseRef.sheetId)?.[poseRef.index]?.normal;
    if (pose) {
      ctx.save();
      ctx.shadowColor = accentColor;
      ctx.shadowBlur = 8;
      ctx.drawImage(pose, 24, 14, 192, 192, 64, -8, 160, 160);
      ctx.restore();
    }

    return banner;
  }

  private resolveNormalizedFrame(
    fighterId: FighterId,
    stateOrMove: string,
    frameIdx: number,
    totalFrames: number,
    animPhase?: 'flash' | 'startup' | 'active' | 'recovery'
  ): NormalizedFrame | null {
    if (!this.ready) return null;
    if (!this.bakedFighters.has(fighterId)) {
      void this.ensureFightersLoaded([fighterId]);
      return this.idlePreviewFrames.get(fighterId) ?? null;
    }

    const upper = stateOrMove.toUpperCase().replace(/\./g, '_');
    const map = this.getFrameMap(fighterId);
    if (!map) return null;
    // Prefer exact per-move frames (e.g., 5LP/5MK/2HK/JHK) before alias fallback
    const key = map[upper] ? upper : normalizeStateKey(stateOrMove);
    const seq = map[key] ?? map.IDLE;
    if (!seq || seq.length === 0) return null;

    const safeTotal = Math.max(1, totalFrames);
    const clampedIdx = Math.max(0, frameIdx);
    let seqIdx = 0;

    if (seq.length === 1) {
      seqIdx = 0;
    } else if (animPhase) {
      if (animPhase === 'flash') {
        seqIdx = 0;
      } else if (animPhase === 'startup') {
        seqIdx = seq.length <= 5 ? 0 : Math.min(1, Math.floor((clampedIdx / safeTotal) * seq.length));
      } else if (animPhase === 'active') {
        const activeStart = seq.length >= 6 ? 2 : 1;
        const activeEnd = Math.max(activeStart, seq.length - 2);
        if (activeEnd <= activeStart) {
          seqIdx = activeStart;
        } else {
          const span = activeEnd - activeStart + 1;
          const frac = Math.min(0.999, Math.max(0, (clampedIdx / safeTotal - 0.12) / 0.52));
          seqIdx = Math.min(activeEnd, activeStart + Math.floor(frac * span));
        }
      } else {
        // recovery
        if (seq.length <= 5) {
          seqIdx = seq.length - 1;
        } else {
          const recStart = Math.max(1, seq.length - 2);
          seqIdx = Math.min(seq.length - 1, Math.max(recStart, Math.floor((clampedIdx / safeTotal) * seq.length)));
        }
      }
    } else {
      seqIdx = Math.min(seq.length - 1, Math.floor((clampedIdx / safeTotal) * seq.length));
    }

    const ref = seq[seqIdx];
    return this.cells.get(ref.sheetId)?.[ref.index] ?? this.idlePreviewFrames.get(fighterId) ?? null;
  }

  /** Standing height in frame pixels. */
  public getStandHeight(fighterId: FighterId): number {
    return this.dynamicVisuals.get(fighterId)?.targetHeight ?? 170;
  }

  /** True when the fighter's own art defines this exact frame list (no alias or idle fallback). */
  public hasFrames(fighterId: FighterId, key: string): boolean {
    return this.bakedFighters.has(fighterId) && (this.getFrameMap(fighterId)?.[key]?.length ?? 0) > 0;
  }

  private getOrCreateAlt(entry: NormalizedFrame): HTMLCanvasElement {
    if (!entry.alt) {
      entry.alt = buildAltColorCanvas(entry.normal);
      if (entry.alt.width > 0) this.vramBytes += entry.alt.width * entry.alt.height * 4;
    }
    return entry.alt;
  }

  private getOrCreateFlash(entry: NormalizedFrame): HTMLCanvasElement {
    if (!entry.flash) {
      entry.flash = buildFlashCanvas(entry.normal);
      if (entry.flash.width > 0) this.vramBytes += entry.flash.width * entry.flash.height * 4;
    }
    return entry.flash;
  }

  /**
   * Returns a 240x240 HD offscreen canvas anchored at foot origin (120, 218).
   */
  public getFrameCanvas(
    fighterId: FighterId,
    stateOrMove: string,
    frameIdx: number,
    totalFrames: number,
    useAltColor = false,
    animPhase?: 'flash' | 'startup' | 'active' | 'recovery'
  ): HTMLCanvasElement | null {
    const entry = this.resolveNormalizedFrame(fighterId, stateOrMove, frameIdx, totalFrames, animPhase);
    if (!entry) return null;
    return useAltColor ? this.getOrCreateAlt(entry) : entry.normal;
  }

  /**
   * Returns a pure #FFFFFF 240x240 silhouette canvas matching the requested frame.
   */
  public getFlashCanvas(
    fighterId: FighterId,
    stateOrMove: string,
    frameIdx: number,
    totalFrames: number,
    animPhase?: 'flash' | 'startup' | 'active' | 'recovery'
  ): HTMLCanvasElement | null {
    const entry = this.resolveNormalizedFrame(fighterId, stateOrMove, frameIdx, totalFrames, animPhase);
    return entry ? this.getOrCreateFlash(entry) : null;
  }

  /**
   * Returns a 128x128 transparent bust portrait (supports P1 & P2 alt color).
   */
  public getPortraitCanvas(fighterId: FighterId, useAltColor = false): HTMLCanvasElement | null {
    return this.spritePortraits.get(`${fighterId}:${useAltColor ? 1 : 0}`) ?? null;
  }

  /**
   * Returns a 160x160 crisp bust portrait cropped cleanly from normalized IDLE[0].
   */
  public getCardPortraitCanvas(fighterId: FighterId): HTMLCanvasElement | null {
    return this.cardPortraits.get(fighterId) ?? null;
  }

  /**
   * Returns the normalized 240x240 HD full-body IDLE sprite for select & result screens.
   */
  public getFullBodyPreviewCanvas(fighterId: FighterId, useAltColor = false): HTMLCanvasElement | null {
    if (!this.ready) return null;
    const cell = this.idlePreviewFrames.get(fighterId);
    if (!cell) return null;
    return useAltColor ? this.getOrCreateAlt(cell) : cell.normal;
  }

  /**
   * Returns a 640x128 Super Flash cut-in banner composited from the fighter's theme colours and super pose.
   */
  public getSuperFlashBannerCanvas(fighterId: FighterId): HTMLCanvasElement | null {
    return this.superFlashBanners.get(fighterId) ?? null;
  }

  /**
   * Returns metadata (frame count & suggested loop duration in ms) for a fighter's move preview.
   * Read-only and zero-allocation. Returns null while atlas is still loading.
   */
  public getMovePreviewMeta(charId: CharacterId, moveId: MoveId): MovePreviewMeta | null {
    if (!this.ready) return null;
    const upper = String(moveId).toUpperCase().replace(/\./g, '_');
    const map = this.getFrameMap(charId);
    if (!map) return null;
    const key = map[upper] ? upper : normalizeStateKey(upper);
    const seq = map[key] ?? map.IDLE;
    if (!seq || seq.length === 0) return null;

    return {
      frameCount: seq.length,
      durationMs: Math.max(480, Math.min(2200, seq.length * 125)),
    };
  }

  /**
   * Renders a single grounded, transparent-background frame of any fighter move onto `ctx`.
   * Intended for the Move List animation showcase modal — strictly read-only, zero-allocation,
   * and matches live battle P1/P2 alt-color remapping.
   */
  public drawMovePreviewFrame(
    ctx: CanvasRenderingContext2D,
    charId: CharacterId,
    moveId: MoveId,
    normalizedProgress: number,
    opts?: {
      altColor?: boolean;
      width?: number;
      height?: number;
      phaseLabel?: string;
      facing?: 1 | -1;
      isTcFinish?: boolean;
      accentColor?: string;
    }
  ): void {
    if (!this.ready) return;
    if (!this.bakedFighters.has(charId)) {
      void this.ensureFightersLoaded([charId]);
    }
    const w = opts?.width ?? ctx.canvas.width;
    const h = opts?.height ?? ctx.canvas.height;
    if (w <= 0 || h <= 0) return;

    const alt = Boolean(opts?.altColor);
    const facing: 1 | -1 = opts?.facing === -1 ? -1 : 1;
    const p = normalizedProgress <= 0 ? 0 : normalizedProgress >= 1 ? 0.9999 : normalizedProgress;

    const upper = String(moveId).toUpperCase().replace(/\./g, '_');
    const map = this.getFrameMap(charId);
    if (!map) return;
    const key = map[upper] ? upper : normalizeStateKey(upper);
    const seq = map[key] ?? map.IDLE;
    if (!seq || seq.length === 0) return;

    const groundY = Math.round(h * 0.88);
    const centerX = Math.round(w * 0.5);

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(centerX, groundY);
    if (facing === -1) {
      ctx.scale(-1, 1);
    }

    // Main normalized 240x240 fighter frame anchored at foot origin (120, 218)
    const seqIdx = Math.min(seq.length - 1, Math.max(0, Math.floor(p * seq.length)));
    const ref = seq[seqIdx];
    const entry = this.cells.get(ref.sheetId)?.[ref.index] ?? this.idlePreviewFrames.get(charId);
    const prevRef = seqIdx > 0 ? seq[seqIdx - 1] : ref;
    const prevEntry = this.cells.get(prevRef.sheetId)?.[prevRef.index] ?? entry;

    if (entry) {
      const img = alt ? this.getOrCreateAlt(entry) : entry.normal;
      const s = Math.min((w * 0.94) / 240, (h * 1.02) / 240);
      const dw = Math.round(240 * s);
      const dh = Math.round(240 * s);
      const footOffsetY = Math.round(218 * s);

      let motionX = 0;
      let motionY = 0;
      let scaleX = 1;
      let scaleY = 1;
      let ghostDx = 0;
      let ghostAlpha = 0;
      let chargeAuraAlpha = 0;
      let cancelGlowAlpha = 0;

      if (key !== 'M10') {
        const isChargeMove = upper === 'M14P' || upper === 'M14K';
        const isFwdCmd =
          upper === '6LP' ||
          upper === '6MP' ||
          upper === '6HP' ||
          upper === '6LK' ||
          upper === '6MK' ||
          upper === '6HK';
        const isBackCmd =
          upper === '4LP' ||
          upper === '4MP' ||
          upper === '4HP' ||
          upper === '4LK' ||
          upper === '4MK' ||
          upper === '4HK';
        const isTcFin = Boolean(opts?.isTcFinish);

        if (p < 0.28) {
          // Startup: Cubic-In anticipation coil
          const u = p / 0.28;
          const easeIn = u * u * u;
          scaleX = 1 - 0.04 * easeIn;
          scaleY = 1 + 0.04 * easeIn;
          if (isChargeMove) {
            motionX = -16 * easeIn;
            chargeAuraAlpha = 0.25 + 0.55 * easeIn;
          } else if (isBackCmd) {
            motionX = -14 * easeIn;
          } else if (isFwdCmd || isTcFin) {
            motionX = -6 * easeIn;
          }
        } else if (p <= 0.78) {
          // Active: Quart-Out burst
          const u = (p - 0.28) / 0.5;
          const inv = 1 - u;
          const easeOut = 1 - inv * inv * inv * inv;
          scaleX = 1 + 0.06 * (1 - u * 0.45);
          scaleY = 1 - 0.05 * (1 - u * 0.45);
          if (isChargeMove) {
            motionX = -16 + 54 * easeOut; // ends at +38px
            ghostDx = -18;
            ghostAlpha = 0.34 * (1 - u * 0.5);
          } else if (isTcFin) {
            motionX = -6 + 34 * easeOut; // ends at +28px
            ghostDx = -14;
            ghostAlpha = 0.32 * (1 - u * 0.5);
            cancelGlowAlpha = 0.55 * (1 - u);
          } else if (isFwdCmd) {
            motionX = -6 + 30 * easeOut; // ends at +24px
            if (upper === '6MK' || upper === '6HP') {
              motionY = -10 * Math.sin(u * Math.PI);
            }
            ghostDx = -12;
            ghostAlpha = 0.26 * (1 - u * 0.5);
          } else if (isBackCmd) {
            motionX = -14 + 24 * easeOut; // snaps to +10px
            ghostDx = -10;
            ghostAlpha = 0.2 * (1 - u * 0.5);
          }
        } else {
          // Recovery: easeOutCubic settle smoothly back to origin
          const u = (p - 0.78) / 0.22;
          const inv = 1 - u;
          const remain = inv * inv * inv;
          scaleX = 1 + 0.03 * remain;
          scaleY = 1 - 0.025 * remain;
          if (isChargeMove) motionX = 38 * remain;
          else if (isTcFin) motionX = 28 * remain;
          else if (isFwdCmd) motionX = 24 * remain;
          else if (isBackCmd) motionX = 10 * remain;
        }
      }

      const offsetX =
        Math.round(motionX);
      const offsetY = Math.round(motionY);

      // Subtle warm-gold charge aura ring at feet during [4]6 startup
      if (chargeAuraAlpha > 0.01) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = opts?.accentColor ?? '#facc15';
        ctx.globalAlpha = chargeAuraAlpha;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.ellipse(offsetX, 0, 38 + chargeAuraAlpha * 18, 9 + chargeAuraAlpha * 4, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Brief cyan-white cancel glow on Target Combo finisher active burst
      if (cancelGlowAlpha > 0.01) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = '#67e8f9';
        ctx.globalAlpha = cancelGlowAlpha;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.ellipse(offsetX, -Math.round(h * 0.34), 46 + (1 - cancelGlowAlpha) * 28, 34 + (1 - cancelGlowAlpha) * 20, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 1-tick translucent afterimage ghost behind lunges/charges/TC finishers
      if (ghostAlpha > 0.01 && prevEntry) {
        const ghostImg = alt ? this.getOrCreateAlt(prevEntry) : prevEntry.normal;
        ctx.save();
        ctx.globalAlpha = ghostAlpha;
        ctx.translate(offsetX + ghostDx, offsetY);
        ctx.scale(scaleX * 0.98, scaleY);
        ctx.drawImage(ghostImg, 0, 0, 240, 240, -Math.round(dw * 0.5), -footOffsetY, dw, dh);
        ctx.restore();
      }

      ctx.save();
      ctx.translate(offsetX, offsetY);
      ctx.scale(scaleX, scaleY);
      ctx.drawImage(img, 0, 0, 240, 240, -Math.round(dw * 0.5), -footOffsetY, dw, dh);
      ctx.restore();
    }

    ctx.restore();
  }
}

export const spriteAtlas = new SpriteAtlas();
