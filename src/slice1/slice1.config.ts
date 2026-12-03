// Slice 1 tunables + data (T1100). Spec of record: slice1_package/CLAUDE_CODE_PROMPT_slice1.md §1–§2 and
// docs/slice1/*.md. Everything here is flag-on only (`?slice=s1`). App/glTF axes, metres: +X head, +Y patient right
// (= up, gravity −Y), +Z anterior.
import { config } from '../core/config';
import type { TissueClass } from '../scene/materials.config';

const base = import.meta.env.BASE_URL;

/** The 12 render meshes of s1_blockout.glb (scene root, identity transforms). */
export const SLICE1_MESHES = [
  'bo_lobe_RML',
  'bo_lobe_RUL',
  'bo_lobe_RLL',
  'bo_mediastinum',
  'bo_svc',
  'bo_phrenic',
  'bo_veins_right',
  'bo_bronchus_rml',
  'bo_artery_rml',
  'bo_pleura',
  'bo_bronchial_tree',
  'bo_pa_tree',
] as const;
export type Slice1Mesh = (typeof SLICE1_MESHES)[number];

export const slice1Config = {
  /** Copied unchanged from slice1_package/ (never edited). Uncompressed glb: no optimise step (keeps the
   *  custom `_PULSE_*` attributes). */
  glbUrl: `${base}slice1/s1_blockout.glb`,
  simUrl: `${base}slice1/sim_s1.json`,

  /** The first ten meshes carry the baked pulsation weights; the two context trees do not. */
  pulsed: SLICE1_MESHES.slice(0, 10) as readonly Slice1Mesh[],
  contextOnly: ['bo_bronchial_tree', 'bo_pa_tree'] as readonly Slice1Mesh[],
  /** Custom glTF attributes `_PULSE_*` as three's GLTFLoader names them (lower-cased). */
  pulseAttributes: ['_pulse_vent', '_pulse_venous', '_pulse_breath'] as const,

  /** bo_* → an existing tissue look (materials.config TISSUES). The meshes have no UVs, so only UV-free looks:
   *  triplanar packs (lobePleura / veinTree / arteryTree) or procedural detail classes. */
  look: {
    bo_lobe_RML: 'lobePleura',
    bo_lobe_RUL: 'lobePleura',
    bo_lobe_RLL: 'lobePleura',
    bo_mediastinum: 'fat', // pericardium + fat + mediastinal surface in one mesh (mediastinalFat needs UVs)
    bo_svc: 'svc',
    bo_phrenic: 'nerve',
    bo_veins_right: 'veinTree',
    bo_bronchus_rml: 'bronchus',
    bo_artery_rml: 'arteryTree',
    bo_pleura: 'pleuraHilum', // glTF BLEND sheet → the pre-built translucent variant
    bo_bronchial_tree: 'bronchus',
    bo_pa_tree: 'arteryTree',
  } satisfies Record<Slice1Mesh, TissueClass>,

  /**
   * Base / v10 nodes the blockout replaces: HIDDEN with the flag on (never deleted; the flag-off app needs them).
   * Names checked against public/models/thorax_sim.opt.glb. Their `visible` is locked off (index.ts), so no step,
   * view, layer-panel, action or walkthrough pass can re-show them.
   */
  hide: [
    // right lung lobes → bo_lobe_*
    'lung_upper_lobe_right',
    'lung_middle_lobe_right',
    'lung_lower_lobe_right',
    // right airway / PA / PV trees → bo_bronchial_tree, bo_pa_tree, bo_veins_right
    'bronchial_tree',
    'pulmonary_artery_tree',
    'pulmonary_vein_tree',
    // RML vessel / bronchus objects (+ the pick-only centrelines) → bo_veins_right, bo_bronchus_rml, bo_artery_rml
    'middle_lobe_vein',
    'middle_lobe_vein_V4',
    'middle_lobe_vein_V5',
    'middle_lobe_vein_centreline',
    'middle_lobe_vein_V4_centreline',
    'middle_lobe_vein_V5_centreline',
    'middle_lobe_bronchus',
    'middle_lobe_bronchus_B4',
    'middle_lobe_bronchus_B5',
    'middle_lobe_artery',
    'middle_lobe_artery_A4',
    'middle_lobe_artery_A5',
    // pericardium + heart surface, mediastinal fat / surface → bo_mediastinum
    'pericardium',
    'heart_rest',
    'mediastinal_fat',
    'mediastinal_fat_ct',
    'mediastinal_surface',
    // hilar fascia / fill / connective + hilar pleura → bo_pleura, bo_mediastinum
    'mediastinal_pleura_hilum',
    'hilar_fill_tissue',
    'hilar_connective_tissue',
    'fissure_connective_tissue',
    // lymph nodes sit in the old hilum / mediastinum and would float in or poke through the new surfaces
    'LN_4R',
    'LN_7',
    'LN_10R',
    'LN_11R',
    'LN_12R',
    // SVC → bo_svc; phrenic → bo_phrenic
    'superior_vena_cava',
    'phrenic_nerve_right',
  ] as readonly string[],

  /** Base nodes that must stay (chest wall, ribs, diaphragm, spine, left lung, aorta, oesophagus, vagus): the hide
   *  list may never name these (unit test). `rib_` / `port_` are prefixes. */
  keep: [
    'skin',
    'subcutaneous_fat',
    'chest_wall_muscle',
    'intercostal_muscles',
    'parietal_pleura_wall',
    'costal_cartilages',
    'sternum',
    'rib_',
    'diaphragm',
    'spine',
    'lung_upper_lobe_left',
    'lung_lower_lobe_left',
    'aorta',
    'esophagus',
    'vagus_nerve_right',
    'port_',
  ] as readonly string[],

  /** Prompt §2 fixed points (app space, metres). H also = sim_s1.json meta.hilum_pivot. */
  points: {
    hilumPivot: [-0.0363, 0.0269, 0.0058],
    rightAtrium: [-0.0504, 0.0021, 0.0205],
    ventricle: [-0.0489, -0.0438, 0.0507],
  },

  beat1: {
    /** Scope lens at the inner edge of the anterior port (prompt §2). */
    lens: [-0.095, 0.0805, 0.0828],
    /** Port axis into the chest (unit). */
    axis: [0, -0.7071067811865475, -0.7071067811865475],
    /** The app's anterior port node (src/sim/ports.ts extras) the lens is compared with. */
    portId: 'port_anterior_5ICS',
    /** Prompt §2: above this lens ↔ app-port distance the app port wins for later steps. */
    maxPortDiffMm: 5,
    /** Measured T1100: lens is 4.0 mm in from the port's pleura_point along the same axis (0.0 mm off-axis; axes
     *  identical) → within 5 mm, the prompt lens stands. */
    measuredPortDiffMm: 4.0,
  },

  /** T1135 the app's grasper drives the slice grasp (driveGrasp.ts). */
  drive: {
    /** The app's middle-lobe target id (anatomy manifest) that bo_lobe_RML answers to when clicked. */
    appTarget: 'lung_middle_lobe_right',
    /** Drag → jaw target in the view plane through the grasp point: screen px × this × (m per px at that depth).
     *  1 = the grasp point follows the cursor on screen; 3: the scope sits ~3 cm from the lobe, so a ~250 px drag
     *  reaches the 0.30 limit (r ≈ 4 cm from the hilum pivot) instead of a whole screen height. */
    dragGain: 3,
    /** Cap on the jaw target's travel from the grasp point (m); the grasp's own limits stop the tissue first. */
    maxOffsetM: 0.08,
  },

  /**
   * T1101 XPBD world (src/slice1/xpbd.ts), middle-lobe soft body (tets.ts), colliders (colliders.ts), render skin
   * (skinLobe.ts). SI units. Values from sim_s1.json `materials_start_values` are marked "lit."; the rest are
   * solver / design choices (tuning values, not literature).
   */
  sim: {
    /** Fixed substep rate (Hz); the world advances in whole substeps with an accumulator (small-steps XPBD).
     *  T1122b: 720 (was 360). Without support springs the lobe hangs on its hilum springs, rods and contacts, and the
     *  one-sweep steady state carries a convergence error ~ g·h² per load path (idle 20 s pulse off: 360 Hz 6.5 mm,
     *  720 Hz 3.4 mm, converged ~1.7 mm). Tuning value; cost ~2.8 ms + ~1 ms per extra stiffPass (node, headless). */
    substepHz: 720,
    /** Most substeps per frame; the accumulator remainder is dropped on stalls (tab return, debugger). */
    maxSubstepsPerFrame: 16, // T1122b: 720 Hz needs 12 per 60 Hz frame (8 would run the sim in slow motion)
    /** Constraint passes per substep (small steps: 1 is enough). */
    iterations: 1,
    /** T1122b: passes per iteration of the cheap load-carrying rows (edges, hilum / grasp targets, rods, fusion ties,
     *  contacts); tet volume rows once. 2 at 720 Hz: settle 2.9 mm pulse-free (3.4 at 1). Tuning value. */
    stiffPasses: 2,
    /** Frame dt clamp (s) fed to the accumulator. */
    maxFrameDt: 0.1,
    /** Gravity (m/s²), −Y (patient in left lateral decubitus, mediastinum below). */
    gravity: [0, -9.81, 0] as readonly [number, number, number],
    /** Velocity damping (1/s): v *= max(0, 1 − damping·h) per substep. Tuning value. */
    damping: 8,
    /** T1110: passes of the one-sided inversion guards per iteration (Gauss–Seidel: a later guard can undo an
     *  earlier one on a tet pressed flat between contact planes). T1133b: 3 (was 2): with 2, tets inside the grasp
     *  bite stayed inverted for 1–2 frames on the fast torture pulls; the extra pass only visits active guards. */
    guardPasses: 3,
    /** T1133b: then this many passes over the guards whose tet is still inverted (vol ≤ 0). The torture's last
     *  inversion is a tet with all four nodes held in the 21-node bite and none in contact (6·vol −9.4e-10 m³ at
     *  frame 2115): the jaw targets out-pull 3 guard passes. A 4th full pass fixes it but moves the rod coupling. */
    guardRescuePasses: 1,
    /** T1133b: a rescue pass lifts the tet to this fraction of its guard floor only (just un-inverted): the full
     *  floor moved the rod coupling past 1 mm on the one-node 30 mm pull (1.17 mm). Tuning value. */
    guardRescueFrac: 0.1,
    /** T1133b: inversion guards run after the contact planes and used to re-inflate a tet squeezed flat against
     *  the upper / lower lobe by pushing its surface nodes 1–1.7 mm into it (torture sink). A node within this
     *  distance (m) of one of its contact planes now only moves along or away from it in a guard. Tuning value. */
    guardContactMargin: 0.0002,
    /** T1133b: … unless that leaves less than this fraction of the guard's step (Σ w|∇C|²): a tet pinned on the
     *  plane by all four nodes (grasp bite) then takes the full step, as before. Tuning value. */
    guardContactKeep: 0.2,
    /** Speed cap (m/s) after each substep: stability guard. */
    maxSpeed: 1,
    /** Spare particle-target slots (grasp attachments, T1105). */
    spareTargets: 64,
    /** Frames kept for the solver-ms stats (mean / p95 / worst). */
    statsWindow: 600,
    /** Lobe skin binding grid cell (m): about two median tet edges (skinLobe.ts). */
    skinCell: 0.008,
    /** Dev/test hook `__sim.slice1.debugPull` (stands in for the grasp until T1105): target compliance (m/N) and the
     *  most nodes one pull holds (reserved from spareTargets; T1105 can take these slots over). */
    debugPullCompliance: 1e-4,
    debugPullMaxNodes: 32,

    /** T1105 grasp + retract (grasp.ts), on the spare target slots after the debug pull's. Tuning values. */
    grasp: {
      /** T1125: the jaw radius comes from sim_s1.json retraction.jaw_radius_m (8 mm). */
      /** Most nodes one grasp holds (slots reserved at load from spareTargets). */
      maxNodes: 24,
      /** A close counts as on the lobe when the nearest lobe surface node is within this (m) of the tip. */
      nearM: 0.008,
      /** Held-node target compliance (m/N): stiff. */
      compliance: 1e-6,
      /** Held nodes' offsets from the jaw point shrink by this fraction (beat 2: jaws indent, edge folds over). */
      squeeze: 0.45,
      /** T1110 (owner start 0.15 m/s; T1105 0.06): jaw-target speed cap fed to the solver. T1133 (ROUND_4 §3): 0.08
       *  (round 1 found 0.06 stable, 0.15 not). The jaw advances at most this × h per solver substep. */
      graspMaxSpeed: 0.08,
      /** T1133: every lobe node's speed is clamped to this (m/s) after each substep (fast pulls / release snap). */
      nodeMaxSpeed: 0.25,
      /** T1133: on open the held targets ease from held to free over this (s): compliance goes geometrically from
       *  `compliance` to graspReleaseFreeCompliance and the force cap linearly to 0, then the slots are released. */
      graspReleaseEaseS: 0.35,
      /** T1133: target compliance (m/N) at the end of the release ease (10 N/m per node: effectively free). */
      graspReleaseFreeCompliance: 0.1,
      /** T1133: lobe velocity damping × this for releaseDampS after release (the lobe settles back, no snap). */
      releaseDampMul: 4,
      releaseDampS: 0.6,
      /** T1133: extra contact-plane passes per substep during releaseDampS after release (1 = the collision pass
       *  runs twice per substep while the lobe returns into its neighbours). */
      releasePlanePasses: 1,
      /** T1110 (owner start 3 N): the held targets share this force cap (compliant grasp: when the jaw moves faster
       *  than the tissue follows, the tissue lags; it is never teleported). */
      graspMaxForceN: 3,
      /** T1110 (owner start ×2): solver substeps × this while the grasp holds (p95 budget 6 ms). T1122b: 1 at the
       *  720 Hz base (= the old 360 × 2; 5 s grasp headless p95 5.2 ms). */
      graspSubstepMul: 1,
      /** T1110: hold every lobe node within jawRadiusM (interior too), not only surface nodes. */
      biteInterior: true,
      /** Reflection fraction = grasp-point sweep about H / fullReflectionDeg; the jaw stops at reflectionLimit. */
      fullReflectionDeg: 90,
      reflectionLimit: 0.3,
      /** T1125: stop + warning when the 99th-percentile stretch of lobe surface_edges exceeds this (start 1.6; the
       *  static test gives 1.22 at 0.30). */
      lobeSkinStretchLimit: 1.6,
      /** T1125: bisection steps cutting the jaw step at the reflection-limit cone (2^-12 of one frame's step). */
      limitBisect: 12,
      /** While a stretch limit (rod / pleura / lobe surface) is still exceeded the stop point backs toward the grab
       *  point by this fraction per frame. */
      stretchBackoff: 0.05,
      /** Clamp releases once the fraction is this far under the limit and no stretch limit is hit. */
      hysteresis: 0.01,
    },

    /**
     * T1102 vessel / bronchus rods (rods.ts) on sim_s1.json `rods`, coupled to the lobe by `rod_coupling`, skinned
     * to bo_veins_right / bo_bronchus_rml / bo_artery_rml (skinRods.ts). Compliances in m/N (tuning values).
     */
    rods: {
      /** Point mass = π r² × (half the adjacent segment lengths) × density. Tissue/blood ~ water (design value). */
      densityKgM3: 1060,
      /** Gravity scale on rod points: 0 = their weight is carried by the hilar connective tissue the slice does not
       *  model (with gravity, the soft-bending outside spans sag and drag the lobe). Tuning value. */
      gravityScale: 0,
      /** Velocity damping on rod points (1/s; world default 8). Tuning value. */
      damping: 8,
      /** Weak tether to rest on dynamic rod points outside the lobe (trunk, stem, the extra-lobar spans of V4/V5,
       *  B4/B5, A4/A5): stands in for the hilar connective tissue the slice does not model. Without it the
       *  weightless, near-straight spans (no transverse stiffness from i ↔ i+2 distances) creep for ~20 s after
       *  the lobe settles (trunk 0.9 mm over 5–10 s, measured). 2 m/N = 0.5 N/m per point. Tuning value. */
      tetherCompliance: 2,
      /** T1124: stiffness from sim_s1.json `springs_start_values` (rod_stretch_k, rod_bend_k by kind as a spring
       *  between points i and i+2, also across joins, rod_coupling_k; XPBD compliance = 1 / k). Scales on the data's
       *  constants (1 = as given; tuning knobs, not new constants). */
      springScale: { stretch: 1, bend: 1, coupling: 1 },
      /** Rod skin (skinRods.ts): render vertices near a join blend between the parent and branch frames, weighted
       *  by how much nearer (surface distance at rest) their own rod is than the other side; 0 weight beyond this. */
      joinBlendM: 0.003,
      /** Rods whose every point is kinematic (not only the root): the SPV stays put apart from pulsation (spec). */
      kinematicRods: ['spv'] as readonly string[],
      /** Live stretch (arc length / rest) on any vein or artery rod above this raises limitHit (prompt §4 step 3;
       *  literature failure stretch 1.32–1.55, warn well before). */
      vesselStretchLimit: 1.05,
    },

    lobe: {
      /** Density (kg/m³), = sim_s1.json springs_start_values.density_kg_m3. Mass = tet volume × density. */
      densityKgM3: 700,
      /**
       * T1122: stiffness from sim_s1.json `springs_start_values` (physical constants, XPBD compliance = 1 / k). Each
       * value below scales the data's constant (1 = the data as given; tuning knobs, not new constants):
       * tet edge k = E · rest length (E from `tet_edge_k`), × surface_edge_multiplier on `surface_edges`,
       * × (1 + R · max hilum_weight of the two nodes) with R from `hilum_multiplier`; volume bulk_modulus_Pa
       * (compliance V0 / K); hilum_spring_k on nodes with hilum_weight ≥ hilumSpringMinWeight; fusion_tie_k on the
       * tension-only fissure_fusion ties. No support springs (removed, T1122): the lobe rests on the colliders.
       */
      edgeKScale: 1,
      surfaceEdgeScale: 1,
      hilumRampScale: 1,
      bulkScale: 1,
      hilumSpringScale: 1,
      fusionTieScale: 1,
      /** T1110: every tet also gets a hard one-sided guard V ≥ this · V0 (0 = off). */
      inversionGuardFrac: 0.1,
      /** Below this (deg): volume compliance × volumeSoftMul (v2 data: min dihedral 15.6°, none). */
      volumeSoftDeg: 10,
      volumeSoftMul: 10,
      /** Nodes with hilum_weight ≥ this get a spring to rest (= springs_start_values.hilum_spring_nodes). */
      hilumSpringMinWeight: 0.9,
    },

    /**
     * T1103 pleura cloth (cloth.ts) on a v1 `pleura` sheet, rendered by skinning bo_pleura to it (skinPleura.ts).
     * Attach codes 1/3/4 kinematic at rest, 2 follows the lobe surface, 5 follows its rod point, 0 free.
     * T1121: OFF. Data v2 has no sheet (its v1 sheet tied the lobe across the fissures); bo_pleura is a static,
     * GPU-pulsed mesh (pulse.gpuMeshes). On needs a v1 file (soft.ts throws otherwise).
     */
    pleura: {
      enabled: false as boolean,
      /** Young's modulus (kPa), lit.: visceral_pleura_film E_kPa 1.0–1.2 (porcine); mid value. */
      youngKPa: 1.1,
      /** Sheet thickness (m): PLACEHOLDER design value (visceral pleura is tens of µm), sets mass and E·t. */
      thicknessM: 50e-6,
      /** Density (kg/m³): tissue ~ water (design value, as the rods). Node mass = ⅓ incident area × t × ρ. */
      densityKgM3: 1060,
      /** Gravity scale on free nodes (spec: free with gravity). */
      gravityScale: 1,
      /** Backing tether on free nodes (cloth.ts): stiffness m·|g| / tetherSag, target = rest lifted by tetherSag, so
       *  gravity is carried at rest (stands in for the fat / connective tissue under the bridging film, like the
       *  rods' tether and the lobe's supportSag; an unbacked 1 kPa film sags ~10 mm, measured). 5 mm ≈ 1/15 of the
       *  film's edge stiffness: the sheet, not the tether, shapes a pull. Tuning value. */
      tetherSag: 0.005,
      /** Velocity damping on sheet nodes (1/s; world default 8). Tuning value. */
      damping: 8,
      /** Bending (distance across a shared edge's opposite vertices) compliance = this × the edge's stretch
       *  compliance: stretch stays stiffer than bend (spec). Tuning value. */
      bendSoftMul: 10,
      /** The limit metric over this raises limitHit, reason pleura (prompt §4 step 4 start 1.25; owner cap 1.50). */
      stretchLimit: 1.25,
      /** T1110: the limit metric is this percentile of the pulse-free edge stretch over the edges touching a code-0
       *  or code-2 node (owner: p95, not a single edge). */
      stretchPercentile: 0.95,
      /** T1110 slack (owner: a real reflection has a fold of spare tissue at the hilum; the blockout sheet was fitted
       *  tight): at the re-base, rest length × pleuraFreeSlack on edges with a free (code-0) node and ×
       *  pleuraHilumSlack on code-2 ↔ code-1 / 5 edges. Owner caps 1.20 / 1.15. */
      freeSlack: 1.2,
      hilumSlack: 1.15,
      /** Bend compliance × this on the slack spans (low bending: the spare length folds). Tuning value. */
      slackBendMul: 100,
      /** Free sheet nodes collide with bo_mediastinum (BVH planes) and with their nearest lobe surface triangle at
       *  this skin (m) (owner 0.3 mm). Lobe guard: free nodes within lobeGuardM (m) of the lobe at rest. */
      collideSkin: 0.0003,
      collideMeshes: ['bo_mediastinum'] as readonly Slice1Mesh[],
      lobeGuardM: 0.01,
      /** Sim time (s) after which the sheet's rest lengths are re-based once to the settled state (cloth.ts
       *  rebasePleura): the lobe has settled on its support springs by then (T1102: < 0.5 mm creep after 2 s). */
      rebaseAfterS: 2,
      /** bo_pleura → sim triangle binding grid cell (m): about two median sheet edges (3.5 mm). */
      skinCell: 0.008,
      /** T1110: render vertices more than this (m, in-plane) beyond their sim triangle bind clamped to it. */
      skinClampBeyondM: 0.005,
    },

    colliders: {
      /** Static watertight collider meshes (slice 1: upper / lower lobe, mediastinum). */
      meshes: ['bo_lobe_RUL', 'bo_lobe_RLL', 'bo_mediastinum'] as readonly Slice1Mesh[],
      /** Skin (m): lobe surface nodes are pushed out to this distance (prompt §4 step 2). A node already closer at
       *  rest keeps its rest distance (no load-time pop). */
      skin: 0.0005,
      /** A contact plane is active while the node is within this distance (m) of the collider. */
      activation: 0.003,
      /** An active plane is re-queried once its node moved this far (m) from the query point. */
      refresh: 0.001,
      /** T1133b: nodes faster than this (m/s) are also re-checked at every substep (fast pulls: once per 60 Hz frame a
       *  node may travel ~4 mm, past its refresh / activation). Slower nodes stay per frame (0.06 also raised the idle
       *  settle sink 0.018 → 0.037 mm). Tuning value. */
      substepRefreshSpeed: 0.1,
      /** T1133b: BVH cut-off (m) for those substep re-queries (> activation): a shorter reach prunes the BVH walk;
       *  a miss re-arms the pair after (cut-off − activation). */
      substepQuery: 0.005,
      /** BVH query cut-off (m): farther nodes are only re-queried after moving (cut-off − activation). */
      maxQuery: 0.012,
      /** Coulomb friction on the lobe surface nodes' contacts with the upper / lower lobe and mediastinum
       *  (T1122: = springs_start_values.friction 0.05; T1110 had 0.6). */
      lobeContactFriction: 0.05,
    },
  },

  /** T1123: bo_lobe_RUL follows the fused zone (render only, followRUL.ts). Vertices within radiusM of a fusion-tie
   *  anchor move by a smoothstep weight (1 at the anchor, 0 at radiusM) × the tie node's displacement from rest. */
  followRUL: {
    radiusM: 0.015,
    /** Tie displacement (m) below which the zone counts as at rest (no attribute write). */
    epsM: 1e-6,
  },

  /**
   * T1104 pulsation (pulse.ts): three waveform tables sampled from the app's heartPhase / breathPhase (no own
   * clock), × the baked per-vertex weights `_pulse_*`. Static meshes move on the GPU (uniforms only); the simulated
   * parts get the same displacement through their kinematic targets. Amplitudes are tuning values (prompt §4 step 5).
   */
  pulse: {
    /** Static meshes displaced in the vertex shader (slice-only program variant, compiled in the loading stages).
     *  The skinned / simulated meshes are excluded: they receive pulsation through the physics (no double offset). */
    gpuMeshes: [
      'bo_mediastinum',
      'bo_svc',
      'bo_phrenic',
      'bo_lobe_RUL',
      'bo_lobe_RLL',
      'bo_pleura', // T1121: static mediastinal film in data v2 (pulse weights baked)
    ] as readonly Slice1Mesh[],
    /** Peak ventricular displacement (m) toward the ventricle centre V at weight 1 (lit. LV radial peak ~5.6 mm; the
     *  pericardial surface moves less). */
    ventAmpM: 0.002,
    /** Peak venous wall swell (m) along the vertex normal at weight 1. */
    venousAmpM: 0.001,
    /** Mediastinal rock (m) along ±Y at weight 1 (+Y = toward the collapsed right lung on inspiration). */
    breathAmpM: 0.0015,
    /** SVC narrowing (m, inward along the normal × venous weight) at end-inspiration (positive-pressure breath). */
    svcInspNarrowM: 0.0003,
    /** Pleura attach codes whose (kinematic) nodes follow the pulse: 1 mediastinum / SVC, 3 upper and 4 lower lobe
     *  (GPU-pulsed meshes; the sheet must move with them). Free nodes follow through their tethers. */
    pleuraPinCodes: [1, 3, 4] as readonly number[],
    /** T1110: per attach code, the mesh whose baked weights give a sheet node its pulsation offset (what the node
     *  sits on): pins move by it, and the pleura stretch limit subtracts it (0 free → the sheet's own). */
    /** T1110: free sheet nodes' pulse basis = freeBasisOwn × their own baked weights + the rest × the harmonic
     *  blend of the attached nodes around them (freeBasisIters Jacobi sweeps at load). */
    freeBasisOwn: 0,
    /** T1110: lobe nodes' contact planes shift by the node's own pulse offset (the colliders are static copies of
     *  GPU-pulsed meshes; without it the beat pressed the lobe on a frozen surface and lagged it). */
    shiftContactPlanes: true,
    freeBasisIters: 200,
    pleuraBasisMesh: [
      'bo_pleura',
      'bo_pleura',
      'bo_lobe_RML',
      'bo_lobe_RUL',
      'bo_lobe_RLL',
      'bo_lobe_RML',
    ] as readonly Slice1Mesh[],
    /** Sim seconds over which the pulse fades in from the sim start (with the v1 pleura on: from its re-base at
     *  sim.pleura.rebaseAfterS, so the sheet's rest lengths are taken un-pulsed). */
    rampS: 1,
    /** Grid cell (m) of the load-time nearest-render-vertex search that gives each sim node its weights. */
    nearestCell: 0.004,
    /** Samples per cycle of each table; linear interpolation, wrapping. */
    lutSize: 64,
    /** Ventricular table: raised-cosine rise 0 → 1 over [0, systoleEnd] of the heart cycle (fast systolic
     *  contraction; phase 0 = start of systole, as physiology.heartbeatWave), cosine fall 1 → 0 over
     *  [systoleEnd, relaxEnd] (slower diastolic relaxation), then still (diastasis). */
    vent: { systoleEnd: 0.3, relaxEnd: 0.75 },
    /** Venous table: wrapped Gaussian a wave (atrial contraction, end-diastole, just before systole) and v wave
     *  (late systole filling); the troughs between them are the x and y descents. Normalised to peak 1. */
    venous: { aPhase: 0.92, aWidth: 0.04, aAmp: 1, vPhase: 0.4, vWidth: 0.055, vAmp: 0.75 },
    /** Breath table: −1 at end-expiration → +1 at end-inspiration (raised cosine over the app's inspFraction of
     *  the cycle, same as physiology.breathWave), back to −1 over expiration. */
    breath: { inspFraction: config.physiology.inspFraction },
  },

  /** sim_s1.json sanity counts (docs/slice1/Slice1_Sim_Data_Contract.md). */
  expect: {
    version: 's1-sim-v2',
    nodes: 1088,
    tets: 3514,
    surfaceEdges: 2622,
    fusionTies: 36,
    rods: 9,
  },
} as const;
