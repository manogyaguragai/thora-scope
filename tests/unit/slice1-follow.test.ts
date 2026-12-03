// T1123: bo_lobe_RUL follows the fused zone (followRUL.ts) on the real sim_s1.json ties and the real bo_lobe_RUL
// vertices from public/slice1/s1_blockout.glb. Allocation check as tests/unit/slice1-tets.test.ts.
import { readFileSync } from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { NodeIO } from '@gltf-transform/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { FollowRUL, followWeight } from '../../src/slice1/followRUL';
import { parseSimS1 } from '../../src/slice1/load';
import { slice1Config } from '../../src/slice1/slice1.config';
import { FusionTies } from '../../src/slice1/tets';

const sim = parseSimS1(JSON.parse(readFileSync('public/slice1/sim_s1.json', 'utf8')) as unknown);
const R = slice1Config.followRUL.radiusM;
const FIRST = 5; // lobe nodes start at a non-zero world particle, like the real world
const ties = new FusionTies(sim, FIRST, 1);
const lobeRest = Float64Array.from(sim.lobe_RML.nodes.flat());
const pos = new Float64Array((FIRST + lobeRest.length / 3) * 3);
let verts: Float32Array;
let follow: FollowRUL;

beforeAll(async () => {
  const doc = await new NodeIO().read('public/slice1/s1_blockout.glb');
  const n = doc
    .getRoot()
    .listNodes()
    .find((x) => x.getName() === 'bo_lobe_RUL');
  verts = Float32Array.from(n?.getMesh()?.listPrimitives()[0]?.getAttribute('POSITION')?.getArray() ?? []);
  follow = new FollowRUL(verts, ties, FIRST, lobeRest);
  pos.set(lobeRest, FIRST * 3);
});

describe('T1123 bo_lobe_RUL fused-zone follow', () => {
  it('binds vertices within the radius', () => {
    console.info(
      `[T1123] bound ${follow.verts.length} of ${verts.length / 3} RUL vertices, range ${follow.lo}…${follow.hi}`,
    );
    expect(follow.verts.length).toBeGreaterThan(0);
    for (const w of follow.weight) expect(w).toBeGreaterThanOrEqual(0);
  });

  it('weight is 1 at the anchor and 0 at the radius', () => {
    expect(followWeight(0, R)).toBe(1);
    expect(followWeight(R, R)).toBe(0);
    expect(followWeight(R / 2, R)).toBeCloseTo(0.5, 6);
  });

  it('displacement = weight × the tie node displacement (minus the anchor pulse)', () => {
    const out = Float32Array.from(verts);
    const d = [0.004, -0.002, 0.003];
    for (let k = 0; k < ties.count; k++) {
      const o = (ties.node[k] ?? 0) * 3;
      for (let c = 0; c < 3; c++) pos[o + c] = (pos[o + c] ?? 0) + (d[c] ?? 0) * (k + 1);
    }
    ties.anchor[0] = (ties.anchorRest[0] ?? 0) + 0.001; // tie 0 anchor pulsed by 1 mm in x
    expect(follow.update(pos, out)).toBe(true);
    for (let j = 0; j < follow.verts.length; j++) {
      const i = (follow.verts[j] ?? 0) * 3;
      const k = follow.tie[j] ?? 0;
      const w = follow.weight[j] ?? 0;
      for (let c = 0; c < 3; c++) {
        const nd = (d[c] ?? 0) * (k + 1) - (k === 0 && c === 0 ? 0.001 : 0);
        expect((out[i + c] ?? 0) - (verts[i + c] ?? 0)).toBeCloseTo(w * nd, 6);
      }
    }
    // back to rest: one zeroing write restores the rest pose, then no more writes
    pos.set(lobeRest, FIRST * 3);
    ties.anchor.set(ties.anchorRest);
    expect(follow.update(pos, out)).toBe(true);
    expect(follow.update(pos, out)).toBe(false);
    for (let i = 0; i < out.length; i++) expect(out[i]).toBe(verts[i]);
  });

  it('update() allocates nothing (heap check)', () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const out = Float32Array.from(verts);
    const o = (ties.node[0] ?? 0) * 3;
    for (let f = 0; f < 30000; f++) {
      pos[o] = (lobeRest[o - FIRST * 3] ?? 0) + 0.001 * (f % 7);
      follow.update(pos, out);
    }
    let least = Infinity;
    const rounds: number[] = [];
    for (let round = 0; round < 10; round++) {
      gc();
      const before = process.memoryUsage().heapUsed;
      for (let f = 0; f < 1000; f++) {
        pos[o] = (lobeRest[o - FIRST * 3] ?? 0) + 0.001 * (f % 7);
        follow.update(pos, out);
      }
      rounds.push(process.memoryUsage().heapUsed - before);
      least = Math.min(least, rounds[round] ?? 0);
    }
    console.info(`[T1123] heap growth per 1000-update round (B): ${rounds.join(', ')}`);
    expect(least).toBeLessThan(2048);
  }, 60_000);
});
