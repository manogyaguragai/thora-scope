// Slice 1 (T1102): a tube render mesh (bo_veins_right / bo_bronchus_rml / bo_artery_rml) skinned to its rods.
// Load time: per rod point a frame (tangent T, normal N) parallel-transported along the rod; each vertex is bound to
// its nearest rod segment (by surface distance |p − c| − r), at parameter s, with its offset and normal stored in the
// frame interpolated at s. Per frame (allocation-free): rebuild the frames from the rod points (root N rotated with
// the root tangent, then minimal-rotation transport point to point) and write positions + rotated rest normals.
// Vertices bound to a fully kinematic rod (spv) are left at rest (they move with pulsation only, T1104).
// T1124 join blend: a vertex whose nearest segment on a joined rod (parent / branch / sibling) is within `blendM` of
// its own (g = how much farther, surface distance at rest) gets an extra binding there (≤ 2), raw weight 1 − g/blendM
// (own rod 1), normalised: equal weights on a seam from either side (continuous), none at blendM. Every binding
// reproduces the rest vertex exactly.
import type { RodBody } from './rods';

/** Extra (join blend) bindings per vertex: a branch root meets its parent and a sibling. */
const EXTRA = 2;

export class RodSkin {
  readonly vertexCount: number;
  /** Bound segment per vertex (local point index of its first end; −1 = frozen) and parameter s ∈ [0, 1]. */
  readonly seg: Int32Array;
  readonly s: Float64Array;
  /** Rest offset and rest normal per vertex in the (T, N, B) frame at s. */
  private readonly off: Float64Array;
  private readonly nrm: Float64Array;
  /** Local points: world particle per point, per-rod spans [start, start + n). */
  private readonly pts: Int32Array;
  private readonly spanStart: Int32Array;
  private readonly spanN: Int32Array;
  /** Rest root tangent / normal per span; current T and N per local point. */
  private readonly rootT0: Float64Array;
  private readonly rootN0: Float64Array;
  private readonly T: Float64Array;
  private readonly N: Float64Array;
  /** Join blend: primary weight per vertex; EXTRA extra bindings per vertex (segment, s, offset, normal, weight). */
  readonly w0: Float64Array;
  readonly seg2: Int32Array;
  readonly s2: Float64Array;
  readonly w2: Float64Array;
  private readonly off2: Float64Array;
  private readonly nrm2: Float64Array;
  private readonly frame2: Float64Array;

  /** rods: rod indices (into body.names) this mesh is skinned to; frozen: of those, the ones left at rest. */
  constructor(
    body: RodBody,
    rods: readonly number[],
    frozen: readonly number[],
    restPos: Float64Array,
    verts: ArrayLike<number>,
    normals: ArrayLike<number>,
    radius: (rod: number, i: number) => number,
    joined: (ra: number, rb: number) => boolean = () => false,
    blendM = 0,
  ) {
    let P = 0;
    for (const r of rods) P += body.count[r] ?? 0;
    this.pts = new Int32Array(P);
    this.spanStart = new Int32Array(rods.length);
    this.spanN = new Int32Array(rods.length);
    const rad = new Float64Array(P);
    const isFrozen = new Uint8Array(P);
    const spanOf = new Int32Array(P);
    let k = 0;
    rods.forEach((r, j) => {
      this.spanStart[j] = k;
      this.spanN[j] = body.count[r] ?? 0;
      for (let i = 0; i < (body.count[r] ?? 0); i++, k++) {
        spanOf[k] = j;
        this.pts[k] = body.pidx[(body.off[r] ?? 0) + i] ?? 0;
        rad[k] = radius(r, i);
        isFrozen[k] = frozen.includes(r) ? 1 : 0;
      }
    });
    this.T = new Float64Array(P * 3);
    this.N = new Float64Array(P * 3);
    this.rootT0 = new Float64Array(rods.length * 3);
    this.rootN0 = new Float64Array(rods.length * 3);
    // Rest frames: tangents, then a seed normal ⟂ T at each root, transported.
    this.tangents(restPos);
    for (let j = 0; j < rods.length; j++) {
      const q = (this.spanStart[j] ?? 0) * 3;
      const tx = this.T[q] ?? 0;
      const ty = this.T[q + 1] ?? 0;
      const tz = this.T[q + 2] ?? 0;
      const ax = Math.abs(tx) < 0.9 ? 1 : 0; // seed axis least aligned with T
      const ay = ax ? 0 : 1;
      // N = normalise(a − (a·T) T)
      const d = ax * tx + ay * ty;
      const nx = ax - d * tx;
      const ny = ay - d * ty;
      const nz = -d * tz;
      const l = Math.hypot(nx, ny, nz) || 1;
      this.rootT0.set([tx, ty, tz], j * 3);
      this.rootN0.set([nx / l, ny / l, nz / l], j * 3);
    }
    this.transport();

    /** Nearest segment (surface distance |p − c| − r) over the spans, or on span `only` (≥ 0). */
    const nearest = (px: number, py: number, pz: number, only: number): [number, number, number] => {
      let best = Infinity;
      let bi = -1;
      let bs = 0;
      for (let j = 0; j < rods.length; j++) {
        if (only >= 0 && j !== only) continue;
        const s0 = this.spanStart[j] ?? 0;
        for (let i = s0; i < s0 + (this.spanN[j] ?? 0) - 1; i++) {
          const a = (this.pts[i] ?? 0) * 3;
          const b = (this.pts[i + 1] ?? 0) * 3;
          const ex = (restPos[b] ?? 0) - (restPos[a] ?? 0);
          const ey = (restPos[b + 1] ?? 0) - (restPos[a + 1] ?? 0);
          const ez = (restPos[b + 2] ?? 0) - (restPos[a + 2] ?? 0);
          const e2 = ex * ex + ey * ey + ez * ez || 1;
          const rx = px - (restPos[a] ?? 0);
          const ry = py - (restPos[a + 1] ?? 0);
          const rz = pz - (restPos[a + 2] ?? 0);
          const s = Math.min(1, Math.max(0, (rx * ex + ry * ey + rz * ez) / e2));
          const d =
            Math.hypot(rx - s * ex, ry - s * ey, rz - s * ez) -
            ((rad[i] ?? 0) * (1 - s) + (rad[i + 1] ?? 0) * s);
          if (d < best) [best, bi, bs] = [d, i, s];
        }
      }
      return [best, bi, bs];
    };
    /** Rest offset + normal of vertex v in the frame `f` (centre, T, N, B) into o / nr. */
    const bind = (v: number, f: Float64Array, o: Float64Array, nr: Float64Array, slot: number): void => {
      const rx = (verts[v * 3] ?? 0) - (f[0] ?? 0);
      const ry = (verts[v * 3 + 1] ?? 0) - (f[1] ?? 0);
      const rz = (verts[v * 3 + 2] ?? 0) - (f[2] ?? 0);
      const nx = normals[v * 3] ?? 0;
      const ny = normals[v * 3 + 1] ?? 0;
      const nz = normals[v * 3 + 2] ?? 0;
      for (let c = 0; c < 3; c++) {
        const q = 3 + c * 3;
        o[slot * 3 + c] = rx * (f[q] ?? 0) + ry * (f[q + 1] ?? 0) + rz * (f[q + 2] ?? 0);
        nr[slot * 3 + c] = nx * (f[q] ?? 0) + ny * (f[q + 1] ?? 0) + nz * (f[q + 2] ?? 0);
      }
    };

    const V = verts.length / 3;
    this.vertexCount = V;
    this.w0 = new Float64Array(V).fill(1);
    this.seg2 = new Int32Array(V * EXTRA).fill(-1);
    this.s2 = new Float64Array(V * EXTRA);
    this.w2 = new Float64Array(V * EXTRA);
    this.off2 = new Float64Array(V * EXTRA * 3);
    this.nrm2 = new Float64Array(V * EXTRA * 3);
    this.frame2 = new Float64Array(12);
    this.seg = new Int32Array(V);
    this.s = new Float64Array(V);
    this.off = new Float64Array(V * 3);
    this.nrm = new Float64Array(V * 3);
    const f = new Float64Array(12); // c, t, n, b
    for (let v = 0; v < V; v++) {
      const px = verts[v * 3] ?? 0;
      const py = verts[v * 3 + 1] ?? 0;
      const pz = verts[v * 3 + 2] ?? 0;
      const [best, bi, bs] = nearest(px, py, pz, -1);
      this.seg[v] = isFrozen[bi] ? -1 : bi;
      this.s[v] = bs;
      this.frameAt(restPos, bi, this.s, v, f);
      bind(v, f, this.off, this.nrm, v);
      if (blendM <= 0 || isFrozen[bi]) continue;
      const own = spanOf[bi] ?? 0;
      const cand: [number, number, number][] = []; // raw weight, segment, s
      for (let j = 0; j < rods.length; j++) {
        if (j === own || !joined(rods[j] ?? -1, rods[own] ?? -1)) continue;
        const [d, i, t] = nearest(px, py, pz, j);
        const r = 1 - (d - best) / blendM;
        if (i >= 0 && r > 0) cand.push([r, i, t]);
      }
      cand.sort((x, y) => y[0] - x[0]);
      let sum = 1;
      for (let e = 0; e < Math.min(EXTRA, cand.length); e++) sum += cand[e]?.[0] ?? 0;
      this.w0[v] = 1 / sum;
      for (let e = 0; e < Math.min(EXTRA, cand.length); e++) {
        const [r, i, t] = cand[e] ?? [0, 0, 0];
        const q = v * EXTRA + e;
        this.seg2[q] = i;
        this.s2[q] = t;
        this.w2[q] = r / sum;
        this.frameAt(restPos, i, this.s2, q, f);
        bind(v, f, this.off2, this.nrm2, q);
      }
    }
    this.frame = f;
  }

  private readonly frame: Float64Array;

  /** Per-point unit tangents (central difference; one-sided at the ends). */
  private tangents(pos: Float64Array): void {
    const T = this.T;
    for (let j = 0; j < this.spanStart.length; j++) {
      const s0 = this.spanStart[j] ?? 0;
      const n = this.spanN[j] ?? 0;
      for (let i = s0; i < s0 + n; i++) {
        const a = (this.pts[Math.max(s0, i - 1)] ?? 0) * 3;
        const b = (this.pts[Math.min(s0 + n - 1, i + 1)] ?? 0) * 3;
        const x = (pos[b] ?? 0) - (pos[a] ?? 0);
        const y = (pos[b + 1] ?? 0) - (pos[a + 1] ?? 0);
        const z = (pos[b + 2] ?? 0) - (pos[a + 2] ?? 0);
        const l = Math.sqrt(x * x + y * y + z * z) || 1;
        T[i * 3] = x / l;
        T[i * 3 + 1] = y / l;
        T[i * 3 + 2] = z / l;
      }
    }
  }

  /** Root N = rest root N rotated by the minimal rotation rest T → current T; then point-to-point transport. */
  private transport(): void {
    const T = this.T;
    const N = this.N;
    for (let j = 0; j < this.spanStart.length; j++) {
      const s0 = this.spanStart[j] ?? 0;
      const n = this.spanN[j] ?? 0;
      rotMin(this.rootT0, j * 3, T, s0 * 3, this.rootN0, j * 3, N, s0 * 3);
      for (let i = s0 + 1; i < s0 + n; i++) rotMin(T, (i - 1) * 3, T, i * 3, N, (i - 1) * 3, N, i * 3);
    }
  }

  /** Centre, T, N, B at (point i, s = sv[si]) into f[0..12): lerp of the point frames, re-orthonormalised. The
   *  parameter is passed as array + index: a double argument to a non-inlined call is boxed (per-vertex garbage). */
  private frameAt(pos: Float64Array, i: number, sv: Float64Array, si: number, f: Float64Array): void {
    const s = sv[si] ?? 0;
    const a = (this.pts[i] ?? 0) * 3;
    const b = (this.pts[i + 1] ?? 0) * 3;
    const T = this.T;
    const N = this.N;
    const q = i * 3;
    const u = 1 - s;
    f[0] = (pos[a] ?? 0) * u + (pos[b] ?? 0) * s;
    f[1] = (pos[a + 1] ?? 0) * u + (pos[b + 1] ?? 0) * s;
    f[2] = (pos[a + 2] ?? 0) * u + (pos[b + 2] ?? 0) * s;
    let tx = (T[q] ?? 0) * u + (T[q + 3] ?? 0) * s;
    let ty = (T[q + 1] ?? 0) * u + (T[q + 4] ?? 0) * s;
    let tz = (T[q + 2] ?? 0) * u + (T[q + 5] ?? 0) * s;
    const lt = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
    tx /= lt;
    ty /= lt;
    tz /= lt;
    let nx = (N[q] ?? 0) * u + (N[q + 3] ?? 0) * s;
    let ny = (N[q + 1] ?? 0) * u + (N[q + 4] ?? 0) * s;
    let nz = (N[q + 2] ?? 0) * u + (N[q + 5] ?? 0) * s;
    const d = nx * tx + ny * ty + nz * tz;
    nx -= d * tx;
    ny -= d * ty;
    nz -= d * tz;
    const ln = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= ln;
    ny /= ln;
    nz /= ln;
    f[3] = tx;
    f[4] = ty;
    f[5] = tz;
    f[6] = nx;
    f[7] = ny;
    f[8] = nz;
    f[9] = ty * nz - tz * ny;
    f[10] = tz * nx - tx * nz;
    f[11] = tx * ny - ty * nx;
  }

  /** Per frame: skinned positions + normals (3 per vertex) from the world positions; frozen vertices untouched. */
  update(pos: Float64Array, outPos: Float32Array, outNrm: Float32Array): void {
    this.tangents(pos);
    this.transport();
    const f = this.frame;
    const f2 = this.frame2;
    const off = this.off;
    const nrm = this.nrm;
    for (let v = 0; v < this.vertexCount; v++) {
      const i = this.seg[v] ?? -1;
      if (i < 0) continue;
      this.frameAt(pos, i, this.s, v, f);
      const o = v * 3;
      skinInto(f, off, nrm, o, o, outPos, outNrm, this.w0, v, 0);
      if ((this.w2[v * EXTRA] ?? 0) <= 0) continue;
      for (let e = 0; e < EXTRA; e++) {
        const q = v * EXTRA + e;
        if ((this.w2[q] ?? 0) <= 0) break;
        this.frameAt(pos, this.seg2[q] ?? 0, this.s2, q, f2);
        skinInto(f2, this.off2, this.nrm2, q * 3, o, outPos, outNrm, this.w2, q, 1);
      }
      const nx = outNrm[o] ?? 0;
      const ny = outNrm[o + 1] ?? 0;
      const nz = outNrm[o + 2] ?? 0;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      outNrm[o] = (outNrm[o] ?? 0) / l;
      outNrm[o + 1] = (outNrm[o + 1] ?? 0) / l;
      outNrm[o + 2] = (outNrm[o + 2] ?? 0) / l;
    }
  }
}

/** out[o..o+3) = (add ? out : 0) + w · (frame centre + binding offset; rotated binding normal); binding at off[src].
 *  w = wv[wi] and add as a small int: a double argument to a non-inlined call is boxed (per-vertex garbage). */
function skinInto(
  f: Float64Array,
  off: Float64Array,
  nrm: Float64Array,
  src: number,
  o: number,
  outPos: Float32Array,
  outNrm: Float32Array,
  wv: Float64Array,
  wi: number,
  add: number,
): void {
  const w = wv[wi] ?? 0;
  const a = off[src] ?? 0;
  const b = off[src + 1] ?? 0;
  const c = off[src + 2] ?? 0;
  const na = nrm[src] ?? 0;
  const nb = nrm[src + 1] ?? 0;
  const nc = nrm[src + 2] ?? 0;
  for (let k = 0; k < 3; k++) {
    const t = f[3 + k] ?? 0;
    const n = f[6 + k] ?? 0;
    const bb = f[9 + k] ?? 0;
    const p = ((f[k] ?? 0) + a * t + b * n + c * bb) * w;
    const m = (na * t + nb * n + nc * bb) * w;
    outPos[o + k] = add ? (outPos[o + k] ?? 0) + p : p;
    outNrm[o + k] = add ? (outNrm[o + k] ?? 0) + m : m;
  }
}

/** out = v rotated by the minimal rotation taking unit a to unit b (Rodrigues with c = a × b, cos = a·b). */
function rotMin(
  A: Float64Array,
  ao: number,
  B: Float64Array,
  bo: number,
  Vv: Float64Array,
  vo: number,
  O: Float64Array,
  oo: number,
): void {
  const ax = A[ao] ?? 0;
  const ay = A[ao + 1] ?? 0;
  const az = A[ao + 2] ?? 0;
  const bx = B[bo] ?? 0;
  const by = B[bo + 1] ?? 0;
  const bz = B[bo + 2] ?? 0;
  const vx = Vv[vo] ?? 0;
  const vy = Vv[vo + 1] ?? 0;
  const vz = Vv[vo + 2] ?? 0;
  const cs = ax * bx + ay * by + az * bz;
  const cx = ay * bz - az * by;
  const cy = az * bx - ax * bz;
  const cz = ax * by - ay * bx;
  const k = cs > -0.999999 ? 1 / (1 + cs) : 0;
  const cv = cx * vx + cy * vy + cz * vz;
  // v' = v cos + c × v + c (c·v) / (1 + cos)
  let x = vx * cs + (cy * vz - cz * vy) + cx * cv * k;
  let y = vy * cs + (cz * vx - cx * vz) + cy * cv * k;
  let z = vz * cs + (cx * vy - cy * vx) + cz * cv * k;
  // Keep ⟂ b and unit (drift).
  const d = x * bx + y * by + z * bz;
  x -= d * bx;
  y -= d * by;
  z -= d * bz;
  const l = Math.sqrt(x * x + y * y + z * z) || 1;
  O[oo] = x / l;
  O[oo + 1] = y / l;
  O[oo + 2] = z / l;
}
