// T986 (HILUM_SLICE_B §B1, Q12): the quality tier's KTX2 texture pack (tex_1k.glb / tex_2k.glb, built by
// scripts/build-packs.mjs: one material per manifest set, name = set, extras {set, px, packedB}; ORM in the
// occlusion + metallicRoughness slots). Parsed once at load with the main glb's GLTFLoader (its KTX2Loader is alive
// until both are parsed); the textures are kept, the throwaway materials dropped. Nothing is created after load.
// Materials (B2: T989–T991) read the sets via getTextureSet().
import { NoColorSpace, RepeatWrapping, SRGBColorSpace } from 'three';
import type { Material, MeshStandardMaterial, Texture } from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { TEXTURE_SETS } from '../content/anatomy';
import type { PackedB } from '../content/anatomy';
import { config } from '../core/config';
import type { TexturePackId } from '../core/config';
import type { QualityName } from '../core/quality';

/** One set's maps; null where the set ships no such map (e.g. inst_brushed has no base colour). */
export interface TextureSet {
  /** Base colour (sRGB). */
  map: Texture | null;
  normalMap: Texture | null;
  /** R occlusion, G roughness, B = packedB (linear). */
  orm: Texture | null;
  /** Edge (px) in this pack. */
  px: number;
  packedB: PackedB;
}

export interface TexturePackDeps {
  /** The main glb's loader (KTX2Loader attached and not yet disposed). */
  loader: GLTFLoader;
  /** Downloaded pack bytes (fetched in parallel with the main glb). */
  data: ArrayBuffer;
  /** renderer.capabilities.getMaxAnisotropy(). */
  maxAnisotropy: number;
}

const sets = new Map<string, TextureSet>();
let loadedPack: TexturePackId | null = null;

/** The pack a tier loads (config.quality.presets[tier].stageB.texturePack). */
export function texturePackFor(tier: QualityName): TexturePackId {
  return config.quality.presets[tier].stageB.texturePack;
}

/** URL of the tier's pack (the only pack it fetches). */
export function texturePackUrl(tier: QualityName): string {
  return config.texturePackUrl[texturePackFor(tier)];
}

/** Parse the tier's pack into the set map (once, at load). Throws if a manifest set or map is missing. */
export async function loadTexturePack(
  tier: QualityName,
  { loader, data, maxAnisotropy }: TexturePackDeps,
): Promise<ReadonlyMap<string, TextureSet>> {
  const url = texturePackUrl(tier);
  const gltf = await loader.parseAsync(data, url.slice(0, url.lastIndexOf('/') + 1));
  const mats = (await gltf.parser.getDependencies('material')) as Material[];
  const anisotropy = Math.max(1, Math.min(maxAnisotropy, config.quality.presets[tier].stageB.packAnisotropy));
  sets.clear();
  for (const m of mats as MeshStandardMaterial[]) {
    const spec = TEXTURE_SETS[m.name];
    if (!spec) continue;
    const set: TextureSet = {
      map: m.map,
      normalMap: m.normalMap,
      orm: m.roughnessMap ?? m.aoMap,
      px: Number((m.userData as { px?: number }).px) || 0,
      packedB: spec.packedB ?? 'none',
    };
    for (const map of spec.maps) {
      const t = map === 'basecolor' ? set.map : map === 'normal' ? set.normalMap : set.orm;
      if (!t) throw new Error(`texture pack ${url}: set ${m.name} has no ${map} map`);
      t.colorSpace = map === 'basecolor' ? SRGBColorSpace : NoColorSpace;
      t.wrapS = t.wrapT = RepeatWrapping;
      t.anisotropy = anisotropy;
    }
    sets.set(m.name, set);
    m.dispose(); // never rendered: only its textures are kept
  }
  for (const name of Object.keys(TEXTURE_SETS))
    if (!sets.has(name)) throw new Error(`texture pack ${url}: set ${name} missing`);
  loadedPack = texturePackFor(tier);
  return sets;
}

/** A set's textures from the loaded pack; undefined before load or for an unknown set. */
export function getTextureSet(name: string): TextureSet | undefined {
  return sets.get(name);
}

/** Every pack texture (upload stage: initTexture before "ready"). */
export function packTextures(out: Set<Texture>): Set<Texture> {
  for (const s of sets.values()) for (const t of [s.map, s.normalMap, s.orm]) if (t) out.add(t);
  return out;
}

/** Pack id parsed at load (null before). */
export function loadedTexturePack(): TexturePackId | null {
  return loadedPack;
}
