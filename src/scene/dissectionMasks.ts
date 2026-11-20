// T998 (Hilum slice B4c): one dissection mask per dissectable layer (1 = mediastinal_pleura_hilum sheet,
// 2 = hilar_fill_tissue fat) in that layer's UV space, painted by peanut strokes. docs/HILUM_SLICE_B.md §B4.
// GPU: one R8 render target per layer (size per tier) made at load; ONE paint ShaderMaterial draws the layer mesh at
// its UVs (gl_Position from uv) with a world-space capsule brush on the posed (morphed) surface, warmed at load so no
// program appears on the first stroke. Layer rule: a lower layer takes paint only where the layer above is cleared.
// The shipped sheet and fill have the same vertex count but meshopt orders them differently and ~4.5 % of their UVs
// differ at the nearest index, so at load each fill vertex is paired with the sheet vertex over it in the rest pose
// (spatial grid, ≈ 0.35 mm apart; a same-UV vertex within pairUvRadiusM beats a nearer seam copy). On the shipped glb
// all 24674 pairs carry the fill's own UV (T998c): the UV layouts are the same, only seam copies differ. The pairing
// gates the CPU mirror; `UPPER_UV_ATTR` tells the GPU where to sample the sheet mask (the layer's own uv buffer when
// the pairs agree, a remap built at load otherwise).
// Strokes queue in a fixed buffer; flush() draws them. CPU: DissectionMirror keeps the same brush + rule per vertex
// for shares and veinFreedom's coveredCleared hook. Layer 3 (hilar_connective_tissue, no UVs) keeps the per-vertex
// opened field in effects.ts.
// T999: the constructor binds each target (+ uvTransform) to its layer's tissue variants (materials.ts
// bindDissectionMask: uniform values only); erosion, edge look and sheet tension live in the tissue shader.
import {
  BufferAttribute,
  Camera,
  Color,
  CustomBlending,
  DataTexture,
  DoubleSide,
  LinearFilter,
  Mesh,
  OneFactor,
  AddEquation,
  RedFormat,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { dissectionMasksConfig, type DissectionMasksConfig } from './dissectionMasks.config';
import { bindDissectionMask, DISSECT_UPPER_UV_ATTR } from './materials';

export const LAYER_SHEET = 0; // dissectLayer1, mediastinal_pleura_hilum
export const LAYER_FILL = 1; // dissectLayer2, hilar_fill_tissue
/** glTF `_VEIN_SHOW` as GLTFLoader names it (custom attributes are lower-cased). */
export const VEIN_SHOW_ATTR = '_vein_show';
/** Load-time attribute on each layer geometry: uv at which to sample the layer above's mask. */
export const UPPER_UV_ATTR = DISSECT_UPPER_UV_ATTR;

export interface XYZ {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** GLSL smoothstep, so the CPU mirror matches the paint shader. */
export function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Squared distance from (px,py,pz) to segment a–b. */
export function segDist2(px: number, py: number, pz: number, a: XYZ, b: XYZ): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const l2 = abx * abx + aby * aby + abz * abz;
  let t = l2 > 1e-12 ? ((px - a.x) * abx + (py - a.y) * aby + (pz - a.z) * abz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = px - (a.x + abx * t);
  const dy = py - (a.y + aby * t);
  const dz = pz - (a.z + abz * t);
  return dx * dx + dy * dy + dz * dz;
}

/** For each `lower` vertex (packed world xyz), the index of the nearest `upper` vertex. Uniform grid of `cell` m,
 *  searched in growing cubes up to `maxRing` cells (−1 when none that close). With UVs given, the nearest upper
 *  vertex within `uvRadius` m whose UV equals the lower vertex's own UV (each component within `uvEps`) wins over the
 *  plain nearest: near seams the nearest can be a copy on another UV island (T998c). Load time only. */
export function pairNearest(
  lower: Float32Array,
  upper: Float32Array,
  cell: number,
  maxRing: number,
  uvRadius = 0,
  lowerUv?: ArrayLike<number>,
  upperUv?: ArrayLike<number>,
  uvEps = 0,
): Int32Array {
  const nl = lower.length / 3;
  const nu = upper.length / 3;
  const out = new Int32Array(nl).fill(-1);
  if (nu === 0) return out;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < nu; i++)
    for (let k = 0; k < 3; k++) {
      const v = upper[i * 3 + k] as number;
      if (v < (lo[k] as number)) lo[k] = v;
      if (v > (hi[k] as number)) hi[k] = v;
    }
  const dim = lo.map((l, k) => Math.max(1, Math.ceil(((hi[k] as number) - l) / cell) + 1));
  const [dx, dy, dz] = dim as [number, number, number];
  const cellOf = (v: number, k: number): number => Math.floor((v - (lo[k] as number)) / cell);
  const start = new Int32Array(dx * dy * dz + 1);
  const ids = new Int32Array(nu);
  const cid = new Int32Array(nu);
  for (let i = 0; i < nu; i++) {
    const c =
      (cellOf(upper[i * 3] as number, 0) * dy + cellOf(upper[i * 3 + 1] as number, 1)) * dz +
      cellOf(upper[i * 3 + 2] as number, 2);
    cid[i] = c;
    (start[c + 1] as number)++;
  }
  for (let c = 0; c < dx * dy * dz; c++) start[c + 1] = (start[c + 1] as number) + (start[c] as number);
  const fillAt = start.slice(0, -1);
  for (let i = 0; i < nu; i++) ids[(fillAt[cid[i] as number] as number)++] = i;
  const scan = (
    x: number,
    y: number,
    z: number,
    cx: number,
    cy: number,
    cz: number,
    r: number,
    f: (j: number, d2: number) => void,
  ): void => {
    for (let a = Math.max(0, cx - r); a <= Math.min(dx - 1, cx + r); a++)
      for (let b = Math.max(0, cy - r); b <= Math.min(dy - 1, cy + r); b++)
        for (let c = Math.max(0, cz - r); c <= Math.min(dz - 1, cz + r); c++) {
          const cc = (a * dy + b) * dz + c;
          for (let q = start[cc] as number; q < (start[cc + 1] as number); q++) {
            const j = ids[q] as number;
            const ex = (upper[j * 3] as number) - x;
            const ey = (upper[j * 3 + 1] as number) - y;
            const ez = (upper[j * 3 + 2] as number) - z;
            f(j, ex * ex + ey * ey + ez * ez);
          }
        }
  };
  for (let i = 0; i < nl; i++) {
    const x = lower[i * 3] as number;
    const y = lower[i * 3 + 1] as number;
    const z = lower[i * 3 + 2] as number;
    const cx = cellOf(x, 0);
    const cy = cellOf(y, 1);
    const cz = cellOf(z, 2);
    let best = -1;
    let bd = Infinity;
    let ring = 0;
    for (; ring <= maxRing; ring++) {
      scan(x, y, z, cx, cy, cz, ring, (j, d2) => {
        if (d2 < bd) {
          bd = d2;
          best = j;
        }
      });
      if (best >= 0 && Math.sqrt(bd) <= ring * cell) break;
    }
    if (best < 0) continue;
    if (lowerUv && upperUv && uvRadius > 0) {
      const lim = uvRadius * uvRadius;
      const u = lowerUv[i * 2] as number;
      const v = lowerUv[i * 2 + 1] as number;
      let bm = Infinity;
      let match = -1;
      scan(x, y, z, cx, cy, cz, Math.min(maxRing, Math.ceil(uvRadius / cell)), (j, d2) => {
        if (d2 > lim || d2 >= bm) return;
        if (Math.abs((upperUv[j * 2] as number) - u) > uvEps) return;
        if (Math.abs((upperUv[j * 2 + 1] as number) - v) > uvEps) return;
        bm = d2;
        match = j;
      });
      if (match >= 0) best = match;
    }
    out[i] = best;
  }
  return out;
}

/** Per-vertex cleared 0..1 for layers 1–2: same capsule brush and layer rule as the GPU masks. Pure (no WebGL).
 *  `positions[layer]` are world xyz the owner keeps current (DissectionMasks reposes them). `upper[layer]` maps
 *  layer k's vertex i to the layer k−1 vertex over it (pairNearest; identity when omitted and counts match; −1 =
 *  nothing above, treated as cleared). Nothing allocates after construction. */
export class DissectionMirror {
  readonly cfg: DissectionMasksConfig;
  readonly layers: number;
  readonly counts: Int32Array;
  readonly positions: Float32Array[];
  readonly cleared: Float32Array[];
  /** Vertex indices with `_VEIN_SHOW` ≥ veinShowMin, per layer (Q23). */
  private readonly veinIdx: Int32Array[];
  private readonly upper: (Int32Array | null)[];

  constructor(
    positions: Float32Array[],
    veinShow: readonly (ArrayLike<number> | null)[],
    cfg: DissectionMasksConfig = dissectionMasksConfig,
    upper: readonly (Int32Array | null)[] = [],
  ) {
    this.cfg = cfg;
    this.layers = positions.length;
    this.counts = Int32Array.from(positions, (p) => p.length / 3);
    this.positions = positions;
    this.cleared = positions.map((p) => new Float32Array(p.length / 3));
    this.upper = positions.map((p, l) => {
      if (l === 0) return null;
      const map = upper[l];
      if (map) {
        if (map.length !== p.length / 3)
          throw new Error('DissectionMirror: pairing length must match the layer');
        return map;
      }
      if (p.length !== (positions[l - 1] as Float32Array).length)
        throw new Error('DissectionMirror: layers of different vertex counts need a pairing');
      return Int32Array.from({ length: p.length / 3 }, (_, i) => i);
    });
    this.veinIdx = positions.map((p, l) => {
      const vs = veinShow[l];
      const ids: number[] = [];
      if (vs) for (let i = 0; i < p.length / 3; i++) if ((vs[i] ?? 0) >= cfg.veinShowMin) ids.push(i);
      return Int32Array.from(ids);
    });
  }

  /** Paint one capsule stroke a→b on `layer` (gated by the layer above). */
  stroke(layer: number, a: XYZ, b: XYZ, radius: number, strength: number): void {
    const c = this.cleared[layer];
    const p = this.positions[layer];
    if (!c || !p || radius <= 0 || strength <= 0) return;
    const up = layer > 0 ? this.cleared[layer - 1] : undefined;
    const map = this.upper[layer];
    const { brushInner, gateLo, gateHi } = this.cfg;
    const r2 = radius * radius;
    const inner = radius * brushInner;
    const count = c.length;
    for (let i = 0; i < count; i++) {
      const d2 = segDist2(p[i * 3] as number, p[i * 3 + 1] as number, p[i * 3 + 2] as number, a, b);
      if (d2 >= r2) continue;
      let w = strength * (1 - smoothstep(inner, radius, Math.sqrt(d2)));
      const j = map ? (map[i] as number) : -1;
      if (up && j >= 0) w *= smoothstep(gateLo, gateHi, up[j] as number);
      if (w > 0) c[i] = Math.min(1, (c[i] as number) + w);
    }
  }

  /** Share of the layer's vertices cleared (≥ clearedThreshold). */
  share(layer: number): number {
    const c = this.cleared[layer];
    if (!c || c.length === 0) return 0;
    let n = 0;
    for (let i = 0; i < c.length; i++) if ((c[i] as number) >= this.cfg.clearedThreshold) n++;
    return n / c.length;
  }

  /** Q23: share of the layer's `_VEIN_SHOW` ≥ veinShowMin vertices cleared; with `near` (packed world xyz, e.g. the
   *  vein chain points) only those within `nearRadius` of a near point count. 0 when none qualify. */
  veinShare(layer: number, near?: ArrayLike<number>, nearRadius = 0): number {
    const c = this.cleared[layer];
    const p = this.positions[layer];
    const ids = this.veinIdx[layer];
    if (!c || !p || !ids) return 0;
    const r2 = nearRadius * nearRadius;
    const nearN = near ? Math.floor(near.length / 3) : 0;
    let total = 0;
    let n = 0;
    for (let k = 0; k < ids.length; k++) {
      const i = ids[k] as number;
      if (near) {
        const x = p[i * 3] as number;
        const y = p[i * 3 + 1] as number;
        const z = p[i * 3 + 2] as number;
        let hit = false;
        for (let j = 0; j < nearN && !hit; j++) {
          const dx = x - (near[j * 3] as number);
          const dy = y - (near[j * 3 + 1] as number);
          const dz = z - (near[j * 3 + 2] as number);
          hit = dx * dx + dy * dy + dz * dz <= r2;
        }
        if (!hit) continue;
      }
      total++;
      if ((c[i] as number) >= this.cfg.clearedThreshold) n++;
    }
    return total > 0 ? n / total : 0;
  }

  /** Fraction of the layer's vertices within `radius` of `point` that are cleared; 1 when none lie that close
   *  (nothing of this layer covers the point). */
  clearedNear(point: XYZ, radius: number, layer: number): number {
    const c = this.cleared[layer];
    const p = this.positions[layer];
    if (!c || !p) return 1;
    const r2 = radius * radius;
    let total = 0;
    let n = 0;
    for (let i = 0; i < c.length; i++) {
      const dx = (p[i * 3] as number) - point.x;
      const dy = (p[i * 3 + 1] as number) - point.y;
      const dz = (p[i * 3 + 2] as number) - point.z;
      if (dx * dx + dy * dy + dz * dz > r2) continue;
      total++;
      if ((c[i] as number) >= this.cfg.clearedThreshold) n++;
    }
    return total > 0 ? n / total : 1;
  }

  isClearedNear(point: XYZ, radius: number, layer: number): boolean {
    return this.clearedNear(point, radius, layer) >= this.cfg.nearFraction;
  }

  /** veinFreedom's coveredCleared answer at a segment point: every mask layer cleared there. */
  coveredClearedAt(point: XYZ, radius: number): boolean {
    for (let l = 0; l < this.layers; l++) if (!this.isClearedNear(point, radius, l)) return false;
    return true;
  }

  reset(): void {
    for (const c of this.cleared) c.fill(0);
  }
}

const VERT = /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
uniform vec4 uUvXform;
attribute vec2 ${UPPER_UV_ATTR};
varying vec3 vWorld;
varying vec2 vUpperUv;
void main() {
  #include <begin_vertex>
  #include <morphtarget_vertex>
  vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vUpperUv = (${UPPER_UV_ATTR} - uUvXform.xy) * uUvXform.zw;
  gl_Position = vec4((uv - uUvXform.xy) * uUvXform.zw * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAG = /* glsl */ `
uniform vec3 uA;
uniform vec3 uB;
uniform float uRadius;
uniform float uStrength;
uniform float uInner;
uniform vec2 uGate;
uniform sampler2D uUpper;
varying vec3 vWorld;
varying vec2 vUpperUv;
void main() {
  vec3 ab = uB - uA;
  float t = clamp(dot(vWorld - uA, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
  float d = length(vWorld - (uA + ab * t));
  float w = uStrength * (1.0 - smoothstep(uRadius * uInner, uRadius, d));
  w *= smoothstep(uGate.x, uGate.y, texture2D(uUpper, vUpperUv).r);
  gl_FragColor = vec4(w);
}`;

const STRIDE = 8; // queue slot: layer, ax, ay, az, bx, by, bz, radius (strength in queueStrength)
const _clear = new Color();
const _v = new Vector3();
const _a = new Vector3();
const _b = new Vector3();

/** maskUv = (uv − xy) · zw: the layer's UV bounds snapped out to whole tiles (UVs tile 4×), mapped to 0..1. */
export function uvTransformOf(uv: BufferAttribute, out: Vector4): Vector4 {
  let u0 = Infinity;
  let v0 = Infinity;
  let u1 = -Infinity;
  let v1 = -Infinity;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    if (u < u0) u0 = u;
    if (u > u1) u1 = u;
    if (v < v0) v0 = v;
    if (v > v1) v1 = v;
  }
  if (!(u1 >= u0)) return out.set(0, 0, 1, 1);
  const fu = Math.floor(u0);
  const fv = Math.floor(v0);
  return out.set(fu, fv, 1 / Math.max(1, Math.ceil(u1 - fu)), 1 / Math.max(1, Math.ceil(v1 - fv)));
}

/** GPU masks + CPU mirror for layers 1–2. Construct at load, then warm(renderer) once (still at load). */
export class DissectionMasks {
  readonly cfg: DissectionMasksConfig;
  readonly targets: WebGLRenderTarget[];
  readonly mirror: DissectionMirror;
  /** For T999's sampling: maskUv = (uv − xy) · zw (each layer samples its own mask at its own uv; both layers'
   *  UVs span the same 4×4 tiles). */
  readonly uvTransform = new Vector4();
  private readonly layers: readonly Mesh[];
  private readonly scenes: Scene[];
  private readonly paints: Mesh[];
  private readonly material: ShaderMaterial;
  private readonly camera = new Camera();
  private readonly white: DataTexture;
  private readonly queue: Float32Array;
  private readonly queueStrength: Float32Array;
  private queued = 0;
  /** T999: layers whose tissue variants sample their mask (0 when materials were not applied, e.g. unit tests). */
  readonly bound: number;
  /** T999: the renderer warm() ran with (drains a full queue); null before warm(). */
  private renderer: WebGLRenderer | null = null;
  /** Pose snapshot (influences + matrixWorld) per layer: the mirror reposes only when it changed. */
  /** Float64 (T1000c): a float32 copy of a fractional influence (e.g. 0.3) never equals the double, so every call
   *  reposed the whole mirror (~4 ms) once the lobe was retracted. */
  private readonly snap: Float64Array[];

  constructor(layers: readonly Mesh[], size: number, cfg: DissectionMasksConfig = dissectionMasksConfig) {
    this.cfg = cfg;
    this.layers = layers;
    const first = layers[0];
    const uv = first?.geometry.getAttribute('uv') as BufferAttribute | undefined;
    if (uv) uvTransformOf(uv, this.uvTransform);
    else this.uvTransform.set(0, 0, 1, 1);
    this.targets = layers.map(
      () =>
        new WebGLRenderTarget(size, size, {
          format: RedFormat,
          type: UnsignedByteType,
          depthBuffer: false,
          stencilBuffer: false,
          generateMipmaps: false,
          minFilter: LinearFilter,
          magFilter: LinearFilter,
        }),
    );
    this.white = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    this.white.needsUpdate = true;
    this.material = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uA: { value: new Vector3() },
        uB: { value: new Vector3() },
        uRadius: { value: cfg.brushRadiusM },
        uStrength: { value: 0 },
        uInner: { value: cfg.brushInner },
        uGate: { value: new Vector2(cfg.gateLo, cfg.gateHi) },
        uUpper: { value: this.white as Texture },
        uUvXform: { value: this.uvTransform },
      },
      side: DoubleSide,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
    });
    this.scenes = [];
    this.paints = layers.map((layer) => {
      const m = new Mesh(layer.geometry, this.material);
      if (layer.morphTargetInfluences) m.morphTargetInfluences = layer.morphTargetInfluences; // shared: always posed
      if (layer.morphTargetDictionary) m.morphTargetDictionary = layer.morphTargetDictionary;
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      const s = new Scene();
      s.add(m);
      this.scenes.push(s);
      return m;
    });
    this.queue = new Float32Array(cfg.queueCapacity * STRIDE);
    this.queueStrength = new Float32Array(cfg.queueCapacity);
    const positions = layers.map((l) => new Float32Array(l.geometry.getAttribute('position').count * 3));
    const pairs = this.pairLayers(layers, cfg);
    const veinShow = layers.map((l) => {
      const a = l.geometry.getAttribute(VEIN_SHOW_ATTR) as BufferAttribute | undefined;
      return a ? Float32Array.from({ length: a.count }, (_, i) => a.getX(i)) : null;
    });
    this.mirror = new DissectionMirror(positions, veinShow, cfg, pairs);
    this.snap = layers.map((l) => new Float64Array((l.morphTargetInfluences?.length ?? 0) + 16).fill(NaN));
    this.bound = layers.reduce(
      (n, l, k) =>
        n +
        (bindDissectionMask(
          l,
          (this.targets[k] as WebGLRenderTarget).texture,
          this.uvTransform,
          k > 0 ? (this.targets[k - 1] as WebGLRenderTarget).texture : null, // T999b: the fill's window
        )
          ? 1
          : 0),
      0,
    );
  }

  /** Load time: pair each layer's vertices with the nearest vertex of the layer above (rest pose, world) and set
   *  UPPER_UV_ATTR (the sheet reuses its own uv buffer; the fill gets the paired sheet UVs). */
  private pairLayers(layers: readonly Mesh[], cfg: DissectionMasksConfig): (Int32Array | null)[] {
    const rest = layers.map((l) => {
      l.updateWorldMatrix(true, false);
      const pos = l.geometry.getAttribute('position');
      const out = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        _v.fromBufferAttribute(pos, i).applyMatrix4(l.matrixWorld);
        out[i * 3] = _v.x;
        out[i * 3 + 1] = _v.y;
        out[i * 3 + 2] = _v.z;
      }
      return out;
    });
    const uvs = layers.map((l) => l.geometry.getAttribute('uv') as BufferAttribute | undefined);
    const flat = uvs.map((uv) =>
      uv
        ? Float32Array.from({ length: uv.count * 2 }, (_, i) => (i & 1 ? uv.getY(i >> 1) : uv.getX(i >> 1)))
        : undefined,
    );
    return layers.map((l, k) => {
      const uv = uvs[k];
      if (!uv) return null;
      if (k === 0) {
        l.geometry.setAttribute(UPPER_UV_ATTR, uv);
        return null;
      }
      const upUv = uvs[k - 1];
      const map = pairNearest(
        rest[k] as Float32Array,
        rest[k - 1] as Float32Array,
        cfg.pairCellM,
        cfg.pairMaxRing,
        cfg.pairUvRadiusM,
        flat[k],
        flat[k - 1],
        cfg.pairUvEps,
      );
      const a = new Float32Array(map.length * 2);
      let differs = false;
      for (let i = 0; i < map.length; i++) {
        const j = map[i] as number;
        a[i * 2] = upUv && j >= 0 ? upUv.getX(j) : uv.getX(i);
        a[i * 2 + 1] = upUv && j >= 0 ? upUv.getY(j) : uv.getY(i);
        if (Math.abs((a[i * 2] as number) - uv.getX(i)) > cfg.pairUvEps) differs = true;
        if (Math.abs((a[i * 2 + 1] as number) - uv.getY(i)) > cfg.pairUvEps) differs = true;
      }
      // Shipped glb (T998c): every fill vertex pairs to a sheet vertex with its own UV, so the layer's uv buffer is
      // reused (no new buffer). A remap is kept for models whose layouts differ.
      l.geometry.setAttribute(UPPER_UV_ATTR, differs ? new BufferAttribute(a, 2) : uv);
      return map;
    });
  }

  /** Load time: clear every mask and draw one zero-strength stroke per layer into its target, so the paint program
   *  (and any morph variant) exists before "ready". */
  warm(renderer: WebGLRenderer): void {
    this.renderer = renderer;
    this.clearTargets(renderer);
    this.zeroStrokes();
    this.flush(renderer);
  }

  /** Queue a peanut stroke (world a→b) on `layer`; the mirror updates now, the mask on flush(). False when the
   *  queue is full before warm() (afterwards a full queue is flushed first). */
  stroke(
    layer: number,
    a: XYZ,
    b: XYZ,
    radius = this.cfg.brushRadiusM,
    strength = this.cfg.brushStrength,
  ): boolean {
    if (layer < 0 || layer >= this.layers.length) return false;
    if (!this.enqueue(layer, a.x, a.y, a.z, b.x, b.y, b.z, radius, strength)) return false;
    this.repose();
    this.mirror.stroke(layer, a, b, radius, strength);
    return true;
  }

  private enqueue(
    layer: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    radius: number,
    strength: number,
  ): boolean {
    // T999: a full queue drains into the masks (renderer from warm()) instead of dropping strokes (scripted bursts).
    if (this.queued >= this.cfg.queueCapacity && this.renderer) this.flush(this.renderer);
    if (this.queued >= this.cfg.queueCapacity) return false;
    const q = this.queue;
    const o = this.queued * STRIDE;
    q[o] = layer;
    q[o + 1] = ax;
    q[o + 2] = ay;
    q[o + 3] = az;
    q[o + 4] = bx;
    q[o + 5] = by;
    q[o + 6] = bz;
    q[o + 7] = radius;
    this.queueStrength[this.queued] = strength;
    this.queued++;
    return true;
  }

  /** Draw the queued strokes into the masks (in order, so a sheet stroke opens the fat for a later one). Returns the
   *  number drawn. Restores the renderer's target and autoClear. */
  flush(renderer: WebGLRenderer): number {
    const n = this.queued;
    if (n === 0) return 0;
    const prev = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    const u = this.material.uniforms;
    for (let l = 0; l < this.layers.length; l++) {
      const paint = this.paints[l] as Mesh;
      paint.matrix.copy((this.layers[l] as Mesh).matrixWorld);
      paint.matrixWorldNeedsUpdate = true;
    }
    for (let k = 0; k < n; k++) {
      const o = k * STRIDE;
      const layer = this.queue[o] as number;
      _a.set(this.queue[o + 1] as number, this.queue[o + 2] as number, this.queue[o + 3] as number);
      _b.set(this.queue[o + 4] as number, this.queue[o + 5] as number, this.queue[o + 6] as number);
      (u.uA as { value: Vector3 }).value.copy(_a);
      (u.uB as { value: Vector3 }).value.copy(_b);
      (u.uRadius as { value: number }).value = this.queue[o + 7] as number;
      (u.uStrength as { value: number }).value = this.queueStrength[k] as number;
      (u.uUpper as { value: Texture }).value =
        layer > 0 ? (this.targets[layer - 1] as WebGLRenderTarget).texture : this.white;
      renderer.setRenderTarget(this.targets[layer] as WebGLRenderTarget);
      renderer.render(this.scenes[layer] as Scene, this.camera);
    }
    this.queued = 0;
    renderer.setRenderTarget(prev);
    renderer.autoClear = autoClear;
    return n;
  }

  /** Refresh the mirror's world positions for layers whose pose (morph influences or world matrix) changed. */
  repose(): void {
    for (let l = 0; l < this.layers.length; l++) {
      const mesh = this.layers[l] as Mesh;
      const s = this.snap[l] as Float64Array;
      const inf = mesh.morphTargetInfluences;
      const m = mesh.matrixWorld.elements;
      const ni = inf ? inf.length : 0;
      let dirty = false;
      for (let i = 0; i < ni; i++) if (s[i] !== (inf as number[])[i]) dirty = true;
      for (let i = 0; i < 16; i++) if (s[ni + i] !== m[i]) dirty = true;
      if (!dirty) continue;
      for (let i = 0; i < ni; i++) s[i] = (inf as number[])[i] as number;
      for (let i = 0; i < 16; i++) s[ni + i] = m[i] as number;
      const p = this.mirror.positions[l] as Float32Array;
      const count = p.length / 3;
      for (let i = 0; i < count; i++) {
        mesh.getVertexPosition(i, _v).applyMatrix4(mesh.matrixWorld);
        p[i * 3] = _v.x;
        p[i * 3 + 1] = _v.y;
        p[i * 3 + 2] = _v.z;
      }
    }
  }

  /** Clear masks + mirror (practice reset). Not for the frame loop. */
  reset(renderer: WebGLRenderer): void {
    this.queued = 0;
    this.clearTargets(renderer);
    this.mirror.reset();
  }

  /** Clear every mask to 0 (intact), restoring the renderer's target and clear colour. */
  private clearTargets(renderer: WebGLRenderer): void {
    const prev = renderer.getRenderTarget();
    renderer.getClearColor(_clear);
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    for (const t of this.targets) {
      renderer.setRenderTarget(t);
      renderer.clear(true, false, false);
    }
    renderer.setClearColor(_clear, alpha);
    renderer.setRenderTarget(prev);
  }

  /** One zero-strength stroke per layer (draws, changes nothing). */
  private zeroStrokes(): void {
    const r = this.cfg.brushRadiusM;
    for (let l = 0; l < this.layers.length; l++) this.enqueue(l, 0, 0, 0, 0, 0, 0, r, 0);
  }

  /** T1000 e2e helper: programs created by a zero-strength stroke on every layer after warm() (expect 0). */
  probeStrokePrograms(renderer: WebGLRenderer): number {
    const before = renderer.info.programs?.length ?? 0;
    this.zeroStrokes();
    this.flush(renderer);
    return (renderer.info.programs?.length ?? 0) - before;
  }

  dispose(): void {
    for (const t of this.targets) t.dispose();
    this.material.dispose();
    this.white.dispose();
  }
}
