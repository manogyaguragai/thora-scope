// T1101: slice-1 middle-lobe XPBD soft body on the real sim_s1.json, with the real colliders (bo_lobe_RUL,
// bo_lobe_RLL, bo_mediastinum read from public/slice1/s1_blockout.glb by @gltf-transform/core) and the real
// bo_lobe_RML render skin. Allocation check follows tests/unit/physics-chain.test.ts (10 short rounds, min growth;
// measured steady state 256 B per 100-step round, the measurement floor; early rounds carry JIT noise).
import { readFileSync } from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { NodeIO } from '@gltf-transform/core';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ColliderSource } from '../../src/slice1/colliders';
import { parseSimS1 } from '../../src/slice1/load';
import { slice1Config } from '../../src/slice1/slice1.config';
import {
  nearestVertexIndex,
  pulseBasisAt,
  pulseGain,
  PulseDriver,
  SimPulseFeed,
  type PulseSource,
} from '../../src/slice1/pulse';
import type { Slice1Mesh } from '../../src/slice1/slice1.config';
import { buildSoftCore, type SoftCore } from '../../src/slice1/soft';
import { countInverted } from '../../src/slice1/tets';

const DT = 1 / 60;
const sim = parseSimS1(JSON.parse(readFileSync('public/slice1/sim_s1.json', 'utf8')) as unknown);

interface Prim extends PulseSource {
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
    const a = (k: string): Float32Array => Float32Array.from(p.getAttribute(k)?.getArray() ?? []);
    out.set(n.getName(), {
      pos: a('POSITION'),
      nrm: a('NORMAL'),
      idx: Uint32Array.from(p.getIndices()?.getArray() ?? []),
      vent: a('_PULSE_VENT'),
      venous: a('_PULSE_VENOUS'),
      breath: a('_PULSE_BREATH'),
    });
  }
  return out;
}

/** Max distance (m) between lobe nodes in two position snapshots. */
function maxMove(core: SoftCore, a: Float64Array, b: Float64Array): number {
  let m = 0;
  for (let i = core.lobe.first; i < core.lobe.first + core.lobe.count; i++) {
    const o = i * 3;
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

describe('slice1 lobe soft body (T1101)', () => {
  let core: SoftCore;
  let rml: Prim;
  let glb: Map<string, Prim>;

  beforeAll(async () => {
    glb = await readGlb();
    const sources: ColliderSource[] = slice1Config.sim.colliders.meshes.map((name) => {
      const p = glb.get(name);
      if (!p) throw new Error(`${name} missing`);
      return { name, positions: p.pos, index: p.idx };
    });
    rml = glb.get('bo_lobe_RML') as Prim;
    core = buildSoftCore(sim, sources, rml.pos, rml.nrm);
  }, 60_000);

  it('builds the contract counts', () => {
    const s = core.stats();
    // Data v2 contract (T1122): 1,088 nodes, 3,514 tets, 5,475 edges (2,622 of them surface_edges), 36 fusion ties.
    expect(s.nodes).toBe(1088);
    expect(s.tets).toBe(3514);
    expect(core.lobe.edges).toBe(5475);
    expect(core.lobe.surfaceEdges).toBe(2622);
    expect(core.lobe.ties.count).toBe(36);
    expect(s.softVolume).toBe(0); // min dihedral 15.6°: no softened tet
    expect(s.volume).toBe(3514 * 2); // volume row + inversion guard per tet
    expect(s.surfaceNodes).toBe(sim.lobe_RML.surface_node.filter((f) => f).length);
    console.info(`[T1101] counts ${JSON.stringify(s)}`);
  });

  it('skin: every render vertex bound; rest reconstruction < 0.1 mm', () => {
    const V = rml.pos.length / 3;
    expect(core.skin.vertexCount).toBe(V);
    for (let v = 0; v < V; v++) expect(core.skin.tet[v]).toBeGreaterThanOrEqual(0);
    const out = new Float32Array(V * 3);
    const nrm = new Float32Array(V * 3);
    core.skin.update(core.world.pos, out, nrm);
    let err = 0;
    let nErr = 0;
    for (let i = 0; i < V * 3; i += 3) {
      err = Math.max(
        err,
        Math.hypot(
          (out[i] ?? 0) - (rml.pos[i] ?? 0),
          (out[i + 1] ?? 0) - (rml.pos[i + 1] ?? 0),
          (out[i + 2] ?? 0) - (rml.pos[i + 2] ?? 0),
        ),
      );
      const d =
        (nrm[i] ?? 0) * (rml.nrm[i] ?? 0) +
        (nrm[i + 1] ?? 0) * (rml.nrm[i + 1] ?? 0) +
        (nrm[i + 2] ?? 0) * (rml.nrm[i + 2] ?? 0);
      nErr = Math.max(nErr, 1 - d);
    }
    console.info(
      `[T1101] skin: ${core.skin.outside} / ${V} outside all tets; rest error ${(err * 1000).toFixed(5)} mm`,
    );
    expect(err).toBeLessThan(0.0001);
    expect(nErr).toBeLessThan(1e-4);
  });

  it('60 s idle, pulse on: settle ≤ 3 mm, drift 30 → 60 s ≤ 0.2 mm, no inverted tet, sink ≤ 1 mm', () => {
    // T1122: no support springs; hilum springs, fusion ties and frictional contact hold the lobe. 80 bpm, 12 / min:
    // the phases at 30 s and 60 s are identical, so drift is phase-matched. T1132: settle is pulse-free — each lobe
    // node vs rest + its own pulse offset (bo_lobe_RML basis at its rest point, same as the feed), max over every
    // step of the last full breath cycle before 60 s (static_test predicts 1.7 mm pulse-free).
    const feed = new SimPulseFeed(core, (m: Slice1Mesh) => glb.get(m) as Prim);
    const driver = new PulseDriver();
    const ph = { heartPhase: 0, breathPhase: 0, heartbeatOn: true, breathingOn: true };
    const rest = core.world.pos.slice();
    let at30 = rest;
    let inverted = 0;
    let worstPen = 0;
    const frames = Math.round(60 / DT);
    const L = core.lobe;
    const rml = glb.get('bo_lobe_RML') as Prim;
    const near = nearestVertexIndex(rml.pos, slice1Config.pulse.nearestCell);
    const basis = new Float64Array(L.count * 7);
    for (let i = 0; i < L.count; i++) {
      const [x, y, z] = [L.rest[i * 3] ?? 0, L.rest[i * 3 + 1] ?? 0, L.rest[i * 3 + 2] ?? 0];
      pulseBasisAt(basis, i * 7, rml, near(x, y, z), slice1Config.points.ventricle, x, y, z);
    }
    const breathFrames = Math.round(60 / 12 / DT);
    let sag = 0;
    const peak = { node: -1, f: 0, d: [0, 0, 0] };
    for (let f = 1; f <= frames; f++) {
      ph.heartPhase = ((f * DT * 80) / 60) % 1;
      ph.breathPhase = ((f * DT * 12) / 60) % 1;
      if (driver.update(ph, pulseGain(core))) feed.apply(driver.metres);
      core.advance(DT);
      if (f % 60 === 0) inverted = Math.max(inverted, countInverted(core.world, core.lobe));
      if (f % 600 === 0) worstPen = Math.max(worstPen, core.colliders.maxPenetration(core.world));
      if (f === frames / 2) at30 = core.world.pos.slice();
      if (f <= frames - breathFrames) continue;
      const [a, b, c] = [driver.metres[0] ?? 0, driver.metres[1] ?? 0, driver.metres[2] ?? 0];
      for (let i = 0; i < L.count; i++) {
        const o = i * 7;
        const p = (L.first + i) * 3;
        const off = [
          a * (basis[o] ?? 0) + b * (basis[o + 3] ?? 0),
          a * (basis[o + 1] ?? 0) + b * (basis[o + 4] ?? 0) + c * (basis[o + 6] ?? 0),
          a * (basis[o + 2] ?? 0) + b * (basis[o + 5] ?? 0),
        ];
        const d = [0, 1, 2].map((k) => (core.world.pos[p + k] ?? 0) - (rest[p + k] ?? 0) - (off[k] ?? 0));
        const m = Math.hypot(d[0] ?? 0, d[1] ?? 0, d[2] ?? 0);
        if (m > sag) [sag, peak.node, peak.f, peak.d] = [m, i, f, d];
      }
    }
    const raw = maxMove(core, rest, core.world.pos);
    const pk = peak.node;
    const pkPos = [0, 1, 2].map((k) => ((rest[(L.first + pk) * 3 + k] ?? 0) * 1000).toFixed(1));
    const pkDir = peak.d.map((v) => (v / (sag || 1)).toFixed(2));
    const drift = maxMove(core, at30, core.world.pos);
    // mean lobe displacement (direction of any rigid drift)
    const mean = [0, 0, 0];
    for (let i = L.first; i < L.first + L.count; i++)
      for (let k = 0; k < 3; k++)
        mean[k] = (mean[k] ?? 0) + ((core.world.pos[i * 3 + k] ?? 0) - (rest[i * 3 + k] ?? 0)) / L.count;
    const s = core.stats();
    console.info(
      `[T1132] idle 60 s pulse on: settle (pulse-free, max over last breath) ${(sag * 1000).toFixed(3)} mm ` +
        `(static_test 1.7; raw at 60 s ${(raw * 1000).toFixed(3)}) peak node ${pk} at step ${peak.f}, rest ` +
        `[${pkPos.join(', ')}] mm, hilum_weight ${(sim.lobe_RML.hilum_weight[pk] ?? 0).toFixed(3)}, dir ` +
        `[${pkDir.join(', ')}]; drift 30→60 s ` +
        `${(drift * 1000).toFixed(4)} mm, mean move [${mean.map((v) => (v * 1000).toFixed(3)).join(', ')}] mm, ` +
        `inverted ${inverted}, sink ${(worstPen * 1000).toFixed(3)} mm, ` +
        `solver ${s.solverMsMean.toFixed(3)} ms mean / ${s.solverMsP95.toFixed(3)} p95 (node, ${s.substepsLast} substeps)`,
    );
    expect(sag).toBeLessThanOrEqual(0.003);
    expect(drift).toBeLessThanOrEqual(0.0002);
    expect(inverted).toBe(0);
    expect(worstPen).toBeLessThanOrEqual(0.001);
  }, 120_000);

  it('step() allocates nothing (heap check)', () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const w = core.world;
    for (let f = 0; f < 3000; f++) w.step(DT); // JIT warm-up of this call site
    let least = Infinity;
    const rounds: number[] = [];
    for (let round = 0; round < 10; round++) {
      gc();
      const before = process.memoryUsage().heapUsed;
      for (let f = 0; f < 100; f++) w.step(DT);
      rounds.push(process.memoryUsage().heapUsed - before);
      least = Math.min(least, rounds[round] ?? 0);
    }
    console.info(`[T1101] heap growth per 100-step round (B): ${rounds.join(', ')}`);
    expect(least).toBeLessThan(2048);
  }, 120_000);
});
