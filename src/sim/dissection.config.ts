// T1000 (Hilum slice B4e): wiring of the dissection masks (T998), vein freedom (T997) and the reflection limit (T996)
// into the running app. docs/HILUM_SLICE_B.md §B4, QUESTIONS Q18/Q20/Q23. Values are first guesses; surgeon to set.

export const dissectionConfig = {
  /** Mesh names of the mask layers, top first (sheet → fat). */
  layers: ['mediastinal_pleura_hilum', 'hilar_fill_tissue'] as readonly string[],
  /** Q23: a `_VEIN_SHOW` vertex counts as "over or around the veins" within this distance (m) of a vein chain point. */
  veinNearRadiusM: 0.006,
  /** Vein-near share (mean of the two layers) that counts as fully cleared (the limit then reaches 0.55). */
  fasciaShareFullAt: 0.7,
  /** After the vein division: share of the whole sheet + fat cleared beyond what was cleared at the division that
   *  counts as "remaining fascia fully cleared" (the limit then reaches 1.0). Q20: the limit rises only with clearing. */
  remainingShareFullAt: 0.35,
  /** Q20: practice / guided step 4 may start once the limit reaches this. */
  step4Threshold: 0.85,
  /** Shares + limit are recomputed at most this often (ms) while strokes change the masks. */
  shareIntervalMs: 100,
  /** veinFreedom's coveredCleared: every mask layer cleared within this distance (m) of the segment's middle. */
  coveredRadiusM: 0.006,
  /** Load-time candidate vertices per vein segment (m from its middle): wider than coveredRadiusM so the vein may move
   *  against the fascia with the pose and still find the layer over it. */
  candidateRadiusM: 0.02,
  /** A segment whose middle lies within brush radius + this (m) of a stroke has its coveredCleared re-evaluated. */
  coveredDirtyMarginM: 0.008,
  /** Chain bed tie per segment state: multiplier on the vein's soft-target compliance (< 1 firmer, > 1 looser).
   *  Covered / front-cleared veins stay on their bed and barely move; a free one lifts with the peanut. */
  bedScale: { covered: 0.35, frontCleared: 0.5, free: 3 },
  /** Mesh holding the middle lobe vein trunk (its division switches the limit to the post-division rule). */
  dividedVein: 'middle_lobe_vein',
  /** The walkthrough engine's own stapler fire skips the free-window check when true. T1002: false — the guided step-3
   *  beats free the vein all round first (a refusal shows STRAIN_HINT.noFreeWindow and stops the beat). */
  guidedEngineBypass: false,
  /** T1002 (§B4): Guided keeps these layers shown through the given step (the sheet is dissected over steps 2–3: sheet
   *  over the vein in step 2, sides / behind / remaining fascia in step 3); the manifest's dissectStep still hides them
   *  from the next step in Practice / Explore. */
  guidedShownThrough: { mediastinal_pleura_hilum: 3 } as Readonly<Record<string, number>>,
} as const;
