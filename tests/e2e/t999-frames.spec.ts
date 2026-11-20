import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import type { Page } from '@playwright/test';

// T999 (HILUM_SLICE_B §B4 "Dissection") frames: the T998 masks in the hilar sheet / fat shaders. Anterior-port debug
// view of the middle lobe vein at retract_hilum 0.30 and 0.55 (SAVE_FRAMES=1, FRAME_TIER=medium|high,
// FRAME_OUT=qa/frames/HS/B4/T999): intact; the sheet opened by peanut strokes along the vein (real Dissection.sample
// path, T1000 scriptStrokes); then side passes so the fat beneath opens too. Each frame also with the lobes faded out.
// Without SAVE_FRAMES it still checks the masks are bound and the strokes add 0 programs.
const SAVE = process.env.SAVE_FRAMES === '1';
const TIER = process.env.FRAME_TIER ?? 'medium';
const OUT = `${process.env.FRAME_OUT ?? 'qa/frames/HS/B4/T999c'}/${TIER}`;
const PORT = 'port_anterior_5ICS';
const VEIN = 'middle_lobe_vein';
const LOBES = ['lung_upper_lobe_right', 'lung_middle_lobe_right', 'lung_lower_lobe_right'];
const RETRACT = [0.3, 0.55] as const;
/** Stroke run: sheet vertices over the vein within RUN_REACH_M beyond the one nearest the chain middle; strokes ±RUN_HALF_M along the run
 *  in RUN_STEP_M samples; lanes RUN_BRUSH_M apart (the default peanut brush radius). */
const RUN_REACH_M = 0.012;
/** Digital zoom after aiming (fov divisor, scope config 1–3). */
const ZOOM = 1.8;
const RUN_HALF_M = 0.008;
const RUN_STEP_M = 0.001;
const BRUSH_M = 0.004;
test.use({ viewport: { width: 1280, height: 720 } });

const lobes = (page: Page, a: number) =>
  page.evaluate(([names, o]) => names.forEach((n) => window.__look?.setOpacity(n, o)), [LOBES, a] as const);

/** Sheet vertices over the vein (`_vein_show` ≥ 0.5) round the vein chain's middle: the stroke runs along them and
 *  the scope aims at their centroid in the current pose (plain JS: runs in the page). */
const PICK_FN = `((name, reach) => {
  const { m4 } = window.__sim;
  const masks = m4.dissection.masks;
  const core = m4.veinChain.core;
  const vs = masks.layers[0].geometry.getAttribute('_vein_show');
  masks.repose();
  const p = masks.mirror.positions[0];
  const v = core.veinIndex(name);
  const a = { x: 0, y: 0, z: 0 };
  const b = { x: 0, y: 0, z: 0 };
  core.segment(v, Math.floor(core.veins[v].line.k / 2) - 1, a, b, { x: 0, y: 0, z: 0 });
  const m = [(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2];
  const all = [];
  for (let i = 0; i < vs.count; i++)
    if (vs.getX(i) >= 0.5) all.push([Math.hypot(p[i * 3] - m[0], p[i * 3 + 1] - m[1], p[i * 3 + 2] - m[2]), i]);
  all.sort((u, w) => u[0] - w[0]);
  // the nearest over-the-vein sheet vertices, out to reach beyond the nearest one
  const ids = all.filter((e) => e[0] < all[0][0] + reach).map((e) => e[1]);
  window.__t999 = ids;
  return ids.length;
})`;
const pickRun = (page: Page): Promise<number> => page.evaluate(`${PICK_FN}('${VEIN}', ${RUN_REACH_M})`);

/** Centroid + principal axis (power iteration) of the picked sheet vertices in the current pose. */
const RUN_FN = `(() => {
  const masks = window.__sim.m4.dissection.masks;
  masks.repose();
  const p = masks.mirror.positions[0];
  const ids = window.__t999;
  const c = [0, 0, 0];
  for (const i of ids) for (let k = 0; k < 3; k++) c[k] += p[i * 3 + k] / ids.length;
  let ax = [1, 0.3, 0.2];
  for (let it = 0; it < 12; it++) {
    const n = [0, 0, 0];
    for (const i of ids) {
      const d = [0, 1, 2].map((k) => p[i * 3 + k] - c[k]);
      const t = d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2];
      for (let k = 0; k < 3; k++) n[k] += d[k] * t;
    }
    const l = Math.hypot(...n) || 1;
    ax = n.map((x) => x / l);
  }
  return { c, ax, p, ids };
})()`;

async function view(page: Page, retract: number): Promise<void> {
  await page.evaluate((k) => {
    const { state } = window.__sim;
    state.retract_hilum = k;
    state.retract_RML_lateral = state.retract_fissure = 0;
  }, retract);
  await page.waitForTimeout(1500);
  await page.evaluate(
    ([port, fn, zoom]) => {
      const { m3, rig } = window.__sim;
      if (!m3 || !rig) throw new Error('not wired');
      const { c } = (0, eval)(fn) as { c: [number, number, number] };
      m3.scope.aimFrom(port, rig.camera.position.clone().set(...c));
      m3.scope.zoomBy(zoom); // working distance: the opening and its surroundings, not the sheet's outer borders
      m3.syncScope();
    },
    [PORT, RUN_FN, ZOOM] as const,
  );
  await page.waitForTimeout(1000);
}

/** Peanut strokes (Dissection.sample, the real path) along the run: `lanes` offsets (× brush radius) across it, each
 *  sample snapped to the nearest picked sheet vertex; `passes` repeats. Returns the samples made (plain JS). */
const STROKE_FN = `((lanes, passes, half, step, brush) => {
  const d = window.__sim.m4.dissection;
  const rig = window.__sim.rig;
  const { c, ax, p, ids } = ${RUN_FN};
  // across = axis × (centroid → lens): lanes side by side as the scope sees them
  const cam = rig.camera.getWorldPosition(rig.camera.position.clone());
  const v = [cam.x - c[0], cam.y - c[1], cam.z - c[2]];
  const x = [ax[1] * v[2] - ax[2] * v[1], ax[2] * v[0] - ax[0] * v[2], ax[0] * v[1] - ax[1] * v[0]];
  const xl = Math.hypot(...x) || 1;
  const pt = rig.camera.position.clone();
  let n = 0;
  for (let q = 0; q < passes; q++)
    for (const lane of lanes) {
      for (let s = -half; s <= half + 1e-9; s += step) {
        const t = [0, 1, 2].map((k) => c[k] + ax[k] * s + (x[k] / xl) * lane * brush);
        let best = -1;
        let bd = Infinity;
        for (const i of ids) {
          const dd = (p[i * 3] - t[0]) ** 2 + (p[i * 3 + 1] - t[1]) ** 2 + (p[i * 3 + 2] - t[2]) ** 2;
          if (dd < bd) { bd = dd; best = i; }
        }
        if (Math.sqrt(bd) > brush) pt.set(t[0], t[1], t[2]);
        else pt.set(p[best * 3], p[best * 3 + 1], p[best * 3 + 2]);
        d.sample(pt, pt);
        n++;
      }
      d.lift();
    }
  return n;
})`;
const stroke = (page: Page, lanes: readonly number[], passes: number): Promise<number> =>
  page.evaluate(
    `${STROKE_FN}(${JSON.stringify(lanes)}, ${passes}, ${RUN_HALF_M}, ${RUN_STEP_M}, ${BRUSH_M})`,
  );

/** Share of pixels (%) that differ by more than 24 / 255 in any channel. */
async function changed(a: Buffer, b: Buffer): Promise<string> {
  const [x, y] = await Promise.all([a, b].map((p) => sharp(p).removeAlpha().raw().toBuffer()));
  if (!x || !y) return 'n/a';
  let n = 0;
  for (let i = 0; i < x.length; i += 3)
    if (Math.max(...[0, 1, 2].map((c) => Math.abs((x[i + c] ?? 0) - (y[i + c] ?? 0)))) > 24) n++;
  return `${((300 * n) / x.length).toFixed(2)} %`;
}

async function shots(page: Page, tag: string): Promise<void> {
  for (const k of RETRACT) {
    await view(page, k);
    const name = `${OUT}/${tag}-r${String(Math.round(k * 100)).padStart(3, '0')}`;
    if (SAVE) await page.screenshot({ path: `${name}.png` });
    await lobes(page, 0);
    await page.waitForTimeout(400);
    if (SAVE) await page.screenshot({ path: `${name}-nolobes.png` });
    await lobes(page, 1);
  }
}

/** Diagnostic hide-test (T999_PICKS): the 0.30 view, lobes faded, with the film then the fat faded out. */
async function hideTest(page: Page, tag: string): Promise<void> {
  await view(page, RETRACT[0]);
  await lobes(page, 0);
  for (const n of ['mediastinal_pleura_hilum', 'hilar_fill_tissue']) {
    await page.evaluate((m) => window.__look?.setOpacity(m, 0), n);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/diag-${tag}-r030-no-${n}-nolobes.png` });
    await page.evaluate((m) => window.__look?.setOpacity(m, 1), n);
  }
  await lobes(page, 1);
}

test(`T999 dissection masks in the hilar shaders, quality=${TIER}`, async ({ page }) => {
  test.setTimeout(400_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  // sampler budget: the most samplers any linked program uses vs the GPU's combined / fragment limits
  await page.addInitScript(() => {
    const proto = WebGL2RenderingContext.prototype;
    const link = proto.linkProgram;
    const w = window as unknown as { __samplers: { max: number; limits: number[] } };
    w.__samplers = { max: 0, limits: [] };
    proto.linkProgram = function (this: WebGL2RenderingContext, prog: WebGLProgram) {
      link.call(this, prog);
      const n = this.getProgramParameter(prog, this.ACTIVE_UNIFORMS) as number;
      let k = 0;
      for (let i = 0; i < n; i++) {
        const u = this.getActiveUniform(prog, i);
        if (
          u &&
          ([this.SAMPLER_2D, this.SAMPLER_2D_ARRAY, this.SAMPLER_3D, this.SAMPLER_CUBE] as number[]).includes(
            u.type,
          )
        )
          k += u.size;
      }
      w.__samplers.max = Math.max(w.__samplers.max, k);
      w.__samplers.limits = [
        this.getParameter(this.MAX_COMBINED_TEXTURE_IMAGE_UNITS) as number,
        this.getParameter(this.MAX_TEXTURE_IMAGE_UNITS) as number,
        this.getParameter(this.MAX_VERTEX_TEXTURE_IMAGE_UNITS) as number,
      ];
    };
  });
  await page.goto(`/?mode=explore&view=scope&step=2&quality=${TIER}`);
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 180_000 });
  const programs = (): Promise<number> => page.evaluate(() => window.__perf.programs);
  const before = await programs();
  expect(await page.evaluate(() => window.__sim.m4?.dissection.masks?.bound ?? -1)).toBe(2);
  mkdirSync(OUT, { recursive: true });
  await page.addStyleTag({ content: '.shell, #action-toast { visibility: hidden !important; }' });
  await page.evaluate((k) => {
    window.__sim.state.retract_hilum = k;
    window.__sim.state.retract_RML_lateral = window.__sim.state.retract_fissure = 0;
  }, RETRACT[0]);
  await page.waitForTimeout(1500);
  expect(await pickRun(page)).toBeGreaterThan(10);
  await shots(page, 'a-intact');
  if (process.env.T999_PICKS) await hideTest(page, 'a');
  await view(page, RETRACT[0]);
  expect(await stroke(page, [0], 3)).toBeGreaterThan(0); // one line of peanut strokes along the vein
  await shots(page, 'b-sheet-opened');
  await view(page, RETRACT[0]);
  await stroke(page, [-1, 0, 1], 3); // widened: the fat beneath opens where the sheet is cleared
  await shots(page, 'c-fill-opened');
  if (process.env.T999_PICKS) {
    // diagnostic: what lies under given frame pixels in the c view at 0.30 (JSON [[x, y], …] in 1280×720 px)
    await view(page, RETRACT[0]);
    await lobes(page, 0);
    const hits = await page.evaluate(
      (pts) => {
        const { m3, rig } = window.__sim;
        return pts.map(([x, y]) =>
          rig ? (m3?.picker.pick((x / 1280) * 2 - 1, 1 - (y / 720) * 2, rig.camera)?.nodeName ?? null) : null,
        );
      },
      JSON.parse(process.env.T999_PICKS) as [number, number][],
    );
    console.log(`T999 picks: ${JSON.stringify(hits)}`);
    await hideTest(page, 'c');
    // hide-test: the c view with the vein meshes faded out
    await page.evaluate(() =>
      ['middle_lobe_vein', 'middle_lobe_vein_V4', 'middle_lobe_vein_V5'].forEach((n) =>
        window.__look?.setOpacity(n, 0),
      ),
    );
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/diag-c-r030-noveins-nolobes.png` });
    await page.evaluate(() =>
      ['middle_lobe_vein', 'middle_lobe_vein_V4', 'middle_lobe_vein_V5'].forEach((n) =>
        window.__look?.setOpacity(n, 1),
      ),
    );
    await lobes(page, 1);
  }
  // tension trio: the same opening at 0.30 / 0.55 / 1.0, each with the edge pull on and off (lobes faded)
  for (const k of [0.3, 0.55, 1]) {
    await view(page, k);
    await lobes(page, 0);
    await page.waitForTimeout(400);
    const tag = `${OUT}/d-tension-r${String(Math.round(k * 100)).padStart(3, '0')}`;
    const on = await page.screenshot(SAVE ? { path: `${tag}-nolobes.png` } : {});
    await page.evaluate(() => window.__look?.setDissectionTension(0));
    await page.waitForTimeout(400);
    const off = await page.screenshot(SAVE ? { path: `${tag}-notension-nolobes.png` } : {});
    await page.evaluate(() => window.__look?.setDissectionTension(1));
    await lobes(page, 1);
    console.log(`T999 ${TIER}: pixels moved by the tension at ${k}: ${await changed(on, off)}`);
  }
  const smp = await page.evaluate(
    () => (window as unknown as { __samplers: { max: number; limits: number[] } }).__samplers,
  );
  console.log(
    `T999 ${TIER}: max samplers in a program ${smp.max}; limits combined/fragment/vertex ${smp.limits}`,
  );
  const after = await programs();
  console.log(`T999 ${TIER}: programs at ready ${before}, after strokes + frames ${after}`);
  expect(after - before).toBe(0);
  expect(errors).toEqual([]);
});
