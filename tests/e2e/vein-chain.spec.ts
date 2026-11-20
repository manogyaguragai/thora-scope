import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { step03 } from '../../src/app/walkthrough/steps/step03';

// T922 / T923 chain-driven veins. Assertions: the three chain veins, at rest with no contact, a grasp-and-pull strains
// the vein, the real peanut deflects it and it settles back to its no-contact shape, stapling splits the chain (heart
// stump still, lobe stump follows the lobe), no new programs, no console errors; solver time per quality tier (headless
// SwiftShader: relative numbers only). SAVE_FRAMES=1 also writes the frame sheets to qa/frames/HS/T922/ and
// qa/frames/HS/T923/. T994: the chain owns the poses (rest length floored, load-time bend, weak bowed targets), so with
// no contact it no longer sits on the morph-only mesh where a pose shortens or kinks a vein: the deviation from the
// morph is logged, not bounded; contact and settling are measured against the chain's own no-contact shape.
const SAVE = process.env.SAVE_FRAMES === '1';
const OUT = 'qa/frames/HS/T922';
const OUT3 = 'qa/frames/HS/T923';
const shot = async (page: Page, path: string): Promise<void> => {
  if (SAVE) await page.screenshot({ path });
};
test.use({ viewport: { width: 1280, height: 720 } });

type V3 = [number, number, number];
const stats = (page: Page) => page.evaluate(() => window.__sim.veinChain?.stats());

async function at(page: Page, step: number, beat: number): Promise<void> {
  await page.evaluate(
    async ([s, b]) => {
      const w = window.__sim.walkthrough;
      if (!w) throw new Error('no walkthrough');
      w.timeScale = 20;
      await w.seek(s as number, b as number);
      await w.settle('beat');
      w.pause();
    },
    [step, beat],
  );
  await page.waitForTimeout(2500); // chain settles (< 2 s) + camera at rest
}

/** Frames only: the walkthrough views of steps 2–3 currently have a lobe in front of the hilum (port change, not
 *  T922); the lung lobes go to opacity 0 (pre-compiled transparent variant, no program change) so the vein is seen. */
const lungs = (page: Page, show: boolean) =>
  page.evaluate((v) => {
    for (const [n, st] of Object.entries(window.__sim.anatomy.structures))
      if ((st as { group?: string }).group === 'lungs') window.__look?.setOpacity(n, v ? 1 : 0);
  }, show);

/** Per-frame recorder: ms since start, deviation from the morph-only mesh (mm), largest particle speed (m/s), and
 *  every chain particle's position; stops when window.__recStop is set. */
type Rec = { t: number; dev: number; speed: number; pos: Float64Array };
const record = (page: Page) =>
  page.evaluate(() => {
    const W = window as unknown as { __rec: Rec[]; __recStop?: boolean };
    const rec: Rec[] = [];
    W.__rec = rec;
    W.__recStop = false;
    const t0 = performance.now();
    const f = (): void => {
      const vc = window.__sim.veinChain;
      const s = vc?.stats();
      const w = vc?.core.world;
      if (s && w)
        rec.push({
          t: performance.now() - t0,
          dev: s.maxDisplacementMm,
          speed: w.maxSpeed(),
          pos: w.pos.slice(0, w.particleCount * 3),
        });
      if (rec.length < 20000 && !W.__recStop) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });

async function load(page: Page, query = ''): Promise<number> {
  await page.goto(`/?view=scope&step=1${query}`);
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 120_000 });
  await page.evaluate(() => window.__sim.veinChain?.stats()); // starts the solver timing
  return page.evaluate(() => window.__perf.programs);
}

test('T922 vein chain frames', async ({ page }) => {
  test.setTimeout(900_000);
  if (SAVE) mkdirSync(OUT, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const programs = await load(page);
  expect(await page.evaluate(() => window.__sim.veinChain?.stats().veins)).toEqual([
    'middle_lobe_vein',
    'middle_lobe_vein_V4',
    'middle_lobe_vein_V5',
  ]);

  // (a) no contact: morph-only vs chain.
  for (const [step, beat, name] of [
    [2, 4, 's02-b04-hilum'],
    [3, 0, 's03-b00-hold'],
    [3, 2, 's03-b02-strands'],
  ] as const) {
    await at(page, step, beat);
    await lungs(page, false);
    const s = await stats(page);
    console.log(`(a) ${name}: ${JSON.stringify(s)}`);
    await page.evaluate(() => window.__sim.veinChain?.setEnabled(false));
    await page.waitForTimeout(300);
    await shot(page, `${OUT}/a-${name}-morph-only.png`);
    await page.evaluate(() => window.__sim.veinChain?.setEnabled(true));
    await page.waitForTimeout(300);
    await shot(page, `${OUT}/a-${name}-chain.png`);
    // T994: with no contact the chain is at rest in its own shape (its deviation from the morph-only mesh is logged).
    const speed = await page.evaluate(() => window.__sim.veinChain?.core.world.maxSpeed() ?? 1);
    expect.soft(speed, `${name}: chain at rest (m/s)`).toBeLessThan(0.005);
  }

  // (b) hard pull on the middle lobe, beyond the trunk's lobe end, away from the heart end.
  await at(page, 3, 0);
  await lungs(page, false);
  await shot(page, `${OUT}/b-s03-b00-rest.png`);
  // The lobe retracted harder than the shape keys go: a grasp-and-pull on the lobe where the trunk enters it, pulled the
  // full pull.max (6 mm) outward along the trunk's end tangent (the shader moves the lobe tissue there too).
  const pull = await page.evaluate(() => {
    const vc = window.__sim.veinChain;
    if (!vc) return null;
    const K = vc.stats().k;
    const lobe = vc.point(0, K - 1).target as V3;
    const prev = vc.point(0, K - 4).target as V3;
    const d = lobe.map((v, i) => v - (prev[i] ?? 0));
    const l = Math.hypot(...d);
    const u = d.map((v) => v / l);
    vc.pullTest(
      lobe.map((v, i) => v + (u[i] ?? 0) * 0.005),
      u.map((v) => v * 0.006),
    );
    return { dir: u.map((v) => +v.toFixed(3)) };
  });
  await page.waitForTimeout(2500);
  const sb = await stats(page);
  console.log(`(b) pull ${JSON.stringify(pull)} → ${JSON.stringify(sb)}`);
  await shot(page, `${OUT}/b-s03-b00-pulled.png`);
  expect(sb?.stretchMax ?? 0).toBeGreaterThan(1.05);
  await page.evaluate(() => window.__sim.veinChain?.pullTest(null));
  await page.waitForTimeout(2500);
  const sb2 = await stats(page);
  console.log(`(b) released → ${JSON.stringify(sb2)}`);
  await shot(page, `${OUT}/b-s03-b00-released.png`);

  // (c) peanut beat of step 3 in real time: frames through the beat and after it; per-frame deviation recorded.
  await at(page, 3, 4); // peanut in
  await lungs(page, false);
  await record(page);
  await page.evaluate(() => {
    const w = window.__sim.walkthrough;
    if (!w) return;
    w.timeScale = 1;
    w.play();
  });
  const seq: string[] = [];
  const beats = step03.beats.map((b) => b.id);
  const outAt = beats.indexOf('peanut-out');
  for (let i = 0; i < 24; i++) {
    await lungs(page, false); // beats may re-apply visibility
    const s = await stats(page);
    const b = await page.evaluate(() => window.__sim.walkthrough?.currentBeat()?.id);
    const name = `c-${String(i).padStart(2, '0')}`;
    seq.push(`${name} ${b} dev ${s?.maxDisplacementMm.toFixed(2)} mm stretch ${s?.stretchMax.toFixed(3)}`);
    await shot(page, `${OUT}/${name}.png`);
    await page.waitForTimeout(350);
  }
  // T994 / QA-T993 (spec:165): the 24 samples above take ~8.5 s without screenshots but ~12 s with them, and the
  // peanut beat runs longer than 8.5 s: the QA run stopped recording mid-contact (stretch 1.45 at the last sample,
  // beat still 'peanut'), so "the sequence runs past the last contact" failed. Keep recording until the peanut is out
  // (its withdraw beat done: the next beat has begun), then pause there and record 3 s more, whatever the loop's pace.
  const tOut = Date.now();
  while (Date.now() - tOut < 60_000) {
    const b = await page.evaluate(() => window.__sim.walkthrough?.currentBeat()?.id ?? '');
    if (beats.indexOf(b) > outAt) break;
    await page.waitForTimeout(100);
  }
  await page.evaluate(() => window.__sim.walkthrough?.pause());
  await page.waitForTimeout(3000);
  await page.evaluate(() => ((window as unknown as { __recStop?: boolean }).__recStop = true));
  console.log(`(c)\n${seq.join('\n')}`);
  // Deflection = how far any chain particle sits from the chain's own no-contact shape (its positions at the end, the
  // peanut out and the chain at rest; T994: that shape is no longer the morph-only mesh where a pose shortens or kinks a
  // vein, so the morph deviation is only logged).
  const sum = await page.evaluate(() => {
    const rec = (window as unknown as { __rec: Rec[] }).__rec;
    const end = rec.at(-1);
    const out: [number, number][] = [];
    for (const r of rec) {
      let m = 0;
      for (let i = 0; end && i + 2 < r.pos.length; i += 3)
        m = Math.max(
          m,
          Math.hypot(
            (r.pos[i] ?? 0) - (end.pos[i] ?? 0),
            (r.pos[i + 1] ?? 0) - (end.pos[i + 1] ?? 0),
            (r.pos[i + 2] ?? 0) - (end.pos[i + 2] ?? 0),
          ) * 1000,
        );
      out.push([r.t, m]);
    }
    return { rec: out, dev: end?.dev ?? 0, speed: end?.speed ?? 1 };
  });
  const rec = sum.rec;
  console.log(
    `(c) no-contact deviation from the morph-only mesh ${sum.dev.toFixed(2)} mm, end speed ${sum.speed}`,
  );
  expect(sum.speed).toBeLessThan(0.005); // at rest at the end
  // Settling: after each contact episode (deflection > 0.5 mm) ends, time until it stays < 0.5 mm.
  let last = -1;
  for (const [t, d] of rec) if (d > 0.5) last = t;
  const peak = Math.max(...rec.map((r) => r[1]));
  console.log(
    `(c) samples ${rec.length}, peak ${peak.toFixed(2)} mm, last > 0.5 mm at ${last.toFixed(0)} ms of ${rec.at(-1)?.[0].toFixed(0)} ms`,
  );
  const series = rec
    .filter((_, i) => i % 6 === 0)
    .map(([t, d]) => `${(t / 1000).toFixed(2)}:${d.toFixed(2)}`);
  console.log(`(c) series ${series.join(' ')}`);
  // The real peanut (step 3 peanut beat) deflects the vein; after the last contact it settles (< 0.5 mm) within 2 s.
  expect(peak).toBeGreaterThan(1);
  const end = rec.at(-1)?.[0] ?? 0;
  expect(end - last).toBeGreaterThan(1000); // the sequence runs past the last contact (and stays settled ≥ 1 s)
  const settled = rec.find(([t, d]) => t > last && d < 0.5);
  expect((settled?.[0] ?? Infinity) - last).toBeLessThan(2000);

  expect(await page.evaluate(() => window.__perf.programs)).toBe(programs);
  expect(errors).toEqual([]);
});

// T923: stapling on the chain, guided step 3 (the fat is dissected, the view frames the vein): pass, clamp, mid-fire,
// open, stumps at rest, then the lobe moves: its stump follows, the heart stump stays.
const VEIN = 'middle_lobe_vein';
// T1019: the beats run on frame time, slower than wall time under parallel load: wall-time cap only (no poll count).
const FIRE_WAIT_MS = 120_000;
const HIDE_UI = '#app *{visibility:hidden!important}#app canvas{visibility:visible!important}';
test('T923 stapling the vein on chains', async ({ page }) => {
  test.setTimeout(300_000);
  if (SAVE) mkdirSync(OUT3, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const programs = await load(page);
  const stIn = step03.beats.findIndex((b) => b.id === 'stapler-in');
  expect(stIn).toBeGreaterThan(0);
  await at(page, 3, stIn); // the stapler is in, open across the vein: the anvil has passed behind it
  await page.addStyleTag({ content: HIDE_UI });
  await lungs(page, false);
  await page.waitForTimeout(800);
  await shot(page, `${OUT3}/1-pass.png`);
  await page.evaluate(() => {
    const w = window.__sim.walkthrough;
    if (!w) return;
    w.timeScale = 1;
    w.play();
  });
  const t0 = Date.now();
  const got = { clamp: false, mid: false, open: false };
  while (Date.now() - t0 < FIRE_WAIT_MS) {
    const q = await page.evaluate((v) => {
      const vc = window.__sim.veinChain;
      const m4 = window.__sim.m4;
      return {
        cut: vc?.core.veins.find((r) => r.name === v)?.cut ?? -1,
        revealed: m4?.staples.revealed ?? 0,
        perLine: m4?.staples.perLine ?? 1,
        beat: window.__sim.walkthrough?.currentBeat()?.id ?? '',
      };
    }, VEIN);
    if (q.beat === 'fire' && !got.clamp && q.revealed === 0 && q.cut < 0) {
      await page.waitForTimeout(300);
      await shot(page, `${OUT3}/2-clamp.png`);
      got.clamp = true;
    } else if (!got.mid && q.revealed > 0 && q.revealed < q.perLine && q.cut < 0) {
      await shot(page, `${OUT3}/3-mid-fire.png`);
      got.mid = true;
    } else if (!got.open && q.cut > 0) {
      await page.waitForTimeout(250);
      await shot(page, `${OUT3}/4-open.png`);
      got.open = true;
    }
    if (q.beat === 'stumps' || (got.open && q.beat !== 'fire' && q.beat !== 'stapler-out')) break;
    await page.waitForTimeout(40);
  }
  console.log(`T923 fire frames ${JSON.stringify(got)}`);
  expect(got.open).toBe(true);
  await page.evaluate(() => window.__sim.walkthrough?.pause());
  await page.waitForTimeout(2000);
  await lungs(page, false);
  await shot(page, `${OUT3}/5-stumps-at-rest.png`);
  const offsets = () =>
    page.evaluate((v) => {
      const o = new Float64Array(6);
      const ok = window.__sim.veinChain?.cutOffsets(v, o) ?? false;
      return {
        ok,
        heart: Math.hypot(o[0] ?? 0, o[1] ?? 0, o[2] ?? 0) * 1000,
        lobe: Math.hypot(o[3] ?? 0, o[4] ?? 0, o[5] ?? 0) * 1000,
        o: Array.from(o),
        // Every particle of each stump (heart piece, lobe piece), world.
        pieces: [
          window.__sim.veinChain?.core.veins[0]?.heart ?? -1,
          window.__sim.veinChain?.core.veins[0]?.lobe ?? -1,
        ].map((id) => {
          const w = window.__sim.veinChain?.core.world;
          if (!w || id < 0) return [];
          const a = w.chainStart[id] ?? 0;
          return Array.from(w.pos.subarray(a * 3, (a + (w.chainCount[id] ?? 0)) * 3));
        }),
        speed: window.__sim.veinChain?.core.world.maxSpeed() ?? 1,
      };
    }, VEIN);
  const rest = await offsets();
  expect(rest.ok).toBe(true);
  expect(rest.speed).toBeLessThan(0.01); // at rest within 2 s
  // The lobe moves: grasped where the vein enters it and pulled 6 mm (pull.max) away from the hilum (the shader moves
  // the lobe tissue there too): the lobe stump follows, the heart stump stays put.
  await page.evaluate(() => {
    const vc = window.__sim.veinChain;
    if (!vc) return;
    const K = vc.stats().k;
    const w = vc.core.world;
    const r = vc.core.veins[0];
    if (!r) return;
    const last = ((w.chainStart[r.lobe] ?? 0) + (w.chainCount[r.lobe] ?? 1) - 1) * 3;
    const lobe = [w.pos[last] ?? 0, w.pos[last + 1] ?? 0, w.pos[last + 2] ?? 0];
    const heart = vc.point(0, 0).target;
    const d = lobe.map((v, i) => v - (heart[i] ?? 0));
    const l = Math.hypot(...d) || 1;
    vc.pullTest(
      lobe,
      d.map((v) => (v / l) * 0.006),
    );
    return K;
  });
  await page.waitForTimeout(2000);
  await lungs(page, false);
  await shot(page, `${OUT3}/6-lobe-moved.png`);
  const moved = await offsets();
  console.log(
    `T923 stapled ends (mm from the fire): at rest ${JSON.stringify(rest)}, lobe moved ${JSON.stringify(moved)}`,
  );
  // Largest particle displacement of each stump (0 = heart, 1 = lobe) between rest and lobe moved (mm).
  const move = (q: number): number => {
    const a = rest.pieces[q] ?? [];
    const b = moved.pieces[q] ?? [];
    let m = 0;
    for (let i = 0; i + 2 < a.length; i += 3)
      m = Math.max(
        m,
        Math.hypot(
          (b[i] ?? 0) - (a[i] ?? 0),
          (b[i + 1] ?? 0) - (a[i + 1] ?? 0),
          (b[i + 2] ?? 0) - (a[i + 2] ?? 0),
        ),
      );
    return m * 1000;
  };
  console.log(`T923 lobe moved: heart stump ${move(0).toFixed(2)} mm, lobe stump ${move(1).toFixed(2)} mm`);
  expect(move(0)).toBeLessThan(1.5); // the heart stump stays put
  expect(move(1)).toBeGreaterThan(3); // the lobe stump follows the lobe
  await page.evaluate(() => window.__sim.veinChain?.pullTest(null));
  expect(await page.evaluate(() => window.__perf.programs)).toBe(programs);
  expect(errors).toEqual([]);
});

for (const q of ['low', 'medium', 'high', 'ultra'])
  test(`T922 solver time, quality=${q} (headless)`, async ({ page }) => {
    test.setTimeout(300_000);
    await load(page, `&quality=${q}`);
    await at(page, 2, 4);
    await page.waitForTimeout(4000);
    const s = await stats(page);
    const fps = await page.evaluate(() => (window.__perf as unknown as { fps?: number }).fps ?? null);
    console.log(
      `SOLVER ${q} (K=${s?.k}): avg ${s?.solverMsAvg.toFixed(4)} ms last ${s?.solverMsLast.toFixed(4)} ms (fps ${fps})`,
    );
  });
