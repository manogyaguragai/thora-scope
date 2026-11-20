import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T1002 (HILUM_SLICE_B §B4) frame sequence of the guided dissection beats, one tier (SAVE_FRAMES=1,
// FRAME_TIER=medium|high, FRAME_OUT=qa/frames/HS/B4/T1002c): start at 0.30, sheet opened over the vein, sides cleared,
// plane behind the vein, limit 0.55, vein divided, reflection beyond 0.55. Each beat is played at real time (earlier
// beats fast-forwarded by seek) and paused as it ends; the log carries the dissection state and the worst frame while
// the beat's scripted strokes ran.
const SAVE = process.env.SAVE_FRAMES === '1';
const TIER = process.env.FRAME_TIER ?? 'medium';
const OUT = `${process.env.FRAME_OUT ?? 'qa/frames/HS/B4/T1002c'}/${TIER}`;
/** [frame name, step, beat index, beat id] (step02.ts / step03.ts beat order). */
const FRAMES: readonly [string, number, number, string][] = [
  ['1-start-r030', 2, 4, 'hilum'],
  ['2-sheet-opened', 2, 6, 'sheet'],
  ['3-sides-cleared', 3, 5, 'sides'],
  ['4-plane-behind', 3, 6, 'behind'],
  ['5-limit-055', 3, 8, 'limit'],
  ['6-vein-divided', 3, 13, 'stumps'],
  ['7-beyond-055', 3, 16, 'clear-out'], // T1002b: after the peanut is out
];
test.use({ viewport: { width: 1280, height: 720 } });

async function playBeat(page: Page, step: number, index: number, id: string): Promise<string> {
  return page.evaluate(
    async ([s, b, id]) => {
      const w = window.__sim.walkthrough;
      if (!w) throw new Error('no walkthrough hook');
      w.timeScale = 1;
      // Earlier beats fast-forwarded (seek), beat b played at real time.
      await w.seek(s, b);
      const t0 = performance.now();
      while (performance.now() - t0 < 120_000 && w.state().beat < b && w.state().status !== 'error')
        await new Promise((r) => requestAnimationFrame(r));
      if (w.currentBeat()?.id !== id)
        return `beat ${b} is ${w.currentBeat()?.id}, not ${id}: ${w.state().error}`;
      const done0 = w.state().done;
      const beat = w.state().beat;
      let worst = 0;
      let last = performance.now();
      while (
        performance.now() - t0 < 240_000 &&
        w.state().beat === beat &&
        w.state().done === done0 &&
        w.state().status !== 'error'
      ) {
        await new Promise((r) => requestAnimationFrame(r));
        const now = performance.now();
        worst = Math.max(worst, now - last);
        last = now;
      }
      if (w.state().status === 'playing') w.pause();
      await new Promise((r) => setTimeout(r, 600));
      const st = w.state();
      const d = window.__sim.m4?.dissection;
      return (
        `beat ${id} status ${st.status} err ${st.error} retract_hilum ${window.__sim.state.retract_hilum.toFixed(3)} ` +
        `limit ${d?.limit.toFixed(3)} veinShare ${d?.veinShare.toFixed(3)} totalShare ${d?.totalShare.toFixed(3)} ` +
        `window ${d?.freedom?.hasWindow(0)} strokes ${d?.strokes} worstFrameMs ${worst.toFixed(1)} ` +
        `framing ${JSON.stringify(st.framing)}`
      );
    },
    [step, index, id] as const,
  );
}

test(`T1002 dissection beats frame sequence, quality=${TIER}`, async ({ page }) => {
  test.skip(!SAVE, 'SAVE_FRAMES=1 only');
  test.setTimeout(1_200_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`/?view=scope&step=1&quality=${TIER}`);
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 180_000 });
  const programs = await page.evaluate(() => window.__perf.programs);
  mkdirSync(OUT, { recursive: true });
  // FRAME_ONLY=<name prefix>,… re-shoots a subset.
  const only = process.env.FRAME_ONLY?.split(',') ?? null;
  for (const [name, step, index, id] of FRAMES) {
    if (only && !only.some((o) => name.startsWith(o))) continue;
    const info = await playBeat(page, step, index, id);
    console.log(`T1002 ${TIER} ${name}: ${info}`);
    await page.screenshot({ path: `${OUT}/${name}.png` });
  }
  expect(await page.evaluate(() => window.__perf.programs), '0 new programs').toBe(programs);
  expect(errors).toEqual([]);
});
