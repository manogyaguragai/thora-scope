// T1007 (HILUM_SLICE_B §B6): the hand's grasper (both sub-options, Q21) and peanut are the modelled rigs, on the
// procedural set's materials (same programs, peanut stain on peanut_gauze), built once; no texture wordmark sleeve.
import { beforeAll, describe, expect, it } from 'vitest';
import { Box3, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import type { BufferGeometry, Material, Object3D } from 'three';
import { loadScene } from './helpers/instrumentsGlb';
import { TOOL_IDS, buildInstruments } from '../../src/scene/instruments';
import type { InstrumentSet } from '../../src/scene/instruments';

function census(root: Object3D): { objects: number; geos: Set<BufferGeometry>; mats: Set<Material> } {
  const geos = new Set<BufferGeometry>();
  const mats = new Set<Material>();
  let objects = 0;
  root.traverse((o) => {
    objects++;
    if ((o as Mesh).isMesh) {
      geos.add((o as Mesh).geometry);
      mats.add((o as Mesh).material as Material);
    }
  });
  return { objects, geos, mats };
}
const part = (set: InstrumentSet, tool: 'grasper' | 'peanut', name: string): Mesh => {
  const o = set.tools[tool].getObjectByName(name);
  if (!(o instanceof Mesh)) throw new Error(`missing ${name}`);
  return o;
};

describe('modelled grasper + peanut in the instrument set (T1007)', () => {
  let set: InstrumentSet;
  let before: ReturnType<typeof census>;
  beforeAll(async () => {
    set = buildInstruments(await loadScene());
    before = census(set.root);
  });

  it('grasper, peanut and stapler are the modelled rigs; the others stay procedural', () => {
    expect(part(set, 'grasper', 'grasper_jaw_upper')).toBeTruthy();
    expect(part(set, 'peanut', 'peanut_gauze')).toBeTruthy();
    expect(set.tools.grasper.name).toBe('instrument_grasper');
    expect(set.tools.stapler.getObjectByName('stapler_cartridge')).toBeTruthy(); // T1008: modelled too
    expect(set.tools.clamp.getObjectByName('stapler_cartridge')).toBeUndefined();
    for (const id of TOOL_IDS) expect(set.tools[id].visible, id).toBe(false);
  });

  it('shares the procedural materials / one opaque program key; stain uniform reaches peanut_gauze', () => {
    const keys = new Set<string>();
    for (const m of before.mats) {
      const s = m as MeshStandardMaterial;
      keys.add(`${s.transparent}|${s.roughnessMap !== null}|${s.map !== null}|${s.normalMap !== null}`);
    }
    expect(keys.size).toBeLessThanOrEqual(2);
    const gauze = part(set, 'peanut', 'peanut_gauze').material as Material;
    expect(gauze.name).toBe('instrument:peanut');
    expect(set.materials.shaft).toBe(part(set, 'grasper', 'grasper_shaft').material);
    set.setPeanutStain(0.3); // T1016b: below the stain cap (0.45)
    expect(set.peanutStain).toBeCloseTo(0.3);
    set.setPeanutStain(0);
  });

  it('tip at the origin, shaft on −Z (procedural convention)', () => {
    for (const id of ['grasper', 'peanut'] as const) {
      const g = set.tools[id];
      g.updateMatrixWorld(true);
      const bb = new Box3().setFromObject(part(set, id, `${id}_shaft`));
      expect(bb.max.z, id).toBeLessThan(0);
      expect(bb.min.z, id).toBeLessThan(-0.3);
      const all = new Box3().setFromObject(g);
      expect(all.max.z, id).toBeLessThan(0.002); // nothing far past the tip
      expect(all.getCenter(new Vector3()).x, id).toBeCloseTo(0, 3);
    }
  });

  it('setJaw opens the hinges; both grasper sub-options show the same modelled parts', () => {
    const upper = part(set, 'grasper', 'grasper_jaw_upper');
    set.show('grasper', 0);
    set.setJaw(0);
    expect(upper.rotation.x).toBeCloseTo(0, 9);
    set.setJaw(1);
    expect(Math.abs(upper.rotation.x)).toBeCloseTo((35 * Math.PI) / 180, 5);
    expect(upper.matrixAutoUpdate).toBe(true);
    set.show('grasper', 1);
    expect(upper.visible && set.tools.grasper.visible).toBe(true);
    set.show('peanut');
    expect(part(set, 'peanut', 'peanut_jaw_upper').rotation.x).toBeCloseTo(0, 9); // locked on its swab
    set.show(null);
  });

  it('build once: no geometry / material created by show, jaw, stain or soil', () => {
    for (let k = 0; k < 3; k++)
      for (const id of TOOL_IDS) {
        set.show(id, k % 2);
        set.setJaw(k / 2);
        set.stainPeanut(500);
        set.setSoil('gauze', k / 3);
      }
    set.show(null);
    const after = census(set.root);
    expect(after.objects).toBe(before.objects);
    expect(after.geos).toEqual(before.geos);
    expect(after.mats).toEqual(before.mats);
  });

  it('no texture wordmark sleeve on grasper, peanut or stapler (the modelled mark is geometry)', () => {
    for (const id of ['grasper', 'peanut', 'stapler'] as const)
      set.tools[id].traverse((o) => {
        if ((o as Mesh).isMesh)
          expect(((o as Mesh).material as Material).name.startsWith('instrument:mark-'), id).toBe(false);
      });
    expect(part(set, 'grasper', 'grasper_wordmark').visible).toBe(true);
    let sleeves = 0;
    set.tools.clip.traverse((o) => {
      if ((o as Mesh).isMesh && ((o as Mesh).material as Material).name.startsWith('instrument:mark-'))
        sleeves++;
    });
    expect(sleeves).toBeGreaterThan(0); // other tools keep theirs
  });
});
