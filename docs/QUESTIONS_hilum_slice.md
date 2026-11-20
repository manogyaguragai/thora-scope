# Hilum Slice (stage A): open questions for the owner and the surgeon

Each entry: question · assumption taken · what changes if wrong · files touched.
Batch started 2026-11-19. The orchestrator appends; nothing here blocks work unless marked PRESSING.

## Q1. Where are the reference frames? (RESOLVED by the owner, 2026-11-19: the Desktop folder)
- **Question:** The brief says `assets_src/ref-hilum/`. The owner said in chat (2026-11-19) that the frames are in `~/Desktop/thorascope-reference-video/thorascope-reference-video/` (8 clip folders, about 3,100 frames) and must not be copied into the repo.
- **Assumption:** Visual work reads the frames in place from the Desktop path. Nothing is copied, and nothing from there ships.
- **If wrong:** Only the paths in the visual-critic and builder briefs change.
- **Files:** none (briefs only).

## Q2. Narration: there are no recorded clips to mute
- **Question:** The brief asks to mute beats whose captions change and make `tests/unit/voice.test.ts` accept them. The repo has no voice system: no audio clips, no clip list, no `voice.test.ts`. Captions are text only (`say` on each beat, `src/app/walkthrough/engine.ts`).
- **Assumption:** Nothing to mute; no voice system is built (that would be scope creep). A config list `walkthrough.mutedBeats` (step + beat id + reason) records every beat whose caption changed in this slice, so a future voice layer can skip them; the same list goes to `docs/PROGRESS.md` for re-recording. No voice test is invented.
- **If wrong:** If clips live outside the repo (e.g. a separate audio pack), point me at it and the list is ready to apply. If a voice layer must be built now, that is a new task (UI + audio + test).
- **Files:** `src/app/walkthrough/walkthrough.config.ts` (list only), `docs/PROGRESS.md`.

## Q3. Provisional anterior-superior 3ICS port position
- **Question:** The final points come with v10. Is the provisional point right: anterior chest wall, 3rd ICS (between anatomical ribs 3 and 4), 55° round from straight anterior, axis aimed at the RML vein centre (pointing down, medial and back)?
- **Assumption:** Computed at load in `src/scene/provisionalPort.ts`. Skin (−0.0235, 0.0935, 0.0917) and pleura (−0.0282, 0.0802, 0.0766), glTF metres. Marked `provisional: true` in `src/content/anatomy.json`.
- **If wrong:** Change the `placement` parameters in the manifest (angle, target), or ship the extras in v10, which then win automatically.
- **Files:** `src/scene/provisionalPort.ts`, `src/content/anatomy.json`, `docs/VIDEO_STEP_MAP.md` §(b).

## Q4. Clinically doubtful flows after the port change (T912)
- **Question:** Steps 2–3 now follow the owner's roles. Are the flows below acceptable until steps 4–9 are redesigned, or should any be reworked now?
- **What was done (steps 2–3, Guided):** scope stays in the anterior port for both steps (no scope move). Step 2: lung grasper in through the inferior port; the grasp both draws the lung back and rolls the middle lobe out sideways (`retract_hilum` + `retract_RML_lateral`), because from the anterior port the drawn-back lobe alone still covers the hilum (vein unoccluded 0.09 → 0.84 with both poses); hook cautery through the anterior-superior port. Step 3: cautery and peanut through the anterior-superior port; hand-off shown (a second grasper through the anterior-superior port takes the lobe, then the inferior grasper leaves); vascular stapler through the inferior port. Cautery choice (builder's call): the anterior-superior port, the only free working port while the scope is anterior and the grasper inferior.
- **Doubtful, kept on purpose:**
  1. Vein stapler via the inferior port is ≈50° off the vein's perpendicular on this model (default limit 45°); the vein target now allows 55° (`src/content/targets.ts`). The anterior port (≈50°) is also inside that limit now.
  2. End of step 3 (set-up for the unchanged steps 4–9): scope moves to the inferior port, the lobe is handed back to an anterior-port grasper, the sideways roll is eased off. Two extra retraction transfers a surgeon would probably not make.
  3. Staplers still through the anterior-superior (3ICS) port: s05 bronchial stapler (≈45°, right at the limit), s07 parenchymal stapler (4 fires). s06 artery stapler uses the anterior port (unchanged).
  4. Practice: PA02 grasper now inferior (was 3ICS) and PA09 vein stapler prefers inferior (3ICS / anterior still allowed); PA03/04/05/07 (peanut, cautery) and PA08 (the hand-off grasper) now go through 3ICS. The scope does not move by itself in practice: the PA02 hint says to put it in the anterior port first (Shift+P), the PA10 hint says to bring it back to the inferior port. PA14/16/18/20/22/29/30 staplers still prefer 3ICS (unchanged).
  5. T912b: from the anterior-port scope the upinferior grasper's jaws are never in the hilum frame (s02 grasp / hilum / pleura, s03 hold): every point of the middle lobe it reaches sits ≥ 51° off the lens's line to the hilum after the reflection (probe). The hand-off graspers through the anterior-superior and anterior ports do show (grip chosen where the scope sees it beside the hilum, `walkthroughConfig.reach.scopeSees`); the inferior grasper's release happens out of view.
  6. T912b s07 seg-2: no other port can take the parenchymal stapler (inferior = scope, anterior ≈ 53° from the fissure normal > 45°), so the 3ICS port stays; the beat's centring limit is 0.15 (was 0.12: no pose from the inferior port centres it better; lobe, staple row and jaws read). The stapler works from the upper edge by its sleeve: clinically doubtful, needs the v10 port.
  7. (QA-T912b) The real reference (`001 Real Surgical Reference reflecting right middle lobe…`/frame00330.png) shows the inferior-port grasper and the hilum in one frame from the anterior port, so item 5 is a model or port-placement gap (v8 geometry, retraction morphs), not real anatomy. v10 should make that view possible. Meanwhile the s02 `grasp`/`hilum` captions say the grasper holds the lung while its jaws are out of frame; reword them (and add them to `mutedBeats`) if the owner prefers.
- **If wrong:** step data only (`src/app/walkthrough/steps/step0N.ts`, `src/content/practice_actions.json`); the 55° vein limit is one field in `targets.ts`.
- **Files:** `src/app/walkthrough/steps/step02.ts`, `step03.ts`, `walkthrough.config.ts` (`mutedBeats`, framing overrides), `src/content/practice_actions.json`, `src/content/targets.ts`.

## Q5. Ultra tier pixel ratio above the §6.10 cap
- **Question:** CONTEXT §6.10 caps the pixel ratio at min(dpr, 1.5). The Ultra tier uses min(dpr, 2) to be meaningfully sharper on HiDPI screens. Is that acceptable?
- **Assumption:** Yes, for Ultra only. Low, Medium and High keep 1 / 1.25 / 1.5. Ultra is never auto-picked above High unless the benchmark proves headroom.
- **If wrong:** Set Ultra `maxPixelRatio` back to 1.5 and the global adaptive ceiling to 1.5 in `src/core/config.ts`. Ultra then differs from High only in later stage-B features.
- **Files:** `src/core/config.ts`, `src/core/adaptiveResolution.ts`.

## Q6. High/Ultra budgets
- **Question:** `docs/PERF.md` now has a budget table per tier. Low and Medium come from CONTEXT §6.10. The High and Ultra numbers are provisional targets I set.
- **Assumption:** High 60 fps at 1080p on a discrete or strong iGPU, ≤ 400 MB texture memory; Ultra the same frame target at up to 2× pixel ratio.
- **If wrong:** Edit the tables; nothing in code depends on them yet.
- **Files:** `docs/PERF.md`.

## Q7. Wordmark size vs legibility in the outside view
- **Question:** The A6 AC says the wordmark should be "legible on two instruments in outside view", and also "small … not loud, as a maker's mark". At about 2 mm tall it reads only in close-ups. From the default outside orbit pose, even zoomed with the wheel, it is a few pixels (`qa/frames/HS/T930/outside-default.png`, `outside-zoom.png`, `outside-zoom2.png`, plus crops at device pixel ratio 2).
- **Assumption:** Keep it a true maker's mark (small). Legibility is shown in close-up crops.
- **If wrong:** Raise `instruments.wordmark` size (height/length) in `src/scene/instruments.config.ts`. It's one value, with no code change and no program change.
- **Files:** `src/scene/instruments.config.ts`.

## Q8. Lobe-side vein stump: free end vs soft target
- **Question:** The spec says the lobe-side piece keeps the lobe pin and has a "free end under gravity". With a fully free end, the solver over-stretched the stump, which showed as a pale ribbon. Is it acceptable for the lobe stump to keep soft targets, so it rides the lobe and its cut end springs back about 3 mm?
- **Assumption:** Yes. It moves with the middle lobe (6 mm when the lobe moves 6 mm) while the heart stump stays almost still (0.15 mm).
- **If wrong:** In `src/scene/veinChain.config.ts`, weaken the target compliance on split lobe pieces (tunable in `?tune`) and revisit stump stretch limits.
- **Files:** `src/scene/veinChain.ts`, `src/scene/veinChain.config.ts`.

## Q9. "The vein parts as the knob passes"
- **Question:** A5 asks for the vein to part progressively under the firing knob. It currently splits in one go at the end of the 1.2 s knob travel. The staples form behind the knob and the jaws hold it flat throughout.
- **Assumption:** Acceptable for stage A, because the split is hidden inside the closed jaws until they open.
- **If wrong:** Add a progressive cut: per-vertex reveal of the cut by knob position, as a uniform, in the vein shader (`veinChainShader.ts`). About one small task.
- **Files:** `src/scene/veinChainShader.ts`, `src/app/wireM4.ts`.

## Owner answers (chat, 2026-11-20)
- **Q3:** provisional 3ICS position is right. Keep it.
- **Q4:** the anterior-superior port is OK (staplers through 3ICS in s05/s07 stay). The owner's correction on item 1:
  the vascular stapler's head is **not rigid**. It articulates in any direction. The user tilts, angulates and rotates
  it with the mouse wheel while stapling. Tasks T970–T972: a 3-DOF head (tilt, angulate, roll) driven by modifier+wheel;
  the approach check measures the articulated jaws, not the shaft, so the vein's 55° override goes back to the 45° default.
- **Q5:** acceptable (Ultra pixel ratio 2).
- **Q6:** OK (High/Ultra budgets stand).
- **Q7:** "maybe": undecided. Wordmark stays small; still `[!]` until the owner picks a size.
- **Q8:** yes (lobe stump keeps soft targets).
- **Q9:** OK (split at end of fire stays).

## Stage B questions (orchestrator, 2026-11-20; assumption taken, work continues)
- **Q10 Base source.** `thorax_sim_v3.glb` and `RML_v8.glb` are gone from disk. **Assumption:** base = `assets_base/thorax_context.glb`, a snapshot of the git-tracked shipped opt.glb with the v8 model + old ports removed (already compressed; no second lossy pass). **If wrong:** re-supply thorax_sim_v3.glb in assets_src and point the manifest `base` at it.
- **Q11 Shipping rule.** CLAUDE.md says only `thorax_sim.opt.glb` + decoders ship; stage B needs per-tier KTX2 packs and the instruments glb. **Assumption:** ship `tex_1k.glb`, `tex_2k.glb`, `instruments.opt.glb` too (nothing from assets_src raw); dist test updated. **Owner:** please amend the CLAUDE.md hard rule (orchestrator did not edit it).
- **Q12 Pack format.** One texture-only glb per tier: Low 1K; Medium/High/Ultra 2K (Ultra reuses 2K). dropTopMip only on base textures.
- **Q13 Encoder.** KTX-Software is fetched once at build time from GitHub (sha-pinned, existing optimize-assets behaviour). No network → WebP per tier fallback.
- **Q14 Pack budget.** basecolor ETC1S; normal + ORM UASTC (packed B channel needs it). Sizes recorded, no cap until the owner sets one.
- **Q15 `fissure_connective_tissue`** (in v10, not in the spec table): drawn with the connective look, not dissectable this slice.
- **Q16 `mediastinal_fat_ct`** (v3 base): kept, re-trimmed wherever `mediastinal_surface` covers it.
- **Q17 Lung colour gap.** The v3 colour transfer cannot run any more; lobes stay plain between B1 and B2c (T991).
- **Q18 Tool for layers 1–2.** Guided uses the peanut; practice accepts peanut or cautery on layers 1–2, cautery/peanut on strands.
- **Q19 RML lateral roll** dropped in steps 2–3 (incl. step 3 "ease" beat); start pose is retract_hilum 0.30.
- **Q20 Steps 4–9 need retract_hilum 1.0.** Guided step 3 ends with a "clear remaining fascia" beat; practice step 4 requires the cleared share.
- **Q21 Grasper sub-options.** The modelled grasper serves both retractor and ring-clamp sub-options.
- **Q22 Chain particles.** Native shipped points (32/41/33) on every tier; `chainPoints` retired; ms measured per tier.
- **Q23 "Cleared over and around the veins".** Share = cleared layer 1–2 vertices with `_VEIN_SHOW` ≥ 0.5 within a config radius of the chain.
- **Q24 Picking.** A hit on `mediastinal_surface` resolves to the nearest pick-only structure (pericardium, SVC, phrenic) for labels and the danger zone.

## Owner answers (chat, 2026-11-20, stage B)
- **Q10:** build from what is there today (the opt.glb snapshot); refine on newer models always.
- **Q11:** yes, per-tier texture packs are to be added (ship tex_1k/tex_2k + instruments glb). CLAUDE.md rule still to be amended by the owner.
- New standing request: keep a running time + token tally, a row after each major task → docs/BUILD_TALLY.md (script: scripts/build-tally.mjs).
- **Q12:** agreed (Low 1K; Medium/High/Ultra 2K until 4K masters exist).
- **Q13:** agreed (pinned build-time fetch OK; the no-network rule is runtime). If the WebP fallback is ever used, say so in the report and docs/PERF.md.
- **Q14:** agreed on formats; no hard cap. Flag in the report if tex_1k > 10 MB or tex_2k > 30 MB (owner placeholders).
- **Q15:** agreed.
- **Q16:** agreed, condition: mediastinal_fat_ct must never show through or flicker against mediastinal_surface; any of it visible beyond the new surface's edge takes the new fat look (no colour step).
- **Q17:** agreed; no look gate judged on frames from the B1→B2c window.
- **Q18:** agreed; guided peanut only; practice peanut or cautery; cautery touching a vein keeps the thermal-injury complication.
- **Q19:** agreed.
- **Q20:** agreed, conditions: the limit rises only as fascia is cleared (no jump to 1.0 at division); step 4 may start once the limit reaches a config threshold (start 0.85).
- **Q21:** agreed for now; report must note the ring clamp needs its own model later.
- **Q22:** agreed.
- **Q23:** agreed (`_VEIN_SHOW` = RML vein, V4, V5 only, not the superior PV — intended).
- **Q24:** agreed; where no pick-only structure lies within a few mm of the hit, label it "pericardial fat". Phrenic danger zone follows the pale band (built from the old nerve path; they line up).
- **Q25 (stage B, model) V4 slack at the step-2 start pose.** The ≥ 0.9 rest-length rule (spec B3) meets `collapse_RML`, which shortens V4 to 0.57 of its length: at retract_hilum 0.30 the chain must hold ~60 % extra length, which bows up over the fascia sheet (0.5 mm above the bed). **Assumption:** code keeps the slack in the bed (lateral S-curve + clearance under the sheet, T994b); the clean fix is a `collapse_RML` key that does not shorten V4 (model fault list).
- **Q26 (stage B) Stapler angle check after T987b.** One verdict (`staplerCheck`) now judges the seated, articulated jaws against the live target axis at both place and fire. Because the head can bend up to 45°, seated/programmatic placements on vessels essentially always pass; only the user's manual wheel pose is really gated. **Assumption:** acceptable (the real stapler articulates). **If wrong:** judge the shaft (or a smaller articulation allowance) for vessels in config.
- **Q27 (stage B, model) Lung pleura texture.** `lung_pleura_basecolor.png` has a regular polygonal web of grey-violet lines painted into the base colour; in the scope it reads as cracks/tiling even after code masks ~70 % of it (T991–T991c). **Ask:** a lung_pleura set with fine, irregular, low-contrast lobule markings (and the line mask only in the packed B channel, not in base colour). Listed for the B8 model fault list.
- **Q28 (stage B, model) Hilar sheet/fill are near-closed shells.** `mediastinal_pleura_hilum` and `hilar_fill_tissue` have only ~30 open edges each, so where the sheet ends against other structures its silhouette is a hard polygon outline ("shards"); code can only soften it at grazing angles (T1017). **Ask:** open, feathered sheet borders (or an edge-distance attribute) in the model. For the B8 model fault list.
