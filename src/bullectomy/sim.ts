// The operation itself: state, one time step, and the actions a user can take. No DOM here (ui.ts reads the state).
import { Plane, Raycaster, Vector2, Vector3 } from 'three';
import type { Group } from 'three';
import { bull } from './config';
import type { ViewName } from './config';
import { createContact, insideChest } from './contact';
import type { PoseMix } from './contact';
import type { BullectomyGeo, TissueName } from './geometry';
import { blend, clamp, ease, lerp } from './maths';
import type { BullScene } from './scene';
import { MESSAGES } from './text';
import type { Tone } from './text';

export type ToolName = 'grasp' | 'staple' | 'scope';

/** Order of the operation. */
export const Phase = { Lift: 0, FirstFiring: 1, FirstOpen: 2, SecondFiring: 3, Divided: 4 } as const;
export type Phase = (typeof Phase)[keyof typeof Phase];

const { rules, contact: C, views, camera: camCfg, input, text } = bull;
const RAD = Math.PI / 180;
const DOLLY_LOOK = 0.4;
const STAPLER_PARKED = -0.105; // along u, well clear of the lung
const STAPLER_BLOCKED = -0.034; // may not pass further until the apex is held and lifted
const STAPLER_RELOAD = -0.044; // pulled back past here = new cartridge
const STAPLER_START_H = 0.004;
const JAW_OPEN = 24; // grasper, degrees
const JAW_NEAR = 20;
const JAW_CLOSED = 11;
const PULL_LIMIT = 0.02;
const SHADOW_LENGTH = 0.12;
/** The grasp point sits inside the lung in the data; jaws land on the surface above it until it is lifted. */
const SURFACE = new Vector3(-0.006, 0.003, 0.016);
const PARKED_GRASPER = new Vector3(0.3, 0.046, 1.15);
const CUT_ONE: readonly TissueName[] = [
  'remnant_cap',
  'wedge_cap',
  'staples_w1',
  'staples_r1',
  'blood_w1',
  'blood_r1',
];
const CUT_TWO: readonly TissueName[] = ['staples_w2', 'staples_r2', 'blood_w2', 'blood_r2'];

function initialState() {
  return {
    tool: 'grasp' as ToolName,
    view: 'work' as ViewName,
    phase: Phase.Lift as Phase,
    t: 0,
    clock: 0,
    running: false,
    done: false,
    doneAt: 0,
    dividedAt: 0,
    // grasper and apex
    held: false,
    grip: 0,
    jaw: JAW_OPEN,
    lift: 0, // 0 … 1
    liftV: 0,
    pull: new Vector3(),
    pullV: new Vector3(),
    free: new Vector3(), // freed wedge
    tip: new Vector3(0.33, 0.02, 1.135),
    depth: 0, // wheel: grasper in / out
    tension: 0,
    peak: 0,
    // stapler: across = along u, height = along a from the planned line
    across: -0.1,
    height: 0.01,
    opening: C.jawOpenDeg as number,
    near: 0, // tissue follows the stapler jaws
    shut: false,
    clamp: 0,
    fire: 0,
    firing: false,
    fired: false,
    slide: 0,
    loaded: true,
    opened: 0, // cut edges springing apart after each firing
    deviations: [] as number[], // mm
    // scope
    yaw: 0,
    pitch: 0,
    dolly: 0,
  };
}
export type BullState = ReturnType<typeof initialState>;

export interface Results {
  seconds: number;
  firings: number;
  peak: number;
  deviationMm: number;
}

export function createSim(geo: BullectomyGeo, s: BullScene) {
  const { uniforms: U, camera, tissue, stapler, grasper } = s;
  const { key } = geo;
  const vec = (v: readonly [number, number, number]): Vector3 => new Vector3(v[0], v[1], v[2]);
  const P0 = vec(key.P0);
  const a = vec(key.a);
  const u = vec(key.u);
  const vv = vec(key.vv);
  const down = vv.clone().negate();
  const grasp = key.grasp.map(vec);
  const graspOf = (pose: number): Vector3 => grasp[pose] as Vector3;
  const port = vec(bull.graspPort);
  const liftDir = graspOf(2).clone().sub(graspOf(0));
  const liftLength = liftDir.length();
  liftDir.normalize();

  const st = initialState();
  const mix: PoseMix = { a: 0, b: 1, t: 0 };
  const contact = createContact(geo, U, mix);
  const morphing = Object.values(tissue).filter((m) => m.poses > 1);
  /** Pointer in the round picture, −1 … 1; `inside` false = the tool parks itself. */
  const pointer = { x: 0.1, y: -0.1, inside: false };
  const flash = { text: '', tone: '' as Tone, left: 0 };

  // Scratch objects: nothing is allocated per frame.
  const tmp = new Vector3();
  const tmp2 = new Vector3();
  const target = new Vector3();
  const gp = new Vector3();
  const gs = new Vector3();
  const axis = new Vector3();
  const back = new Vector3();
  const aim = new Vector3();
  const lid = new Vector3();
  const fx = new Vector3();
  const fy = new Vector3();
  const fz = new Vector3();
  const forward = new Vector3();
  const right = new Vector3();
  const up = new Vector3();
  const eyeWant = new Vector3();
  const lookWant = new Vector3();
  const eye = new Vector3();
  const look = new Vector3();
  const ray = new Raycaster();
  const plane = new Plane();
  const ndc = new Vector2();
  let cameraSet = false;
  const gapG = { lo: -0.0004, loSlope: 0, hi: 0.0004, hiSlope: 0 };
  const tisG = { half: 0.012, line: [0, 0] as readonly [number, number], weight: 0 };
  const shapeG = { width: 0.004, soft: 0.0085, hinge: 0.025, tuck: 0 };
  const gapS = { lo: 0.0003, loSlope: 0, hi: 0.0008, hiSlope: 0 };
  const tisS = { half: 0, line: [0, 0] as readonly [number, number], weight: 0 };
  const shapeS = { width: 0.0062, soft: 0.0055, hinge: 0.064, tuck: 0 };
  const CENTRED = [0, 0] as const;

  const setMix = (p: number, q: number, t: number): void => {
    mix.a = p;
    mix.b = q;
    mix.t = t;
  };
  function updateMix(): void {
    if (st.phase === Phase.Lift) {
      if (st.lift < 0.5) setMix(0, 1, st.lift * 2);
      else setMix(1, 2, st.lift * 2 - 1);
    } else if (st.phase === Phase.FirstFiring) setMix(2, 3, ease(st.clamp));
    else if (st.phase === Phase.FirstOpen) {
      if (st.clamp > 0 || st.shut) setMix(4, 5, ease(st.clamp));
      else setMix(3, 4, ease(st.opened));
    } else if (st.phase === Phase.SecondFiring) setMix(4, 5, ease(st.clamp));
    else setMix(5, 6, ease(st.opened));
  }
  /** Grasp point on the lung now (inside the tissue). */
  function graspPoint(out: Vector3): Vector3 {
    updateMix();
    return out.copy(graspOf(mix.a)).lerp(graspOf(mix.b), mix.t);
  }
  /** Where the jaws sit: on the surface until the apex is lifted. */
  function graspSurface(out: Vector3): Vector3 {
    return graspPoint(out).addScaledVector(SURFACE, st.phase === Phase.Lift ? 1 - ease(st.lift * 1.6) : 0);
  }
  const canGrasp = (): boolean => st.tip.distanceTo(graspSurface(tmp2)) < rules.graspRadius;
  const reach = (): number => (st.phase < Phase.FirstOpen ? rules.firstReach : rules.secondReach);
  const lifted = (): boolean => st.lift >= rules.liftNeeded;
  const inPlace = (): boolean =>
    st.held &&
    st.loaded &&
    (st.phase === Phase.Lift ? lifted() : st.phase === Phase.FirstOpen && st.opened >= 1) &&
    st.across > reach() - rules.reachSlack &&
    Math.abs(st.height) < rules.lineTolerance;

  function say(textLine: string, tone: Tone = ''): void {
    flash.text = textLine;
    flash.tone = tone;
    flash.left = text.flashS;
  }
  function setTool(t: ToolName): void {
    if (st.shut && t === 'grasp') return say(MESSAGES.openFirst, 'warn');
    st.tool = t;
  }

  function closeStapler(): void {
    if (!st.held) return say(MESSAGES.graspFirst, 'warn');
    if (st.phase === Phase.Lift && !lifted()) return say(MESSAGES.liftHigher, 'warn');
    if (!st.loaded) return say(MESSAGES.reload, 'warn');
    if (st.across <= reach() - rules.reachSlack) return say(MESSAGES.passFurther, 'warn');
    if (st.height >= rules.lineTolerance) return say(MESSAGES.tooClose, 'bad');
    if (st.height <= -rules.lineTolerance) return say(MESSAGES.tooLow, 'warn');
    st.deviations.push(Math.abs(st.height) * 1000);
    st.shut = true;
    st.fire = 0;
    st.clamp = 0;
    if (st.phase === Phase.Lift) {
      st.phase = Phase.FirstFiring;
      st.lift = 1;
    } else st.phase = Phase.SecondFiring;
  }
  function openStapler(): void {
    if (st.slide > 0.03) return; // slider still returning
    st.shut = false;
    st.fired = false;
    st.loaded = false;
    st.opened = 0;
    st.clamp = 0;
    if (st.phase === Phase.FirstFiring) st.phase = Phase.FirstOpen;
    else {
      st.phase = Phase.Divided;
      st.dividedAt = st.t;
    }
  }
  function useGrasper(): void {
    if (st.held) {
      if (st.phase === Phase.Lift) {
        st.held = false;
        st.pullV.set(0, 0, 0);
      } else if (st.phase === Phase.Divided) say(MESSAGES.liftClear);
      else say(MESSAGES.keepHold, 'warn');
    } else if (canGrasp()) {
      st.held = true;
      graspSurface(st.tip);
    } else say(MESSAGES.moveOntoLung, 'warn');
  }
  /** The one action button: press (true) and release (false). */
  function act(pressed: boolean): void {
    if (st.done) return;
    if (pressed) st.running = true;
    if (st.tool === 'scope') return;
    if (st.tool === 'grasp') {
      if (pressed) useGrasper();
    } else if (st.shut && !st.fired) st.firing = pressed;
    else if (!pressed) return;
    else if (st.fired) openStapler();
    else closeStapler();
  }

  /** Pointer ray → plane through p facing the camera, moved `depth` along the view. Result in `target`. */
  function pointAt(p: Vector3, depth: number): void {
    camera.getWorldDirection(forward);
    aim.copy(p).addScaledVector(forward, depth);
    plane.setFromNormalAndCoplanarPoint(forward, aim);
    ray.setFromCamera(ndc.set(pointer.x, pointer.y), camera);
    if (!ray.ray.intersectPlane(plane, target)) target.copy(p);
  }

  /** Tool matrix: tip position, pointing direction (tool −z) and which way its top faces. */
  function place(g: Group, tip: Vector3, dir: Vector3, top: Vector3): void {
    fz.copy(dir).negate().normalize();
    fy.copy(top).addScaledVector(fz, -top.dot(fz)).normalize();
    fx.crossVectors(fy, fz);
    g.matrix.makeBasis(fx, fy, fz).setPosition(tip);
    g.matrixWorldNeedsUpdate = true;
  }

  function stepCamera(dt: number): void {
    const v = views[st.view];
    const k = blend(5, dt);
    eyeWant.fromArray(v.pos);
    lookWant.fromArray(v.look);
    if (st.view === 'close') {
      // follow the apex up
      const l = st.phase === Phase.Lift ? ease(st.lift) : 1;
      eyeWant.x -= 0.014 * l;
      eyeWant.z += 0.004 * l;
      lookWant.z += 0.014 * l;
    }
    if (!cameraSet) {
      eye.copy(eyeWant);
      look.copy(lookWant);
      cameraSet = true;
    }
    forward.copy(lookWant).sub(eyeWant);
    const distance = forward.length();
    right.crossVectors(forward, camera.up).normalize();
    up.crossVectors(right, forward).normalize();
    forward.normalize();
    if (st.tool === 'scope' && pointer.inside) {
      st.yaw = lerp(st.yaw, clamp(pointer.x, -1, 1) * 0.3, k * 0.6);
      st.pitch = lerp(st.pitch, clamp(pointer.y, -1, 1) * 0.26, k * 0.6);
    }
    eyeWant
      .addScaledVector(forward, st.dolly)
      .addScaledVector(right, st.yaw * -0.025)
      .addScaledVector(up, 0.0004 * Math.sin(st.t * 1.7)); // hand tremor
    lookWant
      .addScaledVector(forward, st.dolly * DOLLY_LOOK)
      .addScaledVector(right, st.yaw * distance)
      .addScaledVector(up, st.pitch * distance + 0.0004 * Math.sin(st.t * 1.2));
    eye.lerp(eyeWant, k);
    look.lerp(lookWant, k);
    camera.position.copy(eye);
    camera.lookAt(look);
    camera.updateMatrixWorld();
    U.uEye.value.copy(eye);
    U.uL.value.copy(eye).addScaledVector(up, camCfg.lightOffset);
  }

  function freeGrasper(dt: number, active: boolean, k: number): void {
    if (active) pointAt(graspSurface(gs), st.depth);
    else target.copy(PARKED_GRASPER);
    graspPoint(gp); // refreshes the pose mix that contact reads
    contact.glide(st.tip, target, k);
    // the released apex falls back
    st.liftV += (-st.lift * 38 - st.liftV * 7) * dt;
    st.lift = clamp(st.lift + st.liftV * dt);
    st.pullV.addScaledVector(st.pull, -120 * dt).multiplyScalar(Math.exp(-dt * 7));
    st.pull.addScaledVector(st.pullV, dt);
    st.jaw = lerp(st.jaw, active && canGrasp() ? JAW_NEAR : JAW_OPEN, k);
    st.tension = lerp(st.tension, 0, k);
  }

  function holdingGrasper(dt: number, active: boolean, k: number): void {
    let want = 0;
    tmp.set(0, 0, 0); // extra pull beyond the pose
    if (active) {
      graspPoint(gp);
      pointAt(gp, st.depth);
      if (st.phase === Phase.Lift) {
        tmp.copy(target).sub(graspOf(0));
        const along = tmp.dot(liftDir) / liftLength;
        st.liftV += ((clamp(along) - st.lift) * 70 - st.liftV * 13) * dt;
        st.lift = clamp(st.lift + st.liftV * dt);
        tmp.addScaledVector(liftDir, -clamp(along, -0.2, 1) * liftLength);
      } else if (st.phase === Phase.Divided && st.opened >= 1) {
        tmp.copy(target).sub(graspOf(6));
        tmp.set(clamp(tmp.x, -0.04, 0.02), clamp(tmp.y, -0.035, 0.034), clamp(tmp.z, -0.012, 0.022));
        st.free.lerp(tmp, blend(7, dt));
        tmp.set(0, 0, 0);
      } else tmp.copy(target).sub(gp);
    }
    if (st.phase < Phase.Divided) {
      want = tmp.length();
      if (want > 1e-6) tmp.multiplyScalar((PULL_LIMIT * Math.tanh(want / PULL_LIMIT)) / want);
      tmp.z = Math.min(tmp.z, C.maxLift);
      if (st.phase > Phase.Lift) tmp.multiplyScalar(0.45);
      tmp.multiplyScalar(1 - 0.8 * ease(st.shut ? st.clamp : 0));
    }
    st.pullV.addScaledVector(tmp.sub(st.pull), 190 * dt).multiplyScalar(Math.exp(-dt * 15));
    st.pull.addScaledVector(st.pullV, dt);
    st.jaw = lerp(st.jaw, JAW_CLOSED, k);
    graspSurface(st.tip).add(st.pull);
    const divided = st.phase === Phase.Divided;
    if (divided) st.tip.add(st.free);
    const share = st.phase > Phase.Lift && !divided ? 0.45 : 1;
    const base = st.phase === Phase.Lift ? 0.12 * st.lift : 0.12;
    st.tension = lerp(st.tension, divided ? 0 : clamp((want / 0.045) * share + base), k);
    st.peak = Math.max(st.peak, st.tension);
    contact.relaxNormal();
  }

  function stepGrasper(dt: number): void {
    const active = st.tool === 'grasp' && pointer.inside;
    const k = blend(14, dt);
    if (st.held) holdingGrasper(dt, active, k);
    else freeGrasper(dt, active, k);
    const divided = st.phase === Phase.Divided;
    U.uPull.value.copy(st.pull);
    U.uMove.value.copy(st.free);
    U.uFree.value = divided ? ease(st.opened) : 0;
    st.grip = lerp(st.grip, st.held ? 1 : 0, blend(10, dt));
    insideChest(st.tip);
    axis.copy(st.tip).sub(port).normalize();
    tmp.copy(st.tip).addScaledVector(axis, lerp(0.002, 0.004, st.grip));
    place(grasper.group, tmp, axis, down);
    const half = (st.jaw / 2) * RAD;
    grasper.upper.rotation.x = -half;
    grasper.lower.rotation.x = half;
    U.uS0a.value.copy(st.tip);
    U.uS0b.value.copy(st.tip).addScaledVector(axis, -SHADOW_LENGTH);
    const hold = st.grip * (st.phase === Phase.Lift ? ease(st.lift * 1.6) : 1);
    const m = grasper.group.matrix;
    gapG.hiSlope = Math.tan(half);
    gapG.loSlope = -gapG.hiSlope;
    tisG.line = divided ? CENTRED : contact.midline(m, graspSurface(tmp2).add(st.pull));
    tisG.weight = hold * (divided ? 1 - ease(st.opened * 2) : 1);
    contact.jaws(0, m, gapG, tisG, shapeG);
    contact.press(0, m, lerp(0, 0.03, hold), divided ? 0 : 0.0032, 0.009);
  }

  function runClosedStapler(dt: number): void {
    st.clamp = clamp(st.clamp + dt / 0.55);
    st.opening = lerp(C.jawOpenDeg, 0, ease(st.clamp));
    st.height = lerp(st.height, 0, blend(8, dt));
    st.across = lerp(st.across, reach() - 0.002, blend(8, dt));
    if (st.fired) st.slide = clamp(st.slide - dt / 0.6);
    else {
      if (st.firing && st.clamp >= 1) {
        st.fire = clamp(st.fire + dt / rules.fireSeconds);
        if (st.fire >= 1) {
          st.fired = true;
          st.firing = false;
        }
      }
      st.slide = st.fire;
    }
    const first = st.phase === Phase.FirstFiring;
    const cut = st.fire > 0 ? lerp(first ? -0.046 : key.cutY, first ? key.cutY : 0.02, st.fire) : -1;
    U.uCutY.value = Math.max(U.uCutY.value, cut);
  }
  function moveOpenStapler(dt: number): void {
    const active = st.tool === 'staple' && pointer.inside;
    let across = STAPLER_PARKED;
    let height = STAPLER_START_H;
    if (active) {
      pointAt(P0, 0);
      tmp.copy(target).sub(P0);
      const free = st.held && (lifted() || st.phase > Phase.Lift);
      across = clamp(tmp.dot(u) + 0.002, STAPLER_PARKED, free ? reach() : STAPLER_BLOCKED);
      height = clamp(tmp.dot(a), -0.022, 0.03);
      if (across > reach() - 0.012 && Math.abs(height) < 0.01) height *= 0.45; // eases onto the planned line
    }
    if (st.phase === Phase.Divided && st.opened < 0.7) across = st.across;
    const k = blend(active ? 9 : 4, dt);
    st.across = lerp(st.across, across, k);
    st.height = lerp(st.height, height, k);
    if (!st.loaded && st.across < STAPLER_RELOAD && st.phase === Phase.FirstOpen) {
      st.loaded = true;
      say(MESSAGES.loaded);
    }
    st.opening = lerp(st.opening, C.jawOpenDeg, blend(6, dt));
  }
  function stepStapler(dt: number): void {
    if (st.shut) runClosedStapler(dt);
    else {
      moveOpenStapler(dt);
      if (st.phase === Phase.FirstOpen || st.phase === Phase.Divided) st.opened = clamp(st.opened + dt / 0.9);
    }
    const open = st.opening / C.jawOpenDeg;
    back
      .copy(vv)
      .multiplyScalar(0.0085 * open)
      .addScaledVector(a, st.height);
    tmp.copy(P0).addScaledVector(u, st.across).add(back);
    axis
      .copy(u)
      .addScaledVector(a, 0.1)
      .addScaledVector(vv, 0.05 * open);
    lid.copy(down).addScaledVector(a, 0.18);
    place(stapler.group, tmp, axis, lid);
    U.uS1a.value.copy(tmp);
    U.uS1b.value.copy(tmp).addScaledVector(u, -SHADOW_LENGTH);
    const follows = st.held && st.phase < Phase.Divided && (st.phase > Phase.Lift || lifted());
    st.near = lerp(st.near, follows ? 1 : 0, blend(9, dt));
    const m = stapler.group.matrix;
    gapS.hiSlope = Math.tan(st.opening * RAD);
    tisS.half = lerp(0.0178, 0.0016, st.shut ? ease(st.clamp) : 0);
    tisS.line = contact.midline(m, P0);
    tisS.weight = st.near;
    shapeS.tuck =
      st.phase >= Phase.FirstOpen
        ? ease(st.phase === Phase.FirstOpen ? st.opened : 1) + ease((st.across - 0.01) / 0.018)
        : 0;
    contact.jaws(1, m, gapS, tisS, shapeS);
    contact.press(1, m, lerp(0, 0.066, st.near), 0.0062, 0.016);
    stapler.anvil.rotation.x = st.opening * RAD;
    stapler.slider.position.z = -0.006 - 0.048 * ease(st.slide);
  }

  function stepLook(dt: number): void {
    updateMix();
    for (const m of morphing) m.bind(mix.a, mix.b);
    U.uMix.value = mix.t;
    const one = st.fire > 0 || st.phase >= Phase.FirstOpen;
    const two = st.phase > Phase.SecondFiring || (st.phase === Phase.SecondFiring && st.fire > 0);
    for (const n of CUT_ONE) tissue[n].mesh.visible = one;
    for (const n of CUT_TWO) tissue[n].mesh.visible = two;
    const k = blend(14, dt);
    const guide =
      st.tool === 'staple' &&
      !st.shut &&
      st.held &&
      (st.phase === Phase.Lift || st.phase === Phase.FirstOpen);
    U.uGlow.value = lerp(U.uGlow.value, guide ? 1 : 0, k);
    U.uGlowOK.value = lerp(U.uGlowOK.value, inPlace() ? 1 : 0, k);
    const first = st.phase < Phase.FirstOpen;
    U.uGy0.value = first ? -0.055 : key.cutY;
    U.uGy1.value = first ? key.cutY : 0.03;
  }

  function step(dt: number): void {
    st.t += dt;
    if (st.running && !st.done) st.clock += dt;
    U.uT.value = st.t;
    const beat = (st.t * 1.15) % 1;
    U.uBeat.value = Math.exp(-(((beat - 0.12) / 0.06) ** 2)) + 0.5 * Math.exp(-(((beat - 0.34) / 0.08) ** 2));
    stepCamera(dt);
    stepGrasper(dt);
    stepStapler(dt);
    stepLook(dt);
    if (st.phase === Phase.Divided) {
      if (st.dividedAt && st.t - st.dividedAt > text.autoGraspS) {
        st.dividedAt = 0;
        if (!st.done && st.tool !== 'grasp') {
          setTool('grasp');
          pointer.inside = false; // the wedge waits until the user moves the pointer
        }
      }
      if (st.opened >= 1 && !st.done && st.free.length() > rules.freeDistance) {
        st.done = true;
        st.doneAt = st.t;
      }
    }
    flash.left -= dt;
  }

  function reset(): void {
    const { view } = st;
    Object.assign(st, initialState(), { view });
    U.uCutY.value = -1;
    U.uFree.value = 0;
    flash.left = 0;
  }
  function results(): Results {
    const n = st.deviations.length;
    return {
      seconds: st.clock,
      firings: n,
      peak: st.peak,
      deviationMm: n ? st.deviations.reduce((x, y) => x + y, 0) / n : 0,
    };
  }
  return {
    state: st,
    pointer,
    flash,
    step,
    act,
    setTool,
    setView(v: ViewName): void {
      st.view = v;
      st.dolly = st.yaw = st.pitch = 0;
    },
    /** Wheel: + = in. Moves the grasper along the view, or the scope for the other tools. */
    wheel(dir: number): void {
      if (st.tool === 'grasp')
        st.depth = clamp(st.depth + dir * input.graspDepthStep, -input.graspDepthMax, input.graspDepthMax);
      else st.dolly = clamp(st.dolly + dir * input.dollyStep, input.dollyMin, input.dollyMax);
    },
    reset,
    results,
    canGrasp,
    inPlace,
    lifted,
    graspPoint,
    /** Staple-line frame, for tests and aiming helpers. */
    line: { P0, a, u },
  };
}
export type Sim = ReturnType<typeof createSim>;
