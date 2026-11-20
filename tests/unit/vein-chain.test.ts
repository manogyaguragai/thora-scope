import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { VeinCentreline } from '../../src/scene/veinCentreline';
import { VeinChainCore, arcQuat, graspFalloff, nearestOnPolyline } from '../../src/scene/veinChain';
import type { VeinSpec } from '../../src/scene/veinChain';
import { CHAIN_TEX_W } from '../../src/scene/veinChainShader';
import { veinChainConfig } from '../../src/scene/veinChain.config';

// T922: pin / target maths of the chain-driven veins (Node, no renderer).
// K = the tier's chainPoints (8 low … 16 high); every case runs for each (describe.each below).
let K = 12;
const ROW = CHAIN_TEX_W * 4; // floats per texture row (texture width = the largest tier's K)
const MORPH = 'retract_hilum';
const ZERO = new Float64Array(1);
const CHANNELS = [MORPH];

/** Straight vein from `from` along +X, `len` long; its one morph moves the lobe end by `lobeShift` (linear ramp). */
function line(name: string, from: number[], len: number, lobeShift: number[]): VeinCentreline {
  const points = new Float32Array(K * 3);
  const poses = new Float32Array(2 * K * 3);
  for (let k = 0; k < K; k++) {
    const u = k / (K - 1);
    const p = [(from[0] ?? 0) + u * len, from[1] ?? 0, from[2] ?? 0];
    for (let c = 0; c < 3; c++) {
      points[k * 3 + c] = p[c] ?? 0;
      poses[k * 3 + c] = p[c] ?? 0;
      poses[K * 3 + k * 3 + c] = (p[c] ?? 0) + u * (lobeShift[c] ?? 0);
    }
  }
  return {
    name,
    source: 'fit',
    k: K,
    length: len,
    points,
    tangents: new Float32Array(K * 3),
    normals: new Float32Array(K * 3),
    binormals: new Float32Array(K * 3),
    restRadius: new Float32Array(K).fill(0.004),
    morphNames: [MORPH],
    poses,
    vertexS: new Float32Array(0),
    vertexTheta: new Float32Array(0),
    vertexR: new Float32Array(0),
    residual: 0,
    ends: { heart: [NaN, NaN], lobe: [NaN, NaN] },
  };
}

function setup(): { core: VeinChainCore; data: Float32Array } {
  const trunk = line('trunk', [0, 0, 0], 0.04, [0, 0, 0.01]);
  const branch = line('branch', [0.04, 0, 0], 0.02, [0, 0, 0.004]);
  const specs: VeinSpec[] = [
    { line: trunk, parent: -1, heartNormal: [0, 1, 0], heartPulse: 0.0002 },
    { line: branch, parent: 0, heartNormal: [0, 0, 0], heartPulse: 0 },
  ];
  const data = new Float32Array(2 * veinChainConfig.rowsPerVein * ROW);
  return { core: new VeinChainCore(specs, data, CHANNELS), data };
}

// Channel values are a Float64Array in the app (morphs.ts); plain arrays would make the reads polymorphic.
const run = (core: VeinChainCore, s: number, w: number[], hb = 0): void => {
  const v = Float64Array.from(w);
  for (let i = 0; i < Math.round(s * 60); i++) core.update(1 / 60, v, hb);
};
const texel = (data: Float32Array, vein: number, row: number, k: number): number[] => {
  const o = (vein * veinChainConfig.rowsPerVein + row) * ROW + k * 4;
  return Array.from(data.subarray(o, o + 4));
};

describe.each([8, 12, 16])('vein chain (T922), K = %i', (k) => {
  beforeAll(() => {
    K = k;
  });

  it('helpers: falloff, shortest-arc quaternion, nearest point on a polyline', () => {
    expect(graspFalloff(0, 0.02)).toBe(1);
    expect(graspFalloff(0.01, 0.02)).toBeCloseTo(0.5, 6);
    expect(graspFalloff(0.03, 0.02)).toBe(0);
    const q = new Float32Array(4);
    arcQuat(1, 0, 0, 1, 0, 0, q, 0);
    expect(Array.from(q)).toEqual([0, 0, 0, 1]);
    arcQuat(1, 0, 0, 0, 1, 0, q, 0); // 90° about +Z
    expect(q[2]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(q[3]).toBeCloseTo(Math.SQRT1_2, 6);
    const seg = new Float64Array(2);
    nearestOnPolyline([0, 0, 0, 1, 0, 0, 2, 0, 0], 1.5, 1, 0, seg);
    expect(Array.from(seg)).toEqual([1, 0.5]);
  });

  it('no contact: the chain sits on its morph-blended targets (vertex deviation < 0.5 mm), any morph weight', () => {
    const { core, data } = setup();
    for (const w of [0, 0.5, 1]) {
      run(core, 2, [w]);
      expect(core.maxVertexDeviation()).toBeLessThan(0.0005);
      // Lobe-end target follows the morph; the chain particle sits on it (pinned).
      const t = texel(data, 0, 1, K - 1);
      expect(t[2]).toBeCloseTo(0.01 * w, 6);
      expect(texel(data, 0, 0, K - 1)[2]).toBeCloseTo(0.01 * w, 6);
    }
  });

  it('no contact on an unevenly spaced centreline (chord arcs ≠ index fractions): still < 0.5 mm', () => {
    const c = line('bent', [0, 0, 0], 0.04, [0, 0, 0.01]);
    for (let k = 0; k < K; k++) {
      const u = k / (K - 1);
      c.points[k * 3] = c.poses[k * 3] = 0.04 * u * u; // quadratic spacing
      c.poses[K * 3 + k * 3] = c.points[k * 3] ?? 0;
      c.points[k * 3 + 1] = c.poses[k * 3 + 1] = 0.01 * Math.sin(u * 3);
      c.poses[K * 3 + k * 3 + 1] = c.points[k * 3 + 1] ?? 0;
    }
    const data = new Float32Array(veinChainConfig.rowsPerVein * ROW);
    const core = new VeinChainCore(
      [{ line: c, parent: -1, heartNormal: [0, 1, 0], heartPulse: 0 }],
      data,
      CHANNELS,
    );
    for (const w of [0, 1]) {
      run(core, 2, [w]);
      expect(core.maxVertexDeviation()).toBeLessThan(0.0005);
    }
  });

  it('heart end follows the heartbeat pulse along the heart-side normal', () => {
    const { core, data } = setup();
    run(core, 0.5, [0], 1);
    expect(texel(data, 0, 0, 0)[1]).toBeCloseTo(0.0002, 7);
    run(core, 0.5, [0], 0);
    expect(texel(data, 0, 0, 0)[1]).toBeCloseTo(0, 7);
  });

  it('a grasp-and-pull at the lobe end draws the vein out: lobe pin moves with the tissue, stretch > 1, thinner, paler', () => {
    const { core, data } = setup();
    run(core, 1, [0]);
    // Grasp at the trunk's lobe end, pulled 12 mm outward along the vein (falloff radius 20 mm).
    core.grasp.set([0.04, 0, 0, 0.012, 0, 0, 0.02]);
    run(core, 2, [0]);
    expect(texel(data, 0, 0, K - 1)[0]).toBeCloseTo(0.052, 5); // the lobe end moves with the tissue (falloff 1)
    expect(texel(data, 0, 1, K - 1)[0]).toBeCloseTo(0.052, 5); // today's centreline carries the same offset
    expect(core.maxStretch()).toBeGreaterThan(1.1);
    const k = K - 3; // inside the falloff, where the offset gradient stretches the vein
    expect(texel(data, 0, 0, k)[3]).toBeLessThan(0.95); // radius factor
    expect(texel(data, 0, 3, k)[3]).toBeGreaterThan(0); // strain colour weight
    expect(texel(data, 0, 1, k)[3]).toBeLessThan(1); // tension fill
    // Let go: back on the targets, round and unstrained.
    core.grasp.fill(0);
    run(core, 2, [0]);
    expect(core.maxVertexDeviation()).toBeLessThan(0.0005);
  });

  it('a pushed trunk deflects, its branch heart end rides along, and both settle back within 2 s of release', () => {
    const { core, data } = setup();
    run(core, 1, [0]);
    const c = core.world.colliders;
    for (let i = 0; i < 60; i++) {
      c.clear();
      c.addSphere(0.03, -0.005, 0, 0.008); // from below, near the trunk's lobe end
      core.update(1 / 60, ZERO, 0);
    }
    const dev = (v: number, k: number): number => {
      const p = texel(data, v, 0, k);
      const t = texel(data, v, 1, k);
      return Math.hypot((p[0] ?? 0) - (t[0] ?? 0), (p[1] ?? 0) - (t[1] ?? 0), (p[2] ?? 0) - (t[2] ?? 0));
    };
    expect(dev(0, Math.round((0.03 / 0.04) * (K - 1)))).toBeGreaterThan(0.002);
    // Branch heart end = branch target + trunk deviation at the junction (trunk's last particle, pinned) → small.
    const jx = texel(data, 0, 0, K - 1);
    expect(texel(data, 1, 0, 0)[0]).toBeCloseTo(jx[0] ?? 0, 4);
    c.clear();
    run(core, 2, [0]);
    expect(core.maxVertexDeviation()).toBeLessThan(0.0005);
  });

  it('update() allocates no objects (heap check, as physics-chain.test.ts)', () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const { core } = setup();
    const w = Float64Array.of(0.3);
    core.grasp.set([0.06, 0, 0, 0.004, 0, 0, 0.02]);
    for (let f = 0; f < 50000; f++) core.update(1 / 60, w, f % 2);
    let least = Infinity;
    for (let round = 0; round < 10; round++) {
      gc();
      const before = process.memoryUsage().heapUsed;
      for (let f = 0; f < 2000; f++) core.update(1 / 60, w, f % 2);
      least = Math.min(least, process.memoryUsage().heapUsed - before);
    }
    // No objects or arrays per call. Allowed: at most 2 boxed doubles (12 B each) where V8 chooses not to inline a
    // call that takes a double (step(dt), setAnchor); measured 0 B or exactly 24 B per call depending on the JIT run.
    expect(least).toBeLessThan(2000 * 24 + 2048);
  });
});

// T923: stapling on chains — split mapping, stumps, sealed ends, over-stretch.
describe.each([8, 16])('vein chain stapling (T923), K = %i', (k) => {
  beforeAll(() => {
    K = k;
  });
  const lobeEnd = (core: VeinChainCore): number[] => {
    const w = core.world;
    const r = core.veins[0];
    const id = r && r.cut >= 0 ? r.lobe : (r?.id ?? 0);
    const p = (w.chainStart[id] ?? 0) + (w.chainCount[id] ?? 1) - 1;
    return Array.from(w.pos.subarray(p * 3, p * 3 + 3));
  };
  const heartCut = (core: VeinChainCore): number[] => {
    const w = core.world;
    const id = core.veins[0]?.heart ?? 0;
    const p = (w.chainStart[id] ?? 0) + (w.chainCount[id] ?? 1) - 1;
    return Array.from(w.pos.subarray(p * 3, p * 3 + 3));
  };

  it('divide splits at the nearest arc; vertices map to the heart set below the cut and the lobe set above it', () => {
    const { core, data } = setup();
    run(core, 1, [0]);
    expect(core.divide('trunk', 0.02, 0.001, 0)).toBe(true);
    expect(core.divide('trunk', 0.02, 0, 0)).toBe(false); // once
    expect(core.divide('nope', 0, 0, 0)).toBe(false);
    const cut = texel(data, 0, 8, 0)[0] ?? 0;
    expect(cut).toBeGreaterThan(0.4);
    expect(cut).toBeLessThan(0.6);
    run(core, 0.5, [0]);
    // Heart set: every texel lies on the heart piece (x ≤ the cut); lobe set: on the lobe piece (x ≥ the cut).
    for (let i = 0; i < K; i++) {
      expect(texel(data, 0, 0, i)[0] ?? 1).toBeLessThanOrEqual(0.02 + 0.001);
      expect(texel(data, 0, 4, i)[0] ?? 0).toBeGreaterThanOrEqual(0.02 - 0.001);
    }
    // The whole vein never reads the lobe set before a split.
    core.reset();
    expect(texel(data, 0, 8, 0)[0]).toBe(2);
  });

  it('stumps: the heart end retracts 2–3 mm and stays put; the lobe stump follows the lobe when it moves', () => {
    const { core } = setup();
    run(core, 1, [0]);
    core.divide('trunk', 0.02, 0, 0);
    run(core, 2, [0]);
    const h0 = heartCut(core);
    expect(h0[0] ?? 1).toBeLessThan(0.02); // retracted toward its pin
    expect(Math.hypot((h0[0] ?? 0) - 0.02, h0[1] ?? 0, h0[2] ?? 0)).toBeLessThan(0.004);
    // Lobe moves (morph: lobe end + 10 mm z): the lobe stump follows, the heart stump stays.
    run(core, 2, [1]);
    expect(lobeEnd(core)[2]).toBeCloseTo(0.01, 4);
    const h1 = heartCut(core);
    expect(
      Math.hypot((h1[0] ?? 0) - (h0[0] ?? 0), (h1[1] ?? 0) - (h0[1] ?? 0), (h1[2] ?? 0) - (h0[2] ?? 0)),
    ).toBeLessThan(0.006);
    // At rest within 2 s.
    expect(core.world.maxSpeed()).toBeLessThan(0.002);
  });

  it('T995: 1 s after the fire the two cut ends stand ≥ seal.minGapM apart; the heart end settles toward the bed', () => {
    const trunk = setup().core.veins[0]?.line;
    if (!trunk) throw new Error('no trunk');
    // Bed under the vein: +Y normal (slack.depthSign −1: the heart stump settles toward −Y).
    const data = new Float32Array(veinChainConfig.rowsPerVein * ROW);
    const core = new VeinChainCore([{ line: trunk, parent: -1, heartNormal: [0, 1, 0], heartPulse: 0, bedNormal: [0, 1, 0], triS: Float32Array.of(0.45, 0.52, 0.48, 0.55, 0.1, 0.9) }], data, CHANNELS); // prettier-ignore
    run(core, 1, [0]);
    expect(core.divide('trunk', 0.02, 0, 0)).toBe(true);
    run(core, 1, [0]);
    const w = core.world;
    const r = core.veins[0];
    if (!r) throw new Error('no vein');
    const h = ((w.chainStart[r.heart] ?? 0) + (w.chainCount[r.heart] ?? 1) - 1) * 3;
    const l = (w.chainStart[r.lobe] ?? 0) * 3;
    const gap = Math.hypot(
      (w.pos[h] ?? 0) - (w.pos[l] ?? 0),
      (w.pos[h + 1] ?? 0) - (w.pos[l + 1] ?? 0),
      (w.pos[h + 2] ?? 0) - (w.pos[l + 2] ?? 0),
    );
    expect(gap).toBeGreaterThanOrEqual(veinChainConfig.seal.minGapM);
    expect(w.pos[h + 1] ?? 0).toBeLessThan(-0.5 * veinChainConfig.seal.heartDropM); // low: toward the bed
    // The shader's seam band + sealed span (row 8 .z/.w) are written once divided (0 band while whole).
    const t = texel(data, 0, 8, 0);
    // (seam bands: the triangles across the cut reach 0.45 … 0.55; the 0.1 … 0.9 sliver is capped at bandMaxM)
    const cut = t[0] ?? 0;
    const bmax = veinChainConfig.seal.bandMaxM / 0.04;
    expect(t[2]).toBeCloseTo(
      Math.min(bmax, (cut - 0.1) * veinChainConfig.seal.seamK + veinChainConfig.seal.bandEps),
      5,
    );
    expect(t[3]).toBeCloseTo(
      Math.min(bmax, (0.9 - cut) * veinChainConfig.seal.seamK + veinChainConfig.seal.bandEps),
      5,
    );
    expect(texel(data, 0, 8, 1)[0] ?? 0).toBeGreaterThan(0); // sealed span
    core.reset();
    expect(texel(data, 0, 8, 0)[2]).toBe(0);
  });

  it('the specimen out: the lobe stump and the branch on it collapse; the heart stump stays', () => {
    const { core, data } = setup();
    run(core, 0.5, [0]);
    core.divide('trunk', 0.02, 0, 0);
    expect(core.specimenOut()).toEqual(['branch']);
    for (let i = 0; i < K; i++) {
      expect(texel(data, 0, 4, i)[3]).toBe(0); // trunk lobe set
      expect(texel(data, 1, 0, i)[3]).toBe(0); // branch
    }
    expect(texel(data, 0, 0, 1)[3]).toBeGreaterThan(0.4); // heart set drawn
    core.reset();
    run(core, 0.1, [0]);
    expect(texel(data, 1, 0, 1)[3]).toBeGreaterThan(0.4);
  });

  it('split pieces take their rest shape from the pose at their arcs (the heart retraction kept, never the root)', () => {
    const { core } = setup();
    run(core, 0.5, [0]);
    const spy = vi.spyOn(core.world, 'setRestPose');
    run(core, 0.1, [0]);
    expect(spy.mock.calls.map((c) => c[0])).toContain(core.veins[0]?.id);
    core.divide('trunk', 0.02, 0, 0);
    spy.mockClear();
    run(core, 0.1, [0]);
    const ids = spy.mock.calls.map((c) => c[0]);
    expect(ids).not.toContain(core.veins[0]?.id); // the inactive root
    expect(ids).toContain(core.veins[0]?.heart);
    expect(ids).toContain(core.veins[0]?.lobe);
    expect(ids).toContain(core.veins[1]?.id); // the branch is still whole
    // The pose lengthens the vein after the split (morph: lobe end + 10 mm): no strain builds up in the pieces, and the
    // heart cut end keeps its retraction (it stays short of the cut point).
    run(core, 2, [1]);
    expect(core.maxStretch()).toBeLessThan(1.05);
    const w = core.world;
    const h = core.veins[0]?.heart ?? 0;
    const last = (w.chainStart[h] ?? 0) + (w.chainCount[h] ?? 1) - 1;
    expect(w.arc[last] ?? 1).toBeLessThan(core.veins[0]?.cut ?? 0);
  });

  it('over-stretch past the limit raises one event per vein and episode', () => {
    const { core } = setup();
    run(core, 0.5, [0]);
    expect(core.overMask).toBe(0);
    core.grasp.set([0.04, 0, 0, 0.03, 0, 0, 0.012]); // a 30 mm pull at the lobe end, short falloff
    const events = [0, 0];
    for (let i = 0; i < 120; i++) {
      core.update(1 / 60, ZERO, 0);
      for (let v = 0; v < 2; v++) if (core.overMask & (1 << v)) events[v] = (events[v] ?? 0) + 1;
      core.overMask = 0;
    }
    expect(events[0]).toBe(1); // the trunk: once per episode
    expect(events[1] ?? 0).toBeLessThanOrEqual(1);
    expect(core.overAt[0]).toBeGreaterThan(0.02);
  });
});
