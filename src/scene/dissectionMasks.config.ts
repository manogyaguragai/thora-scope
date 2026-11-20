// T998 (Hilum slice B4c): dissection masks per layer, in that layer's UV space. docs/HILUM_SLICE_B.md §B4
// "Dissection". Values are first guesses; surgeon to set (brush, thresholds) / perf to set (RT sizes).
import type { QualityName } from '../core/quality';

export const dissectionMasksConfig = {
  /** Mask render target edge (px, square, R8) per quality tier. Low keeps it small (Low budget). */
  sizeByTier: { low: 512, medium: 1024, high: 2048, ultra: 2048 } satisfies Record<QualityName, number>,
  /** Default peanut brush: capsule radius (m) round the swept tip segment, and cleared added per stroke (0..1). */
  brushRadiusM: 0.004,
  brushStrength: 0.35,
  /** Brush falloff: full strength inside radius × this, smooth to 0 at the radius. */
  brushInner: 0.45,
  /** Layer rule: a lower layer takes paint only where the layer above is cleared; the gate rises smoothly
   *  from 0 at gateLo to 1 at gateHi of the upper layer's cleared value. */
  gateLo: 0.5,
  gateHi: 0.8,
  /** A vertex counts as cleared (shares, isClearedNear) at or above this value. */
  clearedThreshold: 0.6,
  /** Q23: a vertex is "over the veins" when its `_VEIN_SHOW` is at least this. */
  veinShowMin: 0.5,
  /** isClearedNear: this fraction of the vertices within the radius must be cleared. */
  nearFraction: 0.5,
  /** Load-time fill→sheet pairing (T998b/c): grid cell (m) and search reach in cells. Within pairUvRadiusM (m) a
   *  sheet vertex with the fill vertex's own UV (± pairUvEps) beats the plain nearest (seam copies on other UV
   *  islands). The shipped pair sits ≈ 0.35 mm apart. */
  pairCellM: 0.002,
  pairMaxRing: 8,
  pairUvRadiusM: 0.001,
  pairUvEps: 0.0001,
  /** Fixed stroke queue between flushes (strokes past this are dropped, stroke() returns false). */
  queueCapacity: 32,
} as const;

export type DissectionMasksConfig = {
  readonly [K in keyof typeof dissectionMasksConfig]: K extends 'sizeByTier'
    ? Readonly<Record<QualityName, number>>
    : number;
};
