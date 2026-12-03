# Build tally: time and tokens spent building ThoraScope

Owner request (2026-11-20): keep a running total, add a row after every major task (each B-item, gate or batch end).

**How to add a row:** `node scripts/build-tally.mjs --since <the "to" time of the last row, ISO UTC>` and append one row,
then add the period to the running totals. The script reads this project's Claude Code transcripts (main sessions and
subagents). Claude Code deletes old transcripts after a while, so the **totals here are the record**: never recompute
them from scratch.

- **Wall-clock h:** time anything was working, all transcripts merged; parallel agents count once; gaps > 10 min not counted.
- **Agent h:** the same per transcript, summed, so parallel agents add up.
- **Tokens:** input + cache write + cache read + output per API response. Most of it is cache reads, which are cheap; output
  is listed apart.

## Running totals (as of the last row)
| Wall-clock h | Agent h | Tokens total | of which output |
|---|---|---|---|
| 20.1 measured + ≥ 17.6 estimated | 76.6 measured (earlier: unknown) | 1112.6 M measured (earlier: unknown) | 4.37 M |

## Rows
| Period (UTC) | Work | Wall-clock h | Agent h | Tokens | Output |
|---|---|---|---|---|---|
| 2026-11-03 → 2026-11-19 14:52 | M0–M8, v7/v8 model work, guided walkthrough T860–T893 | ≥ 17.6 (est.) | unknown | unknown | unknown |
| 2026-11-19 14:52 → 2026-11-20 04:05 | Hilum Slice stage A (T900–T961), stapler articulation T970–T972, stage B planning + T981/T982/T996/T997 | 7.5 | 28.1 | 425.1 M | 1.67 M |
| 2026-11-20 04:05 → 06:58 | Stage B: B1 ingest v10 (T981–T987, B1 gate), plus B2a/b, B3a/b, B4a–c, B5, B6a–c in progress/done | 2.9 | 11.2 | 204.4 M | 1.13 M |
| 2026-11-20 06:58 → 16:54 | Stage B: B2–B8 (materials, vein chains, dissection, SVC, instruments, views), gates, final frame pass | 9.7 | 37.3 | 483.1 M | 1.57 M |
| 2026-12-03 03:30 → 06:01Z | Slice 1: load, tets, rods, cloth, pulse (QA PASS); grasp/retract FAIL; token cap exceeded | 2.5 | 4.8 | 62.9 M | 0.52 M |
| 2026-12-03 07:18 → 08:21Z | Slice 1 fix round 1 (T1110): FAIL, reflection 0.062; stopped at 80 % of the 40 M cap | 0.9 | 1.2 | 32.0 M | 0.15 M (in+out) |
| 2026-12-03 09:34 → 09:45Z | Slice 1 round 3, after T1121 (load v2) | 0.2 | 0.3 | 5.1 M | 0.04 M (in+out) |
| 2026-12-03 09:34 → 09:54Z | Slice 1 round 3, after T1122 (lobe body, attempt 1: settle 7.9 mm FAIL) | 0.3 | 0.6 | 7.7 M | 0.07 M (in+out) |
| 2026-12-03 09:34 → 10:06Z | Slice 1 round 3, after T1122b (settle 4.13 mm, stopped after 2 attempts) | 0.5 | 1.0 | 10.7 M | 0.10 M (in+out) |
| 2026-12-03 09:34 → 10:18Z | Slice 1 round 3, after T1123 (RUL follow; max gap 1.74 mm open) | 0.7 | 1.4 | 13.2 M | 0.13 M (in+out) |
| 2026-12-03 09:34 → 10:31Z | Slice 1 round 3, after T1124 (rods v2, green) | 0.9 | 1.8 | 16.9 M | 0.18 M (in+out) |
| 2026-12-03 09:34 → 10:45Z | Slice 1 round 3, after T1125 (reflection 0.30 reached; torture red) | 1.2 | 2.2 | 19.7 M | 0.22 M (in+out) |
| 2026-12-03 09:34 → 11:18Z | Slice 1 round 3 (T1121–T1127): reflection 0.30 reached; settle + torture red; QA cut at 75 % of the 30 M cap | 1.6 | 2.8 | 22.4 M | 0.24 M (in+out) |
| 2026-12-03 11:29 → 11:32Z | Slice 1 round 4, after T1131 (review + fix pass) | 0.1 | 0.1 | 1.6 M | 0.01 M (in+out) |
| 2026-12-03 11:29 → 11:46Z | Slice 1 round 4, after T1132 + T1133 (settle 3.69 mm red; torture 2 bounds red) | 0.3 | 0.5 | 4.6 M | 0.05 M (in+out) |
| 2026-12-03 11:29 → 12:05Z | Slice 1 round 4, after T1135 (drive by mouse; ~10 M on its own) — T1133b still running | 0.6 | 1.3 | 17.6 M | 0.15 M (in+out) |
| 2026-12-03 11:29 → 12:28Z | Slice 1 round 4, after T1133b (torture green) — 73 % of 30 M: new work stopped, T1134/T1136 not started; QA next | 1.0 | 1.9 | 21.8 M | 0.19 M (in+out) |
| 2026-12-03 11:29 → 13:02Z | Slice 1 round 4 (T1131–T1137): drive by mouse + torture green; settle red; T1134/T1136 not started; QA PASS-with-defects | 1.4 | 2.4 | 23.5 M | 0.20 M (in+out) |

Note on the first row: no transcripts survive from before 2026-11-19. The ≥ 17.6 h is the logged activity in
`docs/PROGRESS.md` timestamps (2026-11-05 to 11-07, gaps capped at 30 min); work on days without timestamps is not
counted, so the real figure is higher. No earlier tally was found in the README or git history.
