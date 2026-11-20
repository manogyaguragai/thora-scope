// T994 (HILUM_SLICE_B §B3 "let the chain own the poses"): the shipped v10 vein centrelines (trunk, V4, V5) on the
// chain solver in the guided poses the walkthrough steps use. No vein shorter than minLengthFrac × its rest length,
// no joint turned past maxBendDeg (slack is a gentle curve, not a crumple), V4/V5 points 0–2 on the trunk.
// T994b (Q25): no free particle above the fascia sheet (mediastinal_pleura_hilum, posed with the same shape keys)
// where the sheet covers the posed vein: the vein's top stays under it.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { describe, expect, it } from 'vitest';
import { physicsConfig } from '../../src/sim/physics';
import { VeinChainCore } from '../../src/scene/veinChain';
import type { SheetSource, VeinSpec } from '../../src/scene/veinChain';
import { CHAIN_TEX_W } from '../../src/scene/veinChainShader';
import { veinChainConfig } from '../../src/scene/veinChain.config';
import { buildCentreline, centrelineVeins, tieToParent, worldPoints } from '../../src/scene/veinCentreline';
import type { Attr, TubeSource, VeinCentreline } from '../../src/scene/veinCentreline';
import { veinCentrelineConfig as CFG } from '../../src/scene/veinCentreline.config';

const MORPHS = [
  'collapse_RUL',
  'collapse_RML',
  'collapse_RLL',
  'retract_hilum',
  'retract_RML_lateral',
  'retract_fissure',
];
const OLV = { collapse_RUL: 1, collapse_RML: 1, collapse_RLL: 1 };
/** The guided poses (steps 1–8 state: one-lung ventilation from step 1 on; the reflection ramps 0.30 / 0.55 / 1). */
const POSES: [string, Record<string, number>][] = [
  ['rest', {}],
  ['OLV', OLV],
  ['retract_hilum 0.30', { ...OLV, retract_hilum: 0.3 }],
  ['retract_hilum 0.55', { ...OLV, retract_hilum: 0.55 }],
  ['retract_hilum 1.0', { ...OLV, retract_hilum: 1 }],
  ['retract_hilum + RML_lateral', { ...OLV, retract_hilum: 1, retract_RML_lateral: 1 }],
  ['retract_hilum + fissure', { ...OLV, retract_hilum: 1, retract_fissure: 1 }],
  ['retract_fissure', { ...OLV, retract_fissure: 1 }],
];

const attr = (a: Float32Array): Attr => ({
  count: a.length / 3,
  getX: (i) => a[i * 3] ?? 0,
  getY: (i) => a[i * 3 + 1] ?? 0,
  getZ: (i) => a[i * 3 + 2] ?? 0,
});

type Bed = [number, number, number];
async function shippedVeins(): Promise<{ lines: VeinCentreline[]; beds: Bed[]; sheet: SheetSource }> {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read('public/models/thorax_sim.opt.glb');
  const nodes = doc.getRoot().listNodes();
  const tubeOf = (name: string): TubeSource => {
    const node = nodes.find((n) => n.getName() === name);
    const prim = node?.getMesh()?.listPrimitives()[0];
    const acc = prim?.getAttribute('POSITION');
    if (!node || !prim || !acc) throw new Error(`${name}: missing in glb`);
    const read = (a: NonNullable<typeof acc>): Attr => {
      const out = new Float32Array(a.getCount() * 3);
      const e = [0, 0, 0];
      for (let i = 0; i < a.getCount(); i++) out.set(a.getElement(i, e), i * 3);
      return attr(out);
    };
    const nrm = prim.getAttribute('NORMAL');
    const lines = prim.getMode() === 1;
    const idx = prim.getIndices()?.getArray();
    const rmm = node.getExtras().radius_mm as number[] | undefined;
    return {
      position: read(acc),
      ...(nrm ? { normal: read(nrm) } : {}),
      ...(lines && idx ? { index: Array.from(idx) } : {}),
      ...(lines && rmm ? { radius: rmm.map((r) => r / 1000) } : {}),
      morphs: prim.listTargets().map((t) => read(t.getAttribute('POSITION') ?? acc)),
      morphNames: (node.getMesh()?.getExtras().targetNames as string[] | undefined) ?? [],
      relative: true,
      matrix: node.getWorldMatrix(),
      ...(idx && !lines ? { index: Array.from(idx) } : {}),
    };
  };
  const lobe = [worldPoints(tubeOf('lung_middle_lobe_right'))];
  const out: VeinCentreline[] = [];
  for (const [name, spec] of centrelineVeins()) {
    const heart = (spec.heartSide ?? []).map((n) => worldPoints(tubeOf(n)));
    const c = buildCentreline(
      name,
      tubeOf(name),
      { heart, lobe },
      tubeOf(spec.object ?? name + CFG.shippedSuffix),
    );
    const parent = out.find((p) => p.name === spec.heartSide?.[0]);
    if (parent) tieToParent(c, parent);
    out.push(c);
  }
  // Bed normal (as buildVeinChain): from the bed structure's vertex nearest each vein's middle point to that point.
  const bp = worldPoints(tubeOf(veinChainConfig.bedStructure));
  const beds = out.map((c): Bed => {
    const o = (c.k >> 1) * 3;
    const P = [0, 1, 2].map((q) => c.points[o + q] ?? 0);
    let best = Infinity;
    let at = 0;
    for (let i = 0; i < bp.length / 3; i++) {
      const d = Math.hypot(...[0, 1, 2].map((q) => (bp[i * 3 + q] ?? 0) - (P[q] ?? 0)));
      if (d < best) {
        best = d;
        at = i;
      }
    }
    const v = [0, 1, 2].map((q) => (P[q] ?? 0) - (bp[at * 3 + q] ?? 0));
    const l = Math.hypot(...v) || 1;
    return [(v[0] ?? 0) / l, (v[1] ?? 0) / l, (v[2] ?? 0) / l];
  });
  // The fascia sheet in world space (as buildVeinChain's sheetSource).
  const sh = tubeOf(veinChainConfig.sheet.structure);
  const lin = Array.from(sh.matrix ?? []);
  lin[12] = lin[13] = lin[14] = 0;
  const sheet: SheetSource = {
    pos: worldPoints(sh),
    deltas: sh.morphs.map((m) => worldPoints({ position: m, matrix: lin })),
    names: sh.morphNames,
    index: sh.index ?? [],
  };
  return { lines: out, beds, sheet };
}

/** Every sheet crossing s (m, signed: > 0 above p) of the line p + s·n, with |cos| between the triangle and n. */
const rays = (
  S: Float64Array,
  I: ArrayLike<number>,
  p: number[],
  n: ArrayLike<number>,
): [number, number][] => {
  const out: [number, number][] = [];
  const [nx = 0, ny = 0, nz = 0] = [n[0], n[1], n[2]];
  for (let t = 0; t + 2 < I.length; t += 3) {
    const a = (I[t] ?? 0) * 3, b = (I[t + 1] ?? 0) * 3, c = (I[t + 2] ?? 0) * 3; // prettier-ignore
    const A = [S[a] ?? 0, S[a + 1] ?? 0, S[a + 2] ?? 0];
    const e1 = [0, 1, 2].map((q) => (S[b + q] ?? 0) - (A[q] ?? 0));
    const e2 = [0, 1, 2].map((q) => (S[c + q] ?? 0) - (A[q] ?? 0));
    const [e1x = 0, e1y = 0, e1z = 0] = e1;
    const [e2x = 0, e2y = 0, e2z = 0] = e2;
    const hx = ny * e2z - nz * e2y, hy = nz * e2x - nx * e2z, hz = nx * e2y - ny * e2x; // prettier-ignore
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (Math.abs(det) < 1e-18) continue;
    const sx = (p[0] ?? 0) - (A[0] ?? 0), sy = (p[1] ?? 0) - (A[1] ?? 0), sz = (p[2] ?? 0) - (A[2] ?? 0); // prettier-ignore
    const u = (sx * hx + sy * hy + sz * hz) / det;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x; // prettier-ignore
    const v = (nx * qx + ny * qy + nz * qz) / det;
    if (v < 0 || u + v > 1) continue;
    const fl = Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x) || 1;
    out.push([(e2x * qx + e2y * qy + e2z * qz) / det, Math.abs(det) / fl]);
  }
  return out;
};
/** Nearest point of polyline P (K×3) to x: its position. */
const nearestOn = (P: ArrayLike<number>, K: number, x: number[]): number[] => {
  let best = Infinity;
  let at = [0, 0, 0];
  for (let q = 0; q < K - 1; q++) {
    const A = [0, 1, 2].map((c) => P[q * 3 + c] ?? 0);
    const E = [0, 1, 2].map((c) => (P[q * 3 + 3 + c] ?? 0) - (A[c] ?? 0));
    const ee = E.reduce((t, v) => t + v * v, 0) || 1e-30;
    const u = Math.min(1, Math.max(0, E.reduce((t, v, c) => t + v * ((x[c] ?? 0) - (A[c] ?? 0)), 0) / ee));
    const Q = A.map((v, c) => v + u * (E[c] ?? 0));
    const d = Math.hypot(...Q.map((v, c) => v - (x[c] ?? 0)));
    if (d < best) {
      best = d;
      at = Q;
    }
  }
  return at;
};
const dot = (a: ArrayLike<number>, b: ArrayLike<number>): number =>
  (a[0] ?? 0) * (b[0] ?? 0) + (a[1] ?? 0) * (b[1] ?? 0) + (a[2] ?? 0) * (b[2] ?? 0);
/** A crossing at the particle counts as the same sheet layer as over the pose when its height (along n) is within
 *  this of that layer's (m); none: the layer's height over the pose stands in (a flat sheet there). */
const LAYER_BAND = 0.005;
/** The sheet "lies over" the posed vein where its first crossing up faces the bed normal within 60° (|cos| ≥ this):
 *  a steeper facet is the side wall of a fold, where a height along the normal is ill-conditioned (a 0.1 mm step sideways
 *  moves the crossing by ~1 mm). */
const FACING = 0.5;

const len = (p: ArrayLike<number>, a: number, n: number): number => {
  let l = 0;
  for (let i = a; i < a + n - 1; i++)
    l += Math.hypot(
      (p[i * 3 + 3] ?? 0) - (p[i * 3] ?? 0),
      (p[i * 3 + 4] ?? 0) - (p[i * 3 + 1] ?? 0),
      (p[i * 3 + 5] ?? 0) - (p[i * 3 + 2] ?? 0),
    );
  return l;
};
/** Largest turn (degrees) between neighbouring segments of particles a..a+n−1. */
const maxTurn = (p: ArrayLike<number>, a: number, n: number): number => {
  let m = 0;
  for (let i = a; i < a + n - 2; i++) {
    const u = [0, 1, 2].map((c) => (p[i * 3 + 3 + c] ?? 0) - (p[i * 3 + c] ?? 0));
    const v = [0, 1, 2].map((c) => (p[i * 3 + 6 + c] ?? 0) - (p[i * 3 + 3 + c] ?? 0));
    const d = (u[0] ?? 0) * (v[0] ?? 0) + (u[1] ?? 0) * (v[1] ?? 0) + (u[2] ?? 0) * (v[2] ?? 0);
    const c = d / (Math.hypot(...u) * Math.hypot(...v) || 1);
    m = Math.max(m, (Math.acos(Math.min(1, Math.max(-1, c))) * 180) / Math.PI);
  }
  return m;
};

/** Turn limits per joint, the test's view of physics chain.maxBendDeg: a joint the shipped shape already turns more
 *  (the trunk's fork hook, V5's wavy start) keeps that turn as its limit. TOL_GENTLE: a natively gentle joint may pass
 *  maxBendDeg by this much (the hard limit is one sweep per solver pass, the soft targets pull against it); TOL_SHARP:
 *  a natively sharp joint by this much over its own shipped turn (the shape keys sharpen the fork hook). Joints next
 *  to a pinned (tied) particle are the junction: they turn as the trunk puts them. */
const TOL_GENTLE = 15;
/** The rest length never goes below minLengthFrac (ChainWorld.setRestPose, exact); the solved length may sit this far
 *  under it where the soft targets press on a wavy stretch (V5's shipped start packs ~1.5 % against a smoother pose). */
const LEN_TOL = 0.02;
/** Largest lift of a free particle off today's centreline along the bed normal (m; T994b: lift only, sinking is
 *  allowed): the fascia over the veins lies 0.4–0.6 mm off them, so a slack bow has to stay in the bed. */
const OFF_BED = 0.001;
/** T994b: how far (m) a vein's top may pass the sheet where the sheet covers the posed vein (along the bed normal). */
const SHEET_TOL = 0.0003;
const TOL_SHARP = 30;
/** Turn (degrees) at joint k of the polyline p (particles k − 1, k, k + 1 from offset a). */
const turnAt = (p: ArrayLike<number>, a: number, k: number): number => maxTurn(p, a + k - 1, 3);

describe('vein chains own the guided poses (T994, shipped v10 centrelines)', async () => {
  const { lines, beds, sheet } = await shippedVeins();
  const specs: VeinSpec[] = lines.map((line) => {
    const side = centrelineVeins().find(([n]) => n === line.name)?.[1].heartSide?.[0];
    return {
      line,
      parent: lines.findIndex((l) => l.name === side),
      heartNormal: [0, 0, 0],
      heartPulse: 0,
      bedNormal: beds[lines.indexOf(line)] ?? [0, 0, 0],
    };
  });
  const data = new Float32Array(lines.length * veinChainConfig.rowsPerVein * CHAIN_TEX_W * 4);
  const core = new VeinChainCore(specs, data, MORPHS, sheet);
  const posedSheet = new Float64Array(sheet.pos.length);
  const w = core.world;
  const values = new Float64Array(MORPHS.length);
  const run = (pose: Record<string, number>, s: number): void => {
    for (let m = 0; m < MORPHS.length; m++) values[m] = pose[MORPHS[m] ?? ''] ?? 0;
    for (let f = 0; f < Math.round(s * 60); f++) core.update(1 / 60, values, 0);
  };
  const report: string[] = [];
  const results = POSES.map(([name, pose]) => {
    run(pose, 3);
    posedSheet.set(Array.from(sheet.pos));
    sheet.names.forEach((m, j) => {
      const wt = pose[m] ?? 0;
      const D = sheet.deltas[j];
      if (wt && D)
        for (let i = 0; i < posedSheet.length; i++) posedSheet[i] = (posedSheet[i] ?? 0) + wt * (D[i] ?? 0);
    });
    const veins = core.veins.map((r) => {
      const a = w.chainStart[r.id] ?? 0;
      const n = w.chainCount[r.id] ?? 0;
      // From the last tied junction point on (V4 / V5 0–2 are pinned onto the trunk: those spans are the trunk's).
      const j = r.line.tie ? Math.max(...r.line.tie.pairs.filter((_, q) => q % 2 === 0)) : 0;
      const rest = len(r.line.points, j, r.line.k - j);
      // Worst excess over the joint's limit, gentle (shipped turn ≤ maxBendDeg) and sharp joints apart.
      let gentle = -Infinity;
      let sharp = -Infinity;
      let posedGentle = -Infinity;
      for (let k = 1; k < n - 1; k++) {
        if (w.pinned[a + k - 1] || w.pinned[a + k] || w.pinned[a + k + 1]) continue;
        const native = turnAt(r.line.points, 0, k);
        const chain = turnAt(w.pos, a, k);
        if (native <= physicsConfig.chain.maxBendDeg + 1e-6) {
          gentle = Math.max(gentle, chain - physicsConfig.chain.maxBendDeg);
          posedGentle = Math.max(posedGentle, turnAt(r.tgt, 0, k) - physicsConfig.chain.maxBendDeg);
        } else sharp = Math.max(sharp, chain - native);
      }
      // Off the bed: how far any free particle sits from today's centreline along the bed normal (the tissue over the
      // vein lies on the posed vein; a slack bow must not lift it through that tissue).
      const N = r.bed;
      let off = 0;
      for (let k = j + 1; k < n; k++) {
        let bd = Infinity;
        let bn = 0;
        for (let q = 0; q < r.line.k - 1; q++) {
          const A = [0, 1, 2].map((c) => r.tgt[q * 3 + c] ?? 0);
          const E = [0, 1, 2].map((c) => (r.tgt[q * 3 + 3 + c] ?? 0) - (A[c] ?? 0));
          const P = [0, 1, 2].map((c) => (w.pos[(a + k) * 3 + c] ?? 0) - (A[c] ?? 0));
          const ee = E.reduce((t, x) => t + x * x, 0) || 1e-30;
          const u = Math.min(1, Math.max(0, P.reduce((t, x, c) => t + x * (E[c] ?? 0), 0) / ee));
          const D = P.map((x, c) => x - u * (E[c] ?? 0));
          const dd = Math.hypot(...D);
          if (dd < bd) {
            bd = dd;
            bn = D.reduce((t, x, c) => t + x * (N[c] ?? 0), 0); // T994b: lift only (slack may sink into the bed)
          }
        }
        off = Math.max(off, bn);
      }
      // T994b: where the sheet covers the posed vein (the first crossing up along the bed normal from the pose's point
      // nearest the particle lies within coverM, faces the normal (FACING) and clears the pose's own top, i.e. ≥ its
      // radius), the chain's top
      // stays under that sheet layer, sampled at the particle (the layer's crossing there): its height above the
      // particle ≥ the radius − tol. Where the shipped sheet cuts through the posed vein (< radius) the shape keys
      // already show the vein through it: counted (`pokes`), not judged.
      let over = -Infinity;
      let covered = 0;
      let pokes = 0;
      const nb = r.bedNow;
      for (let k = j + 1; k < n - 1; k++) {
        const x = [0, 1, 2].map((c) => w.pos[(a + k) * 3 + c] ?? 0);
        const T = nearestOn(r.tgt, r.line.k, x);
        let tu = Infinity;
        let fc = 0;
        for (const [q, cs] of rays(posedSheet, sheet.index, T, nb))
          if (q > 0 && q < tu) {
            tu = q;
            fc = cs;
          }
        if (!(tu <= veinChainConfig.sheet.coverM) || fc < FACING) continue;
        const rad = r.line.restRadius[k] ?? r.radius;
        if (tu < rad) {
          pokes++;
          continue;
        }
        covered++;
        const layer = dot(T, nb) + tu;
        const hx = dot(x, nb);
        let hs = layer - hx;
        let bd = LAYER_BAND;
        for (const [q] of rays(posedSheet, sheet.index, x, nb))
          if (Math.abs(hx + q - layer) < bd) {
            bd = Math.abs(hx + q - layer);
            hs = q;
          }
        over = Math.max(over, rad - hs);
      }
      return {
        over,
        covered,
        pokes,
        off,
        name: r.name,
        posed: len(r.tgt, j, r.line.k - j) / rest,
        chain: len(w.pos, a + j, n - j) / rest,
        gentle,
        sharp,
        posedGentle,
      };
    });
    const speed = w.maxSpeed();
    report.push(
      `${name}: ${veins.map((v) => `${v.name.replace('middle_lobe_vein', 'MLV')} len ${v.posed.toFixed(2)}→${v.chain.toFixed(2)} gentle-joint excess ${v.posedGentle.toFixed(0)}°→${v.gentle.toFixed(0)}° sharp ${v.sharp.toFixed(0)}° lift ${(v.off * 1000).toFixed(1)} mm over-sheet ${(v.over * 1000).toFixed(1)} mm (${v.covered} covered, ${v.pokes} pose-through)`).join(' | ')} speed ${speed.toFixed(4)}`,
    );
    return { name, veins, speed };
  });
  console.info(
    `[T994] guided poses: length / rest (pose → chain); worst turn over maxBendDeg ${physicsConfig.chain.maxBendDeg}° at natively gentle joints (pose → chain), over the shipped turn at sharp ones\n  ${report.join('\n  ')}`,
  );

  it.each(POSES.map(([n]) => n))(
    '%s: every vein ≥ minLengthFrac × rest, no joint folded, at rest',
    (name) => {
      const res = results.find((q) => q.name === name);
      for (const v of res?.veins ?? []) {
        expect(v.chain, `${v.name} length / rest`).toBeGreaterThanOrEqual(
          physicsConfig.chain.minLengthFrac - LEN_TOL,
        );
        expect(v.gentle, `${v.name} gentle joint over maxBendDeg (deg)`).toBeLessThanOrEqual(TOL_GENTLE);
        expect(v.sharp, `${v.name} sharp joint over its shipped turn (deg)`).toBeLessThanOrEqual(TOL_SHARP);
        // T994b: no lift off the bed in any guided pose (the slack sinks into the bed, under the fascia).
        expect(v.off, `${v.name} lifted off its bed (m)`).toBeLessThan(OFF_BED);
        expect(v.over, `${v.name} above the fascia sheet where it covers the vein (m)`).toBeLessThanOrEqual(
          SHEET_TOL,
        );
      }
      expect(res?.speed ?? 1).toBeLessThan(0.001); // settled after 3 s (no drift, no jitter)
    },
  );

  it('V4 / V5 points 0–2 sit on the trunk particles they are tied to (±0.2 mm), in a retracted pose', () => {
    run({ ...OLV, retract_hilum: 1, retract_RML_lateral: 1 }, 2);
    const trunk = core.veins[0];
    if (!trunk) throw new Error('trunk');
    const ta = w.chainStart[trunk.id] ?? 0;
    for (const r of core.veins.slice(1)) {
      const pairs = r.line.tie?.pairs ?? [];
      expect(pairs.length).toBe(6);
      const a = w.chainStart[r.id] ?? 0;
      for (let q = 0; q < pairs.length; q += 2) {
        const i = a + (pairs[q] ?? 0);
        const j = ta + (pairs[q + 1] ?? 0);
        const d = Math.hypot(...[0, 1, 2].map((c) => (w.pos[i * 3 + c] ?? 0) - (w.pos[j * 3 + c] ?? 0)));
        expect(d, `${r.name} point ${pairs[q]}`).toBeLessThan(0.0002);
        if (q > 0) expect(w.pinned[i]).toBe(1);
      }
    }
  });
});
