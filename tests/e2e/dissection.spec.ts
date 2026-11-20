import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T1000 (Hilum slice §B4e): peanut strokes → dissection masks + vein freedom → reflection limit. Practice mode with the
// practice gate lifted (actions just apply; getMode() is still 'practice', so the free-window rule is live):
// (1) the grasper's pull on retract_hilum holds at the intact limit (0.30), the over-pull warning shows, nothing is
// logged; (2) scripted strokes over the veins (the real sample path) raise the shares and the limit; (3) the stapler is
// refused round the vein until a free window exists, then accepted and fires; the limit does not jump at the division.
// 0 new programs after ready.
const VEIN = 'middle_lobe_vein';
const V4: string = 'middle_lobe_vein_V4';
const V5: string = 'middle_lobe_vein_V5';
const RML = 'lung_middle_lobe_right';
const INF = 'port_inferior_8ICS';
const FIRE_MS = 2500;

const place = (page: Page, id: string, target: string, sub?: string, port?: string): Promise<string> =>
  page.evaluate(
    ([i, t, s, p]) => window.__sim.placeTool?.(i as string, t as string, s, p) ?? 'no helper',
    [id, target, sub, port],
  );
const status = (page: Page) =>
  page.evaluate(() => {
    const d = window.__sim.m4?.dissection;
    return {
      limit: d?.limit ?? -1,
      veinShare: d?.veinShare ?? -1,
      totalShare: d?.totalShare ?? -1,
      hilum: window.__sim.state.retract_hilum,
      warning: document.querySelector<HTMLElement>('.strain-warning:not([hidden])')?.dataset.kind ?? null,
      window: d?.freedom?.hasWindow(0) ?? false,
    };
  });
/** Pointer drag on the canvas from its centre, `px` along screen direction (dx, dy). */
const drag = (page: Page, dx: number, dy: number, px: number): Promise<void> =>
  page.evaluate(
    ([ux, uy, d]) => {
      const c = document.querySelector('canvas') as HTMLCanvasElement;
      const [x0, y0] = [c.clientWidth / 2, c.clientHeight / 2];
      for (let i = 0; i <= 20; i++)
        c.dispatchEvent(
          new PointerEvent('pointermove', {
            clientX: x0 + (ux * d * i) / 20,
            clientY: y0 + (uy * d * i) / 20,
          }),
        );
    },
    [dx, dy, px] as const,
  );
const centre = (page: Page): Promise<void> => drag(page, 0, 0, 0);
const complications = (page: Page): Promise<number> =>
  page.evaluate(
    () =>
      (window.__sim.m5?.engine?.log ?? []).filter((e) => e.type === 'error').length +
      (window.__sim.m5?.complications?.log.length ?? 0),
  );

test('T1000 dissection: limit holds the pull, strokes raise it, stapler needs a free window', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?mode=practice&view=scope&step=2');
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 120_000 });
  await page.waitForFunction(() => window.__sim.m5?.engine != null, null, { timeout: 30_000 });
  const programs = (): Promise<number> => page.evaluate(() => window.__perf.programs);
  const before = await programs();
  await page.evaluate(() => {
    const { m4, state: s } = window.__sim;
    if (m4) m4.gate = null; // actions apply; the mode stays practice (free-window rule live)
    s.retract_hilum = s.retract_RML_lateral = s.retract_fissure = 0;
    s.deflate_RUL = s.deflate_RML = s.deflate_RLL = 1;
  });
  expect(await page.evaluate(() => window.__sim.m3?.moveScope('port_anterior_5ICS'))).toBe(true);
  await page.waitForFunction(() => window.__sim.m4?.occupancy.scopePort === 'port_anterior_5ICS');
  const s0 = await status(page);
  expect(s0.limit).toBeCloseTo(0.3, 3);
  const log0 = await complications(page);

  // (1) Over-pull: grasp the middle lobe and drag hard in each screen direction; retract_hilum never passes 0.30.
  let best = 0;
  let warned = false;
  for (const [dx, dy] of [
    [0, -1],
    [0, 1],
    [-1, 0],
    [1, 0],
    [-0.7, -0.7],
    [0.7, -0.7],
    [-0.7, 0.7],
    [0.7, 0.7],
  ] as const) {
    expect(await place(page, 'grasper', RML, 'retractor', INF)).toBe('ok');
    await centre(page);
    expect(await page.evaluate(() => window.__sim.m4?.press(true))).toBe('ok');
    await drag(page, dx, dy, 600);
    await page.waitForTimeout(200);
    const s = await status(page);
    best = Math.max(best, s.hilum);
    expect(s.hilum).toBeLessThanOrEqual(0.3 + 1e-6);
    if (s.warning === 'overPull') {
      warned = true;
      await page.screenshot({ path: 'qa/screenshots/t1000-overpull.png' });
      break;
    }
    await page.evaluate(() => (window.__sim.m4?.press(false), window.__sim.m4?.releaseHold()));
    await page.waitForTimeout(1200); // the grip lets go and the lobe eases back
  }
  console.log(`T1000 over-pull: best retract_hilum ${best.toFixed(3)}, warning ${warned}`);
  expect(warned).toBe(true);
  expect(best).toBeCloseTo(0.3, 2);
  // Held past the limit the warning stays; letting go (Shift+G) eases the pull back under it.
  await page.evaluate(() => (window.__sim.m4?.press(false), window.__sim.m4?.releaseHold()));
  await page.waitForTimeout(1500);
  expect((await status(page)).warning).toBeNull();
  expect(await complications(page)).toBe(log0); // no tear, bleed or logged complication

  // (2) Scripted peanut strokes over the branches (sheet then fat, Q23 vein-near share) raise shares + limit.
  const n = await page.evaluate(
    ([a, b]) => {
      const d = window.__sim.m4?.dissection;
      return (d?.scriptStrokes(a, ['sheet'], 0, 1) ?? 0) + (d?.scriptStrokes(b, ['sheet'], 0, 1) ?? 0);
    },
    [V4, V5] as const,
  );
  await page.waitForTimeout(400);
  const s2 = await status(page);
  console.log(`T1000 strokes ${n}: ${JSON.stringify(s2)}`);
  expect(n).toBeGreaterThan(0);
  expect(s2.veinShare).toBeGreaterThan(0);
  expect(s2.limit).toBeGreaterThan(0.3);
  expect(s2.limit).toBeLessThanOrEqual(0.55);

  // (3) Stapler round the trunk: refused (no free window), warning shown, nothing logged.
  expect(await place(page, 'stapler', VEIN, 'vascular-curved', INF)).toBe('ok');
  expect(await page.evaluate(() => window.__sim.m4?.press(true))).toBe('no-free-window');
  await page.evaluate(() => window.__sim.m4?.press(false));
  expect((await status(page)).warning).toBe('noFreeWindow');
  await page.screenshot({ path: 'qa/screenshots/t1000-no-free-window.png' });
  expect(await complications(page)).toBe(log0);
  // Front only: still refused. Then sides + behind: a free window, accepted.
  await page.evaluate((v) => window.__sim.m4?.dissection.scriptStrokes(v, ['front']), VEIN);
  expect(await page.evaluate(() => window.__sim.m4?.dissection.freedom?.hasWindow(0))).toBe(false);
  await page.evaluate((v) => window.__sim.m4?.dissection.scriptStrokes(v, ['left', 'right', 'behind']), VEIN);
  await page.waitForTimeout(300);
  expect((await status(page)).window).toBe(true);
  const preLimit = (await status(page)).limit;
  // The passage behind the vein (peanut, T844), then the stapler.
  expect(await place(page, 'peanut', VEIN, undefined, 'port_anterosuperior_3ICS')).toBe('ok');
  await page.evaluate(() => (window.__sim.m4?.press(true), window.__sim.m4?.press(false)));
  expect(await place(page, 'stapler', VEIN, 'vascular-curved', INF)).toBe('ok');
  expect(await page.evaluate(() => window.__sim.m4?.press(true))).toBe('ok');
  await page.evaluate(() => window.__sim.m4?.press(false));
  await page.waitForFunction((v) => window.__sim.m4?.flags.has(`divided:${v}`), VEIN, { timeout: 30_000 });
  await page.waitForTimeout(FIRE_MS);
  const s3 = await status(page);
  console.log(`T1000 divided: limit ${preLimit.toFixed(3)} → ${s3.limit.toFixed(3)}`);
  expect(s3.limit).toBeCloseTo(preLimit, 3); // Q20: no jump at the division
  expect(s3.warning).toBeNull();
  // After the division the limit rises only as the remaining fascia is cleared.
  await page.evaluate(
    ([a, b]) => {
      const d = window.__sim.m4?.dissection;
      d?.scriptStrokes(a, ['sheet'], 0, 1, 6);
      d?.scriptStrokes(b, ['sheet'], 0, 1, 6);
    },
    [V4, V5] as const,
  );
  await page.waitForTimeout(400);
  const s4 = await status(page);
  console.log(`T1000 after more clearing: ${JSON.stringify(s4)}`);
  expect(s4.limit).toBeGreaterThanOrEqual(s3.limit);
  expect(await complications(page)).toBe(log0);
  // Stroke cost (headless, Low preset): one sample (two mask strokes + mirror + freedom bins), and a frame's p95 while
  // a peanut-like stroke runs once per frame.
  const cost = await page.evaluate(async () => {
    const d = window.__sim.m4?.dissection;
    const tip = window.__sim.m4?.control.tipPos.clone();
    if (!d || !tip) return null;
    const t0 = performance.now();
    for (let i = 0; i < 30; i++) d.sample(tip.setX(tip.x + 0.0002), tip);
    const sampleMs = (performance.now() - t0) / 30;
    d.lift();
    const dts: number[] = [];
    let last = performance.now();
    for (let i = 0; i < 60; i++) {
      d.sample(tip.setX(tip.x - 0.0002), tip);
      await new Promise((r) => requestAnimationFrame(r));
      const now = performance.now();
      dts.push(now - last);
      last = now;
    }
    d.lift();
    dts.sort((a, b) => a - b);
    return { sampleMs, p95: dts[Math.floor(dts.length * 0.95)] ?? 0 };
  });
  console.log(`T1000 stroke cost (headless, low): ${JSON.stringify(cost)}`);
  expect(await programs()).toBe(before);
  expect(errors).toEqual([]);
});
