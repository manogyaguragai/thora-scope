# ThoraScope — Slice 1, fix round 1: make the lobe retract to 30 % (follows `docs/SLICE1_REPORT.md`)

Owner prompt, 2026-12-03 (saved verbatim by the orchestrator as the spec of record for T1110).
Continue from the uncommitted slice-1 work in this checkout. Read `docs/SLICE1_REPORT.md` and `docs/slice1/*.md` first. Everything stays behind `?slice=s1`.

## 0. Budget and stop rules (mandatory)
- Caps for this round: **3 h wall-clock, 2.5 M non-cache tokens (input + output), and 40 M tokens including cache reads**. Whichever comes first.
- Run `scripts/build-tally.mjs` and write the three numbers to `docs/BUILD_TALLY.md` **at the end of every task below, before starting the next**. At 80 % of any cap: stop, write the report, stop.
- To keep cache reads down: one builder working through the tasks in order; **one** QA review at the end of the round, not per task. No visual-critic loops.
- A task that fails twice is stopped and reported. No third attempt.
- Do not commit, push or deploy. Do not edit `assets_src/` or `public/slice1/`.
- **Do not loosen a test bound to make it pass.** Task 1 restores the bounds loosened last round. If a bound cannot be met, the test stays red and the report says why.

## Owner decisions on the report's four questions
1. Lobe support springs: keep as a stopgap only, changed as in task 4. The target is support by contact with friction.
2. Pleura limit: fix the measurement first (task 2), then give the loose spans slack (task 3). The limit may rise to at most 1.50, in config; never higher without the owner.
3. Beat-1 framing: yes. Keep the lens point; change aim and roll (task 7).
4. Token cap: see section 0. Both are counted.

## Tasks (in this order)

### 1. Restore the test bounds
Put back the torture-test bounds loosened last round (inverted tets = 0 after any single step's recovery window as originally written; penetration bound as originally written). List the bounds before and after in the report. The tests may be red until tasks 4–5 land.

### 2. Pleura: pins and stretch measurement
Cause found last round: rest lengths are fixed, pinned nodes move with the heartbeat, so pulsation alone uses 1.14 of the 1.25 limit.
- Every pinned or attached pleura node gets the pulsation offset of what it sits on, by its own baked weights: codes 1, 3, 4 (static anatomy) and 5 (rods). No pin may be static while its neighbour pulses.
- Measure stretch for the **limit** on pulse-free positions: position minus that node's current pulsation offset (free nodes: the weighted offset from their baked weights). The solver itself keeps using real positions.
- The limit trips on the 95th-percentile edge stretch over edges that touch a code-0 or code-2 node, not on a single edge.
- **Check:** at rest with pulsation on, the limit metric stays below 1.03 for 60 s.

### 3. Pleura slack on the loose spans
A real pleural reflection has a fold of spare tissue at the hilum; the blockout sheet was fitted tight, so it has none.
- Multiply the rest length of every edge with a code-0 node by `pleuraFreeSlack` (config, start 1.20), and of edges joining a code-2 node to a code-1 or code-5 node by `pleuraHilumSlack` (config, start 1.15). Bending stiffness low on these edges so the spare length hangs as a fold, not a balloon.
- At rest the slack must settle under gravity without flapping and without passing through the lobe or mediastinum (collide the sheet nodes with both at a 0.3 mm skin).
- Raise `pleuraStretchLimit` only if 30 % is still not reached after this task, in steps of 0.05, to at most 1.50. Report the value needed.
- **Check:** rest frame from the beat-1 lens shows no visible bulge or wrinkle wider than about 3 mm.

### 4. Lobe support
- Add Coulomb friction to lobe-surface contacts with the lower lobe, upper lobe and mediastinum (`lobeContactFriction`, config, start 0.6).
- Keep the all-node support springs, but scale their stiffness by `(1 − graspActive)` with a 0.3 s ease, so they vanish while the lobe is held and return on release. Try `supportSpringScale` 0 at rest with friction on; if the lobe stays put within 3 mm for 60 s, leave the springs off entirely and say so.
- The hilum springs (`hilum_weight ≥ 0.9`) are separate and stay on.

### 5. Grasp stability
Last round: up to 61 inverted tets and 2.9 mm sinking while held.
- The grasp is a compliant constraint with a force cap (`graspMaxForceN`, config, start 3 N): if the jaw target moves faster than the tissue can follow, the tissue lags; it is never teleported.
- Clamp the jaw-target speed fed to the solver (`graspMaxSpeed`, config, start 0.15 m/s).
- While `graspActive`, raise solver sub-steps (config, start ×2) if the p95 budget of 6 ms allows.
- Remove tet 855 from all constraints and from the inversion count (flat sliver in the data; it will be fixed in the next Blender data revision). Report any other tet inverted at rest.
- **Check:** restored torture test green.

### 6. Rod root joins
The 3–4 mm gaps at the V4/V5 and B4/B5 roots come from the data contract, not your code: branch centre-lines start inside the parent, not at its last point.
- Attach each branch's first point to the **nearest point on the parent polyline**, keeping the rest offset vector in the parent's local frame. Do not snap it to the parent's last point.
- Skin the render vertices near a join to whichever rod they were nearest at rest; blend across 3 mm.
- V4 waviness under pull: raise the bending stiffness of vein rods until a pulled V4 is a smooth curve (report the value).
- **Check:** no gap or step > 0.5 mm at the four joins at rest or at the stretch limit.

### 7. Beat-1 framing and the frames
- Keep the lens point from the first prompt. Camera up = world +Y (so gravity is down in the image); then apply the 30° scope by tilting the view toward −Y.
- Save three candidates to `qa/frames/S1/beat1_a/b/c.png`, aimed at: (a) the right-atrium centre A; (b) the midpoint of A and the hilum pivot H = (−0.0434, 0.0145, 0.0132); (c) H with the 30° tilt only. Target: pericardium, SVC and phrenic nerve in the lower half of the image, the collapsed middle lobe above. The owner picks.
- Re-shoot `beat2_grasp.png` with the jaws clearly closed on the lobe's free edge (grasp point: the lobe-surface node farthest from H that is visible from the lens) and `beat3_retract.png` at the reached limit, plus the 10 s clip with pulsation on.
- 26 render-pleura vertices lie beyond the sim sheet's edge: bind them to the nearest sheet triangle with clamped (not extrapolated) weights.

## Acceptance (owner judges)
1. With pulsation on, the lobe reaches **30 % reflection** before any limit trips; report which limit trips first and at what percentage. If 30 % is not reached with slack ≤ 1.20/1.15 and limit ≤ 1.50, stop and report the number reached. Do not go past those values.
2. At 30 %: no artery, bronchus or azygos in view; pleura one sheet, no hole.
3. Restored torture test green; `npm run check` green apart from the known flaky `retraction.spec.ts:86` (do not fix it here; report whether it failed).
4. Solver ≤ 6 ms p95 headless, with the grasp sub-steps.
5. Flag off: app unchanged.

## Report — append a "Fix round 1" section to `docs/SLICE1_REPORT.md`
Pass/fail per task with numbers; final config values that changed; reflection reached and the limiting constraint; test bounds before/after; data issues for Blender with ids (keep the earlier list, add new ones); time and the three token numbers against the caps; questions. Three status lines; append to `docs/PROGRESS.md`.
