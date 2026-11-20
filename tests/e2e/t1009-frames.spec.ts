import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { step03 } from '../../src/app/walkthrough/steps/step03';

// T1009 frames (QA evidence, HILUM_SLICE_B §B6 last bullets): the modelled stapler under the scope light, closed and
// open: at the step 3 `stapler-in` beat (guided camera), then in explore (stapler seated on the vein) framed near the
// lens (≈ 40 mm) and at working distance (≈ 80 mm); then the vein
// division played through and the fired staple lines on both stumps (the walkthrough's own view, then the scope put
// on its port line ≈ 60 mm from the staples). Meshes crossing the lens → subject sight lines are hidden for the
// framed shots (vessels stay). 0 new programs. Frames → qa/frames/HS/B6/T1009/.
test.use({ viewport: { width: 1280, height: 720 } });

const SAVE = process.env.SAVE_FRAMES === '1';
const OUT = process.env.FRAMES_OUT ?? 'qa/frames/HS/B6/T1009b'; // T1009b: re-shot here
const HIDE_UI = '#app *{visibility:hidden!important}#app canvas{visibility:visible!important}';
const SETTLE_MS = 2500;
const JAW_M = 0.04; // stapler_head → jaw centre along the jaws
const JAW_SPAN_M = 0.078; // jaw length sampled for the sight lines

type Inst = {
  setJaw(v: number): void;
  setHeadPose(t: number, a: number, r: number): void;
  setKnob(p: number): void;
};

async function frames(page: Page, n = 20): Promise<void> {
  await page.evaluate(async (k) => {
    for (let i = 0; i < k; i++) {
      window.__render.request(); // a paused walkthrough may hold rendering
      await new Promise((r) => requestAnimationFrame(r));
    }
  }, n);
}

/** Jaw opening held for the shot (the seated stapler's frame loop writes its own jaw / pose / knob each frame, so
 *  those setters become no-ops on this page from the first call on: frames only). */
async function jaw(page: Page, open: number): Promise<void> {
  await page.evaluate((open) => {
    const inst = (window.__sim.m4 as unknown as { inst: Inst }).inst;
    const w = window as unknown as { __t1009?: Inst };
    if (!w.__t1009) {
      w.__t1009 = {
        setJaw: inst.setJaw.bind(inst),
        setHeadPose: inst.setHeadPose.bind(inst),
        setKnob: inst.setKnob.bind(inst),
      };
      inst.setJaw = () => undefined;
      inst.setHeadPose = () => undefined;
      inst.setKnob = () => undefined;
    }
    w.__t1009.setJaw(open);
    w.__t1009.setHeadPose(0, 0, 0);
    w.__t1009.setKnob(0);
  }, open);
  await frames(page);
}

/** Subject points (world): 'jaws' = along the stapler jaws; 'staples' = centre of the formed staple instances. */
async function subject(page: Page, what: 'jaws' | 'staples'): Promise<number[][]> {
  return page.evaluate(
    ([what, jc, span]) => {
      type O = import('three').Object3D;
      const m4 = window.__sim.m4 as unknown as {
        inst: { tools: Record<string, O> };
        staples: { staples: import('three').InstancedMesh };
      };
      if (what === 'jaws') {
        const head = m4.inst.tools.stapler?.getObjectByName('stapler_head');
        if (!head) return [];
        head.updateWorldMatrix(true, false);
        const p = head.getWorldPosition(head.position.clone());
        const d = head.getWorldDirection(head.position.clone());
        const pts: number[][] = [];
        for (let k = 0; k <= 6; k++)
          pts.push(
            p
              .clone()
              .addScaledVector(d, ((span as number) * k) / 6)
              .toArray(),
          );
        pts.unshift(
          p
            .clone()
            .addScaledVector(d, jc as number)
            .toArray(),
        ); // [0] = look-at point
        return pts;
      }
      const im = m4.staples.staples;
      const arr = im.instanceMatrix.array;
      const c = [0, 0, 0];
      const pts: number[][] = [];
      for (let i = 0; i < im.count; i++) {
        const o = i * 16;
        if (Math.abs(arr[o] ?? 0) + Math.abs(arr[o + 1] ?? 0) + Math.abs(arr[o + 2] ?? 0) < 1e-9) continue;
        const q = [arr[o + 12] ?? 0, arr[o + 13] ?? 0, arr[o + 14] ?? 0];
        pts.push(q);
        for (let k = 0; k < 3; k++) c[k] = (c[k] ?? 0) + (q[k] ?? 0);
      }
      if (!pts.length) return [];
      pts.unshift(c.map((v) => v / pts.length));
      return pts;
    },
    [what, JAW_M, JAW_SPAN_M] as const,
  );
}

/** Scope lens on its port line `dist` m short of pts[0], looking at it; then every non-instrument, non-vessel mesh
 *  crossing the lens → pts sight lines is hidden (frames only). Returns a log line. */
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
      // frames only: no lens collision clamp (the occluders hidden below still count for it) → the asked distance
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
      const lens = cam.getWorldPosition(new V3());
      return `${(dist as number) * 1000} mm (lens ${(lens.distanceTo(jc) * 1000).toFixed(0)} mm from the subject, port → subject ${(m3.scope.port.pleura.distanceTo(jc) * 1000).toFixed(0)} mm); hidden ${hidden.join(', ')}`;
    },
    [pts, dist] as const,
  );
}

async function seekBeat(page: Page, id: string, play: boolean): Promise<void> {
  const index = step03.beats.findIndex((b) => b.id === id);
  expect(index).toBeGreaterThanOrEqual(0);
  await page.evaluate(
    async ([b, play]) => {
      const w = window.__sim.walkthrough;
      if (!w) throw new Error('no walkthrough');
      w.timeScale = 20;
      // parked on the beat (holding / waiting) or just past it → paused there (as the T1008 frames)
      await new Promise<void>((res, rej) => {
        const timer = setTimeout(() => rej(new Error('pose not reached')), 90_000);
        const off = w.on('state', (st) => {
          const cb = w.currentBeat();
          const past = st.step === 3 && cb !== null && cb.index > (b as number);
          const parked =
            st.step === 3 && cb?.index === b && (st.status === 'holding' || st.status === 'waiting');
          if (!past && !parked) return;
          w.pause();
          off();
          clearTimeout(timer);
          res();
        });
        void w.seek(3, b as number);
      });
      if (play) {
        w.timeScale = 2;
        w.play();
      }
      window.__sim.state.hrBpm = 0;
      window.__sim.state.rrPerMin = 0;
    },
    [index, play] as const,
  );
}

async function open(page: Page): Promise<number> {
  await page.goto('/?view=scope&step=1&quality=high');
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 120_000 });
  const programs = await page.evaluate(() => window.__perf.programs);
  await page.addStyleTag({ content: HIDE_UI });
  return programs;
}

test('T1009 stapler jaws under the scope light', async ({ page }) => {
  test.skip(!SAVE, 'SAVE_FRAMES=1 only');
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const programs = await open(page);
  // guided beat: the walkthrough holds its own camera (knuckle ≈ 3–5 cm from the lens, jaws ≈ 9 cm)
  await seekBeat(page, 'stapler-in', false);
  await page.waitForTimeout(SETTLE_MS);
  await jaw(page, 0);
  await page.screenshot({ path: `${OUT}/stapler-beat-closed.png` });
  await jaw(page, 1);
  await page.screenshot({ path: `${OUT}/stapler-beat-open.png` });
  expect(await page.evaluate(() => window.__perf.programs)).toBe(programs);
  // explore: scope inferior, the stapler seated on the vein through the anterior port; the scope is framed freely
  await page.goto('/?mode=explore&view=scope&step=3&quality=high');
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 120_000 });
  const ready = await page.evaluate(() => window.__perf.programs);
  await page.addStyleTag({ content: HIDE_UI });
  await page.evaluate(() => {
    window.__sim.m3?.scope.switchPort('port_inferior_8ICS');
    window.__sim.m3?.syncScope();
  });
  const r = await page.evaluate(
    () =>
      window.__sim.placeTool?.('stapler', 'middle_lobe_vein', 'vascular-curved', 'port_anterior_5ICS') ??
      'no helper',
  );
  expect(r).toBe('ok');
  await page.waitForTimeout(SETTLE_MS);
  for (const [tag, dist] of [
    ['work', 0.08],
    ['near', 0.04],
  ] as const) {
    await jaw(page, 0);
    console.log(tag, await frameOn(page, await subject(page, 'jaws'), dist));
    await jaw(page, 0);
    await page.screenshot({ path: `${OUT}/stapler-${tag}-closed.png` });
    await jaw(page, 1);
    await page.screenshot({ path: `${OUT}/stapler-${tag}-open.png` });
  }
  expect(await page.evaluate(() => window.__perf.programs)).toBe(ready);
});

test('T1009 fired staple lines on both stumps', async ({ page }) => {
  test.skip(!SAVE, 'SAVE_FRAMES=1 only');
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const programs = await open(page);
  await seekBeat(page, 'stapler-in', true);
  const t0 = Date.now();
  for (;;) {
    const beat = await page.evaluate(() => window.__sim.walkthrough?.currentBeat()?.id ?? '');
    if (beat === 'stumps' || Date.now() - t0 > 60_000) break;
    await page.waitForTimeout(100);
  }
  await page.evaluate(() => window.__sim.walkthrough?.pause());
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: `${OUT}/stumps-beat-raw.png` });
  const pts = await subject(page, 'staples');
  console.log('staples formed', pts.length - 1);
  expect(pts.length).toBeGreaterThan(1);
  // the paused guided walkthrough holds its camera: this lands ≈ 65 mm from the staples (logged)
  console.log('work', await frameOn(page, pts, 0.06));
  await frames(page);
  await page.screenshot({ path: `${OUT}/stumps-work.png` });
  expect(await page.evaluate(() => window.__perf.programs)).toBe(programs);
});
