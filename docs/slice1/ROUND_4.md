# ThoraScope — Slice 1, round 4: make it playable and stable

Owner prompt, 2026-12-03 (saved verbatim by the orchestrator as the spec of record for T1131–T1137).

Date: 2026-12-03. For the Claude Code orchestrator (Claude Opus 5.5). Continue from the uncommitted slice-1 work (round 3, data v2) in this checkout. Everything stays behind `?slice=s1`. No new data files this round.

State after round 3 (`docs/SLICE1_REPORT.md`, "Round 3"): the scripted pull reaches reflection 0.30 with pulse on and no stretch limit first. Red: idle-settle test (4.13 mm vs 3 mm) and the torture test (4 inverted tets on a fast pull, 4.35 mm sink after release, skin stretch 1.717 after the 1.6 trip). Round-3 code has had no QA review. The owner has never driven the grasp himself: so far it is scripted only.

## 0. Budget and stop rules (mandatory)
- Caps: **3 h wall-clock; 30 M tokens including cache reads; 2 M non-cache tokens.** Stop new work at 70 % of any cap, so that the end-of-round QA review (task 7) always runs. Reserve it.
- A fresh builder per task, given only this prompt, `docs/slice1/Slice1_Sim_Data_Contract.md` and the files it needs. Run `scripts/build-tally.mjs` after every task and log it in `docs/BUILD_TALLY.md`.
- A task that fails twice is stopped and reported. No third attempt.
- Do not commit, push or deploy. Do not edit `assets_src/` or `public/slice1/`.
- Do not loosen a test bound. The only test changes allowed are the ones written in tasks 2 and 3.
- Stop any preview or dev server you start.

## Owner decisions on round 3's four questions
1. Idle settle: measure against the breath-shifted rest (task 2). The 3 mm bound stays.
2. Fused zone: yes, flat-topped falloff (task 4).
3. Beat 3 gets its own aim from the same lens (task 6). In theatre the camera holder follows the lobe.
4. Torture: yes, release damping and speed limits (task 3).

## Tasks

### 1. Review round 3's code (read-only reviewer, then one fix pass)
A fresh reviewer reads the round-3 diff in `src/slice1/` and its tests. It lists defects in three groups: wrong behaviour, rule breaks (magic numbers outside config, per-frame allocation, new shader programs after ready, flag-off path touched), and tests that pass by method change. One builder then fixes only the "wrong behaviour" and "rule break" items that take under about 30 lines each. Everything else goes in the report.

### 2. Idle-settle test measures the right thing
- Settle = max over lobe nodes of |position − (rest + that node's current pulse offset)|, i.e. pulse-free displacement, sampled as the maximum over the last full breath cycle, not at one instant.
- Bound stays 3 mm; drift, inversion and sink bounds unchanged.
- If it is still over 3 mm, report the value and where on the lobe; change nothing else. (Round 3 found about 1.2 mm of the 4.13 mm was breath phase.)

### 3. Stability on fast pulls and on release
- **Release:** when the jaws open, do not drop the hold in one step. Ease the grasp compliance from held to free over `graspReleaseEaseS` (config, start 0.35 s), and raise velocity damping on lobe nodes ×`releaseDampMul` (config, start 4) for `releaseDampS` (config, start 0.6 s).
- **Speed limits:** clamp every lobe node's speed to `nodeMaxSpeed` (config, start 0.25 m/s) each sub-step. Lower `graspMaxSpeed` to 0.08 m/s (round 1 found 0.06 stable, 0.15 is not).
- **Skin-limit overshoot:** when `lobeSkinStretchLimit` trips, hold the jaw target where it is (no further travel in the violating direction) in the same sub-step; the measured overshoot must stay under limit + 0.02.
- Contact on return: if the 6 ms p95 budget allows, run the collision pass twice per sub-step for `releaseDampS` after release only.
- **Check:** torture test green with its bounds unchanged (0 inverted, sink < 1 mm, reflection < 0.31, rod < 1.055, skin < limit + 0.02). Solver ≤ 6 ms p95.

### 4. Fused zone follows without a gap
- Falloff: weight 1 out to 5 mm from the nearest tie anchor, then smoothstep to 0 at 15 mm.
- Add a cheap metric on the debug handle: gap growth over the fused zone (mean, p95, max) at the current pose. Measure at reflection 0.30.
- **Check:** max gap growth < 1 mm at 0.30.

### 5. The owner can drive it (most important task this round)
Round 1 left this untested: "a grasper left holding in a port drives the grasp".
- With `?slice=s1`, the app's own grasper, inserted through `port_inferior_8ICS`, must be able to close on `bo_lobe_RML` and drag it. Closing the jaws on the lobe starts the slice grasp at the tip position (nodes within the jaw radius); moving the tip moves the grasp target; opening releases (task 3 easing).
- Use the app's existing instrument input as it is. Do not redesign the input. If the tip cannot reach or pick the lobe, report exactly why (picking mask, port cone, depth clamp) and fix only that.
- The reflection read-out and the two warnings (0.30 limit; tissue stretched too much) show through the existing warning component. Fix its text if it still says "fascia".
- The app's older shader grasp-deform must not also displace `bo_lobe_RML` (round 1 flagged a possible double offset).
- Write `docs/slice1/TRY_IT.md`: the exact command and URL, which port and tool to pick, what to click and drag, what the read-out should show, and how to reset.
- **Check:** a Playwright run that performs the same mouse actions as `TRY_IT.md` reaches reflection ≥ 0.25 and releases cleanly.

### 6. Beat-3 camera and frames
- Beat 3 uses the beat-1 lens with a new aim: **aim = (−0.076, 0.047, 0.046)**, up = (0, 1, 0), fov 70 (app axes; this is the beat-1 aim raised 20 mm in +Y). From a ray-cast on the 27° static pose the lifted lobe fills the upper half, a strip of the middle-lobe vein shows under its edge near the centre, and the mediastinum fills the lower half. Put it in config as `camera_beat3`. Ease from the beat-1 aim to it as reflection goes 0 → 0.30.
- Save `beat1_scope.png`, `beat2_grasp.png`, `beat3_retract.png` (at 0.30, beat-3 camera) and `beat3_10s.webm` (pull and hold, pulse on, camera easing). Also save `beat3_wide.png` from an outside view of the same pose, so the owner can see the whole lobe.
- Say plainly in the report what each frame shows, including whether the vein, bronchus or artery is visible bare (accepted for now; there is no pleura over the hilum yet).

### 7. End-of-round QA review (must run)
One fresh reviewer: checks the diff of tasks 2–6 against this prompt, re-runs unit tests, and looks at the frames. Its verdict goes in the report unedited.

## Acceptance (owner judges)
1. The owner follows `TRY_IT.md` on his laptop and can grasp, lift to the limit and release.
2. Unit tests green (idle settle, torture, clamp, rods, data); `npm run check` result reported.
3. Frames and webm saved; beat 3 shows the lifted lobe.
4. Solver ≤ 6 ms p95 headless; flag off, app unchanged.

## Report — append "Round 4" to `docs/SLICE1_REPORT.md`
Per task: pass/fail with numbers. The reviewer's defect list from task 1 (fixed / not fixed). Changed config values. Time and the three token numbers. Questions. Three status lines; append to `docs/PROGRESS.md`.
