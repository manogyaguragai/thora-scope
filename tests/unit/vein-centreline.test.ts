// T921 (HILUM_SLICE_A §A4): vein centreline fit, per-vertex tube coordinates, pose samples, blend, shipped override.
// Synthetic tubes have known centrelines; the last test runs the fit on the shipped model (node-side, gltf-transform).
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { describe, expect, it } from 'vitest';
import {
  blendCentreline,
  buildCentreline,
  centrelineVeins,
  channelMap,
  lineOrder,
  tieToParent,
  worldPoints,
} from '../../src/scene/veinCentreline';
import type { Attr, TubeSource } from '../../src/scene/veinCentreline';
import { veinCentrelineConfig as CFG } from '../../src/scene/veinCentreline.config';

const R = 0.02; // bend radius (m)
const TUBE = 0.004; // tube radius
const RINGS = 48;
const SEG = 16;
const SWEEP = Math.PI / 2;

function attr(a: number[] | Float32Array): Attr {
  return {
    count: a.length / 3,
    getX: (i) => a[i * 3] ?? 0,
    getY: (i) => a[i * 3 + 1] ?? 0,
    getZ: (i) => a[i * 3 + 2] ?? 0,
  };
}

/** Centreline point at fraction f of a quarter arc in the XY plane (centre at origin). */
const arcAt = (f: number): [number, number, number] => [R * Math.cos(f * SWEEP), R * Math.sin(f * SWEEP), 0];

/** Bent tube; morph 0 lifts everything +Z 3 mm, morph 1 lifts linearly with arc (0 → 5 mm). */
function bentTube(): TubeSource {
  const pos: number[] = [];
  const nrm: number[] = [];
  const lift: number[] = [];
  const ramp: number[] = [];
  for (let r = 0; r < RINGS; r++) {
    const f = r / (RINGS - 1);
    const a = f * SWEEP;
    const radial = [Math.cos(a), Math.sin(a), 0];
    for (let s = 0; s < SEG; s++) {
      const t = (s / SEG) * Math.PI * 2;
      const [cx, cy] = arcAt(f);
      pos.push(
        cx + TUBE * Math.cos(t) * (radial[0] ?? 0),
        cy + TUBE * Math.cos(t) * (radial[1] ?? 0),
        TUBE * Math.sin(t),
      );
      nrm.push(Math.cos(t) * (radial[0] ?? 0), Math.cos(t) * (radial[1] ?? 0), Math.sin(t));
      lift.push(0, 0, 0.003);
      ramp.push(0, 0, 0.005 * f);
    }
  }
  return {
    position: attr(pos),
    normal: attr(nrm),
    morphs: [attr(lift), attr(ramp)],
    morphNames: ['lift', 'ramp'],
    relative: true,
  };
}

const arcError = (x: number, y: number, z: number): number => Math.hypot(Math.hypot(x, y) - R, z);
const near = (p: [number, number, number]): Float64Array[] => [Float64Array.from(p)];

describe('T921 vein centreline', () => {
  const tube = bentTube();
  // Heart reference beside the f = 1 end, lobe beside f = 0: the fit must come out heart-first.
  const refs = { heart: near(arcAt(1.05)), lobe: near(arcAt(-0.05)) };
  const c = buildCentreline('synthetic', tube, refs);

  it('fits a bent tube within 0.5 mm, heart end first, rest radius ≈ tube radius', () => {
    expect(c.k).toBe(CFG.points);
    let worst = 0;
    for (let k = 0; k < c.k; k++)
      worst = Math.max(
        worst,
        arcError(c.points[k * 3] ?? 0, c.points[k * 3 + 1] ?? 0, c.points[k * 3 + 2] ?? 0),
      );
    expect(worst).toBeLessThan(0.0005);
    const [hx, hy] = arcAt(1);
    expect(Math.hypot((c.points[0] ?? 0) - hx, (c.points[1] ?? 0) - hy)).toBeLessThan(0.001);
    expect(Math.abs(c.length - R * SWEEP)).toBeLessThan(0.001);
    for (const r of c.restRadius) expect(Math.abs(r - TUBE)).toBeLessThan(0.0005);
    expect(c.residual).toBeLessThan(0.0002);
    expect(c.ends.heart[0]).toBeLessThan(c.ends.heart[1]);
  });

  it('per-vertex s is monotonic along the tube and θ wraps the full circle', () => {
    const ringS = (r: number): number => {
      let m = 0;
      for (let s = 0; s < SEG; s++) m += (c.vertexS[r * SEG + s] ?? 0) / SEG;
      return m;
    };
    // Heart end first → s falls as the ring index (f) rises.
    for (let r = 1; r < RINGS; r++) expect(ringS(r)).toBeLessThan(ringS(r - 1));
    expect(ringS(0)).toBeGreaterThan(0.98);
    expect(ringS(RINGS - 1)).toBeLessThan(0.02);
    const mid = Math.floor(RINGS / 2) * SEG;
    const th = Array.from(c.vertexTheta.subarray(mid, mid + SEG));
    for (const t of th) expect(Math.abs(t)).toBeLessThanOrEqual(Math.PI + 1e-6);
    expect(Math.max(...th) - Math.min(...th)).toBeGreaterThan(Math.PI * 1.7);
    // Consecutive ring vertices step ≈ 2π/SEG around (mod 2π).
    for (let s = 1; s < SEG; s++) {
      let d = Math.abs((th[s] ?? 0) - (th[s - 1] ?? 0));
      d = Math.min(d, 2 * Math.PI - d);
      expect(Math.abs(d - (2 * Math.PI) / SEG)).toBeLessThan(0.05);
    }
    for (const r of c.vertexR) expect(Math.abs(r - TUBE)).toBeLessThan(0.0005);
  });

  it('pose samples follow a morph-displaced tube, and the blend reproduces base + Σ w (pose − base)', () => {
    expect(c.morphNames).toEqual(['lift', 'ramp']);
    const K = c.k;
    for (let k = 0; k < K; k++) {
      const base = c.poses[k * 3 + 2] ?? 0;
      expect((c.poses[K * 3 + k * 3 + 2] ?? 0) - base).toBeCloseTo(0.003, 5);
      // ramp: lift 5 mm × f, and f = 1 − s (heart end is f = 1).
      const f = 1 - k / (K - 1);
      expect(Math.abs((c.poses[2 * K * 3 + k * 3 + 2] ?? 0) - base - 0.005 * f)).toBeLessThan(0.0003);
    }
    const out = new Float64Array(K * 3);
    blendCentreline(c, [0.5, 1], out);
    for (let k = 0; k < K; k++) {
      const f = 1 - k / (K - 1);
      expect(Math.abs((out[k * 3 + 2] ?? 0) - 0.0015 - 0.005 * f)).toBeLessThan(0.0003);
    }
    // Channel-mapped weights (morphs.ts CHANNELS order).
    const map = channelMap(c, ['x', 'ramp', 'lift']);
    expect(Array.from(map)).toEqual([2, 1]);
    const viaMap = new Float64Array(K * 3);
    blendCentreline(c, [9, 1, 0.5], viaMap, map);
    expect(Array.from(viaMap)).toEqual(Array.from(out));
  });

  it('blend allocates nothing (heap check)', () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const out = new Float32Array(c.k * 3);
    const w = new Float64Array([0.3, 0.7]);
    const map = channelMap(c, ['lift', 'ramp']);
    for (let f = 0; f < 50000; f++) blendCentreline(c, w, out, map);
    let least = Infinity;
    for (let round = 0; round < 6; round++) {
      gc();
      const before = process.memoryUsage().heapUsed;
      for (let f = 0; f < 2000; f++) blendCentreline(c, w, out, map);
      least = Math.min(least, process.memoryUsage().heapUsed - before);
    }
    expect(least).toBeLessThan(2048);
  });

  it('a shipped centreline wins over the fit: native points in index order, its radii and morphs (T993)', () => {
    // Vertex order scrambled (as meshopt leaves it); the LINES index pairs give the polyline order 2 → 0 → 1.
    const shipped: TubeSource = {
      position: attr([0.01, 0, 0, 0.03, 0, 0, 0, 0, 0]),
      index: [2, 0, 0, 1],
      radius: [0.003, 0.002, 0.004],
      morphs: [attr([0, 0.001, 0, 0, 0.003, 0, 0, 0, 0])],
      morphNames: ['lift'],
      relative: true,
    };
    expect(Array.from(lineOrder(shipped))).toEqual([2, 0, 1]);
    const s = buildCentreline('synthetic', tube, refs, shipped);
    expect(s.source).toBe('shipped');
    expect(s.k).toBe(3); // native, not CFG.points
    expect(Array.from(s.points)).toEqual([0, 0, 0, 0.01, 0, 0, 0.03, 0, 0].map(Math.fround));
    expect(Array.from(s.restRadius)).toEqual([0.004, 0.003, 0.002].map(Math.fround));
    const lift = [0, 0.001, 0.003];
    for (let k = 0; k < 3; k++)
      expect((s.poses[9 + k * 3 + 1] ?? 0) - (s.points[k * 3 + 1] ?? 0)).toBeCloseTo(lift[k] ?? 0, 6);
    expect(s.vertexS.length).toBe(RINGS * SEG);
    // Unchained pairs → vertex order.
    expect(
      Array.from(lineOrder({ position: attr([0, 0, 0, 1, 0, 0, 2, 0, 0]), index: [0, 1, 2, 1] })),
    ).toEqual([0, 1, 2]);
  });

  describe('the shipped v10 model (T993: native shipped centrelines)', async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const doc = await io.read('public/models/thorax_sim.opt.glb');
    const nodes = doc.getRoot().listNodes();
    const extrasOf = (name: string): Record<string, unknown> =>
      nodes.find((n) => n.getName() === name)?.getExtras() ?? {};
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
      const targets = prim.listTargets();
      const names = (node.getMesh()?.getExtras().targetNames as string[] | undefined) ?? [];
      const nrm = prim.getAttribute('NORMAL');
      const lines = prim.getMode() === 1; // LINES
      const idx = prim.getIndices()?.getArray();
      const rmm = node.getExtras().radius_mm as number[] | undefined;
      return {
        position: read(acc),
        ...(nrm ? { normal: read(nrm) } : {}),
        ...(lines && idx ? { index: Array.from(idx) } : {}),
        ...(lines && rmm ? { radius: rmm.map((r) => r / 1000) } : {}),
        morphs: targets.map((t) => read(t.getAttribute('POSITION') ?? acc)),
        morphNames: names,
        relative: true,
        matrix: node.getWorldMatrix(),
      };
    };
    const veins = centrelineVeins();
    const lobe = [worldPoints(tubeOf('lung_middle_lobe_right'))];
    const built = new Map<string, ReturnType<typeof buildCentreline>>();
    const lines: string[] = [];
    for (const [name, spec] of veins) {
      const heart = (spec.heartSide ?? []).map((n) => worldPoints(tubeOf(n)));
      const c = buildCentreline(
        name,
        tubeOf(name),
        { heart, lobe },
        tubeOf(spec.object ?? name + CFG.shippedSuffix),
      );
      built.set(name, c);
      const mm = (m: number): string => (m * 1000).toFixed(2);
      lines.push(
        `${name}: K=${c.k} len=${mm(c.length)}mm residual=${mm(c.residual)}mm ` +
          `r=${mm(Math.min(...c.restRadius))}..${mm(Math.max(...c.restRadius))}mm`,
      );
    }
    console.info(`[T993] shipped centrelines\n  ${lines.join('\n  ')}`);
    const trunk = built.get('middle_lobe_vein');
    const branches = ['middle_lobe_vein_V4', 'middle_lobe_vein_V5'];
    // Raw shipped junction (before the snap): V4/V5 points 0–2 vs trunk −5/−3/−1, base + every morph alone.
    const rawGap = new Map<string, number>();
    for (const b of branches) {
      const c = built.get(b);
      if (!c || !trunk) continue;
      rawGap.set(b, junctionGap(c, trunk, [0, 1, 2], [trunk.k - 5, trunk.k - 3, trunk.k - 1]));
    }
    const ties = new Map(
      branches.map((b) => {
        const c = built.get(b);
        return [b, trunk && c ? tieToParent(c, trunk) : 0];
      }),
    );

    it('the manifest veins, native shipped points (32 / 41 / 33), heart end first', () => {
      expect(veins.map(([n]) => n)).toEqual([
        'middle_lobe_vein',
        'middle_lobe_vein_V4',
        'middle_lobe_vein_V5',
      ]);
      expect(veins.map(([n]) => built.get(n)?.k)).toEqual([32, 41, 33]);
      for (const [name] of veins) {
        const c = built.get(name);
        expect(c?.source).toBe('shipped');
        expect(c?.morphNames.length).toBe(6);
        expect(c?.poses.every(Number.isFinite)).toBe(true);
        expect(c?.ends.heart[0] ?? 1).toBeLessThan(c?.ends.heart[1] ?? 0);
      }
    });

    it('radii match the node extras radius_mm and the mesh around each point', () => {
      for (const [name, spec] of veins) {
        const c = built.get(name);
        const rmm = extrasOf(spec.object ?? name + CFG.shippedSuffix).radius_mm as number[];
        expect(rmm.length).toBe(c?.k);
        for (let k = 0; k < (c?.k ?? 0); k++)
          expect(Math.abs((c?.restRadius[k] ?? 0) * 1000 - (rmm[k] ?? 0))).toBeLessThan(1e-4);
        expect(c?.residual ?? 1).toBeLessThan(0.0005); // the mesh is a tube of those radii (m)
      }
    });

    it('vertex → (ring s, angle) by projection covers every vertex, s ∈ [0, 1], every point has its ring', () => {
      for (const [name] of veins) {
        const c = built.get(name);
        if (!c) throw new Error(name);
        expect(c.vertexS.length).toBe(tubeOf(name).position.count);
        // Arc of each point along the native polyline; each vertex → its nearest point by arc.
        const arc = [0];
        for (let k = 1; k < c.k; k++)
          arc.push(
            (arc[k - 1] ?? 0) +
              Math.hypot(
                (c.points[k * 3] ?? 0) - (c.points[k * 3 - 3] ?? 0),
                (c.points[k * 3 + 1] ?? 0) - (c.points[k * 3 - 2] ?? 0),
                (c.points[k * 3 + 2] ?? 0) - (c.points[k * 3 - 1] ?? 0),
              ),
          );
        const total = arc[c.k - 1] ?? 1;
        const perPoint = new Array<number>(c.k).fill(0);
        for (let i = 0; i < c.vertexS.length; i++) {
          const s = c.vertexS[i] ?? NaN;
          expect(s >= 0 && s <= 1).toBe(true);
          expect(Number.isFinite(c.vertexTheta[i] ?? NaN)).toBe(true);
          let best = 0;
          for (let k = 1; k < c.k; k++)
            if (Math.abs((arc[k] ?? 0) / total - s) < Math.abs((arc[best] ?? 0) / total - s)) best = k;
          perPoint[best] = (perPoint[best] ?? 0) + 1;
        }
        expect(Math.min(...perPoint)).toBeGreaterThan(0);
      }
    });

    it('junction tie: V4 / V5 points 0–2 = trunk −5 / −3 / −1 in every pose (±0.1 mm)', () => {
      if (!trunk) throw new Error('trunk');
      for (const b of branches) {
        const c = built.get(b);
        if (!c) throw new Error(b);
        expect(rawGap.get(b) ?? 1).toBeLessThan(1e-4); // as shipped
        expect(ties.get(b)).toBe(3);
        expect(c.tie?.parent).toBe('middle_lobe_vein');
        expect(Array.from(c.tie?.pairs ?? [])).toEqual([0, trunk.k - 5, 1, trunk.k - 3, 2, trunk.k - 1]);
        expect(junctionGap(c, trunk, [0, 1, 2], [trunk.k - 5, trunk.k - 3, trunk.k - 1])).toBeLessThan(1e-4);
        // Blends too (mixed weights, the same influences on both).
        const w = [0.3, 0.8, 0, 1, 0.5, 0.2];
        const ob = new Float64Array(c.k * 3);
        const ot = new Float64Array(trunk.k * 3);
        blendCentreline(c, w, ob);
        blendCentreline(trunk, w, ot);
        for (const [i, j] of [
          [0, trunk.k - 5],
          [1, trunk.k - 3],
          [2, trunk.k - 1],
        ] as const)
          expect(
            Math.hypot(...[0, 1, 2].map((q) => (ob[i * 3 + q] ?? 0) - (ot[j * 3 + q] ?? 0))),
          ).toBeLessThan(1e-4);
      }
    });
  });
});

/** Largest distance (m) between branch points bi and parent points pj, over the base and every morph pose alone. */
function junctionGap(
  b: ReturnType<typeof buildCentreline>,
  p: ReturnType<typeof buildCentreline>,
  bi: readonly number[],
  pj: readonly number[],
): number {
  let worst = 0;
  for (let m = -1; m < b.morphNames.length; m++) {
    const pm = m < 0 ? -1 : p.morphNames.indexOf(b.morphNames[m] ?? '');
    for (let q = 0; q < bi.length; q++) {
      const ob = (m + 1) * b.k * 3 + (bi[q] ?? 0) * 3;
      const op = (pm + 1) * p.k * 3 + (pj[q] ?? 0) * 3;
      worst = Math.max(
        worst,
        Math.hypot(
          (b.poses[ob] ?? 0) - (p.poses[op] ?? 0),
          (b.poses[ob + 1] ?? 0) - (p.poses[op + 1] ?? 0),
          (b.poses[ob + 2] ?? 0) - (p.poses[op + 2] ?? 0),
        ),
      );
    }
  }
  return worst;
}
