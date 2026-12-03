// T1135 (ROUND_4 §5): the app's own grasper drives the slice-1 grasp (flag on only). Three small bridges:
// 1. Picking: the app picker is built from the base model at load, and the v10 middle lobe it knows is hidden under
//    the flag (lockHidden), so a click on the visible bo_lobe_RML found no lobe ("place" toast). pick() is wrapped so a
//    nearer hit on bo_lobe_RML answers as the app's middle-lobe target (click time only).
// 2. Grip: while the hand's grasper grips that target (m4.gripTip) or a grasper left holding in a port (heldTip),
//    the slice grasp closes at the clicked lobe point; opening (Release / Shift+G / Esc) opens it (eased, grasp.ts).
//    The app's own tip cannot carry the pull: during a retraction it rides a vertex of the v10 lobe, whose morphs are
//    never updated while it is hidden (updateMorphs skips hidden meshes, §6.10), so it stays still. The same drag
//    (left button held, the app's retraction input) moves the jaw target in the view plane through the grasp point,
//    1:1 with the cursor on screen; a grasper left holding (G) keeps the pose.
// 3. Look: the shared shader grasp offset (retract.ts) no longer displaces bo_lobe_RML (its own uniform, zero), and
//    the in-hand grasper is drawn at the slice jaw, shaft through its port, so it stays on the simulated tissue.
import { MathUtils, Raycaster, Vector2, Vector3 } from 'three';
import type {
  Camera,
  Intersection,
  Material,
  Mesh,
  Object3D,
  PerspectiveCamera,
  WebGLProgramParametersWithUniforms,
} from 'three';
import type { PickHit } from '../scene/picking';
import type { Slice1Grasp } from './grasp';
import { slice1Config } from './slice1.config';

const D = slice1Config.drive;

/** Load time, before warm-up: bo_lobe_RML's opaque + transparent variants read their own zero grasp offset (same
 *  program: the cache key is kept, only the uniform object differs). */
export function shieldFromAppGrasp(lobe: Mesh, proxies: Object3D): number {
  const zero = { value: new Vector3() };
  const mats = new Set<Material>([lobe.material as Material]);
  for (const p of proxies.children)
    if ((p as Mesh).geometry === lobe.geometry) mats.add((p as Mesh).material as Material);
  for (const m of mats) {
    const base = m.onBeforeCompile.bind(m);
    const key = m.customProgramCacheKey();
    m.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer) => {
      base(shader, renderer);
      shader.uniforms.uGraspOffset = zero;
    };
    m.customProgramCacheKey = () => key;
  }
  return mats.size;
}

export interface DriveGrasp {
  /** Per frame, before the world steps (not while a script drives the grasp). */
  feed: () => void;
  /** After the step: the in-hand grasper drawn at the slice jaw while it holds. */
  place: () => void;
  /** 0 none · 1 hand grip · 2 grasper held in a port. */
  readonly source: number;
  /** A script took over (grasp.close / pull): forget the app's grip without opening. */
  reset: () => void;
}

const tip = new Vector3();
const anchor = new Vector3();
const off = new Vector3();
const jawV = new Vector3();
const shaftV = new Vector3();
const camR = new Vector3();
const camU = new Vector3();
const camF = new Vector3();
const AXIS_Z = new Vector3(0, 0, 1);
const ndc = new Vector2();

export function installDriveGrasp(g: Slice1Grasp, lobe: Mesh): DriveGrasp {
  const rc = new Raycaster();
  rc.firstHitOnly = true;
  const hits: Intersection[] = [];
  const own: PickHit = { nodeName: D.appTarget, point: new Vector3(), normal: new Vector3(), distance: 0 };
  const picked = new Vector3();
  // [0] picker + pointer wired · [1] source last frame · [2] the close took (nodes held > 0) · [3] a lobe point picked
  const st = new Uint8Array(4);
  // [0] last x · [1] last y · [2] pending dx · [3] pending dy (CSS px, left-button drags while the hand grips)
  const ptr = new Float64Array(4);
  let canvas: HTMLCanvasElement | null = null;

  const onMove = (e: PointerEvent): void => {
    const dx = e.clientX - (ptr[0] ?? 0);
    const dy = e.clientY - (ptr[1] ?? 0);
    ptr[0] = e.clientX;
    ptr[1] = e.clientY;
    if (st[1] !== 1 || !st[2] || (e.buttons & 1) === 0) return;
    ptr[2] = (ptr[2] ?? 0) + dx;
    ptr[3] = (ptr[3] ?? 0) + dy;
  };

  const wire = (): void => {
    const picker = window.__sim.m3?.picker;
    canvas = document.querySelector('canvas');
    if (!picker || !canvas) return;
    st[0] = 1;
    canvas.addEventListener('pointermove', onMove);
    const pick = picker.pick.bind(picker);
    picker.pick = (x: number, y: number, camera: Camera, raw?: boolean): PickHit | null => {
      const r = pick(x, y, camera, raw);
      if (!lobe.visible) return r;
      lobe.geometry.computeBoundingSphere(); // skinned on the CPU: the load-time sphere is stale (click time only)
      rc.setFromCamera(ndc.set(x, y), camera);
      lobe.raycast(rc, hits);
      let h: Intersection | null = null;
      for (const c of hits) if (!h || c.distance < h.distance) h = c;
      hits.length = 0;
      if (!h || (r && r.distance <= h.distance)) return r;
      const out = r ?? own;
      out.nodeName = D.appTarget;
      out.point.copy(h.point);
      out.distance = h.distance;
      if (h.face) out.normal.copy(h.face.normal).transformDirection(lobe.matrixWorld);
      picked.copy(h.point);
      st[3] = 1;
      return out;
    };
  };

  /** Pending drag px → world offset in the view plane at the grasp point's depth (m per px from fov / zoom). */
  const applyDrag = (): void => {
    const dx = ptr[2] ?? 0;
    const dy = ptr[3] ?? 0;
    ptr[2] = ptr[3] = 0;
    const cam = window.__sim.rig?.camera as PerspectiveCamera | undefined;
    if (!cam || !canvas || (dx === 0 && dy === 0)) return;
    const e = cam.matrixWorld.elements;
    camR.set(e[0] ?? 1, e[1] ?? 0, e[2] ?? 0);
    camU.set(e[4] ?? 0, e[5] ?? 1, e[6] ?? 0);
    camF.set(-(e[8] ?? 0), -(e[9] ?? 0), -(e[10] ?? 1));
    jawV.subVectors(anchor, cam.position);
    const depth = Math.max(cam.near, jawV.dot(camF));
    const mpp =
      (2 * depth * Math.tan(MathUtils.degToRad(cam.fov) / 2)) / (cam.zoom * Math.max(1, canvas.clientHeight));
    off.addScaledVector(camR, dx * mpp * D.dragGain).addScaledVector(camU, -dy * mpp * D.dragGain);
    off.clampLength(0, D.maxOffsetM);
  };

  const drive: DriveGrasp = {
    feed() {
      if (!st[0]) wire();
      const m4 = window.__sim.m4;
      let src = m4?.gripTip(tip) === D.appTarget ? 1 : 0;
      if (!src && m4?.walk.heldTip(null, tip)) src = 2;
      if (src && !st[1]) {
        anchor.copy(src === 1 && st[3] ? picked : tip); // the hand closes where the lobe was clicked
        off.set(0, 0, 0);
        ptr[2] = ptr[3] = 0;
        st[2] = g.close(anchor.x, anchor.y, anchor.z) > 0 ? 1 : 0;
      } else if (src && st[2]) {
        // A limit stops the jaw: restart the drag from where it stands (no dead travel when the cursor turns back).
        if (g.clamped) off.set(g.jaw[0] ?? 0, g.jaw[1] ?? 0, g.jaw[2] ?? 0).sub(anchor);
        if (src === 1) applyDrag();
        jawV.copy(anchor).add(off);
        g.moveTo(jawV.x, jawV.y, jawV.z);
      } else if (!src && st[1] && st[2]) {
        g.open();
        st[2] = 0;
      }
      st[1] = src;
    },
    place() {
      if (st[1] !== 1 || !st[2] || !g.held) return;
      const sim = window.__sim;
      const inst = sim.m4?.inst;
      const id = sim.m4?.occupancy.activePort;
      const ports = sim.m3?.scope.ports ?? [];
      let port = null;
      for (const p of ports) if (p.id === id) port = p; // no per-frame closure
      if (!inst || !port) return;
      const tool = inst.tools.grasper;
      jawV.set(g.jaw[0] ?? 0, g.jaw[1] ?? 0, g.jaw[2] ?? 0);
      shaftV.subVectors(jawV, port.pleura).normalize();
      tool.position.copy(jawV);
      tool.quaternion.setFromUnitVectors(AXIS_Z, shaftV);
    },
    get source() {
      return st[1] ?? 0;
    },
    reset() {
      st[1] = 0;
      st[2] = 0;
    },
  };
  return drive;
}
