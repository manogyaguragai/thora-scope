import { describe, expect, test } from 'vitest';
import {
  PRACTICE_CONFIG,
  PracticeEngine,
  type PracticeAttempt,
  type PracticeEvent,
} from '../../src/sim/practice';
import { PortOccupancy, type PointLike } from '../../src/sim/portOccupancy';
import { dissectionConfig } from '../../src/sim/dissection.config';
import { createDissectionProgress, type DissectionProgress } from '../../src/sim/practiceGates';
import { practiceGatesConfig as G } from '../../src/sim/practiceGates.config';
import type { ToolId } from '../../src/content/targets';

// Pleura points of public/models/thorax_sim.opt.glb (glTF coords), as in port-occupancy.test.ts.
const PORTS = [
  { id: 'port_inferior_8ICS', pleura: { x: -0.163, y: 0.0842, z: 0.0136 } },
  { id: 'port_anterosuperior_3ICS', pleura: { x: -0.0282, y: 0.0802, z: 0.0766 } }, // T911 provisional
  { id: 'port_anterior_5ICS', pleura: { x: -0.095, y: 0.0833, z: 0.0856 } },
];
const CAM = 'port_inferior_8ICS';
const ANT = 'port_anterosuperior_3ICS';
const UTIL = 'port_anterior_5ICS';
const RUL = 'lung_upper_lobe_right';
const RML = 'lung_middle_lobe_right';
const HILAR = 'hilar_connective_tissue';
const PLEURA = 'mediastinal_pleura_hilum';
const VEIN = 'middle_lobe_vein';
const VEIN_JAWS: PointLike = { x: 0.89, y: 0.44, z: 0 }; // ⟂ targets.ts vein axis
const BR = 'middle_lobe_bronchus';
const ART = 'middle_lobe_artery';
const INSTR = new Set(['grasper', 'sponge', 'peanut', 'cautery', 'clamp', 'stapler', 'clip', 'sucker']);

interface Move extends PracticeAttempt {
  readonly id: string;
  /** T1003: a dissection-state change instead of an attempt (merged into the observed state). */
  readonly state?: Partial<DissectionProgress>;
  /** G after the attempt (held retraction). */
  readonly hold?: boolean;
  /** Esc before the attempt. */
  readonly withdraw?: boolean;
  /** Shift+G on this held target before the attempt. */
  readonly release?: string;
  /** T912: Shift+P to this port before the attempt (after the withdraw). */
  readonly scope?: string;
}
const m = (
  id: string,
  tool: PracticeAttempt['tool'],
  subOption: string | null,
  target: string | null,
  port: string | null,
  kind: PracticeAttempt['kind'],
  extra: { hold?: boolean; withdraw?: boolean; release?: string; scope?: string; jawDir?: PointLike } = {},
): Move => ({ id, tool, subOption, target, port, kind, ...extra });
/** T1003: the T1000 dissection state reaching what action `id` waits for (strokes, free window, limit). */
const st = (id: string, state: Partial<DissectionProgress>): Move => ({
  ...m(id, 'hands', null, null, null, 'inspect'),
  state,
});

// T844: the 9-step sequence (same steps as Guided, docs/FEEDBACK_v7_LIVE.md); optional PA27/PA28 skipped.
const SCRIPT: readonly Move[] = [
  m('PA01', 'hands', null, RUL, CAM, 'inspect'),
  m('PA01', 'hands', null, RML, CAM, 'inspect'),
  m('PA01', 'hands', null, 'lung_lower_lobe_right', CAM, 'inspect'),
  // T912 (HILUM_SLICE_A §A2): steps 2–3 with the scope in the anterior port, grasper inferior, working port 3ICS.
  m('PA02', 'grasper', 'retractor', RUL, CAM, 'retract', { hold: true, scope: UTIL }),
  m('PA03', 'peanut', null, 'phrenic_nerve_right', ANT, 'dissect'),
  // T1003 (§B4): layers, free window and reflection limit complete from the dissection state; clicks only assist.
  m('PA04', 'peanut', null, PLEURA, ANT, 'dissect'),
  st('PA04', { sheetShare: G.sheetOverVein }),
  st('PA05', { fatShare: G.fatOverVein }),
  m('PA06', 'hands', null, VEIN, CAM, 'inspect'),
  m('PA06', 'hands', null, 'pulmonary_vein_tree', CAM, 'inspect'),
  m('PA07', 'peanut', null, VEIN, ANT, 'encircle'),
  st('PA07', { freeWindow: true }),
  m('PA08', 'grasper', 'retractor', RUL, ANT, 'retract', { hold: true }), // hand-off: frees the inferior port
  st('PA31', { limit: G.limitBeforeDivision }),
  // T972: from the inferior port the shaft is ≈50° off (45° limit); the head is articulated ⟂ the vein axis.
  m('PA09', 'stapler', 'vascular-curved', VEIN, CAM, 'fire', { jawDir: VEIN_JAWS }),
  st('PA32', { limit: G.limitStep4 }),
  m('PA10', 'grasper', 'ring', 'LN_11R', UTIL, 'remove-node', { withdraw: true, scope: CAM }),
  m('PA10', 'grasper', 'ring', 'LN_12R', UTIL, 'remove-node'),
  m('PA11', 'cautery', null, null, UTIL, 'coagulate'),
  // The access incision takes two: let go of the upper lobe, the middle lobe pull takes over.
  m('PA12', 'grasper', 'retractor', RML, UTIL, 'retract', { hold: true, release: RUL }),
  m('PA13', 'clamp', null, BR, UTIL, 'encircle'),
  m('PA14', 'stapler', 'bronchial', BR, ANT, 'close'),
  m('PA15', 'ventilate', null, BR, null, 'ventilate'),
  m('PA16', 'stapler', 'bronchial', BR, ANT, 'fire'),
  m('PA17', 'peanut', null, ART, UTIL, 'encircle'),
  m('PA18', 'stapler', 'vascular-leader', ART, ANT, 'fire'),
  m('PA19', 'grasper', 'retractor', RML, UTIL, 'retract', { hold: true }),
  // T851: one fire per dotted fissure segment (2 horizontal, underside check, 2 oblique).
  m('PA20', 'stapler', 'parenchyma', RML, ANT, 'fire'),
  m('PA29', 'stapler', 'parenchyma', RML, ANT, 'fire'),
  m('PA21', 'hands', null, 'bronchial_tree', CAM, 'inspect'),
  m('PA30', 'stapler', 'parenchyma', RML, ANT, 'fire'),
  m('PA22', 'stapler', 'parenchyma', RML, ANT, 'fire'),
  m('PA23', 'bag', null, RML, UTIL, 'bag'),
  m('PA24', 'sucker', 'irrigation', 'bronchial_tree', UTIL, 'irrigate'),
  m('PA25', 'ventilate', null, 'bronchial_tree', null, 'ventilate'),
  m('PA26', 'sucker', 'suction', null, UTIL, 'suction'),
];

function setup() {
  const occ = new PortOccupancy(PORTS);
  occ.moveScope(CAM);
  const clock = { now: 0 };
  // The wiring's job, simulated: apply scope moves from the result requests.
  const eng = new PracticeEngine(
    occ,
    () => clock.now,
    undefined,
    (e) => {
      if (e.type === 'action' && e.result.scopePort) occ.moveScope(e.result.scopePort);
    },
  );
  const progress = createDissectionProgress();
  progress.limit = 0.3;
  /** Merge a state change, let the engine observe it; returns the last event logged. */
  const observe = (s: Partial<DissectionProgress>): PracticeEvent => {
    Object.assign(progress, s);
    eng.observe(progress);
    return eng.log.at(-1) as PracticeEvent;
  };
  const play = (mv: Move): PracticeEvent => {
    if (mv.state) {
      clock.now += 1000;
      return observe(mv.state);
    }
    if (mv.withdraw) occ.withdraw();
    if (mv.release) occ.release(mv.release);
    if (mv.scope) expect(occ.moveScope(mv.scope), `scope → ${mv.scope}`).toBe(true);
    if (INSTR.has(mv.tool) && mv.port) occ.insert(mv.tool as ToolId, mv.port);
    clock.now += 1000;
    const e = eng.attempt(mv);
    if (mv.hold && mv.target) occ.hold(mv.target);
    return e;
  };
  let pos = 0;
  /** Continue the script up to (not including) action `id`, skipping actions already done another way. */
  const playUntil = (id: string, edit?: (mv: Move) => Move): void => {
    for (let mv = SCRIPT[pos]; mv && mv.id !== id; mv = SCRIPT[++pos])
      if (!eng.isDone(mv.id)) expect(play(edit ? edit(mv) : mv).type).not.toBe('error');
  };
  return { occ, eng, clock, play, playUntil, observe, progress };
}

const errors = (eng: PracticeEngine) => eng.log.filter((e) => e.type === 'error');

describe('practice engine', () => {
  test('full scripted run PA01→PA26 completes in the 9 guided steps, optional PA27/PA28 skipped', () => {
    const { eng, play, clock, occ } = setup();
    for (const mv of SCRIPT) {
      const e = play(mv);
      expect(e.type, `${mv.id} ${JSON.stringify(e)}`).toMatch(/^(action|progress|assist|step)$/);
      if (e.type === 'action' || e.type === 'progress' || e.type === 'assist') expect(e.actionId).toBe(mv.id);
      if (mv.state) expect(eng.isDone(mv.id), mv.id).toBe(true);
    }
    expect(errors(eng)).toEqual([]);
    expect(eng.finished).toBe(true);
    expect(eng.step).toBe(9);
    expect(eng.isDone('PA27') || eng.isDone('PA28')).toBe(false);
    expect(eng.completed()).toHaveLength(30); // T851: + PA29/PA30 fissure fires; T1003: + PA31/PA32 (limit)
    expect(eng.log.filter((e) => e.type === 'step').map((e) => (e.type === 'step' ? e.step : 0))).toEqual([
      2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    expect(occ.swaps).toBe(1); // PA08: the upper lobe re-grasped via the anterior-superior port
    const t = eng.elapsed();
    expect(t).toBe(SCRIPT.length);
    clock.now += 60_000;
    expect(eng.elapsed()).toBe(t); // timer frozen at finish
    expect(eng.log.at(-1)?.type).toBe('finish');
    // Result requests are passed through untouched.
    const pa15 = eng.log.find((e) => e.type === 'action' && e.actionId === 'PA16');
    expect(pa15?.type === 'action' && pa15.result.divide).toContain(BR);
    // Optional actions still accepted after the finish.
    const n1 = play(m('PA27', 'grasper', 'ring', 'LN_4R', UTIL, 'remove-node'));
    expect(n1.type).toBe('progress');
    const n2 = play(m('PA27', 'grasper', 'ring', 'LN_7', UTIL, 'remove-node'));
    expect(n2.type === 'action' && n2.optional).toBe(true);
  });

  test('wrong order is logged and does not progress', () => {
    const { eng, play, playUntil } = setup();
    const e = play(m('x', 'stapler', 'vascular-curved', VEIN, UTIL, 'fire'));
    expect(e).toMatchObject({ type: 'error', error: 'wrong-order', actionId: 'PA09' });
    expect(eng.completed()).toEqual([]);
    // Firing on the bronchus before the test ventilation (CONTEXT §6.4: firing without the test = error).
    playUntil('PA15');
    const f = play(m('x', 'stapler', 'bronchial', BR, UTIL, 'fire'));
    expect(f).toMatchObject({ type: 'error', error: 'wrong-order', actionId: 'PA16' });
    expect(eng.isDone('PA16')).toBe(false);
  });

  test('wrong target, wrong tool and unexpected are classified', () => {
    const { eng, play, playUntil } = setup();
    playUntil('PA04');
    expect(play(m('x', 'peanut', null, 'LN_11R', UTIL, 'dissect'))).toMatchObject({
      error: 'wrong-target',
      actionId: 'PA04',
    });
    expect(play(m('x', 'sponge', null, PLEURA, UTIL, 'dissect'))).toMatchObject({
      error: 'wrong-tool',
      actionId: 'PA04',
    });
    expect(play(m('x', 'sucker', 'suction', 'LN_7', UTIL, 'irrigate'))).toMatchObject({
      error: 'unexpected',
      actionId: null,
    });
    expect(errors(eng)).toHaveLength(3);
    expect(eng.isDone('PA04')).toBe(false);
  });

  test('wrong port: table port and the stapler approach angle (bronchus from the access incision)', () => {
    const { play, playUntil } = setup();
    playUntil('PA07');
    expect(play(m('x', 'peanut', null, VEIN, CAM, 'encircle'))).toMatchObject({
      error: 'wrong-port',
      actionId: 'PA07',
    });
    // T912: the vein stapler is fine from the inferior port (targets.ts 55°); the bronchus is too steep from the
    // access incision (≈59° > 45°).
    playUntil('PA14');
    const e = play(m('x', 'stapler', 'bronchial', BR, UTIL, 'close'));
    expect(e).toMatchObject({ error: 'poor-angle', actionId: 'PA14', fire: 'poor-angle' });
  });

  test('accepted alternatives: PA09 by branch, PA18 by clips, cautery on the layers (Q18) assists', () => {
    const { eng, play, playUntil } = setup();
    playUntil('PA04');
    expect(play(m('PA04', 'cautery', null, PLEURA, ANT, 'dissect'))).toMatchObject({
      type: 'assist',
      actionId: 'PA04',
    });
    expect(eng.isDone('PA04')).toBe(false); // a click never completes a state action
    expect(play(m('x', 'peanut', null, HILAR, ANT, 'dissect'))).toMatchObject({
      error: 'wrong-order',
      actionId: 'PA05',
    });
    playUntil('PA09');
    expect(play(m('PA09', 'stapler', 'vascular-curved', 'middle_lobe_vein_V4', UTIL, 'fire')).type).toBe(
      'progress',
    );
    const e = play(m('PA09', 'stapler', 'vascular-curved', 'middle_lobe_vein_V5', UTIL, 'fire'));
    expect(e).toMatchObject({ type: 'action', actionId: 'PA09', alternative: 0 });
    expect(eng.step).toBe(3); // T1003 / Q20: step 4 waits for the remaining fascia (PA32)
    playUntil('PA18');
    play(m('PA18', 'clip', null, 'middle_lobe_artery_A4', UTIL, 'fire'));
    expect(play(m('PA18', 'clip', null, 'middle_lobe_artery_A5', UTIL, 'fire'))).toMatchObject({
      type: 'action',
      alternative: 2,
    });
  });

  test('hints list next available actions with short text and are logged', () => {
    const { eng, playUntil } = setup();
    const h = eng.hint();
    expect(h.map((x) => x.actionId)).toEqual(['PA01']);
    expect(h[0]?.text.length).toBeLessThanOrEqual(PRACTICE_CONFIG.hintMaxChars + 1);
    playUntil('PA26');
    const late = eng.hint().map((x) => x.actionId);
    expect(late[0]).toBe('PA26'); // required before optional
    expect(late).toContain('PA27');
    expect(eng.log.filter((e) => e.type === 'hint')).toHaveLength(2);
    eng.reset();
    expect(eng.log).toEqual([{ type: 'start', t: 0 }]);
    expect(eng.completed()).toEqual([]);
  });
  test('T1003: the vein stapler is refused until a free window, then until the 0.55 limit', () => {
    const { eng, play, playUntil, observe } = setup();
    const fire = m('x', 'stapler', 'vascular-curved', VEIN, CAM, 'fire', { jawDir: VEIN_JAWS });
    playUntil('PA07');
    play(m('PA07', 'peanut', null, VEIN, ANT, 'encircle')); // the passage click alone frees nothing
    expect(eng.isDone('PA07')).toBe(false);
    expect(play(fire)).toMatchObject({ type: 'error', error: 'wrong-order', actionId: 'PA09' });
    observe({ freeWindow: true });
    expect(eng.isDone('PA07')).toBe(true);
    play(m('PA08', 'grasper', 'retractor', RUL, ANT, 'retract', { hold: true }));
    observe({ limit: G.limitBeforeDivision - 2 * G.limitTolerance });
    expect(play(fire)).toMatchObject({ type: 'error', error: 'wrong-order', actionId: 'PA09' });
    observe({ limit: G.limitBeforeDivision });
    expect(play(fire)).toMatchObject({ type: 'action', actionId: 'PA09' });
  });

  test('T1003 / Q20: step 4 starts once the limit reaches the config threshold', () => {
    const { eng, play, playUntil, observe } = setup();
    expect(G.limitStep4).toBe(dissectionConfig.step4Threshold);
    expect(G.limitStep4).toBe(0.85);
    playUntil('PA32');
    expect(eng.step).toBe(3);
    observe({ limit: G.limitStep4 - 0.01 });
    expect(eng.isDone('PA32')).toBe(false);
    expect(play(m('x', 'grasper', 'ring', 'LN_11R', UTIL, 'remove-node'))).toMatchObject({
      error: 'wrong-order',
      actionId: 'PA10',
    });
    observe({ limit: G.limitStep4 });
    expect(eng.isDone('PA32')).toBe(true);
    expect(eng.step).toBe(4);
    const pa32 = eng.log.find((e) => e.type === 'action' && e.actionId === 'PA32');
    expect(pa32?.type === 'action' && pa32.result.state?.retract_hilum).toBe(1); // wiring clamps it to the limit
  });

  test('T1003: state completes only open actions, in DAG order (cascade), never ahead of a click', () => {
    const { eng, play, observe } = setup();
    observe({ sheetShare: 1, fatShare: 1, freeWindow: true, limit: 1 });
    expect(eng.completed()).toEqual([]); // step 1 still open
    for (const mv of SCRIPT.slice(0, 5)) play(mv); // PA01 ×3, PA02, PA03
    observe({});
    // PA04 → PA05 → PA07 → PA31 cascade; PA06/PA08 (clicks) and PA32 (after the staple) wait.
    expect(eng.completed()).toEqual(['PA01', 'PA02', 'PA03', 'PA04', 'PA05', 'PA07', 'PA31']);
    expect(eng.step).toBe(3);
  });
});
