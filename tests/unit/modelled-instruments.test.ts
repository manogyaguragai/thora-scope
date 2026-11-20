// T1006: modelled instrument rigs built from the shipped public/models/instruments.opt.glb (helpers/instrumentsGlb).
import { beforeAll, describe, expect, it } from 'vitest';
import { Mesh, MeshStandardMaterial, Object3D, Quaternion, Vector3 } from 'three';
import { loadScene } from './helpers/instrumentsGlb';
import { buildModelledRigs } from '../../src/scene/modelledInstruments';
import type { ModelledRigs } from '../../src/scene/modelledInstruments';
import { staplerJawDir } from '../../src/scene/instruments';

/** Point `local` of `o`, in its rig root's frame. */
const inRoot = (root: Object3D, o: Object3D, local: Vector3): Vector3 => {
  root.updateMatrixWorld(true);
  return o.localToWorld(local.clone()).applyMatrix4(root.matrixWorld.clone().invert());
};
const DEG = Math.PI / 180;

describe('modelled instruments (T1006)', () => {
  let rigs: ModelledRigs;
  beforeAll(async () => {
    rigs = buildModelledRigs(await loadScene());
  });

  it('builds the three roots in the app tool frame', () => {
    for (const r of [rigs.grasper, rigs.peanut, rigs.stapler]) {
      expect(r.root.name).toBe(`modelled_${r.id}`);
      expect(r.model.parent).toBe(r.root);
      expect(r.meshes.length).toBeGreaterThan(4);
      expect(r.wordmark).not.toBeNull();
    }
    expect(rigs.stapler.cartridge.name).toBe('stapler_cartridge');
    expect(rigs.stapler.deck.name).toBe('stapler_deck');
    expect(rigs.peanut.gauze.name).toBe('peanut_gauze');
  });

  it('tip at the origin, shaft toward the handle on −Z (app convention)', () => {
    for (const r of [rigs.grasper, rigs.peanut, rigs.stapler]) {
      const shaft = r.parts.get(`${r.id}_shaft`) as Mesh;
      shaft.geometry.computeBoundingBox();
      const bb = shaft.geometry.boundingBox;
      if (!bb) throw new Error('no bbox');
      const near = inRoot(r.root, shaft, new Vector3(0, bb.min.y, 0));
      const far = inRoot(r.root, shaft, new Vector3(0, bb.max.y, 0));
      expect(far.z).toBeLessThan(near.z);
      expect(near.z).toBeLessThan(0);
      expect(Math.hypot(far.x, far.y)).toBeLessThan(1e-6);
      expect(far.z).toBeCloseTo(-bb.max.y, 6);
    }
  });

  it('replaces the glb materials by one config material per kind and adds UVs, drops tangents', () => {
    const names = new Set(Object.values(rigs.materials).map((m) => m.name));
    expect(names.size).toBe(8);
    for (const r of [rigs.grasper, rigs.peanut, rigs.stapler])
      for (const m of r.meshes) {
        expect(names.has((m.material as MeshStandardMaterial).name)).toBe(true);
        expect(m.geometry.getAttribute('uv')).toBeDefined();
        expect(m.geometry.getAttribute('tangent')).toBeUndefined();
      }
    expect(rigs.stapler.cartridge.material).toBe(rigs.materials.cartridge);
    expect((rigs.materials.deck as MeshStandardMaterial).map).not.toBeNull(); // glb slot map kept
  });

  it('jaws open by open_sign up to max_open_deg (upper toward +Y)', () => {
    for (const [r, maxDeg] of [
      [rigs.grasper, 35],
      [rigs.peanut, 25],
    ] as const) {
      expect(r.jaws).toHaveLength(2);
      const upper = r.parts.get(`${r.id}_jaw_upper`) as Object3D;
      const lower = r.parts.get(`${r.id}_jaw_lower`) as Object3D;
      const tip = new Vector3(0, -0.02, 0);
      r.setJaw(0);
      const u0 = inRoot(r.root, upper, tip);
      const l0 = inRoot(r.root, lower, tip);
      r.setJaw(1);
      expect(upper.rotation.x).toBeCloseTo(maxDeg * DEG, 9);
      expect(lower.rotation.x).toBeCloseTo(-maxDeg * DEG, 9);
      expect(inRoot(r.root, upper, tip).y).toBeGreaterThan(u0.y + 0.005);
      expect(inRoot(r.root, lower, tip).y).toBeLessThan(l0.y - 0.005);
      r.setJaw(3);
      expect(r.open).toBe(1);
      expect(upper.rotation.x).toBeCloseTo(maxDeg * DEG, 9);
      r.setJaw(0);
    }
    const anvil = rigs.stapler.jaws[0];
    expect(rigs.stapler.jaws).toHaveLength(1);
    expect(anvil?.maxRad).toBeCloseTo(22 * DEG, 9);
  });

  it('knob travel endpoints match travel_start_z / travel_end_z in root space (head straight)', () => {
    const s = rigs.stapler;
    s.setHeadPose(0, 0, 0);
    s.setKnob(0);
    expect(inRoot(s.root, s.knob, new Vector3()).z).toBeCloseTo(-0.059, 6);
    s.setKnob(1);
    expect(inRoot(s.root, s.knob, new Vector3()).z).toBeCloseTo(-0.01, 6);
    expect(s.knobProgress).toBe(1);
    s.setKnob(0.5);
    expect(inRoot(s.root, s.knob, new Vector3()).z).toBeCloseTo(-0.0345, 6);
    s.setKnob(0);
  });

  it('head pose matches the T970 jaw direction and clamps to max_articulation_deg', () => {
    const s = rigs.stapler;
    expect(s.maxArticulation).toBeCloseTo(45 * DEG, 9);
    const jaw = new Vector3();
    const dir = (): Vector3 => {
      const a = inRoot(s.root, s.head, new Vector3());
      return inRoot(s.root, s.head, new Vector3(0, -0.05, 0))
        .sub(a)
        .normalize();
    };
    expect(dir().distanceTo(new Vector3(0, 0, 1))).toBeLessThan(1e-6);
    for (const [t, a] of [
      [0.4, 0],
      [0, -0.3],
      [0.2, 0.25],
    ] as const) {
      s.setHeadPose(t, a, 0.7);
      expect(dir().distanceTo(staplerJawDir(t, a, 0.7, jaw))).toBeLessThan(1e-6);
    }
    s.setHeadPose(2, 0, 0);
    expect(s.headPose.tilt).toBeCloseTo(45 * DEG, 9);
    expect(Math.acos(dir().z)).toBeCloseTo(45 * DEG, 6);
    s.setHeadPose(1, 1, 0);
    expect(Math.hypot(s.headPose.tilt, s.headPose.angulate)).toBeCloseTo(45 * DEG, 9);
    // full quaternion: bend 70° about X + roll 0.5 → angulate clamped to 45°, roll kept
    const q = new Quaternion()
      .setFromAxisAngle(new Vector3(1, 0, 0), 70 * DEG)
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.5));
    s.setHeadQuaternion(q);
    expect(s.headPose.angulate).toBeCloseTo(45 * DEG, 6);
    expect(s.headPose.tilt).toBeCloseTo(0, 6);
    expect(s.headPose.roll).toBeCloseTo(0.5, 6);
    s.setHeadQuaternion(new Quaternion());
    expect(dir().distanceTo(new Vector3(0, 0, 1))).toBeLessThan(1e-6);
  });
});
