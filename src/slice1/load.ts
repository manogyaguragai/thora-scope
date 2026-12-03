// Slice 1 data load (T1100): s1_blockout.glb (uncompressed: plain GLTFLoader, no meshopt / KTX2 / optimise step) +
// sim_s1.json typed per docs/slice1/Slice1_Sim_Data_Contract.md. Load time only (flag on), before the app's
// upload / compile stages.
import type { Mesh, Object3D } from 'three';
import { slice1Config } from './slice1.config';
import type { Slice1Mesh } from './slice1.config';

export type Vec3 = [number, number, number];

export type RodName = 'spv' | 'trunk' | 'V4' | 'V5' | 'stem' | 'B4' | 'B5' | 'A4' | 'A5';
export interface Rod {
  kind: 'vein' | 'bronchus' | 'artery';
  /** Centre-line, ~4 mm spacing. */
  points: Vec3[];
  /** Per point, metres. */
  radius: number[];
  /** Per point, 0/1. */
  inside_lobe: number[];
  /** First point kinematic (pulse only). */
  fixed_root: boolean;
  /** Rod whose point `parent_point` IS this rod's first point (null on roots; v2 join gap 0). */
  parent: RodName | null;
  parent_point: number | null;
  rest_length_mm: number;
}

/** `[node, rodName, rodPointIndex, distance_m]`. */
export type RodCoupling = [number, RodName, number, number];
/** `[lobe node, anchor xyz on the upper-lobe surface, rest distance m]`: tension-only spring to a fixed anchor. */
export type FusionTie = [number, Vec3, number];

/** v1 simulated pleura sheet (s1-sim-v1 only; cloth.ts, off in v2: `sim.pleura.enabled`). */
export interface PleuraSheetV1 {
  nodes: Vec3[];
  tris: Vec3[];
  /** 0 free · 1 mediastinum/SVC · 2 middle lobe · 3 upper lobe · 4 lower lobe · 5 vessel/bronchus. */
  attach: number[];
  attach_dist_mm: number[];
  attach_legend: Record<string, string>;
  stats: Record<string, unknown>;
}

export interface SimS1 {
  lobe_RML: {
    nodes: Vec3[];
    tets: [number, number, number, number][];
    surface_tris: Vec3[];
    surface_node: number[];
    /** Node pairs on the lobe surface (a firmer skin than the inside). */
    surface_edges: [number, number][];
    hilum_weight: number[];
    rod_coupling: RodCoupling[];
    tet_min_dihedral_deg: number[];
    stats: Record<string, unknown>;
  };
  fissure_fusion: { fissure: string; zone: string; ties: FusionTie[]; note: string };
  rods: Record<RodName, Rod>;
  retraction: {
    definition: string;
    hinge_axis: Vec3;
    hinge_note: string;
    suggested_grasp_node: number;
    suggested_grasp_point: Vec3;
    jaw_radius_m: number;
  };
  camera_beat1: { lens: Vec3; aim: Vec3; up: Vec3; fov_deg: number; note: string };
  springs_start_values: Record<string, unknown>;
  static_test: Record<string, unknown>;
  /** v2: a note only (no simulated sheet; bo_pleura is a static, GPU-pulsed mesh). */
  pleura: { note: string };
  meta: {
    units: string;
    axes: string;
    hilum_pivot: Vec3;
    design_turn_axis: Vec3;
    source: string;
    version: string;
  };
}

/** A v1 file with its pleura sheet (cloth.ts input; unreachable with v2 data). */
export type SimS1WithSheet = Omit<SimS1, 'pleura'> & { pleura: PleuraSheetV1 };

const isArr = Array.isArray;
const isVec3 = (v: unknown): boolean => isArr(v) && v.length === 3 && v.every((x) => typeof x === 'number');

/** Version, shape + count check of parsed sim_s1.json; throws with the first mismatch. */
export function parseSimS1(raw: unknown): SimS1 {
  const j = raw as Partial<SimS1>;
  const e = slice1Config.expect;
  const fail = (what: string): never => {
    throw new Error(`[slice1] sim_s1.json: ${what}`);
  };
  if (j.meta?.version !== e.version) fail(`meta.version ${String(j.meta?.version)} ≠ ${e.version}`);
  const lobe = j.lobe_RML ?? fail('lobe_RML missing');
  const rods = j.rods ?? fail('rods missing');
  const ties = j.fissure_fusion?.ties ?? fail('fissure_fusion.ties missing');
  const ret = j.retraction ?? fail('retraction missing');
  const cam = j.camera_beat1 ?? fail('camera_beat1 missing');
  if (!j.springs_start_values) fail('springs_start_values missing');
  if (!j.static_test) fail('static_test missing');
  if (typeof j.pleura?.note !== 'string') fail('pleura note missing');
  if (!isVec3(j.meta?.hilum_pivot)) fail('meta.hilum_pivot');
  if (!isArr(lobe.nodes) || lobe.nodes.length !== e.nodes) fail(`lobe_RML.nodes ≠ ${e.nodes}`);
  if (!isArr(lobe.tets) || lobe.tets.length !== e.tets) fail(`lobe_RML.tets ≠ ${e.tets}`);
  for (const k of ['surface_node', 'hilum_weight'] as const)
    if (lobe[k]?.length !== e.nodes) fail(`lobe_RML.${k} length`);
  if (lobe.tet_min_dihedral_deg?.length !== e.tets) fail('lobe_RML.tet_min_dihedral_deg length');
  if (!isArr(lobe.surface_edges) || lobe.surface_edges.length !== e.surfaceEdges)
    fail(`lobe_RML.surface_edges ≠ ${e.surfaceEdges}`);
  if (ties.length !== e.fusionTies) fail(`fissure_fusion.ties ≠ ${e.fusionTies}`);
  for (const t of ties)
    if (!(t[0] >= 0 && t[0] < e.nodes) || !isVec3(t[1])) fail('fissure_fusion.ties entry');
  if (!isVec3(ret.hinge_axis) || !isVec3(ret.suggested_grasp_point)) fail('retraction axis / point');
  if (!isVec3(cam.lens) || !isVec3(cam.aim) || !isVec3(cam.up)) fail('camera_beat1 lens / aim / up');
  const names = Object.keys(rods);
  if (names.length !== e.rods) fail(`rods ≠ ${e.rods}`);
  for (const n of names) {
    const r = rods[n as RodName];
    if (!isArr(r.points) || r.radius?.length !== r.points.length) fail(`rods.${n} points/radius`);
    if (typeof r.rest_length_mm !== 'number') fail(`rods.${n}.rest_length_mm`);
    if (r.parent === null) continue;
    const pp = rods[r.parent]?.points.length ?? 0;
    if (r.parent_point === null || !(r.parent_point >= 0 && r.parent_point < pp))
      fail(`rods.${n}.parent_point`);
  }
  return j as SimS1;
}

export interface Slice1Data {
  sim: SimS1;
  /** bo_* meshes by name, detached from the glTF scene (index.ts adds them at the scene root). */
  meshes: Map<Slice1Mesh, Mesh>;
}

async function fetchOk(url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`[slice1] ${url}: HTTP ${res.status}`);
  return res;
}

/** Download + parse both files in parallel. Missing meshes throw (the slice cannot run without them). */
export async function loadSlice1Data(): Promise<Slice1Data> {
  const [glb, json, { GLTFLoader }] = await Promise.all([
    fetchOk(slice1Config.glbUrl).then((r) => r.arrayBuffer()),
    fetchOk(slice1Config.simUrl).then((r) => r.json() as Promise<unknown>),
    import('three/examples/jsm/loaders/GLTFLoader.js'),
  ]);
  const gltf = await new GLTFLoader().parseAsync(glb, '');
  const meshes = new Map<Slice1Mesh, Mesh>();
  const missing: string[] = [];
  for (const name of Object.keys(slice1Config.look) as Slice1Mesh[]) {
    const o: Object3D | undefined = gltf.scene.getObjectByName(name);
    if ((o as Mesh | undefined)?.isMesh) meshes.set(name, o as Mesh);
    else missing.push(name);
  }
  if (missing.length) throw new Error(`[slice1] s1_blockout.glb: missing ${missing.join(', ')}`);
  return { sim: parseSimS1(json), meshes };
}
