// T1013: hilar strands (dissect layer 3) near the chain veins ride the vein chain (strandFollow.ts). Load-time only.

export const strandFollowConfig = {
  /** Manifest node role of the strand mesh. */
  role: 'dissectLayer3',
  /** Follow weight by distance to the nearest vein centreline, in units of that vein's rest radius there: 1 inside
   *  `inner`, smoothstep to 0 at `outer` (the strands between stretch instead of piercing the moved vein). */
  inner: 3,
  outer: 6,
  /** A followed strand vertex the shape keys left inside its vein (radial distance < clearance × the vein's rest radius,
   *  in the morph-target frame) is pushed out to that radius before the chain's cross-section scales apply. */
  clearance: 1.2,
} as const;
