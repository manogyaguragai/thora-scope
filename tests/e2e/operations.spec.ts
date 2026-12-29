import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// The start page offers both operations and loads only the one that is picked.
test.use({ viewport: { width: 1280, height: 720 } });
const READY = { timeout: 120_000 };
const ready = (page: Page): Promise<unknown> =>
  page.waitForFunction(() => window.__perf?.ready === true, null, READY);
const watch = (page: Page): string[] => {
  const paths: string[] = [];
  page.on('request', (r) => paths.push(new URL(r.url()).pathname));
  return paths;
};
const LOBECTOMY_FILES = /thorax_sim|\/main-|wireM|narration|basis_transcoder/;

test('bare URL shows the chooser and downloads no operation', async ({ page }) => {
  const paths = watch(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.locator('#chooser')).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#chooser a')).toHaveCount(2);
  expect(paths.filter((p) => LOBECTOMY_FILES.test(p) || /\/models\/|\/bullectomy-/.test(p))).toEqual([]);
  await page.keyboard.press('Tab');
  await expect(page.locator('#chooser a[data-op=lobectomy]')).toBeFocused();
  await page.screenshot({ path: 'qa/screenshots/chooser.png' });
  expect(errors).toEqual([]);
});

test('bullectomy: loads its own files only, plays by mouse, compiles nothing after ready', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  const paths = watch(page);
  await page.click('#chooser a[data-op=bullectomy]');
  await ready(page);
  await expect(page).toHaveURL(/op=bullectomy/);
  await expect(page.locator('#loading')).toHaveCount(0);
  expect(paths.filter((p) => LOBECTOMY_FILES.test(p))).toEqual([]);
  expect(paths.filter((p) => p === '/models/bullectomy.bin')).toHaveLength(1);
  const programs = await page.evaluate(() => window.__bull?.renderer.info.programs?.length);

  /** Screen point of a world position, or of a point on the staple line. */
  const at = (p: { w?: [number, number, number]; across?: number }): Promise<[number, number]> =>
    page.evaluate(({ w, across }) => {
      const b = window.__bull;
      if (!b) throw new Error('__bull missing');
      const { P0, u } = b.sim.line;
      const q = P0.clone();
      if (w) q.set(...w);
      else q.addScaledVector(u, across ?? 0);
      q.project(b.view.camera);
      const r = b.renderer.domElement.getBoundingClientRect();
      return [r.left + ((q.x + 1) / 2) * r.width, r.top + ((1 - q.y) / 2) * r.height];
    }, p);
  type State = NonNullable<typeof window.__bull>['sim']['state'];
  const until = async (p: Parameters<typeof at>[0], ok: (s: State) => boolean): Promise<void> => {
    await expect
      .poll(
        async () => {
          await page.mouse.move(...(await at(p)));
          return ok((await page.evaluate(() => window.__bull?.sim.state)) as unknown as State);
        },
        { timeout: 60_000, intervals: [100] },
      )
      .toBe(true);
  };
  const action = page.locator('.bull-action');
  const fire = async (across: number): Promise<void> => {
    await page.mouse.down(); // close
    await page.mouse.up();
    await expect(action).toHaveText('Hold to fire', { timeout: 60_000 });
    await page.mouse.down();
    await expect(action).toHaveText('Open jaws', { timeout: 60_000 });
    await page.mouse.up();
    await expect(action).toBeEnabled({ timeout: 60_000 });
    await page.mouse.move(...(await at({ across })));
    await page.mouse.down(); // open
    await page.mouse.up();
  };

  await until({ w: [0.346, 0.0015, 1.122] }, (s) => s.tip.x > 0.34);
  await expect(action).toBeEnabled({ timeout: 60_000 });
  await page.mouse.down();
  await page.mouse.up();
  await until({ w: [0.3625, -0.002, 1.1555] }, (s) => s.held && s.lift > 0.97);
  await page.screenshot({ path: 'qa/screenshots/bullectomy-lift.png' });
  await page.keyboard.press('2');
  await until({ across: 0.018 }, (s) => s.across > 0.007);
  await fire(0.018);
  await until({ across: -0.09 }, (s) => s.loaded);
  await until({ across: 0.043 }, (s) => s.across > 0.029 && s.opened >= 1);
  await fire(0.043);
  await until({ w: [0.33, -0.03, 1.185] }, (s) => s.done);
  await expect(page.getByRole('heading', { name: 'Wedge resected' })).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: 'qa/screenshots/bullectomy-done.png' });
  expect(await page.evaluate(() => window.__bull?.renderer.info.programs?.length)).toBe(programs);
  await page.getByRole('button', { name: 'Start again' }).click();
  expect(await page.evaluate(() => window.__bull?.sim.state.phase)).toBe(0);
  expect(errors).toEqual([]);
});

test('lobectomy: chosen from the start page it loads none of the bullectomy; header link returns', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.goto('/?quality=low');
  const paths = watch(page);
  await page.click('#chooser a[data-op=lobectomy]');
  await ready(page);
  const url = new URL(page.url());
  expect(url.searchParams.get('op')).toBe('lobectomy');
  expect(url.searchParams.get('quality')).toBe('low');
  expect(paths.filter((p) => /\/bullectomy/.test(p))).toEqual([]);
  await page.getByRole('link', { name: 'All operations' }).click();
  await expect(page.locator('#chooser')).toBeVisible();
});

test('older lobectomy links still open the lobectomy', async ({ page }) => {
  await page.goto('/?view=scope&step=3&holdload');
  await expect(page.locator('#loading')).toBeVisible();
  await expect(page.locator('#chooser')).toBeHidden();
  await expect(page.locator('#loading .subtitle:visible')).toHaveText(
    'VATS right middle lobectomy simulator',
  );
});

test('bullectomy load failure shows the error card', async ({ page }) => {
  await page.route('**/models/bullectomy.bin', (r) => r.fulfill({ status: 500 }));
  await page.goto('/?op=bullectomy');
  await expect(page.locator('#load-error')).toBeVisible();
  await expect(page.locator('#load-error-msg')).toContainText('HTTP 500');
});
