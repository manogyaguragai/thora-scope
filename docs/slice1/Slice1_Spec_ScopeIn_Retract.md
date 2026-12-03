# Slice 1 specification — scope in, grasp and retract the middle lobe (Phase 0, v2)

Status: owner decisions folded in (2026-11-27).
References (owner's machine only, not in the repo): real-surgery frames 001_Real_00113 (grasp), 001_Real_00200 and 00290 (retraction).

## 0. Alignment with the live app (non-negotiable)
- **Axes:** export glTF = +X head, +Y patient right (= up), +Z anterior. **Gravity is −Y** (left lateral decubitus, right side up).
- **Placement:** every model node at the scene root, identity transform, never under `thorax_root` (scale 1.3).
- **Manifest drives everything:** `src/content/anatomy.json` holds source path, removed-from-base list, morph names, per-structure tissue/group/danger/pulse/hidden/dissect/divide flags. New objects are added there; code never hard-codes names.
- **Base scene:** chest wall, ribs, spine, left lung, `heart_rest`, aorta, IVC, oesophagus, vagus come from the v3 base.
- **Physiology clock already exists:** HR (default 75 bpm, `refHrBpm`) and RR from `procedure_steps.json`; `heartPhase`/`breathPhase` advance in `src/sim/physiology.ts`. Pulsation must be driven from these phases (no second clock) and by uniforms/attributes (rule: zero new shader programs after ready).
- **Shape keys:** the six keys stay in use for the live app during the transition; slice-1 motion comes from the physics layer.

## Scope
Beats 1–3 only. No dissection; artery, bronchus and azygos are not in view.
Patient: **left lateral decubitus** (right side up), left lung ventilated, right lung collapsed. Ports: scope anterior 5th ICS; grasper inferior 8th ICS; anterosuperior 3rd ICS empty.

## Beats
| # | Beat | Target frame(s) | Visible | Must NOT be visible | Behaviour |
|---|---|---|---|---|---|
| 1 | Scope in, lens at the inner edge of the anterior port | owner description | Mediastinum: pericardium/heart with fat and phrenic band, SVC, all **low and anterior in the image** (gravity side); collapsed middle lobe above/behind; port rim may frame the edge | Hilar vessels | Heart pulsation and ventilation-driven mediastinal motion visible |
| 2 | Grasp (inferior port) | 001_Real_00113 | Grasper from lower left holding the lobe edge; lobe pink with fine vessels, faint septal lines; sliver of hilum fat at the right edge | Vein outline, artery | Jaws indent the lobe a few mm; lobe edge folds over the jaws; no tear |
| 3 | Retract **up and back** to ~30 % | 001_Real_00200, 001_Real_00290 | Lobe lifted up and posterior; below: pericardial fat (pale yellow, fine red vessels) under glistening pleura; pale glistening ridge running diagonally = pleura over the vein; blue-grey tint where the vein is under thin film | Artery, bronchus, azygos, any hole/seam in pleura | Lobe moves as one soft body (stiffer near the hilum), sags toward gravity; pleura stretches as one sheet from pericardium onto the lobe underside; past the limit the lobe stops + warning |

## Anatomy (slice 1 only)
| Structure | Key facts (source) |
|---|---|
| Right middle lobe + edges of upper/lower lobes | Collapsed, operative pose; deflation uneven (parenchyma ~35 % more strain than bronchi; Nakao 2021) |
| Mediastinal pleura (one continuous layer) | Covers pericardium, SVC, phrenic nerve; reflects at the hilum onto the lobe; thin and see-through over the vein |
| Pericardium/heart surface with fat | Fat pale yellow, fine red vessels; soft then stiffening (≈1.6–2.9 → 12–32 kPa at 30 % strain; Alkhouli 2013) |
| Phrenic nerve + pericardiophrenic vessels | Pale band; nerve CSA ≈1 mm² |
| RSPV + middle lobe vein (V4/V5 → common trunk → RSPV) | RSPV ostium ≈11–14 mm (Kim 2005; other CT series) |
| SVC (visible part) | Normal diameter 1.2–2.2 cm; collapses with positive-pressure inspiration |

## Pulsation model (from physiology)
Three sources, all from the app's existing heart/breath phases:
1. **Ventricular** (pericardium over the ventricles): sharp systolic contraction, slower diastolic relaxation. Healthy LV peak radial displacement ≈5.6 mm; visible pericardial surface amplitude set lower near the right atrium.
2. **Venous** (SVC, right atrium, pulmonary veins): biphasic: a wave (atrial contraction, end-diastole), x descent, v wave (filling during ventricular systole), y descent (tricuspid opening). Small amplitude (≈1 mm, to tune).
3. **Ventilation** (left lung ventilated at RR): mediastinum rocks slightly each breath; SVC narrows on positive-pressure inspiration.
4. **Transmission** to the collapsed lobe: attenuated with distance from the heart.

## Behaviour targets
Stiffness order: vein ≫ pleura/fascia > fat ≈ lung. Broad sag of the lobe; the inner frame keeps the hilum end. Pleura soft then resisting, no tear in this slice. Limit ~30 % + warning.

## Pass / fail
1. Each beat matches its target (beat 1: owner description) from the same port.
2. No hole, seam, colour break or rope band in the pleura.
3. Smooth surfaces: no CT steps, folds, shards.
4. Lobe motion reads as soft tissue under gravity (−Y).
5. Pulsation reads as a real heart (owner judges): ventricular beat + biphasic venous + breath.
6. Loads in the app with manifest/config changes only; ≥60 fps Medium on the owner's laptop.
