import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeGoldenSnapshot, type GoldenSnapshot } from './helpers/goldenBaseline';

const BASELINE = path.resolve(process.cwd(), 'src/__tests__/fixtures/golden_baseline.json');
const HINT = 'Fights no longer play out as before. If you meant to change that, run `npm run test:golden` and commit the new baseline.';

/** Any change to how a fight plays out shows up here, even when every other test still passes. */
describe('golden baseline', () => {
  const baseline = JSON.parse(fs.readFileSync(BASELINE, 'utf8')) as GoldenSnapshot;
  const current = computeGoldenSnapshot();

  it.each(['version', 'fighters', 'partners', 'scripted', 'matches'] as const)('%s are unchanged', (part) => {
    expect(current[part], HINT).toEqual(baseline[part]);
  });
});
