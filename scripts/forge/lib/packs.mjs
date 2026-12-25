import fs from 'node:fs';
import path from 'node:path';

export const ROOT = process.cwd();
export const PACKS_DIR = path.join(ROOT, 'packs');
export const ID_RE = /^[a-z][a-z0-9_]{1,31}$/;
export const PACK_ID_RE = /^[a-z][a-z0-9_-]{1,31}$/;

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

export function readGameConfig() {
  return readJson(path.join(ROOT, 'game.config.json'));
}

export function parseFlags(argv, booleans = []) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) out._.push(a);
    else if (booleans.includes(a.slice(2)) || argv[i + 1] === undefined || argv[i + 1].startsWith('--')) out[a.slice(2)] = true;
    else out[a.slice(2)] = argv[++i];
  }
  return out;
}

const KINDS = {
  fighter: { dir: 'fighters', file: 'fighter.json' },
  stage: { dir: 'stages', file: 'stage.manifest.json' },
  assist: { dir: 'assists', file: 'assist.json' },
};

export function listPackIds() {
  if (!fs.existsSync(PACKS_DIR)) return [];
  return fs
    .readdirSync(PACKS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name);
}

/** Every fighter / stage / assist folder in every pack: { packId, id, dir, manifestPath }. */
export function listContent(kind, packIds = listPackIds()) {
  const { dir, file } = KINDS[kind];
  const out = [];
  for (const packId of packIds) {
    const base = path.join(PACKS_DIR, packId, dir);
    if (!fs.existsSync(base)) continue;
    for (const ent of fs.readdirSync(base, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const full = path.join(base, ent.name);
      out.push({ packId, id: ent.name, dir: full, manifestPath: path.join(full, file) });
    }
  }
  return out;
}

/** Same rules as src/packs/resolvePackAssets.ts, returning an absolute file path (null = remote/data URL). */
export function packAssetPath(contentDir, url) {
  if (/^(https?:|data:|blob:)/i.test(url)) return null;
  if (url.startsWith('/')) return path.join(ROOT, 'public', url);
  return path.join(contentDir, url.replace(/^\.\//, ''));
}

/** Maps a runtime URL (already resolved by the registry) back to a file on disk. */
export function runtimeUrlToFile(url) {
  if (!url || /^(https?:|data:|blob:)/i.test(url)) return null;
  const rel = url.replace(/^\.?\//, '');
  return rel.startsWith('packs/') ? path.join(ROOT, rel) : path.join(ROOT, 'public', rel);
}

/** SSR-only Vite server for headless tools. No websocket, so several tools can run at once. */
export async function createForgeServer() {
  const { createServer } = await import('vite');
  return createServer({
    root: ROOT,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: 'custom',
    logLevel: 'error',
  });
}
