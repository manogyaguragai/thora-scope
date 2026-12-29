// Contact between instruments and tissue. The CPU keeps the tool tip on the surface; the vertex shader then presses
// the dimple (uCa/uCb/uCn) and flattens tissue between jaws (uTi/uTf/uQa/uQb/uQc). No allocation after creation.
import { Matrix4, Vector3 } from 'three';
import { bull } from './config';
import type { BullectomyGeo } from './geometry';
import { clamp } from './maths';
import type { Uniforms } from './scene';

const C = bull.contact;
const chest = bull.chest;
const MAX_SHORT = 32767;
const MAX_BYTE = 127;
const [OX, OY, OZ] = bull.origin;
const TOOL_LENGTH = 0.16;
const REST_NORMAL = new Vector3(-0.2, 0.1, 1).normalize();

/** The two poses on screen and the blend between them. */
export interface PoseMix {
  a: number;
  b: number;
  t: number;
}

/** Keep a point inside the chest outline (same curve as `contain` in the vertex shader). */
export function insideChest(p: Vector3): Vector3 {
  const t = clamp((p.x - chest.x0) / chest.length);
  const s = Math.sqrt(Math.max(1 - t ** chest.taper, chest.minScale));
  const cy = p.y - chest.y0 - chest.ySlope * t;
  const cz = p.z - chest.z0 + chest.zSlope * t;
  const r =
    (Math.abs(cy / (s * chest.halfY)) ** chest.power + Math.abs(cz / (s * chest.halfZ)) ** chest.power) **
    (1 / chest.power);
  if (r > chest.toolMargin) {
    const k = chest.toolMargin / r - 1;
    p.y += cy * k;
    p.z += cz * k;
  }
  return p;
}

export function createContact(geo: BullectomyGeo, uniforms: Uniforms, mix: PoseMix) {
  const surfaces = (['remnant', 'wedge', 'rml', 'rll'] as const).map((k) => geo.tissue[k]);
  const port = new Vector3(...bull.graspPort);
  const vv = new Vector3(...geo.key.vv);
  const normal = new Vector3();
  const step = new Vector3();
  const shaft = new Vector3();
  const probe = new Vector3();
  const axis = new Vector3();
  const ex = new Vector3();
  const ey = new Vector3();
  const ez = new Vector3();
  const along: [number, number] = [0, 0];

  /** Push p out along the local surface normal until it sinks in by at most `max`. */
  function rest(p: Vector3, max: number): Vector3 {
    const { a, b, t } = mix;
    const K = bull.scale / MAX_SHORT;
    const R = C.searchRadius;
    const R2 = R * R;
    const stride = 3 * C.vertexStride;
    for (let pass = 0; pass < 2; pass++) {
      let sumW = 0;
      let sumD = 0;
      let nx = 0;
      let ny = 0;
      let nz = 0;
      for (let k = 0; k < surfaces.length; k++) {
        const m = surfaces[k] as (typeof surfaces)[number];
        const last = m.pos.length - 1;
        const A = m.pos[Math.min(a, last)] as Int16Array;
        const B = m.pos[Math.min(b, last)] as Int16Array;
        const N = m.nor[Math.min(a, last)] as Int8Array;
        const H = m.nor[Math.min(b, last)] as Int8Array;
        for (let v = 0; v < A.length; v += stride) {
          const ax = A[v] as number;
          const x = (ax + ((B[v] as number) - ax) * t) * K + OX - p.x;
          if (x > R || x < -R) continue;
          const ay = A[v + 1] as number;
          const y = (ay + ((B[v + 1] as number) - ay) * t) * K + OY - p.y;
          if (y > R || y < -R) continue;
          const az = A[v + 2] as number;
          const z = (az + ((B[v + 2] as number) - az) * t) * K + OZ - p.z;
          const d = x * x + y * y + z * z;
          if (d > R2) continue;
          const w = Math.exp(-d / C.falloff);
          const na = N[v] as number;
          const nb = N[v + 1] as number;
          const nc = N[v + 2] as number;
          const i = na + ((H[v] as number) - na) * t;
          const j = nb + ((H[v + 1] as number) - nb) * t;
          const l = nc + ((H[v + 2] as number) - nc) * t;
          sumW += w;
          sumD += (w * (x * i + y * j + z * l)) / MAX_BYTE;
          nx += w * i;
          ny += w * j;
          nz += w * l;
        }
      }
      normal.set(nx, ny, nz);
      if (sumW < 1e-6) return p;
      const depth = sumD / sumW;
      if (depth <= max) return p;
      p.addScaledVector(normal.normalize(), depth - max);
    }
    return p;
  }

  return {
    /** Move p toward `to` in short steps, sliding over the lung; tip and shaft are both kept out of it. */
    glide(p: Vector3, to: Vector3, k: number): void {
      step.copy(to).sub(p).multiplyScalar(k);
      const length = step.length();
      const n = clamp(Math.ceil(length / C.stepLength), 1, C.maxSteps);
      if (length > C.maxTravel) step.multiplyScalar(C.maxTravel / length);
      step.multiplyScalar(1 / n);
      for (let i = 0; i < n; i++) {
        rest(p.add(step), C.dent);
        shaft.copy(p).sub(port).normalize();
        for (let s = 0; s < C.shaftSamples.length; s++) {
          probe.copy(p).addScaledVector(shaft, -(C.shaftSamples[s] as number));
          axis.copy(probe);
          rest(probe, C.dent * C.shaftDentFactor);
          p.add(probe.sub(axis));
        }
      }
      if (p.z < C.floorZ) p.z += (C.floorZ - p.z) / 2;
      insideChest(p);
      normal.set(0, 0, 0);
      rest(probe.copy(p), 1); // reads the normal under the tip without moving it
      const n0 = uniforms.uCn.value[0];
      if (normal.lengthSq() > 1e-8) n0.lerp(normal.normalize(), C.normalEase).normalize();
      else n0.lerp(REST_NORMAL, C.normalEase).normalize();
    },

    relaxNormal(): void {
      uniforms.uCn.value[0].lerp(REST_NORMAL, C.normalEase).normalize();
    },

    /** Tissue between the jaws of tool i is pressed into the gap given by two planes (offset, slope each). */
    jaws(
      i: 0 | 1,
      m: Matrix4,
      gap: { lo: number; loSlope: number; hi: number; hiSlope: number },
      tissue: { half: number; line: readonly [number, number]; weight: number },
      shape: { width: number; soft: number; hinge: number; tuck: number },
    ): void {
      uniforms.uTf.value[i].copy(m);
      uniforms.uTi.value[i].copy(m).invert();
      uniforms.uQa.value[i].set(gap.lo, gap.loSlope, gap.hi, gap.hiSlope);
      const w = tissue.weight < 0.002 ? 0 : tissue.weight;
      uniforms.uQb.value[i].set(tissue.half, tissue.line[0], tissue.line[1], w);
      uniforms.uQc.value[i].set(shape.width, shape.soft, shape.hinge, shape.tuck);
    },

    /** Dimple under tool i, from `back` metres behind the tip along the shaft. */
    press(i: 0 | 1, m: Matrix4, back: number, radius: number, width: number): void {
      const e = m.elements;
      axis.set(e[8] as number, e[9] as number, e[10] as number);
      probe.set(e[12] as number, e[13] as number, e[14] as number);
      const a = uniforms.uCa.value[i];
      const b = uniforms.uCb.value[i];
      a.set(probe.x + axis.x * back, probe.y + axis.y * back, probe.z + axis.z * back, radius);
      b.set(
        probe.x + axis.x * TOOL_LENGTH,
        probe.y + axis.y * TOOL_LENGTH,
        probe.z + axis.z * TOOL_LENGTH,
        width,
      );
    },

    /** Where the middle of the lifted lung runs, seen from the tool: offset and slope along the jaws.
     *  Returns a shared array: use it before the next call. */
    midline(m: Matrix4, p: Vector3): readonly [number, number] {
      m.extractBasis(ex, ey, ez);
      const d = ey.dot(vv);
      along[0] = -probe.setFromMatrixPosition(m).sub(p).dot(vv) / d;
      along[1] = -ez.dot(vv) / d;
      return along;
    },
  };
}
export type Contact = ReturnType<typeof createContact>;
