// T920 (Hilum slice A3): XPBD chain solver. One test per AC in docs/HILUM_SLICE_A.md §A3.
// Allocation check: V8's gc is exposed at runtime (v8.setFlagsFromString + vm.runInNewContext('gc'), no CLI flag
// needed). After a long JIT warm-up the heap is collected, then heapUsed is compared across 2,000 step() calls; the
// smallest growth over 6 rounds must stay under 2 KB. One boxed number or temp object per call (>= 16 B) would add
// >= 32 KB in EVERY round, while one-off background noise (concurrent JIT code, a GC mid-round) hits single rounds
// only, so the minimum is robust in CI. Measured: ~0.1 B/step steady state.
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  ChainWorld,
  END_FIRST,
  END_LAST,
  physicsConfig,
  type PhysicsConfig,
  type SplitResult,
} from '../../src/sim/physics';

const DT = 1 / 60;
const noGravity: PhysicsConfig = { ...physicsConfig, gravity: [0, 0, 0] };

/** n particles from origin along dir (unit), total length len. */
function line(n: number, len: number, o: readonly number[], dir: readonly number[]): Float64Array {
  const r = new Float64Array(n * 3);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < 3; j++) r[i * 3 + j] = (o[j] ?? 0) + ((dir[j] ?? 0) * len * i) / (n - 1);
  return r;
}

function run(w: ChainWorld, seconds: number, each?: (t: number) => void): void {
  const frames = Math.round(seconds / DT);
  for (let f = 0; f < frames; f++) {
    each?.(f * DT);
    w.step(DT);
  }
}

function p3(w: ChainWorld, chain: number, i: number): [number, number, number] {
  const p = w.particleIndex(chain, i);
  return [w.pos[p * 3] ?? 0, w.pos[p * 3 + 1] ?? 0, w.pos[p * 3 + 2] ?? 0];
}

const dist = (a: readonly number[], b: readonly number[]) =>
  Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0), (a[2] ?? 0) - (b[2] ?? 0));

/** Three 12-particle veins, pinned both ends, 6 cm long, along +Z at different heights. */
function threeChains(cfg: PhysicsConfig = physicsConfig): { w: ChainWorld; ids: number[] } {
  const w = new ChainWorld(cfg);
  const ids: number[] = [];
  for (let c = 0; c < 3; c++) {
    const id = w.createChain(line(12, 0.06, [c * 0.01, 0, 0], [0, 0, 1]));
    w.setAnchor(id, END_FIRST, c * 0.01, 0, 0);
    w.setAnchor(id, END_LAST, c * 0.01, 0, 0.06);
    ids.push(id);
  }
  return { w, ids };
}

/** Scripted instruments sweeping through the chains: a peanut sphere, a shaft capsule, a jaw opening and closing. */
function sweep(w: ChainWorld, t: number): void {
  const c = w.colliders;
  c.clear();
  c.addSphere(
    0.01 + 0.02 * Math.sin(t * 1.3),
    0.004 * Math.sin(t * 2.1),
    0.03 + 0.02 * Math.sin(t * 0.7),
    0.004,
  );
  const y = 0.012 * Math.sin(t * 0.9);
  c.addCapsule(-0.02, y, 0.02 + 0.01 * Math.cos(t), 0.04, y, 0.025, 0.003);
  const gap = 0.006 * (0.5 + 0.5 * Math.sin(t * 0.5));
  c.addJaw(0.01, 0, 0.045, 0, 1, 0, 1, 0, 0, 0.02, 0.006, gap, 1);
}

describe('ChainWorld (XPBD vein chain)', () => {
  it('10 simulated minutes with moving colliders: no NaN, bounded energy, damps out after', () => {
    const { w } = threeChains();
    let maxKE = 0;
    let bad = false;
    run(w, 600, (t) => {
      sweep(w, t);
      const ke = w.kineticEnergy();
      if (!Number.isFinite(ke)) bad = true;
      if (ke > maxKE) maxKE = ke;
    });
    for (let p = 0; p < w.particleCount; p++) {
      const x = w.pos[p * 3] ?? 0;
      const y = w.pos[p * 3 + 1] ?? 0;
      const z = w.pos[p * 3 + 2] ?? 0;
      expect(Number.isFinite(x + y + z + (w.fill[p] ?? 0) + (w.stretch[p] ?? 0))).toBe(true);
      expect(Math.hypot(x, y, z)).toBeLessThan(0.2); // stays near the hilum
    }
    expect(bad).toBe(false);
    // 3 chains x 4.8 g at the speed cap would be ~16 mJ; scripted motion stays far below.
    expect(maxKE).toBeLessThan(5e-3);
    w.colliders.clear();
    run(w, 2);
    expect(w.kineticEnergy()).toBeLessThan(1e-7);
  });

  it('a released chain settles within 2 s', () => {
    const w = new ChainWorld();
    const id = w.createChain(line(12, 0.06, [0, 0, 0], [0, 0, 1]));
    w.setTargetsEnabled(id, false); // free to fall: worst case
    w.setAnchor(id, END_FIRST, 0, 0, 0);
    run(w, 2);
    expect(w.maxSpeed()).toBeLessThan(0.005);
    const before = p3(w, id, END_LAST);
    run(w, 0.25);
    expect(dist(before, p3(w, id, END_LAST))).toBeLessThan(0.0005);
    expect(p3(w, id, END_LAST)[1]).toBeLessThan(-0.05); // hangs toward -Y (mediastinum)
  });

  it('soft targets hold the posed rest pose', () => {
    const w = new ChainWorld();
    const id = w.createChain(line(12, 0.06, [0, 0, 0], [0, 0, 1]));
    w.setAnchor(id, END_FIRST, 0, 0, 0);
    run(w, 2);
    expect(Math.abs(p3(w, id, END_LAST)[1])).toBeLessThan(0.002);
    for (let i = 0; i < 12; i++) w.setTarget(id, i, 0, 0.001 * i, 0.06 * (i / 11));
    run(w, 2);
    expect(p3(w, id, END_LAST)[1]).toBeGreaterThan(0.009);
  });

  it('stretched 1.5x rest: radius factor ~0.82 (1/sqrt(stretch)) and fill drops', () => {
    const w = new ChainWorld(noGravity);
    const id = w.createChain(line(12, 0.04, [0, 0, 0], [0, 0, 1]));
    w.setTargetsEnabled(id, false);
    w.setAnchor(id, END_FIRST, 0, 0, 0);
    w.setAnchor(id, END_LAST, 0, 0, 0.06);
    run(w, 3);
    for (let i = 1; i < 11; i++) {
      const p = w.particleIndex(id, i);
      expect(w.stretch[p] ?? 0).toBeCloseTo(1.5, 1);
      expect(Math.abs((w.radiusFactor[p] ?? 0) - 1 / Math.sqrt(1.5))).toBeLessThan(0.02);
      expect(w.fill[p] ?? 0).toBeLessThan(0.9);
    }
  });

  it('a closed jaw region flattens only the particles between the jaws', () => {
    const w = new ChainWorld(noGravity);
    const id = w.createChain(line(12, 0.055, [0, 0, 0], [0, 0, 1]));
    w.setAnchor(id, END_FIRST, 0, 0, 0);
    w.setAnchor(id, END_LAST, 0, 0, 0.055);
    w.colliders.addJaw(0, 0, 0.0275, 0, 1, 0, 1, 0, 0, 0.012, 0.004, 0, 0);
    w.colliders.addCapsule(-0.012, 0.001, 0.0275, 0.012, 0.001, 0.0275, 0.001, 0); // own blade: ignored inside
    run(w, 1);
    const mid = w.particleIndex(id, 5);
    expect(w.fill[mid] ?? 0).toBeLessThanOrEqual(physicsConfig.output.fillMinJaw + 1e-6);
    expect(Math.abs(w.pos[mid * 3 + 1] ?? 0)).toBeLessThan(1e-4);
    expect(w.fill[w.particleIndex(id, 1)] ?? 0).toBeGreaterThan(0.95);
  });

  it('split: heart end stays near the cut, lobe end follows a moved lobe anchor', () => {
    const w = new ChainWorld();
    const id = w.createChain(line(12, 0.06, [0, 0, 0], [0, 0, 1]));
    w.setAnchor(id, END_FIRST, 0, 0, 0);
    w.setAnchor(id, END_LAST, 0, 0, 0.06);
    run(w, 1);
    const out: SplitResult = { heart: -1, lobe: -1, s: 0 };
    expect(w.split(id, 0.5, out)).toBe(true);
    expect(w.chainActive[id]).toBe(0);
    const cut = p3(w, out.heart, END_LAST);
    expect(dist(cut, p3(w, out.lobe, END_FIRST))).toBeLessThan(1e-9);
    // Arc mapping for the renderer.
    expect(w.chainRoot[out.heart]).toBe(id);
    expect(w.chainRoot[out.lobe]).toBe(id);
    expect(w.chainArcHi[out.heart] ?? 0).toBeLessThan(out.s);
    expect(w.chainArcLo[out.lobe] ?? 0).toBeCloseTo(out.s, 6);
    expect(w.arc[w.particleIndex(out.heart, END_FIRST)]).toBe(0);
    expect(w.arc[w.particleIndex(out.lobe, END_LAST)]).toBe(1);

    run(w, 2);
    const heartEnd = p3(w, out.heart, END_LAST);
    const d = dist(heartEnd, cut);
    expect(d).toBeLessThan(0.004);
    expect(d).toBeGreaterThan(0.001); // it did retract
    expect(heartEnd[2]).toBeLessThan(cut[2]); // toward its pin (z = 0)

    const lobeCut0 = p3(w, out.lobe, END_FIRST);
    expect(lobeCut0[1]).toBeLessThan(cut[1] - 0.005); // free end drops toward -Y
    // Lobe moves 2 cm toward the head over 1 s.
    run(w, 1, (t) => w.setAnchor(out.lobe, END_LAST, 0.02 * t, 0, 0.06));
    w.setAnchor(out.lobe, END_LAST, 0.02, 0, 0.06);
    run(w, 2);
    expect(dist(p3(w, out.lobe, END_LAST), [0.02, 0, 0.06])).toBeLessThan(1e-9);
    expect(p3(w, out.lobe, END_FIRST)[0] - lobeCut0[0]).toBeGreaterThan(0.01);
    expect(dist(p3(w, out.heart, END_LAST), cut)).toBeLessThan(0.004);
  });

  it('split rejects out-of-range arcs and a full pool', () => {
    const w = new ChainWorld({ ...physicsConfig, capacity: { ...physicsConfig.capacity, chains: 2 } });
    const id = w.createChain(line(8, 0.04, [0, 0, 0], [0, 0, 1]));
    const out: SplitResult = { heart: -1, lobe: -1, s: 0 };
    expect(w.split(id, 0, out)).toBe(false);
    expect(w.split(id, 1, out)).toBe(false);
    expect(w.split(id, 0.5, out)).toBe(false); // needs 2 more chain slots
  });

  it('T994: a pose that shortens the chain leaves slack (rest ≥ minLengthFrac), taken up as a curve within maxBendDeg', () => {
    const w = new ChainWorld(noGravity);
    const n = 21;
    const id = w.createChain(line(n, 0.04, [0, 0, 0], [0, 0, 1]), {
      targetCompliance: 1e6,
      bendCompliance: 20,
    }); // targets and bend ~off: the floor + turn limit decide
    // The pose squeezes it to half its length along the same line; a small sideways nudge picks the bow's side.
    const pose = line(n, 0.02, [0, 0, 0], [0, 0, 1]);
    w.setAnchor(id, END_FIRST, 0, 0, 0);
    w.setAnchor(id, END_LAST, 0, 0, 0.02);
    for (let i = 1; i < n - 1; i++)
      w.pos[w.particleIndex(id, i) * 3] = 1e-4 * Math.sin((Math.PI * i) / (n - 1));
    run(w, 4, () => w.setRestPose(id, pose));
    let len = 0;
    let turn = 0;
    for (let i = 0; i < n - 1; i++) {
      const a = p3(w, id, i);
      const b = p3(w, id, i + 1);
      len += dist(a, b);
      if (i < n - 2) {
        const c = p3(w, id, i + 2);
        const u = [0, 1, 2].map((k) => (b[k] ?? 0) - (a[k] ?? 0));
        const v = [0, 1, 2].map((k) => (c[k] ?? 0) - (b[k] ?? 0));
        const cos = u.reduce((s, x, k) => s + x * (v[k] ?? 0), 0) / (Math.hypot(...u) * Math.hypot(...v));
        turn = Math.max(turn, (Math.acos(Math.min(1, cos)) * 180) / Math.PI);
      }
    }
    expect(len / 0.04).toBeGreaterThanOrEqual(physicsConfig.chain.minLengthFrac - 0.01);
    expect(turn).toBeLessThanOrEqual(physicsConfig.chain.maxBendDeg + 1);
    expect(w.maxSpeed()).toBeLessThan(0.001);
    // A lengthened pose is not strain: the chain rests at the pose's length.
    const long = line(n, 0.05, [0, 0, 0], [0, 0, 1]);
    w.setAnchor(id, END_LAST, 0, 0, 0.05);
    run(w, 2, () => w.setRestPose(id, long));
    expect(w.stretch[w.particleIndex(id, 10)] ?? 0).toBeCloseTo(1, 2);
  });

  it('step() allocates nothing (heap check)', () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const { w } = threeChains();
    run(w, 200, (t) => sweep(w, t)); // colliders set
    for (let f = 0; f < 50000; f++) w.step(DT); // JIT warm-up of this exact call site
    let least = Infinity;
    for (let round = 0; round < 6; round++) {
      gc();
      const before = process.memoryUsage().heapUsed;
      for (let f = 0; f < 2000; f++) w.step(DT);
      least = Math.min(least, process.memoryUsage().heapUsed - before);
    }
    expect(least).toBeLessThan(2048);
  });

  it('cost: 3 chains x 12 particles at 120 Hz', () => {
    const { w } = threeChains();
    run(w, 5, (t) => sweep(w, t));
    const frames = 3000;
    const t0 = performance.now();
    for (let f = 0; f < frames; f++) {
      sweep(w, f * DT);
      w.step(DT);
    }
    const us = ((performance.now() - t0) * 1000) / frames;
    console.info(`[T920] step() ${us.toFixed(1)} us/frame (3 x 12 particles, 2 substeps)`);
    expect(us).toBeLessThan(1000);
  });
});
