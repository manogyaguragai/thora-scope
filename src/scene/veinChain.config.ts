// T922 (HILUM_SLICE_A §A4): chain-driven vein rendering. The solver's physical values live in
// src/sim/physics/physics.config.ts; these are the render / wiring values. Lengths in metres. Every value is a
// placeholder, surgeon to set.
import { registerTunable } from '../core/tuning';
import { instrumentGeom as G } from './instruments.config';

export const veinChainConfig = {
  /** Data texture rows per vein: two sets of 4 (heart side / whole vein, then lobe side after a split: chain pos +
   *  radius factor · target + fill · frame rotation · chain tangent + strain) + 1 row (texel 0: cut arc, 2 = none). */
  rowsPerVein: 9,
  /** T993 / Q22: data texture width = the most particles one vein may have. Veins keep their native shipped points
   *  on every tier (v10: 32 / 41 / 33), so the per-tier chainPoints no longer sizes the chain; each vein's own K is
   *  written into its row 8 (texel 0 .y). A vein with more points than this is left morph-only (warned at load). */
  texWidth: 48,
  /** T923 stapled ends: arc span (fraction of the vein) each side of the cut flattened to `fill` along the jaw normal
   *  (a sealed, flat staple line), at least `flatM` (m; T995: the staple rows sit on the flat part: full flat to half
   *  of it); the lobe stump's cut end springs back `lobeRetract` (m) toward the lobe (the heart end retracts physics
   *  split.heartRetract), so the two sealed ends stand apart; the staple line spans `lineWidthR` × the vein radius
   *  across the sealed end (T995: 2.2 → two staples per row). Staple legs reach `legClearM` past the sealed thickness
   *  (≈ 2 wires: the crowns sit on the faces, the legs never stand out as plates).
   *  T995 (HILUM_SLICE_B §B3 Stumps): at a cut, every corner of the triangles across it pinches onto one straight seam
   *  line at its piece's cut end (fill `seamFill`): the band reaches the farthest corner × `seamK` + `bandEps` (arc), at
   *  most `bandMaxM` (m); over `rampM` (m) before the band the two walls close from `fill` down to the seam. Triangles
   *  across the cut are dropped (`sideEps`: shader threshold). The heart stump's cut end settles `heartDropM` (m) toward
   *  the bed (slack.depthSign × the bed normal, easing in from the heart pin); `minGapM` (m) is the least gap between
   *  the two cut ends 1 s after the fire (unit test). Once the line rides the stapled ends: `rows` staple rows per side,
   *  set back `rowSetbackM` (m) from the knife line (the first row hugs the sealed edge), `pitchK` × the crown apart
   *  along a row (as many as fit, stagger included, in lineWidthR × the radius), turning with each end
   *  (its tangent: the chord over its last `endSpan` chain segments).
   *  Placeholders, surgeon to set. */
  seal: {
    arc: 0.06,
    flatM: 0.005,
    fill: 0.12,
    lobeRetract: 0.004,
    lineWidthR: 2.2,
    legClearM: 0.0002, // T1016: 0.4 → 0.2 mm (legs seated in the sealed end, not standing out)
    seamK: 1,
    bandEps: 0.0005,
    bandMaxM: 0.004,
    rampM: 0.002,
    rowSetbackM: 0,
    pitchK: 1, // T1016 (B6 critic: sparse long staples): crowns just touching, staggered rows fill the gaps
    endSpan: 3,
    seamFill: 0.02,
    sideEps: 0.001,
    heartDropM: 0.002,
    minGapM: 0.004,
    rows: 3, // T1016: 2 → 3 staggered rows per side (refs: dense triple line)
  },
  /** T923 jaws as colliders (stapler on a chain vein): jaw plate half-thickness (m); the half opening when not
   *  closing = engaged vessel radius × openR. Placeholder, surgeon to set. */
  jaw: { halfThick: 0.0012, openR: 1.2 },
  /** T923 over-stretch: any particle past `stretch` × its posed length starts the existing bleed (once; re-armed below
   *  `rearm`) once held past it for `holdS` s (pose jumps are transient). Placeholder, surgeon to set. */
  overstretch: { stretch: 1.6, rearm: 1.3, holdS: 0.3 },
  /** Rendered thinning = solver radius factor (1/√stretch, volume kept) ^ thinGain (> 1: a thin-walled vein empties
   *  as it is drawn out, so it narrows faster than a solid rod). */
  thinGain: 3,
  /** Heart-end pin: rides the heartbeat pulse of the structure its heart end lies against (manifest heartSide[0]),
   *  along that structure's surface normal at the nearest vertex. Off = 0. */
  heartPinPulseGain: 1,
  /** Rendered radius factor never falls below this (a stretched vein thins to a cord, not to nothing). */
  minRadiusFactor: 0.45,
  /** Cross-section widening at fill 0 (a flattened round tube keeps its perimeter: half-width → π/2 × radius). Only
   *  below the solver's tension-fill floor (jaws); tension alone flattens without widening (the vein empties). */
  flattenWiden: Math.PI / 2 - 1,
  /** World axis the vein flattens along under tension until a jaw sets its own (T923: the jaw closing normal). */
  flattenAxis: [0, 1, 0] as readonly [number, number, number],
  /** Strain colour: lightens toward `color` by `amount` × strain, strain = (stretch − 1) / `range`, clamped 0..1. */
  strain: { color: '#7a5266', amount: 0.2, range: 0.3 },
  /** T994 (HILUM_SLICE_B §B3): soft-target compliance (m/N) of the vein chains: the shape-key pose is only a weak pull;
   *  rest length (physics chain.minLengthFrac), bend (chain.maxBendDeg) and the two pinned ends own the shape.
   *  Placeholder, surgeon to set. */
  targetCompliance: 2,
  /** T994: gravity on the vein chains as a fraction of physics gravity (the hilar tissue carries the veins; a weak
   *  target cannot hold a vein against full gravity without a visible sag). Placeholder, surgeon to set. */
  gravityScale: 0,
  /** T994 slack bow (VeinChainCore.slackBow): only when the rest length exceeds the pose's by more than this fraction;
   *  bisection steps for its amplitude. */
  bowMinSlack: 0.002,
  /** T994: the bed the veins lie on; the slack bow stays tangent to it (at the vein's middle, load time) so a slack vein
   *  curves along its bed, under the hilar fascia, never up through it. */
  bedStructure: 'pericardium',
  bowIterations: 18,
  /** T994b (Q25): a slack pose (collapse_RML leaves V4 at 0.57 of its length) holds more vein than the space under the
   *  hilar fascia beside it: the bow goes sideways in the bed only up to `latMaxM` (m); the rest of its amplitude goes
   *  `depthSign` × the bed normal (−1: down into the hilar fat, toward the bed, ~20 mm deep under V4), never up through
   *  the sheet. The bow spans only the sheet-covered run from the junction when it has ≥ `minCoveredPts` points (the
   *  slack tucks under the fascia; the uncovered part toward the lobe keeps its pose). Placeholders, surgeon to set. */
  slack: { latMaxM: 0.0015, depthSign: -1, minCoveredPts: 6 },
  /** T994b: the fascia sheet over the veins as a ceiling. At load, per centreline point and per shape key, the sheet's
   *  height above the posed point along the bed normal (ray) → clearance, morph-blended like the centreline; a whole
   *  vein's free particles stay ≤ clearance − radius × radiusFrac (never below the pose itself + floorM) under it. No
   *  hit within `coverM` (m) = not covered (clearance = coverM: never binding). Stapler jaws on a vein: off. */
  sheet: { structure: 'mediastinal_pleura_hilum', coverM: 0.03, radiusFrac: 1, floorM: 0 },
  /** Data texture is re-uploaded only when a texel moved by more than this (m, or unit-less factors). */
  uploadEpsilon: 1e-6,
  /** Frame dt cap (s) fed to the solver (tab stalls). */
  maxDt: 0.05,
  /** Solver-time average: exponential moving average weight of the newest frame. */
  timingAlpha: 0.05,
  /** Instrument colliders, per tool kind, in the tool's local frame (tip at the origin, the shaft runs along −Z).
   *  `capsule`: from z = −start to z = −end, radius r (jawed heads are left out: they straddle the vessel, T923 adds
   *  jaws). `sphere`: centre z, radius r. */
  colliders: {
    default: { capsule: { start: 0.02, end: G.shaft.length, r: G.shaft.radius } },
    cautery: { capsule: { start: 0, end: G.shaft.length, r: G.shaft.radius } },
    sucker: { capsule: { start: 0, end: G.shaft.length, r: G.shaft.radius } },
    peanut: {
      sphere: { z: -G.peanut.radius, r: G.peanut.radius }, // the gauze ball's leading end
      capsule: { start: 2 * G.peanut.radius * G.peanut.elongation, end: G.shaft.length, r: G.shaft.radius },
    },
    stapler: {
      capsule: {
        start: G.stapler.headLength + G.stapler.jointLength,
        end: G.stapler.shaftLength,
        r: G.stapler.shaftRadius,
      },
    },
  } as Readonly<Record<string, ToolColliders>>,
} as const;

export interface ToolColliders {
  capsule?: { start: number; end: number; r: number };
  sphere?: { z: number; r: number };
}

// T924: ?tune panel (src/core/tuning.ts). Read per frame / per action; uniform-backed ones (strain, seal, flatten)
// are re-pushed by veinChainShader.ts on change.
registerTunable('veinChain', veinChainConfig, [
  { key: 'seal.arc', min: 0, max: 0.3, step: 0.005, unit: 'arc' },
  { key: 'seal.flatM', min: 0, max: 0.015, step: 0.0005, unit: 'm' },
  { key: 'seal.seamFill', min: 0, max: 0.5, step: 0.01, unit: '0..1' },
  { key: 'seal.heartDropM', min: 0, max: 0.006, step: 0.0005, unit: 'm' },
  { key: 'seal.fill', min: 0, max: 1, step: 0.01, unit: '0..1' },
  { key: 'seal.lobeRetract', min: 0, max: 0.02, step: 0.0005, unit: 'm' },
  { key: 'seal.lineWidthR', min: 0.5, max: 4, step: 0.05, unit: 'x radius' },
  { key: 'jaw.halfThick', min: 0.0002, max: 0.004, step: 0.0001, unit: 'm' },
  { key: 'jaw.openR', min: 0.5, max: 3, step: 0.05, unit: 'x radius' },
  { key: 'overstretch.stretch', min: 1.05, max: 3, step: 0.05, unit: 'x' },
  { key: 'overstretch.rearm', min: 1, max: 3, step: 0.05, unit: 'x' },
  { key: 'targetCompliance', min: 0.01, max: 20, step: 0.01, unit: 'm/N', reload: true },
  { key: 'thinGain', min: 1, max: 10, step: 0.1, unit: 'exp' },
  { key: 'minRadiusFactor', min: 0.1, max: 1, step: 0.01, unit: 'x' },
  { key: 'heartPinPulseGain', min: 0, max: 3, step: 0.05, unit: 'x' },
  { key: 'flattenWiden', min: 0, max: 1, step: 0.01, unit: 'x' },
  { key: 'strain.amount', min: 0, max: 1, step: 0.01, unit: '0..1' },
  { key: 'strain.range', min: 0.05, max: 1, step: 0.01, unit: 'stretch' },
]);
