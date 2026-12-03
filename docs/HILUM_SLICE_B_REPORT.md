# Hilum Slice — stage B final report (2026-11-20)

Spec of record: `docs/HILUM_SLICE_B.md`. Task board: `tasks.md` § "Hilum Slice — stage B". Log: `docs/PROGRESS.md`.
Questions + owner answers: `docs/QUESTIONS_hilum_slice.md` (Q10–Q28). Time/tokens: `docs/BUILD_TALLY.md`.

**Status at writing (22:55 local):** B1–B8 all run. One task still running: **T1019** (3 failing e2e specs from the
final full check; its own `npm run check` was at 66/110 e2e). Result to be appended below when it lands.

## Headline
- Everything in B1–B8 is built and wired; the look target (B8 ≥ 7/10) is **not met**: step 2 **5/10**, step 3 **4–4.5/10**
  (stage A: 4 and 3). B4 frame sequence 4/8 PASS. All gates are `[q-owner]` with frame sheets; never self-approved.
- Blocked after 2 fix rounds: T990 (fascia/fill look), T991 (lobe/tree textures), T999 (dissection edges) — residue in the lists below.
- Perf: 0 new shader programs after "ready" on all 4 tiers (64 → 64). Transfer: Low 20.8 MB, Medium/High/Ultra 25.5 MB.

## Per item
| Item | Result | Key tasks | Owner frames |
|---|---|---|---|
| B1 Ingest v10 | Done. Base = snapshot of the shipped opt.glb (Q10). v10 opt.glb 11.94 MB; per-tier KTX2 packs (tex_1k 8.3 MiB, tex_2k 13.0 MiB); instruments.opt.glb 0.14 MiB; ports from v10 extras; pick-only + centrelines hidden; v8 artery axis bug fixed (T987) | T981–T987, T985b, T987b | — |
| B2 Materials | Partly. Mediastinal surface, veins, fascia/fill, lobes/trees from shipped sets; triplanar from rest pose (no swim). Gate critic FAIL → polish T1017 | T989–T991c, T1017, T1014, T1018 | qa/frames/HS/B2/ |
| B3 Vein chains | Done. Shipped centrelines + junction tie; chain owns poses (≥ 0.9 length, slack kept under the sheet); stapled flat seams, stumps separate (6.2 mm) | T993–T995c, T1013 | qa/frames/HS/B3/T995c/ |
| B4 Limit + dissection | Logic done and wired (limit 0.30→0.55→1.0, segment states, free window, over-pull warning, UV masks, practice + guided). Look partly: gate 4/8 | T996–T1003, T1000b/c, T1002b/c | qa/frames/HS/B8/ (1–7, overpull) |
| B5 SVC filling | Done (two-peak wave, config); bulge is small | T1005 | qa/frames/HS/B7/svc-* |
| B6 Instruments | Done. Modelled grasper/peanut/stapler, 3-DOF head on the modelled joint, knob, blue cartridge, dark seated staples; gate 4/10 → polish T1016/T1016b | T1006–T1010c, T1016 | qa/frames/HS/B6/T1016b/ |
| B7 Views | Done. Lens on the anterior port at the owner pose, 0.30 start, grasper in frame; framing regressions fixed | T988–T988c | qa/frames/HS/B7/ |
| B8 Final gate | Scored below target; faults listed below | T1012, T1012a | qa/frames/HS/B8/ + INDEX.md |

## Final critic (B8)
| | Medium | High |
|---|---|---|
| Step 2 | 5 | 5 |
| Step 3 | 4 | 4.5 |

B4 sequence: 1 start FAIL (no cleft/vein visible), 2 sheet opened PASS, 3 sides PASS, 4 behind FAIL (= 3), 5 limit 0.55 FAIL (= 4),
6 divided FAIL (stumps not separated in the guided view), 7 beyond 0.55 PASS, over-pull warning PASS.

## Code faults (tasks created, not started — owner to prioritise)
1. **T1020** Mediastinal fat reads saturated orange with a heavy crimson vessel net; refs are pink-white (critic: regression). **Decision needed:** handover asks for yellow fat.
2. **T1021** Hilar film/fill read as opaque cream panels (fill alpha ceiling, tint) — with model `_THICK`.
3. **T1022** Step 3 glitches: b03 lobe vanishes (black void); b12 camera jumps to a wall view.
4. **T1023** B4 states 3–6 look the same — per-state shots; stapler fire-mid hidden by the sheet.
5. **T1024** Stump separation not visible from the guided lens.
6. **T1025** Dissection edges: straight polygon flaps / fill spikes; tension by local erosion.
7. **T1026** Peanut stain looks painted; pink strand flaps; lobe sheen on-axis; picker ignores cleared mask (drop `unoccluded: 0` framing overrides).

## Model faults (for the owner to pass back)
- **Q27** `lung_pleura_basecolor` has a regular polygon web painted in base colour → cracked/tiled lobes.
- **Q28** `mediastinal_pleura_hilum` / `hilar_fill_tissue` are near-closed shells → hard silhouettes; also fragmented UVs (42 % seam-duplicated positions) → tone patches.
- **Q25** `collapse_RML` shortens V4 to 0.57 of its length.
- The middle lobe vein trunk is 5–20 mm off the fascia sheet → no vein shape through the sheet at the start.
- Vein/stump UVs stretch into stripes at the stumps; V4/V5 fork is two tubes (known limit).
- Base model: jagged diaphragm–chest wall crease; `_THICK` vein window narrow at the lower V4/V5.

## Checks
- T1012a full check: lint 0, build 0, unit 590 passed; e2e 95 passed / 3 failed / 12 skipped → T1019:
  `actions.spec:105` (vein not divided in explore step 3), `cautery.spec:208` (stage A pixel check vs near-clear film),
  `retraction.spec:130` (flake). **T1019 result: pending.**
- perf:probe per tier (headless, not real fps): worst frame in scope phases Low 83 / Medium 217 / High 233 / Ultra 267 ms;
  Medium+ show ~125 long frames per practice run vs ~9 on Low → **check on a real laptop**.

## Open questions (summary; full text in QUESTIONS file)
- Q11: CLAUDE.md "only opt.glb ships" rule still to be amended by the owner (packs + instruments glb now ship).
- Q26: seated stapler placements on vessels nearly always pass the angle check (head bends 45°) — accepted assumption.
- T1020 fat colour (above). Surgeon-to-set values: reflection limits/shares, freedom radii, staple pitch, tension, SVC wave.

## Time and tokens
This stage-B batch (2026-11-20 06:58 → 16:54 UTC): 9.7 h wall-clock, 37.3 agent-hours, 483.1 M tokens (1.57 M output). Running totals in `docs/BUILD_TALLY.md`.

background runs stopped: T1019 still running at writing.