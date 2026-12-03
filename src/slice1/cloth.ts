// Slice 1 (T1103): the `pleura` sim sheet (sim_s1.json) as an XPBD cloth in the shared XpbdWorld. Load time only,
// except updatePleuraStretch() / setPleuraPin() (per frame, allocation-free). Every sheet node is a world particle
// (mass = ⅓ of its triangles' area × thickness × density). Attach codes (contract): 1 → kinematic at rest (settable
// pin, pulsation / breath feed T1104); 3, 4 → kinematic at rest (static lobes); 2 → kinematic follower of its nearest
// lobe_RML surface triangle (plane-projected barycentric + normal offset); 5 → kinematic follower of its nearest rod
// point (rest offset kept); 0 → free with gravity, carried at rest by a weak backing tether (stands in for the fat /
// connective tissue under the bridging film; an unbacked 1 kPa film sags ~10 mm, measured): target = rest lifted by
// tetherSag, stiffness m·g / tetherSag, so gravity and tether cancel at rest and the weak tether (≪ the film's edge
// stiffness) barely resists a pull. Followers are written each substep from the solved lobe / rod positions (ClothBlock.solve, after the rods' coupling block). Stretch = distance on every triangle edge; bending =
// distance across each shared edge's opposite vertices, softer (bendSoftMul). Only constraints touching a free node
// are solved and measured for the stretch limit; kinematic-only edges between two bodies (e.g. mediastinum ↔ middle
// lobe) are measured as a diagnostic (glue stretch) only: the solver cannot act on them. The sheet never tears (no
// constraint is ever removed).
import type { LobeBody } from './tets';
import type { RodBody } from './rods';
import type { SimS1WithSheet as SimS1 } from './load';
import type { slice1Config } from './slice1.config';
import type { ConstraintBlock, XpbdWorld } from './xpbd';

type PleuraCfg = (typeof slice1Config)['sim']['pleura'];

export interface PleuraBody {
  /** World particle index of sheet node 0 (contiguous). */
  first: number;
  count: number;
  attach: Uint8Array;
  /** Rest positions (json), 3 per node. Code-1 pins move via setPleuraPin() (T1104). */
  rest: Float64Array;
  /** Sheet triangles as world particle indices (3 per tri). */
  tris: Int32Array;
  /** Every triangle edge (world particles) and its rest length: measured for the stretch limit. */
  edgeA: Int32Array;
  edgeB: Int32Array;
  edgeRest: Float64Array;
  /** T1110: rest-length multiplier per edge / per solver row (stretch rows, then bend rows = 1), applied at the
   *  re-base: pleuraFreeSlack, pleuraHilumSlack or 1. */
  edgeSlack: Float64Array;
  rowSlack: Float64Array;
  block: ClothBlock;
  /** Per code-2 node: bound lobe surface triangle (world particles, 3 each). Diagnostic + tests. */
  lobeNode: Int32Array;
  lobeTri: Int32Array;
  /** Per edge: 1 = solved (touches a free node; drives the limit), 2 = kinematic, two different attach codes. */
  edgeKind: Uint8Array;
  /** T1110, pulse-free (position − pulseOff): [0] = p95 stretch (len / rest) over the limit edges (the limit
   *  metric), [1] = edge index of the largest, [3] = that largest; [2] = max real kinematic cross-body stretch
   *  (diagnostic). */
  stretch: Float64Array;
  /** [0] = 1 while stretch[0] is over pleuraStretchLimit (armed once rebased: before that the reference is the
   *  load pose, which the settling lobe pre-stretches). */
  limit: Uint8Array;
  /** T1110: edges the limit is taken over (touch a code-0 or code-2 node) + a scratch row for the percentile. */
  limitEdge: Int32Array;
  limitScratch: Float64Array;
  /** T1110: each sheet node's current pulsation offset (3 per node, m; SimPulseFeed.apply writes it): the stretch
   *  for the limit is measured on position − offset, so the heartbeat / breath alone does not use the limit. */
  pulseOff: Float64Array;
  /** [0] = 1 once rebasePleura() has run. */
  rebased: Uint8Array;
  reason: string;
  /** Backing tethers: world target slots [tetherFirst, tetherFirst + tetherCount), target = position + lift. */
  tetherFirst: number;
  tetherCount: number;
  lift: Float64Array;
  /** Constraints solved (stretch, bend). */
  solvedStretch: number;
  solvedBend: number;
}

/** Closest point on triangle abc to p (Ericson); writes it to out[0..2]. Load time only. */
export function closestOnTri(
  p: ArrayLike<number>,
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  c: ArrayLike<number>,
  out: Float64Array,
): void {
  const g = (v: ArrayLike<number>, k: number): number => v[k] ?? 0;
  const ab = [0, 1, 2].map((k) => g(b, k) - g(a, k));
  const ac = [0, 1, 2].map((k) => g(c, k) - g(a, k));
  const dot = (u: number[], v: number[]): number =>
    (u[0] ?? 0) * (v[0] ?? 0) + (u[1] ?? 0) * (v[1] ?? 0) + (u[2] ?? 0) * (v[2] ?? 0);
  const rel = (o: ArrayLike<number>): number[] => [0, 1, 2].map((k) => g(p, k) - g(o, k));
  const put = (u: number, v: number): void => {
    for (let k = 0; k < 3; k++) out[k] = g(a, k) + u * (ab[k] ?? 0) + v * (ac[k] ?? 0);
  };
  const ap = rel(a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return put(0, 0);
  const bp = rel(b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return put(1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return put(d1 / (d1 - d3), 0);
  const cp = rel(c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return put(0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return put(0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return put(1 - w, w);
  }
  const den = 1 / (va + vb + vc);
  put(vb * den, vc * den);
}

const P3 = (a: ArrayLike<number>, i: number): number[] => [
  a[i * 3] ?? 0,
  a[i * 3 + 1] ?? 0,
  a[i * 3 + 2] ?? 0,
];
const dist3 = (p: number[], q: number[]): number =>
  Math.hypot((p[0] ?? 0) - (q[0] ?? 0), (p[1] ?? 0) - (q[1] ?? 0), (p[2] ?? 0) - (q[2] ?? 0));

/** Plane-projected barycentrics (w0, w1, w2) + signed normal offset d of p on triangle abc: p = Σ w x + d n̂. */
export function bindToTri(
  p: number[],
  a: number[],
  b: number[],
  c: number[],
): [number, number, number, number] {
  const e1 = [0, 1, 2].map((k) => (b[k] ?? 0) - (a[k] ?? 0));
  const e2 = [0, 1, 2].map((k) => (c[k] ?? 0) - (a[k] ?? 0));
  const r = [0, 1, 2].map((k) => (p[k] ?? 0) - (a[k] ?? 0));
  const [x1, y1, z1] = e1 as [number, number, number];
  const [x2, y2, z2] = e2 as [number, number, number];
  const n = [y1 * z2 - z1 * y2, z1 * x2 - x1 * z2, x1 * y2 - y1 * x2];
  const nl = Math.hypot(...n) || 1;
  const d = ((r[0] ?? 0) * (n[0] ?? 0) + (r[1] ?? 0) * (n[1] ?? 0) + (r[2] ?? 0) * (n[2] ?? 0)) / nl;
  const dot = (u: number[], v: number[]): number =>
    (u[0] ?? 0) * (v[0] ?? 0) + (u[1] ?? 0) * (v[1] ?? 0) + (u[2] ?? 0) * (v[2] ?? 0);
  const d00 = dot(e1, e1);
  const d01 = dot(e1, e2);
  const d11 = dot(e2, e2);
  const d20 = dot(r, e1);
  const d21 = dot(r, e2);
  const den = d00 * d11 - d01 * d01 || 1;
  const v = (d11 * d20 - d01 * d21) / den;
  const w = (d00 * d21 - d01 * d20) / den;
  return [1 - v - w, v, w, d];
}

/** Capacity the sheet needs (summed with the lobe's and rods' by the caller): particles + free-node tethers. */
export function pleuraCapacity(sim: SimS1): { particles: number; targets: number } {
  return { particles: sim.pleura.nodes.length, targets: sim.pleura.attach.filter((a) => a === 0).length };
}

/** Add the pleura sheet to `w` (after the lobe and rods). g = |gravity| (m/s²). */
export function buildPleura(
  w: XpbdWorld,
  sim: SimS1,
  cfg: PleuraCfg,
  lobe: LobeBody,
  rods: RodBody,
  g: number,
): PleuraBody {
  const S = sim.pleura;
  const n = S.nodes.length;
  const attach = Uint8Array.from(S.attach);
  const rest = new Float64Array(n * 3);
  S.nodes.forEach(([x, y, z], i) => rest.set([x, y, z], i * 3));
  const area = (t: readonly number[]): number => {
    const [a, b, c] = t.map((i) => P3(rest, i)) as [number[], number[], number[]];
    const u = [0, 1, 2].map((k) => (b[k] ?? 0) - (a[k] ?? 0));
    const v = [0, 1, 2].map((k) => (c[k] ?? 0) - (a[k] ?? 0));
    const [ux, uy, uz] = u as [number, number, number];
    const [vx, vy, vz] = v as [number, number, number];
    return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  };
  const mass = new Float64Array(n);
  const et = cfg.youngKPa * 1000 * cfg.thicknessM; // membrane stiffness E·t (N/m)
  // Unique edges: share = ⅓ area of each incident tri; opposite vertices for the bend constraints.
  const edgeOf = new Map<number, number>();
  const eA: number[] = [];
  const eB: number[] = [];
  const eShare: number[] = [];
  const eOpp: number[][] = [];
  for (const t of S.tris) {
    const A = area(t);
    for (let k = 0; k < 3; k++) {
      const i = t[k] ?? 0;
      mass[i] = (mass[i] ?? 0) + (A / 3) * cfg.thicknessM * cfg.densityKgM3;
      const a = Math.min(i, t[(k + 1) % 3] ?? 0);
      const b = Math.max(i, t[(k + 1) % 3] ?? 0);
      const key = a * n + b;
      let e = edgeOf.get(key);
      if (e === undefined) {
        e = eA.length;
        edgeOf.set(key, e);
        eA.push(a);
        eB.push(b);
        eShare.push(0);
        eOpp.push([]);
      }
      eShare[e] = (eShare[e] ?? 0) + A / 3;
      eOpp[e]?.push(t[(k + 2) % 3] ?? 0);
    }
  }
  const first = w.particleCount;
  const tetherFirst = w.targetCount;
  const gs = g * cfg.gravityScale;
  const gl = Math.hypot(...w.params.gravity) || 1;
  const lift = Float64Array.from(w.params.gravity, (x) => (-x / gl) * cfg.tetherSag);
  for (let i = 0; i < n; i++) {
    const free = attach[i] === 0;
    const m = mass[i] ?? 0;
    const [x, y, z] = P3(rest, i) as [number, number, number];
    const p = w.addParticle(x, y, z, free && m > 0 ? 1 / m : 0, cfg.gravityScale, cfg.damping);
    if (free && gs > 0) {
      const slot = w.addTarget(p, cfg.tetherSag / Math.max(1e-12, m * gs));
      w.setTarget(slot, x + (lift[0] ?? 0), y + (lift[1] ?? 0), z + (lift[2] ?? 0));
    }
  }

  // Followers. Code 2: nearest lobe surface triangle (brute force over the surface: 242 nodes, load time).
  const L = sim.lobe_RML;
  const lp = lobe.rest;
  const q = new Float64Array(3);
  const lobeNode: number[] = [];
  const lobeTri: number[] = [];
  const lobeW: number[] = [];
  const rodNode: number[] = [];
  const rodPt: number[] = [];
  const rodOff: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = P3(rest, i);
    if (attach[i] === 2) {
      let best = Infinity;
      let bt = 0;
      L.surface_tris.forEach(([a, b, c], t) => {
        closestOnTri(p, P3(lp, a), P3(lp, b), P3(lp, c), q);
        const d = dist3(p, [q[0] ?? 0, q[1] ?? 0, q[2] ?? 0]);
        if (d < best) [best, bt] = [d, t];
      });
      const tri = L.surface_tris[bt] ?? [0, 0, 0];
      lobeNode.push(first + i);
      lobeTri.push(...tri.map((k) => lobe.first + k));
      lobeW.push(...bindToTri(p, P3(lp, tri[0]), P3(lp, tri[1]), P3(lp, tri[2])));
    } else if (attach[i] === 5) {
      // Code 5: rod point with the smallest surface distance |p − c| − r.
      let best = Infinity;
      let bp = 0;
      rods.names.forEach((name, r) => {
        const rod = sim.rods[name];
        for (let k = 0; k < rod.points.length; k++) {
          const d = dist3(p, rod.points[k] ?? []) - (rod.radius[k] ?? 0);
          if (d < best) [best, bp] = [d, rods.pidx[(rods.off[r] ?? 0) + k] ?? 0];
        }
      });
      rodNode.push(first + i);
      rodPt.push(bp);
      rodOff.push(...[0, 1, 2].map((k) => (p[k] ?? 0) - (w.pos[bp * 3 + k] ?? 0)));
    }
  }

  // T1110 lobe guard: free nodes within lobeGuardM of a lobe surface triangle at rest keep to its outer side.
  const guardNode: number[] = [];
  const guardTri: number[] = [];
  for (let i = 0; i < n; i++) {
    if (attach[i] !== 0) continue;
    const p = P3(rest, i);
    let best = Infinity;
    let bt = -1;
    L.surface_tris.forEach(([a, b, c], t) => {
      closestOnTri(p, P3(lp, a), P3(lp, b), P3(lp, c), q);
      const d = dist3(p, [q[0] ?? 0, q[1] ?? 0, q[2] ?? 0]);
      if (d < best) [best, bt] = [d, t];
    });
    if (bt < 0 || best > cfg.lobeGuardM) continue;
    const [a, b, c] = L.surface_tris[bt] ?? [0, 0, 0];
    const A = P3(lp, a);
    const u = [0, 1, 2].map((k) => (P3(lp, b)[k] ?? 0) - (A[k] ?? 0)) as [number, number, number];
    const v = [0, 1, 2].map((k) => (P3(lp, c)[k] ?? 0) - (A[k] ?? 0)) as [number, number, number];
    const nrm = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const side = nrm.reduce((acc, x, k) => acc + x * ((p[k] ?? 0) - (A[k] ?? 0)), 0);
    if (side === 0) continue;
    guardNode.push(first + i);
    // winding flipped for nodes on the inner side, so the guard normal always points to the node's rest side
    guardTri.push(...(side > 0 ? [a, b, c] : [a, c, b]).map((k) => lobe.first + k));
  }
  // Constraints touching a free node are solved (stretch then bend); kinematic-only ones are measured only.
  const stretchC: number[] = [];
  const bendC: number[] = [];
  const restOf = (a: number, b: number): number => dist3(P3(rest, a), P3(rest, b));
  const dyn = (a: number, b: number): boolean => attach[a] === 0 || attach[b] === 0;
  /** T1110 slack (applied at the re-base): code-0 edges × freeSlack; code-2 ↔ code-1 / 5 edges × hilumSlack. */
  const slackOf = (a: number, b: number): number => {
    if (attach[a] === 0 || attach[b] === 0) return cfg.freeSlack;
    const lo = Math.min(attach[a] ?? 0, attach[b] ?? 0);
    const hi = Math.max(attach[a] ?? 0, attach[b] ?? 0);
    return (lo === 1 && hi === 2) || (lo === 2 && hi === 5) ? cfg.hilumSlack : 1;
  };
  const rowSlack: number[] = [];
  const bendSlack: number[] = [];
  for (let e = 0; e < eA.length; e++) {
    const a = eA[e] ?? 0;
    const b = eB[e] ?? 0;
    const len = restOf(a, b);
    const share = eShare[e] ?? 0;
    const slack = slackOf(a, b);
    // Edge spring k = E·t·A_share / L² (membrane energy ½ E t A ε²); compliance = 1 / k.
    if (dyn(a, b)) {
      stretchC.push(first + a, first + b, len, (len * len) / (et * share));
      rowSlack.push(slack);
    }
    const opp = eOpp[e] ?? [];
    if (opp.length !== 2) continue; // boundary (1) or non-manifold (> 2) edge: no bend
    const [c, d] = opp as [number, number];
    if (!dyn(c, d)) continue;
    const lb = restOf(c, d);
    // slack spans bend softly, so the spare length hangs as a fold, not a balloon
    const soft = slack !== 1 ? cfg.slackBendMul : 1;
    bendC.push(first + c, first + d, lb, ((lb * lb) / (et * share)) * cfg.bendSoftMul * soft);
    bendSlack.push(1);
  }
  const limitEdge: number[] = [];
  for (let e = 0; e < eA.length; e++) {
    const ca = attach[eA[e] ?? 0];
    const cb = attach[eB[e] ?? 0];
    if (ca === 0 || ca === 2 || cb === 0 || cb === 2) limitEdge.push(e);
  }
  const block = new ClothBlock(
    Float64Array.from([...stretchC, ...bendC]),
    stretchC.length / 4,
    Int32Array.from(lobeNode),
    Int32Array.from(lobeTri),
    Float64Array.from(lobeW),
    Int32Array.from(rodNode),
    Int32Array.from(rodPt),
    Float64Array.from(rodOff),
    Float64Array.from([...rowSlack, ...bendSlack]),
    Int32Array.from(guardNode),
    Int32Array.from(guardTri),
    cfg.collideSkin,
    cfg.lobeGuardM,
  );
  w.blocks.push(block);
  return {
    first,
    count: n,
    attach,
    rest,
    tris: Int32Array.from(S.tris.flat(), (i) => first + i),
    edgeA: Int32Array.from(eA, (i) => first + i),
    edgeB: Int32Array.from(eB, (i) => first + i),
    edgeRest: Float64Array.from(eA, (a, e) => restOf(a, eB[e] ?? 0)),
    edgeSlack: Float64Array.from(eA, (a, e) => slackOf(a, eB[e] ?? 0)),
    rowSlack: Float64Array.from([...rowSlack, ...bendSlack]),
    edgeKind: Uint8Array.from(eA, (a, e) => {
      const b = eB[e] ?? 0;
      return dyn(a, b) ? 1 : attach[a] !== attach[b] ? 2 : 0;
    }),
    block,
    lobeNode: Int32Array.from(lobeNode),
    lobeTri: Int32Array.from(lobeTri),
    stretch: Float64Array.from([1, 0, 1, 1]),
    limit: new Uint8Array(1),
    limitEdge: Int32Array.from(limitEdge),
    limitScratch: new Float64Array(limitEdge.length),
    pulseOff: new Float64Array(n * 3),
    rebased: new Uint8Array(1),
    reason: `pleura stretched past ${cfg.stretchLimit}`,
    tetherFirst,
    tetherCount: w.targetCount - tetherFirst,
    lift,
    solvedStretch: stretchC.length / 4,
    solvedBend: bendC.length / 4,
  };
}

/** In place: the k-th smallest of a[0..n) (Hoare quickselect, iterative; reorders a). No allocation. */
export function selectKth(a: Float64Array, n: number, k: number): number {
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const piv = a[(lo + hi) >> 1] ?? 0;
    let i = lo;
    let j = hi;
    while (i <= j) {
      while ((a[i] ?? 0) < piv) i++;
      while ((a[j] ?? 0) > piv) j--;
      if (i <= j) {
        const t = a[i] ?? 0;
        a[i++] = a[j] ?? 0;
        a[j--] = t;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else break;
  }
  return a[k] ?? 0;
}

/** Per frame (T1110): pulse-free stretch (position − pulseOff, len / rest) of the limit edges (touching a code-0
 *  or code-2 node); limit[0] = its `percentile` > `limit` (not a single edge). Diagnostic: real max stretch of the
 *  kinematic cross-body edges. No allocation. */
export function updatePleuraStretch(w: XpbdWorld, b: PleuraBody, limit: number, percentile: number): void {
  const pos = w.pos;
  const off = b.pulseOff;
  const f = b.first;
  let glue = 0;
  for (let e = 0; e < b.edgeRest.length; e++) {
    if (b.edgeKind[e] !== 2) continue;
    const a = (b.edgeA[e] ?? 0) * 3;
    const c = (b.edgeB[e] ?? 0) * 3;
    const dx = (pos[a] ?? 0) - (pos[c] ?? 0);
    const dy = (pos[a + 1] ?? 0) - (pos[c + 1] ?? 0);
    const dz = (pos[a + 2] ?? 0) - (pos[c + 2] ?? 0);
    glue = Math.max(glue, Math.sqrt(dx * dx + dy * dy + dz * dz) / ((b.edgeRest[e] ?? 1) || 1));
  }
  const L = b.limitEdge;
  const sc = b.limitScratch;
  let worst = 0;
  let we = 0;
  for (let i = 0; i < L.length; i++) {
    const e = L[i] ?? 0;
    const pa = b.edgeA[e] ?? 0;
    const pb = b.edgeB[e] ?? 0;
    const a = pa * 3;
    const c = pb * 3;
    const oa = (pa - f) * 3;
    const oc = (pb - f) * 3;
    const dx = (pos[a] ?? 0) - (off[oa] ?? 0) - (pos[c] ?? 0) + (off[oc] ?? 0);
    const dy = (pos[a + 1] ?? 0) - (off[oa + 1] ?? 0) - (pos[c + 1] ?? 0) + (off[oc + 1] ?? 0);
    const dz = (pos[a + 2] ?? 0) - (off[oa + 2] ?? 0) - (pos[c + 2] ?? 0) + (off[oc + 2] ?? 0);
    const s = Math.sqrt(dx * dx + dy * dy + dz * dz) / ((b.edgeRest[e] ?? 1) || 1);
    sc[i] = s;
    if (s > worst) {
      worst = s;
      we = e;
    }
  }
  const p = L.length ? selectKth(sc, L.length, Math.min(L.length - 1, Math.floor(L.length * percentile))) : 1;
  b.stretch[0] = p;
  b.stretch[1] = we;
  b.stretch[2] = glue;
  b.stretch[3] = worst;
  b.limit[0] = b.rebased[0] && p > limit ? 1 : 0;
}

/** One-shot, after the lobe has settled on its support springs (~2 mm, T1101): every sheet rest length (solved rows
 *  and measured edges) := its current length. Without it the lobe's rest sag pre-stretches short edges between the
 *  followers and the static pins by up to 24 % (solved) / 54 % (kinematic cross-body) at rest (measured), so the
 *  1.25 limit would trip after ~1 mm of pull. Tether targets := position + lift (gravity balanced in the settled
 *  state). Bindings are unchanged. No allocation. */
export function rebasePleura(w: XpbdWorld, b: PleuraBody): void {
  const pos = w.pos;
  const len = (p: number, q: number): number => {
    const dx = (pos[p * 3] ?? 0) - (pos[q * 3] ?? 0);
    const dy = (pos[p * 3 + 1] ?? 0) - (pos[q * 3 + 1] ?? 0);
    const dz = (pos[p * 3 + 2] ?? 0) - (pos[q * 3 + 2] ?? 0);
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  };
  b.rebased[0] = 1;
  for (let e = 0; e < b.edgeRest.length; e++)
    b.edgeRest[e] = len(b.edgeA[e] ?? 0, b.edgeB[e] ?? 0) * (b.edgeSlack[e] ?? 1);
  const rows = b.block.rows;
  for (let r = 0; r < rows.length; r += 4)
    rows[r + 2] = len(rows[r] ?? 0, rows[r + 1] ?? 0) * (b.rowSlack[r / 4] ?? 1);
  for (let s = b.tetherFirst; s < b.tetherFirst + b.tetherCount; s++) {
    const o = (w.tP[s] ?? 0) * 3;
    w.setTarget(
      s,
      (pos[o] ?? 0) + (b.lift[0] ?? 0),
      (pos[o + 1] ?? 0) + (b.lift[1] ?? 0),
      (pos[o + 2] ?? 0) + (b.lift[2] ?? 0),
    );
  }
}

/** Move a code-1 pin (pulsation / breath feed, T1104). node = sheet node index; no-op on other codes. */
export function setPleuraPin(
  w: XpbdWorld,
  b: PleuraBody,
  node: number,
  x: number,
  y: number,
  z: number,
): void {
  if (b.attach[node] !== 1) return;
  const o = (b.first + node) * 3;
  w.pos[o] = x;
  w.pos[o + 1] = y;
  w.pos[o + 2] = z;
}

/** Cloth constraints (one flat [a, b, rest, compliance] table: stretch rows first, then bend) + the follower writes. */
export class ClothBlock implements ConstraintBlock {
  private readonly lambda: Float64Array;
  /** Stretch rows solved every substep; bend rows every `bendEvery`-th substep (perf lever, 1 = always). */
  bendEvery = 1;
  private readonly tick = new Int32Array(1);

  constructor(
    readonly rows: Float64Array,
    readonly stretchRows: number,
    private readonly lobeNode: Int32Array,
    private readonly lobeTri: Int32Array,
    private readonly lobeW: Float64Array,
    readonly rodNode: Int32Array,
    readonly rodPt: Int32Array,
    private readonly rodOff: Float64Array,
    /** T1110: per row rest-length slack (≠ 1: tension-only, a slack membrane does not push). */
    private readonly slack: Float64Array,
    /** T1110 lobe guard: free node + its lobe surface triangle (oriented to the node's side), skin, reach (m). */
    readonly guardNode: Int32Array,
    private readonly guardTri: Int32Array,
    private readonly guardSkin: number,
    private readonly guardReach: number,
  ) {
    this.lambda = new Float64Array(rows.length / 4);
  }

  beginSubstep(): void {
    this.lambda.fill(0);
    this.tick[0] = (this.tick[0] ?? 0) + 1;
  }

  /** Followers from the solved lobe / rod positions. */
  follow(pos: Float64Array): void {
    for (let f = 0; f < this.lobeNode.length; f++) {
      const a = (this.lobeTri[f * 3] ?? 0) * 3;
      const b = (this.lobeTri[f * 3 + 1] ?? 0) * 3;
      const c = (this.lobeTri[f * 3 + 2] ?? 0) * 3;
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
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      const d = (this.lobeW[f * 4 + 3] ?? 0) / l;
      nx *= d;
      ny *= d;
      nz *= d;
      const v = this.lobeW[f * 4 + 1] ?? 0;
      const u = this.lobeW[f * 4 + 2] ?? 0;
      const o = (this.lobeNode[f] ?? 0) * 3;
      pos[o] = ax + v * e1x + u * e2x + nx;
      pos[o + 1] = ay + v * e1y + u * e2y + ny;
      pos[o + 2] = az + v * e1z + u * e2z + nz;
    }
    for (let f = 0; f < this.rodNode.length; f++) {
      const o = (this.rodNode[f] ?? 0) * 3;
      const p = (this.rodPt[f] ?? 0) * 3;
      pos[o] = (pos[p] ?? 0) + (this.rodOff[f * 3] ?? 0);
      pos[o + 1] = (pos[p + 1] ?? 0) + (this.rodOff[f * 3 + 1] ?? 0);
      pos[o + 2] = (pos[p + 2] ?? 0) + (this.rodOff[f * 3 + 2] ?? 0);
    }
  }

  solve(w: XpbdWorld): void {
    const pos = w.pos;
    const inv = w.invMass;
    const a2 = w.invH2;
    const rows = this.rows;
    this.follow(pos);
    const end = (this.tick[0] ?? 0) % this.bendEvery === 0 ? this.lambda.length : this.stretchRows;
    for (let c = 0; c < end; c++) {
      const r = c * 4;
      const a = rows[r] ?? 0;
      const b = rows[r + 1] ?? 0;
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
      if ((this.slack[c] ?? 1) !== 1 && len < (rows[r + 2] ?? 0)) continue; // slack: no push
      const at = (rows[r + 3] ?? 0) * a2;
      const lam = this.lambda[c] ?? 0;
      const dl = (-(len - (rows[r + 2] ?? 0)) - at * lam) / (wa + wb + at);
      this.lambda[c] = lam + dl;
      const s = dl / len;
      pos[oa] = (pos[oa] ?? 0) + wa * s * dx;
      pos[oa + 1] = (pos[oa + 1] ?? 0) + wa * s * dy;
      pos[oa + 2] = (pos[oa + 2] ?? 0) + wa * s * dz;
      pos[ob] = (pos[ob] ?? 0) - wb * s * dx;
      pos[ob + 1] = (pos[ob + 1] ?? 0) - wb * s * dy;
      pos[ob + 2] = (pos[ob + 2] ?? 0) - wb * s * dz;
    }
    this.guard(pos);
  }

  /** Free nodes stay guardSkin outside their lobe triangle's plane while within guardReach of its corner a. */
  private guard(pos: Float64Array): void {
    const T = this.guardTri;
    const sk = this.guardSkin;
    const r2 = this.guardReach * this.guardReach * 4;
    for (let g = 0; g < this.guardNode.length; g++) {
      const a = (T[g * 3] ?? 0) * 3;
      const b = (T[g * 3 + 1] ?? 0) * 3;
      const c = (T[g * 3 + 2] ?? 0) * 3;
      const o = (this.guardNode[g] ?? 0) * 3;
      const ax = pos[a] ?? 0;
      const ay = pos[a + 1] ?? 0;
      const az = pos[a + 2] ?? 0;
      const px = (pos[o] ?? 0) - ax;
      const py = (pos[o + 1] ?? 0) - ay;
      const pz = (pos[o + 2] ?? 0) - az;
      if (px * px + py * py + pz * pz > r2) continue;
      const ux = (pos[b] ?? 0) - ax;
      const uy = (pos[b + 1] ?? 0) - ay;
      const uz = (pos[b + 2] ?? 0) - az;
      const vx = (pos[c] ?? 0) - ax;
      const vy = (pos[c + 1] ?? 0) - ay;
      const vz = (pos[c + 2] ?? 0) - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (nl < 1e-18) continue;
      nx /= nl;
      ny /= nl;
      nz /= nl;
      const d = nx * px + ny * py + nz * pz;
      if (d >= sk) continue;
      pos[o] = (pos[o] ?? 0) + (sk - d) * nx;
      pos[o + 1] = (pos[o + 1] ?? 0) + (sk - d) * ny;
      pos[o + 2] = (pos[o + 2] ?? 0) + (sk - d) * nz;
    }
  }
}
