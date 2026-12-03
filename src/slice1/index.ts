// Slice 1 entry (T1100), lazy chunk: main.ts imports it only with `?slice=s1`. Loads the blockout + sim data,
// puts the 12 bo_* meshes at the scene root with existing tissue looks (compiled in the loading stages), and hides
// the base / v10 nodes they replace. Physics / pulsation come in later steps (T1101+).
import { Group, Matrix4, Quaternion, Vector3 } from 'three';
import type { Mesh, Object3D, Scene } from 'three';
import { registerWarmupObject } from '../scene/loadingStages';
import { mountStrainWarning } from '../ui/strainWarning';
import type { StrainKind } from '../ui/strainWarning';
import { S1_STRAIN_TEXT, s1ReflectionLine } from '../content/practiceText';
import { applyMaterials } from '../scene/materials';
import { getMode, setMode } from '../sim/modes';
import type { Pose } from '../scene/cameras';
import type { TissueClass } from '../scene/materials.config';
import { loadSlice1Data } from './load';
import type { Slice1Data, SimS1 } from './load';
import { slice1Config } from './slice1.config';
import type { Slice1Mesh } from './slice1.config';
import { createPulse, meshPulseSource, patchPulseMaterials } from './pulse';
import type { Slice1Pulse } from './pulse';
import { installSoft } from './soft';
import { installFollowRUL } from './followRUL';
import type { FollowRUL } from './followRUL';
import type { Slice1Soft, SoftStats } from './soft';
import type { XpbdWorld } from './xpbd';
import { installDriveGrasp, shieldFromAppGrasp } from './driveGrasp';
import type { DriveGrasp } from './driveGrasp';

export type Slice1Stats = SoftStats & { pulse: { vent: number; venous: number; breath: number } };

export interface Slice1Handle {
  meshes: ReadonlyMap<Slice1Mesh, Mesh>;
  sim: SimS1;
  config: typeof slice1Config;
  /** Base nodes hidden (locked invisible) and hide-list names not found in the model. */
  hidden: readonly string[];
  missing: readonly string[];
  /** `_pulse_*` attribute names found per mesh at load. */
  attributes: Readonly<Record<string, readonly string[]>>;
  /** Debug: scope at sim_s1.json `camera_beat1` (lens, aim, up, fov) through the anterior port. */
  viewBeat1: () => void;
  /** T1101: the slice-1 XPBD world (lobe tets; rods / cloth / grasp join it later) and its runtime. */
  world: XpbdWorld;
  soft: Slice1Soft;
  /** Per frame (main.ts loop, flag on only): step the world, skin bo_lobe_RML. */
  tick: (now: number) => void;
  /** Solver ms last / mean / p95 / worst, substeps, node and constraint counts, rod stretch + limit flag;
   *  T1104 current waveform values (vent 0…1, venous 0…1, breath −1…1). */
  stats: () => Slice1Stats;
  /** T1104 pulsation runtime (driver, sim feed). */
  pulse: Slice1Pulse;
  /** T1135 the app's grasper → the slice grasp (source: 0 none, 1 hand grip, 2 held in a port). */
  drive: DriveGrasp;
  /** T1123 bo_lobe_RUL fused-zone follower (null if the mesh is missing). */
  followRUL: FollowRUL | null;
  /** T1102 dev/test hook (stands in for the grasp until T1105): pull lobe node (+ nodes within radius m) to rest + d
   *  (m); node < 0 releases. */
  debugPull: (node: number, dx?: number, dy?: number, dz?: number, radius?: number) => number;
  /** T1105 grasp and retract. Scripted (tests / frames; takes over from the app's grasper until open()): close at a
   *  world point (returns nodes held), move the jaw, open. showInstrument(port): draw the modelled grasper from that
   *  port's pleura point to the jaw (frames; null = off). Without a script the grasper the app leaves holding in a
   *  port (G / Hold) closes, pulls and lets go here. */
  grasp: {
    close: (p: Point) => number;
    moveTo: (p: Point) => void;
    /** T1125 scripted pull from retraction.suggested_grasp_point about hinge_axis (see Slice1Grasp.pull). */
    pull: (targetDeg?: number) => number;
    open: () => void;
    showInstrument: (portId: string | null) => void;
    readonly held: number;
    readonly fraction: number;
    readonly clamped: boolean;
  };
}

type Point = { x: number; y: number; z: number } | readonly [number, number, number];
const px = (p: Point, i: 0 | 1 | 2): number => ('x' in p ? [p.x, p.y, p.z][i] : p[i]) ?? 0;
const jawV = new Vector3();
const shaftV = new Vector3();
const AXIS_Z = new Vector3(0, 0, 1);

/** Start the download (call at module start, beside the base model's). */
export const loadSlice1 = loadSlice1Data;

/** Lock `visible` off: setters become no-ops, so no visibility pass (steps, view, layers, actions) re-shows it. */
function lockHidden(o: Object3D): void {
  Object.defineProperty(o, 'visible', { get: () => false, set: () => {}, configurable: true });
}

function checkAttributes(meshes: ReadonlyMap<Slice1Mesh, Mesh>): Record<string, string[]> {
  const found: Record<string, string[]> = {};
  const bad: string[] = [];
  for (const [name, mesh] of meshes) {
    const has = Object.keys(mesh.geometry.attributes).filter((a) => a.startsWith('_pulse'));
    found[name] = has;
    const want = slice1Config.pulsed.includes(name);
    const all = slice1Config.pulseAttributes.every((a) => has.includes(a));
    if (want ? !all : has.length > 0) bad.push(name);
  }
  const names = [...new Set(Object.values(found).flat())].join(', ');
  console.info(`[slice1] pulse attributes: ${names} (on ${slice1Config.pulsed.length} meshes)`);
  if (bad.length) console.warn(`[slice1] unexpected pulse attributes on ${bad.join(', ')}`);
  return found;
}

const lookOf = (name: string): TissueClass | undefined => slice1Config.look[name as Slice1Mesh];

/** Rig-driven: snap the fulcrum scope into the anterior port reproducing `pose` (the rig solves the optic angle),
 *  then the scope view, instantly. Explore mode so the guided walkthrough does not re-aim it. */
function viewBeat1(pose: Readonly<Pose>): void {
  const sim = window.__sim;
  const m3 = sim.m3;
  if (!m3) return;
  if (getMode() === 'guided') setMode('explore');
  m3.scope.snapTo(pose, slice1Config.beat1.portId);
  m3.syncScope();
  sim.rig?.easeScope();
  sim.setView('scope', true);
}

/**
 * Load time, inside main.ts `place` (after applyRealism, before the upload / compile stages): bo_* meshes to the
 * scene root with their tissue variants (registered for warm-up: 0 new programs after ready), hide list applied.
 */
export function installSlice1(scene: Scene, model: Object3D, data: Slice1Data): Slice1Handle {
  const holder = new Group(); // applyMaterials walks a root; the meshes move to the scene root right after
  for (const m of data.meshes.values()) holder.add(m);
  const proxies = applyMaterials(holder, lookOf);
  patchPulseMaterials(data.meshes, proxies); // T1104: static meshes → the slice pulse variant, compiled in warm-up
  registerWarmupObject(proxies);
  for (const m of data.meshes.values()) {
    m.position.set(0, 0, 0);
    m.quaternion.identity();
    m.scale.set(1, 1, 1);
    scene.add(m); // removes it from holder
    m.updateMatrix();
    m.updateMatrixWorld(true);
    m.matrixAutoUpdate = false; // static until the physics steps skin them
  }

  const hidden: string[] = [];
  const missing: string[] = [];
  for (const name of slice1Config.hide) {
    const o = model.getObjectByName(name);
    if (!o) {
      missing.push(name);
      continue;
    }
    o.visible = false;
    lockHidden(o);
    hidden.push(name);
  }
  if (missing.length) console.warn(`[slice1] hide list: not in the model: ${missing.join(', ')}`);

  // T1126: the contract's beat-1 camera exactly (lens, aim, up, fov; no extra optic tilt).
  const cam = data.sim.camera_beat1;
  const lens = new Vector3(...cam.lens);
  const pose: Pose = {
    position: lens,
    quaternion: new Quaternion().setFromRotationMatrix(
      new Matrix4().lookAt(lens, new Vector3(...cam.aim), new Vector3(...cam.up)),
    ),
    fov: cam.fov_deg,
  };
  // T1102: own over-pull warning (wireM4's instance is module-private and hides 'overPull' on its own retract state).
  // T1135: slice text (no dissection here) and, while the app's grasper holds the lobe, the reflection read-out.
  const warn = mountStrainWarning(document.body, document, S1_STRAIN_TEXT);
  const limitTxt = slice1Config.sim.grasp.reflectionLimit.toFixed(2);
  const readout = { cents: -1, line: '' };
  let drive: DriveGrasp | null = null;
  const warning = {
    show: (k: StrainKind) => warn.show(k),
    hide: () => {
      const g = soft.grasp;
      if (!drive?.source || !g.held) return warn.hide();
      const c = Math.round(g.fraction * 100);
      if (c !== readout.cents) {
        readout.cents = c;
        readout.line = s1ReflectionLine((c / 100).toFixed(2), limitTxt); // string only when the value changes
      }
      warn.note(readout.line);
    },
  };
  const soft = installSoft(data.sim, data.meshes, warning); // BVHs, tets, rods, skins: once
  const lobeMesh = data.meshes.get('bo_lobe_RML');
  if (!lobeMesh) throw new Error('[slice1] bo_lobe_RML missing');
  shieldFromAppGrasp(lobeMesh, proxies); // T1135: the app's shader grasp offset leaves the simulated lobe alone
  // T1104: weights for the sim targets from the rest-pose render meshes (before the first skin update).
  const pulse = createPulse(soft, (n) => {
    const m = data.meshes.get(n);
    if (!m) throw new Error(`[slice1] pulse: ${n} missing`);
    return meshPulseSource(m);
  });
  // T1123: bo_lobe_RUL's fused zone follows the middle lobe (render only; GPU pulse added on top).
  const rul = data.meshes.get('bo_lobe_RUL');
  const follow = rul ? installFollowRUL(rul, soft.lobe.ties, soft.lobe.first, soft.lobe.rest) : null;
  const state = window.__sim.state; // the app clock (heartPhase / breathPhase, advanced by tickSim before this tick)
  const g = soft.grasp;
  // [0] scripted (1)
  const gs = new Uint8Array(1);
  const show: { port: string | null } = { port: null };
  drive = installDriveGrasp(g, lobeMesh);
  const dv = drive;
  const placeInstrument = (): void => {
    const inst = window.__sim.m4?.inst;
    const port = show.port ? window.__sim.m3?.scope.ports.find((p) => p.id === show.port) : undefined;
    if (!inst || !port) return;
    if (inst.active !== 'grasper') inst.show('grasper');
    const tool = inst.tools.grasper;
    jawV.set(g.jaw[0] ?? 0, g.jaw[1] ?? 0, g.jaw[2] ?? 0);
    shaftV.subVectors(jawV, port.pleura).normalize();
    tool.position.copy(jawV);
    tool.quaternion.setFromUnitVectors(AXIS_Z, shaftV);
    inst.setJaw(g.held ? 0 : 1);
  };
  const tick = (now: number): void => {
    if (!gs[0]) dv.feed();
    pulse.tick(state);
    soft.tick(now);
    follow?.update(soft.world.pos);
    if (show.port) placeInstrument();
    else if (!gs[0]) dv.place();
  };
  return {
    meshes: data.meshes,
    sim: data.sim,
    config: slice1Config,
    hidden,
    missing,
    attributes: checkAttributes(data.meshes),
    viewBeat1: () => viewBeat1(pose),
    world: soft.world,
    soft,
    tick,
    stats: () => {
      const w = pulse.driver.wave;
      return { ...soft.stats(), pulse: { vent: w[0] ?? 0, venous: w[1] ?? 0, breath: w[2] ?? 0 } };
    },
    pulse,
    drive: dv,
    followRUL: follow?.follow ?? null,
    debugPull: soft.debugPull,
    grasp: {
      close: (p) => {
        gs[0] = 1;
        dv.reset();
        return g.close(px(p, 0), px(p, 1), px(p, 2));
      },
      moveTo: (p) => g.moveTo(px(p, 0), px(p, 1), px(p, 2)),
      pull: (deg) => {
        gs[0] = 1;
        dv.reset();
        return g.pull(deg);
      },
      open: () => {
        g.open();
        gs[0] = 0;
      },
      showInstrument: (portId) => {
        show.port = portId;
        if (!portId) window.__sim.m4?.inst.show(null);
      },
      get held() {
        return g.held;
      },
      get fraction() {
        return g.fraction;
      },
      get clamped() {
        return g.clamped;
      },
    },
  };
}
