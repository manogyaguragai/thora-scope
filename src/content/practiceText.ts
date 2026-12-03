// Practice-mode text (T505): complication + vitals messages (keys from src/sim/complications.ts), engine error
// feedback and debrief complication names. Paraphrased teaching text.
import type { ToastKey, VitalsKey } from '../sim/complications';
import type { PracticeErrorKind } from '../sim/practice';

export const COMPLICATION_TEXT: Readonly<Record<ToastKey | VitalsKey, string>> = {
  'complication.danger':
    'A structure that must be kept was hit (main vessel, airway or nerve). Stop and re-check the anatomy.',
  'complication.dangerMinor':
    'The pericardium was burned or caught. Minor, but keep energy and staplers off the heart sac.',
  'complication.bleed':
    'A vessel is bleeding. Clear the blood with the sucker, then press with the sponge stick.',
  'complication.tear':
    'Pulling too hard with the artery encircled tore a branch. Suction, then steady pressure.',
  'complication.injury': 'Tissue damaged: this instrument does not belong on that structure.',
  'complication.coagulated': 'Bleeding controlled: the small bleeding point is sealed.',
  'complication.coagMajor':
    'Cautery cannot seal a major vessel injury. Press with the sponge stick, then clip or staple the vessel.',
  'vitals.bleed.major': 'Vitals: pressure dropping and pulse climbing (major bleeding).',
  'vitals.bleed.minor': 'Vitals: pulse slowly rising (ongoing minor bleeding).',
};

export const PRACTICE_ERROR_TEXT: Readonly<Record<PracticeErrorKind, string>> = {
  'wrong-order': 'Not yet: an earlier part of the case is still open.',
  'wrong-target': 'Right instrument, wrong structure for this point in the case.',
  'wrong-tool': 'Wrong instrument or setting for this structure.',
  'wrong-port': 'This works better through another port.',
  'poor-angle':
    'The stapler jaws are not across the structure: bend the head (Shift / Alt + wheel) or choose another port.',
  unexpected: 'That action is not part of the plan here.',
};

/** Debrief names for complication log events (scoring `kind`). */
export const COMPLICATION_KIND = {
  bleed: 'bleeding',
  tear: 'arterial tear',
  danger: 'danger structure hit',
  injury: 'tissue injury',
} as const;

export const PRACTICE_UI = {
  hintPrefix: 'Next: ',
  noHint: 'Nothing left to do: end the run for your debrief.',
  done: 'Case complete.',
} as const;

/** T844: the practice bar's instruction per step (same 9 steps as Guided): what, with which instrument, where.
 *  Hotbar keys in brackets; pressing a slot key again cycles its sub-option. */
export const PRACTICE_STEP_TEXT: Readonly<Record<number, string>> = {
  1: 'The scope is in the inferior port. Look around with Hands (1): drag to pivot, wheel to zoom. Click the upper, middle and lower lobes to name them, then carry on.',
  2: 'Grasper (2) through the inferior port: lift the lung back and hold it (G); the fascia only lets it go so far. Peanut (4) eases the phrenic nerve forward, then opens the thin sheet in the middle, where the vein shows through (cautery also works on the sheet).',
  3: 'Peanut (4): sweep the fat off the middle lobe vein, then work along both sides and behind it until the gap is wider than the stapler jaw. Click the vein and the superior pulmonary vein to check them. Hand the upper lobe to a grasper in the anterior-superior port (G) and open the sheet over V4 and V5 until the lobe reaches its limit. Staple (7) through the inferior port (Shift / Alt + wheel bends the head), then clear the remaining fascia so the lobe comes fully back.',
  4: 'Ring forceps (press 2 twice) through the anterior port: grasp nodes 11R and 12R and withdraw them (Esc). Then hold the cautery (5) on the oozing node bed until it stops.',
  5: 'Let go of the upper lobe (Shift+G). Grasper (2) pulls the middle lobe out (G holds it). Clamp (6) the bronchus, close the bronchial stapler (7) through the anterior-superior port, ask for a breath (A), then fire.',
  6: 'Peanut (4): open a passage behind the middle lobe artery. Stapler (7) with the leader or curved tip through the anterior-superior port, then fire.',
  7: 'Grasper (2) pulls the middle lobe away (G). Stapler (7, parenchyma) through the anterior-superior port along the horizontal fissure, look under the lobe and click the airway, then fire along the oblique fissure.',
  8: 'Bag (B): the free lobe goes into the bag and out through the anterior port.',
  9: 'Irrigate the field (W or the button) to fill the chest with saline, ask for a breath (A) to test the stumps under water, then the sucker (9) on suction clears it.',
};

/** T1001 (§B4): strain warnings. Over-pull does no damage (no tear, bleed or log); the stapler refusal likewise. */
export type StrainKind = 'overPull' | 'overStretch' | 'noFreeWindow';

/** Warning line shown beside the sign (practice; guided shows it too, with the hint below). */
export const STRAIN_TEXT: Readonly<Record<StrainKind, string>> = {
  overPull: 'Too much stretch on the tissue: the lobe will not go further until more fascia is divided.',
  overStretch: 'Tissue stretched too much: the lobe surface will not take more pull here.',
  noFreeWindow: 'No clear space behind the vein yet: the stapler jaw cannot pass round it.',
};

/** T1135 slice 1 (`?slice=s1`): the same warnings for its simulated middle lobe. The limit there is the lobe's own
 *  reflection cap (no dissection model), so the line names the limit, not a layer to divide. */
export const S1_STRAIN_TEXT: Readonly<Record<StrainKind, string>> = {
  ...STRAIN_TEXT,
  overPull: 'Reflection limit reached: the lobe will not turn further away from the hilum.',
};

/** T1135 slice 1 read-out while the grasper holds the middle lobe (fraction of a full 90° reflection). */
export const s1ReflectionLine = (fraction: string, limit: string): string =>
  `Middle lobe reflection ${fraction} (limit ${limit})`;

/** Guided hint after a refusal: what to do next. */
export const STRAIN_HINT: Readonly<Record<StrainKind, string>> = {
  overPull: 'Ease the pull, then open more of the fascia with the peanut (4).',
  overStretch: 'Ease the pull, or regrip closer to the hilum.',
  noFreeWindow:
    'Work the peanut (4) along both sides and behind the vein until the gap is wider than the jaw.',
};
