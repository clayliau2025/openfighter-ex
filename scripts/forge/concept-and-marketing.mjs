import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { captureTrailer, findChrome, hasFfmpeg } from './capture-trailer.mjs';
import { ROOT, createForgeServer, runtimeUrlToFile } from './lib/packs.mjs';

function parseFlags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && argv[i + 1]) out[a.slice(2)] = argv[++i];
  }
  return out;
}

function readJsonSafe(filePath, fallback) {
  return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
}

function handleConcept(flags) {
  const id = (flags.id || 'new_concept').replace(/[^a-zA-Z0-9_-]/g, '_');
  const kind = flags.kind || 'fighter';
  const outDir = path.resolve(ROOT, flags.out || path.join('reports', 'concepts', id));
  const forgeCfg = readJsonSafe(path.join(ROOT, 'forge.config.json'), { providers: { image: 'agent-native' } });
  fs.mkdirSync(outDir, { recursive: true });

  const brief = [
    `# Concept Art Brief — ${id} (${kind})`,
    '',
    `- **Image Provider**: \`${forgeCfg.providers?.image ?? 'agent-native'}\``,
    `- **Target Style**: 2D / 2.5D classic pixel arcade fighter concept sheet, crisp cel shading, clear silhouette readability`,
    '',
    '## Required Deliverables',
    kind === 'stage'
      ? [
          '1. `16:9` stage atmosphere concept (day / sunset / night lighting options)',
          '2. Proportion guide with 175cm adult and 135cm child fighter silhouettes along ground line',
          '3. Clear separation of far background, mid architecture, and playable floor strip',
        ].join('\n')
      : [
          '1. **3-View Turnaround**: front / side / back on clean neutral backdrop',
          '2. **Expression Sheet**: confident / angry / hurt / victory portraits',
          '3. **Signature Prop / Weapon Close-up**: distinct colors & bold outline for pixel readability',
        ].join('\n'),
    '',
    '## Prompt Template',
    '```text',
    kind === 'stage'
      ? `2D arcade fighting game stage concept art for "${id}", wide 16:9 side-scrolling perspective, flat walkable floor strip at bottom 25%, clean eye-level horizon, rich parallax architecture, human-scale doors/furniture, crisp pixel-friendly line art, zero text overlays.`
      : `2D arcade fighting game character concept turnaround sheet for "${id}" (front, side, back + 4 expressions), clean bold silhouette, distinct 3-color palette, neutral solid background, crisp cel-shaded style suitable for sprite conversion, zero watermarks.`,
    '```',
    '',
  ].join('\n');

  const briefPath = path.join(outDir, 'brief.md');
  fs.writeFileSync(briefPath, brief, 'utf8');
  console.log(`✅ Concept brief written: ${path.relative(ROOT, briefPath)}`);
}

/** Looks up names, colours and art from the live registry, so built-in and pack content work alike. */
async function loadCast(ids, stageId, allowUnknown) {
  const srv = await createForgeServer();
  try {
    const { packRegistry } = await srv.ssrLoadModule('/src/packs/registry.ts');
    const cast = ids.map((id) => {
      if (!packRegistry.hasFighter(id)) {
        if (allowUnknown) {
          console.log(`⚠️  "${id}" 不是已載入的角色，海報只會放名字、沒有立繪`);
          return { id, name: id, enName: '', role: '', color: '#38bdf8', art: null };
        }
        throw new Error(`找不到角色 "${id}"。可用：${packRegistry.getFighterOrder().join(', ')}`);
      }
      const meta = packRegistry.getFighterUiMeta(id);
      const visuals = packRegistry.getFighterVisuals(id);
      const art = runtimeUrlToFile(visuals?.heroArtUrl ?? visuals?.portraitUrl);
      return {
        id,
        name: meta?.zhName ?? id,
        enName: meta?.enName ?? id.toUpperCase(),
        role: meta?.role ?? '',
        color: packRegistry.getFighterTheme(id)?.accent ?? '#38bdf8',
        art: art && fs.existsSync(art) ? art : null,
      };
    });
    if (allowUnknown && !stageId) return { cast, bgmUrl: null, stageArt: null }; // no stage yet: plain background
    if (!packRegistry.getStageOrder().includes(stageId)) {
      throw new Error(`找不到場地 "${stageId}"。可用：${packRegistry.getStageOrder().join(', ')}`);
    }
    const stage = packRegistry.getStageManifest(stageId);
    return { cast, bgmUrl: stage?.bgmUrl ?? null, stageArt: runtimeUrlToFile(packRegistry.getStageThumbUrl(stageId)) };
  } finally {
    await srv.close();
  }
}

function writeTrailerPlan(outDir, title, reason) {
  const file = path.join(outDir, 'trailer_plan.md');
  const plan = [
    `# Trailer Plan — ${title}`,
    '',
    reason,
    '',
    '## Shot List',
    '1. 0:00–0:02 — VS card',
    '2. 0:02–0:09 — Opening combo & projectile exchange',
    '3. 0:09–0:14 — Partner / Assist call-in & MAX Burst aura',
    '4. 0:14–0:18 — Super finish, K.O. slow-mo & title card',
    '',
    '## Assemble your own screen recording',
    '```bash',
    'ffmpeg -y -i raw_capture.mp4 -i bgm.mp3 -filter_complex "[1:a]volume=0.55[m]" -map 0:v -map "[m]" -shortest -c:v libx264 -pix_fmt yuv420p trailer_16x9.mp4',
    'ffmpeg -y -i trailer_16x9.mp4 -vf "crop=ih*9/16:ih,scale=720:1280" -c:a copy trailer_9x16.mp4',
    '```',
    '',
  ].join('\n');
  fs.writeFileSync(file, plan, 'utf8');
  console.log(`✅ Trailer plan written: ${path.relative(ROOT, file)}`);
}

async function handleMarketing(flags) {
  const kind = flags.kind || 'posters';
  if (!['posters', 'trailer', 'all'].includes(kind)) throw new Error(`未知的 --kind "${kind}"（posters | trailer | all）`);
  const gameCfg = readJsonSafe(path.join(ROOT, 'game.config.json'), { title: 'OPENFIGHTER EX' });
  const d = gameCfg.defaults ?? {};
  const title = flags.title || gameCfg.title || 'OPENFIGHTER EX';
  const outDir = path.resolve(ROOT, flags.out || path.join('reports', 'marketing'));
  fs.mkdirSync(outDir, { recursive: true });

  const p1 = flags.p1 || flags.fighter || d.p1Char;
  const p2 = flags.p2 || (d.p2Char !== p1 ? d.p2Char : d.p1Char);
  if (!p1 || !p2) throw new Error('還沒有角色。先用 npm run forge:new-fighter 建立，或用 --p1、--p2 指定名字');
  const stage = flags.stage || d.stageId;
  const { cast, bgmUrl, stageArt } = await loadCast([p1, p2, flags.fighter || p1], stage, kind === 'posters');

  if (kind !== 'trailer') {
    const spec = { title, url: flags.url || '', p1: cast[0], p2: cast[1], fighter: cast[2], stageArt: stageArt && fs.existsSync(stageArt) ? stageArt : null };
    execFileSync('python3', [path.join(ROOT, 'scripts', 'forge', 'render-posters.py'), '--out', outDir, '--spec', JSON.stringify(spec)], { stdio: 'inherit' });
    console.log(`✅ Posters generated in ${path.relative(ROOT, outDir) || outDir}`);
  }
  if (kind !== 'posters') {
    if (flags.mode === 'plan' || flags.mode === 'ai-video') {
      return writeTrailerPlan(outDir, title, `> 依 \`--mode ${flags.mode}\` 只產生分鏡，沒有輸出影片。`);
    }
    const missing = [!findChrome() && 'Chrome／Edge／Chromium（可用環境變數 FORGE_CHROME 指定路徑）', !hasFfmpeg() && 'ffmpeg'].filter(Boolean);
    if (missing.length) {
      console.error(`❌ 無法自動錄影，缺少：${missing.join('、')}。先改寫分鏡腳本供手動錄影。`);
      writeTrailerPlan(outDir, title, `> 這台電腦缺少 ${missing.join('、')}，所以尚未產生影片。`);
      process.exitCode = 1;
      return;
    }
    const seconds = Number(flags.seconds ?? 18);
    if (!(seconds >= 6 && seconds <= 60)) throw new Error('--seconds 需介於 6 到 60');
    console.log(`🎬 錄製 ${cast[0].name} vs ${cast[1].name}（${seconds} 秒，免 API 費用）…`);
    const res = await captureTrailer({
      outDir, p1, p2, stage, seconds, title, bgmUrl,
      p1Assist: flags.assist || d.p1Assist, p2Assist: d.p2Assist, tagline: flags.tagline || '立即開戰！',
    });
    for (const f of res.files) console.log(`✅ ${path.relative(ROOT, f)}（${(fs.statSync(f).size / 1048576).toFixed(1)} MB）`);
    if (!res.hasMusic) console.log('⚠️  找不到場地音樂，影片沒有聲音');
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const flags = parseFlags(argv.slice(1));
  if (cmd === 'concept') handleConcept(flags);
  else if (cmd === 'marketing') await handleMarketing(flags);
  else {
    console.error('Usage: node scripts/forge/concept-and-marketing.mjs <concept|marketing> [--options]');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`❌ ${err.message}`);
  process.exit(1);
});
