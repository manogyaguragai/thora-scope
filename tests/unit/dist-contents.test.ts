import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';

// CLAUDE.md hard rules: nothing from assets_src/ (ref-frames, book, transcript, source glb) ships;
// the models are thorax_sim.opt.glb + the build-time outputs of scripts/build-packs.mjs (Q11: per-tier KTX2 texture
// packs + optimised instruments); KTX2 decoders sit under decoders/. Reads whatever dist/ holds.
const DIST = 'dist';
const SRC = 'assets_src';
const MODELS = ['instruments.opt.glb', 'tex_1k.glb', 'tex_2k.glb', 'thorax_sim.opt.glb'];
const MODEL_FILES = ['bullectomy.bin', ...MODELS]; // the bullectomy's packed geometry (scripts/pack-bullectomy.mjs)
// T1100: the owner's slice-1 blockout (slice1_package prompt §1: copied unchanged to public/slice1/, loaded only
// with ?slice=s1) is the one model allowed outside models/.
const SLICE_MODELS = [join('slice1', 's1_blockout.glb')];
const DECODERS = ['basis_transcoder.js', 'basis_transcoder.wasm'];
const MODEL_EXT = /\.(glb|gltf)$/i;

const files = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => join(d.parentPath, d.name));
const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');
const visible = (dir: string): string[] => readdirSync(dir).filter((f) => !f.startsWith('.'));

if (!existsSync(DIST)) console.warn('dist-contents: dist missing, skipping (run npm run build first)');

describe.skipIf(!existsSync(DIST))('dist/ release contents', () => {
  const dist = existsSync(DIST) ? files(DIST) : [];

  test('no assets_src / ref-frames paths', () => {
    const bad = dist.filter((p) => /assets_src|ref-frames/i.test(relative(DIST, p)));
    expect(bad).toEqual([]);
  });

  test.skipIf(!existsSync(SRC))('no assets_src file by name or content hash', () => {
    const src = files(SRC).filter((p) => !basename(p).startsWith('.'));
    const names = new Set(src.map((p) => basename(p)));
    expect(dist.filter((p) => names.has(basename(p)))).toEqual([]);
    const hashes = new Set(src.map(sha));
    expect(dist.filter((p) => hashes.has(sha(p))).map((p) => relative(DIST, p))).toEqual([]);
  });

  test(`models/ holds only ${MODEL_FILES.join(', ')}; no other model anywhere`, () => {
    expect(visible(join(DIST, 'models')).sort()).toEqual(MODEL_FILES);
    const models = dist.filter((p) => MODEL_EXT.test(p)).map((p) => relative(DIST, p));
    expect(models.sort()).toEqual([...MODELS.map((m) => join('models', m)), ...SLICE_MODELS].sort());
  });

  test('decoders sit under decoders/', () => {
    expect(visible(join(DIST, 'decoders')).sort()).toEqual(DECODERS);
  });

  test("no basis_transcoder copy outside decoders/ (vite.config strips three's bundled default)", () => {
    const dupes = dist
      .map((p) => relative(DIST, p))
      .filter((p) => /basis_transcoder/.test(p) && !p.startsWith('decoders'));
    expect(dupes).toEqual([]);
  });
});
