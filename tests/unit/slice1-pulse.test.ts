// T1104: slice-1 pulsation. Waveform tables (periodic, systole early, biphasic venous with the a wave before
// systole, breath amplitude), the baked `_PULSE_*` weights on the ten meshes of public/slice1/s1_blockout.glb (read
// with @gltf-transform/core), and 60 s of pulsation fed into the real XPBD world: no drift, no NaN.
import { readFileSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ColliderSource } from '../../src/slice1/colliders';
import { parseSimS1 } from '../../src/slice1/load';
import {
  buildLuts,
  PulseDriver,
  pulseGain,
  sampleLut,
  SimPulseFeed,
  type PulseSource,
} from '../../src/slice1/pulse';
import { slice1Config, type Slice1Mesh } from '../../src/slice1/slice1.config';
import { buildSoftCore } from '../../src/slice1/soft';

const C = slice1Config.pulse;
const ATTR = ['_PULSE_VENT', '_PULSE_VENOUS', '_PULSE_BREATH'] as const;
const sim = parseSimS1(JSON.parse(readFileSync('public/slice1/sim_s1.json', 'utf8')) as unknown);

interface Prim extends PulseSource {
  pos: Float32Array;
  nrm: Float32Array;
  idx: Uint32Array;
  vent: Float32Array;
  venous: Float32Array;
  breath: Float32Array;
  attrs: string[];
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
      vent: a(ATTR[0]),
      venous: a(ATTR[1]),
      breath: a(ATTR[2]),
      attrs: p.listSemantics().filter((s) => s.startsWith('_')),
    });
  }
  return out;
}

/** Circular local maxima (index) of a table. */
function peaks(t: Float32Array): number[] {
  const N = t.length;
  const out: number[] = [];
  for (let i = 0; i < N; i++) {
    const v = t[i] ?? 0;
    if (v > (t[(i + N - 1) % N] ?? 0) && v >= (t[(i + 1) % N] ?? 0)) out.push(i);
  }
  return out;
}

describe('slice1 pulsation (T1104)', () => {
  const luts = buildLuts();
  let glb: Map<string, Prim>;

  beforeAll(async () => {
    glb = await readGlb();
  }, 60_000);

  it('tables are periodic: the wrap step is no larger than the largest interior step', () => {
    for (const [name, t] of Object.entries(luts)) {
      const N = t.length;
      expect(N).toBe(C.lutSize);
      let maxStep = 0;
      for (let i = 0; i < N - 1; i++) maxStep = Math.max(maxStep, Math.abs((t[i + 1] ?? 0) - (t[i] ?? 0)));
      const wrap = Math.abs((t[0] ?? 0) - (t[N - 1] ?? 0));
      expect(wrap, name).toBeLessThanOrEqual(maxStep + 1e-6);
      expect(sampleLut(t, 1), name).toBeCloseTo(t[0] ?? 0, 6);
      expect(sampleLut(t, 3 / N), name).toBeCloseTo(t[3] ?? 0, 6);
    }
  });

  it('ventricular: single peak within the first 35 %, fast rise, slower relaxation', () => {
    const p = peaks(luts.vent);
    expect(p).toHaveLength(1);
    const peak = (p[0] ?? 0) / C.lutSize;
    expect(peak).toBeLessThanOrEqual(0.35);
    expect(Math.max(...luts.vent)).toBeCloseTo(1, 3);
    expect(C.vent.relaxEnd - peak).toBeGreaterThan(peak); // relaxation slower than contraction
  });

  it('venous: two peaks (a, v); the a peak sits in late diastole, before the ventricular beat', () => {
    const p = peaks(luts.venous);
    expect(p).toHaveLength(2);
    const [i1, i2] = [...p].sort((a, b) => (luts.venous[b] ?? 0) - (luts.venous[a] ?? 0)) as [number, number];
    const a = i1 / C.lutSize; // the larger one = a wave
    const v = i2 / C.lutSize;
    expect(a).toBeGreaterThan(C.vent.relaxEnd); // ventricle relaxed; systole starts at phase 1 ≡ 0
    expect(v).toBeGreaterThan(0.2);
    expect(v).toBeLessThan(C.vent.relaxEnd);
    expect(Math.max(...luts.venous)).toBeCloseTo(1, 6);
    // x and y descents: troughs between the peaks well below both
    const min = (lo: number, hi: number): number => Math.min(...luts.venous.slice(lo, hi));
    expect(min(i2, i1)).toBeLessThan(0.3);
    expect(min(0, i2)).toBeLessThan(0.5);
  });

  it('breath: ±1 table × breathAmpM; sources off → 0', () => {
    expect(Math.max(...luts.breath)).toBeCloseTo(1, 2);
    expect(Math.min(...luts.breath)).toBeCloseTo(-1, 6);
    const d = new PulseDriver(luts);
    const peak = luts.breath.indexOf(Math.max(...luts.breath)) / C.lutSize;
    d.update({ heartPhase: 0.3, breathPhase: peak, heartbeatOn: true, breathingOn: true });
    expect(d.metres[2]).toBeCloseTo((d.wave[2] ?? 0) * C.breathAmpM, 12);
    expect(Math.abs(d.metres[2] ?? 0)).toBeGreaterThan(0.99 * C.breathAmpM);
    expect(d.metres[0]).toBeCloseTo(C.ventAmpM * sampleLut(luts.vent, 0.3), 12);
    expect(d.update({ heartPhase: 0.3, breathPhase: peak, heartbeatOn: true, breathingOn: true })).toBe(
      false,
    );
    d.update({ heartPhase: 0.3, breathPhase: peak, heartbeatOn: false, breathingOn: false });
    expect([...d.metres]).toEqual([0, 0, 0]);
  });

  it('the ten pulsed meshes carry the three weights in [0, 1]; the context trees none', () => {
    for (const name of slice1Config.pulsed) {
      const p = glb.get(name);
      expect(p, name).toBeDefined();
      if (!p) continue;
      expect([...p.attrs].sort(), name).toEqual([...ATTR].sort());
      for (const w of [p.vent, p.venous, p.breath]) {
        expect(w.length, name).toBe(p.pos.length / 3);
        expect(Math.min(...w), name).toBeGreaterThanOrEqual(0);
        expect(Math.max(...w), name).toBeLessThanOrEqual(1);
      }
    }
    for (const name of slice1Config.contextOnly) expect(glb.get(name)?.attrs, name).toEqual([]);
  });

  it('60 s of pulsation in the world: same phase at 30 s and 60 s within 0.1 mm, no NaN', () => {
    const sources: ColliderSource[] = slice1Config.sim.colliders.meshes.map((name) => {
      const p = glb.get(name);
      if (!p) throw new Error(`${name} missing`);
      return { name, positions: p.pos, index: p.idx };
    });
    const rml = glb.get('bo_lobe_RML') as Prim;
    const core = buildSoftCore(sim, sources, rml.pos, rml.nrm);
    const feed = new SimPulseFeed(core, (n: Slice1Mesh) => glb.get(n) as Prim);
    expect(feed.hilumSlots.length).toBeGreaterThan(0);
    // v2 rows (no support springs): one fusion-tie anchor row per tie, contact-plane rows on lobe surface nodes.
    expect(core.lobe.ties.count).toBe(sim.fissure_fusion.ties.length);
    expect(core.lobe.ties.count).toBeGreaterThan(0);
    expect(feed.shiftParticles.length).toBeGreaterThan(0);
    expect(feed.shiftParticles.length).toBeLessThanOrEqual(core.lobe.count);
    expect(feed.rodParticles.length).toBeGreaterThan(0);
    expect(feed.pleuraNodes.length).toBe(0); // T1121: no pleura sheet in data v2 (cloth off)
    const driver = new PulseDriver(luts);
    // 80 bpm, 12 / min: 30 s = 40 beats and 6 breaths → identical phases at 30 s and 60 s.
    const s = { heartPhase: 0, breathPhase: 0, heartbeatOn: true, breathingOn: true };
    const DT = 1 / 60;
    const F = 1800;
    let snap = new Float64Array(0);
    let moved = 0;
    let maxStretch = 0;
    let limit = false;
    for (let f = 1; f <= 2 * F; f++) {
      s.heartPhase = ((f * DT * 80) / 60) % 1;
      s.breathPhase = ((f * DT * 12) / 60) % 1;
      if (driver.update(s, pulseGain(core))) feed.apply(driver.metres);
      core.advance(DT);
      if (f > 180) {
        // T1110: from the re-base + 1 s ramp on (3 s), the whole minute
        maxStretch = Math.max(maxStretch, core.pleura?.stretch[0] ?? 0);
        limit ||= core.limitHit;
      }
      if (f === F) snap = core.world.pos.slice();
      if (f > F && f <= F + 150)
        // within half a breath
        for (let i = 0; i < snap.length; i++)
          moved = Math.max(moved, Math.abs((core.world.pos[i] ?? 0) - (snap[i] ?? 0)));
    }
    const pos = core.world.pos;
    let drift = 0;
    for (let i = 0; i < pos.length; i++) drift = Math.max(drift, Math.abs((pos[i] ?? 0) - (snap[i] ?? 0)));
    console.info(
      `[T1104] 60 s pulsation: drift 30→60 s ${(drift * 1000).toFixed(4)} mm, motion over half a breath ${(moved * 1000).toFixed(2)} mm, ` +
        `max pleura limit metric (p95, pulse-free) ${maxStretch.toFixed(4)}, rows hilum ${feed.hilumSlots.length} support ${feed.supportSlots.length} ` +
        `rod ${feed.rodParticles.length} pins ${feed.pleuraNodes.length} tethers ${feed.tetherSlots.length}`,
    );
    expect(pos.every(Number.isFinite)).toBe(true);
    expect(moved).toBeGreaterThan(5e-4); // the pulsation reaches the world
    expect(drift).toBeLessThan(1e-4);
    expect(maxStretch).toBeLessThan(1.03); // T1110 owner check: pulsation alone keeps the limit metric < 1.03
    expect(limit).toBe(false);
  }, 300_000);
});
