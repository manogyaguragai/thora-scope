// B4 reflection limit (T996): the grasper's pull on `retract_hilum` is capped by dissection progress.
// Separate from retraction.config.ts (that file drives the drag; this one only bounds the result).
export const reflectionConfig = {
  /** Limit with the hilar fascia intact (start of step 2). Surgeon to set. */
  intact: 0.3,
  /** Limit once the fascia over and around the veins is fully cleared; never exceeded before vein division. Surgeon to set. */
  beforeDivisionMax: 0.55,
  /** Limit after the vein is divided and the remaining fascia fully cleared. Surgeon to set. */
  full: 1,
  /** Over-pull flag sets when the request exceeds the limit by more than this (weight units). Surgeon to set. */
  overPullOn: 0.03,
  /** Over-pull flag clears when the excess drops below this (hysteresis, < overPullOn). Surgeon to set. */
  overPullOff: 0.01,
} as const;
