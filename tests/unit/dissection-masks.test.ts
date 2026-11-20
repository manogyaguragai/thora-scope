import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { describe, expect, it } from 'vitest';
import { BufferAttribute, Matrix4, Vector3, Vector4 } from 'three';
import {
  DissectionMirror,
  LAYER_FILL,
  LAYER_SHEET,
  pairNearest,
  segDist2,
  smoothstep,
  uvTransformOf,
} from '../../src/scene/dissectionMasks';
import { dissectionMasksConfig as C } from '../../src/scene/dissectionMasks.config';

// A 10-vertex strip along x (1 mm apart); the fill sits 0.35 mm under the sheet, same vertex order.
const N = 10;
const strip = (z: number): Float32Array => {
  const p = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) p[i * 3] = i * 0.001;
  for (let i = 0; i < N; i++) p[i * 3 + 2] = z;
  return p;
};
// Vertices 0..4 lie over the vein (_VEIN_SHOW 1), 5..9 not.
const vein = Float32Array.from({ length: N }, (_, i) => (i < 5 ? 1 : 0.2));
const make = (): DissectionMirror => new DissectionMirror([strip(0), strip(-0.00035)], [vein, vein]);
const P = (x: number) => ({ x, y: 0, z: 0 });

describe('dissection mirror', () => {
  it('matches GLSL smoothstep and capsule distance', () => {
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5);
    expect(smoothstep(0.5, 0.8, 1)).toBe(1);
    expect(segDist2(0, 1, 0, P(-1), P(1))).toBeCloseTo(1);
    expect(segDist2(3, 0, 0, P(-1), P(1))).toBeCloseTo(4);
  });

  it('blocks layer 2 under intact layer 1', () => {
    const m = make();
    for (let k = 0; k < 5; k++) m.stroke(LAYER_FILL, P(0), P(0.009), 0.004, 1);
    expect(m.share(LAYER_FILL)).toBe(0);
    m.stroke(LAYER_SHEET, P(0), P(0.004), 0.004, 1);
    expect(m.share(LAYER_SHEET)).toBeGreaterThan(0);
    m.stroke(LAYER_FILL, P(0), P(0.009), 0.004, 1);
    // fat clears only where the sheet above is open
    for (let i = 0; i < N; i++) {
      const sheet = m.cleared[LAYER_SHEET]?.[i] ?? 0;
      if (sheet < C.gateLo) expect(m.cleared[LAYER_FILL]?.[i]).toBe(0);
    }
    expect(m.share(LAYER_FILL)).toBeGreaterThan(0);
    expect(m.share(LAYER_FILL)).toBeLessThanOrEqual(m.share(LAYER_SHEET));
  });

  it('shares count cleared vertices; strokes accumulate and clamp to 1', () => {
    const m = make();
    m.stroke(LAYER_SHEET, P(0), P(0.009), 0.004, 0.2);
    expect(m.share(LAYER_SHEET)).toBe(0); // 0.2 < threshold
    for (let k = 0; k < 10; k++) m.stroke(LAYER_SHEET, P(0), P(0.009), 0.004, 0.2);
    expect(m.share(LAYER_SHEET)).toBe(1);
    expect(Math.max(...(m.cleared[LAYER_SHEET] ?? []))).toBe(1);
    m.reset();
    expect(m.share(LAYER_SHEET)).toBe(0);
  });

  it('veinShare counts only _VEIN_SHOW >= 0.5 vertices (Q23)', () => {
    const m = make();
    m.stroke(LAYER_SHEET, P(0.006), P(0.009), 0.0015, 1); // clears the non-vein end only
    expect(m.share(LAYER_SHEET)).toBeGreaterThan(0);
    expect(m.veinShare(LAYER_SHEET)).toBe(0);
    m.stroke(LAYER_SHEET, P(0), P(0.004), 0.0015, 1);
    expect(m.veinShare(LAYER_SHEET)).toBe(1);
    // near filter: only vein vertices within 1.5 mm of x = 0 count
    const m2 = make();
    m2.stroke(LAYER_SHEET, P(0), P(0), 0.0015, 1);
    expect(m2.veinShare(LAYER_SHEET)).toBeLessThan(1);
    expect(m2.veinShare(LAYER_SHEET, [0, 0, 0], 0.0011)).toBe(1);
  });

  it('isClearedNear / coveredClearedAt answer veinFreedom', () => {
    const m = make();
    const at = P(0.002);
    expect(m.isClearedNear(at, 0.0015, LAYER_SHEET)).toBe(false);
    expect(m.coveredClearedAt(at, 0.0015)).toBe(false);
    m.stroke(LAYER_SHEET, P(0), P(0.004), 0.004, 1);
    expect(m.isClearedNear(at, 0.0015, LAYER_SHEET)).toBe(true);
    expect(m.coveredClearedAt(at, 0.0015)).toBe(false); // fat still there
    m.stroke(LAYER_FILL, P(0), P(0.004), 0.004, 1);
    expect(m.coveredClearedAt(at, 0.0015)).toBe(true);
    expect(m.clearedNear(P(1), 0.001, LAYER_SHEET)).toBe(1); // nothing covers a far point
  });

  it('rejects layers without a shared vertex count', () => {
    expect(() => new DissectionMirror([strip(0), new Float32Array(3)], [null, null])).toThrow();
  });

  it('uvTransformOf snaps 4x tiled UVs to 0..1', () => {
    const uv = new BufferAttribute(new Float32Array([0.03, -2.97, 3.97, 0.97]), 2);
    const t = uvTransformOf(uv, new Vector4());
    expect([t.x, t.y, t.z, t.w]).toEqual([0, -3, 0.25, 0.25]);
  });

  it('gates the fill through a pairing when vertex orders differ (scrambled fixture)', () => {
    // sheet stored reversed: sheet vertex N-1-i lies over fill vertex i
    const fill = strip(-0.00035);
    const sheet = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) sheet[(N - 1 - i) * 3] = i * 0.001;
    const map = pairNearest(fill, sheet, C.pairCellM, C.pairMaxRing);
    expect(Array.from(map)).toEqual(Array.from({ length: N }, (_, i) => N - 1 - i));
    const m = new DissectionMirror([sheet, fill], [null, null], C, [null, map]);
    m.stroke(LAYER_SHEET, P(0), P(0.003), 0.0015, 1); // opens the sheet over x = 0..3 mm only
    m.stroke(LAYER_FILL, P(0), P(0.009), 0.0015, 1);
    for (let i = 0; i < N; i++) {
      const above = m.cleared[LAYER_SHEET]?.[N - 1 - i] ?? 0;
      if (above < C.gateLo) expect(m.cleared[LAYER_FILL]?.[i]).toBe(0);
    }
    expect(m.cleared[LAYER_FILL]?.[0]).toBeGreaterThan(0); // x = 0 is open above
    expect(m.cleared[LAYER_FILL]?.[N - 1]).toBe(0); // x = 9 mm is still under intact sheet
  });

  it('pairNearest prefers a same-UV sheet vertex within the radius over a nearer seam copy', () => {
    // vertex 0 is nearest but on another UV island; vertex 1 is 0.6 mm off with the fill's own UV; vertex 2 too far
    const upper = new Float32Array([0, 0, 0, 0.0006, 0, 0, 0.003, 0, 0]);
    const upperUv = [0.1, 0.1, 3.1, 2.1, 3.1, 2.1];
    const at = new Float32Array([0, 0, 0.00035]);
    expect(pairNearest(at, upper, 0.002, 4, 0.001, [3.1, 2.1], upperUv, 1e-4)[0]).toBe(1);
    expect(pairNearest(at, upper, 0.002, 4, 0.001, [9, 9], upperUv, 1e-4)[0]).toBe(0); // no UV match: nearest
    expect(pairNearest(at, upper, 0.002, 4)[0]).toBe(0); // no UVs: nearest
  });
});

describe('dissection pairing on the shipped glb', () => {
  it('pairs every fill vertex with a sheet vertex ~0.35 mm away carrying the same UV', async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const doc = await io.read('public/models/thorax_sim.opt.glb');
    const world = (name: string): { p: Float32Array; uv: Float32Array } => {
      const node = doc
        .getRoot()
        .listNodes()
        .find((n) => n.getName() === name);
      const prim = node?.getMesh()?.listPrimitives()[0];
      const pos = prim?.getAttribute('POSITION');
      const uv = prim?.getAttribute('TEXCOORD_0');
      if (!node || !pos || !uv) throw new Error(`${name}: missing in glb`);
      const m = new Matrix4().fromArray(node.getWorldMatrix());
      const v = new Vector3();
      const e: number[] = [];
      const p = new Float32Array(pos.getCount() * 3);
      const u = new Float32Array(pos.getCount() * 2);
      for (let i = 0; i < pos.getCount(); i++) {
        v.fromArray(pos.getElement(i, e))
          .applyMatrix4(m)
          .toArray(p, i * 3);
        uv.getElement(i, e);
        u[i * 2] = e[0] as number;
        u[i * 2 + 1] = e[1] as number;
      }
      return { p, uv: u };
    };
    const sheet = world('mediastinal_pleura_hilum');
    const fill = world('hilar_fill_tissue');
    const map = pairNearest(
      fill.p,
      sheet.p,
      C.pairCellM,
      C.pairMaxRing,
      C.pairUvRadiusM,
      fill.uv,
      sheet.uv,
      C.pairUvEps,
    );
    let same = 0;
    const d: number[] = [];
    for (let i = 0; i < map.length; i++) {
      const j = map[i] as number;
      expect(j).toBeGreaterThanOrEqual(0);
      const du = Math.abs((sheet.uv[j * 2] as number) - (fill.uv[i * 2] as number));
      const dv = Math.abs((sheet.uv[j * 2 + 1] as number) - (fill.uv[i * 2 + 1] as number));
      if (du <= C.pairUvEps && dv <= C.pairUvEps) same++;
      d.push(
        Math.sqrt(
          segDist2(
            fill.p[i * 3] as number,
            fill.p[i * 3 + 1] as number,
            fill.p[i * 3 + 2] as number,
            { x: sheet.p[j * 3] as number, y: sheet.p[j * 3 + 1] as number, z: sheet.p[j * 3 + 2] as number },
            { x: sheet.p[j * 3] as number, y: sheet.p[j * 3 + 1] as number, z: sheet.p[j * 3 + 2] as number },
          ),
        ),
      );
    }
    d.sort((a, b) => a - b);
    expect(d[Math.floor(0.95 * (d.length - 1))]).toBeLessThan(0.001);
    expect(d[Math.floor(0.5 * (d.length - 1))]).toBeCloseTo(0.00035, 4);
    console.info(
      `T998c pairing: same UV ${same}/${map.length}, dist p95 ${d[Math.floor(0.95 * (d.length - 1))]} max ${d[d.length - 1]}`,
    );
    expect(same / map.length).toBeGreaterThanOrEqual(0.999);
  }, 30000);
});
