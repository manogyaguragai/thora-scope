import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { step03 } from '../../src/app/walkthrough/steps/step03';

// T995 frames (QA evidence, HILUM_SLICE_B §B3 "Stumps"): the middle-lobe vein on its chain at rest, with the lobe
// retracted (grasp-and-pull), under a peanut push; then the guided step-3 fire played through: the two stapled ends
// 1 s after the split, at rest, close (≈ 40 mm) and at working distance (≈ 80 mm), and with the lobe moved. The scope
// is put on its port line looking at the subject; meshes crossing the lens → subject sight lines are hidden (vessels
// stay). Logs the stump separation over the first 1.5 s after the split. 0 new programs. SAVE_FRAMES=1 only.
test.use({ viewport: { width: 1280, height: 720 } });

const SAVE = process.env.SAVE_FRAMES === '1';
const OUT = process.env.FRAMES_OUT ?? 'qa/frames/HS/B3/T995c';
const HIDE_UI = '#app *{visibility:hidden!important}#app canvas{visibility:visible!important}';
const VEIN = 'middle_lobe_vein';
const SETTLE_MS = 2500;
const OPEN_MS = 400; // src/core/config.ts staple.openMs (config.ts reads import.meta.env: not importable here)

async function frames(page: Page, n = 20): Promise<void> {
  await page.evaluate(async (k) => {
    for (let i = 0; i < k; i++) {
      window.__render.request();
      await new Promise((r) => requestAnimationFrame(r));
    }
  }, n);
}

/** Subject points (world): [0] = look-at (the cut / the vein's middle), then every chain particle of the vein. */
async function veinPts(page: Page): Promise<number[][]> {
  return page.evaluate((v) => {
    const vc = window.__sim.veinChain;
    const r = vc?.core.veins.find((q) => q.name === v);
    const w = vc?.core.world;
    if (!r || !w) return [];
    const pts: number[][] = [];
    const ids = r.cut < 0 ? [r.id] : [r.heart, r.lobe];
    for (const id of ids) {
      const a = w.chainStart[id] ?? 0;
      for (let i = 0; i < (w.chainCount[id] ?? 0); i++)
        pts.push([w.pos[(a + i) * 3] ?? 0, w.pos[(a + i) * 3 + 1] ?? 0, w.pos[(a + i) * 3 + 2] ?? 0]);
    }
    let c = pts[Math.floor(pts.length / 2)] ?? [0, 0, 0];
    if (r.cut >= 0) {
      // between the two stapled ends
      const h = ((w.chainStart[r.heart] ?? 0) + (w.chainCount[r.heart] ?? 1) - 1) * 3;
      const l = (w.chainStart[r.lobe] ?? 0) * 3;
      c = [0, 1, 2].map((k) => 0.5 * ((w.pos[h + k] ?? 0) + (w.pos[l + k] ?? 0)));
    }
    return [c, ...pts];
  }, VEIN);
}

/** Scope lens on its port line `dist` m short of pts[0], looking at it; meshes (not instruments / vessels) crossing
 *  the sight lines to pts are hidden (frames only). Returns a log line. */
async function frameOn(page: Page, pts: number[][], dist: number): Promise<string> {
  return page.evaluate(
    ([pts, dist]) => {
      type O = import('three').Object3D;
      type M = import('three').Mesh;
      type V = import('three').Vector3;
      const m3 = window.__sim.m3;
      const cam = window.__sim.rig?.camera as O | undefined;
      const ir = (window.__sim.m4 as unknown as { inst: { root: O } }).inst.root;
      const p0 = pts[0];
      if (!m3 || !cam || !p0) return 'not wired';
      const V3 = cam.position.constructor as new (x?: number, y?: number, z?: number) => V;
      const jc = new V3(p0[0], p0[1], p0[2]);
      const eye = m3.scope.port.pleura
        .clone()
        .sub(jc)
        .normalize()
        .multiplyScalar(dist as number)
        .add(jc);
      const m = cam.matrixWorld.clone().lookAt(eye, jc, cam.up);
      const quaternion = cam.quaternion.clone().setFromRotationMatrix(m);
      (m3.scope as unknown as { limit: unknown }).limit = null;
      m3.scope.snapTo({ position: eye, quaternion, fov: m3.scope.fovDeg }, m3.scope.port.id);
      m3.syncScope();
      let scene = ir;
      while (scene.parent) scene = scene.parent;
      scene.updateMatrixWorld(true);
      const a = new V3();
      const b = new V3();
      const c = new V3();
      const e1 = new V3();
      const e2 = new V3();
      const pv = new V3();
      const tv = new V3();
      const qv = new V3();
      const rays = (pts as number[][]).slice(1).map((p) => {
        const d = new V3(p[0], p[1], p[2]).sub(eye);
        const len = d.length();
        return { d: d.normalize(), len };
      });
      const hit = (d: V, len: number): boolean => {
        pv.crossVectors(d, e2);
        const det = e1.dot(pv);
        if (Math.abs(det) < 1e-12) return false;
        tv.subVectors(eye, a);
        const u = tv.dot(pv) / det;
        if (u < 0 || u > 1) return false;
        qv.crossVectors(tv, e1);
        const v = d.dot(qv) / det;
        if (v < 0 || u + v > 1) return false;
        const t = e2.dot(qv) / det;
        return t > 1e-4 && t < len - 0.004;
      };
      const meshes: M[] = [];
      scene.traverseVisible((o) => {
        if ((o as M).isMesh) meshes.push(o as M);
      });
      const hidden: string[] = [];
      for (const mesh of meshes) {
        let inst = false;
        for (let p: O | null = mesh; p; p = p.parent) if (p === ir) inst = true;
        if (inst || /vein|artery|bronch|staple|stump/i.test(mesh.name)) continue;
        const pos = mesh.geometry.getAttribute('position');
        const idx = mesh.geometry.getIndex();
        const n = idx ? idx.count : pos.count;
        let found = false;
        for (let i = 0; i < n && !found; i += 3) {
          mesh.getVertexPosition(idx ? idx.getX(i) : i, a).applyMatrix4(mesh.matrixWorld);
          mesh.getVertexPosition(idx ? idx.getX(i + 1) : i + 1, b).applyMatrix4(mesh.matrixWorld);
          mesh.getVertexPosition(idx ? idx.getX(i + 2) : i + 2, c).applyMatrix4(mesh.matrixWorld);
          e1.subVectors(b, a);
          e2.subVectors(c, a);
          for (const r of rays)
            if (hit(r.d, r.len)) {
              found = true;
              break;
            }
        }
        if (found) {
          mesh.visible = false;
          hidden.push(mesh.name);
        }
      }
      cam.updateMatrixWorld(true);
      return `${(dist as number) * 1000} mm; hidden ${hidden.join(', ')}`;
    },
    [pts, dist] as const,
  );
}

/** Frames only: every instrument drawn (layer 0) or not (layer 31: no camera renders it), so the stumps are seen from
 *  the same camera with the jaws in place. */
async function tools(page: Page, show: boolean): Promise<void> {
  await page.evaluate((show) => {
    const ir = (window.__sim.m4 as unknown as { inst: { root: import('three').Object3D } }).inst.root;
    ir.traverse((o) => o.layers.set(show ? 0 : 31));
  }, show);
  await frames(page, 4);
}

/** Gap (mm) between the heart stump's cut end and the lobe stump's cut end now. */
const gapMm = (page: Page): Promise<number> =>
  page.evaluate((v) => {
    const vc = window.__sim.veinChain;
    const r = vc?.core.veins.find((q) => q.name === v);
    const w = vc?.core.world;
    if (!r || !w || r.cut < 0) return 0;
    const h = ((w.chainStart[r.heart] ?? 0) + (w.chainCount[r.heart] ?? 1) - 1) * 3;
    const l = (w.chainStart[r.lobe] ?? 0) * 3;
    return Math.hypot((w.pos[h] ?? 0) - (w.pos[l] ?? 0), (w.pos[h + 1] ?? 0) - (w.pos[l + 1] ?? 0), (w.pos[h + 2] ?? 0) - (w.pos[l + 2] ?? 0)) * 1000; // prettier-ignore
  }, VEIN);

async function seekBeat(page: Page, id: string): Promise<void> {
  const index = step03.beats.findIndex((b) => b.id === id);
  expect(index).toBeGreaterThanOrEqual(0);
  await page.evaluate(async (b) => {
    const w = window.__sim.walkthrough;
    if (!w) throw new Error('no walkthrough');
    w.timeScale = 20;
    await new Promise<void>((res, rej) => {
      const timer = setTimeout(() => rej(new Error('pose not reached')), 90_000);
      const off = w.on('state', (st) => {
        const cb = w.currentBeat();
        const past = st.step === 3 && cb !== null && cb.index > b;
        const parked =
          st.step === 3 && cb?.index === b && (st.status === 'holding' || st.status === 'waiting');
        if (!past && !parked) return;
        w.pause();
        off();
        clearTimeout(timer);
        res();
      });
      void w.seek(3, b);
    });
    window.__sim.state.hrBpm = 0;
    window.__sim.state.rrPerMin = 0;
  }, index);
}

/** Lobe end of the (lobe piece of the) vein pulled `m` metres away from the heart end; 0 = let go. */
async function pullLobe(page: Page, m: number): Promise<void> {
  await page.evaluate(
    ([v, m]) => {
      const vc = window.__sim.veinChain;
      const r = vc?.core.veins.find((q) => q.name === v);
      if (!vc || !r) return;
      if (!m) return vc.pullTest(null);
      const w = vc.core.world;
      const id = r.cut < 0 ? r.id : r.lobe;
      const last = ((w.chainStart[id] ?? 0) + (w.chainCount[id] ?? 1) - 1) * 3;
      const lobe = [w.pos[last] ?? 0, w.pos[last + 1] ?? 0, w.pos[last + 2] ?? 0];
      const heart = vc.point(0, 0).target;
      const d = lobe.map((x, i) => x - (heart[i] ?? 0));
      const l = Math.hypot(...d) || 1;
      vc.pullTest(
        lobe,
        d.map((x) => (x / l) * (m as number)),
      );
    },
    [VEIN, m] as const,
  );
}

test('T995 vein stumps: rest, retracted, peanut push, both stumps after division', async ({ page }) => {
  test.skip(!SAVE, 'SAVE_FRAMES=1 only');
  test.setTimeout(400_000);
  mkdirSync(OUT, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  // T995: any division left without a stump (a cut that would show an open end) is warned at load by stumps.ts
  page.on('console', (m) => m.type() === 'warning' && /\[stumps\]/.test(m.text()) && console.log(m.text()));
  // guided: the stapler beat as the walkthrough frames it (context)
  await page.goto('/?view=scope&step=1&quality=high');
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 120_000 });
  await page.addStyleTag({ content: HIDE_UI });
  await seekBeat(page, 'stapler-in');
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: `${OUT}/0-guided-stapler-in.png` });

  // explore, step 3: scope inferior, framed on the whole vein
  await page.goto('/?mode=explore&view=scope&step=3&quality=high');
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 120_000 });
  const programs = await page.evaluate(() => window.__perf.programs);
  await page.addStyleTag({ content: HIDE_UI });
  await page.evaluate(() => {
    window.__sim.state.hrBpm = 0;
    window.__sim.state.rrPerMin = 0;
    window.__sim.m3?.scope.switchPort('port_inferior_8ICS');
    window.__sim.m3?.syncScope();
  });
  await page.waitForTimeout(SETTLE_MS);
  console.log('rest', await frameOn(page, await veinPts(page), 0.08));
  await frames(page);
  await page.screenshot({ path: `${OUT}/1-rest.png` });
  await pullLobe(page, 0.006);
  await page.waitForTimeout(SETTLE_MS);
  await frames(page);
  await page.screenshot({ path: `${OUT}/2-retracted.png` });
  await pullLobe(page, 0);
  await page.waitForTimeout(SETTLE_MS);
  await page.evaluate((v) => {
    const vc = window.__sim.veinChain;
    const r = vc?.core.veins.find((q) => q.name === v);
    if (!vc || !r) return;
    const k = Math.floor(r.line.k / 2);
    const p = vc.point(0, k).chain;
    const q = vc.point(0, k + 1).chain;
    const t = p.map((x, i) => (q[i] ?? 0) - x);
    // pushed sideways (⟂ the vein, ⟂ world up): a 5 mm ball overlapping the vein wall by 3 mm
    const s = [t[2] ?? 0, 0, -(t[0] ?? 0)];
    const l = Math.hypot(...s) || 1;
    const R = 0.005;
    const off = R + r.radius - 0.003;
    vc.pushTest((p[0] ?? 0) + ((s[0] ?? 0) / l) * off, (p[1] ?? 0) + ((s[1] ?? 0) / l) * off, (p[2] ?? 0) + ((s[2] ?? 0) / l) * off, R); // prettier-ignore
  }, VEIN);
  await page.waitForTimeout(SETTLE_MS);
  await frames(page);
  await page.screenshot({ path: `${OUT}/3-peanut-push.png` });
  await page.evaluate(() => window.__sim.veinChain?.pushTest(0, 0, 0, 0));
  await page.waitForTimeout(SETTLE_MS);

  // division: stapler seated on the vein through the anterior port, fired; separation recorded from the split on
  const c = await page.evaluate(async (v) => {
    const r = (await window.__sim.placeTool?.('clamp', v)) ?? 'no helper';
    window.__sim.m4?.press(true);
    window.__sim.m4?.press(false);
    return r;
  }, VEIN);
  console.log('clamp', c);
  const r = await page.evaluate(
    (v) => window.__sim.placeTool?.('stapler', v, 'vascular-curved', 'port_anterior_5ICS') ?? 'no helper',
    VEIN,
  );
  expect(r).toBe('ok');
  await page.evaluate(() => {
    window.__sim.m3?.scope.switchPort('port_inferior_8ICS');
    window.__sim.m3?.syncScope();
  });
  await page.waitForTimeout(SETTLE_MS);
  console.log('seated', await frameOn(page, await veinPts(page), 0.08));
  await frames(page);
  await page.screenshot({ path: `${OUT}/4-stapler-seated.png` });
  await tools(page, false);
  await page.screenshot({ path: `${OUT}/4b-before-fire-tools-hidden.png` });
  await tools(page, true);
  await page
    .evaluate((v) => {
      const W = window as unknown as { __sep: number[][] };
      W.__sep = [];
      let t0 = -1;
      const f = (): void => {
        const vc = window.__sim.veinChain;
        const r = vc?.core.veins.find((q) => q.name === v);
        const w = vc?.core.world;
        if (r && w && r.cut >= 0) {
          const now = performance.now();
          if (t0 < 0) t0 = now;
          const h = ((w.chainStart[r.heart] ?? 0) + (w.chainCount[r.heart] ?? 1) - 1) * 3;
          const l = (w.chainStart[r.lobe] ?? 0) * 3;
          W.__sep.push([
            now - t0,
            Math.hypot((w.pos[h] ?? 0) - (w.pos[l] ?? 0), (w.pos[h + 1] ?? 0) - (w.pos[l + 1] ?? 0), (w.pos[h + 2] ?? 0) - (w.pos[l + 2] ?? 0)) * 1000, // prettier-ignore
          ]);
        }
        if (t0 < 0 || performance.now() - t0 < 2500) requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
      const m4 = window.__sim.m4;
      const a = m4?.press(true);
      const b = m4?.press(false);
      return `${a} / ${b}`;
    }, VEIN)
    .then((m) => console.log('fire', m));
  const t0 = Date.now();
  for (;;) {
    const cut = await page.evaluate(
      (v) => window.__sim.veinChain?.core.veins.find((q) => q.name === v)?.cut ?? -1,
      VEIN,
    );
    if (cut >= 0 || Date.now() - t0 > 30_000) break;
    await page.waitForTimeout(30);
  }
  // T995b: the jaws open (config openMs after the split), the instruments come straight out (stapler + clamp), and
  // the frame is taken 1 s after the jaws opened (no jaws in view)
  await page.waitForTimeout(OPEN_MS);
  const tOpen = Date.now();
  // T995c: the same camera at the jaws opening and 1 s later, instruments not drawn
  await tools(page, false);
  await page.screenshot({ path: `${OUT}/5a-jaws-open-tools-hidden.png` });
  console.log(`gap at jaws open ${(await gapMm(page)).toFixed(2)} mm`);
  await page.waitForTimeout(Math.max(0, 1000 - (Date.now() - tOpen)));
  await page.screenshot({ path: `${OUT}/5b-open-plus-1s-tools-hidden.png` });
  console.log(`gap 1 s after jaws open ${(await gapMm(page)).toFixed(2)} mm`);
  await tools(page, true);
  await page.evaluate(() => {
    const m4 = window.__sim.m4;
    for (let i = 0; i < 8 && m4; i++) {
      const p = m4.occupancy.activePort ?? m4.occupancy.holds[0]?.port;
      if (!p) break;
      m4.withdrawPort(p);
    }
  });
  await page.waitForTimeout(OPEN_MS);
  await page.screenshot({ path: `${OUT}/5c-instruments-out.png` });
  console.log(
    'vertexS near the cut',
    await page.evaluate((v) => {
      type O = import('three').Object3D;
      let sc = (window.__sim.m4 as unknown as { inst: { root: O } }).inst.root;
      while (sc.parent) sc = sc.parent;
      const m = sc.getObjectByName(v) as import('three').Mesh | undefined;
      const a = m?.geometry.getAttribute('aChainS');
      const cut = window.__sim.veinChain?.core.veins.find((q) => q.name === v)?.cut ?? -1;
      if (!a) return 'none';
      const xs: number[] = [];
      for (let i = 0; i < a.count; i++) xs.push(a.getX(i));
      xs.sort((p, q) => p - q);
      let gap = 0;
      for (let i = 1; i < xs.length; i++) gap = Math.max(gap, (xs[i] ?? 0) - (xs[i - 1] ?? 0));
      const near = xs.filter((x) => Math.abs(x - cut) < 0.03).map((x) => x.toFixed(4));
      const core = window.__sim.veinChain?.core;
      const rec = core?.veins.find((q) => q.name === v);
      const o = ((rec?.row ?? 0) * 9 + 8) * 48 * 4;
      const row8 = core ? Array.from(core.data.subarray(o, o + 8)).map((x) => x.toFixed(4)) : [];
      return `n ${xs.length} cut ${cut.toFixed(4)} row8 ${row8.join(' ')} maxGap ${gap.toFixed(4)} near ${near.length}`;
    }, VEIN),
  );
  await page.waitForTimeout(SETTLE_MS);
  const sep = await page.evaluate(() => (window as unknown as { __sep: number[][] }).__sep);
  console.log(
    'separation (ms:mm)',
    sep
      .filter((_, i) => i % 5 === 0)
      .map(([t, d]) => `${(t ?? 0).toFixed(0)}:${(d ?? 0).toFixed(2)}`)
      .join(' '),
  );
  for (const [tag, dist] of [
    ['work', 0.08],
    ['close', 0.04],
  ] as const) {
    console.log(tag, await frameOn(page, await veinPts(page), dist));
    await frames(page);
    await page.screenshot({ path: `${OUT}/6-stumps-${tag}.png` });
  }
  await pullLobe(page, 0.006);
  await page.waitForTimeout(SETTLE_MS);
  await frames(page);
  await page.screenshot({ path: `${OUT}/7-stumps-lobe-moved.png` });
  await pullLobe(page, 0);
  expect(await page.evaluate(() => window.__perf.programs)).toBe(programs);
  expect(errors).toEqual([]);
});
