// T1006 (stage B6): ready-to-pose rigs for the modelled grasper, peanut and stapler (`instruments.opt.glb`, built by
// T984). Everything here runs ONCE at load (§6.10): parts are re-based to the app's tool frame, materials replaced
// by one config-driven material per kind, UVs added where a part has none. The setters only write transforms and
// are allocation-free (module temps, dirty checks).
//
// glb conventions (docs/HILUM_SLICE_B.md §B6, glTF = Blender (x, z, -y)): each root sits at the tip, glTF +Y runs
// toward the handle, the upper jaw / anvil lies on glTF −Z; parts hinge about their local X and open by
// `open_sign × angle` up to `max_open_deg`. `stapler_head` is the articulation joint; `stapler_knob` is its child,
// but its travel extras are root-relative (distance from the tip along +Y).
// App tool frame (instruments.ts): tip at the origin, +Z toward the tip (shaft on −Z), upper jaw / anvil on +Y.
import { BufferAttribute, Group, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import type { BufferGeometry, Material, Object3D, Texture } from 'three';
import { instrumentGeom, instrumentModelled } from './instruments.config';
import type { HeadPose } from './instruments';

export type ModelledToolId = (typeof instrumentModelled.roots)[number];
export type ModelledMatKind = keyof typeof instrumentModelled.look;
export type ModelledConfig = typeof instrumentModelled;
export interface ModelledLook {
  readonly color: string;
  readonly roughness: number;
  readonly metalness: number;
  readonly envMapIntensity?: number;
}

export interface ModelledRigOptions {
  /** Builds the one material of a kind (called once per kind, at load). T1007 passes the instruments.ts builder
   *  so the modelled parts share its programs. `src` = the first glb material of that kind (the deck's slot map).
   *  Default: a plain MeshStandardMaterial from `cfg.look`. */
  makeMaterial?: (kind: ModelledMatKind, look: ModelledLook, name: string, src: Material | null) => Material;
  /** Optional brushed tile (tex pack `inst_brushed`) for the default builder, on `cfg.brushedKinds`. */
  brushed?: { readonly normalMap?: Texture; readonly roughnessMap?: Texture };
  /** Optional env map for the default builder. */
  envMap?: Texture | null;
}

export interface ModelledJaw {
  readonly node: Object3D;
  readonly sign: 1 | -1;
  /** Rotation about local X at open = 1 (rad, before the sign). */
  readonly maxRad: number;
}

export interface ModelledRig {
  readonly id: ModelledToolId;
  /** App tool frame: the controller writes position (= tip) + quaternion (+Z = shaft direction toward the tip). */
  readonly root: Group;
  /** The glb root, re-based under `root`. */
  readonly model: Object3D;
  /** Every glb part by node name. */
  readonly parts: ReadonlyMap<string, Object3D>;
  readonly meshes: readonly Mesh[];
  readonly jaws: readonly ModelledJaw[];
  readonly wordmark: Mesh | null;
  /** Current jaw opening 0 … 1. */
  readonly open: number;
  setJaw(open01: number): void;
}

export interface ModelledStapler extends ModelledRig {
  readonly head: Object3D;
  readonly knob: Object3D;
  readonly cartridge: Mesh;
  readonly deck: Mesh;
  /** Bend cone limit (rad) from `max_articulation_deg`. */
  readonly maxArticulation: number;
  /** Clamped head pose (live, read-only); same meaning as InstrumentSet.headPose (T970). */
  readonly headPose: Readonly<HeadPose>;
  /** T970 3-DOF pose in the app head frame (tilt about Y: + swings the jaws toward +X; angulate about X; roll
   *  about the head's own +Z). Bend cone ≤ maxArticulation (scaled together), |roll| ≤ maxHeadRoll. */
  setHeadPose(tilt: number, angulate: number, roll: number): void;
  /** Full head rotation in the app head frame; split into bend + roll (about +Z) and clamped like setHeadPose. */
  setHeadQuaternion(q: Quaternion): void;
  /** Firing progress 0 … 1: the knob slides from travel_start_z to travel_end_z (root-relative, head straight). */
  readonly knobProgress: number;
  setKnob(progress01: number): void;
}

export interface ModelledRigs {
  readonly grasper: ModelledRig;
  readonly peanut: ModelledRig & { readonly gauze: Mesh };
  readonly stapler: ModelledStapler;
  /** The one material per kind (cartridge colour, gauze stain etc. are set on these). */
  readonly materials: Readonly<Record<ModelledMatKind, Material>>;
}

const DEG = Math.PI / 180;
const TAU = 2 * Math.PI;
// glb → app basis: glTF +X → −X, +Y (handle) → −Z, +Z → −Y (so the glTF −Z upper jaw / anvil lands on app +Y).
const Q_GLB_TO_APP = new Quaternion().setFromRotationMatrix(
  new Matrix4().makeBasis(new Vector3(-1, 0, 0), new Vector3(0, 0, -1), new Vector3(0, -1, 0)),
);
const Q_APP_TO_GLB = Q_GLB_TO_APP.clone().invert();
const _qBend = new Quaternion();
const _qRoll = new Quaternion();
const _qApp = new Quaternion();
const _axis = new Vector3();
const Z = new Vector3(0, 0, 1);

const num = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const kindOf = (cfg: ModelledConfig, name: string): ModelledMatKind | undefined =>
  (cfg.materialKinds as Partial<Record<string, ModelledMatKind>>)[name];
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Load time: cylindrical UVs (u around the local Y axis, v along it) so the shared textured builders work. */
function ensureUv(g: BufferGeometry, alongPerMetre: number): void {
  if (g.getAttribute('uv')) return;
  const pos = g.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[2 * i] = Math.atan2(pos.getX(i), pos.getZ(i)) / TAU + 0.5;
    uv[2 * i + 1] = pos.getY(i) * alongPerMetre;
  }
  g.setAttribute('uv', new BufferAttribute(uv, 2));
}

function defaultMaterial(
  kind: ModelledMatKind,
  look: ModelledLook,
  name: string,
  src: Material | null,
  opts: ModelledRigOptions,
  cfg: ModelledConfig,
): Material {
  const brushed = (cfg.brushedKinds as readonly string[]).includes(kind) ? opts.brushed : undefined;
  const srcMap = kind === 'deck' && src instanceof MeshStandardMaterial ? src.map : null;
  return new MeshStandardMaterial({
    name,
    color: look.color,
    roughness: look.roughness,
    metalness: look.metalness,
    envMapIntensity: look.envMapIntensity ?? 1,
    envMap: opts.envMap ?? null,
    map: srcMap,
    normalMap: brushed?.normalMap ?? null,
    roughnessMap: brushed?.roughnessMap ?? null,
  });
}

interface RigCore {
  rig: ModelledRig;
  find(name: string): Object3D;
  findMesh(name: string): Mesh;
}

function buildRig(
  id: ModelledToolId,
  glbScene: Object3D,
  mats: Record<ModelledMatKind, Material>,
  cfg: ModelledConfig,
): RigCore {
  const model = glbScene.getObjectByName(id);
  if (!model) throw new Error(`modelledInstruments: root "${id}" missing from the glb`);
  const root = new Group();
  root.name = `modelled_${id}`;
  root.add(model); // detaches it from the glb scene
  model.quaternion.copy(Q_GLB_TO_APP);
  model.position.set(0, 0, 0);
  model.updateMatrix();
  model.matrixAutoUpdate = false;

  const parts = new Map<string, Object3D>();
  const meshes: Mesh[] = [];
  const jaws: ModelledJaw[] = [];
  model.traverse((o) => {
    if (o !== model) parts.set(o.name, o);
    const x = o.userData as Record<string, unknown>;
    if (x.hinge_axis !== undefined && x.open_sign !== undefined) {
      jaws.push({
        node: o,
        sign: num(x.open_sign, 1) < 0 ? -1 : 1,
        maxRad: num(x.max_open_deg, cfg.fallback.maxOpenDeg) * DEG,
      });
    }
    if (!(o instanceof Mesh)) return;
    meshes.push(o);
    const g = o.geometry as BufferGeometry;
    g.deleteAttribute('tangent'); // derivative tangents → same program variant as the procedural tools
    ensureUv(g, cfg.uvAlongPerMetre);
    const kind = kindOf(cfg, (o.material as Material).name) ?? 'black';
    o.material = mats[kind];
  });
  const driven = (o: Object3D): boolean =>
    jaws.some((j) => j.node === o) || o.name === 'stapler_head' || o.name === 'stapler_knob';
  model.traverse((o) => {
    if (o === model || driven(o)) return;
    o.updateMatrix();
    o.matrixAutoUpdate = false;
  });

  const find = (name: string): Object3D => {
    const o = parts.get(name);
    if (!o) throw new Error(`modelledInstruments: part "${name}" missing from "${id}"`);
    return o;
  };
  const findMesh = (name: string): Mesh => {
    const o = find(name);
    if (!(o instanceof Mesh)) throw new Error(`modelledInstruments: part "${name}" is not a mesh`);
    return o;
  };
  const wm = parts.get(`${id}_wordmark`);
  let open = 0;
  const rig: ModelledRig = {
    id,
    root,
    model,
    parts,
    meshes,
    jaws,
    wordmark: wm instanceof Mesh ? wm : null,
    get open() {
      return open;
    },
    setJaw(open01) {
      const v = clamp01(open01);
      if (v === open) return;
      open = v;
      for (const j of jaws) j.node.rotation.x = j.sign * j.maxRad * v;
    },
  };
  return { rig, find, findMesh };
}

function buildStapler(core: RigCore, cfg: ModelledConfig): ModelledStapler {
  const { rig, find, findMesh } = core;
  const head = find('stapler_head');
  const knob = find('stapler_knob');
  const hx = head.userData as Record<string, unknown>;
  const kx = knob.userData as Record<string, unknown>;
  const maxArticulation = num(hx.max_articulation_deg, cfg.fallback.maxArticulationDeg) * DEG;
  const maxRoll = instrumentGeom.stapler.maxHeadRoll;
  // knob travel extras are distances from the tip along glTF +Y in the root frame; the knob lives in the head frame
  // (head translation only at rest), so head-local y = root y − head y.
  const startY = num(kx.travel_start_z, knob.position.y + head.position.y) - head.position.y;
  const endY = num(kx.travel_end_z, startY + head.position.y) - head.position.y;
  const headPose: HeadPose = { tilt: 0, angulate: 0, roll: 0 };
  let knobProgress = 0;

  const setHeadPose = (tilt: number, angulate: number, roll: number): void => {
    const cone = Math.hypot(tilt, angulate);
    const k = cone > maxArticulation ? maxArticulation / cone : 1;
    const t = tilt * k;
    const a = angulate * k;
    const r = Math.max(-maxRoll, Math.min(maxRoll, roll));
    if (t === headPose.tilt && a === headPose.angulate && r === headPose.roll) return;
    headPose.tilt = t;
    headPose.angulate = a;
    headPose.roll = r;
    const c = cone * k;
    if (c < 1e-9) _qBend.identity();
    else _qBend.setFromAxisAngle(_axis.set(a / c, t / c, 0), c);
    _qApp.multiplyQuaternions(_qBend, _qRoll.setFromAxisAngle(Z, r));
    // app-frame rotation → glb head-local: conjugate by the constant re-basing rotation
    head.quaternion.copy(Q_APP_TO_GLB).multiply(_qApp).multiply(Q_GLB_TO_APP);
  };

  const setHeadQuaternion = (q: Quaternion): void => {
    // swing–twist about +Z: twist = (0, 0, z, w) normalised, swing = q · twist⁻¹ (axis in the XY plane)
    const tl = Math.hypot(q.z, q.w);
    if (tl < 1e-9) _qRoll.set(0, 0, 0, 1);
    else _qRoll.set(0, 0, q.z / tl, q.w / tl);
    const roll = 2 * Math.atan2(_qRoll.z, _qRoll.w);
    _qBend.copy(_qRoll).invert().premultiply(q);
    if (_qBend.w < 0) _qBend.set(-_qBend.x, -_qBend.y, -_qBend.z, -_qBend.w);
    const s = Math.hypot(_qBend.x, _qBend.y);
    const ang = 2 * Math.atan2(s, _qBend.w);
    const wrapped = roll > Math.PI ? roll - TAU : roll < -Math.PI ? roll + TAU : roll;
    if (s < 1e-9) setHeadPose(0, 0, wrapped);
    else setHeadPose((_qBend.y / s) * ang, (_qBend.x / s) * ang, wrapped);
  };

  const stapler: ModelledStapler = Object.assign(rig, {
    head,
    knob,
    cartridge: findMesh('stapler_cartridge'),
    deck: findMesh('stapler_deck'),
    maxArticulation,
    headPose,
    setHeadPose,
    setHeadQuaternion,
    knobProgress: 0,
    setKnob(progress01: number) {
      const p = clamp01(progress01);
      if (p === knobProgress) return;
      knobProgress = p;
      knob.position.y = startY + (endY - startY) * p;
    },
  });
  // live getter (Object.assign would have copied a getter's value)
  Object.defineProperty(stapler, 'knobProgress', { get: () => knobProgress, enumerable: true });
  knob.position.y = startY;
  return stapler;
}

/** Load time, once: take the loaded instruments glb scene (GLTFLoader `gltf.scene`) and return the three rigs in the
 *  app tool frame, each root hidden-ready (caller adds it to the scene and sets visibility). The glb's own materials
 *  are disposed (the deck's slot map is kept when the builder reuses it). */
export function buildModelledRigs(
  gltfScene: Object3D,
  cfg: ModelledConfig = instrumentModelled,
  opts: ModelledRigOptions = {},
): ModelledRigs {
  const src = new Map<ModelledMatKind, Material>();
  const old = new Set<Material>();
  gltfScene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const m = o.material as Material;
    old.add(m);
    const kind = kindOf(cfg, m.name);
    if (kind && !src.has(kind)) src.set(kind, m);
  });
  const mats = {} as Record<ModelledMatKind, Material>;
  for (const kind of Object.keys(cfg.look) as ModelledMatKind[]) {
    const look: ModelledLook = cfg.look[kind];
    const name = `instrument:modelled-${kind}`;
    const s = src.get(kind) ?? null;
    mats[kind] = opts.makeMaterial
      ? opts.makeMaterial(kind, look, name, s)
      : defaultMaterial(kind, look, name, s, opts, cfg);
  }
  const grasper = buildRig('grasper', gltfScene, mats, cfg).rig;
  const peanutCore = buildRig('peanut', gltfScene, mats, cfg);
  const peanut = Object.assign(peanutCore.rig, { gauze: peanutCore.findMesh('peanut_gauze') });
  const stapler = buildStapler(buildRig('stapler', gltfScene, mats, cfg), cfg);
  for (const m of old) m.dispose(); // textures stay alive (a reused deck map is still bound)
  return { grasper, peanut, stapler, materials: mats };
}
