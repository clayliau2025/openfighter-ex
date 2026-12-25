import type { AssistManifest, FighterManifest, FighterVisualManifest, ManifestCellRef, StageManifest } from './manifestTypes';

/**
 * Pack asset URL rules (identical in scripts/forge/lib/packs.mjs):
 *  - `https:` / `data:` / `blob:`  -> unchanged
 *  - `/foo/bar.png`                -> file inside `public/`
 *  - `./foo.png` or `foo.png`      -> file next to the manifest inside `packs/`
 */
export function resolvePackUrl(baseDir: string, url: string): string {
  if (/^(https?:|data:|blob:)/i.test(url)) return url;
  if (url.startsWith('/')) return `.${url}`;
  return `./${baseDir}/${url.replace(/^\.\//, '')}`;
}

function opt(baseDir: string, url: string | undefined): string | undefined {
  return url ? resolvePackUrl(baseDir, url) : undefined;
}

export function resolveFighterVisualAssets(v: FighterVisualManifest, baseDir: string): FighterVisualManifest {
  return {
    ...v,
    portraitUrl: opt(baseDir, v.portraitUrl),
    heroArtUrl: opt(baseDir, v.heroArtUrl),
    conceptUrls: v.conceptUrls?.map((u) => resolvePackUrl(baseDir, u)),
    sheets: v.sheets.map((s) => ({ ...s, url: resolvePackUrl(baseDir, s.url) })),
    vfxSheets: v.vfxSheets?.map((s) => ({ ...s, url: resolvePackUrl(baseDir, s.url) })),
  };
}

export function resolveFighterAudioAssets(m: FighterManifest, baseDir: string): FighterManifest {
  if (!m.audio) return m;
  return {
    ...m,
    audio: {
      ...m.audio,
      voiceUrl: opt(baseDir, m.audio.voiceUrl),
      superVoiceUrl: opt(baseDir, m.audio.superVoiceUrl),
    },
  };
}

export function resolveStageAssets(m: StageManifest, baseDir: string): StageManifest {
  return {
    ...m,
    source: { ...m.source, url: resolvePackUrl(baseDir, m.source.url), thumbUrl: opt(baseDir, m.source.thumbUrl) },
    thumbUrl: opt(baseDir, m.thumbUrl),
    bgmUrl: opt(baseDir, m.bgmUrl),
  };
}

export function resolveAssistAssets(m: AssistManifest, baseDir: string): AssistManifest {
  return {
    ...m,
    visuals: m.visuals
      ? { ...m.visuals, sheetUrl: resolvePackUrl(baseDir, m.visuals.sheetUrl), portraitUrl: opt(baseDir, m.visuals.portraitUrl), vfxUrl: opt(baseDir, m.visuals.vfxUrl) }
      : undefined,
    uiMeta: m.uiMeta
      ? { ...m.uiMeta, portraitUrl: m.uiMeta.portraitUrl ? resolvePackUrl(baseDir, m.uiMeta.portraitUrl) : '' }
      : undefined,
  };
}

/**
 * Sheet ids are global keys inside the sprite & VFX atlases. Prefixing them with the fighter id lets
 * every creator use the same simple names (`base`, `attacks`, ...) without overwriting each other.
 */
export function namespaceVisualSheets(v: FighterVisualManifest): FighterVisualManifest {
  const prefix = `${v.id}:`;
  const ns = (id: string): string => (id.startsWith(prefix) ? id : prefix + id);
  const nsMap = (map: Record<string, ManifestCellRef[]>): Record<string, ManifestCellRef[]> =>
    Object.fromEntries(
      Object.entries(map).map(([key, refs]) => [key, refs.map((r) => ({ ...r, sheetId: ns(r.sheetId) }))])
    );
  return {
    ...v,
    sheets: v.sheets.map((s) => ({ ...s, id: ns(s.id), ...(s.scaleFrom ? { scaleFrom: ns(s.scaleFrom) } : {}) })),
    frameMap: nsMap(v.frameMap),
    v4ExtraPoseMap: v.v4ExtraPoseMap ? nsMap(v.v4ExtraPoseMap) : undefined,
    vfxSheets: v.vfxSheets?.map((s) => ({ ...s, id: ns(s.id) })),
    vfxClips: v.vfxClips?.map((c) => ({ ...c, sheetId: ns(c.sheetId) })),
  };
}
