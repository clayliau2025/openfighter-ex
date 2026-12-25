/**
 * sync-engine.mjs — Brings engine updates from this repository into another game built from it.
 *
 *   npm run sync:engine -- --to ../my-game                 preview, changes nothing
 *   npm run sync:engine -- --to ../my-game --apply         writes the result on a new branch
 *   --keep a.ts,b.ts                                       this time, keep the game's own version of these
 *   first time only: --base <commit>                       the commit the other game started from
 *
 * Only committed work is read, on both sides. The result goes into a separate folder and branch,
 * so files being edited in the other game are never touched.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseFlags } from './lib/packs.mjs';

const STATE_FILE = '.engine-base.json';
/** Shared engine files. Everything else (packs, art, docs, settings, licence) stays as it is. */
const SHARED = ['src/', 'scripts/', 'index.html', 'package.json']; // package.json: commands only
/** These describe one game's own content, so each game keeps its own. */
const NEVER = ['src/__tests__/', 'scripts/forge/sync-engine.mjs'];

function fail(msg) {
  console.error(`\n❌ ${msg}\n`);
  process.exit(1);
}

function git(cwd, args, { ok = [0] } = {}) {
  const r = spawnSync('git', args, { cwd, maxBuffer: 1 << 30 });
  if (r.error) fail(r.error.message);
  if (!ok.includes(r.status)) fail(`git ${args[0]} 失敗（${cwd}）：${r.stderr.toString().trim()}`);
  return r;
}
const gitText = (cwd, args) => git(cwd, args).stdout.toString().trim();

/** path → { mode, id } for every file in a commit. */
function listTree(repo, commit) {
  const out = new Map();
  for (const line of git(repo, ['ls-tree', '-r', '-z', commit]).stdout.toString().split('\0')) {
    const m = line.match(/^(\d+) blob (\w+)\t([\s\S]+)$/);
    if (m) out.set(m[3], { mode: m[1], id: m[2] });
  }
  return out;
}

const readBlob = (repo, entry) => (entry ? git(repo, ['cat-file', 'blob', entry.id]).stdout : Buffer.alloc(0));
const isBinary = (buf) => buf.subarray(0, 8000).includes(0);

function mergeText(mine, base, theirs, tmp) {
  const files = ['mine', 'base', 'theirs'].map((n) => path.join(tmp, n));
  [mine, base, theirs].forEach((buf, i) => fs.writeFileSync(files[i], buf));
  const labels = ['-L', '這個遊戲', '-L', '上次同步', '-L', '新引擎'];
  const r = spawnSync('git', ['merge-file', '-p', '--diff3', ...labels, ...files], { maxBuffer: 1 << 30 });
  // The exit code is the number of conflicts, capped at 127; anything above that is an error.
  if (r.error || r.status === null || r.status > 127) fail(`合併失敗：${r.stderr}`);
  return { data: r.stdout, conflicts: r.status };
}

/** Only the commands are shared; the name, version and licence belong to each game. */
function mergePackage(mine, base, theirs, hasFile) {
  const [own, was, now] = [mine, base, theirs].map((buf) => JSON.parse(buf.toString() || '{}'));
  own.scripts ??= {};
  for (const [name, cmd] of Object.entries(now.scripts ?? {})) {
    const before = was.scripts?.[name];
    const script = cmd.match(/scripts\/[\w./-]+/)?.[0];
    if (cmd !== before && own.scripts[name] === before && (!script || hasFile(script))) own.scripts[name] = cmd;
  }
  return Buffer.from(`${JSON.stringify(own, null, 2)}\n`);
}

function plan(source, target, base, head, targetHead, skip, keep, tmp) {
  const [was, now, own] = [listTree(source, base), listTree(source, head), listTree(target, targetHead)];
  const inList = (file, rules) => rules.some((r) => (r.endsWith('/') ? file.startsWith(r) : file === r));
  const out = { add: [], update: [], conflict: [], missing: [], removed: [], kept: [] };
  for (const file of [...new Set([...was.keys(), ...now.keys()])].sort()) {
    if (!inList(file, SHARED) || inList(file, NEVER) || inList(file, skip)) continue;
    const [b, n, o] = [was.get(file), now.get(file), own.get(file)];
    if (b?.id === n?.id || n?.id === o?.id) continue;
    if (inList(file, keep)) out.kept.push({ file });
    else if (!n) out.removed.push({ file });
    else if (!o) out[b ? 'missing' : 'add'].push({ file, mode: n.mode, data: readBlob(source, n) });
    else if (b?.id === o.id) out.update.push({ file, mode: o.mode, data: readBlob(source, n) });
    else {
      const [mine, before, theirs] = [readBlob(target, o), readBlob(source, b), readBlob(source, n)];
      if (file === 'package.json') {
        const hasFile = (f) => own.has(f) || (now.has(f) && !was.has(f));
        const data = mergePackage(mine, before, theirs, hasFile);
        if (!data.equals(mine)) out.update.push({ file, mode: o.mode, data });
      } else if ([mine, before, theirs].some(isBinary)) out.conflict.push({ file, conflicts: 1, binary: true });
      else {
        const merged = mergeText(mine, before, theirs, tmp);
        if (merged.conflicts) out.conflict.push({ file, mode: o.mode, ...merged });
        else if (!merged.data.equals(mine)) out.update.push({ file, mode: o.mode, data: merged.data });
      }
    }
  }
  return out;
}

function report(p) {
  const show = (title, items, note = '') => {
    if (!items.length) return;
    console.log(`\n${title}（${items.length}）${note}`);
    for (const i of items) console.log(`   ${i.file}${i.binary ? '（圖檔或音檔，保留原本的）' : i.conflicts ? `（${i.conflicts} 處）` : ''}`);
  };
  show('🆕 新增', p.add);
  show('🔄 更新', p.update);
  show('⚠️  兩邊改到同一段，需要人工決定', p.conflict);
  show('✋ 依你的指定，這次保留原本的', p.kept);
  show('➖ 這個遊戲沒有的檔案，略過', p.missing);
  show('🗑  新引擎已刪除，這裡先保留', p.removed);
}

/** Writes only inside the new folder, even if the other game has links that point elsewhere. */
function writeInside(dir, { file, mode, data }) {
  let at = dir;
  for (const part of path.dirname(file).split('/').filter((s) => s !== '.')) {
    at = path.join(at, part);
    const st = fs.lstatSync(at, { throwIfNoEntry: false });
    if (st && !st.isDirectory()) fail(`${path.relative(dir, at)} 不是一般資料夾，已停止`);
    if (!st) fs.mkdirSync(at);
  }
  const dst = path.join(dir, file);
  if (fs.lstatSync(dst, { throwIfNoEntry: false })?.isSymbolicLink()) fail(`${file} 是捷徑，已停止`);
  fs.writeFileSync(dst, data);
  fs.chmodSync(dst, mode === '100755' ? 0o755 : 0o644);
}

function main() {
  const flags = parseFlags(process.argv.slice(2), ['apply']);
  if (typeof flags.to !== 'string') fail('請用 --to 指定要更新的遊戲資料夾，例如：npm run sync:engine -- --to ../my-game');
  const source = fs.realpathSync(gitText(process.cwd(), ['rev-parse', '--show-toplevel']));
  if (!fs.existsSync(flags.to)) fail(`找不到資料夾 ${flags.to}`);
  const target = fs.realpathSync(gitText(path.resolve(flags.to), ['rev-parse', '--show-toplevel']));
  if (source === target) fail('來源和目標是同一個專案');

  const head = gitText(source, ['rev-parse', 'HEAD']);
  const targetHead = gitText(target, ['rev-parse', 'HEAD']);
  const saved = git(target, ['show', `${targetHead}:${STATE_FILE}`], { ok: [0, 128] });
  const state = saved.status === 0 ? JSON.parse(saved.stdout.toString()) : {};
  const from = state.commit ?? flags.base;
  if (typeof from !== 'string') fail('第一次同步請加上 --base <提交編號>，也就是這個遊戲當初從哪一版引擎開始');
  if (state.commit && flags.base) fail(`這個遊戲已經記錄上次同步到 ${state.commit.slice(0, 7)}，不需要 --base`);
  const base = gitText(source, ['rev-parse', '--verify', '--end-of-options', `${from}^{commit}`]);
  if (git(source, ['merge-base', '--is-ancestor', base, head], { ok: [0, 1] }).status) fail(`${from} 不在目前引擎的歷史裡`);
  const skip = state.skip ?? [];
  const keep = typeof flags.keep === 'string' ? flags.keep.split(',').map((f) => f.trim()).filter(Boolean) : [];

  console.log(`\n🔁 引擎同步：${base.slice(0, 7)} → ${head.slice(0, 7)}\n   目標：${target}`);
  for (const [repo, name] of [[source, '引擎'], [target, '目標遊戲']]) {
    if (gitText(repo, ['status', '--porcelain'])) console.log(`   ℹ️  ${name}有還沒提交的修改，這次不會包含`);
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ofex-sync-'));
  let p;
  try {
    p = plan(source, target, base, head, targetHead, skip, keep, tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  report(p);
  const changes = [...p.add, ...p.update, ...p.conflict.filter((c) => !c.binary)];
  if (base === head) return console.log('\n✅ 已經是最新版\n');
  if (!flags.apply) return console.log('\n這是預覽，沒有改動任何檔案。加上 --apply 會把結果放到新分支。\n');

  const branch = `sync/engine-${head.slice(0, 7)}`;
  const dir = `${target}-sync-${head.slice(0, 7)}`;
  if (fs.existsSync(dir)) fail(`${dir} 已經存在，請先處理上一次的同步`);
  git(target, ['worktree', 'add', '-q', '-b', branch, dir, targetHead]);
  const next = { commit: head, ...(skip.length ? { skip } : {}) };
  for (const c of [...changes, { file: STATE_FILE, mode: '100644', data: `${JSON.stringify(next, null, 2)}\n` }]) writeInside(dir, c);

  console.log(`\n📁 結果在 ${dir}\n   分支 ${branch}，原本的資料夾沒有改動`);
  if (p.conflict.length) {
    console.log('\n⚠️  還沒提交。請先處理上面列出的衝突（搜尋 <<<<<<<），再跑測試並提交。\n');
    process.exitCode = 2;
    return;
  }
  git(dir, ['add', '--', STATE_FILE, ...changes.map((c) => c.file)]);
  git(dir, ['commit', '-q', '-m', `chore: sync engine to ${head.slice(0, 7)}`]);
  console.log('\n✅ 已提交到新分支。跑完那個遊戲的全部測試後，再合併分支。\n');
}

main();
