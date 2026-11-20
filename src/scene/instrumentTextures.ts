// T825: procedural instrument textures, generated ONCE at load from a seeded LCG (deterministic), mip-mapped, never
// rebuilt or swapped (§6.10). Every opaque instrument material binds the same three slots → one shared program:
//   map          RGB = albedo modulator (× material colour), A = soil mask (low texels soil first, see instruments.ts)
//   roughnessMap G   = roughness modulator (× material roughness), RG8
//   normalMap    tangent-space normals from a periodic height field (derivative TBN, no tangents needed)
// Sets: brushed + scratched steel, insulation grain + scuffs, woven gauze + loose fibres.
import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGFormat,
  RGBAFormat,
  RepeatWrapping,
} from 'three';
import type { PixelFormat } from 'three';
import { instrumentGeom, instrumentTex as T, instruments } from './instruments.config';

export interface TexSet {
  readonly map: DataTexture;
  readonly roughnessMap: DataTexture;
  readonly normalMap: DataTexture;
}
export interface InstrumentTextures {
  readonly steel: TexSet;
  readonly shaft: TexSet;
  readonly gauze: TexSet;
  /** T930 wordmark sleeves: the shaft / steel texels copied exactly (one tile round, u in tiles like the shafts;
   *  v = 0 … 1 along the sleeve), the text in A only. */
  readonly shaftMark: TexSet;
  readonly steelMark: TexSet;
}

type Field = Float32Array;
interface Layers {
  w: number;
  h: number;
  albedo: Field;
  rough: Field;
  height: Field;
  mask: Field;
}
type Rnd = () => number;

const rng = (seed: number): Rnd => {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
};
const wrap = (i: number, n: number): number => ((i % n) + n) % n;
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number): number => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const layers = (w: number, h: number, albedo: number, rough: number): Layers => ({
  w,
  h,
  albedo: new Float32Array(w * h).fill(albedo),
  rough: new Float32Array(w * h).fill(rough),
  height: new Float32Array(w * h),
  mask: new Float32Array(w * h).fill(1),
});

/** Tileable value-noise fBm in 0…1: smoothstep-interpolated `cells`² lattice, doubling per octave. */
function fbm(w: number, h: number, cells: number, octaves: number, rnd: Rnd): Field {
  const out = new Float32Array(w * h);
  let amp = 1;
  let total = 0;
  for (let o = 0, c = cells; o < octaves; o++, c *= 2, amp /= 2) {
    const lat = Float32Array.from({ length: c * c }, rnd);
    const at = (x: number, y: number): number => lat[wrap(y, c) * c + wrap(x, c)] ?? 0;
    for (let y = 0; y < h; y++) {
      const gy = (y / h) * c;
      const iy = Math.floor(gy);
      const sy = smooth(0, 1, gy - iy);
      for (let x = 0; x < w; x++) {
        const gx = (x / w) * c;
        const ix = Math.floor(gx);
        const sx = smooth(0, 1, gx - ix);
        const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * sx;
        const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx;
        out[y * w + x] = (out[y * w + x] ?? 0) + amp * (a + (b - a) * sy);
      }
    }
    total += amp;
  }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) / total;
  return out;
}

/** Remap a field to span 0…1 (soil masks: `amount` then reads as roughly the covered fraction). */
function stretch(f: Field): Field {
  let [lo, hi] = [Infinity, -Infinity];
  for (const v of f) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)];
  return f.map((v) => (v - lo) / (hi - lo || 1));
}

/** Wandering stroke (scratch, scuff, fibre): visits every wrapped texel along a path with drifting heading. */
function stroke(
  L: Layers,
  rnd: Rnd,
  ang: number,
  len: number,
  curl: number,
  visit: (i: number) => void,
): void {
  let x = rnd() * L.w;
  let y = rnd() * L.h;
  for (let t = 0; t < len; t += 0.5) {
    visit(wrap(Math.floor(y), L.h) * L.w + wrap(Math.floor(x), L.w));
    ang += (rnd() - 0.5) * curl;
    x += Math.cos(ang) * 0.5;
    y += Math.sin(ang) * 0.5;
  }
}

function texture(data: Uint8Array, w: number, h: number, format: PixelFormat): DataTexture {
  const t = new DataTexture(data, w, h, format);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = T.anisotropy;
  t.needsUpdate = true;
  return t;
}

/** Layers → the three textures; normals from central differences of the (wrapped) height field × `gain`. */
function pack(L: Layers, gain: number): TexSet {
  const { w, h, height: H } = L;
  const n = w * h;
  const map = new Uint8Array(n * 4);
  const rough = new Uint8Array(n * 2);
  const nor = new Uint8Array(n * 4);
  const hAt = (x: number, y: number): number => H[wrap(y, h) * w + wrap(x, w)] ?? 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const a = clamp01(L.albedo[i] ?? 1) * 255;
      map[i * 4] = map[i * 4 + 1] = map[i * 4 + 2] = a;
      map[i * 4 + 3] = clamp01(L.mask[i] ?? 1) * 255;
      rough[i * 2] = rough[i * 2 + 1] = clamp01(L.rough[i] ?? 1) * 255;
      const dx = (hAt(x + 1, y) - hAt(x - 1, y)) * 0.5 * gain;
      const dy = (hAt(x, y + 1) - hAt(x, y - 1)) * 0.5 * gain;
      const k = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      nor[i * 4] = (0.5 - 0.5 * dx * k) * 255;
      nor[i * 4 + 1] = (0.5 - 0.5 * dy * k) * 255;
      nor[i * 4 + 2] = (0.5 + 0.5 * k) * 255;
      nor[i * 4 + 3] = 255;
    }
  }
  return {
    map: texture(map, w, h, RGBAFormat),
    roughnessMap: texture(rough, w, h, RGFormat),
    normalMap: texture(nor, w, h, RGBAFormat),
  };
}

/** Brushed stainless: per-column streak ridges (u varies, constant along v = along the part), random scratches. */
function steel(rnd: Rnd): Layers {
  const S = T.steel;
  const L = layers(S.size, S.size, 1, 1);
  const raw = Float32Array.from({ length: S.size }, rnd);
  const col = raw.map((v, i) => (v + (raw[wrap(i + 1, S.size)] ?? v) + (raw[wrap(i - 1, S.size)] ?? v)) / 3);
  const mottle = fbm(S.size, S.size, 4, 3, rnd);
  const soil = stretch(fbm(S.size, S.size, 3, 4, rnd));
  for (let y = 0; y < S.size; y++) {
    for (let x = 0; x < S.size; x++) {
      const i = y * S.size + x;
      const c = col[x] ?? 0.5;
      L.height[i] = c + S.fine * (raw[x] ?? 0) + S.wave * (mottle[i] ?? 0);
      L.rough[i] = S.min + (1 - S.min) * c + (rnd() - 0.5) * S.jitter;
      L.albedo[i] = 1 - S.mottle * (mottle[i] ?? 0);
      L.mask[i] = soil[i] ?? 1;
    }
  }
  for (let k = 0; k < S.scratches; k++) {
    const depth = S.scratchDepth * (0.4 + 0.6 * rnd());
    stroke(L, rnd, rnd() * 2 * Math.PI, S.size * (0.05 + 0.35 * rnd()), S.scratchCurl, (i) => {
      L.height[i] = (L.height[i] ?? 0) - depth;
      L.rough[i] = Math.min(1, (L.rough[i] ?? 1) + S.scratchRough);
    });
  }
  return L;
}

/** Matte insulation: fine grain, a few axial scuffs from sliding through the port (v = along the shaft). */
function shaft(rnd: Rnd): Layers {
  const S = T.shaft;
  const L = layers(S.size, S.size, 1, 1);
  const grain = fbm(S.size, S.size, S.grainCells, 2, rnd);
  for (let i = 0; i < L.height.length; i++) {
    const g = grain[i] ?? 0;
    L.height[i] = g;
    L.albedo[i] = 1 - S.grain * g;
    L.rough[i] = 1 - S.grain * (1 - g);
  }
  for (let k = 0; k < S.scuffs; k++) {
    stroke(L, rnd, Math.PI / 2 + (rnd() - 0.5) * S.scuffSpread, S.size * (0.1 + 0.3 * rnd()), 0.1, (i) => {
      L.albedo[i] = 1; // scuffs: lighter, rougher-looking stripes on the black
      L.height[i] = (L.height[i] ?? 0) - S.scuffDepth;
    });
  }
  return L;
}

/** Plain-woven cotton: over/under warp + weft threads, darker open gaps, loose curly fibres; A = soak mask. */
function gauze(rnd: Rnd): Layers {
  const S = T.gauze;
  const L = layers(S.size, S.size, 1, 1);
  const P = S.size / S.threads;
  const lumpy = fbm(S.size, S.size, 8, 2, rnd);
  const soak = stretch(fbm(S.size, S.size, 2, 4, rnd));
  const prof = (f: number): number => Math.max(0, 1 - (f / S.threadWidth) ** 2);
  for (let y = 0; y < S.size; y++) {
    for (let x = 0; x < S.size; x++) {
      const i = y * S.size + x;
      const [cx, cy] = [Math.floor(x / P), Math.floor(y / P)];
      const fx = Math.abs((x + 0.5) / P - cx - 0.5) * 2;
      const fy = Math.abs((y + 0.5) / P - cy - 0.5) * 2;
      const over = (cx + cy) % 2 === 0;
      const along = Math.sin(((y + 0.5) / P) * Math.PI) ** 2; // warp bulges where it crosses over the weft
      const across = Math.sin(((x + 0.5) / P) * Math.PI) ** 2;
      const warp = prof(fx) * (over ? 0.6 + 0.4 * along : 0.4);
      const weft = prof(fy) * (over ? 0.4 : 0.6 + 0.4 * across);
      const t = Math.max(warp, weft);
      const lump = lumpy[i] ?? 0;
      L.height[i] = t + 0.2 * lump;
      L.albedo[i] = t > 0 ? 1 - S.threadShade * (1 - t) - 0.05 * lump : S.gap;
      L.rough[i] = 1;
      L.mask[i] = soak[i] ?? 1;
    }
  }
  for (let k = 0; k < S.fibres; k++) {
    stroke(L, rnd, rnd() * 2 * Math.PI, P * (1 + 3 * rnd()), S.fibreCurl, (i) => {
      L.height[i] = Math.max(L.height[i] ?? 0, 0.8);
      L.albedo[i] = 1;
    });
  }
  return L;
}

const WM = instruments.wordmark;

/** T930: text coverage 0…1 (row = around, col = along: w along × h around): `copies` lines spread over `round`
 *  (the 5 mm shaft's circumference in rows); null without a 2D canvas (unit tests under node) → no text. */
function rasterText(w: number, h: number, round: number): Float32Array | null {
  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(w, h)
      : typeof document !== 'undefined'
        ? Object.assign(document.createElement('canvas'), { width: w, height: h })
        : null;
  const g = canvas?.getContext('2d') as CanvasRenderingContext2D | null | undefined;
  if (!g) return null;
  const font = (px: number): string => WM.font.replace('%PX', px.toFixed(1));
  const px = WM.textHeight * round;
  g.font = font(px);
  const wide = g.measureText(WM.text).width;
  if (wide > WM.textLength * w) g.font = font((px * WM.textLength * w) / wide);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // Copy k centred at (w / 2, (k + ½) · round / copies): instruments.ts turns it about that centre on screen.
  for (let k = 0; k < WM.copies; k++) g.fillText(WM.text, w / 2, ((k + 0.5) * round) / WM.copies);
  const rgba = g.getImageData(0, 0, w, h).data;
  return Float32Array.from({ length: w * h }, (_, i) => (rgba[i * 4 + 3] ?? 0) / 255);
}

/** T930: sleeve texture = base texels copied exactly (k × k blocks: its mips from level log2 k on equal the base's),
 *  one tile round × `rows` base rows from row `r0`; A = 1 − text coverage (the mark's soil uniform paints it). */
function markSet(
  base: TexSet,
  size: number,
  r0: number,
  rows: number,
  k: number,
  text: Float32Array | null,
): TexSet {
  const [w, h] = [size * k, rows * k];
  const src = [base.map, base.roughnessMap, base.normalMap].map((t) => t.image.data as Uint8Array);
  const out = [new Uint8Array(w * h * 4), new Uint8Array(w * h * 2), new Uint8Array(w * h * 4)];
  const ch = [4, 2, 4];
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const s = wrap(r0 + Math.floor(j / k), size) * size + Math.floor(i / k);
      const d = j * w + i;
      for (let m = 0; m < 3; m++) {
        const [n, a, b] = [ch[m] ?? 4, src[m], out[m]];
        for (let c = 0; c < n; c++) if (a && b) b[d * n + c] = a[s * n + c] ?? 0;
      }
      const map = out[0] as Uint8Array;
      map[d * 4 + 3] = (1 - (text?.[i * h + j] ?? 0)) * 255; // canvas row i (around), column j (along)
    }
  return {
    map: texture(out[0] as Uint8Array, w, h, RGBAFormat),
    roughnessMap: texture(out[1] as Uint8Array, w, h, RGFormat),
    normalMap: texture(out[2] as Uint8Array, w, h, RGBAFormat),
  };
}

/** T930 sleeve grid: start row / rows on the shaft texture (snapped to whole texels, so the steel sleeve at
 *  steel/shaft × finer agrees) and the shaft → sleeve upsampling k (a multiple of that ratio). */
function markGrid(): { r0: number; rows: number; k: number; perM: number } {
  const perM = T.uvPerMetre * T.shaft.size;
  const sr = T.steel.size / T.shaft.size;
  const k = Math.max(1, Math.round(WM.texelsPerMm / (perM / 1000) / sr)) * sr;
  return { r0: Math.round(WM.fromHandleM * perM), rows: Math.round(WM.lengthM * perM), k, perM };
}

/** T930 wordmark sleeve start (behind the shaft's handle end) and length in metres (whole shaft texel rows). */
export function wordmarkSpan(): { start: number; length: number; band: number } {
  const { r0, rows, perM, k } = markGrid();
  const fine = T.shaft.size * k;
  const round = Math.round(2 * Math.PI * instrumentGeom.shaft.radius * T.uvPerMetre * fine);
  // band: one copy's share of u (tiles) round the 5 mm shaft, matching rasterText's placement
  return { start: r0 / perM, length: rows / perM, band: round / fine / WM.copies };
}

export function buildInstrumentTextures(): InstrumentTextures {
  const rnd = rng(T.seed);
  const base = {
    steel: pack(steel(rnd), T.steel.normal),
    shaft: pack(shaft(rnd), T.shaft.normal),
    gauze: pack(gauze(rnd), T.gauze.normal),
  };
  const { r0, rows, k } = markGrid();
  const sr = T.steel.size / T.shaft.size;
  const fine = T.shaft.size * k; // sleeve texels round one tile (steel: size × k / sr, the same)
  const round = Math.round(2 * Math.PI * instrumentGeom.shaft.radius * T.uvPerMetre * fine);
  const text = rasterText(rows * k, fine, round);
  const sets = {
    ...base,
    shaftMark: markSet(base.shaft, T.shaft.size, r0, rows, k, text),
    steelMark: markSet(base.steel, T.steel.size, r0 * sr, rows * sr, k / sr, text),
  };
  for (const t of Object.values(sets.gauze)) t.repeat.setScalar(T.gauze.repeat);
  // GPU memory: counted by the perf probe's scene-material walk (src/sim/probe.ts textureBytes), like every texture.
  return sets;
}
