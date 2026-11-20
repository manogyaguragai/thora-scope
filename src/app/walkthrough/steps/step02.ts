// Step 2 — Expose the hilum (owner: author A). Video 0:46–1:13: the lung is reflected and the mediastinal pleura is
// opened over the hilum. T1002 (HILUM_SLICE_B §B4): the peanut opens the fascia over the vein (real dissection path).
// T912 (HILUM_SLICE_A §A2 port roles): the scope stays in the anterior port for the whole step (step 1 ends there);
// the lung grasper comes in through the inferior port and reflects the middle lobe (reference clip 001: scope
// anterior, grasper inferior); the peanut uses the anterior-superior port. The grasper keeps holding into
// step 3.
import type { WalkStep } from '../types';
import { ASUP, INF, PLEURA, RML, ANT, VEIN } from './ports';

const CLEFT = [PLEURA, RML] as const;

export const step02: WalkStep = {
  step: 2,
  scopePort: ANT,
  beats: [
    {
      id: 'start',
      kind: 'transition',
      cam: { k: 'frame', subject: RML },
      say: 'The scope stays in the anterior port. The middle lobe still lies across the front of the hilum.',
    },
    {
      id: 'grasper-in',
      kind: 'insert',
      act: { k: 'insert', tool: 'grasper', sub: 'retractor', port: INF, target: RML },
      say: 'A lung grasper comes in through the inferior port and reaches over the middle lobe.',
    },
    {
      id: 'rml',
      kind: 'working',
      cam: { k: 'frame', subject: RML },
      say: 'Its jaws reach over the far edge of the middle lobe, just out of sight behind it.',
    },
    {
      id: 'grasp',
      kind: 'working',
      // T988 (§B7): at retract_hilum 0.30 the hilar vessels lie under the intact fascia: frame the cleft (fascia +
      // the held lobe) from the owner-verified lens.
      cam: { k: 'frame', subject: CLEFT },
      // T988 (HILUM_SLICE_B §B4/§B7, Q19): drawn back to the fascia-intact limit only (no sideways roll): a narrow
      // cleft opens between lobe and mediastinum, the hilar fascia across it.
      act: { k: 'grasp', key: 'retract_hilum', to: 0.3, hold: true },
      glow: RML,
      ms: 2500,
      say: 'It takes hold of the middle lobe and draws it gently back: a narrow cleft opens between the lobe and the mediastinum.',
    },
    {
      id: 'hilum',
      kind: 'result',
      cam: { k: 'frame', subject: CLEFT },
      say: 'In the cleft the hilar fascia stretches from the mediastinum onto the lobe, the vein a faint shadow beneath it. The grasper keeps the lobe back from here on.',
    },
    // T1002 (HILUM_SLICE_B §B4, Q18): guided opens the fascia with the peanut (not the hook): first in the middle of
    // the sheet over the vein where it shows through, then the fat under the opened sheet.
    {
      id: 'peanut-in',
      kind: 'insert',
      act: { k: 'insert', tool: 'peanut', port: ASUP, target: VEIN },
      say: 'A peanut swab comes in through the anterior-superior port, onto the fascia over the vein.',
    },
    {
      id: 'sheet',
      kind: 'working',
      act: { k: 'sweep', dissect: 'sheet-mid' },
      cam: { k: 'frame', subject: VEIN },
      glow: null,
      ms: 7000,
      say: 'Start in the middle of the thin sheet, where the vein shows through it, not at its edge on the lung: light strokes along the vein open the fascia over it.',
    },
    {
      id: 'fat',
      kind: 'working',
      act: { k: 'sweep', dissect: 'fat-mid' },
      cam: { k: 'frame', subject: VEIN },
      glow: null,
      ms: 7000,
      say: 'Through the opening the peanut wipes the fat under the sheet off the front of the vein.',
    },
    {
      id: 'peanut-out',
      kind: 'withdraw',
      act: { k: 'withdraw' },
      say: 'The front of the vein is bare; the peanut comes out.',
    },
  ],
  end: {
    finish: {},
    // T988: held at the fascia-intact limit (§B4); T1002: the fascia opened over the vein is replayed on a seek.
    state: { retract_hilum: 0.3, retract_RML_lateral: 0 },
    dissect: ['sheet-mid', 'fat-mid'],
    holds: [{ port: INF, target: RML, key: 'retract_hilum' }],
    scopePort: ANT,
  },
};
