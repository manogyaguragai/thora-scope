// Loads public/models/bullectomy.bin (written by scripts/pack-bullectomy.mjs; layout described there).
import { bull } from './config';

export const TISSUES = [
  'cavity',
  'rll',
  'rml',
  'remnant',
  'wedge',
  'remnant_cap',
  'wedge_cap',
  'bulla',
  'staples_w1',
  'staples_r1',
  'blood_w1',
  'blood_r1',
  'staples_w2',
  'staples_r2',
  'blood_w2',
  'blood_r2',
] as const;
export type TissueName = (typeof TISSUES)[number];
export const PARTS = ['st_body', 'st_cart', 'st_anvil', 'st_slider', 'gr_body', 'gr_up', 'gr_lo'] as const;
export type PartName = (typeof PARTS)[number];

export type Triple = readonly [number, number, number];
type Ref = readonly [offset: number, bytes: number];

export interface TissueData {
  verts: number;
  /** One entry per pose (7), or 1 when the mesh does not change shape. Quantised to ±1 (bull.scale, bull.origin). */
  pos: Int16Array<ArrayBuffer>[];
  nor: Int8Array<ArrayBuffer>[];
  /** Pose 0 copy that drives texturing and region tests. */
  rest: Int16Array<ArrayBuffer>;
  aux: Uint8Array<ArrayBuffer>;
  index: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>;
}
export interface PartData {
  pos: Float32Array<ArrayBuffer>;
  nor: Int8Array<ArrayBuffer>;
  mat: Uint8Array<ArrayBuffer>;
  index: Uint16Array<ArrayBuffer>;
}
export interface BullectomyGeo {
  tissue: Record<TissueName, TissueData>;
  parts: Record<PartName, PartData>;
  materials: string[];
  hinge: Record<Exclude<PartName, 'st_body' | 'gr_body'>, Triple>;
  /** P0 staple-line centre · a = up the lifted tongue · u = across it · vv = through it · grasp = grasp point per pose. */
  key: { P0: Triple; a: Triple; u: Triple; vv: Triple; grasp: Triple[]; cutY: number };
}

interface Header {
  version: number;
  tissue: Record<TissueName, { verts: number; pos: Ref[]; nor: Ref[]; rest: Ref; aux: Ref; index: Ref }>;
  parts: Record<PartName, { pos: Ref; nor: Ref; mat: Ref; index: Ref }>;
  materials: string[];
  hinge: BullectomyGeo['hinge'];
  key: BullectomyGeo['key'];
}

const VERSION = 2;
const MAX_U16_VERTS = 65536;

export function parseGeo(buf: ArrayBuffer): BullectomyGeo {
  const head = new DataView(buf).getUint32(0, true);
  const base = 4 + head;
  const h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, head))) as Header;
  if (h.version !== VERSION) throw new Error(`bullectomy.bin is version ${h.version}, expected ${VERSION}.`);
  const i8 = ([o, n]: Ref): Int8Array<ArrayBuffer> => new Int8Array(buf, base + o, n);
  const u8 = ([o, n]: Ref): Uint8Array<ArrayBuffer> => new Uint8Array(buf, base + o, n);
  const i16 = ([o, n]: Ref): Int16Array<ArrayBuffer> => new Int16Array(buf, base + o, n / 2);
  const u16 = ([o, n]: Ref): Uint16Array<ArrayBuffer> => new Uint16Array(buf, base + o, n / 2);
  const u32 = ([o, n]: Ref): Uint32Array<ArrayBuffer> => new Uint32Array(buf, base + o, n / 4);
  const f32 = ([o, n]: Ref): Float32Array<ArrayBuffer> => new Float32Array(buf, base + o, n / 4);
  const tissue = {} as Record<TissueName, TissueData>;
  for (const k of TISSUES) {
    const m = h.tissue[k];
    tissue[k] = {
      verts: m.verts,
      pos: m.pos.map(i16),
      nor: m.nor.map(i8),
      rest: i16(m.rest),
      aux: u8(m.aux),
      index: m.verts < MAX_U16_VERTS ? u16(m.index) : u32(m.index),
    };
  }
  const parts = {} as Record<PartName, PartData>;
  for (const k of PARTS) {
    const p = h.parts[k];
    parts[k] = { pos: f32(p.pos), nor: i8(p.nor), mat: u8(p.mat), index: u16(p.index) };
  }
  return { tissue, parts, materials: h.materials, hinge: h.hinge, key: h.key };
}

export async function fetchGeo(onProgress: (fraction: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(bull.geoUrl);
  if (!res.ok || !res.body) throw new Error(`Model download failed (HTTP ${res.status}).`);
  // With gzip/brotli, Content-Length is the compressed size but the reader counts decoded bytes.
  const encoded = res.headers.has('content-encoding');
  const total = (!encoded && Number(res.headers.get('content-length'))) || bull.geoBytes;
  const reader = res.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress(Math.min(1, loaded / total));
  }
  return new Blob(chunks).arrayBuffer();
}
