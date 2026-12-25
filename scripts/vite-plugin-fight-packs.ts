import fs from 'node:fs';
import path from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';

interface GameConfigSummary {
  title?: string;
  subtitle?: string;
  activePacks?: string[];
}

/** Runtime asset types copied into the build. Manifests are bundled as JS; everything else stays private. */
const PACK_ASSET_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.mp3', '.ogg', '.wav', '.m4a']);
const PACK_ASSET_DIRS = ['fighters', 'stages', 'assists', 'branding'];

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function readGameConfig(rootDir: string): GameConfigSummary {
  const cfgPath = path.join(rootDir, 'game.config.json');
  try {
    const raw = fs.readFileSync(cfgPath, 'utf8');
    return JSON.parse(raw) as GameConfigSummary;
  } catch {
    return {};
  }
}

function activePackIds(rootDir: string): string[] {
  return (readGameConfig(rootDir).activePacks ?? []).filter((id) => /^[a-z0-9][a-z0-9_-]*$/i.test(id));
}

function copyPackAssets(srcDir: string, dstDir: string): void {
  if (!fs.existsSync(srcDir)) return;
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, ent.name);
    const dst = path.join(dstDir, ent.name);
    if (ent.isDirectory()) {
      copyPackAssets(src, dst);
    } else if (
      ent.isFile() &&
      PACK_ASSET_EXTS.has(path.extname(ent.name).toLowerCase()) &&
      !/^(qa|raw)_/.test(ent.name)
    ) {
      fs.mkdirSync(dstDir, { recursive: true });
      fs.copyFileSync(src, dst);
    }
  }
}

/**
 * Vite plugin for OpenFighter EX pack builds:
 * - Injects `<title>` from `game.config.json` into `index.html`.
 * - Narrows the registry's pack globs to `activePacks`, so manifests of inactive (possibly
 *   private) packs never reach the JS bundle.
 * - Copies only the active packs' runtime images/audio into `dist/packs/`.
 */
export function fightPacksPlugin(): Plugin {
  let rootDir = process.cwd();
  let outDir = 'dist';
  let isBuild = false;
  let restartTimer: ReturnType<typeof setTimeout> | undefined;

  return {
    name: 'openfighter-fight-packs',
    enforce: 'pre',

    configResolved(config: ResolvedConfig) {
      rootDir = config.root;
      outDir = config.build.outDir;
      isBuild = config.command === 'build';
    },

    transform(code: string, id: string) {
      if (!id.split('?')[0].replace(/\\/g, '/').endsWith('/src/packs/registry.ts')) return null;
      const ids = activePackIds(rootDir);
      const segment = ids.length === 1 ? ids[0] : ids.length > 1 ? `{${ids.join(',')}}` : '__none__';
      return { code: code.replaceAll("'/packs/*/", `'/packs/${segment}/`), map: null };
    },

    handleHotUpdate(ctx) {
      if (path.resolve(ctx.file) !== path.resolve(rootDir, 'game.config.json')) return undefined;
      // Restart after Vite has finished this update; restarting inside the hook crashes the dev server.
      clearTimeout(restartTimer);
      restartTimer = setTimeout(() => void ctx.server.restart(), 100);
      return [];
    },

    transformIndexHtml(html: string) {
      const cfg = readGameConfig(rootDir);
      if (!cfg.title) return html;
      const fullTitle = cfg.subtitle ? `${cfg.title} | ${cfg.subtitle}` : cfg.title;
      return html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlText(fullTitle)}</title>`);
    },

    closeBundle() {
      if (!isBuild) return;
      const absOutDir = path.isAbsolute(outDir) ? outDir : path.resolve(rootDir, outDir);
      for (const packId of activePackIds(rootDir)) {
        for (const kind of PACK_ASSET_DIRS) {
          copyPackAssets(path.join(rootDir, 'packs', packId, kind), path.join(absOutDir, 'packs', packId, kind));
        }
      }
    },
  };
}
