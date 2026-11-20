import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import sharp from 'sharp';

// HILUM_SLICE_B §B7 frames (T988): steps 2–3 start views from the owner-verified anterior-port lens, on one tier
// (SAVE_FRAMES=1, FRAME_TIER=medium|high, FRAME_OUT=qa/frames/HS/B7). Per frame: the view, then the same view with
// the arteries hidden (pixel diff = artery visible at retract_hilum 0.30). + the B5 SVC empty / full pair (T1005)
// from the step-2 start view: heart clock frozen at the fill wave's minimum and maximum.
const SAVE = process.env.SAVE_FRAMES === '1';
const TIER = process.env.FRAME_TIER ?? 'medium';
const OUT = `${process.env.FRAME_OUT ?? 'qa/frames/HS/B7'}/${TIER}`;
/** [step, beat index, id] (step02.ts / step03.ts beat order). */
const BEATS: readonly [number, number, string][] = [
  [2, 0, 'start'],
  [2, 3, 'grasp'],
  [2, 4, 'hilum'],
  [3, 0, 'hold'],
];
const ARTERIES = [
  'pulmonary_artery_tree',
  'middle_lobe_artery',
  'middle_lobe_artery_A4',
  'middle_lobe_artery_A5',
];
const PHRENIC = 'phrenic_nerve_right';
/** SVC pair crop (px of the 1280×720 frame: left, top, width, height): where the empty/full diff lands. */
const SVC_CROP = [560, 100, 460, 280] as const;
/** A pixel counts as changed when any channel moves by more than this (0–255). */
const DIFF_MIN = 24;
/** SVC fill (mediastinal_surface `svc_fill` influence) sampled at this many heart phases for its min / max. */
const PHASES = 100;
test.use({ viewport: { width: 1280, height: 720 } });

const opacity = (page: Page, names: readonly string[], a: number) =>
  page.evaluate(([n, o]) => n.forEach((x) => window.__look?.setOpacity(x, o)), [names, a] as const);

/** Changed pixels (count, %, bbox) between two screenshots. */
async function changed(a: Buffer, b: Buffer): Promise<string> {
  const [x, y] = await Promise.all([a, b].map((p) => sharp(p).removeAlpha().raw().toBuffer()));
  const w = (await sharp(a).metadata()).width ?? 1;
  if (!x || !y) return 'n/a';
  let n = 0;
  const box = [Infinity, Infinity, -1, -1];
  for (let i = 0; i < x.length; i += 3)
    if (Math.max(...[0, 1, 2].map((c) => Math.abs((x[i + c] ?? 0) - (y[i + c] ?? 0)))) > DIFF_MIN) {
      n++;
      const px = (i / 3) % w;
      const py = Math.floor(i / 3 / w);
      box[0] = Math.min(box[0] as number, px);
      box[1] = Math.min(box[1] as number, py);
      box[2] = Math.max(box[2] as number, px);
      box[3] = Math.max(box[3] as number, py);
    }
  return `${n} px (${((300 * n) / x.length).toFixed(3)} %) bbox ${n ? box.join(',') : '-'}`;
}

async function playTo(page: Page, step: number, beat: number): Promise<string> {
  return page.evaluate(
    async ([s, b]) => {
      const w = window.__sim.walkthrough;
      if (!w) throw new Error('no walkthrough hook');
      w.timeScale = 20;
      await w.seek(s, b);
      // The run fast-forwards the earlier beats first (beat counts up to b), then plays b: pause as it ends.
      const t0 = performance.now();
      while (performance.now() - t0 < 60_000 && w.state().beat < b)
        await new Promise((r) => setTimeout(r, 20));
      // Beat b at real time, paused on the first frame after it ends (the next beat's move has not started).
      w.timeScale = 1;
      const done0 = w.state().done;
      while (performance.now() - t0 < 120_000 && w.state().beat === b && w.state().done === done0)
        await new Promise((r) => requestAnimationFrame(r));
      if (w.state().status === 'playing') w.pause();
      await new Promise((r) => setTimeout(r, 600));
      const st = w.state();
      const { state, m3, rig } = window.__sim;
      const p = rig?.camera.position;
      const f = st.framing;
      // Holding jaws (inferior grasper tip) in the lens's NDC (|x|,|y| ≤ 1 = in frame).
      const cam = rig?.camera;
      const h = window.__sim.m4?.occupancy.holds[0];
      const tip = cam?.position.clone();
      const jaws =
        h && tip && cam && window.__sim.m4?.walk.heldTip(h.port, tip)
          ? `${[tip.x, tip.y, tip.z].map((v) => v.toFixed(4)).join(',')} ndc ${[...tip.project(cam).toArray()].map((v) => v.toFixed(2)).join(',')}`
          : 'none';
      // Phrenic path (pick-only mesh under the pale band of mediastinal_surface): share of its vertices in the
      // lens's NDC square and their NDC bbox.
      let band = 'none';
      const nerve = cam?.parent?.getObjectByName('phrenic_nerve_right') as
        (import('three').Mesh & { geometry: import('three').BufferGeometry }) | undefined;
      if (nerve && cam) {
        nerve.updateWorldMatrix(true, false);
        const pos = nerve.geometry.getAttribute('position');
        const v = cam.position.clone();
        let n = 0;
        const bb = [9, 9, -9, -9];
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(nerve.matrixWorld).project(cam);
          if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) continue;
          n++;
          bb[0] = Math.min(bb[0] as number, v.x);
          bb[1] = Math.min(bb[1] as number, v.y);
          bb[2] = Math.max(bb[2] as number, v.x);
          bb[3] = Math.max(bb[3] as number, v.y);
        }
        band = `${n}/${pos.count} ndc ${bb.map((x) => x.toFixed(2)).join(',')}`;
      }
      return (
        `phrenic ${band} ${st.status} beat ${st.beat} err ${st.error} retract_hilum ${state.retract_hilum.toFixed(2)} lateral ${state.retract_RML_lateral.toFixed(2)} ` +
        `holds ${st.holds.length} lens ${p ? [p.x, p.y, p.z].map((v) => v.toFixed(4)).join(',') : '?'} ` +
        `jaws ${jaws} depth ${m3?.scope.depth.toFixed(4)} optic ${m3?.scope.opticAngleDeg.toFixed(1)} framing ${JSON.stringify(f)}`
      );
    },
    [step, beat] as const,
  );
}

test(`B7 steps 2–3 start views + SVC pair, quality=${TIER}`, async ({ page }) => {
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
    const info = await playTo(page, step, beat);
    console.log(`B7 ${TIER} s0${step} ${id}: ${info}`);
    const name = `${OUT}/s0${step}-b${String(beat).padStart(2, '0')}-${id}`;
    // Heart + breath clocks frozen for the diff pair (else the beat itself changes pixels).
    await page.evaluate(() => {
      const s = window.__sim.state;
      s.hrBpm = s.rrPerMin = 0;
    });
    await page.waitForTimeout(300);
    const on = await page.screenshot({ path: `${name}.png` });
    const again = await page.screenshot();
    console.log(`B7 ${TIER} s0${step} ${id}: noise (same view twice) ${await changed(on, again)}`);
    await opacity(page, ARTERIES, 0);
    await page.waitForTimeout(400);
    const off = await page.screenshot({ path: `${name}-noarteries.png` });
    await opacity(page, ARTERIES, 1);
    // Phrenic band in frame: the same diff with the nerve hidden (must change pixels).
    await opacity(page, [PHRENIC], 0);
    await page.waitForTimeout(400);
    const noPhrenic = await page.screenshot();
    await opacity(page, [PHRENIC], 1);
    console.log(
      `B7 ${TIER} s0${step} ${id}: phrenic pixels (hidden-nerve diff) ${await changed(on, noPhrenic)}`,
    );
    console.log(`B7 ${TIER} s0${step} ${id}: artery pixels (hidden-artery diff) ${await changed(on, off)}`);
  }
  // SVC empty / full from the step-2 start view (heart clock frozen; the walkthrough paused).
  await playTo(page, 2, 4);
  // Wave read back from the morph the frame loop wrote (heart clock frozen at each phase for two frames).
  const wave = await page.evaluate(async (n) => {
    const s = window.__sim.state;
    s.hrBpm = 0;
    const mesh = window.__sim.rig?.camera.parent?.getObjectByName('mediastinal_surface') as
      { morphTargetDictionary?: Record<string, number>; morphTargetInfluences?: number[] } | undefined;
    const k = mesh?.morphTargetDictionary?.svc_fill;
    if (k === undefined) throw new Error('no svc_fill morph');
    const out: number[] = [];
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    for (let i = 0; i < n; i++) {
      s.heartPhase = i / n;
      await frame();
      await frame();
      out.push(mesh?.morphTargetInfluences?.[k] ?? -1);
    }
    return out;
  }, PHASES);
  const lo = wave.indexOf(Math.min(...wave));
  const hi = wave.indexOf(Math.max(...wave));
  const shots: Buffer[] = [];
  for (const [tag, ph] of [
    ['empty', lo / PHASES],
    ['full', hi / PHASES],
  ] as const) {
    await page.evaluate((x) => {
      const s = window.__sim.state;
      s.hrBpm = 0;
      s.heartPhase = x;
    }, ph);
    await page.waitForTimeout(600);
    shots.push(await page.screenshot({ path: `${OUT}/svc-${tag}.png` }));
    console.log(
      `B7 ${TIER} svc ${tag}: phase ${ph.toFixed(3)} fill ${(wave[Math.round(ph * PHASES)] ?? -1).toFixed(3)}`,
    );
  }
  console.log(`B7 ${TIER} svc empty vs full: ${await changed(shots[0] as Buffer, shots[1] as Buffer)}`);
  // Side-by-side 2× crop of the region that changes (empty | full), for reading the change by eye.
  const crop = { left: SVC_CROP[0], top: SVC_CROP[1], width: SVC_CROP[2], height: SVC_CROP[3] };
  const halves = await Promise.all(
    shots.map((b) =>
      sharp(b)
        .extract(crop)
        .resize(crop.width * 2)
        .png()
        .toBuffer(),
    ),
  );
  await sharp({
    create: { width: crop.width * 4 + 8, height: crop.height * 2, channels: 3, background: '#000' },
  })
    .composite(halves.map((input, i) => ({ input, left: i * (crop.width * 2 + 8), top: 0 })))
    .png()
    .toFile(`${OUT}/svc-empty-vs-full-crop.png`);
  const after = await page.evaluate(() => window.__perf.programs);
  console.log(`B7 ${TIER}: programs at ready ${programs}, after frames ${after}`);
  expect(after).toBe(programs);
  expect(errors).toEqual([]);
});
