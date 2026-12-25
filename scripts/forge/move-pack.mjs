/**
 * move-pack.mjs — Renames a content pack, for example to take fighters out of the
 * never-uploaded packs/my-pack before publishing them.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PACKS_DIR, PACK_ID_RE, ROOT } from './lib/packs.mjs';

const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(`--${name}`) + 1];
const from = args.includes('--from') ? flag('from') : undefined;
const to = args.includes('--to') ? flag('to') : undefined;
const fail = (msg) => {
  console.error(`\n❌ ${msg}\n\n用法 / Usage: npm run forge:move-pack -- --from my-pack --to my-heroes\n`);
  process.exit(1);
};

const validId = (id) => typeof id === 'string' && PACK_ID_RE.test(id);
if (!validId(from) || !validId(to)) fail('請用小寫英文、數字、底線或連字號填寫 --from 與 --to');
const src = path.join(PACKS_DIR, from);
const dst = path.join(PACKS_DIR, to);
if (!fs.existsSync(path.join(src, 'pack.json'))) fail(`找不到內容包 packs/${from}/`);
if (fs.existsSync(dst)) fail(`packs/${to}/ 已存在，請換一個名稱`);

const snap = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'forge', 'undo.mjs'), '--snapshot', '--label', `move_${from}`], {
  cwd: ROOT,
  stdio: 'inherit',
});
if (snap.status !== 0) process.exit(1);

const editJson = (file, change) => {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  change(data);
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
};
fs.renameSync(src, dst);
editJson(path.join(dst, 'pack.json'), (p) => {
  if (p.name === p.id) p.name = to;
  p.id = to;
});
for (const [kind, manifest] of [['fighters', 'fighter.json'], ['stages', 'stage.manifest.json'], ['assists', 'assist.json']]) {
  const dir = path.join(dst, kind);
  if (!fs.existsSync(dir)) continue;
  for (const id of fs.readdirSync(dir)) {
    const file = path.join(dir, id, manifest);
    if (fs.existsSync(file)) editJson(file, (m) => { if (m.packId) m.packId = to; });
  }
}
editJson(path.join(ROOT, 'game.config.json'), (gc) => {
  gc.activePacks = (gc.activePacks ?? []).map((id) => (id === from ? to : id));
});
console.log(`\n✅ 已將 packs/${from}/ 改名為 packs/${to}/，角色與設定都保留`);
console.log(`   它仍標示為私人。要公開時，把 packs/${to}/pack.json 的 visibility 改成 "public" 並填好 license。\n`);
