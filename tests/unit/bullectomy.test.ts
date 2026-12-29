import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, test } from 'vitest';
import { bull } from '../../src/bullectomy/config';
import { insideChest } from '../../src/bullectomy/contact';
import { parseGeo, TISSUES } from '../../src/bullectomy/geometry';
import { buildScene } from '../../src/bullectomy/scene';
import { createSim, Phase } from '../../src/bullectomy/sim';
import type { Sim } from '../../src/bullectomy/sim';
import { Vector3 } from 'three';

// Runs the whole operation on the shipped geometry without a GPU: rules, order of steps and tool contact.
const file = readFileSync('public/models/bullectomy.bin');
const geo = parseGeo(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
const view = buildScene(geo);
const DT = bull.loop.subStepS;

let sim: Sim;
const v = new Vector3();
const run = (n: number): void => {
  for (let i = 0; i < n; i++) sim.step(DT);
};
/** Point at a world position for n steps (the camera drifts, so aim every step). */
const moveTo = (x: number, y: number, z: number, n = 160): void => {
  for (let i = 0; i < n; i++) {
    v.set(x, y, z).project(view.camera);
    Object.assign(sim.pointer, { x: v.x, y: v.y, inside: true });
    sim.step(DT);
  }
};
const staplerTo = (across: number, height = 0, n = 220): void => {
  const { P0, a, u } = sim.line;
  const p = P0.clone().addScaledVector(u, across).addScaledVector(a, height);
  moveTo(p.x, p.y, p.z, n);
};
const click = (): void => {
  sim.act(true);
  sim.act(false);
};
const grasp = (): void => {
  moveTo(0.346, 0.0015, 1.122);
  click();
  run(20);
};
const lift = (): void => moveTo(0.3625, -0.002, 1.1555, 220);
const fire = (): void => {
  click(); // close
  run(70);
  sim.act(true);
  run(200);
  sim.act(false);
  run(70);
  click(); // open
};

beforeEach(() => {
  sim = createSim(geo, view);
  run(5);
});

describe('bullectomy geometry', () => {
  test('every tissue has matching pose, normal and rest arrays', () => {
    for (const k of TISSUES) {
      const m = geo.tissue[k];
      expect(m.pos.length, k).toBe(m.nor.length);
      for (const a of [...m.pos, ...m.nor, m.rest]) expect(a.length, k).toBe(m.verts * 3);
      expect(m.aux.length, k).toBe(m.verts * 4);
    }
    expect(file.byteLength).toBe(bull.geoBytes);
  });
});

describe('bullectomy operation', () => {
  test('grasp, lift, two firings with a reload, wedge clear', () => {
    grasp();
    expect(sim.state.held).toBe(true);
    lift();
    expect(sim.lifted()).toBe(true);
    sim.setTool('staple');
    staplerTo(0.02);
    expect(sim.inPlace()).toBe(true);
    fire();
    expect(sim.state.phase).toBe(Phase.FirstOpen);
    expect(sim.state.loaded).toBe(false);
    staplerTo(-0.09);
    expect(sim.state.loaded).toBe(true);
    staplerTo(0.045);
    fire();
    expect(sim.state.phase).toBe(Phase.Divided);
    run(200);
    expect(sim.state.tool).toBe('grasp');
    expect(sim.state.done, 'the wedge must not move away by itself').toBe(false);
    moveTo(0.33, -0.03, 1.185);
    expect(sim.state.done).toBe(true);
    const r = sim.results();
    expect(r.firings).toBe(2);
    expect(r.deviationMm).toBeLessThan(bull.rules.lineTolerance * 1000);
    sim.reset();
    expect(sim.state).toMatchObject({ phase: Phase.Lift, held: false, done: false, deviations: [] });
  });

  test('the stapler cannot pass or close before the apex is held and lifted', () => {
    sim.setTool('staple');
    staplerTo(0.02);
    expect(sim.state.across).toBeLessThan(-0.03);
    click();
    expect(sim.state.shut).toBe(false);
    expect(sim.flash.tone).toBe('warn');
  });

  test('stapling too close to the bullae is refused', () => {
    grasp();
    lift();
    sim.setTool('staple');
    staplerTo(0.02, 0.02);
    click();
    expect(sim.state.shut).toBe(false);
    expect(sim.flash.tone).toBe('bad');
  });

  test('a grasper pushed at the lung stops at the surface', () => {
    const inside = new Vector3(0.3, -0.012, 1.115); // well inside the upper lobe
    moveTo(inside.x, inside.y, inside.z);
    expect(sim.state.held).toBe(false);
    expect(sim.state.tip.distanceTo(inside)).toBeGreaterThan(0.008);
    expect(Number.isFinite(sim.state.tip.x)).toBe(true);
  });

  test('over-pulling keeps the apex below the chest wall', () => {
    grasp();
    moveTo(0.37, 0, 1.23, 300);
    const p = sim.state.tip.clone();
    expect(insideChest(p.clone()).distanceTo(p)).toBeLessThan(1e-6);
    expect(sim.state.pull.z).toBeLessThanOrEqual(bull.contact.maxLift + 1e-3);
  });
});
