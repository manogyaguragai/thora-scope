import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import sharp from 'sharp';
import type { Mesh, Vector3 } from 'three';

// HILUM_SLICE_B §B2 frames (T989 → T990): steps 2–3 key frames on one tier (SAVE_FRAMES=1, FRAME_TIER=medium|high,
// FRAME_OUT=qa/frames/HS/B2/<task>). Each frame: seek to the beat, play it to its end, screenshot, then the same view
// with the lobes faded out. T990: + an anterior-port debug view of the hilum at retract_hilum 0.30 (fascia intact).
const SAVE = process.env.SAVE_FRAMES === '1';
const TIER = process.env.FRAME_TIER ?? 'medium';
const OUT = `${process.env.FRAME_OUT ?? 'qa/frames/HS/B2/T990c'}/${TIER}`;
/** [step, beat index, id] (step02.ts / step03.ts beat order). */
const BEATS: readonly [number, number, string][] = [
  [2, 3, 'grasp'],
  [2, 4, 'hilum'],
  [2, 6, 'pleura'],
  [3, 2, 'strands'],
  [3, 5, 'peanut'],
  [3, 11, 'stumps'],
];
const LOBES = ['lung_upper_lobe_right', 'lung_middle_lobe_right', 'lung_lower_lobe_right'];
/** Debug views from the anterior port (T994b's debug camera) at retract_hilum 0.30 (fascia intact) and 0.55 (§B4). */
const DEBUG_PORT = 'port_anterior_5ICS';
/** [tag, mesh the view is aimed at, retract_hilum]: the vein under the film, and where the artery would be in view. */
const DEBUG_VIEWS: readonly [string, string, number][] = [
  ['vein-r030', 'middle_lobe_vein', 0.3],
  ['vein-r055', 'middle_lobe_vein', 0.55],
  ['artery-r030', 'middle_lobe_artery', 0.3],
];
/** A pixel counts as changed when any channel moves by more than this (0–255). */
const DIFF_MIN = 24;
const ARTERIES = [
  'pulmonary_artery_tree',
  'middle_lobe_artery',
  'middle_lobe_artery_A4',
  'middle_lobe_artery_A5',
];
test.use({ viewport: { width: 1280, height: 720 } });

const lobes = (page: Page, a: number) =>
  page.evaluate(([names, o]) => names.forEach((n) => window.__look?.setOpacity(n, o)), [LOBES, a] as const);

const arteries = (page: Page, a: number) =>
  page.evaluate(([names, o]) => names.forEach((n) => window.__look?.setOpacity(n, o)), [
    ARTERIES,
    a,
  ] as const);

/** Share of pixels (%) that differ between two screenshots. */
async function changed(a: Buffer, b: Buffer): Promise<string> {
  const [x, y] = await Promise.all([a, b].map((p) => sharp(p).removeAlpha().raw().toBuffer()));
  if (!x || !y) return 'n/a';
  let n = 0;
  for (let i = 0; i < x.length; i += 3)
    if (Math.max(...[0, 1, 2].map((c) => Math.abs((x[i + c] ?? 0) - (y[i + c] ?? 0)))) > DIFF_MIN) n++;
  return `${((300 * n) / x.length).toFixed(2)} %`;
}

async function both(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `${name}.png` });
  await lobes(page, 0);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${name}-nolobes.png` });
  await lobes(page, 1);
}

test(`B2 steps 2–3 frames, quality=${TIER}`, async ({ page }) => {
  test.skip(!SAVE, 'SAVE_FRAMES=1 only');
  test.setTimeout(900_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`/?view=scope&step=1&quality=${TIER}`);
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 180_000 });
  const programs = await page.evaluate(() => window.__perf.programs);
  mkdirSync(OUT, { recursive: true });
  for (const [step, beat, id] of BEATS) {
    await page.evaluate(
      async ([s, b]) => {
        const w = window.__sim.walkthrough;
        if (!w) throw new Error('no walkthrough hook');
        w.timeScale = 20;
        await w.seek(s, b);
        const t0 = performance.now();
        // Play until the beat is over (next beat, waiting/holding) or 60 s.
        while (performance.now() - t0 < 60_000) {
          const st = w.state();
          if (st.beat !== b || ['waiting', 'holding', 'error'].includes(st.status)) break;
          await new Promise((r) => setTimeout(r, 50));
        }
        if (w.state().status === 'playing') w.pause();
        await new Promise((r) => setTimeout(r, 600));
      },
      [step, beat] as const,
    );
    await both(page, `${OUT}/s0${step}-b${String(beat).padStart(2, '0')}-${id}`);
  }
  const after = await page.evaluate(() => window.__perf.programs);
  console.log(`B2 ${TIER}: programs at ready ${programs}, after frames ${after}`);
  expect(errors).toEqual([]);
});

test(`B2 anterior hilum debug views (retract_hilum 0.30 / 0.55), quality=${TIER}`, async ({ page }) => {
  test.skip(!SAVE, 'SAVE_FRAMES=1 only');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`/?mode=explore&view=scope&step=2&quality=${TIER}`);
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 180_000 });
  const programs = await page.evaluate(() => window.__perf.programs);
  mkdirSync(OUT, { recursive: true });
  await page.addStyleTag({ content: '.shell, #action-toast { visibility: hidden !important; }' });
  for (const [tag, target, retract] of DEBUG_VIEWS) {
    await page.evaluate(
      ([k, port, name]) => {
        const { state, m3, rig } = window.__sim;
        state.retract_hilum = k;
        state.retract_RML_lateral = state.retract_fissure = 0;
        const mesh = rig?.camera.parent?.getObjectByName(name);
        if (!m3 || !mesh) throw new Error('not wired');
        const centre = mesh.position.clone() as Vector3;
        mesh.updateWorldMatrix(true, false);
        (mesh as Mesh).geometry.computeBoundingBox();
        (mesh as Mesh).geometry.boundingBox?.getCenter(centre);
        m3.scope.aimFrom(port, centre.applyMatrix4(mesh.matrixWorld));
        m3.syncScope();
      },
      [retract, DEBUG_PORT, target] as const,
    );
    await page.waitForTimeout(1500);
    const name = `${OUT}/debug-${tag}`;
    await both(page, name);
    // Artery check: lobes off, arteries on vs off; changed pixels = artery seen through (or past) the fascia.
    await lobes(page, 0);
    await page.waitForTimeout(400);
    const on = await page.screenshot();
    await arteries(page, 0);
    await page.waitForTimeout(400);
    const off = await page.screenshot({ path: `${name}-nolobes-noarteries.png` });
    await arteries(page, 1);
    await lobes(page, 1);
    console.log(`B2 debug ${tag} ${TIER}: pixels changed by hiding the arteries ${await changed(on, off)}`);
  }
  const after = await page.evaluate(() => window.__perf.programs);
  console.log(`B2 debug ${TIER}: programs at ready ${programs}, after frames ${after}`);
  expect(errors).toEqual([]);
});
