import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T930 wordmark frames (QA evidence): three instruments left in their ports, the DEFAULT outside orbit pose (no
// custom camera), one frame as is and one after a plain wheel dolly toward the thorax; per-instrument crops are
// screen regions of that zoomed frame around each mark (same camera, rendered at device pixel ratio 2). Light assertion: the marks are on screen and
// no shader program compiles. Frames → qa/frames/HS/T930/.
test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 }); // crops: more pixels, same camera

const OUT = 'qa/frames/HS/T930';
const HIDE_UI = '#app *{visibility:hidden!important}#app canvas{visibility:visible!important}';
const ZOOM_PX = -1600; // wheel dolly in (orbit distance only)
const CROP = { w: 480, h: 270 };
const TOOLS = [
  ['grasper', 'LN_11R', 'ring', 'instrument:mark-shaft'],
  ['clip', 'middle_lobe_vein_V4', undefined, 'instrument:mark-shaft'],
  ['sucker', 'bronchial_tree', undefined, 'instrument:mark-steel'],
] as const;

const place = (page: Page, id: string, target: string, sub?: string): Promise<string> =>
  page.evaluate(
    ([i, t, s]) => window.__sim.placeTool?.(i as string, t as string, s) ?? 'no helper',
    [id, target, sub],
  );

/** Screen px of a tool's visible wordmark sleeve (the copy left in its port), or null. Read-only. */
const markPx = (page: Page, id: string, mat: string): Promise<[number, number] | null> =>
  page.evaluate(
    ([tid, m]) => {
      interface O {
        name: string;
        parent: O | null;
        material?: { name?: string };
        matrixWorld: unknown;
        geometry?: { boundingSphere: { center: { clone(): V } } };
        traverseVisible(f: (o: O) => void): void;
      }
      interface V {
        applyMatrix4(m: unknown): V;
        project(c: unknown): V;
        x: number;
        y: number;
        z: number;
      }
      const sim = window.__sim as unknown as { m4: { inst: { root: O } }; rig: { camera: unknown } };
      let scene = sim.m4.inst.root;
      while (scene.parent) scene = scene.parent;
      let hit: O | null = null;
      scene.traverseVisible((o) => {
        if (o.material?.name !== m) return;
        for (let a = o.parent; a; a = a.parent) if (a.name === `instrument_${tid}`) hit = o;
      });
      const h = hit as O | null;
      if (!h?.geometry) return null;
      const c = h.geometry.boundingSphere.center.clone().applyMatrix4(h.matrixWorld).project(sim.rig.camera);
      if (c.z > 1 || Math.abs(c.x) > 1 || Math.abs(c.y) > 1) return null;
      return [((c.x + 1) / 2) * 1280, ((1 - c.y) / 2) * 720] as [number, number];
    },
    [id, mat],
  );

test('T930 wordmark frames: default outside pose, plain zoom', async ({ page }) => {
  test.setTimeout(240_000);
  mkdirSync(OUT, { recursive: true });
  await page.goto('/?mode=explore&view=scope&step=3&quality=high');
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 120_000 });
  const before = await page.evaluate(() => window.__perf.programs);
  await page.addStyleTag({ content: HIDE_UI });
  for (const [id, target, sub] of TOOLS) expect(await place(page, id, target, sub), id).toBe('ok');
  await page.evaluate(() => {
    window.__sim.m3?.hotbar.select(0); // hands: the tools stay in their ports, the wheel reaches the orbit camera
    window.__sim.setView('outside', true);
  });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/outside-default.png` });
  await page.mouse.move(640, 360);
  await page.mouse.wheel(0, ZOOM_PX);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/outside-zoom.png` });
  let onScreen = 0;
  for (const [id, , , mat] of TOOLS) {
    const p = await markPx(page, id, mat);
    console.log(`${id} mark at`, p);
    if (!p) continue;
    onScreen++;
    const x = Math.min(1280 - CROP.w, Math.max(0, p[0] - CROP.w / 2));
    const y = Math.min(720 - CROP.h, Math.max(0, p[1] - CROP.h / 2));
    await page.screenshot({
      path: `${OUT}/outside-${id}.png`,
      clip: { x, y, width: CROP.w, height: CROP.h },
    });
  }
  expect(onScreen).toBeGreaterThan(0);
  await page.mouse.wheel(0, ZOOM_PX); // one step closer (handles + marks still in frame, still too small to read: QUESTIONS Q7)
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/outside-zoom2.png` });
  expect(await page.evaluate(() => window.__perf.programs)).toBe(before);
});
