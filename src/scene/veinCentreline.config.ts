// T921 (HILUM_SLICE_A §A4): vein centreline fit settings. Load-time only; lengths in glTF world units (metres).

export const veinCentrelineConfig = {
  /** Fit-path only (a vein with no shipped centreline): points per fitted vein. T993 / Q22: a shipped centreline
   *  keeps its native points on every tier (no fit, no resample), so the tier's chainPoints no longer applies to it. */
  points: 12,
  /** Arc-length slices used while fitting (slice centroids), before resampling to `points`. */
  fitBins: 24,
  /** Project-to-polyline / re-slice rounds after the PCA start (bends converge in 2–3). */
  fitIterations: 4,
  /** (1, 2, 1)/4 smoothing passes over the interior slice centroids per round (ends fixed). */
  smoothPasses: 1,
  /** PCA power-iteration steps for the starting axis. */
  pcaIterations: 32,
  /** Manifest object name suffix for a shipped centreline when `structures.<vein>.centreline.object` is absent. */
  shippedSuffix: '_centreline',
  /** T993: shipped node extras (glTF extras → userData): per-point radius (mm) along the polyline. */
  radiusExtra: 'radius_mm',
  /** T993 junction tie: a branch's leading points that lie within this distance (m) of a point of its parent's
   *  shipped centreline (base pose) are tied to it (v10: V4/V5 points 0–2 = trunk points −5/−3/−1). */
  tieTolerance: 1e-4,
} as const;

/** `points` widened: the active quality tier sets it at load (setCentrelinePoints, T922). */
export type VeinCentrelineConfig = Omit<typeof veinCentrelineConfig, 'points'> & { readonly points: number };
