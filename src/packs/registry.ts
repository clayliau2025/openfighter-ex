import { GAME_CONFIG } from '../config/gameConfig';
import {
  registerDynamicAssistData,
  unregisterDynamicAssistData,
} from '../fight/assistData';
import {
  registerDynamicCharacterData,
  unregisterDynamicCharacterData,
} from '../fight/frameData';
import type {
  AssistId,
  AssistSpec,
  CharacterId,
  CharacterSpec,
  MoveId,
  StageId,
} from '../fight/types';
import { buildAutoAssistUiMeta, compileFighterManifest } from './compiler';
import type {
  AssistManifest,
  FighterBehaviorHook,
  FighterManifest,
  FighterSuperSpec,
  FighterVisualManifest,
  MoveDslSpec,
  StageManifest,
} from './manifestTypes';
import {
  namespaceVisualSheets,
  resolveAssistAssets,
  resolveFighterAudioAssets,
  resolveFighterVisualAssets,
  resolveStageAssets,
} from './resolvePackAssets';
import { neutralizeMarkup } from './safeText';
import { applyMoveOverrides, readMoveOverrides } from '../features/move-overrides/moveOverrides';

export interface FighterThemeTokens {
  accent: string;
  bg1: string;
  bg2: string;
  glow: string;
}

export interface FighterAudioProfile {
  stingerSfx: string;
  voiceUrl?: string;
  superVoiceUrl?: string;
}

export interface FighterAiPolicy {
  archetype?: 'rushdown' | 'zoner' | 'grappler' | 'balanced' | 'trickster';
  projMove?: MoveId;
  aaMove?: MoveId;
  cmdThrowMove?: MoveId;
  midRangeMoves?: MoveId[];
  hasCounterStance?: boolean;
  preferredMinRange?: number;
  preferredMaxRange?: number;
}

export interface FighterUiMeta {
  code: string;
  enName: string;
  zhName: string;
  themeClass: string;
  role: string;
  hpBar: number;
  spdBar: number;
  atkBar: number;
  techBar: number;
  color: string;
  highlights: string[];
  skills: Array<{ icon: string; name: string }>;
}

export interface StageSelectInfo {
  name: string;
  badge: string;
  desc: string;
}

export interface AssistUiMeta {
  enName: string;
  shortName: string;
  emblem: string;
  color: string;
  bg1: string;
  bg2: string;
  tierLabel: string;
  roleBadge: string;
  slotRoles: [string, string, string];
  portraitUrl: string;
}

export interface RegisteredFighterEntry {
  id: CharacterId;
  packId: string;
  spec?: CharacterSpec;
  theme?: FighterThemeTokens;
  audio?: FighterAudioProfile;
  aiPolicy?: FighterAiPolicy;
  uiMeta?: FighterUiMeta;
  winQuotes?: Partial<Record<CharacterId | 'default', string>>;
  vsTaunt?: string;
  isBoss?: boolean;
  moveDsls?: Partial<Record<MoveId, MoveDslSpec>>;
  superSpec?: FighterSuperSpec;
  behavior?: FighterBehaviorHook;
  visuals?: FighterVisualManifest;
}

export interface RegisteredStageEntry {
  id: StageId;
  packId: string;
  selectInfo?: StageSelectInfo;
  thumbUrl?: string;
  manifest?: StageManifest;
}

export interface RegisteredAssistEntry {
  id: AssistId;
  packId: string;
  spec?: AssistSpec;
  uiMeta?: AssistUiMeta;
  manifest?: AssistManifest;
}

const THEME_STYLE_ID = 'ofex-fighter-themes';

function isFighterManifest(data: unknown): data is FighterManifest {
  if (!data || typeof data !== 'object') return false;
  const obj = data as Record<string, unknown>;
  return obj.packSchemaVersion === 1 || typeof obj.archetype === 'string';
}

function isStageManifest(data: unknown): data is StageManifest {
  if (!data || typeof data !== 'object') return false;
  const obj = data as Record<string, unknown>;
  return obj.packSchemaVersion === 1 && typeof obj.visualConfig === 'object' && obj.visualConfig !== null;
}

function isAssistManifest(data: unknown): data is AssistManifest {
  if (!data || typeof data !== 'object') return false;
  const obj = data as Record<string, unknown>;
  return obj.packSchemaVersion === 1 && typeof obj.spec === 'object' && obj.spec !== null;
}

class PackRegistry {
  private readonly fighters = new Map<CharacterId, RegisteredFighterEntry>();
  private readonly fighterOrder: CharacterId[] = [];
  private readonly stages = new Map<StageId, RegisteredStageEntry>();
  private readonly stageOrder: StageId[] = [];
  private readonly assists = new Map<AssistId, RegisteredAssistEntry>();
  private readonly assistOrder: AssistId[] = [];

  private readonly visualsRegListeners = new Set<(manifest: FighterVisualManifest) => void>();
  private readonly visualsUnregListeners = new Set<(id: CharacterId) => void>();
  private readonly stageRegListeners = new Set<(manifest: StageManifest) => void>();
  private readonly stageUnregListeners = new Set<(id: StageId) => void>();
  private readonly assistVisualsRegListeners = new Set<(id: AssistId, manifest: AssistManifest) => void>();
  private readonly assistVisualsUnregListeners = new Set<(id: AssistId) => void>();

  constructor() {
    this.loadExternalPacks();
    this.loadMoveOverrides();
  }

  /** Runs after every fighter is in, so a pack can also adjust fighters that came from another pack. */
  private loadMoveOverrides(): void {
    const modules = import.meta.glob<{ default?: unknown }>('/packs/*/move-overrides.json', { eager: true });
    for (const packId of GAME_CONFIG.activePacks ?? []) {
      const file = `/packs/${packId}/move-overrides.json`;
      const mod = modules[file];
      if (!mod) continue;
      for (const problem of this.applyMoveOverridesFile(mod.default ?? mod)) console.warn(`[${file}] ${problem}`);
    }
  }

  /** Applies what is valid and returns what is not. */
  public applyMoveOverridesFile(data: unknown): string[] {
    const { fighters, problems } = readMoveOverrides(neutralizeMarkup(data));
    for (const [id, moves] of fighters) {
      const entry = this.fighters.get(id);
      if (!entry?.spec) {
        problems.push(`找不到角色 "${id}"`);
        continue;
      }
      const result = applyMoveOverrides(entry.spec, moves);
      problems.push(...result.problems);
      entry.spec = result.spec;
      registerDynamicCharacterData(id, result.spec);
    }
    return problems;
  }

  private loadExternalPacks(): void {
    const activePacks = new Set(GAME_CONFIG.activePacks ?? []);

    const visualsModules = import.meta.glob<{ default?: FighterVisualManifest } & FighterVisualManifest>(
      '/packs/*/fighters/*/fighter.visuals.json',
      { eager: true }
    );
    const visualsByKey = new Map<string, FighterVisualManifest>();
    for (const [modPath, mod] of Object.entries(visualsModules)) {
      const match = modPath.match(/^\/packs\/([^/]+)\/fighters\/([^/]+)\/fighter\.visuals\.json$/);
      if (!match || !activePacks.has(match[1])) continue;
      const data = neutralizeMarkup(mod?.default ?? mod);
      visualsByKey.set(
        `${match[1]}/${match[2]}`,
        resolveFighterVisualAssets({ ...data, id: data.id || match[2] }, `packs/${match[1]}/fighters/${match[2]}`)
      );
    }

    const behaviorModules = import.meta.glob<{
      default?: FighterBehaviorHook;
      behavior?: FighterBehaviorHook;
    }>('/packs/*/fighters/*/behavior.ts', { eager: true });
    const behaviorByKey = new Map<string, FighterBehaviorHook>();
    for (const [modPath, mod] of Object.entries(behaviorModules)) {
      const match = modPath.match(/^\/packs\/([^/]+)\/fighters\/([^/]+)\/behavior\.ts$/);
      if (!match || !activePacks.has(match[1])) continue;
      const hook = mod?.default ?? mod?.behavior;
      if (hook) behaviorByKey.set(`${match[1]}/${match[2]}`, hook);
    }

    const fighterModules = import.meta.glob<{ default?: unknown }>(
      '/packs/*/fighters/*/fighter.json',
      { eager: true }
    );
    for (const [modPath, mod] of Object.entries(fighterModules)) {
      const match = modPath.match(/^\/packs\/([^/]+)\/fighters\/([^/]+)\/fighter\.json$/);
      if (!match) continue;
      const packId = match[1];
      if (!activePacks.has(packId)) continue;
      const data = neutralizeMarkup(mod?.default ?? mod);
      const folderId = match[2];
      const key = `${packId}/${folderId}`;
      const visuals = visualsByKey.get(key);
      const behavior = behaviorByKey.get(key);

      if (isFighterManifest(data)) {
        this.compileAndRegisterFighter(
          resolveFighterAudioAssets(
            { ...data, id: data.id || folderId, packId: data.packId || packId },
            `packs/${packId}/fighters/${folderId}`
          ),
          visuals,
          behavior
        );
      }
    }

    const stageManifestModules = import.meta.glob<{ default?: unknown }>(
      '/packs/*/stages/*/stage.manifest.json',
      { eager: true }
    );
    for (const [modPath, mod] of Object.entries(stageManifestModules)) {
      const match = modPath.match(/^\/packs\/([^/]+)\/stages\/([^/]+)\/stage\.manifest\.json$/);
      if (!match || !activePacks.has(match[1])) continue;
      const data = neutralizeMarkup(mod?.default ?? mod);
      if (isStageManifest(data)) {
        this.compileAndRegisterStage(
          resolveStageAssets(
            { ...data, id: data.id || match[2], packId: data.packId || match[1] },
            `packs/${match[1]}/stages/${match[2]}`
          )
        );
      }
    }

    const assistModules = import.meta.glob<{ default?: unknown }>(
      '/packs/*/assists/*/assist.json',
      { eager: true }
    );
    for (const [modPath, mod] of Object.entries(assistModules)) {
      const match = modPath.match(/^\/packs\/([^/]+)\/assists\/([^/]+)\/assist\.json$/);
      if (!match) continue;
      const packId = match[1];
      if (!activePacks.has(packId)) continue;
      const data = neutralizeMarkup(mod?.default ?? mod);
      if (isAssistManifest(data)) {
        this.compileAndRegisterAssist(
          resolveAssistAssets(
            { ...data, id: data.id || match[2], packId: data.packId || packId },
            `packs/${packId}/assists/${match[2]}`
          )
        );
      }
    }
  }

  public onVisualsRegistered(listener: (manifest: FighterVisualManifest) => void): () => void {
    this.visualsRegListeners.add(listener);
    for (const entry of this.fighters.values()) {
      if (entry.visuals) listener(entry.visuals);
    }
    return () => this.visualsRegListeners.delete(listener);
  }

  public onVisualsUnregistered(listener: (id: CharacterId) => void): () => void {
    this.visualsUnregListeners.add(listener);
    return () => this.visualsUnregListeners.delete(listener);
  }

  public onStageManifestRegistered(listener: (manifest: StageManifest) => void): () => void {
    this.stageRegListeners.add(listener);
    for (const entry of this.stages.values()) {
      if (entry.manifest) listener(entry.manifest);
    }
    return () => this.stageRegListeners.delete(listener);
  }

  public onStageManifestUnregistered(listener: (id: StageId) => void): () => void {
    this.stageUnregListeners.add(listener);
    return () => this.stageUnregListeners.delete(listener);
  }

  public onAssistVisualsRegistered(
    listener: (id: AssistId, manifest: AssistManifest) => void
  ): () => void {
    this.assistVisualsRegListeners.add(listener);
    for (const entry of this.assists.values()) {
      if (entry.manifest) listener(entry.id, entry.manifest);
    }
    return () => this.assistVisualsRegListeners.delete(listener);
  }

  public onAssistVisualsUnregistered(listener: (id: AssistId) => void): () => void {
    this.assistVisualsUnregListeners.add(listener);
    return () => this.assistVisualsUnregListeners.delete(listener);
  }

  public compileAndRegisterFighter(
    manifest: FighterManifest,
    rawVisuals?: FighterVisualManifest,
    behavior?: FighterBehaviorHook
  ): RegisteredFighterEntry {
    const visuals = rawVisuals ? namespaceVisualSheets(rawVisuals) : undefined;
    const compiled = compileFighterManifest(manifest, visuals);
    const id = manifest.id as CharacterId;
    registerDynamicCharacterData(id, compiled.spec, compiled.animHolds, compiled.cinematicScript);

    const entry: RegisteredFighterEntry = {
      id,
      packId: manifest.packId ?? 'custom-pack',
      spec: compiled.spec,
      theme: compiled.theme,
      audio: compiled.audio,
      aiPolicy: compiled.aiPolicy,
      uiMeta: compiled.uiMeta,
      winQuotes: compiled.winQuotes,
      vsTaunt: compiled.vsTaunt,
      isBoss: manifest.isBoss,
      moveDsls: compiled.moveDsls,
      superSpec: compiled.superSpec,
      behavior,
      visuals,
    };
    this.registerFighter(entry);
    return entry;
  }

  public compileAndRegisterStage(manifest: StageManifest): RegisteredStageEntry {
    const id = manifest.id as StageId;
    const entry: RegisteredStageEntry = {
      id,
      packId: manifest.packId ?? 'custom-pack',
      selectInfo: manifest.selectInfo ?? {
        name: manifest.name,
        badge: manifest.badge,
        desc: manifest.desc,
      },
      thumbUrl: manifest.thumbUrl ?? manifest.source.thumbUrl ?? manifest.source.url,
      manifest,
    };
    this.registerStage(entry);
    for (const listener of this.stageRegListeners) listener(manifest);
    return entry;
  }

  public compileAndRegisterAssist(manifest: AssistManifest): RegisteredAssistEntry {
    const id = manifest.id as AssistId;
    registerDynamicAssistData(id, manifest.spec);
    const entry: RegisteredAssistEntry = {
      id,
      packId: manifest.packId ?? 'custom-pack',
      spec: manifest.spec,
      uiMeta: manifest.uiMeta ?? buildAutoAssistUiMeta(manifest),
      manifest,
    };
    this.registerAssist(entry);
    for (const listener of this.assistVisualsRegListeners) listener(id, manifest);
    return entry;
  }

  public registerFighter(entry: RegisteredFighterEntry): void {
    if (!this.fighters.has(entry.id)) {
      this.fighterOrder.push(entry.id);
    }
    this.fighters.set(entry.id, { ...entry });
    if (entry.spec) {
      registerDynamicCharacterData(entry.id, entry.spec);
    }
    if (entry.visuals) {
      for (const listener of this.visualsRegListeners) listener(entry.visuals);
    }
  }

  public unregisterFighter(id: CharacterId): boolean {
    const existed = this.fighters.delete(id);
    const idx = this.fighterOrder.indexOf(id);
    if (idx >= 0) this.fighterOrder.splice(idx, 1);
    unregisterDynamicCharacterData(id);
    if (existed) {
      for (const listener of this.visualsUnregListeners) listener(id);
    }
    return existed;
  }

  public registerStage(entry: RegisteredStageEntry): void {
    if (!this.stages.has(entry.id)) {
      this.stageOrder.push(entry.id);
    }
    this.stages.set(entry.id, { ...entry });
  }

  public unregisterStage(id: StageId): boolean {
    const existed = this.stages.delete(id);
    const idx = this.stageOrder.indexOf(id);
    if (idx >= 0) this.stageOrder.splice(idx, 1);
    if (existed) {
      for (const listener of this.stageUnregListeners) listener(id);
    }
    return existed;
  }

  public registerAssist(entry: RegisteredAssistEntry): void {
    if (!this.assists.has(entry.id)) {
      this.assistOrder.push(entry.id);
    }
    this.assists.set(entry.id, { ...entry });
    if (entry.spec) {
      registerDynamicAssistData(entry.id, entry.spec);
    }
  }

  public unregisterAssist(id: AssistId): boolean {
    const existed = this.assists.delete(id);
    const idx = this.assistOrder.indexOf(id);
    if (idx >= 0) this.assistOrder.splice(idx, 1);
    unregisterDynamicAssistData(id);
    if (existed) {
      for (const listener of this.assistVisualsUnregListeners) listener(id);
    }
    return existed;
  }

  public getFighterOrder(): CharacterId[] {
    return [...this.fighterOrder];
  }

  public hasFighter(id: CharacterId): boolean {
    return this.fighters.has(id);
  }

  public getFighter(id: CharacterId): RegisteredFighterEntry | undefined {
    return this.fighters.get(id);
  }

  public getFighterSpec(id: CharacterId): CharacterSpec | undefined {
    return this.fighters.get(id)?.spec;
  }

  public getFighterTheme(id: CharacterId): FighterThemeTokens | undefined {
    return this.fighters.get(id)?.theme;
  }

  public getFighterAudio(id: CharacterId): FighterAudioProfile | undefined {
    return this.fighters.get(id)?.audio;
  }

  public getFighterAiPolicy(id: CharacterId): FighterAiPolicy | undefined {
    return this.fighters.get(id)?.aiPolicy;
  }

  public getFighterUiMeta(id: CharacterId): FighterUiMeta | undefined {
    return this.fighters.get(id)?.uiMeta;
  }

  public getWinQuotes(id: CharacterId): Partial<Record<CharacterId | 'default', string>> | undefined {
    return this.fighters.get(id)?.winQuotes;
  }

  public getFighterVsTaunt(id: CharacterId): string | undefined {
    return this.fighters.get(id)?.vsTaunt;
  }

  public getMoveDsl(charId: CharacterId, moveId: MoveId): MoveDslSpec | undefined {
    return this.fighters.get(charId)?.moveDsls?.[moveId];
  }

  public getFighterSuperSpec(charId: CharacterId): FighterSuperSpec | undefined {
    return this.fighters.get(charId)?.superSpec;
  }

  public getFighterBehavior(charId: CharacterId): FighterBehaviorHook | undefined {
    return this.fighters.get(charId)?.behavior;
  }

  public getFighterVisuals(charId: CharacterId): FighterVisualManifest | undefined {
    return this.fighters.get(charId)?.visuals;
  }

  /** The final boss: a fighter flagged `isBoss`, else `defaults.bossCharId`. Empty when the game has none. */
  public getBossFighterId(): CharacterId {
    for (const id of this.fighterOrder) {
      if (this.fighters.get(id)?.isBoss) return id;
    }
    const configured = GAME_CONFIG.defaults?.bossCharId;
    return configured && this.fighters.has(configured) ? configured : '';
  }

  public getStageOrder(): StageId[] {
    return [...this.stageOrder];
  }

  public getStageSelectInfo(id: StageId): StageSelectInfo | undefined {
    return this.stages.get(id)?.selectInfo;
  }

  public getStageThumbUrl(id: StageId): string | undefined {
    return this.stages.get(id)?.thumbUrl;
  }

  public getStageManifest(id: StageId): StageManifest | undefined {
    return this.stages.get(id)?.manifest;
  }

  public getAssistOrder(): AssistId[] {
    return [...this.assistOrder];
  }

  public getAssistSpec(id: AssistId): AssistSpec | undefined {
    return this.assists.get(id)?.spec;
  }

  public getAssistUiMeta(id: AssistId): AssistUiMeta | undefined {
    return this.assists.get(id)?.uiMeta;
  }

  public getAssistManifest(id: AssistId): AssistManifest | undefined {
    return this.assists.get(id)?.manifest;
  }

  public buildThemeCssString(): string {
    const blocks: string[] = [];
    for (const id of this.fighterOrder) {
      const theme = this.getFighterTheme(id);
      if (!theme) continue;
      blocks.push(
        `.theme-${id} {\n` +
          `  --char-accent: ${theme.accent};\n` +
          `  --char-bg-1: ${theme.bg1};\n` +
          `  --char-bg-2: ${theme.bg2};\n` +
          `  --char-glow: ${theme.glow};\n` +
          `}`
      );
    }
    return blocks.join('\n\n');
  }

  public injectThemeCss(doc?: Document): void {
    const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
    if (!targetDoc || !targetDoc.head) return;
    let styleEl = targetDoc.getElementById(THEME_STYLE_ID) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = targetDoc.createElement('style');
      styleEl.id = THEME_STYLE_ID;
      targetDoc.head.appendChild(styleEl);
    }
    styleEl.textContent = this.buildThemeCssString();
  }
}

export const packRegistry = new PackRegistry();
