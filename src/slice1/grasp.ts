// Slice 1 (T1105): grasp and retract (beats 2 and 3). On jaw close near the middle lobe the lobe surface nodes
// within the jaw radius are held by stiff targets (reserved spare slots, offsets kept and squeezed: the jaws indent
// and the edge folds over them). The jaw follows the tip (speed-capped). T1125: reflection fraction = the angle the
// grasp point swept about the hilum pivot H since close / fullReflectionDeg (v2 contract); the jaw may not sweep past
// the limit. The whole-lobe best fit (polar decomposition, Müller 2016) stays as a debug readout. Past a stretch
// limit (rod, pleura, lobe surface p99) the jaw may not pull further from its grab point; easing back is allowed.
// All buffers built once; pre() / post() run inside SoftCore.advance (no allocation).
import type { SimS1 } from './load';
import type { slice1Config } from './slice1.config';
import type { LobeBody } from './tets';
import type { ConstraintBlock, XpbdWorld } from './xpbd';

/** Skin-stretch limit statistic: the 99th percentile of surface-edge stretch (ROUND_3 §5). */
const SKIN_PERCENTILE = 0.99;
/** Size of the grasp state buffer `v` (slot map documented at its declaration). */
const V_SLOTS = 36;

type GraspCfg = (typeof slice1Config)['sim']['grasp'];

export interface Slice1Grasp {
  /** Jaw close at world point; returns the nodes held (0 = not on / near the lobe, nothing held). */
  close(x: number, y: number, z: number): number;
  /** Move the jaw (tip) to a world point (followed at most graspMaxSpeed; clamped at a limit). */
  moveTo(x: number, y: number, z: number): void;
  open(): void;
  readonly held: number;
  /** Reflection fraction of the last stepped frame. */
  readonly fraction: number;
  /** True while a limit stops the pull (warning shown). */
  readonly clamped: boolean;
  /** Live jaw point (world, 3 values; valid while held). */
  readonly jaw: Float64Array;
  /** Slot range (tests: release returns them). */
  readonly firstSlot: number;
  /** Before the step: jaw toward the tip (capped, clamped), held targets written. */
  pre(dt: number): void;
  /** After the step: fraction + limit → stop point. */
  post(limitHit: boolean): void;
  /** Reflection fraction now: the held grasp point's sweep about the hilum pivot since close ÷ 90° (0 open). */
  measure(): number;
  /** T1125 scripted pull: close at retraction.suggested_grasp_point, then turn the jaw about retraction.hinge_axis
   *  through the pivot at the speed cap toward targetDeg of hinge turn (default fullReflectionDeg: on until the
   *  0.30 sweep limit stops the jaw). Returns nodes held. */
  pull(targetDeg?: number): number;
  /** Held grasp point (world, 3 values; tissue, not the jaw target). */
  readonly grip: Float64Array;
  /** True while the lobe surface p99 stretch is over lobeSkinStretchLimit (stops the pull). */
  readonly skinOver: boolean;
  readonly skinReason: string;
  /** 99th-percentile surface_edges stretch (last held frame). */
  readonly skinStretch: number;
  /** Debug: whole-lobe best-fit turn about the pivot (deg). */
  readonly bodyTurnDeg: number;
  /** Jaw sweep about the pivot since close (deg, ≤ the limit). */
  readonly jawDeg: number;
}

/** Rotation angle (rad) of the best-fit rotation about h taking rest → pos (lobe nodes); q = warm start [x,y,z,w]. */
export function lobeRotation(
  pos: ArrayLike<number>,
  first: number,
  rest: ArrayLike<number>,
  count: number,
  h: ArrayLike<number>,
  q: Float64Array,
  iters = 12,
): number {
  const hx = h[0] ?? 0,
    hy = h[1] ?? 0,
    hz = h[2] ?? 0;
  let a00 = 0,
    a01 = 0,
    a02 = 0,
    a10 = 0,
    a11 = 0,
    a12 = 0,
    a20 = 0,
    a21 = 0,
    a22 = 0;
  for (let i = 0; i < count; i++) {
    const o = (first + i) * 3;
    const r = i * 3;
    const px = (pos[o] ?? 0) - hx,
      py = (pos[o + 1] ?? 0) - hy,
      pz = (pos[o + 2] ?? 0) - hz;
    const rx = (rest[r] ?? 0) - hx,
      ry = (rest[r + 1] ?? 0) - hy,
      rz = (rest[r + 2] ?? 0) - hz;
    a00 += px * rx;
    a01 += px * ry;
    a02 += px * rz;
    a10 += py * rx;
    a11 += py * ry;
    a12 += py * rz;
    a20 += pz * rx;
    a21 += pz * ry;
    a22 += pz * rz;
  }
  let x = q[0] ?? 0,
    y = q[1] ?? 0,
    z = q[2] ?? 0,
    w = q[3] ?? 1;
  for (let it = 0; it < iters; it++) {
    const r00 = 1 - 2 * (y * y + z * z),
      r01 = 2 * (x * y - z * w),
      r02 = 2 * (x * z + y * w);
    const r10 = 2 * (x * y + z * w),
      r11 = 1 - 2 * (x * x + z * z),
      r12 = 2 * (y * z - x * w);
    const r20 = 2 * (x * z - y * w),
      r21 = 2 * (y * z + x * w),
      r22 = 1 - 2 * (x * x + y * y);
    // ω = Σ_c R_c × A_c / |Σ_c R_c · A_c|
    const ox = r10 * a20 - r20 * a10 + (r11 * a21 - r21 * a11) + (r12 * a22 - r22 * a12);
    const oy = r20 * a00 - r00 * a20 + (r21 * a01 - r01 * a21) + (r22 * a02 - r02 * a22);
    const oz = r00 * a10 - r10 * a00 + (r01 * a11 - r11 * a01) + (r02 * a12 - r12 * a02);
    const d = Math.abs(
      r00 * a00 +
        r10 * a10 +
        r20 * a20 +
        r01 * a01 +
        r11 * a11 +
        r21 * a21 +
        r02 * a02 +
        r12 * a12 +
        r22 * a22,
    );
    const ox2 = ox / (d + 1e-30),
      oy2 = oy / (d + 1e-30),
      oz2 = oz / (d + 1e-30);
    const ang = Math.hypot(ox2, oy2, oz2);
    if (ang < 1e-12) break;
    const s = Math.sin(ang / 2) / ang;
    const qx = ox2 * s,
      qy = oy2 * s,
      qz = oz2 * s,
      qw = Math.cos(ang / 2);
    const nx = qw * x + qx * w + qy * z - qz * y;
    const ny = qw * y - qx * z + qy * w + qz * x;
    const nz = qw * z + qx * y - qy * x + qz * w;
    const nw = qw * w - qx * x - qy * y - qz * z;
    const n = Math.hypot(nx, ny, nz, nw) || 1;
    x = nx / n;
    y = ny / n;
    z = nz / n;
    w = nw / n;
  }
  q[0] = x;
  q[1] = y;
  q[2] = z;
  q[3] = w;
  return 2 * Math.acos(Math.min(1, Math.abs(w)));
}

/** Load time: reserve cfg.maxNodes target slots in `world` (from the spare ones) and build the grasp. */
export function buildGrasp(world: XpbdWorld, sim: SimS1, lobe: LobeBody, cfg: GraspCfg): Slice1Grasp {
  const firstSlot = world.targetCount;
  for (let i = 0; i < cfg.maxNodes; i++) world.addTarget(lobe.first, cfg.compliance);
  world.vMax.fill(cfg.nodeMaxSpeed, lobe.first, lobe.first + lobe.count); // T1133: lobe node speed cap
  const node = new Int32Array(cfg.maxNodes); // held world particle per slot
  const off = new Float64Array(cfg.maxNodes * 3); // squeezed offset from the jaw point
  const h = Float64Array.from(sim.meta.hilum_pivot);
  const q = new Float64Array([0, 0, 0, 1]);
  const fullRad = (cfg.fullReflectionDeg * Math.PI) / 180;
  const maxRad = cfg.reflectionLimit * fullRad; // T1125: the jaw may not sweep past this about H
  const jawR = sim.retraction.jaw_radius_m; // T1125: 8 mm (data)
  const ret = sim.retraction;
  const al = Math.hypot(...ret.hinge_axis) || 1;
  const ax = Float64Array.from(ret.hinge_axis, (x) => x / al);
  // T1125: surface_edges (world particles + rest lengths) and a fixed top-K buffer for the 99th percentile
  const E = sim.lobe_RML.surface_edges;
  const ea = Int32Array.from(E, (e) => lobe.first + e[0]);
  const eb = Int32Array.from(E, (e) => lobe.first + e[1]);
  const rl = Float64Array.from(E, ([a, b]) =>
    Math.hypot(
      (lobe.rest[a * 3] ?? 0) - (lobe.rest[b * 3] ?? 0),
      (lobe.rest[a * 3 + 1] ?? 0) - (lobe.rest[b * 3 + 1] ?? 0),
      (lobe.rest[a * 3 + 2] ?? 0) - (lobe.rest[b * 3 + 2] ?? 0),
    ),
  );
  const top = new Float64Array(Math.max(1, E.length - Math.floor(SKIN_PERCENTILE * (E.length - 1))));
  const skinReason = `lobe surface stretched past ${cfg.lobeSkinStretchLimit}`;
  // v: [0..2] jaw, [3..5] desired tip, [6..8] tip→jaw offset, [9..11] grab jaw, [12..14] stop point,
  //    [15] held, [16] stop active, [17] fraction, [18] jaw at the sweep limit, [19] skin stretch p99,
  //    [20] scripted pull on, [21] its target angle (rad), [22] its angle now, [23] bodyTurnDeg, [24] skin over,
  //    [25..27] grasp point (held tissue), [28] jaw sweep (deg), T1133: [29..31] this frame's jaw goal (the jaw
  //    walks to it per substep), [32] release ease time left (s), [33] release damping time left (s),
  //    [34] slots still easing out, [35] a substep held the jaw at the skin limit this frame
  const v = new Float64Array(V_SLOTS);
  const pos = world.pos;

  /** Angle (rad) at H between the grab point (v[9..11]) and p. */
  const swept = (px: number, py: number, pz: number): number => {
    const ax0 = (v[9] ?? 0) - (h[0] ?? 0),
      ay0 = (v[10] ?? 0) - (h[1] ?? 0),
      az0 = (v[11] ?? 0) - (h[2] ?? 0);
    const bx = px - (h[0] ?? 0),
      by = py - (h[1] ?? 0),
      bz = pz - (h[2] ?? 0);
    const cx = ay0 * bz - az0 * by,
      cy = az0 * bx - ax0 * bz,
      cz = ax0 * by - ay0 * bx;
    return Math.atan2(Math.hypot(cx, cy, cz), ax0 * bx + ay0 * by + az0 * bz);
  };
  const skinP99 = (pos: Float64Array): number => {
    top.fill(0);
    const K = top.length;
    for (let e = 0; e < ea.length; e++) {
      const a = (ea[e] ?? 0) * 3,
        b = (eb[e] ?? 0) * 3;
      const r =
        Math.hypot(
          (pos[a] ?? 0) - (pos[b] ?? 0),
          (pos[a + 1] ?? 0) - (pos[b + 1] ?? 0),
          (pos[a + 2] ?? 0) - (pos[b + 2] ?? 0),
        ) / (rl[e] || 1);
      if (r <= (top[K - 1] ?? 0)) continue;
      let i = K - 1;
      while (i > 0 && (top[i - 1] ?? 0) < r) {
        top[i] = top[i - 1] ?? 0;
        i--;
      }
      top[i] = r;
    }
    return top[K - 1] ?? 0;
  };

  const endDamp = (): void => {
    v[33] = 0;
    world.setDampMul(lobe.first, lobe.count, 1);
    world.extraPlanePasses = 0;
  };
  /** Readouts back to "open" (the T1131 review fix: no stale fraction / skin / sweep after open). */
  const clearReadouts = (): void => {
    v[15] = 0;
    v[16] = 0;
    v[18] = 0;
    v[17] = 0;
    v[19] = 0;
    v[20] = 0;
    v[24] = 0;
    v[28] = 0;
  };
  /** Hard release of every slot (a new close; the end of the release ease). */
  const drop = (): void => {
    for (let k = 0; k < cfg.maxNodes; k++) {
      world.releaseTarget(firstSlot + k);
      world.tAlpha[firstSlot + k] = cfg.compliance;
    }
    v[32] = 0;
    v[34] = 0;
  };
  /** T1133: jaws open: the held targets ease out over graspReleaseEaseS; the lobe is damped harder for releaseDampS
   *  and its contacts get extra passes while it springs back into its neighbours. */
  const open = (): void => {
    const n = v[15] ?? 0;
    if (n) {
      v[34] = n;
      v[32] = cfg.graspReleaseEaseS;
      v[33] = cfg.releaseDampS;
      world.setDampMul(lobe.first, lobe.count, cfg.releaseDampMul);
      world.extraPlanePasses = cfg.releasePlanePasses;
    } else if (!v[34]) drop();
    clearReadouts();
  };
  const close = (x: number, y: number, z: number): number => {
    drop();
    endDamp();
    clearReadouts();
    let best = -1;
    let bd = cfg.nearM * cfg.nearM;
    for (let s = 0; s < lobe.surface.length; s++) {
      const o = (lobe.first + (lobe.surface[s] ?? 0)) * 3;
      const d = ((pos[o] ?? 0) - x) ** 2 + ((pos[o + 1] ?? 0) - y) ** 2 + ((pos[o + 2] ?? 0) - z) ** 2;
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    if (best < 0) return 0;
    const cx = pos[best] ?? 0,
      cy = pos[best + 1] ?? 0,
      cz = pos[best + 2] ?? 0;
    const r2 = jawR * jawR;
    const keep = 1 - cfg.squeeze;
    let k = 0;
    // T1110: the jaws bite through the edge: interior nodes within the radius are held too (a surface-only patch
    // tore out of the 3 kPa lobe and inverted the tets behind it).
    const N = cfg.biteInterior ? lobe.count : lobe.surface.length;
    for (let s = 0; s < N && k < cfg.maxNodes; s++) {
      const p = lobe.first + (cfg.biteInterior ? s : (lobe.surface[s] ?? 0));
      const o = p * 3;
      const dx = (pos[o] ?? 0) - cx,
        dy = (pos[o + 1] ?? 0) - cy,
        dz = (pos[o + 2] ?? 0) - cz;
      if (dx * dx + dy * dy + dz * dz > r2) continue;
      node[k] = p;
      off[k * 3] = dx * keep;
      off[k * 3 + 1] = dy * keep;
      off[k * 3 + 2] = dz * keep;
      world.setTargetParticle(firstSlot + k, p);
      world.setTarget(firstSlot + k, cx + dx, cy + dy, cz + dz); // squeezed from the next pre()
      k++;
    }
    v.set([cx, cy, cz, x, y, z, cx - x, cy - y, cz - z, cx, cy, cz], 0);
    v[29] = cx;
    v[30] = cy;
    v[31] = cz;
    for (let i = 0; i < k; i++) world.tMaxF[firstSlot + i] = cfg.graspMaxForceN / k; // the jaw's force cap, shared
    v[15] = k;
    v[16] = 0;
    v[25] = cx;
    v[26] = cy;
    v[27] = cz;
    return k;
  };
  const moveTo = (x: number, y: number, z: number): void => {
    v[20] = 0;
    v[3] = x;
    v[4] = y;
    v[5] = z;
  };
  const pull = (targetDeg = cfg.fullReflectionDeg): number => {
    const p = ret.suggested_grasp_point;
    const k = close(p[0], p[1], p[2]);
    if (!k) return 0;
    v[20] = 1;
    v[21] = (targetDeg * Math.PI) / 180;
    v[22] = 0;
    return k;
  };
  /** Scripted pull: advance the hinge angle at the speed cap; desired tip = grab rotated about the hinge axis. */
  const script = (dt: number): void => {
    const rx = (v[9] ?? 0) - (h[0] ?? 0),
      ry = (v[10] ?? 0) - (h[1] ?? 0),
      rz = (v[11] ?? 0) - (h[2] ?? 0);
    const kx = ax[0] ?? 0,
      ky = ax[1] ?? 0,
      kz = ax[2] ?? 0;
    const d = kx * rx + ky * ry + kz * rz;
    const rPerp = Math.hypot(rx - d * kx, ry - d * ky, rz - d * kz) || 1;
    const th = Math.min(v[21] ?? 0, (v[22] ?? 0) + (cfg.graspMaxSpeed * dt) / rPerp);
    v[22] = th;
    const c = Math.cos(th),
      s = Math.sin(th);
    // Rodrigues about the hinge axis through H, minus the tip→jaw offset
    v[3] = (h[0] ?? 0) + rx * c + (ky * rz - kz * ry) * s + kx * d * (1 - c) - (v[6] ?? 0);
    v[4] = (h[1] ?? 0) + ry * c + (kz * rx - kx * rz) * s + ky * d * (1 - c) - (v[7] ?? 0);
    v[5] = (h[2] ?? 0) + rz * c + (kx * ry - ky * rx) * s + kz * d * (1 - c) - (v[8] ?? 0);
  };
  /** T1133: release ease (compliance geometric, force cap linear, held → free) and the damping window. */
  const releaseTick = (dt: number): void => {
    const m = v[34] ?? 0;
    if (m) {
      const left = (v[32] ?? 0) - dt;
      v[32] = left;
      if (left <= 0) drop();
      else {
        const s = 1 - left / cfg.graspReleaseEaseS;
        const a = cfg.compliance * (cfg.graspReleaseFreeCompliance / cfg.compliance) ** s;
        const f = ((1 - s) * cfg.graspMaxForceN) / m;
        for (let k = 0; k < m; k++) {
          world.tAlpha[firstSlot + k] = a;
          world.tMaxF[firstSlot + k] = f;
        }
      }
    }
    if (v[33]) {
      v[33] = (v[33] ?? 0) - dt;
      if ((v[33] ?? 0) <= 0) endDamp();
    }
  };
  const pre = (dt: number): void => {
    releaseTick(dt);
    const n = v[15] ?? 0;
    world.setSubstepMul(n ? cfg.graspSubstepMul : 1);
    if (!n) return;
    if (v[20]) script(dt);
    let sx = (v[3] ?? 0) + (v[6] ?? 0) - (v[0] ?? 0);
    let sy = (v[4] ?? 0) + (v[7] ?? 0) - (v[1] ?? 0);
    let sz = (v[5] ?? 0) + (v[8] ?? 0) - (v[2] ?? 0);
    const len = Math.hypot(sx, sy, sz);
    const cap = cfg.graspMaxSpeed * dt;
    if (len > cap) {
      const f = cap / len;
      sx *= f;
      sy *= f;
      sz *= f;
    }
    let jx = (v[0] ?? 0) + sx,
      jy = (v[1] ?? 0) + sy,
      jz = (v[2] ?? 0) + sz;
    if (v[16]) {
      // stopped: the jaw stays within the pull length reached at the stop (grab → stop point); easing back is free
      const R = Math.hypot(
        (v[12] ?? 0) - (v[9] ?? 0),
        (v[13] ?? 0) - (v[10] ?? 0),
        (v[14] ?? 0) - (v[11] ?? 0),
      );
      const dx = jx - (v[9] ?? 0),
        dy = jy - (v[10] ?? 0),
        dz = jz - (v[11] ?? 0);
      const d = Math.hypot(dx, dy, dz);
      if (d > R) {
        const f = R / d;
        jx = (v[9] ?? 0) + dx * f;
        jy = (v[10] ?? 0) + dy * f;
        jz = (v[11] ?? 0) + dz * f;
      }
    }
    // T1125: reflection limit = the jaw's sweep about H. The cone {sweep ≤ limit} is convex and the last jaw point is
    // inside it, so the step is cut where it meets the cone (bisection): no sliding round the cone once at the limit.
    let ang = swept(jx, jy, jz);
    v[18] = 0;
    if (ang > maxRad) {
      const bx = v[0] ?? 0,
        by = v[1] ?? 0,
        bz = v[2] ?? 0;
      let lo = 0,
        hi = 1;
      for (let it = 0; it < cfg.limitBisect; it++) {
        const t = 0.5 * (lo + hi);
        if (swept(bx + (jx - bx) * t, by + (jy - by) * t, bz + (jz - bz) * t) > maxRad) hi = t;
        else lo = t;
      }
      jx = bx + (jx - bx) * lo;
      jy = by + (jy - by) * lo;
      jz = bz + (jz - bz) * lo;
      ang = maxRad;
      v[18] = 1;
      if (v[20]) v[21] = v[22] ?? 0; // scripted pull: hold the hinge angle reached
    }
    v[28] = (ang * 180) / Math.PI;
    v[29] = jx;
    v[30] = jy;
    v[31] = jz;
  };
  /** T1133, each substep: the jaw walks toward this frame's goal at graspMaxSpeed; a step away from the grab point
   *  is not taken while the lobe surface p99 (last solved state) is over the limit: the jaw holds in that substep. */
  const walk: ConstraintBlock = {
    beginSubstep(): void {
      const n = v[15] ?? 0;
      if (!n) return;
      let jx = v[0] ?? 0,
        jy = v[1] ?? 0,
        jz = v[2] ?? 0;
      const dx = (v[29] ?? 0) - jx,
        dy = (v[30] ?? 0) - jy,
        dz = (v[31] ?? 0) - jz;
      const len = Math.hypot(dx, dy, dz);
      if (len > 1e-12) {
        const f = Math.min(1, (cfg.graspMaxSpeed * world.h) / len);
        const nx = jx + dx * f,
          ny = jy + dy * f,
          nz = jz + dz * f;
        const out =
          Math.hypot(nx - (v[9] ?? 0), ny - (v[10] ?? 0), nz - (v[11] ?? 0)) >
          Math.hypot(jx - (v[9] ?? 0), jy - (v[10] ?? 0), jz - (v[11] ?? 0));
        if (!out || skinP99(world.prev) <= cfg.lobeSkinStretchLimit) {
          jx = nx;
          jy = ny;
          jz = nz;
        } else {
          // tripped: the jaw target holds where the held tissue is (no pull left in the violating direction)
          jx = jy = jz = 0;
          const pr = world.prev;
          for (let k = 0; k < n; k++) {
            const o = (node[k] ?? 0) * 3;
            jx += (pr[o] ?? 0) - (off[k * 3] ?? 0);
            jy += (pr[o + 1] ?? 0) - (off[k * 3 + 1] ?? 0);
            jz += (pr[o + 2] ?? 0) - (off[k * 3 + 2] ?? 0);
          }
          jx /= n;
          jy /= n;
          jz /= n;
          v[35] = 1;
        }
        v[0] = jx;
        v[1] = jy;
        v[2] = jz;
      }
      for (let k = 0; k < n; k++)
        world.setTarget(
          firstSlot + k,
          jx + (off[k * 3] ?? 0),
          jy + (off[k * 3 + 1] ?? 0),
          jz + (off[k * 3 + 2] ?? 0),
        );
    },
    solve(): void {},
  };
  world.blocks.push(walk);
  /** Reflection fraction: the held tissue's grasp point (mean held position − mean offset) swept about H ÷ 90°. */
  const measure = (): number => {
    const n = v[15] ?? 0;
    if (!n) return 0;
    let x = 0,
      y = 0,
      z = 0;
    for (let k = 0; k < n; k++) {
      const o = (node[k] ?? 0) * 3;
      x += (pos[o] ?? 0) - (off[k * 3] ?? 0);
      y += (pos[o + 1] ?? 0) - (off[k * 3 + 1] ?? 0);
      z += (pos[o + 2] ?? 0) - (off[k * 3 + 2] ?? 0);
    }
    v[25] = x / n;
    v[26] = y / n;
    v[27] = z / n;
    return swept(x / n, y / n, z / n) / fullRad;
  };
  const post = (limitHit: boolean): void => {
    v[23] = (lobeRotation(pos, lobe.first, lobe.rest, lobe.count, h, q) * 180) / Math.PI; // debug readout
    v[17] = measure();
    if (!v[15]) return;
    v[19] = skinP99(pos);
    v[24] = (v[19] ?? 0) > cfg.lobeSkinStretchLimit ? 1 : 0;
    const over = limitHit || v[24] === 1 || v[35] === 1;
    v[35] = 0;
    if (over && !v[16]) {
      // stop where the tissue is (the jaw leads it; stopping the jaw alone lets the lobe keep stretching)
      v[12] = v[25] ?? 0;
      v[13] = v[26] ?? 0;
      v[14] = v[27] ?? 0;
      v[16] = 1;
    } else if (over) {
      // still over a stretch limit (the lobe lags its jaw): back the stop point toward the grab point
      for (let c = 0; c < 3; c++)
        v[12 + c] = (v[12 + c] ?? 0) - cfg.stretchBackoff * ((v[12 + c] ?? 0) - (v[9 + c] ?? 0));
    } else if (v[16]) {
      // release only once the tip itself has eased back inside the stop (no lunge forward when a limit clears)
      const dx = (v[3] ?? 0) + (v[6] ?? 0) - (v[9] ?? 0),
        dy = (v[4] ?? 0) + (v[7] ?? 0) - (v[10] ?? 0),
        dz = (v[5] ?? 0) + (v[8] ?? 0) - (v[11] ?? 0);
      const R = Math.hypot(
        (v[12] ?? 0) - (v[9] ?? 0),
        (v[13] ?? 0) - (v[10] ?? 0),
        (v[14] ?? 0) - (v[11] ?? 0),
      );
      if (Math.hypot(dx, dy, dz) <= R) v[16] = 0;
    }
  };
  return {
    close,
    moveTo,
    open,
    pull,
    pre,
    post,
    measure,
    firstSlot,
    jaw: v.subarray(0, 3),
    grip: v.subarray(25, 28),
    skinReason,
    get held() {
      return v[15] ?? 0;
    },
    get fraction() {
      return v[17] ?? 0;
    },
    get clamped() {
      return v[15] !== 0 && (v[16] === 1 || v[18] === 1);
    },
    get skinOver() {
      return v[15] !== 0 && v[24] === 1;
    },
    get skinStretch() {
      return v[19] ?? 0;
    },
    get bodyTurnDeg() {
      return v[23] ?? 0;
    },
    get jawDeg() {
      return v[28] ?? 0;
    },
  };
}
