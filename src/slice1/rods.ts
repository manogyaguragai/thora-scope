// Slice 1 (T1102): vessel and bronchus rods (sim_s1.json `rods`) in the shared XpbdWorld. Load time only, except
// updateStretch() (per frame, allocation-free). Per rod: stretch = near-inextensible distance per segment, bending =
// distance between points i and i+2 (soft for vein / artery, stiff for bronchus). Stiffness from sim_s1.json
// `springs_start_values` (T1124: compliance = 1 / k, × config scale). The first two points of `fixed_root` rods are
// kinematic (root settable for pulsation, T1104); `kinematicRods` (spv) are kinematic throughout. Joints (data v2, gap 0):
// a child's first point IS its parent's `parent_point` particle (siblings V4/V5, B4/B5 share it), + a bend distance
// across the joint. `rod_coupling` → stiff lobe-node ↔ rod-point distances.
// Dynamic points outside the lobe get a weak tether to rest (config tetherCompliance).
import type { RodName, SimS1 } from './load';
import type { slice1Config } from './slice1.config';
import type { ConstraintBlock, XpbdCapacity, XpbdWorld } from './xpbd';

type RodsCfg = (typeof slice1Config)['sim']['rods'];

export const ROD_NAMES: readonly RodName[] = ['spv', 'trunk', 'V4', 'V5', 'stem', 'B4', 'B5', 'A4', 'A5'];
const KIND = { vein: 0, bronchus: 1, artery: 2 } as const;

export interface RodBody {
  names: readonly RodName[];
  /** Per rod: offset into `pidx` and point count; pidx = world particle per rod point (roots may be shared). */
  off: Int32Array;
  count: Int32Array;
  pidx: Int32Array;
  /** 0 vein, 1 bronchus, 2 artery. */
  kind: Uint8Array;
  /** Per rod: rest arc length (m); live stretch (arc / rest), written by updateStretch(). */
  restLen: Float64Array;
  stretch: Float64Array;
  /** Per rod: kinematic root particle (−1 = none), settable via setRoot(); root2 = the kinematic point after it. */
  root: Int32Array;
  root2: Int32Array;
  /** Lobe node ↔ rod point couplings (own block, solved after the world's targets). */
  coupling: DistanceBlock;
  /** Max |load-time distance − json dist| (m) over rod_coupling (json rounding). */
  couplingDataDiff: number;
  /** Per rod: first point inside the lobe (−1 = none): where the rod enters the lobe surface. */
  entry: Int32Array;
  /** [0] = rod index over vesselStretchLimit (−1 = none). */
  limit: Int32Array;
  /** Precomputed per-rod reason strings (no allocation when the flag is raised). */
  reasons: readonly string[];
  particles: number;
}

const dist = (p: readonly number[], q: readonly number[]): number =>
  Math.hypot((p[0] ?? 0) - (q[0] ?? 0), (p[1] ?? 0) - (q[1] ?? 0), (p[2] ?? 0) - (q[2] ?? 0));

/** Rod spring constants (N/m) from sim_s1.json `springs_start_values` (T1124). */
export interface RodSprings {
  stretch: number;
  bend: Record<'vein' | 'artery' | 'bronchus', number>;
  coupling: number;
}

export function rodSprings(sim: SimS1): RodSprings {
  const v = sim.springs_start_values;
  const num = (x: unknown, k: string): number => {
    if (typeof x !== 'number' || !(x > 0)) throw new Error(`[slice1] springs_start_values.${k}`);
    return x;
  };
  const bend = (v.rod_bend_k ?? {}) as Record<string, unknown>;
  return {
    stretch: num(v.rod_stretch_k, 'rod_stretch_k'),
    bend: {
      vein: num(bend.vein, 'rod_bend_k.vein'),
      artery: num(bend.artery, 'rod_bend_k.artery'),
      bronchus: num(bend.bronchus, 'rod_bend_k.bronchus'),
    },
    coupling: num(v.rod_coupling_k, 'rod_coupling_k'),
  };
}

/** Capacity the rods need (upper bounds; summed with the lobe's by the caller). */
export function rodsCapacity(sim: SimS1): Omit<XpbdCapacity, 'planesPerParticle'> {
  let points = 0;
  for (const n of ROD_NAMES) points += sim.rods[n].points.length;
  return {
    particles: points,
    distance: points * 2 + ROD_NAMES.length * 2,
    volume: 0,
    targets: points, // tethers on the dynamic points outside the lobe
  };
}

/** Add the rods to `w` (after the lobe: lobeFirst = world index of lobe node 0). */
export function buildRods(w: XpbdWorld, sim: SimS1, cfg: RodsCfg, lobeFirst: number): RodBody {
  const R = ROD_NAMES.length;
  const off = new Int32Array(R);
  const count = new Int32Array(R);
  const kind = new Uint8Array(R);
  const restLen = new Float64Array(R);
  const root = new Int32Array(R).fill(-1);
  const root2 = new Int32Array(R).fill(-1);
  const k = rodSprings(sim);
  const stretchC = 1 / (k.stretch * cfg.springScale.stretch);
  const couplingC = 1 / (k.coupling * cfg.springScale.coupling);
  const entry = new Int32Array(R).fill(-1);
  const pidx: number[] = [];
  const P0 = w.particleCount;
  const bendC = (r: number): number =>
    1 /
    (k.bend[kind[r] === KIND.bronchus ? 'bronchus' : kind[r] === KIND.artery ? 'artery' : 'vein'] *
      cfg.springScale.bend);

  ROD_NAMES.forEach((name, r) => {
    const rod = sim.rods[name];
    const pts = rod.points;
    const n = pts.length;
    off[r] = pidx.length;
    count[r] = n;
    kind[r] = KIND[rod.kind];
    entry[r] = rod.inside_lobe.indexOf(1);
    const allKin = cfg.kinematicRods.includes(name);
    const seg = (i: number): number => (i >= 0 && i < n - 1 ? dist(pts[i] ?? [], pts[i + 1] ?? []) : 0);
    for (let i = 0; i < n - 1; i++) restLen[r] = (restLen[r] ?? 0) + seg(i);
    // T1121 (v2): the first point is the parent's `parent_point` particle (parents come first in ROD_NAMES).
    const pr = rod.parent ? ROD_NAMES.indexOf(rod.parent) : -1;
    const pj = rod.parent_point ?? -1;
    const parentPt = pr >= 0 && pj >= 0 ? (pidx[(off[pr] ?? 0) + pj] ?? -1) : -1;
    const parentPrev = parentPt >= 0 && pj > 0 ? (pidx[(off[pr] ?? 0) + pj - 1] ?? -1) : -1;
    if (rod.parent && parentPt < 0) throw new Error(`[slice1] rods.${name}: parent ${rod.parent} not built`);
    for (let i = 0; i < n; i++) {
      const p = pts[i] ?? [0, 0, 0];
      if (i === 0 && parentPt >= 0) {
        pidx.push(parentPt); // shared joint particle
        continue;
      }
      const kin = allKin || (i < 2 && rod.fixed_root);
      const rad = rod.radius[i] ?? 0;
      const m = Math.PI * rad * rad * ((seg(i - 1) + seg(i)) / 2) * cfg.densityKgM3;
      const q = w.addParticle(p[0], p[1], p[2], kin || m <= 0 ? 0 : 1 / m, cfg.gravityScale, cfg.damping);
      if (i === 0 && rod.fixed_root) root[r] = q;
      if (i === 1 && rod.fixed_root) root2[r] = q;
      pidx.push(q);
      // Outside the lobe: a weak tether to rest (hilar connective tissue stand-in, like the lobe's support springs).
      if (!kin && !rod.inside_lobe[i]) w.setTarget(w.addTarget(q, cfg.tetherCompliance), p[0], p[1], p[2]);
    }
    const at = (i: number): number => pidx[(off[r] ?? 0) + i] ?? 0;
    for (let i = 0; i < n - 1; i++) w.addDistance(at(i), at(i + 1), seg(i), stretchC);
    for (let i = 0; i < n - 2; i++)
      w.addDistance(at(i), at(i + 2), dist(pts[i] ?? [], pts[i + 2] ?? []), bendC(r));
    if (parentPrev >= 0 && n > 1)
      w.addDistance(parentPrev, at(1), dist(posOf(w, parentPrev), pts[1] ?? []), bendC(r));
  });

  // Rest = the load-time distance: the json `dist` is rounded to 10 µm (max 14 µm off), and several rigid couplings
  // on one light rod point with rounded rests are inconsistent; projecting them injects a steady drift (~1 mm in
  // 0.1 s, measured). The json value is kept only as a check.
  const coupling = new DistanceBlock(sim.lobe_RML.rod_coupling.length);
  w.blocks.push(coupling);
  let couplingDataDiff = 0;
  for (const [node, name, i, d] of sim.lobe_RML.rod_coupling) {
    const r = ROD_NAMES.indexOf(name);
    if (r < 0 || i >= (count[r] ?? 0)) throw new Error(`[slice1] rod_coupling: ${name}[${i}]`);
    const a = lobeFirst + node;
    const p = pidx[(off[r] ?? 0) + i] ?? 0;
    const len = dist(posOf(w, a), posOf(w, p));
    couplingDataDiff = Math.max(couplingDataDiff, Math.abs(len - d));
    coupling.add(a, p, len, couplingC);
  }
  const body: RodBody = {
    names: ROD_NAMES,
    off,
    count,
    pidx: Int32Array.from(pidx),
    kind,
    restLen,
    stretch: new Float64Array(R).fill(1),
    root,
    root2,
    coupling,
    couplingDataDiff,
    entry,
    limit: new Int32Array(1).fill(-1),
    reasons: ROD_NAMES.map((n) => `${n} stretched past ${cfg.vesselStretchLimit}`),
    particles: w.particleCount - P0,
  };
  return body;
}

function posOf(w: XpbdWorld, p: number): number[] {
  return [w.pos[p * 3] ?? 0, w.pos[p * 3 + 1] ?? 0, w.pos[p * 3 + 2] ?? 0];
}

/** Per frame: live stretch per rod; limit[0] = first vein / artery rod over `limit` (−1 none). No allocation. */
export function updateStretch(w: XpbdWorld, b: RodBody, limit: number): void {
  const pos = w.pos;
  let hit = -1;
  for (let r = 0; r < b.names.length; r++) {
    const o = b.off[r] ?? 0;
    const n = b.count[r] ?? 0;
    let len = 0;
    for (let i = 0; i < n - 1; i++) {
      const a = (b.pidx[o + i] ?? 0) * 3;
      const c = (b.pidx[o + i + 1] ?? 0) * 3;
      const dx = (pos[a] ?? 0) - (pos[c] ?? 0);
      const dy = (pos[a + 1] ?? 0) - (pos[c + 1] ?? 0);
      const dz = (pos[a + 2] ?? 0) - (pos[c + 2] ?? 0);
      len += Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    const s = len / ((b.restLen[r] ?? 1) || 1);
    b.stretch[r] = s;
    if (hit < 0 && b.kind[r] !== KIND.bronchus && s > limit) hit = r;
  }
  b.limit[0] = hit;
}

/** Move a kinematic root (pulsation feed, T1104); the second kinematic point follows by the same translation.
 *  r = rod index; no-op on rods without a fixed root. */
export function setRoot(w: XpbdWorld, b: RodBody, r: number, x: number, y: number, z: number): void {
  const p = b.root[r] ?? -1;
  if (p < 0) return;
  const p2 = b.root2[r] ?? -1;
  if (p2 >= 0) {
    w.pos[p2 * 3] = (w.pos[p2 * 3] ?? 0) + x - (w.pos[p * 3] ?? 0);
    w.pos[p2 * 3 + 1] = (w.pos[p2 * 3 + 1] ?? 0) + y - (w.pos[p * 3 + 1] ?? 0);
    w.pos[p2 * 3 + 2] = (w.pos[p2 * 3 + 2] ?? 0) + z - (w.pos[p * 3 + 2] ?? 0);
  }
  w.pos[p * 3] = x;
  w.pos[p * 3 + 1] = y;
  w.pos[p * 3 + 2] = z;
}

/** Diagnostic: max |len − rest| (m) over the coupling constraints; entryOnly = only rod points at a lobe entry. */
export function couplingError(w: XpbdWorld, b: RodBody, entryOnly = false): number {
  const pos = w.pos;
  let worst = 0;
  const cb = b.coupling;
  for (let c = 0; c < cb.count; c++) {
    const p = cb.b[c] ?? 0;
    if (entryOnly) {
      let isEntry = false;
      for (let r = 0; r < b.names.length && !isEntry; r++) {
        const e = b.entry[r] ?? -1;
        isEntry = e >= 0 && b.pidx[(b.off[r] ?? 0) + e] === p;
      }
      if (!isEntry) continue;
    }
    const a = (cb.a[c] ?? 0) * 3;
    const q = p * 3;
    const len = Math.hypot(
      (pos[a] ?? 0) - (pos[q] ?? 0),
      (pos[a + 1] ?? 0) - (pos[q + 1] ?? 0),
      (pos[a + 2] ?? 0) - (pos[q + 2] ?? 0),
    );
    worst = Math.max(worst, Math.abs(len - (cb.rest[c] ?? 0)));
  }
  return worst;
}

/** Distance constraints as an extra block: solved after the world's distance / volume / target passes, so the
 *  lobe ↔ rod couplings have the last word over the hilum and support springs (in the built-in distance pass they
 *  were undone each iteration by the near-rigid hilum springs: 0.9 mm steady coupling error at rest, measured). */
export class DistanceBlock implements ConstraintBlock {
  readonly a: Int32Array;
  readonly b: Int32Array;
  readonly rest: Float64Array;
  readonly alpha: Float64Array;
  private readonly lambda: Float64Array;
  count = 0;

  constructor(capacity: number) {
    this.a = new Int32Array(capacity);
    this.b = new Int32Array(capacity);
    this.rest = new Float64Array(capacity);
    this.alpha = new Float64Array(capacity);
    this.lambda = new Float64Array(capacity);
  }

  add(a: number, b: number, rest: number, compliance: number): void {
    const i = this.count++;
    this.a[i] = a;
    this.b[i] = b;
    this.rest[i] = rest;
    this.alpha[i] = compliance;
  }

  beginSubstep(): void {
    this.lambda.fill(0, 0, this.count);
  }

  solve(w: XpbdWorld): void {
    const pos = w.pos;
    const inv = w.invMass;
    const a2 = w.invH2;
    for (let c = 0; c < this.count; c++) {
      const a = this.a[c] ?? 0;
      const b = this.b[c] ?? 0;
      const wa = inv[a] ?? 0;
      const wb = inv[b] ?? 0;
      if (wa + wb === 0) continue;
      const oa = a * 3;
      const ob = b * 3;
      const dx = (pos[oa] ?? 0) - (pos[ob] ?? 0);
      const dy = (pos[oa + 1] ?? 0) - (pos[ob + 1] ?? 0);
      const dz = (pos[oa + 2] ?? 0) - (pos[ob + 2] ?? 0);
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-12) continue;
      const at = (this.alpha[c] ?? 0) * a2;
      const lam = this.lambda[c] ?? 0;
      const dl = (-(len - (this.rest[c] ?? 0)) - at * lam) / (wa + wb + at);
      this.lambda[c] = lam + dl;
      const s = dl / len;
      pos[oa] = (pos[oa] ?? 0) + wa * s * dx;
      pos[oa + 1] = (pos[oa + 1] ?? 0) + wa * s * dy;
      pos[oa + 2] = (pos[oa + 2] ?? 0) + wa * s * dz;
      pos[ob] = (pos[ob] ?? 0) - wb * s * dx;
      pos[ob + 1] = (pos[ob + 1] ?? 0) - wb * s * dy;
      pos[ob + 2] = (pos[ob + 2] ?? 0) - wb * s * dz;
    }
  }
}
