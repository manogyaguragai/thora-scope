// Slice 1 (T1103): bo_pleura render vertices (18,970) skinned to the coarse `pleura` sim sheet. Load time: each vertex
// is bound to its nearest sim triangle (uniform grid of triangle AABBs), as plane-projected barycentrics + a normal
// offset, and its rest normal is stored in that triangle's rest frame (t1 = edge ab, n, t2 = n × t1). Per frame
// (allocation-free): triangle frames from the world positions, then positions = Σ w x + d n̂ and normals = the stored
// frame coordinates in the current frame.
import { bindToTri, closestOnTri } from './cloth';

export class PleuraSkin {
  readonly vertexCount: number;
  /** Bound sim triangle per vertex; [w0, w1, w2, d] per vertex; rest normal in the triangle frame (3 per vertex). */
  readonly tri: Int32Array;
  readonly weight: Float64Array;
  /** Max distance (m) of a vertex to its bound triangle at load (contract: 5.2 mm). */
  readonly maxBindDist: number;
  /** T1110: render vertices bound clamped (beyond the sheet edge by more than clampBeyondM). */
  clamped = 0;
  private readonly local: Float64Array;
  /** Per triangle current frame: t1, t2, n (9 each). */
  private readonly frame: Float64Array;

  /** tris: world particle indices (3 per tri); restPos: world positions at rest; verts / normals: render mesh. */
  constructor(
    private readonly tris: Int32Array,
    restPos: Float64Array,
    verts: ArrayLike<number>,
    normals: ArrayLike<number>,
    cellSize: number,
    clampBeyondM = Infinity,
  ) {
    const T = tris.length / 3;
    const V = verts.length / 3;
    this.vertexCount = V;
    const P = (t: number, j: number): number[] => {
      const o = (tris[t * 3 + j] ?? 0) * 3;
      return [restPos[o] ?? 0, restPos[o + 1] ?? 0, restPos[o + 2] ?? 0];
    };
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let t = 0; t < T; t++)
      for (let j = 0; j < 3; j++)
        P(t, j).forEach((x, k) => {
          lo[k] = Math.min(lo[k] ?? 0, x);
          hi[k] = Math.max(hi[k] ?? 0, x);
        });
    const dim = [0, 1, 2].map((k) => Math.max(1, Math.ceil(((hi[k] ?? 0) - (lo[k] ?? 0)) / cellSize) + 1));
    const [nx, ny, nz] = dim as [number, number, number];
    const cellOf = (x: number, k: number): number =>
      Math.min((dim[k] ?? 1) - 1, Math.max(0, Math.floor((x - (lo[k] ?? 0)) / cellSize)));
    const buckets: number[][] = Array.from({ length: nx * ny * nz }, () => []);
    for (let t = 0; t < T; t++) {
      const ps = [P(t, 0), P(t, 1), P(t, 2)];
      const c0 = [0, 1, 2].map((k) => cellOf(Math.min(...ps.map((p) => p[k] ?? 0)), k));
      const c1 = [0, 1, 2].map((k) => cellOf(Math.max(...ps.map((p) => p[k] ?? 0)), k));
      for (let x = c0[0] ?? 0; x <= (c1[0] ?? 0); x++)
        for (let y = c0[1] ?? 0; y <= (c1[1] ?? 0); y++)
          for (let z = c0[2] ?? 0; z <= (c1[2] ?? 0); z++) buckets[(x * ny + y) * nz + z]?.push(t);
    }

    this.tri = new Int32Array(V);
    this.weight = new Float64Array(V * 4);
    this.local = new Float64Array(V * 3);
    const q = new Float64Array(3);
    let maxBind = 0;
    for (let v = 0; v < V; v++) {
      const p = [verts[v * 3] ?? 0, verts[v * 3 + 1] ?? 0, verts[v * 3 + 2] ?? 0];
      const cx = cellOf(p[0] ?? 0, 0);
      const cy = cellOf(p[1] ?? 0, 1);
      const cz = cellOf(p[2] ?? 0, 2);
      let best = -1;
      let bestD = Infinity;
      // Widen ring by ring until a found triangle is provably nearest (ring distance ≥ best distance).
      for (let r = 0; r <= Math.max(nx, ny, nz) && (best < 0 || (r - 1) * cellSize < bestD); r++)
        for (let x = cx - r; x <= cx + r; x++)
          for (let y = cy - r; y <= cy + r; y++)
            for (let z = cz - r; z <= cz + r; z++) {
              if (Math.max(Math.abs(x - cx), Math.abs(y - cy), Math.abs(z - cz)) !== r) continue;
              if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue;
              for (const t of buckets[(x * ny + y) * nz + z] ?? []) {
                closestOnTri(p, P(t, 0), P(t, 1), P(t, 2), q);
                const d = Math.hypot(
                  (p[0] ?? 0) - (q[0] ?? 0),
                  (p[1] ?? 0) - (q[1] ?? 0),
                  (p[2] ?? 0) - (q[2] ?? 0),
                );
                if (d < bestD) [bestD, best] = [d, t];
              }
            }
      if (best < 0) throw new Error(`[slice1] pleura skin: vertex ${v} has no triangle`);
      maxBind = Math.max(maxBind, bestD);
      this.tri[v] = best;
      // T1110: vertices beyond the sheet edge (26 lie 5–10 mm out, data) bind clamped, not extrapolated: barycentric
      // of the closest point on the triangle + the vertex's normal offset. Vertices just past a triangle edge inside
      // the sheet (in-plane gap ≤ clampBeyondM) keep the exact plane-projected binding.
      const w = bindToTri(p, P(best, 0), P(best, 1), P(best, 2));
      closestOnTri(p, P(best, 0), P(best, 1), P(best, 2), q);
      const gap = Math.sqrt(Math.max(0, bestD * bestD - (w[3] ?? 0) ** 2));
      if (gap > clampBeyondM) {
        const off = w[3];
        w.splice(0, 4, ...bindToTri([q[0] ?? 0, q[1] ?? 0, q[2] ?? 0], P(best, 0), P(best, 1), P(best, 2)));
        w[3] = off;
        this.clamped++;
      }
      this.weight.set(w, v * 4);
    }
    this.maxBindDist = maxBind;

    // Rest frames → rest normals in frame coordinates.
    this.frame = new Float64Array(T * 9);
    this.updateFrames(restPos);
    const f = this.frame;
    for (let v = 0; v < V; v++) {
      const m = (this.tri[v] ?? 0) * 9;
      const n = [normals[v * 3] ?? 0, normals[v * 3 + 1] ?? 0, normals[v * 3 + 2] ?? 0];
      for (let k = 0; k < 3; k++)
        this.local[v * 3 + k] =
          (f[m + k * 3] ?? 0) * (n[0] ?? 0) +
          (f[m + k * 3 + 1] ?? 0) * (n[1] ?? 0) +
          (f[m + k * 3 + 2] ?? 0) * (n[2] ?? 0);
    }
  }

  /** Orthonormal frame per triangle: t1 = âb, n = normalised (ab × ac), t2 = n × t1. */
  private updateFrames(pos: Float64Array): void {
    const tris = this.tris;
    const f = this.frame;
    const T = tris.length / 3;
    for (let t = 0; t < T; t++) {
      const a = (tris[t * 3] ?? 0) * 3;
      const b = (tris[t * 3 + 1] ?? 0) * 3;
      const c = (tris[t * 3 + 2] ?? 0) * 3;
      const ax = pos[a] ?? 0;
      const ay = pos[a + 1] ?? 0;
      const az = pos[a + 2] ?? 0;
      const e1x = (pos[b] ?? 0) - ax;
      const e1y = (pos[b + 1] ?? 0) - ay;
      const e1z = (pos[b + 2] ?? 0) - az;
      const e2x = (pos[c] ?? 0) - ax;
      const e2y = (pos[c + 1] ?? 0) - ay;
      const e2z = (pos[c + 2] ?? 0) - az;
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= nl;
      ny /= nl;
      nz /= nl;
      const el = Math.sqrt(e1x * e1x + e1y * e1y + e1z * e1z) || 1;
      const tx = e1x / el;
      const ty = e1y / el;
      const tz = e1z / el;
      const m = t * 9;
      f[m] = tx;
      f[m + 1] = ty;
      f[m + 2] = tz;
      f[m + 3] = ny * tz - nz * ty;
      f[m + 4] = nz * tx - nx * tz;
      f[m + 5] = nx * ty - ny * tx;
      f[m + 6] = nx;
      f[m + 7] = ny;
      f[m + 8] = nz;
    }
  }

  /** Per frame: skinned positions + normals (3 per vertex) from the world positions. */
  update(pos: Float64Array, outPos: Float32Array | Float64Array, outNrm: Float32Array | Float64Array): void {
    this.updateFrames(pos);
    const f = this.frame;
    const tris = this.tris;
    const w = this.weight;
    const l = this.local;
    for (let v = 0; v < this.vertexCount; v++) {
      const t = this.tri[v] ?? 0;
      const a = (tris[t * 3] ?? 0) * 3;
      const b = (tris[t * 3 + 1] ?? 0) * 3;
      const c = (tris[t * 3 + 2] ?? 0) * 3;
      const m = t * 9;
      const w0 = w[v * 4] ?? 0;
      const w1 = w[v * 4 + 1] ?? 0;
      const w2 = w[v * 4 + 2] ?? 0;
      const d = w[v * 4 + 3] ?? 0;
      const l0 = l[v * 3] ?? 0;
      const l1 = l[v * 3 + 1] ?? 0;
      const l2 = l[v * 3 + 2] ?? 0;
      const o = v * 3;
      for (let k = 0; k < 3; k++) {
        const n = f[m + 6 + k] ?? 0;
        outPos[o + k] = w0 * (pos[a + k] ?? 0) + w1 * (pos[b + k] ?? 0) + w2 * (pos[c + k] ?? 0) + d * n;
        outNrm[o + k] = l0 * (f[m + k] ?? 0) + l1 * (f[m + 3 + k] ?? 0) + l2 * n;
      }
    }
  }
}
