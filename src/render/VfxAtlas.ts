/**
 * VfxAtlas.ts
 * Flipbook effect sheets declared by packs (`vfxSheets` / `vfxClips` in fighter.visuals.json).
 * Cells are baked once per match; getFrame() is a plain array lookup, and everything degrades to null without a DOM.
 */

import { getActivePerformanceConfig } from '../config/gameConfig';
import type { AssistId, CharacterId } from '../fight/types';
import { getMoveSpec } from '../fight/frameData';
import { packRegistry } from '../packs/registry';
import type { FighterVisualManifest } from '../packs/manifestTypes';
import { getThrowStyle, throwFxOf } from './throwStyles';

export type VfxClipId = string;

interface VfxSheetDef {
  id: string;
  url: string;
  cols: number;
  rows: number;
  outSize?: number;
  owners?: readonly CharacterId[];
}

interface VfxClipDef {
  sheetId: string;
  cells: readonly number[];
}

const VFX_CELL_OUT_SIZE = 128;

/** Sheets of the throw library, drawn by scripts/forge/draw-throw-fx.py. Loaded only for fighters whose style uses them. */
const THROW_FX_SHEETS = [
  { fx: 'bubble', clipId: 'throw_bubble', url: new URL('./throwFx/bubble.png', import.meta.url).href },
  { fx: 'fireWheel', clipId: 'throw_fire_wheel', url: new URL('./throwFx/fire-wheel.png', import.meta.url).href },
  { fx: 'rope', clipId: 'throw_rope', url: new URL('./throwFx/rope.png', import.meta.url).href },
] as const;
const throwFxOwner = (fx: string): string => `throw:${fx}`;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load VFX sheet: ${url}`));
    img.src = url;
  });
}

export class VfxAtlas {
  private readonly frames = new Map<VfxClipId, HTMLCanvasElement[]>();
  private readonly loadedSheetIds = new Set<string>();
  private readonly inFlightSheets = new Map<string, Promise<void>>();
  private readonly dynamicSheets = new Map<string, VfxSheetDef[]>();
  private readonly assistSheets = new Map<AssistId, VfxSheetDef>();
  private readonly dynamicClips = new Map<string, VfxClipDef>();
  private isReady = false;
  private vramBytes = 0;

  constructor() {
    for (const { fx, clipId, url } of THROW_FX_SHEETS) {
      this.registerFighterVfx(throwFxOwner(fx), [{ id: throwFxOwner(fx), url, cols: 4, rows: 2 }], [
        { clipId, sheetId: throwFxOwner(fx), cells: [0, 1, 2, 3, 4, 5, 6, 7] },
      ]);
    }
    packRegistry.onVisualsRegistered((manifest: FighterVisualManifest) => {
      if (manifest.vfxSheets) {
        this.registerFighterVfx(
          manifest.id as CharacterId,
          manifest.vfxSheets?.map((s) => ({ ...s, owners: [manifest.id as CharacterId] })) ?? [],
          manifest.vfxClips ?? []
        );
      }
    });
    packRegistry.onVisualsUnregistered((id: CharacterId) => {
      this.unregisterFighterVfx(id);
    });
    packRegistry.onAssistVisualsRegistered((id, manifest) => {
      const url = manifest.visuals?.vfxUrl;
      if (!url) return;
      const sheetId = `assist:${id}`;
      this.assistSheets.set(id, { id: sheetId, url, cols: 4, rows: 2 });
      this.dynamicClips.set(`${id}_shot`, { sheetId, cells: [0, 1, 2, 3, 4, 5, 6, 7] });
    });
    packRegistry.onAssistVisualsUnregistered((id) => {
      const sheet = this.assistSheets.get(id);
      if (!sheet) return;
      this.unloadSheet(sheet.id);
      this.dynamicClips.delete(`${id}_shot`);
      this.assistSheets.delete(id);
    });
  }

  /** Loads the shots of the partners in this match and frees the others. */
  public async ensureAssistsLoaded(assists: ReadonlyArray<AssistId | null | undefined>): Promise<void> {
    if (typeof document === 'undefined' || typeof Image === 'undefined') return;
    const tasks: Promise<void>[] = [];
    for (const [id, sheet] of this.assistSheets) {
      if (assists.includes(id)) tasks.push(this.ensureSheetLoaded(sheet));
      else this.unloadSheet(sheet.id);
    }
    this.recomputeVramBytes();
    await Promise.all(tasks);
  }

  public registerFighterVfx(
    ownerId: CharacterId,
    sheets: readonly VfxSheetDef[],
    clips: ReadonlyArray<{ clipId: string; sheetId: string; cells: number[] }>
  ): void {
    this.dynamicSheets.set(ownerId, [...sheets]);
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      this.dynamicClips.set(c.clipId, { sheetId: c.sheetId, cells: [...c.cells] });
    }
  }

  public unregisterFighterVfx(ownerId: CharacterId): void {
    const sheets = this.dynamicSheets.get(ownerId);
    if (sheets) {
      for (const s of sheets) this.unloadSheet(s.id);
      this.dynamicSheets.delete(ownerId);
    }
    for (const [clipId, def] of Array.from(this.dynamicClips.entries())) {
      if (sheets?.some((s) => s.id === def.sheetId)) {
        this.frames.delete(clipId);
        this.dynamicClips.delete(clipId);
      }
    }
  }

  public get ready(): boolean {
    return this.isReady;
  }

  public getEstimatedVramBytes(): number {
    return this.vramBytes;
  }

  private recomputeVramBytes(): void {
    let total = 0;
    for (const list of this.frames.values()) {
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        total += c.width * c.height * 4;
      }
    }
    this.vramBytes = total;
  }

  private bakeSheet(def: VfxSheetDef, img: HTMLImageElement): void {
    const cellW = img.naturalWidth / def.cols;
    const cellH = img.naturalHeight / def.rows;
    const perfCfg = getActivePerformanceConfig();
    const baseOutSize = def.outSize ?? VFX_CELL_OUT_SIZE;
    const outSize =
      perfCfg.preset === 'console_mobile'
        ? baseOutSize
        : Math.max(baseOutSize, perfCfg.vfxOutSize);
    for (const [clipId, clipDef] of this.dynamicClips.entries()) {
      if (clipDef.sheetId !== def.id) continue;
      const list: HTMLCanvasElement[] = [];
      for (let j = 0; j < clipDef.cells.length; j++) {
        const cellIdx = clipDef.cells[j];
        const col = cellIdx % def.cols;
        const row = Math.floor(cellIdx / def.cols);
        const canvas = document.createElement('canvas');
        canvas.width = outSize;
        canvas.height = outSize;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(img, col * cellW, row * cellH, cellW, cellH, 0, 0, outSize, outSize);
        }
        list.push(canvas);
      }
      this.frames.set(clipId, list);
    }
    this.loadedSheetIds.add(def.id);
    this.recomputeVramBytes();
    this.isReady = this.frames.size > 0;
  }

  private unloadSheet(sheetId: string): void {
    if (!this.loadedSheetIds.has(sheetId)) return;
    for (const [clipId, clipDef] of this.dynamicClips.entries()) {
      if (clipDef.sheetId !== sheetId) continue;
      for (const c of this.frames.get(clipId) ?? []) {
        c.width = 0;
        c.height = 0;
      }
      this.frames.delete(clipId);
    }
    this.loadedSheetIds.delete(sheetId);
  }

  private ensureSheetLoaded(def: VfxSheetDef): Promise<void> {
    if (this.loadedSheetIds.has(def.id)) return Promise.resolve();
    const pending = this.inFlightSheets.get(def.id);
    if (pending) return pending;

    const p = loadImage(def.url)
      .then((img) => {
        this.bakeSheet(def, img);
      })
      .catch((err) => {
        console.warn(`[VfxAtlas] 跳過無法載入之圖集: ${def.url}`, err);
      })
      .finally(() => {
        this.inFlightSheets.delete(def.id);
      });
    this.inFlightSheets.set(def.id, p);
    return p;
  }

  /**
   * 僅載入並保留指定對戰角色所需之專屬 VFX 圖集，釋放非上場角色表以嚴控 VRAM
   */
  public async ensureFightersLoaded(fighters: readonly CharacterId[]): Promise<void> {
    if (typeof document === 'undefined' || typeof Image === 'undefined') return;

    const owners = new Set<string>(fighters);
    for (const id of fighters) {
      for (const move of ['M5', 'M11'] as const) {
        for (const fx of throwFxOf(getThrowStyle(getMoveSpec(id, move)?.throwStyle, move))) owners.add(throwFxOwner(fx));
      }
    }
    const tasks: Promise<void>[] = [];
    for (const [ownerId, dynSheets] of this.dynamicSheets.entries()) {
      const needed = owners.has(ownerId);
      for (let i = 0; i < dynSheets.length; i++) {
        if (needed) tasks.push(this.ensureSheetLoaded(dynSheets[i]));
        else this.unloadSheet(dynSheets[i].id);
      }
    }
    this.recomputeVramBytes();
    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }

  /** 純陣列索引查表，零記憶體配置 */
  public getFrame(clip: VfxClipId, frameIdx: number): HTMLCanvasElement | null {
    const list = this.frames.get(clip);
    if (!list || list.length === 0) return null;
    const len = list.length;
    const idx = ((Math.floor(frameIdx) % len) + len) % len;
    return list[idx];
  }

  public getFrameCount(clip: VfxClipId): number {
    const list = this.frames.get(clip);
    return list ? list.length : 0;
  }
}

export const vfxAtlas = new VfxAtlas();
