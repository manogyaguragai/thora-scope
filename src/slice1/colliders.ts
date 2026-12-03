// Slice 1 (T1101): lobe surface nodes vs the static watertight colliders (bo_lobe_RUL, bo_lobe_RLL, bo_mediastinum).
// Signed distance via three-mesh-bvh closestPointToPoint (BVHs built once at load); sign = side of the closest
// triangle's interpolated angle-weighted pseudo-normal. Cadence: before the world steps and at every substep (T1133b), and only for nodes that may have changed
// contact: each (node, collider) pair caches its last query point and a movement budget. Far nodes are re-queried only
// after moving (distance − activation) (1-Lipschitz bound: they cannot reach the skin before that); near nodes keep a
// cached contact plane (n·x ≥ n·c + skin) that the world projects every substep, refreshed after `refresh` metres.
// At rest nothing is queried. A node already closer than the skin at rest keeps its rest distance (no load pop).
import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { slice1Config } from './slice1.config';
import type { XpbdWorld } from './xpbd';

/** Contact tuning (slice1Config.sim.colliders; the sheet's collider passes its own skin, T1110). */
type ColliderCfg = Readonly<
  Record<keyof Omit<(typeof slice1Config)['sim']['colliders'], 'meshes' | 'lobeContactFriction'>, number>
>;

export interface ColliderSource {
  name: string;
  positions: ArrayLike<number>;
  index: ArrayLike<number>;
}

interface Collider {
  name: string;
  bvh: MeshBVH;
  pos: Float32Array;
  idx: Uint32Array;
  /** Angle-weighted vertex pseudo-normals (unit, 3 per vertex). */
  vn: Float32Array;
}

/** Angle-weighted vertex normals (Bærentzen & Aanæs 2005): interpolated over the closest triangle they give a sign
 *  that stays right when the closest point lies on an edge or a vertex, where the face normal alone flips. */
function pseudoNormals(pos: Float32Array, idx: Uint32Array): Float32Array {
  const vn = new Float32Array(pos.length);
  const e = [0, 0, 0, 0, 0, 0];
  for (let f = 0; f < idx.length; f += 3) {
    const t = [(idx[f] ?? 0) * 3, (idx[f + 1] ?? 0) * 3, (idx[f + 2] ?? 0) * 3];
    const [a, b, c] = t as [number, number, number];
    const ux = (pos[b] ?? 0) - (pos[a] ?? 0),
      uy = (pos[b + 1] ?? 0) - (pos[a + 1] ?? 0),
      uz = (pos[b + 2] ?? 0) - (pos[a + 2] ?? 0);
    const wx = (pos[c] ?? 0) - (pos[a] ?? 0),
      wy = (pos[c + 1] ?? 0) - (pos[a + 1] ?? 0),
      wz = (pos[c + 2] ?? 0) - (pos[a + 2] ?? 0);
    let nx = uy * wz - uz * wy;
    let ny = uz * wx - ux * wz;
    let nz = ux * wy - uy * wx;
    const l = Math.hypot(nx, ny, nz);
    if (l === 0) continue;
    nx /= l;
    ny /= l;
    nz /= l;
    for (let j = 0; j < 3; j++) {
      const o = t[j] ?? 0;
      const p1 = t[(j + 1) % 3] ?? 0;
      const p2 = t[(j + 2) % 3] ?? 0;
      for (let k = 0; k < 3; k++) {
        e[k] = (pos[p1 + k] ?? 0) - (pos[o + k] ?? 0);
        e[k + 3] = (pos[p2 + k] ?? 0) - (pos[o + k] ?? 0);
      }
      const d =
        ((e[0] ?? 0) * (e[3] ?? 0) + (e[1] ?? 0) * (e[4] ?? 0) + (e[2] ?? 0) * (e[5] ?? 0)) /
        (Math.hypot(e[0] ?? 0, e[1] ?? 0, e[2] ?? 0) * Math.hypot(e[3] ?? 0, e[4] ?? 0, e[5] ?? 0) || 1);
      const ang = Math.acos(Math.max(-1, Math.min(1, d)));
      vn[o] = (vn[o] ?? 0) + ang * nx;
      vn[o + 1] = (vn[o + 1] ?? 0) + ang * ny;
      vn[o + 2] = (vn[o + 2] ?? 0) + ang * nz;
    }
  }
  for (let i = 0; i < vn.length; i += 3) {
    const l = Math.hypot(vn[i] ?? 0, vn[i + 1] ?? 0, vn[i + 2] ?? 0) || 1;
    for (let k = 0; k < 3; k++) vn[i + k] = (vn[i + k] ?? 0) / l;
  }
  return vn;
}

const P = new Vector3();
const HIT = { point: new Vector3(), distance: 0, faceIndex: 0 };
/** probe() result: outward unit normal + n·(closest point). */
const PL = new Float64Array(4);

export class LobeColliders {
  readonly cfg: ColliderCfg;
  readonly colliders: Collider[];
  /** World particle indices of the colliding (surface) nodes. */
  readonly nodes: Int32Array;
  /** Per (node, collider) pair at (i·C + c): last query point (×3), movement budget, plane (×4), active, skin. */
  private readonly qPos: Float64Array;
  private readonly budget: Float64Array;
  private readonly planes: Float64Array;
  private readonly active: Uint8Array;
  private readonly skin: Float64Array;
  /** Rest signed distance (m) per pair, from the load-time query (diagnostics: closest approach at rest). */
  readonly restDist: Float64Array;
  /** Queries run in the last update(). */
  lastQueries = 0;

  constructor(sources: readonly ColliderSource[], world: XpbdWorld, nodes: Int32Array, cfg: ColliderCfg) {
    if (world.cap.planesPerParticle < sources.length)
      throw new Error('[slice1] planesPerParticle < colliders');
    this.cfg = cfg;
    this.nodes = nodes;
    this.colliders = sources.map((s) => {
      const pos = Float32Array.from(s.positions);
      const idx = Uint32Array.from(s.index);
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(pos, 3));
      g.setIndex(new BufferAttribute(idx.slice(), 1)); // the BVH reorders its own copy
      return { name: s.name, bvh: new MeshBVH(g), pos, idx, vn: pseudoNormals(pos, idx) };
    });
    const n = nodes.length * sources.length;
    this.qPos = new Float64Array(n * 3);
    this.budget = new Float64Array(n).fill(-1); // < 0: query on the first update
    this.planes = new Float64Array(n * 4);
    this.active = new Uint8Array(n);
    this.skin = new Float64Array(n).fill(cfg.skin);
    this.restDist = new Float64Array(n).fill(Infinity);
    for (let i = 0; i < nodes.length; i++)
      for (let c = 0; c < sources.length; c++) {
        const k = i * sources.length + c;
        const s = this.query(world, i, c);
        this.restDist[k] = s;
        if (s < cfg.skin) this.skin[k] = s;
        this.budget[k] = -1;
      }
    this.update(world, true);
    // T1133b: fast nodes are also refreshed at every substep, on the substep's start (last solved) positions. Once
    // per frame let a pulled node travel up to nodeMaxSpeed / 60 ≈ 4 mm between queries: past its 1 mm refresh
    // along a stale plane on the curved neighbour, or from beyond the 3 mm activation into the collider with no
    // plane at all (torture sink). The budget test keeps it cheap: a pair is re-queried only past its budget.
    world.blocks.push({
      beginSubstep: () => this.update(world, false, world.prev, cfg.substepRefreshSpeed, cfg.substepQuery),
      solve: () => undefined,
    });
  }

  /** Before world.step() and at every substep: re-query pairs whose node left its budget and rewrite that node's
   *  world.plane / planeN slots (only then: the slots persist between calls; `all` rewrites every node). */
  update(
    w: XpbdWorld,
    all = false,
    pos: Float64Array = w.pos,
    minSpeed = 0,
    reach = this.cfg.maxQuery,
  ): void {
    const C = this.colliders.length;
    const K = w.cap.planesPerParticle;
    const vel = w.vel;
    const v2 = minSpeed * minSpeed;
    const sh = w.planeShift;
    let queries = 0;
    for (let i = 0; i < this.nodes.length; i++) {
      const p = this.nodes[i] ?? 0;
      const o = p * 3;
      if (v2 > 0 && (vel[o] ?? 0) ** 2 + (vel[o + 1] ?? 0) ** 2 + (vel[o + 2] ?? 0) ** 2 < v2) continue;
      const x = (pos[o] ?? 0) - (sh[o] ?? 0);
      const y = (pos[o + 1] ?? 0) - (sh[o + 1] ?? 0);
      const z = (pos[o + 2] ?? 0) - (sh[o + 2] ?? 0);
      let changed = all;
      for (let c = 0; c < C; c++) {
        const k = i * C + c;
        const dx = x - (this.qPos[k * 3] ?? 0);
        const dy = y - (this.qPos[k * 3 + 1] ?? 0);
        const dz = z - (this.qPos[k * 3 + 2] ?? 0);
        const b = this.budget[k] ?? -1;
        if (b < 0 || dx * dx + dy * dy + dz * dz > b * b) {
          this.query(w, i, c, pos, reach);
          queries++;
          changed = true;
        }
      }
      if (!changed) continue;
      let m = 0;
      for (let c = 0; c < C; c++) {
        const k = i * C + c;
        if (!this.active[k]) continue;
        const q = (p * K + m) * 4;
        for (let j = 0; j < 4; j++) w.plane[q + j] = this.planes[k * 4 + j] ?? 0;
        m++;
      }
      w.planeN[p] = m;
    }
    this.lastQueries = queries;
  }

  /** Query pair (node i, collider c) at the node's current position; returns the signed distance (m). */
  private query(
    w: XpbdWorld,
    i: number,
    c: number,
    pos: Float64Array = w.pos,
    reach = this.cfg.maxQuery,
  ): number {
    const cfg = this.cfg;
    const k = i * this.colliders.length + c;
    const o = (this.nodes[i] ?? 0) * 3;
    P.set(
      (pos[o] ?? 0) - (w.planeShift[o] ?? 0),
      (pos[o + 1] ?? 0) - (w.planeShift[o + 1] ?? 0),
      (pos[o + 2] ?? 0) - (w.planeShift[o + 2] ?? 0),
    );
    this.qPos[k * 3] = P.x;
    this.qPos[k * 3 + 1] = P.y;
    this.qPos[k * 3 + 2] = P.z;
    const s = this.probe(c, reach);
    if (s >= cfg.activation) {
      this.active[k] = 0;
      this.budget[k] = (s === Infinity ? reach : s) - cfg.activation;
      return s;
    }
    this.active[k] = 1;
    this.budget[k] = cfg.refresh;
    const q = k * 4;
    this.planes[q] = PL[0] ?? 0;
    this.planes[q + 1] = PL[1] ?? 0;
    this.planes[q + 2] = PL[2] ?? 0;
    this.planes[q + 3] = (PL[3] ?? 0) + (this.skin[k] ?? cfg.skin);
    return s;
  }

  /** Signed distance (m) of P to collider c (Infinity beyond maxQuery); writes the contact normal + offset to PL. */
  private probe(c: number, reach = this.cfg.maxQuery): number {
    const col = this.colliders[c] as Collider;
    const hit = col.bvh.closestPointToPoint(P, HIT, 0, reach);
    if (!hit) return Infinity;
    // Sign: pseudo-normal interpolated at the closest point (barycentric in the closest triangle; the BVH's
    // faceIndex refers to its own, reordered, geometry index).
    const gi = col.bvh.geometry.index?.array ?? col.idx;
    const f = hit.faceIndex * 3;
    const ia = (gi[f] ?? 0) * 3;
    const ib = (gi[f + 1] ?? 0) * 3;
    const ic = (gi[f + 2] ?? 0) * 3;
    const v = col.pos;
    const ax = v[ia] ?? 0;
    const ay = v[ia + 1] ?? 0;
    const az = v[ia + 2] ?? 0;
    const e1x = (v[ib] ?? 0) - ax;
    const e1y = (v[ib + 1] ?? 0) - ay;
    const e1z = (v[ib + 2] ?? 0) - az;
    const e2x = (v[ic] ?? 0) - ax;
    const e2y = (v[ic + 1] ?? 0) - ay;
    const e2z = (v[ic + 2] ?? 0) - az;
    const qx = hit.point.x - ax;
    const qy = hit.point.y - ay;
    const qz = hit.point.z - az;
    const d11 = e1x * e1x + e1y * e1y + e1z * e1z;
    const d12 = e1x * e2x + e1y * e2y + e1z * e2z;
    const d22 = e2x * e2x + e2y * e2y + e2z * e2z;
    const q1 = qx * e1x + qy * e1y + qz * e1z;
    const q2 = qx * e2x + qy * e2y + qz * e2z;
    const den = d11 * d22 - d12 * d12 || 1;
    const bv = (d22 * q1 - d12 * q2) / den;
    const bw = (d11 * q2 - d12 * q1) / den;
    const bu = 1 - bv - bw;
    const n = col.vn;
    let nx = bu * (n[ia] ?? 0) + bv * (n[ib] ?? 0) + bw * (n[ic] ?? 0);
    let ny = bu * (n[ia + 1] ?? 0) + bv * (n[ib + 1] ?? 0) + bw * (n[ic + 1] ?? 0);
    let nz = bu * (n[ia + 2] ?? 0) + bv * (n[ib + 2] ?? 0) + bw * (n[ic + 2] ?? 0);
    const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    const hx = P.x - hit.point.x;
    const hy = P.y - hit.point.y;
    const hz = P.z - hit.point.z;
    const sign = hx * nx + hy * ny + hz * nz < 0 ? -1 : 1;
    const s = sign * hit.distance;
    if (hit.distance > 1e-6) {
      // Distance-field gradient (outward): exact at edges / vertices.
      nx = (sign * hx) / hit.distance;
      ny = (sign * hy) / hit.distance;
      nz = (sign * hz) / hit.distance;
    }
    PL[0] = nx;
    PL[1] = ny;
    PL[2] = nz;
    PL[3] = nx * hit.point.x + ny * hit.point.y + nz * hit.point.z;
    return s;
  }

  /** Deepest penetration below the skin over all surface nodes (m, ≥ 0), by fresh probes (contact state untouched). Diagnostic only. */
  maxPenetration(w: XpbdWorld): number {
    let worst = 0;
    for (let i = 0; i < this.nodes.length; i++)
      for (let c = 0; c < this.colliders.length; c++) {
        const k = i * this.colliders.length + c;
        const o = (this.nodes[i] ?? 0) * 3;
        P.set(
          (w.pos[o] ?? 0) - (w.planeShift[o] ?? 0),
          (w.pos[o + 1] ?? 0) - (w.planeShift[o + 1] ?? 0),
          (w.pos[o + 2] ?? 0) - (w.planeShift[o + 2] ?? 0),
        );
        const s = this.probe(c);
        worst = Math.max(worst, (this.skin[k] ?? 0) - s);
      }
    return worst;
  }
}
