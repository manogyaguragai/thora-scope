// Stage B base snapshot (T981, docs/HILUM_SLICE_B.md §B1, Q10 in docs/QUESTIONS_hilum_slice.md).
// thorax_sim_v3.glb and RML_v8.glb are gone from disk, so the thorax context is cut out of the git-tracked shipped
// public/models/thorax_sim.opt.glb: every v8 model node, the manifest `removedFromBase` list, the three old port
// nodes (+ any `*_sleeve`) and the `trocar` material are removed, then pruned. Meshopt/quantised data and KTX2
// images pass through as read (no re-quantisation, no texture re-encode; meshopt streams are re-packed losslessly).
// Output is reloaded and checked. Never edits the input. Usage: npm run assets:extract-base [-- <in.glb> <out.glb>]
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const [inArg, outArg] = process.argv.slice(2);
const IN = inArg ?? join(ROOT, 'public/models/thorax_sim.opt.glb');
const OUT = outArg ?? join(ROOT, 'assets_base/thorax_context.glb');
const manifest = JSON.parse(readFileSync(join(ROOT, 'src/content/anatomy.json'), 'utf8'));

// The v8 model's node set as merged into the shipped glb (manifest v8 `structures` + `referenceCameras`). Frozen here
// because the manifest moves to v10 (T982) while the shipped glb still carries v8; checked against a v8 manifest.
const V8_MODEL_NODES = [
  'lung_upper_lobe_right',
  'lung_middle_lobe_right',
  'lung_lower_lobe_right',
  'pulmonary_artery_tree',
  'middle_lobe_artery',
  'middle_lobe_artery_A4',
  'middle_lobe_artery_A5',
  'pulmonary_vein_tree',
  'middle_lobe_vein',
  'middle_lobe_vein_V4',
  'middle_lobe_vein_V5',
  'bronchial_tree',
  'middle_lobe_bronchus',
  'middle_lobe_bronchus_B4',
  'middle_lobe_bronchus_B5',
  'LN_4R',
  'LN_7',
  'LN_10R',
  'LN_11R',
  'LN_12R',
  'mediastinal_pleura_hilum',
  'hilar_connective_tissue',
  'mediastinal_fat',
  'pericardium',
  'phrenic_nerve_right',
  'superior_vena_cava',
  'azygos_vein',
  'cam_anterior_hilum',
];
const OLD_PORTS = ['port_utility_5ICS', 'port_camera_8ICS', 'port_retraction_8ICS'];
const DROP_MATERIALS = ['trocar'];

if (manifest.version === 'v8') {
  const live = [...Object.keys(manifest.structures), ...manifest.referenceCameras].sort();
  if (JSON.stringify(live) !== JSON.stringify([...V8_MODEL_NODES].sort())) {
    console.error('[extract-base] v8 manifest node list differs from V8_MODEL_NODES');
    process.exit(1);
  }
}
const drop = new Set([...V8_MODEL_NODES, ...(manifest.removedFromBase ?? []), ...OLD_PORTS]);
const isDropped = (name) => drop.has(name) || name.endsWith('_sleeve');

const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const shaBefore = sha(IN);

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder,
  'meshopt.encoder': MeshoptEncoder,
});

const doc = await io.read(IN);
const root = doc.getRoot();
const removed = [];
for (const node of root.listNodes()) {
  if (!isDropped(node.getName())) continue;
  removed.push(node.getName());
  node.getMesh()?.dispose();
  node.dispose();
}
for (const mat of root.listMaterials()) if (DROP_MATERIALS.includes(mat.getName())) mat.dispose();
await doc.transform(
  prune({ keepLeaves: true, keepAttributes: true, keepExtras: true, keepSolidTextures: true }),
);
mkdirSync(dirname(OUT), { recursive: true });
await io.write(OUT, doc);

// Reload and check: nothing dropped survived, no orphan primitives, KTX2 untouched, input unchanged.
const back = (await io.read(OUT)).getRoot();
const kept = back.listNodes().map((n) => n.getName());
const errors = [];
for (const name of kept) if (isDropped(name)) errors.push(`dropped node still present: ${name}`);
for (const mat of back.listMaterials())
  if (DROP_MATERIALS.includes(mat.getName())) errors.push(`material kept: ${mat.getName()}`);
for (const mesh of back.listMeshes())
  for (const prim of mesh.listPrimitives())
    if (!prim.getMaterial()) errors.push(`primitive without material: ${mesh.getName()}`);
const nonKtx = back.listTextures().filter((t) => t.getMimeType() !== 'image/ktx2');
if (nonKtx.length) errors.push(`non-KTX2 textures: ${nonKtx.map((t) => t.getName()).join(', ')}`);
const shaAfter = sha(IN);
if (shaAfter !== shaBefore) errors.push('input glb changed');

console.log(`[extract-base] removed ${removed.length}: ${removed.join(' ')}`);
console.log(`[extract-base] kept ${kept.length}: ${kept.join(' ')}`);
console.log(
  `[extract-base] meshes ${back.listMeshes().length}, materials ${back.listMaterials().length}, ` +
    `textures ${back.listTextures().length}, extensions ${back
      .listExtensionsUsed()
      .map((e) => e.extensionName)
      .join(' ')}`,
);
console.log(`[extract-base] ${OUT} ${(statSync(OUT).size / 1048576).toFixed(2)} MB`);
console.log(
  `[extract-base] input sha256 ${shaBefore} (after: ${shaAfter === shaBefore ? 'unchanged' : shaAfter})`,
);
if (errors.length) {
  for (const e of errors) console.error(`[extract-base] FAIL ${e}`);
  process.exit(1);
}
