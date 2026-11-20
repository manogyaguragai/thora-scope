// T970: stapler head 3-DOF (tilt, angulate, roll): clamping, setArticulation compatibility, jaw direction.
import { Color, Vector3 } from 'three';
import type { Mesh, MeshStandardMaterial, Object3D } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadScene } from './helpers/instrumentsGlb';
import { instrumentGeom, instrumentLook } from '../../src/scene/instruments.config';
import { buildInstruments, clampHeadPose, staplerJawDir } from '../../src/scene/instruments';
import type { InstrumentSet } from '../../src/scene/instruments';

const S = instrumentGeom.stapler;
const set = buildInstruments(await loadScene());
const head = set.tools.stapler.getObjectByName('stapler_head') as Object3D;
const v = new Vector3();
const w = new Vector3();

/** Jaw direction of the built head in the tool frame (head local +Z rotated by the head quaternion). */
const builtDir = (out: Vector3): Vector3 => out.set(0, 0, 1).applyQuaternion(head.quaternion);

describe('T970 stapler head pose', () => {
  it('clamps the bend cone proportionally and the roll', () => {
    const p = clampHeadPose(S.maxArticulation * 2, S.maxArticulation * 2, S.maxHeadRoll * 3, {
      tilt: 0,
      angulate: 0,
      roll: 0,
    });
    expect(Math.hypot(p.tilt, p.angulate)).toBeCloseTo(S.maxArticulation, 9);
    expect(p.tilt).toBeCloseTo(p.angulate, 12);
    expect(p.roll).toBeCloseTo(S.maxHeadRoll, 12);
    set.setHeadPose(-1, 0.5, -10);
    expect(Math.hypot(set.headPose.tilt, set.headPose.angulate)).toBeCloseTo(S.maxArticulation, 9);
    expect(set.headPose.tilt / set.headPose.angulate).toBeCloseTo(-2, 9);
    expect(set.headPose.roll).toBeCloseTo(-S.maxHeadRoll, 12);
    // inside the cone: unchanged
    set.setHeadPose(0.1, -0.2, 0.3);
    expect(set.headPose).toEqual({ tilt: 0.1, angulate: -0.2, roll: 0.3 });
  });

  it('setArticulation = setHeadPose(rad, 0, current roll) and still yaws the head', () => {
    set.setHeadPose(0.2, 0.3, 0.4);
    set.setArticulation(0.5);
    expect(set.headPose).toEqual({ tilt: 0.5, angulate: 0, roll: 0.4 });
    set.setHeadPose(0, 0, 0);
    set.setArticulation(0.5);
    expect(head.rotation.y).toBeCloseTo(0.5, 9);
    expect(head.rotation.x).toBeCloseTo(0, 9);
    expect(head.rotation.z).toBeCloseTo(0, 9);
    set.setArticulation(S.maxArticulation * 3);
    expect(set.headPose.tilt).toBeCloseTo(S.maxArticulation, 12);
  });

  it('yaw-only jaw dir equals (sin a, 0, cos a) and matches the built head', () => {
    for (const a of [-0.6, -0.2, 0, 0.3, 0.7]) {
      staplerJawDir(a, 0, 0, v);
      expect(v.x).toBeCloseTo(Math.sin(a), 12);
      expect(v.y).toBeCloseTo(0, 12);
      expect(v.z).toBeCloseTo(Math.cos(a), 12);
      set.setHeadPose(a, 0, 0);
      expect(builtDir(w).distanceTo(v)).toBeLessThan(1e-9);
    }
  });

  it('angulate moves the jaws toward ±Y; general bends match the built head', () => {
    staplerJawDir(0, 0.4, 0, v);
    expect(v.y).toBeCloseTo(-Math.sin(0.4), 12);
    expect(v.x).toBeCloseTo(0, 12);
    staplerJawDir(0, -0.4, 0, v);
    expect(v.y).toBeCloseTo(Math.sin(0.4), 12);
    set.setHeadPose(0.3, -0.25, 1.1);
    const p = set.headPose;
    staplerJawDir(p.tilt, p.angulate, p.roll, v);
    expect(builtDir(w).distanceTo(v)).toBeLessThan(1e-9);
    expect(v.length()).toBeCloseTo(1, 12);
  });

  it('roll leaves the jaw direction unchanged at zero bend but spins the head', () => {
    for (const r of [-2, 0.5, 3]) {
      staplerJawDir(0, 0, r, v);
      expect(v.distanceTo(w.set(0, 0, 1))).toBeLessThan(1e-12);
      set.setHeadPose(0, 0, r);
      expect(builtDir(w).distanceTo(v)).toBeLessThan(1e-9);
      expect(w.set(1, 0, 0).applyQuaternion(head.quaternion).x).toBeCloseTo(Math.cos(r), 9);
    }
    set.setHeadPose(0, 0, 0);
  });
});

// T1008 (HILUM_SLICE_B §B6): the modelled stapler takes the same pose; its head (glb joint, glTF axes) and the
// app-frame `stapler_head` proxy both give staplerJawDir's direction, so T972's approach check measures these jaws.
describe('T1008 modelled stapler head', () => {
  let ms: InstrumentSet;
  let joint: Object3D;
  let proxy: Object3D;
  let model: Object3D;
  beforeAll(async () => {
    ms = buildInstruments(await loadScene());
    joint = ms.tools.stapler.getObjectByName('stapler_head_joint') as Object3D;
    proxy = ms.tools.stapler.getObjectByName('stapler_head') as Object3D;
    model = joint.parent as Object3D;
  });
  /** glb joint's jaw axis (glTF −Y, toward the tip) in the tool frame. */
  const jointDir = (out: Vector3): Vector3 =>
    out.set(0, -1, 0).applyQuaternion(joint.quaternion).applyQuaternion(model.quaternion);

  it('is the modelled rig; the joint sits headLength behind the tip; glb limit = config limit', () => {
    expect(ms.tools.stapler.getObjectByName('stapler_cartridge')).toBeTruthy();
    expect(joint.userData.max_articulation_deg).toBeCloseTo((S.maxArticulation * 180) / Math.PI, 6);
    expect(proxy.position.z).toBeCloseTo(-S.headLength, 6);
    expect(Math.hypot(proxy.position.x, proxy.position.y)).toBeLessThan(1e-6);
  });

  it('every pose: joint jaw axis = proxy +Z = staplerJawDir (clamped like the procedural head)', () => {
    for (const [t, a, r] of [
      [0, 0, 0],
      [0.5, 0, 0],
      [0, -0.6, 0.4],
      [0.3, -0.25, 1.1],
      [2, 2, 5],
    ] as const) {
      ms.setHeadPose(t, a, r);
      const p = ms.headPose;
      expect(Math.hypot(p.tilt, p.angulate)).toBeLessThanOrEqual(S.maxArticulation + 1e-9);
      staplerJawDir(p.tilt, p.angulate, p.roll, v);
      expect(jointDir(w).distanceTo(v)).toBeLessThan(1e-6);
      expect(w.set(0, 0, 1).applyQuaternion(proxy.quaternion).distanceTo(v)).toBeLessThan(1e-6);
    }
    ms.setHeadPose(0, 0, 0);
  });

  it('knob follows the firing progress; anvil hinge opens with setJaw; cartridge colour per sub-option', () => {
    const knob = ms.tools.stapler.getObjectByName('stapler_knob') as Object3D;
    const y0 = knob.position.y;
    ms.setKnob(0.5);
    const y1 = knob.position.y;
    ms.setKnob(1);
    expect(y1).toBeLessThan(y0); // toward the tip (glTF −Y)
    expect(knob.position.y).toBeLessThan(y1);
    expect(y0 - y1).toBeCloseTo(y1 - knob.position.y, 9);
    ms.setKnob(0);
    expect(knob.position.y).toBeCloseTo(y0, 12);
    const anvil = ms.tools.stapler.getObjectByName('stapler_anvil') as Object3D;
    ms.show('stapler', 0);
    ms.setJaw(1);
    expect(Math.abs(anvil.rotation.x)).toBeCloseTo(S.open, 5);
    ms.setJaw(0);
    expect(anvil.rotation.x).toBeCloseTo(0, 9);
    const cart = (ms.tools.stapler.getObjectByName('stapler_cartridge') as Mesh)
      .material as MeshStandardMaterial;
    for (const i of [0, 3]) {
      ms.show('stapler', i);
      expect(cart.color.getHex()).toBe(new Color(instrumentLook.cartridge[i] as string).getHex());
    }
    ms.show(null);
  });
});
