// T920 (Hilum slice A3): XPBD chain solver for thin vessels. Pure TypeScript, no three.js.
// Small-steps XPBD (Macklin et al. 2019): fixed substeps with an accumulator, lambdas reset every substep.
// Constraints per chain: stretch (i, i+1), bend (i, i+2), per-particle soft target (posed rest position), pins to
// moving anchors, collisions with the ColliderSet. Outputs per particle: stretch, fill, radiusFactor, arc.
// All storage is allocated once in the constructor; step() allocates nothing (tests/unit/physics-chain.test.ts).
// Convention: particle 0 of a chain is the proximal (heart) end; split() keeps that side as the "heart" piece.
import { ColliderSet, JAW_STRIDE } from './colliders';
import { physicsConfig, type PhysicsConfig } from './physics.config';

export interface ChainOptions {
  radius?: number;
  massPerLength?: number;
  axialStiffness?: number;
  bendCompliance?: number;
  targetCompliance?: number;
  /** T994: floor of each segment's rest length as a fraction of its load-time length (setRestPose). */
  minLengthFrac?: number;
  /** T994: largest turn (degrees) between neighbouring segments, a hard limit (slack curves, never kinks). */
  maxBendDeg?: number;
}

/** Reusable out-record for split(). */
export interface SplitResult {
  heart: number;
  lobe: number;
  /** Cut position in root-arc space (the s actually used, after minCutFraction snapping). */
  s: number;
}

/** Pin addressing: END_LAST pins the last particle; any other value >= 0 is a particle index in the chain. */
export const END_FIRST = 0;
export const END_LAST = -1;

export class ChainWorld {
  readonly cfg: PhysicsConfig;
  readonly colliders: ColliderSet;
  readonly h: number;

  // Particles (bump-allocated).
  readonly pos: Float64Array;
  private readonly prev: Float64Array;
  private readonly vel: Float64Array;
  readonly target: Float64Array;
  private readonly anchor: Float64Array;
  private readonly anchorPrev: Float64Array;
  private readonly invMass: Float64Array;
  readonly pinned: Uint8Array;
  readonly targetOn: Uint8Array;
  /** T994b: one-sided ceiling per particle, [nx, ny, nz, d] at p·4: n·x ≤ d (n unit), applied while ceilOn[p] (the
   *  caller writes both; instruments still win: colliders run after it). Cleared on createChain / split. */
  readonly ceil: Float64Array;
  readonly ceilOn: Uint8Array;
  /** T1000: per-particle multiplier on its chain's soft-target compliance (1 = as configured; < 1 = held firmer, e.g. a
   *  vein still tied to its bed; > 1 = looser). The caller writes it; 1 on createChain / split. */
  readonly targetScale: Float32Array;
  /** Rest length of segment (i, i+1), stored at i. */
  private readonly segRest: Float64Array;
  /** Rest bend offset of the triple (i, i+1, i+2) (see midOffset), stored at i. */
  private readonly bendRest: Float64Array;
  /** T994: load-time (native) segment rest length / bend offset; setRestPose never goes below minLengthFrac of these. */
  private readonly segNative: Float64Array;
  private readonly bendNative: Float64Array;
  /** T994: turn limit of the triple (i, i+1, i+2), stored at i, as sin(half the largest turn): max(maxBendDeg, the
   *  load-time turn there), so the load-time shape is never forced; 1 = no limit (cut ends). */
  private readonly turnLim: Float64Array;
  /** Root-chain arc position 0..1 of each particle (renderer maps vertices by it). */
  readonly arc: Float32Array;
  readonly stretch: Float32Array;
  readonly fill: Float32Array;
  readonly radiusFactor: Float32Array;
  private readonly jawFill: Float32Array;
  private readonly jawGroup: Float64Array;
  /** Current segment length (i, i+1) at i, scratch for writeOutputs. */
  private readonly segLen: Float64Array;
  /** Jacobi correction accumulator (stretch pass). */
  private readonly jacobi: Float64Array;
  particleCount = 0;

  // Chains.
  readonly chainStart: Int32Array;
  readonly chainCount: Int32Array;
  readonly chainActive: Uint8Array;
  /** Root chain id each chain came from (itself for a root). */
  readonly chainRoot: Int32Array;
  readonly chainArcLo: Float32Array;
  readonly chainArcHi: Float32Array;
  private readonly chainRadius: Float64Array;
  private readonly chainMassPerLength: Float64Array;
  private readonly chainStretchK: Float64Array;
  private readonly chainBendC: Float64Array;
  private readonly chainTargetC: Float64Array;
  private readonly chainMinLen: Float64Array;
  private readonly chainRootLength: Float64Array;
  /** Shared stretch mass term per chain: 2 x largest inverse mass. */
  private readonly chainWDen: Float64Array;
  chainSlots = 0;

  /** pos, prev, vel, target, anchor, anchorPrev: the per-particle vec3 arrays a cut particle interpolates. */
  private readonly lerpList: readonly Float64Array[];
  /** [0] = substep accumulator (s). A typed slot, not a field: keeps every hot write unboxed. */
  private readonly clock = new Float64Array(1);
  /** setAnchor's position slot. */
  private readonly anc = new Float64Array(3);
  private readonly gx: number;
  private readonly gy: number;
  private readonly gz: number;

  constructor(cfg: PhysicsConfig = physicsConfig) {
    this.cfg = cfg;
    this.h = 1 / cfg.substepHz;
    [this.gx, this.gy, this.gz] = cfg.gravity;
    const P = cfg.capacity.particles;
    const C = cfg.capacity.chains;
    this.colliders = new ColliderSet(cfg.capacity);
    this.pos = new Float64Array(P * 3);
    this.prev = new Float64Array(P * 3);
    this.vel = new Float64Array(P * 3);
    this.target = new Float64Array(P * 3);
    this.anchor = new Float64Array(P * 3);
    this.anchorPrev = new Float64Array(P * 3);
    this.invMass = new Float64Array(P);
    this.pinned = new Uint8Array(P);
    this.targetOn = new Uint8Array(P);
    this.ceil = new Float64Array(P * 4);
    this.ceilOn = new Uint8Array(P);
    this.targetScale = new Float32Array(P).fill(1);
    this.segRest = new Float64Array(P);
    this.bendRest = new Float64Array(P);
    this.segNative = new Float64Array(P);
    this.bendNative = new Float64Array(P);
    this.turnLim = new Float64Array(P);
    this.arc = new Float32Array(P);
    this.stretch = new Float32Array(P);
    this.fill = new Float32Array(P);
    this.radiusFactor = new Float32Array(P);
    this.jawFill = new Float32Array(P);
    this.jawGroup = new Float64Array(P);
    this.jacobi = new Float64Array(P * 3);
    this.segLen = new Float64Array(P);
    this.chainStart = new Int32Array(C);
    this.chainCount = new Int32Array(C);
    this.chainActive = new Uint8Array(C);
    this.chainRoot = new Int32Array(C);
    this.chainArcLo = new Float32Array(C);
    this.chainArcHi = new Float32Array(C);
    this.chainRadius = new Float64Array(C);
    this.chainMassPerLength = new Float64Array(C);
    this.chainStretchK = new Float64Array(C);
    this.chainBendC = new Float64Array(C);
    this.chainTargetC = new Float64Array(C);
    this.chainMinLen = new Float64Array(C);
    this.chainRootLength = new Float64Array(C);
    this.chainWDen = new Float64Array(C);
    this.lerpList = [this.pos, this.prev, this.vel, this.target, this.anchor, this.anchorPrev];
  }

  /** Drop every chain (load-time / scene reset only). */
  reset(): void {
    this.particleCount = 0;
    this.chainSlots = 0;
    this.clock[0] = 0;
    this.chainActive.fill(0);
  }

  /**
   * Load time: add a chain from rest positions (x,y,z per particle, 2..). Soft targets start at the rest pose and
   * are on. Returns the chain id, or -1 when the pool is full.
   */
  createChain(rest: ArrayLike<number>, opts: ChainOptions = {}): number {
    const n = Math.floor(rest.length / 3);
    if (n < 2 || this.chainSlots >= this.cfg.capacity.chains) return -1;
    if (this.particleCount + n > this.cfg.capacity.particles) return -1;
    const d = this.cfg.chain;
    const limS = Math.sin(((opts.maxBendDeg ?? d.maxBendDeg) * Math.PI) / 360);
    const margin = Math.sin((d.sharpTurnMarginDeg * Math.PI) / 360); // (≈ sin(a/2 + m/2) − sin(a/2) at most)
    const id = this.chainSlots++;
    const a = this.particleCount;
    this.particleCount += n;
    this.chainStart[id] = a;
    this.chainCount[id] = n;
    this.chainActive[id] = 1;
    this.chainRoot[id] = id;
    this.chainArcLo[id] = 0;
    this.chainArcHi[id] = 1;
    this.chainRadius[id] = opts.radius ?? d.radius;
    this.chainMassPerLength[id] = opts.massPerLength ?? d.massPerLength;
    this.chainStretchK[id] = opts.axialStiffness ?? d.axialStiffness;
    this.chainBendC[id] = opts.bendCompliance ?? d.bendCompliance;
    this.chainTargetC[id] = opts.targetCompliance ?? d.targetCompliance;
    this.chainMinLen[id] = opts.minLengthFrac ?? d.minLengthFrac;
    for (let i = 0; i < n * 3; i++) {
      const v = rest[i] ?? 0;
      this.pos[a * 3 + i] = v;
      this.prev[a * 3 + i] = v;
      this.target[a * 3 + i] = v;
      this.vel[a * 3 + i] = 0;
    }
    let total = 0;
    for (let i = 0; i < n; i++) {
      const p = a + i;
      this.pinned[p] = 0;
      this.targetOn[p] = 1;
      this.ceilOn[p] = 0;
      this.targetScale[p] = 1;
      this.jawFill[p] = 1; // T922: pinned ends never run collide(); without this their fill read 0 (flat)
      this.arc[p] = total;
      this.segRest[p] = i < n - 1 ? this.dist(p, p + 1) : 0;
      this.bendRest[p] = i < n - 2 ? this.midOffset(p) : 0;
      this.segNative[p] = this.segRest[p] ?? 0;
      this.bendNative[p] = this.bendRest[p] ?? 0;
      const sh = i < n - 2 ? this.halfTurnSin(p) : 0;
      this.turnLim[p] = sh > limS ? Math.min(1, sh + margin) : limS;
      total += this.segRest[p] ?? 0;
    }
    this.chainRootLength[id] = total;
    for (let i = 0; i < n; i++) this.arc[a + i] = total > 0 ? (this.arc[a + i] ?? 0) / total : i / (n - 1);
    this.updateMasses(id);
    this.writeOutputs(id);
    return id;
  }

  /** Pin a particle (END_FIRST, END_LAST or an index) to a moving anchor. The first call snaps it there; later
   *  calls move the anchor and the particle follows it smoothly across the next step's substeps. */
  setAnchor(chain: number, end: number, x: number, y: number, z: number): void {
    const t = this.anc;
    t[0] = x;
    t[1] = y;
    t[2] = z;
    this.anchorTo(chain, end);
  }

  /** T923: setAnchor with the position read from xyz[o..o+2]: only integer / array arguments, so a call that V8 does
   *  not inline boxes nothing (per-frame callers). */
  setAnchorAt(chain: number, end: number, xyz: ArrayLike<number>, o: number): void {
    const t = this.anc;
    t[0] = xyz[o] ?? 0;
    t[1] = xyz[o + 1] ?? 0;
    t[2] = xyz[o + 2] ?? 0;
    this.anchorTo(chain, end);
  }

  private anchorTo(chain: number, end: number): void {
    const p = this.particleIndex(chain, end);
    if (p < 0) return;
    const o = p * 3;
    const x = this.anc[0] ?? 0;
    const y = this.anc[1] ?? 0;
    const z = this.anc[2] ?? 0;
    this.anchor[o] = x;
    this.anchor[o + 1] = y;
    this.anchor[o + 2] = z;
    if (!this.pinned[p]) {
      this.pinned[p] = 1;
      this.anchorPrev[o] = this.pos[o] = this.prev[o] = x;
      this.anchorPrev[o + 1] = this.pos[o + 1] = this.prev[o + 1] = y;
      this.anchorPrev[o + 2] = this.pos[o + 2] = this.prev[o + 2] = z;
      this.vel[o] = this.vel[o + 1] = this.vel[o + 2] = 0;
    }
  }

  unpin(chain: number, end: number): void {
    const p = this.particleIndex(chain, end);
    if (p >= 0) this.pinned[p] = 0;
  }

  /** Per-frame soft-target update (posed rest position from the shape keys). */
  setTarget(chain: number, i: number, x: number, y: number, z: number): void {
    const p = this.particleIndex(chain, i);
    if (p < 0) return;
    this.target[p * 3] = x;
    this.target[p * 3 + 1] = y;
    this.target[p * 3 + 2] = z;
  }

  /**
   * T922 / T994: rest shape from a posed centreline (xyz per particle, chain order, e.g. this frame's shape-key pose).
   * Length: a lengthened pose is not "stretch", so the chain rests at the pose's length, but never below
   * minLengthFrac × its load-time length (a pose that shortens the vein leaves slack, not a shorter vein); the length is
   * shared out in the load-time proportions (a pose that gathers some segments cannot bunch the rings there). Bend: a
   * pose at or past the load-time length is taut, so it rests in the pose's bends; as the pose shortens toward the
   * floor the bend rest blends to the load-time shape: the chain, not the pose, decides how the slack curves (the hard
   * turn limit caps kinks either way). stretch / fill / radiusFactor then measure strain beyond the pose. Masses keep
   * their load values. A split piece: pass its own particles' posed positions (T923 samples the pose at their arcs).
   * Allocation-free.
   */
  setRestPose(chain: number, xyz: Float64Array): void {
    if (chain < 0 || chain >= this.chainSlots || !this.chainActive[chain]) return;
    const a = this.chainStart[chain] ?? 0;
    const n = this.chainCount[chain] ?? 0;
    // A segment pinned at both ends (a tied junction span) is as long as its anchors hold it: rest = that, and it is
    // left out of the free length the floor applies to.
    let posed = 0;
    let native = 0;
    for (let i = 0; i < n - 1; i++) {
      const p = a + i;
      if (this.pinned[p] && this.pinned[p + 1]) {
        this.segRest[p] = this.dist(p, p + 1);
        continue;
      }
      const o = i * 3;
      const dx = (xyz[o + 3] ?? 0) - (xyz[o] ?? 0);
      const dy = (xyz[o + 4] ?? 0) - (xyz[o + 1] ?? 0);
      const dz = (xyz[o + 5] ?? 0) - (xyz[o + 2] ?? 0);
      posed += Math.sqrt(dx * dx + dy * dy + dz * dz);
      native += this.segNative[p] ?? 0;
    }
    if (native <= 0) return;
    const floor = this.chainMinLen[chain] ?? 0;
    const r = posed / native;
    const sc = r > floor ? r : floor;
    // Pose weight of the bend rest: 1 at / past the load-time length, 0 at the floor and below.
    const u = floor < 1 ? Math.min(1, Math.max(0, (r - floor) / (1 - floor))) : 1;
    for (let i = 0; i < n - 1; i++)
      if (!this.pinned[a + i] || !this.pinned[a + i + 1])
        this.segRest[a + i] = (this.segNative[a + i] ?? 0) * sc;
    for (let i = 0; i < n - 2; i++) {
      // The pose's turn at this joint, on the chain's own segment rest lengths sa, sb (the pose spaces its points
      // differently): midpoint offset = ½·√(sa² + sb² − 2·sa·sb·cos turn).
      const o = i * 3;
      const ux = (xyz[o + 3] ?? 0) - (xyz[o] ?? 0), uy = (xyz[o + 4] ?? 0) - (xyz[o + 1] ?? 0), uz = (xyz[o + 5] ?? 0) - (xyz[o + 2] ?? 0); // prettier-ignore
      const vx = (xyz[o + 6] ?? 0) - (xyz[o + 3] ?? 0), vy = (xyz[o + 7] ?? 0) - (xyz[o + 4] ?? 0), vz = (xyz[o + 8] ?? 0) - (xyz[o + 5] ?? 0); // prettier-ignore
      const lu = Math.sqrt(ux * ux + uy * uy + uz * uz) * Math.sqrt(vx * vx + vy * vy + vz * vz);
      const cos = lu > 1e-24 ? (ux * vx + uy * vy + uz * vz) / lu : 1;
      const sa = this.segRest[a + i] ?? 0;
      const sb = this.segRest[a + i + 1] ?? 0;
      const pb = 0.5 * Math.sqrt(Math.max(0, sa * sa + sb * sb - 2 * sa * sb * cos));
      this.bendRest[a + i] = (this.bendNative[a + i] ?? 0) * sc * (1 - u) + pb * u;
    }
  }

  setTargetsEnabled(chain: number, on: boolean): void {
    const a = this.chainStart[chain] ?? 0;
    this.targetOn.fill(on ? 1 : 0, a, a + (this.chainCount[chain] ?? 0));
  }

  /** Global particle index (into pos/stretch/fill/...) of a chain particle, or -1. */
  particleIndex(chain: number, i: number): number {
    if (chain < 0 || chain >= this.chainSlots || !this.chainActive[chain]) return -1;
    const n = this.chainCount[chain] ?? 0;
    const k = i < 0 ? n + i : i;
    return k >= 0 && k < n ? (this.chainStart[chain] ?? 0) + k : -1;
  }

  /** Sum of 1/2 m v^2 over free particles (J). Diagnostics and tests. */
  kineticEnergy(): number {
    let e = 0;
    for (let c = 0; c < this.chainSlots; c++) {
      if (!this.chainActive[c]) continue;
      const a = this.chainStart[c] ?? 0;
      const b = a + (this.chainCount[c] ?? 0);
      for (let p = a; p < b; p++) {
        const w = this.invMass[p] ?? 0;
        if (this.pinned[p] || w <= 0) continue;
        const o = p * 3;
        e +=
          (0.5 * ((this.vel[o] ?? 0) ** 2 + (this.vel[o + 1] ?? 0) ** 2 + (this.vel[o + 2] ?? 0) ** 2)) / w;
      }
    }
    return e;
  }

  /** Largest particle speed (m/s). */
  maxSpeed(): number {
    let m = 0;
    for (let c = 0; c < this.chainSlots; c++) {
      if (!this.chainActive[c]) continue;
      const a = this.chainStart[c] ?? 0;
      const b = a + (this.chainCount[c] ?? 0);
      for (let p = a; p < b; p++) {
        const o = p * 3;
        const s = Math.sqrt(
          (this.vel[o] ?? 0) ** 2 + (this.vel[o + 1] ?? 0) ** 2 + (this.vel[o + 2] ?? 0) ** 2,
        );
        if (s > m) m = s;
      }
    }
    return m;
  }

  /**
   * Advance by a frame of dt seconds in fixed substeps. Returns the substeps run. Allocation-free: hot helpers take
   * and return only small integers (V8 boxes doubles passed to or returned from non-inlined calls).
   */
  step(dt: number): number {
    const h = this.h;
    const clock = this.clock;
    let acc = (clock[0] ?? 0) + (dt > 0 ? dt : 0);
    let n = Math.floor(acc / h);
    if (n > this.cfg.maxSubstepsPerStep) {
      n = this.cfg.maxSubstepsPerStep;
      acc = 0;
    } else acc -= n * h;
    clock[0] = acc;
    for (let k = 0; k < n; k++) this.substep(k, n);
    if (n > 0) this.anchorPrev.set(this.anchor);
    for (let c = 0; c < this.chainSlots; c++) if (this.chainActive[c]) this.writeOutputs(c);
    return n;
  }

  /**
   * Cut chain at root-arc position s (same space as `arc`, 0..1 on the original chain). Particle 0 side becomes the
   * heart piece (keeps its pins and targets, cut end retracts toward its pin by cfg.split.heartRetract); the other
   * side becomes the lobe piece (keeps its pins, targets off unless cfg.split.lobeKeepsTargets, free cut end under
   * gravity). The old chain is deactivated. Writes ids into `out` and returns true; false when s is outside the
   * chain or the pool is full. Event-time only (not per frame).
   */
  split(chain: number, s: number, out: SplitResult): boolean {
    if (chain < 0 || chain >= this.chainSlots || !this.chainActive[chain]) return false;
    const n = this.chainCount[chain] ?? 0;
    const a = this.chainStart[chain] ?? 0;
    if (s <= (this.arc[a] ?? 0) || s >= (this.arc[a + n - 1] ?? 0)) return false;
    if (this.chainSlots + 2 > this.cfg.capacity.chains) return false;
    if (this.particleCount + n + 2 > this.cfg.capacity.particles) return false;
    const sc = this.cfg.split;
    let k = 0;
    while (k < n - 2 && (this.arc[a + k + 1] ?? 0) <= s) k++;
    const arcK = this.arc[a + k] ?? 0;
    const arcK1 = this.arc[a + k + 1] ?? 0;
    let t = (s - arcK) / (arcK1 - arcK);
    t = Math.min(1 - sc.minCutFraction, Math.max(sc.minCutFraction, t));
    const sCut = arcK + t * (arcK1 - arcK);
    const seg = this.segRest[a + k] ?? 0;
    const rootLen = this.chainRootLength[chain] ?? 0;
    const nH = k + 2;
    const nL = n - k;

    // Heart piece: particles 0..k, then the cut particle.
    const hId = this.chainSlots++;
    const hA = this.particleCount;
    this.particleCount += nH;
    this.copyChainParams(chain, hId, hA, nH);
    for (let i = 0; i <= k; i++) this.copyParticle(a + i, hA + i);
    const hc = hA + k + 1;
    this.lerpParticle(a + k, a + k + 1, t, hc);
    const cutLen = t * seg;
    const retract = Math.min(sc.heartRetract, cutLen * (1 - sc.minSegmentFraction));
    const hSeg = cutLen - retract;
    // Native (load-time) length per unit current rest length of the cut segment (T994 setRestPose floor).
    const rN = seg > 0 ? (this.segNative[a + k] ?? 0) / seg : 1;
    this.segRest[hA + k] = hSeg;
    this.segNative[hA + k] = hSeg * rN;
    this.segRest[hc] = this.segNative[hc] = 0;
    this.bendRest[hc] = this.bendNative[hc] = 0;
    this.bendRest[hA + k] = this.bendNative[hA + k] = 0;
    this.turnLim[hc] = this.turnLim[hA + k] = 1;
    if (k >= 1) this.turnLim[hA + k - 1] = 1;
    if (k >= 1) {
      // Approximation: the triple ending at the cut keeps its bend, scaled by the shortened arm; plus the offset its
      // unequal arms give even when straight (|a − b| / 2: the midpoint measure is not zero then).
      this.bendRest[hA + k - 1] = this.cutBend(
        a + k - 1,
        this.segRest[hA + k - 1] ?? 0,
        hSeg,
        hSeg / seg,
        false,
      );
      this.bendNative[hA + k - 1] = this.cutBend(
        a + k - 1,
        this.segNative[hA + k - 1] ?? 0,
        hSeg * rN,
        hSeg / seg,
        true,
      );
    }
    // Retract the cut end's target (and arc) toward particle k, so shape-key targets sampled by arc agree.
    const f = cutLen > 0 ? retract / cutLen : 0;
    for (let j = 0; j < 3; j++) {
      const tk = this.target[(a + k) * 3 + j] ?? 0;
      this.target[hc * 3 + j] = (this.target[hc * 3 + j] ?? 0) + (tk - (this.target[hc * 3 + j] ?? 0)) * f;
    }
    this.arc[hc] = sCut - (rootLen > 0 ? retract / rootLen : 0);
    this.chainArcHi[hId] = this.arc[hc] ?? 0;

    // Lobe piece: the cut particle, then particles k+1..n-1.
    const lId = this.chainSlots++;
    const lA = this.particleCount;
    this.particleCount += nL;
    this.copyChainParams(chain, lId, lA, nL);
    this.lerpParticle(a + k, a + k + 1, t, lA);
    for (let i = k + 1; i < n; i++) this.copyParticle(a + i, lA + i - k);
    this.arc[lA] = sCut;
    this.chainArcLo[lId] = sCut;
    const lSeg = (1 - t) * seg;
    this.segRest[lA] = lSeg;
    this.segNative[lA] = lSeg * rN;
    this.turnLim[lA] = 1;
    if (nL > 2) {
      this.bendRest[lA] = this.cutBend(a + k, lSeg, this.segRest[lA + 1] ?? 0, lSeg / seg, false);
      this.bendNative[lA] = this.cutBend(a + k, lSeg * rN, this.segNative[lA + 1] ?? 0, lSeg / seg, true);
    } else this.bendRest[lA] = this.bendNative[lA] = 0;
    if (!sc.lobeKeepsTargets) this.targetOn.fill(0, lA, lA + nL);

    this.chainActive[chain] = 0;
    this.updateMasses(hId);
    this.updateMasses(lId);
    this.writeOutputs(hId);
    this.writeOutputs(lId);
    out.heart = hId;
    out.lobe = lId;
    out.s = sCut;
    return true;
  }

  // ---------------------------------------------------------------- internals

  /** Substep k of n in this step() (pinned particles move to anchor lerp (k + 1) / n). */
  private substep(k: number, nSub: number): void {
    const h = this.h;
    const frac = (k + 1) / nSub;
    const damp = Math.max(0, 1 - this.cfg.damping * h);
    const vmax = this.cfg.maxSpeed;
    const pos = this.pos;
    const prev = this.prev;
    const vel = this.vel;
    for (let c = 0; c < this.chainSlots; c++) {
      if (!this.chainActive[c]) continue;
      const a = this.chainStart[c] ?? 0;
      const b = a + (this.chainCount[c] ?? 0);
      for (let p = a; p < b; p++) {
        const o = p * 3;
        prev[o] = pos[o] ?? 0;
        prev[o + 1] = pos[o + 1] ?? 0;
        prev[o + 2] = pos[o + 2] ?? 0;
        if (this.pinned[p]) {
          const ap = this.anchorPrev;
          const an = this.anchor;
          pos[o] = (ap[o] ?? 0) + ((an[o] ?? 0) - (ap[o] ?? 0)) * frac;
          pos[o + 1] = (ap[o + 1] ?? 0) + ((an[o + 1] ?? 0) - (ap[o + 1] ?? 0)) * frac;
          pos[o + 2] = (ap[o + 2] ?? 0) + ((an[o + 2] ?? 0) - (ap[o + 2] ?? 0)) * frac;
          continue;
        }
        vel[o] = (vel[o] ?? 0) + this.gx * h;
        vel[o + 1] = (vel[o + 1] ?? 0) + this.gy * h;
        vel[o + 2] = (vel[o + 2] ?? 0) + this.gz * h;
        pos[o] = (pos[o] ?? 0) + (vel[o] ?? 0) * h;
        pos[o + 1] = (pos[o + 1] ?? 0) + (vel[o + 1] ?? 0) * h;
        pos[o + 2] = (pos[o + 2] ?? 0) + (vel[o + 2] ?? 0) * h;
      }
    }
    for (let it = 0; it < this.cfg.iterations; it++) {
      for (let c = 0; c < this.chainSlots; c++) {
        if (!this.chainActive[c]) continue;
        this.stretchJacobi(c);
        this.bendChain(c);
        this.targetsChain(c);
        this.turnLimitChain(c);
        const a = this.chainStart[c] ?? 0;
        const b = a + (this.chainCount[c] ?? 0);
        for (let p = a; p < b; p++) if (this.ceilOn[p] && !this.pinned[p]) this.ceiling(p);
        for (let p = a; p < b; p++) if (!this.pinned[p]) this.collide(p, c);
      }
    }
    const ih = 1 / h;
    for (let c = 0; c < this.chainSlots; c++) {
      if (!this.chainActive[c]) continue;
      const a = this.chainStart[c] ?? 0;
      const b = a + (this.chainCount[c] ?? 0);
      for (let p = a; p < b; p++) {
        const o = p * 3;
        let vx = ((pos[o] ?? 0) - (prev[o] ?? 0)) * ih * damp;
        let vy = ((pos[o + 1] ?? 0) - (prev[o + 1] ?? 0)) * ih * damp;
        let vz = ((pos[o + 2] ?? 0) - (prev[o + 2] ?? 0)) * ih * damp;
        const s = Math.sqrt(vx * vx + vy * vy + vz * vz);
        if (s > vmax) {
          const f = vmax / s;
          vx *= f;
          vy *= f;
          vz *= f;
        }
        vel[o] = vx;
        vel[o + 1] = vy;
        vel[o + 2] = vz;
      }
    }
  }

  /**
   * Stretch constraints of one chain, Jacobi style: every segment's XPBD correction is computed from the same state
   * and summed per particle. Every segment uses the same mass term (twice the chain's largest inverse mass), so at rest
   * the corrections cancel exactly when every segment carries the same tension; per-segment masses (or Gauss-Seidel
   * order) leave near-rigid segments settled with the strain piled toward the ends.
   */
  private stretchJacobi(c: number): void {
    const a = this.chainStart[c] ?? 0;
    const n = this.chainCount[c] ?? 0;
    const kh2 = (this.chainStretchK[c] ?? 0) * this.h * this.h; // alphaTilde = (rest / EA) / h^2 = rest / kh2
    const wDen = this.chainWDen[c] ?? 0;
    const pos = this.pos;
    const acc = this.jacobi;
    acc.fill(0, a * 3, (a + n) * 3);
    for (let i = a; i < a + n - 1; i++) {
      const rest = this.segRest[i] ?? 0;
      const wi = this.invMass[i] ?? 0;
      const wj = this.invMass[i + 1] ?? 0;
      const oi = i * 3;
      const dx = (pos[oi] ?? 0) - (pos[oi + 3] ?? 0);
      const dy = (pos[oi + 1] ?? 0) - (pos[oi + 4] ?? 0);
      const dz = (pos[oi + 2] ?? 0) - (pos[oi + 5] ?? 0);
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-12) continue;
      const dl = -(len - rest) / (wDen + rest / kh2) / len;
      const fi = this.pinned[i] ? 0 : wi * dl;
      const fj = this.pinned[i + 1] ? 0 : wj * dl;
      acc[oi] = (acc[oi] ?? 0) + fi * dx;
      acc[oi + 1] = (acc[oi + 1] ?? 0) + fi * dy;
      acc[oi + 2] = (acc[oi + 2] ?? 0) + fi * dz;
      acc[oi + 3] = (acc[oi + 3] ?? 0) - fj * dx;
      acc[oi + 4] = (acc[oi + 4] ?? 0) - fj * dy;
      acc[oi + 5] = (acc[oi + 5] ?? 0) - fj * dz;
    }
    for (let o = a * 3; o < (a + n) * 3; o++) pos[o] = (pos[o] ?? 0) + (acc[o] ?? 0);
  }

  /**
   * XPBD bend on every triple (i, i+1, i+2): C = |x(i+1) - (x(i) + x(i+2)) / 2| - rest. Unlike an (i, i+2) distance
   * it does not resist stretching, so tension is carried by the stretch constraints alone.
   */
  private bendChain(c: number): void {
    const a = this.chainStart[c] ?? 0;
    const n = this.chainCount[c] ?? 0;
    const alphaTilde = (this.chainBendC[c] ?? 0) / (this.h * this.h);
    const pos = this.pos;
    for (let i = a; i < a + n - 2; i++) {
      const rest = this.bendRest[i] ?? 0;
      const wi = this.pinned[i] ? 0 : (this.invMass[i] ?? 0);
      const wj = this.pinned[i + 1] ? 0 : (this.invMass[i + 1] ?? 0);
      const wk = this.pinned[i + 2] ? 0 : (this.invMass[i + 2] ?? 0);
      const ws = wj + 0.25 * (wi + wk);
      if (ws <= 0) continue;
      const o = i * 3;
      const dx = (pos[o + 3] ?? 0) - 0.5 * ((pos[o] ?? 0) + (pos[o + 6] ?? 0));
      const dy = (pos[o + 4] ?? 0) - 0.5 * ((pos[o + 1] ?? 0) + (pos[o + 7] ?? 0));
      const dz = (pos[o + 5] ?? 0) - 0.5 * ((pos[o + 2] ?? 0) + (pos[o + 8] ?? 0));
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-12) continue;
      const dl = -(len - rest) / (ws + alphaTilde) / len;
      const fj = wj * dl;
      const fe = -0.5 * dl;
      pos[o + 3] = (pos[o + 3] ?? 0) + fj * dx;
      pos[o + 4] = (pos[o + 4] ?? 0) + fj * dy;
      pos[o + 5] = (pos[o + 5] ?? 0) + fj * dz;
      pos[o] = (pos[o] ?? 0) + wi * fe * dx;
      pos[o + 1] = (pos[o + 1] ?? 0) + wi * fe * dy;
      pos[o + 2] = (pos[o + 2] ?? 0) + wi * fe * dz;
      pos[o + 6] = (pos[o + 6] ?? 0) + wk * fe * dx;
      pos[o + 7] = (pos[o + 7] ?? 0) + wk * fe * dy;
      pos[o + 8] = (pos[o + 8] ?? 0) + wk * fe * dz;
    }
  }

  /**
   * T994 turn limit, hard (zero compliance): at each joint, the middle particle's offset from the point that divides
   * its neighbours' chord in the ratio of the two segments, |x(i+1) − (b·x(i) + a·x(i+2)) / (a + b)| (a, b = the two
   * segment rest lengths), equals 2ab/(a+b) · sin(turn / 2) for any pair of segment lengths; past turnLim it is
   * projected back, sweeping heart → lobe and back. Slack spreads into a gentle curve instead of folding at a joint.
   */
  private turnLimitChain(c: number): void {
    const a = this.chainStart[c] ?? 0;
    const n = this.chainCount[c] ?? 0;
    const pos = this.pos;
    for (let q = 0; q < 2 * (n - 2); q++) {
      const i = q < n - 2 ? a + q : a + 2 * (n - 2) - 1 - q; // heart → lobe, then back (GS both ways)
      if (this.pinned[i + 1]) continue; // a pinned joint (a tied junction point) turns as its anchors put it
      const sa = this.segRest[i] ?? 0;
      const sb = this.segRest[i + 1] ?? 0;
      if (sa + sb <= 0) continue;
      const al = sa / (sa + sb);
      const be = 1 - al;
      const lim = 2 * sa * al * (this.turnLim[i] ?? 1); // 2ab/(a+b) = 2a·α
      const wi = this.pinned[i] ? 0 : (this.invMass[i] ?? 0);
      const wj = this.pinned[i + 1] ? 0 : (this.invMass[i + 1] ?? 0);
      const wk = this.pinned[i + 2] ? 0 : (this.invMass[i + 2] ?? 0);
      const ws = wj + be * be * wi + al * al * wk;
      if (ws <= 0) continue;
      const o = i * 3;
      const dx = (pos[o + 3] ?? 0) - be * (pos[o] ?? 0) - al * (pos[o + 6] ?? 0);
      const dy = (pos[o + 4] ?? 0) - be * (pos[o + 1] ?? 0) - al * (pos[o + 7] ?? 0);
      const dz = (pos[o + 5] ?? 0) - be * (pos[o + 2] ?? 0) - al * (pos[o + 8] ?? 0);
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len <= lim || len < 1e-12) continue;
      const dl = -(len - lim) / ws / len;
      const fj = wj * dl;
      const fi = -be * wi * dl;
      const fk = -al * wk * dl;
      pos[o + 3] = (pos[o + 3] ?? 0) + fj * dx;
      pos[o + 4] = (pos[o + 4] ?? 0) + fj * dy;
      pos[o + 5] = (pos[o + 5] ?? 0) + fj * dz;
      pos[o] = (pos[o] ?? 0) + fi * dx;
      pos[o + 1] = (pos[o + 1] ?? 0) + fi * dy;
      pos[o + 2] = (pos[o + 2] ?? 0) + fi * dz;
      pos[o + 6] = (pos[o + 6] ?? 0) + fk * dx;
      pos[o + 7] = (pos[o + 7] ?? 0) + fk * dy;
      pos[o + 8] = (pos[o + 8] ?? 0) + fk * dz;
    }
  }

  /** Zero-length XPBD constraint from each free, target-enabled particle to its soft target. */
  private targetsChain(c: number): void {
    const a = this.chainStart[c] ?? 0;
    const b = a + (this.chainCount[c] ?? 0);
    const alphaTilde = (this.chainTargetC[c] ?? 0) / (this.h * this.h);
    const pos = this.pos;
    const t = this.target;
    for (let p = a; p < b; p++) {
      if (!this.targetOn[p] || this.pinned[p]) continue;
      const w = this.invMass[p] ?? 0;
      const f = w / (w + alphaTilde * (this.targetScale[p] ?? 1));
      const o = p * 3;
      pos[o] = (pos[o] ?? 0) + ((t[o] ?? 0) - (pos[o] ?? 0)) * f;
      pos[o + 1] = (pos[o + 1] ?? 0) + ((t[o + 1] ?? 0) - (pos[o + 1] ?? 0)) * f;
      pos[o + 2] = (pos[o + 2] ?? 0) + ((t[o + 2] ?? 0) - (pos[o + 2] ?? 0)) * f;
    }
  }

  /** T994b: project particle p below its ceiling plane (n·x ≤ d), hard. */
  private ceiling(p: number): void {
    const q = this.ceil;
    const o = p * 3;
    const nx = q[p * 4] ?? 0, ny = q[p * 4 + 1] ?? 0, nz = q[p * 4 + 2] ?? 0; // prettier-ignore
    const pos = this.pos;
    const s = nx * (pos[o] ?? 0) + ny * (pos[o + 1] ?? 0) + nz * (pos[o + 2] ?? 0) - (q[p * 4 + 3] ?? 0);
    if (s <= 0) return;
    pos[o] = (pos[o] ?? 0) - s * nx;
    pos[o + 1] = (pos[o + 1] ?? 0) - s * ny;
    pos[o + 2] = (pos[o + 2] ?? 0) - s * nz;
  }

  private collide(p: number, c: number): void {
    const r = this.chainRadius[c] ?? 0;
    const col = this.colliders;
    const pos = this.pos;
    const o = p * 3;
    let x = pos[o] ?? 0;
    let y = pos[o + 1] ?? 0;
    let z = pos[o + 2] ?? 0;
    // Jaw regions first: they decide fill and which capsule group to ignore.
    let jf = 1;
    let group = -2;
    const jw = col.jaw;
    for (let q = 0; q < col.jawCount; q++) {
      const b = q * JAW_STRIDE;
      const rx = x - (jw[b] ?? 0);
      const ry = y - (jw[b + 1] ?? 0);
      const rz = z - (jw[b + 2] ?? 0);
      const du = rx * (jw[b + 3] ?? 0) + ry * (jw[b + 4] ?? 0) + rz * (jw[b + 5] ?? 0);
      const dv = rx * (jw[b + 6] ?? 0) + ry * (jw[b + 7] ?? 0) + rz * (jw[b + 8] ?? 0);
      const dw = rx * (jw[b + 9] ?? 0) + ry * (jw[b + 10] ?? 0) + rz * (jw[b + 11] ?? 0);
      const gap = jw[b + 14] ?? 0;
      if (Math.abs(dv) > (jw[b + 12] ?? 0) || Math.abs(dw) > (jw[b + 13] ?? 0) || Math.abs(du) > gap + r)
        continue;
      const f = Math.max(this.cfg.output.fillMinJaw, Math.min(1, gap / r));
      if (f < jf) jf = f;
      group = jw[b + 15] ?? 0;
      const lim = Math.max(0, gap - r * f);
      const cu = du > lim ? lim : du < -lim ? -lim : du;
      if (cu !== du) {
        const d = cu - du;
        x += d * (jw[b + 3] ?? 0);
        y += d * (jw[b + 4] ?? 0);
        z += d * (jw[b + 5] ?? 0);
      }
    }
    this.jawFill[p] = jf;
    this.jawGroup[p] = group;
    const cp = col.capsule;
    for (let q = 0; q < col.capsuleCount; q++) {
      const b = q * 8;
      if (cp[b + 7] === group && group >= 0) continue;
      const ax = cp[b] ?? 0;
      const ay = cp[b + 1] ?? 0;
      const az = cp[b + 2] ?? 0;
      const ex = (cp[b + 3] ?? 0) - ax;
      const ey = (cp[b + 4] ?? 0) - ay;
      const ez = (cp[b + 5] ?? 0) - az;
      const ee = ex * ex + ey * ey + ez * ez;
      let s = ee > 0 ? ((x - ax) * ex + (y - ay) * ey + (z - az) * ez) / ee : 0;
      s = s < 0 ? 0 : s > 1 ? 1 : s;
      const dx = x - (ax + ex * s);
      const dy = y - (ay + ey * s);
      const dz = z - (az + ez * s);
      const md = (cp[b + 6] ?? 0) + r;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= md * md) continue;
      const d = Math.sqrt(d2);
      if (d < 1e-9) {
        y += md;
        continue;
      }
      const k = md / d - 1;
      x += dx * k;
      y += dy * k;
      z += dz * k;
    }
    const sp = col.sphere;
    for (let q = 0; q < col.sphereCount; q++) {
      const b = q * 4;
      const dx = x - (sp[b] ?? 0);
      const dy = y - (sp[b + 1] ?? 0);
      const dz = z - (sp[b + 2] ?? 0);
      const md = (sp[b + 3] ?? 0) + r;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= md * md) continue;
      const d = Math.sqrt(d2);
      if (d < 1e-9) {
        y += md;
        continue;
      }
      const k = md / d - 1;
      x += dx * k;
      y += dy * k;
      z += dz * k;
    }
    pos[o] = x;
    pos[o + 1] = y;
    pos[o + 2] = z;
  }

  private writeOutputs(c: number): void {
    const a = this.chainStart[c] ?? 0;
    const n = this.chainCount[c] ?? 0;
    const out = this.cfg.output;
    const span = out.fillFlatStretch - 1;
    const pos = this.pos;
    for (let p = a; p < a + n - 1; p++) {
      const o = p * 3;
      const dx = (pos[o + 3] ?? 0) - (pos[o] ?? 0);
      const dy = (pos[o + 4] ?? 0) - (pos[o + 1] ?? 0);
      const dz = (pos[o + 5] ?? 0) - (pos[o + 2] ?? 0);
      this.segLen[p] = Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    for (let i = 0; i < n; i++) {
      const p = a + i;
      let sum = 0;
      let cnt = 0;
      if (i > 0 && (this.segRest[p - 1] ?? 0) > 0) {
        sum += (this.segLen[p - 1] ?? 0) / (this.segRest[p - 1] ?? 0);
        cnt++;
      }
      if (i < n - 1 && (this.segRest[p] ?? 0) > 0) {
        sum += (this.segLen[p] ?? 0) / (this.segRest[p] ?? 0);
        cnt++;
      }
      const st = cnt > 0 ? sum / cnt : 1;
      this.stretch[p] = st;
      // Volume kept: radius ~ 1/sqrt(stretch). Compression buckles rather than fattens, so clamp at 1.
      this.radiusFactor[p] = 1 / Math.sqrt(st > 1 ? st : 1);
      const u = span > 0 ? Math.min(1, Math.max(0, (st - 1) / span)) : 0;
      const tf = 1 - u * (1 - out.fillMinTension);
      const jf = this.jawFill[p] ?? 0;
      this.fill[p] = tf < jf ? tf : jf;
    }
  }

  /** Math.sqrt, not Math.hypot: V8 boxes Math.hypot's result (allocates per call). */
  private dist(i: number, j: number): number {
    const p = this.pos;
    const dx = (p[i * 3] ?? 0) - (p[j * 3] ?? 0);
    const dy = (p[i * 3 + 1] ?? 0) - (p[j * 3 + 1] ?? 0);
    const dz = (p[i * 3 + 2] ?? 0) - (p[j * 3 + 2] ?? 0);
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  /** split(): bend offset of a triple with a cut arm (arms l0, l1): the source triple's offset × f, combined with the
   *  straight-line offset of unequal arms. Event time. */
  private cutBend(src: number, l0: number, l1: number, f: number, native: boolean): number {
    const b = ((native ? this.bendNative[src] : this.bendRest[src]) ?? 0) * f;
    const u = 0.5 * (l0 - l1);
    return Math.sqrt(b * b + u * u);
  }

  /** sin(half the turn) at joint i+1 between segments (i, i+1) and (i+1, i+2) (load time). */
  private halfTurnSin(i: number): number {
    const p = this.pos;
    const o = i * 3;
    const ux = (p[o + 3] ?? 0) - (p[o] ?? 0), uy = (p[o + 4] ?? 0) - (p[o + 1] ?? 0), uz = (p[o + 5] ?? 0) - (p[o + 2] ?? 0); // prettier-ignore
    const vx = (p[o + 6] ?? 0) - (p[o + 3] ?? 0), vy = (p[o + 7] ?? 0) - (p[o + 4] ?? 0), vz = (p[o + 8] ?? 0) - (p[o + 5] ?? 0); // prettier-ignore
    const lu = Math.sqrt(ux * ux + uy * uy + uz * uz);
    const lv = Math.sqrt(vx * vx + vy * vy + vz * vz);
    if (lu < 1e-12 || lv < 1e-12) return 1;
    const c = (ux * vx + uy * vy + uz * vz) / (lu * lv);
    return Math.sqrt(Math.max(0, 0.5 * (1 - c))); // sin(θ/2) = √((1 − cos θ) / 2)
  }

  /** |x(i+1) - (x(i) + x(i+2)) / 2|: the bend measure (0 on a straight run, independent of stretch). */
  private midOffset(i: number): number {
    const p = this.pos;
    const o = i * 3;
    const dx = (p[o + 3] ?? 0) - 0.5 * ((p[o] ?? 0) + (p[o + 6] ?? 0));
    const dy = (p[o + 4] ?? 0) - 0.5 * ((p[o + 1] ?? 0) + (p[o + 7] ?? 0));
    const dz = (p[o + 5] ?? 0) - 0.5 * ((p[o + 2] ?? 0) + (p[o + 8] ?? 0));
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  private updateMasses(c: number): void {
    const a = this.chainStart[c] ?? 0;
    const n = this.chainCount[c] ?? 0;
    const mpl = this.chainMassPerLength[c] ?? 0;
    let wd = 0;
    for (let i = 0; i < n; i++) {
      const p = a + i;
      const l = (i > 0 ? (this.segRest[p - 1] ?? 0) : 0) + (i < n - 1 ? (this.segRest[p] ?? 0) : 0);
      const m = 0.5 * l * mpl;
      this.invMass[p] = m > 0 ? 1 / m : 0;
      if (2 * (this.invMass[p] ?? 0) > wd) wd = 2 * (this.invMass[p] ?? 0);
    }
    this.chainWDen[c] = wd;
  }

  private copyChainParams(src: number, dst: number, start: number, count: number): void {
    this.chainStart[dst] = start;
    this.chainCount[dst] = count;
    this.chainActive[dst] = 1;
    this.chainRoot[dst] = this.chainRoot[src] ?? 0;
    this.chainArcLo[dst] = this.chainArcLo[src] ?? 0;
    this.chainArcHi[dst] = this.chainArcHi[src] ?? 0;
    this.chainRadius[dst] = this.chainRadius[src] ?? 0;
    this.chainMassPerLength[dst] = this.chainMassPerLength[src] ?? 0;
    this.chainStretchK[dst] = this.chainStretchK[src] ?? 0;
    this.chainBendC[dst] = this.chainBendC[src] ?? 0;
    // T994: split pieces (the stumps, T923) ride their pose at the world's default compliance, not a whole vein's
    // weak one: a short piece with a tiny cut segment is too soft in the Jacobi stretch to hold its shape alone.
    this.chainTargetC[dst] = this.cfg.chain.targetCompliance;
    this.chainMinLen[dst] = this.chainMinLen[src] ?? 0;
    this.chainRootLength[dst] = this.chainRootLength[src] ?? 0;
  }

  private copyParticle(s: number, d: number): void {
    this.lerpParticle(s, s, 0, d);
    this.pinned[d] = this.pinned[s] ?? 0;
    this.targetOn[d] = this.targetOn[s] ?? 0;
    this.segRest[d] = this.segRest[s] ?? 0;
    this.bendRest[d] = this.bendRest[s] ?? 0;
    this.segNative[d] = this.segNative[s] ?? 0;
    this.bendNative[d] = this.bendNative[s] ?? 0;
    this.turnLim[d] = this.turnLim[s] ?? 1;
    this.arc[d] = this.arc[s] ?? 0;
  }

  /** Writes per-particle state at lerp(s0, s1, t) into d (cut particles: unpinned, target on, jaw cleared). */
  private lerpParticle(s0: number, s1: number, t: number, d: number): void {
    const arrs = this.lerpList;
    for (const A of arrs)
      for (let j = 0; j < 3; j++)
        A[d * 3 + j] = (A[s0 * 3 + j] ?? 0) + ((A[s1 * 3 + j] ?? 0) - (A[s0 * 3 + j] ?? 0)) * t;
    this.pinned[d] = 0;
    this.targetOn[d] = this.targetOn[s0] ?? 0;
    this.ceilOn[d] = 0;
    this.targetScale[d] = 1;
    this.jawFill[d] = 1;
    this.jawGroup[d] = -2;
  }
}
