import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { step03 } from '../../src/app/walkthrough/steps/step03';

// T1008 frames (QA evidence, HILUM_SLICE_B §B6): the modelled vascular stapler in the scope view at the step 3
// `stapler-in` beat (walkthrough paused): jaws closed / open, head tilted and angulated (bend must read), and
// mid-fire (knob held half way); a raw frame first, then the scope is put on its port line 75 mm from the jaws and the meshes
// crossing the lens → jaw sight lines are hidden for the rest (names logged); at the beat and in an explore placement (scope inferior, stapler seated on the
// vein through the anterior port). 0 new programs.
// T1016: articulation shots bend sideways in the view (the bend direction ⟂ the view, from the tool's world frame);
// mid-fire framed on the knob so its travel along the jaws reads. Frames → FRAMES_OUT (default qa/frames/HS/B6/T1016/).
test.use({ viewport: { width: 1280, height: 720 } });

const OUT = process.env.FRAMES_OUT ?? 'qa/frames/HS/B6/T1016';
const HIDE_UI = '#app *{visibility:hidden!important}#app canvas{visibility:visible!important}';
const SETTLE_MS = 2500;
const SHORT_MS = 500;
const BEND = 0.7; // rad (≈40°, inside the 45° cone)
const VIEW_M = 0.085; // lens → jaw centre for the framed shots (T1016: 75 → 85 mm, the bent head stays in frame)

interface Inst {
  active: string | null;
  setJaw(v: number): void;
  setHeadPose(t: number, a: number, r: number): void;
  setKnob(p: number): void;
  headPose: { tilt: number; angulate: number; roll: number };
}

/** Jaw, head pose and knob posed for the shot. The seated stapler's frame loop writes its own jaw, head pose and knob
 *  every frame, so those three setters are swapped for no-ops on this page from the first shot on (frames only). */
async function shot(
  page: Page,
  name: string,
  open: number,
  tilt: number,
  ang: number,
  knob: number,
): Promise<void> {
  const r = await page.evaluate(
    async ([open, tilt, ang, knob]) => {
      const inst = (window.__sim.m4 as unknown as { inst: Inst }).inst;
      const w = window as unknown as { __t1008?: Pick<Inst, 'setJaw' | 'setHeadPose' | 'setKnob'> };
      if (!w.__t1008) {
        w.__t1008 = {
          setJaw: inst.setJaw.bind(inst),
          setHeadPose: inst.setHeadPose.bind(inst),
          setKnob: inst.setKnob.bind(inst),
        };
        inst.setJaw = () => undefined;
        inst.setHeadPose = () => undefined;
        inst.setKnob = () => undefined;
      }
      const own = w.__t1008;
      own.setJaw(open as number);
      own.setHeadPose(tilt as number, ang as number, 0);
      own.setKnob(knob as number);
      for (let k = 0; k < 20; k++) {
        window.__render.request(); // a paused walkthrough may hold rendering
        await new Promise((r) => requestAnimationFrame(r));
      }
      return { active: inst.active, pose: { ...inst.headPose } };
    },
    [open, tilt, ang, knob] as const,
  );
  console.log(name, JSON.stringify(r));
  await page.screenshot({ path: `${OUT}/${name}.png` });
}
/** T1016: (tilt, angulate) bending the head by BEND toward `side` (unit, ⟂ the view and the shaft) in the tool
 *  frame (staplerJawDir: bend direction ∝ (tilt, −angulate)), so the bend plane is ⟂ the view direction. */
/** T1016 mid-fire: the lens VIEW_M off the jaws' side (⟂ the jaw axis, on the scope's side of it), looking at the
 *  knob, so the knob and its travel along the jaws read in the scope view. */
async function frameKnob(page: Page): Promise<string> {
  return page.evaluate((dist) => {
    type O = import('three').Object3D;
    const m3 = window.__sim.m3;
    const cam = window.__sim.rig?.camera as O | undefined;
    const ir = (window.__sim.m4 as unknown as { inst: { tools: Record<string, O> } }).inst;
    const head = ir.tools.stapler?.getObjectByName('stapler_head');
    const knob = ir.tools.stapler?.getObjectByName('stapler_knob');
    if (!m3 || !cam || !head || !knob) return 'not wired';
    head.updateWorldMatrix(true, true);
    const ax = head.getWorldDirection(cam.position.clone());
    const at = knob.getWorldPosition(cam.position.clone()).addScaledVector(ax, 0.015);
    const side = cam.getWorldPosition(cam.position.clone()).sub(at);
    side.addScaledVector(ax, -side.dot(ax)).normalize();
    const eye = at
      .clone()
      .addScaledVector(side, dist)
      .addScaledVector(ax, -0.25 * dist);
    const m = cam.matrixWorld.clone().lookAt(eye, at, cam.up);
    const quaternion = cam.quaternion.clone().setFromRotationMatrix(m);
    // T1016: frames only: no lens collision limit (settle() pulled the beat lens back behind the lobe, so the framing
    // never applied there); the tissue in front of the lens is hidden by unveil() instead.
    m3.scope.limit = null;
    m3.scope.snapTo({ position: eye, quaternion, fov: m3.scope.fovDeg }, m3.scope.port.id);
    m3.syncScope();
    return `knob view: lens ${dist * 1000} mm off the jaws' side`;
  }, VIEW_M);
}

async function sideBend(page: Page): Promise<{ t: number; a: number }> {
  return page.evaluate((bend) => {
    type O = import('three').Object3D;
    const cam = window.__sim.rig?.camera as O | undefined;
    const root = (window.__sim.m4 as unknown as { inst: { tools: Record<string, O> } }).inst.tools.stapler;
    if (!cam || !root) return { t: bend, a: 0 };
    root.updateWorldMatrix(true, false);
    cam.updateWorldMatrix(true, false);
    const q = root.getWorldQuaternion(cam.quaternion.clone());
    const v = cam.getWorldDirection(cam.position.clone());
    const sh = cam.position.clone().set(0, 0, 1).applyQuaternion(q);
    const side = cam.position.clone().crossVectors(v, sh);
    const bx = side.dot(cam.position.clone().set(1, 0, 0).applyQuaternion(q));
    const by = side.dot(cam.position.clone().set(0, 1, 0).applyQuaternion(q));
    const n = Math.hypot(bx, by) || 1;
    return { t: (bend * bx) / n, a: (-bend * by) / n };
  }, BEND);
}

async function shots(page: Page, tag: string, before?: () => Promise<unknown>): Promise<void> {
  await shot(page, `${tag}-closed`, 0, 0, 0, 0);
  await shot(page, `${tag}-open`, 1, 0, 0, 0);
  const b = await sideBend(page);
  console.log(tag, 'side bend', JSON.stringify(b));
  // tilt = the bend straight across the view (both signs); angulate = the other DOF mixed in (45° off it)
  await shot(page, `${tag}-tilt`, 1, b.t, b.a, 0);
  await shot(page, `${tag}-tilt-neg`, 1, -b.t, -b.a, 0);
  const c = Math.SQRT1_2;
  await shot(page, `${tag}-angulate`, 1, c * (b.t - b.a), c * (b.a + b.t), 0);
  await shot(page, `${tag}-angulate-neg`, 1, -c * (b.t + b.a), c * (b.t - b.a), 0);
  await shot(page, `${tag}-midfire-start`, 0, 0, 0, 0); // knob at its start for the knob view
  console.log(tag, await frameKnob(page));
  await before?.();
  await shot(page, `${tag}-midfire-start`, 0, 0, 0, 0);
  await shot(page, `${tag}-midfire`, 0, 0, 0, 0.5);
  await shot(page, `${tag}-midfire-end`, 0, 0, 0, 1);
  // T1016b: the pale strips by the vein at mid-fire are the connective strands (T1013), not staples: one shot without them
  await page.evaluate(() => {
    type O = import('three').Object3D;
    let sc: O = (window.__sim.m4 as unknown as { inst: { root: O } }).inst.root;
    while (sc.parent) sc = sc.parent;
    const m = sc.getObjectByName('hilar_connective_tissue');
    if (m) m.visible = false;
  });
  await shot(page, `${tag}-midfire-nostrands`, 0, 0, 0, 0.5);
}

/** Scope lens on its port line, VIEW_M short of the jaw centre, looking at it (working distance; optic 0°). */
async function frameJaws(page: Page): Promise<string> {
  return page.evaluate((dist) => {
    type O = import('three').Object3D;
    const m3 = window.__sim.m3;
    const cam = window.__sim.rig?.camera as O | undefined;
    const ir = (window.__sim.m4 as unknown as { inst: { tools: Record<string, O> } }).inst;
    const head = ir.tools.stapler?.getObjectByName('stapler_head');
    if (!m3 || !cam || !head) return 'not wired';
    head.updateWorldMatrix(true, false);
    const jc = head.getWorldPosition(cam.position.clone());
    // T1016: aim 25 mm up the jaws (was 40): the head joint stays in frame, so a bent head reads as a bend
    jc.addScaledVector(head.getWorldDirection(cam.position.clone()), 0.025);
    const eye = m3.scope.port.pleura.clone().sub(jc).normalize().multiplyScalar(dist).add(jc);
    const m = cam.matrixWorld.clone().lookAt(eye, jc, cam.up);
    const quaternion = cam.quaternion.clone().setFromRotationMatrix(m);
    // T1016: frames only: no lens collision limit (settle() pulled the beat lens back behind the lobe, so the framing
    // never applied there); the tissue in front of the lens is hidden by unveil() instead.
    m3.scope.limit = null;
    m3.scope.snapTo({ position: eye, quaternion, fov: m3.scope.fovDeg }, m3.scope.port.id);
    m3.syncScope();
    return `lens ${(eye.distanceTo(m3.scope.port.pleura) * 1000).toFixed(0)} mm in, ${dist * 1000} mm from the jaws`;
  }, VIEW_M);
}

/** Hides (for the shots only) every non-instrument mesh crossing the lens → stapler-jaw sight lines; meshes matching
 *  `keep` stay (T1016: only the target vein; other vessels in front hid the head). Plain JS triangle tests (morph-aware vertex positions), once. Returns the hidden mesh names. */
async function unveil(page: Page, keep = '^middle_lobe_vein'): Promise<string[]> {
  return page.evaluate((keep) => {
    type O = import('three').Object3D;
    type M = import('three').Mesh;
    type V = import('three').Vector3;
    const cam = window.__sim.rig?.camera as O | undefined;
    const ir = (window.__sim.m4 as unknown as { inst: { root: O; tools: Record<string, O> } }).inst;
    let scene = ir.root;
    while (scene.parent) scene = scene.parent;
    if (!cam) return ['no camera'];
    scene.updateMatrixWorld(true);
    const eye = cam.getWorldPosition(cam.position.clone());
    const head = ir.tools.stapler?.getObjectByName('stapler_head');
    if (!head) return ['no head'];
    const kn = head.getWorldPosition(eye.clone());
    const dir = head.getWorldDirection(eye.clone());
    const pts: V[] = [];
    for (let k = 0; k <= 6; k++) pts.push(kn.clone().addScaledVector(dir, (0.078 * k) / 6));
    const a = eye.clone();
    const b = eye.clone();
    const c = eye.clone();
    const e1 = eye.clone();
    const e2 = eye.clone();
    const pv = eye.clone();
    const tv = eye.clone();
    const qv = eye.clone();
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
    const rays = pts.map((p) => {
      const d = p.clone().sub(eye);
      const len = d.length();
      return { d: d.normalize(), len };
    });
    const hidden: string[] = [];
    // T1016: the teal blob at the head = the guidance highlight (pale-cyan rim, highlight.config) on the target vein,
    // exposed once the tissue in front is hidden; not part of the look → off for the frames.
    const hl = scene.getObjectByName('highlight');
    if (hl?.visible) {
      hl.visible = false;
      hidden.push('highlight');
    }
    const meshes: M[] = [];
    scene.traverseVisible((o) => {
      if ((o as M).isMesh) meshes.push(o as M);
    });
    for (const m of meshes) {
      let p: O | null = m;
      let inst = false;
      while (p) {
        if (p === ir.root) inst = true;
        p = p.parent;
      }
      if (inst || new RegExp(keep, 'i').test(m.name)) continue;
      const pos = m.geometry.getAttribute('position');
      const idx = m.geometry.getIndex();
      const n = idx ? idx.count : pos.count;
      let found = false;
      for (let i = 0; i < n && !found; i += 3) {
        const ia = idx ? idx.getX(i) : i;
        const ib = idx ? idx.getX(i + 1) : i + 1;
        const ic = idx ? idx.getX(i + 2) : i + 2;
        m.getVertexPosition(ia, a).applyMatrix4(m.matrixWorld);
        m.getVertexPosition(ib, b).applyMatrix4(m.matrixWorld);
        m.getVertexPosition(ic, c).applyMatrix4(m.matrixWorld);
        e1.subVectors(b, a);
        e2.subVectors(c, a);
        for (const r of rays)
          if (hit(r.d, r.len)) {
            found = true;
            break;
          }
      }
      if (found) {
        m.visible = false;
        hidden.push(m.name);
      }
    }
    return hidden;
  }, keep);
}

test('T1008 modelled stapler frames (scope view)', async ({ page }) => {
  test.skip(process.env.SAVE_FRAMES !== '1', 'SAVE_FRAMES=1 only'); // T1016b: frames, not a gate
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  await page.goto('/?view=scope&step=1&quality=high');
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 120_000 });
  const before = await page.evaluate(() => window.__perf.programs);
  await page.addStyleTag({ content: HIDE_UI });
  const index = step03.beats.findIndex((b) => b.id === 'stapler-in');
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
  await page.waitForTimeout(SETTLE_MS);

  await shot(page, 'beat-raw-open', 1, 0, 0, 0);
  console.log('beat', await frameJaws(page));
  await page.waitForTimeout(SHORT_MS);
  console.log('beat hidden', (await unveil(page)).join(', '));
  await shots(page, 'beat', async () => console.log('beat knob hidden', (await unveil(page)).join(', ')));
  expect(await page.evaluate(() => window.__perf.programs)).toBe(before);

  // explore: scope in the inferior port, the stapler seated on the vein through the anterior port (placeTool aims the
  // scope at the tip)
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
  console.log('placeTool', r);
  expect(r).toBe('ok');
  await page.waitForTimeout(SETTLE_MS);
  await shot(page, 'explore-raw-open', 1, 0, 0, 0);
  console.log('explore', await frameJaws(page));
  await page.waitForTimeout(SHORT_MS);
  console.log('explore hidden', (await unveil(page)).join(', '));
  await shots(page, 'explore', async () =>
    console.log('explore knob hidden', (await unveil(page)).join(', ')),
  );
  // isolation check: every non-instrument mesh hidden (the bend reads without tissue in the way)
  await page.evaluate(() => {
    type O = import('three').Object3D;
    const ir = (window.__sim.m4 as unknown as { inst: { root: O } }).inst.root;
    let sc = ir;
    while (sc.parent) sc = sc.parent;
    sc.traverse((o) => {
      let inst = false;
      for (let p: O | null = o; p; p = p.parent) if (p === ir) inst = true;
      if ((o as import('three').Mesh).isMesh && !inst) o.visible = false;
    });
  });
  await shots(page, 'iso');
  expect(await page.evaluate(() => window.__perf.programs)).toBe(ready);
});
