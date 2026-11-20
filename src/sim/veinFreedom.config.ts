// T997 (Hilum slice B4b): vein segment freedom (covered → front cleared → free all round) and the stapler window.
// docs/HILUM_SLICE_B.md §B4 "Dissection". Values are first guesses; surgeon to set.

const deg = Math.PI / 180;

export const veinFreedomConfig = {
  /** A peanut tip sample counts for a segment when it lies within this distance (m) of the segment axis. */
  radiusM: 0.009,
  /** Axial slack (m) past either segment end that still counts for that segment. */
  axialSlackM: 0.001,
  /** Half-angle (rad) of the front bin round the bed normal (toward the scope, away from the bed). */
  frontHalfAngle: 50 * deg,
  /** Half-angle (rad) of the behind bin round the reversed bed normal (the bed side). Sides take the rest. */
  behindHalfAngle: 50 * deg,
  /** Separate passes (entries into a bin) needed before that bin counts as cleared. */
  minPasses: 1,
  /** Free run (m) the stapler needs: the vascular stapler jaw width. From instruments_v1 (≈ 12 mm shaft / jaw);
   *  surgeon to set. */
  jawWidthM: 0.012,
} as const;

export type VeinFreedomConfig = { readonly [K in keyof typeof veinFreedomConfig]: number };
