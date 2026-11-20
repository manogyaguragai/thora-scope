// T986 (HILUM_SLICE_B §B1, Q12): each quality tier loads exactly one texture pack; sets parsed from the pack's
// materials (name = set; ORM in the occlusion + metallicRoughness slots).
import { MeshStandardMaterial, NoColorSpace, RepeatWrapping, SRGBColorSpace, Texture } from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, test } from 'vitest';
import { ANATOMY, TEXTURE_SETS } from '../../src/content/anatomy';
import { config } from '../../src/core/config';
import type { QualityName } from '../../src/core/quality';
import {
  getTextureSet,
  loadTexturePack,
  loadedTexturePack,
  packTextures,
  texturePackFor,
  texturePackUrl,
} from '../../src/scene/texturePacks';

const TIERS = config.quality.order as readonly QualityName[];

describe('tier → texture pack', () => {
  test('low 1k, medium/high/ultra 2k (Q12: Ultra reuses 2K)', () => {
    expect(TIERS.map(texturePackFor)).toEqual(['1k', '2k', '2k', '2k']);
    expect(texturePackUrl('low')).toMatch(/models\/tex_1k\.glb$/);
    for (const t of ['medium', 'high', 'ultra'] as const)
      expect(texturePackUrl(t)).toMatch(/models\/tex_2k\.glb$/);
  });

  test('pack edge matches the manifest tier px', () => {
    for (const t of TIERS)
      expect(Number(texturePackFor(t).replace('k', '')) * 1024).toBe(ANATOMY.texturePacks.tierPx[t]);
  });
});

/** A fake pack: one MeshStandardMaterial per manifest set, maps as GLTFLoader assigns them. */
function fakeLoader(): GLTFLoader {
  const mats = Object.entries(TEXTURE_SETS).map(([set, spec]) => {
    const m = new MeshStandardMaterial();
    m.name = set;
    m.userData = { set, px: 1024, packedB: spec.packedB ?? 'none' };
    if (spec.maps.includes('basecolor')) m.map = new Texture();
    if (spec.maps.includes('normal')) m.normalMap = new Texture();
    if (spec.maps.includes('orm')) m.aoMap = m.roughnessMap = m.metalnessMap = new Texture();
    return m;
  });
  return {
    parseAsync: () => Promise.resolve({ parser: { getDependencies: () => Promise.resolve(mats) } }),
  } as unknown as GLTFLoader;
}

describe('loadTexturePack', () => {
  test('exposes every set; sRGB base colour only; repeat wrap; anisotropy capped by the GPU', async () => {
    const sets = await loadTexturePack('high', {
      loader: fakeLoader(),
      data: new ArrayBuffer(0),
      maxAnisotropy: 4,
    });
    expect([...sets.keys()].sort()).toEqual(Object.keys(TEXTURE_SETS).sort());
    expect(loadedTexturePack()).toBe('2k');
    const ms = getTextureSet('mediastinal_surface');
    expect(ms?.packedB).toBe('fatThickness');
    expect(ms?.map?.colorSpace).toBe(SRGBColorSpace);
    expect(ms?.normalMap?.colorSpace).toBe(NoColorSpace);
    expect(ms?.orm?.colorSpace).toBe(NoColorSpace);
    expect(ms?.orm?.wrapS).toBe(RepeatWrapping);
    expect(ms?.orm?.anisotropy).toBe(4);
    expect(getTextureSet('inst_brushed')?.map).toBeNull();
    expect(getTextureSet('nope')).toBeUndefined();
    const all = packTextures(new Set());
    const want = Object.values(TEXTURE_SETS).reduce((n, s) => n + s.maps.length, 0);
    expect(all.size).toBe(want);
  });
});
