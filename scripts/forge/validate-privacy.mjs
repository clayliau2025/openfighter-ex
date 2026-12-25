import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const REQUIRED_GITIGNORE = [
  '.env',
  'raw-photos/',
  'reports/',
  '.forge-backups/',
  'packs/private-',
  'packs/my-pack/',
];

const FORBIDDEN_TRACKED_PATTERNS = [
  /(^|\/)\.env(\.(?!example$).+)?$/,
  /^raw-photos\//,
  /^reports\//,
  /^\.forge-backups\//,
  /^packs\/private-/,
  /^packs\/my-pack\//,
];

const SECRET_PREFIX_PATTERNS = [
  { label: 'Google/Gemini API Key prefix', re: /AIza[0-9A-Za-z_-]{30,}/ },
  { label: 'OpenAI/Secret Key prefix', re: /\bsk-[0-9A-Za-z_-]{20,}/ },
];

function hasExif(buf) {
  return buf.includes('Exif\0\0') || (buf.toString('latin1', 1, 4) === 'PNG' && buf.includes('eXIf')) ||
    (buf.toString('latin1', 8, 12) === 'WEBP' && buf.includes('EXIF'));
}

function main() {
  console.log('\n🔒 OpenFighter EX — Privacy & Secret Hygiene Validator\n');
  const errors = [];

  // 1. .gitignore checks
  const giPath = path.join(ROOT, '.gitignore');
  const gi = fs.existsSync(giPath) ? fs.readFileSync(giPath, 'utf8') : '';
  for (const rule of REQUIRED_GITIGNORE) {
    if (!gi.includes(rule)) {
      errors.push(`[.gitignore] missing protection rule: ${rule}`);
    }
  }
  if (errors.length === 0) {
    console.log('  ✅ .gitignore contains all required privacy exclusions');
  }

  // 2. Tracked file checks
  let tracked = [];
  try {
    const raw = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' });
    tracked = raw.split(/\r?\n/).filter(Boolean);
  } catch {
    console.log('  ⚠️  git ls-files unavailable; skipping tracked file scan');
  }

  for (const rel of tracked) {
    for (const pat of FORBIDDEN_TRACKED_PATTERNS) {
      if (pat.test(rel)) {
        errors.push(`[git] forbidden private file is tracked: ${rel}`);
      }
    }
  }
  console.log(`  ✅ Checked ${tracked.length} tracked path(s) for private folders/.env`);

  // 3. Scan config files for accidentally committed API key values
  const scanCandidates = [
    'game.config.json',
    'forge.config.json',
    '.env.example',
    'docs/SETUP_AI_PROVIDERS.md',
  ];
  for (const rel of tracked) {
    if (/^packs\/[^/]+\/.*\.json$/.test(rel)) scanCandidates.push(rel);
  }
  for (const rel of scanCandidates) {
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full)) continue;
    const text = fs.readFileSync(full, 'utf8');
    for (const pat of SECRET_PREFIX_PATTERNS) {
      if (pat.re.test(text)) {
        errors.push(`[secret] possible ${pat.label} detected in ${rel}`);
      }
    }
  }
  console.log(`  ✅ Scanned ${scanCandidates.length} config/doc file(s) for API key prefixes`);

  // 4. Private packs and photo metadata must not reach the repository
  const images = tracked.filter((rel) => /^packs\/.*\.(png|jpe?g|webp)$/i.test(rel));
  for (const rel of images) {
    const full = path.join(ROOT, rel);
    if (fs.existsSync(full) && hasExif(fs.readFileSync(full))) {
      errors.push(`[exif] photo metadata (possible GPS) in ${rel} — run npm run forge:scrub-exif`);
    }
  }
  for (const rel of tracked.filter((r) => /^packs\/[^/]+\/pack\.json$/.test(r))) {
    const full = path.join(ROOT, rel);
    if (fs.existsSync(full) && JSON.parse(fs.readFileSync(full, 'utf8')).visibility === 'private') {
      errors.push(`[git] private pack is tracked: ${path.dirname(rel)}/`);
    }
  }
  console.log(`  ✅ Checked ${images.length} tracked pack image(s) for photo metadata`);

  for (const e of errors) console.log(`  ❌ ${e}`);
  console.log('');
  if (errors.length > 0) {
    console.log(`❌ Privacy validation failed (${errors.length} error(s))\n`);
    process.exit(1);
  }
  console.log('✅ Privacy & secret hygiene validation passed!\n');
}

main();
