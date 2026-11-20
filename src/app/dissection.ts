// T1000 (Hilum slice B4e): peanut strokes → dissection masks (T998) + vein freedom (T997) → reflection limit (T996),
// chain bed ties per segment state and the T994b sheet ceiling released where the fascia above is cleared.
// docs/HILUM_SLICE_B.md §B4, QUESTIONS Q18/Q20/Q23. Built once at load (masks before any reflection: the fill→sheet
// pairing uses the construction pose); VeinFreedom is sized when the vein chains attach (still at load, before the
// loop). sample()/lift()/update() allocate nothing.
import { Vector3 } from 'three';
import type { Mesh, Object3D, WebGLRenderer } from 'three';
import type { QualityName } from '../core/quality';
import { DissectionMasks, segDist2 } from '../scene/dissectionMasks';
import { dissectionMasksConfig as MC } from '../scene/dissectionMasks.config';
import type { VeinChainCore } from '../scene/veinChain';
import { FREE_WINDOW_VEINS } from '../sim/actions/staple';
import { dissectionConfig as C } from '../sim/dissection.config';
import { reflectionConfig as RC } from '../sim/reflection.config';
import { reflectionLimit, type ReflectionState } from '../sim/reflectionLimit';
import { SEG_FREE, SEG_FRONT_CLEARED, VeinFreedom } from '../sim/veinFreedom';

const tA = new Vector3();
const tB = new Vector3();
const tN = new Vector3();
const tM = new Vector3();
const clamp01 = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x);

export class Dissection {
  readonly masks: DissectionMasks | null;
  /** Null until the vein chains attach (then sized in FREE_WINDOW_VEINS order: trunk, V4, V5). */
  freedom: VeinFreedom | null = null;
  /** This frame's reflection limit on `retract_hilum`. */
  limit: number = RC.intact;
  /** Inputs of the limit (Q23 vein-near share, post-division remaining share). */
  readonly state: ReflectionState = { fasciaClearedShare: 0, remainingClearedShare: 0, veinDivided: false };
  /** Raw shares (diagnostics / e2e): vein-near mean of the two layers, whole-layer mean. */
  veinShare = 0;
  totalShare = 0;
  /** Strokes painted so far (diagnostics). */
  strokes = 0;
  private chain: VeinChainCore | null = null;
  /** Per freedom vein: core vein index; per vein per segment: coveredCleared cache (1 = cleared) + its dirty flag. */
  private core = new Int32Array(0);
  private covered: Uint8Array[] = [];
  private dirty: Uint8Array[] = [];
  /** Per freedom vein, per segment, per mask layer: mirror vertices near the segment at load (candidateRadiusM), so
   *  coveredCleared and the script's nearest-sheet search scan a few hundred vertices, not the whole layer. */
  private cand: Int32Array[][][] = [];
  /** Packed posed centreline points of every chain vein (Q23 "near the veins"). */
  private near = new Float32Array(0);
  private totalAtDivision = 0;
  private sharesDirty = false;
  private bedDirty = false;
  private acc = 0;
  private stroking = false;
  private readonly last = new Vector3();

  constructor(model: Object3D, tier: QualityName) {
    const layers: Mesh[] = [];
    for (const n of C.layers) {
      const m = model.getObjectByName(n) as Mesh | undefined;
      if (m?.isMesh) layers.push(m);
    }
    this.masks = layers.length === C.layers.length ? new DissectionMasks(layers, MC.sizeByTier[tier]) : null;
  }

  /** Load time (warm-up hook): the paint program compiles before "ready". */
  warm(renderer: WebGLRenderer): void {
    this.masks?.warm(renderer);
  }

  /** Load time: the vein chains exist → size VeinFreedom per chain segment and plug the mask mirror in. */
  attach(chain: VeinChainCore | null): void {
    if (!chain || this.chain === chain) return;
    this.chain = chain;
    const n = FREE_WINDOW_VEINS.length;
    this.core = Int32Array.from(FREE_WINDOW_VEINS, (name) => chain.veinIndex(name));
    const segs = Array.from(this.core, (v) => Math.max(0, (chain.veins[v]?.line.k ?? 0) - 1));
    this.freedom = new VeinFreedom(segs, (v, s) => this.coveredAt(v, s));
    this.covered = segs.map((k) => new Uint8Array(k));
    this.dirty = segs.map((k) => new Uint8Array(k));
    let pts = 0;
    for (let v = 0; v < chain.veins.length; v++) pts += chain.veins[v]?.line.k ?? 0;
    this.near = new Float32Array(pts * 3);
    for (let v = 0; v < n; v++) {
      const r = chain.veins[this.core[v] ?? -1];
      if (r) for (let s = 0; s < (segs[v] ?? 0); s++) this.freedom.setSegmentLength(v, s, r.segN[s] ?? 0);
    }
    this.buildCandidates(chain, segs);
    this.bedDirty = true;
  }

  /** Load time: per segment and layer, the mirror vertices within candidateRadiusM of the segment middle. */
  private buildCandidates(chain: VeinChainCore, segs: readonly number[]): void {
    const m = this.masks;
    if (!m) return;
    m.repose();
    const mir = m.mirror;
    const R2 = C.candidateRadiusM * C.candidateRadiusM;
    const ids: number[] = [];
    this.cand = segs.map((k, v) =>
      Array.from({ length: k }, (_, s) => {
        const ok = chain.segment(this.core[v] ?? -1, s, tA, tB, tN);
        tM.addVectors(tA, tB).multiplyScalar(0.5);
        return mir.positions.map((p) => {
          ids.length = 0;
          if (ok)
            for (let i = 0; i < p.length / 3; i++) {
              const dx = (p[i * 3] ?? 0) - tM.x;
              const dy = (p[i * 3 + 1] ?? 0) - tM.y;
              const dz = (p[i * 3 + 2] ?? 0) - tM.z;
              if (dx * dx + dy * dy + dz * dz <= R2) ids.push(i);
            }
          return Int32Array.from(ids);
        });
      }),
    );
  }

  /** coveredCleared at segment (v, s): every mask layer cleared near its middle (same rule as the mirror's
   *  coveredClearedAt, over the segment's candidate vertices only). */
  private clearedAround(v: number, s: number, mid: Vector3): boolean {
    const m = this.masks;
    const cs = this.cand[v]?.[s];
    if (!m || !cs) return true;
    const mir = m.mirror;
    const r2 = C.coveredRadiusM * C.coveredRadiusM;
    for (let l = 0; l < cs.length; l++) {
      const ids = cs[l] as Int32Array;
      const p = mir.positions[l] as Float32Array;
      const c = mir.cleared[l] as Float32Array;
      let total = 0;
      let n = 0;
      for (let k = 0; k < ids.length; k++) {
        const i = ids[k] as number;
        const dx = (p[i * 3] ?? 0) - mid.x;
        const dy = (p[i * 3 + 1] ?? 0) - mid.y;
        const dz = (p[i * 3 + 2] ?? 0) - mid.z;
        if (dx * dx + dy * dy + dz * dz > r2) continue;
        total++;
        if ((c[i] ?? 0) >= MC.clearedThreshold) n++;
      }
      if (total > 0 && n / total < MC.nearFraction) return false;
    }
    return true;
  }

  /**
   * One peanut (or practice cautery, Q18) contact sample: `tip` = instrument tip (vein freedom bins), `contact` =
   * surface point (mask brush; null = no surface contact: freedom only). Sheet then fat (the mirror gates the fat).
   */
  sample(tip: Vector3, contact: Vector3 | null): void {
    const m = this.masks;
    if (m && contact) {
      const a = this.stroking ? this.last : contact;
      m.stroke(0, a, contact);
      m.stroke(1, a, contact);
      this.last.copy(contact);
      this.stroking = true;
      this.strokes++;
      this.sharesDirty = true;
      this.markDirty(a, contact);
    }
    const f = this.freedom;
    const ch = this.chain;
    if (!f || !ch) return;
    for (let v = 0; v < f.veinCount; v++) {
      const cv = this.core[v] ?? -1;
      for (let s = 0; s < f.segments(v); s++) {
        if (!ch.segment(cv, s, tA, tB, tN)) break;
        if (f.addSample(v, s, tip, tA, tB, tN) >= 0) this.bedDirty = true;
      }
    }
  }

  /** The tip left the tissue: the next contact starts a new stroke (and a new freedom pass). */
  lift(): void {
    this.stroking = false;
    this.freedom?.endStroke();
  }

  /** Per frame: draw queued strokes; shares → limit and segment states → chain at most every shareIntervalMs. */
  update(renderer: WebGLRenderer, dtMs: number): void {
    this.masks?.flush(renderer);
    this.acc += dtMs;
    if (this.acc < C.shareIntervalMs || (!this.sharesDirty && !this.bedDirty)) return;
    this.acc = 0;
    if (this.sharesDirty) {
      this.sharesDirty = false;
      this.computeShares();
    }
    if (this.bedDirty) {
      this.bedDirty = false;
      this.writeBed();
    }
  }

  /** The middle lobe vein was divided: from now on the limit rises with the remaining fascia (Q20, no jump). */
  setDivided(): void {
    if (this.state.veinDivided) return;
    this.computeShares();
    this.totalAtDivision = this.totalShare;
    this.state.veinDivided = true;
    this.computeShares();
  }

  /** Q20: the reflection limit has reached `threshold` (step 4 may start). */
  limitReached(threshold: number = C.step4Threshold): boolean {
    return this.limit >= threshold;
  }

  /** New case: masks, mirror, freedom and limit back to intact. Event time (not the frame loop). */
  reset(renderer: WebGLRenderer): void {
    this.masks?.reset(renderer);
    this.freedom?.reset();
    for (let v = 0; v < this.covered.length; v++) this.covered[v]?.fill(0);
    for (let v = 0; v < this.dirty.length; v++) this.dirty[v]?.fill(0);
    this.state.fasciaClearedShare = this.state.remainingClearedShare = 0;
    this.state.veinDivided = false;
    this.veinShare = this.totalShare = this.totalAtDivision = 0;
    this.strokes = 0;
    this.limit = RC.intact;
    this.stroking = this.sharesDirty = false;
    this.bedDirty = true;
    this.acc = C.shareIntervalMs;
  }

  /**
   * Test / script driver (e2e, perf:probe, frames): real sample() calls round vein `name` between arc fractions s0..s1
   * of its chain: `sheetPasses` sweeps on the covering surface (nearest sheet vertex over three lines: centre and
   * either side), then one front, left, right and behind pass at `offM` (m) off the vein wall. Each pass is one
   * stroke (lift() after). Event time only (allocates). Returns the samples made.
   */
  scriptStrokes(
    name: string,
    passes: readonly ('sheet' | 'front' | 'left' | 'right' | 'behind')[] = [
      'sheet',
      'front',
      'left',
      'right',
      'behind',
    ],
    s0 = 0.3,
    s1 = 0.7,
    sheetPasses = 4,
    offM = 0.0015,
  ): number {
    const ch = this.chain;
    const cv = ch ? ch.veinIndex(name) : -1;
    const r = ch?.veins[cv];
    if (!ch || !r) return 0;
    this.masks?.repose();
    const sheet = this.masks?.mirror.positions[0];
    const fv = FREE_WINDOW_VEINS.indexOf(name);
    // Sheet sweeps: one sample every `stride` segments (the capsule brush bridges the gap between samples).
    const segLen = r.len / Math.max(1, r.line.k - 1);
    const stride = Math.max(1, Math.floor(MC.brushRadiusM / Math.max(1e-6, segLen)));
    const k0 = Math.max(0, Math.floor(s0 * (r.line.k - 1)));
    const k1 = Math.min(r.line.k - 2, Math.ceil(s1 * (r.line.k - 1)));
    const tip = new Vector3();
    const con = new Vector3();
    const u = new Vector3();
    const side = new Vector3();
    let n = 0;
    const onSheet = (p: Vector3, out: Vector3, s: number): Vector3 => {
      out.copy(p);
      if (!sheet) return out;
      const ids = this.cand[fv]?.[s]?.[0];
      let best = Infinity;
      const count = ids ? ids.length : sheet.length / 3;
      for (let k = 0; k < count; k++) {
        const i = (ids ? (ids[k] as number) : k) * 3;
        const x = sheet[i] ?? 0;
        const y = sheet[i + 1] ?? 0;
        const z = sheet[i + 2] ?? 0;
        const d = (x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2;
        if (d < best) {
          best = d;
          out.set(x, y, z);
        }
      }
      return out;
    };
    const pass = (kind: string, lane: number): void => {
      const step = kind === 'sheet' ? stride : 1;
      for (let s = k0; s <= k1; s += s < k1 && s + step > k1 ? k1 - s : step) {
        if (!ch.segment(cv, s, tA, tB, tN)) return;
        tM.addVectors(tA, tB).multiplyScalar(0.5);
        u.subVectors(tB, tA).normalize();
        tN.addScaledVector(u, -tN.dot(u)).normalize();
        side.crossVectors(u, tN);
        const off = r.radius + offM;
        tip.copy(tM);
        if (kind === 'sheet') {
          tip.addScaledVector(tN, off).addScaledVector(side, lane * MC.brushRadiusM);
          this.sample(onSheet(tip, con, s), con);
        } else {
          if (kind === 'front') tip.addScaledVector(tN, off);
          else if (kind === 'behind') tip.addScaledVector(tN, -off);
          else tip.addScaledVector(side, kind === 'left' ? off : -off);
          this.sample(tip, tip);
        }
        n++;
      }
      this.lift();
    };
    for (const kind of passes) {
      if (kind === 'sheet')
        for (let q = 0; q < sheetPasses; q++) for (const lane of [0, -1, 1]) pass(kind, lane);
      else pass(kind, 0);
    }
    this.acc = C.shareIntervalMs; // shares + segment states on the next frame
    return n;
  }

  /** Continuous limit: before the division T996's table; after it the post-division range [0.55, 1] is mapped onto
   *  [limit at the division share, 1] so the division itself never moves the limit (Q20). */
  private computeShares(): void {
    const m = this.masks;
    const ch = this.chain;
    if (!m) return;
    m.repose(); // mirror positions follow the pose (only when it changed)
    const mir = m.mirror;
    let nearN = 0;
    if (ch)
      for (let v = 0; v < ch.veins.length; v++) {
        const t = (ch.veins[v] as (typeof ch.veins)[number]).tgt;
        for (let i = 0; i < t.length; i++) this.near[nearN++] = t[i] ?? 0;
      }
    let vs = 0;
    let ts = 0;
    for (let l = 0; l < mir.layers; l++) {
      vs += nearN > 0 ? mir.veinShare(l, this.near, C.veinNearRadiusM) : mir.veinShare(l);
      ts += mir.share(l);
    }
    this.veinShare = vs / mir.layers;
    this.totalShare = ts / mir.layers;
    const s = this.state;
    const divided = s.veinDivided;
    s.fasciaClearedShare = clamp01(this.veinShare / C.fasciaShareFullAt);
    s.remainingClearedShare = divided
      ? clamp01((this.totalShare - this.totalAtDivision) / C.remainingShareFullAt)
      : 0;
    s.veinDivided = false;
    const pre = reflectionLimit(s);
    s.veinDivided = divided;
    if (!divided) {
      this.limit = pre;
      return;
    }
    const post = reflectionLimit(s);
    const span = RC.full - RC.beforeDivisionMax;
    this.limit = pre + ((post - RC.beforeDivisionMax) * (RC.full - pre)) / (span > 0 ? span : 1);
  }

  /** veinFreedom's coveredCleared hook: cached per segment, re-evaluated only where a stroke passed. */
  private coveredAt(v: number, s: number): boolean {
    const c = this.covered[v];
    const d = this.dirty[v];
    if (!c || !d) return true;
    if (d[s] === 1) {
      d[s] = 0;
      const m = this.masks;
      const ch = this.chain;
      if (m && ch && ch.segment(this.core[v] ?? -1, s, tA, tB, tN)) {
        m.repose();
        c[s] = this.clearedAround(v, s, tM.addVectors(tA, tB).multiplyScalar(0.5)) ? 1 : 0;
      }
    }
    return c[s] === 1;
  }

  /** Segments whose middle lies near the stroke a→b get their coveredCleared re-evaluated on next use. */
  private markDirty(a: Vector3, b: Vector3): void {
    const ch = this.chain;
    if (!ch) return;
    const r = MC.brushRadiusM + C.coveredDirtyMarginM;
    const r2 = r * r;
    for (let v = 0; v < this.dirty.length; v++) {
      const d = this.dirty[v] as Uint8Array;
      const cv = this.core[v] ?? -1;
      for (let s = 0; s < d.length; s++) {
        if (!ch.segment(cv, s, tA, tB, tN)) break;
        tM.addVectors(tA, tB).multiplyScalar(0.5);
        if (segDist2(tM.x, tM.y, tM.z, a, b) <= r2) {
          d[s] = 1;
          this.bedDirty = true;
        }
      }
    }
  }

  /** Segment states → chain bed tie per point; fascia cleared above → no sheet ceiling there. */
  private writeBed(): void {
    const f = this.freedom;
    const ch = this.chain;
    if (!f || !ch) return;
    const B = C.bedScale;
    for (let v = 0; v < f.veinCount; v++) {
      const r = ch.veins[this.core[v] ?? -1];
      if (!r) continue;
      const n = f.segments(v);
      for (let k = 0; k < r.line.k; k++) {
        const s0 = k > 0 ? f.state(v, k - 1) : f.state(v, 0);
        const s1 = k < n ? f.state(v, k) : s0;
        const st = s0 > s1 ? s0 : s1;
        r.bedScale[k] = st === SEG_FREE ? B.free : st === SEG_FRONT_CLEARED ? B.frontCleared : B.covered;
        const open = (k > 0 && this.coveredAt(v, k - 1)) || (k < n && this.coveredAt(v, k));
        r.sheetOpen[k] = open ? 1 : 0;
      }
    }
  }
}
