// T984 (HILUM_SLICE_B §B1/§B2/§B6, Q11–Q14): build-time texture packs + optimised instruments.
//  - public/models/tex_<tier>.glb: texture-only glTF, one material per manifest `texturePacks` set (material name =
//    set name; extras {set, px, packedB}). Slots: basecolor → baseColorTexture (ETC1S, sRGB); normal → normalTexture
//    (UASTC + zstd); orm → occlusionTexture + metallicRoughnessTexture, one texture (UASTC + zstd; R occlusion,
//    G roughness, B per set: metallicFactor 0 so B never reads as metalness). Edge = min(tier px, master px), aspect
//    kept, never upscaled. One file per distinct tier size (Low 1K; Medium/High/Ultra share 2K).
//  - public/models/instruments.opt.glb from assets_src/instruments_v1.glb: names, hierarchy, node TRS + extras and
//    materials kept; embedded image → KTX2 (ETC1S sRGB); EXT_meshopt_compression. POSITION is not quantized on purpose:
//    gltf-transform's quantize bakes an offset/scale into each mesh node's TRS, which would move the jaw hinges and the
//    stapler knob travel (node extras are relative to the authored TRS).
// Reads assets_src/ only (never writes there). Usage: npm run assets:packs (also chained from assets:optimize).
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, quantize, reorder } from '@gltf-transform/functions';
import { Mode, toktx } from '@gltf-transform/cli';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

const SELF = fileURLToPath(import.meta.url);
const root = join(dirname(SELF), '..');
const anatomy = JSON.parse(readFileSync(join(root, 'src/content/anatomy.json'), 'utf8'));
const PACKS = anatomy.texturePacks;
const TEX_DIR = join(root, 'assets_src/textures_v10');
const INSTRUMENTS_SRC = join(root, 'assets_src/instruments_v1.glb');
const OUT_DIR = join(root, 'public/models');
const INSTRUMENTS_OUT = join(OUT_DIR, 'instruments.opt.glb');
const packOut = (px) => join(OUT_DIR, `tex_${px / 1024}k.glb`);
const INSTRUMENT_ROOTS = ['grasper', 'peanut', 'stapler'];
// Node extras the app reads (B6); every key present in the source must survive the write.
const INSTRUMENT_EXTRAS =
  /^(hinge_axis|open_sign|max_open_deg|articulation_axis|max_articulation_deg|travel_.*)$/;
const LINEAR_SLOTS = /normalTexture|occlusionTexture|metallicRoughnessTexture/;
// RDO (λ 1) on the ORM maps only: gltf-transform never applies it to normal maps.
const UASTC = { mode: Mode.UASTC, slots: LINEAR_SLOTS, level: 2, rdo: true, zstd: 18 };
const ETC1S = { mode: Mode.ETC1S, quality: 128 }; // remaining slots: base colour (sRGB)
const NORMAL_QUANT = /^(NORMAL|TANGENT|TEXCOORD_\d+)$/; // instruments: quantize these, never POSITION (see header)
// Same pinned KTX-Software as scripts/optimize-assets.mjs (shared .cache/ktx); download serialised by a lock so a
// parallel optimize run does not race on the same tarball.
const KTX = {
  version: '4.4.2',
  sha1: 'c6b08c817f8c8dd299deccae4f2fbb8d55e9acd2',
  dir: join(root, '.cache/ktx'),
  lock: process.env.THORASCOPE_KTX_LOCK ?? '/tmp/claude-1000/thorascope-ktx.lock',
};
const ktxHome = join(KTX.dir, `KTX-Software-${KTX.version}-Linux-x86_64`);
const hasKtx = () => existsSync(join(ktxHome, 'bin/ktx'));

async function fetchKtx() {
  if (hasKtx()) return;
  const name = `KTX-Software-${KTX.version}-Linux-x86_64.tar.bz2`;
  const url = `https://github.com/KhronosGroup/KTX-Software/releases/download/v${KTX.version}/${name}`;
  console.log(`fetching ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`KTX-Software download failed: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const sha1 = createHash('sha1').update(buf).digest('hex');
  if (sha1 !== KTX.sha1) throw new Error(`KTX-Software sha1 mismatch: ${sha1}`);
  mkdirSync(KTX.dir, { recursive: true });
  writeFileSync(join(KTX.dir, name), buf);
  execFileSync('tar', ['-xjf', join(KTX.dir, name), '-C', KTX.dir]);
}

if (process.argv.includes('--fetch-ktx')) {
  await fetchKtx(); // child under flock
  process.exit(0);
}
if (!hasKtx()) {
  mkdirSync(dirname(KTX.lock), { recursive: true });
  const r = spawnSync('flock', [KTX.lock, process.execPath, SELF, '--fetch-ktx'], { stdio: 'inherit' });
  if (r.error)
    await fetchKtx(); // no flock(1) on this machine: fetch unlocked
  else if (r.status !== 0) process.exit(r.status ?? 1);
}
process.env.PATH = `${join(ktxHome, 'bin')}:${process.env.PATH}`;
process.env.LD_LIBRARY_PATH = `${join(ktxHome, 'lib')}:${process.env.LD_LIBRARY_PATH ?? ''}`;

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const mib = (b) => `${b} B (${(b / 1048576).toFixed(2)} MiB)`;
const sizes = {};

// --- Texture packs.
const sets = Object.entries(PACKS.sets).filter(([k]) => !k.startsWith('$'));
const tierPx = [...new Set(Object.values(PACKS.tierPx))].sort((a, b) => a - b);
for (const px of tierPx) {
  const doc = new Document();
  doc.createBuffer();
  for (const [set, spec] of sets) {
    const edge = Math.min(px, spec.masterPx);
    const mat = doc
      .createMaterial(set)
      .setMetallicFactor(0)
      .setRoughnessFactor(1)
      .setExtras({ set, px: edge, packedB: spec.packedB ?? 'none' });
    for (const map of spec.maps) {
      const file = join(TEX_DIR, `${set}_${map}.png`);
      const img = sharp(file);
      const { width, height } = await img.metadata();
      const s = Math.min(1, edge / Math.max(width, height));
      const png =
        s < 1
          ? await img
              .resize(Math.round(width * s), Math.round(height * s), { kernel: 'lanczos3' })
              .png()
              .toBuffer()
          : readFileSync(file);
      const tex = doc.createTexture(`${set}_${map}`).setMimeType('image/png').setImage(png);
      if (map === 'basecolor') mat.setBaseColorTexture(tex);
      else if (map === 'normal') mat.setNormalTexture(tex);
      else if (map === 'orm') mat.setOcclusionTexture(tex).setMetallicRoughnessTexture(tex);
      else throw new Error(`texturePacks: ${set} has unknown map ${map}`);
    }
  }
  await doc.transform(toktx(UASTC), toktx(ETC1S));
  const out = packOut(px);
  mkdirSync(OUT_DIR, { recursive: true });
  await io.write(out, doc);
  // Verify: every set's material + map present and KTX2.
  const back = await io.read(out);
  for (const [set, spec] of sets) {
    const m = back
      .getRoot()
      .listMaterials()
      .find((x) => x.getName() === set);
    const texs = [m?.getBaseColorTexture(), m?.getNormalTexture(), m?.getOcclusionTexture()].filter(Boolean);
    const want = spec.maps.length;
    if (!m || texs.length !== want || texs.some((t) => t.getMimeType() !== 'image/ktx2'))
      throw new Error(`verify ${out}: set ${set} incomplete (${texs.length}/${want} KTX2 maps)`);
  }
  sizes[out] = statSync(out).size;
  console.log(`wrote ${out}: ${sets.length} sets, ${px} px, ${mib(sizes[out])}`);
}

// --- Instruments.
const src = await io.read(INSTRUMENTS_SRC);
const before = new Map(
  src
    .getRoot()
    .listNodes()
    .map((n) => [
      n.getName(),
      { trs: [...n.getTranslation(), ...n.getRotation(), ...n.getScale()], x: n.getExtras() },
    ]),
);
const mats = new Set(
  src
    .getRoot()
    .listMaterials()
    .map((m) => m.getName()),
);
await src.transform(
  dedup({ keepUniqueNames: true }),
  toktx(UASTC),
  toktx(ETC1S),
  reorder({ encoder: MeshoptEncoder, target: 'size' }),
  quantize({ pattern: NORMAL_QUANT, patternTargets: NORMAL_QUANT, quantizeNormal: 8 }),
);
src
  .createExtension(EXTMeshoptCompression)
  .setRequired(true)
  .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
await io.write(INSTRUMENTS_OUT, src);
// Verify: roots, every node with its TRS + app extras, materials, KTX2 images.
const back = await io.read(INSTRUMENTS_OUT);
const r = back.getRoot();
const roots = r
  .listScenes()[0]
  .listChildren()
  .map((n) => n.getName());
for (const name of INSTRUMENT_ROOTS)
  if (!roots.includes(name)) throw new Error(`verify instruments: root ${name} missing`);
const nodes = new Map(r.listNodes().map((n) => [n.getName(), n]));
let extrasKept = 0;
for (const [name, want] of before) {
  const n = nodes.get(name);
  if (!n) throw new Error(`verify instruments: node ${name} missing`);
  const trs = [...n.getTranslation(), ...n.getRotation(), ...n.getScale()];
  if (trs.some((v, i) => Math.abs(v - want.trs[i]) > 1e-6))
    throw new Error(`verify instruments: ${name} TRS changed`);
  for (const [k, v] of Object.entries(want.x ?? {})) {
    if (!INSTRUMENT_EXTRAS.test(k)) continue;
    if (n.getExtras()?.[k] !== v) throw new Error(`verify instruments: ${name} extra ${k} lost`);
    extrasKept++;
  }
}
if (extrasKept === 0) throw new Error('verify instruments: no hinge/articulation/travel extras found');
const matsBack = new Set(r.listMaterials().map((m) => m.getName()));
if ([...mats].some((m) => !matsBack.has(m))) throw new Error('verify instruments: material lost');
if (r.listTextures().some((t) => t.getMimeType() !== 'image/ktx2'))
  throw new Error('verify instruments: non-KTX2 image left');
sizes[INSTRUMENTS_OUT] = statSync(INSTRUMENTS_OUT).size;
console.log(
  `wrote ${INSTRUMENTS_OUT}: roots ${INSTRUMENT_ROOTS.join('/')}, ${nodes.size} nodes, ${extrasKept} app extras, ` +
    `${matsBack.size} materials, ${mib(sizes[INSTRUMENTS_OUT])} (source ${mib(statSync(INSTRUMENTS_SRC).size)})`,
);
