import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T505/T832/T844/T1003: practice mode end to end. (1) The 9-step reference sequence PA01→PA26 (same steps as Guided) through
// the M4 hooks, every action gated by the practice engine → debrief. (2) A stapler on a danger structure → complication, bleeding, view reddening.
test.use({ viewport: { width: 1280, height: 720 } });

const SHOTS = 'qa/screenshots';
const ASUP = 'port_anterosuperior_3ICS';
const ANT = 'port_anterior_5ICS';
const INF = 'port_inferior_8ICS';
const RUL = 'lung_upper_lobe_right';
const RML = 'lung_middle_lobe_right';
const RLL = 'lung_lower_lobe_right';
const VEIN = 'middle_lobe_vein';
const BR = 'middle_lobe_bronchus';
const ART = 'middle_lobe_artery';
const VEINS = [VEIN, 'middle_lobe_vein_V4', 'middle_lobe_vein_V5'];
const STATE_TIMEOUT_MS = 10_000; // T1003: dissection state → engine (shares every 100 ms, poll every 100 ms)
const FIRE_MS = 2500; // stapler close + fire + open (1.7 s) + margin
const TWEEN_MS = 1800; // result tween (config.practice.resultTweenMs) + margin
const SHORT_MS = 400;

async function openPractice(page: Page, errors: string[]): Promise<void> {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?mode=practice');
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 120_000 });
  await page.waitForFunction(() => window.__sim.m5?.engine != null, null, { timeout: 30_000 });
  await expect(page.getByRole('region', { name: 'Practice' })).toBeVisible();
}

const place = (page: Page, id: string, target: string, sub?: string, port?: string): Promise<string> =>
  page.evaluate(
    ([i, t, s, p]) => window.__sim.placeTool?.(i as string, t as string, s, p) ?? 'no helper',
    [id, target, sub, port],
  );
/** Left button on the placed target, held `ms` (0 = click). */
async function press(page: Page, ms = 0): Promise<string> {
  const r = await page.evaluate(() => window.__sim.m4?.press(true) ?? 'not wired');
  if (ms) await page.waitForTimeout(ms);
  await page.evaluate(() => window.__sim.m4?.press(false));
  return r;
}
/** Grasp + hold the retraction via its port (G); `apart` drags along the lobe's fissure-opening direction first. */
async function retract(page: Page, target: string, port: string, apart = false): Promise<void> {
  expect(await place(page, 'grasper', target, 'retractor', port), `grasper → ${target}`).toBe('ok');
  await page.evaluate(() => {
    // Pointer at the canvas centre first: the drag below starts there (no jump from an earlier pointer position).
    const c = document.querySelector('canvas') as HTMLCanvasElement;
    c.dispatchEvent(
      new PointerEvent('pointermove', { clientX: c.clientWidth / 2, clientY: c.clientHeight / 2 }),
    );
  });
  expect(await page.evaluate(() => window.__sim.m4?.press(true))).toBe('ok');
  if (apart)
    await page.evaluate(() => {
      // World +X (head: the upper lobe's fissure-apart direction) on screen = the camera's right / up columns.
      const e = window.__sim.rig?.camera.matrixWorld.elements ?? [];
      const [sx, sy] = [e[0] ?? 1, -(e[4] ?? 0)];
      const n = Math.hypot(sx, sy) || 1;
      const c = document.querySelector('canvas') as HTMLCanvasElement;
      const [x0, y0] = [c.clientWidth / 2, c.clientHeight / 2];
      const ev = (k: number) =>
        c.dispatchEvent(
          new PointerEvent('pointermove', { clientX: x0 + (sx / n) * k, clientY: y0 + (sy / n) * k }),
        );
      for (let k = 0; k <= 300; k += 30) ev(k);
    });
  await page.keyboard.press('KeyG');
}
type Bed = { __bed?: number[] };
/** T844 step 4: the node-bed ooze (started once the nodes are out) sealed by energised cautery contact on it. */
async function coagulateOoze(page: Page): Promise<void> {
  const sealed = await page.evaluate(() => window.__sim.m5?.complications?.coagulated ?? 0);
  const r = await page.evaluate(() => {
    const { m3, m4 } = window.__sim;
    if (!m3 || !m4) return 'not wired';
    const at = (window as unknown as Bed).__bed;
    if (!at) return 'no node removed';
    const bed = m3.picker.nearest(m4.control.tipPos.clone().fromArray(at), 0.008); // within the coag radius
    if (!bed) return 'no bed surface';
    m3.hotbar.select(4); // cautery
    return m4.snapTo(bed.nodeName, bed.point);
  });
  expect(r, 'cautery on the node bed').toBe('ok');
  await page.waitForFunction(() => window.__sim.m4?.control.phase !== 'inserting', null, { timeout: 10_000 });
  await page.evaluate(() => window.__sim.m4?.press(true));
  await page.waitForFunction((n) => (window.__sim.m5?.complications?.coagulated ?? 0) > n, sealed, {
    timeout: 30_000,
  });
  await page.evaluate(() => window.__sim.m4?.press(false));
}
const inspect = (page: Page, name: string): Promise<string | undefined> =>
  page.evaluate((n) => window.__sim.m5?.inspect(n), name);
const isDone = (page: Page, id: string): Promise<boolean> =>
  page.evaluate((a) => window.__sim.m5?.engine?.isDone(a) ?? false, id);
const engineErrors = (page: Page) =>
  page.evaluate(() =>
    (window.__sim.m5?.engine?.log ?? []).flatMap((e) =>
      e.type === 'error' ? [`${e.error} ${e.actionId ?? ''} ${e.attempt.tool}→${e.attempt.target}`] : [],
    ),
  );

test('practice: full reference run PA01→PA26 is accepted in the 9 guided steps, in order → scored debrief', async ({
  page,
}) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  await openPractice(page, errors);
  const programs = (): Promise<number> => page.evaluate(() => window.__perf.programs);
  const before = await programs();
  const tool =
    (id: string, target: string, sub?: string, port?: string, ms = 0) =>
    async () => {
      expect(await place(page, id, target, sub, port), `${id} → ${target}`).toBe('ok');
      await press(page, ms);
    };
  // T1003 (§B4): steps 2–3 layer / free-window / limit actions complete from the T1000 dissection state, driven
  // here by scripted peanut strokes on the real sample path (same rule as scripts/perf-probe.mjs).
  const untilDone = (aid: string) =>
    expect.poll(() => isDone(page, aid), { timeout: STATE_TIMEOUT_MS }).toBe(true);
  const sheetOverVeins = () =>
    page.evaluate((vs) => {
      for (const v of vs) window.__sim.m4?.dissection.scriptStrokes(v, ['sheet'], 0, 1, 6);
    }, VEINS);
  /** After the division: brush the whole sheet (every 7th vertex; a new stroke every 20 samples). */
  const clearRemaining = () =>
    page.evaluate(() => {
      const d = window.__sim.m4?.dissection;
      const p = d?.masks?.mirror.positions[0];
      if (!d || !p) return;
      const v = window.__sim.m4?.control.tipPos.clone();
      if (!v) return;
      for (let i = 0, n = 1; i < p.length; i += 21, n++) {
        v.set(p[i] ?? 0, p[i + 1] ?? 0, p[i + 2] ?? 0);
        d.sample(v, v);
        if (n % 20 === 0) d.lift();
      }
      d.lift();
    });
  const staple = (target: string, sub: string, port?: string) => async () => {
    await tool('stapler', target, sub, port)();
    await page.waitForTimeout(FIRE_MS);
  };

  const scopeTo = async (port: string): Promise<void> => {
    expect(await page.evaluate((p) => window.__sim.m3?.moveScope(p), port), `scope → ${port}`).toBe(true);
    // Occupancy follows the scope on the next frame.
    await page.waitForFunction((p) => window.__sim.m4?.occupancy.scopePort === p, port);
  };
  // [action id, how] in the table's order (src/content/practice_actions.json, tests/unit/practice.test.ts SCRIPT).
  const run: [string, () => Promise<unknown>][] = [
    ['PA01', async () => (await inspect(page, RUL), await inspect(page, RML), inspect(page, RLL))],
    // T912 port roles (steps 2–3): scope in the anterior port, grasper inferior, working instruments anterior-superior.
    ['PA02', async () => (await scopeTo(ANT), retract(page, RUL, INF))],
    ['PA03', tool('peanut', 'phrenic_nerve_right', undefined, ASUP, SHORT_MS)],
    [
      'PA04',
      async () => {
        // §B4: the table's pull (PA02) stops at the intact-fascia reflection limit (0.30).
        await page.waitForTimeout(TWEEN_MS);
        const [r, lim] = await page.evaluate(() => [
          window.__sim.state.retract_hilum,
          window.__sim.m4?.dissection.limit ?? 0,
        ]);
        expect(r, 'retract_hilum at the step-2 limit').toBeLessThanOrEqual(lim + 1e-3);
        await sheetOverVeins(); // sheet opened over the veins
        await untilDone('PA04');
      },
    ],
    ['PA05', () => untilDone('PA05')], // the fat under it goes with the same strokes (layer rule)
    ['PA06', async () => (await inspect(page, VEIN), inspect(page, 'pulmonary_vein_tree'))],
    // Sides and behind the trunk → a free window; then the passage click (assist) for the stapler's encircle check.
    [
      'PA07',
      async () => {
        await page.evaluate((v) => window.__sim.m4?.dissection.scriptStrokes(v), VEIN);
        await untilDone('PA07');
        await tool('peanut', VEIN, undefined, ASUP)();
      },
    ],
    ['PA08', () => retract(page, RUL, ASUP)], // retraction hand-off: frees the inferior port
    ['PA31', () => untilDone('PA31')], // reflection limit 0.55 before the division
    ['PA09', staple(VEIN, 'vascular-curved', INF)],
    ['PA32', async () => (await clearRemaining(), untilDone('PA32'))], // Q20: limit ≥ 0.85 → step 4
    [
      'PA10',
      async () => {
        // T840: the node follows the forceps and comes out when the instrument moves on / is withdrawn.
        await page.evaluate(() =>
          window.__sim.m4?.onNodeRemoved.push((_n, p) => ((window as unknown as Bed).__bed = p.toArray())),
        );
        await page.evaluate(() => window.__sim.m4?.withdraw()); // the stapler out of the inferior port
        await scopeTo(INF); // steps 4–9 keep the scope in the inferior port
        await tool('grasper', 'LN_11R', 'ring', ANT)();
        await tool('grasper', 'LN_12R', 'ring', ANT)();
        await page.evaluate(() => window.__sim.m4?.withdraw());
      },
    ],
    ['PA11', () => coagulateOoze(page)],
    ['PA12', async () => (await page.keyboard.press('Shift+KeyG'), retract(page, RML, ANT))], // ANT takes two
    ['PA13', tool('clamp', BR, undefined, ANT)],
    [
      'PA14',
      async () => {
        await tool('stapler', BR, 'bronchial', ASUP)(); // close
        await page.waitForTimeout(SHORT_MS);
      },
    ],
    ['PA15', () => page.keyboard.press('KeyA')],
    ['PA16', async () => (await press(page), page.waitForTimeout(FIRE_MS))],
    ['PA17', tool('peanut', ART, undefined, ANT)],
    ['PA18', staple(ART, 'vascular-leader', ASUP)],
    [
      'PA19',
      async () => {
        // The test breath (PA15) re-inflates RUL/RLL for a few seconds: retraction needs the lung down again.
        await page.waitForFunction(() => window.__sim.state.deflate_RUL >= 0.95, null, { timeout: 15_000 });
        await retract(page, RML, ANT);
        await page.waitForTimeout(TWEEN_MS);
      },
    ],
    ['PA20', staple(RML, 'parenchyma', ASUP)], // T851: one fire per dotted fissure segment
    ['PA29', staple(RML, 'parenchyma', ASUP)],
    ['PA21', () => inspect(page, 'bronchial_tree')],
    ['PA30', staple(RML, 'parenchyma', ASUP)],
    ['PA22', staple(RML, 'parenchyma', ASUP)],
    ['PA23', () => page.keyboard.press('KeyB')],
    ['PA24', () => page.evaluate(() => window.__sim.m4?.irrigate())], // T842 "Irrigate the field"
    ['PA25', () => page.keyboard.press('KeyA')],
    ['PA26', tool('sucker', 'bronchial_tree', 'suction', ANT, SHORT_MS)],
  ];
  for (const [id, act] of run) {
    await act();
    expect(
      await isDone(page, id),
      `${id} not accepted: ${(await engineErrors(page)).join('; ')} · toast "${await page.evaluate(() => window.__sim.m4?.lastToast)}"`,
    ).toBe(true);
  }
  expect(await page.evaluate(() => window.__sim.m5?.engine?.finished)).toBe(true);
  expect(await engineErrors(page)).toEqual([]);
  // Same 9 steps as Guided, entered in order.
  const steps = await page.evaluate(() =>
    (window.__sim.m5?.engine?.log ?? []).flatMap((e) => (e.type === 'step' ? [e.step] : [])),
  );
  expect(steps).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  // Manifest roles: every divided segment is gone (the dissected layers stay, with local openings).
  const shown = await page.evaluate(() =>
    ['middle_lobe_vein_V4', 'middle_lobe_bronchus_B5', 'middle_lobe_artery_A5'].map((n) => {
      let o: { visible: boolean; parent: unknown } | null | undefined = window.__sim.m3?.picker.meshes.find(
        (m) => m.name === n,
      );
      let vis = !!o;
      for (; o; o = o.parent as typeof o) if (!o.visible) vis = false;
      return vis;
    }),
  );
  // T841: the specimen side (branches, distal pieces, distal caps) leaves with the lobe.
  expect(shown, 'divided segments gone once the lobe is out').toEqual([false, false, false]);
  const specimen = await page.evaluate(() =>
    (window.__sim.stumps?.splits ?? []).flatMap((s) =>
      [s.proximal, s.distal, s.cap]
        .filter((m) => {
          for (let o: import('three').Object3D | null = m; o; o = o.parent) if (!o.visible) return false;
          return true;
        })
        .map((m) => m.name),
    ),
  );
  expect(specimen, 'split pieces / distal caps left after the lobe is out').toEqual([]);
  expect(await page.evaluate(() => window.__sim.state.retract_fissure)).toBeGreaterThan(0.9);

  // Completion opens the lazy debrief (rendering held behind it).
  const debrief = page.getByRole('dialog', { name: 'Case debrief' });
  await expect(debrief).toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: `${SHOTS}/practice-complete.png` });
  const renders = (): Promise<number> => page.evaluate(() => window.__perf.renders);
  const held = await renders();
  await page.waitForTimeout(SHORT_MS);
  expect(await renders()).toBe(held); // T703: no frames while the debrief is up
  expect(Number(await debrief.locator('.debrief-total strong').textContent())).toBeGreaterThanOrEqual(90);

  expect(await programs()).toBe(before);
  expect(errors).toEqual([]);
});

test('practice: stapler on a danger structure → complication, bleeding, view reddening', async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  await openPractice(page, errors);
  const programs = (): Promise<number> => page.evaluate(() => window.__perf.programs);
  const before = await programs();

  await place(page, 'stapler', VEIN, 'vascular-curved');
  expect(await page.evaluate(() => window.__sim.m4?.tool)).toBe('stapler');
  // Strike at a visible surface point (as a click would), so the blood decal shows in the shot.
  const hit = await page.evaluate(() => {
    const { m3, m5, rig } = window.__sim;
    const h = rig && m3?.picker.pick(0, 0, rig.camera);
    return h ? m5?.strike('superior_vena_cava', h.point) : 'no surface at centre';
  });
  expect(hit).toBe('complication');
  const log = await page.evaluate(() => window.__sim.m5?.complications?.log.map((e) => e.type) ?? []);
  expect(log).toContain('danger-hit');
  expect(log).toContain('bleed');
  // Ooze pools until the view reddens; vitals warning in the practice bar.
  await page.waitForFunction(() => (window.__sim.m5?.complications?.redden ?? 0) > 0.6, null, {
    timeout: 20_000,
  });
  await expect(page.locator('.practice-vitals')).not.toBeEmpty();
  await page.screenshot({ path: `${SHOTS}/complication.png` });
  // The engine logged the wrong action for the debrief.
  expect(
    await page.evaluate(() => window.__sim.m5?.engine?.log.some((e) => e.type === 'error') ?? false),
  ).toBe(true);

  expect(await programs()).toBe(before);
  expect(errors).toEqual([]);
});
