// T991 (HILUM_SLICE_B §B2): lobes, PV tree, PA tree + middle lobe arteries draw their shipped set triplanar-projected
// in REST-POSE object space (a load-time variant per tier pack), so the texture never swims under shape keys / physics.
import {
  BoxGeometry,
  BufferAttribute,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  ShaderLib,
  Texture,
  Vector3,
} from 'three';
import type { MeshPhysicalMaterial } from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { TEXTURE_SETS } from '../../src/content/anatomy';
import { applyMaterials, setPalette } from '../../src/scene/materials';
import { MESH_LOOK, REALISTIC, TISSUES } from '../../src/scene/materials.config';
import type { TissueParams } from '../../src/scene/materials.config';
import { getTextureSet, loadTexturePack } from '../../src/scene/texturePacks';
import { tissueTex } from '../../src/scene/tissueTextures.config';
import type { QualityName } from '../../src/core/quality';

function fakeLoader(): GLTFLoader {
  const mats = Object.entries(TEXTURE_SETS).map(([set, spec]) => {
    const m = new MeshStandardMaterial();
    m.name = set;
    m.userData = { set, px: 1024, packedB: spec.packedB ?? 'none' };
    if (spec.maps.includes('basecolor')) m.map = new Texture();
    if (spec.maps.includes('normal')) m.normalMap = new Texture();
    if (spec.maps.includes('orm')) m.aoMap = m.roughnessMap = new Texture();
    return m;
  });
  return {
    parseAsync: () => Promise.resolve({ parser: { getDependencies: () => Promise.resolve(mats) } }),
  } as unknown as GLTFLoader;
}

const TRI = [
  'lung_upper_lobe_right',
  'lung_middle_lobe_right',
  'lung_lower_lobe_right',
  'pulmonary_vein_tree',
  'pulmonary_artery_tree',
  'middle_lobe_artery',
  'middle_lobe_artery_A4',
  'middle_lobe_artery_A5',
];
const SET: Readonly<Record<string, string>> = {
  lobePleura: 'lung_pleura',
  veinTree: 'vein_wall',
  arteryTree: 'artery_wall',
};

/** A lobe-like mesh: one relative morph (collapse_RML) that moves every vertex. */
function lobe(name: string): Mesh {
  const g = new BoxGeometry(0.1, 0.1, 0.1, 2, 2, 2);
  const n = g.getAttribute('position').count;
  const d = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) d.set([0.03, -0.02 * (i % 3), 0.01], i * 3);
  g.morphAttributes.position = [new Float32BufferAttribute(d, 3)];
  g.morphTargetsRelative = true;
  const m = new Mesh(g, new MeshStandardMaterial());
  m.name = name;
  m.updateMorphTargets();
  m.morphTargetDictionary = { collapse_RML: 0 };
  return m;
}

async function scene(tier: QualityName): Promise<Map<string, Mesh>> {
  await loadTexturePack(tier, { loader: fakeLoader(), data: new ArrayBuffer(0), maxAnisotropy: 4 });
  const root = new Group();
  const out = new Map<string, Mesh>();
  for (const name of [...TRI, 'bronchial_tree', 'middle_lobe_vein']) {
    const m =
      name === 'lung_middle_lobe_right'
        ? lobe(name)
        : new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    m.name = name;
    root.add(m);
    out.set(name, m);
  }
  applyMaterials(root);
  return out;
}

const compile = (m: Mesh): { uniforms: Record<string, { value: unknown }>; vs: string; fs: string } => {
  const shader = {
    uniforms: {} as Record<string, { value: unknown }>,
    vertexShader: ShaderLib.physical.vertexShader,
    fragmentShader: ShaderLib.physical.fragmentShader,
  };
  (m.material as MeshPhysicalMaterial).onBeforeCompile(shader as never, null as never);
  return { uniforms: shader.uniforms, vs: shader.vertexShader, fs: shader.fragmentShader };
};

describe('T991 triplanar pack looks (rest pose)', () => {
  it('lobes + trees: triplanar variant per tier pack, own samplers, no UV slots, no procedural detail', async () => {
    for (const [tier, planes] of [
      ['low', tissueTex.packTriplanar.planesByPack['1k']],
      ['medium', tissueTex.packTriplanar.planesByPack['2k']],
    ] as const) {
      const meshes = await scene(tier);
      for (const name of TRI) {
        const mesh = meshes.get(name);
        if (!mesh) throw new Error(name);
        const cls = MESH_LOOK[name];
        if (!cls) throw new Error(`${name} has no drawn look`);
        const set = getTextureSet(SET[cls] ?? '');
        const mat = mesh.material as MeshPhysicalMaterial;
        expect(mat.defines?.['TISSUE_TRIPLANAR'], `${name} ${tier}`).toBe(planes);
        expect(mat.map ?? mat.normalMap ?? mat.roughnessMap ?? mat.aoMap).toBeNull();
        const { uniforms: u } = compile(mesh);
        // Per-class uniforms are built once per app load (the first pack here); later loads in this file reuse them.
        if (tier === 'low') {
          expect(u['uTriMap']?.value, name).toBe(set?.map);
          expect(u['uTriNormal']?.value).toBe(set?.normalMap);
          expect(u['uTriOrm']?.value).toBe(set?.orm);
        }
        expect((u['uTissueTri']?.value as { x: number }).x).toBeCloseTo(
          1 / ((TISSUES[cls] as TissueParams).pack?.tileM ?? 1),
          6,
        );
        expect((u['uTissueDetailA']?.value as { y: number }).y).toBe(0); // procedural families gone
      }
      // Bronchus keeps its procedural look; the UV-mapped middle lobe vein keeps its strip UVs (T989).
      const br = meshes.get('bronchial_tree')?.material as MeshPhysicalMaterial;
      expect(br.defines?.['TISSUE_TRIPLANAR']).toBeUndefined();
      const mlv = meshes.get('middle_lobe_vein')?.material as MeshPhysicalMaterial;
      expect(mlv.defines?.['TISSUE_TRIPLANAR']).toBeUndefined();
      expect(mlv.map).toBe(getTextureSet('vein_wall')?.map);
      expect(TISSUES.lobePleura.pack.tileM).toBeCloseTo(0.06, 6); // ≈ 60 mm per tile (§B2)
      expect(TISSUES.veinTree.blood).toBeGreaterThan(0); // blood staining kept on the vessel trees
    }
  });

  it('texture coordinates come from the PRE-morph rest position (no swim between poses)', async () => {
    const meshes = await scene('medium');
    const mesh = meshes.get('lung_middle_lobe_right');
    if (!mesh) throw new Error('lobe');
    const { vs, fs } = compile(mesh);
    // Vertex: the rest varying is set from `position` at the top of main(), before three applies morphs / skinning /
    // the grasp, push, pulse and vein-chain offsets (all on `transformed`).
    const rest = vs.indexOf('vTissueRestPos = position * uRestScale');
    expect(rest).toBeGreaterThan(0);
    for (const later of ['#include <begin_vertex>', '#include <morphtarget_vertex>', 'transformed +='])
      expect(vs.indexOf(later), later).toBeGreaterThan(rest);
    // Fragment: every triplanar fetch uses triP = rest position × tiles per metre (never the world / view position).
    expect(fs).toContain('vec3 triP = vTissueRestPos * uTissueTri.x;');
    expect(fs).toContain('tissueTri( uTriMap, triP, triW, triDx, triDy )');
    expect(fs).toContain('tissueTriNormalMap( uTriNormal, triN, triP, triW, triDx, triDy, uTissueTri.y )');
    expect(fs).toContain('vec3 triN = normalize( vTissueRestN );');
    // T991b: the anti-repeat layer and the wet micro-normal are rest-space too.
    expect(fs).toContain('vec3 tri2P = TRI_ROT2 * triP / TRI_SCALE2 + TRI_OFFSET2;');
    expect(fs).toContain('vec3 triMp = vTissueRestPos *');
    expect(fs).not.toMatch(/tri\w*P = vTissueWorld/);
    // CPU mirror: a surface point's projected coordinates in two retract poses (morph 0 vs 1) are identical, while its
    // world position moves; the per-plane coords are what the shader samples (X → zy, Y → xz, Z → xy).
    const pos = mesh.geometry.getAttribute('position') as BufferAttribute;
    const delta = mesh.geometry.morphAttributes.position?.[0] as BufferAttribute;
    const tiles = 1 / TISSUES.lobePleura.pack.tileM;
    const coords = (i: number): number[] => {
      const p = new Vector3().fromBufferAttribute(pos, i).multiplyScalar(tiles); // shader: position × uRestScale
      return [p.z, p.y, p.x, p.z, p.x, p.y];
    };
    const world = (i: number, k: number): Vector3 =>
      new Vector3()
        .fromBufferAttribute(pos, i)
        .addScaledVector(new Vector3().fromBufferAttribute(delta, i), k);
    for (let i = 0; i < pos.count; i++) {
      expect(world(i, 1).distanceTo(world(i, 0))).toBeGreaterThan(0.01);
      const a = coords(i);
      mesh.morphTargetInfluences?.splice(0, 1, 1);
      expect(coords(i)).toEqual(a);
      mesh.morphTargetInfluences?.splice(0, 1, 0);
    }
  });

  it('lobule-line tint follows the lobe inflation (uniform write before draw, no recompile); palettes tint only', async () => {
    const meshes = await scene('medium');
    const mesh = meshes.get('lung_middle_lobe_right');
    if (!mesh?.morphTargetInfluences) throw new Error('lobe');
    const { uniforms: u } = compile(mesh);
    const mat = mesh.material as MeshPhysicalMaterial;
    const version = mat.version;
    const inflate = u['uInflate'] as { value: number };
    const draw = (): void =>
      mesh.onBeforeRender(null as never, null as never, null as never, null as never, mat, null as never);
    mesh.morphTargetInfluences[0] = 1;
    draw();
    expect(inflate.value).toBe(0);
    mesh.morphTargetInfluences[0] = 0.25;
    draw();
    expect(inflate.value).toBeCloseTo(0.75, 9);
    expect((u['uTissuePack']?.value as { x: number }).x).toBe(3); // lobules mode
    setPalette('teaching');
    expect(mat.color.getHexString()).toBe(TISSUES.lobePleura.color.slice(1));
    setPalette('realistic');
    expect(`#${mat.color.getHexString()}`).toBe(REALISTIC.lobePleura?.color);
    expect(mat.version).toBe(version);
  });
});
