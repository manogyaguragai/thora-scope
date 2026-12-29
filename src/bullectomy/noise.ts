// One tileable 64³ noise texture shared by every tissue: R/G two octave stacks, B/A cell distance and cell edge.
import { Data3DTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from 'three';
import { clamp, ease, lerp } from './maths';

const N = 64;
const CELLS = 8;
const at = (a: Float32Array, i: number): number => a[i] as number;

/** Park–Miller, so the pattern is the same on every machine. */
function random(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function octave(freq: number, seed: number): Float32Array {
  const rnd = random(seed);
  const g = new Float32Array(freq ** 3).map(rnd);
  const out = new Float32Array(N ** 3);
  const k = freq / N;
  let q = 0;
  for (let z = 0; z < N; z++) {
    const z0 = Math.floor(z * k);
    const tz = ease(z * k - z0);
    const z1 = (z0 + 1) % freq;
    for (let y = 0; y < N; y++) {
      const y0 = Math.floor(y * k);
      const ty = ease(y * k - y0);
      const y1 = (y0 + 1) % freq;
      for (let x = 0; x < N; x++) {
        const x0 = Math.floor(x * k);
        const tx = ease(x * k - x0);
        const x1 = (x0 + 1) % freq;
        const row = (yy: number, zz: number): number =>
          lerp(at(g, (zz * freq + yy) * freq + x0), at(g, (zz * freq + yy) * freq + x1), tx);
        out[q++] = lerp(lerp(row(y0, z0), row(y1, z0), ty), lerp(row(y0, z1), row(y1, z1), ty), tz);
      }
    }
  }
  return out;
}

export function buildNoise(): Data3DTexture {
  const a = [8, 16, 32, 64].map((f, i) => octave(f, 11 + i * 97)) as [
    Float32Array,
    Float32Array,
    Float32Array,
    Float32Array,
  ];
  const b = [8, 16, 32].map((f, i) => octave(f, 501 + i * 61)) as [Float32Array, Float32Array, Float32Array];
  const rnd = random(99);
  const pts = new Float32Array(CELLS ** 3 * 3).map(rnd);
  const data = new Uint8Array(N ** 3 * 4);
  const wrap = (i: number): number => (i + CELLS) % CELLS;
  const contrast = (v: number): number => clamp((v - 0.5) * 1.75 + 0.5) * 255;
  let q = 0;
  for (let z = 0; z < N; z++)
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const X = (x * CELLS) / N;
        const Y = (y * CELLS) / N;
        const Z = (z * CELLS) / N;
        const i = Math.floor(X);
        const j = Math.floor(Y);
        const k = Math.floor(Z);
        let near = 9;
        let second = 9;
        for (let di = -1; di < 2; di++)
          for (let dj = -1; dj < 2; dj++)
            for (let dk = -1; dk < 2; dk++) {
              const c = 3 * ((wrap(k + dk) * CELLS + wrap(j + dj)) * CELLS + wrap(i + di));
              const u = i + di + at(pts, c) - X;
              const v = j + dj + at(pts, c + 1) - Y;
              const w = k + dk + at(pts, c + 2) - Z;
              const e = u * u + v * v + w * w;
              if (e < near) {
                second = near;
                near = e;
              } else if (e < second) second = e;
            }
        data[q * 4] = contrast(
          at(a[0], q) * 0.5 + at(a[1], q) * 0.27 + at(a[2], q) * 0.15 + at(a[3], q) * 0.08,
        );
        data[q * 4 + 1] = contrast(at(b[0], q) * 0.6 + at(b[1], q) * 0.28 + at(b[2], q) * 0.12);
        data[q * 4 + 2] = clamp(Math.sqrt(near)) * 255;
        data[q * 4 + 3] = clamp(Math.sqrt(second) - Math.sqrt(near)) * 255;
        q++;
      }
  const t = new Data3DTexture(data, N, N, N);
  t.wrapS = t.wrapT = t.wrapR = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.generateMipmaps = true;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}
