import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T1135 (slice 1 round 4 §5): the owner drives the slice-1 grasp with the app's own grasper, exactly as
// docs/slice1/TRY_IT.md says: grasper (2), insert via the inferior port (C), press on the middle lobe, drag, let go
// of the mouse, Release (Shift+G). Reflection ≥ 0.25 by mouse, then a clean release (0 held, no NaN, no inverted tet,
// lobe back near rest). 0 console errors, 0 new shader programs after ready.
test.use({ viewport: { width: 1280, height: 720 } });

const URL = '/?slice=s1&mode=explore&view=scope&step=2';
const SHOTS = 'qa/screenshots';
/** TRY_IT: on the middle lobe (the large lobe filling the left half of the step-2 view), CSS px at 1280×720. */
const PRESS = { x: 420, y: 360 };
const DRAG_STEPS = 60; // mouse moves per drag (real pointer events)
const DRAG_STEP_MS = 50;

const lobeState = (page: Page) =>
  page.evaluate(() => {
    const s = window.__sim.slice1;
    if (!s) throw new Error('no slice');
    const w = s.world.pos;
    const L = s.soft.lobe;
    let nan = false;
    let maxDisp = 0;
    for (let i = 0; i < L.count; i++) {
      const p = (L.first + i) * 3;
      const dx = (w[p] ?? 0) - (L.rest[i * 3] ?? 0);
      const dy = (w[p + 1] ?? 0) - (L.rest[i * 3 + 1] ?? 0);
      const dz = (w[p + 2] ?? 0) - (L.rest[i * 3 + 2] ?? 0);
      if (!Number.isFinite(dx + dy + dz)) nan = true;
      maxDisp = Math.max(maxDisp, Math.hypot(dx, dy, dz));
    }
    let inverted = 0;
    const t = L.tets;
    const at = (k: number, j: number): number => w[(t[k] ?? 0) * 3 + j] ?? 0;
    for (let k = 0; k < t.length; k += 4) {
      const [ax, ay, az] = [at(k, 0), at(k, 1), at(k, 2)];
      const [bx, by, bz] = [at(k + 1, 0) - ax, at(k + 1, 1) - ay, at(k + 1, 2) - az];
      const [cx, cy, cz] = [at(k + 2, 0) - ax, at(k + 2, 1) - ay, at(k + 2, 2) - az];
      const [dx, dy, dz] = [at(k + 3, 0) - ax, at(k + 3, 1) - ay, at(k + 3, 2) - az];
      if (bx * (cy * dz - cz * dy) + by * (cz * dx - cx * dz) + bz * (cx * dy - cy * dx) <= 0) inverted++;
    }
    return {
      held: s.grasp.held,
      fraction: s.grasp.fraction,
      source: s.drive.source,
      nan,
      inverted,
      maxDisp,
      warning:
        document.querySelector('.strain-warning:not([hidden]) .strain-warning-text')?.textContent ?? '',
    };
  });

test('slice 1: the app grasper (inferior port) grasps bo_lobe_RML by mouse, reflects ≥ 0.25, releases cleanly', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(URL);
  await page.waitForFunction(() => window.__perf?.ready === true && !!window.__sim.slice1, null, {
    timeout: 240_000,
  });
  const programs = (): Promise<number> => page.evaluate(() => window.__perf.programs);
  const before = await programs();
  const rest = await lobeState(page);

  // TRY_IT step 2–3: grasper (2), in through the inferior port (C).
  await page.keyboard.press('Digit2');
  await page.keyboard.press('KeyC');
  await page.waitForTimeout(800);
  const via = await page.evaluate(() => ({
    tool: window.__sim.m4?.tool,
    port: window.__sim.m4?.occupancy.activePort,
  }));
  expect(via, 'grasper in the inferior port').toEqual({ tool: 'grasper', port: 'port_inferior_8ICS' });

  // TRY_IT step 4: click the middle lobe, wait for the grasper to land, press there again and keep the button down.
  const p0 = PRESS;
  await page.mouse.click(p0.x, p0.y); // first click: the grasper travels onto the lobe (snap, ~0.7 s)
  await page.waitForTimeout(1200);
  await page.mouse.down(); // second press on the same spot: the jaws close on it
  await page.waitForTimeout(600);
  const closed = await lobeState(page);
  console.log('closed', JSON.stringify(closed));
  expect(closed.source, 'hand grip feeds the slice grasp').toBe(1);
  expect(closed.held, 'nodes held at the click').toBeGreaterThan(0);

  // TRY_IT step 5: keep the button down and drag straight up 300 px over ~3 s.
  for (let i = 1; i <= DRAG_STEPS; i++) {
    await page.mouse.move(p0.x, p0.y - i * 5);
    await page.waitForTimeout(DRAG_STEP_MS);
  }
  await page.waitForTimeout(1500);
  const pulled = await lobeState(page);
  console.log('pulled', JSON.stringify(pulled));
  await page.screenshot({ path: `${SHOTS}/T1135-pulled.png` });
  expect(pulled.fraction, 'reflection by mouse').toBeGreaterThanOrEqual(0.25);
  expect(pulled.warning, 'read-out / warning shown').not.toBe('');
  expect(pulled.warning.toLowerCase()).not.toContain('fascia');

  // TRY_IT step 6: let go of the mouse (the grip stays), then Release (Shift+G).
  await page.mouse.up();
  await page.waitForTimeout(500);
  const kept = await lobeState(page);
  expect(kept.held, 'grip kept after the mouse is let go').toBeGreaterThan(0);
  await page.keyboard.press('Shift+KeyG');
  await page.waitForTimeout(3000);
  const after = await lobeState(page);
  console.log('released', JSON.stringify(after));
  await page.screenshot({ path: `${SHOTS}/T1135-released.png` });
  expect(after.source).toBe(0);
  expect(after.held).toBe(0);
  expect(after.nan).toBe(false);
  expect(after.inverted).toBe(rest.inverted);
  expect(after.maxDisp, 'lobe back near rest (m)').toBeLessThan(Math.max(0.01, rest.maxDisp * 2));
  expect(await programs(), 'no new shader programs after ready').toBe(before);
  expect(errors).toEqual([]);
});
