// T1102: slice-1 vessel / bronchus rods in the shared XPBD world on the real sim_s1.json, with the real colliders and
// the real rod meshes (public/slice1/s1_blockout.glb via @gltf-transform/core). Rest hold, pull straightening with the
// stretch limit, coupling error, rod skin rest reconstruction, no allocation in the frame path.
import { readFileSync } from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { NodeIO } from '@gltf-transform/core';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ColliderSource } from '../../src/slice1/colliders';
import { parseSimS1 } from '../../src/slice1/load';
import { couplingError, rodSprings, updateStretch } from '../../src/slice1/rods';
import { slice1Config } from '../../src/slice1/slice1.config';
import { buildRodSkin, buildSoftCore, ROD_MESHES, type SoftCore } from '../../src/slice1/soft';
import type { RodSkin } from '../../src/slice1/skinRods';
import { countInverted } from '../../src/slice1/tets';

const DT = 1 / 60;
const LIMIT = slice1Config.sim.rods.vesselStretchLimit;
const sim = parseSimS1(JSON.parse(readFileSync('public/slice1/sim_s1.json', 'utf8')) as unknown);

interface Prim {
  pos: Float32Array;
  nrm: Float32Array;
  idx: Uint32Array;
}

async function readGlb(): Promise<Map<string, Prim>> {
  const doc = await new NodeIO().read('public/slice1/s1_blockout.glb');
  const out = new Map<string, Prim>();
  for (const n of doc.getRoot().listNodes()) {
    const p = n.getMesh()?.listPrimitives()[0];
    if (!p) continue;
    out.set(n.getName(), {
      pos: Float32Array.from(p.getAttribute('POSITION')?.getArray() ?? []),
      nrm: Float32Array.from(p.getAttribute('NORMAL')?.getArray() ?? []),
      idx: Uint32Array.from(p.getIndices()?.getArray() ?? []),
    });
  }
  return out;
}

const rodIdx = (core: SoftCore, name: string): number => (core.rods.names as readonly string[]).indexOf(name);

/** Max distance (m) moved by any rod particle between two snapshots. */
function rodDrift(core: SoftCore, a: Float64Array, b: Float64Array): number {
  let m = 0;
  for (const p of core.rods.pidx) {
    const o = p * 3;
    m = Math.max(
      m,
      Math.hypot(
        (a[o] ?? 0) - (b[o] ?? 0),
        (a[o + 1] ?? 0) - (b[o + 1] ?? 0),
        (a[o + 2] ?? 0) - (b[o + 2] ?? 0),
      ),
    );
  }
  return m;
}

/** End-to-end distance / arc length of a rod (1 = straight cord). */
function straightness(core: SoftCore, name: string): number {
  const r = rodIdx(core, name);
  const b = core.rods;
  const pos = core.world.pos;
  const pt = (i: number): number[] => {
    const p = (b.pidx[(b.off[r] ?? 0) + i] ?? 0) * 3;
    return [pos[p] ?? 0, pos[p + 1] ?? 0, pos[p + 2] ?? 0];
  };
  const n = b.count[r] ?? 0;
  let arc = 0;
  for (let i = 0; i < n - 1; i++) arc += Math.hypot(...pt(i + 1).map((v, k) => v - (pt(i)[k] ?? 0)));
  return Math.hypot(...pt(n - 1).map((v, k) => v - (pt(0)[k] ?? 0))) / arc;
}

const vesselMax = (core: SoftCore): number => {
  let m = 0;
  core.rods.names.forEach((_, r) => {
    if (core.rods.kind[r] !== 1) m = Math.max(m, core.rods.stretch[r] ?? 1);
  });
  return m;
};

const JOIN_BOUND = 0.0005; // T1124: join gap / step ≤ 0.5 mm

/** T1124: per join (branch root on its parent point), the worst change in length (m) of a render-mesh edge whose
 *  two vertices are skinned to different rods (the seam), within 6 mm of the join point at rest: a gap or step
 *  between the parent and branch skins shows up there (smooth bending only strains the short edge a little). */
function joinSteps(
  core: SoftCore,
  skins: readonly { skin: RodSkin; prim: Prim; rods: readonly string[] }[],
): Record<string, number> {
  const out: Record<string, number> = {};
  const b = core.rods;
  for (const { skin, prim, rods } of skins) {
    const pos = Float32Array.from(prim.pos);
    const nrm = Float32Array.from(prim.nrm);
    skin.update(core.world.pos, pos, nrm);
    const idx = rods.map((n) => rodIdx(core, n));
    const rodOf = (v: number): number => {
      const i = skin.seg[v] ?? -1;
      let k = 0;
      for (const r of idx) {
        k += b.count[r] ?? 0;
        if (i < k) return i < 0 ? -1 : r;
      }
      return -1;
    };
    const len = (P: ArrayLike<number>, u: number, v: number): number =>
      Math.hypot(...[0, 1, 2].map((k) => (P[u * 3 + k] ?? 0) - (P[v * 3 + k] ?? 0)));
    for (const name of rods) {
      const rod = sim.rods[name as keyof typeof sim.rods];
      if (!rod.parent || !rods.includes(rod.parent)) continue;
      const j = rod.points[0] ?? [0, 0, 0];
      const near = (v: number): boolean =>
        Math.hypot(...[0, 1, 2].map((k) => (prim.pos[v * 3 + k] ?? 0) - (j[k] ?? 0))) < 0.006;
      let worst = 0;
      for (let t = 0; t < prim.idx.length; t += 3)
        for (let e = 0; e < 3; e++) {
          const u = prim.idx[t + e] ?? 0;
          const v = prim.idx[t + ((e + 1) % 3)] ?? 0;
          if (!near(u) || !near(v) || rodOf(u) === rodOf(v)) continue;
          const dd = Math.abs(len(pos, u, v) - len(prim.pos, u, v));
          worst = Math.max(worst, dd);
        }
      out[`${rod.parent}/${name}`] = worst;
    }
  }
  return out;
}

const fmtMm = (r: Record<string, number>): string =>
  Object.entries(r)
    .map(([k, v]) => `${k} ${(v * 1000).toFixed(3)}`)
    .join(', ');

describe('slice1 rods (T1102)', () => {
  let core: SoftCore;
  let glb: Map<string, Prim>;
  const skins: { skin: RodSkin; prim: Prim; rods: readonly string[] }[] = [];

  beforeAll(async () => {
    glb = await readGlb();
    const sources: ColliderSource[] = slice1Config.sim.colliders.meshes.map((name) => {
      const p = glb.get(name);
      if (!p) throw new Error(`${name} missing`);
      return { name, positions: p.pos, index: p.idx };
    });
    const rml = glb.get('bo_lobe_RML') as Prim;
    core = buildSoftCore(sim, sources, rml.pos, rml.nrm);
    for (const { mesh, rods } of ROD_MESHES) {
      const prim = glb.get(mesh) as Prim;
      skins.push({ skin: buildRodSkin(core, sim, rods, prim.pos, prim.nrm), prim, rods });
    }
  }, 60_000);

  it('builds rods + coupling; rod skins reconstruct the rest mesh', () => {
    const s = core.stats();
    // v2: 98 rod points − 5 branch roots, each the parent's `parent_point` particle (trunk, V4, V5, B4, B5).
    let points = 0;
    let branches = 0;
    for (const n of core.rods.names) {
      points += sim.rods[n].points.length;
      if (sim.rods[n].parent) branches++;
    }
    expect(s.rodParticles).toBe(points - branches);
    expect(s.rodParticles).toBe(93);
    expect(core.rods.coupling.count).toBe(sim.lobe_RML.rod_coupling.length);
    expect(core.rods.couplingDataDiff).toBeLessThan(2e-5); // json dist rounded to 10 µm
    for (const { skin, prim } of skins) {
      const out = Float32Array.from(prim.pos);
      const nrm = Float32Array.from(prim.nrm);
      skin.update(core.world.pos, out, nrm);
      let err = 0;
      let nErr = 0;
      for (let i = 0; i < out.length; i += 3) {
        err = Math.max(
          err,
          Math.hypot(
            (out[i] ?? 0) - (prim.pos[i] ?? 0),
            (out[i + 1] ?? 0) - (prim.pos[i + 1] ?? 0),
            (out[i + 2] ?? 0) - (prim.pos[i + 2] ?? 0),
          ),
        );
        const d =
          (nrm[i] ?? 0) * (prim.nrm[i] ?? 0) +
          (nrm[i + 1] ?? 0) * (prim.nrm[i + 1] ?? 0) +
          (nrm[i + 2] ?? 0) * (prim.nrm[i + 2] ?? 0);
        nErr = Math.max(nErr, 1 - d);
      }
      expect(err).toBeLessThan(1e-6);
      expect(nErr).toBeLessThan(1e-5);
    }
    console.info(
      `[T1102] build: ${JSON.stringify({ rodParticles: s.rodParticles, distance: s.distance, targets: s.targets })}`,
    );
  });

  it('T1124: shared roots, kinematic points, stiffness from springs_start_values', () => {
    const b = core.rods;
    const inv = core.world.invMass;
    const pt = (r: number, i: number): number => b.pidx[(b.off[r] ?? 0) + i] ?? -1;
    b.names.forEach((n, r) => {
      const rod = sim.rods[n];
      if (rod.parent) expect(pt(r, 0)).toBe(pt(rodIdx(core, rod.parent), rod.parent_point ?? -1));
      if (n === 'spv') for (let i = 0; i < (b.count[r] ?? 0); i++) expect(inv[pt(r, i)]).toBe(0);
      else if (rod.fixed_root) {
        expect(inv[pt(r, 0)]).toBe(0);
        expect(inv[pt(r, 1)]).toBe(0);
        expect(inv[pt(r, 2)]).toBeGreaterThan(0);
      } else expect(inv[pt(r, 1)]).toBeGreaterThan(0);
    });
    const k = rodSprings(sim);
    expect(k).toEqual({ stretch: 3000, bend: { vein: 40, artery: 40, bronchus: 4000 }, coupling: 1500 });
    for (let c = 0; c < b.coupling.count; c++) expect(b.coupling.alpha[c]).toBeCloseTo(1 / 1500, 12);
    expect(Object.keys(joinSteps(core, skins)).sort()).toEqual([
      'spv/trunk',
      'stem/B4',
      'stem/B5',
      'trunk/V4',
      'trunk/V5',
    ]);
  });

  it('(a) 10 s at rest: rods hold their shape, stretch ~1, coupling held', () => {
    // The lobe settles ~2 mm on its support springs (T1101 design); coupled rods follow it but add < 0.5 mm of their
    // own, and nothing creeps once settled (2 → 10 s).
    const rest = core.world.pos.slice();
    let at2 = rest;
    for (let f = 1; f <= 600; f++) {
      core.advance(DT);
      if (f === 120) at2 = core.world.pos.slice();
    }
    let lobeSag = 0;
    for (let i = core.lobe.first; i < core.lobe.first + core.lobe.count; i++)
      lobeSag = Math.max(
        lobeSag,
        Math.hypot(...[0, 1, 2].map((k) => (core.world.pos[i * 3 + k] ?? 0) - (rest[i * 3 + k] ?? 0))),
      );
    const raw = rodDrift(core, rest, core.world.pos);
    const drift = rodDrift(core, at2, core.world.pos);
    const s = core.stats();
    const st = Object.values(s.stretch);
    const coup = couplingError(core.world, core.rods);
    console.info(
      `[T1102] rest 10 s: rod drift from rest ${(raw * 1000).toFixed(3)} mm (lobe sag ${(lobeSag * 1000).toFixed(3)}), ` +
        `2→10 s ${(drift * 1000).toFixed(4)} mm, stretch ${Math.min(...st).toFixed(5)}–${Math.max(...st).toFixed(5)}, ` +
        `coupling err ${(coup * 1000).toFixed(4)} mm, solver ${s.solverMsMean.toFixed(3)} ms mean / ${s.solverMsP95.toFixed(3)} p95 (node)`,
    );
    const joins = joinSteps(core, skins);
    console.info(`[T1124] join step at rest (mm): ${fmtMm(joins)}`);
    for (const v of Object.values(joins)) expect(v).toBeLessThanOrEqual(JOIN_BOUND);
    expect(drift).toBeLessThan(0.0005);
    expect(raw).toBeLessThan(lobeSag + 0.0005);
    for (const v of st) expect(Math.abs(v - 1)).toBeLessThan(0.01);
    expect(s.limitHit).toBe(false);
    expect(coup).toBeLessThan(0.001);
  }, 60_000);

  it('(d) step + stretch + rod skin update allocate nothing (heap check)', () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const { skin, prim } = skins[0] as { skin: RodSkin; prim: Prim };
    const out = Float32Array.from(prim.pos);
    const nrm = Float32Array.from(prim.nrm);
    // world.step + stretch + skin (advance() also reads performance.now() twice: 16 B HeapNumber each, timing only).
    const frame = (): void => {
      core.world.step(DT);
      updateStretch(core.world, core.rods, LIMIT);
      skin.update(core.world.pos, out, nrm);
    };
    for (let f = 0; f < 2000; f++) frame();
    let least = Infinity;
    const rounds: number[] = [];
    for (let round = 0; round < 10; round++) {
      gc();
      const before = process.memoryUsage().heapUsed;
      for (let f = 0; f < 100; f++) frame();
      rounds.push(process.memoryUsage().heapUsed - before);
      least = Math.min(least, rounds[round] ?? 0);
    }
    console.info(`[T1102] heap growth per 100-frame round (B): ${rounds.join(', ')}`);
    expect(least).toBeLessThan(2048);
  }, 120_000);

  /** Ramp a debug pull of 30 mm along (0, +1, −1) over 2 s, hold 1 s. clamp: once limitHit fires, the offset is
   *  frozen (what the T1105 grasp will do). Returns the metrics; releases and settles 3 s afterwards. */
  function pull(node: number, radius: number, clamp: boolean) {
    const s0 = { V4: straightness(core, 'V4'), V5: straightness(core, 'V5') };
    const D = 0.03 / Math.SQRT2;
    let maxBefore = 0;
    let crossed = -1;
    let crossStretch = 0;
    let maxCoup = 0;
    let worstEntry = 0;
    let held = 0;
    let k = 0;
    let reason: string | null = null;
    let hitNoReason = 0;
    let joins: Record<string, number> = {};
    for (let f = 1; f <= 180; f++) {
      if (!(clamp && crossed >= 0)) k = Math.min(1, f / 120);
      held = core.debugPull(node, 0, D * k, -D * k, radius);
      core.advance(DT);
      const v = vesselMax(core);
      // Rod limit only: since T1103 core.limitHit also fires on the pleura stretch limit (cloth test covers that).
      const st = core.stats();
      if (st.limitHit && !st.limitReason) hitNoReason++; // every raised limitHit carries a reason (T1124)
      if (crossed < 0 && (core.rods.limit[0] ?? -1) >= 0) {
        [crossed, crossStretch, reason] = [f, v, st.limitReason];
        joins = joinSteps(core, skins);
      }
      if (crossed < 0) maxBefore = Math.max(maxBefore, v);
      maxCoup = Math.max(maxCoup, couplingError(core.world, core.rods));
      worstEntry = Math.max(worstEntry, couplingError(core.world, core.rods, true));
    }
    const out = {
      held,
      s0,
      s1: { V4: straightness(core, 'V4'), V5: straightness(core, 'V5') },
      maxBefore,
      crossed,
      crossStretch,
      reason,
      hitNoReason,
      joins,
      maxCoup,
      worstEntry,
      inverted: countInverted(core.world, core.lobe),
      offsetMm: k * 30,
    };
    console.info(
      `[T1102] pull node ${node} r ${radius * 1000} mm (${held} nodes${clamp ? ', clamped' : ''}) to ${out.offsetMm.toFixed(1)} mm: ` +
        `V4 ${s0.V4.toFixed(3)}→${out.s1.V4.toFixed(3)}, V5 ${s0.V5.toFixed(3)}→${out.s1.V5.toFixed(3)}; ` +
        `max vessel stretch before limit ${maxBefore.toFixed(4)}, limit at frame ${crossed} (stretch ${crossStretch.toFixed(4)}, ` +
        `${out.reason ?? 'none'}); coupling err ${(maxCoup * 1000).toFixed(3)} mm, entry gap ${(worstEntry * 1000).toFixed(3)} mm; ` +
        `inverted tets ${out.inverted}; join step at limit (mm): ${fmtMm(joins)}`,
    );
    core.debugPull(-1);
    for (let f = 0; f < 180; f++) core.advance(DT);
    return out;
  }

  /** Surface node nearest the midpoint of the V4 / V5 distal ends (lateral middle-lobe edge). */
  function edgeNode(): number {
    const b = core.rods;
    const end = (n: string): number[] => {
      const r = rodIdx(core, n);
      const p = (b.pidx[(b.off[r] ?? 0) + (b.count[r] ?? 1) - 1] ?? 0) * 3;
      return [core.world.pos[p] ?? 0, core.world.pos[p + 1] ?? 0, core.world.pos[p + 2] ?? 0];
    };
    const mid = end('V4').map((v, k) => (v + (end('V5')[k] ?? 0)) / 2);
    let node = -1;
    let bd = Infinity;
    for (const i of core.lobe.surface) {
      const d = Math.hypot(...[0, 1, 2].map((k) => (core.lobe.rest[i * 3 + k] ?? 0) - (mid[k] ?? 0)));
      if (d < bd) [bd, node] = [d, i];
    }
    return node;
  }

  it('(b, c) one surface node pulled 30 mm up and back: V4/V5 straighten, stretch ≤ limit, coupling held', () => {
    const r = pull(edgeNode(), 0, false);
    expect(r.held).toBe(1);
    expect(r.hitNoReason).toBe(0);
    expect(r.s1.V4).toBeGreaterThan(r.s0.V4);
    expect(r.s1.V5).toBeGreaterThan(r.s0.V5);
    if (r.crossed < 0) expect(r.maxBefore).toBeLessThanOrEqual(LIMIT);
    else expect(r.crossStretch).toBeGreaterThan(LIMIT); // the flag fires at the crossing, not before
    expect(r.maxCoup).toBeLessThan(0.001);
    expect(r.worstEntry).toBeLessThan(0.001);
  }, 120_000);

  it('(b) 10 mm patch pulled (grasp stand-in, clamped at the limit): V4/V5 straighten like cords, limitHit fires', () => {
    const r = pull(edgeNode(), 0.01, true);
    expect(r.held).toBeGreaterThan(10);
    expect(r.s1.V4 - r.s0.V4).toBeGreaterThan(0.02);
    expect(r.s1.V5 - r.s0.V5).toBeGreaterThan(0.01);
    expect(r.crossed).toBeGreaterThan(0);
    expect(r.crossStretch).toBeGreaterThan(LIMIT);
    expect(r.maxBefore).toBeLessThanOrEqual(LIMIT);
    expect(r.reason).not.toBeNull(); // read when the flag is raised (it may clear while the offset is held)
    expect(r.hitNoReason).toBe(0);
    for (const v of Object.values(r.joins)) expect(v).toBeLessThanOrEqual(JOIN_BOUND);
    // Near-rigid pins hold the patch while the rod is at its limit: the V4 tip coupling inside the patch takes the
    // solver residual. Entry points stay attached.
    expect(r.maxCoup).toBeLessThan(0.002);
    expect(r.worstEntry).toBeLessThan(0.001);
  }, 120_000);
});
