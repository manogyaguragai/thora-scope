// T982 (HILUM_SLICE_B §B1–B2): the v10 manifest names every glb node with a role, ports from v10, texture packs.
import { describe, expect, test } from 'vitest';
import raw from '../../src/content/anatomy.json' with { type: 'json' };
import {
  ANATOMY,
  NODES,
  PORTS,
  TEXTURE_SETS,
  nodeRole,
  nodesWithRole,
  texturePackPx,
} from '../../src/content/anatomy';

/** Every node of assets_src/RML_v10.glb (36 meshes + cam_anterior_hilum; HANDOVER_v10 §11). */
const V10_NODES = [
  'azygos_vein',
  'bronchial_tree',
  'cam_anterior_hilum',
  'fissure_connective_tissue',
  'hilar_connective_tissue',
  'hilar_fill_tissue',
  'LN_4R',
  'LN_7',
  'LN_10R',
  'LN_11R',
  'LN_12R',
  'lung_lower_lobe_right',
  'lung_middle_lobe_right',
  'lung_upper_lobe_right',
  'mediastinal_fat',
  'mediastinal_pleura_hilum',
  'mediastinal_surface',
  'middle_lobe_artery',
  'middle_lobe_artery_A4',
  'middle_lobe_artery_A5',
  'middle_lobe_bronchus',
  'middle_lobe_bronchus_B4',
  'middle_lobe_bronchus_B5',
  'middle_lobe_vein',
  'middle_lobe_vein_centreline',
  'middle_lobe_vein_V4',
  'middle_lobe_vein_V4_centreline',
  'middle_lobe_vein_V5',
  'middle_lobe_vein_V5_centreline',
  'pericardium',
  'phrenic_nerve_right',
  'port_anterior_5ICS',
  'port_anterosuperior_3ICS',
  'port_inferior_8ICS',
  'pulmonary_artery_tree',
  'pulmonary_vein_tree',
  'superior_vena_cava',
] as const;

const OLD_PORT_IDS = ['port_utility_5ICS', 'port_camera_8ICS', 'port_retraction_8ICS'];

describe('anatomy manifest v10 (T982)', () => {
  test('points at v10 + the base snapshot', () => {
    expect(ANATOMY.version).toBe('v10');
    expect(ANATOMY.source).toBe('assets_src/RML_v10.glb');
    expect(ANATOMY.base).toBe('assets_base/thorax_context.glb');
  });

  test('every v10 node has a role, and the manifest lists no other node', () => {
    expect(V10_NODES).toHaveLength(37);
    for (const n of V10_NODES) expect(nodeRole(n), n).toBeDefined();
    expect(Object.keys(NODES).sort()).toEqual([...V10_NODES].sort());
  });

  test('roles per HILUM_SLICE_B §B1 (+ Q15)', () => {
    expect(nodesWithRole('pickOnly').sort()).toEqual(
      ['mediastinal_fat', 'pericardium', 'phrenic_nerve_right', 'superior_vena_cava'].sort(),
    );
    expect(nodesWithRole('dissectLayer1')).toEqual(['mediastinal_pleura_hilum']);
    expect(nodesWithRole('dissectLayer2')).toEqual(['hilar_fill_tissue']);
    expect(nodesWithRole('dissectLayer3')).toEqual(['hilar_connective_tissue']);
    expect(nodesWithRole('camera')).toEqual(ANATOMY.referenceCameras);
    expect(nodesWithRole('centreline')).toHaveLength(3);
    expect(NODES.mediastinal_surface).toMatchObject({ role: 'drawn', morphs: ['svc_fill'] });
    expect(NODES.fissure_connective_tissue).toMatchObject({ role: 'drawn', look: 'connective' });
    // Every structure's shipped centreline is a centreline node.
    for (const s of Object.values(ANATOMY.structures))
      if (s.centreline?.object) expect(nodeRole(s.centreline.object)).toBe('centreline');
  });

  test('ports: ids are the v10 port nodes, label + role only; no old port id anywhere', () => {
    expect(Object.keys(PORTS).sort()).toEqual(nodesWithRole('port').sort());
    for (const [id, p] of Object.entries(PORTS)) {
      expect(Object.keys(p).sort(), id).toEqual(['label', 'role']);
      expect(p.label.length).toBeGreaterThan(0);
    }
    const text = JSON.stringify(raw);
    for (const old of OLD_PORT_IDS) expect(text).not.toContain(old);
    expect(text).not.toContain('textureTransfer');
  });

  test('texture packs: seven sets, maps, packed B, tier sizes capped by the master', () => {
    expect(Object.keys(TEXTURE_SETS).sort()).toEqual(
      [
        'artery_wall',
        'hilar_fill_tissue',
        'inst_brushed',
        'lung_pleura',
        'mediastinal_surface',
        'stapler_deck',
        'vein_wall',
      ].sort(),
    );
    expect(TEXTURE_SETS.stapler_deck?.maps).toEqual(['basecolor']);
    expect(TEXTURE_SETS.mediastinal_surface?.packedB).toBe('fatThickness');
    expect(TEXTURE_SETS.hilar_fill_tissue?.packedB).toBe('height');
    expect(TEXTURE_SETS.lung_pleura?.packedB).toBe('lobuleSpeckle');
    for (const s of Object.values(TEXTURE_SETS)) if (s.maps.includes('orm')) expect(s.packedB).toBeDefined();
    expect(texturePackPx('low', 'mediastinal_surface')).toBe(1024);
    expect(texturePackPx('medium', 'mediastinal_surface')).toBe(2048);
    expect(texturePackPx('ultra', 'mediastinal_surface')).toBe(2048);
    expect(texturePackPx('high', 'vein_wall')).toBe(1024);
    expect(texturePackPx('ultra', 'inst_brushed')).toBe(512);
    expect(() => texturePackPx('low', 'nope')).toThrow();
  });
});
