// Packs the Blender/web export (pnx_geo.json, base64) into public/models/bullectomy.bin (raw typed arrays, ~25 % smaller).
// Layout: uint32 LE header length · JSON header (space padded to 4 bytes) · data. Header refs are [byteOffset, byteLength].
// Usage: node scripts/pack-bullectomy.mjs <pnx_geo.json> [out.bin]
import { readFileSync, writeFileSync } from 'node:fs';

const [src, out = 'public/models/bullectomy.bin'] = process.argv.slice(2);
if (!src) {
  console.error('usage: node scripts/pack-bullectomy.mjs <pnx_geo.json> [out.bin]');
  process.exit(1);
}
const ALIGN = 4;
const d = JSON.parse(readFileSync(src, 'utf8'));
const chunks = [];
let size = 0;
const add = (b64) => {
  const b = Buffer.from(b64, 'base64');
  const ref = [size, b.length];
  const pad = Buffer.alloc((ALIGN - (b.length % ALIGN)) % ALIGN);
  chunks.push(b, pad);
  size += b.length + pad.length;
  return ref;
};
const map = (o, f) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));
const header = {
  version: 2,
  tissue: map(d.mesh, (m) => ({
    verts: m.nv,
    pos: m.p.map(add),
    nor: m.n.map(add),
    rest: add(m.r),
    aux: add(m.a),
    index: add(m.i),
  })),
  parts: map(d.inst, (p) => ({ pos: add(p.v), nor: add(p.n), mat: add(p.m), index: add(p.i) })),
  materials: d.instmeta.order,
  hinge: d.instmeta.hinge,
  key: { P0: d.key.P0, a: d.key.a, u: d.key.u, vv: d.key.vv, grasp: d.key.GP, cutY: d.key.YC },
};
let json = JSON.stringify(header);
json += ' '.repeat((ALIGN - (Buffer.byteLength(json) % ALIGN)) % ALIGN);
const len = Buffer.alloc(ALIGN);
len.writeUInt32LE(Buffer.byteLength(json));
writeFileSync(out, Buffer.concat([len, Buffer.from(json), ...chunks]));
console.log(`${out}: ${(size / 1e6).toFixed(2)} MB data, header ${json.length} B`);
