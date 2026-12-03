// T1103: slice-1 pleura cloth in the shared XPBD world on the real sim_s1.json (+ real colliders and bo_pleura from
// public/slice1/s1_blockout.glb via @gltf-transform/core). Attach-code counts, rest hold, patch pull (stretch limit),
// code-2 followers stay on their lobe triangle, render skin rest reconstruction, no allocation in the frame path.
import { readFileSync } from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { NodeIO } from '@gltf-transform/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { closestOnTri, updatePleuraStretch, type PleuraBody } from '../../src/slice1/cloth';
import type { ColliderSource } from '../../src/slice1/colliders';
import { parseSimS1 } from '../../src/slice1/load';
import { slice1Config } from '../../src/slice1/slice1.config';
import { PleuraSkin } from '../../src/slice1/skinPleura';
import { buildSoftCore, type SoftCore } from '../../src/slice1/soft';
import { countInverted } from '../../src/slice1/tets';

const DT = 1 / 60;
/** T1121: core.pleura is null with sim.pleura.enabled off (data v2 has no sheet; this suite needs a v1 file). */
const sheetOf = (c: SoftCore): PleuraBody => c.pleura as PleuraBody;
const PCFG = slice1Config.sim.pleura;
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

const pt = (a: ArrayLike<number>, i: number): number[] => [
  a[i * 3] ?? 0,
  a[i * 3 + 1] ?? 0,
  a[i * 3 + 2] ?? 0,
];
const d3 = (p: ArrayLike<number>, q: ArrayLike<number>): number =>
  Math.hypot((p[0] ?? 0) - (q[0] ?? 0), (p[1] ?? 0) - (q[1] ?? 0), (p[2] ?? 0) - (q[2] ?? 0));

/** Per code-2 node: distance (m) to its bound lobe triangle in the given world positions. */
function triDist(core: SoftCore, pos: Float64Array): Float64Array {
  const b = sheetOf(core);
  const out = new Float64Array(b.lobeNode.length);
  const q = new Float64Array(3);
  for (let f = 0; f < b.lobeNode.length; f++) {
    const p = pt(pos, b.lobeNode[f] ?? 0);
    closestOnTri(
      p,
      pt(pos, b.lobeTri[f * 3] ?? 0),
      pt(pos, b.lobeTri[f * 3 + 1] ?? 0),
      pt(pos, b.lobeTri[f * 3 + 2] ?? 0),
      q,
    );
    out[f] = d3(p, q);
  }
  return out;
}

/** Max distance moved by free (code-0) nodes between two snapshots, and any NaN. */
function freeDrift(core: SoftCore, a: Float64Array, b: Float64Array): { drift: number; nan: boolean } {
  let drift = 0;
  let nan = false;
  const pl = sheetOf(core);
  for (let i = 0; i < pl.count; i++) {
    const p = pt(b, pl.first + i);
    if (p.some((v) => !Number.isFinite(v))) nan = true;
    if (pl.attach[i] === 0) drift = Math.max(drift, d3(pt(a, pl.first + i), p));
  }
  return { drift, nan };
}

// T1121: skipped. Tests the v1 pleura cloth, removed from the running sim (sim.pleura.enabled = false; data
// s1-sim-v2 has no pleura sheet). Kept for when a v1 file is loaded with the cloth on.
describe.skip('slice1 pleura cloth (T1103)', () => {
  let core: SoftCore;
  let glb: Map<string, Prim>;
  let skin: PleuraSkin;
  let plPrim: Prim;

  beforeAll(async () => {
    glb = await readGlb();
    const sources: ColliderSource[] = slice1Config.sim.colliders.meshes.map((name) => {
      const p = glb.get(name);
      if (!p) throw new Error(`${name} missing`);
      return { name, positions: p.pos, index: p.idx };
    });
    const rml = glb.get('bo_lobe_RML') as Prim;
    core = buildSoftCore(sim, sources, rml.pos, rml.nrm);
    plPrim = glb.get('bo_pleura') as Prim;
    const t0 = performance.now();
    skin = new PleuraSkin(
      sheetOf(core).tris,
      core.world.pos.slice(),
      plPrim.pos,
      plPrim.nrm,
      PCFG.skinCell,
      PCFG.skinClampBeyondM,
    );
    console.info(
      `[T1103] pleura skin bind ${(performance.now() - t0).toFixed(0)} ms, max bind dist ${(skin.maxBindDist * 1000).toFixed(2)} mm`,
    );
  }, 60_000);

  it('attach-code counts match the contract; skin reconstructs bo_pleura at rest', () => {
    const counts = [0, 0, 0, 0, 0, 0];
    for (const a of sheetOf(core).attach) counts[a] = (counts[a] ?? 0) + 1;
    expect(counts).toEqual([362, 1400, 242, 158, 229, 104]);
    expect(sheetOf(core).lobeNode.length).toBe(242);
    expect(skin.vertexCount).toBe(18970);
    // Contract: sim nodes ≤ 5.2 mm from bo_pleura. The other way, 26 render vertices lie 5.2–9.8 mm past the sim
    // sheet's edge (around (7, −15, 8) and (−5, −16, 3) mm; measured): they extrapolate from the boundary triangle.
    expect(skin.maxBindDist).toBeLessThan(0.01);
    const out = Float32Array.from(plPrim.pos);
    const nrm = Float32Array.from(plPrim.nrm);
    skin.update(core.world.pos, out, nrm);
    let err = 0;
    let nErr = 0;
    let clamped = 0;
    let clampErr = 0;
    for (let i = 0; i < out.length / 3; i++) {
      const e = d3(pt(out, i), pt(plPrim.pos, i));
      // T1110: vertices beyond the sheet edge bind clamped to the edge (owner: no extrapolated weights)
      if (e > 1e-6) [clamped, clampErr] = [clamped + 1, Math.max(clampErr, e)];
      else err = Math.max(err, e);
      const a = pt(nrm, i);
      const b = pt(plPrim.nrm, i);
      nErr = Math.max(
        nErr,
        1 - ((a[0] ?? 0) * (b[0] ?? 0) + (a[1] ?? 0) * (b[1] ?? 0) + (a[2] ?? 0) * (b[2] ?? 0)),
      );
    }
    expect(err).toBeLessThan(1e-6);
    console.info(
      `[T1110] pleura skin: ${clamped} vertices clamped to the sheet edge (max ${(clampErr * 1000).toFixed(2)} mm)`,
    );
    expect(clampErr).toBeLessThanOrEqual(skin.maxBindDist + 1e-6);
    expect(nErr).toBeLessThan(1e-5);
    const s = core.stats();
    console.info(
      `[T1103] build: ${s.pleuraNodes} nodes, solved ${s.pleuraStretchRows} stretch + ${s.pleuraBendRows} bend, ` +
        `${sheetOf(core).edgeRest.length} edges measured, world particles ${core.world.particleCount}`,
    );
  });

  it('10 s at rest: free nodes hold (< 1 mm after settling), no NaN, stretch ~1, no limit', () => {
    // The lobe settles ~2 mm on its support springs (T1101 design) and the sheet goes with it: free nodes may move by
    // that much from load, then hold (2 → 10 s). The rest lengths re-base once at rebaseAfterS (2 s).
    const rest = core.world.pos.slice();
    let at2 = rest;
    let hit = false;
    for (let f = 1; f <= 600; f++) {
      core.advance(DT);
      hit ||= core.stats().pleuraLimitHit;
      if (f === 120) at2 = core.world.pos.slice();
    }
    let lobeSag = 0;
    for (let i = core.lobe.first; i < core.lobe.first + core.lobe.count; i++)
      lobeSag = Math.max(lobeSag, d3(pt(core.world.pos, i), pt(rest, i)));
    const raw = freeDrift(core, rest, core.world.pos);
    const settled = freeDrift(core, at2, core.world.pos);
    const s = core.stats();
    console.info(
      `[T1103] rest 10 s: free-node drift from load ${(raw.drift * 1000).toFixed(3)} mm (lobe sag ` +
        `${(lobeSag * 1000).toFixed(3)}), 2→10 s ` +
        `${(settled.drift * 1000).toFixed(4)} mm; pleura stretch ${s.pleuraStretch.toFixed(4)} (glue ` +
        `${s.pleuraGlueStretch.toFixed(4)}); ` +
        `solver ${s.solverMsMean.toFixed(3)} ms mean / ${s.solverMsP95.toFixed(3)} p95 (node, headless)`,
    );
    expect(raw.nan || settled.nan).toBe(false);
    expect(raw.drift).toBeLessThan(lobeSag + 0.0005);
    expect(settled.drift).toBeLessThan(0.001);
    expect(s.pleuraStretch).toBeLessThan(1.05);
    expect(hit).toBe(false);
  }, 60_000);

  it('patch pulled 30 mm up and back: max stretch reported, ≤ limit or limitHit (pleura); code-2 nodes stay on their triangle', () => {
    // Lateral middle-lobe edge node (as T1102): surface node nearest the V4 / V5 distal-end midpoint.
    const b = core.rods;
    const end = (n: string): number[] => {
      const r = (b.names as readonly string[]).indexOf(n);
      return pt(core.world.pos, b.pidx[(b.off[r] ?? 0) + (b.count[r] ?? 1) - 1] ?? 0);
    };
    const mid = end('V4').map((v, k) => (v + (end('V5')[k] ?? 0)) / 2);
    let node = -1;
    let bd = Infinity;
    for (const i of core.lobe.surface) {
      const d = d3(pt(core.lobe.rest, i), mid);
      if (d < bd) [bd, node] = [d, i];
    }
    const rest = triDist(core, core.world.pos);
    const D = 0.03 / Math.SQRT2;
    let maxStretch = 0;
    let firstHit = -1;
    let hitStretch = 0;
    let follow = 0;
    let nan = false;
    for (let f = 1; f <= 180; f++) {
      const k = Math.min(1, f / 120);
      core.debugPull(node, 0, D * k, -D * k, 0.01);
      core.advance(DT);
      const s = core.stats();
      maxStretch = Math.max(maxStretch, s.pleuraStretch);
      if (firstHit < 0 && s.pleuraLimitHit) [firstHit, hitStretch] = [f, s.pleuraStretch];
      if (s.pleuraStretch > PCFG.stretchLimit) {
        expect(s.pleuraLimitHit).toBe(true);
        expect(s.limitHit).toBe(true);
        expect(s.limitReason).toMatch(/pleura|stretched/);
      }
      const now = triDist(core, core.world.pos);
      for (let i = 0; i < now.length; i++)
        follow = Math.max(follow, Math.abs((now[i] ?? 0) - (rest[i] ?? 0)));
      nan ||= freeDrift(core, core.world.pos, core.world.pos).nan;
    }
    const s = core.stats();
    const pl = sheetOf(core);
    const e = pl.stretch[1] ?? 0;
    console.info(
      `[T1103] patch pull node ${node} 30 mm: max pleura stretch ${maxStretch.toFixed(3)} (edge ${(pl.edgeA[e] ?? 0) - pl.first}–` +
        `${(pl.edgeB[e] ?? 0) - pl.first}, codes ${pl.attach[(pl.edgeA[e] ?? 0) - pl.first]}/${pl.attach[(pl.edgeB[e] ?? 0) - pl.first]}), ` +
        `pleura limit at frame ${firstHit} (${hitStretch.toFixed(3)}); reason ${s.limitReason ?? 'none'}; code-2 follow err ` +
        `${(follow * 1000).toFixed(4)} mm; inverted tets ${countInverted(core.world, core.lobe)}; ` +
        `solver ${s.solverMsMean.toFixed(3)} / ${s.solverMsP95.toFixed(3)} ms (node, headless)`,
    );
    expect(nan).toBe(false);
    if (maxStretch > PCFG.stretchLimit) expect(firstHit).toBeGreaterThan(0);
    expect(follow).toBeLessThan(0.001);
    core.debugPull(-1);
    for (let f = 0; f < 240; f++) core.advance(DT);
    expect(core.stats().pleuraLimitHit).toBe(false);
  }, 120_000);

  it('step + stretch + pleura skin update allocate nothing (heap check)', () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const out = Float32Array.from(plPrim.pos);
    const nrm = Float32Array.from(plPrim.nrm);
    const frame = (): void => {
      core.world.step(DT);
      updatePleuraStretch(core.world, sheetOf(core), PCFG.stretchLimit, PCFG.stretchPercentile);
      skin.update(core.world.pos, out, nrm);
    };
    for (let f = 0; f < 1000; f++) frame();
    let least = Infinity;
    const rounds: number[] = [];
    for (let round = 0; round < 10; round++) {
      gc();
      const before = process.memoryUsage().heapUsed;
      for (let f = 0; f < 100; f++) frame();
      rounds.push(process.memoryUsage().heapUsed - before);
      least = Math.min(least, rounds[round] ?? 0);
    }
    const t0 = performance.now();
    for (let f = 0; f < 100; f++) skin.update(core.world.pos, out, nrm);
    const skinMs = (performance.now() - t0) / 100;
    console.info(
      `[T1103] heap growth per 100-frame round (B): ${rounds.join(', ')}; pleura skin ${skinMs.toFixed(3)} ms/frame (node)`,
    );
    expect(least).toBeLessThan(2048);
  }, 120_000);
});
