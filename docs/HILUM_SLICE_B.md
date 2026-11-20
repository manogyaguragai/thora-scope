# Hilum Slice, code stage B: spec of record (owner prompt 2026-11-20)

Copied from `assets_src/CLAUDE_CODE_PROMPT_hilum_slice_stageB.md` so a fresh session can read it from docs/. Owner (chat 2026-11-20): assets are in `assets_src/` (RML_v10.glb, instruments_v1.glb, textures_v10/, HANDOVER_v10_progress.md) — present, verified. `assets_src/` stays read-only and is left as placed. T970–T972 (stapler articulation) fold into B6. Reference frames: ~/Desktop/thorascope-reference-video/thorascope-reference-video/ (read in place).


You are the orchestrator for stage B of the Hilum Slice. Read `CLAUDE.md` first; every rule holds (**no git commits**, small tasks, config over magic numbers, zero new shader programs after "ready", browser runs inside the `flock` lock, visual work judged by opened screenshots). Then read `docs/HILUM_SLICE_A_REPORT.md`, `docs/QUESTIONS_hilum_slice.md`, the STATUS BOARD in `tasks.md`, and `assets_src/HANDOVER_v10_progress.md` (the model's handover note; sections 2, 3, 5, 6, 12 and 13 matter most).

## Where things stand
- Stage A passed its code checks but failed the look: the visual critic scored step 2 at 4/10 and step 3 at 3/10. Its complaints: the stapler is too big and pale, staples look like white chips, the two stumps do not separate clearly and have jagged cut edges, some tissue edges are still hard.
- Most of that was waiting on assets. They are here now. The owner has placed them in `assets_src/`:
  - `RML_v10.glb` (74 MB, textures embedded; replaces `RML_v9.glb`)
  - `instruments_v1.glb`
  - `textures_v10/` (PNG sets: `mediastinal_surface_*`, `hilar_fill_tissue_*`, `vein_wall_*`, `lung_pleura_*`, `artery_wall_*`, `inst_brushed_*`, `stapler_deck_basecolor`)
  - `HANDOVER_v10_progress.md`
- If any of these is missing, say so in your first report and stop; nothing in stage B works without them.
- The stapler articulation work (T970 to T972) continues; fold it into B6.

## How to run: autonomous
Same as stage A. Work through B1 to B8 without waiting. Questions go to `docs/QUESTIONS_hilum_slice.md` with the assumption you took; ask only if a wrong guess would break later tasks. Never self-approve a human gate: save the frame sheet, mark `[q-owner]`, move on. A task that fails twice goes `[!]`. Keep `docs/PROGRESS.md` current. Stop when B1 to B8 are done or blocked.

## Answers to stage A questions
- **Wordmark (Q7):** closed. The modelled instruments carry the wordmark as geometry on one side of the shaft. Legibility from the outside view is not required. Switch the texture wordmark off for the three modelled instruments.
- **Third port:** final data now ships in the model (B1).
- **View:** see B7.
- **Narration:** changed beats stay muted. The owner re-records at the end.

## Coordinates
The handover gives Blender coordinates (+X head, -Y anterior, +Z patient right). In the glb: glTF = (x, z, -y).

## Mandatory work, in this order

### B1. Ingest v10
- Manifest (`src/content/anatomy.json`) and the optimise script move to `RML_v10.glb`. It has 36 meshes and `cam_anterior_hilum`, no node transforms, the six shape keys on every moving mesh.
- New objects and how to treat them:

| Object | Treat as |
|---|---|
| `mediastinal_surface` | The visible mediastinum. One UV tile, own textures, shape key `svc_fill` only. |
| `mediastinal_pleura_hilum` | The hilar fascia, dissectable layer 1: one continuous thin sheet that runs from the pericardium, over all the hilar structures, onto the under surface of the lung. Six keys; it stretches between heart and lobe when the lobe is retracted. Vertex attributes `_VEIN_SHOW` and `_THICK` (0 to 1). |
| `hilar_fill_tissue` | Dissectable layer 2: the fat lying under that sheet. Same topology, 0.35 mm inside it. Same keys and attributes. |
| `middle_lobe_vein`, `_V4`, `_V5` | Rebuilt tubes with strip UVs (see B3). |
| `*_centreline` (three) | Edge-only line meshes. Never drawn. They feed the vein chains. |
| `port_anterior_5ICS`, `port_inferior_8ICS`, `port_anterosuperior_3ICS` | Modelled sleeves. Node extras carry `skin_point`, `pleura_point`, `axis_into_chest`, `inner_diameter_mm`, `role`, `ui_label`. These replace the provisional port and the built tubes. |

- **Do not draw** `pericardium`, `superior_vena_cava`, `phrenic_nerve_right` or `mediastinal_fat` where `mediastinal_surface` covers them. Keep them for picking, labels and the phrenic danger zone. Drawing both brings back the detached look.
- `hilar_connective_tissue` is still the v9 mesh; keep its current handling as layer 3.
- Textures leave the glb at build time and ship as KTX2 packs, one per tier (1K, 2K, 2K, 4K slot; masters are 2K and 1K today, so Ultra reuses 2K for now). Load only the chosen tier's pack.
- The base scene's three old port nodes are removed from what ships.

AC: app loads v10 on all four tiers; every v10 node is listed in the manifest with a role; no old port id or v9 path left (grep); unit tests for manifest and port data; `perf:probe` 0 new programs; transfer size per tier recorded in `docs/PERF.md`.

### B2. Materials from the shipped textures
Each set is base colour, normal, and a packed map (R occlusion, G roughness, B per table).

| Surface | Texture set | Mapping | Packed B channel |
|---|---|---|---|
| `mediastinal_surface` | `mediastinal_surface_*` | its UVs | fat thickness: drives soft back-scatter |
| `hilar_fill_tissue`, `mediastinal_pleura_hilum` | `hilar_fill_tissue_*` | its UVs (they tile 4 times) | height: drives erosion in B4 |
| Middle lobe veins | `vein_wall_*` | strip UVs (U around, V along, 40 mm per tile) | height |
| The three lobes | `lung_pleura_*` | triplanar in **rest-pose** object space, about 60 mm per tile | lobule lines and speckle: tint this by inflation state |
| `pulmonary_vein_tree` | `vein_wall_*` | triplanar, rest pose | height |
| `pulmonary_artery_tree`, middle lobe arteries | `artery_wall_*` | triplanar, rest pose | height |

- Triplanar must sample from the rest position so the texture does not swim under shape keys or physics.
- The film (`mediastinal_pleura_hilum`) is thin, pale and partly see-through with a wet highlight; it shares the fill tissue's base colour at low strength.
- `_THICK` says how much opaque tissue lies under the sheet at that point: 0 where the sheet lies directly on a **vein** (thin, the vein shows through clearly), 1 everywhere else, including over the artery and bronchus, which stay hidden under fat. Draw fat only in proportion to `_THICK`; where it is low, the sheet is a thin glistening fascia and the structure beneath is easily seen through it.
- `_VEIN_SHOW` marks where a middle lobe vein lies beneath: add a blue-grey tint there.
- Remove the runtime procedural texturing these replace. No thresholded masks remain on these surfaces.
- Bronchus and nodes keep their current look (later slices).

AC: before and after frames of steps 2 and 3 on Medium and High, opened; visual-critic says no plastic, no hard-edged boundary on these surfaces; 0 new programs; Low holds its budget.

### B3. Vein chains from shipped centrelines
- Use the shipped `*_centreline` objects (index 0 is the heart side; node extras `radius_mm` per point, `ring_verts` = 16). Drop the fitted centrelines for these three veins.
- Vein mesh layout: vertex 0 is the heart-end cap, then one ring of 16 per centreline point in order, the last vertex is the lobe-end cap.
- The first three points of V4 and of V5 coincide with trunk points -5, -3, -1. Tie each branch to the trunk there.
- **Let the chain own the poses.** In the model's retract poses the branches bunch up and overlap B5 by about 1.4 mm, because the old pose design shortens them. Use the shape-key pose only as a weak soft target and let length, bend and the two pinned ends decide the shape. A vein must never be shorter than about 0.9 of its rest length; slack shows as a gentle curve, not a crumple.
- Stumps: every cut vessel end must show either a stapled end or a lumen, never a blank or jagged edge. A stapled end is the ring pinched to a flat sealed seam with a staple line. Where any other vessel or airway in the app is shown cut without staples, cap it with a ring of wall around a dark lumen. The heart-side stump draws back and stays low; the lobe-side stump hangs free and follows the lobe. They must read as two separate ends within 1 s of the jaws opening.

AC: unit tests for the junction tie and the minimum-length rule; frames of rest, retracted, peanut push, and both stumps, opened and judged; no vein crumple in any guided pose; 0 new programs.

### B4. Reflection limit and dissecting the hilar fascia
Anatomy to respect. The hilar fascia is one continuous sheet joining the lung's under surface to the pericardium and the other anterior chest structures. It tethers the lung. It is thin over the veins, so they are easy to see through it, and it carries fat everywhere else. To divide a vein the surgeon opens the sheet over it with the peanut, then works along both sides and **behind** it until there is a clear plane all the way round. Only then can a clamp or the stapler's anvil pass behind it. As the sheet is divided the lung comes free and can be reflected further.

**Reflection limit (new; replaces "retract to the full pose").** The grasper's pull sets how far the lobe is reflected, as a weight on `retract_hilum` from 0 to 1, up to a limit:

| State | Limit on `retract_hilum` |
|---|---|
| Fascia intact (start of step 2) | 0.30 |
| Fascia being divided | rises smoothly from 0.30 toward 0.55 with the share of fascia cleared over and around the veins |
| Middle lobe vein divided | rises from 0.55 toward 1.0 as the remaining fascia is cleared |

- Until the vein is divided the limit never passes 0.55, however much fascia is cleared. The bronchus and artery are reached only after the vein is divided.
- Pulling past the limit does not move the lobe further and does no damage. Show a warning sign and a short message that the tissue is being stretched too much. No tear, no bleed, no logged complication.
- At 0.30 the opening is a narrow cleft. That is intended: the trainee widens it by dividing fascia. Set the start view close enough to work in it (B7).
- All numbers in config, marked "surgeon to set".

**Dissection.**
- Layers: sheet first, then the fat under it, then strands. A lower layer cannot be cleared where the layer above is intact.
- The guided hint for the first stroke points at the middle of the fascia, over and around the vein where it shows through. Not at the edge where the fascia meets the lung.
- One dissection mask per layer in that layer's UV space, painted by peanut strokes into render targets made at load. Erode with the height in the packed map's blue channel so edges break along fibres and lobules. No circular holes, no hard alpha edge.
- The sheet is under tension when the lobe is pulled. Opening it lets the edges draw apart along the line of pull, more at higher reflection.
- At the start nothing is bare: only the veins show, as shapes and colour through the thin sheet. The artery is not visible at all.
- **Each vein segment has three states**: covered, front cleared, free all round. A segment becomes free only after peanut strokes have passed along both sides and behind it. Track this per chain segment.
  - Covered or front-cleared segments stay tied to their bed and barely move.
  - A free segment lifts and moves with the peanut and can be pushed forward off its bed.
- **Passing the stapler needs a free window** at least as long as the jaw is wide (config). Guided mode refuses with a hint until the window exists. Practice mode refuses too, with the same warning style as over-pulling.
- Veins are always divided with the vascular stapler. There is no unstapled vein cut and no bleeding from a cut vein end in this slice.
- Keep the peanut stain and ooze from stage A.

AC: unit tests for the limit table, the three states and the free-window rule; frame sequence (start at 0.30, sheet opened over the vein, sides cleared, plane behind the vein, limit reached 0.55, vein divided, reflection beyond 0.55) opened and compared with the reference folders `001 LapSim`, `001 Real` and `002 Real`; the over-pull warning shown in one frame; guided and practice step 3 complete end to end; 0 new programs; Low holds its budget during strokes.

### B5. SVC filling
- Drive `svc_fill` on `mediastinal_surface` from the heart clock: 0 is collapsed (rest), 1 is full. Two-peak venous curve, slightly ahead of the ventricular beat. Amplitude and timing in config.

AC: frames at empty and full, opened; cost reported.

### B6. Modelled instruments
- Load `instruments_v1.glb` once at start. Roots: `grasper`, `peanut`, `stapler`. They replace the procedural lung grasper, peanut and vascular stapler. Other tools stay procedural.
- Conventions (Blender axes; convert with the rule above): each root is at the tip, +Z runs toward the handle, parts hinge about X. **To open a part, rotate it about X by `open_sign` times the angle**, up to `max_open_deg` (node extras).
- Stapler: `stapler_head` is the articulation joint (`articulation_axis`, `max_articulation_deg`); connect T970 to T972 to it. `stapler_knob` slides along -Z from `travel_start_z` to `travel_end_z`; drive it with the firing progress. `stapler_cartridge` takes the cartridge colour from config. `stapler_deck` already shows the staple slots.
- `peanut_gauze` has its own material: apply the stage A stain to it.
- The modelled stapler is true size (12 mm shaft, 60 mm jaws). Fix the critic's points: no oversized pale head; fired staples are small dark steel shapes sitting in the tissue, never white chips.
- Scope light: check the dark jaws do not vanish against dark tissue; adjust material values in config, not geometry.

AC: frames of each instrument in the scope view, open and closed, plus the stapler articulated and mid-fire, opened and judged against `002 LapSim` and `003 Real`; build-once rule held; 0 new programs.

### B7. View for steps 2 and 3
- Scope enters by `port_anterior_5ICS`. Verified in the model: lens near Blender (-0.088, -0.080, 0.074) looking at (-0.040, -0.028, 0.028), with the three collapse keys at 1.
  - `retract_hilum` at 0.30: a narrow cleft between lobe and mediastinum, fascia across it, no artery in view. This is the step 2 start.
  - At 0.55: a clear working cleft with the veins under thin fascia.
  - At 1.0: the fully opened hilum (only reachable after the vein is divided).
- Set the step 2 and step 3 start views from this, with the inferior grasper visibly holding the lobe, and close enough to work in the 0.30 cleft.

AC: start frames for steps 2 and 3 opened; the cleft, the grasper and the phrenic band are all in frame; no artery visible at 0.30.

### B8. Final look gate
- Run the visual critic on steps 2 and 3 on Medium and High against the reference folders. Target: 7/10 or better on both steps. Below that, list each remaining fault as either "code" (with a task) or "model" (for the owner to pass back).

## Known model limits (do not work around these in code; list them if they hurt)
- Fat on the mediastinum is laid out by noise, not anatomy.
- The fascia sheet and the fat under it share one unwrap whose texture repeats; seams may show up close.
- The lobes now have gentle modelled relief (about 1 mm) and a lung texture with lobule grooves; finer surface detail must come from the normal map.
- Instrument jaws have small teeth; `inst_brushed_*` is a brushed-metal normal and roughness tile to project along each shaft and jaw.
- In the retract poses the sheet's stretch comes from blended shape keys, not physics.
- The V4/V5 fork is two tubes, not one blended junction.
- The superior pulmonary vein stub is thicker than the middle lobe trunk (anatomically it should be); the trunk now flares to meet it, but the stub's own mesh still shows a seam.
- Textures are 2K and 1K.

## Do not
- Commit, deploy, or edit `assets_src/`.
- Start lobe soft-body physics, a Web Worker, or screen-space passes.
- Change complications or step logic beyond what B3, B4 and B7 force. The reflection limit and the free-window rule are approved changes to steps 2 to 4. List anything else forced.
- Report headless fps as real fps.

## Human gates (never self-approve; mark `[q-owner]` and continue)
- Owner: frames for B2, B3, B4, B6, B7 and the B8 score sheet.
- Surgeon: tissue colours, physics values, anything clinically doubtful.

## Report at the end of each of B1 to B8, and one final report
- Files changed; key decisions; commands with exit codes; unit, e2e and `perf:probe` results per tier; frame sheet paths (before, after, reference); failed or skipped checks stated plainly; open questions; "background runs stopped: yes".
- Final report only: the critic's scores, the "code" and "model" fault lists, and the full question file.
