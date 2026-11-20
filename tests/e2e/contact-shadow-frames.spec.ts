import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import sharp from 'sharp';
import type { OverlayOptions, Sharp } from 'sharp';
import { step02 } from '../../src/app/walkthrough/steps/step02';
import { step03 } from '../../src/app/walkthrough/steps/step03';

// T960a (HILUM_SLICE_A §A7 gate): instrument contact shadow OFF vs ON at IDENTICAL poses. The walkthrough is paused at
// a beat, heart + breathing rates are set to 0 (phases freeze, so nothing pulses), the chain settles, then only the
// contact-shadow strength uniforms are toggled between screenshots (OFF, ON, OFF again as the noise floor: film grain
// and settling). Asserts: the tile of largest OFF−ON luminance drop is well above the OFF/OFF floor, no new programs,
// no console errors. SAVE_FRAMES=1 writes qa/frames/HS/final/contact/{pose}-off.png / -on.png + sheet-contact.png
// (columns OFF | ON | |OFF−ON|×8 with the max tile boxed).
const SAVE = process.env.SAVE_FRAMES === '1';
const OUT = 'qa/frames/HS/final/contact';
const W = 1280;
const H = 720;
/** Luminance tile (px) for the "near the tool" region: the tile with the largest OFF−ON drop. */
const TILE = 40;
/** The ON frame must darken its strongest tile by at least this (0–255 luma) … */
const MIN_DELTA = 1.5;
/** … and by this many times the OFF/OFF noise floor in the same tile. */
const MIN_SNR = 3;
/** Wait after a uniform toggle (several frames rendered) and after a seek (chain at rest < 2 s). */
const TOGGLE_MS = 600;
const SETTLE_MS = 2500;
const HIDE_UI = '#app *{visibility:hidden!important}#app canvas{visibility:visible!important}';
test.use({ viewport: { width: W, height: H } });

interface Pose {
  name: string;
  step: 2 | 3;
  /** The pose is this beat's end state (tools at rest: a mid-beat stroke would move between the shots). */
  beat: string;
  /** Frames only, no luma assertion: the pose is not still (the lobe keeps settling under the jaws after 'rml'). */
  framesOnly?: boolean;
}
// The step-2 'grasp' / step-3 'hold' views keep the inferior grasper out of frame (T912b), so the grasper-on-lobe
// pose is the end of 'rml' (jaws on the lobe edge) and the held grasper is the hand-off grasper holding the lobe.
const POSES: Pose[] = [
  { name: 'grasper-on-lobe', step: 2, beat: 'rml', framesOnly: true }, // OFF/OFF same-tile change 24–83 luma
  { name: 'peanut-on-vein', step: 3, beat: 'peanut-in' },
  { name: 'stapler-across-vein', step: 3, beat: 'stapler-in' },
  { name: 'held-grasper', step: 3, beat: 'handoff' },
];

const beatIndex = (p: Pose): number =>
  (p.step === 2 ? step02 : step03).beats.findIndex((b) => b.id === p.beat);

async function pose(page: Page, p: Pose): Promise<void> {
  const index = beatIndex(p);
  expect(index, `${p.name}: beat ${p.beat}`).toBeGreaterThanOrEqual(0);
  await page.evaluate(
    async ([s, b]) => {
      const w = window.__sim.walkthrough;
      if (!w) throw new Error('no walkthrough');
      const st = window.__sim.state;
      const g = window as unknown as { __rates?: [number, number] };
      g.__rates ??= [st.hrBpm, st.rrPerMin]; // the page's own rates, kept from the first pose
      [st.hrBpm, st.rrPerMin] = g.__rates; // physiology runs while seeking; frozen again below
      w.timeScale = 20;
      // Pause synchronously in the 'state' event that ends beat b (the next beat has not moved anything yet).
      // settle('beat') alone can resolve early (another seek's token change, a holding status).
      await new Promise<void>((res, rej) => {
        const timer = setTimeout(() => {
          off();
          rej(new Error(`pose ${s}:${b} not reached: ${JSON.stringify(w.state())}`));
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
      st.hrBpm = 0; // freeze heart + breath phases: the pose is identical frame to frame
      st.rrPerMin = 0;
    },
    [p.step, index] as const,
  );
  await page.waitForTimeout(SETTLE_MS);
}

const setShadow = async (page: Page, on: boolean): Promise<void> => {
  await page.evaluate((v) => window.__look?.setContactShadow(v), on);
  await page.waitForTimeout(TOGGLE_MS);
};

const luma = async (png: Buffer): Promise<Buffer> =>
  sharp(png).resize(W, H, { fit: 'fill' }).greyscale().raw().toBuffer();

/** Per-tile mean of (a − b) luma. */
function tileDelta(a: Buffer, b: Buffer): Float64Array {
  const tx = W / TILE;
  const ty = H / TILE;
  const out = new Float64Array(tx * ty);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const t = Math.floor(y / TILE) * tx + Math.floor(x / TILE);
      out[t] = (out[t] ?? 0) + (a[i] ?? 0) - (b[i] ?? 0);
    }
  for (let t = 0; t < out.length; t++) out[t] = (out[t] ?? 0) / (TILE * TILE);
  return out;
}

interface Row {
  name: string;
  off: Buffer;
  on: Buffer;
  tile: number;
  delta: number;
  floor: number;
  capsules: number;
}

async function sheet(rows: Row[]): Promise<void> {
  const cw = W / 2;
  const ch = H / 2;
  const label = 28;
  const parts: OverlayOptions[] = [];
  const tx = W / TILE;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] as Row;
    const top = r * (ch + label);
    const [lo, ln] = await Promise.all([luma(row.off), luma(row.on)]);
    const diff = Buffer.alloc(W * H);
    for (let i = 0; i < diff.length; i++) diff[i] = Math.min(255, Math.abs((lo[i] ?? 0) - (ln[i] ?? 0)) * 8);
    const bx = (row.tile % tx) * TILE;
    const by = Math.floor(row.tile / tx) * TILE;
    const box = Buffer.from(
      `<svg width="${W}" height="${H}"><rect x="${bx}" y="${by}" width="${TILE}" height="${TILE}" fill="none" stroke="#ff0" stroke-width="4"/></svg>`,
    );
    // composite before resize: sharp applies resize first within one pipeline, so materialise the boxed frame.
    const cell = async (img: Buffer | Sharp): Promise<Buffer> =>
      sharp(Buffer.isBuffer(img) ? img : await img.png().toBuffer())
        .resize(cw, ch)
        .png()
        .toBuffer();
    const cells = await Promise.all([
      cell(row.off),
      cell(sharp(row.on).composite([{ input: box }])),
      cell(
        sharp(
          await sharp(diff, { raw: { width: W, height: H, channels: 1 } })
            .png()
            .toBuffer(),
        ).composite([{ input: box }]),
      ),
    ]);
    const text = `${row.name} — OFF | ON | |OFF−ON|×8 · max tile drop ${row.delta.toFixed(2)} (floor ${row.floor.toFixed(2)}) · ${row.capsules} capsules`;
    parts.push({
      input: Buffer.from(
        `<svg width="${cw * 3}" height="${label}"><rect width="100%" height="100%" fill="#111"/><text x="8" y="20" font-family="sans-serif" font-size="16" fill="#fff">${text}</text></svg>`,
      ),
      left: 0,
      top,
    });
    cells.forEach((input, c) => parts.push({ input, left: c * cw, top: top + label }));
  }
  await sharp({
    create: { width: cw * 3, height: rows.length * (ch + label), channels: 3, background: '#000' },
  })
    .composite(parts)
    .png()
    .toFile(`${OUT}/sheet-contact.png`);
}

test('T960a contact shadow OFF vs ON at identical poses', async ({ page }) => {
  test.setTimeout(600_000);
  if (SAVE) mkdirSync(OUT, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?view=scope&step=1&quality=medium'); // URL tier: adaptive resolution locked between shots
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 120_000 });
  // The engine seeks its own start step on the first frame after ready; ours must come after that one.
  await page.waitForFunction(() => window.__sim.walkthrough?.state().status !== 'idle', null, {
    timeout: 30_000,
  });
  const programs = await page.evaluate(() => window.__perf.programs);
  await page.addStyleTag({ content: HIDE_UI });

  const rows: Row[] = [];
  for (const p of POSES) {
    await pose(page, p);
    await setShadow(page, true);
    const capsules = await page.evaluate(() => window.__look?.contactCapsules() ?? 0);
    await setShadow(page, false);
    const off = await page.screenshot();
    await setShadow(page, true);
    const on = await page.screenshot();
    await setShadow(page, false);
    const off2 = await page.screenshot();
    await setShadow(page, true);
    const [lo, ln, lo2] = await Promise.all([luma(off), luma(on), luma(off2)]);
    const d = tileDelta(lo, ln);
    const noise = tileDelta(lo, lo2);
    let tile = 0;
    for (let t = 1; t < d.length; t++) if ((d[t] ?? 0) > (d[tile] ?? 0)) tile = t;
    const delta = d[tile] ?? 0;
    // Noise floor in the SAME tile (OFF vs OFF again): unrelated motion elsewhere in the frame must not mask the drop.
    const floor = Math.abs(noise[tile] ?? 0);
    const tx = W / TILE;
    console.log(
      `CONTACT ${p.name}: capsules ${capsules}, max tile drop ${delta.toFixed(2)} luma at px (${(tile % tx) * TILE},${Math.floor(tile / tx) * TILE}), OFF/OFF floor ${floor.toFixed(2)}`,
    );
    expect.soft(capsules, `${p.name}: instrument capsules written`).toBeGreaterThan(0);
    if (!p.framesOnly) {
      expect.soft(delta, `${p.name}: ON darkens tissue near the tool`).toBeGreaterThan(MIN_DELTA);
      expect.soft(delta, `${p.name}: drop vs OFF/OFF noise floor`).toBeGreaterThan(MIN_SNR * floor);
    }
    rows.push({ name: p.name, off, on, tile, delta, floor, capsules });
    if (SAVE) {
      writeFileSync(`${OUT}/${p.name}-off.png`, off);
      writeFileSync(`${OUT}/${p.name}-on.png`, on);
    }
  }
  if (SAVE) await sheet(rows);
  expect(await page.evaluate(() => window.__perf.programs)).toBe(programs);
  expect(errors).toEqual([]);
});
