// T1105: slice-1 grasp and retract on the real sim_s1.json + the real colliders (s1_blockout.glb): reflection-fraction
// maths, a scripted 60 s torture (fast pulls up and back, release, re-grab, past the limit ×10, idle), slot release.
import { readFileSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ColliderSource } from '../../src/slice1/colliders';
import { lobeRotation } from '../../src/slice1/grasp';
import { parseSimS1 } from '../../src/slice1/load';
import { PulseDriver, pulseGain, SimPulseFeed } from '../../src/slice1/pulse';
import { slice1Config } from '../../src/slice1/slice1.config';
import { buildSoftCore, type SoftCore } from '../../src/slice1/soft';
import { countInverted } from '../../src/slice1/tets';

const DT = 1 / 60;
const G = slice1Config.sim.grasp;
const sim = parseSimS1(JSON.parse(readFileSync('public/slice1/sim_s1.json', 'utf8')) as unknown);
const H = sim.meta.hilum_pivot;

interface Prim {
  pos: Float32Array;
  nrm: Float32Array;
  idx: Uint32Array;
  vent: Float32Array;
  venous: Float32Array;
  breath: Float32Array;
}
let glb: Map<string, Prim>;

function core(cfg = slice1Config.sim): SoftCore {
  const sources: ColliderSource[] = cfg.colliders.meshes.map((name) => {
    const p = glb.get(name);
    if (!p) throw new Error(`${name} missing`);
    return { name, positions: p.pos, index: p.idx };
  });
  const rml = glb.get('bo_lobe_RML') as Prim;
  return buildSoftCore(sim, sources, rml.pos, rml.nrm, cfg);
}

/** Anterior lobe edge (far from H, anterior) and the up-and-back pull direction tangential about H. */
function grabPlan(c: SoftCore): { g: number[]; dir: number[] } {
  const p = c.world.pos;
  let best = 0;
  let bs = -Infinity;
  for (const s of c.lobe.surface) {
    const o = (c.lobe.first + s) * 3;
    const sc =
      Math.hypot((p[o] ?? 0) - H[0], (p[o + 1] ?? 0) - H[1], (p[o + 2] ?? 0) - H[2]) +
      2 * ((p[o + 2] ?? 0) - H[2]);
    if (sc > bs) {
      bs = sc;
      best = o;
    }
  }
  const g = [p[best] ?? 0, p[best + 1] ?? 0, p[best + 2] ?? 0];
  const r = g.map((x, i) => x - (H[i] ?? 0));
  const rl = Math.hypot(...r);
  const d0 = [0, Math.SQRT1_2, -Math.SQRT1_2]; // up (+Y) and back (−Z)
  const dr = d0.reduce((a, x, i) => a + x * (r[i] ?? 0), 0) / rl;
  const t = d0.map((x, i) => x - (dr * (r[i] ?? 0)) / rl);
  const tl = Math.hypot(...t);
  return { g, dir: t.map((x) => x / tl) };
}

function rodMax(c: SoftCore): number {
  let m = 0;
  for (let i = 0; i < c.rods.names.length; i++) m = Math.max(m, c.rods.stretch[i] ?? 1);
  return m;
}

/** Fusion-tie stretch beyond rest (m), worst tie. */
function tieMax(c: SoftCore): number {
  const t = c.lobe.ties;
  const p = c.world.pos;
  let m = 0;
  for (let k = 0; k < t.count; k++) {
    const o = (t.node[k] ?? 0) * 3;
    const d = Math.hypot(
      (p[o] ?? 0) - (t.anchor[k * 3] ?? 0),
      (p[o + 1] ?? 0) - (t.anchor[k * 3 + 1] ?? 0),
      (p[o + 2] ?? 0) - (t.anchor[k * 3 + 2] ?? 0),
    );
    m = Math.max(m, d - (t.rest[k] ?? 0));
  }
  return m;
}

function hasNaN(a: Float64Array): boolean {
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i] ?? NaN)) return true;
  return false;
}

describe('slice1 grasp and retract (T1105)', () => {
  beforeAll(async () => {
    const doc = await new NodeIO().read('public/slice1/s1_blockout.glb');
    glb = new Map();
    for (const n of doc.getRoot().listNodes()) {
      const p = n.getMesh()?.listPrimitives()[0];
      if (!p) continue;
      glb.set(n.getName(), {
        pos: Float32Array.from(p.getAttribute('POSITION')?.getArray() ?? []),
        nrm: Float32Array.from(p.getAttribute('NORMAL')?.getArray() ?? []),
        idx: Uint32Array.from(p.getIndices()?.getArray() ?? []),
        vent: Float32Array.from(p.getAttribute('_PULSE_VENT')?.getArray() ?? []),
        venous: Float32Array.from(p.getAttribute('_PULSE_VENOUS')?.getArray() ?? []),
        breath: Float32Array.from(p.getAttribute('_PULSE_BREATH')?.getArray() ?? []),
      });
    }
  }, 60_000);

  it('reflection fraction: 27° rigid rotation about H → 0.30', () => {
    const n = sim.lobe_RML.nodes.length;
    const rest = Float64Array.from(sim.lobe_RML.nodes.flat());
    const ax = [0.3, -0.5, 0.81];
    const al = Math.hypot(...ax);
    const [kx, ky, kz] = ax.map((x) => x / al) as [number, number, number];
    const th = (27 * Math.PI) / 180;
    const c = Math.cos(th);
    const s = Math.sin(th);
    const pos = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) {
      const vx = (rest[i * 3] ?? 0) - H[0];
      const vy = (rest[i * 3 + 1] ?? 0) - H[1];
      const vz = (rest[i * 3 + 2] ?? 0) - H[2];
      const d = kx * vx + ky * vy + kz * vz;
      // Rodrigues
      pos[i * 3] = H[0] + vx * c + (ky * vz - kz * vy) * s + kx * d * (1 - c);
      pos[i * 3 + 1] = H[1] + vy * c + (kz * vx - kx * vz) * s + ky * d * (1 - c);
      pos[i * 3 + 2] = H[2] + vz * c + (kx * vy - ky * vx) * s + kz * d * (1 - c);
    }
    const q = new Float64Array([0, 0, 0, 1]);
    const f = lobeRotation(pos, 0, rest, n, H, q, 40) / ((G.fullReflectionDeg * Math.PI) / 180);
    expect(f).toBeCloseTo(0.3, 5);
    expect(lobeRotation(rest, 0, rest, n, H, new Float64Array([0, 0, 0, 1]))).toBeLessThan(1e-6);
  });

  it('attach / release: slots held on close, all returned on open, hilum springs on', () => {
    const c = core();
    for (let f = 0; f < 60; f++) c.advance(DT);
    const { g } = grabPlan(c);
    expect(c.grasp.close(H[0], H[1] + 0.2, H[2])).toBe(0); // nowhere near the lobe: nothing held
    const k = c.grasp.close(g[0] ?? 0, g[1] ?? 0, g[2] ?? 0);
    expect(k).toBeGreaterThan(0);
    expect(k).toBeLessThanOrEqual(G.maxNodes);
    const on = (a: number, b: number): number => {
      let s = 0;
      for (let i = a; i < b; i++) s += c.world.tOn[i] ?? 0;
      return s;
    };
    expect(on(c.grasp.firstSlot, c.grasp.firstSlot + G.maxNodes)).toBe(k);
    c.grasp.moveTo((g[0] ?? 0) + 0.0, (g[1] ?? 0) + 0.02, g[2] ?? 0);
    for (let f = 0; f < 30; f++) c.advance(DT);
    c.grasp.open();
    expect(c.grasp.held).toBe(0);
    // T1133: the held targets ease out over graspReleaseEaseS before the slots are returned
    for (let f = 0; f < Math.ceil(G.graspReleaseEaseS / DT) + 1; f++) c.advance(DT);
    expect(on(c.grasp.firstSlot, c.grasp.firstSlot + G.maxNodes)).toBe(0);
    expect(on(0, c.lobe.targetsEnd)).toBe(c.lobe.hilumSlots.length); // T1122: hilum springs stay on (no support springs)
    console.info(`[T1105] grasp holds ${k} nodes (jaw radius ${sim.retraction.jaw_radius_m * 1000} mm)`);
  }, 60_000);

  it('torture 60 s: fast pulls past the limit ×10, release, re-grab, idle', () => {
    const c = core();
    for (let f = 0; f < 180; f++) c.advance(DT); // settle + pleura rebase
    const base = countInverted(c.world, c.lobe);
    const { g, dir } = grabPlan(c);
    let frame = 180;
    let nan = false;
    let inverted = 0;
    let worstPen = 0;
    let maxFrac = 0;
    let maxRod = 0;
    const firstBad: string[] = [];
    let maxSkin = 0;
    let stretchTrips = 0;
    let unclamped = 0;
    let reach = 0;
    let afterRelease = 0;
    let penRelease = 0;
    const check = (): void => {
      nan ||= hasNaN(c.world.pos);
      // T1110: every frame (each frame = one solver step incl. its substeps; the count is read after them).
      const inv = countInverted(c.world, c.lobe);
      const pen = c.colliders.maxPenetration(c.world);
      if ((inv > inverted || pen > Math.max(worstPen, 0.001)) && firstBad.length < 6)
        firstBad.push(
          `f${frame} inv ${inv} pen ${(pen * 1000).toFixed(2)} held ${c.grasp.held} frac ${c.grasp.fraction.toFixed(3)} ` +
            `skin ${c.grasp.skinStretch.toFixed(3)} clamped ${c.grasp.clamped} ${c.stats().limitReason ?? ''}`,
        );
      inverted = Math.max(inverted, inv);
      worstPen = Math.max(worstPen, pen);
      if (c.grasp.held) {
        maxFrac = Math.max(maxFrac, c.grasp.fraction);
        maxRod = Math.max(maxRod, rodMax(c));
        maxSkin = Math.max(maxSkin, c.grasp.skinStretch);
        if (c.limitHit) {
          stretchTrips++;
          if (!c.grasp.clamped) unclamped++;
        }
      }
    };
    const run = (frames: number): void => {
      for (let f = 0; f < frames; f++, frame++) {
        c.advance(DT);
        check();
      }
    };
    for (let cycle = 0; cycle < 10; cycle++) {
      const w = 0.15 * ((cycle % 3) - 1); // vary the pull a little around up-and-back
      c.grasp.close(g[0] ?? 0, g[1] ?? 0, g[2] ?? 0);
      const far = 0.12; // well past where any limit stops it
      c.grasp.moveTo(
        (g[0] ?? 0) + far * ((dir[0] ?? 0) + w),
        (g[1] ?? 0) + far * (dir[1] ?? 0),
        (g[2] ?? 0) + far * ((dir[2] ?? 0) - w),
      );
      run(150); // 2.5 s fast pull, held at the stop
      reach = Math.max(reach, c.grasp.fraction);
      c.grasp.moveTo(g[0] ?? 0, (g[1] ?? 0) + 0.01, g[2] ?? 0); // ease back
      run(60);
      c.grasp.open(); // release; the lobe springs back
      run(30);
      afterRelease = Math.max(afterRelease, countInverted(c.world, c.lobe));
      penRelease = Math.max(penRelease, c.colliders.maxPenetration(c.world));
    }
    run(3600 - (frame - 180)); // idle to 60 s
    const s = c.stats();
    console.info(
      `[T1105] torture: reflection reached ${reach.toFixed(3)} (max held ${maxFrac.toFixed(3)}), rod max ${maxRod.toFixed(4)}, skin p99 max ${maxSkin.toFixed(3)}, ` +
        `limit frames ${stretchTrips} (unclamped ${unclamped}), inverted while held ${inverted} (rest ${base}, ` +
        `0.5 s after release ${afterRelease}), worst penetration ${(worstPen * 1000).toFixed(3)} mm ` +
        `(after release ${(penRelease * 1000).toFixed(3)}), NaN ${nan}, solver ${s.solverMsMean.toFixed(3)} / ` +
        `${s.solverMsP95.toFixed(3)} / ${s.solverMsWorst.toFixed(3)} ms (node)\n  first bad frames: ${firstBad.join(' | ')}`,
    );
    expect(nan).toBe(false);
    // Spec (prompt §4 step 6, restored T1110): no inverted tets (tet 855 dropped as data, slice1Config.sim.lobe
    // .dropTets) and no tunnelling > 1 mm into the upper / lower lobe or mediastinum, on every frame.
    expect(base).toBe(0);
    expect(inverted).toBe(0);
    expect(worstPen).toBeLessThan(0.001);
    expect(afterRelease).toBe(0);
    expect(penRelease).toBeLessThan(0.001);
    // T1125 bounds (ROUND_3 §7): reflection < 0.30 + 0.01, rod < 1.05 + 0.005, skin < limit + 0.02 (pleura removed)
    expect(maxFrac).toBeLessThan(G.reflectionLimit + 0.01);
    expect(maxRod).toBeLessThan(slice1Config.sim.rods.vesselStretchLimit + 0.005);
    expect(maxSkin).toBeLessThan(G.lobeSkinStretchLimit + 0.02);
    expect(stretchTrips).toBeGreaterThan(0); // the stretch clamp triggered…
    expect(unclamped).toBe(0); // …and the grasp stopped on every frame over the limit
  }, 240_000);

  it('reflection clamp (real limits): the pull reaches the reflection limit and stops there', () => {
    // T1110: the T1105 version switched the rod / pleura limits off and stopped at 0.08; restored to the real config.
    // T1125: grab at retraction.suggested_grasp_point and drag the tip straight at the point 60° of hinge turn away
    // (well past the 27° sweep limit), as a user's drag would.
    const c = core();
    for (let f = 0; f < 180; f++) c.advance(DT);
    const R = sim.retraction;
    const g = R.suggested_grasp_point;
    c.grasp.close(g[0], g[1], g[2]);
    const al = Math.hypot(...R.hinge_axis);
    const [kx, ky, kz] = R.hinge_axis.map((x) => x / al) as [number, number, number];
    const [vx, vy, vz] = [g[0] - H[0], g[1] - H[1], g[2] - H[2]];
    const th = Math.PI / 3;
    const co = Math.cos(th);
    const si = Math.sin(th);
    const d = kx * vx + ky * vy + kz * vz;
    c.grasp.moveTo(
      H[0] + vx * co + (ky * vz - kz * vy) * si + kx * d * (1 - co),
      H[1] + vy * co + (kz * vx - kx * vz) * si + ky * d * (1 - co),
      H[2] + vz * co + (kx * vy - ky * vx) * si + kz * d * (1 - co),
    );
    let max = 0;
    let firstClamp = -1;
    let reason: string | null = null;
    for (let f = 0; f < 300; f++) {
      c.advance(DT);
      max = Math.max(max, c.grasp.fraction);
      if (firstClamp < 0 && c.grasp.clamped) {
        firstClamp = c.grasp.fraction;
        reason = c.stats().limitReason;
      }
    }
    console.info(
      `[T1125] clamp: first at ${firstClamp.toFixed(4)} (${reason ?? 'reflection'}), max ${max.toFixed(4)}, ` +
        `end ${c.grasp.fraction.toFixed(4)}, jaw ${c.grasp.jawDeg.toFixed(2)}°, skin p99 ${c.grasp.skinStretch.toFixed(3)}`,
    );
    // T1125: the first stop is the reflection limit (the jaw at the 27° sweep; the tissue lags it by < hysteresis)
    expect(firstClamp).toBeGreaterThanOrEqual(G.reflectionLimit - G.hysteresis);
    expect(reason).toBeNull(); // no stretch limit tripped before the reflection limit
    expect(max).toBeLessThan(G.reflectionLimit + G.hysteresis);
    expect(c.grasp.fraction).toBeGreaterThan(G.reflectionLimit - 3 * G.hysteresis);
  }, 60_000);

  it('scripted pull (T1125), pulse on: reaches the 0.30 reflection limit with no stretch limit first', () => {
    const c = core();
    const feed = new SimPulseFeed(c, (n) => glb.get(n) as Prim);
    const driver = new PulseDriver();
    const st = { heartPhase: 0, breathPhase: 0, heartbeatOn: true, breathingOn: true };
    let f = 0;
    const step = (): void => {
      f++;
      st.heartPhase = ((f * DT * 80) / 60) % 1;
      st.breathPhase = ((f * DT * 12) / 60) % 1;
      if (driver.update(st, pulseGain(c))) feed.apply(driver.metres);
      c.advance(DT);
    };
    for (let i = 0; i < 180; i++) step();
    const k = c.grasp.pull();
    expect(k).toBeGreaterThan(0);
    const g0 = Array.from(c.grasp.grip);
    const marks = [9, 18, 27];
    const rows: string[] = [];
    const ms: number[] = [];
    let max = 0;
    let firstLimit: string | null = null;
    let inverted = 0;
    let sink = 0;
    const row = (m: string): string => {
      const lift = Math.hypot(...g0.map((x, j) => (c.grasp.grip[j] ?? 0) - x));
      return (
        `${m}: frac ${c.grasp.fraction.toFixed(3)}, lift ${(lift * 1000).toFixed(1)} mm, skin p99 ` +
        `${c.grasp.skinStretch.toFixed(3)}, rod max ${rodMax(c).toFixed(4)}, tie ${(tieMax(c) * 1000).toFixed(2)} mm, ` +
        `body turn ${c.grasp.bodyTurnDeg.toFixed(1)}°`
      );
    };
    for (let i = 0; i < 480; i++) {
      step();
      ms.push(c.timing[1] ?? 0);
      max = Math.max(max, c.grasp.fraction);
      inverted = Math.max(inverted, countInverted(c.world, c.lobe));
      sink = Math.max(sink, c.colliders.maxPenetration(c.world));
      if (firstLimit === null && c.limitHit) firstLimit = c.stats().limitReason;
      const m = marks[0];
      if (m !== undefined && c.grasp.jawDeg >= m - 1e-6) {
        marks.shift();
        rows.push(row(`${m}°`));
      }
    }
    rows.push(row('end'));
    ms.sort((a, b) => a - b);
    const p95 = ms[Math.floor(ms.length * 0.95)] ?? 0;
    console.info(
      `[T1125] scripted pull (${k} nodes): max ${max.toFixed(4)}, first limit ${firstLimit ?? 'none'}, inverted ` +
        `${inverted}, sink ${(sink * 1000).toFixed(3)} mm, solver p95 ${p95.toFixed(2)} ms (node)\n  ` +
        rows.join('\n  '),
    );
    expect(firstLimit).toBeNull();
    expect(max).toBeGreaterThanOrEqual(G.reflectionLimit - G.hysteresis);
    expect(max).toBeLessThan(G.reflectionLimit + 0.01);
    expect(inverted).toBe(0);
    expect(sink).toBeLessThan(0.001);
  }, 120_000);
});
