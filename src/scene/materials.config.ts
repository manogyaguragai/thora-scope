// Look config (CONTEXT §8): per-tissue material params, shared noise, scope headlight. All look numbers live here.
// Colours are sRGB hex. Targets come from docs/REFERENCE_FRAMES.md "Sampled tissue colours" (mid-field values,
// slightly darkened because the ref values are lit + graded); tuned by eye against the ref-frames.
// T831: hilum structures are keyed off the model manifest (src/content/anatomy.json `structures`: tissue class, pulse
// weight, dissectable, hidden, step fields), so a new model version with the same names needs no code change.
import anatomyJson from '../content/anatomy.json' with { type: 'json' };
const { structures } = anatomyJson;
import type { Family } from './tissueTextures.config';

/** One manifest entry (docs/MODEL_INTEGRATION.md). `tissue` must be a TissueClass (unit-tested). */
export interface ManifestStructure {
  tissue: string;
  lobe?: string;
  group?: string;
  divideStep?: number;
  dissectStep?: number;
  clearStep?: number;
  removedAfterStep?: number;
  danger?: string;
  pulse?: number; // heartbeat pulse weight 0..1 (× look.pulse.amplitudeM)
  dissectable?: boolean;
  hidden?: boolean; // starts invisible (visibility, not material)
}
export const STRUCTURES: Readonly<Record<string, ManifestStructure>> = structures;

/** T824 procedural triplanar detail (tissueTextures.ts atlas layer), sampled in rest-pose object space (metres). */
export interface TissueDetail {
  family: Family;
  scale: number; // tiles per metre
  bump: number; // relief as a fraction of the tile size (keep fat/lung subtle: cobblestones at ≳ 0.01)
  albedo: number; // albedo modulation by the layer's B channel (± around 0.5)
  mask: number; // tint toward maskColor by the layer's A channel (capillaries / anthracotic dots)
  maskColor: string;
}

export interface TissueParams {
  /** Base albedo. With a baked map, retint ∈ [0,1] blends the map's hue toward this colour (map luminance kept as detail). */
  color: string;
  retint: number;
  mapLuma: number; // mean linear luminance of the class's baked maps / vertex colours (measured); detail = luma / mapLuma
  roughness: number;
  clearcoat: number; // §8: 0.7–1.0 for wet tissue
  clearcoatRoughness: number; // §8: 0.05–0.15
  microNormal: number; // clearcoat micro-normal (liquid film) strength
  wrap: number; // wrap-lighting amount (0 = Lambert)
  scatter: string; // red-shifted back-scatter colour near the terminator
  scatterStrength: number;
  rim: string; // fresnel rim colour
  rimStrength: number;
  speckle: number; // anthracotic black dots (needs UVs; UV-less meshes use `detail` instead)
  lobular: number; // lobular network darkening (needs UVs)
  veil?: number; // T831 thin membranes: alpha → 1 toward grazing angles (fresnel), transparent variants only
  opacity?: number; // overrides the glTF alpha for BLEND materials (default look)
  bakedMaps?: boolean; // false: drop the glTF colour/normal/roughness maps (broken bakes); default true
  env?: number; // × env-map reflections (scene.environmentIntensity overrides per-material intensity); default 1
  // Shade with the derivative normal where the rest-pose normal is wrong: true = look.normalFix edges, or own edges.
  // T831: applied only to meshes WITHOUT morph normals (position-only morphs keep stale rest normals).
  normalFix?: boolean | readonly [number, number];
  detail?: TissueDetail; // T824, default none (no extra texture fetches: uniform-gated)
  blood?: number; // T824 blood staining (look.blood) strength, default 0
  pack?: PackLook; // T989 shipped texture-pack set on the mesh's own UVs (replaces detail / blood / speckle)
  layer?: HilarLayerLook; // T990 hilar fascia / fill: per-vertex `_THICK` / `_VEIN_SHOW` look (always blended)
}

/**
 * T990 (HILUM_SLICE_B §B2): the two dissectable hilar layers that ship `_THICK` (0 on a vein … 1 fat beneath) and
 * `_VEIN_SHOW` (1 over a middle lobe vein). Drawn with the pre-built transparent variant from load (never toggled):
 * alpha = mix(alphaThin, alphaThick, smoothstep(look.hilarLayer.thickRamp, _THICK)) + veinAlpha · _VEIN_SHOW
 * + specAlpha · specular luma (a wet glint stays bright on a near-clear film). Smooth ramps only, no thresholds.
 */
export interface HilarLayerLook {
  kind: 'film' | 'fat';
  alphaThin: number;
  alphaThick: number;
  mapStrength: number; // pack base colour: 0 = plain tint … 1 = as authored
  roughMapStrength: number; // T990c: ORM.G roughness detail kept (0 = the set's mean, look.hilarLayer.ormGMean)
  mapSaturation: number; // T990b: pack base-colour hue kept (0 = its luminance only; its pink blobs are cut by UV seams)
  veinTint: string; // blue-grey tint over a middle lobe vein (× veinTintAmount · _VEIN_SHOW)
  veinTintAmount: number;
  veinAlpha: number;
  specAlpha: number;
  depthWrite: boolean; // film false (no holes punched in what lies behind), fat true (its own folds sort)
  renderOrder: number; // fill after the strands (layer 3), film after the fill
}

/**
 * T989 (HILUM_SLICE_B §B2): a look drawn from a shipped texture-pack set (texturePacks.ts) on the mesh's own UVs.
 * Albedo = the set's base colour as authored × TissueParams.color (a tint, palette-switchable; no retint / clamp);
 * normal map = relief; ORM: R occlusion (aoMap), G roughness (× TissueParams.roughness), B per `b`. No procedural
 * detail / blood / speckle on these surfaces: the shipped maps carry that. Uniform-gated (one shared patch).
 */
export interface PackLook {
  /** Pack set name; omitted = the same look without maps (B = bFallback), e.g. a plain edge next to the set. */
  set?: string;
  b: 'fatThickness' | 'height' | 'lobules';
  bFallback: number; // B where the material has no ORM map
  normalScale: number;
  aoIntensity: number;
  // fatThickness (0 thin … 1 thick): back-scatter × mix(scatterThin, 1, B), wrap × mix(wrapThin, 1, B) (thicker fat
  // = softer terminator, more glow), albedo × mix(1, warm, warmAmount · B) (thicker = warmer). Continuous, no masks.
  scatterThin?: number;
  wrapThin?: number;
  warm?: string;
  warmAmount?: number;
  // height: albedo × (1 + heightAlbedo · (B − heightMean)): mild cavity shading (the normal map carries the relief).
  heightAlbedo?: number;
  heightMean?: number;
  // T1017 (gate critic T992: crimson surface vessels) UV sets: saturation of the base colour's RED hues only (weighted
  // by a smooth ramp on the map's g / r, look.packRedHue; the yellow fat keeps its hue). 1 / omitted = as authored.
  redSaturation?: number;
  // T1017 strip UVs (middle lobe veins, V along the vessel): the relief / height / colour detail fades to flat over this
  // many V units at both V ends (the end caps sit on the end V and drew the strip map as a radial asterisk).
  stripFadeV?: number;
  // T991: > 0 = the set is triplanar-projected in REST-POSE object space at this tile size (m) instead of the mesh's
  // UVs (meshes shipped without UVs: lobes, PV / PA trees). Load-time variant (TISSUE_TRIPLANAR define).
  tileM?: number;
  // T991 lobules (ORM.B = lobule lines + speckle): albedo × mix(1, tint, amount · B), tint / amount blended from
  // `collapsed` to `inflated` by the lobe's inflation (1 − its collapse_<lobe> influence; a per-mesh uniform).
  lines?: { collapsed: string; collapsedAmount: number; inflated: string; inflatedAmount: number };
  variation?: TriplanarVariation; // T991b triplanar only
}

/** T991b (QA-T991): breaks the shipped tile's regularity and plastic sheen on the triplanar surfaces (uniforms). */
export interface TriplanarVariation {
  lineLift: number; // albedo gain on the lobule lines (ORM.B) cancelling part of their darkening (tissueTextures.config)
  saturation: number; // 1 = as authored
  mottle: number; // ± albedo by low-frequency rest-position value noise
  mottleCells: number; // noise cells per tile
  roughnessVariation: number; // ± roughness by the same noise (wet / matte patches)
  antiRepeat: number; // 0 … 1: second rotated / rescaled sample blended by noise (3-plane variant only)
  lineBreak?: number; // T991c 0 … 1: the lobule web broken in noise patches (needs antiRepeat > 0)
  roughMap?: readonly [number, number]; // T991c ORM.G kept (0 = the set's mean), that mean; default as authored
}

// T824 detail presets (scales from anatomy: vessel capillary net ≈ 3 mm cells, fat lobules ≈ 5 mm, lung secondary
// lobules ≈ 1.3 cm, pleural grain ≈ 5 cm tiles).
const vesselDetail = {
  family: 'vessel',
  scale: 50,
  bump: 0.003,
  albedo: 0.25,
  mask: 0.55,
  maskColor: '#5a0c1c',
} as const satisfies TissueDetail;
const pleuraDetail = {
  family: 'pleura',
  scale: 20,
  bump: 0.002,
  albedo: 0.25,
  mask: 0.45,
  maskColor: '#9a1c24',
} as const satisfies TissueDetail;
const lungDetail = {
  family: 'lung',
  scale: 12,
  bump: 0.0008, // T831: 0.0015 creased every lobule border into a honeycomb close up
  albedo: 0.15,
  mask: 0.4,
  maskColor: '#201418',
} as const satisfies TissueDetail;
// T831 vessel walls: arteries thick + pale with fine red vasa vasorum; veins thin-walled, darker, fewer visible vasa.
const arteryDetail = { ...vesselDetail, mask: 0.3, maskColor: '#a8202c' } as const satisfies TissueDetail;
const veinDetail = {
  ...vesselDetail,
  bump: 0.002,
  albedo: 0.3,
  mask: 0.12, // T831: 0.3 read as dark cracks close up
  maskColor: '#3a0818',
} as const satisfies TissueDetail;

// T989 mediastinal_surface set: ORM.B = fat thickness (measured on the master: mean 0.98 over fat, thinner over the
// SVC / phrenic / pericardial patches); ORM.G 0.17–0.47 (mean 0.36); base colour fat mean #e8b465.
const mediastinalPackBase = {
  b: 'fatThickness',
  bFallback: 0.98,
  normalScale: 1,
  aoIntensity: 1,
  scatterThin: 0.3,
  wrapThin: 0.4,
  warm: '#ffe2c0',
  warmAmount: 0.1, // 0.15 × #ffd2a0 read orange (#e7a56c on screen vs 01:17 #F8C899)
} as const satisfies PackLook;
// T989 vein_wall set: ORM.B = height (mean 0.19 measured), ORM.G 0.26–0.44 (mean 0.30).
const veinWallPack = {
  set: 'vein_wall',
  b: 'height',
  bFallback: 0.19,
  normalScale: 0.4, // T1017 (critic T992): 0.8 drew lacquer stripes along the strip
  aoIntensity: 1,
  heightAlbedo: 0.3,
  heightMean: 0.19,
} as const satisfies PackLook;

// T990 hilar_fill_tissue set: ORM.B = height (mean 0.48 measured on the master), ORM.G 0.22–0.49 (mean 0.38); base
// colour mean #e9c698 (pale fat).
const hilarFillPack = {
  b: 'height',
  bFallback: 0.48,
  normalScale: 1,
  aoIntensity: 1,
  heightAlbedo: 0.3,
  heightMean: 0.48,
} as const satisfies PackLook;

// T991 triplanar sets (rest-pose object space; HILUM_SLICE_B §B2). lung_pleura: ORM.B = lobule lines + speckle (mean
// 0.04, lines ≈ 0.35+), ORM.G mean 0.29, base mean #c58997 (mauve-pink); about 60 mm per tile. The normal map's
// grooves read crack-like at full strength (HANDOVER_v10 §16 renders): normalScale kept moderate.
const lungPleuraPack = {
  set: 'lung_pleura',
  b: 'lobules',
  bFallback: 0,
  // T991b/c: 0.35 / 0.25 / 0.15 / 0.1 / 0.06: the set's normal map is the lobule web (grooves); any strength under the
  // wet sheen drew it as a pale polygon web. Relief now comes from the model (≈ 1 mm) + the wet micro-normal.
  normalScale: 0,
  aoIntensity: 1,
  tileM: 0.06,
  // Collapsed (airless) lobe: lobule lines a touch darker mauve-grey; inflated: faint, pinker. (T991: 0.5 × #806878
  // read as dark ink; T991b: 0.35 still a hex grid with lineLift.)
  lines: { collapsed: '#a08c9c', collapsedAmount: 0.08, inflated: '#f0c8cc', inflatedAmount: 0.05 },
  // T991b (QA-T991, 001 Real refs: mottled mauve-pink, many small wet glints, no dark lobule grid): fine, faint lines;
  // dusky patches ≈ 40 mm; wet / matte variation; a second rotated sample so the 60 mm tile never reads as a grid.
  variation: {
    lineLift: 0.06, // T991c: 0.12 + the sheen read as pale bands
    saturation: 0.8,
    mottle: 0.14,
    mottleCells: 1.5,
    roughnessVariation: 0.35,
    antiRepeat: 1,
    lineBreak: 1,
    roughMap: [0.2, 0.294] as const, // lung_pleura ORM.G mean 0.294 (lines ≈ 0.22: glossy bands)
  },
} as const satisfies PackLook;
// vein_wall on the PV tree at its strip scale (40 mm per tile); artery_wall (ORM.B height mean 0.21, ORM.G mean 0.44,
// base mean #d8adaf: pale pinkish-white, matte) at the same scale.
const vesselVariation = {
  lineLift: 0,
  saturation: 1,
  mottle: 0.06,
  mottleCells: 2,
  roughnessVariation: 0.2,
  antiRepeat: 1,
} as const;
const veinTreePack = {
  ...veinWallPack,
  tileM: 0.04,
  variation: vesselVariation,
} as const satisfies PackLook;
const arteryTreePack = {
  set: 'artery_wall',
  b: 'height',
  bFallback: 0.21,
  // T991b: 0.6 read as a plain tube; T1017 (critic T992): 1 + heightAlbedo 0.6 read as wood grain → pale, matte
  normalScale: 0.5,
  aoIntensity: 1,
  heightAlbedo: 0.2,
  heightMean: 0.21,
  tileM: 0.04,
  variation: vesselVariation,
} as const satisfies PackLook;

const wet = {
  retint: 1,
  mapLuma: 0.25,
  roughness: 0.55,
  clearcoat: 0.9,
  clearcoatRoughness: 0.08,
  microNormal: 0.2,
  wrap: 0,
  scatter: '#000000',
  scatterStrength: 0,
  rim: '#ffffff',
  rimStrength: 0.06,
  speckle: 0,
  lobular: 0,
};
const bronchus = {
  ...wet,
  color: '#eed8b8', // T823
  bakedMaps: false,
  roughness: 0.55,
  clearcoat: 0.8,
  clearcoatRoughness: 0.08, // T823
  microNormal: 0.6, // T823
  env: 0.5, // T823
  normalFix: true,
  // T831: the cartilage rings are model geometry; the detail adds ivory cartilage grain + pinkish membranous patches
  // with fine vessels between the rings.
  detail: {
    family: 'bronchus',
    scale: 50,
    bump: 0.003,
    albedo: 0.25,
    mask: 0.35,
    maskColor: '#c87c78',
  } as const,
};
const subsurface = { wrap: 0.5, scatter: '#ff3020', scatterStrength: 1.2 };
// Teaching palette = STS colours (ADR-014): pulmonary artery blue, pulmonary vein red, systemic veins navy; no baked
// maps on hilar structures (their dark streaky bakes read as grey chrome), low env. REALISTIC below (ADR-013).
const veinBase = {
  ...wet,
  color: '#a0323a', // T901: duller maroon-red (T831 STS #b8282c read glossy vinyl). Surgeon to confirm vein colour.
  bakedMaps: false,
  roughness: 0.5, // T901: 0.45
  // T901 (HILUM_SLICE_A §A1): a thin wet film, not vinyl (T823 0.9 / 0.1 read as thick glossy plastic). Kept > 0:
  // clearcoat 0 would drop the USE_CLEARCOAT define (a new program).
  clearcoat: 0.3,
  clearcoatRoughness: 0.35,
  microNormal: 0.3,
  env: 0.15, // the RoomEnvironment's hard-edged boxes mirrored as grey bands
  // T831: thin wall, the dark blood glows through toward the terminator (arteries: thick, opaque)
  wrap: 0.3,
  scatter: '#5a0a24',
  scatterStrength: 0.8,
  normalFix: true,
  rim: '#ffb0a0',
  rimStrength: 0.1,
};
// T989 mediastinal_surface: the fat surface from its shipped set; wet film per the fat look (clearcoat + micro-normal).
const mediastinalFat = {
  ...wet,
  ...subsurface,
  color: '#ffffff', // tint × the set's authored colours
  retint: 0,
  mapLuma: 1,
  bakedMaps: false,
  roughness: 1, // × ORM.G
  clearcoat: 1,
  clearcoatRoughness: 0.06,
  microNormal: 0.6,
  wrap: 0.6,
  scatter: '#ff7a20',
  scatterStrength: 1,
  env: 0.5,
  rim: '#fff0e0',
  rimStrength: 0.08,
  // T1017 (critic T992): its surface vessels read crimson → −30 % saturation on the red hues
  pack: { ...mediastinalPackBase, set: 'mediastinal_surface', redSaturation: 0.7 },
};

// T991 drawn looks of the triplanar meshes (MESH_LOOK). Their former procedural vessel / lung detail is gone (the
// shipped maps carry it); the vessel trees keep their blood staining. color = tint × the set (realistic in REALISTIC).
const lobePleura = {
  ...wet,
  ...subsurface,
  color: '#e0e4e6', // teaching: a touch greyer than the set (lighter than the plum vein / pleura)
  retint: 0,
  mapLuma: 1,
  bakedMaps: false,
  roughness: 1.4, // × ORM.G (mean 0.29) ≈ the collapsedLung 0.4
  // T991c (QA-T991b, 001 Real 00152: broad milky moist sheen): a full clearcoat, broader lobe (0.06 gave only
  // sub-pixel glints under the coaxial headlight), gentler micro-normal so the sheen stays in broad patches, more env.
  // T1017 (critic T992): broad moist patches off-axis: smoother micro-normal (0.35), broader lobe (0.2), more env (0.45)
  clearcoat: 1,
  clearcoatRoughness: 0.3,
  microNormal: 0.15,
  scatterStrength: 0.6,
  normalFix: [0.88, 0.97] as const,
  env: 0.65,
  rim: '#ffd0e0',
  rimStrength: 0.1,
  pack: lungPleuraPack,
};
const veinTree = {
  ...veinBase,
  color: '#ff5c58', // as mlVein: × the vein_wall mean ≈ the vein class red
  retint: 0,
  mapLuma: 1,
  roughness: 2, // × ORM.G (mean 0.30) ≈ 0.6
  // T991b (QA-T991): dull plum, not a glossy tube (satin clearcoat; clearcoat stays > 0: no define change)
  clearcoat: 0.15,
  clearcoatRoughness: 0.55,
  env: 0.1,
  pack: veinTreePack,
  blood: 0.45,
};
const arteryTree = {
  ...wet,
  color: '#4687ff', // teaching STS blue × the pale set ≈ the artery class #3a5ac8
  retint: 0,
  mapLuma: 1,
  bakedMaps: false,
  roughness: 1.5, // × ORM.G (mean 0.44) ≈ 0.66 (T1017: 1.15 ≈ 0.5, matte wall wanted)
  clearcoat: 0.3,
  clearcoatRoughness: 0.5, // T1017: 0.4

  microNormal: 0.3,
  env: 0.15,
  normalFix: true,
  rim: '#c0d0ff',
  rimStrength: 0.12,
  pack: arteryTreePack,
  blood: 0.45,
};

export const TISSUES = {
  collapsedLung: {
    ...wet,
    ...subsurface,
    color: '#b09098', // T807b: greyer + lighter than the plum vein / pleura (3-way luma gap at the step-3 pose)
    // T854 history: mean luma of the v3 colours once baked into the v8 lobes' vertex colours (textureTransfer,
    // retired with v10 / Q17: the lobes now ship no map or vertex colours, so this only applies again if one returns).
    // T991: the right lobes are DRAWN with lobePleura (MESH_LOOK); this class stays their picking / anatomy class.
    mapLuma: 0.36,
    roughness: 0.4,
    microNormal: 0.8, // T111: breaks the env reflection into wet glints (frames: many small sharp highlights)
    scatterStrength: 0.6, // T807b: less red back-scatter → greyer than the plum vein / pleura
    // T807b/T818: position-only morphs keep rest normals → dark bands at collapse/retract poses. T831: skipped per mesh
    // when the mesh ships morph normals (manifest models do).
    normalFix: [0.88, 0.97],
    env: 0.3, // T807: grazing lobe surfaces mirrored the env room as silver bands close up
    clearcoatRoughness: 0.06, // T831: glossy visceral pleura
    rim: '#ffd0e0',
    rimStrength: 0.1,
    // Lobules + anthracotic dots (UV-free, unlike speckle/lobular). T854: subtler (mask 0.55, albedo 0.15).
    detail: { ...lungDetail, mask: 0.45, albedo: 0.25 },
  },
  ventilatedLung: { ...wet, ...subsurface, color: '#e0a098', roughness: 0.45, detail: lungDetail },
  mediastinalFat,
  lobePleura,
  veinTree,
  arteryTree,
  // T989 Q16: what is left of the base mediastinal_fat_ct beyond mediastinal_surface takes the same fat look without
  // maps (colour = the set's fat mean, roughness = its ORM.G mean, B = thick fat), so its edge has no colour step.
  mediastinalFatEdge: {
    ...mediastinalFat,
    color: '#e8b465',
    roughness: 0.36,
    pack: mediastinalPackBase,
  },
  fat: {
    ...wet,
    ...subsurface,
    color: '#f2c896', // T823: paler (#f0c068 read flat orange-yellow)
    retint: 0.8, // T823
    mapLuma: 0.4,
    roughness: 0.4,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    microNormal: 0.8,
    lobular: 0.15, // T846: 0.3 + the detail cells read as cobblestones; real fat lobules are small and soft
    scatter: '#ff7a20',
    detail: { family: 'fat', scale: 90, bump: 0.0015, albedo: 0.12, mask: 0.3, maskColor: '#b02818' }, // T846: smaller, softer lobules
    blood: 0.2, // seen through the translucent pericardium, more reads as purple bruising
  },
  vein: {
    ...veinBase,
    detail: veinDetail,
    blood: 0.45, // T824: hilar vessels carry smears in the refs (03:52); T831 0.25 was invisible
  },
  // T989: the middle lobe veins (trunk, V4, V5; MESH_LOOK) from the shipped vein_wall set on their strip UVs (U around,
  // V along, 40 mm per tile as shipped); the vein chain shader moves the vertices, the UVs ride along. color = tint
  // (teaching: STS red; realistic: blue-grey, REALISTIC below).
  mlVein: {
    ...veinBase,
    color: '#ff5c58', // × the set mean ≈ the vein class red
    retint: 0,
    mapLuma: 1,
    roughness: 2, // × ORM.G (mean 0.30) ≈ 0.6 (T991b: 1.6 ≈ the vein class 0.5 read glossy)
    clearcoat: 0.15, // T991b (QA-T991): the glossy purple tube with a hot spot (clearcoat 0.3 / 0.35)
    clearcoatRoughness: 0.2, // T1017 (critic T992): a thin wet film (0.55 read as a dull satin lacquer)
    env: 0.1,
    pack: { ...veinWallPack, stripFadeV: 0.04 }, // T1017: ≈ 1.6 mm at 40 mm per tile (cap asterisk)
  },
  svc: {
    ...wet,
    color: '#3a4688', // T831: systemic veins STS blue, darker than the PA so the two stay apart
    bakedMaps: false,
    clearcoat: 0.3, // T901: wet film, not vinyl (T823 0.8 / 0.12)
    clearcoatRoughness: 0.35,
    env: 0.15, // the RoomEnvironment's hard-edged boxes mirrored as grey bands
    wrap: 0.3,
    scatter: '#3a0a2a',
    scatterStrength: 0.6,
    normalFix: true,
    rim: '#c0c8ff',
    rimStrength: 0.08,
    detail: veinDetail,
  },
  artery: {
    ...wet,
    color: '#3a5ac8', // T831 STS blue
    bakedMaps: false,
    roughness: 0.5,
    // T901: wet film, not lacquer (T823/T831 0.8 / 0.14); a touch more satin than the vein (thicker wall).
    clearcoat: 0.3,
    clearcoatRoughness: 0.4,
    microNormal: 0.3,
    env: 0.15, // the RoomEnvironment's hard-edged boxes mirrored as grey bands
    normalFix: true,
    rim: '#c0d0ff',
    rimStrength: 0.12,
    detail: arteryDetail,
    blood: 0.45, // T824: hilar vessels carry smears in the refs (03:52); T831 0.25 was invisible
  },
  aorta: { ...wet, color: '#d8a090', roughness: 0.5, detail: arteryDetail },
  bronchus,
  nerve: {
    ...wet,
    color: '#ecc848', // T831 STS yellow
    bakedMaps: false,
    roughness: 0.4,
    clearcoat: 1,
    clearcoatRoughness: 0.06, // glossy epineurium
    env: 0.5,
    rimStrength: 0.15,
    normalFix: true,
    detail: { ...pleuraDetail, scale: 60, mask: 0.3 }, // fibres + a small accompanying vessel
  },
  lymphNode: {
    ...wet,
    color: '#6a5c78', // T831 STS grey-purple
    bakedMaps: false,
    roughness: 0.6,
    clearcoat: 0.7,
    clearcoatRoughness: 0.15,
    env: 0.4,
    blood: 0.3,
    normalFix: true,
    // T831: lobulation + anthracotic dots via the UV-free lung family at node scale (≈ 3 mm lobules)
    detail: { family: 'lung', scale: 40, bump: 0.003, albedo: 0.25, mask: 0.75, maskColor: '#141014' },
  },
  // T831 manifest soft tissue (cautery-dissectable, manifest `dissectable`): glTF BLEND sheets → pre-built
  // transparent variants at load; `veil` makes them read as a membrane (milky at grazing angles).
  pleuraHilum: {
    ...wet,
    color: '#d8c4c4', // faintly milky pink-grey: the hilar vessels show through (#f2e2de read as white paper)
    bakedMaps: false,
    roughness: 0.3,
    clearcoat: 1,
    clearcoatRoughness: 0.05, // glistening
    microNormal: 0.4,
    env: 0.35,
    opacity: 0.18,
    veil: 0.35,
    rimStrength: 0.18,
    // fibrous grain + fine capillaries
    detail: { family: 'pleura', scale: 45, bump: 0.002, albedo: 0.2, mask: 0.4, maskColor: '#b01c26' },
    blood: 0.5,
  },
  // T990 hilar_fill_tissue (layer 2, MESH_LOOK): fat from the shipped set (ORM.B height, 4× tiled UVs), opaque only in
  // proportion to `_THICK` (clear where the sheet lies on a vein: the vein shows; opaque over the artery / bronchus).
  hilarFat: {
    ...mediastinalFat,
    // The set's pink connective blobs are cut by the sheet's UV seams into stepped patches: the map gives luminance
    // detail only (mapSaturation, mapStrength); the tint gives the set's pale fat yellow (mean #e9c698 on the master).
    color: '#f4d8a4', // T1017 (critic T992: wax) warmer yellow fat (#f2cf86 read saturated orange); T990c #ffe4b4 (with the near-clear film the fat no longer reads through a milky veil)
    roughness: 1.2, // × ORM.G (set mean 0.38) ≈ 0.46
    // T990c: low relief / cavity shading: the sheet's UV islands meet at different scale and direction, so a strong
    // normal / height term drew the island outlines as blocky patches.
    // T1017: a little cavity shading back (0) so the lobules read (the UV-island patches come back with it: kept low)
    pack: { ...hilarFillPack, set: 'hilar_fill_tissue', normalScale: 0.35, heightAlbedo: 0.1 },
    layer: {
      kind: 'fat',
      alphaThin: 0, // clear over a vein: the film alone covers it
      alphaThick: 1,
      mapStrength: 0.6, // T1017 (critic T992: wax): lobulated detail; T990c 0.3 hid the UV-island tone patches
      mapSaturation: 0.1,
      roughMapStrength: 0.3,
      veinTint: '#6c7488',
      veinTintAmount: 0,
      veinAlpha: 0,
      specAlpha: 0,
      depthWrite: true,
      renderOrder: 1,
    },
  },
  // T990 mediastinal_pleura_hilum (layer 1, MESH_LOOK): the hilar fascia, a thin pale glistening film sharing the
  // fill's base colour at low strength; nearly clear over the veins (`_THICK` 0), a milky veil over the fat.
  hilarFilm: {
    ...wet,
    color: '#f6eeea',
    retint: 0,
    mapLuma: 1,
    bakedMaps: false,
    roughness: 0.5, // × ORM.G
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    microNormal: 0.5,
    env: 0.4,
    rim: '#ffffff',
    rimStrength: 0.12,
    pack: {
      ...hilarFillPack,
      set: 'hilar_fill_tissue',
      normalScale: 0.5,
      aoIntensity: 0.3,
      heightAlbedo: 0.1,
    },
    layer: {
      kind: 'film',
      // T990c: near-uniform (the fascia is equally thin everywhere; the fat beneath gives the opacity). A 0.05 → 0.3
      // step drew `_THICK`'s per-vertex stair-steps on the coarse stretched triangles as blocky patches.
      alphaThin: 0.06,
      alphaThick: 0.1,
      mapStrength: 0.25,
      mapSaturation: 0.15,
      roughMapStrength: 0.3,
      veinTint: '#7c8498',
      veinTintAmount: 0.3,
      veinAlpha: 0.03,
      specAlpha: 1,
      depthWrite: false,
      renderOrder: 2,
    },
  },
  connective: {
    ...wet,
    ...subsurface,
    color: '#f0d4c8', // T831: pale areolar strands (T823 #e8b0a0)
    retint: 0.6,
    mapLuma: 0.5,
    roughness: 0.4,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    opacity: 0.7, // slightly translucent strands (T807/T823 sheet: 0.55)
    veil: 0.4,
    detail: { ...pleuraDetail, scale: 90, mask: 0.3 }, // fine fibres
    blood: 0.75, // T824: blood-tinged in the refs (03:52, 04:29)
  },
  pericardium: {
    ...wet,
    color: '#8a7cc0', // T810: lavender after the warm grade (01:01); #9a7090 read tan and collided with the SPV
    bakedMaps: false, // T807: its baked streaks read as grey chrome close up
    clearcoat: 1,
    clearcoatRoughness: 0.06, // T831: glossy fibrous sac
    env: 0.4,
    rim: '#c8c0ff',
    rimStrength: 0.12,
    detail: { ...pleuraDetail, scale: 30, mask: 0.25 },
  },
  heart: { ...wet, ...subsurface, color: '#8a3a3c', mapLuma: 0.1 },
  pleuraWall: {
    ...wet,
    color: '#9c8494', // T810: mauve-grey so the SPV is the only plum; T807c (#946084): glossy lavender pleura (05:21); still lighter than the plum vein, darker than the lung
    retint: 1,
    bakedMaps: false, // T111: its baked maps have patchy islands (crimson/grey blotches); plain violet matches 04:29
    mapLuma: 0.5,
    opacity: 1, // T111: opaque variant; at 0.75 the crimson muscle showed through as blotches
    clearcoat: 1,
    clearcoatRoughness: 0.07,
    rim: '#c8c0ff', // T807c: subtle lavender sheen at grazing angles
    rimStrength: 0.1,
    detail: pleuraDetail, // fibrous grain + fine intercostal capillaries (§8)
    blood: 0.15,
  },
  muscle: { ...wet, color: '#8a3a40', retint: 0.7, mapLuma: 0.07 },
  esophagus: { ...wet, color: '#b07068' },
  bone: {
    ...wet,
    color: '#e6d8cc', // pale ivory ribs (outside view; scope sees them through the pleura)
    roughness: 0.6,
    clearcoat: 0.7,
    clearcoatRoughness: 0.15,
    microNormal: 0.1,
  },
  skin: {
    ...wet,
    color: '#a86a4c', // T801: '#c89878' read as cream under the outside auto-exposure
    roughness: 0.8,
    clearcoat: 0.2,
    clearcoatRoughness: 0.15,
    microNormal: 0,
    rimStrength: 0,
  },
  trocar: {
    ...wet,
    color: '#38383c', // T961: #1c1c1e → lighter grey: the sleeve's tube wall + bore read from outside
    roughness: 0.35,
    clearcoat: 0.7,
    clearcoatRoughness: 0.15,
    microNormal: 0,
    rimStrength: 0,
  },
} satisfies Record<string, TissueParams>;

export type TissueClass = keyof typeof TISSUES;

/** T826 colour palettes (ADR-013). TISSUES holds the Teaching values; REALISTIC overrides only what differs. Every
 *  palette field is a uniform / material.color (setPalette never compiles). */
export const PALETTES = ['realistic', 'teaching'] as const;
export type Palette = (typeof PALETTES)[number];
export type PaletteParams = Pick<TissueParams, 'color' | 'retint' | 'rim' | 'scatterStrength'> & {
  blood: number;
};
// Footage-true targets (docs/REFERENCE_FRAMES.md sampled colours, darkened like TISSUES: the refs are lit + graded).
export const REALISTIC: Partial<Record<TissueClass, Partial<PaletteParams>>> = {
  collapsedLung: { color: '#a06e7c' }, // dusky pink-grey (04:29 #BC7B84; T831 #aa7682 read bright pink close up)
  fat: { color: '#f0c880' }, // rich yellow (01:17 #F8C899)
  // T846b: blood film + red back-scatter cut on the realistic vessels (they read crimson / saturated close up).
  // T884 (critic S8): #56506a read lavender plastic → plum toward 01:01 #64324A (darkened: lit + graded on screen).
  // T901 (§A1): dull blue-grey maroon, sampled Hilum slice refs (docs/REFERENCE_FRAMES.md "Hilum slice 2026-11-19":
  // 003 #722E4D / #85455D, LapSim 001 #5D4246), darkened like the rest; rim greyed (T872 #4a3850 / #d8c4e0 read
  // saturated violet vinyl). Surgeon to confirm vein colour.
  vein: { color: '#4c3a44', rim: '#c4bcc4', blood: 0.06, scatterStrength: 0.2 }, // T872 history: #200a18 → #4a3850 (01:01 #64324A)
  // T989 blue-grey tint × the vein_wall set (mean #9f94ae) → ≈ #574a5e on screen before lighting (the vein class's
  // dull blue-grey plum). Surgeon to confirm vein colour.
  // T1017 (critic T992): darker, desaturated blue-plum (#8f848d ≈ #574a5e grey; #8a6086 ≈ #5a3a5e read vivid violet).
  mlVein: { color: '#7e6a84', rim: '#c4bcc4', scatterStrength: 0.2 },
  // T991: tint × the triplanar sets ≈ the classes they draw (lung #a06e7c; vein as mlVein; artery #c48a81).
  lobePleura: { color: '#d0cfd3' },
  veinTree: { color: '#8f848d', rim: '#c4bcc4', scatterStrength: 0.2, blood: 0.06 },
  // T991b: #e8ccbd × the pale set read cream under the headlight; darker salmon (≈ #b0705f before lighting)
  // T988c: closeup s6 measured S0.40 on screen (cap 0.35, garish orange-red): a near-neutral tint over the pink set
  // (grey-pink on screen), thinner blood film and less red back-scatter (as the realistic veins).
  arteryTree: { color: '#b8b4ae', rim: '#ecdcd8', blood: 0.03, scatterStrength: 0.25 },
  svc: { color: '#6e4a62', rim: '#e0c0d8' }, // preserved upper vein (05:21 #74455A)
  // T884 (critic S8): #c4a0a6 read pale white → salmon toward 03:52 #FF8F81 (saturation kept under closeup.spec's cap).
  // T890 (critic r2 C6): the pale-pink read was the T807 focus self-glow (now off in Guided); a touch warmer, the
  // saturation kept under closeup.spec's cap (#c8766c measured 0.43 on screen).
  artery: { color: '#b4aaa6', rim: '#ecdcd8', blood: 0.03, scatterStrength: 0.25 }, // muted salmon (03:52 under its blood film)
  bronchus: { color: '#ccae9c' }, // pale ivory-pink cartilage (03:18 #FFE8BF; T831 #eed4c4, T884 #e0c6b6 clipped to white close up)
  nerve: { color: '#cdbfac' }, // white-cream (01:01 #FFF1E0); T890 (C10): #f2ece0 read flat white close up
  lymphNode: { color: '#5e5048' }, // grey-brown, anthracotic speckle
  pericardium: { color: '#a07888', rim: '#f0d0e0' }, // glossy pale pink-lavender (01:01 #965C74)
  pleuraWall: { color: '#9a7282', rim: '#f0d0e0' }, // violet-pink chest wall (04:29 #87536D)
};
export function paletteParams(cls: TissueClass, p: Palette): PaletteParams {
  const t: TissueParams = TISSUES[cls];
  const r = p === 'realistic' ? REALISTIC[cls] : undefined;
  return {
    color: r?.color ?? t.color,
    retint: r?.retint ?? t.retint,
    rim: r?.rim ?? t.rim,
    scatterStrength: r?.scatterStrength ?? t.scatterStrength,
    blood: r?.blood ?? t.blood ?? 0,
  };
}

/** Manifest names with `flag`, e.g. every dissectable structure. */
const manifestWith = (pick: (s: ManifestStructure) => unknown): string[] =>
  Object.keys(STRUCTURES).filter((n) => pick(STRUCTURES[n] as ManifestStructure));
const exactly = (names: readonly string[]): RegExp => new RegExp(`^(${names.join('|')})$`);
const isClass = (c: string): c is TissueClass => c in TISSUES;

/** glTF node name → tissue class; first match wins: the manifest's `tissue` per structure, then name patterns for the
 *  non-manifest (base scene) meshes (CONTEXT §7.2 names). */
export const TISSUE_RULES: readonly [RegExp, TissueClass][] = [
  ...Object.entries(STRUCTURES).flatMap(([n, s]): [RegExp, TissueClass][] =>
    isClass(s.tissue) ? [[exactly([n]), s.tissue]] : [],
  ),
  [/^lung_/, 'ventilatedLung'],
  [/fat/, 'fat'],
  [/^(inferior_vena_cava|brachiocephalic_vein)/, 'svc'], // systemic veins
  [/^(aorta|brachiocephalic_trunk)$/, 'aorta'],
  [/^arteries_/, 'artery'],
  [/_nerve_/, 'nerve'],
  [/^heart_/, 'heart'],
  [/^parietal_pleura_wall$/, 'pleuraWall'],
  [/^(intercostal_muscles|chest_wall_muscle|diaphragm)$/, 'muscle'],
  [/^esophagus$/, 'esophagus'],
  [/^(rib_|spine|sternum|scapula|clavicula|costal_cartilages)/, 'bone'],
  [/^skin$/, 'skin'],
  [/^port_/, 'trocar'],
];
export const FALLBACK_TISSUE: TissueClass = 'connective';

/** T989: meshes DRAWN with another look than their anatomical class (tissueOf keeps the manifest / name class for
 *  picking, complications and tests): the shipped texture-pack surfaces and the base fat that meets them (Q16). */
export const MESH_LOOK: Readonly<Record<string, TissueClass>> = {
  mediastinal_surface: 'mediastinalFat',
  mediastinal_fat_ct: 'mediastinalFatEdge',
  middle_lobe_vein: 'mlVein',
  middle_lobe_vein_V4: 'mlVein',
  middle_lobe_vein_V5: 'mlVein',
  mediastinal_pleura_hilum: 'hilarFilm', // T990
  hilar_fill_tissue: 'hilarFat', // T990
  // T991 triplanar pack looks (rest-pose object space)
  lung_upper_lobe_right: 'lobePleura',
  lung_middle_lobe_right: 'lobePleura',
  lung_lower_lobe_right: 'lobePleura',
  pulmonary_vein_tree: 'veinTree',
  pulmonary_artery_tree: 'arteryTree',
  middle_lobe_artery: 'arteryTree',
  middle_lobe_artery_A4: 'arteryTree',
  middle_lobe_artery_A5: 'arteryTree',
  // T1014: the thoracic face of the diaphragm is lined by parietal pleura. Drawn as raw muscle it read as a flat
  // saturated red cut-out where it meets the chest wall (practice step 1, inferior port, collapsed lobes).
  diaphragm: 'pleuraWall',
  // T1018: from the pleural cavity the heart is only ever seen through its sac. Drawn as raw 'heart' it read as a
  // flat saturated-red wall wherever the mediastinal surface does not cover it (explore close-ups behind the RML vein).
  heart_rest: 'pericardium',
};

/** T822: soft overlying layers the energised cautery opens (shader openings + coagulated rim): manifest `dissectable`
 *  + the base scene's chest-wall pleura. Anything else (lung, vessels, nerves …) only takes a subtle sear / char mark. */
export const DISSECTABLE = exactly([...manifestWith((s) => s.dissectable), 'parietal_pleura_wall']);

/** T831: manifest structures that start invisible (`hidden`, e.g. fat the procedure never needs). */
export const HIDDEN_AT_LOAD: readonly string[] = manifestWith((s) => s.hidden);

/** T842 heartbeat transmitted to every hilar vessel: weights for structures whose manifest entry has no `pulse` yet
 *  (veins subtle; the PA tree, RML arteries and pericardium carry theirs). The manifest wins once it lists them.
 *  Stumps share their parent's material, so they ride the parent's pulse. */
const PULSE_FALLBACK: Readonly<Record<string, number>> = {
  pulmonary_vein_tree: 0.25,
  middle_lobe_vein: 0.15,
  middle_lobe_vein_V4: 0.1,
  middle_lobe_vein_V5: 0.1,
};
/** T831 heartbeat pulse weight per manifest structure (0..1, × look.pulse.amplitudeM). */
export const PULSE: Readonly<Record<string, number>> = {
  ...PULSE_FALLBACK,
  ...Object.fromEntries(manifestWith((s) => s.pulse).map((n) => [n, STRUCTURES[n]?.pulse ?? 0])),
};

// Curated additions to the manifest-derived step focus (steps the manifest step fields do not cover).
const STEP_FOCUS_EXTRA: Readonly<Record<number, readonly string[]>> = {
  1: ['lung_middle_lobe_right'], // inspect: the lobe to remove
  2: ['middle_lobe_vein', 'phrenic_nerve_right'], // the pleura opens over the vein; the nerve is protected
  7: ['lung_middle_lobe_right'], // T844: the fissures around the lobe
  9: ['bronchial_tree'], // the stump under saline
};
const STEPS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
/**
 * T807: structures each procedure step is about. Drives the step-focus highlight, the focus-only labels and the scope
 * aim. T831: manifest structures whose divideStep / dissectStep / clearStep / removedAfterStep is the step, + extras.
 */
export const STEP_FOCUS: Readonly<Record<number, readonly string[]>> = Object.fromEntries(
  STEPS.map((step) => [
    step,
    [
      ...manifestWith((s) => [s.divideStep, s.dissectStep, s.clearStep, s.removedAfterStep].includes(step)),
      ...(STEP_FOCUS_EXTRA[step] ?? []),
    ],
  ]),
);

export const look = {
  /** Shared procedural noise (built once): RGB = micro-normal, A = cellular distance (speckle/lobules). */
  noise: {
    size: 256,
    seed: 1337,
    heightOctaves: 4,
    heightCells: 8, // lattice cells per tile, first octave
    heightAmp: 3, // finite-difference gain → normal steepness
    worleyCells: 12, // feature points per tile edge
    microTiling: 16, // texture repeats per UV unit (liquid film); lung UV unit ≈ 0.3 m (T111 measured)
    speckleTiling: 0.9, // × microTiling → ≈ 1.7 mm cells on the lung (T807b: 0.45 → 3.5 mm read as polka dots)
    lobularTiling: 0.225, // × microTiling → ≈ 8 mm lobules
    speckleEdge: [0.08, 0.04] as const, // smoothstep(a, b, F1): dot radius in cells (soft → hard), ≈ 0.1 mm
    speckleFloor: 0.25, // dot strength inside lobules (1 at borders)
    lobularEdge: [0.45, 0.8] as const, // smoothstep(a, b, F1): darkening toward cell borders
  },
  detailRange: [0.45, 1.8] as const, // retint detail (map luma / mapLuma) clamp: lifts baked dark lines, caps hot spots
  lumaWeights: [0.2126, 0.7152, 0.0722] as const,
  rimPower: 4,
  // T807 step-focus highlight (uniform-driven emissive rim on the step's STEP_FOCUS meshes; fades with the step).
  focus: {
    // A complementary tint (e.g. UI teal on plum) greys the vessel out, so the focus glows in its own colour
    // (self-illumination × albedo) plus a thin warm-white fresnel rim.
    color: '#fff2dc', // rim colour
    strength: 0.65, // rim emissive radiance at grazing angles
    self: 0.8, // emissive = albedo × self (keeps the structure's hue, lifts it above its neighbours)
    rimPower: 2, // T807c: wider rim so the outline stands out from the pink lung
    // Layers checkbox default on in these modes, off elsewhere. T890 (critic r2 C1): off in Guided too — its unlit
    // self term (albedo × self) flattened pale subjects (bronchus, phrenic, artery, specimen lobe) to white; the
    // walkthrough's own glow (highlight.ts) marks the subject there. The Layers checkbox still turns it on.
    modes: [] as readonly string[],
  },
  // T807: smoothstep(a, b, dot(vertex normal, derivative normal)): below a the shading uses the derivative normal.
  // T831: only on meshes without morph normals.
  normalFix: [0.2, 0.5] as const,
  // T807: polygon offset (factor, units) per node: pushes it behind coincident neighbours (z-fighting streaks close
  // up). GL state only, no program change. T807b: the RML entry went (its slope factor stair-stepped the lobe edges).
  depthBias: {
    pulmonary_artery_tree: [2, 1000], // the trees lose to coincident middle-lobe branch meshes at the joins
    pulmonary_vein_tree: [2, 1000],
    bronchial_tree: [2, 1000],
    // T843 (v8: 0.2–0.5 mm fissure gaps): units-only steps (no slope factor, see T807b) give touching lobes a fixed
    // depth order instead of z-fighting: RUL in front, then RML, then RLL.
    lung_middle_lobe_right: [0, 4],
    lung_lower_lobe_right: [0, 8],
    // T989 Q16: what is left of the base fat stays behind mediastinal_surface where the two meet (no flicker).
    mediastinal_fat_ct: [2, 1000],
  } as Readonly<Record<string, readonly [number, number]>>,
  // T826: Layers → Colours. `?palette=teaching|realistic` overrides the stored choice (tests).
  palette: {
    default: 'realistic' as Palette,
    storageKey: 'thorascope.palette',
    param: 'palette',
    labels: { realistic: 'Realistic', teaching: 'Teaching' } as Readonly<Record<Palette, string>>,
    hint: 'Teaching colours (STS): arteries blue, veins red, bronchus ivory, nerves yellow, nodes grey-purple',
  },
  // T831 heartbeat pulse (docs/MODEL_INTEGRATION.md decision 1): radial vertex push along the normal =
  // manifest `pulse` weight × amplitudeM × state.heartbeat (0 diastole … 1 systole). ponytail: uniform per mesh, no
  // distal fade along the tree; add a fade if thin intrapulmonary branches poke through the lobes.
  pulse: { amplitudeM: 0.0006 },
  /** X-ray: every mesh swaps to its transparent variant at this opacity … */
  xrayOpacity: 0.3,
  /** … except these classes (T847a: from outside, the chest wall + lung nearly vanish and the hilum stays opaque —
   *  ≥ 1 keeps the opaque variant — so it reads through the ribs; 0 new programs, only variant swaps). */
  xrayByClass: {
    skin: 0.05,
    muscle: 0.05,
    pleuraWall: 0.05,
    fat: 0.05,
    mediastinalFat: 0.05,
    mediastinalFatEdge: 0.05,
    bone: 0.07,
    collapsedLung: 0.12,
    ventilatedLung: 0.12,
    lobePleura: 0.12,
    pleuraHilum: 0.15,
    hilarFilm: 0.15,
    hilarFat: 0.15,
    connective: 0.15,
    artery: 1,
    vein: 1,
    mlVein: 1,
    veinTree: 1,
    arteryTree: 1,
    svc: 1,
    aorta: 1,
    bronchus: 1,
    lymphNode: 1,
    nerve: 1,
  } as Partial<Record<TissueClass, number>>,
  headlight: {
    color: '#fff4ea', // warm halogen/xenon
    // candela; inverse-square (decay 2) in metres. Lens → tissue is 5–13 cm in steps 2–3 (T900 raycast), ≈ 7× falloff.
    // T900 0.05 → 0.08: relative to the (now lower) scope fill, so the fill can't light the far cavity back up.
    intensity: 0.08,
    distance: 0, // no cutoff; inverse-square does the falloff
    decay: 2,
    // rad half-angle. T900 0.95/0.6 → 0.9/0.75; T900b → 0.8/0.8: tight, soft-edged fibre cone, full only near the
    // axis, ≈ 45 % at the frame's side edges and dark in the corners, so the off-axis field falls to dark purple.
    angle: 0.8,
    penumbra: 0.8,
  },
  // outsideIntensity: hemisphere intensity in the outside view (no headlight reaches the body there).
  // T823 0.04 → 0.07; T900 0.07 → 0.02: a flat fill lights near and far alike (the headlight does the work in scope).
  ambient: { sky: '#ffe0e0', ground: '#401018', intensity: 0.02, outsideIntensity: 0.3 },
  // T824 blood staining: tissueTextures 'blood' layer (B = smear, A = clot core) × TissueParams.blood.
  blood: { scale: 45, color: '#8a1014', clot: '#3a0608', roughness: 0.2 }, // smears are opaque on veils too; T831 20 → 45 (≈ 7 mm smears; 20 missed whole close-up views)
  // PMREM cavity env: reflections (T111: wet glints via micro-normal) + some diffuse fill. intensity = outside view;
  // T900 scopeIntensity: in the scope view its diffuse fill lit near and far alike, so it is low there.
  env: { intensity: 0.4, scopeIntensity: 0.08, sigma: 0.04 },
  // T900b artistic exposure falloff, scope view only (lights.ts → tissue shader): beyond startM from the lens all
  // outgoing tissue light (direct + ambient + env) × (startM / d)^exponent, on top of the headlight's inverse-square.
  // Lens → tissue is 5–13 cm, which inverse-square alone makes only ≈ 2.8 stops; the frames fall to dark purple at
  // depth (exposure locked on near tissue, tight fibre light). Near tissue (≤ startM) is untouched.
  scopeFalloff: { startM: 0.07, exponent: 2.6 }, // T961: 0.06 → 0.07, 2 → 2.6 (mid-hilum read one flat tone)
  // T900b silhouette softening (tissue shader, compile-time constants): veils fade to clear over the last
  // veilFeather of N·V instead of turning opaque edge-on; any normal facing away from the lens is bent back to minNv.
  edges: { veilFeather: 0.3, minNv: 0.25 }, // T961: veilFeather 0.15 → 0.3 (opened pleura read as cut glass)
  // T990 hilar layers: smoothstep edges on `_THICK` (layer alpha ramp; compile-time constants, smooth, no threshold).
  // edgeBreak: × (height − mean) added inside the per-vertex `_THICK` / `_VEIN_SHOW` steps (edges follow the lobules).
  // clearAlpha: a fat (depth-writing) fragment clearer than this is dropped, so a near-clear patch never hides the fat
  // folded behind it (invisible at that alpha: not a visible mask edge).
  // T1017 (critic T992: shard edges): alpha → 0 over the last edgeFeatherM of the layer's open boundary (geodesic
  // distance per vertex at load, up to edgeReachM; broken by edgeRimBreak × the `_THICK` step's term) and toward grazing
  // angles (film only: on the depth-writing fill it opened dark slits along every crease seen edge-on): × smoothstep(
  // filmGraze, N·V).
  hilarLayer: {
    thickRamp: [0.35, 0.95] as const, // T990b: ramp later + steeper
    edgeBreak: 1,
    clearAlpha: 0.02,
    ormGMean: 0.38,
    edgeFeatherM: 0.003,
    edgeReachM: 0.012,
    edgeRimBreak: 0.25, // × edgeBreak's term on the rim fade (1 tore the fade into hard-edged shreds)
    filmGraze: [0.02, 0.3] as const,
  },
  // T1017 PackLook.redSaturation weight: 1 − smoothstep(packRedHue, g / r of the base colour) (linear; vessel red ≈ 0.05,
  // fat yellow ≈ 0.55)
  packRedHue: [0.15, 0.4] as const,
  // T1017 PackLook.stripFadeV: the colour map at the strip ends is sampled with this mip bias (≈ its local mean)
  stripFadeBias: 6,
  // T999 (HILUM_SLICE_B §B4 "Dissection") the T998 UV masks in the hilar layer shader (compile-time constants; surgeon
  // to set). opened = smoothstep(open, m + 4m(1 − m)·(height·(ORM.B − mean) + noise·(n − ½))): the brush edge erodes
  // along fibres / lobules (ORM.B) and a little rest-space noise (noiseCells per metre, stretched × fibreStretch along
  // the line of pull); 0 and 1 are untouched (intact stays intact). Sheet: a thin wet rolled edge (rimWidth below
  // open[0]: rimRgb × rimMix, alpha ≥ rimAlpha, rimRoughness). Fat: the cut edge darkened by fatEdgeDark.
  // Tension (sheet + the fat it carries): vertices near an opened edge move up to pullMaxM along the line of pull
  // (the retract_hilum morph's mean direction) × the retract_hilum weight, away from the opening (mask taps pullReachM
  // ahead / behind). blurM: the mask is softened over this disc first (its own edge is ~0.3 mm steep).
  dissect: {
    open: [0.4, 0.62] as const,
    height: 2,
    noise: 1,
    noiseCells: 450,
    fibreStretch: 2.5, // T999c 4 → 2.5: fewer needle-like slits
    // T999c: soft torn-film rim on the smooth field (not the eroded one: that broke into hard shards), lower peak,
    // brightness along fibre streaks (streakCells per metre, streakStretch × along the pull; rimStreakFloor between)
    rimWidth: 0.25,
    rimRgb: [0.96, 0.94, 0.92] as const,
    rimMix: 0.5,
    rimAlpha: 0.4,
    rimRoughness: 0.12,
    rimStreakFloor: 0.35,
    streakCells: 900,
    streakStretch: 12,
    // T999c tension cue near a pulled edge (× retract_hilum × streaks): sheet whiter / denser, fat paler strands
    stretchMix: 0.8,
    stretchAlpha: 0.5,
    stretchFatLift: 0.7,
    fatEdgeDark: 0.3,
    // T999b fat under an opened sheet: deeper tint × windowRgb, roughness → windowRoughness (matte, no film sheen)
    windowRgb: [0.86, 0.76, 0.66] as const,
    windowRoughness: 0.85,
    // T999b 3 → 8 mm; T999c 10 mm over a 14 mm reach (3 taps a side): slope < 1, no folds
    pullMaxM: 0.01,
    pullReachM: 0.014,
    // T1002b: no spikes from the last strips of a nearly cleared field: the pull fades out as the mask round a
    // vertex (mean of the taps either side) goes from tensionFade[0] to [1] cleared, and the reflection weight
    // driving it is capped at tensionReflCap (a fully reflected lobe no longer stretches strips into needles).
    tensionFade: [0.45, 0.8] as const,
    tensionReflCap: 0.6,
    // T1002b: a mask texel at least solidOpen[1] cleared counts as open whatever its blurred disc says (seam strips).
    solidOpen: [0.6, 0.9] as const,
    blurM: 0.0015,
  },
} as const;
