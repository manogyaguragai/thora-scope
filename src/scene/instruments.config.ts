// Procedural instrument config (CONTEXT §6.4, §8 Instruments). Lengths in metres, angles in radians, colours sRGB hex.
// Appearance matched by eye to ref-frames 01:25 (right-angle clamp), 02:04 (curved-tip stapler), 02:36 (fenestrated
// ring clamp, serrated rim), 03:36 (endostapler: textured grey jaws, black shaft), 04:29 (leader).
// T819: VATS look — matte black insulated shafts with white laser-etched depth bands, brushed-steel tips, proper
// handles (the procedural gloves are hidden, see hands.ts). T825: per-family textures (instrumentTex) bound to the
// same three slots of every opaque material → still one opaque program.
// Local frame of every tool: +Z along the shaft toward the tip, tip at the origin (shaft lies on −Z).

const deg = Math.PI / 180;

export const instrumentLook = {
  // Matte black insulation; the brushed map (× roughness) gives it a faint uneven sheen. T821: metalness 1 with a
  // near-black colour = no diffuse and F0 ≈ 0.005, so the inverse-square headlight can't wash a shaft passing close
  // to the lens grey (dielectric F0 0.04 + diffuse did); only a soft stripe + grazing env rims remain.
  shaft: { color: '#0e0e10', roughness: 0.8, metalness: 1, envMapIntensity: 1 },
  // Satin steel (needs env for reflections). T807c: metalness 0.85 + high env intensity so the tips glint in the dim
  // warm cavity env instead of reading maroon. T819: roughness × brushed map (min … 1) streaks, and
  // metalness 0.7: the near headlight then spreads into the frames' broad silver highlight (0.12 read dark brown).
  // T821: envMapIntensity only counts since the instruments got their own neutral env (env below); 8 then blew out.
  steel: {
    // T890 (critic r2 C2): #dcdad6 blew the stapler knuckle / jaws out white by the lens; T893a (r3): #c2c0bc still did
    color: '#a4a29e',
    // T884 (critic S6): 0.16 glared white on the stapler collar close up; T893a (r3): 0.35 still blew the stapler head
    // out under the co-located headlight (specular peak ∝ 1/roughness⁴). T825 × streak map 0.75 … 1
    roughness: 0.5,
    metalness: 0.85,
    envMapIntensity: 1.2, // T890 (critic r2 C2): 2 blew the stapler jaws out white close up
  },
  /** T961 (HS gate): the stapler's own jaw / knuckle steel (shaft is now `shaft` black). Refs 003 (real) + LapSim
   *  stapler: grey jaws, not the pale pink-white #a4a29e read. Same program as `steel` (uniforms only). */
  staplerSteel: {
    // #a4a29e → dark gunmetal (refs); #6e6c69 still read pale pink-silver by the lens. T1009 (B6 frames: near jaws
    // washed out pale-grey at < 50 mm; at the clamp the grey-mauve jaws were hard to tell from the vein): the headlight
    // is co-located and inverse-square, so a part 3 cm from the lens gets ≈ 6× the light of the metered tissue. Darker
    // graphite (lower F0 + diffuse) and a broader, dimmer lobe keep it mid-grey by the lens and dark graphite at
    // working distance. Metalness 1 / #3a3a3c read as a black slab: no diffuse left for the flat jaw faces.
    color: '#3e3e41',
    roughness: 0.7, // headlight peak ∝ 1/roughness⁴: 0.6 → 0.7 spreads it (no pale sheen close up)
    metalness: 0.7,
    // T1009: the neutral env's bright cap reflects mostly at grazing angles (Fresnel → 1 whatever the colour): the
    // silhouette keeps a light rim against dark vein / cavity while the face-on centre stays dark.
    envMapIntensity: 1.4,
  },
  white: { color: '#e8e6e0', roughness: 0.45, metalness: 0 }, // depth bands, cautery collar, handle buttons
  accent: { roughness: 0.45, metalness: 0, glowColor: '#ff8a3c' }, // cartridge insert / cautery tip
  gauze: { color: '#e6ded0', roughness: 1, metalness: 0, envMapIntensity: 0.6 }, // T806: dull cotton (0:58); T825 env 0.6
  // 04:29: the leader reads cream/tan and only slightly see-through.
  silicone: { color: '#dccfa6', roughness: 0.35, metalness: 0, opacity: 0.82 },
  /**
   * Reload colour per stapler sub-option (vascular curved-tip · vascular + leader · bronchial · parenchyma). T841:
   * blue for vessels / bronchus, tan-white for parenchyma (user's reference photos). Real-world colour↔staple-height
   * mapping differs by manufacturer — PENDING CLINICIAN REVIEW (docs/ASSET_ISSUES.md).
   */
  // T884 (critic S6, ref 05:50 grey green-tinted reload): #2f6fc4 read as flat pastel-blue plastic.
  // T890 (C2): parenchyma grey-green too (05:50), not cream. Matte under the headlight: lighter washed out to grey.
  // T1016 (B6 critic): vascular / bronchial reloads vascular blue again (refs 003 Real), matte so it stays mid-blue.
  cartridge: ['#3d5a80', '#3d5a80', '#3d5a80', '#5a6a5c'],
  cauteryTip: '#8d8f92',
  cauteryGlow: 1.6, // emissive intensity while the cautery is active
  /** T821: neutral grey reflection env for every instrument material (lights.ts; same shape as config.cavityEnv):
   *  the warm maroon cavity env + grade turned the black shafts grey-mauve and the steel brown. */
  env: {
    // T825: a large soft bright cap over a dark surround → cylinders show a bright/dark split (chrome horizon line)
    // in most orientations; the small T823 spot (60 · 0.08) only lit a few, the rest read matte gunmetal.
    surround: '#1e1e22',
    surroundIntensity: 1,
    spot: '#ffffff',
    spotIntensity: 5,
    spotRadius: 0.42, // < 0.5: the PMREM camera must stay outside the cap sphere (lights.ts places it at 1 − r)
    spotDir: [0, 1, 0.35] as const,
  },
  /** T825: polished L-hook wire (steel texture set, glow via emissive). */
  cauteryWire: { roughness: 0.25, metalness: 0.8 },
  /** T825: soil (blood/tissue) mix per material, driven by a uniform: amount 0 … 1 grows over the map's alpha mask
   *  (setSoil). Soiled texels turn dielectric and wet (roughness → `roughness`). */
  soil: {
    steel: { color: '#4a2e28', amount: 0.03 }, // faint smudges near the tips by default (T884: 0.12 dark-red blotches)
    gauze: { color: '#d89a90', amount: 0.06 }, // default faint pink soak (T1016: 0.3 read pink, the swab is off-white)
    edge: 0.15, // mask → coverage ramp width
    roughness: 0.35,
    /** T825b (wireM4): live soiling per second of contact, capped; reset to the defaults above on step / mode
     *  change. Steel: energised tip on tissue or a grasp. Gauze: sponge / peanut pressed on an active bleed. */
    // T1016: gauzeMax 0.85 → 0.6 → 0.45 (T1016b) (a fully soaked swab read flat red; capped it stays patchy)
    rise: { steelPerS: 0.03, steelMax: 0.05, gauzePerS: 0.2, gauzeMax: 0.45 }, // T884: steelMax 0.4 blotched the stapler; T890: 0.15 still left dark-red blotches
  },
} as const;

/** T825: procedural instrument textures (instrumentTextures.ts), generated once at load. UV unit = 1 / uvPerMetre m.
 *  Sizes in texels; heights are relative, `normal` = height → normal gain. */
export const instrumentTex = {
  uvPerMetre: 50, // one texture repeat per 2 cm of steel / insulation
  anisotropy: 8,
  seed: 0x5eed,
  /** Brushed steel: streak ridges across u (min … 1 roughness), fine ridges, scratches. */
  steel: {
    size: 256,
    min: 0.75,
    jitter: 0.06,
    fine: 0.6,
    wave: 0.8,
    mottle: 0.06,
    scratches: 40,
    scratchDepth: 0.3,
    scratchCurl: 0.03,
    scratchRough: 0.1,
    normal: 0.9,
  },
  shaft: {
    size: 128,
    grainCells: 32,
    grain: 0.12,
    scuffs: 10,
    scuffSpread: 0.3,
    scuffDepth: 0.4,
    normal: 0.6,
  },
  /** Woven gauze: `threads` per repeat, open gaps at `gap` albedo, loose fibres; texture repeat on top of the UVs. */
  gauze: {
    size: 128,
    threads: 16,
    threadWidth: 0.7,
    threadShade: 0.25,
    gap: 0.72,
    fibres: 40,
    fibreCurl: 0.6,
    normal: 0.7,
    repeat: 3,
  },
} as const;

export const instrumentGeom = {
  radialSegments: 16,
  shaft: { radius: 0.0025, length: 0.33 }, // 5 mm instruments
  /** Laser-etched depth bands: [distance behind the shaft's distal end, band width]; the 5 cm band is wider. */
  bands: [
    [0.02, 0.0006],
    [0.03, 0.0006],
    [0.04, 0.0006],
    [0.05, 0.0015],
    [0.06, 0.0006],
    [0.07, 0.0006],
  ] as readonly (readonly [number, number])[],
  bandLift: 0.00004, // bands sit this far proud of the shaft (no z-fight)
  /** Steel ferrule between shaft and jaws: tapers from the shaft radius to `nose` at the hinge (T807c: flush). */
  hinge: { radius: 0.0025, length: 0.006, nose: 0.0017, pin: 0.0005 },
  bevel: 0.0002, // edge bevel on every extruded steel part
  /** Handles (outside view / PiP), behind the shaft's proximal end. */
  handle: {
    knob: { radius: 0.008, length: 0.014, flutes: 10 }, // fluted rotation knob
    body: { radius: 0.007, length: 0.045 },
    /** Laparoscopic ring handle: two shanks drop (−Y) from the body to finger/thumb rings. */
    ring: { radius: 0.011, tube: 0.0026, drop: 0.07, rake: 0.02, spread: 0.022, rod: 0.0035 },
    /** Ring forceps (sponge and the other procedural forceps, all steel): scissor shanks out to ±X rings. */
    scissor: { length: 0.12, spread: 0.03, ring: 0.012, tube: 0.0024, rod: 0.0025 },
    pencil: { radius: 0.0055, length: 0.12, buttons: [0.025, 0.04], button: 0.0018 },
  },
  /** Walkthrough framing sizes of the (modelled) grasper's heads (shots.ts, walkthrough.config.ts): ring-clamp ring
   *  half-length, retractor blade length. */
  ringClamp: { ringRadius: 0.0055 },
  retractor: { length: 0.04 },
  /** Folded gauze swab: welded sphere, squashed by `shape`, displaced by lumps + fold creases (× radius). */
  gauze: {
    radius: 0.006, // T823: 9 mm read as oversized blobs
    shape: [1, 0.78, 1.15] as const, // x, y, z scale: a folded pad, not a ball
    crumple: 0.09,
    folds: 0.06,
    segments: 32,
  },
  /** Peanut (kittner): ≈ 7 mm × 11 mm (radius × elongation = half-length). */
  peanut: {
    radius: 0.0035,
    elongation: 1.55,
  },
  /** L-hook: white insulating collar tapers to a thin sheath (step), then the bare wire runs on and bends 90° up to
   *  `hook`; the wire ends in a polished ball. */
  cautery: {
    tipLength: 0.01,
    wire: 0.00042,
    hook: 0.003,
    bend: 0.0011,
    collar: 0.006,
    collarNose: 0.0012,
    sheath: 0.0008, // sheath radius (the step down from the collar nose)
    sheathLength: 0.003,
  },
  /** T841 right-angle vascular / bronchial clamp: two fine nested jaws run `reach` along the shaft from the hinge,
   *  bend 90° (radius `bendRadius`) toward +Y and run on `bendLength` to the tip, which sits at the origin. They open
   *  in the bend plane (about X at the hinge), so the bent tips hook behind a vessel and close across it. */
  rightAngle: {
    reach: 0.012,
    bendRadius: 0.005,
    bendLength: 0.009, // straight bent part after the curve
    // T884 (critic S9, ref 03:18 blunt curved clamp): 1.7 × 1.3 mm jaws tapering to 0.4 read as two thin wires.
    // T890 (critic r2 C9): still read as thin bars → thicker, blunter polished jaws.
    jawWidth: 0.0042, // across X
    jawThick: 0.0028, // each jaw, in the bend plane
    taper: 0.8, // tip radius × base radius (a blunt rounded tip)
    serrations: 16,
    serrationDepth: 0.08, // × local radius, inner face only
    segments: 40,
    open: 40 * deg,
  },
  /** Powered vascular stapler: the modelled rig draws it (T1008); these feed head pose, seating (staple.ts) and the
   *  vein-chain collider (veinChain.config.ts). */
  stapler: {
    shaftRadius: 0.006, // 12 mm
    shaftLength: 0.3,
    jointLength: 0.016, // articulation knuckle
    articulation: 0, // rest articulation; jawPose (staple.ts) articulates the head across an engaged structure
    maxArticulation: 45 * deg,
    /** T970: roll of the jaws about the head's own long axis, |roll| ≤ this (placeholder, surgeon to set). */
    maxHeadRoll: 180 * deg,
    /** T970: head pose change per wheel deltaY px (a notch ≈ 100 px): ~3°/notch bends, ~10°/notch roll
     *  (placeholder, surgeon to set). */
    wheelTiltPerPx: (3 * deg) / 100,
    wheelAngulatePerPx: (3 * deg) / 100,
    wheelRollPerPx: (10 * deg) / 100,
    /** T1008: articulation joint → jaw tip, = the modelled stapler's `stapler_head` offset (78 mm; unit-tested).
     *  Seating (jawPose), lens exclusion and the jaw plates pivot here. */
    headLength: 0.078,
    jawWidth: 0.0085,
    insertInset: 0.0015, // cartridge insert is this much narrower than the jaw on each side
    jawGap: 0.0005, // visible gap between insert and anvil when closed
    open: 22 * deg,
  },
  /** Clip applier: slim tapered jaws with a groove each holding one leg of a loaded titanium clip (shown while loaded). */
  clip: {
    jawLength: 0.014,
    jawWidth: 0.0026,
    jawThick: 0.0012,
    groove: 0.0004, // groove depth along each jaw's inner face, where the clip leg sits
    open: 30 * deg,
    clipLength: 0.009,
    clipWidth: 0.0012,
    clipThick: 0.0005,
  },
  sucker: {
    radius: 0.0025,
    holes: 4,
    holeSpacing: 0.004,
    holeRadius: 0.0006,
    tipLength: 0.006,
    tipRadius: 0.0018,
    lumen: 0.6, // inner radius × tip radius
  },
} as const;

/** T872 retrieval bag (step 8, ref 06:23): a pale translucent pouch hanging from a steel hoop in front of a shaft,
 *  brought in through the access incision; `play(t)` phases are fractions of t (0 → 1). Metres. */
export const retrievalBag = {
  shaft: { radius: 0.005, length: 0.3 }, // 10 mm introducer
  // T893a (critic r3): 22 mm hoop × 50 mm pouch shrank the lobe to a 2 cm ball (fitScale); lobe-sized now (06:23)
  hoop: { radius: 0.04, tube: 0.0008 }, // open mouth, in the plane through the shaft
  pouch: { depth: 0.09, rings: 10 }, // depth below the hoop (quarter-ellipse profile)
  segments: { round: 32, tube: 8, hoop: 48 }, // shaft / pouch around, hoop wire around, hoop along
  // T890 (critic r2 C7): opaque white pouch (06:20); at 0.8 it read as a clear ring. Silicone program, uniforms only.
  look: { color: '#f0ece8', opacity: 0.97, roughness: 0.45 },
  standoffM: 0.01, // the open pouch waits this far port-side of the lobe's centre
  /** Phase ends: shaft in + hoop opens · lobe in · mouth closes · bag out (to 1). */
  phase: { open: 0.25, lobeIn: 0.6, close: 0.72 },
  openFrom: 0.4, // the hoop starts opening at this share of the shaft's way in
  lobeDepth: 0.45, // the lobe's centre sits this share of the pouch depth below the hoop
  folded: 0.12, // head scale inside the shaft before it opens
  closed: 0.3, // mouth width share once cinched
  fit: 0.7, // lobe radius share of the hoop radius once inside
  outM: 0.04, // the bag ends this far outside the port (pleura)
} as const;

/** Rates for the control layer's animations (jaw open/close, cautery glow ramp), per second of 0..1 travel. */
export const instrumentAnim = {
  jawPerSecond: 4,
  glowPerSecond: 8,
  /** T841 stapler fire (fractions of config.staple.fireMs): compression pause, staples form heel → tip, knife. */
  staplerFire: { compress: 0.2, form: 0 }, // T923: staples form behind the knob as it travels (knife = 0.8 of fireMs)
  /** T841 jaws engaged on a structure (staple.ts jawPose / closedJawFor). */
  engage: {
    clearance: 1.2, // stapler: anvil gap at full opening ≥ this × the structure's diameter where it sits
    staplerSpan: [0.25, 0.8] as const, // … between these fractions of the jaw length from the hinge
    compress: 0.4, // closed jaws squeeze the structure to this × its diameter
    clampHold: 0.55, // clamp: the structure sits this far (× bent part) down from the tip …
    clampHoldR: 1.3, // … and at least this × its radius
    clipHold: 0.5, // clip: at this fraction of the clip leg from its tip
    clipGapM: 0.004, // the two clips sit ± half this from the cut
    divideDelayMs: 250, // after the second clip, the vessel divides between the clips
    fallbackRadiusM: 0.003, // structure radius without a stump split
    iterations: 3, // pose refinement (the shaft re-aims through the port after each tip move)
  },
} as const;

/** T930 (HILUM_SLICE_A §A6): peanut blood stain + the maker's wordmark on every shaft. Uniforms / load-built textures
 *  only, on the shared instrument program (instruments.ts soil hook). */
export const instruments = {
  /** The peanut's gauze reddens with dissection contact time: `stain` 0 … 1 rises at `perS` while the peanut touches
   *  its dissection target, spreading over the gauze soak mask (front width `spread`), pooling darker in the open
   *  weave (`pool` × gap depth) and deepening light → dark with the amount; stained fibres read wet. */
  peanutStain: {
    perS: 0.12, // T961: 0.08 → 0.3; T1016b: 0.12 with the 0.45 cap (≈ 4 s of contact to the cap)
    // T1016 (B6 critic: flat cherry red): capped below full cover + a sharper soak front → blotches over white cotton
    max: 0.45, // T1016b: 0.6 still covered most of the swab; ≈ 40–50 % patches over white cotton
    spread: 0.12,
    /** Depth light → dark at full stain: `clotLo` where the soak mask is high (later, wetter, lighter blood) …
     *  `clotHi` where it is low (soaked first: older, clotted, darker) → blotchy tones, not a flat colour. */
    clotLo: 0.3, // T1016: 0.15 → 0.3 (deeper tone where wet)
    clotHi: 1,
    pool: 0.2, // open weave gaps sit this much deeper … (T961: 0.35 → 0.2, read as horizontal banding)
    fibre: 0.2, // … and this much darker than the threads (T961: 0.4 → 0.2, banding)
    light: '#8c3f40', // fresh blood on white cotton (T1016: #c4505a cherry pink; T1016b: #a0303a still too saturated)
    dark: '#4a1416', // soaked, clotted (T1016b: a little less saturated)
    /** Stained cotton roughness: wet fresh blood … matte clot (instead of the soil's glossy 0.35). */
    roughWet: 0.6,
    roughClot: 0.9,
    resetOnReinsert: true, // a fresh peanut each time the tool goes back in through a port (and on step / mode change)
  },

  /** "ThoraScope" in white on each shaft near the handle (outside view), rasterised once at load into the shaft /
   *  steel textures of a short label sleeve; `enabled: false` keeps the same materials, the mark's uniform at 0. */
  wordmark: {
    enabled: true,
    text: 'ThoraScope',
    font: '600 %PXpx Arial, "Helvetica Neue", sans-serif', // %PX = pixel size; system font, no download
    /** Ink per shaft: `color` on dark shafts, `colorOnLight` on shafts whose HSL lightness > `lightShaft`
     *  (steel, the white cautery pencil). */
    color: '#f2f0ec',
    colorOnLight: '#0c0c0e',
    lightShaft: 0.3,
    opacity: 0.85, // ink share over the shaft colour (dark shafts)
    opacityOnLight: 1, // dark ink on bright brushed steel needs full strength to read
    lengthM: 0.022, // sleeve length (snapped to whole shaft texels)
    fromHandleM: 0.012, // sleeve start distal of the shaft's handle end
    textHeight: 0.1, // letter box height × the 5 mm shaft's circumference (< 1 / copies)
    textLength: 0.86, // max text span × sleeve length
    copies: 2, // opposite sides of the shaft: never two facing the camera at once (any roll)
    /** Each copy fades with |N·V| between these: copies turned away fade softly, none is cut at the silhouette. */
    facing: [0.35, 0.65] as const,
    /** The mark is drawn reading handle → tip; the shader turns it 180° wherever that runs right → left (or down)
     *  on screen, so it reads upright left → right from any outside view. `readBias` tilts the right/left split
     *  toward "up" for near-vertical shafts (screen dir · (1, readBias) > 0 = no turn). */
    readBias: 0.3,
    texelsPerMm: 12, // sleeve texture resolution (text sharpness); rounded to whole multiples of the shaft texels
    /** T1007 (HILUM_SLICE_B, Q7): no texture sleeve on these tools; the modelled ones carry the mark as geometry. */
    textureOff: ['grasper', 'peanut', 'stapler'] as readonly string[],
  },
} as const;

/** T1006 (stage B6): modelled grasper / peanut / stapler from `public/models/instruments.opt.glb`
 *  (modelledInstruments.ts). The glb parts keep their geometry; their materials are replaced at load by one
 *  config-driven material per kind (`look`), mapped from the glb material names. Angles in degrees as in the glb
 *  node extras; the `fallback` values apply only where an extra is missing. */
export const instrumentModelled = {
  /** T1007: the glb, next to the main model (config.modelUrl's folder); fetched + parsed once in the load stages. */
  file: 'instruments.opt.glb',
  /** Tools whose hand instrument is the modelled rig (both grasper sub-options, Q21; T1008: the stapler, all four
   *  cartridge sub-options, reload colour per sub-option from instrumentLook.cartridge); the rest stay procedural. */
  use: ['grasper', 'peanut', 'stapler'] as const,
  /** Rigs whose jaws stay shut whatever the jaw input: the peanut's clamp keeps its swab (the controller's rest
   *  state is "open"; an opening peanut would drop the gauze). */
  jawsLocked: ['peanut'] as readonly string[],
  roots: ['grasper', 'peanut', 'stapler'] as const,
  /** glb material name → material kind. */
  materialKinds: {
    inst_black: 'black',
    inst_steel: 'steel',
    inst_jaw: 'jaw',
    inst_gauze: 'gauze',
    inst_cartridge: 'cartridge',
    inst_knob: 'knob',
    inst_deck: 'deck',
    inst_wordmark: 'wordmark',
  } as const,
  look: {
    black: instrumentLook.shaft, // matte black shaft / neck / wrist
    steel: instrumentLook.steel, // polished band, clevis, anvil
    jaw: instrumentLook.staplerSteel, // dark jaw metal (jaws, channel, knuckle)
    gauze: instrumentLook.gauze,
    // T1016: matte (0.45 / env 1 read pale sky-blue by the lens) → stays a mid vascular blue
    cartridge: { color: instrumentLook.cartridge[0], roughness: 0.65, metalness: 0, envMapIntensity: 0.5 },
    knob: { color: '#b8661a', roughness: 0.45, metalness: 0.2, envMapIntensity: 1 },
    deck: { color: '#ffffff', roughness: 0.45, metalness: 0.8, envMapIntensity: 1 }, // × the glb staple-slot map
    wordmark: { color: '#f2f0ec', roughness: 0.6, metalness: 0, envMapIntensity: 1 },
  },
  /** T1008: per-part kind overrides after the glb kinds (the stapler anvil is inst_steel in the glb; on screen the
   *  polished steel read as a pale oversized head, slice A critic → the dark jaw metal of the channel). */
  partKinds: { stapler_anvil: 'jaw', stapler_collar: 'jaw' } as Readonly<
    Record<string, 'black' | 'steel' | 'jaw'>
  >, // T1009: the polished collar read as a white band by the lens → the jaw graphite too
  /** Material kinds that take the optional brushed tile (tex pack `inst_brushed`) when one is passed in. */
  brushedKinds: ['steel', 'jaw'] as const, // T1016: not black / knob (the tile read as crazed, cracked skin)
  /** T1016 (B6 critic): normal-map strength per material kind on the modelled rigs (uniform only; same program).
   *  The load-generated UVs stretch the shaft tile over the black wrist / knob → crazed, cracked-skin look. `black`
   *  is the shared shaft material (procedural shafts too: their faint sheen is mostly the roughness map). */
  normalScale: { black: 0.2, jaw: 0.3, knob: 0, cartridge: 0 } as Readonly<Partial<Record<string, number>>>,
  /** UVs generated at load for parts without any: u around the shaft (one turn = 1), v along it per metre. */
  uvAlongPerMetre: instrumentTex.uvPerMetre,
  fallback: { maxOpenDeg: 30, maxArticulationDeg: 45 },
} as const;
