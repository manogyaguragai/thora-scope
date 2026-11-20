import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T971: the vascular stapler's head follows the wheel (Shift = tilt, Alt = angulate, Ctrl = roll; plain wheel still
// inserts), the bend stays inside the cone, and the approach check measures the articulated jaws: from the inferior
// port the vein is refused with a straight head and accepted once the head is bent. Programmatic placement
// (window.__sim.placeTool) auto-articulates. Frames: qa/frames/HS/T971/. T987b: on v10 the vein is ≤ 41° from every
// port (a straight head is within the 45° limit), so the manual refusal uses the bronchus from the access incision
// (shaft ≈ 68° off), judged against the live cut axis.
test.use({ viewport: { width: 1280, height: 720 } });

const FRAMES = 'qa/frames/HS/T971';
const VEIN = 'middle_lobe_vein';
const INF = 'port_inferior_8ICS';
const ANT = 'port_anterior_5ICS';
const ASUP = 'port_anterosuperior_3ICS';
const BRONCHUS = 'middle_lobe_bronchus';
const NOTCH_PX = 100; // wheel deltaY px per notch
const MAX_DEG = 45; // instrumentGeom.stapler.maxArticulation
const SETTLE_MS = 900; // > config.instrumentControl.snapDurationMs (the seated head eases in)
const SHORT_MS = 300;
const HIDE_UI = '#app *{visibility:hidden!important}#app canvas{visibility:visible!important}';
const DEG = 180 / Math.PI;

type Mod = 'shiftKey' | 'altKey' | 'ctrlKey' | '';
/** `n` wheel notches on the scope canvas (+ = wheel up); returns whether the last one was default-prevented. */
const wheel = (page: Page, mod: Mod, n: number, horizontal = false): Promise<boolean> =>
  page.evaluate(
    ([mod, n, horizontal, notch]) => {
      const c = [...document.querySelectorAll('canvas')].sort(
        (a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight,
      )[0] as HTMLCanvasElement;
      let prevented = false;
      const d = (n as number) > 0 ? -notch : notch;
      for (let k = 0; k < Math.abs(n as number); k++) {
        const e = new WheelEvent('wheel', {
          deltaY: horizontal ? 0 : d,
          deltaX: horizontal ? d : 0,
          shiftKey: mod === 'shiftKey',
          altKey: mod === 'altKey',
          ctrlKey: mod === 'ctrlKey',
          cancelable: true,
          bubbles: true,
        });
        c.dispatchEvent(e);
        prevented = e.defaultPrevented;
      }
      return prevented;
    },
    [mod, n, horizontal, NOTCH_PX] as const,
  );
const pose = (page: Page): Promise<{ tilt: number; angulate: number; roll: number }> =>
  page.evaluate(() => {
    const h = window.__sim.m4?.inst.headPose;
    return { tilt: h?.tilt ?? NaN, angulate: h?.angulate ?? NaN, roll: h?.roll ?? NaN };
  });
/** Stapler out and back in through `port`: the head returns to rest. */
const reinsert = async (page: Page, port = INF): Promise<void> => {
  await page.evaluate(() => window.__sim.m4?.withdraw());
  expect(await page.evaluate((p) => window.__sim.m4?.insertVia(p), port)).toBe('ok');
  await page.waitForTimeout(SHORT_MS);
};
/** Centroid (world) [x, y, z] of node `name`. */
const nodePoint = (page: Page, name: string): Promise<number[]> =>
  page.evaluate((v) => {
    let root = window.__sim.m4?.inst.root as import('three').Object3D | undefined;
    while (root?.parent) root = root.parent;
    const o = root?.getObjectByName(v) as import('three').Mesh | undefined;
    if (!o) return [];
    o.geometry.computeBoundingBox();
    const c = o.geometry.boundingBox?.getCenter(o.position.clone()).applyMatrix4(o.matrixWorld);
    return c ? [c.x, c.y, c.z] : [];
  }, name);
const snapManual = (page: Page, p: number[], target = BRONCHUS): Promise<string> =>
  page.evaluate(
    ([v, p]) => {
      const m4 = window.__sim.m4;
      const at = m4?.control.tipPos.clone().set(p[0] as number, p[1] as number, p[2] as number);
      return m4 && at ? m4.snapTo(v as string, at, true) : 'not wired';
    },
    [target, p] as const,
  );

test('T971 stapler head on the wheel; the approach check uses the articulated jaws', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?mode=explore&view=scope&step=3');
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 120_000 });
  const programs = (): Promise<number> => page.evaluate(() => window.__perf.programs);
  const before = await programs();
  expect(await page.evaluate((p) => window.__sim.m3?.moveScope(p), ANT)).toBe(true);
  await page.waitForFunction((p) => window.__sim.m4?.occupancy.scopePort === p, ANT);

  // Programmatic path: the head auto-articulates, so the inferior port reaches the vein (scope aimed at it).
  const shaft = await page.evaluate(([v, p]) => window.__sim.m4?.occupancy.approachDeg(v, p) ?? NaN, [
    VEIN,
    INF,
  ] as const);
  console.log(`T971 shaft vs vein from the inferior port: ${shaft.toFixed(1)}° off perpendicular`);
  const placed = await page.evaluate(
    ([v, p]) => window.__sim.placeTool?.('stapler', v, 'vascular-curved', p) ?? 'no helper',
    [VEIN, INF] as const,
  );
  expect(placed, 'placeTool auto-articulates').toBe('ok');
  await page.waitForTimeout(SETTLE_MS);
  const seated = await pose(page);
  console.log(`T971 seated head: tilt ${(seated.tilt * DEG).toFixed(1)}°`);
  expect(Math.abs(seated.tilt)).toBeGreaterThan(0.01);
  await reinsert(page);
  expect(await pose(page)).toEqual({ tilt: 0, angulate: 0, roll: 0 });

  // Wheel mapping: each modifier drives its own axis, Ctrl+wheel never zooms the page, plain wheel inserts.
  expect(await wheel(page, 'shiftKey', 3)).toBe(true);
  let p = await pose(page);
  expect(p.tilt * DEG).toBeCloseTo(9, 1);
  await wheel(page, 'shiftKey', 2, true); // Shift+wheel as deltaX
  expect((await pose(page)).tilt * DEG).toBeCloseTo(15, 1);
  await wheel(page, 'altKey', -4);
  expect((await pose(page)).angulate * DEG).toBeCloseTo(-12, 1);
  expect(await wheel(page, 'ctrlKey', 3), 'Ctrl+wheel default-prevented').toBe(true);
  expect((await pose(page)).roll * DEG).toBeCloseTo(30, 1);
  await wheel(page, 'shiftKey', 30);
  await wheel(page, 'altKey', -30);
  p = await pose(page);
  expect(Math.hypot(p.tilt, p.angulate) * DEG, 'bend cone clamp').toBeLessThanOrEqual(MAX_DEG + 1e-6);
  const depth0 = await page.evaluate(() => window.__sim.m4?.control.depth ?? NaN);
  await wheel(page, '', 5);
  const depth1 = await page.evaluate(() => window.__sim.m4?.control.depth ?? NaN);
  expect(depth1, 'plain wheel inserts').toBeGreaterThan(depth0);
  expect(await pose(page), 'plain wheel leaves the head').toEqual(p);

  const vp = await nodePoint(page, BRONCHUS);
  expect(vp).toHaveLength(3);

  // User path: a straight head from the inferior port is refused; bending it lays the jaws across → accepted.
  // The bronchial cartridge: placed once programmatically through that port (auto, accepted), then by hand.
  expect(
    await page.evaluate(([b, p]) => window.__sim.placeTool?.('stapler', b, 'bronchial', p) ?? 'no helper', [
      BRONCHUS,
      INF,
    ] as const),
    'auto placement on the bronchus',
  ).toBe('ok');
  await reinsert(page);
  const refused = await snapManual(page, vp);
  expect(refused, 'straight head refused').toMatch(/Poor stapler angle/);
  const dirs = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [
    Math.cos((k * Math.PI) / 4),
    Math.sin((k * Math.PI) / 4),
  ]);
  let accepted = '';
  for (const [a, b] of dirs) {
    await reinsert(page);
    await wheel(page, 'shiftKey', Math.round((a as number) * 15));
    await wheel(page, 'altKey', Math.round((b as number) * 15));
    const r = await snapManual(page, vp);
    if (r === 'ok') {
      const h = await pose(page);
      accepted = `tilt ${(h.tilt * DEG).toFixed(0)}° angulate ${(h.angulate * DEG).toFixed(0)}°`;
      break;
    }
  }
  console.log(`T971 manual approach accepted with ${accepted || 'nothing'}`);
  expect(accepted, 'an articulated head is accepted').not.toBe('');
  await page.waitForTimeout(SETTLE_MS);

  // Frames (scope in the inferior port, stapler via the anterior-superior port, as division.spec): auto-seated
  // across the vein, then free at the same tip point with a straight / tilted / angulated / rolled head.
  await page.evaluate(() => window.__sim.m4?.withdraw());
  expect(await page.evaluate((p) => window.__sim.m3?.moveScope(p), INF)).toBe(true);
  await page.waitForFunction((p) => window.__sim.m4?.occupancy.scopePort === p, INF);
  const viaAsup = await page.evaluate(
    ([v, p]) => window.__sim.placeTool?.('stapler', v, 'vascular-curved', p) ?? 'no helper',
    [VEIN, ASUP] as const,
  );
  expect(viaAsup).toBe('ok');
  await page.addStyleTag({ content: HIDE_UI });
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: `${FRAMES}/head-seated-auto.png` });
  const tip = await page.evaluate(() => window.__sim.m4?.control.tipPos.toArray() ?? []);
  const shoot = async (name: string, mod: Mod, n: number): Promise<void> => {
    await reinsert(page, ASUP);
    await page.evaluate((v) => {
      const m4 = window.__sim.m4;
      if (m4) m4.control.aimAt(m4.control.tipPos.clone().fromArray(v)); // where placeTool put the tip (in view)
    }, tip);
    if (mod) await wheel(page, mod, n);
    await page.waitForTimeout(SHORT_MS);
    await page.screenshot({ path: `${FRAMES}/head-${name}.png` });
  };
  await shoot('straight', '', 0);
  await shoot('tilted', 'shiftKey', 12);
  await shoot('angulated', 'altKey', 12);
  await shoot('rolled', 'ctrlKey', 9);

  expect(await programs(), 'no new shader programs').toBe(before);
  expect(errors).toEqual([]);
});
