// T940 (HILUM_SLICE_A §A7) instrument contact shadow: analytic capsule occlusion + soft shadow from the scope light
// onto tissue, in the tissue shader. All values: tune by eye (qa/frames/HS/T940). Strengths are uniforms, so a quality
// tier (T950) can switch the effect off/on without a recompile; `capacity` is baked into the program at load.

/** Capsule radii / lengths for one instrument: a long thin shaft + a short fatter tip/jaw capsule. */
export interface CapsuleShape {
  /** Shaft radius (m). */
  shaftR: number;
  /** Shaft length back from the tip (m); only the part near tissue matters (occlusion falls off fast). */
  shaftLen: number;
  /** Tip / jaw radius (m). */
  tipR: number;
  /** Tip / jaw length back from the tip (m); the shaft capsule starts here. */
  tipLen: number;
}

export const contactShadowConfig = {
  /** Fixed capsule slots compiled into every tissue program (2 per instrument: shaft + tip). Never changed at runtime. */
  capacity: 8,
  /** Default on; setContactShadowEnabled(false) zeroes the strengths (uniform write only). */
  enabled: true,
  ao: {
    /** Ambient/env darkening at contact (0 … 1). Tune by eye. */
    strength: 1, // T961: 0.75 → 1 (critic: invisible by eye)
    /** Distance from the capsule surface where the occlusion has faded to 0 (m). Tune by eye. */
    falloffM: 0.03, // T961: 0.018 → 0.03 (wider soft contact zone)
    /** Share of the occlusion also applied to the direct (scope-light) diffuse: fake contact darkening, because the
     *  co-axial headlight dominates and ambient-only AO is barely visible. Tune by eye. */
    direct: 0.9, // T961: 0.6 → 0.9
  },
  shadow: {
    /** Direct-light shadow darkness (0 … 1). Tune by eye. */
    strength: 0.7, // T961: 0.45 → 0.7
    /** Penumbra width per metre of occluder distance (bigger = softer). Tune by eye. */
    softness: 0.2,
    /** Tissue farther than this from a capsule gets no shadow from it (early-out, m). Tune by eye. */
    rangeM: 0.035,
    /** The light fibres sit beside the lens: shadow light = camera position + this offset in camera space (m).
     *  A pure co-axial light would hide the shadow exactly behind the instrument. Tune by eye. */
    lightOffset: [0.0, -0.012, 0.0] as const, // T961: −4 → −12 mm: the shadow peeks out beside the tool
  },
  /** Default 5 mm instrument. */
  shape: { shaftR: 0.0025, shaftLen: 0.2, tipR: 0.003, tipLen: 0.014 } as CapsuleShape,
  /** Per-tool overrides (ToolId → partial shape). */
  byTool: {
    stapler: { shaftR: 0.006, tipR: 0.0055, tipLen: 0.045 },
    sponge: { tipR: 0.006, tipLen: 0.016 },
    peanut: { tipR: 0.0035, tipLen: 0.012 },
    clip: { tipR: 0.0035, tipLen: 0.012 },
    sucker: { tipR: 0.0025, tipLen: 0.01 },
  } as Readonly<Record<string, Partial<CapsuleShape>>>,
} as const;
