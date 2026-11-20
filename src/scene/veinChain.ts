// T922 (HILUM_SLICE_A §A4): veins rendered from XPBD chains. One ChainWorld (main thread), one chain per manifest
// centreline vein (middle lobe vein trunk + V4 + V5), K particles from the base-pose centreline (particle 0 = heart end).
// Per frame: rest length = the morph-blended centreline's (shape keys are not strain), never below minLengthFrac of the
// load-time length; bend rest = the load-time shape (T994: the chain owns the poses). Soft targets (weak) = that
// centreline + the shader's grasp-and-pull falloff (today's mesh), bowed by the slack when the pose is shorter than the
// chain, sampled at the chain's own ring spacing; a pull that draws the vein out beyond its pose is strain (thinner,
// paler, flatter). Heart-end pin =
// target + the heartbeat pulse of the structure it lies against (a branch: + the trunk chain's deviation at the
// junction); lobe-end pin = target (moves with the lobe tissue around it); colliders from the visible instruments;
// step(dt); outputs → the RGBA32F data texture (veinChainShader.ts), uploaded only when a texel changed. Everything is
// allocated at load; update() allocates no objects.
// T923 (stapling) hooks: `core.world` (addJaw / split), setFlattenAxis (jaw normal), rows stay per root vein.
import type { BufferAttribute, BufferGeometry, Mesh, Object3D } from 'three';
import { Float32BufferAttribute, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { ChainWorld, END_FIRST, END_LAST, physicsConfig } from '../sim/physics';
import type { SplitResult } from '../sim/physics';
import { CHANNELS } from './morphs';
import { PULSE, look } from './materials.config';
import { blendCentreline, centrelineVeins, channelMap, getVeinCentreline } from './veinCentreline';
import type { VeinCentreline } from './veinCentreline';
import { CHAIN_S_ATTR, CHAIN_TEX_W, chainTexture, chainUniforms } from './veinChainShader';
import { veinChainConfig as C } from './veinChain.config';
import { followFrame } from './staples';
import { STRAND_ROW, bindStrandFollow } from './strandFollow';
import { instrumentGeom } from './instruments.config';
import { STUMPS } from './stumps.config';
import type { ToolColliders } from './veinChain.config';

const ROWS = C.rowsPerVein;

/** Writable {x,y,z} (three's Vector3 fits). */
export interface XYZw {
  x: number;
  y: number;
  z: number;
}

/** Load-time description of one vein for the core (no three objects). */
export interface VeinSpec {
  line: VeinCentreline;
  /** Index (into the spec list) of the chain its heart end rides on, −1 = none (pinned to the heart side). */
  parent: number;
  /** World unit normal of the heart-side surface at the heart end + its pulse amplitude (m at heartbeat 1). */
  heartNormal: readonly [number, number, number];
  heartPulse: number;
  /** T994: world unit normal of the bed the vein lies on (veinChain.config bedStructure, at its middle); the slack bow
   *  stays in that bed (under the tissue that covers the vein). Absent / zero: the bow follows the pose's bulge. */
  bedNormal?: readonly [number, number, number];
  /** T995b: the vein mesh's triangles as [min, max] arc (aChainS) pairs (load time): at a cut, the triangles across it
   *  set each stapled end's seam band (all their corners pinch onto the seam). Absent: no seam pinch. */
  triS?: Float32Array;
}

/** T994b: the fascia sheet (veinChain.config sheet.structure) for the clearance ceiling, load time: world base
 *  positions (xyz…), world position deltas per shape key (glTF relative targets; `names` = their key names), triangle
 *  indices. */
export interface SheetSource {
  pos: ArrayLike<number>;
  deltas: readonly ArrayLike<number>[];
  names: readonly string[];
  index: ArrayLike<number>;
}

interface VeinRec {
  name: string;
  line: VeinCentreline;
  /** Root chain id (inactive once split). */
  id: number;
  radius: number;
  row: number;
  parent: number;
  /** T994: further tied points (tie pairs after the heart end): [own index, parent index] pairs, pinned to the parent
   *  chain's particle every frame. */
  pins: Int16Array;
  /** T994: load-time segment lengths (K − 1) and the load-time shape's bulge off its chord (mean − chord middle). */
  segN: Float64Array;
  natBulge: Float64Array;
  /** T994 slack bow of this frame's soft targets: amplitude (m), unit direction (see slackBow); it spans the free
   *  part, from point bowFrom (the last tied junction point; 0 for a vein without ties) to the lobe end. */
  bow: Float64Array;
  bowFrom: number;
  /** T994b: the bow's last point (K − 1, or the end of the sheet-covered run from bowFrom: the slack is tucked under
   *  the fascia, the uncovered part toward the lobe keeps its pose). */
  bowTo: number;
  bed: Float64Array;
  /** Load-time unit chord of the free span (bowFrom → lobe end): the bed normal turns with the posed chord. */
  natChord: Float64Array;
  /** This frame's bed normal (r.bed turned with the chord; zero = no bed). */
  bedNow: Float64Array;
  /** T994b: sheet clearance (m) along the bed normal above each centreline point, (morphs + 1) × K in line.morphNames
   *  order like line.poses (null = no sheet / no bed); this frame's blend. */
  clr: Float32Array | null;
  clrNow: Float64Array;
  /** Arc on the parent where this vein's heart end joins it (from parent point ji + fraction ju, set in reset). */
  sj: number;
  ji: number;
  ju: number;
  map: Int16Array;
  /** Today's centreline (K×3): shape-key pose + the shader's grasp offset. */
  tgt: Float64Array;
  heartNormal: Float64Array;
  heartPulse: number;
  visible: boolean;
  /** T923: cut arc (−1 = whole) and the two pieces' chain ids. */
  cut: number;
  heart: number;
  lobe: number;
  /** World position of the cut at the fire (the stapled ends start there). */
  cutRef: Float64Array;
  /** Over-stretch already reported (re-armed below overstretch.rearm); time (s) spent over the limit so far. */
  over: boolean;
  overT: number;
  /** Arc (chain arc space) of each centreline point / root particle. */
  arc0: Float64Array;
  /** T923: the specimen left: this whole vein (a branch on the lobe side) / its lobe stump is drawn collapsed. */
  gone: boolean;
  lobeGone: boolean;
  /** T995b: triangle arc ranges (VeinSpec.triS), this cut's seam bands (arc; heart, lobe side) and the load-time
   *  length (m) for the sealed span / ramp in arc. */
  triS: Float32Array | null;
  band: Float64Array;
  len: number;
  /** T1000 (§B4): per point, the soft-target compliance multiplier (ChainWorld.targetScale: < 1 = tied to its bed,
   *  covered / front-cleared; > 1 = free, softer) and whether the fascia above is cleared (1 = no T994b sheet ceiling
   *  there). Written by the dissection wiring when a segment changes; whole veins only. */
  bedScale: Float32Array;
  sheetOpen: Uint8Array;
}

/** Closest point of (x,y,z) on the K-point polyline `pts`: writes [segment index, fraction] into out. Load time. */
export function nearestOnPolyline(
  pts: ArrayLike<number>,
  x: number,
  y: number,
  z: number,
  out: Float64Array,
): void {
  const n = Math.floor(pts.length / 3);
  let best = Infinity;
  for (let i = 0; i < n - 1; i++) {
    const ax = pts[i * 3] ?? 0, ay = pts[i * 3 + 1] ?? 0, az = pts[i * 3 + 2] ?? 0; // prettier-ignore
    const dx = (pts[i * 3 + 3] ?? 0) - ax, dy = (pts[i * 3 + 4] ?? 0) - ay, dz = (pts[i * 3 + 5] ?? 0) - az; // prettier-ignore
    const len2 = dx * dx + dy * dy + dz * dz || 1e-30;
    const u = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / len2));
    const d2 = (ax + u * dx - x) ** 2 + (ay + u * dy - y) ** 2 + (az + u * dz - z) ** 2;
    if (d2 < best) {
      best = d2;
      out[0] = i;
      out[1] = u;
    }
  }
}

/** The shader's grasp falloff: 1 − smoothstep(0, radius, distance). */
export function graspFalloff(d: number, radius: number): number {
  const t = Math.min(1, Math.max(0, d / (radius || 1e-9)));
  return 1 - t * t * (3 - 2 * t);
}

/** Shortest-arc rotation carrying unit a onto unit b, as a quaternion (x, y, z, w) written at out[o..o+3]. */
export function arcQuat(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  out: Float32Array,
  o: number,
): void {
  const w = 1 + ax * bx + ay * by + az * bz;
  if (w < 1e-6) {
    out[o] = out[o + 1] = out[o + 2] = 0; // opposite: leave the frame (never happens on a tracked vein)
    out[o + 3] = 1;
    return;
  }
  const x = ay * bz - az * by;
  const y = az * bx - ax * bz;
  const z = ax * by - ay * bx;
  const l = Math.sqrt(x * x + y * y + z * z + w * w);
  out[o] = x / l;
  out[o + 1] = y / l;
  out[o + 2] = z / l;
  out[o + 3] = w / l;
}

// Per-texel scratch (module level, reused).
const texel = new Float32Array(16);
const seg = new Float64Array(2);
/** Posed segment lengths (k − 1, k) at k of the vein being updated. */
const segs = new Float64Array(CHAIN_TEX_W);
/** T994: cumulative posed arc (m) at point k of the vein being updated. */
const cum = new Float64Array(CHAIN_TEX_W);
/** T994: today's centreline + the slack bow (K×3) of the vein being updated. */
const bowed = new Float64Array(CHAIN_TEX_W * 3);
/** samplePiece: in [0] = arc s; out [1..3] position, [4] radius factor, [5] fill, [6] stretch. A typed slot (not a
 *  double argument) so the call needs no boxing. */
const smp = new Float64Array(7);
/** sampleTarget: in [0] = arc s; out [1..3] today's centreline there. */
const tsm = new Float64Array(4);
/** Anchor position slot (setAnchorAt: no double arguments). */
const anc = new Float64Array(3);
const cutSeg = new Float64Array(2);
/** Split-piece rest shape scratch (≤ K + 1 particles per piece). */
const restXyz = new Float64Array((CHAIN_TEX_W + 2) * 3);
/** T994b: a blended sheet clearance below this is "covered" (coverM = none; float32 storage rounds it). */
const COVERED = C.sheet.coverM * 0.999;
const SPLIT_ROW = 2 * 4; // row (within a vein) whose texel 0 holds the cut arc
const NO_CUT = 2;

/** T994: bed normal `bed` turned by the shortest arc from the load-time chord `nat` to the chord of pose t (point
 *  offsets J → L) → out (q = (a × b, 1 + a·b) normalised; v' = v + 2w(q×v) + 2q×(q×v)). Zero bed: out untouched. */
function turnBed(
  t: ArrayLike<number>,
  J: number,
  L: number,
  nat: Float64Array,
  bed: Float64Array,
  out: Float64Array,
): void {
  let bx = bed[0] ?? 0, by = bed[1] ?? 0, bz = bed[2] ?? 0; // prettier-ignore
  if (bx === 0 && by === 0 && bz === 0) return;
  const cx = (t[L] ?? 0) - (t[J] ?? 0), cy = (t[L + 1] ?? 0) - (t[J + 1] ?? 0), cz = (t[L + 2] ?? 0) - (t[J + 2] ?? 0); // prettier-ignore
  const cl = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
  const ax = nat[0] ?? 0, ay = nat[1] ?? 0, az = nat[2] ?? 0; // prettier-ignore
  const ex = cx / cl, ey = cy / cl, ez = cz / cl; // prettier-ignore
  let qw = 1 + ax * ex + ay * ey + az * ez;
  if (qw > 1e-6) {
    let qx = ay * ez - az * ey, qy = az * ex - ax * ez, qz = ax * ey - ay * ex; // prettier-ignore
    const ql = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw);
    qx /= ql;
    qy /= ql;
    qz /= ql;
    qw /= ql;
    const tx = 2 * (qy * bz - qz * by), ty = 2 * (qz * bx - qx * bz), tz = 2 * (qx * by - qy * bx); // prettier-ignore
    bx += qw * tx + (qy * tz - qz * ty);
    by += qw * ty + (qz * tx - qx * tz);
    bz += qw * tz + (qx * ty - qy * tx);
  }
  out[0] = bx;
  out[1] = by;
  out[2] = bz;
}

/**
 * T994b, load time: the sheet's height above each centreline point along the bed normal, per pose (base, then each of
 * the line's shape keys alone at weight 1, as line.poses): nearest hit of a ray from the posed point along that pose's
 * bed normal (turnBed) on the posed sheet; none within sheet.coverM → coverM (not covered). Per vein: (morphs + 1) × K,
 * or null when it has no bed. Each sheet pose is built once; triangles are culled by their box across the ray (in the
 * plane ⟂ n) before the exact test.
 */
export function sheetClearances(
  recs: readonly Pick<VeinRec, 'line' | 'bed' | 'natChord' | 'bowFrom'>[],
  sh: SheetSource,
): (Float32Array | null)[] {
  const cover = C.sheet.coverM;
  const out = recs.map((r) =>
    r.bed.some((v) => v !== 0)
      ? new Float32Array((r.line.morphNames.length + 1) * r.line.k).fill(cover)
      : null,
  );
  const idx = sh.index;
  const nt = Math.floor(idx.length / 3);
  const sp = new Float64Array(sh.pos.length);
  const box = new Float64Array(nt * 4);
  const cand = new Int32Array(nt);
  const n = new Float64Array(3);
  // Sheet pose −1 = base (also every vein key the sheet has no target for), else sheet target i alone.
  for (let si = -1; si < sh.deltas.length; si++) {
    const D = si >= 0 ? sh.deltas[si] : undefined;
    for (let i = 0; i < sp.length; i++) sp[i] = (sh.pos[i] ?? 0) + (D ? (D[i] ?? 0) : 0);
    for (let v = 0; v < recs.length; v++) {
      const r = recs[v];
      const o = out[v];
      if (!r || !o) continue;
      const c = r.line;
      const K = c.k;
      for (let m = 0; m <= c.morphNames.length; m++) {
        const mi = m === 0 ? -1 : sh.names.indexOf(c.morphNames[m - 1] ?? '');
        if (si >= 0 ? mi !== si : m > 0 && mi >= 0) continue;
        const P = c.poses.subarray(m * K * 3, (m + 1) * K * 3);
        turnBed(P, r.bowFrom * 3, (K - 1) * 3, r.natChord, r.bed, n);
        rayClear(P, K, n, sp, idx, nt, box, cand, cover, o, m * K);
      }
    }
  }
  return out;
}

/** sheetClearances' inner part: rays from the K points of P along unit n against the posed sheet sp → o[at + k]. */
function rayClear(
  P: ArrayLike<number>,
  K: number,
  n: Float64Array,
  sp: Float64Array,
  idx: ArrayLike<number>,
  nt: number,
  box: Float64Array,
  cand: Int32Array,
  cover: number,
  o: Float32Array,
  at: number,
): void {
  const nx = n[0] ?? 0, ny = n[1] ?? 0, nz = n[2] ?? 0; // prettier-ignore
  // Basis (a, b) of the plane ⟂ n.
  let ax = Math.abs(nx) < 0.9 ? 0 : 1, ay = Math.abs(nx) < 0.9 ? 1 : 0, az = 0; // prettier-ignore
  const d = ax * nx + ay * ny + az * nz;
  ax -= d * nx;
  ay -= d * ny;
  az -= d * nz;
  const al = Math.hypot(ax, ay, az) || 1;
  ax /= al;
  ay /= al;
  az /= al;
  const bx = ny * az - nz * ay, by = nz * ax - nx * az, bz = nx * ay - ny * ax; // prettier-ignore
  let ua = Infinity, ub = Infinity, uh = Infinity, va = -Infinity, vb = -Infinity, vh = -Infinity; // prettier-ignore
  for (let k = 0; k < K; k++) {
    const x = P[k * 3] ?? 0, y = P[k * 3 + 1] ?? 0, z = P[k * 3 + 2] ?? 0; // prettier-ignore
    const pa = x * ax + y * ay + z * az, pb = x * bx + y * by + z * bz, ph = x * nx + y * ny + z * nz; // prettier-ignore
    ua = Math.min(ua, pa);
    va = Math.max(va, pa);
    ub = Math.min(ub, pb);
    vb = Math.max(vb, pb);
    uh = Math.min(uh, ph);
    vh = Math.max(vh, ph + cover);
  }
  let nc = 0;
  for (let t = 0; t < nt; t++) {
    let la = Infinity, lb = Infinity, lh = Infinity, ha = -Infinity, hb = -Infinity, hh = -Infinity; // prettier-ignore
    for (let j = 0; j < 3; j++) {
      const q = (idx[t * 3 + j] ?? 0) * 3;
      const x = sp[q] ?? 0, y = sp[q + 1] ?? 0, z = sp[q + 2] ?? 0; // prettier-ignore
      const pa = x * ax + y * ay + z * az, pb = x * bx + y * by + z * bz, ph = x * nx + y * ny + z * nz; // prettier-ignore
      la = Math.min(la, pa);
      ha = Math.max(ha, pa);
      lb = Math.min(lb, pb);
      hb = Math.max(hb, pb);
      lh = Math.min(lh, ph);
      hh = Math.max(hh, ph);
    }
    if (ha < ua || la > va || hb < ub || lb > vb || hh < uh || lh > vh) continue;
    box[nc * 4] = la;
    box[nc * 4 + 1] = ha;
    box[nc * 4 + 2] = lb;
    box[nc * 4 + 3] = hb;
    cand[nc++] = t;
  }
  for (let k = 0; k < K; k++) {
    const px = P[k * 3] ?? 0, py = P[k * 3 + 1] ?? 0, pz = P[k * 3 + 2] ?? 0; // prettier-ignore
    const pa = px * ax + py * ay + pz * az, pb = px * bx + py * by + pz * bz; // prettier-ignore
    let best = cover;
    for (let ci = 0; ci < nc; ci++) {
      if (pa < (box[ci * 4] ?? 0) || pa > (box[ci * 4 + 1] ?? 0)) continue;
      if (pb < (box[ci * 4 + 2] ?? 0) || pb > (box[ci * 4 + 3] ?? 0)) continue;
      // Möller–Trumbore, ray p + s·n, s ∈ (0, best).
      const t = (cand[ci] ?? 0) * 3;
      const a = (idx[t] ?? 0) * 3, b = (idx[t + 1] ?? 0) * 3, e = (idx[t + 2] ?? 0) * 3; // prettier-ignore
      const x0 = sp[a] ?? 0, y0 = sp[a + 1] ?? 0, z0 = sp[a + 2] ?? 0; // prettier-ignore
      const e1x = (sp[b] ?? 0) - x0, e1y = (sp[b + 1] ?? 0) - y0, e1z = (sp[b + 2] ?? 0) - z0; // prettier-ignore
      const e2x = (sp[e] ?? 0) - x0, e2y = (sp[e + 1] ?? 0) - y0, e2z = (sp[e + 2] ?? 0) - z0; // prettier-ignore
      const hx = ny * e2z - nz * e2y, hy = nz * e2x - nx * e2z, hz = nx * e2y - ny * e2x; // prettier-ignore
      const det = e1x * hx + e1y * hy + e1z * hz;
      if (Math.abs(det) < 1e-18) continue;
      const f = 1 / det;
      const sx = px - x0, sy = py - y0, sz = pz - z0; // prettier-ignore
      const u = f * (sx * hx + sy * hy + sz * hz);
      if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x; // prettier-ignore
      const w = f * (nx * qx + ny * qy + nz * qz);
      if (w < 0 || u + w > 1) continue;
      const s = f * (e2x * qx + e2y * qy + e2z * qz);
      if (s > 0 && s < best) best = s;
    }
    o[at + k] = best;
  }
}

/** The solver + data-texture writer, free of meshes (unit-testable in Node). */
export class VeinChainCore {
  /** T994: the veins lie supported in the hilar tissue (their soft targets stand for it): gravity × gravityScale. */
  readonly world = new ChainWorld({
    ...physicsConfig,
    gravity: [
      physicsConfig.gravity[0] * C.gravityScale,
      physicsConfig.gravity[1] * C.gravityScale,
      physicsConfig.gravity[2] * C.gravityScale,
    ],
  });
  readonly veins: VeinRec[] = [];
  /** World grasp-and-pull (graspUniforms values): point xyz, offset xyz, radius. */
  readonly grasp = new Float64Array(7);
  /** Last solver time (ms) and its moving average (only while `timed`). */
  readonly timing = new Float64Array(2);
  timed = false;
  /** T923: bit v set = vein v's over-stretch fired (where: overAt[v*3..]). Read + cleared by the scene wiring (bleed +
   *  complication). */
  overMask = 0;
  /** Stapler jaws are on a vein (set by the scene each frame): the over-stretch check rests. */
  jawOn = false;
  overAt = new Float64Array(0);
  private readonly splitOut: SplitResult = { heart: -1, lobe: -1, s: 0 };

  constructor(
    specs: readonly VeinSpec[],
    readonly data: Float32Array,
    channels: readonly string[] = CHANNELS,
    sheet: SheetSource | null = null,
  ) {
    for (let v = 0; v < specs.length; v++) {
      const s = specs[v] as VeinSpec;
      const c = s.line;
      let radius = 0;
      for (let k = 0; k < c.k; k++) radius += (c.restRadius[k] ?? 0) / c.k;
      const rec: VeinRec = {
        name: c.name,
        line: c,
        id: -1,
        radius,
        row: v,
        parent: s.parent,
        sj: 0,
        ji: 0,
        ju: 0,
        pins: new Int16Array(0),
        segN: new Float64Array(Math.max(0, c.k - 1)),
        natBulge: new Float64Array(3),
        bow: new Float64Array(4),
        bowFrom: 0,
        bowTo: c.k - 1,
        bed: Float64Array.from(s.bedNormal ?? [0, 0, 0]),
        natChord: new Float64Array(3),
        bedNow: new Float64Array(3),
        clr: null,
        clrNow: new Float64Array(c.k),
        map: channelMap(c, channels),
        tgt: Float64Array.from(c.points),
        heartNormal: Float64Array.from(s.heartNormal),
        heartPulse: s.heartPulse,
        visible: true,
        cut: -1,
        heart: -1,
        lobe: -1,
        cutRef: new Float64Array(3),
        over: false,
        overT: 0,
        arc0: new Float64Array(c.k),
        gone: false,
        lobeGone: false,
        triS: s.triS ?? null,
        band: new Float64Array(2),
        len: 0,
        bedScale: new Float32Array(c.k).fill(1),
        sheetOpen: new Uint8Array(c.k),
      };
      for (let k = 0; k < c.k - 1; k++) {
        const o = k * 3;
        const P = c.points;
        rec.segN[k] = Math.hypot((P[o + 3] ?? 0) - (P[o] ?? 0), (P[o + 4] ?? 0) - (P[o + 1] ?? 0), (P[o + 5] ?? 0) - (P[o + 2] ?? 0)); // prettier-ignore
        rec.len += rec.segN[k] ?? 0;
      }
      const p = specs[s.parent];
      const tie = c.tie && p && c.tie.parent === p.line.name ? c.tie.pairs : null;
      if (tie && tie[0] === 0) {
        rec.ji = tie[1] ?? 0; // T993: the heart end is a shared (tied) point of the parent
        rec.ju = 0;
        rec.pins = tie.slice(2); // T994: V4/V5 points 1–2 ride trunk −3 / −1 too
        for (let q = 0; q < tie.length; q += 2) rec.bowFrom = Math.max(rec.bowFrom, tie[q] ?? 0);
      } else if (p) {
        nearestOnPolyline(p.line.points, c.points[0] ?? 0, c.points[1] ?? 0, c.points[2] ?? 0, seg);
        rec.ji = seg[0] ?? 0;
        rec.ju = seg[1] ?? 0;
      }
      const j0 = rec.bowFrom;
      for (let q = 0; q < 3; q++)
        rec.natChord[q] = (c.points[(c.k - 1) * 3 + q] ?? 0) - (c.points[j0 * 3 + q] ?? 0);
      const nl = Math.hypot(rec.natChord[0] ?? 0, rec.natChord[1] ?? 0, rec.natChord[2] ?? 0) || 1;
      for (let q = 0; q < 3; q++) rec.natChord[q] = (rec.natChord[q] ?? 0) / nl;
      for (let q = 0; q < 3; q++) {
        let m = 0;
        for (let k = j0; k < c.k; k++) m += (c.points[k * 3 + q] ?? 0) / (c.k - j0);
        rec.natBulge[q] = m - 0.5 * ((c.points[j0 * 3 + q] ?? 0) + (c.points[(c.k - 1) * 3 + q] ?? 0));
      }
      this.veins.push(rec);
    }
    if (sheet) {
      const cl = sheetClearances(this.veins, sheet);
      this.veins.forEach((r, v) => (r.clr = cl[v] ?? null));
    }
    this.overAt = new Float64Array(this.veins.length * 3);
    this.reset();
  }

  /** Load / new practice run: every vein whole again (chains rebuilt from the base pose; no allocation of storage). */
  reset(): void {
    this.world.reset();
    for (const r of this.veins) {
      const opts = { targetCompliance: C.targetCompliance };
      r.id = this.world.createChain(r.line.points, r.radius > 0 ? { ...opts, radius: r.radius } : opts);
      const a0 = this.world.chainStart[r.id] ?? 0;
      for (let k = 0; k < r.line.k; k++) r.arc0[k] = this.world.arc[a0 + k] ?? k / (r.line.k - 1);
      r.cut = r.heart = r.lobe = -1;
      r.over = r.gone = r.lobeGone = false;
      r.overT = 0;
      r.tgt.set(r.line.points);
    }
    for (const r of this.veins) {
      const p = this.veins[r.parent];
      if (p) r.sj = (p.arc0[r.ji] ?? 0) + r.ju * ((p.arc0[r.ji + 1] ?? 1) - (p.arc0[r.ji] ?? 0));
      this.writeRows(r);
    }
    this.overMask = 0;
  }

  /** T1000: index of the whole-vein record named `name` (−1 = none). */
  veinIndex(name: string): number {
    for (let v = 0; v < this.veins.length; v++) if ((this.veins[v] as VeinRec).name === name) return v;
    return -1;
  }

  /** T1000: chain segment s (particles s, s+1) of whole vein v → a, b (world); this frame's bed normal → n (zero = no
   *  bed). False once the vein is divided / gone or out of range. Allocation-free. */
  segment(v: number, s: number, a: XYZw, b: XYZw, n: XYZw): boolean {
    const r = this.veins[v];
    if (!r || r.cut >= 0 || r.gone || s < 0 || s >= r.line.k - 1) return false;
    const p = this.world.pos;
    const o = ((this.world.chainStart[r.id] ?? 0) + s) * 3;
    a.x = p[o] ?? 0;
    a.y = p[o + 1] ?? 0;
    a.z = p[o + 2] ?? 0;
    b.x = p[o + 3] ?? 0;
    b.y = p[o + 4] ?? 0;
    b.z = p[o + 5] ?? 0;
    n.x = r.bedNow[0] ?? 0;
    n.y = r.bedNow[1] ?? 0;
    n.z = r.bedNow[2] ?? 0;
    return true;
  }

  /**
   * T923: divide vein `name` at the point of the chain nearest (x, y, z): heart piece keeps its pin and targets and
   * retracts (physics split.heartRetract); the lobe piece hangs from the lobe pin. Event time. False if not a chain
   * vein, already divided, or the cut misses the chain.
   */
  divide(name: string, x: number, y: number, z: number): boolean {
    const r = this.veins.find((q) => q.name === name);
    if (!r || r.cut >= 0) return false;
    const w = this.world;
    const a = w.chainStart[r.id] ?? 0;
    const n = w.chainCount[r.id] ?? 0;
    nearestOnPolyline(w.pos.subarray(a * 3, (a + n) * 3), x, y, z, seg);
    const i = seg[0] ?? 0;
    const raw = (w.arc[a + i] ?? 0) + (seg[1] ?? 0) * ((w.arc[a + i + 1] ?? 0) - (w.arc[a + i] ?? 0));
    // A cut at (or past) an end still divides: kept half a segment inside either end (the stump-plan cut sits close
    // to the junction).
    const lo = 0.5 * (w.arc[a + 1] ?? 0);
    const hi = 1 - 0.5 * (1 - (w.arc[a + n - 2] ?? 1));
    const s = Math.min(hi, Math.max(lo, raw));
    if (!w.split(r.id, s, this.splitOut)) return false;
    r.cut = this.splitOut.s;
    // T995b: every corner of a triangle across the cut pinches onto its side's seam (the band reaches the farthest
    // one), at most seal.bandMaxM.
    r.band[0] = r.band[1] = 0;
    const ts = r.triS;
    if (ts)
      for (let t = 0; t + 1 < ts.length; t += 2) {
        const lo = ts[t] ?? 0;
        const hi = ts[t + 1] ?? 0;
        if (lo < r.cut && hi >= r.cut) {
          r.band[0] = Math.max(r.band[0] ?? 0, r.cut - lo);
          r.band[1] = Math.max(r.band[1] ?? 0, hi - r.cut);
        }
      }
    const bmax = r.len > 0 ? C.seal.bandMaxM / r.len : 0;
    for (let q = 0; q < 2; q++) r.band[q] = Math.min(bmax, (r.band[q] ?? 0) * C.seal.seamK + C.seal.bandEps);
    r.heart = this.splitOut.heart;
    r.lobe = this.splitOut.lobe;
    w.setTargetsEnabled(r.lobe, true); // the lobe stump rides the lobe's pose (see update)
    const c = ((w.chainStart[r.lobe] ?? 0) * 3) | 0; // the lobe piece's cut particle = the fired line
    r.cutRef.set(w.pos.subarray(c, c + 3));
    this.writeRows(r);
    return true;
  }

  /** T923: the specimen (the lobe) is out: divided veins lose their lobe stump, whole veins hanging on a divided one
   *  (the branches) go with it. Returns the names of the veins that went whole. Event time. */
  specimenOut(): string[] {
    const out: string[] = [];
    for (const r of this.veins) {
      const p = this.veins[r.parent];
      if (r.cut >= 0) r.lobeGone = true;
      else if (p && (p.cut >= 0 || p.gone)) {
        r.gone = true;
        out.push(r.name);
      }
      this.writeRows(r);
    }
    return out;
  }

  /** T923: how far each stapled end has moved since the fire (world): heart cut end → out[0..2], lobe → out[3..5].
   *  False when `v` is not divided. */
  cutOffsets(v: number, out: Float64Array): boolean {
    const r = this.veins[v];
    if (!r || r.cut < 0) return false;
    const w = this.world;
    const h = ((w.chainStart[r.heart] ?? 0) + (w.chainCount[r.heart] ?? 1) - 1) * 3;
    const l = (w.chainStart[r.lobe] ?? 0) * 3;
    for (let c = 0; c < 3; c++) {
      out[c] = (w.pos[h + c] ?? 0) - (r.cutRef[c] ?? 0);
      out[3 + c] = (w.pos[l + c] ?? 0) - (r.cutRef[c] ?? 0);
    }
    return true;
  }

  /** Piece `id` sampled at arc smp[0] (clamped to the piece): outputs into smp[1..6]. */
  private samplePiece(id: number): void {
    const w = this.world;
    const a = w.chainStart[id] ?? 0;
    const n = w.chainCount[id] ?? 1;
    const lo = w.arc[a] ?? 0;
    const hi = w.arc[a + n - 1] ?? 1;
    const s = Math.min(hi, Math.max(lo, smp[0] ?? 0));
    let i = 0;
    while (i < n - 2 && (w.arc[a + i + 1] ?? 1) < s) i++;
    const s0 = w.arc[a + i] ?? 0;
    const s1 = w.arc[a + i + 1] ?? 1;
    const u = s1 > s0 ? Math.min(1, Math.max(0, (s - s0) / (s1 - s0))) : 0;
    const p = a + i;
    for (let c = 0; c < 3; c++) {
      const v0 = w.pos[p * 3 + c] ?? 0;
      smp[1 + c] = v0 + ((w.pos[p * 3 + 3 + c] ?? 0) - v0) * u;
    }
    const rf0 = w.radiusFactor[p] ?? 1;
    smp[4] = rf0 + ((w.radiusFactor[p + 1] ?? 1) - rf0) * u;
    const f0 = w.fill[p] ?? 1;
    smp[5] = f0 + ((w.fill[p + 1] ?? 1) - f0) * u;
    const st0 = w.stretch[p] ?? 1;
    smp[6] = st0 + ((w.stretch[p + 1] ?? 1) - st0) * u;
  }

  /** Today's centreline of vein r at arc tsm[0], in the chain's arc space (chord-length fraction of the base pose, as
   *  world.arc and the vertices' aChainS): point k sits at arc0[k]. */
  private sampleTarget(r: VeinRec): void {
    const K = r.line.k;
    const a0 = r.arc0;
    const s = Math.min(1, Math.max(0, tsm[0] ?? 0));
    let k = 0;
    while (k < K - 2 && (a0[k + 1] ?? 1) < s) k++;
    const s0 = a0[k] ?? 0;
    const s1 = a0[k + 1] ?? 1;
    const u = s1 > s0 ? Math.min(1, Math.max(0, (s - s0) / (s1 - s0))) : 0;
    const t = r.tgt;
    for (let c = 0; c < 3; c++) {
      const v0 = t[k * 3 + c] ?? 0;
      tsm[1 + c] = v0 + ((t[k * 3 + 3 + c] ?? 0) - v0) * u;
    }
  }

  /**
   * Per frame (colliders already set on world.colliders): targets + pins from the channel values, step(dt), write the
   * texture rows of visible veins. Returns true when a texel changed (upload needed). Allocation-free.
   */
  update(dt: number, values: ArrayLike<number>, heartbeat: number): boolean {
    const w = this.world;
    const g = this.grasp;
    const gx = g[0] ?? 0, gy = g[1] ?? 0, gz = g[2] ?? 0; // prettier-ignore
    const ox = g[3] ?? 0, oy = g[4] ?? 0, oz = g[5] ?? 0; // prettier-ignore
    const pulling = ox !== 0 || oy !== 0 || oz !== 0;
    const tgtW = w.target;
    for (let v = 0; v < this.veins.length; v++) {
      const r = this.veins[v] as VeinRec;
      const t = r.tgt;
      const K = r.line.k;
      blendCentreline(r.line, values, t, r.map);
      // Rest length = the shape-key pose's, floored (a lengthened pose is not strain; a shortened one leaves slack, bowed
      // into the targets by slackBow); strain = what the grasp-and-pull adds on top.
      // Split pieces: the pose sampled at their particles' arcs (the heart piece's cut end sits at its retracted arc,
      // so the retraction is kept while the pose keeps changing).
      if (r.cut < 0) {
        w.setRestPose(r.id, t);
        this.bedFrame(r);
        const cl = r.clr;
        if (cl) {
          // T994b: this frame's sheet clearance, blended like the centreline (blendCentreline).
          const cn = r.clrNow;
          for (let k = 0; k < K; k++) cn[k] = cl[k] ?? 0;
          for (let j = 0; j < r.map.length; j++) {
            const ix = r.map[j] ?? -1;
            const wj = ix >= 0 ? (values[ix] ?? 0) : 0;
            if (wj !== 0)
              for (let k = 0; k < K; k++)
                cn[k] = (cn[k] ?? 0) + wj * ((cl[(j + 1) * K + k] ?? 0) - (cl[k] ?? 0));
          }
        }
        this.slackBow(r);
      } else {
        this.restFromPose(r, r.heart);
        this.restFromPose(r, r.lobe);
      }
      if (pulling)
        for (let k = 0; k < K; k++) {
          // Today's mesh: the shader's grasp offset × falloff (graspFalloff inlined: doubles passed to a non-inlined
          // call are boxed).
          const o = k * 3;
          const dx = (t[o] ?? 0) - gx, dy = (t[o + 1] ?? 0) - gy, dz = (t[o + 2] ?? 0) - gz; // prettier-ignore
          const gt = Math.min(1, Math.max(0, Math.sqrt(dx * dx + dy * dy + dz * dz) / (g[6] || 1e-9)));
          const f = 1 - gt * gt * (3 - 2 * gt);
          t[o] = (t[o] ?? 0) + ox * f;
          t[o + 1] = (t[o + 1] ?? 0) + oy * f;
          t[o + 2] = (t[o + 2] ?? 0) + oz * f;
        }
      // Heart end: rides the parent chain's deviation at the junction, else the heart side's pulse.
      const p = r.parent >= 0 ? this.veins[r.parent] : undefined;
      let hx = t[0] ?? 0, hy = t[1] ?? 0, hz = t[2] ?? 0; // prettier-ignore
      if (p) {
        smp[0] = tsm[0] = r.sj;
        this.samplePiece(p.cut < 0 ? p.id : r.sj < p.cut ? p.heart : p.lobe); // (pieceOf, inlined: no boxed s)
        this.sampleTarget(p);
        hx += (smp[1] ?? 0) - (tsm[1] ?? 0);
        hy += (smp[2] ?? 0) - (tsm[2] ?? 0);
        hz += (smp[3] ?? 0) - (tsm[3] ?? 0);
      } else {
        const a = r.heartPulse * heartbeat * C.heartPinPulseGain;
        hx += (r.heartNormal[0] ?? 0) * a;
        hy += (r.heartNormal[1] ?? 0) * a;
        hz += (r.heartNormal[2] ?? 0) * a;
      }
      const heartId = r.cut < 0 ? r.id : r.heart;
      anc[0] = hx;
      anc[1] = hy;
      anc[2] = hz;
      w.setAnchorAt(heartId, END_FIRST, anc, 0);
      // T994: the other tied points sit on the parent chain's particles (the junction is one piece of tissue). Never
      // the cut particle of a divided branch's heart piece.
      if (p && r.pins.length) {
        const pid = p.cut < 0 ? p.id : p.lobe;
        const pa = w.chainStart[pid] ?? 0;
        const off = p.cut < 0 ? 0 : (w.chainCount[p.id] ?? 0) - (w.chainCount[pid] ?? 0); // lobe piece 0 = cut
        const hn = (w.chainCount[heartId] ?? 0) - (r.cut < 0 ? 0 : 1);
        for (let q = 0; q + 1 < r.pins.length; q += 2) {
          const i = r.pins[q] ?? 0;
          const j = (r.pins[q + 1] ?? 0) - off;
          if (i < hn && j >= (p.cut < 0 ? 0 : 1) && j < (w.chainCount[pid] ?? 0))
            w.setAnchorAt(heartId, i, w.pos, (pa + j) * 3);
        }
      }
      // Lobe end: moves with the lobe tissue around it (the same grasp offset the shader gives it).
      const L = (K - 1) * 3;
      w.setAnchorAt(r.cut < 0 ? r.id : r.lobe, END_LAST, t, L);
      // Soft targets: today's centreline + the heart pin's offset fading along the arc (in proportion to the posed arc
      // length): a branch follows its trunk junction, the heartbeat fades toward the lobe. A pull that draws the vein
      // out beyond its pose (grasp-and-pull) is strain: thinner, paler. No contact → today's centreline. After a
      // split only the heart piece has targets (sampled at its particles' arcs); the lobe stump hangs free.
      const hx0 = hx - (t[0] ?? 0), hy0 = hy - (t[1] ?? 0), hz0 = hz - (t[2] ?? 0); // prettier-ignore
      if (r.cut >= 0) {
        let posedLen = 0;
        for (let k = 1; k < K; k++) {
          const o = k * 3;
          const dx = (t[o] ?? 0) - (t[o - 3] ?? 0), dy = (t[o + 1] ?? 0) - (t[o - 2] ?? 0), dz = (t[o + 2] ?? 0) - (t[o - 1] ?? 0); // prettier-ignore
          posedLen += Math.sqrt(dx * dx + dy * dy + dz * dz);
        }
        // Both stumps keep soft targets on today's centreline at their arcs: the heart stump stays low on its pin;
        // the lobe stump rides the lobe (its pose) with a free, sagging cut end. (A target-free lobe stump hung
        // under gravity over-stretches in the small-steps solver: a pale ribbon.)
        // T995: the heart stump's cut end settles toward the bed (seal.heartDropM along slack.depthSign × this vein's
        // last bed normal), easing in from its heart pin (s²): it draws back and stays low. No bed: no drop.
        // (Hook: the T994b sheet ceiling never holds a stump (split particles start with ceilOn 0); were the fascia over
        // an intact stretch to keep a stump down, its ceiling would be laid here, per piece.)
        const dk = (C.seal.heartDropM * C.slack.depthSign) / Math.max(1e-6, r.cut * r.cut);
        const dx = (r.bedNow[0] ?? 0) * dk, dy = (r.bedNow[1] ?? 0) * dk, dz = (r.bedNow[2] ?? 0) * dk; // prettier-ignore
        for (let q = 0; q < 2; q++) {
          const id = q === 0 ? heartId : r.lobe;
          const a = w.chainStart[id] ?? 0;
          const n = w.chainCount[id] ?? 0;
          // The lobe stump's cut end springs back toward the lobe (seal.lobeRetract), fading to 0 at the lobe pin.
          // (metres → arc on the current pose: the posed vein can be twice its rest length)
          const lr = q === 1 && posedLen > 0 ? C.seal.lobeRetract / posedLen : 0;
          for (let i = 0; i < n; i++) {
            const s = w.arc[a + i] ?? 0;
            tsm[0] = lr > 0 ? s + lr * (1 - (s - r.cut) / Math.max(1e-6, 1 - r.cut)) : s;
            this.sampleTarget(r);
            const f = q === 0 ? 1 - s : 0;
            const d = q === 0 ? s * s : 0;
            const tp = (a + i) * 3;
            tgtW[tp] = (tsm[1] ?? 0) + hx0 * f + dx * d;
            tgtW[tp + 1] = (tsm[2] ?? 0) + hy0 * f + dy * d;
            tgtW[tp + 2] = (tsm[3] ?? 0) + hz0 * f + dz * d;
          }
        }
        continue;
      }
      // T994: the slack bow (slackBow) is laid on today's centreline over the free span (from the last tied point on);
      // then free particles take their target at their own load-time arc fraction of that bowed span, not at the
      // pose's point k: the pose may gather or spread its points, the chain keeps its ring spacing, so its targets
      // never pull it lengthwise (strain stays what a pull adds).
      const j0 = r.bowFrom;
      cum[0] = 0;
      for (let k = 1; k < K; k++) {
        const o = k * 3;
        const dx = (t[o] ?? 0) - (t[o - 3] ?? 0), dy = (t[o + 1] ?? 0) - (t[o - 2] ?? 0), dz = (t[o + 2] ?? 0) - (t[o - 1] ?? 0); // prettier-ignore
        cum[k] = (cum[k - 1] ?? 0) + Math.sqrt(dx * dx + dy * dy + dz * dz);
      }
      const pj = cum[j0] ?? 0;
      const bt = r.bowTo;
      const pspan = (cum[bt] ?? 0) - pj;
      const A = r.bow[0] ?? 0;
      for (let k = 0; k < K; k++) {
        // T994b: sin² profile: the bow leaves and rejoins the pose tangentially (a truncated bow ends mid-vein).
        const sv = k > j0 && k < bt && pspan > 0 ? Math.sin((Math.PI * ((cum[k] ?? 0) - pj)) / pspan) : 0;
        const b = A * sv * sv;
        for (let c = 0; c < 3; c++) bowed[k * 3 + c] = (t[k * 3 + c] ?? 0) + b * (r.bow[1 + c] ?? 0);
      }
      cum[0] = 0;
      for (let k = 1; k < K; k++) {
        const o = k * 3;
        const dx = (bowed[o] ?? 0) - (bowed[o - 3] ?? 0), dy = (bowed[o + 1] ?? 0) - (bowed[o - 2] ?? 0), dz = (bowed[o + 2] ?? 0) - (bowed[o - 1] ?? 0); // prettier-ignore
        cum[k] = (cum[k - 1] ?? 0) + Math.sqrt(dx * dx + dy * dy + dz * dz);
      }
      const arcLen = cum[K - 1] ?? 0;
      const arcJ = cum[j0] ?? 0;
      const a0j = r.arc0[j0] ?? 0;
      const ts = w.chainStart[r.id] ?? 0;
      // A branch's free span starts where its last tied particle actually is (on the trunk chain), fading out toward
      // the lobe end (the trunk's own heart offset plays that part for the trunk).
      const jp = (ts + j0) * 3;
      const jx = j0 > 0 ? (w.pos[jp] ?? 0) - (t[j0 * 3] ?? 0) : hx0;
      const jy = j0 > 0 ? (w.pos[jp + 1] ?? 0) - (t[j0 * 3 + 1] ?? 0) : hy0;
      const jz = j0 > 0 ? (w.pos[jp + 2] ?? 0) - (t[j0 * 3 + 2] ?? 0) : hz0;
      let q = j0;
      // T994b: the sheet ceiling (free particles of a whole vein under the fascia; off while stapler jaws are on).
      const capOn = r.clr !== null && !this.jawOn;
      const nbx = r.bedNow[0] ?? 0, nby = r.bedNow[1] ?? 0, nbz = r.bedNow[2] ?? 0; // prettier-ignore
      const SC = C.sheet;
      for (let k = 0; k < K; k++) {
        w.ceilOn[ts + k] = 0;
        w.targetScale[ts + k] = r.bedScale[k] ?? 1; // T1000: bed tie per segment state
        const tp = (ts + k) * 3; // = setTarget, written in place (no boxed double arguments)
        let px = bowed[k * 3] ?? 0, py = bowed[k * 3 + 1] ?? 0, pz = bowed[k * 3 + 2] ?? 0; // prettier-ignore
        let ex = hx0, ey = hy0, ez = hz0; // prettier-ignore
        let fade = 1 - (arcLen > 0 ? (cum[k] ?? 0) / arcLen : k / (K - 1));
        if (k > j0 && a0j < 1) {
          const f = ((r.arc0[k] ?? 1) - a0j) / (1 - a0j);
          const s = arcJ + f * (arcLen - arcJ);
          while (q < K - 2 && (cum[q + 1] ?? 0) < s) q++;
          const c0 = cum[q] ?? 0;
          const c1 = cum[q + 1] ?? 0;
          const u = c1 > c0 ? Math.min(1, Math.max(0, (s - c0) / (c1 - c0))) : 0;
          const o = q * 3;
          px = (bowed[o] ?? 0) + ((bowed[o + 3] ?? 0) - (bowed[o] ?? 0)) * u;
          py = (bowed[o + 1] ?? 0) + ((bowed[o + 4] ?? 0) - (bowed[o + 1] ?? 0)) * u;
          pz = (bowed[o + 2] ?? 0) + ((bowed[o + 5] ?? 0) - (bowed[o + 2] ?? 0)) * u;
          ex = jx;
          ey = jy;
          ez = jz;
          fade = j0 > 0 ? 1 - f : 1 - s / (arcLen || 1);
          if (capOn && r.sheetOpen[k] !== 1) {
            // Today's centreline (unbowed, + the pin offset) and clearance at the same posed arc: n·x ≤ n·ref +
            // max(floor, c − r).
            const cq = r.clrNow[q] ?? SC.coverM;
            const cv = cq + ((r.clrNow[q + 1] ?? SC.coverM) - cq) * u;
            if (cv < COVERED) {
              const rx = (t[o] ?? 0) + ((t[o + 3] ?? 0) - (t[o] ?? 0)) * u + ex * fade;
              const ry = (t[o + 1] ?? 0) + ((t[o + 4] ?? 0) - (t[o + 1] ?? 0)) * u + ey * fade;
              const rz = (t[o + 2] ?? 0) + ((t[o + 5] ?? 0) - (t[o + 2] ?? 0)) * u + ez * fade;
              const rad = (r.line.restRadius[k] ?? r.radius) * SC.radiusFrac;
              const cp = (ts + k) * 4;
              w.ceil[cp] = nbx;
              w.ceil[cp + 1] = nby;
              w.ceil[cp + 2] = nbz;
              w.ceil[cp + 3] = nbx * rx + nby * ry + nbz * rz + Math.max(SC.floorM, cv - rad);
              w.ceilOn[ts + k] = k < K - 1 ? 1 : 0;
            }
          }
        }
        tgtW[tp] = px + ex * fade;
        tgtW[tp + 1] = py + ey * fade;
        tgtW[tp + 2] = pz + ez * fade;
      }
    }
    if (this.timed) {
      // performance.now() returns a heap number in V8 (16 B per call): timing is opt-in (stats()), off in normal use.
      const t0 = performance.now();
      w.step(dt);
      const ms = performance.now() - t0;
      const tm = this.timing;
      tm[0] = ms;
      tm[1] = (tm[1] ?? 0) + ((tm[1] ?? 0) === 0 ? ms : C.timingAlpha * (ms - (tm[1] ?? 0)));
    } else w.step(dt);
    let changed = false;
    for (let v = 0; v < this.veins.length; v++) {
      const r = this.veins[v] as VeinRec;
      this.checkStretch(r, v, dt);
      if (r.visible && this.writeRows(r)) changed = true;
    }
    return changed;
  }

  /** T994: this frame's bed normal: the load-time one turned by the shortest arc from the load-time chord of the free
   *  span to today's (q = (a × b, 1 + a·b) normalised; v' = v + 2w(q×v) + 2q×(q×v)) → r.bedNow (slackBow bows in
   *  the plane ⟂ it). */
  private bedFrame(r: VeinRec): void {
    turnBed(r.tgt, r.bowFrom * 3, (r.line.k - 1) * 3, r.natChord, r.bed, r.bedNow);
  }

  /**
   * T994: when this frame's pose (r.tgt, before any grasp offset) is shorter than the chain's rest length (the
   * minLengthFrac floor), the soft targets get a bow: + A·sin²(π s)·n (T994b; was sin), n ⟂ the heart → lobe chord (toward the pose's own
   * bulge plus the load-time shape's), A chosen so the bowed targets are as long as the chain. Targets and length then
   * agree: the slack is one gentle curve, not a vein pushed into a short path (which crumples). r.bow = [A, n]. T994b:
   * in the bed, n is sideways only up to slack.latMaxM of amplitude; past it n tilts toward the bed (under the fascia).
   */
  private slackBow(r: VeinRec): void {
    const t = r.tgt;
    const K = r.line.k;
    const floor = physicsConfig.chain.minLengthFrac;
    const j0 = r.bowFrom;
    let lp = 0;
    let ln = 0;
    segs[j0] = 0;
    for (let k = j0; k < K - 1; k++) {
      const o = k * 3;
      const l = Math.sqrt(((t[o + 3] ?? 0) - (t[o] ?? 0)) ** 2 + ((t[o + 4] ?? 0) - (t[o + 1] ?? 0)) ** 2 + ((t[o + 5] ?? 0) - (t[o + 2] ?? 0)) ** 2); // prettier-ignore
      segs[k + 1] = lp += l; // cumulative posed arc (from j0) at point k + 1
      ln += r.segN[k] ?? 0;
    }
    const lr = floor * ln; // the chain's free rest length when the pose is shorter (ChainWorld.setRestPose)
    r.bow[0] = 0;
    if (!(lr > lp * (1 + C.bowMinSlack)) || lp <= 0) return;
    // T994b: the bow spans the sheet-covered run from j0 (when it is long enough), else the whole free span.
    let bt = K - 1;
    if (r.clr) {
      let kc = j0;
      while (kc + 1 < K - 1 && (r.clrNow[kc + 1] ?? COVERED) < COVERED) kc++;
      if (kc - j0 >= C.slack.minCoveredPts) bt = kc;
    }
    r.bowTo = bt;
    const lb = segs[bt] ?? lp;
    // Direction: pose bulge + load-time bulge, minus their part along the chord.
    const L = (K - 1) * 3;
    const J = j0 * 3;
    const cx = (t[L] ?? 0) - (t[J] ?? 0), cy = (t[L + 1] ?? 0) - (t[J + 1] ?? 0), cz = (t[L + 2] ?? 0) - (t[J + 2] ?? 0); // prettier-ignore
    let mx = r.natBulge[0] ?? 0, my = r.natBulge[1] ?? 0, mz = r.natBulge[2] ?? 0; // prettier-ignore
    const nf = K - j0;
    for (let k = j0; k < K; k++) {
      mx += (t[k * 3] ?? 0) / nf;
      my += (t[k * 3 + 1] ?? 0) / nf;
      mz += (t[k * 3 + 2] ?? 0) / nf;
    }
    mx -= 0.5 * ((t[J] ?? 0) + (t[L] ?? 0));
    my -= 0.5 * ((t[J + 1] ?? 0) + (t[L + 1] ?? 0));
    mz -= 0.5 * ((t[J + 2] ?? 0) + (t[L + 2] ?? 0));
    const cc = cx * cx + cy * cy + cz * cz || 1e-30;
    const f = (mx * cx + my * cy + mz * cz) / cc;
    mx -= f * cx;
    my -= f * cy;
    mz -= f * cz;
    let bx = r.bedNow[0] ?? 0, by = r.bedNow[1] ?? 0, bz = r.bedNow[2] ?? 0; // prettier-ignore
    const inBed = bx !== 0 || by !== 0 || bz !== 0;
    if (inBed) {
      // In the bed: the direction ⟂ both the chord and the bed normal, on the side the bulge leans to (a bow off the bed
      // would lift the vein through the tissue over it).
      let dx = by * cz - bz * cy, dy = bz * cx - bx * cz, dz = bx * cy - by * cx; // prettier-ignore
      const dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dl > 1e-12) {
        const sg = dx * mx + dy * my + dz * mz < 0 ? -1 / dl : 1 / dl;
        dx *= sg;
        dy *= sg;
        dz *= sg;
        mx = dx;
        my = dy;
        mz = dz;
      }
    }
    let ml = Math.sqrt(mx * mx + my * my + mz * mz);
    if (ml < 1e-9) {
      // No bulge to follow: any direction ⟂ the chord.
      mx = cy;
      my = -cx;
      mz = 0;
      ml = Math.sqrt(mx * mx + my * my) || 1;
    }
    mx /= ml;
    my /= ml;
    mz /= ml;
    // T994b: the bed normal off the chord, toward the bed (slack.depthSign): where the slack goes past latMaxM.
    const fb = (bx * cx + by * cy + bz * cz) / cc;
    bx = (bx - fb * cx) * C.slack.depthSign;
    by = (by - fb * cy) * C.slack.depthSign;
    bz = (bz - fb * cz) * C.slack.depthSign;
    const bl = Math.sqrt(bx * bx + by * by + bz * bz);
    let wl = 1; // lateral share of the direction (cos), the rest along the bed normal
    let wd = 0;
    let A = 0;
    for (let pass = 0; pass < 2; pass++) {
      const ux = mx * wl + (bl > 1e-12 ? (bx / bl) * wd : 0);
      const uy = my * wl + (bl > 1e-12 ? (by / bl) * wd : 0);
      const uz = mz * wl + (bl > 1e-12 ? (bz / bl) * wd : 0);
      // Bisection on A: length of the bowed polyline = lr.
      let lo = 0;
      let hi = lr;
      for (let it = 0; it < C.bowIterations; it++) {
        const Am = 0.5 * (lo + hi);
        let len = 0;
        let b0 = 0;
        for (let k = j0; k < K - 1; k++) {
          const o = k * 3;
          const sv = k + 1 < bt ? Math.sin((Math.PI * (segs[k + 1] ?? 0)) / lb) : 0;
          const b1 = Am * sv * sv;
          const db = b1 - b0;
          b0 = b1;
          const dx = (t[o + 3] ?? 0) - (t[o] ?? 0) + db * ux;
          const dy = (t[o + 4] ?? 0) - (t[o + 1] ?? 0) + db * uy;
          const dz = (t[o + 5] ?? 0) - (t[o + 2] ?? 0) + db * uz;
          len += Math.sqrt(dx * dx + dy * dy + dz * dz);
        }
        if (len < lr) lo = Am;
        else hi = Am;
      }
      A = 0.5 * (lo + hi);
      r.bow[1] = ux;
      r.bow[2] = uy;
      r.bow[3] = uz;
      if (pass > 0 || !inBed || bl <= 1e-12 || A <= C.slack.latMaxM) break;
      wl = C.slack.latMaxM / A; // sideways up to latMaxM, the rest into the bed
      wd = Math.sqrt(1 - wl * wl);
    }
    r.bow[0] = A;
  }

  /** Rest shape of split piece `id` = vein r's shape-key pose (r.tgt before the grasp offset) at its particles' arcs. */
  private restFromPose(r: VeinRec, id: number): void {
    const w = this.world;
    const a = w.chainStart[id] ?? 0;
    const n = Math.min(w.chainCount[id] ?? 0, restXyz.length / 3);
    for (let i = 0; i < n; i++) {
      tsm[0] = w.arc[a + i] ?? 0;
      this.sampleTarget(r);
      restXyz[i * 3] = tsm[1] ?? 0;
      restXyz[i * 3 + 1] = tsm[2] ?? 0;
      restXyz[i * 3 + 2] = tsm[3] ?? 0;
    }
    w.setRestPose(id, restXyz);
  }

  /** T923 over-stretch: the first frame a particle of `r` passes the limit raises overVein (re-armed below rearm). */
  private checkStretch(r: VeinRec, v: number, dt: number): void {
    const w = this.world;
    let m = 0;
    let at = -1;
    for (let q = 0; q < 2; q++) {
      const id = r.cut < 0 ? (q === 0 ? r.id : -1) : q === 0 ? r.heart : r.lobe;
      if (id < 0) continue;
      const a = w.chainStart[id] ?? 0;
      const n = w.chainCount[id] ?? 0;
      for (let p = a; p < a + n; p++)
        if ((w.stretch[p] ?? 1) > m) {
          m = w.stretch[p] ?? 1;
          at = p;
        }
    }
    if (r.over) {
      if (m < C.overstretch.rearm) r.over = false;
      return;
    }
    if (this.jawOn) {
      r.overT = 0; // stapler jaws squeezing the vessel: intended, never a tear
      return;
    }
    // Sustained only: a pose jump (case reset, seek, a fast morph tween) stretches the lagging chain for a few frames.
    if (m <= C.overstretch.stretch || at < 0) {
      r.overT = 0;
      return;
    }
    r.overT += dt;
    if (r.overT < C.overstretch.holdS) return;
    r.overT = 0;
    r.over = true;
    this.overMask |= 1 << v;
    for (let c = 0; c < 3; c++) this.overAt[v * 3 + c] = w.pos[at * 3 + c] ?? 0;
  }

  /** Texture rows of one vein from the solver outputs; true when a texel changed by more than uploadEpsilon. */
  private writeRows(r: VeinRec): boolean {
    const K = r.line.k;
    const d = this.data;
    const rowLen = CHAIN_TEX_W * 4;
    const base = r.row * ROWS * rowLen;
    const h = 0.5 / (K - 1); // half-step for the tangents
    const sets = r.cut < 0 ? 1 : 2;
    let changed = false;
    for (let set = 0; set < sets; set++) {
      for (let k = 0; k < K; k++) {
        const s0 = k / (K - 1);
        // Heart set: arcs up to the cut; lobe set: from the cut on.
        const s = r.cut < 0 ? s0 : set === 0 ? Math.min(s0, r.cut) : Math.max(s0, r.cut);
        const id = r.cut < 0 ? r.id : set === 0 ? r.heart : r.lobe;
        smp[0] = s - h;
        this.samplePiece(id);
        let cx = smp[1] ?? 0, cy = smp[2] ?? 0, cz = smp[3] ?? 0; // prettier-ignore
        smp[0] = s + h;
        this.samplePiece(id);
        cx = (smp[1] ?? 0) - cx;
        cy = (smp[2] ?? 0) - cy;
        cz = (smp[3] ?? 0) - cz;
        tsm[0] = s - h;
        this.sampleTarget(r);
        let tx = tsm[1] ?? 0, ty = tsm[2] ?? 0, tz = tsm[3] ?? 0; // prettier-ignore
        tsm[0] = s + h;
        this.sampleTarget(r);
        tx = (tsm[1] ?? 0) - tx;
        ty = (tsm[2] ?? 0) - ty;
        tz = (tsm[3] ?? 0) - tz;
        let l = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
        cx /= l;
        cy /= l;
        cz /= l;
        l = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
        tx /= l;
        ty /= l;
        tz /= l;
        smp[0] = s;
        this.samplePiece(id);
        tsm[0] = s;
        this.sampleTarget(r);
        texel[0] = smp[1] ?? 0;
        texel[1] = smp[2] ?? 0;
        texel[2] = smp[3] ?? 0;
        // Pinned ends keep their calibre (they are fixed into the atrium / the lobe): thinning tapers in over one
        // segment.
        texel[3] = k === 0 || k === K - 1 ? 1 : Math.max(C.minRadiusFactor, (smp[4] ?? 1) ** C.thinGain);
        if (r.gone || (set === 1 && r.lobeGone)) texel[3] = 0; // left with the specimen: collapsed, not drawn
        texel[4] = tsm[1] ?? 0;
        texel[5] = tsm[2] ?? 0;
        texel[6] = tsm[3] ?? 0;
        texel[7] = smp[5] ?? 1; // (stapled ends: sealed flat per vertex in the shader, uChainSeal)
        // arcQuat(t, c) inlined (doubles passed to a non-inlined call are boxed).
        const qw = 1 + tx * cx + ty * cy + tz * cz;
        if (qw < 1e-6) {
          texel[8] = texel[9] = texel[10] = 0;
          texel[11] = 1;
        } else {
          const qx = ty * cz - tz * cy;
          const qy = tz * cx - tx * cz;
          const qz = tx * cy - ty * cx;
          const ql = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw);
          texel[8] = qx / ql;
          texel[9] = qy / ql;
          texel[10] = qz / ql;
          texel[11] = qw / ql;
        }
        texel[12] = cx;
        texel[13] = cy;
        texel[14] = cz;
        texel[15] = Math.min(1, Math.max(0, ((smp[6] ?? 1) - 1) / C.strain.range));
        for (let row = 0; row < 4; row++) {
          const o = base + (set * 4 + row) * rowLen + k * 4;
          for (let c = 0; c < 4; c++) {
            const nv = texel[row * 4 + c] ?? 0;
            if (Math.abs((d[o + c] ?? 0) - nv) > C.uploadEpsilon) {
              d[o + c] = nv;
              changed = true;
            }
          }
        }
      }
    }
    const o = base + SPLIT_ROW * rowLen;
    const cut = r.cut < 0 ? NO_CUT : r.cut;
    // T995b: seam bands (heart, lobe; 0 while whole), sealed span and pinch ramp (arc) for the shader; Math.fround:
    // the texture holds float32.
    const bh = r.cut < 0 ? 0 : Math.fround(r.band[0] ?? 0);
    const bl = r.cut < 0 ? 0 : Math.fround(r.band[1] ?? 0);
    const seal = Math.fround(Math.max(C.seal.arc, r.len > 0 ? C.seal.flatM / r.len : 0));
    const ramp = Math.fround(r.len > 0 ? C.seal.rampM / r.len : 0);
    if (
      d[o] !== cut ||
      d[o + 1] !== K ||
      d[o + 2] !== bh ||
      d[o + 3] !== bl ||
      d[o + 4] !== seal ||
      d[o + 5] !== ramp
    ) {
      d[o] = cut;
      d[o + 1] = K; // T993: this vein's K (native point count) for the shader
      d[o + 2] = bh;
      d[o + 3] = bl;
      d[o + 4] = seal;
      d[o + 5] = ramp;
      changed = true;
    }
    return changed;
  }

  /**
   * Upper bound (m) of how far any vertex of the veins sits from its morph-only position: centreline deviation +
   * rest radius × (cross-section scale change + frame rotation angle). Diagnostics / tests.
   */
  maxVertexDeviation(): number {
    const d = this.data;
    const rowLen = CHAIN_TEX_W * 4;
    let best = 0;
    for (const r of this.veins) {
      for (let set = 0; set < (r.cut < 0 ? 1 : 2); set++) {
        const base = r.row * ROWS * rowLen + set * 4 * rowLen;
        for (let k = 0; k < r.line.k; k++) {
          const o = base + k * 4;
          const dev = Math.hypot(
            (d[o] ?? 0) - (d[o + rowLen] ?? 0),
            (d[o + 1] ?? 0) - (d[o + rowLen + 1] ?? 0),
            (d[o + 2] ?? 0) - (d[o + rowLen + 2] ?? 0),
          );
          const rf = d[o + 3] ?? 1;
          const fill = d[o + rowLen + 3] ?? 1;
          const scale = Math.max(
            Math.abs(1 - rf * fill),
            Math.abs(rf * (1 + C.flattenWiden * (1 - fill)) - 1),
          );
          const angle = 2 * Math.acos(Math.min(1, Math.abs(d[o + 2 * rowLen + 3] ?? 1)));
          best = Math.max(best, dev + (r.line.restRadius[k] ?? 0) * (scale + angle));
        }
      }
    }
    return best;
  }

  maxStretch(): number {
    let m = 0;
    const w = this.world;
    for (const r of this.veins)
      for (const id of r.cut < 0 ? [r.id] : [r.heart, r.lobe]) {
        const a = w.chainStart[id] ?? 0;
        for (let p = a; p < a + (w.chainCount[id] ?? 0); p++) m = Math.max(m, w.stretch[p] ?? 1);
      }
    return m;
  }
}

// ── Scene wiring ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface VeinChainDeps {
  root: Object3D;
  /** Channel values of this frame (morphs.ts MorphBindings.values, CHANNELS order). */
  values: () => ArrayLike<number> | null;
  heartbeat: () => number;
  grasp: {
    uGraspPoint: { value: Vector3 };
    uGraspOffset: { value: Vector3 };
    uGraspRadius: { value: number };
  };
  /** Instruments root (tool groups `instrument_<id>` + held clones: position = tip, +Z toward the tip). */
  instruments: () => Object3D | null;
  /** materials.ts setChainRow: per-mesh row + 1 (0 = off). */
  setRow: (mesh: Mesh, row: number) => void;
}

export interface VeinChainStats {
  /** Solver timing is on (it starts with the first stats() call). */
  timing: boolean;
  /** Particles of the first vein (its native K, T993; each vein has its own). */
  k: number;
  veins: string[];
  solverMsAvg: number;
  solverMsLast: number;
  maxDisplacementMm: number;
  stretchMax: number;
  enabled: boolean;
  /** World grasp-and-pull point the chain saw last frame. */
  graspPoint: number[];
}

export interface VeinChain {
  readonly core: VeinChainCore;
  /** Frame loop, after morphs and M4. Allocation-free. */
  update(now: number): void;
  /** Render the veins from the chain (true) or as today's morph-only mesh (false); the solver keeps running. */
  setEnabled(on: boolean): void;
  /** T923: world axis the cross-section flattens along (the jaw closing normal). */
  setFlattenAxis(x: number, y: number, z: number): void;
  /** Test/debug: a sphere collider held until pushTest(…, 0). */
  pushTest(x: number, y: number, z: number, r: number): void;
  /** Test/debug: hold a grasp-and-pull (world point, offset) on the shared grasp uniforms every frame; null = let go. */
  pullTest(point: readonly number[] | null, offset?: readonly number[]): void;
  /** Test/debug: chain particle / target i of vein v (world). */
  point(v: number, i: number): { chain: number[]; target: number[] };
  /** Diagnostics; the first call switches the solver timing on (performance.now allocates, so it is opt-in). */
  stats(): VeinChainStats;
  /** T923: `name` is a chain-rendered vein (its division is a chain split, not clipping planes / stump pieces). */
  isChainVein(name: string): boolean;
  /** T923: stapler jaws on a chain vein this frame (world): centre, closing direction u, jaw direction v (heel → tip),
   *  half the opening between the jaw faces (0 = closed). Colliders + the jaw region (fill → flat between them);
   *  `jawOff()` when the jaws leave. */
  setJaw(c: Vector3, u: Vector3, v: Vector3, gap: number): void;
  jawOff(): void;
  /** T923 stapler fire: split `name` at the chain point nearest `p`; the stapled ends flatten along `jawNormal`. */
  divide(name: string, p: Vector3, jawNormal: Vector3): boolean;
  /** T923b: where the chain of `name` passes nearest `p` (world): the point → outPoint, the unit tangent toward the
   *  heart end → outAxis; returns the vein's mean radius (0 = not a whole chain vein). The staple line is laid here. */
  cutFrame(name: string, p: Vector3, outPoint: Vector3, outAxis: Vector3): number;
  /** T923: offsets (world) of the heart / lobe stapled ends since the fire → out[0..2] / out[3..5]; false if whole. */
  cutOffsets(name: string, out: Float64Array): boolean;
  /** T923: new practice run: every chain vein whole again. */
  reset(): void;
  /** T923: the lobe is out: divided veins drop their lobe stump; returns the whole veins that left with it. */
  specimenOut(): string[];
  /** T923: called once per over-stretch episode (vein name, world point): the existing bleed + complication. */
  onOverstretch: ((name: string, p: Vector3) => void) | null;
}

const up = new Vector3();
const tip = new Vector3();
// T995b stapled-end frames (cutOffsets → staples followFrame): tangent, flat axis, binormal; rest / now bases.
const fT = new Vector3();
const fF = new Vector3();
const fB = new Vector3();
const fM0 = new Matrix4();
const fM1 = new Matrix4();
const fQ = new Quaternion();

/** T995b: basis (t, flat axis ⟂ t, t × f) of a stapled end with unit tangent (x, y, z) into m; false if degenerate. */
function endBasis(x: number, y: number, z: number, flat: Vector3, m: Matrix4): boolean {
  fT.set(x, y, z);
  if (fT.lengthSq() < 1e-18) return false;
  fT.normalize();
  fF.copy(flat).addScaledVector(fT, -flat.dot(fT));
  if (fF.lengthSq() < 1e-12) return false;
  fF.normalize();
  fB.crossVectors(fT, fF);
  m.makeBasis(fT, fF, fB);
  return true;
}

function shown(o: Object3D | null): boolean {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** Load time: chains for every manifest centreline vein in `root` (fitted by loadingStages), attribute + rows. */
export function buildVeinChain(d: VeinChainDeps): VeinChain | null {
  const specs: VeinSpec[] = [];
  const meshes: Mesh[] = [];
  for (const [name, spec] of centrelineVeins()) {
    const line = getVeinCentreline(name);
    const mesh = d.root.getObjectByName(name) as Mesh | undefined;
    if (!line || !mesh?.isMesh) continue;
    const geo = mesh.geometry as BufferGeometry;
    if (geo.getAttribute('position').count !== line.vertexS.length) continue;
    if (line.k > CHAIN_TEX_W) {
      console.warn(`[veins] ${name}: ${line.k} points > chain texture width ${CHAIN_TEX_W}; morph-only`);
      continue;
    }
    geo.setAttribute(CHAIN_S_ATTR, new Float32BufferAttribute(line.vertexS, 1));
    // T995b: each triangle's arc range (the seam bands at a cut).
    const ix = geo.index?.array;
    const vs = line.vertexS;
    const triS = new Float32Array(ix ? Math.floor(ix.length / 3) * 2 : 0);
    if (ix)
      for (let t = 0; t + 2 < ix.length; t += 3) {
        const a = vs[ix[t] ?? 0] ?? 0, b = vs[ix[t + 1] ?? 0] ?? 0, c = vs[ix[t + 2] ?? 0] ?? 0; // prettier-ignore
        triS[(t / 3) * 2] = Math.min(a, b, c);
        triS[(t / 3) * 2 + 1] = Math.max(a, b, c);
      }
    const side = spec.heartSide?.[0] ?? '';
    const parent = specs.findIndex((s) => s.line.name === side); // a branch rides an earlier (trunk) chain
    const bed = bedNormal(d.root, C.bedStructure, line.points, (line.k >> 1) * 3);
    specs.push({
      line,
      parent,
      ...(parent >= 0 ? NO_HEART : heartSide(d.root, side, line)),
      ...(bed ? { bedNormal: bed } : {}),
      triS,
    });
    meshes.push(mesh);
  }
  if (!specs.length) return null;
  const core = new VeinChainCore(
    specs,
    chainTexture.image.data as Float32Array,
    CHANNELS,
    sheetSource(d.root, C.sheet.structure),
  );
  chainUniforms.uChainParams.value.x = specs[0]?.line.k ?? CHAIN_TEX_W; // the tier's K (uniform, load time)
  chainTexture.needsUpdate = true;
  let enabled = true;
  // T1013: strands near a chain vein ride it (per-vertex row / arc / weight, load time).
  const lines = specs.map((s) => s.line);
  const strands = bindStrandFollow(d.root, lines);
  const setEnabled = (on: boolean): void => {
    enabled = on;
    for (let i = 0; i < meshes.length; i++) d.setRow(meshes[i] as Mesh, on ? i + 1 : 0);
    for (const m of strands) d.setRow(m, on ? STRAND_ROW : 0);
  };
  setEnabled(true);
  const kinds = new Map<Object3D, ToolColliders | null>();
  const kindOf = (o: Object3D): ToolColliders | null => {
    let k = kinds.get(o);
    if (k === undefined) {
      const id = o.name.startsWith('instrument_') ? o.name.slice('instrument_'.length) : '';
      k = id ? (C.colliders[id] ?? C.colliders.default ?? null) : null;
      kinds.set(o, k); // first sight of a tool group (or a held clone): once
    }
    return k;
  };
  const test = new Float64Array(4);
  const pull = new Float64Array(7);
  /** Jaw: on flag, centre, u, v, gap. */
  const jaw = new Float64Array(11);
  const overP = new Vector3();
  const names = core.veins.map((r) => r.name);
  /** T995b: per vein and end (heart, lobe), the end's tangent (heart → lobe) when it was fired. */
  const cutTan = new Float64Array(names.length * 6);
  const endNow = new Float64Array(3);
  /** T995b: chord over the last seal.endSpan segments of stapled end q (0 heart, 1 lobe) of vein v, heart → lobe (a
   *  single end segment can be very short after the retraction) → out[o..o + 2]. */
  const endTangent = (v: number, q: number, out: Float64Array, o: number): void => {
    const r = core.veins[v];
    const w = core.world;
    if (!r) return;
    const id = q === 0 ? r.heart : r.lobe;
    const a = w.chainStart[id] ?? 0;
    const n = w.chainCount[id] ?? 1;
    const span = Math.min(C.seal.endSpan, n - 1);
    const i0 = q === 0 ? a + n - 1 - span : a;
    const i1 = i0 + span;
    for (let c = 0; c < 3; c++) out[o + c] = (w.pos[i1 * 3 + c] ?? 0) - (w.pos[i0 * 3 + c] ?? 0);
  };
  let last = 0;
  const cols = core.world.colliders;
  const addTool = (o: Object3D, k: ToolColliders): void => {
    up.set(0, 0, 1).applyQuaternion(o.quaternion);
    if (k.sphere) {
      tip.copy(o.position).addScaledVector(up, k.sphere.z);
      cols.addSphere(tip.x, tip.y, tip.z, k.sphere.r);
    }
    const c = k.capsule;
    if (c) {
      const p = o.position;
      cols.addCapsule(
        p.x - up.x * c.start,
        p.y - up.y * c.start,
        p.z - up.z * c.start,
        p.x - up.x * c.end,
        p.y - up.y * c.end,
        p.z - up.z * c.end,
        c.r,
      );
    }
  };

  /** Jaw plates (anvil / cartridge) as capsules either side of the vessel + the closing region. Group 0: particles in
   *  the region are pressed by the region, not pushed out by the plates. */
  const addJaw = (): void => {
    const cx = jaw[1] ?? 0, cy = jaw[2] ?? 0, cz = jaw[3] ?? 0; // prettier-ignore
    const ux = jaw[4] ?? 0, uy = jaw[5] ?? 0, uz = jaw[6] ?? 0; // prettier-ignore
    const vx = jaw[7] ?? 0, vy = jaw[8] ?? 0, vz = jaw[9] ?? 0; // prettier-ignore
    const gap = jaw[10] ?? 0;
    const hl = instrumentGeom.stapler.headLength / 2;
    const off = gap + C.jaw.halfThick;
    for (let sgn = -1; sgn <= 1; sgn += 2)
      cols.addCapsule(
        cx + ux * off * sgn - vx * hl,
        cy + uy * off * sgn - vy * hl,
        cz + uz * off * sgn - vz * hl,
        cx + ux * off * sgn + vx * hl,
        cy + uy * off * sgn + vy * hl,
        cz + uz * off * sgn + vz * hl,
        C.jaw.halfThick,
        0,
      );
    cols.addJaw(cx, cy, cz, ux, uy, uz, vx, vy, vz, hl, instrumentGeom.stapler.jawWidth / 2, gap, 0);
  };

  /** T923c: the walkthrough highlight overlays (`<vein>:highlight-*`) share the vein geometry but not the chain
   *  shader: once a vein is divided they would trace its undivided shape (a ghost). Hidden via layers while divided
   *  (the highlight code drives `visible`, never layers). Event time. */
  const overlays = (name: string, on: boolean): void => {
    let root: Object3D = d.root;
    while (root.parent) root = root.parent;
    root.traverse((o) => {
      if (o.name.startsWith(`${name}:highlight-`)) o.layers.set(on ? 0 : STUMPS.split.layer);
    });
  };

  const api: VeinChain = {
    core,
    onOverstretch: null,
    update(now) {
      const values = d.values();
      if (!values) return;
      const dt = last ? Math.min(C.maxDt, (now - last) / 1000) : 0;
      last = now;
      cols.clear();
      if ((test[3] ?? 0) > 0) cols.addSphere(test[0] ?? 0, test[1] ?? 0, test[2] ?? 0, test[3] ?? 0);
      const inst = d.instruments();
      if (inst && shown(inst))
        for (let i = 0; i < inst.children.length; i++) {
          const o = inst.children[i] as Object3D;
          if (!o.visible) continue;
          const k = kindOf(o);
          if (k) addTool(o, k);
        }
      core.jawOn = (jaw[0] ?? 0) > 0;
      if (core.jawOn) addJaw();
      const g = core.grasp;
      const gp = d.grasp.uGraspPoint.value;
      const go = d.grasp.uGraspOffset.value;
      if ((pull[6] ?? 0) > 0) {
        gp.set(pull[0] ?? 0, pull[1] ?? 0, pull[2] ?? 0);
        go.set(pull[3] ?? 0, pull[4] ?? 0, pull[5] ?? 0);
      }
      g[0] = gp.x;
      g[1] = gp.y;
      g[2] = gp.z;
      g[3] = go.x;
      g[4] = go.y;
      g[5] = go.z;
      g[6] = d.grasp.uGraspRadius.value;
      for (let i = 0; i < meshes.length; i++)
        (core.veins[i] as VeinRec).visible = enabled && shown(meshes[i] as Mesh);
      if (core.update(dt, values, d.heartbeat())) chainTexture.needsUpdate = true;
      if (core.overMask) {
        const m = core.overMask;
        core.overMask = 0;
        for (let v = 0; v < core.veins.length; v++)
          if (m & (1 << v))
            api.onOverstretch?.(core.veins[v]?.name ?? '', overP.fromArray(core.overAt, v * 3));
      }
    },
    setEnabled,
    setFlattenAxis(x, y, z) {
      chainUniforms.uChainFlatAxis.value.set(x, y, z).normalize();
    },
    pushTest(x, y, z, r) {
      test[0] = x;
      test[1] = y;
      test[2] = z;
      test[3] = r;
    },
    pullTest(p, o) {
      if (p && o) {
        for (let i = 0; i < 3; i++) {
          pull[i] = p[i] ?? 0;
          pull[3 + i] = o[i] ?? 0;
        }
        pull[6] = 1;
      } else {
        pull[6] = 0;
        d.grasp.uGraspOffset.value.set(0, 0, 0);
      }
    },
    point(v, i) {
      const r = core.veins[v];
      const p = r ? core.world.particleIndex(r.id, i) : -1;
      const pos = core.world.pos;
      return {
        chain: [pos[p * 3] ?? NaN, pos[p * 3 + 1] ?? NaN, pos[p * 3 + 2] ?? NaN],
        target: r ? [r.tgt[i * 3] ?? NaN, r.tgt[i * 3 + 1] ?? NaN, r.tgt[i * 3 + 2] ?? NaN] : [],
      };
    },
    stats: () => ({
      timing: (core.timed = true), // the first call starts the (opt-in) solver timing
      k: core.veins[0]?.line.k ?? 0,
      veins: core.veins.map((r) => r.name),
      solverMsAvg: core.timing[1] ?? 0,
      solverMsLast: core.timing[0] ?? 0,
      maxDisplacementMm: core.maxVertexDeviation() * 1000,
      stretchMax: core.maxStretch(),
      enabled,
      graspPoint: [core.grasp[0] ?? 0, core.grasp[1] ?? 0, core.grasp[2] ?? 0],
    }),
    isChainVein: (name) => names.includes(name),
    setJaw(c, u, v, gap) {
      jaw[0] = 1;
      jaw[1] = c.x;
      jaw[2] = c.y;
      jaw[3] = c.z;
      jaw[4] = u.x;
      jaw[5] = u.y;
      jaw[6] = u.z;
      jaw[7] = v.x;
      jaw[8] = v.y;
      jaw[9] = v.z;
      jaw[10] = gap;
    },
    jawOff() {
      jaw[0] = 0;
    },
    divide(name, p, n) {
      if (!core.divide(name, p.x, p.y, p.z)) return false;
      // T995b: each stapled end's tangent (heart → lobe) at the fire: its rest frame for the staple rows.
      const v = names.indexOf(name);
      for (let q = 0; q < 2; q++) endTangent(v, q, cutTan, (v * 2 + q) * 3);
      overlays(name, false);
      chainUniforms.uChainFlatAxis.value.copy(n).normalize();
      chainTexture.needsUpdate = true;
      return true;
    },
    cutOffsets(name, out) {
      const v = names.indexOf(name);
      if (!core.cutOffsets(v, out)) return false;
      // T995b: each stapled end's turn since the fire (rest frame: the fire's tangent + the flat axis; now: its end
      // chord's tangent + the flat axis) → staples followFrame, pivot = the cut point at the fire. Allocation-free.
      const r = core.veins[v] as VeinRec;
      const flat = chainUniforms.uChainFlatAxis.value;
      for (let c = 0; c < 3; c++) followFrame.pivot[c] = r.cutRef[c] ?? 0;
      for (let q = 0; q < 2; q++) {
        const o = (v * 2 + q) * 3;
        const ok0 = endBasis(cutTan[o] ?? 0, cutTan[o + 1] ?? 0, cutTan[o + 2] ?? 0, flat, fM0);
        fM0.transpose(); // rest basis⁻¹ (orthonormal)
        endTangent(v, q, endNow, 0);
        if (ok0 && endBasis(endNow[0] ?? 0, endNow[1] ?? 0, endNow[2] ?? 0, flat, fM1))
          fQ.setFromRotationMatrix(fM1.multiply(fM0));
        else fQ.identity();
        followFrame.quat[q * 4] = fQ.x;
        followFrame.quat[q * 4 + 1] = fQ.y;
        followFrame.quat[q * 4 + 2] = fQ.z;
        followFrame.quat[q * 4 + 3] = fQ.w;
      }
      return true;
    },
    cutFrame(name, p, outPoint, outAxis) {
      const r = core.veins[names.indexOf(name)];
      if (!r || r.cut >= 0) return 0;
      const w = core.world;
      const a = w.chainStart[r.id] ?? 0;
      const n = w.chainCount[r.id] ?? 0;
      nearestOnPolyline(w.pos.subarray(a * 3, (a + n) * 3), p.x, p.y, p.z, cutSeg);
      const i = a + (cutSeg[0] ?? 0);
      const u = cutSeg[1] ?? 0;
      outPoint.set(
        (w.pos[i * 3] ?? 0) + ((w.pos[i * 3 + 3] ?? 0) - (w.pos[i * 3] ?? 0)) * u,
        (w.pos[i * 3 + 1] ?? 0) + ((w.pos[i * 3 + 4] ?? 0) - (w.pos[i * 3 + 1] ?? 0)) * u,
        (w.pos[i * 3 + 2] ?? 0) + ((w.pos[i * 3 + 5] ?? 0) - (w.pos[i * 3 + 2] ?? 0)) * u,
      );
      outAxis
        .set(
          (w.pos[i * 3] ?? 0) - (w.pos[i * 3 + 3] ?? 0),
          (w.pos[i * 3 + 1] ?? 0) - (w.pos[i * 3 + 4] ?? 0),
          (w.pos[i * 3 + 2] ?? 0) - (w.pos[i * 3 + 5] ?? 0),
        )
        .normalize(); // particle i → i − 1: toward the heart end
      return r.radius;
    },
    specimenOut() {
      const gone = core.specimenOut();
      chainTexture.needsUpdate = true;
      return gone;
    },
    reset() {
      core.reset();
      for (const nm of names) overlays(nm, true);
      jaw[0] = 0;
      chainUniforms.uChainFlatAxis.value.set(...C.flattenAxis).normalize();
      chainTexture.needsUpdate = true;
    },
  };
  return api;
}

const NO_HEART = { heartNormal: [0, 0, 0] as [number, number, number], heartPulse: 0 };

/** Heart-side surface normal at the vein's heart end + that structure's pulse amplitude. Load time. */
function heartSide(
  root: Object3D,
  side: string,
  line: VeinCentreline,
): { heartNormal: [number, number, number]; heartPulse: number } {
  const n = surfaceNormal(root, side, line.points, 0);
  return n ? { heartNormal: n, heartPulse: (PULSE[side] ?? 0) * look.pulse.amplitudeM } : NO_HEART;
}

/** T994: unit vector from the vertex of mesh `name` nearest pts[o..o+2] to that point (base pose): a vein lying on
 *  that surface sits off it along the surface normal (needs no normals in the mesh). Null if missing. Load time. */
function bedNormal(
  root: Object3D,
  name: string,
  pts: ArrayLike<number>,
  o: number,
): [number, number, number] | null {
  const m = root.getObjectByName(name) as Mesh | undefined;
  const pos = (m?.geometry as BufferGeometry | undefined)?.getAttribute('position') as
    BufferAttribute | undefined;
  if (!m || !pos) return null;
  m.updateWorldMatrix(true, false);
  const h = new Vector3(pts[o], pts[o + 1], pts[o + 2]);
  const v = new Vector3();
  const at = new Vector3();
  let best = Infinity;
  for (let i = 0; i < pos.count; i++) {
    const d2 = v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).distanceToSquared(h);
    if (d2 < best) {
      best = d2;
      at.copy(v);
    }
  }
  if (!(best > 0) || best === Infinity) return null;
  v.subVectors(h, at).normalize();
  return [v.x, v.y, v.z];
}

/** T994b: the fascia sheet mesh `name` in world space (base positions, key deltas, indices), or null. Load time. */
function sheetSource(root: Object3D, name: string): SheetSource | null {
  let m: Mesh | undefined;
  root.getObjectByName(name)?.traverse((o) => {
    if (!m && (o as Mesh).isMesh) m = o as Mesh;
  });
  const geo = m?.geometry as BufferGeometry | undefined;
  const pos = geo?.getAttribute('position') as BufferAttribute | undefined;
  const index = geo?.getIndex();
  if (!m || !geo || !pos || !index) return null;
  m.updateWorldMatrix(true, false);
  const lin = new Matrix3().setFromMatrix4(m.matrixWorld);
  const v = new Vector3();
  const b = new Vector3();
  const P = new Float64Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++)
    v.fromBufferAttribute(pos, i)
      .applyMatrix4(m.matrixWorld)
      .toArray(P, i * 3);
  const dict = m.morphTargetDictionary ?? {};
  const names: string[] = [];
  for (const [k, i] of Object.entries(dict)) names[i] = k;
  const deltas = (geo.morphAttributes.position ?? []).map((a) => {
    const D = new Float64Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(a, i);
      if (!geo.morphTargetsRelative) v.sub(b.fromBufferAttribute(pos, i));
      v.applyMatrix3(lin).toArray(D, i * 3);
    }
    return D;
  });
  return { pos: P, deltas, names: Array.from(names, (n) => n ?? ''), index: index.array };
}

/** World normal of mesh `name` at its vertex nearest pts[o..o+2] (base pose), or null. Load time. */
function surfaceNormal(
  root: Object3D,
  name: string,
  pts: ArrayLike<number>,
  o: number,
): [number, number, number] | null {
  const m = root.getObjectByName(name) as Mesh | undefined;
  const geo = m?.geometry as BufferGeometry | undefined;
  const pos = geo?.getAttribute('position') as BufferAttribute | undefined;
  const nrm = geo?.getAttribute('normal') as BufferAttribute | undefined;
  if (!m || !pos || !nrm) return null;
  m.updateWorldMatrix(true, false);
  const h = new Vector3(pts[o], pts[o + 1], pts[o + 2]);
  const v = new Vector3();
  let best = Infinity;
  let at = -1;
  for (let i = 0; i < pos.count; i++) {
    const d2 = v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).distanceToSquared(h);
    if (d2 < best) {
      best = d2;
      at = i;
    }
  }
  if (at < 0) return null;
  v.fromBufferAttribute(nrm, at).transformDirection(m.matrixWorld);
  return [v.x, v.y, v.z];
}
