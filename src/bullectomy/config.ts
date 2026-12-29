// Every tunable of the bullectomy. Metres, seconds and degrees unless the name says otherwise.
// Axes of this scene (not the lobectomy's): x = toward the head, y = posterior, z = up (lateral chest wall).
export const bull = {
  geoUrl: '/models/bullectomy.bin',
  geoBytes: 5767260, // used for the progress ring only when the server sends no Content-Length

  /** Rules and difficulty: the values a surgeon may want to change. */
  rules: {
    fireSeconds: 2, // hold time for one full firing (slider travel)
    liftNeeded: 0.9, // lift fraction before the stapler can pass under the bullae
    pullWarn: 0.55, // pull bar: amber above this …
    pullMax: 0.85, // … red above this
    lineTolerance: 0.006, // allowed distance from the planned staple line
    graspRadius: 0.013, // jaws this close to the grasp point can close on the lung
    firstReach: 0.009, // how far across the lung the first firing sits
    secondReach: 0.031, // … and the second
    reachSlack: 0.004,
    freeDistance: 0.024, // wedge moved this far from the lung = done
  },

  /** Tissue contact. */
  contact: {
    dent: 0.0045, // deepest dimple under the grasper
    shaftDentFactor: 0.7,
    jawOpenDeg: 22, // stapler opening; one jaw each side of the lung
    maxLift: 0.006, // how far past full lift the apex can be pulled up
    searchRadius: 0.018, // surface points this close to the tool count
    falloff: 0.00004, // gaussian weight of those points (m²)
    vertexStride: 3, // test every 3rd vertex: enough for a smooth normal
    stepLength: 0.002, // the tool slides in steps no longer than this
    maxSteps: 8,
    maxTravel: 0.016, // per simulation step
    shaftSamples: [0.022, 0.045, 0.07],
    floorZ: 1.113, // free tool stays above this height
    normalEase: 0.12,
  },

  /** Inside of the chest at the apex. Shared by the vertex shader (lung) and the CPU clamp (tool tip). */
  chest: {
    x0: 0.245,
    length: 0.192,
    taper: 3.4,
    minScale: 0.02,
    y0: -0.018,
    ySlope: 0.012,
    z0: 1.122,
    zSlope: 0.004,
    halfY: 0.086,
    halfZ: 0.08,
    power: 2.326,
    toolMargin: 0.9, // tool tip stays inside 90 % of the outline
  },

  /** Poses: 0 rest, 1 half lifted, 2 lifted, 3 first staple line closed, 4 open, 5 second closed, 6 divided. */
  origin: [0.25, 0, 1.1],
  scale: 0.24,
  /** Grasper entry used by this view only. Not a surgical port plan. */
  graspPort: [0.238, 0.07, 1.158],

  views: {
    work: { pos: [0.232, -0.012, 1.166], look: [0.35, -0.012, 1.137] },
    close: { pos: [0.262, -0.012, 1.172], look: [0.345, -0.012, 1.136] },
    wide: { pos: [0.14, -0.008, 1.18], look: [0.29, -0.004, 1.112] },
  },
  camera: { fovDeg: 52, near: 0.003, far: 1, lightOffset: 0.0045 },

  input: { graspDepthStep: 0.002, graspDepthMax: 0.02, dollyStep: 0.004, dollyMin: -0.03, dollyMax: 0.045 },
  loop: { maxFrameS: 0.05, subStepS: 0.012 },
  text: { flashS: 2.6, resultsDelayS: 0.9, autoGraspS: 1.5 },
  light: 0.0074,
  /** Surface look. 0 switches an effect off. Compiled into the shaders at load. */
  look: {
    wet: 1.25, // strength of the fluid film on the lung
    rippleScale: 15, // size of the ripples (higher = finer)
    relief: 0.011, // depth of the tissue ripples
    filmRipple: 0.05, // depth of the ripples in the film: breaks the shine into separate glints
    sheen: 0.28, // soft reflection of the chest wall on the wet lung, strongest at grazing angles
    carbon: 0.74, // strength of the black anthracotic spots
    lobules: 0.34, // fine dark net between the lung lobules
    capillaries: 0.5, // fine red vessels under the pleura
    pearl: 0.8, // silver rim of the bullae
    wallGloss: 0.9, // wet shine of the chest wall
    wallLight: 1.5, // the chest wall is far from the light: this much brighter than physical fall-off
    glintFilter: 2, // widens highlights where the surface curves faster than a pixel (stops beaded glints)
  },
  background: 0x050202,
  labelRadius: 0.86, // labels further out than this fraction of the round picture are hidden
} as const;

export type ViewName = keyof typeof bull.views;
