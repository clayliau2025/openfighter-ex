import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';

const OUT_PATH = path.resolve(process.cwd(), 'src/__tests__/fixtures/golden_baseline.json');

async function main() {
  const srv = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });
  try {
    const mod = await srv.ssrLoadModule('/src/__tests__/helpers/goldenBaseline.ts');
    const snap = mod.computeGoldenSnapshot();
    fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
    fs.writeFileSync(OUT_PATH, JSON.stringify(snap, null, 2) + '\n', 'utf8');
    console.log(`[golden] Saved ${path.relative(process.cwd(), OUT_PATH)}: ${Object.keys(snap.fighters).length} fighters, ${Object.keys(snap.matches).length} matches`);
  } finally {
    await srv.close();
  }
}

main().catch((err) => {
  console.error('[golden] ERROR:', err);
  process.exit(1);
});
