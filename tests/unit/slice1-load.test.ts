// T1100: slice-1 data typing / counts, hide-list config sanity, flag parsing.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isSlice1, sliceParam } from '../../src/slice1/flag';
import { parseSimS1 } from '../../src/slice1/load';
import { SLICE1_MESHES, slice1Config } from '../../src/slice1/slice1.config';
import { TISSUES } from '../../src/scene/materials.config';

const raw: unknown = JSON.parse(readFileSync('public/slice1/sim_s1.json', 'utf8'));

describe('slice1 sim_s1.json', () => {
  const sim = parseSimS1(raw);

  it('is data v2 with the contract counts', () => {
    expect(sim.meta.version).toBe('s1-sim-v2');
    expect(sim.lobe_RML.nodes).toHaveLength(1088);
    expect(sim.lobe_RML.tets).toHaveLength(3514);
    expect(sim.lobe_RML.surface_edges).toHaveLength(2622);
    expect(sim.fissure_fusion.ties).toHaveLength(36);
    expect(Object.keys(sim.rods)).toHaveLength(9);
    expect(sim.lobe_RML.rod_coupling).toHaveLength(171);
    expect(typeof sim.pleura.note).toBe('string');
    expect(sim.pleura).not.toHaveProperty('nodes');
  });

  it('indices are in range; every tet is above 15° min dihedral', () => {
    const n = sim.lobe_RML.nodes.length;
    expect(sim.lobe_RML.tets.flat().every((i) => i >= 0 && i < n)).toBe(true);
    expect(sim.lobe_RML.surface_edges.flat().every((i) => i >= 0 && i < n)).toBe(true);
    expect(sim.lobe_RML.surface_edges.flat().every((i) => sim.lobe_RML.surface_node[i] === 1)).toBe(true);
    expect(Math.min(...sim.lobe_RML.tet_min_dihedral_deg)).toBeGreaterThan(15);
    for (const [node, rod, pt] of sim.lobe_RML.rod_coupling) {
      expect(node).toBeLessThan(n);
      expect(pt).toBeLessThan(sim.rods[rod].points.length);
    }
    for (const [node, anchor, d] of sim.fissure_fusion.ties) {
      expect(node).toBeLessThan(n);
      expect(sim.lobe_RML.surface_node[node], `tie node ${node}`).toBe(1); // every tie node is a surface node
      expect(anchor).toHaveLength(3);
      expect(d).toBeGreaterThanOrEqual(0);
    }
  });

  it('rod branches start at their parent point (join gap 0) and match rest_length_mm', () => {
    for (const [name, r] of Object.entries(sim.rods)) {
      let len = 0;
      for (let i = 0; i + 1 < r.points.length; i++)
        len += Math.hypot(...(r.points[i] ?? [0, 0, 0]).map((v, k) => v - (r.points[i + 1]?.[k] ?? 0)));
      expect(len * 1000, name).toBeCloseTo(r.rest_length_mm, 1);
      if (!r.parent) {
        expect(r.parent_point, name).toBeNull();
        continue;
      }
      const pp = sim.rods[r.parent].points[r.parent_point ?? -1] ?? [NaN, NaN, NaN];
      expect(Math.hypot(...pp.map((v, k) => v - (r.points[0]?.[k] ?? 0))), name).toBeLessThan(1e-6);
    }
  });

  it('retraction and camera_beat1 are well formed', () => {
    expect(Math.hypot(...sim.retraction.hinge_axis)).toBeCloseTo(1, 2);
    expect(sim.retraction.suggested_grasp_node).toBeLessThan(sim.lobe_RML.nodes.length);
    expect(sim.retraction.jaw_radius_m).toBeGreaterThan(0);
    expect(sim.camera_beat1.fov_deg).toBeGreaterThan(0);
  });

  it('hilum pivot matches the prompt point H', () => {
    expect(sim.meta.hilum_pivot).toEqual([...slice1Config.points.hilumPivot]);
  });

  it('rejects a wrong version or a wrong-shaped file', () => {
    expect(() => parseSimS1({})).toThrow(/meta.version/);
    const v1 = structuredClone(raw) as { meta: { version: string } };
    v1.meta.version = 's1-sim-v1';
    expect(() => parseSimS1(v1)).toThrow(/meta.version/);
    const noLobe = structuredClone(raw) as { lobe_RML?: unknown };
    delete noLobe.lobe_RML;
    expect(() => parseSimS1(noLobe)).toThrow(/lobe_RML/);
    const short = structuredClone(raw) as { rods: Record<string, unknown> };
    delete short.rods.A5;
    expect(() => parseSimS1(short)).toThrow(/rods/);
  });
});

describe('slice1 config', () => {
  const kept = (name: string): boolean =>
    slice1Config.keep.some((k) => (k.endsWith('_') ? name.startsWith(k) : name === k));

  it('hide list never names a KEEP node and is unique', () => {
    expect(slice1Config.hide.filter(kept)).toEqual([]);
    expect(new Set(slice1Config.hide).size).toBe(slice1Config.hide.length);
    expect(slice1Config.hide).toContain('phrenic_nerve_right');
    expect(slice1Config.hide).toContain('mediastinal_fat_ct');
  });

  it('every bo_* mesh has an existing tissue look; ten pulsed + two context', () => {
    for (const m of SLICE1_MESHES) expect(TISSUES).toHaveProperty(slice1Config.look[m]);
    expect(slice1Config.pulsed).toHaveLength(10);
    expect(slice1Config.contextOnly.every((m) => !slice1Config.pulsed.includes(m))).toBe(true);
  });

  it('beat-1 lens is within the 5 mm port tolerance', () => {
    expect(slice1Config.beat1.measuredPortDiffMm).toBeLessThanOrEqual(slice1Config.beat1.maxPortDiffMm);
  });
});

describe('slice1 flag', () => {
  it('parses ?slice=s1 only', () => {
    expect(isSlice1('?slice=s1')).toBe(true);
    expect(isSlice1('?debug&slice=S1')).toBe(true);
    expect(isSlice1('?slice=s2')).toBe(false);
    expect(isSlice1('?slice=')).toBe(false);
    expect(isSlice1('')).toBe(false);
    expect(sliceParam('?step=3')).toBeNull();
  });
});
