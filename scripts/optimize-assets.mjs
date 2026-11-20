// Stage B (T983, docs/HILUM_SLICE_B.md §B1): base snapshot + the RML hilum model named in src/content/anatomy.json
// → public/models/thorax_sim.opt.glb. The base (`anatomy.base`, assets_base/thorax_context.glb) is already meshopt +
// quantized + KTX2: it is only trimmed (`trimFromBase`) and merged, never re-quantized or re-encoded (quantize() would
// re-offset its already-dequantising node matrices; toktx would skip its KTX2 images anyway). The model
// (`anatomy.source`, read-only) loses its embedded PNG textures (they ship as tier packs, scripts/build-packs.mjs), then
// is reordered + quantized on its own (LINES centrelines, node extras, `_`-prefixed attributes and all morph targets
// kept) and its nodes join the base scene root (world space, identity transforms). Written with meshopt
// streams, then checked by verify-assets.mjs. Usage: npm run assets:optimize
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import {
  compactPrimitive,
  mergeDocuments,
  prune,
  quantize,
  reorder,
  unpartition,
  weld,
} from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = join(root, 'src/content/anatomy.json');
const anatomy = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const BASE = join(root, anatomy.base);
const MODEL = join(root, anatomy.source);
const OUT = join(root, 'public/models/thorax_sim.opt.glb');
if (resolve(OUT) === resolve(BASE) || resolve(OUT) === resolve(MODEL))
  throw new Error('optimize-assets: output path must never be the base or model path');
// Base nodes dropped in the merge: the manifest's removed list (already gone from the snapshot) + every model node name.
const REMOVED = anatomy.removedFromBase ?? [];
const DECODERS = join(root, 'public/decoders');
const BASIS_DIR = join(root, 'node_modules/three/examples/jsm/libs/basis');
const MAX_BYTES = 12_000_000; // CONTEXT §6.10: glb ≤ ~12 MB
// Model quantisation (bits). `_VEIN_SHOW`/`_THICK` stay float (not in the patterns); UVs outside [0,1] stay float.
const QUANT = {
  pattern: /^(POSITION|NORMAL|TANGENT|TEXCOORD_\d+)$/,
  patternTargets: /^(POSITION|NORMAL|TANGENT)$/,
  quantizePosition: 14,
  quantizeNormal: 8,
  quantizeTexcoord: 12,
};
const roleOf = (name) => anatomy.nodes?.[name]?.role;

// World-space positions of a node's mesh (all primitives concatenated) with the named morph keys at full influence
// (collapse_* × manifest collapseGain, like src/scene/morphs.ts) + the matching triangle indices.
function posedTriangles(node, keys) {
  const m = node.getWorldMatrix();
  const names = node.getMesh().getExtras()?.targetNames ?? [];
  const pos = [];
  const idx = [];
  const p = [0, 0, 0];
  const d = [0, 0, 0];
  for (const prim of node.getMesh().listPrimitives()) {
    if (prim.getMode() !== 4) continue; // triangles only
    const attr = prim.getAttribute('POSITION');
    const deltas = [];
    prim.listTargets().forEach((t, i) => {
      if (!keys.includes(names[i])) return;
      deltas.push([t.getAttribute('POSITION'), names[i].startsWith('collapse_') ? anatomy.collapseGain : 1]);
    });
    const base = pos.length / 3;
    for (let i = 0, n = attr.getCount(); i < n; i++) {
      attr.getElement(i, p);
      for (const [a, w] of deltas) {
        a.getElement(i, d);
        for (let k = 0; k < 3; k++) p[k] += w * d[k];
      }
      for (let k = 0; k < 3; k++) pos.push(m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]);
    }
    const ind = prim.getIndices()?.getArray() ?? Array.from({ length: attr.getCount() }, (_, i) => i);
    for (const i of ind) idx.push(base + i);
  }
  return { pos, idx };
}

function bvhOf(nodes, keys) {
  const pos = [];
  const idx = [];
  for (const t of nodes) {
    const g = posedTriangles(t, keys);
    const off = pos.length / 3;
    for (const v of g.pos) pos.push(v);
    for (const i of g.idx) idx.push(off + i);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(new BufferAttribute(new Uint32Array(idx), 1));
  return new MeshBVH(geo);
}

// T846c/T983: manifest `trimFromBase` — drop the triangles of a kept base mesh whose centroid lies within `clearanceM`
// of any model mesh with a role in `roles` (except `except`), or within the per-mesh `cover` distance of a covering
// mesh (mediastinal_surface: generous, so the base fat never shows through or z-fights), in any of `poses`; then
// islands < `minIslandTris`. Run on the raw model (before quantisation).
function trimFromBase(base, model) {
  for (const [name, cfg] of Object.entries(anatomy.trimFromBase ?? {})) {
    if (name.startsWith('$')) continue;
    const node = base
      .getRoot()
      .listNodes()
      .find((n) => n.getName() === name && n.getMesh());
    if (!node) throw new Error(`trimFromBase: no base mesh ${name}`);
    const meshes = model
      .getRoot()
      .listNodes()
      .filter((n) => n.getMesh());
    const near = meshes.filter(
      (n) => cfg.roles.includes(roleOf(n.getName())) && !cfg.except.includes(n.getName()),
    );
    const covers = Object.entries(cfg.cover ?? {}).map(([c, dist]) => {
      const n = meshes.find((m) => m.getName() === c);
      if (!n) throw new Error(`trimFromBase: no cover mesh ${c}`);
      return [n, dist];
    });
    const prims = node.getMesh().listPrimitives();
    const total = prims.reduce((t, pr) => t + (pr.getIndices()?.getCount() ?? 0) / 3, 0);
    const drop = new Uint8Array(total); // 1 = near a structure, 2 = under a cover mesh
    const q = new Vector3();
    for (const keys of cfg.poses) {
      const tests = [
        [bvhOf(near, keys), cfg.clearanceM, 1],
        ...covers.map(([n, d]) => [bvhOf([n], keys), d, 2]),
      ];
      const fat = posedTriangles(node, keys);
      for (let t = 0; t < total; t++) {
        if (drop[t]) continue;
        q.set(0, 0, 0);
        for (let c = 0; c < 3; c++) {
          const v = fat.idx[t * 3 + c] * 3;
          q.x += fat.pos[v] / 3;
          q.y += fat.pos[v + 1] / 3;
          q.z += fat.pos[v + 2] / 3;
        }
        for (const [bvh, dist, why] of tests)
          if (bvh.closestPointToPoint(q, {}, 0, dist)) {
            drop[t] = why;
            break;
          }
      }
    }
    // Islands of the kept triangles (vertices joined by quantised rest position: UV/normal seams split indices).
    const rest = posedTriangles(node, []);
    const parent = new Int32Array(rest.pos.length / 3).map((_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const byPos = new Map();
    for (let v = 0; v < parent.length; v++) {
      const key = [0, 1, 2].map((k) => Math.round(rest.pos[v * 3 + k] * 1e5)).join(',');
      if (byPos.has(key)) parent[find(v)] = find(byPos.get(key));
      else byPos.set(key, v);
    }
    for (let t = 0; t < total; t++)
      if (!drop[t]) for (let c = 1; c < 3; c++) parent[find(rest.idx[t * 3 + c])] = find(rest.idx[t * 3]);
    const size = new Map();
    for (let t = 0; t < total; t++)
      if (!drop[t]) size.set(find(rest.idx[t * 3]), (size.get(find(rest.idx[t * 3])) ?? 0) + 1);
    const count = [0, 0, 0, 0]; // kept, near, cover, islands
    for (let t = 0; t < total; t++) {
      if (drop[t]) count[drop[t]]++;
      else if (size.get(find(rest.idx[t * 3])) < cfg.minIslandTris) {
        drop[t] = 3;
        count[3]++;
      } else count[0]++;
    }
    let t0 = 0;
    for (const prim of prims) {
      const ind = prim.getIndices().getArray();
      const kept = [];
      for (let t = 0; t < ind.length / 3; t++)
        if (!drop[t0 + t]) kept.push(ind[t * 3], ind[t * 3 + 1], ind[t * 3 + 2]);
      t0 += ind.length / 3;
      const old = prim.getIndices();
      prim.setIndices(
        base.createAccessor().setType('SCALAR').setArray(new Uint32Array(kept)).setBuffer(old.getBuffer()),
      );
      compactPrimitive(prim);
    }
    console.log(
      `trim ${name}: ${total} tris → kept ${count[0]}, dropped ${count[1]} near the hilum + ${count[2]} under ` +
        `${Object.keys(cfg.cover ?? {}).join(', ') || '—'} + ${count[3]} in islands`,
    );
  }
}

// v10 materials keep their names/factors; their embedded textures leave the glb (tier packs, T984).
function stripTextures(model) {
  const textures = model.getRoot().listTextures();
  for (const tex of textures) tex.dispose(); // detaches every material/extension slot that referenced it
  console.log(`model: ${textures.length} embedded textures stripped`);
}

// pickOnly meshes (manifest `nodes` role) are never drawn — only raycast (picking, labels, phrenic danger zone) — so
// their vertex normals (+ morph normal deltas) are dead weight (size budget; T983).
function pickOnlyNormals(model) {
  let n = 0;
  for (const node of model.getRoot().listNodes()) {
    if (roleOf(node.getName()) !== 'pickOnly' || !node.getMesh()) continue;
    for (const prim of node.getMesh().listPrimitives()) {
      prim.setAttribute('NORMAL', null);
      for (const t of prim.listTargets()) t.setAttribute('NORMAL', null);
    }
    n++;
  }
  console.log(`model: normals dropped on ${n} pickOnly meshes`);
}

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder,
  'meshopt.encoder': MeshoptEncoder,
});

// Both inputs are read into memory; neither file is written.
const doc = await io.read(BASE);
const model = await io.read(MODEL);
const modelNames = model
  .getRoot()
  .listNodes()
  .map((n) => n.getName());
const drop = new Set([...REMOVED, ...modelNames]);
for (const n of doc.getRoot().listNodes()) {
  const to = anatomy.renamedFromBase?.[n.getName()];
  if (to) {
    n.setName(to);
    n.getMesh()?.setName(to);
  }
}
trimFromBase(doc, model);
for (const n of doc.getRoot().listNodes()) {
  if (!drop.has(n.getName())) continue;
  n.getMesh()?.dispose();
  n.dispose();
}

stripTextures(model);
pickOnlyNormals(model);
await model.transform(
  prune({ keepLeaves: true, keepAttributes: true, keepExtras: true, keepSolidTextures: true }),
  // Vertex-cache order (LINES centrelines keep their chain order: first-use order of an ordered edge list).
  weld(),
  reorder({ encoder: MeshoptEncoder, target: 'size' }),
  quantize(QUANT),
);

// Reference cameras (cam_anterior_hilum) are kept as non-step cameras (src/scene/cameras.ts reads their view axis).
const modelScene = mergeDocuments(doc, model).get(model.getRoot().listScenes()[0]);
const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
for (const n of modelScene.listChildren()) {
  modelScene.removeChild(n);
  scene.addChild(n); // scene root, never under thorax_root (scale 1.3)
}
modelScene.dispose();
await doc.transform(unpartition());
// meshopt FILTER streams (octahedral 8-bit normals; positions/UVs/indices/morph deltas lossless): QUANTIZE (no
// filter) is 12.5 MB, over budget. Base positions are not touched; its int8 normals get the same oct filter v3 shipped with.
doc
  .createExtension(EXTMeshoptCompression)
  .setRequired(true)
  .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });

mkdirSync(dirname(OUT), { recursive: true });
await io.write(OUT, doc);
const bytes = statSync(OUT).size;
console.log(`wrote ${OUT} — ${bytes} B (${(bytes / 1048576).toFixed(2)} MiB)`);
if (bytes > MAX_BYTES) {
  console.error(`FAIL: ${bytes} B > budget ${MAX_BYTES} B`);
  process.exit(1);
}

// KTX2 transcoder for three's KTX2Loader (meshopt decoder is bundled from three/examples).
mkdirSync(DECODERS, { recursive: true });
for (const f of ['basis_transcoder.js', 'basis_transcoder.wasm'])
  copyFileSync(join(BASIS_DIR, f), join(DECODERS, f));

const verify = spawnSync(
  process.execPath,
  [
    join(root, 'scripts/verify-assets.mjs'),
    BASE,
    MODEL,
    OUT,
    '--drop',
    REMOVED.join(','),
    '--md',
    join(root, 'docs/ASSETS.md'),
  ],
  { stdio: 'inherit' },
);
process.exit(verify.status ?? 1);
