import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const PORTABLE_SKILLS = [
  'fighter-forge',
  'stage-forge',
  'assist-forge',
  'audio-forge',
  'concept-art-forge',
  'marketing-forge',
  'game-branding',
  'one-click-deploy',
];

const tmpDirs: string[] = [];
function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

describe('forge command line tools', () => {
  afterAll(() => {
    for (const d of tmpDirs) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('syncs cross-agent adapters cleanly and enforces zero vendor lock-in & clean-room IP across every skill', () => {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'forge', 'agent-sync.mjs')], { cwd: ROOT });

    expect(fs.existsSync(path.join(ROOT, '.cursor', 'rules', 'openfighter-ex.mdc'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, '.muse', 'rules', 'openfighter-ex.md'))).toBe(true);

    const forbiddenTerms = ['/Users/', 'image-generator', 'ask_question', 'read_file'];
    for (const sk of PORTABLE_SKILLS) {
      const srcPath = path.join(ROOT, '.agents', 'skills', sk, 'SKILL.md');
      const claudePath = path.join(ROOT, '.claude', 'skills', sk, 'SKILL.md');
      const musePath = path.join(ROOT, '.muse', 'skills', sk, 'SKILL.md');
      expect(fs.existsSync(srcPath), srcPath).toBe(true);
      expect(fs.existsSync(claudePath), claudePath).toBe(true);
      expect(fs.existsSync(musePath), musePath).toBe(true);

      const content = fs.readFileSync(srcPath, 'utf8');
      for (const term of forbiddenTerms) {
        expect(content, `${sk} must not contain "${term}"`).not.toContain(term);
      }
    }

    // Must pass clean-room IP validator with exit code 0
    expect(() =>
      execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'forge', 'validate-ip.mjs'), '--scope', 'skills'], {
        cwd: ROOT,
      })
    ).not.toThrow();
  });

  it('strips EXIF tags via scrub-exif.py while preserving image dimensions', () => {
    const tmp = makeTmpDir('ofex-exif-');
    const inJpg = path.join(tmp, 'with_exif.jpg');
    const outJpg = path.join(tmp, 'clean.jpg');

    // Create a JPEG with synthetic EXIF metadata using pure PIL
    execFileSync('python3', [
      '-c',
      `
from PIL import Image
im = Image.new('RGB', (120, 80), (40, 120, 200))
exif = im.getexif()
exif[271] = 'TestCameraMaker'
exif[272] = 'TestPhoneModel'
im.save(${JSON.stringify(inJpg)}, 'JPEG', exif=exif)
`,
    ]);

    execFileSync('python3', [path.join(ROOT, 'scripts', 'forge', 'scrub-exif.py'), '--input', inJpg, '--output', outJpg]);

    const check = execFileSync(
      'python3',
      [
        '-c',
        `
import json
from PIL import Image
im = Image.open(${JSON.stringify(outJpg)})
print(json.dumps({'w': im.size[0], 'h': im.size[1], 'exifLen': len(im.getexif())}))
`,
      ],
      { encoding: 'utf8' }
    );
    const info = JSON.parse(check.trim());
    expect(info.w).toBe(120);
    expect(info.h).toBe(80);
    expect(info.exifLen).toBe(0);
  });

  it('chroma-keys & packs a synthetic 4x2 #00FF00 sprite sheet via pack-sheet.py and passes inspect-sheet.py --strict-inset', () => {
    const tmp = makeTmpDir('ofex-pack-');
    const rawSheet = path.join(tmp, 'raw_green.png');
    const packedPng = path.join(tmp, 'packed.png');
    const qaPng = path.join(tmp, 'qa_packed.png');

    execFileSync('python3', [
      '-c',
      `
from PIL import Image, ImageDraw
sheet = Image.new('RGB', (1024, 512), (0, 255, 0))
d = ImageDraw.Draw(sheet)
for r in range(2):
    for c in range(4):
        ox, oy = c * 256, r * 256
        d.rectangle([ox + 88, oy + 60, ox + 168, oy + 220], fill=(30, 64, 175))
        d.ellipse([ox + 98, oy + 24, ox + 158, oy + 76], fill=(245, 198, 165))
sheet.save(${JSON.stringify(rawSheet)}, 'PNG')
`,
    ]);

    execFileSync('python3', [
      path.join(ROOT, 'scripts', 'forge', 'pack-sheet.py'),
      '--input', rawSheet,
      '--output', packedPng,
      '--qa', qaPng,
      '--mode', 'fighter',
      '--key', 'green',
      '--max-size', '204',
      '--foot-y', '230',
    ]);

    expect(fs.existsSync(qaPng)).toBe(true);
    const inspectOut = execFileSync(
      'python3',
      [path.join(ROOT, 'scripts', 'forge', 'inspect-sheet.py'), '--path', packedPng, '--strict-inset', '--json'],
      { encoding: 'utf8' }
    );
    const report = JSON.parse(inspectOut.trim());
    expect(report.ok).toBe(true);
    expect(report.width).toBe(1024);
    expect(report.height).toBe(512);
    expect(report.colorType).toBe(6);
    expect(report.insetViolations).toBe(0);
    expect(report.greenSpillPct).toBeLessThan(0.5);
  });

  it('snapshots and restores game.config.json via undo.mjs inside a temp directory', () => {
    const tmp = makeTmpDir('ofex-undo-');
    const cfgPath = path.join(tmp, 'game.config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({ title: 'ORIGINAL' }, null, 2));

    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'forge', 'undo.mjs'), '--snapshot', '--label', 't1', '--dir', tmp]);
    fs.writeFileSync(cfgPath, JSON.stringify({ title: 'BROKEN' }, null, 2));
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'forge', 'undo.mjs'), '--restore', '--dir', tmp]);

    const restored = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    expect(restored.title).toBe('ORIGINAL');
  });

  it('generates valid zero-cost marketing posters via concept-and-marketing.mjs', () => {
    const tmp = makeTmpDir('ofex-mkt-');
    execFileSync(
      process.execPath,
      [
        path.join(ROOT, 'scripts', 'forge', 'concept-and-marketing.mjs'),
        'marketing',
        '--kind', 'posters',
        '--p1', 'KAI',
        '--p2', 'VOLT',
        '--fighter', 'NOVA',
        '--url', 'https://openfighter.example',
        '--out', tmp,
      ],
      { cwd: ROOT }
    );

    const dimsOut = execFileSync(
      'python3',
      [
        '-c',
        `
import json, os
from PIL import Image
out = {}
for f in ['poster_vs_16x9.png', 'poster_story_9x16.png', 'og_share_1200x630.png', 'card_challenger_1080x1080.png', 'card_controls_1280x720.png']:
    im = Image.open(os.path.join(${JSON.stringify(tmp)}, f))
    out[f] = list(im.size)
print(json.dumps(out))
`,
      ],
      { encoding: 'utf8' }
    );
    const dims = JSON.parse(dimsOut.trim());
    expect(dims['poster_vs_16x9.png']).toEqual([1280, 720]);
    expect(dims['poster_story_9x16.png']).toEqual([720, 1280]);
    expect(dims['og_share_1200x630.png']).toEqual([1200, 630]);
    expect(dims['card_challenger_1080x1080.png']).toEqual([1080, 1080]);
    expect(dims['card_controls_1280x720.png']).toEqual([1280, 720]);
  });
});
