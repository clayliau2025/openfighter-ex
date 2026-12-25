import fs from 'node:fs';
import path from 'node:path';
import { ID_RE, ROOT, listContent, listPackIds, packAssetPath } from './lib/packs.mjs';
const VALID_PRESETS = new Set(['console_mobile', 'desktop_hd', 'unlimited']);
const VALID_ENFORCEMENT = new Set(['error', 'warn', 'off']);
const VALID_ARCHETYPES = new Set(['shoto', 'rushdown', 'zoner', 'grappler', 'trickster', 'boss']);
const VALID_PLATFORMS = new Set(['antigravity', 'codex', 'claude', 'muse']);

function readJson(filePath, errors) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    errors.push(`[${path.relative(ROOT, filePath)}] Invalid JSON: ${err.message}`);
    return null;
  }
}

const REQUIRED_POSES = ['IDLE', 'WALK_FWD', 'WALK_BACK', 'CROUCH', 'AIRBORNE', 'GUARD_STAND', 'HITSTUN', 'KNOCKDOWN', 'WIN', 'M1', 'M10'];

function checkRef(dir, url, label, errors) {
  if (!url || typeof url !== 'string') return;
  const file = packAssetPath(dir, url);
  if (file && !fs.existsSync(file)) {
    errors.push(`[${label}] 找不到檔案 ${url}（應位於 ${path.relative(ROOT, file)}）`);
  }
}

function checkIdentity(c, data, label, errors, seen) {
  if (data.packSchemaVersion !== 1) errors.push(`[${label}] packSchemaVersion must be 1`);
  if (data.id !== c.id) errors.push(`[${label}] id "${data.id}" 必須與資料夾名稱 "${c.id}" 相同`);
  if (data.packId && data.packId !== c.packId) errors.push(`[${label}] packId "${data.packId}" 必須與內容包 "${c.packId}" 相同`);
  if (!ID_RE.test(c.id)) errors.push(`[${label}] id 只能使用小寫英文、數字與底線`);
  if (seen.has(c.id)) errors.push(`[${label}] id "${c.id}" 與 ${seen.get(c.id)} 重複`);
  seen.set(c.id, label);
}

function checkVisuals(c, v, label, errors, warnings) {
  if (!Array.isArray(v.sheets) || v.sheets.length === 0) return void errors.push(`[${label}] sheets must be a non-empty array`);
  if (!v.frameMap || typeof v.frameMap !== 'object') return void errors.push(`[${label}] frameMap object required`);
  const cells = new Map(v.sheets.map((s) => [s.id, (s.cols ?? 0) * (s.rows ?? 0)]));
  for (const s of v.sheets) checkRef(c.dir, s.url, label, errors);
  for (const [key, seq] of Object.entries(v.frameMap)) {
    if (!Array.isArray(seq) || seq.length === 0) {
      errors.push(`[${label}] frameMap.${key} 沒有任何影格`);
      continue;
    }
    for (const cell of seq) {
      if (!cells.has(cell.sheetId)) errors.push(`[${label}] frameMap.${key} 使用了不存在的圖表 "${cell.sheetId}"`);
      else if (!(cell.index >= 0 && cell.index < cells.get(cell.sheetId))) {
        errors.push(`[${label}] frameMap.${key} 影格 ${cell.index} 超出圖表 "${cell.sheetId}" 範圍`);
      }
    }
  }
  if (!v.frameMap.IDLE) errors.push(`[${label}] frameMap.IDLE is required`);
  const missing = REQUIRED_POSES.filter((k) => k !== 'IDLE' && !v.frameMap[k]);
  if (missing.length) warnings.push(`[${label}] frameMap 缺少 ${missing.join(', ')}，會改用待機姿勢`);

  const vfxCells = new Map((v.vfxSheets ?? []).map((s) => [s.id, (s.cols ?? 0) * (s.rows ?? 0)]));
  for (const s of v.vfxSheets ?? []) checkRef(c.dir, s.url, label, errors);
  for (const clip of v.vfxClips ?? []) {
    if (!vfxCells.has(clip.sheetId)) errors.push(`[${label}] 特效 ${clip.clipId} 使用了不存在的圖表 "${clip.sheetId}"`);
    else if ((clip.cells ?? []).some((i) => i < 0 || i >= vfxCells.get(clip.sheetId))) errors.push(`[${label}] 特效 ${clip.clipId} 的影格超出範圍`);
  }
  for (const url of [v.portraitUrl, v.heroArtUrl]) checkRef(c.dir, url, label, errors);
  if (!v.portraitUrl) warnings.push(`[${label}] 沒有 portraitUrl，選角畫面會使用待機圖`);
}

function checkClipRefs(moves, v, label, warnings) {
  const known = new Set((v?.vfxClips ?? []).map((clip) => clip.clipId));
  for (const [mid, mv] of Object.entries(moves ?? {})) {
    const refs = (mv.onTickFx ?? []).map((fx) => fx.vfxClipId).filter(Boolean);
    if (mv.projectileDsl?.kind) refs.push(mv.projectileDsl.kind);
    for (const ref of refs) {
      if (!known.has(ref)) warnings.push(`[${label}] ${mid} 使用的特效 "${ref}" 不在 vfxClips 中，會顯示通用特效`);
    }
  }
}

/** Style names come from the library itself, so a new style needs no change here. */
function listThrowStyles() {
  const code = fs.readFileSync(path.join(ROOT, 'src', 'render', 'throwStyles.ts'), 'utf8');
  return [...code.slice(code.indexOf('export const THROW_STYLES')).matchAll(/^  (\w+): \{\s*label:/gm)].map((m) => m[1]);
}

function checkThrowStyles(moves, v, label, errors, warnings) {
  for (const [mid, mv] of Object.entries(moves ?? {})) {
    if (mv?.throwStyle === undefined) continue;
    const styles = listThrowStyles();
    if (mid !== 'M5' && mid !== 'M11') errors.push(`[${label}] ${mid} 不是摔技，throwStyle 只能用在 M5 和 M11`);
    else if (!styles.includes(mv.throwStyle)) errors.push(`[${label}] ${mid} 的 throwStyle "${mv.throwStyle}" 不存在。可用：${styles.join('、')}`);
    else if (!v.frameMap?.THROW) warnings.push(`[${label}] ${mid} 選了摔法 "${mv.throwStyle}"，但角色沒有 THROW 圖（throws.png），會用簡單的摔法代替`);
  }
}

function walkPacks(errors, warnings) {
  let checked = 0;
  const load = (file) => {
    checked++;
    return readJson(file, errors);
  };
  for (const packId of listPackIds()) {
    const pj = path.join(ROOT, 'packs', packId, 'pack.json');
    if (!fs.existsSync(pj)) {
      warnings.push(`[packs/${packId}] 缺少 pack.json`);
      continue;
    }
    const data = load(pj);
    if (!data) continue;
    if (data.id !== packId) errors.push(`[packs/${packId}/pack.json] id "${data.id}" 必須與資料夾名稱相同`);
    if (!data.license) warnings.push(`[packs/${packId}/pack.json] missing "license"`);
  }

  const kinds = { fighter: new Map(), stage: new Map(), assist: new Map() };
  const each = (kind, fn) => {
    for (const c of listContent(kind)) {
      const label = path.relative(ROOT, c.manifestPath);
      if (!fs.existsSync(c.manifestPath)) {
        if (kind !== 'stage' || !fs.existsSync(path.join(c.dir, 'stage.json'))) errors.push(`[${label}] 檔案不存在，這個${kind}不會被載入`);
        continue;
      }
      const data = load(c.manifestPath);
      if (!data) continue;
      checkIdentity(c, data, label, errors, kinds[kind]);
      fn(c, data, label);
    }
  };

  each('fighter', (c, f, label) => {
    if (!f.name || !f.enName) errors.push(`[${label}] missing name/enName`);
    if (!VALID_ARCHETYPES.has(f.archetype)) errors.push(`[${label}] invalid archetype: ${f.archetype}`);
    if (typeof f.stats?.hp !== 'number' || typeof f.stats?.guardMax !== 'number') {
      errors.push(`[${label}] stats.hp and stats.guardMax are required numbers`);
    }
    for (const url of [f.audio?.voiceUrl, f.audio?.superVoiceUrl]) checkRef(c.dir, url, label, errors);
    const vPath = path.join(c.dir, 'fighter.visuals.json');
    if (!fs.existsSync(vPath)) return void errors.push(`[${path.relative(ROOT, vPath)}] 檔案不存在，角色沒有畫面`);
    const v = load(vPath);
    if (!v) return;
    checkVisuals(c, v, path.relative(ROOT, vPath), errors, warnings);
    checkClipRefs(f.moves, v, label, warnings);
    checkThrowStyles(f.moves, v, label, errors, warnings);
  });
  each('stage', (c, s, label) => {
    if (!s.name || !s.source?.url || !s.source.sw || !s.source.sh || !s.visualConfig) {
      return void errors.push(`[${label}] missing required fields (name, source.url/sw/sh, visualConfig)`);
    }
    for (const url of [s.source.url, s.source.thumbUrl, s.thumbUrl, s.bgmUrl]) checkRef(c.dir, url, label, errors);
  });
  each('assist', (c, a, label) => {
    if (!a.spec) return void errors.push(`[${label}] missing spec`);
    if (a.spec.id !== a.id) errors.push(`[${label}] spec.id 必須與 id 相同`);
    if (a.spec.moves?.length !== 3) errors.push(`[${label}] 需要剛好 3 個招式（N/↓、→、←）`);
    if (!a.visuals?.sheetUrl) warnings.push(`[${label}] 沒有 visuals.sheetUrl，夥伴不會有畫面`);
    for (const url of [a.visuals?.sheetUrl, a.visuals?.portraitUrl, a.visuals?.vfxUrl, a.uiMeta?.portraitUrl]) checkRef(c.dir, url, label, errors);
    const usesShot = a.spec.moves?.some((m) => m.projectile?.kind === `${a.id}_shot`);
    if (usesShot && !a.visuals?.vfxUrl) warnings.push(`[${label}] 招式使用 ${a.id}_shot，但沒有 visuals.vfxUrl，會顯示通用特效`);
  });
  return checked;
}

function checkActivation(gc, errors, warnings) {
  const onDisk = new Set(listPackIds());
  for (const id of gc.activePacks ?? []) {
    if (!onDisk.has(id)) errors.push(`[game.config.json] activePacks 啟用了不存在的內容包 "${id}"。packs/my-pack 與 packs/private-* 不會上傳到 GitHub；要一起上傳請先用 npm run forge:move-pack 改名，否則請從 activePacks 移除`);
  }
  for (const id of onDisk) {
    if (!(gc.activePacks ?? []).includes(id)) warnings.push(`[game.config.json] 內容包 "${id}" 未啟用，不會出現在遊戲中`);
  }
}

function main() {
  console.log('\n📋 OpenFighter EX — Schema Validator\n');
  const errors = [];
  const warnings = [];

  // 1. game.config.json
  const gameCfgPath = path.join(ROOT, 'game.config.json');
  if (!fs.existsSync(gameCfgPath)) {
    errors.push('[game.config.json] file not found');
  } else {
    const gc = readJson(gameCfgPath, errors);
    if (gc) {
      if (!gc.title || !gc.slug) errors.push('[game.config.json] missing title/slug');
      if (!Array.isArray(gc.activePacks) || gc.activePacks.length === 0) {
        errors.push('[game.config.json] activePacks must be a non-empty array');
      }
      if (!gc.defaults?.p1Char || !gc.defaults?.p2Char || !gc.defaults?.stageId) {
        errors.push('[game.config.json] defaults.p1Char/p2Char/stageId required');
      }
      if (!gc.performance || !VALID_PRESETS.has(gc.performance.preset)) {
        errors.push(`[game.config.json] invalid performance.preset: ${gc.performance?.preset}`);
      }
      if (gc.performance?.enforcement && !VALID_ENFORCEMENT.has(gc.performance.enforcement)) {
        errors.push(`[game.config.json] invalid performance.enforcement: ${gc.performance.enforcement}`);
      }
      if (Array.isArray(gc.activePacks)) checkActivation(gc, errors, warnings);
      if (errors.length === 0) console.log('  ✅ game.config.json valid');
    }
  }

  // 2. forge.config.json
  const forgeCfgPath = path.join(ROOT, 'forge.config.json');
  if (!fs.existsSync(forgeCfgPath)) {
    warnings.push('[forge.config.json] not found (run `npm run setup` to create)');
  } else {
    const fc = readJson(forgeCfgPath, errors);
    if (fc) {
      if (!VALID_PLATFORMS.has(fc.agentPlatform)) {
        errors.push(`[forge.config.json] invalid agentPlatform: ${fc.agentPlatform}`);
      }
      if (!fc.providers || typeof fc.providers !== 'object') {
        errors.push('[forge.config.json] providers object required');
      }
      console.log('  ✅ forge.config.json valid');
    }
  }

  // 3. Packs manifests
  const packCount = walkPacks(errors, warnings);
  console.log(`  ✅ Scanned ${packCount} pack manifest(s)`);

  for (const w of warnings) console.log(`  ⚠️  ${w}`);
  for (const e of errors) console.log(`  ❌ ${e}`);

  console.log('');
  if (errors.length > 0) {
    console.log(`❌ Schema validation failed (${errors.length} error(s))\n`);
    process.exit(1);
  }
  console.log('✅ Schema validation passed!\n');
}

main();
