import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T924 (HILUM_SLICE_A §A5): ?tune panel (lazy chunk) edits live config values and exports them as JSON;
// without ?tune the chunk is never fetched. Uniform-only changes: 0 new programs.
const SHOTS = 'qa/screenshots';
const TUNE_CHUNK = /\/assets\/tunePanel-[^/]+\.js$/;

async function ready(page: Page, url: string, errors: string[], chunks: string[]): Promise<void> {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('request', (r) => TUNE_CHUNK.test(new URL(r.url()).pathname) && chunks.push(r.url()));
  await page.goto(url);
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 120_000 });
}

test('?tune: panel edits a solver + a stapling value, exports them as JSON, 0 new programs', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const errors: string[] = [];
  const chunks: string[] = [];
  await ready(page, '/?tune&view=scope&step=3', errors, chunks);
  expect(chunks.length).toBe(1);
  const programs = (): Promise<number> => page.evaluate(() => window.__perf.programs);
  const before = await programs();

  const panel = page.locator('[data-testid="tune-panel"]');
  await expect(panel).toBeVisible();
  await panel.locator('summary.tune-title').click();
  await expect(panel).toContainText('placeholder, surgeon to set');
  for (const g of ['solver', 'stapling', 'veinChain']) await panel.locator('summary', { hasText: g }).click();
  const set = async (key: string, v: string): Promise<void> => {
    const input = panel.locator(`input[data-key="${key}"]`);
    await input.fill(v);
    await input.press('Enter');
    await input.blur();
  };
  await set('solver.damping', '7.5');
  await set('stapling.closeMs', '650');
  await set('veinChain.strain.amount', '0.5'); // uniform-backed
  await set('solver.maxSpeed', '999'); // clamps to its max
  await expect(panel.locator('input[data-key="solver.maxSpeed"]')).toHaveValue('5');
  // Panel stays in the left black margin: no overlap with the centred 5:4 scope image.
  const box = await panel.boundingBox();
  const scopeLeft = (1280 - 720 * 1.25) / 2;
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(scopeLeft);
  await page.screenshot({ path: `${SHOTS}/T924-tune-panel.png` });

  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByRole('button', { name: 'Export JSON' }).click(),
  ]);
  const path = await dl.path();
  const out = JSON.parse(readFileSync(path, 'utf8')) as {
    app: string;
    version: string;
    timestamp: string;
    values: Record<string, Record<string, number>>;
  };
  expect(out.app).toBe('ThoraScope');
  expect(typeof out.version).toBe('string');
  expect(Number.isNaN(Date.parse(out.timestamp))).toBe(false);
  expect(out.values['solver']?.['damping']).toBe(7.5);
  expect(out.values['solver']?.['maxSpeed']).toBe(5);
  expect(out.values['stapling']?.['closeMs']).toBe(650);
  expect(out.values['veinChain']?.['strain.amount']).toBe(0.5);

  await panel.getByRole('button', { name: 'Reset solver' }).click();
  await expect(panel.locator('input[data-key="solver.damping"]')).toHaveValue('5');
  await page.waitForTimeout(500); // a few frames with the changed uniforms
  expect(await programs()).toBe(before);
  expect(errors).toEqual([]);
});

test('without ?tune the tune chunk is never fetched and no panel mounts', async ({ page }) => {
  const errors: string[] = [];
  const chunks: string[] = [];
  await ready(page, '/?op=lobectomy', errors, chunks);
  await page.waitForTimeout(500);
  expect(chunks).toEqual([]);
  await expect(page.locator('[data-testid="tune-panel"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});
