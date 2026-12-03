// T1123: bo_lobe_RUL follows the fused zone (render only). The upper lobe is a static collider, but where the
// fissure is fused (fissure_fusion ties) its surface moves with the middle lobe so no gap opens. At load each RUL
// vertex within `radiusM` of a tie anchor binds to its nearest tie with a smoothstep weight (1 at the anchor, 0 at
// radiusM). Per frame those vertices get weight × the tie node's displacement from rest, minus the anchor's pulse
// offset (the GPU pulse is added on top of the written position, so the RUL pulse is not applied twice).
// CPU write of the vertex subset only (one fixed update range), no per-frame allocation, no new program.
import { BufferAttribute, DynamicDrawUsage } from 'three';
import type { Mesh } from 'three';
import type { FusionTies } from './tets';
import { slice1Config } from './slice1.config';

/** 1 at d = 0 → 0 at d = r (smoothstep falloff). */
export function followWeight(d: number, r: number): number {
  if (d <= 0) return 1;
  if (d >= r) return 0;
  const t = d / r;
  return 1 - t * t * (3 - 2 * t);
}

export class FollowRUL {
  /** Bound vertex indices, their nearest tie and weight, rest positions (3 per bound vertex). */
  readonly verts: Int32Array;
  readonly tie: Int32Array;
  readonly weight: Float32Array;
  readonly rest: Float32Array;
  /** First / one-past-last bound vertex (the attribute update range covers [lo, hi)). */
  readonly lo: number;
  readonly hi: number;
  /** Per tie displacement (m) this frame, 3 per tie. */
  readonly disp: Float64Array;
  /** [0] = 1 while the last write was non-zero (one zeroing write after the lobe returns to rest). */
  private readonly live = new Uint8Array(1);

  constructor(
    positions: ArrayLike<number>,
    private readonly ties: FusionTies,
    private readonly lobeFirst: number,
    private readonly lobeRest: Float64Array,
    radius: number = slice1Config.followRUL.radiusM,
    private readonly eps: number = slice1Config.followRUL.epsM,
  ) {
    const n = positions.length / 3;
    const ar = ties.anchorRest;
    const v: number[] = [];
    const t: number[] = [];
    const w: number[] = [];
    for (let i = 0; i < n; i++) {
      const x = positions[i * 3] ?? 0;
      const y = positions[i * 3 + 1] ?? 0;
      const z = positions[i * 3 + 2] ?? 0;
      let best = -1;
      let bd = radius * radius;
      for (let k = 0; k < ties.count; k++) {
        const dx = x - (ar[k * 3] ?? 0);
        const dy = y - (ar[k * 3 + 1] ?? 0);
        const dz = z - (ar[k * 3 + 2] ?? 0);
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < bd) {
          bd = d2;
          best = k;
        }
      }
      if (best < 0) continue;
      v.push(i);
      t.push(best);
      w.push(followWeight(Math.sqrt(bd), radius));
    }
    this.verts = Int32Array.from(v);
    this.tie = Int32Array.from(t);
    this.weight = Float32Array.from(w);
    this.rest = new Float32Array(v.length * 3);
    v.forEach((i, j) => {
      for (let c = 0; c < 3; c++) this.rest[j * 3 + c] = positions[i * 3 + c] ?? 0;
    });
    this.lo = v.length ? (v[0] ?? 0) : 0;
    this.hi = v.length ? (v[v.length - 1] ?? 0) + 1 : 0;
    this.disp = new Float64Array(ties.count * 3);
  }

  /** Write the bound vertices into `out` (3 per vertex, whole mesh). Returns false when nothing changed (all ties
   *  at rest and the previous write was already the rest pose). */
  update(pos: Float64Array, out: Float32Array): boolean {
    const T = this.ties;
    const D = this.disp;
    const R = this.lobeRest;
    let any = 0;
    for (let k = 0; k < T.count; k++) {
      const p = T.node[k] ?? 0;
      const o = p * 3;
      const r = (p - this.lobeFirst) * 3;
      const q = k * 3;
      for (let c = 0; c < 3; c++) {
        const d = (pos[o + c] ?? 0) - (R[r + c] ?? 0) - ((T.anchor[q + c] ?? 0) - (T.anchorRest[q + c] ?? 0));
        D[q + c] = d;
        if (d > this.eps || d < -this.eps) any = 1;
      }
    }
    if (!any && !this.live[0]) return false;
    this.live[0] = any;
    const V = this.verts;
    for (let j = 0; j < V.length; j++) {
      const i = (V[j] ?? 0) * 3;
      const q = (this.tie[j] ?? 0) * 3;
      const w = any ? (this.weight[j] ?? 0) : 0;
      out[i] = (this.rest[j * 3] ?? 0) + w * (D[q] ?? 0);
      out[i + 1] = (this.rest[j * 3 + 1] ?? 0) + w * (D[q + 1] ?? 0);
      out[i + 2] = (this.rest[j * 3 + 2] ?? 0) + w * (D[q + 2] ?? 0);
    }
    return true;
  }
}

/** Load time: bind bo_lobe_RUL to the ties and swap in a writable Float32 position attribute (before the first
 *  upload; attribute swaps do not change the program). Returns the per-frame updater. */
export function installFollowRUL(
  mesh: Mesh,
  ties: FusionTies,
  lobeFirst: number,
  lobeRest: Float64Array,
): { follow: FollowRUL; update: (pos: Float64Array) => void } {
  const g = mesh.geometry;
  const src = g.attributes.position as BufferAttribute;
  const out = new Float32Array(src.count * 3);
  for (let i = 0; i < src.count; i++) {
    out[i * 3] = src.getX(i);
    out[i * 3 + 1] = src.getY(i);
    out[i * 3 + 2] = src.getZ(i);
  }
  const follow = new FollowRUL(out, ties, lobeFirst, lobeRest);
  const attr = new BufferAttribute(out, 3).setUsage(DynamicDrawUsage);
  g.setAttribute('position', attr);
  mesh.frustumCulled = false; // the fused zone moves outside the rest bounds
  const range = { start: follow.lo * 3, count: (follow.hi - follow.lo) * 3 };
  const update = (pos: Float64Array): void => {
    if (!follow.update(pos, out)) return;
    if (attr.updateRanges.length === 0) attr.updateRanges.push(range); // same object every frame: no allocation
    attr.needsUpdate = true;
  };
  return { follow, update };
}
