import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function tryCmd(cmd, args) {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    return { ok: true, out: out.split('\n')[0] };
  } catch (err) {
    return { ok: false, out: err?.message ?? String(err) };
  }
}

function parseEnvFile(filePath) {
  const map = new Map();
  if (!fs.existsSync(filePath)) return map;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim();
    if (v) map.set(k, true);
  }
  return map;
}

function main() {
  console.log('\n🩺 OpenFighter EX — Environment & Privacy Doctor\n');
  let hardFail = false;

  // 1. Node.js
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (nodeMajor >= 22) {
    console.log(`  ✅ Node.js        v${process.versions.node} (>= 22)`);
  } else {
    console.log(`  ❌ Node.js        v${process.versions.node} (requires >= 22)`);
    hardFail = true;
  }

  // 2. Python 3 + Pillow
  const py = tryCmd('python3', ['--version']);
  if (py.ok) {
    console.log(`  ✅ Python 3       ${py.out}`);
  } else {
    console.log('  ❌ Python 3       not found (required for sprite/VFX chroma-keying)');
    hardFail = true;
  }

  const pil = tryCmd('python3', ['-c', 'import PIL; print(PIL.__version__)']);
  if (pil.ok) {
    console.log(`  ✅ Pillow (PIL)   ${pil.out}`);
  } else {
    console.log('  ❌ Pillow (PIL)   not installed — fix: pip3 install Pillow');
    hardFail = true;
  }

  // 3. ffmpeg (recommended for audio mastering & gameplay trailer)
  const ff = tryCmd('ffmpeg', ['-version']);
  if (ff.ok) {
    console.log(`  ✅ ffmpeg         ${ff.out}`);
  } else {
    console.log('  ⚠️  ffmpeg         not found (optional; needed for voice mastering & video trailers)');
  }

  // 4. .gitignore privacy guard
  const giPath = path.join(ROOT, '.gitignore');
  const gi = fs.existsSync(giPath) ? fs.readFileSync(giPath, 'utf8') : '';
  const requiredRules = ['.env', 'raw-photos/', 'reports/', 'packs/my-pack/'];
  const missingRules = requiredRules.filter((r) => !gi.includes(r));
  if (missingRules.length === 0) {
    console.log('  ✅ .gitignore     protects .env*, raw-photos/, reports/, packs/my-pack/');
  } else {
    console.log(`  ⚠️  .gitignore     missing rules: ${missingRules.join(', ')}`);
  }

  // 4b. forge.config.json provider summary
  const forgeCfgPath = path.join(ROOT, 'forge.config.json');
  if (fs.existsSync(forgeCfgPath)) {
    try {
      const fc = JSON.parse(fs.readFileSync(forgeCfgPath, 'utf8'));
      const p = fc.providers ?? {};
      console.log(
        `  ✅ forge.config   agent=${fc.agentPlatform} visibility=${fc.visibility} (img=${p.image}, voice=${p.voice}, bgm=${p.bgm}, video=${p.video})`
      );
    } catch {
      console.log('  ⚠️  forge.config   invalid JSON (run `npm run setup`)');
    }
  } else {
    console.log('  ⚪ forge.config   not created yet (run `npm run setup`)');
  }

  // 5. Optional API Keys (never prints values!)
  const envLocal = parseEnvFile(path.join(ROOT, '.env.local'));
  const envDot = parseEnvFile(path.join(ROOT, '.env'));
  const keys = [
    ['GEMINI_API_KEY', 'free fallback: agent-native / edge-tts / manual'],
    ['OPENAI_API_KEY', 'optional alternative for image/TTS/video'],
    ['FAL_KEY', 'optional alternative for image/video'],
    ['ELEVENLABS_API_KEY', 'optional alternative for TTS'],
    ['CLOUDFLARE_API_TOKEN', 'needed only for automated CF deploy (or use wrangler login)'],
  ];

  console.log('\n🔑 Optional Provider Keys (.env.local / environment):');
  for (const [k, note] of keys) {
    const present = Boolean(process.env[k]) || envLocal.has(k) || envDot.has(k);
    console.log(present ? `  ✅ ${k.padEnd(22)} configured` : `  ⚪ ${k.padEnd(22)} not set (${note})`);
  }

  console.log('');
  if (hardFail) {
    console.log('❌ Core requirement missing. Fix items marked ❌ above.\n');
    process.exit(1);
  }
  console.log('✅ All core requirements ready!\n');
}

main();
