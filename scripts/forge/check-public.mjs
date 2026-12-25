/**
 * check-public.mjs — Stops a public deploy that would expose private content.
 * The site has no password, so everything in the active packs is visible to anyone.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const errors = [];

const config = readJson('game.config.json');
if (fs.existsSync(path.join(ROOT, 'forge.config.json')) && readJson('forge.config.json').visibility === 'private') {
  errors.push('forge.config.json 的 visibility 是 "private"，代表這個遊戲只在自己的電腦玩。確定要公開，請改成 "public"。');
}
if (!config.activePacks?.length) errors.push('game.config.json 沒有啟用任何內容包（activePacks），網站會是空的。');
for (const id of config.activePacks ?? []) {
  const rel = `packs/${id}/pack.json`;
  if (!fs.existsSync(path.join(ROOT, rel))) {
    errors.push(`找不到內容包 "${id}"。它可能被 .gitignore 排除而沒有上傳（packs/my-pack 與 packs/private-* 一律不上傳）。`);
    continue;
  }
  if (spawnSync('git', ['check-ignore', '-q', rel], { cwd: ROOT }).status === 0) {
    errors.push(`內容包 "${id}" 不會上傳到 GitHub。要公開請先改名：npm run forge:move-pack -- --from ${id} --to my-heroes；不公開就從 game.config.json 的 activePacks 移除。`);
    continue;
  }
  const pack = readJson(rel);
  if (pack.visibility !== 'public') errors.push(`內容包 "${id}" 標示為私人。確定要公開，請把 ${rel} 的 visibility 改成 "public"。`);
  if (!pack.license || /^UNLICENSED/i.test(pack.license)) errors.push(`內容包 "${id}" 還沒有授權方式，請在 ${rel} 的 license 填入，例如 "CC0-1.0" 或 "CC-BY-4.0"。`);
}

console.log('\n🌐 公開部署檢查\n');
if (errors.length) {
  for (const e of errors) console.log(`  ❌ ${e}`);
  console.log('\n已停止，沒有任何內容被公開。\n');
  process.exit(1);
}
console.log(`  ✅ 內容包 ${config.activePacks.join('、')} 都標示為可公開`);
for (const [script, args] of [['validate-ip.mjs', ['--scope', 'public']], ['validate-privacy.mjs', []]]) {
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'forge', script), ...args], { cwd: ROOT, stdio: 'inherit' });
  } catch {
    process.exit(1);
  }
}
console.log('✅ 可以公開部署\n');
