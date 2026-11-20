// T920 (Hilum slice A3): XPBD chain solver settings. SI units throughout (metres, seconds, kilograms, newtons).
// Axes per CONTEXT §7.1: +X head, +Y patient's right = up toward the ceiling, +Z anterior; gravity -Y (toward the
// mediastinum with the patient on the left side). Every physical value is a placeholder, surgeon to set.

import { registerTunable } from '../../core/tuning';

export const physicsConfig = {
  /** Fixed substep rate (Hz). The world advances in whole substeps with an accumulator. */
  substepHz: 120,
  /** Most substeps run in one step() call; the rest of the accumulator is dropped (tab stalls, debugger). */
  maxSubstepsPerStep: 6,
  /** Constraint passes per substep (small-steps XPBD: 1 is usually enough). */
  iterations: 2,

  /** Gravity (m/s^2), -Y. Placeholder, surgeon to set (tissue support makes the real sag smaller). */
  gravity: [0, -9.81, 0] as readonly [number, number, number],
  /** Velocity damping (1/s): v *= max(0, 1 - damping * h) per substep. Placeholder, surgeon to set. */
  damping: 5,
  /** Speed cap (m/s) after each substep; guards against colliders teleported through the chain. */
  maxSpeed: 1.5, // m/s velocity clamp (stability guard) — placeholder, surgeon to set

  /** Capacity, allocated once at construction. */
  capacity: {
    /** Chain slots; each split uses two more. */
    chains: 32,
    /** Particles in total (bump-allocated; each split uses N + 2 more). */
    particles: 512,
    /** Collider slots per frame. */
    spheres: 8,
    capsules: 16,
    jaws: 2,
  },

  /** Default per-chain material, used when createChain gets no override. */
  chain: {
    /** Vessel outer radius at rest (m). Placeholder, surgeon to set. */
    radius: 0.005,
    /** Linear density (kg/m), blood-filled vein. Placeholder, surgeon to set. */
    massPerLength: 0.08,
    /** Axial stiffness EA (N per unit strain); segment compliance = restLength / EA. Placeholder, surgeon to set. */
    axialStiffness: 4,
    /** Bend compliance for the (i, i+2) distance constraint (m/N). Placeholder, surgeon to set. */
    bendCompliance: 0.02,
    /** Soft-target (posed rest position) compliance (m/N). Placeholder, surgeon to set. */
    targetCompliance: 0.05,
    /** T994 (HILUM_SLICE_B §B3): a segment never rests shorter than this fraction of its load-time length, whatever the
     *  pose (setRestPose): a shortening pose leaves slack. Placeholder, surgeon to set. */
    minLengthFrac: 0.9,
    /** T994: largest turn between neighbouring segments (degrees), hard: slack curves gently, never kinks. Placeholder,
     *  surgeon to set. */
    maxBendDeg: 30,
    /** T994: a joint the load-time shape already turns past maxBendDeg keeps that turn + this margin (degrees) as its
     *  limit (exactly its own turn, the hard projection would keep firing on rounding and shorten the vein). */
    sharpTurnMarginDeg: 3,
  },

  /** Per-particle outputs. */
  output: {
    /** Stretch at which tension alone has flattened the vessel to `fillMinTension`. Placeholder, surgeon to set. */
    fillFlatStretch: 2,
    /** Lowest fill that tension alone can reach (0 flat .. 1 round). Placeholder, surgeon to set. */
    fillMinTension: 0.35,
    /** Lowest fill inside a closed jaw region (a stapled vein is a flat ribbon, not zero). */
    fillMinJaw: 0.08,
  },

  /** split(): stump behaviour. */
  split: {
    /** Heart-side cut end retracts this far (m) toward its pin. Placeholder, surgeon to set (2-3 mm). */
    heartRetract: 0.0025,
    /** The cut is kept at least this fraction of a segment away from either neighbouring particle. */
    minCutFraction: 0.2,
    /** A retracted end segment keeps at least this fraction of its cut length. */
    minSegmentFraction: 0.25,
    /** Lobe-side stump keeps its soft targets (false: hangs free from the lobe pin under gravity). */
    lobeKeepsTargets: false,
  },
} as const;

/** Widened (non-literal) shape so tests and quality tiers can pass their own values. */
type Widen<T> = T extends number
  ? number
  : T extends boolean
    ? boolean
    : { readonly [K in keyof T]: Widen<T[K]> };
export type PhysicsConfig = Widen<typeof physicsConfig>;

// T924: ?tune panel (src/core/tuning.ts). Live unless `reload` (copied at world construction / createChain).
registerTunable('solver', physicsConfig, [
  { key: 'substepHz', min: 30, max: 480, step: 10, unit: 'Hz', reload: true },
  { key: 'maxSubstepsPerStep', min: 1, max: 12, step: 1, unit: 'substeps' },
  { key: 'iterations', min: 1, max: 8, step: 1, unit: 'passes' },
  { key: 'damping', min: 0, max: 50, step: 0.5, unit: '1/s' },
  { key: 'maxSpeed', min: 0.1, max: 5, step: 0.1, unit: 'm/s' },
  { key: 'chain.radius', min: 0.001, max: 0.015, step: 0.0005, unit: 'm', reload: true },
  { key: 'chain.massPerLength', min: 0.005, max: 0.5, step: 0.005, unit: 'kg/m', reload: true },
  { key: 'chain.axialStiffness', min: 0.1, max: 50, step: 0.1, unit: 'N/strain', reload: true },
  { key: 'chain.bendCompliance', min: 0.0005, max: 0.2, step: 0.0005, unit: 'm/N', reload: true },
  { key: 'chain.targetCompliance', min: 0.001, max: 0.5, step: 0.001, unit: 'm/N', reload: true },
  { key: 'chain.minLengthFrac', min: 0.5, max: 1, step: 0.01, unit: 'x', reload: true },
  { key: 'chain.maxBendDeg', min: 5, max: 90, step: 1, unit: 'deg', reload: true },
  { key: 'output.fillFlatStretch', min: 1.1, max: 4, step: 0.05, unit: 'x' },
  { key: 'output.fillMinTension', min: 0, max: 1, step: 0.01, unit: '0..1' },
  { key: 'output.fillMinJaw', min: 0, max: 1, step: 0.01, unit: '0..1' },
  { key: 'split.heartRetract', min: 0, max: 0.01, step: 0.0005, unit: 'm' },
]);
