// Step 3 — Middle lobe vein (owner: author B). Video 1:13–2:17: strands + peanut, retraction hand-off, curved-tip
// vascular stapler.
// T912 (HILUM_SLICE_A §A2 port roles): the scope stays in the anterior port; the inferior-port grasper from step 2
// holds the lobe; cautery and peanut use the anterior-superior port. Before the stapler the retraction is handed off
// (shown) to a grasper through the anterior-superior port, freeing the inferior port for the vascular stapler.
// Steps 4–9 are unchanged (scope in the inferior port, lobe held through the anterior port), so the step ends with a
// set-up move: scope to the inferior port and a second hand-off back to an anterior-port grasper. T1002 (§B4, Q19/Q20):
// the peanut frees the vein all round before the stapler; after the division it clears the remaining fascia, so the
// reflection limit passes step 4's threshold (replaces the T988 "ease" stand-in).
import type { WalkStep } from '../types';
import { ANT, ASUP, INF, PLEURA, RML, STRANDS, VEIN } from './ports';

export const step03: WalkStep = {
  step: 3,
  scopePort: ANT,
  beats: [
    {
      id: 'hold',
      kind: 'result',
      // T1002: the grasper draws the lobe back as far as the fascia opened in step 2 allows (reflection limit).
      act: { k: 'pose', key: 'retract_hilum', to: 1, limit: true },
      // Vein with the held lobe: the inferior-port grasper on the reflected lobe is in the frame too.
      cam: { k: 'frame', subject: [VEIN, RML] },
      glow: VEIN,
      say: 'The lobe stays held back over the cleft: the fascia is open over the front of the vein, but fine pale strands still tie it down.',
    },
    {
      id: 'cautery-in',
      kind: 'insert',
      act: { k: 'insert', tool: 'cautery', port: ASUP, target: STRANDS },
      say: 'The hook cautery comes in through the anterior-superior port.',
    },
    {
      id: 'strands',
      kind: 'working',
      act: { k: 'sweep' },
      // The strands wrap the hilar vessels (≈ 80 % of their samples lie behind them from any port): frame the vein
      // they cover, glow the strands.
      cam: { k: 'frame', subject: VEIN },
      glow: STRANDS,
      say: 'Short, light strokes divide the strands over the vein, a little at a time.',
    },
    { id: 'cautery-out', kind: 'withdraw', act: { k: 'withdraw' }, say: 'The hook comes out.' },
    // T1002 (HILUM_SLICE_B §B4): the peanut frees the vein all round (sides, then the plane behind it) on the real
    // dissection path; the held lobe comes back as the reflection limit rises (never past 0.55 before the division).
    {
      id: 'peanut-in',
      kind: 'insert',
      act: { k: 'insert', tool: 'peanut', port: ASUP, target: VEIN },
      say: 'The peanut comes back in beside the vein.',
    },
    {
      id: 'sides',
      kind: 'working',
      act: { k: 'sweep', dissect: 'sides' },
      cam: { k: 'frame', subject: VEIN },
      glow: null,
      ms: 9000,
      say: 'It works along both sides of the vein and over its two branches; as the fascia gives, the lobe comes back a little further.',
    },
    {
      id: 'behind',
      kind: 'working',
      act: { k: 'sweep', dissect: 'behind' },
      cam: { k: 'frame', subject: VEIN },
      glow: null,
      ms: 7000,
      say: 'Then gently behind it, until there is a clear plane all the way round the vein.',
    },
    {
      id: 'peanut-out',
      kind: 'withdraw',
      act: { k: 'withdraw' },
      say: 'The vein is free all round; the peanut comes out.',
    },
    {
      id: 'limit',
      kind: 'result',
      act: { k: 'pose', key: 'retract_hilum', to: 1, limit: true },
      cam: { k: 'frame', subject: VEIN },
      say: 'This is as far as the lobe comes back before the vein is divided: a clear working cleft, the vein free in it.',
    },
    {
      id: 'handoff',
      kind: 'insert',
      act: { k: 'handoff', port: ASUP, target: RML },
      say: 'Hand-off: a second grasper comes in through the anterior-superior port and takes the lobe; only then does the inferior-port grasper let go and come out.',
    },
    {
      id: 'stapler-in',
      kind: 'insert',
      act: { k: 'insert', tool: 'stapler', sub: 'vascular-curved', port: INF, target: VEIN },
      say: 'With the inferior port free, the curved-tip vascular stapler comes in through it.',
    },
    {
      id: 'fire',
      kind: 'working',
      act: { k: 'fire', target: VEIN },
      cam: { k: 'frame', subject: VEIN },
      say: 'Through the cleared window the anvil passes behind the vein, the jaws close, and firing divides it between two staple lines.',
    },
    {
      id: 'stapler-out',
      kind: 'withdraw',
      act: { k: 'withdraw' },
      say: 'The stapler comes out.',
    },
    {
      id: 'stumps',
      kind: 'result',
      cam: { k: 'frame', subject: VEIN },
      say: 'The vein is divided: two stumps, each closed by its own staple line.',
    },
    // T1002 (Q20): the limit rises past 0.55 only as the remaining fascia is cleared; step 4 needs ≥ step4Threshold.
    {
      id: 'clear-in',
      kind: 'insert',
      act: { k: 'insert', tool: 'peanut', port: INF, target: PLEURA },
      say: 'The peanut comes in through the inferior port for the fascia that still tethers the lobe.',
    },
    {
      id: 'clear',
      kind: 'working',
      act: { k: 'sweep', dissect: 'remaining' },
      cam: { k: 'frame', subject: VEIN },
      glow: null,
      ms: 10000,
      say: 'With the vein divided, the peanut clears the rest of the fascia, and the lobe can be drawn back much further, opening the hilum.',
    },
    {
      id: 'clear-out',
      kind: 'withdraw',
      act: { k: 'withdraw' },
      say: 'The hilum is open; the peanut comes out.',
    },
    {
      id: 'scope-move',
      kind: 'transition',
      cam: { k: 'scopePort', port: INF, subject: VEIN },
      say: 'Ready for the nodes: the scope moves to the inferior port.',
    },
    {
      id: 'handback',
      kind: 'insert',
      act: { k: 'handoff', port: ANT, target: RML },
      say: 'A grasper through the anterior port takes over the lobe, and the anterior-superior grasper comes out.',
    },
  ],
  end: {
    finish: { veinDivided: true },
    // T988 / T1002 (Q20): the lobe fully drawn back for steps 4–9 (the step ends at the limit the clearing reached).
    state: { retract_hilum: 1, retract_RML_lateral: 0 },
    divided: [VEIN],
    holds: [{ port: ANT, target: RML, key: 'retract_hilum' }],
    scopePort: INF,
  },
};
