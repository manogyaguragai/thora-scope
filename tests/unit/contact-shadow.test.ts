import { Group, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  contactShadowUniforms as U,
  setContactShadowEnabled,
  writeContactCapsules,
} from '../../src/scene/contactShadow';
import { contactShadowConfig as C } from '../../src/scene/contactShadow.config';

const tool = (x: number, visible = true): Group => {
  const g = new Group();
  g.position.set(x, 0, 0); // tip; +Z toward the tip → capsules run back along −Z
  g.visible = visible;
  return g;
};

describe('T940 contact shadow capsule writer', () => {
  it('packs shaft + tip per visible tool, skips hidden ones, pads with radius 0', () => {
    const root = new Group();
    const a = tool(0.1);
    const hidden = tool(0.2, false);
    const b = tool(0.3);
    root.add(a, hidden, b);
    const n = writeContactCapsules(
      [
        { obj: a, tool: 'grasper' },
        { obj: hidden, tool: 'peanut' },
        { obj: b, tool: 'stapler' },
      ],
      null,
    );
    expect(n).toBe(4);
    expect(U.uCapCount.value).toBe(4);
    const A = U.uCapA.value;
    const B = U.uCapB.value;
    // slot 0: grasper tip capsule, slot 1: its shaft
    expect(A[0]?.w).toBeCloseTo(C.shape.tipR);
    expect(A[0]?.x).toBeCloseTo(0.1);
    expect(B[0]?.z).toBeCloseTo(-C.shape.tipLen);
    expect(A[1]?.w).toBeCloseTo(C.shape.shaftR);
    expect(B[1]?.z).toBeCloseTo(-C.shape.shaftLen);
    // slots 2, 3: stapler (per-tool radii), not the hidden peanut
    expect(A[2]?.x).toBeCloseTo(0.3);
    expect(A[2]?.w).toBeCloseTo(C.byTool.stapler?.tipR ?? -1);
    for (let i = n; i < C.capacity; i++) expect(A[i]?.w).toBe(0);
  });

  it('a hidden ancestor hides the tool; capacity caps the slots', () => {
    const root = new Group();
    const tools = Array.from({ length: C.capacity }, (_, i) => tool(i * 0.01));
    root.add(...tools);
    const src = tools.map((obj) => ({ obj, tool: 'grasper' }));
    expect(writeContactCapsules(src, null)).toBe(C.capacity - (C.capacity % 2));
    root.visible = false;
    expect(writeContactCapsules(src, null)).toBe(0);
    for (const v of U.uCapA.value) expect(v.w).toBe(0);
  });

  it('writes in place (no new uniform objects) and follows the light', () => {
    const arrA = U.uCapA.value;
    const arrB = U.uCapB.value;
    const firstA = arrA[0];
    const light = U.uCapLight.value;
    const cam = new PerspectiveCamera();
    cam.position.set(1, 2, 3);
    const g = tool(0);
    for (let k = 0; k < 3; k++) writeContactCapsules([{ obj: g, tool: 'grasper' }], cam);
    expect(U.uCapA.value).toBe(arrA);
    expect(U.uCapB.value).toBe(arrB);
    expect(arrA[0]).toBe(firstA);
    expect(U.uCapLight.value).toBe(light);
    const o = C.shadow.lightOffset;
    expect(light.distanceTo(new Vector3(1 + o[0], 2 + o[1], 3 + o[2]))).toBeLessThan(1e-6);
  });

  it('disabled: strengths 0 and no capsules (uniform writes only)', () => {
    const g = tool(0);
    setContactShadowEnabled(false);
    expect(U.uCapLook.value.x).toBe(0);
    expect(U.uCapLook.value.z).toBe(0);
    expect(writeContactCapsules([{ obj: g, tool: 'grasper' }], null)).toBe(0);
    setContactShadowEnabled(true);
    expect(U.uCapLook.value.x).toBe(C.ao.strength);
    expect(writeContactCapsules([{ obj: g, tool: 'grasper' }], null)).toBe(2);
  });
});
