// Instruments (CONTEXT §6.4, §8 Instruments): every tool is built ONCE at load and only shown/hidden afterwards
// (§6.10). Grasper, peanut and stapler are the modelled rigs (instruments glb, T1007/T1008, T1010); the rest are
// procedural (T819: lathed ferrules, bevelled extruded jaws, tube-swept hooks, crumpled gauze, handles), merged at
// load into one geometry per tool part × material. Jaws animate by pivot rotation only. T841: fine right-angle clamp
// opening in its bend plane, clip applier with a loaded clip; articulation / clip via transforms only.
// T825: every opaque material binds the same three texture slots (instrumentTextures.ts, built
// at load) + one shared soil hook (uniforms only) → one opaque program + the translucent leader. No clipping planes.
// Local frame: tip at origin, +Z toward the tip.
import {
  Color,
  CurvePath,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  LineCurve3,
  Mesh,
  MeshStandardMaterial,
  QuadraticBezierCurve3,
  Quaternion,
  Shape,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three';
import type {
  BufferGeometry,
  Curve,
  Material,
  Object3D,
  Texture,
  WebGLProgramParametersWithUniforms,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  instrumentGeom as G,
  instrumentLook as L,
  instrumentModelled as MD,
  instrumentTex as T,
  instruments,
} from './instruments.config';
import { buildInstrumentTextures, wordmarkSpan } from './instrumentTextures';
import { getInstrumentEnv } from './lights';
import { buildModelledRigs } from './modelledInstruments';
import type { ModelledMatKind, ModelledRig } from './modelledInstruments';

/** Hotbar slot ids (src/sim/hotbar.ts) that carry an instrument; 'hands' has none. */
export const TOOL_IDS = [
  'grasper',
  'sponge',
  'peanut',
  'cautery',
  'clamp',
  'stapler',
  'clip',
  'sucker',
] as const;
export type ToolId = (typeof TOOL_IDS)[number];

export interface InstrumentSet {
  /** Add to the scene once and pass to registerWarmupObject(); all tools start hidden. */
  readonly root: Group;
  /** Tool roots: the controller writes position (= tip) + quaternion (+Z = shaft direction) here. */
  readonly tools: Readonly<Record<ToolId, Group>>;
  readonly active: ToolId | null;
  /** Show the tool for a hotbar slot id + sub-option; unknown ids (e.g. 'hands') or null hide all. */
  show(id: string | null, subOption?: number): void;
  /** Active tool's jaw opening, 0 = closed … 1 = fully open. */
  setJaw(open: number): void;
  /** Cautery glow, 0 … 1 (emissive uniform only). */
  setGlow(glow: number): void;
  /** T825: blood/tissue soil on the steel tips or soak of the gauze swabs, 0 … 1 (uniform only). */
  setSoil(kind: 'steel' | 'gauze', amount: number): void;
  /** T930: peanut blood stain 0 … max (uniform only; clamped). */
  setPeanutStain(stain: number): void;
  readonly peanutStain: number;
  /** T930: `dtMs` of dissection contact with the peanut: the stain rises at instruments.peanutStain.perS. */
  stainPeanut(dtMs: number): void;
  /** T930: the peanut went (back) in through a port: a fresh one if peanutStain.resetOnReinsert. */
  peanutInserted(): void;
  /** T841: stapler head articulation about the knuckle (rad, + swings the jaws toward +X). */
  setArticulation(rad: number): void;
  /** T970: stapler head 3-DOF (rad): tilt = bend about the knuckle Y (+ swings the jaws toward +X), angulate =
   *  bend about X, roll = jaws about the head's own long axis. Bend cone sqrt(tilt²+angulate²) ≤ maxArticulation
   *  (both scaled), |roll| ≤ maxHeadRoll. `setArticulation(a)` = `setHeadPose(a, 0, current roll)`. */
  setHeadPose(tilt: number, angulate: number, roll: number): void;
  /** T970: the clamped stapler head pose (live object, read-only). */
  readonly headPose: Readonly<HeadPose>;
  /** T1008: modelled stapler firing knob, 0 = start … 1 = end of travel (no-op on the procedural stapler). */
  setKnob(progress01: number): void;
  /** T841: the clip applier carries a clip (false once crimped on a vessel; reload = true). */
  setClipLoaded(on: boolean): void;
  /** T872: the load-built materials other procedural tools reuse (same programs, no new variants). */
  readonly materials: {
    readonly shaft: Material;
    readonly steel: Material;
    readonly silicone: MeshStandardMaterial;
  };
}

interface Jaw {
  pivot: Group;
  axis: 'x' | 'y';
  angle: number; // rotation at open = 1
}
interface Tool {
  group: Group;
  jaws: Jaw[];
  sub?: (i: number) => void;
  /** T1007: modelled tool (instruments glb): its hinges open by rig.setJaw; no sub-option parts (Q21). */
  rig?: ModelledRig;
  /** instrumentModelled.jawsLocked: the rig's jaws ignore setJaw. */
  locked?: boolean;
}
type Geo = BufferGeometry;
/** A material's fixed texture slots (a TexSet, or one with a glb map in place of its own). */
type MapSet = { readonly map: Texture; readonly roughnessMap: Texture; readonly normalMap: Texture };
type Pts = readonly (readonly [number, number])[];
/** Parts awaiting merge, per material (one mesh per material at flush). */
type Bag = Map<Material, Geo[]>;

const HALF_PI = Math.PI / 2;
const UV = T.uvPerMetre;
const TAU = 2 * Math.PI;
const seg = G.radialSegments;
const tV = new Vector3(); // load-time temps
const tC = new Vector3();
const tQ = new Quaternion();
const UP = new Vector3(0, 1, 0);

// ── Load-time geometry helpers ──
const scaleUv = (g: Geo, ku: number = UV, kv: number = ku): Geo => {
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * ku, uv.getY(i) * kv);
  return g;
};
/** Surface of revolution about +Z from [radius, z] pairs ordered by z (normals point outward). */
/** UVs in metres × UV: u round the circumference, v along the profile (texture streaks run along the part). */
const lathe = (pts: Pts, n: number = seg): Geo => {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1] ?? [0, 0], pts[i] ?? [0, 0]];
    len += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const g = new LatheGeometry(
    pts.map(([r, z]) => new Vector2(r, z)),
    n,
  );
  return scaleUv(g, TAU * Math.max(...pts.map(([r]) => r)) * UV, len * UV).rotateX(HALF_PI);
};
/** Cylinder along +Z, z ∈ [z0, z0 + len]. */
const cylZ = (r: number, len: number, z0: number, open = false): Geo =>
  scaleUv(new CylinderGeometry(r, r, len, seg, 1, open), TAU * r * UV, len * UV)
    .rotateX(HALF_PI)
    .translate(0, 0, z0 + len / 2);
/** Round rod from a to b. */
const rod = (a: Vector3, b: Vector3, r: number): Geo => {
  const len = tV.subVectors(b, a).length();
  tQ.setFromUnitVectors(UP, tV.normalize());
  tC.addVectors(a, b).multiplyScalar(0.5);
  return scaleUv(new CylinderGeometry(r, r, len, seg / 2), TAU * r * UV, len * UV)
    .applyQuaternion(tQ)
    .translate(tC.x, tC.y, tC.z);
};
const shape = (pts: Pts): Shape => new Shape(pts.map(([x, y]) => new Vector2(x, y)));
const roundRect = (w: number, h: number, r: number, cx = 0, cy = 0): Shape => {
  const [x0, x1, y0, y1] = [cx - w / 2, cx + w / 2, cy - h / 2, cy + h / 2];
  const s = new Shape().moveTo(x0 + r, y0);
  s.lineTo(x1 - r, y0)
    .quadraticCurveTo(x1, y0, x1, y0 + r)
    .lineTo(x1, y1 - r)
    .quadraticCurveTo(x1, y1, x1 - r, y1);
  s.lineTo(x0 + r, y1)
    .quadraticCurveTo(x0, y1, x0, y1 - r)
    .lineTo(x0, y0 + r)
    .quadraticCurveTo(x0, y0, x0 + r, y0);
  return s;
};
/** Bevelled extrusion of an XY outline along +Z, z ∈ [0, depth]; the side walls keep the authored outline. */
const extrudeZ = (s: Shape, depth: number, b: number = G.bevel, curveSegments = 6): Geo =>
  scaleUv(
    new ExtrudeGeometry(s, {
      depth: depth - 2 * b,
      bevelEnabled: true,
      bevelThickness: b,
      bevelSize: b,
      bevelOffset: -b,
      bevelSegments: 2,
      curveSegments,
    }).translate(0, 0, b),
  );
/** Bevelled plate: outline authored in (x, z), thickness `t` centred on y = 0. */
const plate = (s: Shape, t: number, curveSegments = 6): Geo =>
  extrudeZ(s, t, Math.min(G.bevel, t / 4), curveSegments)
    .translate(0, 0, -t / 2)
    .rotateX(HALF_PI);
/** Tube along a curve; `warp(t, offset)` may rescale each ring's radial offsets (taper, serrations). */
const tube = (
  c: Curve<Vector3>,
  n: number,
  r: number,
  radial: number = seg,
  warp?: (t: number, off: Vector3) => void,
  closed = false,
): Geo => {
  const g = new TubeGeometry(c, n, r, radial, closed);
  const pos = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  for (let i = 0; i <= n; i++) {
    c.getPointAt(i / n, tC);
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j;
      if (warp) {
        tV.fromBufferAttribute(pos, k).sub(tC);
        warp(i / n, tV);
        pos.setXYZ(k, tC.x + tV.x, tC.y + tV.y, tC.z + tV.z);
      }
      uv.setXY(k, uv.getY(k), uv.getX(k)); // streaks run along the tube
    }
  }
  if (warp) g.computeVertexNormals();
  return scaleUv(g, TAU * r * UV, UV * c.getLength());
};
const UV_A = new Vector3(1, -1, 0).normalize(); // gauze planar UV axes (⊥ the (1,1,1) diagonal: no seam)
const UV_B = new Vector3(1, 1, -2).normalize();
/** Folded gauze swab (unit size): welded sphere, position-hashed lumps + |sin| fold creases (seam-free normals),
 *  diagonal planar UVs in metres for a swab of radius `r`. */
const gauzeBall = (amp: number, folds: number, r: number): Geo => {
  const base = new SphereGeometry(1, G.gauze.segments, G.gauze.segments * 0.75);
  base.deleteAttribute('uv');
  base.deleteAttribute('normal');
  const g = mergeVertices(base);
  const pos = g.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    tV.fromBufferAttribute(pos, i);
    uv[2 * i] = tV.dot(UV_A) * r * UV;
    uv[2 * i + 1] = tV.dot(UV_B) * r * UV;
    const n =
      Math.sin(7 * tV.x + 1.3) * Math.sin(5 * tV.y + 0.7) * Math.sin(6 * tV.z + 2.1) +
      0.35 * Math.sin(19 * tV.x + 17 * tV.y - 15 * tV.z); // soft lumps + fine wrinkles
    const crease =
      Math.abs(Math.sin(4 * tV.x - 3 * tV.y + 0.4)) + Math.abs(Math.sin(3 * tV.z + 2 * tV.y + 1.9)) - 1.2;
    tV.multiplyScalar(1 + amp * n + folds * crease); // |sin| valleys = sharp fold lines
    pos.setXYZ(i, tV.x, tV.y, tV.z);
  }
  g.computeVertexNormals();
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  return g;
};
const merge = (list: Geo[]): Geo => {
  const flat = list.map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(flat);
  for (const g of new Set([...list, ...flat])) g.dispose();
  if (!merged) throw new Error('instruments: merge failed');
  merged.computeBoundingSphere();
  return merged;
};
const put = (bag: Bag, mat: Material, ...g: Geo[]): void => {
  const l = bag.get(mat);
  if (l) l.push(...g);
  else bag.set(mat, g);
};
const flush = (bag: Bag, parent: Object3D): void => {
  for (const [mat, list] of bag) parent.add(new Mesh(merge(list), mat));
  bag.clear();
};

// T825 soil: blood/tissue mixed in over the map's alpha mask as `soilAmount` rises; soiled texels turn wet dielectric.
// One hook source for every opaque material (customProgramCacheKey = its text) → same program, per-material uniforms.
const SE = L.soil.edge.toFixed(3);
const SOIL_DECL = `#include <common>
uniform float soilAmount;
uniform vec3 soilColor;
uniform float stainAmount;
uniform float markFade;
float soil = 0.0;
float stainK = 0.0;
float stainR = 1.0;`;
// T930 peanut stain (stainAmount 0 on every other material → no change): spreads over the same soak mask (A) as the
// soil; at full stain the mask still sets the tone (low A = clotted dark, high A = lighter wet blood); the weave gaps
// (low albedo R) pool deeper and darker so the fibres stay visible; matte-ish roughness instead of the soil's gloss.
// T930 wordmark sleeves (markFade 1): the painted text fades with |N·V| so no copy is cut off at the silhouette.
const PS = instruments.peanutStain;
const MARK = 'instrument:mark-';
const WM_ = instruments.wordmark;
const WF = WM_.facing;
const MARK_BAND = wordmarkSpan().band;
const vec3 = (hex: string): string => {
  const c = new Color(hex);
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
};
const f = (v: number): string => v.toFixed(4);
const SW = f(PS.spread);
const GAP = f(1 / (1 - T.gauze.gap)); // albedo R: threads 1 … gaps T.gauze.gap
const SOIL_MAP = `#include <map_fragment>
float soilMask = sampledDiffuseColor.a;
if (markFade > 0.0) {
  // wordmark: turn each copy 180° about its centre where handle → tip runs right → left on screen (reads upright)
  vec2 dx = dFdx(vMapUv);
  vec2 dy = dFdy(vMapUv);
  vec2 along = vec2(dx.y, dy.y); // screen direction in which v (handle → tip) grows
  float turn = step(dot(along, vec2(1.0, ${f(WM_.readBias)})), 0.0);
  float u = fract(vMapUv.x);
  float uc = (floor(u / ${f(MARK_BAND)}) + 0.5) * ${f(MARK_BAND)};
  vec2 tu = vec2(vMapUv.x - u + 2.0 * uc - u, 1.0 - vMapUv.y);
  soilMask = mix(soilMask, textureGrad(map, tu, -dx, -dy).a, turn);
}
soil = smoothstep(soilMask, soilMask + ${SE}, soilAmount * (1.0 + ${SE}));
soil *= mix(1.0, smoothstep(${f(WF[0])}, ${f(WF[1])}, abs(dot(normalize(vNormal), normalize(vViewPosition)))), markFade);
diffuseColor.rgb = mix(diffuseColor.rgb, soilColor, soil);
float stainCov = smoothstep(sampledDiffuseColor.a, sampledDiffuseColor.a + ${SW}, stainAmount * (1.0 + ${SW}));
float stainGap = clamp((1.0 - sampledDiffuseColor.r) * ${GAP}, 0.0, 1.0);
float stainClot = mix(${f(PS.clotLo)}, ${f(PS.clotHi)}, 1.0 - sampledDiffuseColor.a);
float stainDense = clamp(stainCov * (stainAmount * stainClot + ${f(PS.pool)} * stainGap), 0.0, 1.0);
vec3 stainCol = mix(${vec3(PS.light)}, ${vec3(PS.dark)}, stainDense) * (1.0 - ${f(PS.fibre)} * stainGap);
diffuseColor.rgb = mix(diffuseColor.rgb, stainCol, stainCov);
stainK = stainCov;
stainR = mix(${f(PS.roughWet)}, ${f(PS.roughClot)}, stainDense);`;
const SOIL_PBR = `#include <metalnessmap_fragment>
metalnessFactor *= 1.0 - soil;
roughnessFactor = mix(roughnessFactor, ${L.soil.roughness.toFixed(3)}, soil);
roughnessFactor = mix(roughnessFactor, stainR, stainK);`;
interface Soil {
  amount: { value: number };
  color: { value: Color };
  stain: { value: number };
  fade: { value: number };
}
const soilHook =
  (u: Soil) =>
  (p: WebGLProgramParametersWithUniforms): void => {
    p.uniforms.soilAmount = u.amount;
    p.uniforms.soilColor = u.color;
    p.uniforms.stainAmount = u.stain;
    p.uniforms.markFade = u.fade;
    p.fragmentShader = p.fragmentShader
      .replace('#include <common>', SOIL_DECL)
      .replace('#include <map_fragment>', SOIL_MAP)
      .replace('#include <metalnessmap_fragment>', SOIL_PBR);
  };

/** T970: stapler head pose (rad). */
export interface HeadPose {
  tilt: number;
  angulate: number;
  roll: number;
}

/** T970: clamp a head pose in place: bend cone ≤ maxArticulation (tilt + angulate scaled together), |roll| ≤
 *  maxHeadRoll. Returns `out`. Allocation-free. */
export function clampHeadPose(tilt: number, angulate: number, roll: number, out: HeadPose): HeadPose {
  const cone = Math.hypot(tilt, angulate);
  const k = cone > G.stapler.maxArticulation ? G.stapler.maxArticulation / cone : 1;
  out.tilt = tilt * k;
  out.angulate = angulate * k;
  out.roll = Math.max(-G.stapler.maxHeadRoll, Math.min(G.stapler.maxHeadRoll, roll));
  return out;
}

/** T970: stapler jaw direction (heel → tip) in the tool frame for an (already clamped) head pose. The bend is one
 *  rotation by the cone angle about the in-plane axis (angulate, tilt, 0)/cone, so yaw only gives (sin t, 0, cos t)
 *  and +angulate (about +X) moves the jaws toward −Y; roll spins the jaws about their own axis (no effect here). */
export function staplerJawDir(tilt: number, angulate: number, roll: number, out: Vector3): Vector3 {
  void roll;
  const cone = Math.hypot(tilt, angulate);
  if (cone < 1e-9) return out.set(0, 0, 1);
  const s = Math.sin(cone) / cone;
  return out.set(tilt * s, -angulate * s, Math.cos(cone));
}

const _hpPose: HeadPose = { tilt: 0, angulate: 0, roll: 0 };

/** `modelled` (T1007) = the parsed instruments glb scene (load stages): the tools in `instrumentModelled.use`
 *  (grasper, peanut, stapler) are its rigs, on this set's materials (same programs); the rest are procedural. */
export function buildInstruments(modelled: Object3D): InstrumentSet {
  const tex = buildInstrumentTextures();
  const envMap = getInstrumentEnv();
  const soils = new Map<string, Soil>();
  const std = (
    p: { color: string; roughness: number; metalness: number; envMapIntensity?: number },
    name: string,
    set: MapSet,
    soil: { color: string; amount: number } = { color: L.soil.steel.color, amount: 0 },
  ): MeshStandardMaterial => {
    const { color, roughness, metalness, envMapIntensity = 1 } = p;
    const m = new MeshStandardMaterial({
      name,
      color,
      roughness,
      metalness,
      envMapIntensity,
      envMap, // T821: neutral env (lights.ts), so envMapIntensity applies
      ...set, // T825: map + roughnessMap + normalMap on every opaque material (fixed from load)
    });
    const u: Soil = {
      amount: { value: soil.amount },
      color: { value: new Color(soil.color) },
      stain: { value: 0 },
      fade: { value: name.startsWith(MARK) ? 1 : 0 },
    };
    soils.set(name, u);
    m.onBeforeCompile = soilHook(u);
    return m;
  };
  const shaftMat = std(L.shaft, 'instrument:shaft', tex.shaft);
  const steel = std(L.steel, 'instrument:steel', tex.steel, L.soil.steel);
  // T961: darker stapler jaws / knuckle (own uniforms, same program as steel); the other tools keep their bright tips
  const stSteel = std(L.staplerSteel, 'instrument:stapler-steel', tex.steel, L.soil.steel);
  const white = std(L.white, 'instrument:white', tex.shaft); // same program as the others (uniforms only)
  const gauze = std(L.gauze, 'instrument:gauze', tex.gauze, L.soil.gauze);
  const peanutGauze = std(L.gauze, 'instrument:peanut', tex.gauze, L.soil.gauze); // T930: own stain uniform
  const cautery = std(
    { ...L.cauteryWire, color: L.cauteryTip },
    'instrument:cautery',
    tex.steel,
    L.soil.steel,
  );
  cautery.emissive.set(L.accent.glowColor);
  cautery.emissiveIntensity = 0;
  const silicone = new MeshStandardMaterial({
    name: 'instrument:silicone',
    color: L.silicone.color,
    roughness: L.silicone.roughness,
    metalness: L.silicone.metalness,
    opacity: L.silicone.opacity,
    transparent: true, // fixed at load, never toggled
    depthWrite: false,
  });
  const cartridgeColors = L.cartridge.map((c) => new Color(c));

  // T930 wordmark sleeves: the base look + its family's mark texture; the text (A = 0) is painted by the soil uniform
  // at MARK_ON (any amount in (0, 1 / (1 + edge)) covers A = 0 fully and leaves A = 1 untouched), 0 when disabled.
  const WM = instruments.wordmark;
  const MARK_ON = 0.5;
  const hsl = { h: 0, s: 0, l: 0 };
  /** Ink by shaft lightness (dark ink on steel / the white pencil), blended `opacity` over the shaft colour. */
  const markLook = (base: string): { color: string; amount: number } => {
    const light = new Color(base).getHSL(hsl).l > WM.lightShaft;
    const ink = new Color(light ? WM.colorOnLight : WM.color);
    return {
      color: `#${new Color(base).lerp(ink, light ? WM.opacityOnLight : WM.opacity).getHexString()}`,
      amount: WM.enabled ? MARK_ON : 0,
    };
  };
  const markMats = new Map<Material, MeshStandardMaterial>([
    [shaftMat, std(L.shaft, 'instrument:mark-shaft', tex.shaftMark, markLook(L.shaft.color))],
    [steel, std(L.steel, 'instrument:mark-steel', tex.steelMark, markLook(L.steel.color))],
    [white, std(L.white, 'instrument:mark-white', tex.shaftMark, markLook(L.white.color))],
  ]);
  const span = wordmarkSpan();
  /** Label sleeve just proud of a shaft of radius r whose handle end is at zP. Its UVs repeat the shaft's own (u in
   *  tiles round, the sleeve's texels copied from the rows it covers) → it is the shaft plus the text, no patch. */
  const mark = (bag: Bag, base: Material, r: number, zP: number, y: number): void => {
    const m = markMats.get(base);
    if (!m || (markTool && WM.textureOff.includes(markTool))) return;
    const g = new CylinderGeometry(r + G.bandLift, r + G.bandLift, span.length, seg, 1, true);
    scaleUv(g, TAU * r * UV, 1); // v 0 … 1 = the sleeve rows
    put(bag, m, g.rotateX(HALF_PI).translate(0, y, zP + span.start + span.length / 2));
  };

  // ── Handles (outside view), behind the shaft's proximal end at z = zP ──
  const H = G.handle;
  type HandleKind = 'ring' | 'scissor' | 'pencil';
  const handle = (bag: Bag, zP: number, y: number, kind: HandleKind): void => {
    const v = (x: number, yy: number, z: number): Vector3 => new Vector3(x, y + yy, zP + z);
    if (kind === 'scissor') {
      const S = H.scissor;
      put(bag, steel, cylZ(S.rod * 1.6, S.rod * 4, zP - S.rod * 4).translate(0, y, 0)); // box lock
      for (const s of [1, -1]) {
        const end = v(s * S.spread, 0, -S.length);
        put(bag, steel, rod(v(0, 0, -S.rod * 2), end, S.rod / 2));
        const ring = new TorusGeometry(S.ring, S.tube, seg / 2, seg * 1.5).rotateX(HALF_PI);
        put(bag, steel, ring.translate(end.x + s * S.ring * 0.8, end.y, end.z - S.ring * 0.6));
      }
      return;
    }
    if (kind === 'pencil') {
      const P = H.pencil;
      const r = P.radius;
      const lp: Pts = [
        [r * 0.3, zP - P.length],
        [r * 0.85, zP - P.length + 0.005],
        [r, zP - P.length * 0.6],
        [r * 1.08, zP - 0.03],
        [G.shaft.radius, zP],
      ];
      put(bag, shaftMat, lathe(lp).translate(0, y, 0));
      for (const b of P.buttons) {
        const g = new SphereGeometry(P.button, seg / 2, seg / 4).scale(1, 0.6, 1.8);
        put(bag, white, g.translate(0, y + r, zP - b));
      }
      return;
    }
    const K = H.knob;
    const B = H.body;
    const R = H.ring;
    const zK = zP - K.length;
    const kp: Pts = [
      [K.radius * 0.85, zK],
      [K.radius, zK + K.length * 0.2],
      [K.radius, zP - K.length * 0.3],
      [G.shaft.radius, zP],
    ];
    put(
      bag,
      shaftMat,
      lathe(kp, K.flutes).translate(0, y, 0),
      cylZ(B.radius, B.length, zK - B.length).translate(0, y, 0),
    );
    const zF = zK - B.length * 0.25;
    for (const [z0, dz] of [
      [zF, -R.rake],
      [zK - B.length * 0.9, -R.rake - R.spread],
    ] as const) {
      const a = v(0, 0, z0 - zP);
      const b = v(0, -R.drop, z0 - zP + dz);
      put(bag, shaftMat, rod(a, b, R.rod / 2));
      const ring = new TorusGeometry(R.radius, R.tube, seg / 2, seg * 1.5).rotateY(HALF_PI);
      put(bag, shaftMat, ring.translate(0, b.y - R.radius * 0.9, b.z));
    }
  };
  /** Laser-etched depth bands behind the shaft's distal end z1. */
  const bands = (bag: Bag, r: number, z1: number, y: number): void => {
    for (const [d, w] of G.bands)
      put(bag, white, cylZ(r + G.bandLift, w, z1 - d - w / 2, true).translate(0, y, 0));
  };
  interface StemOpt {
    shaft?: Material;
    ferrule?: Material;
    handle: HandleKind;
    bands?: boolean;
    nose?: number;
    length?: number;
  }
  /** Ferrule ending at the hinge z = zH (tapering to its nose), the 5 mm shaft behind it, bands, then the handle. */
  const stem = (bag: Bag, zH: number, y: number, o: StemOpt): void => {
    const h = G.hinge;
    const s = G.shaft;
    const len = o.length ?? h.length;
    const z1 = zH - len;
    const fp: Pts = [
      [s.radius, z1],
      [s.radius, z1 + len * 0.35],
      [o.nose ?? h.nose, zH],
    ];
    put(bag, o.ferrule ?? steel, lathe(fp).translate(0, y, 0));
    put(bag, o.shaft ?? shaftMat, cylZ(s.radius, s.length, z1 - s.length, true).translate(0, y, 0));
    if (o.bands ?? true) bands(bag, s.radius, z1, y);
    mark(bag, o.shaft ?? shaftMat, s.radius, z1 - s.length, y);
    handle(bag, z1 - s.length, y, o.handle);
  };
  /** Hinge pin across the ferrule nose (axis 'x' jaws pivot about X, axis 'y' about Y). */
  const pin = (zH: number, y: number, axis: 'x' | 'y'): Geo => {
    const g = new CylinderGeometry(G.hinge.pin, G.hinge.pin, G.hinge.nose * 2.2, seg / 2);
    return (axis === 'x' ? g.rotateZ(HALF_PI) : g).translate(0, y, zH - G.hinge.pin);
  };
  /** Two jaw pivots at (0, y, zH): axis 'x' opens in ±Y, axis 'y' opens in ±X. `jaw(s)` returns side s's parts. */
  const jawPair = (
    tool: Tool,
    parent: Object3D,
    zH: number,
    y: number,
    open: number,
    axis: 'x' | 'y',
    jaw: (s: 1 | -1) => Geo[],
  ): Group[] =>
    ([1, -1] as const).map((s) => {
      const pivot = new Group();
      pivot.position.set(0, y, zH);
      parent.add(pivot);
      flush(new Map([[steel, jaw(s)]]), pivot);
      // 'x': rotation.x < 0 lifts +Z toward +Y; 'y': rotation.y > 0 swings +Z toward +X.
      tool.jaws.push({ pivot, axis, angle: ((axis === 'x' ? -s : s) * open) / 2 });
      return pivot;
    });
  let markTool: ToolId | null = null; // the tool being built (wordmark textureOff)
  const newTool = (id: ToolId): Tool => {
    markTool = id;
    const group = new Group();
    group.name = `instrument_${id}`;
    group.visible = false;
    return { group, jaws: [] };
  };
  const bag: Bag = new Map();

  // 3 · sponge-stick: crumpled gauze ball in steel ring forceps
  const sponge = newTool('sponge');
  {
    const g = G.gauze;
    const R = g.radius;
    const [sx, sy, sz] = g.shape;
    const Rz = R * sz;
    put(
      bag,
      gauze,
      gauzeBall(g.crumple, g.folds, R)
        .scale(R * sx, R * sy, Rz)
        .translate(0, 0, -Rz),
    );
    for (const s of [1, -1])
      put(
        bag,
        steel,
        rod(new Vector3(0, 0, -2 * Rz - 0.004), new Vector3(0, s * R * sy * 0.35, -Rz), G.hinge.pin * 1.6),
      );
    stem(bag, -2 * Rz, 0, { shaft: steel, handle: 'scissor', bands: false });
    flush(bag, sponge.group);
  }

  // 5 · cautery (02:36): white insulated pencil shaft tapering to the L-hook wire, emissive glow while active
  const cauteryTool = newTool('cautery');
  {
    const c = G.cautery;
    // T890 (critic r2 C4): only the bend + hook glow (cautery material); the straight shank is plain steel.
    put(
      bag,
      steel,
      tube(
        new LineCurve3(new Vector3(0, 0, -c.tipLength - c.collar * 0.3), new Vector3(0, 0, -c.bend)),
        8,
        c.wire,
        seg / 2,
      ),
    );
    const path = new CurvePath<Vector3>();
    path.add(new QuadraticBezierCurve3(new Vector3(0, 0, -c.bend), new Vector3(), new Vector3(0, c.bend, 0)));
    path.add(new LineCurve3(new Vector3(0, c.bend, 0), new Vector3(0, c.hook, 0)));
    put(
      bag,
      cautery,
      tube(path, 16, c.wire, seg / 2),
      new SphereGeometry(c.wire * 1.15, seg / 2, seg / 4).translate(0, c.hook, 0), // polished ball end
    );
    put(bag, white, cylZ(c.sheath, c.sheathLength, -c.tipLength)); // insulating sheath: a step down from the collar
    stem(bag, -c.tipLength, 0, {
      shaft: white,
      ferrule: white,
      bands: false,
      handle: 'pencil',
      nose: c.collarNose,
      length: c.collar,
    });
    flush(bag, cauteryTool.group);
  }

  // 6 · right-angle vascular / bronchial clamp (T841): two fine nested jaws run along the shaft, bend 90° up (+Y) to
  //     the tip and open in the bend plane (about X at the hinge): the bent tips hook behind a vessel, close across it.
  const clamp = newTool('clamp');
  {
    const c = G.rightAngle;
    const R = c.bendRadius;
    const zH = -(c.reach + R);
    const yH = -(R + c.bendLength);
    const r = c.jawWidth / 2;
    const sy = c.jawThick / c.jawWidth;
    const tan = new Vector3();
    const nrm = new Vector3();
    jawPair(clamp, clamp.group, zH, yH, c.open, 'x', (s) => {
      const h = (s * c.jawThick) / 2; // + = inner jaw (inside of the bend)
      const path = new CurvePath<Vector3>();
      path.add(new LineCurve3(new Vector3(0, h, 0), new Vector3(0, h, c.reach)));
      path.add(
        new QuadraticBezierCurve3(
          new Vector3(0, h, c.reach),
          new Vector3(0, h, c.reach + R - h),
          new Vector3(0, R, c.reach + R - h),
        ),
      );
      path.add(
        new LineCurve3(new Vector3(0, R, c.reach + R - h), new Vector3(0, R + c.bendLength, c.reach + R - h)),
      );
      const g = tube(path, c.segments, r, seg / 2 + 2, (t, off) => {
        let k = 1 - (1 - c.taper) * t;
        // In-plane normal (tangent turned +90° about X): flatten the jaw to jawThick there; the face toward the
        // other jaw (−s side) is serrated.
        path.getTangentAt(t, tan);
        nrm.set(0, tan.z, -tan.y);
        const on = off.dot(nrm);
        off.addScaledVector(nrm, on * (sy - 1));
        if (-s * on > 0)
          k *= 1 - (c.serrationDepth * Math.abs(Math.sin(t * c.serrations * Math.PI)) * -s * on) / r;
        off.multiplyScalar(k);
      });
      const end = path.getPoint(1);
      const cap = new SphereGeometry(r * c.taper, seg / 2, seg / 4)
        .scale(1, sy, sy)
        .translate(end.x, end.y, end.z);
      return [g, cap];
    });
    put(bag, steel, pin(zH, yH, 'x'));
    stem(bag, zH, yH, { handle: 'scissor' });
    flush(bag, clamp.group);
  }

  // 8 · clip applier: slim tapered jaws, each with a groove holding one leg of the loaded titanium clip
  const clip = newTool('clip');
  const clipLegs: Mesh[] = [];
  {
    const c = G.clip;
    const pivots = jawPair(clip, clip.group, -c.jawLength, 0, c.open, 'x', (s) => {
      const jaw = shape([
        [-c.jawWidth / 2, 0],
        [c.jawWidth / 2, 0],
        [c.jawWidth * 0.3, c.jawLength],
        [-c.jawWidth * 0.3, c.jawLength],
      ]);
      // Groove lips either side of the clip leg on the inner face.
      const lip = roundRect(
        c.jawWidth * 0.18,
        c.clipLength,
        c.jawWidth * 0.05,
        0,
        c.jawLength - c.clipLength / 2,
      );
      const y = (s * c.jawThick) / 2;
      const ly = -s * (c.groove / 2);
      const off = (c.clipWidth + c.jawWidth * 0.18) / 2;
      return [
        plate(jaw, c.jawThick).translate(0, y, 0),
        plate(lip, c.groove).translate(off, ly, 0),
        plate(lip, c.groove).translate(-off, ly, 0),
      ];
    });
    pivots.forEach((pv, k) => {
      const s = k === 0 ? 1 : -1;
      const leg = roundRect(c.clipWidth, c.clipLength, c.clipWidth / 3, 0, c.jawLength - c.clipLength / 2);
      const m = new Mesh(plate(leg, c.clipThick).translate(0, (-s * c.clipThick) / 2, 0), steel);
      m.name = 'clip_loaded';
      pv.add(m);
      clipLegs.push(m);
    });
    put(bag, steel, pin(-c.jawLength, 0, 'x'));
    stem(bag, -c.jawLength, 0, { handle: 'ring' });
    flush(bag, clip.group);
  }

  // 9 · sucker: steel cannula, tapered tip with an open lumen, side holes, pencil handle
  const sucker = newTool('sucker');
  {
    const c = G.sucker;
    const tr = c.tipRadius;
    const lu = tr * c.lumen;
    const tp: Pts = [
      [c.radius, -c.tipLength],
      [tr, -0.0012],
      [tr * 0.97, -0.0003],
      [tr * 0.85, 0],
      [lu * 1.05, -0.0001],
      [lu, -0.0008],
      [lu, -c.tipLength],
    ];
    put(bag, steel, lathe(tp), cylZ(c.radius, G.shaft.length, -c.tipLength - G.shaft.length, true));
    mark(bag, steel, c.radius, -c.tipLength - G.shaft.length, 0);
    for (let i = 1; i <= c.holes; i++) {
      const hole = new CylinderGeometry(c.holeRadius, c.holeRadius, c.holeRadius / 2, seg / 2);
      put(bag, shaftMat, hole.translate(0, c.radius, -c.tipLength - i * c.holeSpacing));
    }
    handle(bag, -c.tipLength - G.shaft.length, 0, 'pencil');
    flush(bag, sucker.group);
  }

  // T1007 (HILUM_SLICE_B §B6): the modelled rigs on this set's materials (shared programs + soil / stain uniforms;
  // peanut_gauze takes the peanut's own stain material). Their own wordmark is geometry.
  const own: Partial<Record<ModelledMatKind, Material>> = {
    black: shaftMat,
    steel,
    jaw: stSteel,
    gauze: peanutGauze,
  };
  // T1008: the deck takes the glb staple-slot map in the steel set's place (map + roughness + normal maps, same
  // soil hook → the same program key as every other opaque tool material).
  const deckSet = (src: Material | null): MapSet => {
    const m = src instanceof MeshStandardMaterial ? src.map : null;
    return m ? { ...tex.steel, map: m } : tex.steel;
  };
  const rigs = buildModelledRigs(modelled, MD, {
    makeMaterial: (kind, look, name, src) =>
      own[kind] ?? std(look, name, kind === 'deck' ? deckSet(src) : tex.shaft),
  });
  // T1008: modelled stapler head. The glb joint keeps glTF axes, so an app-frame proxy named `stapler_head` (+Z = jaw
  // direction, at the joint) mirrors it for every head reader (lens exclusion, e2e); the joint is renamed.
  const mst = rigs.stapler;
  const headProxy = new Group();
  headProxy.name = 'stapler_head';
  const qModel = new Quaternion();
  const qModelInv = new Quaternion();
  for (const r of [rigs.grasper, rigs.peanut, rigs.stapler])
    for (const m of r.meshes) {
      const k = MD.partKinds[m.name];
      if (k) m.material = rigs.materials[k];
    }
  // T1016: per-kind normal strength on the modelled parts (uniform only; the normal map stays → same program)
  for (const [k, v] of Object.entries(MD.normalScale)) {
    const m = rigs.materials[k as ModelledMatKind];
    if (m instanceof MeshStandardMaterial && v !== undefined) m.normalScale.setScalar(v);
  }
  mst.head.name = 'stapler_head_joint';
  qModel.copy(mst.model.quaternion);
  qModelInv.copy(qModel).invert();
  headProxy.position.copy(mst.head.position).applyQuaternion(qModel);
  mst.root.add(headProxy);
  const fromRig = (id: ToolId, rig: ModelledRig): Tool => {
    rig.root.name = `instrument_${id}`;
    rig.root.visible = false;
    return { group: rig.root, jaws: [], rig, locked: MD.jawsLocked.includes(id) };
  };
  const staplerTool = fromRig('stapler', rigs.stapler);
  // every cartridge sub-option on the one modelled stapler: the reload colour per sub-option (config)
  const cart = rigs.materials.cartridge as MeshStandardMaterial;
  staplerTool.sub = (i) => void cart.color.copy(cartridgeColors[i] ?? (cartridgeColors[0] as Color));
  const byId: Record<ToolId, Tool> = {
    grasper: fromRig('grasper', rigs.grasper),
    sponge,
    peanut: fromRig('peanut', rigs.peanut),
    cautery: cauteryTool,
    clamp,
    stapler: staplerTool,
    clip,
    sucker,
  };
  const root = new Group();
  root.name = 'instruments';
  const tools = {} as Record<ToolId, Group>;
  for (const id of TOOL_IDS) {
    const t = byId[id];
    tools[id] = t.group;
    root.add(t.group);
    t.sub?.(0);
    // Parts never move relative to their parent: bake matrices once. Tool roots and jaw pivots keep auto-update
    // (a modelled rig froze its static parts itself; its jaw meshes are the hinges).
    if (!t.rig)
      t.group.traverse((o) => {
        if ((o as Mesh).isMesh) {
          o.updateMatrix();
          o.matrixAutoUpdate = false;
        }
      });
  }

  let active: Tool | null = null;
  let activeId: ToolId | null = null;
  let jaw = 0;
  let glow = 0;
  const stain = (soils.get('instrument:peanut') as Soil).stain;
  const setStain = (v: number): void => {
    stain.value = Math.min(PS.max, Math.max(0, v));
  };
  // T970: head pose state (clamped); the modelled joint applies it.
  const headPose: HeadPose = { tilt: 0, angulate: 0, roll: 0 };
  const setHeadPose = (tilt: number, angulate: number, roll: number): void => {
    const p = clampHeadPose(tilt, angulate, roll, _hpPose);
    if (p.tilt === headPose.tilt && p.angulate === headPose.angulate && p.roll === headPose.roll) return;
    headPose.tilt = p.tilt;
    headPose.angulate = p.angulate;
    headPose.roll = p.roll;
    mst.setHeadPose(p.tilt, p.angulate, p.roll);
    // the proxy reads the joint back: glb-local rotation conjugated into the app tool frame
    headProxy.quaternion.copy(qModel).multiply(mst.head.quaternion).multiply(qModelInv);
  };
  setHeadPose(G.stapler.articulation, 0, 0);
  const writeJaws = (t: Tool): void => {
    if (t.rig && !t.locked) t.rig.setJaw(jaw);
    for (const j of t.jaws) j.pivot.rotation[j.axis] = j.angle * jaw;
  };

  return {
    root,
    tools,
    materials: { shaft: shaftMat, steel, silicone },
    get active() {
      return activeId;
    },
    show(id, subOption = 0) {
      const t = (TOOL_IDS as readonly (string | null)[]).includes(id) ? byId[id as ToolId] : null;
      if (active && active !== t) active.group.visible = false;
      active = t;
      activeId = t ? (id as ToolId) : null;
      if (!t) return;
      t.group.visible = true;
      t.sub?.(subOption);
      writeJaws(t);
    },
    setJaw(open) {
      const v = Math.min(1, Math.max(0, open));
      if (v === jaw) return;
      jaw = v;
      if (active) writeJaws(active);
    },
    setGlow(g) {
      const v = Math.min(1, Math.max(0, g));
      if (v === glow) return;
      glow = v;
      cautery.emissiveIntensity = L.cauteryGlow * v;
    },
    setPeanutStain: setStain,
    get peanutStain() {
      return stain.value;
    },
    stainPeanut(dtMs) {
      if (stain.value < PS.max) setStain(stain.value + (PS.perS * dtMs) / 1000);
    },
    peanutInserted() {
      if (PS.resetOnReinsert) setStain(0);
    },
    setArticulation(rad) {
      setHeadPose(rad, 0, headPose.roll);
    },
    setHeadPose,
    get headPose() {
      return headPose;
    },
    setKnob(p) {
      mst.setKnob(p);
    },
    setClipLoaded(on) {
      for (const m of clipLegs) m.visible = on;
    },
    setSoil(kind, amount) {
      const v = Math.min(1, Math.max(0, amount));
      for (const name of kind === 'gauze'
        ? ['instrument:gauze', 'instrument:peanut']
        : ['instrument:steel', 'instrument:stapler-steel', 'instrument:cautery']) {
        const u = soils.get(name);
        if (u) u.amount.value = v;
      }
    },
  };
}
