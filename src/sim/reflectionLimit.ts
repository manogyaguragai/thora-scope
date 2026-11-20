// B4 reflection limit (T996): pure logic, not wired (T1000 wires it).
import { reflectionConfig as C } from './reflection.config';

export interface ReflectionState {
  /** Share 0..1 of layer 1–2 fascia cleared over and around the veins (Q23). */
  fasciaClearedShare: number;
  /** Share 0..1 of the remaining fascia cleared after vein division. */
  remainingClearedShare: number;
  veinDivided: boolean;
}

export interface LimitResult {
  weight: number;
  overPull: boolean;
  overBy: number;
}

const clamp01 = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x);
const smooth = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

/** Maximum `retract_hilum` weight allowed for the given dissection state. Never > beforeDivisionMax before division. */
export function reflectionLimit(s: ReflectionState): number {
  if (!s.veinDivided) {
    return C.intact + (C.beforeDivisionMax - C.intact) * smooth(s.fasciaClearedShare);
  }
  return C.beforeDivisionMax + (C.full - C.beforeDivisionMax) * smooth(s.remainingClearedShare);
}

/** Caps `requested` at `limit`; writes into `out` (reused, no allocation). `out.overPull` carries the previous flag
 *  in (hysteresis: sets above limit+overPullOn, clears below limit+overPullOff). Pure hold, no damage semantics. */
export function applyLimit(requested: number, limit: number, out: LimitResult): LimitResult {
  const excess = requested - limit;
  out.weight = excess > 0 ? limit : requested;
  out.overBy = excess > 0 ? excess : 0;
  out.overPull = out.overPull ? excess > C.overPullOff : excess > C.overPullOn;
  return out;
}

export function createLimitResult(): LimitResult {
  return { weight: 0, overPull: false, overBy: 0 };
}
