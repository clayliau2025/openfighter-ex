import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  ARCHETYPE_IDS,
  archetypeLabel,
  archetypeTheme,
  buildArchetypeManifest,
  buildAssistManifest,
  buildStandardVisuals,
} from './lib/archetypes.mjs';
import { ID_RE, PACK_ID_RE, PACKS_DIR, ROOT, listContent, parseFlags, readGameConfig, writeJson } from './lib/packs.mjs';

const USAGE = `用法 / Usage:
  npm run forge:new-fighter -- --id my_hero  --name "新角色" --en "MY HERO"  --archetype ${ARCHETYPE_IDS.join('|')}
  npm run forge:new-stage   -- --id my_stage --name "新場地" --badge "MY STAGE"
  npm run forge:new-assist  -- --id my_pal   --name "新夥伴" --en "MY PAL"
選項 / Options: --pack <packId> (預設 my-pack)  --accent "#38bdf8"  --no-activate  --force (覆寫同名內容)`;

function fail(msg) {
  console.error(`❌ ${msg}\n\n${USAGE}`);
  process.exit(1);
}

function drawPlaceholder(kind, outDir, accent, archetype = 'shoto') {
  try {
    execFileSync(
      'python3',
      [path.join(ROOT, 'scripts', 'forge', 'placeholder-art.py'), '--kind', kind, '--out', outDir, '--accent', accent, '--archetype', archetype],
      { stdio: ['ignore', 'ignore', 'pipe'] }
    );
  } catch (err) {
    console.error(`❌ 暫代美術產生失敗（需要 python3 與 Pillow，請執行 npm run doctor）\n${err.stderr?.toString() ?? err.message}`);
    process.exit(1);
  }
}

function activatePack(packId) {
  const cfg = readGameConfig();
  const active = cfg.activePacks ?? [];
  if (active.includes(packId)) return;
  cfg.activePacks = [...active, packId];
  writeJson(path.join(ROOT, 'game.config.json'), cfg);
  console.log(`✅ 已在 game.config.json 啟用內容包：${packId}`);
}

/** The first fighter, stage and partner become the default matchup, so a new game starts without editing JSON. */
function fillDefaults(kind, id) {
  const cfg = readGameConfig();
  const known = new Set(listContent(kind, cfg.activePacks ?? []).map((c) => c.id));
  const slots = { fighter: ['p1Char', 'p2Char'], stage: ['stageId'], assist: ['p1Assist', 'p2Assist'] }[kind];
  const defaults = { ...cfg.defaults };
  for (const slot of slots) if (!known.has(defaults[slot])) defaults[slot] = id;
  // The second fighter takes over the CPU side of a mirror match.
  if (kind === 'fighter' && defaults.p2Char === defaults.p1Char) defaults.p2Char = id;
  writeJson(path.join(ROOT, 'game.config.json'), { ...cfg, defaults });
}

function main() {
  const flags = parseFlags(process.argv.slice(2), ['fighter', 'stage', 'assist', 'force', 'no-activate']);
  const kind = ['fighter', 'stage', 'assist'].find((k) => flags[k]);
  const id = typeof flags.id === 'string' ? flags.id.trim().toLowerCase() : '';
  const packId = typeof flags.pack === 'string' ? flags.pack : 'my-pack';
  if (!kind || !id) fail('缺少 --id');
  if (!ID_RE.test(id)) fail(`id "${id}" 只能使用小寫英文、數字與底線，並以英文開頭`);
  if (!PACK_ID_RE.test(packId)) fail(`內容包名稱 "${packId}" 只能使用小寫英文、數字、- 與 _`);
  const accent = typeof flags.accent === 'string' ? flags.accent : null;
  if (accent && !/^#[0-9a-f]{6}$/i.test(accent)) fail('--accent 需為 #RRGGBB 色碼');
  const archetype = typeof flags.archetype === 'string' ? flags.archetype : 'shoto';
  if (kind === 'fighter' && !ARCHETYPE_IDS.includes(archetype)) fail(`未知原型 "${archetype}"`);

  const clash = listContent(kind).find((c) => c.id === id && c.packId !== packId);
  if (clash) fail(`"${id}" 已存在於內容包 ${clash.packId}`);
  const sub = { fighter: 'fighters', stage: 'stages', assist: 'assists' }[kind];
  const dir = path.join(PACKS_DIR, packId, sub, id);
  if (fs.existsSync(dir) && fs.readdirSync(dir).length > 0 && !flags.force) {
    fail(`packs/${packId}/${sub}/${id}/ 已存在；若確定要重建請加上 --force`);
  }

  const snap = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts', 'forge', 'undo.mjs'), '--snapshot', '--label', `scaffold_${id}`],
    { cwd: ROOT, stdio: 'inherit' }
  );
  if (snap.status !== 0) process.exit(1);

  const packJson = path.join(PACKS_DIR, packId, 'pack.json');
  if (!fs.existsSync(packJson)) {
    writeJson(packJson, {
      packSchemaVersion: 1, id: packId, name: packId, visibility: 'private', license: 'UNLICENSED-PRIVATE', audioAttribution: [],
    });
  }

  const name = typeof flags.name === 'string' ? flags.name : id;
  const enName = typeof flags.en === 'string' ? flags.en : id.toUpperCase().replace(/_/g, ' ');

  if (kind === 'fighter') {
    const theme = archetypeTheme(archetype);
    if (accent) Object.assign(theme, { accent, glow: `${accent}66` });
    writeJson(path.join(dir, 'fighter.json'), {
      packSchemaVersion: 1,
      id,
      packId,
      name,
      enName,
      archetype,
      bio: {
        role: archetypeLabel(archetype),
        story: '',
        vsTaunt: '「準備好開戰了嗎！」',
        winQuotes: { default: '「這場對決真是痛快！」' },
      },
      ...buildArchetypeManifest(archetype, id),
      audio: { stingerSfx: 'ui_confirm' },
    });
    writeJson(path.join(dir, 'fighter.visuals.json'), { ...buildStandardVisuals(id, archetype), theme });
    drawPlaceholder('fighter', dir, theme.accent, archetype);
  } else if (kind === 'stage') {
    const visual = { horizonY: 204, groundY: 314, floorTopY: 244, reflectionAlpha: 0.14 };
    writeJson(path.join(dir, 'stage.manifest.json'), {
      packSchemaVersion: 1,
      id,
      packId,
      name,
      badge: typeof flags.badge === 'string' ? flags.badge : enName,
      desc: '自訂對戰舞台',
      source: { url: './stage_bg.png', sw: 1344, sh: 756, mode: 'opaque' },
      topFill: '#202654',
      visualConfig: visual,
      metrics: { ...visual, shadowScaleX: 1, shadowScaleY: 0.3 },
      lighting: { shadowRgb: '15, 23, 42', ambientTint: '#ffc78a', ambientAlpha: 0.08, rimColor: '#ffe2aa', rimAlpha: 0.18 },
    });
    drawPlaceholder('stage', dir, accent ?? '#f59e0b');
  } else {
    const manifest = buildAssistManifest(id, packId, name, enName);
    if (accent) manifest.uiMeta.color = accent;
    writeJson(path.join(dir, 'assist.json'), manifest);
    drawPlaceholder('assist', dir, manifest.uiMeta.color);
  }
  if (!flags['no-activate']) {
    activatePack(packId);
    fillDefaults(kind, id);
  }

  console.log(`✅ 已建立 packs/${packId}/${sub}/${id}/（含暫代像素美術，現在就能進遊戲試玩）`);
  if (kind === 'assist') console.log('   下一步：npm run validate:all，然後 npm run dev 選擇新夥伴');
  else console.log(`   下一步：npm run report:${kind} ${id}，然後 npm run dev 試玩`);
}

main();
