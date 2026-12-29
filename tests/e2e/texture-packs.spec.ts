import { expect, test } from '@playwright/test';

// T986 (HILUM_SLICE_B §B1, Q12): each quality tier requests only its own texture pack (Low 1k; Medium/High/Ultra
// 2k), parses every set and reaches "ready".
const PACK = /\/models\/tex_\w+\.glb(\?|$)/;
const TIERS = [
  ['low', 'tex_1k.glb'],
  ['medium', 'tex_2k.glb'],
  ['high', 'tex_2k.glb'],
  ['ultra', 'tex_2k.glb'],
] as const;

for (const [tier, file] of TIERS)
  test(`?quality=${tier} fetches ${file} only`, async ({ page }) => {
    test.setTimeout(240_000);
    const packs: string[] = [];
    const log: string[] = [];
    const errors: string[] = [];
    page.on('request', (r) => PACK.test(r.url()) && packs.push(new URL(r.url()).pathname));
    page.on('console', (m) => m.text().startsWith('[texpack]') && log.push(m.text()));
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`/?op=lobectomy&quality=${tier}`);
    await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 180_000 });
    expect(errors).toEqual([]);
    expect(packs).toEqual([`/models/${file}`]);
    expect(log.join('\n')).toMatch(new RegExp(`${file}: \\d+ sets \\(${tier}\\)`));
  });
