// Shared by the modelled-instrument tests (T1006, T1007): public/models/instruments.opt.glb decoded with
// gltf-transform + meshopt, turned into a three scene the way GLTFLoader would: node names, TRS, extras → userData.
import { readFileSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import type { Node as GNode } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshStandardMaterial, Object3D, Texture } from 'three';

const GLB = 'public/models/instruments.opt.glb';
const ATTR: Record<string, string> = {
  POSITION: 'position',
  NORMAL: 'normal',
  TEXCOORD_0: 'uv',
  TANGENT: 'tangent',
};

type TArr = ConstructorParameters<typeof BufferAttribute>[0];

export async function loadScene(): Promise<Group> {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.readBinary(new Uint8Array(readFileSync(GLB)));
  const mats = new Map<string, MeshStandardMaterial>();
  const mat = (name: string, textured: boolean): MeshStandardMaterial => {
    let m = mats.get(name);
    if (!m) mats.set(name, (m = new MeshStandardMaterial({ name, map: textured ? new Texture() : null })));
    return m;
  };
  const toThree = (n: GNode): Object3D => {
    const gm = n.getMesh();
    let o: Object3D;
    if (gm) {
      const p = gm.listPrimitives()[0];
      if (!p) throw new Error('no primitive');
      const g = new BufferGeometry();
      for (const s of p.listSemantics()) {
        const a = p.getAttribute(s);
        const key = ATTR[s];
        const arr = a?.getArray() as TArr | null | undefined;
        if (a && key && arr)
          g.setAttribute(key, new BufferAttribute(arr, a.getElementSize(), a.getNormalized()));
      }
      const idx = p.getIndices()?.getArray() as TArr | null | undefined;
      if (idx) g.setIndex(new BufferAttribute(idx, 1));
      const gmat = p.getMaterial();
      o = new Mesh(g, mat(gmat?.getName() ?? '', !!gmat?.getBaseColorTexture()));
    } else o = new Object3D();
    o.name = n.getName();
    o.position.fromArray(n.getTranslation());
    o.quaternion.fromArray(n.getRotation());
    o.scale.fromArray(n.getScale());
    o.userData = { ...n.getExtras() };
    for (const c of n.listChildren()) o.add(toThree(c));
    return o;
  };
  const scene = new Group();
  for (const n of doc.getRoot().getDefaultScene()?.listChildren() ?? []) scene.add(toThree(n));
  return scene;
}
