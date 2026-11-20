// Device check + quality preset choice (§6.9, §6.10). Presets live in config.quality.presets.
import { config } from './config';

export type QualityName = keyof typeof config.quality.presets;
export type QualityPreset = (typeof config.quality.presets)[QualityName];

export interface DeviceInfo {
  /** Unmasked GPU renderer string ('' if unknown). */
  gpu: string;
  /** Logical cores; NaN if unknown. */
  cores: number;
  /** navigator.deviceMemory in GB; NaN if unknown (Firefox/Safari). */
  memoryGB: number;
}

const SOFTWARE_GPU = /swiftshader|llvmpipe|softpipe|software|basic render/i;
// Name-pattern GPU classes; Apple M-series and unknown GPUs land on medium. The T950 loading benchmark corrects it.
const DISCRETE_GPU = /nvidia|geforce|quadro|radeon (rx|pro|r9)|arc\(tm\) a\d|arc a\d/i;

/** Pure heuristic (never Ultra: only the benchmark promotes, see benchCap): software rasteriser → low; discrete → high; integrated/unknown → medium; weak CPU/RAM caps it. */
export function classifyDevice({ gpu, cores, memoryGB }: DeviceInfo): QualityName {
  const d = config.quality.device;
  if (SOFTWARE_GPU.test(gpu) || cores <= d.lowMaxCores || memoryGB <= d.lowMaxMemoryGB) return 'low';
  if (!DISCRETE_GPU.test(gpu)) return 'medium';
  return cores < d.highMinCores || memoryGB < d.highMinMemoryGB ? 'medium' : 'high';
}

/** `?quality=low|medium|high|ultra`, else null. */
export function qualityOverride(params: URLSearchParams): QualityName | null {
  const q = params.get('quality');
  return q && Object.hasOwn(config.quality.presets, q) ? (q as QualityName) : null;
}

const ORDER: readonly QualityName[] = config.quality.order;
const rank = (q: QualityName): number => ORDER.indexOf(q);

/** T950: the benchmark may promote up to `capAboveClass` tiers above the device class (an unknown iGPU may hold
 *  High, a discrete GPU Ultra); the low class (software GL / weak CPU or RAM) is never benchmarked. */
export function benchCap(gpuClass: QualityName): QualityName {
  const k = rank(gpuClass);
  return k === 0
    ? gpuClass
    : (ORDER[Math.min(ORDER.length - 1, k + config.quality.benchmark.capAboveClass)] ?? gpuClass);
}

/** T950: ?quality= wins, then the stored settings choice, then the benchmark result (capped by benchCap), else
 *  the device class. */
export function selectTier(i: {
  gpuClass: QualityName;
  url: QualityName | null;
  stored: QualityName | null;
  bench: QualityName | null;
}): QualityName {
  if (i.url) return i.url;
  if (i.stored) return i.stored;
  if (!i.bench) return i.gpuClass;
  const cap = benchCap(i.gpuClass);
  return rank(i.bench) > rank(cap) ? cap : i.bench;
}

/** T950: highest tier ≤ cap whose measured frame time is within budget; unmeasured tiers fail; none → lowest. */
export function tierFromBenchmark(
  frameMs: Partial<Record<QualityName, number>>,
  cap: QualityName,
  maxFrameMs: number = config.quality.benchmark.maxFrameMs,
): QualityName {
  for (let k = rank(cap); k > 0; k--) {
    const q = ORDER[k] as QualityName;
    const ms = frameMs[q];
    if (ms !== undefined && ms <= maxFrameMs) return q;
  }
  return ORDER[0] as QualityName;
}

/** Stored benchmark result; only valid for the GPU it ran on. */
export interface BenchResult {
  tier: QualityName;
  gpu: string;
}

export function loadBenchResult(): BenchResult | null {
  try {
    const raw = JSON.parse(
      localStorage.getItem(config.quality.benchmark.storageKey) ?? 'null',
    ) as Partial<BenchResult> | null;
    const tier = ORDER.find((q) => q === raw?.tier);
    return tier && typeof raw?.gpu === 'string' ? { tier, gpu: raw.gpu } : null;
  } catch {
    return null; // no storage or a corrupt value: benchmark again
  }
}

export function saveBenchResult(r: BenchResult): void {
  try {
    localStorage.setItem(config.quality.benchmark.storageKey, JSON.stringify(r));
  } catch {
    // storage blocked: the benchmark reruns next load
  }
}

export interface QualityPick {
  name: QualityName;
  preset: QualityPreset;
  /** Unmasked renderer string (benchmark results are keyed by it). */
  gpu: string;
  /** Device-check tier (benchCap of it = the benchmark's cap). */
  gpuClass: QualityName;
  /** No URL tier, no stored choice, no stored result for this GPU: run the loading benchmark. */
  benchmark: boolean;
}

/** Probe a throwaway WebGL2 context (WebGL2 required) and pick the tier (selectTier).
 *  `?nowebgl2` simulates a browser without WebGL2 (failure-card test hook). */
export function pickQuality(params: URLSearchParams, stored: QualityName | null = null): QualityPick {
  const gl = params.has('nowebgl2') ? null : document.createElement('canvas').getContext('webgl2');
  if (!gl) throw new Error('WebGL2 is not available. Use a current desktop Chrome, Edge, Firefox or Safari.');
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  const nav = navigator as Navigator & { deviceMemory?: number };
  const gpuClass = classifyDevice({
    gpu,
    cores: nav.hardwareConcurrency || NaN,
    memoryGB: nav.deviceMemory ?? NaN,
  });
  const url = qualityOverride(params);
  const saved = loadBenchResult();
  const bench = saved?.gpu === gpu ? saved.tier : null;
  const name = selectTier({ gpuClass, url, stored, bench });
  return {
    name,
    preset: config.quality.presets[name],
    gpu,
    gpuClass,
    benchmark: !url && !stored && !bench && rank(gpuClass) > 0,
  };
}
