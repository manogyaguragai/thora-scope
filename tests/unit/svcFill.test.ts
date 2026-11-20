import { describe, expect, test } from 'vitest';
import { config } from '../../src/core/config';
import { buildMorphBindings, updateMorphs } from '../../src/scene/morphs';
import type { MorphMesh } from '../../src/scene/morphs';
import { HEARTBEAT_PEAK_PHASE, heartbeatWave, svcFillWave } from '../../src/sim/physiology';
import { createState } from '../../src/sim/state';

const N = 1000;
const samples = Array.from({ length: N }, (_, i) => svcFillWave(i / N));

describe('svcFillWave (T1005)', () => {
  test('range [0,1]', () => {
    for (const v of samples) expect(v >= 0 && v <= 1).toBe(true);
  });

  test('two peaks per cycle (a and v waves)', () => {
    const peaks: number[] = [];
    for (let i = 0; i < N; i++) {
      const p = samples[(i + N - 1) % N] ?? 0;
      const c = samples[i] ?? 0;
      const n = samples[(i + 1) % N] ?? 0;
      if (c > p && c >= n && c > 0.2) peaks.push(i / N);
    }
    expect(peaks.length).toBe(2);
  });

  test('a wave leads the heartbeat peak by the config offset', () => {
    let best = 0;
    for (let i = 0; i < N; i++) if ((samples[i] ?? 0) > (samples[best] ?? 0)) best = i;
    const lead = (((HEARTBEAT_PEAK_PHASE - best / N) % 1) + 1) % 1;
    expect(lead).toBeCloseTo(config.physiology.svcFill.aLeadPhase, 2);
    expect(heartbeatWave(HEARTBEAT_PEAK_PHASE)).toBeCloseTo(1, 5);
  });

  test('morph written on svc_fill mesh; off-state holds the rest value; hidden mesh skipped', () => {
    const mesh: MorphMesh = {
      visible: true,
      parent: null,
      morphTargetDictionary: { svc_fill: 0 },
      morphTargetInfluences: [0],
    };
    const b = buildMorphBindings([mesh]);
    const s = createState();
    s.heartbeatOn = true;
    s.heartPhase = 0.5;
    updateMorphs(b, s);
    expect(mesh.morphTargetInfluences?.[0]).toBeCloseTo(svcFillWave(0.5), 6);
    expect(updateMorphs(b, s)).toBe(0); // unchanged → no write
    s.heartbeatOn = false;
    mesh.visible = false;
    updateMorphs(b, s);
    expect(b.skipped).toBe(1);
    mesh.visible = true;
    updateMorphs(b, s);
    expect(mesh.morphTargetInfluences?.[0]).toBeCloseTo(config.physiology.svcFill.restValue, 6);
  });
});
