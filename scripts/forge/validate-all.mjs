import { spawn } from 'node:child_process';
import path from 'node:path';

const ROOT = process.cwd();

const GATES = [
  { name: 'schema', script: 'validate-schema.mjs', args: [] },
  { name: 'assets', script: 'validate-assets.mjs', args: [] },
  { name: 'balance', script: 'validate-balance.mjs', args: [] },
  { name: 'combat', script: 'validate-combat.mjs', args: [] },
  { name: 'ip (engine + skills + public packs)', script: 'validate-ip.mjs', args: ['--scope', 'skills'] },
  { name: 'privacy', script: 'validate-privacy.mjs', args: [] },
];

/** The gates only read files, so they run side by side; output is printed gate by gate. */
function runGate(gate) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'forge', gate.script), ...gate.args], { cwd: ROOT });
    const chunks = [];
    child.stdout.on('data', (c) => chunks.push(c));
    child.stderr.on('data', (c) => chunks.push(c));
    child.on('error', (err) => resolve({ name: gate.name, ok: false, output: String(err) }));
    child.on('close', (code) => resolve({ name: gate.name, ok: code === 0, output: Buffer.concat(chunks).toString('utf8') }));
  });
}

async function main() {
  console.log('\n============================================================');
  console.log('  OpenFighter EX — Full 6-Gate Quality Validation Suite');
  console.log('============================================================');

  const results = [];
  for (const pending of GATES.map(runGate)) {
    const res = await pending;
    process.stdout.write(res.output);
    results.push(res);
  }

  console.log('------------------------------------------------------------');
  console.log('  SUMMARY');
  console.log('------------------------------------------------------------');
  for (const r of results) console.log(`  ${r.ok ? '✅ PASS' : '❌ FAIL'}  ${r.name}`);
  console.log('------------------------------------------------------------\n');
  if (results.some((r) => !r.ok)) process.exit(1);
}

main();
