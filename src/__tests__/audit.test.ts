import { describe, expect, it } from 'vitest';
import { neutralizeMarkup } from '../packs/safeText';

describe('release audit regressions', () => {
  it('keeps manifest text from opening tags or attributes', () => {
    const out = JSON.stringify(neutralizeMarkup({ name: '<img src=x onerror=alert(1)>', skills: [{ name: '" onmouseover="x' }], hp: 1000 }));
    expect(out).not.toMatch(/[<>]|\\"/);
    expect(JSON.parse(out).hp).toBe(1000);
  });
});
