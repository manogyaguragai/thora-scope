# ThoraScope — Slice 1, round 3: new data (v2), retraction by the user's pull

Date: 2026-12-03. For the Claude Code orchestrator (Claude Opus 5.5). Continue from the uncommitted slice-1 work in this checkout. Everything stays behind `?slice=s1`.

Why this round exists: rounds 1–2 could not retract the lobe past 6 % because the data was wrong, not the code. The v1 pleura sheet tied the middle lobe to its neighbours across the fissures, and reflection was measured as a whole-lobe rigid rotation, which a soft lobe never does. Data v2 fixes both. Read `slice1_v2/docs/Slice1_Sim_Data_Contract.md` in full before anything else.

## 0. Budget and stop rules (mandatory)
- Caps: **3 h wall-clock; 30 M tokens including cache reads; 2 M non-cache tokens.** Whichever comes first. Stop new work at 80 % of any cap and write the report.
- **A fresh builder per task** (tasks 1–7 below), each given only this prompt, the contract and the files it needs. Do not carry one long builder context across tasks: last round, cache re-reads were 99 % of the tokens. One QA review at the end of the round.
- Run `scripts/build-tally.mjs` after every task and write the numbers to `docs/BUILD_TALLY.md` before starting the next.
- A task that fails twice is stopped and reported. No third attempt.
- Do not commit, push or deploy. Do not edit `assets_src/`.
- Do not loosen a test bound to pass. Bounds that this prompt changes are listed in task 7; change no others.
- Stop any preview or dev server you start before the task ends.

## Step 0 — copy the data
The owner has unpacked `ThoraScope_slice1_v2.zip` at the repo root as `slice1_v2/` (if it unpacked one level deeper, flatten it). Copy `slice1_v2/s1_blockout.glb` and `slice1_v2/sim_s1.json` over the files in `public/slice1/`, and `slice1_v2/docs/*.md` over `docs/slice1/`. Add `slice1_v2/` to `.gitignore`. Copy only.

## Tasks

### 1. Load data v2
- `sim_s1.json` is now `meta.version = "s1-sim-v2"`: new tets (1,088 nodes, 3,514 tets), `lobe_RML.surface_edges`, `fissure_fusion`, rods with `parent_point`, `retraction`, `camera_beat1`, `springs_start_values`, `static_test`. There is **no pleura sheet** (`pleura` is a note).
- Remove from the running sim: the pleura cloth, its skinning, its stretch limit and its tethers. Keep the source files if that is less churn, behind `sim.pleura.enabled = false`. `bo_pleura` is now a static mesh with baked pulse weights: render it exactly like `bo_mediastinum` (GPU pulse path).
- Remove the v1 data workarounds that v2 makes unnecessary: `dropTets [855]`, the three sliver guards, the nearest-segment parent links from round 2, the pleura re-base. Keep the general inversion guard.
- **Check:** loads with no console error; node/tet/rod counts match the contract; pulse attributes still present on ten meshes.

### 2. Lobe body
Start from `springs_start_values` (physical constants; XPBD compliance = 1/k):
- Tet edges k = 3000 Pa × rest length. **Surface edges × 20** (`surface_edges`). Hilum ramp × (1 + 7·hilum_weight). Volume: bulk 30 kPa.
- Hilum springs 200 N/m on nodes with `hilum_weight ≥ 0.9`. **Remove the all-node support springs** (and their grasp fade).
- Contact friction **0.05** (was 0.6), skin 0.5 mm, colliders as now.
- Fusion ties: for each `[node, anchor, rest]`, a tension-only spring of 2.4 N/m from the lobe node to the fixed anchor. Ties get the upper lobe's pulse offset at the anchor.
- **Check (60 s idle, pulse on):** settle ≤ 3 mm, drift 30→60 s ≤ 0.2 mm, 0 inverted tets, sink ≤ 1 mm. The static test predicts a 1.7 mm settle. If the lobe still drifts without support springs, report the direction and amount; do **not** put the springs back.

### 3. Upper lobe follows the fused zone (render only)
The upper lobe is a static collider, but where it is fused to the middle lobe its surface should not open a gap.
- At load, for each `bo_lobe_RUL` vertex within 15 mm of any tie anchor, store the nearest tie and a weight falling smoothly from 1 at the anchor to 0 at 15 mm.
- Each frame, displace those vertices by weight × (tie's lobe-node displacement from rest). CPU write on that vertex subset or a small uniform array; no new shader program after ready.
- **Check:** at the 0.30 limit the gap between the lobes over the fused zone stays < 1 mm; no visible crease at the 15 mm edge.

### 4. Rods
- A branch's first point is the same particle as `rods[parent].points[parent_point]`. `fixed_root` rods: first two points kinematic. `spv`: all points kinematic.
- Stretch 3000 N/m; bend as a spring between points i and i+2 (bronchus 4000, vein and artery 40); coupling 1500 N/m.
- Vessel limit stays `vesselStretchLimit` 1.05, measured on the whole rod (current length ÷ `rest_length_mm`). **Whenever `limitHit` is raised it carries a reason.**
- Rod skinning: blend across 3 mm at the joins (not done last round).
- **Check:** join gap/step ≤ 0.5 mm at rest and at the limit; the round-2 red test `slice1-rods (b)` green.

### 5. Reflection and grasp
- **Reflection = angle swept by the grasp point about `meta.hilum_pivot` since the jaws closed, ÷ 90°.** Replace the whole-lobe best-fit measure (keep it as a debug readout, `bodyTurnDeg`).
- Limit 0.30: the jaw target may not go past 27° of sweep; the existing warning shows. The rod limit also stops the pull, with its reason.
- New safety limit `lobeSkinStretchLimit` (config, start 1.6) on the 99th-percentile stretch of `surface_edges`: stop + warning ("tissue stretched too much") if exceeded. The static test gives 1.22 at 0.30, so it should not trip in a normal pull.
- Jaw radius 8 mm (`retraction.jaw_radius_m`). Keep the force cap, speed clamp and doubled sub-steps from round 2 if the 6 ms p95 budget holds; with 26 % fewer tets it should.
- **Check:** scripted pull from `retraction.suggested_grasp_point` about `retraction.hinge_axis` reaches 0.30 with pulse on and no stretch limit before it.

### 6. Beat-1 camera and frames
- Camera: `camera_beat1.lens`, `.aim`, `.up`, `.fov_deg` exactly (no extra 30° tilt). Predicted view: lobes in the upper half, mediastinum with the phrenic band in the lower half. Save `qa/frames/S1/beat1_scope.png`. If the app view differs from that description, save it anyway and say how.
- `beat2_grasp.png`: grasper from `port_inferior_8ICS`, jaws closed on the suggested grasp point.
- `beat3_retract.png` at 0.30 from the beat-1 camera, and a 10 s **video file** (webm) of beat 3 with pulsation on.

### 7. Tests
- Torture test bounds: inverted = 0 (after the inversion guard), sink < 1 mm, reflection < 0.30 + 0.01, rod stretch < 1.05 + 0.005, skin stretch < limit + 0.02. The pleura bound is removed with the pleura. No other bound changes.
- Real-limit clamp test: first stop is the 0.30 reflection limit.
- Data tests: v2 counts; every tie node is a surface node; every branch root equals its parent point.
- `npm run check`; report `retraction.spec.ts:86` separately if it fails (do not fix it here).

## Acceptance (owner judges)
1. Pulse on: the scripted pull reaches reflection 0.30 with no stretch limit tripping first.
2. Idle: no drift without support springs (task 2 numbers).
3. Frames and the webm saved; the report says plainly what each shows.
4. Solver ≤ 6 ms p95 headless during the grasp.
5. Unit tests green; flag off, app unchanged.

Known and accepted this round: with no pleura over the hilum, the vein (and possibly the bronchus and artery) is seen bare when the lobe is lifted. Report what is visible; do not hide it.

## Report — append "Round 3" to `docs/SLICE1_REPORT.md`
Per task: pass/fail with numbers. Compare your numbers at 9°, 18°, 27° of jaw sweep with `static_test` (lift, skin stretch p99, rod stretch, tie stretch). Changed config values. Any data problem with ids. Time and the three token numbers against the caps. Questions. Three status lines; append to `docs/PROGRESS.md`.
