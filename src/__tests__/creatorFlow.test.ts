import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileFighterManifest } from '../packs/compiler';
import type { FighterManifest } from '../packs/manifestTypes';
import { namespaceVisualSheets, resolvePackUrl } from '../packs/resolvePackAssets';

const ROOT = process.cwd();
let project = '';

/** A throwaway copy of the project, so the creator's own packs and settings are never touched. */
function forge(script: string, ...args: string[]) {
  const res = spawnSync(process.execPath, [path.join(project, 'scripts', 'forge', script), ...args], {
    cwd: project,
    encoding: 'utf8',
  });
  return { ok: res.status === 0, out: `${res.stdout}${res.stderr}` };
}
const inProject = (...p: string[]) => path.join(project, ...p);
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));

describe('creator tools: make, check, report, undo', () => {
  beforeAll(() => {
    project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ofex-flow-')));
    for (const dir of ['src', 'scripts', '.agents', 'docs', 'art-source']) fs.cpSync(path.join(ROOT, dir), inProject(dir), { recursive: true });
    for (const file of ['package.json', 'vite.config.ts', 'forge.config.json', '.gitignore', 'AGENTS.md', 'CLAUDE.md']) {
      fs.copyFileSync(path.join(ROOT, file), inProject(file));
    }
    fs.symlinkSync(path.join(ROOT, 'node_modules'), inProject('node_modules'));
    const cfg = readJson(path.join(ROOT, 'game.config.json'));
    fs.writeFileSync(inProject('game.config.json'), JSON.stringify({ ...cfg, activePacks: [], defaults: {} }, null, 2));
  });
  afterAll(() => fs.rmSync(project, { recursive: true, force: true }));

  it('turns three commands into content that passes every gate and has reports', { timeout: 120_000 }, () => {
    expect(forge('scaffold.mjs', '--fighter', '--id', 'nova_test', '--archetype', 'grappler').ok).toBe(true);
    expect(forge('scaffold.mjs', '--stage', '--id', 'yard_test').ok).toBe(true);
    expect(forge('scaffold.mjs', '--assist', '--id', 'pal_test').ok).toBe(true);
    expect(readJson(inProject('game.config.json')).activePacks).toEqual(['my-pack']);

    const all = forge('validate-all.mjs');
    expect(all.ok, all.out).toBe(true);
    expect(all.out).toMatch(/✅ nova_test\s+specials=8\/8/); // the fighter really fought
    expect(all.out).toContain('暫代美術');

    expect(forge('generate-reports.mjs', '--fighter', 'nova_test').ok).toBe(true);
    expect(forge('generate-reports.mjs', '--stage', 'yard_test').ok).toBe(true);
    const html = fs.readFileSync(inProject('reports', 'fighters', 'nova_test', 'index.html'), 'utf8');
    expect(html).toContain('../../../packs/my-pack/fighters/nova_test/base.png');
    expect(html).not.toContain('undefined');
  });

  it('rejects unsafe or clashing scaffold requests without changing anything', () => {
    const before = fs.readFileSync(inProject('game.config.json'), 'utf8');
    for (const args of [
      ['--fighter', '--id', 'nova_test'], // already exists
      ['--fighter', '--id', 'ok_id', '--pack', '../escape'],
      ['--stage', '--id', 'Bad Id'],
    ]) {
      expect(forge('scaffold.mjs', ...args).ok, args.join(' ')).toBe(false);
    }
    expect(fs.readFileSync(inProject('game.config.json'), 'utf8')).toBe(before);
    expect(fs.existsSync(inProject('escape'))).toBe(false);
  });

  it('fails validation when a picture is missing, a pose is wrong, or a super breaks the damage budget', () => {
    const dir = inProject('packs', 'my-pack', 'fighters', 'nova_test');
    const visualsPath = path.join(dir, 'fighter.visuals.json');
    const visuals = readJson(visualsPath);
    const original = fs.readFileSync(visualsPath, 'utf8');
    visuals.sheets[0].url = './gone.png';
    visuals.frameMap.M6[0].index = 99;
    fs.writeFileSync(visualsPath, JSON.stringify(visuals));
    const schema = forge('validate-schema.mjs');
    fs.writeFileSync(visualsPath, original);
    expect(schema.ok).toBe(false);
    expect(schema.out).toContain('gone.png');
    expect(schema.out).toContain('frameMap.M6');

    const fighterPath = path.join(dir, 'fighter.json');
    const fighter = readJson(fighterPath);
    const fighterOriginal = fs.readFileSync(fighterPath, 'utf8');
    fighter.moves.M10 = { ...fighter.moves.M10, hits: [500], damage: 500, maxDamage: 500, hitTicks: [8] };
    fs.writeFileSync(fighterPath, JSON.stringify(fighter));
    const balance = forge('validate-balance.mjs');
    fs.writeFileSync(fighterPath, fighterOriginal);
    expect(balance.ok).toBe(false);
    expect(balance.out).toContain('M10');
  });

  it('checks raw art, installs a good set, and refuses a broken one', { timeout: 60_000 }, () => {
    const raw = inProject('art-source', 'nova_test', 'raw');
    fs.mkdirSync(raw, { recursive: true });
    /** 8 figures on green; the 5th crouches, and `broken` draws one across a cell edge. */
    const draw = (file: string, broken: boolean) =>
      spawnSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
im = Image.new('RGB', (1600, 900), (0, 255, 0)); d = ImageDraw.Draw(im)
for i in range(8):
    x, y, h = i % 4 * 400 + 200, i // 4 * 450 + 420, 180 if i == 4 else 360
    d.rectangle((x - 60, y - h, x + (260 if sys.argv[2] == '1' and i == 1 else 60), y), fill=(200, 60, 60))
im.save(sys.argv[1])`, path.join(raw, file), broken ? '1' : '0']);
    const run = (...args: string[]) => {
      const res = spawnSync('python3', [inProject('scripts', 'forge', 'import-art.py'), '--fighter', 'nova_test', ...args], { cwd: project, encoding: 'utf8' });
      return { ok: res.status === 0, out: `${res.stdout}${res.stderr}` };
    };
    const installed = inProject('packs', 'my-pack', 'fighters', 'nova_test', 'base.png');
    const before = fs.readFileSync(installed);
    draw('base.png', true);
    const bad = run('--pack', 'my-pack');
    expect(bad.ok).toBe(false);
    expect(bad.out).toContain('第 2 格');
    expect(fs.readFileSync(installed).equals(before)).toBe(true);

    draw('base.png', false);
    const good = run('--pack', 'my-pack');
    expect(good.ok, good.out).toBe(true);
    expect(fs.readFileSync(installed).equals(before)).toBe(false);
    const heights = spawnSync('python3', ['-c', `
import sys
from PIL import Image
im = Image.open(sys.argv[1])
for i in (0, 4):
    b = im.crop((i % 4 * 256, i // 4 * 256, i % 4 * 256 + 256, i // 4 * 256 + 256)).getbbox(); print(b[3] - b[1])`, installed], { encoding: 'utf8' });
    const [stand, crouch] = heights.stdout.trim().split('\n').map(Number);
    expect(crouch / stand).toBeCloseTo(0.5, 1); // one scale for the whole sheet
    expect(forge('undo.mjs', '--restore').ok).toBe(true); // importing took its own snapshot
    expect(fs.readFileSync(installed).equals(before)).toBe(true);
  });

  it('creates a partner from its design once all of its art passes', { timeout: 60_000 }, () => {
    const source = inProject('art-source', 'assists', 'pip');
    const raw = path.join(source, 'raw');
    fs.mkdirSync(raw, { recursive: true });
    fs.copyFileSync(path.join(process.cwd(), 'art-source', 'assists', 'pip', 'assist.json'), path.join(source, 'assist.json'));
    const draw = (name: string) =>
      spawnSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
im = Image.new('RGB', (1600, 900), (0, 255, 0)); d = ImageDraw.Draw(im)
for i in range(8):
    x, y = i % 4 * 400 + 200, i // 4 * 450 + 420
    d.rectangle((x - 60, y - 300, x, y), fill=(200, 60, 60)); d.rectangle((x, y - 300, x + 60, y), fill=(60, 60, 200))
im.save(sys.argv[1])`, path.join(raw, `${name}.png`)]);
    const run = (...args: string[]) => {
      const res = spawnSync('python3', [inProject('scripts', 'forge', 'import-art.py'), '--assist', 'pip', '--pack', 'my-pack', ...args], { cwd: project, encoding: 'utf8' });
      return { ok: res.status === 0, out: `${res.stdout}${res.stderr}` };
    };
    const dir = inProject('packs', 'my-pack', 'assists', 'pip');
    draw('sheet');
    draw('portrait');
    const partial = run();
    expect(partial.ok).toBe(false);
    expect(partial.out).toContain('vfx');
    expect(fs.existsSync(dir)).toBe(false);

    draw('vfx');
    const full = run('--flip-pose', '3');
    expect(full.ok, full.out).toBe(true);
    const manifest = readJson(path.join(dir, 'assist.json'));
    expect(manifest.packId).toBe('my-pack');
    expect(manifest.spec.moves[0].projectile.kind).toBe('pip_shot');
    // Only pose 3 is mirrored: its red half is now on the right
    const redFirst = spawnSync('python3', ['-c', `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
print([im.getpixel((i % 4 * 256 + 118, i // 4 * 256 + 180))[0] > 150 for i in range(4)])`, path.join(dir, 'sheet.png')], { encoding: 'utf8' });
    expect(redFirst.stdout.trim()).toBe('[True, True, False, True]');
    const schema = forge('validate-schema.mjs');
    expect(schema.ok, schema.out).toBe(true);
    expect(schema.out).not.toContain('pip_shot');
    expect(forge('undo.mjs', '--restore').ok).toBe(true);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('undo steps back through every scaffold, including the very first one, and can be reversed', () => {
    const has = (kind: string, id: string) => fs.existsSync(inProject('packs', 'my-pack', kind, id));
    expect(forge('undo.mjs', '--restore').ok).toBe(true);
    expect([has('assists', 'pal_test'), has('stages', 'yard_test')]).toEqual([false, true]);
    expect(forge('undo.mjs', '--restore').ok).toBe(true);
    const last = forge('undo.mjs', '--restore');
    expect(last.ok).toBe(true);
    expect(fs.existsSync(inProject('packs'))).toBe(false);
    expect(readJson(inProject('game.config.json')).activePacks).toEqual([]);

    const safety = last.out.match(/forge:undo -- (\S+)/)?.[1] ?? '';
    expect(forge('undo.mjs', '--restore', safety).ok).toBe(true);
    expect(has('fighters', 'nova_test')).toBe(true);
  });

  it('keeps private packs out of public deploys until they are moved, marked and licensed', { timeout: 60_000 }, () => {
    spawnSync('git', ['init', '-q'], { cwd: project });
    const packJson = (id: string) => inProject('packs', id, 'pack.json');
    const publish = (id: string) => fs.writeFileSync(packJson(id), JSON.stringify({ ...readJson(packJson(id)), visibility: 'public', license: 'CC0-1.0' }));
    const id = readJson(inProject('game.config.json')).activePacks[0];
    expect(id).toBe('my-pack');
    publish(id);
    expect(forge('check-public.mjs').out).toContain('不會上傳到 GitHub');

    expect(forge('move-pack.mjs', '--from', 'my-pack', '--to', '../escape').ok).toBe(false);
    expect(forge('move-pack.mjs', '--from', 'my-pack', '--to', 'my-heroes').ok).toBe(true);
    expect(fs.existsSync(inProject('packs', 'my-pack'))).toBe(false);
    expect(readJson(inProject('game.config.json')).activePacks).toEqual(['my-heroes']);
    expect(forge('validate-schema.mjs').out).not.toContain('必須與內容包'); // every packId was updated
    const res = forge('check-public.mjs');
    expect(res.ok, res.out).toBe(true);

    expect(forge('undo.mjs', '--restore').ok).toBe(true);
    expect(fs.existsSync(packJson('my-pack'))).toBe(true);
  });
});

describe('pack assets and move overrides', () => {
  it('resolves asset urls next to the manifest and keeps sheet ids apart', () => {
    expect(resolvePackUrl('packs/p/fighters/a', './base.png')).toBe('./packs/p/fighters/a/base.png');
    expect(resolvePackUrl('packs/p/fighters/a', 'https://x.test/a.png')).toBe('https://x.test/a.png');
    const visuals = namespaceVisualSheets({
      id: 'a',
      sheets: [{ id: 'base', url: './base.png', cols: 4, rows: 2 }],
      frameMap: { IDLE: [{ sheetId: 'base', index: 0 }] },
    });
    expect(visuals.sheets[0].id).toBe('a:base');
    expect(visuals.frameMap.IDLE[0].sheetId).toBe('a:base');
  });

  it('makes a damage-only or timing-only override take effect', () => {
    const manifest = (moves: FighterManifest['moves']): FighterManifest => ({
      packSchemaVersion: 1, id: 'override_test', name: 'T', enName: 'T', archetype: 'rushdown',
      stats: { hp: 940, guardMax: 730, meterMult: 1.08 }, moves,
    });
    const base = compileFighterManifest(manifest({})).spec.moves.M8;
    const heavy = compileFighterManifest(manifest({ M8: { damage: 60 } })).spec.moves.M8;
    expect(heavy.hits.reduce((a, b) => a + b, 0)).toBe(60);
    expect(heavy.maxDamage).toBe(60);
    const slow = compileFighterManifest(manifest({ M8: { startup: base.startup + 4 } })).spec.moves.M8;
    expect(slow.totalTicks).toBeGreaterThan(base.totalTicks);
    if (base.hitTicks) expect(slow.hitTicks?.[0]).toBe(base.hitTicks[0] + 4);
  });
});
