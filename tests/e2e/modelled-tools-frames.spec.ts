import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { step02 } from '../../src/app/walkthrough/steps/step02';
import { step03 } from '../../src/app/walkthrough/steps/step03';

// T1007 frames (QA evidence, HILUM_SLICE_B §B6): the modelled grasper and peanut in the scope view, jaws open and
// closed, plus a stained peanut: walkthrough beat poses (paused) and explore placements (scope in the inferior port,
// tool through the anterior port; placeTool aims the scope at the tip). Both grasper sub-options are the same
// modelled grasper (Q21; unit-tested). Light assertion: 0 new programs. Frames → qa/frames/HS/B6/T1007/.
test.use({ viewport: { width: 1280, height: 720 } });

// T1016: FRAMES_OUT (default the T1016 set); explore shots pull the lens back out of the tissue (frameTip).
const OUT = process.env.FRAMES_OUT ?? 'qa/frames/HS/B6/T1016';
const VIEW_M = 0.06; // lens → tool tip for the explore shots (working distance, on the scope's port line)
const HIDE_UI = '#app *{visibility:hidden!important}#app canvas{visibility:visible!important}';
const SETTLE_MS = 2500;
const POSES = [
  { name: 'grasper-on-lobe', step: 2, beat: 'rml', tool: 'grasper', keep: 'lung_middle_lobe' },
  { name: 'peanut-on-vein', step: 3, beat: 'peanut-in', tool: 'peanut', keep: 'middle_lobe_vein' },
] as const;
const PLACED = [
  ['grasper', 'lung_middle_lobe_right', 'retractor', 2],
  ['peanut', 'middle_lobe_vein', undefined, 3],
  ['peanut', 'mediastinal_pleura_hilum', undefined, 3],
] as const;

interface Inst {
  active: string | null;
  setJaw(v: number): void;
  setPeanutStain(v: number): void;
}

async function pose(page: Page, step: number, beat: string): Promise<void> {
  const index = (step === 2 ? step02 : step03).beats.findIndex((b) => b.id === beat);
  expect(index, beat).toBeGreaterThanOrEqual(0);
  await page.evaluate(
    async ([s, b]) => {
      const w = window.__sim.walkthrough;
      if (!w) throw new Error('no walkthrough');
      w.timeScale = 20;
      await new Promise<void>((res, rej) => {
        const timer = setTimeout(() => {
          off();
          rej(new Error(`pose ${s}:${b} not reached`));
        }, 90_000);
        const off = w.on('state', (st) => {
          const cb = w.currentBeat();
          const past = st.step === s && cb !== null && cb.index > b;
          const parked =
            st.step === s && cb?.index === b && (st.status === 'holding' || st.status === 'waiting');
          if (!past && !parked) return;
          w.pause();
          off();
          clearTimeout(timer);
          res();
        });
        void w.seek(s, b);
      });
      window.__sim.state.hrBpm = 0;
      window.__sim.state.rrPerMin = 0;
    },
    [step, index] as const,
  );
  await page.waitForTimeout(SETTLE_MS);
}

/** Jaw opening on the hand's instrument: the jaw button (controller eases control.jaw; the frame loop writes
 *  inst.setJaw(1 − jaw)) + direct writes for the paused walkthrough. */
async function jaw(page: Page, open: number): Promise<string | null> {
  return page.evaluate(async (v) => {
    const m4 = window.__sim.m4 as unknown as { inst: Inst; control: { active: boolean } };
    m4.control.active = v < 0.5;
    for (let k = 0; k < 60; k++) {
      if (k < 10) m4.inst.setJaw(v);
      await new Promise((r) => requestAnimationFrame(r));
    }
    return m4.inst.active;
  }, open);
}

/** T1016: the lens on its scope port line, VIEW_M short of the tool tip (never past the pleura), looking at it; frames
 *  only: no lens collision limit (it pulled the lens back behind the lobe / left it in the fat) and every
 *  non-instrument mesh crossing lens → tool sight lines is hidden except `keep` (the target), plus the guidance
 *  highlight. Plain JS triangle tests (morph-aware), once. */
async function frameTip(page: Page, id: string, keep: string): Promise<string> {
  return page.evaluate(
    ([id, dist, keep]) => {
      type O = import('three').Object3D;
      type M = import('three').Mesh;
      type V = import('three').Vector3;
      const m3 = window.__sim.m3;
      const cam = window.__sim.rig?.camera as O | undefined;
      const ir = (window.__sim.m4 as unknown as { inst: { root: O; tools: Record<string, O> } }).inst;
      const tool = ir.tools[id as string];
      if (!m3 || !cam || !tool) return 'not wired';
      tool.updateWorldMatrix(true, false);
      const tip = tool.getWorldPosition(cam.position.clone());
      const back = m3.scope.port.pleura.clone().sub(tip);
      const d = Math.min(dist as number, back.length() - 0.002);
      const eye = back.normalize().multiplyScalar(d).add(tip);
      const m = cam.matrixWorld.clone().lookAt(eye, tip, cam.up);
      const quaternion = cam.quaternion.clone().setFromRotationMatrix(m);
      m3.scope.limit = null;
      m3.scope.snapTo({ position: eye, quaternion, fov: m3.scope.fovDeg }, m3.scope.port.id);
      m3.syncScope();
      let scene: O = ir.root;
      while (scene.parent) scene = scene.parent;
      scene.updateMatrixWorld(true);
      const hidden: string[] = [];
      const hl = scene.getObjectByName('highlight');
      if (hl?.visible) {
        hl.visible = false;
        hidden.push('highlight');
      }
      // sight lines: tip and 1 … 3 cm back along the shaft (tool frame: shaft on −Z)
      const zAxis = cam.position.clone().set(0, 0, 1).transformDirection(tool.matrixWorld);
      const rays = [0, 0.01, 0.02, 0.03].map((k) => {
        const r = tip.clone().addScaledVector(zAxis, -k).sub(eye);
        const len = r.length();
        return { d: r.normalize(), len };
      });
      const a = eye.clone();
      const b = eye.clone();
      const c = eye.clone();
      const e1 = eye.clone();
      const e2 = eye.clone();
      const pv = eye.clone();
      const tv = eye.clone();
      const qv = eye.clone();
      const hit = (dir: V, len: number): boolean => {
        pv.crossVectors(dir, e2);
        const det = e1.dot(pv);
        if (Math.abs(det) < 1e-12) return false;
        tv.subVectors(eye, a);
        const u = tv.dot(pv) / det;
        if (u < 0 || u > 1) return false;
        qv.crossVectors(tv, e1);
        const v = dir.dot(qv) / det;
        if (v < 0 || u + v > 1) return false;
        const t = e2.dot(qv) / det;
        return t > 1e-4 && t < len - 0.004;
      };
      const meshes: M[] = [];
      scene.traverseVisible((o) => {
        if ((o as M).isMesh) meshes.push(o as M);
      });
      const keepRe = new RegExp(keep as string, 'i');
      for (const mesh of meshes) {
        let inst = false;
        for (let p: O | null = mesh; p; p = p.parent) if (p === ir.root) inst = true;
        if (inst || keepRe.test(mesh.name)) continue;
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
      return `lens ${(d * 1000).toFixed(0)} mm from the ${id as string} tip; hidden ${hidden.join(', ')}`;
    },
    [id, VIEW_M, keep] as const,
  );
}

async function shots(page: Page, tag: string, peanut: boolean): Promise<void> {
  console.log(tag, 'active', await jaw(page, 1));
  await page.screenshot({ path: `${OUT}/${tag}-open.png` });
  await jaw(page, 0);
  await page.screenshot({ path: `${OUT}/${tag}-closed.png` });
  if (!peanut) return;
  await page.evaluate(() => (window.__sim.m4 as unknown as { inst: Inst }).inst.setPeanutStain(1)); // → the cap
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/${tag}-stained.png` });
}

test('T1007 modelled grasper + peanut frames (scope view)', async ({ page }) => {
  test.skip(process.env.SAVE_FRAMES !== '1', 'SAVE_FRAMES=1 only'); // T1016b: frames, not a gate
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  await page.goto('/?view=scope&step=1&quality=high');
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 120_000 });
  const before = await page.evaluate(() => window.__perf.programs);
  await page.addStyleTag({ content: HIDE_UI });
  for (const p of POSES) {
    await pose(page, p.step, p.beat);
    console.log(p.name, await frameTip(page, p.tool, p.keep));
    await page.waitForTimeout(500);
    await shots(page, p.name, p.tool === 'peanut');
    await page.evaluate(
      () => window.__sim.m4 && (window.__sim.m4 as unknown as { inst: Inst }).inst.setPeanutStain(0),
    );
  }
  expect(await page.evaluate(() => window.__perf.programs)).toBe(before);

  for (const [id, target, sub, step] of PLACED) {
    await page.goto(`/?mode=explore&view=scope&step=${step}&quality=high`);
    await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 120_000 });
    const ready = await page.evaluate(() => window.__perf.programs);
    await page.addStyleTag({ content: HIDE_UI });
    await page.evaluate(() => {
      window.__sim.m3?.scope.switchPort('port_inferior_8ICS');
      window.__sim.m3?.syncScope();
    });
    const r = await page.evaluate(
      ([i, t, s]) =>
        window.__sim.placeTool?.(i as string, t as string, s, 'port_anterior_5ICS') ?? 'no helper',
      [id, target, sub] as const,
    );
    console.log(id, target, r);
    if (r !== 'ok') continue;
    await page.waitForTimeout(SETTLE_MS);
    console.log(id, await frameTip(page, id, `^${target}`));
    await page.waitForTimeout(500);
    await shots(page, `explore-${id}-${target}`, id === 'peanut');
    expect(await page.evaluate(() => window.__perf.programs)).toBe(ready);
  }
});
