// T920: fixed-capacity collider list, refilled every frame without allocation (CONTEXT §6.10).
// Spheres (peanut tip), capsules (shafts, jaw blades) and jaw regions (oriented boxes that flatten what they hold).
// Capsules and jaw regions carry a `group`: a particle inside a jaw region ignores capsules of the same group, so
// the blades of a closing stapler squeeze the vessel instead of pushing it out of the jaws.

export interface ColliderCapacity {
  readonly spheres: number;
  readonly capsules: number;
  readonly jaws: number;
}

/** Jaw region record stride: c(3) u(3) v(3) w(3) halfLen halfWidth gap group. */
export const JAW_STRIDE = 16;

export class ColliderSet {
  /** cx, cy, cz, r per sphere. */
  readonly sphere: Float64Array;
  /** ax, ay, az, bx, by, bz, r, group per capsule. */
  readonly capsule: Float64Array;
  /** See JAW_STRIDE. u = closing direction (jaw-plane normal), v = along the jaws, w = u x v. */
  readonly jaw: Float64Array;
  sphereCount = 0;
  capsuleCount = 0;
  jawCount = 0;
  readonly cap: ColliderCapacity;

  constructor(cap: ColliderCapacity) {
    this.cap = { spheres: cap.spheres, capsules: cap.capsules, jaws: cap.jaws };
    this.sphere = new Float64Array(cap.spheres * 4);
    this.capsule = new Float64Array(cap.capsules * 8);
    this.jaw = new Float64Array(cap.jaws * JAW_STRIDE);
  }

  /** Start a new frame's list. */
  clear(): void {
    this.sphereCount = 0;
    this.capsuleCount = 0;
    this.jawCount = 0;
  }

  /** Returns false when the list is full (the collider is dropped). */
  addSphere(cx: number, cy: number, cz: number, r: number): boolean {
    if (this.sphereCount >= this.cap.spheres) return false;
    const o = this.sphereCount++ * 4;
    const s = this.sphere;
    s[o] = cx;
    s[o + 1] = cy;
    s[o + 2] = cz;
    s[o + 3] = r;
    return true;
  }

  addCapsule(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    r: number,
    group = -1,
  ): boolean {
    if (this.capsuleCount >= this.cap.capsules) return false;
    const o = this.capsuleCount++ * 8;
    const c = this.capsule;
    c[o] = ax;
    c[o + 1] = ay;
    c[o + 2] = az;
    c[o + 3] = bx;
    c[o + 4] = by;
    c[o + 5] = bz;
    c[o + 6] = r;
    c[o + 7] = group;
    return true;
  }

  /**
   * Jaw region: oriented box centred at c. u = closing direction (normalised here), v = along the jaws
   * (made orthogonal to u here). halfLen along v, halfWidth along w, gap = half the opening between the jaw faces
   * along u (0 = fully closed). Particles inside are pushed toward the mid-plane and their fill drops to gap / radius.
   */
  addJaw(
    cx: number,
    cy: number,
    cz: number,
    ux: number,
    uy: number,
    uz: number,
    vx: number,
    vy: number,
    vz: number,
    halfLen: number,
    halfWidth: number,
    gap: number,
    group = -1,
  ): boolean {
    if (this.jawCount >= this.cap.jaws) return false;
    let l = Math.hypot(ux, uy, uz);
    if (l < 1e-12) return false;
    ux /= l;
    uy /= l;
    uz /= l;
    const d = vx * ux + vy * uy + vz * uz;
    vx -= d * ux;
    vy -= d * uy;
    vz -= d * uz;
    l = Math.hypot(vx, vy, vz);
    if (l < 1e-12) return false;
    vx /= l;
    vy /= l;
    vz /= l;
    const o = this.jawCount++ * JAW_STRIDE;
    const j = this.jaw;
    j[o] = cx;
    j[o + 1] = cy;
    j[o + 2] = cz;
    j[o + 3] = ux;
    j[o + 4] = uy;
    j[o + 5] = uz;
    j[o + 6] = vx;
    j[o + 7] = vy;
    j[o + 8] = vz;
    j[o + 9] = uy * vz - uz * vy;
    j[o + 10] = uz * vx - ux * vz;
    j[o + 11] = ux * vy - uy * vx;
    j[o + 12] = halfLen;
    j[o + 13] = halfWidth;
    j[o + 14] = Math.max(0, gap);
    j[o + 15] = group;
    return true;
  }
}
