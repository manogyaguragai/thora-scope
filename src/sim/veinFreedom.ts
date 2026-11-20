// T997 (Hilum slice B4b): per vein-chain segment dissection state, from peanut tip samples.
// docs/HILUM_SLICE_B.md §B4 "Dissection": each segment is covered → front cleared → free all round. Front cleared
// needs a front pass with the overlying layers already open; free needs left AND right AND behind passes on top.
// The stapler may pass only through a contiguous free run at least as long as its jaw is wide.
// Pure logic, no three.js: all storage is sized in the constructor; addSample() allocates nothing.
import { veinFreedomConfig, type VeinFreedomConfig } from './veinFreedom.config';

/** Any {x,y,z} (three's Vector3 fits). */
export interface XYZ {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export const SEG_COVERED = 0;
export const SEG_FRONT_CLEARED = 1;
export const SEG_FREE = 2;
export type SegState = typeof SEG_COVERED | typeof SEG_FRONT_CLEARED | typeof SEG_FREE;

/** Bins round a segment in its local frame (front = along the bed normal, behind = toward the bed). */
export const BIN_FRONT = 0;
export const BIN_LEFT = 1;
export const BIN_RIGHT = 2;
export const BIN_BEHIND = 3;
const BINS = 4;
const NO_BIN = -1;

/** Whether the layers over (vein, seg) are cleared (T998 plugs the dissection-mask mirror in). */
export type CoveredCleared = (vein: number, seg: number) => boolean;

const ALWAYS: CoveredCleared = () => true;

export class VeinFreedom {
  readonly cfg: VeinFreedomConfig;
  readonly veinCount: number;
  private readonly segCount: Int32Array;
  private readonly offset: Int32Array;
  /** Passes per (segment, bin), flat [seg*4 + bin]. */
  private readonly passes: Uint16Array;
  /** Bin of the previous sample per segment (a pass = entering a bin), NO_BIN after a miss or endStroke(). */
  private readonly lastBin: Int8Array;
  /** Latest seen length (m) of each segment. */
  private readonly segLen: Float64Array;
  private readonly frontDone: Uint8Array;
  coveredCleared: CoveredCleared;

  constructor(
    segmentsPerVein: readonly number[],
    coveredCleared: CoveredCleared = ALWAYS,
    cfg: VeinFreedomConfig = veinFreedomConfig,
  ) {
    this.cfg = cfg;
    this.veinCount = segmentsPerVein.length;
    this.segCount = new Int32Array(this.veinCount);
    this.offset = new Int32Array(this.veinCount);
    let total = 0;
    for (let v = 0; v < this.veinCount; v++) {
      const n = Math.max(0, (segmentsPerVein[v] ?? 0) | 0);
      this.segCount[v] = n;
      this.offset[v] = total;
      total += n;
    }
    this.passes = new Uint16Array(total * BINS);
    this.lastBin = new Int8Array(total).fill(NO_BIN);
    this.segLen = new Float64Array(total);
    this.frontDone = new Uint8Array(total);
    this.coveredCleared = coveredCleared;
  }

  segments(vein: number): number {
    return this.segCount[vein] ?? 0;
  }

  /** Bins the peanut tip round segment (segStart → segEnd) of `vein`; returns the bin hit or −1 (out of reach,
   *  degenerate segment, or layers above still intact). */
  addSample(vein: number, seg: number, tip: XYZ, segStart: XYZ, segEnd: XYZ, bedNormal: XYZ): number {
    const k = this.index(vein, seg);
    if (k < 0) return NO_BIN;
    let ux = segEnd.x - segStart.x;
    let uy = segEnd.y - segStart.y;
    let uz = segEnd.z - segStart.z;
    const len = Math.hypot(ux, uy, uz);
    if (len < 1e-9) return this.miss(k);
    this.segLen[k] = len;
    ux /= len;
    uy /= len;
    uz /= len;
    const px = tip.x - segStart.x;
    const py = tip.y - segStart.y;
    const pz = tip.z - segStart.z;
    const t = px * ux + py * uy + pz * uz;
    const slack = this.cfg.axialSlackM;
    if (t < -slack || t > len + slack) return this.miss(k);
    const rx = px - t * ux;
    const ry = py - t * uy;
    const rz = pz - t * uz;
    if (rx * rx + ry * ry + rz * rz > this.cfg.radiusM * this.cfg.radiusM) return this.miss(k);
    // Front axis: bed normal with the segment axis removed.
    const nd = bedNormal.x * ux + bedNormal.y * uy + bedNormal.z * uz;
    let nx = bedNormal.x - nd * ux;
    let ny = bedNormal.y - nd * uy;
    let nz = bedNormal.z - nd * uz;
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-9) return this.miss(k);
    nx /= nl;
    ny /= nl;
    nz /= nl;
    // Side axis s = u × n (left = +s).
    const sx = uy * nz - uz * ny;
    const sy = uz * nx - ux * nz;
    const sz = ux * ny - uy * nx;
    const a = Math.atan2(rx * sx + ry * sy + rz * sz, rx * nx + ry * ny + rz * nz);
    const abs = Math.abs(a);
    let bin: number;
    if (abs <= this.cfg.frontHalfAngle) bin = BIN_FRONT;
    else if (abs >= Math.PI - this.cfg.behindHalfAngle) bin = BIN_BEHIND;
    else bin = a > 0 ? BIN_LEFT : BIN_RIGHT;
    if (!this.coveredCleared(vein, seg)) return this.miss(k);
    if (this.lastBin[k] !== bin) {
      const i = k * BINS + bin;
      const c = this.pass(i);
      if (c < 0xffff) this.passes[i] = c + 1;
      this.lastBin[k] = bin;
    }
    if (bin === BIN_FRONT && this.pass(k * BINS + BIN_FRONT) >= this.cfg.minPasses) this.frontDone[k] = 1;
    return bin;
  }

  /** Ends the current stroke: the next sample in any bin starts a new pass. */
  endStroke(): void {
    this.lastBin.fill(NO_BIN);
  }

  /** Sets a segment's length (m) without a sample (e.g. from the chain's rest lengths at load). */
  setSegmentLength(vein: number, seg: number, lengthM: number): void {
    const k = this.index(vein, seg);
    if (k >= 0) this.segLen[k] = lengthM;
  }

  state(vein: number, seg: number): SegState {
    const k = this.index(vein, seg);
    if (k < 0 || this.frontDone[k] !== 1) return SEG_COVERED;
    const m = this.cfg.minPasses;
    const b = k * BINS;
    if (this.pass(b + BIN_LEFT) >= m && this.pass(b + BIN_RIGHT) >= m && this.pass(b + BIN_BEHIND) >= m) {
      return SEG_FREE;
    }
    return SEG_FRONT_CLEARED;
  }

  /** Longest contiguous run of free segments of `vein`, in metres. */
  freeWindow(vein: number): number {
    let best = 0;
    let run = 0;
    const n = this.segments(vein);
    for (let s = 0; s < n; s++) {
      if (this.state(vein, s) === SEG_FREE) {
        run += this.segLen[this.index(vein, s)] ?? 0;
        if (run > best) best = run;
      } else run = 0;
    }
    return best;
  }

  hasWindow(vein: number, jawWidthM: number = this.cfg.jawWidthM): boolean {
    return this.freeWindow(vein) >= jawWidthM;
  }

  reset(): void {
    this.passes.fill(0);
    this.lastBin.fill(NO_BIN);
    this.segLen.fill(0);
    this.frontDone.fill(0);
  }

  /** Flat segment index, −1 when out of range. */
  private index(vein: number, seg: number): number {
    if (vein < 0 || vein >= this.veinCount || seg < 0 || seg >= this.segments(vein)) return -1;
    return (this.offset[vein] ?? 0) + seg;
  }

  private pass(i: number): number {
    return this.passes[i] ?? 0;
  }

  private miss(k: number): number {
    this.lastBin[k] = NO_BIN;
    return NO_BIN;
  }
}
