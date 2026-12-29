// Entry of the bullectomy (loaded by src/boot.ts only when that operation is chosen).
import { LinearSRGBColorSpace, WebGLRenderer } from 'three';
import { AdaptiveResolution, applyPixelRatio, loadQualityChoice } from '../core/adaptiveResolution';
import { config } from '../core/config';
import { armReady, resetPerfClock, tickPerf } from '../core/perf';
import { pickQuality } from '../core/quality';
import type { QualityPreset } from '../core/quality';
import { irisOpen, setOverall, setStage, showError } from '../ui/loadingScreen';
import { bull } from './config';
import { fetchGeo, parseGeo } from './geometry';
import { buildScene, warmUp } from './scene';
import type { BullScene } from './scene';
import { createSim } from './sim';
import type { Sim } from './sim';
import { mountUi } from './ui';

declare global {
  interface Window {
    /** Test hook of the bullectomy (the lobectomy uses __sim). */
    __bull?: {
      sim: Sim;
      view: BullScene;
      renderer: WebGLRenderer;
      draw: () => void;
      pause: (on: boolean) => void;
    };
  }
}

type StageId = keyof typeof config.loading.stages;
const { stages } = config.loading;
let base = 0;
let current: StageId = 'download';
let startedAt = performance.now();

function progress(fraction: number): void {
  setStage(stages[current].label, fraction);
  setOverall(base + stages[current].weight * fraction);
}
function finishStage(next?: StageId): void {
  const now = performance.now();
  window.__perf.loadStages.push({ name: current, ms: Math.round(now - startedAt) });
  base += stages[current].weight;
  startedAt = now;
  if (!next) return;
  current = next;
  progress(0);
}
const paint = (): Promise<void> => new Promise((r) => setTimeout(r));

function createRenderer(canvas: HTMLCanvasElement, preset: QualityPreset): WebGLRenderer {
  try {
    const r = new WebGLRenderer({ canvas, antialias: preset.antialias, powerPreference: 'high-performance' });
    r.outputColorSpace = LinearSRGBColorSpace; // the tissue shader tone-maps and encodes by itself
    r.setClearColor(bull.background);
    return r;
  } catch {
    throw new Error('WebGL2 is not available. Use a current desktop Chrome, Edge, Firefox or Safari.');
  }
}

async function main(): Promise<void> {
  const app = document.getElementById('app');
  if (!app) throw new Error('#app missing');
  const params = new URLSearchParams(location.search);
  const choice = loadQualityChoice();
  const locked = choice.locked || params.has('quality');
  if (choice.preset && !params.has('quality')) params.set('quality', choice.preset);
  const { name, preset } = pickQuality(params);
  window.__perf.preset = name;
  if (params.has('failload')) throw new Error('Forced load failure (?failload).');

  progress(0);
  const data = await fetchGeo(progress);
  finishStage('decode');
  await paint();
  const geo = parseGeo(data);
  const canvas = document.createElement('canvas');
  const renderer = createRenderer(canvas, preset);
  const view = buildScene(geo);
  const sim = createSim(geo, view);
  const ui = mountUi(app, canvas); // under the loading screen until the iris opens

  const adaptive = new AdaptiveResolution(Math.min(devicePixelRatio, preset.maxPixelRatio));
  adaptive.setLocked(locked);
  renderer.setPixelRatio(adaptive.ratio);
  const fit = (): void => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    view.camera.aspect = w / h;
    view.camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  };
  fit();
  new ResizeObserver(fit).observe(canvas);

  finishStage('upload');
  renderer.initTexture(view.uniforms.uN.value);
  sim.step(bull.loop.subStepS);
  finishStage('compile');
  await paint();
  await warmUp(renderer, view, progress);
  finishStage('warmup');
  const draw = (): void => {
    ui.update(sim, view.camera);
    renderer.render(view.scene, view.camera);
  };
  draw();
  ui.connect(sim);
  finishStage();

  let last = 0;
  let paused = false;
  const frame = (now: number): void => {
    if (last) applyPixelRatio(renderer, adaptive.update(now - last));
    const dt = last ? Math.min(bull.loop.maxFrameS, (now - last) / 1000) : bull.loop.subStepS;
    last = now;
    if (!paused) {
      const n = Math.max(1, Math.ceil(dt / bull.loop.subStepS));
      for (let i = 0; i < n; i++) sim.step(dt / n);
    }
    draw();
    tickPerf(renderer, now);
  };
  const run = (): void => {
    last = 0;
    resetPerfClock();
    renderer.setAnimationLoop(document.hidden ? null : frame);
  };
  document.addEventListener('visibilitychange', run);
  if (params.has('perf'))
    void import('../ui/perfOverlay').then((m) => m.mountPerfOverlay(() => renderer.getPixelRatio()));
  window.__bull = { sim, view, renderer, draw, pause: (on) => (paused = on) };
  run();
  await irisOpen();
  armReady();
}

main().catch((e: unknown) =>
  showError(e instanceof Error ? e.message : String(e), {
    onRetry: () => location.reload(),
    onLowQuality: () => {
      const url = new URL(location.href);
      url.searchParams.set('quality', 'low');
      location.assign(url);
    },
  }),
);
