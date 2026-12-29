// perf:probe — loads the production build in Chromium (SwiftShader if no GPU), waits for window.__perf.ready,
// runs a scripted sequence (orbit, guided steps, X-ray, M4 phases) then 3 full practice runs with a complication,
// and asserts 0 new shader programs after "ready" on every page + < 10 % practice heap growth run 1 → 3 (CONTEXT §6.10).
// Writes qa/perf.json and appends a summary to the end of docs/PERF.md ("## Probe log (history)").
/* global URL, window, document, PointerEvent, PerformanceObserver, requestAnimationFrame, performance */
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from '@playwright/test';

const ROOT = new URL('..', import.meta.url).pathname;
const READY_TIMEOUT_MS = 180_000; // SwiftShader is slow
const SERVER_TIMEOUT_MS = 30_000;
const LONG_FRAME_MS = 50;
const SETTLE_MS = 1000; // > one __perf sample period, so sampled stats are fresh
const ORBIT_MS = 3000;
const ORBIT_STEPS = 60;
const ORBIT_RADIUS_PX = 200;
// PERF_QUALITY=low|medium|high|ultra adds ?quality= (T950: run once per tier). Default: the device check + the
// loading benchmark (T950; its console line is recorded as `benchmark`).
const QUALITY = process.env.PERF_QUALITY ?? '';
const VIEWPORT = { width: 1280, height: 720 };
// Same as playwright.config.ts.
// Real GPU via ANGLE/OpenGL (Chromium 1248+ has no WebGL2 on ANGLE/Vulkan here); PERF_SWIFTSHADER=1 forces software GL.
const CHROMIUM_ARGS = process.env.PERF_SWIFTSHADER
  ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
  : ['--use-angle=gl', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

const MB = 1024 * 1024;
const PERF_P95 = 0.95; // same quantile as config.perf.p95
const PRACTICE_RUNS = Number(process.env.PERF_PRACTICE_RUNS ?? 3); // 0 = guided/scope phases only (T950 tier runs)
const HEAP_BUDGET_PCT = 10; // CONTEXT §6.10: JS heap growth over 3 full practice runs
const GL = process.env.PERF_SWIFTSHADER ? 'SwiftShader' : 'real GPU (ANGLE/OpenGL)';
const NOTE = process.env.PERF_SWIFTSHADER
  ? 'Headless SwiftShader: fps, frame times and long frames are NOT representative of real hardware.'
  : 'Headless Chromium on the real GPU, driven by a test script (page.evaluate round-trips, GC calls): fps, frame times and long frames are NOT representative of a user session.';

async function isServing(port) {
  try {
    return (await fetch(`http://localhost:${port}/`)).ok;
  } catch {
    return false;
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function startServer() {
  // Always serve this checkout's dist on a free port (never reuse a foreign server).
  // Rebuild every run (a stale dist measures old code); PERF_NO_BUILD=1 reuses an existing dist.
  if (process.env.PERF_NO_BUILD !== '1' || !existsSync(`${ROOT}dist/index.html`)) {
    console.log('running npm run build');
    if (spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) process.exit(1);
  }
  const port = await freePort();
  // Spawn vite itself (not via npx/sh) so killing proc kills the server; also on any exit path (error, Ctrl-C).
  const proc = spawn(`${ROOT}node_modules/.bin/vite`, ['preview', '--port', String(port), '--strictPort'], {
    cwd: ROOT,
    stdio: 'ignore',
  });
  process.on('exit', () => proc.kill());
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(130));
  const deadline = Date.now() + SERVER_TIMEOUT_MS;
  while (!(await isServing(port))) {
    if (Date.now() > deadline) throw new Error('vite preview did not start');
    await sleep(200);
  }
  return { port, proc };
}

// In-page instrumentation (re-runs on every document load): FCP, rAF frame deltas, per-phase max draw calls /
// triangles + frame deltas (for p95). Probe-only code, so the per-frame push is fine here.
function instrument(longFrameMs) {
  const probe = { fcp: 0, phase: '', phases: {}, longFrames: 0, maxFrameMs: 0 };
  window.__probe = probe;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (e.name === 'first-contentful-paint') probe.fcp = e.startTime;
  }).observe({ type: 'paint', buffered: true });
  let last = 0;
  const tick = (now) => {
    if (probe.phase) {
      const p = (probe.phases[probe.phase] ??= { drawCalls: 0, triangles: 0, longFrames: 0, dts: [] });
      const perf = window.__perf;
      if (perf) {
        p.drawCalls = Math.max(p.drawCalls, perf.drawCalls);
        p.triangles = Math.max(p.triangles, perf.triangles);
      }
      const dt = last ? now - last : 0;
      if (dt) p.dts.push(dt);
      if (dt > longFrameMs) {
        p.longFrames++;
        probe.longFrames++;
      }
      probe.maxFrameMs = Math.max(probe.maxFrameMs, dt);
    }
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

async function heapUsed(cdp) {
  await cdp.send('Performance.enable'); // idempotent; survives the practice Retry reload either way
  await cdp.send('HeapProfiler.collectGarbage');
  const { metrics } = await cdp.send('Performance.getMetrics');
  return metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0;
}

async function orbit(page) {
  const cx = VIEWPORT.width / 2;
  const cy = VIEWPORT.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let i = 1; i <= ORBIT_STEPS; i++) {
    const a = (2 * Math.PI * i) / ORBIT_STEPS;
    await page.mouse.move(cx + ORBIT_RADIUS_PX * Math.sin(a), cy + (ORBIT_RADIUS_PX / 2) * Math.sin(2 * a));
    await sleep(ORBIT_MS / ORBIT_STEPS);
  }
  await page.mouse.up();
}

const setPhase = (page, phase) => page.evaluate((p) => (window.__probe.phase = p), phase);
const readPerf = (page) => page.evaluate(() => ({ ...window.__perf }));
const toMB = (b) => +(b / MB).toFixed(1);
const pct = (from, to) => +((100 * (to - from)) / from).toFixed(1);

function p95(dts) {
  const s = [...dts].sort((a, b) => a - b);
  return s.length ? +s[Math.floor(PERF_P95 * (s.length - 1))].toFixed(1) : 0;
}
/** __probe.phases with frame deltas replaced by their p95 (JSON-sized). */
const summarise = (phases) =>
  Object.fromEntries(
    Object.entries(phases).map(([k, { dts, ...p }]) => [k, { ...p, frameTimeP95Ms: p95(dts) }]),
  );

let benchmarkLine = ''; // T950 '[quality] benchmark …' console line (default tier selection only)
function watchErrors(page, errors) {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.text().startsWith('[quality]') && (benchmarkLine ||= m.text()));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
}

// ── Practice run: the reference sequence PA01→PA26 (same as tests/e2e/practice.spec.ts) + one complication ──
const ASUP = 'port_anterosuperior_3ICS';
const INF = 'port_inferior_8ICS';
const ANT = 'port_anterior_5ICS';
const RUL = 'lung_upper_lobe_right';
const RML = 'lung_middle_lobe_right';
const RLL = 'lung_lower_lobe_right';
const FIRE_MS = 2500; // stapler close + fire + open + margin
// T1003: steps 2–3 state actions (layers, free window, limit) complete from the dissection state: waited for.
const STATE_TIMEOUT_MS = 15_000;
const BULL_STEP_TIMEOUT_MS = 30_000; // one move of the bullectomy run
const TWEEN_MS = 1800; // practice result tween + margin
const SHORT_MS = 400;
const BLEED_MS = 3000; // complication phase: ooze + view reddening on screen
const DANGER = 'superior_vena_cava';
// Hilum names from the model manifest (src/content/anatomy.json), never literals.
const ANATOMY = JSON.parse(readFileSync(new URL('../src/content/anatomy.json', import.meta.url), 'utf8'));
const hilum = (group, pred) =>
  Object.entries(ANATOMY.structures).find(([, s]) => s.group === group && pred(s))?.[0] ?? '';
const VEIN = hilum('veins', (s) => s.divideStep !== undefined);
const VEIN_TREE = hilum('veins', (s) => s.danger === 'major');
const BRONCHUS = hilum('airway', (s) => s.divideStep !== undefined);
const AIRWAY_TREE = hilum('airway', (s) => s.danger === 'major');
const ARTERY = hilum('arteries', (s) => s.divideStep !== undefined);
const VEINS = Object.entries(ANATOMY.structures)
  .filter(([, s]) => s.group === 'veins' && s.lobe === 'RML')
  .map(([n]) => n);

function practiceSteps(page) {
  // Same helpers/flow as tests/e2e/practice.spec.ts: every placement must return 'ok'.
  const place = async (id, target, sub, port) => {
    const r = await page.evaluate(
      ([i, t, s, p]) => window.__sim.placeTool?.(i, t, s, p) ?? 'no helper',
      [id, target, sub, port],
    );
    if (r !== 'ok') throw new Error(`placeTool ${id} → ${target} via ${port}: ${r}`);
  };
  const press = async (ms = 0) => {
    const r = await page.evaluate(() => window.__sim.m4?.press(true) ?? 'not wired');
    if (ms) await sleep(ms);
    await page.evaluate(() => window.__sim.m4?.press(false));
    return r;
  };
  const retract = async (target, port) => {
    await place('grasper', target, 'retractor', port);
    await page.evaluate(() => {
      const c = document.querySelector('canvas');
      c.dispatchEvent(
        new PointerEvent('pointermove', { clientX: c.clientWidth / 2, clientY: c.clientHeight / 2 }),
      );
    });
    const r = await page.evaluate(() => window.__sim.m4?.press(true));
    if (r !== 'ok') throw new Error(`grasper press on ${target}: ${r}`);
    await page.keyboard.press('KeyG');
  };
  const inspect = (n) => page.evaluate((x) => window.__sim.m5?.inspect(x), n);
  const fire = async (target, sub, port) => (
    await place('stapler', target, sub, port),
    press(),
    sleep(FIRE_MS)
  );
  const dissect = async (tool, target, ms, sub, port = ANT) => (
    await place(tool, target, sub, port),
    press(ms)
  );
  // T912: steps 2–3 put the scope in the anterior port; steps 4–9 bring it back to the inferior port.
  const scopeTo = async (p) => {
    if (!(await page.evaluate((x) => window.__sim.m3?.moveScope(x), p))) throw new Error(`scope → ${p}`);
    await page.waitForFunction((x) => window.__sim.m4?.occupancy.scopePort === x, p);
  };
  // T1003 (§B4): scripted peanut strokes on the real sample path (as tests/e2e/practice.spec.ts), then wait for the
  // engine to see the state (not accepted → reported by practiceRun with the engine errors).
  const untilDone = (id) =>
    page
      .waitForFunction((a) => window.__sim.m5?.engine?.isDone(a), id, { timeout: STATE_TIMEOUT_MS })
      .catch(() => {});
  const sheetOverVeins = () =>
    page.evaluate((vs) => {
      for (const v of vs) window.__sim.m4?.dissection.scriptStrokes(v, ['sheet'], 0, 1, 6);
    }, VEINS);
  const clearRemaining = () =>
    page.evaluate(async () => {
      const d = window.__sim.m4?.dissection;
      const p = d?.masks?.mirror.positions[0];
      const v = window.__sim.m4?.control.tipPos.clone();
      if (!d || !p || !v) return;
      for (let i = 0, n = 1; i < p.length; i += 21, n++) {
        v.set(p[i], p[i + 1], p[i + 2]);
        d.sample(v, v);
        if (n % 20 === 0) d.lift();
        // T1000c: a frame every 100 samples (each mask stroke scans the whole layer): no single long frame.
        if (n % 100 === 0) await new Promise((r) => requestAnimationFrame(r));
      }
      d.lift();
    });
  // One complication (after the vein fire, stapler still in hand): a fire on a danger structure → bleed.
  const complication = async () => {
    const r = await page.evaluate((n) => window.__sim.m5?.strike(n), DANGER);
    if (r !== 'complication') throw new Error(`complication strike on ${DANGER}: ${r}`);
    await setPhase(page, 'practice-complication');
    await sleep(BLEED_MS);
    await setPhase(page, 'practice');
  };
  // T844 step 4: the node-bed ooze sealed by energised cautery contact (as tests/e2e/practice.spec.ts).
  const coagulate = async () => {
    const sealed = await page.evaluate(() => window.__sim.m5?.complications?.coagulated ?? 0);
    await page.evaluate(() => {
      const { m3, m4 } = window.__sim;
      const bed =
        window.__bed && m3?.picker.nearest(m4.control.tipPos.clone().fromArray(window.__bed), 0.008);
      m3?.hotbar.select(4);
      return bed ? m4?.snapTo(bed.nodeName, bed.point) : 'no bed';
    });
    await page.waitForFunction(() => window.__sim.m4?.control.phase !== 'inserting', null, {
      timeout: 10_000,
    });
    await page.evaluate(() => window.__sim.m4?.press(true));
    await page.waitForFunction((n) => (window.__sim.m5?.complications?.coagulated ?? 0) > n, sealed, {
      timeout: 30_000,
    });
    await page.evaluate(() => window.__sim.m4?.press(false));
  };
  return [
    // T844: the 9 guided steps.
    ['PA01', async () => (await inspect(RUL), await inspect(RML), inspect(RLL))],
    // T912 port roles (steps 2–3): scope anterior, grasper inferior, working instruments anterior-superior.
    ['PA02', async () => (await scopeTo(ANT), retract(RUL, INF))],
    ['PA03', () => dissect('peanut', 'phrenic_nerve_right', SHORT_MS, undefined, ASUP)],
    ['PA04', async () => (await sheetOverVeins(), untilDone('PA04'))],
    ['PA05', () => untilDone('PA05')],
    ['PA06', async () => (await inspect(VEIN), inspect(VEIN_TREE))],
    [
      'PA07',
      async () => {
        await page.evaluate((v) => window.__sim.m4?.dissection.scriptStrokes(v), VEIN); // sides + behind
        await untilDone('PA07');
        await dissect('peanut', VEIN, 0, undefined, ASUP); // the passage click (assist)
      },
    ],
    ['PA08', () => retract(RUL, ASUP)], // retraction hand-off: frees the inferior port
    ['PA31', () => untilDone('PA31')],
    ['PA09', async () => (await fire(VEIN, 'vascular-curved', INF), complication())],
    ['PA32', async () => (await clearRemaining(), untilDone('PA32'))],
    [
      'PA10',
      async () => {
        await page.evaluate(() =>
          window.__sim.m4?.onNodeRemoved.push((_n, p) => (window.__bed = p.toArray())),
        );
        await page.evaluate(() => window.__sim.m4?.withdraw()); // the stapler out of the inferior port
        await scopeTo(INF);
        await dissect('grasper', 'LN_11R', 0, 'ring');
        await dissect('grasper', 'LN_12R', 0, 'ring');
        await page.evaluate(() => window.__sim.m4?.withdraw()); // the node comes out with the forceps (T840)
      },
    ],
    ['PA11', () => coagulate()],
    ['PA12', async () => (await page.keyboard.press('Shift+KeyG'), retract(RML, ANT))],
    ['PA13', () => dissect('clamp', BRONCHUS)],
    ['PA14', async () => (await place('stapler', BRONCHUS, 'bronchial', ASUP), press(), sleep(SHORT_MS))],
    ['PA15', () => page.keyboard.press('KeyA')],
    ['PA16', async () => (await press(), sleep(FIRE_MS))],
    ['PA17', () => dissect('peanut', ARTERY)],
    ['PA18', () => fire(ARTERY, 'vascular-leader', ASUP)],
    [
      'PA19',
      async () => {
        await page.waitForFunction(() => window.__sim.state.deflate_RUL >= 0.95, null, { timeout: 15_000 });
        await retract(RML, ANT);
        await sleep(TWEEN_MS);
      },
    ],
    ['PA20', () => fire(RML, 'parenchyma', ASUP)], // T851: one fire per dotted fissure segment
    ['PA29', () => fire(RML, 'parenchyma', ASUP)],
    ['PA21', () => inspect(AIRWAY_TREE)],
    ['PA30', () => fire(RML, 'parenchyma', ASUP)],
    ['PA22', () => fire(RML, 'parenchyma', ASUP)],
    ['PA23', () => page.keyboard.press('KeyB')],
    ['PA24', () => page.evaluate(() => window.__sim.m4?.irrigate())],
    ['PA25', () => page.keyboard.press('KeyA')],
    ['PA26', () => dissect('sucker', AIRWAY_TREE, SHORT_MS, 'suction')],
  ];
}

const practiceReady = async (page) => {
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: READY_TIMEOUT_MS });
  await page.waitForFunction(() => window.__sim.m5?.engine != null, null, { timeout: READY_TIMEOUT_MS });
};

/** One full practice run on a page already at practice "ready": heap at start and after the debrief closed (GC'd). */
async function practiceRun(page, cdp) {
  await sleep(SETTLE_MS);
  const ready = await readPerf(page);
  const heapStart = await heapUsed(cdp);
  const t0 = Date.now();
  await setPhase(page, 'practice');
  for (const [id, act] of practiceSteps(page)) {
    await act();
    const done = await page.evaluate((a) => window.__sim.m5?.engine?.isDone(a) ?? false, id);
    if (!done)
      throw new Error(
        `practice ${id} not accepted: ${await page.evaluate(() =>
          (window.__sim.m5?.engine?.log ?? [])
            .flatMap((e) =>
              e.type === 'error'
                ? [`${e.error} ${e.actionId ?? ''} ${e.attempt.tool}→${e.attempt.target}`]
                : [],
            )
            .join('; '),
        )} · toast "${await page.evaluate(() => window.__sim.m4?.lastToast)}"`,
      );
  }
  if (!(await page.evaluate(() => window.__sim.m5?.engine?.finished)))
    throw new Error('practice run not finished');
  await setPhase(page, '');
  // Debrief opens (rendering held), then Close: rendering resumes, so the end sample is a fresh frame.
  const debrief = page.getByRole('dialog', { name: 'Case debrief' });
  await debrief.waitFor({ timeout: 10_000 });
  await debrief.getByRole('button', { name: 'Close' }).click();
  await debrief.waitFor({ state: 'hidden' });
  await sleep(SETTLE_MS);
  const end = await readPerf(page);
  const heapEnd = await heapUsed(cdp);
  const probe = await page.evaluate(() => window.__probe);
  return {
    runMs: Date.now() - t0,
    programs: { ready: ready.programs, after: end.programs },
    phases: summarise(probe.phases),
    longFrames: probe.longFrames,
    maxFrameMs: Math.round(probe.maxFrameMs),
    heapMB: { start: toMB(heapStart), end: toMB(heapEnd), growthPct: pct(heapStart, heapEnd) },
  };
}

/** ADR-015: one full bullectomy (grasp → lift → two firings → wedge clear) on its own page, steered through the
 *  same pointer + act() path as the mouse. Own phases, own program count; no practice / heap gate. */
async function bullectomyRun(context, port, errors) {
  const page = await context.newPage();
  watchErrors(page, errors);
  const sizes = [];
  page.on('requestfinished', (r) =>
    sizes.push(r.sizes().then((s) => s.responseBodySize + s.responseHeadersSize)),
  );
  await page.addInitScript(instrument, LONG_FRAME_MS);
  const t0 = Date.now();
  await page.goto(`http://localhost:${port}/?op=bullectomy&perf${QUALITY && `&quality=${QUALITY}`}`);
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: READY_TIMEOUT_MS });
  const readyMs = Date.now() - t0;
  await sleep(SETTLE_MS);
  const programs = () => page.evaluate(() => window.__bull.renderer.info.programs.length);
  const before = await programs();
  await page.evaluate(async (timeoutMs) => {
    const { sim, view } = window.__bull;
    const { state, pointer, line } = sim;
    const p = line.P0.clone();
    /** Hold the pointer on a world point (or a point on the staple line) until ok(). */
    const until = (name, place, ok) =>
      new Promise((resolve, reject) => {
        window.__probe.phase = `bullectomy-${name}`;
        const end = performance.now() + timeoutMs;
        const tick = () => {
          place(p);
          p.project(view.camera);
          Object.assign(pointer, { x: p.x, y: p.y, inside: true });
          if (ok()) resolve();
          else if (performance.now() > end) reject(new Error(`bullectomy: ${name} timed out`));
          else requestAnimationFrame(tick);
        };
        tick();
      });
    const at = (x, y, z) => (q) => q.set(x, y, z);
    const across = (d) => (q) => q.copy(line.P0).addScaledVector(line.u, d);
    const fire = async (d) => {
      sim.act(true); // close
      await until('close', across(d), () => state.clamp >= 1);
      sim.act(true); // hold
      await until('fire', across(d), () => state.fired);
      sim.act(false);
      await until('slider', across(d), () => state.slide < 0.02);
      sim.act(true); // open
    };
    await until('grasp', at(0.346, 0.0015, 1.122), () => sim.canGrasp());
    sim.act(true);
    await until('lift', at(0.3625, -0.002, 1.1555), () => state.lift > 0.97);
    sim.setTool('staple');
    await until('first', across(0.018), () => sim.inPlace());
    await fire(0.018);
    await until('reload', across(-0.09), () => state.loaded);
    await until('second', across(0.043), () => sim.inPlace());
    await fire(0.043);
    await until('clear', at(0.33, -0.03, 1.185), () => state.done);
    window.__probe.phase = '';
  }, BULL_STEP_TIMEOUT_MS);
  const after = await programs();
  const probe = await page.evaluate(() => window.__probe);
  const preset = (await readPerf(page)).preset;
  await page.close();
  const phases = Object.values(probe.phases);
  return {
    preset,
    readyMs,
    transferMB: toMB((await Promise.all(sizes)).reduce((a, b) => a + b, 0)),
    programs: { ready: before, after },
    drawCalls: Math.max(...phases.map((p) => p.drawCalls)),
    triangles: Math.max(...phases.map((p) => p.triangles)),
    frameTimeP95Ms: p95(phases.flatMap((p) => p.dts)),
    longFrames: probe.longFrames,
  };
}

async function main() {
  const { port, proc } = await startServer();
  const browser = await chromium.launch({ args: CHROMIUM_ARGS });
  let failed = false;
  try {
    const context = await browser.newContext({ viewport: VIEWPORT });
    const page = await context.newPage();
    const errors = [];
    watchErrors(page, errors);
    // Context-level so dedicated-worker fetches (decoders) are counted too.
    const sizes = [];
    context.on('requestfinished', (r) =>
      sizes.push(r.sizes().then((s) => s.responseBodySize + s.responseHeadersSize)),
    );
    await page.addInitScript(instrument, LONG_FRAME_MS);
    const cdp = await context.newCDPSession(page);

    const t0 = Date.now();
    await page.goto(`http://localhost:${port}/?perf${QUALITY && `&quality=${QUALITY}`}`);
    await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: READY_TIMEOUT_MS });
    const readyMs = Date.now() - t0;
    await setPhase(page, 'ready');
    await sleep(SETTLE_MS);
    const before = await readPerf(page);
    const heapBefore = await heapUsed(cdp);

    await setPhase(page, 'orbit');
    await orbit(page);
    // Step cams, outside, OLV, clamp, variant swaps (src/sim/probe.ts); it tags window.__probe.phase itself.
    const { textureMB } = await page.evaluate(() =>
      window.__sim.probeScript((p) => (window.__probe.phase = p)),
    );
    await sleep(SETTLE_MS);
    const after = await readPerf(page);
    const heapAfter = await heapUsed(cdp);
    const probe = await page.evaluate(() => window.__probe);
    const transferBytes = (await Promise.all(sizes)).reduce((a, b) => a + b, 0);
    const allDts = Object.values(probe.phases).flatMap((p) => p.dts);
    await page.close();

    // Practice: a fresh page straight into ?mode=practice (as practice.spec). T860: Retry / re-entry now reset the
    // case in place (wireM5 restart → m4.walk.reset, no reload), but runs 2–3 still reload the same URL on purpose:
    // every run then starts from the same fresh-page state, so the heap samples (start / end of each run) and the
    // across-run gate keep comparing like with like. The in-place reset is covered by the walkthrough specs.
    const runs = [];
    if (PRACTICE_RUNS > 0) {
      const pPage = await context.newPage();
      watchErrors(pPage, errors);
      await pPage.addInitScript(instrument, LONG_FRAME_MS);
      const pCdp = await context.newCDPSession(pPage);
      await pPage.goto(`http://localhost:${port}/?perf&mode=practice${QUALITY && `&quality=${QUALITY}`}`);
      for (let i = 0; i < PRACTICE_RUNS; i++) {
        await practiceReady(pPage);
        runs.push(await practiceRun(pPage, pCdp));
        if (i < PRACTICE_RUNS - 1) await pPage.reload(); // a fresh page per run (see above), not restart()
      }
      await pPage.close();
    }
    const bullectomy = await bullectomyRun(context, port, errors);
    const ends = runs.map((r) => r.heapMB.end);
    const practice = {
      runs,
      heapMethod:
        'Each practice run starts on a freshly reloaded page (by choice: in-place restart exists since T860): heap (after CDP HeapProfiler.collectGarbage) is read at the same points of each reloaded run — practice ready (start) and after the debrief closed (end). Gate: acrossRunGrowthPct = run-3 end vs run-1 end. perRunGrowthPct (end vs start; includes the lazy debrief chunk) is informational.',
      perRunGrowthPct: runs.map((r) => r.heapMB.growthPct),
      acrossRunGrowthPct: runs.length ? pct(ends[0], ends[ends.length - 1]) : null,
    };

    const phases = summarise(probe.phases);
    const peak = Object.entries(phases).reduce(
      (m, [k, p]) =>
        p.drawCalls > m.drawCalls ? { phase: k, drawCalls: p.drawCalls, triangles: p.triangles } : m,
      { phase: '', drawCalls: 0, triangles: 0 },
    );
    const programsOk =
      after.programs === before.programs &&
      runs.every((r) => r.programs.after === r.programs.ready) &&
      bullectomy.programs.after === bullectomy.programs.ready;
    // per-run growth: informational; no practice runs (PERF_PRACTICE_RUNS=0) → no heap gate
    const heapOk = !runs.length || practice.acrossRunGrowthPct < HEAP_BUDGET_PCT;
    const result = {
      date: new Date().toISOString(),
      headless: true,
      gl: GL,
      note: NOTE,
      script:
        'orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4)' +
        (PRACTICE_RUNS
          ? ` + ${PRACTICE_RUNS} practice runs (PA01→PA33 + 1 complication)`
          : ' (practice skipped)'),
      preset: after.preset,
      benchmark: benchmarkLine || null,
      viewport: VIEWPORT,
      fcpMs: Math.round(probe.fcp),
      readyMs,
      transferMB: +(transferBytes / MB).toFixed(2),
      programs: { before: before.programs, after: after.programs },
      textures: after.textures,
      textureMB,
      phases,
      peak,
      longFrames: probe.longFrames,
      maxFrameMs: Math.round(probe.maxFrameMs),
      heapMB: { before: toMB(heapBefore), after: toMB(heapAfter) },
      fpsHeadless: +after.fps.toFixed(1),
      frameTimeP95Ms: p95(allDts), // all rAF deltas over the scripted phases
      practice,
      bullectomy,
      pass: { programs: programsOk, heap: heapOk, errors: errors.length === 0 },
      errors,
    };
    mkdirSync(`${ROOT}qa`, { recursive: true });
    writeFileSync(`${ROOT}qa/perf.json`, `${JSON.stringify(result, null, 2)}\n`);
    if (QUALITY) writeFileSync(`${ROOT}qa/perf-${QUALITY}.json`, `${JSON.stringify(result, null, 2)}\n`);

    const phaseLine = ([k, p]) =>
      `- ${k}: ${p.drawCalls} draw calls, ${p.triangles} tris, p95 ${p.frameTimeP95Ms} ms, ${p.longFrames} long`;
    const runLine = (r, i) =>
      `- practice run ${i + 1}: ${Math.round(r.runMs / 1000)} s · programs ${r.programs.ready} → ${r.programs.after} · ${r.phases.practice?.drawCalls} calls / ${r.phases.practice?.triangles} tris peak (complication ${r.phases['practice-complication']?.drawCalls} / ${r.phases['practice-complication']?.triangles}) · p95 ${r.phases.practice?.frameTimeP95Ms} ms · ${r.longFrames} long (max ${r.maxFrameMs} ms) · heap ${r.heapMB.start} → ${r.heapMB.end} MB (${r.heapMB.growthPct} %)`;
    const b = bullectomy;
    const bullLine = `- bullectomy (full operation, ${b.preset}): ready ${b.readyMs} ms · transfer ${b.transferMB} MB · programs ${b.programs.ready} → ${b.programs.after} · ${b.drawCalls} calls / ${b.triangles} tris peak · p95 ${b.frameTimeP95Ms} ms · ${b.longFrames} long`;
    console.log(['', ...Object.entries(phases).map(phaseLine), ...runs.map(runLine), bullLine].join('\n'));
    console.log(
      `programs ${before.programs} → ${after.programs} · peak ${peak.drawCalls} calls (${peak.phase}) · p95 ${result.frameTimeP95Ms} ms · heap across runs ${practice.acrossRunGrowthPct} %`,
    );

    const md = [
      '',
      `### ${result.date} ${programsOk && heapOk && !errors.length ? 'PASS' : 'FAIL'} (headless ${GL}, preset ${after.preset}, ${VIEWPORT.width}×${VIEWPORT.height}, script: ${result.script})`,
      `- FCP ${result.fcpMs} ms · ready ${readyMs} ms · transfer ${result.transferMB} MB`,
      `- programs ${before.programs} → ${after.programs} · textures ${after.textures} (≈ ${textureMB} MB)`,
      ...(benchmarkLine ? [`- tier ${benchmarkLine.replace('[quality] ', '')}`] : []),
      ...Object.entries(phases).map(phaseLine),
      `- heap ${result.heapMB.before} → ${result.heapMB.after} MB`,
      `- long frames ${probe.longFrames} (max ${result.maxFrameMs} ms), fps ${result.fpsHeadless}, frame p95 ${result.frameTimeP95Ms} ms — NOT representative (headless, test-driven)`,
      ...runs.map(runLine),
      runs.length
        ? `- practice heap: run 1 → 3 end ${practice.acrossRunGrowthPct} % (gate, budget < ${HEAP_BUDGET_PCT} %); per run ${practice.perRunGrowthPct.join(' / ')} % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod`
        : '- practice skipped (PERF_PRACTICE_RUNS=0)',
      bullLine,
      '',
    ].join('\n');
    appendFileSync(`${ROOT}docs/PERF.md`, md);

    if (!programsOk) {
      console.error(
        `FAIL: shader programs changed after ready: ${before.programs} → ${after.programs}; practice ${runs.map((r) => `${r.programs.ready} → ${r.programs.after}`).join(', ')}; bullectomy ${b.programs.ready} → ${b.programs.after}`,
      );
      failed = true;
    }
    if (!heapOk) {
      console.error(`FAIL: practice heap growth run 1 → 3 ≥ ${HEAP_BUDGET_PCT} %`);
      failed = true;
    }
    if (errors.length) {
      console.error(`FAIL: page errors:\n${errors.join('\n')}`);
      failed = true;
    }
  } finally {
    await browser.close();
    proc.kill();
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
