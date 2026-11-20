// T1003 (Hilum slice B4h): practice steps 2–3 completion thresholds on the T1000 dissection state.
// docs/HILUM_SLICE_B.md §B4, QUESTIONS Q18/Q20/Q23. First guesses; surgeon to set.
import { dissectionConfig } from './dissection.config';
import { reflectionConfig } from './reflection.config';

export const practiceGatesConfig = {
  /** Layer 1 (sheet): Q23 share of the vertices over the veins cleared that counts as "opened over the vein". */
  sheetOverVein: 0.25,
  /** Layer 2 (fat under the sheet): same share that counts as "fat cleared off the vein". */
  fatOverVein: 0.2,
  /** The 0.55 gate passes this far (weight units) below the limit (shares approach it smoothly); step 4 has none. */
  limitTolerance: 0.02,
  /** Reflection limit that ends the pre-division clearing (B4 table: 0.55). */
  limitBeforeDivision: reflectionConfig.beforeDivisionMax,
  /** Practice wiring re-reads the dissection state (limit, free window; shares when strokes were made) this often. */
  pollMs: 100,
  /** Q20: step 4 may start once the limit reaches this (0.85). */
  limitStep4: dissectionConfig.step4Threshold,
} as const;
