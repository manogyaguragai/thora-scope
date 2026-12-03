// Slice 1 pulsation (T1104, prompt §4 step 5): ventricular, venous and breath waveform tables sampled from the app's
// heartPhase / breathPhase (no second clock), × the baked per-vertex weights `_pulse_vent / _venous / _breath`.
// Displacement d = vent·w_vent·(−normalize(p − V)) + venous·w_venous·n + breath·w_breath·(+Y).
// Static meshes (config pulse.gpuMeshes): in the vertex shader of a slice-only program variant (own cache key,
// compiled in the loading stages; uniforms only afterwards). Simulated parts: the same d on their kinematic targets
// (lobe hilum springs, kinematic rod points, pleura code-1 pins), weights from the nearest render vertex at load.
// Per frame: PulseDriver.update + SimPulseFeed.apply, allocation-free; writes only when a value changed.
import { Vector3 } from 'three';
import type { Material, Mesh, Object3D, WebGLProgramParametersWithUniforms } from 'three';
import { slice1Config } from './slice1.config';
import type { Slice1Mesh } from './slice1.config';
import { ROD_MESHES, type SoftCore } from './soft';

type PulseCfg = (typeof slice1Config)['pulse'];

export interface PulseLuts {
  vent: Float32Array;
  venous: Float32Array;
  breath: Float32Array;
}

const wrapD = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 1;
  return d > 0.5 ? 1 - d : d;
};

/** Load time: the three tables (lutSize samples over one cycle, phase = i / lutSize). */
export function buildLuts(cfg: PulseCfg = slice1Config.pulse): PulseLuts {
  const N = cfg.lutSize;
  const vent = new Float32Array(N);
  const venous = new Float32Array(N);
  const breath = new Float32Array(N);
  const { systoleEnd: s, relaxEnd: r } = cfg.vent;
  const V = cfg.venous;
  const f = cfg.breath.inspFraction;
  let vmax = 0;
  for (let i = 0; i < N; i++) {
    const p = i / N;
    vent[i] =
      p < s
        ? 0.5 - 0.5 * Math.cos((Math.PI * p) / s)
        : p < r
          ? 0.5 + 0.5 * Math.cos((Math.PI * (p - s)) / (r - s))
          : 0;
    const a = wrapD(p, V.aPhase) / V.aWidth;
    const v = wrapD(p, V.vPhase) / V.vWidth;
    const y = V.aAmp * Math.exp(-0.5 * a * a) + V.vAmp * Math.exp(-0.5 * v * v);
    venous[i] = y;
    vmax = Math.max(vmax, y);
    breath[i] = p < f ? -Math.cos((Math.PI * p) / f) : Math.cos((Math.PI * (p - f)) / (1 - f));
  }
  for (let i = 0; i < N; i++) venous[i] = (venous[i] ?? 0) / (vmax || 1);
  return { vent, venous, breath };
}

/** Linear interpolation in a periodic table at phase ∈ [0, 1) (wraps). */
export function sampleLut(lut: Float32Array, phase: number): number {
  const N = lut.length;
  const x = (phase - Math.floor(phase)) * N;
  const i = Math.floor(x);
  const t = x - i;
  const a = lut[i % N] ?? 0;
  return a + ((lut[(i + 1) % N] ?? 0) - a) * t;
}

export interface PhysioPhases {
  heartPhase: number;
  breathPhase: number;
  heartbeatOn: boolean;
  breathingOn: boolean;
}

/** Per frame: wave = [vent 0…1, venous 0…1, breath −1…1] (0 when the source is off); metres = [vent, venous incl.
 *  inspiratory SVC narrowing, breath] amplitudes. update() returns true when any metre value changed. */
export class PulseDriver {
  readonly wave = new Float64Array(3);
  readonly metres = new Float64Array(3);
  constructor(
    readonly luts: PulseLuts = buildLuts(),
    private readonly cfg: PulseCfg = slice1Config.pulse,
  ) {}

  /** gain 0 … 1 scales the metre values (pulseGain: fade-in after the sheet is re-based). */
  update(s: PhysioPhases, gain = 1): boolean {
    const w = this.wave;
    const m = this.metres;
    const c = this.cfg;
    w[0] = s.heartbeatOn ? sampleLut(this.luts.vent, s.heartPhase) : 0;
    w[1] = s.heartbeatOn ? sampleLut(this.luts.venous, s.heartPhase) : 0;
    w[2] = s.breathingOn ? sampleLut(this.luts.breath, s.breathPhase) : 0;
    const insp = s.breathingOn ? 0.5 * (w[2] + 1) : 0; // 0 end-expiration … 1 end-inspiration
    const a = gain * w[0] * c.ventAmpM;
    const b = gain * (w[1] * c.venousAmpM - insp * c.svcInspNarrowM);
    const d = gain * w[2] * c.breathAmpM;
    if (a === m[0] && b === m[1] && d === m[2]) return false;
    m[0] = a;
    m[1] = b;
    m[2] = d;
    return true;
  }
}

/** A render mesh's rest positions, normals and baked weights (flat arrays). */
export interface PulseSource {
  pos: ArrayLike<number>;
  nrm: ArrayLike<number>;
  vent: ArrayLike<number>;
  venous: ArrayLike<number>;
  breath: ArrayLike<number>;
}

/** Load time: nearest vertex of `pos` to a point (uniform grid, rings grown until the answer is certain). */
export function nearestVertexIndex(
  pos: ArrayLike<number>,
  cell: number,
): (x: number, y: number, z: number) => number {
  const n = Math.floor(pos.length / 3);
  const K = 4096;
  const key = (i: number, j: number, k: number): number =>
    (i + K / 2) * K * K + (j + K / 2) * K + (k + K / 2);
  const grid = new Map<number, number[]>();
  const c = (v: number): number => Math.floor(v / cell);
  for (let v = 0; v < n; v++) {
    const kk = key(c(pos[v * 3] ?? 0), c(pos[v * 3 + 1] ?? 0), c(pos[v * 3 + 2] ?? 0));
    const list = grid.get(kk);
    if (list) list.push(v);
    else grid.set(kk, [v]);
  }
  return (x, y, z) => {
    const [i0, j0, k0] = [c(x), c(y), c(z)];
    let best = -1;
    let bd = Infinity;
    for (let r = 0; r < K / 2; r++) {
      for (let i = i0 - r; i <= i0 + r; i++)
        for (let j = j0 - r; j <= j0 + r; j++)
          for (let k = k0 - r; k <= k0 + r; k++) {
            if (Math.max(Math.abs(i - i0), Math.abs(j - j0), Math.abs(k - k0)) !== r) continue; // shell only
            for (const v of grid.get(key(i, j, k)) ?? []) {
              const d =
                ((pos[v * 3] ?? 0) - x) ** 2 +
                ((pos[v * 3 + 1] ?? 0) - y) ** 2 +
                ((pos[v * 3 + 2] ?? 0) - z) ** 2;
              if (d < bd) [bd, best] = [d, v];
            }
          }
      if (best >= 0 && Math.sqrt(bd) <= r * cell) break; // every unvisited vertex is farther than r cells
      if (n === 0) break;
    }
    return best;
  };
}

/** Load time: displacement basis at a point from render vertex `v` of `src` — vent vector xyz (towards `centre`),
 *  venous vector xyz (vertex normal), breath weight (applied along +y) — written to out[o … o + 6]. */
export function pulseBasisAt(
  out: Float64Array,
  o: number,
  src: PulseSource,
  vertex: number,
  centre: readonly number[],
  x: number,
  y: number,
  z: number,
): void {
  const v = Math.max(0, vertex);
  const wv = src.vent[v] ?? 0;
  const wn = src.venous[v] ?? 0;
  const dx = x - (centre[0] ?? 0);
  const dy = y - (centre[1] ?? 0);
  const dz = z - (centre[2] ?? 0);
  const dl = Math.hypot(dx, dy, dz) || 1;
  const nx = src.nrm[v * 3] ?? 0;
  const ny = src.nrm[v * 3 + 1] ?? 0;
  const nz = src.nrm[v * 3 + 2] ?? 0;
  const nl = Math.hypot(nx, ny, nz) || 1;
  out.set([(-wv * dx) / dl, (-wv * dy) / dl, (-wv * dz) / dl], o);
  out.set([(wn * nx) / nl, (wn * ny) / nl, (wn * nz) / nl, src.breath[v] ?? 0], o + 3);
}

const ROW = 10; // base xyz, vent vector xyz, venous vector xyz, breath weight
const TARGET = 0; // row drives a world target slot
const PARTICLE = 1; // row writes a kinematic particle (inverse mass 0)
const SHIFT = 2; // row writes a lobe surface node's contact-plane shift (T1110; T1122: own rows, no support springs)
const TIE = 3; // row writes a fusion-tie anchor (upper lobe's pulse at the anchor, T1122)

/** Pulse gain 0 … 1, faded in over rampS of sim time from the start (v1 cloth on: from the pleura re-base, so the
 *  sheet's rest lengths hold the un-pulsed shape). */
export function pulseGain(core: SoftCore, cfg: PulseCfg = slice1Config.pulse): number {
  if (core.pleura && !core.pleura.rebased[0]) return 0;
  const t = (core.timing[4] ?? 0) - (core.pleura ? slice1Config.sim.pleura.rebaseAfterS : 0);
  return t <= 0 ? 0 : t >= cfg.rampS ? 1 : t / cfg.rampS;
}

/**
 * Kinematic targets of the simulated parts and their per-node displacement basis (built once at load): lobe hilum
 * springs, lobe surface contact-plane shifts, fusion-tie anchors (bo_lobe_RUL weights), rod tethers and kinematic rod points (spv + fixed roots); with the v1 cloth on (T1121: off),
 * pleura pins on the mediastinum / SVC (code 1) and on the upper / lower lobe (codes 3, 4: those meshes pulse on the
 * GPU), and the free sheet nodes' backing tethers (the tissue under the film moves with the mediastinum; their bases
 * are read once the sheet is re-based).
 */
export class SimPulseFeed {
  readonly hilumSlots: Int32Array;
  /** Rod tethers (dynamic points outside the lobe): their anchors move with the tissue. */
  readonly supportSlots: Int32Array;
  /** Lobe surface particles whose contact planes shift with the pulsed colliders. */
  readonly shiftParticles: Int32Array;
  readonly rodParticles: Int32Array;
  readonly pleuraNodes: Int32Array;
  readonly tetherSlots: Int32Array;
  private readonly kind: Uint8Array;
  private readonly index: Int32Array;
  private readonly rows: Float64Array;
  /** [0] = 1 once the tether bases have been read (after rebasePleura). */
  private readonly armed = new Uint8Array(1);
  private readonly tetherRow0: number;
  /** Per sheet node: vent xyz, venous xyz, breath (T1110 pulse-free stretch). */
  private readonly sheet: Float64Array;
  private readonly shiftPlanes: boolean;

  constructor(
    private readonly core: SoftCore,
    source: (mesh: Slice1Mesh) => PulseSource,
    cfg: PulseCfg = slice1Config.pulse,
    centre: readonly number[] = slice1Config.points.ventricle,
  ) {
    const { world, lobe, rods, pleura } = core;
    const sheetCount = pleura?.count ?? 0;
    const hilum = Array.from(lobe.hilumSlots);
    // Rod tethers (built between the lobe's hilum block and the pleura / debug-pull blocks).
    const support: number[] = [];
    const supportMesh: Slice1Mesh[] = [];
    const rodOf = new Map<number, Slice1Mesh>();
    rods.names.forEach((name, r) => {
      const mesh = ROD_MESHES.find((m) => m.rods.includes(name))?.mesh ?? 'bo_veins_right';
      for (let i = 0; i < (rods.count[r] ?? 0); i++) rodOf.set(rods.pidx[(rods.off[r] ?? 0) + i] ?? 0, mesh);
    });
    for (let s = lobe.targetsEnd; s < (pleura?.tetherFirst ?? core.debugSlot); s++) {
      const p = world.tP[s] ?? 0;
      const rodMesh = rodOf.get(p);
      if (!rodMesh) continue;
      support.push(s);
      supportMesh.push(rodMesh);
    }
    const shift = cfg.shiftContactPlanes ? Array.from(lobe.surface) : [];
    const ties = lobe.ties;
    // Kinematic rod particles (inverse mass 0: spv throughout + the fixed roots), unique, with their render mesh.
    const rodP: number[] = [];
    const rodMesh: Slice1Mesh[] = [];
    rods.names.forEach((name, r) => {
      const mesh = ROD_MESHES.find((m) => m.rods.includes(name))?.mesh ?? 'bo_veins_right';
      for (let i = 0; i < (rods.count[r] ?? 0); i++) {
        const p = rods.pidx[(rods.off[r] ?? 0) + i] ?? 0;
        if ((world.invMass[p] ?? 0) !== 0 || rodP.includes(p)) continue;
        rodP.push(p);
        rodMesh.push(mesh);
      }
    });
    const pins: number[] = [];
    const tethers: number[] = [];
    if (pleura) {
      for (let i = 0; i < pleura.count; i++)
        if (cfg.pleuraPinCodes.includes(pleura.attach[i] ?? 0)) pins.push(i);
      for (let s = pleura.tetherFirst; s < pleura.tetherFirst + pleura.tetherCount; s++) tethers.push(s);
    }
    this.hilumSlots = Int32Array.from(hilum);
    this.supportSlots = Int32Array.from(support);
    this.shiftParticles = Int32Array.from(shift, (i) => lobe.first + i);
    this.rodParticles = Int32Array.from(rodP);
    this.pleuraNodes = Int32Array.from(pins);
    this.tetherSlots = Int32Array.from(tethers);
    const total =
      hilum.length + support.length + shift.length + ties.count + rodP.length + pins.length + tethers.length;
    this.tetherRow0 = total - tethers.length;
    const kind = (this.kind = new Uint8Array(total));
    const index = (this.index = new Int32Array(total));
    const rows = (this.rows = new Float64Array(total * ROW));

    const cache = new Map<
      Slice1Mesh,
      { src: PulseSource; find: (x: number, y: number, z: number) => number }
    >();
    let row = 0;
    /** Displacement basis at a point from `mesh`'s nearest render vertex: vent vector, venous vector, breath. */
    const basis = (out: Float64Array, o: number, mesh: Slice1Mesh, x: number, y: number, z: number): void => {
      let e = cache.get(mesh);
      if (!e) {
        const src = source(mesh);
        cache.set(mesh, (e = { src, find: nearestVertexIndex(src.pos, cfg.nearestCell) }));
      }
      pulseBasisAt(out, o, e.src, e.find(x, y, z), centre, x, y, z);
    };
    const fill = (k: number, idx: number, mesh: Slice1Mesh, x: number, y: number, z: number): void => {
      const o = row * ROW;
      rows.set([x, y, z], o);
      basis(rows, o + 3, mesh, x, y, z);
      kind[row] = k;
      index[row++] = idx;
    };
    const P = world.pos;
    for (const s of hilum) {
      const o = ((world.tP[s] ?? 0) - lobe.first) * 3;
      fill(TARGET, s, 'bo_lobe_RML', lobe.rest[o] ?? 0, lobe.rest[o + 1] ?? 0, lobe.rest[o + 2] ?? 0);
    }
    support.forEach((s, i) => {
      const o = s * 3;
      fill(
        TARGET,
        s,
        supportMesh[i] ?? 'bo_lobe_RML',
        world.tX[o] ?? 0,
        world.tX[o + 1] ?? 0,
        world.tX[o + 2] ?? 0,
      );
    });
    // lobe surface nodes: their contact planes move with the pulsed static meshes they rest on (T1110)
    for (const i of shift)
      fill(
        SHIFT,
        lobe.first + i,
        'bo_lobe_RML',
        lobe.rest[i * 3] ?? 0,
        lobe.rest[i * 3 + 1] ?? 0,
        lobe.rest[i * 3 + 2] ?? 0,
      );
    const ar = ties.anchorRest;
    for (let t = 0; t < ties.count; t++)
      fill(TIE, t, 'bo_lobe_RUL', ar[t * 3] ?? 0, ar[t * 3 + 1] ?? 0, ar[t * 3 + 2] ?? 0);
    rodP.forEach((p, i) =>
      fill(PARTICLE, p, rodMesh[i] ?? 'bo_veins_right', P[p * 3] ?? 0, P[p * 3 + 1] ?? 0, P[p * 3 + 2] ?? 0),
    );
    if (pleura)
      for (const i of pins) {
        const o = i * 3;
        fill(
          PARTICLE,
          pleura.first + i,
          cfg.pleuraBasisMesh[pleura.attach[i] ?? 0] ?? 'bo_pleura',
          pleura.rest[o] ?? 0,
          pleura.rest[o + 1] ?? 0,
          pleura.rest[o + 2] ?? 0,
        );
      }
    for (const s of tethers) {
      const p = (world.tP[s] ?? 0) * 3;
      fill(TARGET, s, 'bo_pleura', P[p] ?? 0, P[p + 1] ?? 0, P[p + 2] ?? 0); // base re-read when armed
    }
    // T1110: every sheet node's own basis (bo_pleura weights) → pleura.pulseOff, the offset the stretch limit
    // subtracts (pins: exactly what they are moved by; free / followers: the tissue they sit in).
    this.shiftPlanes = cfg.shiftContactPlanes;
    const sheet = (this.sheet = new Float64Array(sheetCount * 7));
    if (!pleura) return; // T1121: no v1 sheet → no pins, tethers or sheet bases
    for (let i = 0; i < sheetCount; i++)
      basis(
        sheet,
        i * 7,
        cfg.pleuraBasisMesh[pleura.attach[i] ?? 0] ?? 'bo_pleura',
        pleura.rest[i * 3] ?? 0,
        pleura.rest[i * 3 + 1] ?? 0,
        pleura.rest[i * 3 + 2] ?? 0,
      );
    // Free nodes (code 0): the membrane-harmonic blend of their attached neighbours' bases (Jacobi over the sheet
    // edges, attached nodes fixed), mixed with their own baked weights by freeBasisOwn. Their backing tethers move by
    // the same basis, so a free span moves with both of its ends and the pulse alone does not stretch it.
    const nbr: number[][] = Array.from({ length: pleura.count }, () => []);
    for (let e = 0; e < pleura.edgeA.length; e++) {
      const a = (pleura.edgeA[e] ?? 0) - pleura.first;
      const b = (pleura.edgeB[e] ?? 0) - pleura.first;
      const k = 1 / Math.max(1e-12, (pleura.edgeRest[e] ?? 1) ** 2); // edge spring ∝ 1 / L²
      nbr[a]?.push(b, k);
      nbr[b]?.push(a, k);
    }
    const own = sheet.slice();
    const tmp = sheet.slice();
    for (let it = 0; it < cfg.freeBasisIters; it++) {
      for (let i = 0; i < pleura.count; i++) {
        const nb = nbr[i] ?? [];
        if (pleura.attach[i] !== 0 || nb.length === 0) continue;
        for (let k = 0; k < 7; k++) {
          let sum = 0;
          let wsum = 0;
          for (let n = 0; n < nb.length; n += 2) {
            sum += (nb[n + 1] ?? 0) * (sheet[(nb[n] ?? 0) * 7 + k] ?? 0);
            wsum += nb[n + 1] ?? 0;
          }
          tmp[i * 7 + k] = sum / wsum;
        }
      }
      sheet.set(tmp);
    }
    for (let i = 0; i < pleura.count; i++) {
      if (pleura.attach[i] !== 0) continue;
      for (let k = 0; k < 7; k++)
        sheet[i * 7 + k] =
          cfg.freeBasisOwn * (own[i * 7 + k] ?? 0) + (1 - cfg.freeBasisOwn) * (sheet[i * 7 + k] ?? 0);
    }
    for (let r = this.tetherRow0; r < total; r++) {
      const i = (world.tP[index[r] ?? 0] ?? 0) - pleura.first;
      rows.set(sheet.subarray(i * 7, i * 7 + 7), r * ROW + 3);
    }
  }

  /** Per frame (only when the driver changed): base + d on every kinematic target. Allocation-free. */
  apply(m: Float64Array): void {
    const R = this.rows;
    const w = this.core.world;
    let n = this.kind.length;
    if (!this.armed[0]) {
      if (this.core.pleura?.rebased[0]) {
        for (let i = this.tetherRow0; i < n; i++) {
          const s = (this.index[i] ?? 0) * 3;
          R[i * ROW] = w.tX[s] ?? 0;
          R[i * ROW + 1] = w.tX[s + 1] ?? 0;
          R[i * ROW + 2] = w.tX[s + 2] ?? 0;
        }
        this.armed[0] = 1;
      } else n = this.tetherRow0; // tethers keep their targets until the sheet is re-based
    }
    const a = m[0] ?? 0;
    const b = m[1] ?? 0;
    const c = m[2] ?? 0;
    for (let i = 0; i < n; i++) {
      const o = i * ROW;
      const x = (R[o] ?? 0) + a * (R[o + 3] ?? 0) + b * (R[o + 6] ?? 0);
      const y = (R[o + 1] ?? 0) + a * (R[o + 4] ?? 0) + b * (R[o + 7] ?? 0) + c * (R[o + 9] ?? 0);
      const z = (R[o + 2] ?? 0) + a * (R[o + 5] ?? 0) + b * (R[o + 8] ?? 0);
      const k = this.index[i] ?? 0;
      const kind = this.kind[i];
      if (kind === TARGET) w.setTarget(k, x, y, z);
      else if (kind === SHIFT) {
        const q = k * 3;
        const sh = w.planeShift;
        sh[q] = x - (R[o] ?? 0);
        sh[q + 1] = y - (R[o + 1] ?? 0);
        sh[q + 2] = z - (R[o + 2] ?? 0);
      } else if (kind === TIE) {
        const an = this.core.lobe.ties.anchor;
        an[k * 3] = x;
        an[k * 3 + 1] = y;
        an[k * 3 + 2] = z;
      } else {
        w.pos[k * 3] = x;
        w.pos[k * 3 + 1] = y;
        w.pos[k * 3 + 2] = z;
      }
    }
    const S = this.sheet;
    const pl = this.core.pleura;
    if (!pl) return;
    const off = pl.pulseOff;
    for (let i = 0; i < pl.count; i++) {
      const o = i * 7;
      const q = i * 3;
      const x = a * (S[o] ?? 0) + b * (S[o + 3] ?? 0);
      const y = a * (S[o + 1] ?? 0) + b * (S[o + 4] ?? 0) + c * (S[o + 6] ?? 0);
      const z = a * (S[o + 2] ?? 0) + b * (S[o + 5] ?? 0);
      off[q] = x;
      off[q + 1] = y;
      off[q + 2] = z;
      if (this.shiftPlanes && pl.attach[i] === 0) {
        const p = (pl.first + i) * 3; // free node vs the pulsed mediastinum (T1110)
        w.planeShift[p] = x;
        w.planeShift[p + 1] = y;
        w.planeShift[p + 2] = z;
      }
    }
  }
}

/** Uniforms shared by every pulsed static-mesh program: V (world), vent / venous / breath amplitudes (m). */
export const pulseUniforms = {
  uS1Centre: { value: new Vector3() },
  uS1Vent: { value: 0 },
  uS1Venous: { value: 0 },
  uS1Breath: { value: 0 },
};

const [WV, WN, WB] = slice1Config.pulseAttributes;
const PULSE_PARS = /* glsl */ `
attribute float ${WV};
attribute float ${WN};
attribute float ${WB};
uniform vec3 uS1Centre;
uniform float uS1Vent;
uniform float uS1Venous;
uniform float uS1Breath;
void main() {`;
/** Anchor in the tissue vertex chunk (materials.ts GRASP_VERTEX): the pulse goes in before the heartbeat / grasp. */
const ANCHOR = 'if ( uPulse * uHeartbeat > 0.0 )';
const PULSE_VERTEX = /* glsl */ `{
		// T1104 slice-1 pulse (world metres → object units, rotation + uniform scale)
		vec3 s1W = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
		vec3 s1D = - normalize( s1W - uS1Centre ) * ( ${WV} * uS1Vent )
			+ normalize( mat3( modelMatrix ) * objectNormal ) * ( ${WN} * uS1Venous ) + vec3( 0.0, ${WB} * uS1Breath, 0.0 );
		transformed += transpose( mat3( modelMatrix ) ) * s1D / dot( modelMatrix[0].xyz, modelMatrix[0].xyz );
	}
	${ANCHOR}`;
const CACHE_KEY = 'tissue-v1-s1pulse';

/** Load time (before warm-up): give the static meshes' opaque + transparent variants the pulse chunk and their own
 *  program cache key. `proxies` = applyMaterials' transparent-variant proxies (same geometry as the mesh). */
export function patchPulseMaterials(meshes: ReadonlyMap<Slice1Mesh, Mesh>, proxies: Object3D): number {
  pulseUniforms.uS1Centre.value.set(...slice1Config.points.ventricle);
  const mats = new Set<Material>();
  for (const name of slice1Config.pulse.gpuMeshes) {
    const mesh = meshes.get(name);
    if (!mesh) continue;
    mats.add(mesh.material as Material);
    for (const p of proxies.children)
      if ((p as Mesh).geometry === mesh.geometry) mats.add((p as Mesh).material as Material);
  }
  for (const m of mats) {
    const base = m.onBeforeCompile.bind(m);
    m.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer) => {
      base(shader, renderer);
      if (!shader.vertexShader.includes(ANCHOR)) console.warn('[slice1] pulse: vertex anchor missing');
      Object.assign(shader.uniforms, pulseUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', PULSE_PARS)
        .replace(ANCHOR, PULSE_VERTEX);
    };
    m.customProgramCacheKey = () => CACHE_KEY;
  }
  return mats.size;
}

/** Runtime: driver + sim feed + the GPU uniforms. tick() per frame before the world steps. */
export interface Slice1Pulse {
  driver: PulseDriver;
  feed: SimPulseFeed;
  tick(s: PhysioPhases): void;
}

export function createPulse(core: SoftCore, source: (mesh: Slice1Mesh) => PulseSource): Slice1Pulse {
  const driver = new PulseDriver();
  const feed = new SimPulseFeed(core, source);
  const tick = (s: PhysioPhases): void => {
    if (!driver.update(s, pulseGain(core))) return;
    const m = driver.metres;
    pulseUniforms.uS1Vent.value = m[0] ?? 0;
    pulseUniforms.uS1Venous.value = m[1] ?? 0;
    pulseUniforms.uS1Breath.value = m[2] ?? 0;
    feed.apply(m);
  };
  return { driver, feed, tick };
}

/** Load time: a PulseSource from a bo_* mesh's geometry (rest pose: call before the first skin update). */
export function meshPulseSource(mesh: Mesh): PulseSource {
  const g = mesh.geometry;
  const arr = (n: string): Float32Array => {
    const a = g.getAttribute(n);
    if (!a) return new Float32Array(0);
    const out = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++)
      for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
    return out;
  };
  return { pos: arr('position'), nrm: arr('normal'), vent: arr(WV), venous: arr(WN), breath: arr(WB) };
}
