// T921 (HILUM_SLICE_A §A4): centrelines of the manifest veins with `centreline` (middle lobe vein trunk + V4/V5) for
// the chain solver (src/sim/physics, particle 0 = heart end) and the chain-driven vein shader (T922).
// Pure geometry over position + morph attributes, run once at load; nothing renders from it yet.
// Fit: PCA axis → arc-length slice centroids → (project vertices onto the polyline → re-slice → smooth) × N →
// resample to K equal-arc points → parallel-transport frames. Each mesh is fitted on its own (the trunk/branch
// junction just adds a little residual). T993 (HILUM_SLICE_B §B3, Q22): a shipped `<vein>_centreline` LINES object
// (v10) replaces the fit and is used natively: its own points (32/41/33, index-buffer order, first = heart end), no
// resample, on every tier; per-point radius from the node extras (radius_mm); its own morph targets give the poses.
// Per vertex: arc s ∈ [0, 1], angle θ ∈ (-π, π] around the tangent, radius r, by projection onto the polyline (the
// v10 vertex order is not ring order). A branch whose leading points coincide with its parent's (V4/V5 0–2 = trunk
// −5/−3/−1) is tied there: `tie` lists the pairs, and those points are snapped to the parent's in every pose.
// Poses (fit path): the K points under each morph alone (base + mean displacement of the vertices around each point),
// so soft targets blend linearly with the same influences as the mesh: target = base + Σ w_i (pose_i − base).
import type { BufferAttribute, BufferGeometry, Mesh, Object3D } from 'three';
import { ANATOMY } from '../content/anatomy';
import { veinCentrelineConfig } from './veinCentreline.config';
import type { VeinCentrelineConfig } from './veinCentreline.config';

/** The subset of BufferAttribute read here (getX… denormalise quantised data). */
export interface Attr {
  readonly count: number;
  getX(i: number): number;
  getY(i: number): number;
  getZ(i: number): number;
}
export interface TubeSource {
  position: Attr;
  /** Vertex normals (optional; sharpen the fit on thick or bent tubes). */
  normal?: Attr;
  /** Morph target positions, in morphNames order. */
  morphs: readonly Attr[];
  morphNames: readonly string[];
  /** true: targets are deltas (glTF); false: absolute positions. */
  relative: boolean;
  /** Column-major local → world matrix (identity when absent). */
  matrix?: ArrayLike<number>;
  /** LINES index pairs (a shipped polyline): the point order is read from them (identity when absent). */
  index?: ArrayLike<number>;
  /** Shipped polyline: radius (m) per vertex, in vertex order (node extras radius_mm). */
  radius?: ArrayLike<number>;
}

/** T993 junction tie: point `pairs[2i]` of this vein = point `pairs[2i + 1]` of `parent`, in every pose. */
export interface VeinTie {
  parent: string;
  pairs: Int16Array;
}

export interface VeinCentreline {
  name: string;
  source: 'fit' | 'shipped';
  k: number;
  length: number;
  /** World points, K×3, index 0 = heart end. */
  points: Float32Array;
  tangents: Float32Array;
  normals: Float32Array;
  binormals: Float32Array;
  /** Mean vertex radius around each point (K). */
  restRadius: Float32Array;
  morphNames: readonly string[];
  /** (morphs + 1)×K×3: [0] = base, [1 + i] = points under morph i alone at weight 1. */
  poses: Float32Array;
  /** Per vertex (mesh vertex order). */
  vertexS: Float32Array;
  vertexTheta: Float32Array;
  vertexR: Float32Array;
  /** Mean |r − restRadius(s)| (m). */
  residual: number;
  /** Distance of the first / last point to the heart-side and lobe-side references (m; NaN if not checked). */
  ends: { heart: [number, number]; lobe: [number, number] };
  /** T993: shared points with the parent centreline (a branch; set by tieToParent). */
  tie?: VeinTie;
}

/** Proximity references (world points, xyz…) that decide which end is the heart end. */
export interface EndRefs {
  heart: readonly Float64Array[];
  lobe: readonly Float64Array[];
}

export function worldPoints(src: { position: Attr; matrix?: ArrayLike<number> }): Float64Array {
  const p = src.position;
  const m = src.matrix;
  const out = new Float64Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    if (!m) out.set([x, y, z], i * 3);
    else
      for (let c = 0; c < 3; c++)
        out[i * 3 + c] = (m[c] ?? 0) * x + (m[4 + c] ?? 0) * y + (m[8 + c] ?? 0) * z + (m[12 + c] ?? 0);
  }
  return out;
}

/** Unit world normals (linear part of the matrix), or null when the source has none. */
function worldNormals(src: TubeSource): Float64Array | null {
  if (!src.normal) return null;
  const lin = src.matrix ? Array.from(src.matrix) : undefined;
  if (lin) lin[12] = lin[13] = lin[14] = 0;
  const n = worldPoints({ position: src.normal, matrix: lin });
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(g(n, i), g(n, i + 1), g(n, i + 2)) || 1;
    for (let c = 0; c < 3; c++) n[i + c] = g(n, i + c) / l;
  }
  return n;
}

/** World displacement of each vertex under morph j at weight 1. */
function morphDeltas(src: TubeSource, j: number, base: Float64Array): Float64Array {
  const t = src.morphs[j] as Attr;
  if (!src.relative) {
    const abs = worldPoints({ position: t, matrix: src.matrix });
    for (let i = 0; i < abs.length; i++) abs[i] = (abs[i] ?? 0) - (base[i] ?? 0);
    return abs;
  }
  const lin = src.matrix ? Array.from(src.matrix) : undefined;
  if (lin) lin[12] = lin[13] = lin[14] = 0;
  return worldPoints({ position: t, matrix: lin });
}

// Monomorphic (Float64Array only) so V8 inlines it in the fit loops; `ga` for anything else.
const g = (a: Float64Array, i: number): number => a[i] as number;
const ga = (a: ArrayLike<number>, i: number): number => a[i] ?? 0;
const gf = (a: Float32Array, i: number): number => a[i] as number;

/** Closest point of (x,y,z) on the polyline; end segments extend past their ends. Result in `hit`. */
const hit = { t: 0, x: 0, y: 0, z: 0 };
function project(poly: Float64Array, x: number, y: number, z: number): void {
  const n = poly.length / 3;
  let best = Infinity;
  let arc = 0;
  for (let i = 0; i < n - 1; i++) {
    const ax = g(poly, i * 3), ay = g(poly, i * 3 + 1), az = g(poly, i * 3 + 2); // prettier-ignore
    const dx = g(poly, i * 3 + 3) - ax, dy = g(poly, i * 3 + 4) - ay, dz = g(poly, i * 3 + 5) - az; // prettier-ignore
    const len2 = dx * dx + dy * dy + dz * dz || 1e-30;
    let u = ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / len2;
    if (u < 0 && i > 0) u = 0;
    if (u > 1 && i < n - 2) u = 1;
    const cx = ax + u * dx, cy = ay + u * dy, cz = az + u * dz; // prettier-ignore
    const d2 = (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2;
    if (d2 < best) {
      best = d2;
      hit.t = arc + u * Math.sqrt(len2);
      hit.x = cx;
      hit.y = cy;
      hit.z = cz;
    }
    arc += Math.sqrt(len2);
  }
}

function polyLength(poly: Float64Array): number {
  let len = 0;
  for (let i = 3; i < poly.length; i += 3)
    len += Math.hypot(
      g(poly, i) - g(poly, i - 3),
      g(poly, i + 1) - g(poly, i - 2),
      g(poly, i + 2) - g(poly, i - 1),
    );
  return len;
}

/**
 * Slice centres along parameter t, smoothed, ends extended to the extreme t along the end tangents. With normals,
 * a slice centre is the least-squares point nearest the slice's inward normal lines (exact on a tube, even for a
 * partial or tilted ring); without, the plain centroid.
 */
function sliceCentroids(
  W: Float64Array,
  Nw: Float64Array | null,
  t: Float64Array,
  cfg: VeinCentrelineConfig,
): Float64Array {
  const bins = cfg.fitBins;
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of t) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const S = 14; // A (xx xy xz yy yz zz), b (xyz), centroid (xyz), t, count
  const acc = new Float64Array(bins * S);
  for (let i = 0; i < t.length; i++) {
    const b = Math.min(bins - 1, Math.floor(((g(t, i) - lo) / (hi - lo || 1)) * bins)) * S;
    const x = g(W, i * 3), y = g(W, i * 3 + 1), z = g(W, i * 3 + 2); // prettier-ignore
    const nx = Nw ? g(Nw, i * 3) : 0;
    const ny = Nw ? g(Nw, i * 3 + 1) : 0;
    const nz = Nw ? g(Nw, i * 3 + 2) : 0;
    const nv = nx * x + ny * y + nz * z;
    acc[b] = g(acc, b) + 1 - nx * nx;
    acc[b + 1] = g(acc, b + 1) - nx * ny;
    acc[b + 2] = g(acc, b + 2) - nx * nz;
    acc[b + 3] = g(acc, b + 3) + 1 - ny * ny;
    acc[b + 4] = g(acc, b + 4) - ny * nz;
    acc[b + 5] = g(acc, b + 5) + 1 - nz * nz;
    acc[b + 6] = g(acc, b + 6) + x - nx * nv;
    acc[b + 7] = g(acc, b + 7) + y - ny * nv;
    acc[b + 8] = g(acc, b + 8) + z - nz * nv;
    acc[b + 9] = g(acc, b + 9) + x;
    acc[b + 10] = g(acc, b + 10) + y;
    acc[b + 11] = g(acc, b + 11) + z;
    acc[b + 12] = g(acc, b + 12) + g(t, i);
    acc[b + 13] = g(acc, b + 13) + 1;
  }
  const pts: number[] = [];
  const ts: number[] = [];
  for (let b = 0; b < bins * S; b += S) {
    const n = g(acc, b + 13);
    if (!n) continue;
    const c = Nw ? solveSym(acc, b) : null;
    if (c) pts.push(...c);
    else pts.push(g(acc, b + 9) / n, g(acc, b + 10) / n, g(acc, b + 11) / n);
    ts.push(g(acc, b + 12) / n);
  }
  const p = Float64Array.from(pts);
  const m = p.length / 3;
  for (let pass = 0; pass < cfg.smoothPasses; pass++) {
    const q = p.slice();
    for (let i = 1; i < m - 1; i++)
      for (let c = 0; c < 3; c++)
        p[i * 3 + c] = (g(q, i * 3 - 3 + c) + 2 * g(q, i * 3 + c) + g(q, i * 3 + 3 + c)) / 4;
  }
  if (m >= 2) {
    extendEnd(p, 0, 1, ga(ts, 0) - lo);
    extendEnd(p, m - 1, m - 2, hi - ga(ts, ts.length - 1));
  }
  return p;
}

/** Solve the symmetric 3×3 system A p = b stored at acc[o..o+8] (Cramer); null when near-singular. */
function solveSym(acc: Float64Array, o: number): number[] | null {
  const a = g(acc, o), b = g(acc, o + 1), c = g(acc, o + 2), d = g(acc, o + 3), e = g(acc, o + 4); // prettier-ignore
  const f = g(acc, o + 5), x = g(acc, o + 6), y = g(acc, o + 7), z = g(acc, o + 8); // prettier-ignore
  const det = a * (d * f - e * e) - b * (b * f - e * c) + c * (b * e - d * c);
  if (Math.abs(det) < 1e-9 * Math.max(1, g(acc, o + 13)) ** 3) return null;
  return [
    (x * (d * f - e * e) - b * (y * f - e * z) + c * (y * e - d * z)) / det,
    (a * (y * f - e * z) - x * (b * f - e * c) + c * (b * z - y * c)) / det,
    (a * (d * z - y * e) - b * (b * z - y * c) + x * (b * e - d * c)) / det,
  ];
}

function extendEnd(p: Float64Array, end: number, inner: number, by: number): void {
  const d = [0, 1, 2].map((c) => g(p, end * 3 + c) - g(p, inner * 3 + c));
  const len = Math.hypot(...d) || 1;
  for (let c = 0; c < 3; c++) p[end * 3 + c] = g(p, end * 3 + c) + (ga(d, c) / len) * by;
}

/** Centreline polyline of a tube point cloud (heart/lobe orientation not applied). */
export function fitPolyline(
  W: Float64Array,
  Nw: Float64Array | null = null,
  cfg: VeinCentrelineConfig = veinCentrelineConfig,
): Float64Array {
  const n = W.length / 3;
  const mean = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) mean[c] = ga(mean, c) + g(W, i * 3 + c) / n;
  const cov = new Float64Array(9);
  for (let i = 0; i < n; i++)
    for (let a = 0; a < 3; a++)
      for (let b = 0; b < 3; b++)
        cov[a * 3 + b] =
          g(cov, a * 3 + b) + (g(W, i * 3 + a) - ga(mean, a)) * (g(W, i * 3 + b) - ga(mean, b));
  let axis = [1, 0.7, 0.3];
  for (let it = 0; it < cfg.pcaIterations; it++) {
    const [ax, ay, az] = [ga(axis, 0), ga(axis, 1), ga(axis, 2)];
    const v = [0, 1, 2].map((r) => g(cov, r * 3) * ax + g(cov, r * 3 + 1) * ay + g(cov, r * 3 + 2) * az);
    const len = Math.hypot(...v) || 1;
    axis = v.map((x) => x / len);
  }
  const t = new Float64Array(n);
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 3; c++) t[i] = g(t, i) + (g(W, i * 3 + c) - ga(mean, c)) * ga(axis, c);
  let poly = sliceCentroids(W, Nw, t, cfg);
  for (let it = 0; it < cfg.fitIterations && poly.length >= 6; it++) {
    for (let i = 0; i < n; i++) {
      project(poly, g(W, i * 3), g(W, i * 3 + 1), g(W, i * 3 + 2));
      t[i] = hit.t;
    }
    poly = sliceCentroids(W, Nw, t, cfg);
  }
  return poly;
}

/** K equal-arc samples of a polyline. */
function resample(poly: Float64Array, k: number): { pts: Float64Array } {
  const n = poly.length / 3;
  const total = polyLength(poly);
  const pts = new Float64Array(k * 3);
  let i = 0;
  let arc = 0;
  for (let s = 0; s < k; s++) {
    const want = (total * s) / (k - 1);
    for (;;) {
      const len = Math.hypot(...[0, 1, 2].map((c) => g(poly, i * 3 + 3 + c) - g(poly, i * 3 + c)));
      if (arc + len >= want - 1e-12 || i >= n - 2) {
        const f = len ? Math.min(1, Math.max(0, (want - arc) / len)) : 0;
        for (let c = 0; c < 3; c++)
          pts[s * 3 + c] = g(poly, i * 3 + c) + f * (g(poly, i * 3 + 3 + c) - g(poly, i * 3 + c));
        break;
      }
      arc += len;
      i++;
    }
  }
  return { pts };
}

function minDistance(x: number, y: number, z: number, refs: readonly Float64Array[]): number {
  let best = Infinity;
  for (const r of refs)
    for (let i = 0; i < r.length; i += 3)
      best = Math.min(best, (g(r, i) - x) ** 2 + (g(r, i + 1) - y) ** 2 + (g(r, i + 2) - z) ** 2);
  return Math.sqrt(best);
}

function reversePoly(p: Float64Array): Float64Array {
  const n = p.length / 3;
  const out = new Float64Array(p.length);
  for (let i = 0; i < n; i++) out.set(p.subarray((n - 1 - i) * 3, (n - i) * 3), i * 3);
  return out;
}

/** Vertex order of a polyline: chained LINES pairs (a,b)(b,c)… → a, b, c, …; anything else → vertex order. */
export function lineOrder(src: { position: Attr; index?: ArrayLike<number> }): Int32Array {
  const n = src.position.count;
  const idx = src.index;
  const identity = Int32Array.from({ length: n }, (_, i) => i);
  if (!idx || idx.length !== 2 * (n - 1)) return identity;
  const order = new Int32Array(n);
  order[0] = ga(idx, 0);
  for (let i = 0; i < n - 1; i++) {
    if (i > 0 && ga(idx, 2 * i) !== ga(idx, 2 * i - 1)) return identity;
    order[i + 1] = ga(idx, 2 * i + 1);
  }
  return order;
}

/** a reordered: out[k] = a[order[k]] (xyz). */
function reorder(a: Float64Array, order: Int32Array): Float64Array {
  const out = new Float64Array(order.length * 3);
  for (let k = 0; k < order.length; k++)
    for (let c = 0; c < 3; c++) out[k * 3 + c] = g(a, ga(order, k) * 3 + c);
  return out;
}

/**
 * Centreline + per-vertex tube coordinates for one vein. `shipped` (a polyline object, first vertex = heart end)
 * replaces the fit; otherwise the fitted polyline is oriented so its heart end (closer to `refs.heart` relative to
 * `refs.lobe`) comes first.
 */
export function buildCentreline(
  name: string,
  src: TubeSource,
  refs: EndRefs | null,
  shipped: TubeSource | null = null,
  cfg: VeinCentrelineConfig = veinCentrelineConfig,
): VeinCentreline {
  const W = worldPoints(src);
  const nv = W.length / 3;
  const order = shipped ? lineOrder(shipped) : null;
  const shippedBase = shipped && order ? reorder(worldPoints(shipped), order) : null;
  let poly = shippedBase ?? fitPolyline(W, worldNormals(src), cfg);
  const endDist = (p: Float64Array, which: number, set: readonly Float64Array[] | undefined): number =>
    set?.length ? minDistance(g(p, which * 3), g(p, which * 3 + 1), g(p, which * 3 + 2), set) : NaN;
  const last = poly.length / 3 - 1;
  if (!shipped && refs) {
    const score = (e: number): number => endDist(poly, e, refs.heart) - endDist(poly, e, refs.lobe);
    if (score(last) < score(0)) poly = reversePoly(poly);
  }
  // Shipped: native points (no resample, T993); fit: K equal-arc samples.
  const pts = shippedBase ?? resample(poly, cfg.points).pts;
  const K = pts.length / 3;
  const length = polyLength(pts);

  // Frames: central-difference tangents, normals carried along by projection (discrete parallel transport).
  const T = new Float64Array(K * 3);
  const N = new Float64Array(K * 3);
  const B = new Float64Array(K * 3);
  for (let k = 0; k < K; k++) {
    const a = Math.max(0, k - 1);
    const b = Math.min(K - 1, k + 1);
    const d = [0, 1, 2].map((c) => g(pts, b * 3 + c) - g(pts, a * 3 + c));
    const len = Math.hypot(...d) || 1;
    for (let c = 0; c < 3; c++) T[k * 3 + c] = ga(d, c) / len;
  }
  const t0 = [g(T, 0), g(T, 1), g(T, 2)];
  let prev = Math.abs(ga(t0, 0)) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  for (let k = 0; k < K; k++) {
    const t = [g(T, k * 3), g(T, k * 3 + 1), g(T, k * 3 + 2)];
    const dot = ga(prev, 0) * ga(t, 0) + ga(prev, 1) * ga(t, 1) + ga(prev, 2) * ga(t, 2);
    const n = prev.map((v, c) => v - dot * ga(t, c));
    const len = Math.hypot(...n) || 1;
    for (let c = 0; c < 3; c++) N[k * 3 + c] = ga(n, c) / len;
    cross(T, N, B, k);
    prev = [g(N, k * 3), g(N, k * 3 + 1), g(N, k * 3 + 2)];
  }

  // Per vertex: s, θ, r against the resampled polyline.
  const vertexS = new Float32Array(nv);
  const vertexTheta = new Float32Array(nv);
  const vertexR = new Float32Array(nv);
  const fr = new Float64Array(9); // interpolated T, N, B
  for (let i = 0; i < nv; i++) {
    const x = g(W, i * 3), y = g(W, i * 3 + 1), z = g(W, i * 3 + 2); // prettier-ignore
    project(pts, x, y, z);
    const s = Math.min(1, Math.max(0, hit.t / (length || 1)));
    frameAt(T, N, s, K, fr);
    const dx = x - hit.x, dy = y - hit.y, dz = z - hit.z; // prettier-ignore
    vertexS[i] = s;
    vertexR[i] = Math.hypot(dx, dy, dz);
    const alongB = dx * g(fr, 6) + dy * g(fr, 7) + dz * g(fr, 8);
    vertexTheta[i] = Math.atan2(alongB, dx * g(fr, 3) + dy * g(fr, 4) + dz * g(fr, 5));
  }

  // Rest radius per point (hat-weighted mean r); the same hat weights (k0: 1 − a, k0 + 1: a) give the pose samples.
  const restRadius = new Float32Array(K);
  const wsum = new Float64Array(K);
  const k0 = new Int32Array(nv);
  const a1 = new Float64Array(nv);
  for (let i = 0; i < nv; i++) {
    const f = gf(vertexS, i) * (K - 1);
    const k = Math.min(K - 2, Math.floor(f));
    const a = f - k;
    k0[i] = k;
    a1[i] = a;
    restRadius[k] = gf(restRadius, k) + (1 - a) * gf(vertexR, i);
    restRadius[k + 1] = gf(restRadius, k + 1) + a * gf(vertexR, i);
    wsum[k] = g(wsum, k) + 1 - a;
    wsum[k + 1] = g(wsum, k + 1) + a;
  }
  for (let k = 0; k < K; k++) restRadius[k] = g(wsum, k) ? gf(restRadius, k) / g(wsum, k) : 0;
  const rad = shipped?.radius;
  if (order && rad && rad.length === K) for (let k = 0; k < K; k++) restRadius[k] = ga(rad, ga(order, k)); // extras
  let residual = 0;
  for (let i = 0; i < nv; i++) {
    const f = gf(vertexS, i) * (K - 1);
    const k = Math.min(K - 2, Math.floor(f));
    const rest = gf(restRadius, k) + (f - k) * (gf(restRadius, k + 1) - gf(restRadius, k));
    residual += Math.abs(gf(vertexR, i) - rest) / (nv || 1);
  }

  const M = src.morphNames.length;
  const poses = new Float32Array((M + 1) * K * 3);
  poses.set(pts);
  for (let j = 0; j < M; j++) {
    const out = (j + 1) * K * 3;
    const sj = shipped && order ? shipped.morphNames.indexOf(g0(src.morphNames, j)) : -1;
    if (shipped && order && sj >= 0) {
      // The shipped line's own morph target, point by point (sampled like the meshes).
      const d = reorder(morphDeltas(shipped, sj, worldPoints(shipped)), order);
      for (let k = 0; k < K * 3; k++) poses[out + k] = g(pts, k) + g(d, k);
      continue;
    }
    const d = morphDeltas(src, j, W);
    const acc = new Float64Array(K * 3);
    for (let i = 0; i < nv; i++) {
      const k = ga(k0, i) * 3;
      const a = g(a1, i);
      for (let c = 0; c < 3; c++) {
        acc[k + c] = g(acc, k + c) + (1 - a) * g(d, i * 3 + c);
        acc[k + 3 + c] = g(acc, k + 3 + c) + a * g(d, i * 3 + c);
      }
    }
    for (let k = 0; k < K * 3; k++)
      poses[out + k] = g(pts, k) + g(acc, k) / (g(wsum, Math.floor(k / 3)) || 1);
  }

  const lastK = K - 1;
  return {
    name,
    source: shipped ? 'shipped' : 'fit',
    k: K,
    length,
    points: Float32Array.from(pts),
    tangents: Float32Array.from(T),
    normals: Float32Array.from(N),
    binormals: Float32Array.from(B),
    restRadius,
    morphNames: src.morphNames,
    poses,
    vertexS,
    vertexTheta,
    vertexR,
    residual,
    ends: {
      heart: [endDist(pts, 0, refs?.heart), endDist(pts, lastK, refs?.heart)],
      lobe: [endDist(pts, 0, refs?.lobe), endDist(pts, lastK, refs?.lobe)],
    },
  };
}

const g0 = (a: readonly string[], i: number): string => a[i] ?? '';

function cross(T: Float64Array, N: Float64Array, out: Float64Array, k: number): void {
  const o = k * 3;
  out[o] = g(T, o + 1) * g(N, o + 2) - g(T, o + 2) * g(N, o + 1);
  out[o + 1] = g(T, o + 2) * g(N, o) - g(T, o) * g(N, o + 2);
  out[o + 2] = g(T, o) * g(N, o + 1) - g(T, o + 1) * g(N, o);
}

/** Frame at arc s: lerped T and N, re-orthonormalised; B = T × N. Writes T, N, B into out[0..8]. */
function frameAt(T: Float64Array, N: Float64Array, s: number, K: number, out: Float64Array): void {
  const f = s * (K - 1);
  const k = Math.min(K - 2, Math.floor(f));
  const a = f - k;
  for (let c = 0; c < 3; c++) {
    out[c] = g(T, k * 3 + c) + a * (g(T, k * 3 + 3 + c) - g(T, k * 3 + c));
    out[3 + c] = g(N, k * 3 + c) + a * (g(N, k * 3 + 3 + c) - g(N, k * 3 + c));
  }
  const tl = Math.hypot(g(out, 0), g(out, 1), g(out, 2)) || 1;
  for (let c = 0; c < 3; c++) out[c] = g(out, c) / tl;
  const dot = g(out, 0) * g(out, 3) + g(out, 1) * g(out, 4) + g(out, 2) * g(out, 5);
  for (let c = 0; c < 3; c++) out[3 + c] = g(out, 3 + c) - dot * g(out, c);
  const nl = Math.hypot(g(out, 3), g(out, 4), g(out, 5)) || 1;
  for (let c = 0; c < 3; c++) out[3 + c] = g(out, 3 + c) / nl;
  out[6] = g(out, 1) * g(out, 5) - g(out, 2) * g(out, 4);
  out[7] = g(out, 2) * g(out, 3) - g(out, 0) * g(out, 5);
  out[8] = g(out, 0) * g(out, 4) - g(out, 1) * g(out, 3);
}

/**
 * T993 junction tie (load time): the leading points of `branch` that lie within `tol` (m) of a point of `parent`
 * (base pose, nearest) are tied to it: listed in branch.tie and snapped to the parent's point in the base and in every
 * pose the two share (by morph name). Stops at the first point that is not on the parent. Returns the pair count.
 */
export function tieToParent(
  branch: VeinCentreline,
  parent: VeinCentreline,
  tol: number = veinCentrelineConfig.tieTolerance,
): number {
  const pairs: number[] = [];
  for (let i = 0; i < branch.k; i++) {
    let best = Infinity;
    let at = -1;
    for (let j = 0; j < parent.k; j++) {
      const d = Math.hypot(
        gf(branch.points, i * 3) - gf(parent.points, j * 3),
        gf(branch.points, i * 3 + 1) - gf(parent.points, j * 3 + 1),
        gf(branch.points, i * 3 + 2) - gf(parent.points, j * 3 + 2),
      );
      if (d < best) {
        best = d;
        at = j;
      }
    }
    if (best > tol) break;
    pairs.push(i, at);
  }
  if (!pairs.length) return 0;
  const bn = branch.k * 3;
  const pn = parent.k * 3;
  for (let m = -1; m < branch.morphNames.length; m++) {
    const pm = m < 0 ? -1 : parent.morphNames.indexOf(g0(branch.morphNames, m));
    if (m >= 0 && pm < 0) continue;
    for (let q = 0; q < pairs.length; q += 2)
      for (let c = 0; c < 3; c++)
        branch.poses[(m + 1) * bn + ga(pairs, q) * 3 + c] = gf(
          parent.poses,
          (pm + 1) * pn + ga(pairs, q + 1) * 3 + c,
        );
  }
  for (let q = 0; q < pairs.length; q += 2)
    for (let c = 0; c < 3; c++)
      branch.points[ga(pairs, q) * 3 + c] = gf(parent.points, ga(pairs, q + 1) * 3 + c);
  branch.tie = { parent: parent.name, pairs: Int16Array.from(pairs) };
  return pairs.length / 2;
}

/** For each of c's morphs, its index in `channels` (e.g. morphs.ts CHANNELS), −1 if absent. Load time. */
export function channelMap(c: VeinCentreline, channels: readonly string[]): Int16Array {
  return Int16Array.from(c.morphNames, (m) => channels.indexOf(m));
}

/**
 * Soft targets under the current influences: out[k] = base[k] + Σ w_i (pose_i[k] − base[k]). Weights are indexed by
 * morph (or by `map[i]` into a channel-value array, see channelMap). Allocation-free; out holds ≥ K×3.
 */
export function blendCentreline(
  c: VeinCentreline,
  weights: ArrayLike<number>,
  out: Float32Array | Float64Array,
  map?: ArrayLike<number>,
): void {
  const n = c.k * 3;
  const poses = c.poses;
  for (let i = 0; i < n; i++) out[i] = poses[i] ?? 0;
  const M = c.morphNames.length;
  for (let j = 0; j < M; j++) {
    const idx = map ? (map[j] ?? -1) : j;
    const w = idx >= 0 ? (weights[idx] ?? 0) : 0;
    if (w === 0) continue;
    const off = (j + 1) * n;
    for (let i = 0; i < n; i++) out[i] = (out[i] ?? 0) + w * ((poses[off + i] ?? 0) - (poses[i] ?? 0));
  }
}

// ── Load-time registry over the three scene ──────────────────────────────────────────────────────────────────────

export interface CentrelineSpec {
  /** Shipped polyline object name (default `<vein>` + config.shippedSuffix). */
  object?: string;
  /** Structures the heart end lies against (e.g. the pulmonary vein tree, or the trunk for a branch). */
  heartSide?: readonly string[];
}

const registry = new Map<string, VeinCentreline>();
/** T922: fit settings of this session; points = the active quality tier's chainPoints (set before the load). T993 / Q22:
 *  only the fit path reads it; shipped centrelines keep their native points on every tier. */
let sessionCfg: VeinCentrelineConfig = veinCentrelineConfig;
export function setCentrelinePoints(points: number): void {
  sessionCfg = { ...veinCentrelineConfig, points };
}

export function getVeinCentreline(name: string): VeinCentreline | undefined {
  return registry.get(name);
}

/** Manifest veins with a centreline spec, in manifest order. */
export function centrelineVeins(): [string, CentrelineSpec][] {
  return Object.entries(ANATOMY.structures)
    .filter(([, s]) => s.centreline)
    .map(([n, s]) => [n, s.centreline as CentrelineSpec]);
}

const MM = 1e-3; // radius_mm extras → m

/** A three Mesh/Line as a TubeSource (morph order from its geometry; names from morphTargetDictionary). LINES: the
 *  index pairs give the point order, node extras radius_mm the per-point radius. */
export function tubeFromObject(o: Object3D): TubeSource | null {
  const geo = (o as Mesh).geometry as BufferGeometry | undefined;
  const pos = geo?.getAttribute('position') as BufferAttribute | undefined;
  if (!geo || !pos) return null;
  const normal = geo.getAttribute('normal') as BufferAttribute | undefined;
  const morphs = (geo.morphAttributes.position ?? []) as BufferAttribute[];
  const dict = (o as Mesh).morphTargetDictionary ?? {};
  const names = morphs.map((_, i) => Object.keys(dict).find((k) => dict[k] === i) ?? `morph${i}`);
  o.updateWorldMatrix(true, false);
  const line = (o as { isLineSegments?: boolean }).isLineSegments === true;
  const rmm = o.userData[veinCentrelineConfig.radiusExtra] as unknown;
  return {
    position: pos,
    normal,
    morphs,
    morphNames: names,
    relative: geo.morphTargetsRelative,
    matrix: o.matrixWorld.elements,
    ...(line && geo.index ? { index: geo.index.array } : {}),
    ...(line && Array.isArray(rmm) ? { radius: rmm.map((r) => Number(r) * MM) } : {}),
  };
}

/** Load time: fit (or read) every manifest vein centreline in `root` into the registry. Returns the fitted list. */
export function buildVeinCentrelines(root: Object3D): VeinCentreline[] {
  registry.clear();
  const cache = new Map<string, Float64Array | null>();
  const pointsOf = (n: string): Float64Array | null => {
    if (!cache.has(n)) {
      const o = root.getObjectByName(n);
      const t = o ? tubeFromObject(o) : null;
      cache.set(n, t ? worldPoints(t) : null);
    }
    return cache.get(n) ?? null;
  };
  const list: VeinCentreline[] = [];
  for (const [name, spec] of centrelineVeins()) {
    const obj = root.getObjectByName(name);
    const src = obj ? tubeFromObject(obj) : null;
    if (!src) {
      console.warn(`[veins] ${name}: mesh missing; no centreline`);
      continue;
    }
    const shippedObj = root.getObjectByName(spec.object ?? name + veinCentrelineConfig.shippedSuffix);
    const shipped = shippedObj ? tubeFromObject(shippedObj) : null;
    if (shippedObj) shippedObj.visible = false;
    const lobe = ANATOMY.structures[name]?.lobe;
    const lobeNames = Object.entries(ANATOMY.structures)
      .filter(([, s]) => s.group === 'lungs' && lobe !== undefined && s.lobe === lobe)
      .map(([n]) => n);
    const refs: EndRefs = {
      heart: (spec.heartSide ?? []).map(pointsOf).filter((p): p is Float64Array => p !== null),
      lobe: lobeNames.map(pointsOf).filter((p): p is Float64Array => p !== null),
    };
    const c = buildCentreline(name, src, refs, shipped, sessionCfg);
    const parent = registry.get(spec.heartSide?.[0] ?? '');
    if (parent && c.source === 'shipped' && parent.source === 'shipped') tieToParent(c, parent);
    registry.set(name, c);
    list.push(c);
  }
  return list;
}
