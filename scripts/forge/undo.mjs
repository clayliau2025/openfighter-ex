import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const TARGETS = ['game.config.json', 'forge.config.json', 'packs'];
const META = 'snapshot.json';
const BEFORE_UNDO = 'before_undo';
const KEEP = 20;

function parseFlags(argv) {
  const out = { root: process.cwd(), label: 'manual', mode: 'snapshot' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--snapshot') out.mode = 'snapshot';
    else if (a === '--list') out.mode = 'list';
    else if (a === '--restore') {
      out.mode = 'restore';
      if (argv[i + 1] && !argv[i + 1].startsWith('--')) out.target = argv[++i];
    } else if (a === '--label' && argv[i + 1]) out.label = argv[++i].replace(/[^a-zA-Z0-9_-]/g, '_');
    else if (a === '--dir' && argv[i + 1]) out.root = path.resolve(argv[++i]);
  }
  return out;
}

function hashTargets(root) {
  const h = createHash('sha256');
  const walk = (abs, rel) => {
    if (!fs.existsSync(abs)) return;
    if (fs.statSync(abs).isDirectory()) {
      for (const n of fs.readdirSync(abs).sort()) walk(path.join(abs, n), `${rel}/${n}`);
    } else {
      h.update(rel).update('\0').update(fs.readFileSync(abs));
    }
  };
  for (const t of TARGETS) walk(path.join(root, t), t);
  return h.digest('hex');
}

function listSnapshots(backupRoot) {
  if (!fs.existsSync(backupRoot)) return [];
  return fs
    .readdirSync(backupRoot)
    .filter((n) => fs.statSync(path.join(backupRoot, n)).isDirectory())
    .sort();
}

function createSnapshot(root, label) {
  const backupRoot = path.join(root, '.forge-backups');
  const name = `${new Date().toISOString().replace(/[:.]/g, '-')}_${label}`;
  const dst = path.join(backupRoot, name);
  fs.mkdirSync(dst, { recursive: true });
  const present = TARGETS.filter((rel) => fs.existsSync(path.join(root, rel)));
  for (const rel of present) fs.cpSync(path.join(root, rel), path.join(dst, rel), { recursive: true });
  fs.writeFileSync(path.join(dst, META), JSON.stringify({ present }, null, 2) + '\n', 'utf8');
  const snaps = listSnapshots(backupRoot);
  for (const old of snaps.slice(0, Math.max(0, snaps.length - KEEP))) {
    fs.rmSync(path.join(backupRoot, old), { recursive: true, force: true });
  }
  console.log(`✅ Snapshot saved: .forge-backups/${name}`);
  return name;
}

function restoreSnapshot(root, targetName) {
  const backupRoot = path.join(root, '.forge-backups');
  const snaps = listSnapshots(backupRoot);
  if (targetName && !snaps.includes(targetName)) {
    console.error(`❌ Snapshot not found: ${targetName}\n   npm run forge:undo -- --list`);
    process.exit(1);
  }
  // Without a name, continue backwards from the snapshot that equals the current files (after an earlier undo),
  // or from the newest one, so running undo repeatedly keeps moving further into the past.
  let chosen = targetName;
  if (!chosen) {
    const current = hashTargets(root);
    const history = snaps
      .filter((n) => !n.endsWith(`_${BEFORE_UNDO}`))
      .reverse()
      .map((name) => ({ name, hash: hashTargets(path.join(backupRoot, name)) }));
    const here = history.findIndex((h) => h.hash === current);
    chosen = history.slice(here + 1).find((h) => h.hash !== current)?.name;
  }
  if (!chosen) {
    console.error('❌ 沒有更早的快照可以復原（No earlier snapshot to restore）');
    process.exit(1);
  }

  // Read the chosen snapshot into a staging copy first: pruning below may delete it.
  const staging = fs.mkdtempSync(path.join(backupRoot, '.staging-'));
  fs.cpSync(path.join(backupRoot, chosen), staging, { recursive: true });
  try {
    const safety = createSnapshot(root, BEFORE_UNDO);
    const metaPath = path.join(staging, META);
    const present = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, 'utf8')).present : null;
    for (const rel of TARGETS) {
      const src = path.join(staging, rel);
      const dst = path.join(root, rel);
      if (fs.existsSync(src)) {
        fs.rmSync(dst, { recursive: true, force: true });
        fs.cpSync(src, dst, { recursive: true });
      } else if (present) {
        // The snapshot recorded that this did not exist yet (e.g. undoing the very first new fighter).
        fs.rmSync(dst, { recursive: true, force: true });
      }
    }
    console.log(`✅ Restored snapshot: .forge-backups/${chosen}`);
    console.log(`   復原前的狀態已保留，可用此指令取回：npm run forge:undo -- ${safety}`);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function main() {
  const flags = parseFlags(process.argv.slice(2));
  if (flags.mode === 'list') {
    const snaps = listSnapshots(path.join(flags.root, '.forge-backups'));
    console.log(snaps.length ? snaps.join('\n') : '(no snapshots yet)');
  } else if (flags.mode === 'restore') {
    restoreSnapshot(flags.root, flags.target);
  } else {
    createSnapshot(flags.root, flags.label);
  }
}

main();
