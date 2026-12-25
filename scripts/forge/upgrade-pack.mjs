import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function upgradeJson(filePath, mutator) {
  if (!fs.existsSync(filePath)) return false;
  const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const changed = mutator(data);
  if (changed) {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  }
  return changed;
}

function main() {
  console.log('\n🔄 OpenFighter EX — Pack Schema Upgrader (v1)\n');
  const packsDir = path.join(ROOT, 'packs');
  if (!fs.existsSync(packsDir)) {
    console.log('  ✅ No external packs/ directory found — nothing to upgrade.\n');
    return;
  }

  spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'forge', 'undo.mjs'), '--snapshot', '--label', 'pre_upgrade'], {
    cwd: ROOT,
    stdio: 'inherit',
  });

  let updated = 0;
  for (const pack of fs.readdirSync(packsDir)) {
    const pDir = path.join(packsDir, pack);
    if (!fs.statSync(pDir).isDirectory()) continue;

    if (
      upgradeJson(path.join(pDir, 'pack.json'), (pj) => {
        let ch = false;
        if (pj.packSchemaVersion !== 1) { pj.packSchemaVersion = 1; ch = true; }
        if (!pj.license) { pj.license = 'UNLICENSED-PRIVATE'; ch = true; }
        return ch;
      })
    ) updated++;

    const fDir = path.join(pDir, 'fighters');
    if (fs.existsSync(fDir)) {
      for (const fid of fs.readdirSync(fDir)) {
        if (
          upgradeJson(path.join(fDir, fid, 'fighter.json'), (fj) => {
            let ch = false;
            if (fj.packSchemaVersion !== 1) { fj.packSchemaVersion = 1; ch = true; }
            if (!fj.scaling) { fj.scaling = { dmgMult: 1, guardMult: 1, reachMult: 1 }; ch = true; }
            return ch;
          })
        ) updated++;
      }
    }

    const sDir = path.join(pDir, 'stages');
    if (fs.existsSync(sDir)) {
      for (const sid of fs.readdirSync(sDir)) {
        if (
          upgradeJson(path.join(sDir, sid, 'stage.manifest.json'), (sm) => {
            let ch = false;
            if (sm.packSchemaVersion !== 1) { sm.packSchemaVersion = 1; ch = true; }
            if (!sm.topFill) { sm.topFill = '#0b1020'; ch = true; }
            return ch;
          })
        ) updated++;
      }
    }

    const aDir = path.join(pDir, 'assists');
    if (fs.existsSync(aDir)) {
      for (const aid of fs.readdirSync(aDir)) {
        if (
          upgradeJson(path.join(aDir, aid, 'assist.json'), (aj) => {
            if (aj.packSchemaVersion !== 1) { aj.packSchemaVersion = 1; return true; }
            return false;
          })
        ) updated++;
      }
    }
  }

  console.log(`\n✅ Upgrade complete (${updated} manifest(s) updated).\n`);
}

main();
