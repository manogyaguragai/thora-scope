// Slice 1 (T1101–T1103): the slice-1 soft-body runtime. Builds the XPBD world (lobe tets + vessel / bronchus rods;
// T1105 adds the grasp to the same world), the colliders and the render skins once at load; tick(now) runs per
// frame (flag on only). T1121: the v1 pleura cloth (cloth.ts / skinPleura.ts) only with sim.pleura.enabled (off: data
// v2 has no sheet; bo_pleura is static and GPU-pulsed).
// buildSoftCore() takes plain arrays so the unit tests run it headless; installSoft() wires it to the bo_* meshes.
import { BufferAttribute, DynamicDrawUsage } from 'three';
import type { Mesh } from 'three';
import { LobeColliders, type ColliderSource } from './colliders';
import type { SimS1, SimS1WithSheet } from './load';
import { slice1Config, type Slice1Mesh } from './slice1.config';
import { LobeSkin } from './skinLobe';
import type { StrainWarning } from '../ui/strainWarning';
import {
  buildPleura,
  pleuraCapacity,
  rebasePleura,
  setPleuraPin,
  updatePleuraStretch,
  type PleuraBody,
} from './cloth';
import { buildRods, rodsCapacity, setRoot, updateStretch, type RodBody } from './rods';
import { PleuraSkin } from './skinPleura';
import { RodSkin } from './skinRods';
import { buildGrasp, type Slice1Grasp } from './grasp';
import { buildLobe, lobeCapacity, type LobeBody } from './tets';
import { XpbdWorld } from './xpbd';

type SimCfg = (typeof slice1Config)['sim'];

export interface SoftStats {
  /** Solver ms (colliders + world step) of the last frame that stepped, mean / p95 / worst over the window. */
  solverMsLast: number;
  solverMsMean: number;
  solverMsP95: number;
  solverMsWorst: number;
  /** Skin update ms (last frame). */
  skinMsLast: number;
  substepsLast: number;
  substepHz: number;
  iterations: number;
  frames: number;
  collisionQueriesLast: number;
  nodes: number;
  tets: number;
  distance: number;
  volume: number;
  targets: number;
  surfaceNodes: number;
  softVolume: number;
  skinOutside: number;
  /** T1102 rods: particles, live stretch per rod (arc / rest), vessel limit flag + reason. */
  rodParticles: number;
  stretch: Record<string, number>;
  limitHit: boolean;
  limitReason: string | null;
  /** T1103 pleura (v1 cloth; 0 / 1 / false with sim.pleura.enabled off): sheet nodes, solved stretch / bend
   *  constraints, max edge stretch, own limit flag. */
  pleuraNodes: number;
  pleuraStretchRows: number;
  pleuraBendRows: number;
  pleuraStretch: number;
  /** Max stretch of the kinematic edges joining two bodies (diagnostic; the solver cannot act on them). */
  pleuraGlueStretch: number;
  pleuraLimitHit: boolean;
  /** T1105 grasp: reflection fraction, nodes held, stopped at a limit. */
  reflection: number;
  graspHeld: number;
  graspClamped: boolean;
  /** T1125: lobe surface p99 stretch, whole-lobe best-fit turn (debug, deg), jaw sweep about H (deg). */
  skinStretchP99: number;
  bodyTurnDeg: number;
  jawDeg: number;
}

export interface SoftCore {
  world: XpbdWorld;
  lobe: LobeBody;
  colliders: LobeColliders;
  skin: LobeSkin;
  rods: RodBody;
  /** v1 pleura cloth; null with sim.pleura.enabled off (T1121). */
  pleura: PleuraBody | null;
  /** T1105 grasp and retract (scripted API + the app's grasper feed). */
  grasp: Slice1Grasp;
  /** First of the debug pull's reserved target slots (stands in for the grasp until T1105). */
  debugSlot: number;
  /** debugPull(node, dx, dy, dz, radius = 0): drive lobe node `node` (+ the nodes within `radius` m of it, up to
   *  debugPullMaxNodes) to rest + d (m); node < 0 releases. Returns the number of nodes held. */
  debugPull(node: number, dx?: number, dy?: number, dz?: number, radius?: number): number;
  /** Move a fixed-root rod's kinematic root (pulsation feed, T1104). */
  setRoot(rod: number, x: number, y: number, z: number): void;
  /** Move a code-1 pleura pin (sheet node index; pulsation / breath feed, T1104). No-op without the cloth. */
  setPleuraPin(node: number, x: number, y: number, z: number): void;
  /** True while a vein / artery rod is over vesselStretchLimit or a pleura edge over pleura.stretchLimit (T1105
   *  grasp stops the lobe). */
  readonly limitHit: boolean;
  /** [frames, last solver ms, last substeps, last skin ms] (typed slots: no boxing in the frame path). */
  timing: Float64Array;
  /** Advance by dt seconds: colliders → world.step (timed). Returns substeps. */
  advance(dt: number): number;
  stats(): SoftStats;
}

export function buildSoftCore(
  sim: SimS1,
  colliders: readonly ColliderSource[],
  renderPos: ArrayLike<number>,
  renderNrm: ArrayLike<number>,
  cfg: SimCfg = slice1Config.sim,
): SoftCore {
  const lc = lobeCapacity(sim, cfg.lobe);
  const rc = rodsCapacity(sim);
  const sheet = cfg.pleura.enabled ? v1Sheet(sim) : null;
  const pc = sheet ? pleuraCapacity(sheet) : { particles: 0, targets: 0 };
  const world = new XpbdWorld(
    {
      particles: lc.particles + rc.particles + pc.particles,
      distance: lc.distance + rc.distance,
      volume: lc.volume + rc.volume,
      targets: lc.targets + rc.targets + pc.targets + cfg.spareTargets,
      planesPerParticle: colliders.length,
    },
    cfg,
  );
  const lobe = buildLobe(world, sim, cfg.lobe);
  const rods = buildRods(world, sim, cfg.rods, lobe.first);
  // block after the rods' coupling block
  const pleura = sheet ? buildPleura(world, sheet, cfg.pleura, lobe, rods, Math.hypot(...cfg.gravity)) : null;
  const debugSlot = world.targetCount; // reserved from the spare slots, off until debugPull
  for (let i = 0; i < cfg.debugPullMaxNodes; i++) world.addTarget(lobe.first, cfg.debugPullCompliance);
  const grasp = buildGrasp(world, sim, lobe, cfg.grasp); // after the debug slots, from the spare ones
  const surf = Int32Array.from(lobe.surface, (i) => lobe.first + i);
  const col = new LobeColliders(colliders, world, surf, cfg.colliders);
  for (const p of surf) world.fric[p] = cfg.colliders.lobeContactFriction; // T1110
  // T1110: free sheet nodes vs the mediastinum (the lobe side is the cloth block's guard).
  const free: number[] = [];
  pleura?.attach.forEach((a, i) => a === 0 && free.push(pleura.first + i));
  const sheetCol =
    pleura &&
    new LobeColliders(
      colliders.filter((c) => cfg.pleura.collideMeshes.includes(c.name as Slice1Mesh)),
      world,
      Int32Array.from(free),
      { ...cfg.colliders, skin: cfg.pleura.collideSkin },
    );
  const skin = new LobeSkin(lobe.tets, world.pos.slice(), renderPos, renderNrm, cfg.skinCell);

  const W = cfg.statsWindow;
  const ring = new Float64Array(W);
  const acc = new Float64Array(6); // frames, last ms, substeps last, skin ms, sim time (s), pleura rebased (0/1)
  const advance = (dt: number): number => {
    const t0 = performance.now();
    grasp.pre(dt);
    col.update(world);
    sheetCol?.update(world);
    const n = world.step(dt);
    acc[4] = (acc[4] ?? 0) + n * world.h;
    if (pleura && !acc[5] && (acc[4] ?? 0) >= cfg.pleura.rebaseAfterS) {
      rebasePleura(world, pleura);
      acc[5] = 1;
    }
    if (n > 0) {
      updateStretch(world, rods, cfg.rods.vesselStretchLimit);
      if (pleura) updatePleuraStretch(world, pleura, cfg.pleura.stretchLimit, cfg.pleura.stretchPercentile);
      grasp.post(vesselLimit());
    }
    const ms = performance.now() - t0;
    if (n > 0) {
      const f = acc[0] ?? 0;
      ring[f % W] = ms;
      acc[0] = f + 1;
      acc[1] = ms;
    }
    acc[2] = n;
    return n;
  };
  const vesselLimit = (): boolean => (rods.limit[0] ?? -1) >= 0 || pleura?.limit[0] === 1;
  const limitHit = (): boolean => vesselLimit() || grasp.skinOver; // T1125: + lobe surface p99
  const stats = (): SoftStats => {
    const f = Math.min(acc[0] ?? 0, W);
    const s = Array.from(ring.subarray(0, f)).sort((a, b) => a - b);
    return {
      solverMsLast: acc[1] ?? 0,
      solverMsMean: f ? s.reduce((a, b) => a + b, 0) / f : 0,
      solverMsP95: f ? (s[Math.min(f - 1, Math.floor(f * 0.95))] ?? 0) : 0,
      solverMsWorst: f ? (s[f - 1] ?? 0) : 0,
      skinMsLast: acc[3] ?? 0,
      substepsLast: acc[2] ?? 0,
      substepHz: cfg.substepHz,
      iterations: cfg.iterations,
      frames: acc[0] ?? 0,
      collisionQueriesLast: col.lastQueries,
      nodes: lobe.count,
      tets: lobe.tets.length / 4,
      distance: world.distanceCount,
      volume: world.volumeCount,
      targets: world.targetCount,
      surfaceNodes: surf.length,
      softVolume: lobe.softVolume,
      skinOutside: skin.outside,
      rodParticles: rods.particles,
      stretch: Object.fromEntries(rods.names.map((r, i) => [r, rods.stretch[i] ?? 1])),
      limitHit: limitHit(),
      limitReason:
        rods.reasons[rods.limit[0] ?? -1] ??
        (pleura?.limit[0] ? pleura.reason : grasp.skinOver ? grasp.skinReason : null),
      pleuraNodes: pleura?.count ?? 0,
      pleuraStretchRows: pleura?.solvedStretch ?? 0,
      pleuraBendRows: pleura?.solvedBend ?? 0,
      pleuraStretch: pleura?.stretch[0] ?? 1,
      pleuraGlueStretch: pleura?.stretch[2] ?? 1,
      pleuraLimitHit: pleura?.limit[0] === 1,
      reflection: grasp.fraction,
      graspHeld: grasp.held,
      graspClamped: grasp.clamped,
      skinStretchP99: grasp.skinStretch,
      bodyTurnDeg: grasp.bodyTurnDeg,
      jawDeg: grasp.jawDeg,
    };
  };
  const rest = lobe.rest;
  const debugPull = (node: number, dx = 0, dy = 0, dz = 0, radius = 0): number => {
    for (let k = 0; k < cfg.debugPullMaxNodes; k++) world.releaseTarget(debugSlot + k);
    if (node < 0 || node >= lobe.count) return 0;
    const o = node * 3;
    const r2 = radius * radius;
    let k = 0;
    for (let i = -1; i < lobe.count && k < cfg.debugPullMaxNodes; i++) {
      const j = i < 0 ? node : i; // the picked node first
      if (i >= 0 && (j === node || radius <= 0)) continue;
      const q = j * 3;
      const ex = (rest[q] ?? 0) - (rest[o] ?? 0);
      const ey = (rest[q + 1] ?? 0) - (rest[o + 1] ?? 0);
      const ez = (rest[q + 2] ?? 0) - (rest[o + 2] ?? 0);
      if (ex * ex + ey * ey + ez * ez > r2 && j !== node) continue;
      world.setTargetParticle(debugSlot + k, lobe.first + j);
      world.setTarget(debugSlot + k++, (rest[q] ?? 0) + dx, (rest[q + 1] ?? 0) + dy, (rest[q + 2] ?? 0) + dz);
    }
    return k;
  };
  return {
    world,
    lobe,
    colliders: col,
    skin,
    rods,
    pleura,
    grasp,
    debugSlot,
    debugPull,
    setRoot: (r, x, y, z) => setRoot(world, rods, r, x, y, z),
    setPleuraPin: (i, x, y, z) => {
      if (pleura) setPleuraPin(world, pleura, i, x, y, z);
    },
    get limitHit() {
      return limitHit();
    },
    timing: acc,
    advance,
    stats,
  };
}

export interface Slice1Soft extends SoftCore {
  /** Per frame (flag on): dt from `now` (clamped), step, skin bo_lobe_RML + the rod meshes, limit warning. Paused
   *  with the app loop (hidden tab). */
  tick(now: number): void;
  rodSkins: readonly RodSkin[];
  /** null with sim.pleura.enabled off (bo_pleura static). */
  pleuraSkin: PleuraSkin | null;
}

/** The v1 pleura sheet, or a loud failure (cloth on with data that has none). */
function v1Sheet(sim: SimS1): SimS1WithSheet {
  const p = sim.pleura as Partial<SimS1WithSheet['pleura']>;
  if (!Array.isArray(p.nodes) || !Array.isArray(p.attach))
    throw new Error('[slice1] sim.pleura.enabled: sim_s1.json has no pleura sheet (v2 data)');
  return sim as unknown as SimS1WithSheet;
}

/** Rod meshes and the rods each is skinned to (contract table); frozen = left at rest (spv). */
export const ROD_MESHES: readonly { mesh: Slice1Mesh; rods: readonly string[] }[] = [
  { mesh: 'bo_veins_right', rods: ['spv', 'trunk', 'V4', 'V5'] },
  { mesh: 'bo_bronchus_rml', rods: ['stem', 'B4', 'B5'] },
  { mesh: 'bo_artery_rml', rods: ['A4', 'A5'] },
];

/** Load time: the rod skin of one mesh (rest positions = the world at build). */
export function buildRodSkin(
  core: SoftCore,
  sim: SimS1,
  rods: readonly string[],
  verts: ArrayLike<number>,
  normals: ArrayLike<number>,
  cfg: SimCfg = slice1Config.sim,
): RodSkin {
  const names = core.rods.names as readonly string[];
  const idx = rods.map((r) => names.indexOf(r));
  const frozen = idx.filter((r) => cfg.rods.kinematicRods.includes(names[r] ?? ''));
  const radius = (r: number, i: number): number => sim.rods[core.rods.names[r] ?? 'spv'].radius[i] ?? 0;
  // Joined = parent / branch (the branch root is the parent's point) or siblings on one parent point.
  const par = (r: number): string => {
    const rod = sim.rods[core.rods.names[r] ?? 'spv'];
    return rod.parent ? `${rod.parent}:${rod.parent_point ?? -1}` : '';
  };
  const joined = (a: number, b: number): boolean => {
    const na = names[a] ?? '';
    const nb = names[b] ?? '';
    const pa = par(a);
    return pa.startsWith(`${nb}:`) || par(b).startsWith(`${na}:`) || (pa !== '' && pa === par(b));
  };
  const pos = core.world.pos.slice();
  return new RodSkin(core.rods, idx, frozen, pos, verts, normals, radius, joined, cfg.rods.joinBlendM);
}

/** Load time: build the core from the bo_* meshes and skin bo_lobe_RML to it. */
export function installSoft(
  sim: SimS1,
  meshes: ReadonlyMap<Slice1Mesh, Mesh>,
  warning: Pick<StrainWarning, 'show' | 'hide'> | null = null,
  cfg: SimCfg = slice1Config.sim,
): Slice1Soft {
  const mesh = (n: Slice1Mesh): Mesh => {
    const m = meshes.get(n);
    if (!m) throw new Error(`[slice1] soft: ${n} missing`);
    return m;
  };
  const flat = (a: BufferAttribute): Float32Array => {
    const out = new Float32Array(a.count * 3);
    for (let i = 0; i < a.count; i++) out.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3);
    return out;
  };
  const sources: ColliderSource[] = cfg.colliders.meshes.map((n) => {
    const g = mesh(n).geometry;
    if (!g.index) throw new Error(`[slice1] soft: ${n} not indexed`);
    return { name: n, positions: flat(g.attributes.position as BufferAttribute), index: g.index.array };
  });
  const lobeMesh = mesh('bo_lobe_RML');
  const g = lobeMesh.geometry;
  const pos = flat(g.attributes.position as BufferAttribute);
  const nrm = flat(g.attributes.normal as BufferAttribute);
  const core = buildSoftCore(sim, sources, pos, nrm, cfg);
  // Own plain Float32 attributes the skin writes in place (swapped in at load, before the first upload).
  const outPos = new BufferAttribute(pos, 3).setUsage(DynamicDrawUsage);
  const outNrm = new BufferAttribute(nrm, 3).setUsage(DynamicDrawUsage);
  g.setAttribute('position', outPos);
  g.setAttribute('normal', outNrm);
  lobeMesh.frustumCulled = false; // deforming: the rest bounding sphere would go stale
  const rodOut = ROD_MESHES.map(({ mesh: name, rods }) => {
    const m = mesh(name);
    const rg = m.geometry;
    const rp = flat(rg.attributes.position as BufferAttribute);
    const rn = flat(rg.attributes.normal as BufferAttribute);
    const skin = buildRodSkin(core, sim, rods, rp, rn, cfg);
    const ap = new BufferAttribute(rp, 3).setUsage(DynamicDrawUsage);
    const an = new BufferAttribute(rn, 3).setUsage(DynamicDrawUsage);
    rg.setAttribute('position', ap);
    rg.setAttribute('normal', an);
    m.frustumCulled = false;
    return { skin, rp, rn, ap, an };
  });

  // v1 only: bo_pleura skinned to the sim sheet; keeps its translucent pleuraHilum material (attributes swapped, no
  // new program). Off (v2): bo_pleura stays a static mesh, pulsed on the GPU like bo_mediastinum.
  const plSkin = core.pleura
    ? skinPleuraMesh(core.pleura, core.world.pos, mesh('bo_pleura'), flat, cfg)
    : null;

  const clock = new Float64Array(1); // last `now` (ms)
  const tick = (now: number): void => {
    const last = clock[0] ?? 0;
    clock[0] = now;
    const dt = last ? Math.min(cfg.maxFrameDt, (now - last) / 1000) : 0;
    if (core.advance(dt) === 0) return;
    const t0 = performance.now();
    core.skin.update(core.world.pos, pos, nrm);
    outPos.needsUpdate = true;
    outNrm.needsUpdate = true;
    for (let i = 0; i < rodOut.length; i++) {
      const r = rodOut[i];
      if (!r) continue;
      r.skin.update(core.world.pos, r.rp, r.rn);
      r.ap.needsUpdate = true;
      r.an.needsUpdate = true;
    }
    if (plSkin) {
      plSkin.skin.update(core.world.pos, plSkin.pp, plSkin.pn);
      plSkin.pap.needsUpdate = true;
      plSkin.pan.needsUpdate = true;
    }
    core.timing[3] = performance.now() - t0;
    if (core.grasp.skinOver) warning?.show('overStretch');
    else if (core.limitHit || core.grasp.clamped) warning?.show('overPull');
    else warning?.hide(); // show / hide write the DOM only on change
  };
  return Object.assign(core, { tick, rodSkins: rodOut.map((r) => r.skin), pleuraSkin: plSkin?.skin ?? null });
}

/** Load time, v1 cloth only: bind bo_pleura to the sheet and swap in writable position / normal attributes. */
function skinPleuraMesh(
  pleura: PleuraBody,
  pos: Float64Array,
  plMesh: Mesh,
  flat: (a: BufferAttribute) => Float32Array,
  cfg: SimCfg,
): { skin: PleuraSkin; pp: Float32Array; pn: Float32Array; pap: BufferAttribute; pan: BufferAttribute } {
  const pg = plMesh.geometry;
  const pp = flat(pg.attributes.position as BufferAttribute);
  const pn = flat(pg.attributes.normal as BufferAttribute);
  const skin = new PleuraSkin(
    pleura.tris,
    pos.slice(),
    pp,
    pn,
    cfg.pleura.skinCell,
    cfg.pleura.skinClampBeyondM,
  );
  const pap = new BufferAttribute(pp, 3).setUsage(DynamicDrawUsage);
  const pan = new BufferAttribute(pn, 3).setUsage(DynamicDrawUsage);
  pg.setAttribute('position', pap);
  pg.setAttribute('normal', pan);
  plMesh.frustumCulled = false;
  return { skin, pp, pn, pap, pan };
}
