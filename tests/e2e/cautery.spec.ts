import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import sharp from 'sharp';

// T817 + T822: electrocautery acts only at contact. Free-space energy leaves nothing on tissue; a contact sweep on the
// hilar connective tissue opens it (shader openings, picking looks through them); energised contact seals a minor
// bleed (practice). ECG diathermy interference while energised; 0 new programs throughout.
test.use({ viewport: { width: 1280, height: 720 } }); // desktop layout: scope image clear of the panels

const HOLD_MS = 1200;
const SWEEP_STEPS = 12;
const SCOPE_IN_M = 0; // scope pushed in for the sweep screenshots
const CONTACT_CLEAR_M = 0.006; // free space: nothing this close to the tip (> cautery.config contact.distM)
const WITHDRAW_STEP_M = 0.005; // wheel-back increment while looking for free space
// T1019: the 5:4 scope image spans only |NDC x| < ~0.7 of the 16:9 viewport; a run outside it sweeps the black mask.
const RUN_MAX_NDC_X = 0.6;
const LOOK_STEP = 0.04; // NDC grid step of the look-through count
const PATH_PAD_PX = 3; // crop margin round the tip's swept screen path

async function boot(page: Page, url: string): Promise<{ errors: string[]; programs: () => Promise<number> }> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(url);
  await page.waitForFunction(() => window.__perf?.ready === true && window.__vitals !== undefined, null, {
    timeout: 120_000,
  });
  return { errors, programs: () => page.evaluate(() => window.__perf.programs) };
}

const frames = (page: Page, n = 2): Promise<unknown> =>
  page.evaluate(
    (k) =>
      new Promise<void>((r) => {
        const tick = (i: number): unknown => (i <= 0 ? r() : requestAnimationFrame(() => tick(i - 1)));
        tick(k);
      }),
    n,
  );

const fxState = (page: Page) =>
  page.evaluate(() => {
    const m4 = window.__sim.m4;
    return {
      smoke: m4?.fx.smoke.aliveCount ?? -1,
      chars: m4?.fx.char.count ?? -1,
      cuts: m4?.cuts.count ?? -1,
      contact: m4?.contact,
      haze: m4?.fx.fog.value ?? 1,
      interference: window.__vitals?.interference,
    };
  });

/** Mean RGB of a w×h crop. */
async function mean(png: Buffer, left: number, top: number, w: number, h: number): Promise<number[]> {
  const crop = sharp(await sharp(png).extract({ left, top, width: w, height: h }).toBuffer());
  return (await crop.stats()).channels.slice(0, 3).map((c) => c.mean);
}

test('cautery in free space: energy on, but no smoke, char, haze or dissection', async ({ page }) => {
  test.setTimeout(180_000); // SwiftShader
  const { errors, programs } = await boot(page, '/?mode=explore&view=scope&step=2');
  const before = await programs();
  // Wheel back until no surface is within contact range of the tip (on v8 the shaft from the access incision crosses
  // the CT mediastinal fat, so a fixed withdrawal can land the tip on tissue). T1000 re-baseline: on v10 the
  // anterosuperior shaft lies along mediastinal_surface down to the port's minimum depth, so try each port in turn.
  let free = false;
  for (const port of ['port_anterosuperior_3ICS', 'port_anterior_5ICS', 'port_inferior_8ICS']) {
    if (
      (await page.evaluate(
        (p) => window.__sim.placeTool?.('cautery', 'hilar_connective_tissue', undefined, p),
        port,
      )) !== 'ok'
    )
      continue;
    free = await page.evaluate(
      ({ distM, stepM }) => {
        const { m3, m4 } = window.__sim;
        if (!m3 || !m4) return false;
        for (let i = 0; i < 40; i++) {
          if (!m3.picker.nearest(m4.control.tipPos, distM)) return true;
          m4.control.insert(-stepM);
        }
        return false;
      },
      { distM: CONTACT_CLEAR_M, stepM: WITHDRAW_STEP_M },
    );
    if (free) break;
  }
  expect(free).toBe(true);
  expect(await page.evaluate(() => window.__sim.m4?.press(true))).toBe('ok');
  await page.waitForTimeout(HOLD_MS);
  await frames(page);
  const s = await fxState(page);
  expect(s).toMatchObject({ smoke: 0, chars: 0, cuts: 0, contact: false, interference: true });
  expect(s.haze).toBe(0);
  await page.evaluate(() => window.__sim.m4?.press(false));
  expect(await programs()).toBe(before);
  expect(errors).toEqual([]);
});

/** Longest straight run (rows + columns of an NDC grid) where the scope sees `prefix` meshes; null if none. */
const findRun = (page: Page, prefix: string) =>
  page.evaluate(
    ({ prefix, step, maxX }) => {
      const { m3, rig } = window.__sim;
      if (!m3 || !rig) return null;
      const n = Math.round(1.6 / step);
      const at = (i: number, j: number): boolean =>
        Math.abs(-0.8 + i * step) <= maxX &&
        (m3.picker.pick(-0.8 + i * step, -0.8 + j * step, rig.camera)?.nodeName.startsWith(prefix) ?? false);
      const grid = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: n + 1 }, (_, j) => at(i, j)));
      let best = { len: 0, i: 0, j: 0, di: 0, dj: 0 };
      for (const [di, dj] of [
        [1, 0],
        [0, 1],
      ] as const)
        for (let i = 0; i <= n; i++)
          for (let j = 0; j <= n; j++) {
            let k = 0;
            while (grid[i + k * di]?.[j + k * dj]) k++;
            if (k > best.len) best = { len: k, i, j, di, dj };
          }
      if (best.len < 3) return null;
      const ndc = (k: number): [number, number] => [
        -0.8 + (best.i + k * best.di) * step,
        -0.8 + (best.j + k * best.dj) * step,
      ];
      // Trim one cell at each end: the path stays on the layer.
      return { from: ndc(1), to: ndc(best.len - 2), cells: best.len };
    },
    { prefix, step: 0.025, maxX: RUN_MAX_NDC_X },
  );

/** Grid cells (NDC, `LOOK_STEP`) whose raw pick hits a `prefix` layer but whose pick looks through an opening in it. */
const lookThrough = (page: Page, prefix: string) =>
  page.evaluate(
    ({ prefix, step }) => {
      const { m3, rig } = window.__sim;
      if (!m3 || !rig) return -1;
      let n = 0;
      for (let x = -1 + step; x < 1; x += step)
        for (let y = -1 + step; y < 1; y += step) {
          if (!m3.picker.pick(x, y, rig.camera, true)?.nodeName.startsWith(prefix)) continue;
          if (!(m3.picker.pick(x, y, rig.camera)?.nodeName.startsWith(prefix) ?? false)) n++;
        }
      return n;
    },
    { prefix, step: LOOK_STEP },
  );

const toPx = ([x, y]: [number, number]) => ({ x: ((x + 1) / 2) * 1280, y: ((1 - y) / 2) * 720 });

test('cautery contact sweep opens the hilar pleura (v7 sheet): openings, smoke, ECG interference; picks see through', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { errors, programs } = await boot(page, '/?mode=explore&view=scope&step=2');
  const before = await programs();
  await page.addStyleTag({ content: '.shell, #action-toast { visibility: hidden !important; }' });
  await page.evaluate((m) => {
    window.__sim.m3?.scope.insert(m); // closer than the step view: the opening fills more of the frame
    window.__sim.m3?.syncScope();
  }, SCOPE_IN_M);
  await frames(page, 3);
  const run = await findRun(page, 'mediastinal_pleura_hilum');
  expect(run).not.toBeNull();
  if (!run) return;
  const a = toPx(run.from);
  const b = toPx(run.to);
  await frames(page);
  const pre = await page.screenshot({ path: 'qa/screenshots/cautery-dissection-before.png' });
  const throughBefore = await lookThrough(page, 'mediastinal_pleura_hilum');
  const shareBefore = await page.evaluate(() => window.__sim.m4?.dissection.totalShare ?? 0);

  // Cautery in hand, tip snapped onto the start of the run (the scope stays on the step view).
  const placed = await page.evaluate(async ([x, y]) => {
    const { m3, m4, rig } = window.__sim;
    if (!m3 || !m4 || !rig) return 'not wired';
    for (let i = 0; i < 10 && m4.tool !== 'cautery'; i++) m3.hotbar.select(i);
    const hit = m3.picker.pick(x, y, rig.camera);
    if (!hit) return 'no hit';
    const name = hit.nodeName;
    const point = hit.point.clone();
    let r = '';
    for (let k = 0; k < m3.scope.ports.length && r !== 'ok'; k++) {
      r = m4.snapTo(name, point);
      if (r !== 'ok') m4.nextToolPort();
    }
    while (m4.control.phase === 'inserting') await new Promise((f) => requestAnimationFrame(f));
    return r;
  }, run.from);
  expect(placed).toBe('ok');
  expect(await page.evaluate(() => window.__vitals?.interference)).toBe(false);
  expect(await page.evaluate(() => window.__sim.m4?.press(true))).toBe('ok');
  await frames(page);
  const touch = await fxState(page);
  expect(touch.contact).toBe(true);
  expect(touch.cuts).toBeGreaterThan(0);
  // Drag while energised: the hook rides the layer along the run. T1019: the shaft's reach (port pivot) keeps the tip
  // off the cursor ray, so the openings follow the tip, not the cursor: record the tip's screen path (NDC).
  const tipPath: [number, number][] = [];
  for (let i = 0; i <= SWEEP_STEPS; i++) {
    const t = i / SWEEP_STEPS;
    await page.mouse.move(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
    await frames(page);
    tipPath.push(
      await page.evaluate(() => {
        const { m4, rig } = window.__sim;
        if (!m4 || !rig) return [0, 0] as [number, number];
        const p = m4.control.tipPos.clone().project(rig.camera);
        return [p.x, p.y] as [number, number];
      }),
    );
  }
  await page.waitForTimeout(HOLD_MS);
  const on = await fxState(page);
  expect(on.cuts).toBeGreaterThan(touch.cuts + 2); // openings laid along the path
  expect(on.smoke).toBeGreaterThan(0);
  expect(on.chars).toBeLessThan(on.cuts / 4); // the layer opens (rim, not decals); a sear only where it left it
  expect(on.haze).toBeLessThan(0.2); // light haze only, never a heavy veil
  expect(on.interference).toBe(true);
  await page.evaluate(() => window.__sim.m4?.press(false));
  await page.evaluate(() => {
    window.__sim.m4?.fx.suction(); // clear smoke + haze for the comparison
    window.__sim.m4?.fx.fog.clear();
    window.__sim.m4?.control.withdraw(); // tool out of the compared path
  });
  await page.waitForTimeout(800);
  await frames(page, 3);
  const post = await page.screenshot({ path: 'qa/screenshots/cautery-dissection-after.png' });

  // The swept (tip) path changed (opened layer + coagulated rim) and a click there reaches the structure beneath.
  const px = tipPath.map(toPx);
  const xs = px.map((p) => p.x);
  const ys = px.map((p) => p.y);
  const left = Math.max(0, Math.round(Math.min(...xs)) - PATH_PAD_PX);
  const top = Math.max(0, Math.round(Math.min(...ys)) - PATH_PAD_PX);
  const box = {
    left,
    top,
    width: Math.min(1280 - left, Math.round(Math.max(...xs)) + PATH_PAD_PX - left),
    height: Math.min(720 - top, Math.round(Math.max(...ys)) + PATH_PAD_PX - top),
  };
  const m0 = await mean(pre, box.left, box.top, box.width, box.height);
  const m1 = await mean(post, box.left, box.top, box.width, box.height);
  expect(Math.max(...m0.map((v, i) => Math.abs(v - (m1[i] ?? v))))).toBeGreaterThan(6);
  // T1019 re-baseline (B4): the hook contacts the sheet where the shaft reaches (beside the cursor ray), so the opening
  // is not exactly under the swept cursor; picks that hit the sheet raw but look through it now exist (none before),
  // and the cautery strokes reached the dissection masks (Q18: explore = outside Guided).
  expect(await lookThrough(page, 'mediastinal_pleura_hilum')).toBeGreaterThan(throughBefore);
  expect(await page.evaluate(() => window.__sim.m4?.dissection.totalShare ?? 0)).toBeGreaterThan(shareBefore);
  await page.waitForFunction(() => window.__vitals?.interference === false, null, { timeout: 500 });
  expect(await programs()).toBe(before);
  expect(errors).toEqual([]);
});

test('practice: energised contact on a minor bleed seals it ("Bleeding controlled")', async ({ page }) => {
  test.setTimeout(240_000);
  const { errors, programs } = await boot(page, '/?mode=practice&view=scope');
  await page.waitForFunction(() => window.__sim.m5?.complications != null, null, { timeout: 60_000 });
  const before = await programs();
  await page.evaluate(() => window.__sim.setStep(3, true));
  await frames(page, 3); // T861: the step-3 pose (morphs, BVH refit) must land before the tip is placed on it
  expect(await page.evaluate(() => window.__sim.placeTool?.('cautery', 'hilar_connective_tissue'))).toBe(
    'ok',
  );
  // A minor bleed right under the tip (over-traction tear while an artery is encircled).
  const bleeds = await page.evaluate(() => {
    const c = window.__sim.m5?.complications;
    const p = window.__sim.m4?.control.tipPos;
    if (!c || !p) return -1;
    c.onAction({
      tool: 'clamp',
      subOption: null,
      target: 'middle_lobe_artery_A4',
      kind: 'encircle',
      point: p.clone(),
    });
    c.update(0.01, { suction: false, pressure: false, retract: 1 });
    return c.activeBleeds;
  });
  expect(bleeds).toBe(1);
  expect(await page.evaluate(() => window.__sim.m4?.press(true))).toBe('ok');
  await page.waitForFunction(() => window.__sim.m5?.complications?.activeBleeds === 0, null, {
    timeout: 120_000,
  });
  // T1000 re-baseline: on v10 the cautery shaft from the default port also over-stretches the middle lobe vein chain
  // at the step-3 pose (a second minor over-traction bleed under the tip, sealed by the same contact), so the
  // encircle tear's own seal is checked rather than a total of 1.
  const log = await page.evaluate(() => window.__sim.m5?.complications?.log ?? []);
  expect(log.some((e) => e.type === 'bleed-controlled' && e.target === 'middle_lobe_artery_A4')).toBe(true);
  expect(await page.evaluate(() => window.__sim.m5?.complications?.coagulated ?? 0)).toBeGreaterThanOrEqual(
    1,
  );
  expect(await page.evaluate(() => window.__sim.m4?.lastToast)).toMatch(/^Bleeding controlled/);
  await page.evaluate(() => window.__sim.m4?.press(false));
  expect(await programs()).toBe(before);
  expect(errors).toEqual([]);
});

test('switching mode while energised releases the cautery: ECG interference clears within 0.5 s', async ({
  page,
}) => {
  test.setTimeout(180_000); // SwiftShader
  const { errors, programs } = await boot(page, '/?mode=explore&view=scope&step=2');
  const before = await programs();
  expect(await page.evaluate(() => window.__sim.placeTool?.('cautery', 'hilar_connective_tissue'))).toBe(
    'ok',
  );
  expect(await page.evaluate(() => window.__sim.m4?.press(true))).toBe('ok');
  await expect.poll(() => page.evaluate(() => window.__vitals?.interference)).toBe(true);
  await page.click('button[data-mode=physiology]'); // T860: explore start (guided = the walkthrough)
  await expect
    .poll(() => page.evaluate(() => window.__vitals?.interference), { timeout: 500, intervals: [50] })
    .toBe(false);
  expect(
    await page.evaluate(() => [window.__sim.state.cauteryActive, window.__sim.m4?.fx.energised]),
  ).toEqual([false, false]);
  expect(await programs()).toBe(before);
  expect(errors).toEqual([]);
});
