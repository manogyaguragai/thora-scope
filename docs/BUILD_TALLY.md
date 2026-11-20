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
| 10.4 measured + ≥ 17.6 estimated | 39.3 measured (earlier: unknown) | 629.5 M measured (earlier: unknown) | 2.80 M |

## Rows
| Period (UTC) | Work | Wall-clock h | Agent h | Tokens | Output |
|---|---|---|---|---|---|
| 2026-11-03 → 2026-11-19 14:52 | M0–M8, v7/v8 model work, guided walkthrough T860–T893 | ≥ 17.6 (est.) | unknown | unknown | unknown |
| 2026-11-19 14:52 → 2026-11-20 04:05 | Hilum Slice stage A (T900–T961), stapler articulation T970–T972, stage B planning + T981/T982/T996/T997 | 7.5 | 28.1 | 425.1 M | 1.67 M |
| 2026-11-20 04:05 → 06:58 | Stage B: B1 ingest v10 (T981–T987, B1 gate), plus B2a/b, B3a/b, B4a–c, B5, B6a–c in progress/done | 2.9 | 11.2 | 204.4 M | 1.13 M |

Note on the first row: no transcripts survive from before 2026-11-19. The ≥ 17.6 h is the logged activity in
`docs/PROGRESS.md` timestamps (2026-11-05 to 11-07, gaps capped at 30 min); work on days without timestamps is not
counted, so the real figure is higher. No earlier tally was found in the README or git history.
