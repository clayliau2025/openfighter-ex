import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ROOT, listContent, packAssetPath, readGameConfig, readJson } from './lib/packs.mjs';

const run = promisify(execFile);
const INSPECT_PY = path.join(ROOT, 'scripts', 'forge', 'inspect-sheet.py');
const MAX_BYTES = 20 * 1024 * 1024;
/** Poses that must stand on the ground; jumps, falls and effects may float. */
const GROUNDED = ['IDLE', 'WALK_FWD', 'WALK_BACK', 'CROUCH', 'GUARD_STAND', 'M1', 'M3'];
/** Decoded fighter cell in the atlas (240x240 RGBA), normal + flash copy. */
const CELL_BYTES = 240 * 240 * 4 * 2;

function parseArgs(argv) {
  const opts = { targetPath: null, strictInset: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--path' && argv[i + 1]) opts.targetPath = argv[++i];
    else if (argv[i] === '--strict-inset') opts.strictInset = true;
  }
  return opts;
}

function readPng(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 33 || buf.toString('hex', 0, 8) !== '89504e470d0a1a0a') return null;
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bytes: buf.length,
    placeholder: buf.includes('ofex:placeholder'),
  };
}

/** Turns manifests into a job list, so each picture is judged by what it is used for. */
function collectJobs() {
  const jobs = [];
  const vram = { fighters: [], stages: [] };
  const seen = new Set();
  const add = (dir, url, job) => {
    if (!url) return;
    const file = packAssetPath(dir, url);
    if (!file || seen.has(file) || !fs.existsSync(file)) return; // missing files are reported by validate:schema
    seen.add(file);
    jobs.push({ file, ...job });
  };

  for (const c of listContent('fighter')) {
    const vPath = path.join(c.dir, 'fighter.visuals.json');
    if (!fs.existsSync(vPath)) continue;
    const v = readJson(vPath);
    const used = new Set();
    const grounded = new Map();
    for (const [key, cells] of Object.entries(v.frameMap ?? {})) {
      for (const cell of cells) {
        used.add(`${cell.sheetId}:${cell.index}`);
        if (GROUNDED.includes(key)) grounded.set(cell.sheetId, (grounded.get(cell.sheetId) ?? new Set()).add(cell.index));
      }
    }
    for (const s of v.sheets ?? []) {
      add(c.dir, s.url, { kind: 'sprite', cols: s.cols, rows: s.rows, foot: [...(grounded.get(s.id) ?? [])] });
    }
    for (const s of v.vfxSheets ?? []) add(c.dir, s.url, { kind: 'vfx', cols: s.cols, rows: s.rows, foot: [] });
    for (const url of [v.portraitUrl, v.heroArtUrl]) add(c.dir, url, { kind: 'picture' });
    vram.fighters.push({ id: c.id, bytes: used.size * CELL_BYTES });
  }
  for (const c of listContent('assist')) {
    if (!fs.existsSync(c.manifestPath)) continue;
    const a = readJson(c.manifestPath);
    add(c.dir, a.visuals?.sheetUrl, { kind: 'sprite', cols: 4, rows: 2, foot: [0] });
    add(c.dir, a.visuals?.vfxUrl, { kind: 'vfx', cols: 4, rows: 2, foot: [] });
    for (const url of [a.visuals?.portraitUrl, a.uiMeta?.portraitUrl]) add(c.dir, url, { kind: 'picture' });
  }
  for (const c of listContent('stage')) {
    if (!fs.existsSync(c.manifestPath)) continue;
    const s = readJson(c.manifestPath);
    add(c.dir, s.source?.url, { kind: 'stage', source: s.source });
    add(c.dir, s.thumbUrl ?? s.source?.thumbUrl, { kind: 'picture' });
    vram.stages.push({ id: c.id, bytes: (s.source?.sw ?? 0) * (s.source?.sh ?? 0) * 4 });
  }
  return { jobs, vram };
}

async function inspect(job, strictInset) {
  const errors = [];
  const warnings = [];
  const isPng = job.file.toLowerCase().endsWith('.png');
  const png = isPng ? readPng(job.file) : null;
  const bytes = fs.statSync(job.file).size;
  if (bytes >= MAX_BYTES) errors.push(`檔案超過 20 MB（${(bytes / 1048576).toFixed(1)} MB）`);
  if (isPng && !png) return { ...job, errors: ['不是有效的 PNG 檔'], warnings, detail: '' };

  if (job.kind === 'picture' || job.kind === 'stage') {
    if (job.kind === 'stage' && png) {
      const { sx = 0, sy = 0, sw, sh } = job.source;
      if (sx + sw > png.width || sy + sh > png.height) {
        errors.push(`source 裁切範圍 ${sx + sw}x${sy + sh} 超出圖片 ${png.width}x${png.height}`);
      }
      if (Math.abs(sw / sh - 16 / 9) > 0.03) warnings.push(`場地比例 ${(sw / sh).toFixed(2)} 不是 16:9，畫面會變形`);
    }
    return { ...job, errors, warnings, placeholder: png?.placeholder, detail: png ? `${png.width}x${png.height}` : '' };
  }

  const args = [
    INSPECT_PY, '--path', job.file, '--json',
    '--cols', String(job.cols), '--rows', String(job.rows),
    '--expect-w', String(job.cols * 256), '--expect-h', String(job.rows * 256),
    '--kind', job.kind, '--foot-cells', job.foot === undefined ? 'all' : job.foot.join(',') || 'none',
  ];
  if (strictInset) args.push('--strict-inset');
  let stdout = '';
  try {
    ({ stdout } = await run('python3', args, { encoding: 'utf8', maxBuffer: 1 << 24 }));
  } catch (err) {
    stdout = err.stdout ?? '';
    if (!stdout) return { ...job, errors: [`inspect-sheet.py 執行失敗：${err.stderr || err.message}`], warnings, detail: '' };
  }
  const res = JSON.parse(stdout);
  const spill = Math.max(res.greenSpillPct ?? 0, res.magentaSpillPct ?? 0);
  return {
    ...job,
    errors: [...errors, ...(res.errors ?? [])],
    warnings: [...warnings, ...(res.warnings ?? [])],
    placeholder: png?.placeholder,
    detail: `${res.width}x${res.height}, spill=${spill}%, inset=${res.insetViolations}`,
  };
}

async function main() {
  console.log('\n🖼️  OpenFighter EX — Asset & VRAM Budget Validator\n');
  const opts = parseArgs(process.argv.slice(2));
  const perf = readGameConfig().performance ?? {};
  const budgetMB = perf.vramBudgetMB === undefined ? 112 : perf.vramBudgetMB;
  console.log(`  ℹ️  VRAM profile: ${perf.preset ?? 'console_mobile'} (budget=${budgetMB === null ? 'unlimited' : `${budgetMB} MB`})`);

  const { jobs, vram } = opts.targetPath
    ? { jobs: [{ file: path.resolve(ROOT, opts.targetPath), kind: 'sprite', cols: 4, rows: 2 }], vram: null }
    : collectJobs();
  if (opts.targetPath && !fs.existsSync(jobs[0].file)) {
    console.log(`  ❌ File not found: ${opts.targetPath}\n`);
    process.exit(1);
  }
  if (jobs.length === 0) {
    console.log('  ✅ No pack assets to audit yet.');
    console.log('\n✅ Asset validation passed!\n');
    return;
  }

  const results = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await inspect(jobs[i], opts.strictInset);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, os.cpus().length, jobs.length) }, worker));

  let failures = 0;
  const placeholders = [];
  for (const r of results) {
    const label = path.relative(ROOT, r.file);
    if (r.errors.length) failures++;
    console.log(`  ${r.errors.length ? '❌' : '✅'} ${label}${r.detail ? ` (${r.detail})` : ''}`);
    for (const e of r.errors) console.log(`     ❌ ${e}`);
    for (const w of r.warnings) console.log(`     ⚠️  ${w}`);
    if (r.placeholder) placeholders.push(label);
  }
  if (placeholders.length) {
    console.log(`\n  ⚠️  ${placeholders.length} 張仍是暫代美術，可以試玩，但發佈前請換成正式圖：`);
    for (const dir of new Set(placeholders.map((p) => path.dirname(p)))) console.log(`     - ${dir}/`);
  }
  if (vram) {
    const mb = (n) => (n / 1048576).toFixed(1);
    const pair = vram.fighters.map((f) => f.bytes).sort((a, b) => b - a).slice(0, 2).reduce((a, b) => a + b, 0);
    const stage = Math.max(0, ...vram.stages.map((s) => s.bytes));
    const total = pair + stage;
    console.log(`\n  ℹ️  內容包最重對戰的預估貼圖記憶體：${mb(total)} MB（角色 ${mb(pair)} + 場地 ${mb(stage)}）`);
    if (budgetMB !== null && total > budgetMB * 1048576) {
      const msg = `預估 ${mb(total)} MB 超過 ${budgetMB} MB 預算，手機與主機瀏覽器可能過重`;
      if ((perf.enforcement ?? 'error') === 'error') {
        console.log(`  ❌ ${msg}`);
        failures++;
      } else if (perf.enforcement === 'warn') console.log(`  ⚠️  ${msg}`);
    }
  }

  console.log('');
  if (failures > 0) {
    console.log(`❌ Asset validation failed (${failures} problem(s))\n`);
    process.exit(1);
  }
  console.log(`✅ All ${jobs.length} asset(s) passed validation!\n`);
}

main().catch((err) => {
  console.error('[validate:assets] ERROR:', err);
  process.exit(1);
});
