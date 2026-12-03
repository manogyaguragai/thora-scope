// Slice 1 (T1101): bo_lobe_RML render vertices skinned to the lobe tets. Load time: each vertex is bound to the tet
// containing it (barycentric), or, outside all tets, to the nearby tet it is least outside of (extrapolated weights).
// Per frame (allocation-free): positions = Σ w_i x_i; normals = rest normal × cof(F) of the bound tet (F = Ds Dm⁻¹,
// the deformation gradient), i.e. rest normals rotated / sheared with the tissue, renormalised.

export class LobeSkin {
  readonly vertexCount: number;
  /** Bound tet per vertex (index into the tet list) and 4 barycentric weights (may be < 0 outside). */
  readonly tet: Int32Array;
  readonly weight: Float64Array;
  /** Vertices that fell outside every tet (extrapolated). */
  readonly outside: number;
  /** Tets used by at least one vertex (compact list) and their rest Dm⁻¹ (9 each), F scratch (9 each). */
  private readonly used: Int32Array;
  private readonly usedOf: Int32Array;
  private readonly dmInv: Float64Array;
  private readonly cof: Float64Array;
  private readonly restNormal: Float32Array;

  /**
   * tets: world particle indices (4 per tet), positive orientation. restPos: world positions at rest (particle-indexed).
   * verts / normals: the render mesh's rest positions and normals (3 per vertex).
   */
  constructor(
    tets: Int32Array,
    restPos: Float64Array,
    verts: ArrayLike<number>,
    normals: ArrayLike<number>,
    cellSize: number,
  ) {
    const T = tets.length / 4;
    const V = verts.length / 3;
    this.vertexCount = V;
    this.restNormal = Float32Array.from(normals);
    const allInv = new Float64Array(T * 9);
    for (let t = 0; t < T; t++) invert(dm(tets, restPos, t, new Float64Array(9)), allInv, t * 9);

    // Uniform grid of tet AABBs (CSR).
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let q = 0; q < tets.length; q++)
      for (let k = 0; k < 3; k++) {
        const x = restPos[(tets[q] ?? 0) * 3 + k] ?? 0;
        lo[k] = Math.min(lo[k] ?? 0, x);
        hi[k] = Math.max(hi[k] ?? 0, x);
      }
    const dim = [0, 1, 2].map((k) => Math.max(1, Math.ceil(((hi[k] ?? 0) - (lo[k] ?? 0)) / cellSize) + 1));
    const [nx, ny, nz] = dim as [number, number, number];
    const cellOf = (x: number, k: number): number =>
      Math.min((dim[k] ?? 1) - 1, Math.max(0, Math.floor((x - (lo[k] ?? 0)) / cellSize)));
    const buckets: number[][] = Array.from({ length: nx * ny * nz }, () => []);
    for (let t = 0; t < T; t++) {
      const a = [Infinity, Infinity, Infinity];
      const b = [-Infinity, -Infinity, -Infinity];
      for (let j = 0; j < 4; j++)
        for (let k = 0; k < 3; k++) {
          const x = restPos[(tets[t * 4 + j] ?? 0) * 3 + k] ?? 0;
          a[k] = Math.min(a[k] ?? 0, x);
          b[k] = Math.max(b[k] ?? 0, x);
        }
      for (let x = cellOf(a[0] ?? 0, 0); x <= cellOf(b[0] ?? 0, 0); x++)
        for (let y = cellOf(a[1] ?? 0, 1); y <= cellOf(b[1] ?? 0, 1); y++)
          for (let z = cellOf(a[2] ?? 0, 2); z <= cellOf(b[2] ?? 0, 2); z++)
            buckets[(x * ny + y) * nz + z]?.push(t);
    }

    this.tet = new Int32Array(V);
    this.weight = new Float64Array(V * 4);
    const bary = new Float64Array(4);
    let outside = 0;
    for (let v = 0; v < V; v++) {
      const px = verts[v * 3] ?? 0;
      const py = verts[v * 3 + 1] ?? 0;
      const pz = verts[v * 3 + 2] ?? 0;
      const cx = cellOf(px, 0);
      const cy = cellOf(py, 1);
      const cz = cellOf(pz, 2);
      let best = -1;
      let bestOut = Infinity;
      // Ring 0 = own cell; widen until something is found (a containing tet ends the search).
      for (let r = 0; r <= Math.max(nx, ny, nz) && bestOut > 0 && (best < 0 || r <= 1); r++)
        for (let x = cx - r; x <= cx + r; x++)
          for (let y = cy - r; y <= cy + r; y++)
            for (let z = cz - r; z <= cz + r; z++) {
              if (Math.max(Math.abs(x - cx), Math.abs(y - cy), Math.abs(z - cz)) !== r) continue;
              if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue;
              for (const t of buckets[(x * ny + y) * nz + z] ?? []) {
                baryOf(tets, restPos, allInv, t, px, py, pz, bary);
                let out = 0;
                for (let j = 0; j < 4; j++) out -= Math.min(0, bary[j] ?? 0);
                if (out < bestOut) {
                  bestOut = out;
                  best = t;
                  if (out === 0) break;
                }
              }
            }
      if (best < 0) throw new Error(`[slice1] skin: vertex ${v} has no tet`);
      if (bestOut > 0) outside++;
      this.tet[v] = best;
      baryOf(tets, restPos, allInv, best, px, py, pz, bary);
      this.weight.set(bary, v * 4);
    }
    this.outside = outside;

    const usedOf = new Int32Array(T).fill(-1);
    const used: number[] = [];
    for (let v = 0; v < V; v++) {
      const t = this.tet[v] ?? 0;
      if ((usedOf[t] ?? -1) < 0) {
        usedOf[t] = used.length;
        used.push(t);
      }
    }
    this.used = Int32Array.from(used);
    this.usedOf = usedOf;
    this.dmInv = new Float64Array(used.length * 9);
    used.forEach((t, u) => this.dmInv.set(allInv.subarray(t * 9, t * 9 + 9), u * 9));
    this.cof = new Float64Array(used.length * 9);
    this.tets = tets;
  }

  private readonly tets: Int32Array;

  /** Per frame: write skinned positions + normals (3 per vertex) from the world positions. */
  update(pos: Float64Array, outPos: Float32Array | Float64Array, outNrm: Float32Array | Float64Array): void {
    const tets = this.tets;
    const cof = this.cof;
    const inv = this.dmInv;
    for (let u = 0; u < this.used.length; u++) {
      const q = (this.used[u] ?? 0) * 4;
      const o0 = (tets[q] ?? 0) * 3;
      const o1 = (tets[q + 1] ?? 0) * 3;
      const o2 = (tets[q + 2] ?? 0) * 3;
      const o3 = (tets[q + 3] ?? 0) * 3;
      // Ds columns d1, d2, d3; F = Ds · Dm⁻¹ (row-major, F[r*3 + c]).
      const x0 = pos[o0] ?? 0;
      const y0 = pos[o0 + 1] ?? 0;
      const z0 = pos[o0 + 2] ?? 0;
      const d1x = (pos[o1] ?? 0) - x0;
      const d1y = (pos[o1 + 1] ?? 0) - y0;
      const d1z = (pos[o1 + 2] ?? 0) - z0;
      const d2x = (pos[o2] ?? 0) - x0;
      const d2y = (pos[o2 + 1] ?? 0) - y0;
      const d2z = (pos[o2 + 2] ?? 0) - z0;
      const d3x = (pos[o3] ?? 0) - x0;
      const d3y = (pos[o3 + 1] ?? 0) - y0;
      const d3z = (pos[o3 + 2] ?? 0) - z0;
      const m = u * 9;
      const m0 = inv[m] ?? 0,
        m1 = inv[m + 1] ?? 0,
        m2 = inv[m + 2] ?? 0;
      const m3 = inv[m + 3] ?? 0,
        m4 = inv[m + 4] ?? 0,
        m5 = inv[m + 5] ?? 0;
      const m6 = inv[m + 6] ?? 0,
        m7 = inv[m + 7] ?? 0,
        m8 = inv[m + 8] ?? 0;
      // Columns of F: f_c = d1·Dm⁻¹[0][c] + d2·Dm⁻¹[1][c] + d3·Dm⁻¹[2][c].
      const f0x = d1x * m0 + d2x * m3 + d3x * m6;
      const f0y = d1y * m0 + d2y * m3 + d3y * m6;
      const f0z = d1z * m0 + d2z * m3 + d3z * m6;
      const f1x = d1x * m1 + d2x * m4 + d3x * m7;
      const f1y = d1y * m1 + d2y * m4 + d3y * m7;
      const f1z = d1z * m1 + d2z * m4 + d3z * m7;
      const f2x = d1x * m2 + d2x * m5 + d3x * m8;
      const f2y = d1y * m2 + d2y * m5 + d3y * m8;
      const f2z = d1z * m2 + d2z * m5 + d3z * m8;
      // cof(F) columns: f1×f2, f2×f0, f0×f1 (= det F · F⁻ᵀ).
      cof[m] = f1y * f2z - f1z * f2y;
      cof[m + 1] = f1z * f2x - f1x * f2z;
      cof[m + 2] = f1x * f2y - f1y * f2x;
      cof[m + 3] = f2y * f0z - f2z * f0y;
      cof[m + 4] = f2z * f0x - f2x * f0z;
      cof[m + 5] = f2x * f0y - f2y * f0x;
      cof[m + 6] = f0y * f1z - f0z * f1y;
      cof[m + 7] = f0z * f1x - f0x * f1z;
      cof[m + 8] = f0x * f1y - f0y * f1x;
    }
    const w = this.weight;
    const n0 = this.restNormal;
    for (let v = 0; v < this.vertexCount; v++) {
      const t = this.tet[v] ?? 0;
      const q = t * 4;
      const o = v * 3;
      const w0 = w[v * 4] ?? 0,
        w1 = w[v * 4 + 1] ?? 0,
        w2 = w[v * 4 + 2] ?? 0,
        w3 = w[v * 4 + 3] ?? 0;
      const a = (tets[q] ?? 0) * 3;
      const b = (tets[q + 1] ?? 0) * 3;
      const c = (tets[q + 2] ?? 0) * 3;
      const d = (tets[q + 3] ?? 0) * 3;
      for (let k = 0; k < 3; k++)
        outPos[o + k] =
          w0 * (pos[a + k] ?? 0) + w1 * (pos[b + k] ?? 0) + w2 * (pos[c + k] ?? 0) + w3 * (pos[d + k] ?? 0);
      const m = (this.usedOf[t] ?? 0) * 9;
      const nx = n0[o] ?? 0;
      const ny = n0[o + 1] ?? 0;
      const nz = n0[o + 2] ?? 0;
      // cof stored column-major per column triple: column j = cof[m + 3j .. m + 3j + 2]; n' = Σ_j column_j · n_j.
      const rx = (cof[m] ?? 0) * nx + (cof[m + 3] ?? 0) * ny + (cof[m + 6] ?? 0) * nz;
      const ry = (cof[m + 1] ?? 0) * nx + (cof[m + 4] ?? 0) * ny + (cof[m + 7] ?? 0) * nz;
      const rz = (cof[m + 2] ?? 0) * nx + (cof[m + 5] ?? 0) * ny + (cof[m + 8] ?? 0) * nz;
      const l = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;
      outNrm[o] = rx / l;
      outNrm[o + 1] = ry / l;
      outNrm[o + 2] = rz / l;
    }
  }
}

/** Dm (row-major, columns = rest edges x1−x0, x2−x0, x3−x0) into out. */
function dm(tets: Int32Array, p: Float64Array, t: number, out: Float64Array): Float64Array {
  const o0 = (tets[t * 4] ?? 0) * 3;
  for (let c = 0; c < 3; c++) {
    const oc = (tets[t * 4 + 1 + c] ?? 0) * 3;
    for (let r = 0; r < 3; r++) out[r * 3 + c] = (p[oc + r] ?? 0) - (p[o0 + r] ?? 0);
  }
  return out;
}

/** 3×3 row-major inverse of a into out at offset. */
function invert(a: Float64Array, out: Float64Array, off: number): void {
  const g = (i: number): number => a[i] ?? 0;
  const a0 = g(0);
  const a1 = g(1);
  const a2 = g(2);
  const a3 = g(3);
  const a4 = g(4);
  const a5 = g(5);
  const a6 = g(6);
  const a7 = g(7);
  const a8 = g(8);
  const c0 = a4 * a8 - a5 * a7;
  const c1 = a5 * a6 - a3 * a8;
  const c2 = a3 * a7 - a4 * a6;
  const det = a0 * c0 + a1 * c1 + a2 * c2;
  const id = det !== 0 ? 1 / det : 0;
  out.set(
    [
      c0 * id,
      (a2 * a7 - a1 * a8) * id,
      (a1 * a5 - a2 * a4) * id,
      c1 * id,
      (a0 * a8 - a2 * a6) * id,
      (a2 * a3 - a0 * a5) * id,
      c2 * id,
      (a1 * a6 - a0 * a7) * id,
      (a0 * a4 - a1 * a3) * id,
    ],
    off,
  );
}

/** Barycentric weights of (px, py, pz) in tet t (extrapolated outside): λ = Dm⁻¹ (p − x0), w0 = 1 − Σλ. */
function baryOf(
  tets: Int32Array,
  p: Float64Array,
  inv: Float64Array,
  t: number,
  px: number,
  py: number,
  pz: number,
  out: Float64Array,
): void {
  const o0 = (tets[t * 4] ?? 0) * 3;
  const rx = px - (p[o0] ?? 0);
  const ry = py - (p[o0 + 1] ?? 0);
  const rz = pz - (p[o0 + 2] ?? 0);
  const m = t * 9;
  const l1 = (inv[m] ?? 0) * rx + (inv[m + 1] ?? 0) * ry + (inv[m + 2] ?? 0) * rz;
  const l2 = (inv[m + 3] ?? 0) * rx + (inv[m + 4] ?? 0) * ry + (inv[m + 5] ?? 0) * rz;
  const l3 = (inv[m + 6] ?? 0) * rx + (inv[m + 7] ?? 0) * ry + (inv[m + 8] ?? 0) * rz;
  out[0] = 1 - l1 - l2 - l3;
  out[1] = l1;
  out[2] = l2;
  out[3] = l3;
}
