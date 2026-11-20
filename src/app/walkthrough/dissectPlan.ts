// T1002 (HILUM_SLICE_B §B4): guided peanut dissection plans (walkthrough.config.ts dissect.plans) on the real T1000
// sample path. build() lays out the samples at event time (beat start / seek; allocates); step() runs the next few on
// a frame (allocation-free: sheet samples are vertex indices read from the masks' posed mirror, chain samples are
// rebuilt from this frame's chain segment, so both follow the pose while the lobe comes back).
import { Vector3 } from 'three';
import type { Mesh } from 'three';
import { VEIN_SHOW_ATTR } from '../../scene/dissectionMasks';
import { dissectionMasksConfig as MC } from '../../scene/dissectionMasks.config';
import type { VeinChainCore } from '../../scene/veinChain';
import type { Dissection } from '../dissection';
import { walkthroughConfig as W } from './walkthrough.config';
import type { DissectPass, DissectPlan } from './walkthrough.config';

const D = W.dissect;
/** Sample kinds: a sheet vertex, or a chain sample (front / left / right / behind the vein wall). */
const K_VERTEX = 0;
const CHAIN_KINDS: Readonly<Record<string, number>> = { front: 1, left: 2, right: 3, behind: 4 };
const tA = new Vector3();
const tB = new Vector3();
const tN = new Vector3();
const tU = new Vector3();
const tS = new Vector3();
const tM = new Vector3();

export class DissectRun {
  /** Per sample: kind, vertex index (sheet) or chain vein index, chain segment, 1 = the stroke ends after it. */
  private kind = new Uint8Array(0);
  private ref = new Int32Array(0);
  private seg = new Int32Array(0);
  private end = new Uint8Array(0);
  total = 0;
  done = 0;
  plan: DissectPlan | null = null;
  /** The last sample's tip (the peanut aims here). */
  readonly tip = new Vector3();
  /** T1002c: strand opening points (world, rest pose of the strand mesh: the cut field is painted in rest space). */
  strands = new Float32Array(0);
  strandsDone = 0;
  private readonly sp = new Vector3();

  constructor(
    private readonly dis: Dissection,
    /** The vein chains attach at load (main.ts); read at use. */
    private readonly chainOf: () => VeinChainCore | null,
    private readonly sheet: Mesh | null,
    private readonly strandMesh: Mesh | null = null,
  ) {}

  private get chain(): VeinChainCore | null {
    return this.chainOf();
  }

  get left(): number {
    return this.total - this.done;
  }

  /** Event time: lay out plan `key` in the current pose. False when the plan or the masks are missing. */
  build(key: string): boolean {
    const plan = D.plans[key];
    const m = this.dis.masks;
    this.total = this.done = 0;
    this.plan = plan ?? null;
    if (!plan || !m) return false;
    m.repose();
    const kind: number[] = [];
    const ref: number[] = [];
    const seg: number[] = [];
    const end: number[] = [];
    for (const p of plan.passes)
      for (let r = 0; r < p.repeat; r++) {
        if (p.kind === 'sheet' || p.kind === 'remaining') this.sheetPass(p, r, kind, ref, seg, end);
        else this.chainPass(p, kind, ref, seg, end);
      }
    this.kind = Uint8Array.from(kind);
    this.ref = Int32Array.from(ref);
    this.seg = Int32Array.from(seg);
    this.end = Uint8Array.from(end);
    this.total = kind.length;
    this.buildStrands(plan);
    return this.total > 0;
  }

  /** Event time: strand vertices within plan.strandsM of the first pass's section centre, one per strandStepM voxel. */
  private buildStrands(plan: DissectPlan): void {
    this.strands = new Float32Array(0);
    this.strandsDone = 0;
    const g = this.strandMesh;
    const first = plan.passes[0];
    if (!plan.strandsM || !g || !first) return;
    const pts = this.section(first);
    const np = pts.length / 3;
    if (np < 1) return;
    const c = new Vector3();
    for (let i = 0; i < np; i++)
      c.add(tA.set(pts[i * 3] as number, pts[i * 3 + 1] as number, pts[i * 3 + 2] as number));
    c.divideScalar(np);
    g.updateWorldMatrix(true, false);
    const pos = g.geometry.getAttribute('position');
    const r2 = plan.strandsM ** 2;
    const st = D.strandStepM;
    const seen = new Set<string>();
    const out: number[] = [];
    const v = new Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(g.matrixWorld);
      if (v.distanceToSquared(c) > r2) continue;
      const key = `${Math.floor(v.x / st)},${Math.floor(v.y / st)},${Math.floor(v.z / st)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(v.x, v.y, v.z);
    }
    this.strands = Float32Array.from(out);
  }

  /** Open up to `n` more strand points (frame time, allocation-free) through `open(point)`. */
  stepStrands(n: number, open: (p: Vector3) => void): void {
    const s = this.strands;
    for (let k = 0; k < n && this.strandsDone * 3 < s.length; k++, this.strandsDone++) {
      const o = this.strandsDone * 3;
      open(this.sp.set(s[o] as number, s[o + 1] as number, s[o + 2] as number));
    }
  }

  get strandsLeft(): number {
    return this.strands.length / 3 - this.strandsDone;
  }

  /** Run up to `n` more samples (frame time, allocation-free). Returns the samples run. */
  step(n: number): number {
    const m = this.dis.masks;
    if (!m) return 0;
    let k = 0;
    for (; k < n && this.done < this.total; k++, this.done++) {
      const i = this.done;
      const kd = this.kind[i] as number;
      if (kd === K_VERTEX) {
        m.repose();
        const p = m.mirror.positions[0] as Float32Array;
        const v = (this.ref[i] as number) * 3;
        this.tip.set(p[v] as number, p[v + 1] as number, p[v + 2] as number);
        this.dis.sample(this.tip, this.tip);
      } else if (this.chainTip(this.ref[i] as number, this.seg[i] as number, kd, this.tip))
        this.dis.sample(this.tip, this.tip);
      if (this.end[i] === 1) this.dis.lift();
    }
    return k;
  }

  /** Event time (seek): every sample now. */
  runAll(): void {
    this.step(this.total);
    this.dis.lift();
  }

  /** Chain sample `kind` at segment s of core vein v (as Dissection.scriptStrokes): `offM` off the wall. */
  private chainTip(v: number, s: number, kind: number, out: Vector3): boolean {
    const ch = this.chain;
    if (!ch || !ch.segment(v, s, tA, tB, tN)) return false;
    tM.addVectors(tA, tB).multiplyScalar(0.5);
    tU.subVectors(tB, tA).normalize();
    tN.addScaledVector(tU, -tN.dot(tU)).normalize();
    tS.crossVectors(tU, tN);
    const off = (ch.veins[v]?.radius ?? 0) + D.offM;
    out.copy(tM);
    if (kind === CHAIN_KINDS.front) out.addScaledVector(tN, off);
    else if (kind === CHAIN_KINDS.behind) out.addScaledVector(tN, -off);
    else out.addScaledVector(tS, kind === CHAIN_KINDS.left ? off : -off);
    return true;
  }

  private chainPass(p: DissectPass, kind: number[], ref: number[], seg: number[], end: number[]): void {
    const ch = this.chain;
    const kd = CHAIN_KINDS[p.kind] ?? 0;
    if (!ch || !kd) return;
    for (const name of p.veins) {
      const v = ch.veinIndex(name);
      const k = ch.veins[v]?.line.k ?? 0;
      if (k < 2) continue;
      const s0 = Math.max(0, Math.floor(p.s0 * (k - 1)));
      const s1 = Math.min(k - 2, Math.ceil(p.s1 * (k - 1)));
      for (let s = s0; s <= s1; s++) {
        kind.push(kd);
        ref.push(v);
        seg.push(s);
        end.push(s === s1 ? 1 : 0);
      }
    }
  }

  /** Chain section points (segment middles) of the pass's veins between s0 and s1, packed xyz. */
  private section(p: DissectPass): number[] {
    const ch = this.chain;
    const pts: number[] = [];
    if (!ch) return pts;
    for (const name of p.veins) {
      const v = ch.veinIndex(name);
      const k = ch.veins[v]?.line.k ?? 0;
      const s0 = Math.max(0, Math.floor(p.s0 * (k - 1)));
      const s1 = Math.min(k - 2, Math.ceil(p.s1 * (k - 1)));
      for (let s = s0; s <= s1; s++)
        if (ch.segment(v, s, tA, tB, tN)) pts.push((tA.x + tB.x) / 2, (tA.y + tB.y) / 2, (tA.z + tB.z) / 2);
    }
    return pts;
  }

  /**
   * Sheet lanes along the section (or round it for 'remaining'): candidate sheet vertices binned by their offset
   * across the section's axis into lanes, each lane ordered along the axis and thinned; middle lanes first,
   * alternate directions (a serpentine the peanut can follow). Pass `r` reverses the order (back and forth).
   */
  private sheetPass(
    p: DissectPass,
    r: number,
    kind: number[],
    ref: number[],
    seg: number[],
    end: number[],
  ): void {
    const m = this.dis.masks;
    const pts = this.section(p);
    const np = pts.length / 3;
    if (!m || np < 2) return;
    const pos = m.mirror.positions[0] as Float32Array;
    const show = this.sheet?.geometry.getAttribute(VEIN_SHOW_ATTR);
    const rem = p.kind === 'remaining';
    if (!rem && (!show || show.count !== pos.length / 3)) return;
    // Section axis (first → last point), across it the side direction (axis × the mean of the bed normals ≈ the
    // sheet's normal over the vein), and its centroid.
    const c = new Vector3();
    for (let i = 0; i < np; i++) c.x += pts[i * 3] as number;
    for (let i = 0; i < np; i++) c.y += pts[i * 3 + 1] as number;
    for (let i = 0; i < np; i++) c.z += pts[i * 3 + 2] as number;
    c.divideScalar(np);
    const u = new Vector3(
      pts[(np - 1) * 3] as number,
      pts[(np - 1) * 3 + 1] as number,
      pts[(np - 1) * 3 + 2] as number,
    )
      .sub(tA.set(pts[0] as number, pts[1] as number, pts[2] as number))
      .normalize();
    const nrm = new Vector3();
    const ch = this.chain;
    if (ch)
      for (const name of p.veins) {
        const v = ch.veinIndex(name);
        if (ch.segment(v, 0, tA, tB, tN)) nrm.add(tN);
      }
    if (nrm.lengthSq() < 1e-12) nrm.set(0, 1, 0);
    const side = new Vector3().crossVectors(u, nrm).normalize();
    const lane = rem ? D.remainingLaneM : D.laneM;
    const step = rem ? D.remainingStepM : D.stepM;
    const near2 = (rem ? D.remainingRadiusM : D.nearM) ** 2;
    const lanes = new Map<number, { t: number; i: number }[]>();
    const voxels = new Set<string>();
    const v = new Vector3();
    for (let i = 0; i < pos.length / 3; i++) {
      v.set(pos[i * 3] as number, pos[i * 3 + 1] as number, pos[i * 3 + 2] as number);
      if (rem) {
        if (v.distanceToSquared(c) > near2) continue;
        // T1002b: one sample per `remainingStepM` voxel (3D: both folds of the sheet), so every vertex lies within
        // a brush radius of a sample and the cleared area has no uncleared strips.
        const key = `${Math.floor(v.x / step)},${Math.floor(v.y / step)},${Math.floor(v.z / step)}`;
        if (voxels.has(key)) continue;
        voxels.add(key);
      } else {
        if ((show?.getX(i) ?? 0) < MC.veinShowMin) continue;
        let best = Infinity;
        for (let j = 0; j < np; j++) {
          const d =
            (v.x - (pts[j * 3] as number)) ** 2 +
            (v.y - (pts[j * 3 + 1] as number)) ** 2 +
            (v.z - (pts[j * 3 + 2] as number)) ** 2;
          if (d < best) best = d;
        }
        if (best > near2) continue;
      }
      v.sub(c);
      const off = v.dot(side);
      if (p.halfWidthM !== undefined && Math.abs(off) > p.halfWidthM) continue;
      const l = Math.round(off / lane);
      const row = lanes.get(l) ?? [];
      row.push({ t: v.dot(u), i });
      lanes.set(l, row);
    }
    const order = [...lanes.keys()].sort((a, b) => Math.abs(a) - Math.abs(b) || a - b);
    let flip = r % 2 === 1;
    for (const l of order) {
      const row = (lanes.get(l) ?? []).sort((a, b) => (flip ? b.t - a.t : a.t - b.t));
      flip = !flip;
      let last = -1;
      const first = kind.length;
      for (const e of row) {
        if (last >= 0) {
          const dx = (pos[e.i * 3] as number) - (pos[last * 3] as number);
          const dy = (pos[e.i * 3 + 1] as number) - (pos[last * 3 + 1] as number);
          const dz = (pos[e.i * 3 + 2] as number) - (pos[last * 3 + 2] as number);
          const d2 = dx * dx + dy * dy + dz * dz;
          if (!rem && d2 < step * step) continue; // 'remaining' is thinned by voxel
          // A gap in the lane (no sheet there): the stroke ends rather than bridging it.
          if (d2 > (D.gapSteps * step) ** 2 && kind.length > first) end[kind.length - 1] = 1;
        }
        last = e.i;
        kind.push(K_VERTEX);
        ref.push(e.i);
        seg.push(0);
        end.push(0);
      }
      if (kind.length > first) end[kind.length - 1] = 1;
    }
  }
}
