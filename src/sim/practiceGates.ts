// T1003 (Hilum slice B4h): state gates for practice steps 2–3. A table action with `doneWhen` is completed by the
// dissection state (T1000: layer shares, vein segment states, reflection limit), never by a click. Pure logic.
import { practiceGatesConfig as G } from './practiceGates.config';

/** Snapshot of the T1000 dissection state the gates read (the wiring fills one record and reuses it). */
export interface DissectionProgress {
  /** Q23: share of the layer-1 sheet vertices over the veins that are cleared (0..1). */
  sheetShare: number;
  /** Same for layer 2 (the fat under the sheet; the mask rule only clears it where the sheet is open). */
  fatShare: number;
  /** Some middle lobe vein has a free-all-round window at least the stapler jaw wide. */
  freeWindow: boolean;
  /** Reflection limit on `retract_hilum` (0.30 intact … 1). */
  limit: number;
}

export const PRACTICE_GATES = [
  'sheetOverVein',
  'fatOverVein',
  'veinFree',
  'limitBeforeDivision',
  'limitStep4',
] as const;
export type PracticeGate = (typeof PRACTICE_GATES)[number];

export const isPracticeGate = (g: unknown): g is PracticeGate =>
  typeof g === 'string' && (PRACTICE_GATES as readonly string[]).includes(g);

export function createDissectionProgress(): DissectionProgress {
  return { sheetShare: 0, fatShare: 0, freeWindow: false, limit: 0 };
}

/** Whether gate `g` holds for `d`. */
export function gateMet(g: PracticeGate, d: DissectionProgress): boolean {
  switch (g) {
    case 'sheetOverVein':
      return d.sheetShare >= G.sheetOverVein;
    case 'fatOverVein':
      return d.fatShare >= G.fatOverVein;
    case 'veinFree':
      return d.freeWindow;
    case 'limitBeforeDivision':
      return d.limit >= G.limitBeforeDivision - G.limitTolerance;
    case 'limitStep4':
      return d.limit >= G.limitStep4; // Q20: same rule as Dissection.limitReached()
  }
}
