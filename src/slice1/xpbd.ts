// Slice 1 (T1101): one XPBD world for every slice-1 body (lobe tets now; rods, cloth and grasp in T1102/3/5).
// Pure TypeScript, no three.js. Small-steps XPBD (Macklin et al. 2019): fixed substeps with an accumulator, lambdas
// reset every substep. One particle store + constraint blocks: distance, tet volume, soft targets (particle → moving
// point), per-particle contact planes (written by colliders.ts), plus extra blocks registered at build time.
// Capacity comes from the data at construction; step() allocates nothing (tests/unit/slice1-tets.test.ts).

export interface XpbdCapacity {
  particles: number;
  distance: number;
  volume: number;
  targets: number;
  /** Contact-plane slots per particle (one per collider). */
  planesPerParticle: number;
}

export interface XpbdParams {
  substepHz: number;
  maxSubstepsPerFrame: number;
  iterations: number;
  gravity: readonly [number, number, number];
  damping: number;
  maxSpeed: number;
  /** Inversion-guard passes per iteration (T1110; default 1). */
  guardPasses?: number;
  /** T1122b: passes per iteration of the cheap, load-carrying rows (distance, targets, blocks, contacts); the tet
   *  volume rows run once. Default 1. */
  stiffPasses?: number;
}

/** Extra constraint family (rods, bend, cloth attach …). solve() runs stiffPasses times per iteration, after the edges and targets and
 *  before the contact planes; it must not allocate. beginSubstep() resets its lambdas. */
export interface ConstraintBlock {
  beginSubstep(): void;
  solve(w: XpbdWorld): void;
}

export class XpbdWorld {
  readonly params: XpbdParams;
  readonly cap: XpbdCapacity;
  /** Substep (s) and 1 / h² (XPBD compliance scale); both change only via setSubstepMul (T1110). */
  h: number;
  invH2: number;
  /** Current substep multiplier (1 = params.substepHz). */
  substepMul = 1;

  // Particles.
  readonly pos: Float64Array;
  readonly prev: Float64Array;
  readonly vel: Float64Array;
  readonly invMass: Float64Array;
  /** Per-particle gravity scale (1 = full; rods use 0: their weight is carried by unmodelled hilar tissue). */
  readonly gScale: Float64Array;
  /** Per-particle velocity factor per substep, max(0, 1 − damping·h) (params.damping unless set at addParticle). */
  readonly dampF: Float64Array;
  /** Per-particle damping rate (1/s), kept so dampF can follow a substep change. */
  private readonly dampRate: Float64Array;
  particleCount = 0;

  // Distance: (a, b, rest, compliance).
  readonly dA: Int32Array;
  readonly dB: Int32Array;
  readonly dRest: Float64Array;
  readonly dAlpha: Float64Array;
  private readonly dLambda: Float64Array;
  distanceCount = 0;

  // Tet volume: 4 particles (positive orientation), rest volume, compliance.
  readonly vIdx: Int32Array;
  readonly vRest: Float64Array;
  readonly vAlpha: Float64Array;
  /** 1 = one-sided (inversion guard): only acts while V < rest. */
  readonly vOneSided: Uint8Array;
  private readonly vLambda: Float64Array;
  volumeCount = 0;

  // Soft targets: particle → point, compliance, on/off (hilum springs; grasp slots later).
  readonly tP: Int32Array;
  readonly tX: Float64Array;
  readonly tAlpha: Float64Array;
  readonly tOn: Uint8Array;
  /** T1110: per target, the most force (N) it may apply (Infinity = uncapped): the grasp lags, never teleports. */
  readonly tMaxF: Float64Array;
  private readonly tLambda: Float64Array;
  targetCount = 0;

  /** Contact planes [nx, ny, nz, d] at (p·K + k)·4, constraint n·x ≥ d; planeN[p] slots in use (colliders.ts). */
  readonly plane: Float64Array;
  readonly planeN: Uint8Array;
  /** T1110: per particle, the pulsation offset (m, ×3) its colliders' surface has at that node (GPU-pulsed static
   *  meshes): planes act on x − shift, so the beat does not press a node into a collider frozen at rest. */
  readonly planeShift: Float64Array;
  /** T1110: per particle Coulomb friction coefficient on its contact planes (0 = frictionless). */
  readonly fric: Float64Array;

  readonly blocks: ConstraintBlock[] = [];
  /** [0] = substep accumulator (s): typed slot, keeps the hot write unboxed. */
  private readonly clock = new Float64Array(1);
  private readonly gx: number;
  private readonly gy: number;
  private readonly gz: number;

  constructor(cap: XpbdCapacity, params: XpbdParams) {
    this.cap = cap;
    this.params = params;
    this.h = 1 / params.substepHz;
    this.invH2 = params.substepHz * params.substepHz;
    [this.gx, this.gy, this.gz] = params.gravity;
    const P = cap.particles;
    this.pos = new Float64Array(P * 3);
    this.prev = new Float64Array(P * 3);
    this.vel = new Float64Array(P * 3);
    this.invMass = new Float64Array(P);
    this.gScale = new Float64Array(P).fill(1);
    this.dampF = new Float64Array(P).fill(Math.max(0, 1 - params.damping * this.h));
    this.dampRate = new Float64Array(P).fill(params.damping);
    this.dA = new Int32Array(cap.distance);
    this.dB = new Int32Array(cap.distance);
    this.dRest = new Float64Array(cap.distance);
    this.dAlpha = new Float64Array(cap.distance);
    this.dLambda = new Float64Array(cap.distance);
    this.vIdx = new Int32Array(cap.volume * 4);
    this.vRest = new Float64Array(cap.volume);
    this.vAlpha = new Float64Array(cap.volume);
    this.vOneSided = new Uint8Array(cap.volume);
    this.vLambda = new Float64Array(cap.volume);
    this.tP = new Int32Array(cap.targets);
    this.tX = new Float64Array(cap.targets * 3);
    this.tAlpha = new Float64Array(cap.targets);
    this.tOn = new Uint8Array(cap.targets);
    this.tMaxF = new Float64Array(cap.targets).fill(Infinity);
    this.tLambda = new Float64Array(cap.targets);
    this.plane = new Float64Array(P * cap.planesPerParticle * 4);
    this.planeN = new Uint8Array(P);
    this.planeShift = new Float64Array(P * 3);
    this.fric = new Float64Array(P);
  }

  /** Build time. invMass 0 = kinematic. Returns the particle index. */
  addParticle(
    x: number,
    y: number,
    z: number,
    invMass: number,
    gravityScale = 1,
    damping = this.params.damping,
  ): number {
    const i = this.particleCount;
    if (i >= this.cap.particles) throw new Error('[xpbd] particle capacity');
    const o = i * 3;
    this.pos[o] = this.prev[o] = x;
    this.pos[o + 1] = this.prev[o + 1] = y;
    this.pos[o + 2] = this.prev[o + 2] = z;
    this.invMass[i] = invMass;
    this.gScale[i] = gravityScale;
    this.dampF[i] = Math.max(0, 1 - damping * this.h);
    this.dampRate[i] = damping;
    this.particleCount = i + 1;
    return i;
  }

  /** Build time. compliance in m/N. */
  addDistance(a: number, b: number, rest: number, compliance: number): number {
    const i = this.distanceCount;
    if (i >= this.cap.distance) throw new Error('[xpbd] distance capacity');
    this.dA[i] = a;
    this.dB[i] = b;
    this.dRest[i] = rest;
    this.dAlpha[i] = compliance;
    this.distanceCount = i + 1;
    return i;
  }

  /** Build time. Particles in positive orientation; rest volume m³; compliance V0 / K. oneSided: V ≥ rest only. */
  addVolume(
    a: number,
    b: number,
    c: number,
    d: number,
    rest: number,
    compliance: number,
    oneSided = false,
  ): number {
    const i = this.volumeCount;
    if (i >= this.cap.volume) throw new Error('[xpbd] volume capacity');
    this.vIdx.set([a, b, c, d], i * 4);
    this.vRest[i] = rest;
    this.vAlpha[i] = compliance;
    this.vOneSided[i] = oneSided ? 1 : 0;
    this.volumeCount = i + 1;
    return i;
  }

  /** Build time: reserve a target slot (off). setTarget() turns it on. */
  addTarget(p: number, compliance: number): number {
    const i = this.targetCount;
    if (i >= this.cap.targets) throw new Error('[xpbd] target capacity');
    this.tP[i] = p;
    this.tAlpha[i] = compliance;
    this.targetCount = i + 1;
    return i;
  }

  setTarget(slot: number, x: number, y: number, z: number): void {
    const o = slot * 3;
    this.tX[o] = x;
    this.tX[o + 1] = y;
    this.tX[o + 2] = z;
    this.tOn[slot] = 1;
  }

  /** Point a reserved slot at another particle (grasp / debug pull); takes effect at the next setTarget(). */
  setTargetParticle(slot: number, p: number): void {
    this.tP[slot] = p;
  }

  releaseTarget(slot: number): void {
    this.tOn[slot] = 0;
  }

  /** Substeps × m (T1110: more while grasped). Rewrites h, 1 / h² and the damping factors only on change. */
  setSubstepMul(m: number): void {
    if (m === this.substepMul) return;
    this.substepMul = m;
    this.h = 1 / (this.params.substepHz * m);
    this.invH2 = 1 / (this.h * this.h);
    for (let i = 0; i < this.particleCount; i++)
      this.dampF[i] = Math.max(0, 1 - (this.dampRate[i] ?? 0) * this.h);
  }

  /** Advance by a frame of dt seconds in fixed substeps (remainder past maxSubstepsPerFrame dropped). */
  step(dt: number): number {
    const h = this.h;
    const clock = this.clock;
    let acc = (clock[0] ?? 0) + (dt > 0 ? dt : 0);
    let n = Math.floor(acc / h);
    const max = this.params.maxSubstepsPerFrame * this.substepMul;
    if (n > max) {
      n = max;
      acc = 0;
    } else acc -= n * h;
    clock[0] = acc;
    for (let k = 0; k < n; k++) this.substep();
    return n;
  }

  private substep(): void {
    const h = this.h;
    const P = this.particleCount;
    const pos = this.pos;
    const prev = this.prev;
    const vel = this.vel;
    const inv = this.invMass;
    const gx = this.gx;
    const gy = this.gy;
    const gz = this.gz;
    for (let i = 0; i < P; i++) {
      const o = i * 3;
      prev[o] = pos[o] ?? 0;
      prev[o + 1] = pos[o + 1] ?? 0;
      prev[o + 2] = pos[o + 2] ?? 0;
      if ((inv[i] ?? 0) === 0) continue;
      const gh = (this.gScale[i] ?? 1) * h;
      const damp = this.dampF[i] ?? 1;
      const vx = ((vel[o] ?? 0) + gx * gh) * damp;
      const vy = ((vel[o + 1] ?? 0) + gy * gh) * damp;
      const vz = ((vel[o + 2] ?? 0) + gz * gh) * damp;
      pos[o] = (pos[o] ?? 0) + vx * h;
      pos[o + 1] = (pos[o + 1] ?? 0) + vy * h;
      pos[o + 2] = (pos[o + 2] ?? 0) + vz * h;
    }
    this.dLambda.fill(0, 0, this.distanceCount);
    this.vLambda.fill(0, 0, this.volumeCount);
    this.tLambda.fill(0, 0, this.targetCount);
    for (let b = 0; b < this.blocks.length; b++) this.blocks[b]?.beginSubstep();
    for (let it = 0; it < this.params.iterations; it++) {
      this.solveVolume(0);
      for (let sp = 0; sp < (this.params.stiffPasses ?? 1); sp++) {
        this.solveDistance();
        this.solveTargets();
        for (let b = 0; b < this.blocks.length; b++) this.blocks[b]?.solve(this);
        this.solvePlanes();
      }
      // inversion guards last: they win over the sweep that would mirror a flat sliver (passes: T1110)
      for (let g = 0; g < (this.params.guardPasses ?? 1); g++) this.solveVolume(1);
    }
    const vmax = this.params.maxSpeed;
    const vmax2 = vmax * vmax;
    for (let i = 0; i < P; i++) {
      const o = i * 3;
      let vx = ((pos[o] ?? 0) - (prev[o] ?? 0)) / h;
      let vy = ((pos[o + 1] ?? 0) - (prev[o + 1] ?? 0)) / h;
      let vz = ((pos[o + 2] ?? 0) - (prev[o + 2] ?? 0)) / h;
      const s2 = vx * vx + vy * vy + vz * vz;
      if (s2 > vmax2) {
        const f = vmax / Math.sqrt(s2);
        vx *= f;
        vy *= f;
        vz *= f;
      }
      vel[o] = vx;
      vel[o + 1] = vy;
      vel[o + 2] = vz;
    }
  }

  private solveDistance(): void {
    const pos = this.pos;
    const inv = this.invMass;
    const a2 = this.invH2;
    for (let c = 0; c < this.distanceCount; c++) {
      const a = this.dA[c] ?? 0;
      const b = this.dB[c] ?? 0;
      const wa = inv[a] ?? 0;
      const wb = inv[b] ?? 0;
      const w = wa + wb;
      if (w === 0) continue;
      const oa = a * 3;
      const ob = b * 3;
      const dx = (pos[oa] ?? 0) - (pos[ob] ?? 0);
      const dy = (pos[oa + 1] ?? 0) - (pos[ob + 1] ?? 0);
      const dz = (pos[oa + 2] ?? 0) - (pos[ob + 2] ?? 0);
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-12) continue;
      const at = (this.dAlpha[c] ?? 0) * a2;
      const lam = this.dLambda[c] ?? 0;
      const dl = (-(len - (this.dRest[c] ?? 0)) - at * lam) / (w + at);
      this.dLambda[c] = lam + dl;
      const s = dl / len;
      pos[oa] = (pos[oa] ?? 0) + wa * s * dx;
      pos[oa + 1] = (pos[oa + 1] ?? 0) + wa * s * dy;
      pos[oa + 2] = (pos[oa + 2] ?? 0) + wa * s * dz;
      pos[ob] = (pos[ob] ?? 0) - wb * s * dx;
      pos[ob + 1] = (pos[ob + 1] ?? 0) - wb * s * dy;
      pos[ob + 2] = (pos[ob + 2] ?? 0) - wb * s * dz;
    }
  }

  /** C = V − V0, V = (x1−x0)·((x2−x0)×(x3−x0)) / 6. */
  /** guards 0: two-sided volume constraints; 1: one-sided inversion guards only. */
  private solveVolume(guards: number): void {
    const pos = this.pos;
    const inv = this.invMass;
    const idx = this.vIdx;
    const a2 = this.invH2;
    for (let c = 0; c < this.volumeCount; c++) {
      if ((this.vOneSided[c] ?? 0) !== guards) continue;
      const i0 = idx[c * 4] ?? 0;
      const i1 = idx[c * 4 + 1] ?? 0;
      const i2 = idx[c * 4 + 2] ?? 0;
      const i3 = idx[c * 4 + 3] ?? 0;
      const o0 = i0 * 3;
      const o1 = i1 * 3;
      const o2 = i2 * 3;
      const o3 = i3 * 3;
      const x0 = pos[o0] ?? 0;
      const y0 = pos[o0 + 1] ?? 0;
      const z0 = pos[o0 + 2] ?? 0;
      const ax = (pos[o1] ?? 0) - x0;
      const ay = (pos[o1 + 1] ?? 0) - y0;
      const az = (pos[o1 + 2] ?? 0) - z0;
      const bx = (pos[o2] ?? 0) - x0;
      const by = (pos[o2 + 1] ?? 0) - y0;
      const bz = (pos[o2 + 2] ?? 0) - z0;
      const cx = (pos[o3] ?? 0) - x0;
      const cy = (pos[o3 + 1] ?? 0) - y0;
      const cz = (pos[o3 + 2] ?? 0) - z0;
      // Gradients (÷6): g1 = b×c, g2 = c×a, g3 = a×b, g0 = −(g1 + g2 + g3).
      const g1x = (by * cz - bz * cy) / 6;
      const g1y = (bz * cx - bx * cz) / 6;
      const g1z = (bx * cy - by * cx) / 6;
      const vol = ax * g1x + ay * g1y + az * g1z;
      if (guards && vol >= (this.vRest[c] ?? 0)) continue; // guard inactive: skip the other gradients
      const g2x = (cy * az - cz * ay) / 6;
      const g2y = (cz * ax - cx * az) / 6;
      const g2z = (cx * ay - cy * ax) / 6;
      const g3x = (ay * bz - az * by) / 6;
      const g3y = (az * bx - ax * bz) / 6;
      const g3z = (ax * by - ay * bx) / 6;
      const g0x = -(g1x + g2x + g3x);
      const g0y = -(g1y + g2y + g3y);
      const g0z = -(g1z + g2z + g3z);
      const w0 = inv[i0] ?? 0;
      const w1 = inv[i1] ?? 0;
      const w2 = inv[i2] ?? 0;
      const w3 = inv[i3] ?? 0;
      const den =
        w0 * (g0x * g0x + g0y * g0y + g0z * g0z) +
        w1 * (g1x * g1x + g1y * g1y + g1z * g1z) +
        w2 * (g2x * g2x + g2y * g2y + g2z * g2z) +
        w3 * (g3x * g3x + g3y * g3y + g3z * g3z);
      const at = (this.vAlpha[c] ?? 0) * a2;
      if (den + at < 1e-30) continue;
      const lam = this.vLambda[c] ?? 0;
      const dl = (-(vol - (this.vRest[c] ?? 0)) - at * lam) / (den + at);
      this.vLambda[c] = lam + dl;
      const s0 = w0 * dl;
      const s1 = w1 * dl;
      const s2 = w2 * dl;
      const s3 = w3 * dl;
      pos[o0] = x0 + s0 * g0x;
      pos[o0 + 1] = y0 + s0 * g0y;
      pos[o0 + 2] = z0 + s0 * g0z;
      pos[o1] = (pos[o1] ?? 0) + s1 * g1x;
      pos[o1 + 1] = (pos[o1 + 1] ?? 0) + s1 * g1y;
      pos[o1 + 2] = (pos[o1 + 2] ?? 0) + s1 * g1z;
      pos[o2] = (pos[o2] ?? 0) + s2 * g2x;
      pos[o2 + 1] = (pos[o2 + 1] ?? 0) + s2 * g2y;
      pos[o2 + 2] = (pos[o2 + 2] ?? 0) + s2 * g2z;
      pos[o3] = (pos[o3] ?? 0) + s3 * g3x;
      pos[o3 + 1] = (pos[o3 + 1] ?? 0) + s3 * g3y;
      pos[o3 + 2] = (pos[o3 + 2] ?? 0) + s3 * g3z;
    }
  }

  /** C = |x − t|, zero rest length. */
  private solveTargets(): void {
    const pos = this.pos;
    const inv = this.invMass;
    const a2 = this.invH2;
    for (let c = 0; c < this.targetCount; c++) {
      if (!this.tOn[c]) continue;
      const p = this.tP[c] ?? 0;
      const w = inv[p] ?? 0;
      if (w === 0) continue;
      const o = p * 3;
      const dx = (pos[o] ?? 0) - (this.tX[c * 3] ?? 0);
      const dy = (pos[o + 1] ?? 0) - (this.tX[c * 3 + 1] ?? 0);
      const dz = (pos[o + 2] ?? 0) - (this.tX[c * 3 + 2] ?? 0);
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-12) continue;
      const at = (this.tAlpha[c] ?? 0) * a2;
      const lam = this.tLambda[c] ?? 0;
      let dl = (-len - at * lam) / (w + at);
      const cap = (this.tMaxF[c] ?? Infinity) * this.h * this.h; // |λ| ≤ F·h²
      if (lam + dl < -cap) dl = -cap - lam;
      this.tLambda[c] = lam + dl;
      const s = (w * dl) / len;
      pos[o] = (pos[o] ?? 0) + s * dx;
      pos[o + 1] = (pos[o + 1] ?? 0) + s * dy;
      pos[o + 2] = (pos[o + 2] ?? 0) + s * dz;
    }
  }

  /** Hard one-sided contact: n·x ≥ d (static colliders, so the particle alone moves). */
  private solvePlanes(): void {
    const pos = this.pos;
    const pl = this.plane;
    const sh = this.planeShift;
    const K = this.cap.planesPerParticle;
    for (let p = 0; p < this.particleCount; p++) {
      const n = this.planeN[p] ?? 0;
      if (n === 0 || (this.invMass[p] ?? 0) === 0) continue;
      const o = p * 3;
      for (let k = 0; k < n; k++) {
        const q = (p * K + k) * 4;
        const nx = pl[q] ?? 0;
        const ny = pl[q + 1] ?? 0;
        const nz = pl[q + 2] ?? 0;
        const c =
          nx * ((pos[o] ?? 0) - (sh[o] ?? 0)) +
          ny * ((pos[o + 1] ?? 0) - (sh[o + 1] ?? 0)) +
          nz * ((pos[o + 2] ?? 0) - (sh[o + 2] ?? 0)) -
          (pl[q + 3] ?? 0);
        if (c >= 0) continue;
        pos[o] = (pos[o] ?? 0) - c * nx;
        pos[o + 1] = (pos[o + 1] ?? 0) - c * ny;
        pos[o + 2] = (pos[o + 2] ?? 0) - c * nz;
        const mu = this.fric[p] ?? 0;
        if (mu === 0) continue;
        // Coulomb (position level): cancel the substep's tangential slide up to mu × the normal correction
        const prev = this.prev;
        const dx = (pos[o] ?? 0) - (prev[o] ?? 0);
        const dy = (pos[o + 1] ?? 0) - (prev[o + 1] ?? 0);
        const dz = (pos[o + 2] ?? 0) - (prev[o + 2] ?? 0);
        const dn = dx * nx + dy * ny + dz * nz;
        const tx = dx - dn * nx;
        const ty = dy - dn * ny;
        const tz = dz - dn * nz;
        const tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
        if (tl < 1e-15) continue;
        const f = Math.min(1, (-c * mu) / tl);
        pos[o] = (pos[o] ?? 0) - f * tx;
        pos[o + 1] = (pos[o + 1] ?? 0) - f * ty;
        pos[o + 2] = (pos[o + 2] ?? 0) - f * tz;
      }
    }
  }
}
