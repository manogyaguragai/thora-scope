// T824 procedural tissue detail (CONTEXT §8): one tileable RGBA8 DataArrayTexture built at load, one layer per family.
// Every layer: R,G = height gradient dH/du, dH/dv (0.5-centred, ±gradRange), B = albedo detail (0.5 = neutral),
// A = family mask (see FAMILY_MASK). Sizes in texels of one tile; "cells" are lattice/Voronoi cells per tile
// (integers, so every field wraps). Line widths are in texels. Look values tuned by eye vs the ref-frames.

/** Layer order of the array texture (index = GLSL `family`). */
export const FAMILIES = ['vessel', 'fat', 'pleura', 'lung', 'bronchus', 'blood'] as const;
export type Family = (typeof FAMILIES)[number];
/** What the A channel holds per family (B is always albedo detail; for blood B is the smear mask). */
export const FAMILY_MASK: Record<Family, string> = {
  vessel: 'vasa-vasorum capillaries',
  fat: 'capillaries along the lobule septa',
  pleura: 'sparse capillary network',
  lung: 'anthracotic dots (clustered on lobule borders)',
  bronchus: 'pinkish membranous patches with fine vessels (the rings are model geometry)',
  blood: 'dark clotted core of the smears',
};

/** Contour-line capillaries: |noise − 0.5| / |∇noise| < width → a meandering vessel line. */
export interface Capillaries {
  cells: number;
  octaves: number;
  widthPx: number;
}

export const tissueTex = {
  size: 256, // texels per layer side; ≈ 2.1 MB GPU incl. mips for 6 layers. Cold build (node): 256 ≈ 100 ms, 384 ≈ 230 ms
  seed: 824,
  gradRange: 24, // |dH/du| (tile units) stored at full scale; larger slopes clamp
  genBudgetMs: 150, // unit-test budget for the whole build
  worleyJitter: 0.75, // feature-point jitter (cell units); full jitter (1) breaks the 3×3 F2 → wedge artefacts
  triplanarSharpness: 4, // pow(|n|, k) blend weights: higher = narrower seams between projections
  // T991 (HILUM_SLICE_B §B2) shipped pack sets triplanar-projected in rest-pose object space (lobes, PV / PA trees).
  // Weights pow(|n|, sharpness), then each weight − weightCut (a plane below the cut costs no fetch; continuous).
  // planesByPack: the load-time variant per tier pack (define, fixed at load): 3 = full triplanar; 2 = the weakest
  // plane dropped (weights − min: continuous, 2 fetches per map: Low's 1k pack). Never switched at runtime.
  packTriplanar: {
    sharpness: 6,
    weightCut: 0.03,
    planesByPack: { '1k': 2, '2k': 3 } as Readonly<Record<string, 2 | 3>>,
    // T991b anti-repeat (3-plane variant only; per-look amount = uniform): a second sample of the set in a rotated,
    // rescaled, offset rest frame, blended in by low-frequency value noise of the rest position (soft ramp).
    layer2: {
      rotationDeg: [37, 23, 51] as const, // XYZ Euler of the second frame
      scale: 0.73, // its tiles relative to the first (non-integer: the two grids never line up)
      offset: [0.31, 0.57, 0.13] as const, // tiles
      noiseScale: 0.6, // noise cells per tile of the first sample
      ramp: [0.3, 0.7] as const, // smoothstep of the noise → blend (wide: no visible boundary)
    },
    // T991b lobule-line softening (ORM.B line mask): albedo × (1 + lift · (smoothstep(0, edge, B) − keep ·
    // smoothstep(edge, 1, B))) cancels part of the authored line darkening: flanks most, the core less → thinner.
    lineEdge: 0.25,
    lineKeep: 0.5,
    // T991c (QA-T991b): the authored lobule web broken in irregular patches (all tiers): where the noise mask (cells
    // per tile, smoothstep ramp ≈ 65–70 % coverage) is on, albedo × (1 + lineDark · ORM.B) cancels the line. lineDark
    // ≈ the set's measured line darkening per unit B (base colour 152 → 141 at B 0.77 ≈ 0.09) + the T991 line tint.
    // (Tried and dropped: taking the less-lined of two samples, filling line texels from a coarse mip: both drew the
    // web as pale / smeared bands.) The lines' grey-violet hue stays: a model-side texture fix (fainter lines).
    lineBreak: { cells: 1.6, ramp: [0.3, 0.5] as const, lineDark: 0.13 },
    mottleOctave2: 2.7, // second value-noise octave (× the look's mottle scale), weight 0.35
    // Wet micro-normal (the shared noise texture as clearcoat normal) triplanar in rest space: these meshes have no
    // UVs, so three's clearcoat map sampled one texel and the film read as satin.
    microTileM: 0.012,
  },
  vessel: {
    mottleCells: 4,
    mottleOctaves: 3,
    mottleAmp: 0.35,
    caps: { cells: 6, octaves: 3, widthPx: 1.6 } satisfies Capillaries,
    fineCaps: { cells: 16, octaves: 2, widthPx: 0.9 } satisfies Capillaries,
    fineWeight: 0.6,
    capHeight: 0.35, // capillaries stand slightly proud of the wall
  },
  fat: {
    cells: 7, // lobules per tile
    septaPx: 0.32, // septum half-width in F2−F1 (cell units); T901 0.08 (≈1.5–3 texels) read as hard outlines
    bulge: 0.35, // F2−F1 at which a lobule reaches full height
    centreBright: 0.3,
    centreFalloff: 0.7, // F1 (cell units) over which a lobule fades from bright centre to rim
    septaDark: 0.35,
    cellJitter: 0.12, // per-lobule brightness variation
    caps: { cells: 10, octaves: 2, widthPx: 1.1 } satisfies Capillaries,
    capsNearSepta: 0.25, // F2−F1 range around the septa where capillaries run
    // T901 soft mask (interim until stage B bakes textures): gate = smoothstep(0.5 ± gateSoft) of a low-frequency
    // fBm shifted by the lobule height; then a periodic box blur so capillaries fade in over several texels.
    gateCells: 3,
    gateSoft: 0.2,
    heightBlend: 0.3,
    maskGain: 2.5, // makes up the blur's loss of line peak
    maskBlurPx: 2,
    maskBlurPasses: 2,
  },
  pleura: {
    grainCells: [48, 6] as const, // anisotropic lattice → fibrous streaks along v
    grainOctaves: 3,
    grainAmp: 0.25,
    caps: { cells: 5, octaves: 3, widthPx: 1.0 } satisfies Capillaries,
    capsDensity: 0.7, // fraction of the capillary network kept (low-frequency gate)
    gateCells: 3,
    gateSoft: 0.1, // smoothstep half-width of the gate
  },
  lung: {
    cells: 9, // secondary lobules per tile
    edgePx: 0.06, // lobule border half-width in F2−F1
    edgeDark: 0.18, // T831: 0.35 outlined every lobule (honeycomb tiles)
    bulge: 0.25,
    mottleAmp: 0.35, // T831: 0.2; dusky mottling of the collapsed lobe
    mottleCells: 4,
    mottleOctaves: 2,
    dotCells: 32, // anthracotic dot candidate grid (8 texels per cell at size 256)
    dotKeep: 0.5, // candidates kept on a border (× dotFloor away from borders); T831 0.35
    dotFloor: 0.15,
    dotRadius: [0.08, 0.22] as const, // cell units; T831 [0.12, 0.3] read as blurry blobs close up
    dotBorderPx: 0.2, // F2−F1 range counted as "near a border" for clustering
  },
  bronchus: {
    grainCells: 32, // ivory cartilage grain
    grainOctaves: 3,
    grainAmp: 0.2,
    caps: { cells: 8, octaves: 2, widthPx: 1.0 } satisfies Capillaries,
    patchCells: 3,
    // smoothstep of a low-frequency fBm (+ heightBlend × grain) → membranous patch mask; T901 [0.45, 0.65] → wider
    patch: [0.36, 0.72] as const,
    patchTint: 0.35, // patch tint strength without a vessel (vessels: 1)
    heightBlend: 0.3, // T901: grain height shifts the patch edge → it fades in, no outline
    maskBlurPx: 2, // T901: periodic box blur radius (texels) of the mask (capillary lines → soft bands)
    maskBlurPasses: 2,
  },
  blood: {
    cells: 3,
    octaves: 3,
    warp: 0.15, // domain warp (tile units) → smeared streaks
    smear: [0.5, 0.62] as const, // smoothstep → soft smear/pool mask (B); T831 [0.56, 0.66] barely showed
    clot: [0.62, 0.72] as const, // smoothstep → dark core (A)
    height: 0.15,
  },
};
