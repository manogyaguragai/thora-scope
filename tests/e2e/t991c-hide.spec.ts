import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import sharp from 'sharp';
import type { Mesh, Vector3 } from 'three';

// T991c (QA-T991b items 3–4): which structure is which in the B2 artery debug view (anterior port, retract_hilum
// 0.30, lobes hidden). Each group is hidden in turn (vs a fresh base); the changed pixels' share + bounding box are logged and a
// frame saved. SAVE_FRAMES=1 only (FRAME_TIER, FRAME_OUT as b2-frames.spec).
const SAVE = process.env.SAVE_FRAMES === '1';
const TIER = process.env.FRAME_TIER ?? 'high';
const OUT = `${process.env.FRAME_OUT ?? 'qa/frames/HS/B2/T991c'}/${TIER}`;
const LOBES = ['lung_upper_lobe_right', 'lung_middle_lobe_right', 'lung_lower_lobe_right'];
const GROUPS: readonly [string, readonly string[]][] = [
  ['pa-tree', ['pulmonary_artery_tree']],
  ['ml-arteries', ['middle_lobe_artery', 'middle_lobe_artery_A4', 'middle_lobe_artery_A5']],
  [
    'bronchus',
    ['bronchial_tree', 'middle_lobe_bronchus', 'middle_lobe_bronchus_B4', 'middle_lobe_bronchus_B5'],
  ],
  ['pv-tree', ['pulmonary_vein_tree']],
  ['ml-veins', ['middle_lobe_vein', 'middle_lobe_vein_V4', 'middle_lobe_vein_V5']],
];
const DIFF_MIN = 24;
test.use({ viewport: { width: 1280, height: 720 } });

const opacity = (page: Page, names: readonly string[], a: number) =>
  page.evaluate(([n, o]) => n.forEach((x) => window.__look?.setOpacity(x, o)), [names, a] as const);

async function diff(a: Buffer, b: Buffer): Promise<string> {
  const [x, y] = await Promise.all([a, b].map((p) => sharp(p).removeAlpha().raw().toBuffer()));
  if (!x || !y) return 'n/a';
  const W = 1280;
  let n = 0;
  let [x0, y0, x1, y1] = [W, 720, -1, -1];
  for (let i = 0; i < x.length; i += 3) {
    let d = 0;
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs((x[i + c] ?? 0) - (y[i + c] ?? 0)));
    if (d <= DIFF_MIN) continue;
    n++;
    const p = i / 3;
    const px = p % W;
    const py = Math.floor(p / W);
    [x0, y0, x1, y1] = [Math.min(x0, px), Math.min(y0, py), Math.max(x1, px), Math.max(y1, py)];
  }
  return `${((300 * n) / x.length).toFixed(2)} % changed, bbox x ${x0}–${x1} y ${y0}–${y1}`;
}

test(`T991c hide test (artery debug view), quality=${TIER}`, async ({ page }) => {
  test.skip(!SAVE, 'SAVE_FRAMES=1 only');
  test.setTimeout(300_000);
  await page.goto(`/?mode=explore&view=scope&step=2&quality=${TIER}`);
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 180_000 });
  mkdirSync(OUT, { recursive: true });
  await page.addStyleTag({ content: '.shell, #action-toast { visibility: hidden !important; }' });
  await page.evaluate(() => {
    const { state, m3, rig } = window.__sim;
    state.retract_hilum = 0.3;
    state.retract_RML_lateral = state.retract_fissure = 0;
    const mesh = rig?.camera.parent?.getObjectByName('middle_lobe_artery');
    if (!m3 || !mesh) throw new Error('not wired');
    const centre = mesh.position.clone() as Vector3;
    mesh.updateWorldMatrix(true, false);
    (mesh as Mesh).geometry.computeBoundingBox();
    (mesh as Mesh).geometry.boundingBox?.getCenter(centre);
    m3.scope.aimFrom('port_anterior_5ICS', centre.applyMatrix4(mesh.matrixWorld));
    m3.syncScope();
  });
  await opacity(page, LOBES, 0);
  await page.waitForTimeout(5000); // scope auto-exposure settles (a 1.5 s base was still darker)
  await page.screenshot({ path: `${OUT}/hide-base.png` });
  for (const [tag, names] of GROUPS) {
    const base = await page.screenshot(); // fresh base right before each hide (heartbeat / exposure drift)
    await opacity(page, names, 0);
    await page.waitForTimeout(400);
    const shot = await page.screenshot({ path: `${OUT}/hide-${tag}.png` });
    console.log(`T991c hide ${tag} ${TIER}: ${await diff(base, shot)}`);
    await opacity(page, names, 1);
  }
  expect(true).toBe(true);
});
