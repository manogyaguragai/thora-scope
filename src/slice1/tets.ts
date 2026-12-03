// Slice 1 (T1101, T1122): middle-lobe tet body from sim_s1.json `lobe_RML` into the XpbdWorld. Load time only.
// Constants from `springs_start_values` (compliance = 1 / k): edges k = E·L (× surface_edge_multiplier on
// `surface_edges`, × (1 + R·max hilum_weight)), volume bulk K (compliance V0 / K) + a one-sided inversion guard on
// every tet, hilum springs to rest, tension-only fusion ties to fixed anchors on the upper lobe. No support springs.
import type { SimS1 } from './load';
import type { slice1Config } from './slice1.config';
import type { ConstraintBlock, XpbdCapacity, XpbdWorld } from './xpbd';

type LobeCfg = (typeof slice1Config)['sim']['lobe'];

/** fissure_fusion ties: tension-only springs lobe node → anchor. Anchors are written by the pulse feed (the upper
 *  lobe's pulse offset at the anchor); render code may read `anchor` (current) and `node`. Allocation-free solve. */
export class FusionTies implements ConstraintBlock {
  /** World particle per tie. */
  readonly node: Int32Array;
  /** Rest distance (m) per tie; the spring pulls only beyond it. */
  readonly rest: Float64Array;
  /** Anchor at rest (data) and current anchor (rest + pulse), 3 per tie. */
  readonly anchorRest: Float64Array;
  readonly anchor: Float64Array;
  /** Compliance (m/N) = 1 / k. */
  readonly alpha: number;
  private readonly lambda: Float64Array;

  constructor(sim: SimS1, first: number, k: number) {
    const T = sim.fissure_fusion.ties;
    this.node = Int32Array.from(T, (t) => first + t[0]);
    this.rest = Float64Array.from(T, (t) => t[2]);
    this.anchorRest = Float64Array.from(T.flatMap((t) => t[1]));
    this.anchor = this.anchorRest.slice();
    this.alpha = 1 / k;
    this.lambda = new Float64Array(T.length);
  }

  get count(): number {
    return this.node.length;
  }

  beginSubstep(): void {
    this.lambda.fill(0);
  }

  solve(w: XpbdWorld): void {
    const pos = w.pos;
    const at = this.alpha / (w.h * w.h);
    for (let c = 0; c < this.node.length; c++) {
      const p = this.node[c] ?? 0;
      const iw = w.invMass[p] ?? 0;
      if (iw === 0) continue;
      const o = p * 3;
      const dx = (pos[o] ?? 0) - (this.anchor[c * 3] ?? 0);
      const dy = (pos[o + 1] ?? 0) - (this.anchor[c * 3 + 1] ?? 0);
      const dz = (pos[o + 2] ?? 0) - (this.anchor[c * 3 + 2] ?? 0);
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-12) continue;
      const lam = this.lambda[c] ?? 0;
      let dl = (-(len - (this.rest[c] ?? 0)) - at * lam) / (iw + at);
      if (lam + dl > 0) dl = -lam; // tension only: the accumulated multiplier never pushes
      this.lambda[c] = lam + dl;
      const s = (iw * dl) / len;
      pos[o] = (pos[o] ?? 0) + s * dx;
      pos[o + 1] = (pos[o + 1] ?? 0) + s * dy;
      pos[o + 2] = (pos[o + 2] ?? 0) + s * dz;
    }
  }
}

export interface LobeBody {
  /** World particle index of lobe node 0 (nodes are contiguous). */
  first: number;
  count: number;
  /** All tets (world particle indices, positive orientation), 4 per tet. */
  tets: Int32Array;
  /** Rest node positions (m), 3 per node. */
  rest: Float64Array;
  /** Lobe node indices (0-based within the lobe) on the boundary. */
  surface: Int32Array;
  /** Hilum spring target slots. */
  hilumSlots: Int32Array;
  /** First target slot after the lobe's own (hilum) slots. */
  targetsEnd: number;
  /** Unique tet edges (distance rows) and how many of them are `surface_edges`. */
  edges: number;
  surfaceEdges: number;
  /** fissure_fusion ties (a world constraint block). */
  ties: FusionTies;
  softVolume: number;
}

/** Physical constants from sim_s1.json `springs_start_values` (two of them are given as formula strings). */
export interface LobeSprings {
  edgeE: number;
  surfaceMul: number;
  hilumRamp: number;
  bulk: number;
  hilumK: number;
  tieK: number;
}

export function lobeSprings(sim: SimS1): LobeSprings {
  const v = sim.springs_start_values;
  const num = (k: string): number => {
    const x = v[k];
    if (typeof x !== 'number') throw new Error(`[slice1] springs_start_values.${k}`);
    return x;
  };
  const fromText = (k: string, re: RegExp): number => {
    const m = re.exec(String(v[k]));
    if (!m) throw new Error(`[slice1] springs_start_values.${k}: ${String(v[k])}`);
    return Number(m[1]);
  };
  return {
    edgeE: fromText('tet_edge_k', /E\s*=\s*([\d.]+)\s*Pa/),
    surfaceMul: num('surface_edge_multiplier'),
    hilumRamp: fromText('hilum_multiplier', /1\s*\+\s*([\d.]+)\s*\*/),
    bulk: num('bulk_modulus_Pa'),
    hilumK: num('hilum_spring_k'),
    tieK: num('fusion_tie_k'),
  };
}

/** Unique tet edges as pairs (a < b). */
function tetEdges(sim: SimS1): { pairs: Int32Array } {
  const L = sim.lobe_RML;
  const n = L.nodes.length;
  const seen = new Set<number>();
  const pairs: number[] = [];
  L.tets.forEach((t, ti) => {
    const v = tetVolume(L.nodes, t);
    for (let i = 0; i < 4; i++)
      for (let j = i + 1; j < 4; j++) {
        const a = Math.min(t[i] ?? 0, t[j] ?? 0);
        const b = Math.max(t[i] ?? 0, t[j] ?? 0);
        const key = a * n + b;
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push(a, b);
      }
    if (v <= 0) throw new Error(`[slice1] lobe tet ${ti} not positive`);
  });
  return { pairs: Int32Array.from(pairs) };
}

function tetVolume(nodes: readonly (readonly number[])[], t: readonly number[]): number {
  const p = (k: number): readonly number[] => nodes[t[k] ?? 0] ?? [0, 0, 0];
  const [x0, y0, z0] = p(0) as [number, number, number];
  const [x1, y1, z1] = p(1) as [number, number, number];
  const [x2, y2, z2] = p(2) as [number, number, number];
  const [x3, y3, z3] = p(3) as [number, number, number];
  const ax = x1 - x0,
    ay = y1 - y0,
    az = z1 - z0;
  const bx = x2 - x0,
    by = y2 - y0,
    bz = z2 - z0;
  const cx = x3 - x0,
    cy = y3 - y0,
    cz = z3 - z0;
  return (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
}

/** Capacity the lobe needs (summed with later bodies' by the caller). */
export function lobeCapacity(sim: SimS1, cfg: LobeCfg): Omit<XpbdCapacity, 'planesPerParticle'> {
  const L = sim.lobe_RML;
  return {
    particles: L.nodes.length,
    distance: L.tets.length * 6, // upper bound; v2 real count 5,475
    volume: L.tets.length * 2, // + T1110 inversion guard on every tet
    targets: L.hilum_weight.filter((w) => w >= cfg.hilumSpringMinWeight).length,
  };
}

/** Add the lobe nodes, edges, volumes, hilum springs and fusion ties to `w`. */
export function buildLobe(w: XpbdWorld, sim: SimS1, cfg: LobeCfg): LobeBody {
  const L = sim.lobe_RML;
  const n = L.nodes.length;
  const S = lobeSprings(sim);
  const E = S.edgeE * cfg.edgeKScale;
  const K = S.bulk * cfg.bulkScale;
  const ramp = S.hilumRamp * cfg.hilumRampScale;
  const hw = (i: number): number => L.hilum_weight[i] ?? 0;

  const mass = new Float64Array(n);
  for (const t of L.tets) {
    const m = (tetVolume(L.nodes, t) * cfg.densityKgM3) / 4;
    for (const i of t) mass[i] = (mass[i] ?? 0) + m;
  }
  const first = w.particleCount;
  const rest = new Float64Array(n * 3);
  L.nodes.forEach(([x, y, z], i) => {
    rest.set([x, y, z], i * 3);
    const m = mass[i] ?? 0;
    w.addParticle(x, y, z, m > 0 ? 1 / m : 0);
  });

  // Edge k = E · L (× surface multiplier on surface_edges, × hilum ramp); compliance = 1 / k.
  const surfKey = new Set(L.surface_edges.map(([a, b]) => Math.min(a, b) * n + Math.max(a, b)));
  const surfMul = S.surfaceMul * cfg.surfaceEdgeScale;
  const { pairs } = tetEdges(sim);
  const edges = pairs.length / 2;
  let surfaceEdges = 0;
  for (let e = 0; e < edges; e++) {
    const a = pairs[e * 2] ?? 0;
    const b = pairs[e * 2 + 1] ?? 0;
    const len = Math.hypot(
      (rest[a * 3] ?? 0) - (rest[b * 3] ?? 0),
      (rest[a * 3 + 1] ?? 0) - (rest[b * 3 + 1] ?? 0),
      (rest[a * 3 + 2] ?? 0) - (rest[b * 3 + 2] ?? 0),
    );
    const onSurf = surfKey.has(a * n + b);
    if (onSurf) surfaceEdges++;
    const k = E * len * (onSurf ? surfMul : 1) * (1 + ramp * Math.max(hw(a), hw(b)));
    w.addDistance(first + a, first + b, len, 1 / k);
  }

  // Volume: energy ½ (K / V0) ΔV² → compliance V0 / K.
  const tets = new Int32Array(L.tets.length * 4);
  let softVolume = 0;
  L.tets.forEach((t, ti) => {
    tets.set([first + t[0], first + t[1], first + t[2], first + t[3]], ti * 4);
    const deg = L.tet_min_dihedral_deg[ti] ?? 90;
    const v0 = tetVolume(L.nodes, t);
    let alpha = v0 / K;
    if (deg < cfg.volumeSoftDeg) {
      alpha *= cfg.volumeSoftMul;
      softVolume++;
    }
    w.addVolume(first + t[0], first + t[1], first + t[2], first + t[3], v0, alpha);
    // T1110: hard one-sided inversion guard (solved last each iteration).
    if (cfg.inversionGuardFrac > 0)
      w.addVolume(
        first + t[0],
        first + t[1],
        first + t[2],
        first + t[3],
        v0 * cfg.inversionGuardFrac,
        0,
        true,
      );
  });

  const slots: number[] = [];
  const hilumAlpha = 1 / (S.hilumK * cfg.hilumSpringScale);
  for (let i = 0; i < n; i++) {
    if (hw(i) < cfg.hilumSpringMinWeight) continue;
    const s = w.addTarget(first + i, hilumAlpha);
    w.setTarget(s, rest[i * 3] ?? 0, rest[i * 3 + 1] ?? 0, rest[i * 3 + 2] ?? 0);
    slots.push(s);
  }
  const ties = new FusionTies(sim, first, S.tieK * cfg.fusionTieScale);
  w.blocks.push(ties);
  const surface: number[] = [];
  L.surface_node.forEach((f, i) => f && surface.push(i));
  return {
    first,
    count: n,
    tets,
    rest,
    surface: Int32Array.from(surface),
    hilumSlots: Int32Array.from(slots),
    targetsEnd: w.targetCount,
    edges,
    surfaceEdges,
    ties,
    softVolume,
  };
}

/** Tets whose signed volume is ≤ minFrac × rest (0 = inverted or flat). Diagnostic, not per frame. */
export function countInverted(w: XpbdWorld, body: LobeBody, minFrac = 0): number {
  const p = w.pos;
  let bad = 0;
  const v = (q: number, k: number): number => p[(body.tets[q] ?? 0) * 3 + k] ?? 0;
  const r = (q: number, k: number): number => body.rest[((body.tets[q] ?? 0) - body.first) * 3 + k] ?? 0;
  const vol = (f: (q: number, k: number) => number, t: number): number => {
    const q = t * 4;
    const ax = f(q + 1, 0) - f(q, 0),
      ay = f(q + 1, 1) - f(q, 1),
      az = f(q + 1, 2) - f(q, 2);
    const bx = f(q + 2, 0) - f(q, 0),
      by = f(q + 2, 1) - f(q, 1),
      bz = f(q + 2, 2) - f(q, 2);
    const cx = f(q + 3, 0) - f(q, 0),
      cy = f(q + 3, 1) - f(q, 1),
      cz = f(q + 3, 2) - f(q, 2);
    return ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  };
  const T = body.tets.length / 4;
  for (let t = 0; t < T; t++) if (vol(v, t) <= minFrac * vol(r, t)) bad++;
  return bad;
}
