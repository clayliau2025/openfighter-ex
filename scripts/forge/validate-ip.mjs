import fs from 'node:fs';
import path from 'node:path';
import { ROOT, listPackIds, readJson } from './lib/packs.mjs';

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

const BLOCKLIST_PATTERNS = [
  { label: 'Pokemon', re: /\bpokemon\b|\bpokémon\b|寶可夢/i },
  { label: 'Miltank', re: /\bmiltank\b|大奶罐/i },
  { label: 'Pikachu', re: /\bpikachu\b|皮卡丘/i },
  { label: 'Gundam', re: /\bgundam\b|鋼彈/i },
  { label: 'Wing Zero', re: /wing[\s_-]*zero|飛翼零式/i },
  { label: 'Monster Hunter', re: /monster[\s_-]*hunter|魔物獵人/i },
  { label: 'Nergigante', re: /\bnergigante\b|滅盡龍/i },
  { label: 'Arkveld', re: /\barkveld\b|鎖刃龍/i },
  { label: 'Warhammer', re: /\bwarhammer\b|戰錘/i },
  { label: 'Ultramarine', re: /\bultramarine\b|極限戰士/i },
  { label: 'Demon Slayer', re: /demon[\s_-]*slayer|鬼滅之刃/i },
  { label: 'Tanjiro', re: /\btanjiro\b|炭治郎/i },
  { label: 'Crayon Shin-chan', re: /crayon[\s_-]*shin|蠟筆小新/i },
  { label: 'Buriburizaemon', re: /\bburiburizaemon\b|肥嘟嘟左衛門/i },
  { label: 'Harry Potter', re: /harry[\s_-]*potter|哈利波特/i },
  { label: 'Sectumsempra', re: /\bsectumsempra\b|撕淌三步殺/i },
  { label: 'Kameo (trademark)', re: /\bkameo\b/i },
  { label: 'King of Fighters', re: /\bkof(?:98)?\b|king of fighters|拳皇/i },
  { label: 'Marvel vs. Capcom', re: /\bmvc[23]?\b|marvel|\bcapcom\b/i },
  { label: 'Street Fighter', re: /street[\s_-]*fighter|快打旋風|\bhadou?ken\b|\bshoryuken\b|波動拳|昇龍拳/i },
  { label: 'Tekken', re: /\btekken\b|鐵拳/i },
  { label: 'Guilty Gear', re: /guilty[\s_-]*gear|聖騎士之戰/i },
  { label: 'Dragon Ball', re: /dragon[\s_-]*ball|\bkamehameha\b|七龍珠|龜派氣功/i },
  { label: 'Naruto', re: /\bnaruto\b|火影忍者/i },
  { label: 'One Piece', re: /航海王|海賊王/ },
  { label: 'Super Mario', re: /super[\s_-]*mario|瑪利歐/i },
  { label: 'Disney', re: /\bdisney\b|迪士尼/i },
  { label: 'Mortal Kombat', re: /mortal[\s_-]*kombat/i },
];

/** The engine itself is public too. This file is skipped because it holds the blocklist. */
const ENGINE_PATHS = ['README.md', 'README.en.md', 'NOTICE.md', 'CONTRIBUTING.md', 'AGENTS.md', 'docs', '.github', 'art-source', 'src', 'scripts', 'index.html', 'package.json', 'game.config.json', 'forge.config.json'];

function collectEngineFiles(out) {
  const found = [];
  for (const rel of ENGINE_PATHS) collectFiles(path.join(ROOT, rel), found);
  const self = path.join(ROOT, 'scripts', 'forge', 'validate-ip.mjs');
  out.push(...found.filter((f) => f !== self));
}

/** Packs marked public are distributed, so they are held to the same rules as the skills. */
function publicPackDirs() {
  return listPackIds()
    .filter((id) => {
      const pj = path.join(ROOT, 'packs', id, 'pack.json');
      return id === 'starter' || (fs.existsSync(pj) && readJson(pj).visibility === 'public');
    })
    .map((id) => path.join(ROOT, 'packs', id));
}

const TEXT_EXTS = new Set(['.md', '.mdc', '.json', '.ts', '.tsx', '.js', '.mjs', '.cjs', '.css', '.html', '.yml', '.yaml']);

function parseScope(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--scope' && argv[i + 1]) return argv[i + 1];
  }
  return 'skills';
}

function collectFiles(dir, out) {
  if (!fs.existsSync(dir)) return;
  const st = fs.statSync(dir);
  if (st.isFile()) {
    out.push(dir);
    return;
  }
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === 'dist') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) collectFiles(full, out);
    else if (TEXT_EXTS.has(path.extname(ent.name).toLowerCase())) out.push(full);
  }
}

function main() {
  const scope = parseScope(process.argv.slice(2));
  console.log(`\n🛡️  OpenFighter EX — Clean-Room IP & Trademark Validator (scope: ${scope})\n`);

  const files = [];
  if (scope === 'skills') {
    collectEngineFiles(files);
    for (const sk of PORTABLE_SKILLS) {
      collectFiles(path.join(ROOT, '.agents', 'skills', sk), files);
    }
    collectFiles(path.join(ROOT, 'AGENTS.md'), files);
    collectFiles(path.join(ROOT, 'CLAUDE.md'), files);
    collectFiles(path.join(ROOT, 'docs', 'SETUP_AI_PROVIDERS.md'), files);
    collectFiles(path.join(ROOT, '.claude'), files);
    collectFiles(path.join(ROOT, '.cursor'), files);
    collectFiles(path.join(ROOT, '.muse'), files);
    for (const dir of publicPackDirs()) collectFiles(dir, files);
  } else if (scope.startsWith('pack:')) {
    const packId = scope.slice('pack:'.length);
    collectFiles(path.join(ROOT, 'packs', packId), files);
  } else if (scope === 'public') {
    collectEngineFiles(files);
    for (const dir of publicPackDirs()) collectFiles(dir, files);
    collectFiles(path.join(ROOT, 'AGENTS.md'), files);
    collectFiles(path.join(ROOT, 'CLAUDE.md'), files);
    collectFiles(path.join(ROOT, 'docs', 'SETUP_AI_PROVIDERS.md'), files);
    for (const sk of PORTABLE_SKILLS) {
      collectFiles(path.join(ROOT, '.agents', 'skills', sk), files);
    }
  } else {
    console.error(`Unknown scope: ${scope} (expected skills | pack:<id> | public)`);
    process.exit(1);
  }

  const hits = [];
  for (const f of files) {
    const rel = path.relative(ROOT, f);
    const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const rule of BLOCKLIST_PATTERNS) {
        if (rule.re.test(line)) {
          hits.push({ file: rel, line: i + 1, label: rule.label, snippet: line.trim().slice(0, 120) });
        }
      }
    }
  }

  console.log(`  ℹ️  Scanned ${files.length} file(s) against ${BLOCKLIST_PATTERNS.length} trademark/IP rules`);
  if (hits.length > 0) {
    for (const h of hits) {
      console.log(`  ❌ ${h.file}:${h.line} [${h.label}] ${h.snippet}`);
    }
    console.log(`\n❌ IP validation failed (${hits.length} hit(s))\n`);
    process.exit(1);
  }
  console.log('\n✅ Clean-room IP & trademark validation passed (0 hits)!\n');
}

main();
