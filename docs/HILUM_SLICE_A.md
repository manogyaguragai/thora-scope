# Hilum Slice, code stage A: spec of record (owner prompt 2026-11-19)

Copied from the owner's prompt so builders and a fresh session can read it. Owner amendment (chat, 2026-11-19): reference frames are in `~/Desktop/thorascope-reference-video/thorascope-reference-video/`. Read them in place and never copy them into the repo. Tasks are T900–T960 in `tasks.md`; questions go in `docs/QUESTIONS_hilum_slice.md`.

## Background
- Near and far tissue are equally bright. The frame looks soft and upscaled.
- Veins look like thick glossy purple vinyl and are rigid. A real vein is thin-walled and mobile, thins to a cord when stretched over a stapler, and flattens in the jaws.
- After stapling, the heart-side stump stays low. The lobe-side stump is free and moves with the middle lobe.
- One port is wrong. "Anterior" means toward the heart. The third port sits at the back below the scapula; it must be an anterior-superior port in the 3rd intercostal space, entering from above.
- Fat and bronchus show hard-edged blotch masks.
- Scope is one vertical slice: guided steps 2 and 3 (reflect the middle lobe, expose the hilum, dissect and divide the middle lobe vein). Bronchus, arteries, lobes and fissures are later slices. Build shared pieces (solver, port handling, tiers) so they extend to other structures, but only wire them to the vein now.
- RML_v10.glb and instruments_v1.glb are NOT available. Stage A is everything that does not need them. Do not start stage B (texture ingestion, layered dissection, modelled instruments, SVC filling, KTX2 packs, lobe soft body, Web Worker, screen-space passes).

## A1. Light, exposure, sharpness
- Scope light: inverse-square falloff from the lens, soft-edged cone, low ambient, so the far cavity goes dark. Re-tune auto-exposure for it.
- Find out why the frame looks upscaled. Check the dynamic-resolution floor and whether the post pass blurs. Raise the floor on capable hardware. Report the cause before changing values.
- Vessels: cut clearcoat; move vein base colour toward dull blue-grey and maroon. Values in `src/scene/materials.config.ts`.
- Replace thresholded noise masks on fat and bronchus with soft, height-blended transitions (interim; baked textures replace them in stage B).
- AC: before/after frames of steps 2 and 3 saved and opened; visual-critic answers "is depth readable" yes and "is any boundary hard-edged" no; `perf:probe` shows 0 new programs; Low preset holds its budget.

## A2. Ports
| New id | Replaces | UI label | Role in steps 2 and 3 |
|---|---|---|---|
| `port_anterior_5ICS` | `port_utility_5ICS` | Anterior port | Scope |
| `port_inferior_8ICS` | `port_camera_8ICS` | Inferior port | Lung grasper; vascular stapler after the hand-off |
| `port_anterosuperior_3ICS` | `port_retraction_8ICS` | Anterior-superior port | Peanut, clamps; holds retraction during stapling |
- One source of truth (manifest or config), no scattered strings.
- The first two keep their positions. The third moves. Final `skin_point`, `pleura_point`, `axis_into_chest` come with v10. Until then compute a **provisional** position at build time: anterior chest wall, 3rd intercostal space (between anatomical ribs 3 and 4), axis pointing down and back toward the hilum. Label it provisional in the manifest and in `docs/PROGRESS.md`. CONTEXT 7.2: `rib_R5` and `rib_R6` are two halves of one rib.
- Never edit `assets_src/`. Do the rename and override in the optimise script or the manifest.
- Ports are tubes, not blocks: replace each black block with a hollow cylinder built once at load. Short sleeve along the port axis from skin to just inside the pleura, a small flange at the skin, open at both ends, inner diameter from config (about 12 mm for the 12 mm stapler, 5 to 12 mm otherwise), dark matte or translucent grey. From inside the chest the scope sees a short tube end with the instrument coming out of it. Instruments and the scope pass down the centre without clipping the sleeve. A shipped mesh named in the manifest replaces the built one (v10 later).
- Update step data, walkthrough steps, practice actions, port chips, "Insert via" picker, compass, `docs/VIDEO_STEP_MAP.md` and tests. Steps outside 2 and 3: minimum change that keeps them working; list any step whose flow now looks clinically doubtful instead of redesigning it.
- Narration: captions that change no longer match recorded clips → mute those beats (do not delete clips); `tests/unit/voice.test.ts` accepts a muted beat via an explicit config list; list muted beats in `docs/PROGRESS.md`. (See QUESTIONS Q2: no voice system exists in the repo.)
- AC: no old port id left in `src/` or `tests/` (grep); full e2e green; outside-view screenshot showing all three ports on the chest as tubes, opened and checked against the rib count; one scope-view screenshot showing an instrument emerging from a sleeve.

## A3. Vein chain solver (pure TypeScript, no rendering)
New module, e.g. `src/sim/physics/`. No three.js imports.
- XPBD with small fixed substeps (config; start at 120 Hz), compliance in physical units, velocity damping.
- Chain = N particles (8–16), stretch constraints, bend constraints (i to i+2), per-particle soft target (posed rest position) with its own compliance.
- Ends pinnable to moving anchors. Colliders: capsules (shafts, jaws) and spheres (peanut tip).
- Per-particle outputs each step: `stretch` (segment length / rest) and `fill` (1 round, 0 flat); `fill` falls with tension and inside a closed jaw region.
- `split(chainId, s)` cuts at arc position s. Heart-side piece keeps its pin and gets a short retraction (config, 2–3 mm). Lobe-side piece keeps the lobe pin and a free end under gravity.
- Gravity toward the mediastinum (patient right side up; CONTEXT 7.1).
- No allocations in `step()`; typed arrays allocated once.
- AC (Vitest, Node): 10 simulated minutes with scripted collider motion → no NaN, bounded energy; released chain settles within 2 s; stretch 1.5× rest → radius factor ≈ 0.82 (1/sqrt(stretch)); after `split`, heart-side end moves < 4 mm from the cut point and the lobe-side end follows a moved lobe anchor; `step()` allocates nothing (heap check).

## A4. Veins rendered from chains (v9/v8 geometry)
- Build time (optimise script or load): fit a centreline to each vein mesh in the manifest for the middle lobe vein trunk and its two branches. Store per vertex: arc position, angle, radius. Sample the centreline in every shape-key pose so the chain's soft targets follow the existing keys. A shipped `*_centreline` object wins over the fitted one.
- Run time: particle positions and frames → small data texture made at load. Vein vertex shader rebuilds the tube around the chain, applies `stretch` thinning and `fill` flattening, corrects normals. Colour lightens with strain. Variant compiled at load.
- Pins: heart end follows heartbeat motion; lobe end follows the middle lobe (morphs, grasp, retraction).
- With no contact the vein sits where the shape keys put it today (compare screenshots).
- Main thread on every preset. Report solver time per frame.
- AC: steps 2 and 3 screenshots unchanged in vein position within tolerance when nothing touches the vein; retracting the middle lobe visibly tautens and thins the vein; pushing with the peanut deflects it and it settles within 2 s; 0 new programs; frame-time delta per preset.

## A5. Stapling the vein on chains
- Pass: anvil goes behind the vein; the chain rides over it.
- Clamp: jaws close over ≈0.4 s; particles between the jaws flatten.
- Fire: firing knob travels the cartridge over ≈1.2 s with easing; staple rows appear behind it (existing instanced staples, revealed by a uniform); the vein parts as the knob passes.
- Open: `split` at the cut. Both ends sealed flat with a staple line. Stumps at rest within 2 s.
- Vein division stops using clipping planes. Bronchus and artery division untouched.
- No vessel loop. A closed, unfired stapler does not swell the lobe side.
- Over-stretch past a config limit triggers the existing bleed and logs a complication. Durations, limits, stiffness in config and in a tuning panel behind `?tune` with JSON export. Every value marked "placeholder, surgeon to set".
- AC: frame sequence (pass, clamp, mid-fire, open, stumps at rest) saved, opened, judged against the reference frames; heart-side stump low and nearly still; lobe-side stump moves when the middle lobe moves; practice and guided step 3 complete end to end; e2e green; 0 new programs.

## A6. Peanut stain and instrument wordmark
- Peanut: stain 0–1 rises with dissection contact time; tints the gauze ball white → blood red, soft and uneven. Uniform-driven; resets when the tool is withdrawn and re-inserted (config).
- Wordmark: **ThoraScope** in white on the shaft of every instrument, small, near the handle end, readable not loud, as a maker's mark, via the existing instrument texture path at load. Switchable in config.
- AC: frames opened and judged: peanut clean, mid, stained; wordmark legible on two instruments in outside view; 0 new programs.

## A7. Instrument contact shadow
- Analytic capsule occlusion and soft shadow from each instrument shaft and tip onto tissue, in the tissue shader, uniforms with a fixed count set at load.
- AC: before/after frames; visual-critic "do instruments sit in the scene" yes; 0 new programs; Low preset holds its budget.

## A8. Quality tiers, scaffold only
- Four tiers Low/Medium/High/Ultra, each with its own config entry and its own budget table in `docs/PERF.md` (transfer size, frame time, solver time, texture memory).
- Selection: existing GPU check + ≈2 s benchmark on the loading screen (heaviest view rendered offscreen). User override in settings. A tier change reloads; never compile a new tier mid-session. Auto-downgrade stays.
- Wire only what exists today (resolution floor, wet film, contact shadow, chain particle count). Texture packs, AO, shadow maps, lobe physics = stage B: named empty hooks.
- `perf:probe` runs once per tier.
- AC: unit tests for selection and override; `perf:probe` green on all four tiers with 0 new programs; Low holds the 45 fps budget on the reference iGPU figures.

## Do not
Commit, deploy, edit `assets_src/`; start stage B; change complications or step logic beyond what the port change and vein stapling force (list anything forced); report headless fps as real fps.

## Human gates (never self-approve; mark `[q-owner]`, continue)
Owner: A1 before/after frames; A2 port screenshots; A5 stapling sequence; A6 peanut + wordmark frames; A7 contact shadow frames. Surgeon: all physics values, vein colour, anything clinically doubtful.

## Reports
End of each A-task and a final one: files changed; key decisions; commands + exit codes; unit/e2e/perf:probe; solver time; frame-time delta per preset; frame sheet paths (before, after, reference); failed/skipped checks; risks + questions; "background runs stopped: yes". Final adds: full QUESTIONS file, `[q-owner]` + `[!]` lists, muted beats, what stage B needs from v10.
