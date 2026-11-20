// T950 (HILUM_SLICE_A §A8) loading-screen tier benchmark. Runs once, as a warm-up hook (after compile + warm-up, so
// no program compiles here): the heaviest view (the outside camera, docs/PERF.md) is rendered offscreen into an HDR
// target sized and multisampled like each candidate tier's scene target, from the cap downward; the first tier
// within budget wins. Load-time only: the targets are created and disposed here, never in the frame loop.
import { HalfFloatType, WebGLRenderTarget } from 'three';
import type { Camera, Scene, WebGLRenderer } from 'three';
import { config } from './config';
import { benchCap, tierFromBenchmark } from './quality';
import type { QualityName } from './quality';

export interface BenchOutcome {
  tier: QualityName;
  /** Mean scene frame time per measured tier (ms). */
  frameMs: Partial<Record<QualityName, number>>;
  /** Wall time of the whole benchmark (ms). */
  ms: number;
}

const yieldFrame = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

export async function runTierBenchmark(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  gpuClass: QualityName,
): Promise<BenchOutcome> {
  const B = config.quality.benchmark;
  const order: readonly QualityName[] = config.quality.order;
  const cap = benchCap(gpuClass);
  const frameMs: Partial<Record<QualityName, number>> = {};
  const t0 = performance.now();
  const prev = renderer.getRenderTarget();
  // A 1×1 read-back blocks until every queued GPU command has run (gl.finish is not a reliable fence).
  const sync = new WebGLRenderTarget(1, 1);
  const px = new Uint8Array(4);
  const fence = (back: WebGLRenderTarget): void => {
    renderer.setRenderTarget(sync);
    renderer.readRenderTargetPixels(sync, 0, 0, 1, 1, px);
    renderer.setRenderTarget(back);
  };
  for (let k = order.indexOf(cap); k > 0 && performance.now() - t0 < B.budgetMs; k--) {
    const q = order[k] as QualityName;
    const p = config.quality.presets[q];
    const ratio = Math.min(window.devicePixelRatio, p.maxPixelRatio) * p.postFx.sceneScale;
    const target = new WebGLRenderTarget(
      Math.max(1, Math.round(window.innerWidth * ratio)),
      Math.max(1, Math.round(window.innerHeight * ratio)),
      { type: HalfFloatType, samples: p.antialias ? config.postfx.msaaSamples : 0 },
    );
    renderer.setRenderTarget(target);
    for (let f = 0; f < B.warmupFrames; f++) renderer.render(scene, camera);
    fence(target);
    const s = performance.now();
    for (let f = 0; f < B.frames; f++) renderer.render(scene, camera);
    fence(target);
    const ms = (performance.now() - s) / B.frames;
    frameMs[q] = ms;
    renderer.setRenderTarget(prev);
    target.dispose();
    if (ms <= B.maxFrameMs) break; // descending: the first tier within budget is the highest
    await yieldFrame();
  }
  renderer.setRenderTarget(prev);
  sync.dispose();
  return { tier: tierFromBenchmark(frameMs, cap), frameMs, ms: performance.now() - t0 };
}
