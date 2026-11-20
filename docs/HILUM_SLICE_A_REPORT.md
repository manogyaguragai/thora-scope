# Hilum Slice, stage A: final report (2026-11-20)

Spec: `docs/HILUM_SLICE_A.md`. Tasks: `tasks.md` (T900–T961). Log: `docs/PROGRESS.md`. Frame index: `qa/frames/HS/INDEX.md`.
Nothing is committed and nothing is deployed. `assets_src/` is untouched, and no stage B work was done. About 130 files changed in the working tree.

## Verdict
- **Code gate:** module auditor GATE PASS (conditional). Every A1–A8 AC is met, with partials on A5 (Q9, progressive parting) and A6 (Q7, wordmark legibility). The "Do not" list is clean, §6.10 and §7 are clean, and the doc defects it found are fixed.
- **Visual gate:** the visual critic FAILED it after one polish round. A5 and A2: no. A1, A4 and A7: partly. A6: yes. Realism vs the references: step 2 4/10, step 3 3/10. Every visual gate is waiting on the owner (`[q-owner]`).
- **Full check #2** (`qa/logs/check-HS-gate2.log`):
  - lint 0, build 0, unit 500/500.
  - e2e 89/91 in that run. The contact-shadow spec flake was fixed afterwards (it now passes 2/2, `qa/logs/HS-contact-fix2.log`), giving 90/91.
  - The one remaining failure is the pre-existing walkthrough-s01-02 soft-assert "s01 rul: inset taller than the PiP" (184.3 vs > 186.8). It also fails on an untouched HEAD export and is outside the slice.
  - perf:probe EXIT 0: programs 55 → 55, heap across runs 0 %, peak 107 draw calls. All headless (ANGLE/OpenGL); fps figures are not real fps.

## Per task
| A | Task(s) | Status | Key result |
|---|---|---|---|
| A1 | T900, T900b, T901, T961 | q-owner | Upscale cause: preset scene render-target scale (Low 0.5) + bilinear upsample + full-strength edge AA, not the adaptive floor. Fixed: sceneScale Low 0.7 / Medium 1, gentler edge AA + capped unsharp in the same pass. Inverse-square headlight with a softer cone, scope-only ambient/env cut, scope-only exposure falloff, auto-exposure centre-weighted with a peak clamp. Vein: clearcoat 0.9→0.3 and dull blue-grey/maroon; artery/SVC clearcoat cut. Fat and bronchus masks softened. Edge-on veil feathered. Open: mid-field depth only "partly"; stair-steps on Low (no MSAA); faceted pleura rims (model). |
| A2 | T910, T911, T912, T912b | q-owner | New ids and labels from one source (`anatomy.json` `ports`); old ids appear only as `assetNode`. Provisional 3ICS port is computed from ribs at load (between anatomical ribs 3 and 4). Ports render as hollow sleeves. Steps 2–3: scope anterior, grasper inferior, peanut/cautery 3ICS, hand-off, then stapler inferior. Steps 4–9: port changes only. 25 muted beats. Open: the inferior grasper and the hilum never share a frame from the anterior port (model/port gap, Q4); the working ports read as level dots from the default outside view. |
| A3 | T920 | done | XPBD chain solver in `src/sim/physics/`, no three.js, 120 Hz, allocation-free, every §A3 AC unit-tested. |
| A4 | T921, T922, T922b | q-owner | Centrelines fitted with 0.1–0.4 mm residual; shipped `*_centreline` wins. Chain-driven vein shader: no-contact deviation 0.08–0.16 mm; the pulled vein goes dusky and narrower; the real peanut deflects it ~5 mm and it settles < 2 s. K per tier is 8/12/16 with no program change. Solver ≈ 0.02 ms/frame (headless). |
| A5 | T923, T923b, T923c, T924 | q-owner | Jaws act as solid plates and flatten the vein. Fire is 0.3 s compress + 1.2 s eased knob, with staples revealed behind it. Chain split; the vein no longer uses clipping planes. Heart stump retracts 2.5 mm and stays still (0.15 mm when the lobe moves); lobe stump follows the lobe (6 mm). Over-stretch raises the existing minor bleed. `?tune` panel with JSON export. Open: split happens at the end of the fire (Q9); the stapler looks oversized and pale on screen; staples read as chips; the stump cut rims are jagged. |
| A6 | T930, T930b, T930c, T961b | q-owner / [!] | Peanut stain: clean → mid → stained, uneven, also during the guided walkthrough. Wordmark is drawn at load and switchable, with dark ink on light shafts and no double copy. It is not legible from the default outside view (≈2 mm). Two fix rounds used, so `[!]`, pending owner Q7. |
| A7 | T940, T961 | q-owner | 8 capsule slots compiled at load. Measured drop at identical poses (`qa/frames/HS/final/contact/`, the stapler and peanut rows are the clearest): stapler 40, held grasper 20, peanut 18 luma. Visible but modest. |
| A8 | T950 | done | Tiers Low/Medium/High/Ultra; GPU check + ~0.75 s loading benchmark (picks High on this RPL-P iGPU); settings override reloads; per-tier floor, wet film and chain points; empty stage-B hooks; perf:probe passes on every tier. |

## [q-owner] tasks (owner visual gate, frames in qa/frames/HS/)
T900/T900b (A1), T911 + T912 (A2), T922 (A4), T923 + T923c (A5), T930 peanut (A6), T940 (A7), T960 module gate. T923c had no separate fresh QA; its frames were judged by the final re-critic.

## [!] tasks
- T930c, wordmark legibility in the outside view: two fix rounds used; it needs a size decision (Q7).

## Muted narration beats (no voice system exists, see Q2; the list is in `walkthrough.mutedBeats`)
s02: start, grasper-in, grasp, cautery-in · s03: cautery-in, handoff, stapler-in, scope-move, handback, ease · s04: tension, ring-in, out-12r · s05: clamp-in, stapler-in · s06: held, peanut-in, stapler-in · s07: lift, stapler-in · s08: release, bag-in, scope-back · s09: above, sucker-in.

## Critic's remaining top fixes (not started; for the owner to prioritise)
1. Stapler: on-screen scale (≈0.6× or a walkthrough camera at working distance), brushed-steel anvil and cartridge, fine silver double staple rows (config + code).
2. Stumps: larger gap, lobe stump visibly following the lobe pull, blood at the staple line (code), capped vein ends (v10).
3. Tissue: lower gloss, more translucent/warmer pleura and vein, fat tint, cap the cautery smoke veil in s02-b06 (config); the hard pleura/fat rims need v10 geometry.

## What stage B needs from v10
- Final `skin_point` / `pleura_point` / `axis_into_chest` extras for `port_anterosuperior_3ICS` (they override the provisional point automatically), and optionally modelled sleeves named in `ports.<id>.sleeveMesh`.
- `<vein>_centreline` objects for `middle_lobe_vein`, `_V4`, `_V5` (K points, heart end first; contract in `docs/MODEL_INTEGRATION.md`).
- Capped or closable vein ends at the planned cut, or enough rings near the cut for a clean seal, so the stump rims stop showing jagged edges.
- Thinner pleura and fat sheet edges (bevelled or alpha-friendly) for the faceted rims.
- A middle-lobe retraction pose in which the inferior-port grasper's jaws and the hilum are visible together from the anterior port (Q4 item 5/7).
- Baked tissue textures to replace the interim procedural masks (A1 bullet 4); modelled instruments (instruments_v1) carrying their own wordmark.

## Open questions (full contents of docs/QUESTIONS_hilum_slice.md)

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
  5. T912b: from the anterior-port scope the inferior grasper's jaws are never in the hilum frame (s02 grasp / hilum / pleura, s03 hold): every point of the middle lobe it reaches sits ≥ 51° off the lens's line to the hilum after the reflection (probe). The hand-off graspers through the anterior-superior and anterior ports do show (grip chosen where the scope sees it beside the hilum, `walkthroughConfig.reach.scopeSees`); the inferior grasper's release happens out of view.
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

background runs stopped: yes
