// T985 (HILUM_SLICE_B §B1, Q24): v10 ports from node extras, pickOnly / centreline roles at load, cover picking.
import {
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PerspectiveCamera,
  Scene,
} from 'three';
import { describe, expect, test } from 'vitest';
import { PORTS, nodesWithRole } from '../../src/content/anatomy';
import { labelFor } from '../../src/content/labels';
import { applyNodeRoles } from '../../src/scene/loader';
import { nodeRolesConfig } from '../../src/scene/nodeRoles.config';
import { buildPickBVH } from '../../src/scene/picking';
import { readPorts, remapLegacyPortRefs } from '../../src/sim/ports';

// v10 node extras as exported (Blender Z-up), incl. the extra fields the loader reads.
const EXTRAS: Record<string, Record<string, unknown>> = {
  port_anterior_5ICS: {
    skin_point: [-0.0949999988079071, -0.0991901308298111, 0.09691594541072845],
    pleura_point: [-0.0949999988079071, -0.08561772108078003, 0.08334353566169739],
    axis_into_chest: [0, 0.7071067811865475, -0.7071067811865475],
    inner_diameter_mm: 13,
    role: 'scope',
    ui_label: 'Anterior port (glb)',
  },
  port_inferior_8ICS: {
    skin_point: [-0.16300000250339508, -0.03321276605129242, 0.1380085051059723],
    pleura_point: [-0.16300000250339508, -0.013610110618174076, 0.08415064960718155],
    axis_into_chest: [0, 0.3420201302322941, -0.9396926255515069],
    inner_diameter_mm: 13,
    role: 'grasper',
    ui_label: 'Inferior port (glb)',
  },
  port_anterosuperior_3ICS: {
    skin_point: [-0.0291, -0.1059, 0.072],
    pleura_point: [-0.0305, -0.0878, 0.0613],
    // Deliberately unnormalised (×2): readPorts must normalise.
    axis_into_chest: [-0.13287314, 1.7178599, -1.01553044],
    inner_diameter_mm: 13,
    role: 'peanut',
    ui_label: 'Anterior-superior port (glb)',
  },
};

// Handover §2 table (Blender), converted to glTF (x, z, −y); ±0.1 mm (table is rounded).
const HANDOVER: Record<string, { skin: number[]; pleura: number[] }> = {
  port_anterior_5ICS: { skin: [-0.095, -0.0992, 0.0969], pleura: [-0.095, -0.0856, 0.0833] },
  port_inferior_8ICS: { skin: [-0.163, -0.0332, 0.138], pleura: [-0.163, -0.0136, 0.0842] },
  port_anterosuperior_3ICS: { skin: [-0.0291, -0.1059, 0.072], pleura: [-0.0305, -0.0878, 0.0613] },
};
const toGltf = ([x = 0, y = 0, z = 0]: number[]): number[] => [x, z, -y];

function portRoot(): Object3D {
  const root = new Object3D();
  for (const [name, ud] of Object.entries(EXTRAS)) {
    const o = new Mesh(new BoxGeometry(0.01, 0.01, 0.01));
    o.name = name;
    o.userData = { ...ud };
    root.add(o);
  }
  return root;
}

describe('readPorts (v10 extras)', () => {
  const ports = readPorts(portRoot());

  test('3 ports in manifest order, manifest label/role win, bore from inner_diameter_mm', () => {
    expect(ports.map((p) => p.id)).toEqual(Object.keys(PORTS));
    for (const p of ports) {
      expect(p.label).toBe(PORTS[p.id]?.label);
      expect(p.role).toBe(PORTS[p.id]?.role);
      expect(p.innerDiameterM).toBeCloseTo(0.013, 6);
    }
  });

  test('points match handover §2 after Blender → glTF; axis unit, along pleura − skin', () => {
    for (const p of ports) {
      const want = HANDOVER[p.id];
      expect(want).toBeDefined();
      if (!want) continue;
      const skin = toGltf(want.skin);
      const pleura = toGltf(want.pleura);
      p.skin.toArray().forEach((v, i) => expect(Math.abs(v - (skin[i] ?? NaN))).toBeLessThan(1e-4));
      p.pleura.toArray().forEach((v, i) => expect(Math.abs(v - (pleura[i] ?? NaN))).toBeLessThan(1e-4));
      expect(p.axis.length()).toBeCloseTo(1, 6);
      expect(p.pleura.clone().sub(p.skin).normalize().dot(p.axis)).toBeGreaterThan(0.99);
    }
  });

  test('unknown port falls back to the extras ui_label / role', () => {
    const root = new Object3D();
    const o = new Object3D();
    o.name = 'port_extra_9ICS';
    o.userData = { ...EXTRAS.port_inferior_8ICS };
    root.add(o);
    const [p] = readPorts(root);
    expect(p?.label).toBe('Inferior port (glb)');
    expect(p?.role).toBe('grasper');
  });
});

describe('legacy port refs', () => {
  test('camera `port` extras naming a superseded id move to the port whose `replaces` names it', () => {
    const root = portRoot();
    const inf = root.getObjectByName('port_inferior_8ICS');
    if (inf) inf.userData.replaces = 'port_old_a';
    const cam = Object.assign(new Object3D(), { name: 'cam_1' });
    cam.userData = { port: 'port_old_a' };
    const other = Object.assign(new Object3D(), { name: 'cam_2' });
    other.userData = { port: 'port_anterior_5ICS' };
    root.add(cam, other);
    expect(remapLegacyPortRefs(root)).toEqual({ port_old_a: 'port_inferior_8ICS' });
    expect(cam.userData.port).toBe('port_inferior_8ICS');
    expect(other.userData.port).toBe('port_anterior_5ICS');
  });
});

describe('node roles at load', () => {
  test('pickOnly + centreline nodes go to the never-drawn layer; centrelines hidden; others untouched', () => {
    const root = new Object3D();
    const mat = new MeshBasicMaterial();
    const pick = nodesWithRole('pickOnly');
    const lines = nodesWithRole('centreline');
    for (const n of pick) root.add(Object.assign(new Mesh(new BoxGeometry(), mat), { name: n }));
    for (const n of lines) root.add(Object.assign(new LineSegments(new BufferGeometry()), { name: n }));
    const drawn = Object.assign(new Mesh(new BoxGeometry(), mat), { name: 'mediastinal_surface' });
    root.add(drawn);
    const found = applyNodeRoles(root);
    expect(found.pickOnly).toEqual(pick);
    expect(found.centreline).toEqual(lines);
    const cam = new PerspectiveCamera();
    for (const n of [...pick, ...lines]) {
      const o = root.getObjectByName(n);
      expect(o?.layers.test(cam.layers)).toBe(false);
      expect(o?.layers.isEnabled(nodeRolesConfig.hiddenLayer)).toBe(true);
      expect(o?.visible).toBe(!lines.includes(n));
    }
    expect(drawn.layers.test(cam.layers)).toBe(true);
    expect(pick).toContain('phrenic_nerve_right');
  });
});

describe('cover picking (Q24)', () => {
  /** Cover plane at z = 0 (2 × 2 m); a pickOnly box whose front face sits `gap` m behind it around x = 0. */
  function coverScene(gap: number, name = 'phrenic_nerve_right', pericardium = false) {
    const scene = new Scene();
    const mat = new MeshBasicMaterial();
    const g = new BufferGeometry();
    g.setAttribute(
      'position',
      new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0], 3),
    );
    const cover = Object.assign(new Mesh(g, mat), { name: nodeRolesConfig.cover });
    const nerve = Object.assign(new Mesh(new BoxGeometry(0.02, 0.02, 0.02), mat), {
      name,
    });
    nerve.position.set(0, 0, -gap - 0.01);
    scene.add(cover, nerve);
    if (pericardium) {
      // T985b: the pericardium sheet ~0.5 mm under the whole cover (as in the v10 model).
      const sac = Object.assign(new Mesh(g, mat), { name: 'pericardium' });
      sac.position.z = -0.0005;
      scene.add(sac);
    }
    applyNodeRoles(scene);
    scene.updateMatrixWorld();
    const cam = new PerspectiveCamera(50, 1, 0.01, 100);
    cam.position.set(0, 0, 1);
    cam.updateMatrixWorld();
    return { scene, cam, cover };
  }

  test('a cover hit within a few mm of a pickOnly structure names it (pick, hover, nearest)', () => {
    const { scene, cam } = coverScene(nodeRolesConfig.coverMaxDistM / 2);
    const picker = buildPickBVH(scene);
    expect(picker.pick(0, 0, cam)?.nodeName).toBe('phrenic_nerve_right');
    expect(picker.hover(0, 0, cam, 0)).toBe('phrenic_nerve_right');
    const n = picker.nearest(cam.position.clone().setZ(0.0001), 0.01);
    expect(n?.nodeName).toBe('phrenic_nerve_right');
    const down = cam.position.clone().set(0, 0, -1);
    expect(picker.ray(cam.position, down, 0, 2)?.nodeName).toBe('phrenic_nerve_right'); // T985b: framing rays too
  });

  test('further away the cover keeps the hit and labels as pericardial fat', () => {
    const { scene, cam } = coverScene(nodeRolesConfig.coverMaxDistM * 3);
    const picker = buildPickBVH(scene);
    const hit = picker.pick(0, 0, cam);
    expect(hit?.nodeName).toBe(nodeRolesConfig.cover);
    expect(labelFor(hit?.nodeName ?? '').name).toBe('Pericardial fat');
  });

  test('T985b: the pericardium under the cover never takes the hit; SVC within reach does', () => {
    const near = coverScene(nodeRolesConfig.coverMaxDistM / 2, 'superior_vena_cava', true);
    expect(buildPickBVH(near.scene).pick(0, 0, near.cam)?.nodeName).toBe('superior_vena_cava');
    const far = coverScene(nodeRolesConfig.coverMaxDistM * 3, 'superior_vena_cava', true);
    const picker = buildPickBVH(far.scene);
    const hit = picker.pick(0, 0, far.cam);
    expect(hit?.nodeName).toBe(nodeRolesConfig.cover);
    expect(labelFor(hit?.nodeName ?? '').name).toBe('Pericardial fat');
    far.cover.visible = false; // where the cover is absent the pericardium itself is named
    expect(picker.pick(0, 0, far.cam)?.nodeName).toBe('pericardium');
  });
});
