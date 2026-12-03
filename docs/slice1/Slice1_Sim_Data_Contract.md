# Slice 1 — physics data contract v2 (`sim_s1.json`, version s1-sim-v2, 2026-12-03)

Replaces v1. Built from `RML_slice1_blockout_v12.blend` geometry. Units metres; app/glTF axes (+X head, +Y patient right = up, +Z anterior; gravity −Y); 0-based indices.

## What changed from v1 and why
| Change | Why |
|---|---|
| The simulated pleura sheet is **gone** (`pleura` key is now only a note) | The v1 sheet bridged the fissures and tied the middle lobe to the upper lobe, lower lobe and mediastinum. That stopped retraction at 6 %. Each lobe's own surface is its visceral pleura. The hilar reflection will come back later as a designed part. |
| `bo_pleura` in the glb is the mediastinal film only (12,585 verts, static, pulse weights baked) | Same reason. Nothing lies on the lobes or the hilar vessels any more. |
| New tets: 1,088 nodes, 3,514 tets, 5,475 edges, min dihedral 15.6° (none under 15°), 55.7 ml | v1 had slivers (855, 621, 1878) and a tet pressed flat at the start of a pull (1909). All nodes start ≥ 0.7 mm clear of the colliders. |
| `lobe_RML.surface_edges` (2,622) | The lobe needs a firmer skin than its inside, or the grasp pulls a "tentacle" instead of moving the lobe. |
| `fissure_fusion.ties` (36) | Owner decision: the horizontal fissure (middle ↔ upper lobe) is partly fused at its base, the part nearest the hilum (22–31 mm from the pivot; 36 of the 86 contact nodes). The oblique fissure (middle ↔ lower lobe) is free. Dividing the fissure in a later slice = removing ties. |
| Rods: each branch's first point **is** its parent's point (`parent_point` index); join gap 0.000 mm | v1 branch roots started 3–4 mm inside the parent. Share one particle. |
| `retraction`, `camera_beat1`, `springs_start_values`, `static_test` | See below. |

## Keys
| Key | Content |
|---|---|
| `lobe_RML` | `nodes`, `tets`, `surface_tris`, `surface_node`, `surface_edges`, `hilum_weight` (1 within 8 mm of the pivot, 0 beyond 22 mm), `rod_coupling` `[node, rod, rodPointIndex, dist_m]` (171), `tet_min_dihedral_deg`, `stats` |
| `fissure_fusion.ties` | `[lobe node, anchor xyz on the upper-lobe surface, rest distance m]`. Tension-only soft spring to a fixed anchor |
| `rods.<name>` | `kind`, `points` (~4 mm apart), `radius`, `inside_lobe`, `fixed_root`, `parent`, `parent_point`, `rest_length_mm`. Names: spv, trunk, V4, V5, stem, B4, B5, A4, A5 |
| `retraction` | Definition of reflection (grasp-point angle about the pivot ÷ 90°), `hinge_axis` for the scripted pull, a suggested grasp node/point, jaw radius 8 mm |
| `camera_beat1` | `lens`, `aim`, `up`, `fov_deg` |
| `springs_start_values` | Physical spring constants (N/m, Pa) used in the static test; XPBD compliance = 1/k |
| `static_test` | What a frictionless static solve of this data gave at 9°, 18°, 27° of jaw travel |
| `meta` | `hilum_pivot`, axes, version |

## Static test (done before hand-off; approximate)
Jaw of 8 mm radius (17 nodes) moved about the hinge axis:
| Jaw angle | Lift | Edge stretch p99 / max | Rod stretch max | Fusion-tie stretch | Inverted tets | Sink into neighbours |
|---|---|---|---|---|---|---|
| rest | settle 1.7 mm | | | | 0 | 0 |
| 9° | 10.1 mm | 1.03 / 1.08 | 1.001 | 0.7 mm | 0 | 0 |
| 18° | 20.7 mm | 1.09 / 1.21 | 1.003 | 1.8 mm | 0 | 0 |
| 27° (= 0.30) | 29.8 mm | 1.22 / 1.71 | 1.005 | 2.1 mm | 0 | 0 |

Limits of this test: static, frictionless, penalty contact, the last step stopped early. The lobe **bends more than it turns**: at 27° of jaw travel the whole-lobe best-fit rotation is only about 13°. That is why v2 defines reflection by the grasp point, not by a whole-lobe fit.

## Render meshes (`s1_blockout.glb` v2)
Same 12 nodes and names as before, identity transforms, pulse attributes on the first ten. Only `bo_pleura` changed (now 12,585 verts, mediastinal film only, one piece, open).

## Known limits
- No pleura over the hilum: when the lobe is lifted the vein, and possibly the bronchus and artery behind it, are seen bare. This is temporary.
- Upper and lower lobes are static colliders. The fused part of the upper lobe does not really move; the code makes its render surface follow locally.
- Spring constants, the 20× skin, the 31 mm fusion zone and tie stiffness 2.4 N/m are design choices, not literature values. Pleural sliding friction: about 0.02 measured in rabbit pleura with pleural liquid (D'Angelo et al. 2004), about 8× higher when blotted dry; start at 0.05.
- CT-position anatomy; vessel sizes unconfirmed by a surgeon.
