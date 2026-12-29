# PERF — budgets and measurements

Single record of performance against the CONTEXT §6.10 budgets. Current as of the M7 gate (T705, 2026-11-05).

**Environment (honest caveat).** "Measured" numbers come from `npm run perf:probe` (`qa/perf.json`, run
2026-11-05T02:40Z) and `npm run build`: headless Chromium on this machine's Intel UHD Graphics (ICL GT1) through
ANGLE/Vulkan, 1280×720, Medium preset, localhost `vite preview`. That is a real GPU, not SwiftShader, but it is
**not** the "mid-range iGPU at 1080p" of the budget, and the run is driven by a test script (page.evaluate
round-trips, forced GC). Sizes, shader programs, draw calls, triangles, texture memory and heap are
hardware-independent and trustworthy; fps, frame times and long frames are **indicative only**. Real fps is the
"User measured" column (steps below). Older SwiftShader entries in the probe log are software GL: ignore their times.

| Metric | Budget | Measured | How measured | Date | User measured |
|---|---|---|---|---|---|
| Initial JS (gzip, before lazy chunks) | ≤ 250 KB | 233 KB (entry 73.5 + three 84.3 + keybindings 71.8 + config 3.5) | `npm run build` gzip sizes of the entry + modulepreloads; guarded by `tests/unit/bundle-size.test.ts` | 2026-11-05 | — |
| Total first-load transfer | ≤ ~14 MB (glb ≤ ~12 MB) | 11.4 MB; glb 11.07 MB (10.6 MiB) | perf:probe network sum; file size of `public/models/thorax_sim.opt.glb` | 2026-11-05 | |
| Loading-screen first paint (localhost) | < 1 s | 156 ms (loading.spec: 128 ms) | perf:probe FCP; `tests/e2e/loading.spec.ts` | 2026-11-05 | |
| Load to interactive (localhost, mid laptop) | report; target < 8 s | 2.9 s medium (loading.spec, low: 2.0–2.9 s over 5 runs) | perf:probe `readyMs` (sum of the five loading stages) | 2026-11-05 | |
| Frame rate, 1080p, mid-range iGPU, Medium | ≥ 45 fps sustained; target 60 | indicative only: 50.4 fps avg, p95 16.7 ms (vsync-bound) at 1280×720 under automation | perf:probe; **user to measure** on real hardware with `?perf` | 2026-11-05 | user to measure |
| Long frames after "ready" (> 50 ms), scripted run | 0 headed/real GPU; headless: report only | main script 1 (max 67 ms, opacity cut-away); practice 4 per run (max 150 ms) | perf:probe (headless, test-driven: report only) | 2026-11-05 | |
| New shader programs after "ready" | **0** | 0: 32 → 32 (medium, main script and all 3 practice runs); low preset 33 → 33 (viewer.spec) | `renderer.info.programs.length` at ready vs end; viewer.spec asserts equality | 2026-11-05 | |
| Draw calls, scope / outside | ≤ 250 / ≤ 400 | scope: guided steps ≤ 60, free rig 34, practice 68, with instruments + effects (M4) peak 132; outside 92 (101 with hands) | perf:probe phases | 2026-11-05 | |
| Triangles rendered, scope | ≤ ~1.5 M | guided steps ≤ 479k, practice 490k, M4 instruments peak 964k; (outside 741k) | perf:probe phases | 2026-11-05 | |
| GPU texture memory (estimate) | ≤ ~300 MB on Medium | ≈ 107 MB (169 textures; RGBA8 × mips, excl. render targets) | perf:probe estimate | 2026-11-05 | |
| JS heap growth over 3 practice runs | < 10 % | 0 % (run 1 end 11.4 MB → run 3 end 11.4 MB) | perf:probe `practice` block, after CDP GC; see notes | 2026-11-05 | |

## Notes
- Texture size cap per preset: `quality.presets.*.textureDownscale` (true on low) makes the loader drop the top mip of every mipmapped KTX2 texture before upload (`src/scene/loader.ts`, T704): half resolution, about a quarter of the GPU memory. Medium/high keep full size; ≈107 MB measured is well under the 300 MB budget.
- Heap: the gate compares run-1 end vs run-3 end (0 %). Per-run growth (+15–17 %) is start → debrief closed and includes first-use lazy chunks (debrief, wireM5) and DOM; it is informational, not a steady-state leak signal.
- **Programs at ready: 32 on Medium, 33 on Low.** The M4 instrument, staple, effect and hands variants are compiled
  and warmed during loading (stages 4–5), so the count at ready is higher than M1's 26 (low). The invariant is
  0 new programs after ready, checked on every probe and in `viewer.spec`.
- **Scope-hidden names.** `spine`, `sternum` and `pa_left` are in `config.scope.hidden` (T702: drawn every step but
  never seen). The hidden set applies to the whole scope view, so they are also hidden in the free scope rig and in
  X-ray mode inside the scope. The outside view still shows them.
- **Mesh merging skipped.** Draw calls are far under budget (≤ 132 / 101 vs 250 / 400) and merging static meshes
  would break per-name picking, the layers panel, per-step hidden sets and per-mesh tissue variants. Revisit only if
  a budget is hit.
- **Known:** the bleeding decal is a camera-facing quad (not projected onto the surface; T506 open item).
- **Deferred:** service worker / offline glb cache (T704, `[>]`); long-cache HTTP headers on the hashed assets cover
  repeat visits.
- **Heap method.** Re-entering practice reloads the page (wireM5 restart), so heap is read after GC at the same
  points of 3 reloaded runs (practice ready, debrief closed). The gate is run-3 end vs run-1 end; the per-run
  +15–17 % (lazy debrief chunk + run log) is informational.
- Low and Medium render the scene at half resolution (`config.postfx.halfResScale`), the combined pass upsamples.
  `PERF_QUALITY=low|medium|high npm run perf:probe` forces a preset. perf:probe rebuilds `dist/` on every run;
  `PERF_NO_BUILD=1` reuses an existing build.
- T1005 SVC fill (`svc_fill` on mediastinal_surface): wave ≈ 0.00002 ms, whole `computeChannels` ≈ 0.0001 ms per frame
  (Node micro-bench, headless, not real-GPU timing); one extra influence write per frame only while the value moves
  by more than `morphEpsilon` and the mesh is shown. perf:probe: programs 66 → 66.

## Measure on your own laptop
1. `npm run build && npm run preview`, then open `http://localhost:4173/?perf` in Chrome or Edge, full screen at
   1080p, on mains power. Optional: `&quality=medium` pins the Medium preset (the budget's preset).
2. Wait for the scene, then read the overlay (fps, p95 frame time, draw calls, triangles, programs, pixel ratio, preset).
3. Do a full Guided walk (steps 1–7, both scope and outside view), then one Practice run to the debrief.
4. Record in the "User measured" column above: sustained fps and p95 during each, draw calls in scope/outside,
   programs at ready vs at the end (must be equal), and any visible hitches. Note the machine, GPU and browser.

## Detail: load path (T704, 2026-11-05)
Measured with `tests/e2e/loading.spec.ts` (Chromium, real GPU via Vulkan, localhost preview, low preset):
- FCP 128 ms (budget < 1 s). Ready (sum of the five stages) 2.0–2.9 s: download 44–89 · decode 0.9–1.7 s ·
  upload 141–280 · compile 68–138 · warmup 408–658 ms (5 runs; spread is machine load from parallel agents).
- Preloads: glb (`as=fetch crossorigin`, matches the loader's default-mode `fetch`) and Inter 400 woff2
  (`as=font crossorigin`, Vite rewrites the href to the hashed asset). The spec asserts one request each and no
  "preloaded but not used" console warning.
- Decoders: KTX2 transcode runs in three's KTX2Loader WorkerPool (4 blob workers); meshopt was on the main thread
  (MeshoptDecoder never had `useWorkers` called) and now uses a worker pool of the same size for the parse, torn
  down after. Decode wall time is unchanged within noise (A/B 0.89–1.14 s either way); the main thread is freed.
- Texture caps: `textureDownscale` (low) drops mip 0 of each mipmapped KTX2 texture at load (half size, ~¼ memory);
  medium/high keep the glb sizes (colour/rough ≤ 1024, normals 512, ADR-006). Needs main.ts to pass the flag (WIRING T704).
- dist: three's bundled `basis_transcoder.{js,wasm}` copy (571 KB) no longer emitted into assets/ (vite.config.ts
  plugin; app uses decoders/). dist 13.22 MB → 12.63 MB (includes other concurrent edits).

## Detail: render-cost audit (T702, 2026-11-05)
Numbers as of T702 (before M4 wiring; current values are in the table at the top). perf:probe, Chromium real GPU (ANGLE/Vulkan), medium preset, 1280×720. "Before" = tree at task start (incl. T111's
`intercostal_muscles` scope-hide); after = this task. Frame-time p95 (now in the probe output) is vsync-bound here.
| View | before calls / tris | after calls / tris |
|---|---|---|
| scope step 1 / 2 / 3 / 4 | 60/520k · 39/469k · 55/496k · 47/457k | 56/478k · 39/451k · 53/467k · 44/415k |
| scope step 5 / 6 / 7 / rig | 43/441k · 43/443k · 39/382k · 31/386k | 41/412k · 40/414k · 37/353k · 30/335k |
| outside | 86/738k | 86/738k (unchanged; outside shows everything) |
| frame-time p95 / programs | 16.8 ms / 25→25 | 16.8 ms / 25→25 |
- Static transforms: already in place (loader `freezeStatic`): every glb node `matrixAutoUpdate=false`, one
  `updateMatrixWorld` at load, root `matrixWorldAutoUpdate=false`. Nothing in the glb moves (morphs only); instruments,
  hands, staples, fluid and effects are separate objects with their own matrix handling.
- frustumCulled: on for all 87 glb meshes (none skinned/instanced). Off only for effects points/meshes (bounds change
  every frame, small pools). Morphed meshes (48) keep culling on with a load-time conservative sphere
  (`morphSafeBounds`): GLTFLoader's bounds assume morph weights sum to ≤ 1, the lobes combine collapse + shift + retract.
- Scope visibility: audited per step by hooking `onBeforeRender` (what is drawn) and a 120×72 pick-ray grid (what is
  seen). Left lung, left ribs, scapulae, clavicles, skin/fat/chest-wall muscle were already hidden; `spine`, `sternum`
  and `pa_left` were drawn in every step but never hit, so they joined `config.scope.hidden`. The vessel/airway trees,
  heart, aorta, oesophagus etc. are also unhit from the step poses but stay (mediastinal anatomy for X-ray in the
  scope and for the free scope rig). Ribs R1–R5 and costal cartilages are hit (poke through the pleura), so they stay.
- Static mesh merging: skipped. Draw calls are ≤ 56 scope / 86 outside against 250 / 400, and merging would break the
  per-name picking, layers panel, per-step hidden sets and per-mesh tissue variants. Revisit only if a budget is hit.

## Quality tiers (stage A, T950)

_T950b (orchestrator, 2026-11-20): per-tier feature fields now differ — wetFilm Low 0.7 / others 1; chainPoints Low 8 / Medium 12 / High + Ultra 16 (read at load by the vein chain, T922); contactShadow stays ON in every tier on purpose (A7 AC: Low must hold its budget with it; auto-downgrade can still switch it off)._

Four tiers, each a full entry in `config.quality.presets` (`src/core/config.ts`). Selection (`src/core/quality.ts`
`selectTier`): `?quality=` wins → stored settings choice (help overlay, "Apply and reload") → stored loading
benchmark result for this GPU (capped one tier above the device class; never from the low class) → device class.
The benchmark (`src/core/tierBenchmark.ts`, ≤ `quality.benchmark.budgetMs` = 2 s) runs once, on the first visit with
nothing stored, as the last loading warm-up hook: the opening (outside) view rendered offscreen at each candidate
tier's scene-target size + MSAA, from the cap downward; first tier with scene frame ≤ `maxFrameMs` (12 ms) wins. The
result applies from the next load; a lower result steps the current session down at once via the existing
no-recompile auto-downgrade (uniforms + pixel-ratio range). A tier change always reloads.

| Tier switch | Low | Medium | High | Ultra |
|---|---|---|---|---|
| Pixel-ratio cap / adaptive floor | 1 / 0.6 | 1.25 / 0.75 | 1.5 / 0.85 | 2 (min(dpr, 2)) / 1.0 |
| Scene target scale, MSAA | 0.7, off | 1, 4× | 1, 4× | 1, 4× |
| CA, grain | off | on | on | on |
| Particle cap per pool | 64 | 256 | 512 | 512 |
| Texture top-mip drop | yes | no | no | no |
| Wet film (micro-normal scale) | 0.7 | 1 | 1 | 1 |
| Contact shadow (T940) | on | on | on | on |
| Vein chain points (T922) | 8 | 12 | 16 | 16 |
| Stage B hooks (texture pack, AO, shadow maps, lobe physics) | null / off | null / off | null / off | null / off |

Wet film and chain points are read once at load (`setWetFilmScale(preset.wetFilm)`, `setCentrelinePoints(preset.chainPoints)` in
src/main.ts); the vein data texture is always 16 texels wide and K is a uniform, so no tier needs a different program.
Contact shadow is a strength-uniform switch (`setContactShadowEnabled`), on in every tier and also switched by auto-downgrade.

Budgets per tier (Low/Medium from CONTEXT §6.10; High/Ultra **provisional**, owner to confirm):

**Low** (reference: weak iGPU / software-GL fallback, 1080p)
| Metric | Budget |
|---|---|
| Transfer size | ≤ ~14 MB (glb ≤ ~12 MB) |
| Frame time | ≤ 22.2 ms sustained (≥ 45 fps) |
| Solver time (vein chains, main thread) | ≤ 1 ms / frame |
| GPU texture memory | ≤ ~100 MB (top mip dropped) |

**Medium** (mid-range iGPU, 1080p)
| Metric | Budget |
|---|---|
| Transfer size | ≤ ~14 MB (glb ≤ ~12 MB) |
| Frame time | ≤ 22.2 ms sustained (≥ 45 fps), target 16.7 ms |
| Solver time | ≤ 1 ms / frame |
| GPU texture memory | ≤ ~300 MB |

**High** (provisional: strong iGPU / entry discrete GPU, 1080p–1440p)
| Metric | Budget |
|---|---|
| Transfer size | ≤ ~14 MB (stage B texture pack may add a separate lazily loaded pack) |
| Frame time | ≤ 16.7 ms (60 fps) |
| Solver time | ≤ 1 ms / frame |
| GPU texture memory | ≤ ~400 MB |

**Ultra** (provisional: discrete GPU, HiDPI up to dpr 2)
| Metric | Budget |
|---|---|
| Transfer size | ≤ ~14 MB today; stage B pack budget TBD |
| Frame time | ≤ 16.7 ms (60 fps) at min(dpr, 2) |
| Solver time | ≤ 1 ms / frame |
| GPU texture memory | ≤ ~600 MB |

Per-tier `perf:probe` (T950, `PERF_QUALITY=<tier> PERF_PRACTICE_RUNS=0`, headless real GPU via ANGLE/OpenGL,
1280×720, Intel RPL-P iGPU; frame times vsync-bound and test-driven: **not real fps**). Practice runs skipped: the
practice script currently fails at the grasper retraction (`gated`, T912 port work in progress).

| Tier | Programs ready → end | Draw calls outside / scope step 3 | Triangles outside | Textures (≈ GPU MB) | Ready | p95 (headless, not real fps) |
|---|---|---|---|---|---|---|
| Low | 55 → 55 | 106 / 53 | 1.50 M | 115 (≈ 12 MB) | 3.4 s | 16.8 ms |
| Medium | 55 → 55 | 106 / 53 | 1.50 M | 115 (≈ 35 MB) | 3.4 s | 16.7 ms |
| High | 55 → 55 | 105 / 53 | 1.50 M | 115 (≈ 35 MB) | 3.4 s | 16.7 ms |
| Ultra | 55 → 55 | 106 / 53 | 1.50 M | 115 (≈ 35 MB) | 3.3 s | 16.8 ms |

Default selection on this machine (no `?quality=`, nothing stored): device class Medium (Intel iGPU) → benchmark
≈ 0.7–0.8 s, High scene frame 7.0–7.1 ms ≤ 12 ms → High stored; this session stays Medium, the next load is High.
Headless dpr is 1, so Ultra's min(dpr, 2) ratio is not exercised here; transfer is 10.69 MB on every tier (one glb).
Vein solver time per tier (T922/T923, `tests/e2e/vein-chain.spec.ts` "solver time", step 2 hilum view, 3 veins,
main thread; **headless SwiftShader / Node timer resolution 0.1 ms — relative only, not real-GPU numbers**):

| Tier | chainPoints K | solver ms/frame (avg) |
|---|---|---|
| Low | 8 | 0.021 |
| Medium | 12 | 0.020 |
| High | 16 | 0.034 |
| Ultra | 16 | 0.015 |

Node (unit, 3 × 12 particles): ≈ 9 µs/frame (T920). Budget: well under 0.5 ms on every tier.

### Stage B texture packs + instruments (T984, 2026-11-20)

`npm run assets:packs` (`scripts/build-packs.mjs`, also chained after `assets:optimize`). Formats per owner: base colour
ETC1S sRGB; normal + ORM UASTC level 2 + zstd 18 (RDO λ 1 on ORM only, never on normals). Edge = min(tier px, master
px); masters are 1K except `mediastinal_surface` (2K) and `inst_brushed` (512), so the two packs differ only in
`mediastinal_surface`. KTX-Software 4.4.2 fetched (sha-pinned); **no WebP fallback used**. Owner flag thresholds
(tex_1k > 10 MB, tex_2k > 30 MB): **not exceeded**.

| File | Bytes | MiB |
|---|---|---|
| `tex_1k.glb` (Low) | 8 674 996 | 8.27 |
| `tex_2k.glb` (Medium / High / Ultra) | 13 600 704 | 12.97 |
| `instruments.opt.glb` (all tiers; source 0.53 MiB) | 148 272 | 0.14 |

Per-tier transfer (main glb + its pack + instruments). **Main glb is still the v8 build** (`thorax_sim.opt.glb`
10 178 460 B, 9.71 MiB, with its embedded textures); T987 re-measures once the v10 glb ships without textures.

| Tier | Main glb | Pack | Instruments | Total |
|---|---|---|---|---|
| Low | 9.71 MiB | 8.27 MiB | 0.14 MiB | 18.12 MiB |
| Medium / High / Ultra | 9.71 MiB | 12.97 MiB | 0.14 MiB | 22.82 MiB |

These totals exceed the stage A ≤ ~14 MB first-load row: the owner set no pack cap (Q14); the v10 main glb will drop
its embedded textures, so T987's numbers are the ones to judge.

### Tier pack loading (T986, 2026-11-20)

Each tier fetches only its pack (`config.quality.presets.*.stageB.texturePack`: Low 1k, Medium/High/Ultra 2k), in
parallel with the main glb (bytes summed into the download stage); parsed with the main glb's KTX2Loader before
it is disposed; uploaded in stage 3 (not yet on any material: B2). `tests/e2e/texture-packs.spec.ts` checks the
request log per tier. Main glb is now v10: 11 938 380 B (11.94 MB, 11.39 MiB). perf:probe per tier
(`PERF_QUALITY=<tier> PERF_PRACTICE_RUNS=0`, real GPU headless; practice skipped, so the known PA18 stop (T987) is
not reached; guided steps 1–9, outside, OLV, clamp, X-ray, M4 phases all ran):

| Tier | Pack | Transfer (perf:probe network sum, MiB) | Programs ready → end | Ready |
|---|---|---|---|---|
| Low | tex_1k (8.27 MiB) | 20.65 | 66 → 66 | 3.5 s |
| Medium | tex_2k (12.97 MiB) | 25.35 | 66 → 66 | 3.5 s |
| High | tex_2k | 25.35 | 66 → 66 | 3.5 s |
| Ultra | tex_2k | 25.35 | 66 → 66 | 3.5 s |

### B1 gate (T987, 2026-11-20) — v10, practice ON

`PERF_NO_BUILD=1 PERF_QUALITY=<tier> PERF_PRACTICE_RUNS=1 npm run perf:probe` (one build, real GPU headless ANGLE/GL,
1280×720; frame times test-driven: **not real fps**). Guided steps 1–9, outside, OLV, clamp, X-ray, M4 phases and one
full practice run PA01→PA26 + complication all ran on every tier (PA18 fixed: v10 artery axis in targets.ts).
Transfer = probe network sum (main glb 11.39 MiB + tier pack + instruments + code/decoders).

| Tier | Programs ready → end (practice) | Peak draw calls | Draw calls outside / scope step 3 | Triangles outside | Textures ≈ GPU MiB | Transfer MiB | Ready |
|---|---|---|---|---|---|---|---|
| Low | 65 → 65 (65 → 65) | 111 (m4-tools) | 103 / 51 | 1.56 M | 46.7 | 20.80 | 3.6 s |
| Medium | 65 → 65 (65 → 65) | 111 (m4-tools) | 102 / 50 | 1.56 M | 98.4 | 25.50 | 3.6 s |
| High | 65 → 65 (65 → 65) | 112 (m4-tools) | 102 / 50 | 1.57 M | 98.4 | 25.50 | 3.6 s |
| Ultra | 65 → 65 (65 → 65) | 110 (m4-tools) | 102 / 51 | 1.57 M | 98.4 | 25.50 | 3.6 s |

Practice heap within the single run: 16.7 → 19.2 MB on every tier (the 3-run across-run heap gate is the default
`npm run check` probe). Transfer stays over the stage A ≤ ~14 MB first-load row (owner: no pack cap, Q14).

## Stage B final (T1012a, 2026-11-20)
`PERF_QUALITY=<tier> npm run perf:probe`, 3 practice runs each, headless Chromium on the real GPU (ANGLE/GL). Frame times
are script-driven headless numbers, NOT user fps. Raw: `qa/perf-<tier>.json`, `qa/logs/T1012a-perf-<tier>.log`.

| Tier | Programs (ready → end) | Transfer | Ready | Peak calls (phase) | Worst frame, scope phases | Practice runs: long frames / worst | Heap across runs | Result |
|---|---|---|---|---|---|---|---|---|
| Low | 64 → 64 | 20.8 MB | 3.8 s | 114 (m4-scope) | 83 ms (1 long) | 8–9 / 200 ms | 0 % | PASS |
| Medium | 64 → 64 | 25.5 MB | 3.9 s | 114 (m4-scope) | 217 ms (7 long) | 122–128 / 583 ms | 0 % | PASS |
| High | 64 → 64 | 25.5 MB | 3.9 s | 114 (m4-scope) | 233 ms (9 long) | 126–132 / 900 ms | −0.5 % | PASS |
| Ultra | 64 → 64 | 25.5 MB | 3.9 s | 114 (m4-scope) | 267 ms (8 long) | 130–131 / 850 ms | 0 % | PASS |

Open: Medium and up show ~125 long frames per practice run (Low ~9); worth a look on a real laptop before release.

## Bullectomy (2026-12-29, ADR-015)
Intel UHD (Raptor Lake-P, ANGLE/OpenGL), 1920×1080 window (979 px round picture), headed, 143 Hz display, apex held and
moved in the close view, production build:

| Quality | fps | frame p95 |
|---|---|---|
| Low | 143 | 7.0 ms |
| Medium | 127 | 13.9 ms |
| High | 128 | 13.9 ms |

Full operation in perf:probe (High, 1280×720): ready 1.0 s, transfer 5.5 MB, 13 → 13 programs, peak 24 draw calls /
181,294 triangles, 0 long frames. The probe now runs this once and fails on any new program. NVIDIA card not measured
(PRIME offload fell back to software GL under automation).

## Probe log (history)
Appended by every perf:probe run (newest last). Kept for trend history only; the table above is current.
SwiftShader entries are software GL: their times are meaningless.

### 2026-11-03T06:36:47.755Z (headless SwiftShader, script: orbit)
- FCP 132 ms · ready 3928 ms · transfer 11.29 MB
- programs 20 → 20 · textures 166
- ready: 92 draw calls, 821385 tris
- orbit: 92 draw calls, 821385 tris
- heap 5.6 → 5.9 MB
- long frames 64 (max 2733 ms), fps 1.4 — NOT representative (headless)

### 2026-11-03T06:40:00.061Z (headless SwiftShader, script: orbit)
- FCP 136 ms · ready 1383 ms · transfer 11.29 MB
- programs 20 → 20 · textures 166
- ready: 92 draw calls, 821385 tris
- orbit: 92 draw calls, 821385 tris
- heap 5.6 → 5.9 MB
- long frames 62 (max 3167 ms), fps 1.4 — NOT representative (headless)

### 2026-11-03T06:47:50.367Z (headless SwiftShader, script: orbit)
- FCP 128 ms · ready 3745 ms · transfer 11.31 MB
- programs 20 → 20 · textures 166
- ready: 92 draw calls, 821385 tris
- orbit: 92 draw calls, 821385 tris
- heap 5.7 → 6 MB
- long frames 62 (max 2500 ms), fps 1.5 — NOT representative (headless)

### 2026-11-03T07:29:13.216Z PASS (headless SwiftShader, script: orbit)
- FCP 148 ms · ready 6167 ms · transfer 11.31 MB
- programs 20 → 20 · textures 166
- orbit: 92 draw calls, 821385 tris
- heap 5.7 → 6 MB
- long frames 59 (max 10333 ms), fps 1 — NOT representative (headless)

### 2026-11-03T07:30:35.764Z PASS (headless SwiftShader, script: orbit)
- FCP 132 ms · ready 11163 ms · transfer 11.31 MB
- programs 20 → 20 · textures 166
- orbit: 92 draw calls, 821385 tris
- heap 5.7 → 6.1 MB
- long frames 58 (max 6333 ms), fps 1.1 — NOT representative (headless)

### 2026-11-03T07:47:50.411Z PASS (headless SwiftShader, script: orbit)
- FCP 156 ms · ready 12287 ms · transfer 11.32 MB
- programs 22 → 22 · textures 168
- orbit: 94 draw calls, 821387 tris
- heap 5.7 → 6.1 MB
- long frames 62 (max 8850 ms), fps 1.1 — NOT representative (headless)

### 2026-11-03T08:42:44.801Z PASS (headless SwiftShader, script: orbit)
- FCP 144 ms · ready 25038 ms · transfer 11.32 MB
- programs 22 → 22 · textures 168
- orbit: 91 draw calls, 785960 tris
- scope-step1: 65 draw calls, 600256 tris
- scope-step2: 44 draw calls, 549176 tris
- scope-step3: 53 draw calls, 546482 tris
- scope-step4: 51 draw calls, 530047 tris
- scope-step5: 47 draw calls, 513754 tris
- scope-step6: 48 draw calls, 516233 tris
- scope-step7: 43 draw calls, 455096 tris
- heap 5.7 → 6.2 MB
- long frames 73 (max 4916 ms), fps 1.3 — NOT representative (headless)

### 2026-11-03T09:00:51.461Z PASS (headless SwiftShader, script: orbit)
- FCP 140 ms · ready 49148 ms · transfer 11.32 MB
- programs 25 → 25 · textures 170
- orbit: 87 draw calls, 738378 tris
- scope-step1: 86 draw calls, 738377 tris
- scope-step3: 40 draw calls, 501594 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 44 draw calls, 473450 tris
- scope-step6: 44 draw calls, 473450 tris
- scope-step7: 40 draw calls, 414792 tris
- heap 7.9 → 8.1 MB
- long frames 56 (max 32465 ms), fps 0.4 — NOT representative (headless)

### 2026-11-04T18:05:11.729Z PASS (headless SwiftShader, script: orbit)
- FCP 156 ms · ready 89038 ms · transfer 11.32 MB
- programs 25 → 25 · textures 170
- orbit: 87 draw calls, 738378 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 40 draw calls, 501594 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 44 draw calls, 473450 tris
- scope-step7: 40 draw calls, 414792 tris
- heap 7.9 → 8.2 MB
- long frames 64 (max 15983 ms), fps 0.4 — NOT representative (headless)

### 2026-11-04T18:37:55.238Z PASS (headless SwiftShader, script: orbit)
- FCP 128 ms · ready 46972 ms · transfer 11.33 MB
- programs 25 → 25 · textures 170
- orbit: 87 draw calls, 738378 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 40 draw calls, 501594 tris
- scope-step3: 50 draw calls, 506178 tris
- scope-step4: 50 draw calls, 506178 tris
- scope-step5: 48 draw calls, 489743 tris
- scope-step6: 44 draw calls, 475877 tris
- scope-step7: 40 draw calls, 414792 tris
- heap 8.1 → 8.4 MB
- long frames 63 (max 40248 ms), fps 0.5 — NOT representative (headless)

### 2026-11-04T20:14:02.585Z PASS (headless SwiftShader, script: orbit)
- FCP 148 ms · ready 58610 ms · transfer 11.33 MB
- programs 25 → 25 · textures 170
- orbit: 87 draw calls, 738378 tris
- scope-step1: 86 draw calls, 738377 tris
- scope-step2: 40 draw calls, 501594 tris
- scope-step3: 50 draw calls, 506178 tris
- scope-step4: 50 draw calls, 506178 tris
- scope-step5: 48 draw calls, 489743 tris
- scope-step6: 44 draw calls, 473450 tris
- scope-step7: 40 draw calls, 414792 tris
- heap 8 → 8.3 MB
- long frames 60 (max 17299 ms), fps 0.4 — NOT representative (headless)

### 2026-11-04T21:43:37.250Z PASS (headless SwiftShader, script: orbit)
- FCP 116 ms · ready 93151 ms · transfer 11.33 MB
- programs 25 → 25 · textures 170
- orbit: 87 draw calls, 738378 tris
- scope-step1: 86 draw calls, 738377 tris
- scope-step2: 61 draw calls, 552674 tris
- scope-step3: 51 draw calls, 506179 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 48 draw calls, 489743 tris
- scope-step6: 44 draw calls, 473450 tris
- scope-step7: 44 draw calls, 475877 tris
- heap 8.1 → 8.3 MB
- long frames 67 (max 13733 ms), fps 0.5 — NOT representative (headless)

### 2026-11-04T22:19:23.341Z PASS (headless SwiftShader, preset low, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 120 ms · ready 12491 ms · transfer 11.33 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- orbit: 87 draw calls, 738378 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 40 draw calls, 501594 tris
- scope-step3: 51 draw calls, 506179 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 44 draw calls, 473450 tris
- scope-step6: 45 draw calls, 475878 tris
- scope-step7: 40 draw calls, 414792 tris
- outside: 86 draw calls, 738377 tris
- olv: 86 draw calls, 738377 tris
- clamp: 86 draw calls, 738377 tris
- xray: 86 draw calls, 738377 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.1 → 8.6 MB
- long frames 98 (max 12933 ms), fps 1.8 — NOT representative (headless)

### 2026-11-04T22:22:31.413Z PASS (headless SwiftShader, preset low, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 124 ms · ready 14123 ms · transfer 11.33 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- orbit: 87 draw calls, 738378 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 41 draw calls, 501595 tris
- scope-step3: 50 draw calls, 506178 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 45 draw calls, 473451 tris
- scope-step6: 44 draw calls, 475877 tris
- scope-step7: 40 draw calls, 414792 tris
- outside: 87 draw calls, 738378 tris
- olv: 86 draw calls, 738377 tris
- clamp: 86 draw calls, 738377 tris
- xray: 87 draw calls, 738378 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.1 → 8.5 MB
- long frames 89 (max 10600 ms), fps 1 — NOT representative (headless)

### 2026-11-04T22:28:42.604Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 120 ms · ready 31114 ms · transfer 11.33 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- orbit: 86 draw calls, 738377 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 40 draw calls, 501594 tris
- scope-step3: 50 draw calls, 506178 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 44 draw calls, 473450 tris
- scope-step6: 44 draw calls, 475877 tris
- scope-step7: 41 draw calls, 414793 tris
- outside: 86 draw calls, 738377 tris
- olv: 86 draw calls, 738377 tris
- clamp: 87 draw calls, 738378 tris
- xray: 86 draw calls, 738377 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8 → 8.4 MB
- long frames 84 (max 18133 ms), fps 0.4 — NOT representative (headless)

### 2026-11-05T00:15:56.616Z PASS (headless SwiftShader, preset low, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 148 ms · ready 19355 ms · transfer 11.33 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- orbit: 87 draw calls, 738378 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 40 draw calls, 501594 tris
- scope-step3: 50 draw calls, 506178 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 44 draw calls, 473450 tris
- scope-step6: 45 draw calls, 475878 tris
- scope-step7: 40 draw calls, 414792 tris
- outside: 86 draw calls, 738377 tris
- olv: 86 draw calls, 738377 tris
- clamp: 86 draw calls, 738377 tris
- xray: 86 draw calls, 738377 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.1 → 8.6 MB
- long frames 94 (max 10683 ms), fps 1.8 — NOT representative (headless)

### 2026-11-05T00:28:24.142Z PASS (headless SwiftShader, preset low, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 128 ms · ready 20838 ms · transfer 11.33 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- orbit: 87 draw calls, 738378 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 40 draw calls, 501594 tris
- scope-step3: 51 draw calls, 506179 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 44 draw calls, 473450 tris
- scope-step6: 44 draw calls, 475877 tris
- scope-step7: 40 draw calls, 414792 tris
- outside: 86 draw calls, 738377 tris
- olv: 86 draw calls, 738377 tris
- clamp: 86 draw calls, 738377 tris
- xray: 86 draw calls, 738377 tris
- opacity-cutaway: 87 draw calls, 738378 tris
- heap 8 → 8.6 MB
- long frames 96 (max 10550 ms), fps 1.8 — NOT representative (headless)

### 2026-11-05T00:31:28.010Z PASS (headless SwiftShader, preset low, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 116 ms · ready 12591 ms · transfer 11.33 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- orbit: 87 draw calls, 738378 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 41 draw calls, 501595 tris
- scope-step3: 50 draw calls, 506178 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 45 draw calls, 473451 tris
- scope-step6: 44 draw calls, 475877 tris
- scope-step7: 40 draw calls, 414792 tris
- outside: 87 draw calls, 738378 tris
- olv: 86 draw calls, 738377 tris
- clamp: 86 draw calls, 738377 tris
- xray: 87 draw calls, 738378 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8 → 8.5 MB
- long frames 88 (max 9550 ms), fps 1 — NOT representative (headless)

### 2026-11-05T00:37:48.327Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 132 ms · ready 29391 ms · transfer 11.33 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- orbit: 87 draw calls, 738378 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 40 draw calls, 501594 tris
- scope-step3: 50 draw calls, 506178 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 44 draw calls, 473450 tris
- scope-step6: 44 draw calls, 475877 tris
- scope-step7: 40 draw calls, 414792 tris
- outside: 86 draw calls, 738377 tris
- olv: 86 draw calls, 738377 tris
- clamp: 86 draw calls, 738377 tris
- xray: 86 draw calls, 738377 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.1 → 8.4 MB
- long frames 91 (max 11433 ms), fps 0.4 — NOT representative (headless)

### 2026-11-05T00:50:55.781Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 116 ms · ready 3588 ms · transfer 11.36 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- ready: 86 draw calls, 738377 tris
- orbit: 86 draw calls, 738377 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 40 draw calls, 501594 tris
- scope-step3: 50 draw calls, 506178 tris
- scope-step4: 49 draw calls, 489744 tris
- scope-step5: 44 draw calls, 473450 tris
- scope-step6: 44 draw calls, 475877 tris
- scope-step7: 40 draw calls, 414792 tris
- outside: 86 draw calls, 738377 tris
- olv: 87 draw calls, 738378 tris
- clamp: 87 draw calls, 738378 tris
- xray: 87 draw calls, 738378 tris
- opacity-cutaway: 87 draw calls, 738378 tris
- heap 8.7 → 9.4 MB
- long frames 1 (max 133 ms), fps 36 — NOT representative (headless)

### 2026-11-05T00:53:12.001Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 196 ms · ready 3607 ms · transfer 11.37 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- ready: 86 draw calls, 738377 tris
- orbit: 86 draw calls, 738377 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 40 draw calls, 501594 tris
- scope-step3: 50 draw calls, 506178 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 45 draw calls, 473451 tris
- scope-step6: 45 draw calls, 475878 tris
- scope-step7: 40 draw calls, 414792 tris
- scope-rig: 31 draw calls, 385684 tris
- outside: 86 draw calls, 738377 tris
- olv: 87 draw calls, 738378 tris
- clamp: 87 draw calls, 738378 tris
- xray: 87 draw calls, 738378 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.7 → 9.5 MB
- long frames 1 (max 200 ms), fps 59.5 — NOT representative (headless)

### 2026-11-05T01:12:26.107Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 148 ms · ready 3319 ms · transfer 11.37 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- ready: 86 draw calls, 738377 tris
- orbit: 86 draw calls, 738377 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 40 draw calls, 501594 tris
- scope-step3: 56 draw calls, 529178 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 44 draw calls, 473450 tris
- scope-step6: 44 draw calls, 475877 tris
- scope-step7: 40 draw calls, 414792 tris
- scope-rig: 31 draw calls, 385684 tris
- outside: 86 draw calls, 738377 tris
- olv: 86 draw calls, 738377 tris
- clamp: 86 draw calls, 738377 tris
- xray: 87 draw calls, 738378 tris
- opacity-cutaway: 87 draw calls, 738378 tris
- heap 8.7 → 9.5 MB
- long frames 1 (max 67 ms), fps 46.8 — NOT representative (headless)

### 2026-11-05T01:16:43.083Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 124 ms · ready 2446 ms · transfer 11.37 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- ready: 86 draw calls, 738377 tris
- orbit: 86 draw calls, 738377 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 40 draw calls, 501594 tris
- scope-step3: 56 draw calls, 529178 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 44 draw calls, 473450 tris
- scope-step6: 44 draw calls, 475877 tris
- scope-step7: 40 draw calls, 414792 tris
- scope-rig: 31 draw calls, 385684 tris
- outside: 86 draw calls, 738377 tris
- olv: 86 draw calls, 738377 tris
- clamp: 86 draw calls, 738377 tris
- xray: 86 draw calls, 738377 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.7 → 9.5 MB
- long frames 0 (max 17 ms), fps 59.5 — NOT representative (headless)

### 2026-11-05T01:17:48.631Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 116 ms · ready 2548 ms · transfer 11.37 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- ready: 86 draw calls, 738377 tris
- orbit: 86 draw calls, 738377 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 40 draw calls, 501594 tris
- scope-step3: 56 draw calls, 529178 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 44 draw calls, 473450 tris
- scope-step6: 44 draw calls, 475877 tris
- scope-step7: 40 draw calls, 414792 tris
- scope-rig: 31 draw calls, 385684 tris
- outside: 86 draw calls, 738377 tris
- olv: 86 draw calls, 738377 tris
- clamp: 86 draw calls, 738377 tris
- xray: 86 draw calls, 738377 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.7 → 9.5 MB
- long frames 0 (max 17 ms), fps 59.5 — NOT representative (headless)

### 2026-11-05T01:18:13.994Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 96 ms · ready 2378 ms · transfer 11.37 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- ready: 86 draw calls, 738377 tris
- orbit: 86 draw calls, 738377 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 40 draw calls, 501594 tris
- scope-step3: 56 draw calls, 529178 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 44 draw calls, 473450 tris
- scope-step6: 44 draw calls, 475877 tris
- scope-step7: 40 draw calls, 414792 tris
- scope-rig: 31 draw calls, 385684 tris
- outside: 86 draw calls, 738377 tris
- olv: 87 draw calls, 738378 tris
- clamp: 87 draw calls, 738378 tris
- xray: 87 draw calls, 738378 tris
- opacity-cutaway: 87 draw calls, 738378 tris
- heap 8.7 → 9.5 MB
- long frames 0 (max 17 ms), fps 59.5 — NOT representative (headless)

### 2026-11-05T01:18:39.600Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 132 ms · ready 2471 ms · transfer 11.37 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- ready: 86 draw calls, 738377 tris
- orbit: 86 draw calls, 738377 tris
- scope-step1: 61 draw calls, 552674 tris
- scope-step2: 40 draw calls, 501594 tris
- scope-step3: 56 draw calls, 529178 tris
- scope-step4: 48 draw calls, 489743 tris
- scope-step5: 44 draw calls, 473450 tris
- scope-step6: 44 draw calls, 475877 tris
- scope-step7: 40 draw calls, 414792 tris
- scope-rig: 31 draw calls, 385684 tris
- outside: 86 draw calls, 738377 tris
- olv: 87 draw calls, 738378 tris
- clamp: 87 draw calls, 738378 tris
- xray: 87 draw calls, 738378 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.7 → 9.5 MB
- long frames 0 (max 33 ms), fps 59.5 — NOT representative (headless)

### 2026-11-05T01:23:09.953Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 144 ms · ready 3265 ms · transfer 11.37 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- ready: 86 draw calls, 738377 tris
- orbit: 86 draw calls, 738377 tris
- scope-step1: 60 draw calls, 519906 tris
- scope-step2: 39 draw calls, 468826 tris
- scope-step3: 55 draw calls, 496410 tris
- scope-step4: 47 draw calls, 456975 tris
- scope-step5: 43 draw calls, 440682 tris
- scope-step6: 43 draw calls, 443109 tris
- scope-step7: 39 draw calls, 382024 tris
- scope-rig: 30 draw calls, 352916 tris
- outside: 86 draw calls, 738377 tris
- olv: 86 draw calls, 738377 tris
- clamp: 86 draw calls, 738377 tris
- xray: 86 draw calls, 738377 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.7 → 9.5 MB
- long frames 0 (max 17 ms), fps 59.5 — NOT representative (headless)

### 2026-11-05T01:23:42.919Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 132 ms · ready 3231 ms · transfer 11.37 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- ready: 86 draw calls, 738377 tris
- orbit: 86 draw calls, 738377 tris
- scope-step1: 60 draw calls, 519906 tris
- scope-step2: 39 draw calls, 468826 tris
- scope-step3: 55 draw calls, 496410 tris
- scope-step4: 47 draw calls, 456975 tris
- scope-step5: 43 draw calls, 440682 tris
- scope-step6: 43 draw calls, 443109 tris
- scope-step7: 43 draw calls, 443109 tris
- scope-rig: 30 draw calls, 352916 tris
- outside: 86 draw calls, 738377 tris
- olv: 87 draw calls, 738378 tris
- clamp: 86 draw calls, 738377 tris
- xray: 86 draw calls, 738377 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.6 → 9.5 MB
- long frames 3 (max 150 ms), fps 35, frame p95 83.3 ms — NOT representative (headless)

### 2026-11-05T01:23:59.244Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 560 ms · ready 7520 ms · transfer 11.37 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- ready: 86 draw calls, 738377 tris
- orbit: 86 draw calls, 738377 tris
- scope-step1: 60 draw calls, 519906 tris
- scope-step2: 39 draw calls, 468826 tris
- scope-step3: 55 draw calls, 496410 tris
- scope-step4: 47 draw calls, 456975 tris
- scope-step5: 43 draw calls, 440682 tris
- scope-step6: 43 draw calls, 443109 tris
- scope-step7: 39 draw calls, 382024 tris
- scope-rig: 30 draw calls, 352916 tris
- outside: 86 draw calls, 738377 tris
- olv: 86 draw calls, 738377 tris
- clamp: 87 draw calls, 738378 tris
- xray: 87 draw calls, 738378 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.7 → 9.5 MB
- long frames 11 (max 383 ms), fps 59.5, frame p95 16.8 ms — NOT representative (headless)

### 2026-11-05T01:26:29.114Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 96 ms · ready 2743 ms · transfer 11.37 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- ready: 86 draw calls, 738377 tris
- orbit: 86 draw calls, 738377 tris
- scope-step1: 57 draw calls, 490906 tris
- scope-step2: 40 draw calls, 456814 tris
- scope-step3: 53 draw calls, 467462 tris
- scope-step4: 45 draw calls, 428027 tris
- scope-step5: 41 draw calls, 411734 tris
- scope-step6: 40 draw calls, 414109 tris
- scope-step7: 38 draw calls, 366109 tris
- scope-rig: 31 draw calls, 338104 tris
- outside: 86 draw calls, 738377 tris
- olv: 86 draw calls, 738377 tris
- clamp: 86 draw calls, 738377 tris
- xray: 86 draw calls, 738377 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.7 → 9.5 MB
- long frames 0 (max 17 ms), fps 59.5, frame p95 16.8 ms — NOT representative (headless)

### 2026-11-05T01:27:42.043Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 100 ms · ready 2618 ms · transfer 11.37 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- ready: 86 draw calls, 738377 tris
- orbit: 86 draw calls, 738377 tris
- scope-step1: 56 draw calls, 477873 tris
- scope-step2: 39 draw calls, 450814 tris
- scope-step3: 53 draw calls, 467462 tris
- scope-step4: 44 draw calls, 414994 tris
- scope-step5: 41 draw calls, 411734 tris
- scope-step6: 40 draw calls, 414109 tris
- scope-step7: 37 draw calls, 353076 tris
- scope-rig: 30 draw calls, 335104 tris
- outside: 86 draw calls, 738377 tris
- olv: 86 draw calls, 738377 tris
- clamp: 86 draw calls, 738377 tris
- xray: 86 draw calls, 738377 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.7 → 9.5 MB
- long frames 0 (max 17 ms), fps 53.3, frame p95 16.7 ms — NOT representative (headless)

### 2026-11-05T01:28:12.752Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 112 ms · ready 2744 ms · transfer 11.37 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- ready: 86 draw calls, 738377 tris
- orbit: 86 draw calls, 738377 tris
- scope-step1: 56 draw calls, 477873 tris
- scope-step2: 39 draw calls, 450814 tris
- scope-step3: 53 draw calls, 467462 tris
- scope-step4: 44 draw calls, 414994 tris
- scope-step5: 41 draw calls, 411734 tris
- scope-step6: 40 draw calls, 414109 tris
- scope-step7: 37 draw calls, 353076 tris
- scope-rig: 30 draw calls, 335104 tris
- outside: 86 draw calls, 738377 tris
- olv: 86 draw calls, 738377 tris
- clamp: 87 draw calls, 738378 tris
- xray: 87 draw calls, 738378 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.7 → 9.5 MB
- long frames 0 (max 17 ms), fps 56.3, frame p95 16.8 ms — NOT representative (headless)

### 2026-11-05T01:28:46.206Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 124 ms · ready 2853 ms · transfer 11.37 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- ready: 86 draw calls, 738377 tris
- orbit: 86 draw calls, 738377 tris
- scope-step1: 56 draw calls, 477873 tris
- scope-step2: 39 draw calls, 450814 tris
- scope-step3: 53 draw calls, 467462 tris
- scope-step4: 44 draw calls, 414994 tris
- scope-step5: 41 draw calls, 411734 tris
- scope-step6: 40 draw calls, 414109 tris
- scope-step7: 37 draw calls, 353076 tris
- scope-rig: 30 draw calls, 335104 tris
- outside: 86 draw calls, 738377 tris
- olv: 86 draw calls, 738377 tris
- clamp: 86 draw calls, 738377 tris
- xray: 86 draw calls, 738377 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.7 → 9.5 MB
- long frames 0 (max 17 ms), fps 59.5, frame p95 16.8 ms — NOT representative (headless)

### 2026-11-05T01:29:42.819Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 116 ms · ready 2743 ms · transfer 11.37 MB
- programs 25 → 25 · textures 170 (≈ 115.8 MB)
- ready: 86 draw calls, 738377 tris
- orbit: 86 draw calls, 738377 tris
- scope-step1: 56 draw calls, 477873 tris
- scope-step2: 39 draw calls, 450814 tris
- scope-step3: 53 draw calls, 467462 tris
- scope-step4: 44 draw calls, 414994 tris
- scope-step5: 41 draw calls, 411734 tris
- scope-step6: 40 draw calls, 414109 tris
- scope-step7: 37 draw calls, 353076 tris
- scope-rig: 30 draw calls, 335104 tris
- outside: 86 draw calls, 738377 tris
- olv: 86 draw calls, 738377 tris
- clamp: 86 draw calls, 738377 tris
- xray: 86 draw calls, 738377 tris
- opacity-cutaway: 86 draw calls, 738377 tris
- heap 8.7 → 9.5 MB
- long frames 0 (max 33 ms), fps 60, frame p95 16.7 ms — NOT representative (headless)

### 2026-11-05T01:42:56.209Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 116 ms · ready 2556 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 91 draw calls, 740345 tris
- orbit: 91 draw calls, 740345 tris
- scope-step1: 60 draw calls, 478193 tris
- scope-step2: 43 draw calls, 451134 tris
- scope-step3: 57 draw calls, 467782 tris
- scope-step4: 48 draw calls, 415314 tris
- scope-step5: 45 draw calls, 412054 tris
- scope-step6: 44 draw calls, 414429 tris
- scope-step7: 41 draw calls, 353396 tris
- scope-rig: 34 draw calls, 335424 tris
- outside: 91 draw calls, 740345 tris
- olv: 92 draw calls, 740346 tris
- clamp: 92 draw calls, 740346 tris
- xray: 92 draw calls, 740346 tris
- opacity-cutaway: 91 draw calls, 740345 tris
- m4-scope: 122 draw calls, 957309 tris
- m4-tools: 59 draw calls, 467831 tris
- m4-cautery: 61 draw calls, 467891 tris
- m4-staple: 118 draw calls, 933802 tris
- m4-outside-hands: 99 draw calls, 732986 tris
- heap 9.6 → 10.5 MB
- long frames 0 (max 33 ms), fps 59, frame p95 16.8 ms — NOT representative (headless)

### 2026-11-05T01:43:30.905Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 116 ms · ready 2822 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 91 draw calls, 740345 tris
- orbit: 91 draw calls, 740345 tris
- scope-step1: 60 draw calls, 478193 tris
- scope-step2: 43 draw calls, 451134 tris
- scope-step3: 57 draw calls, 467782 tris
- scope-step4: 48 draw calls, 415314 tris
- scope-step5: 45 draw calls, 412054 tris
- scope-step6: 44 draw calls, 414429 tris
- scope-step7: 41 draw calls, 353396 tris
- scope-rig: 34 draw calls, 335424 tris
- outside: 91 draw calls, 740345 tris
- olv: 91 draw calls, 740345 tris
- clamp: 91 draw calls, 740345 tris
- xray: 91 draw calls, 740345 tris
- opacity-cutaway: 91 draw calls, 740345 tris
- m4-scope: 122 draw calls, 957309 tris
- m4-tools: 130 draw calls, 959581 tris
- m4-cautery: 61 draw calls, 467891 tris
- m4-staple: 118 draw calls, 933802 tris
- m4-outside-hands: 99 draw calls, 732986 tris
- heap 9.6 → 10.5 MB
- long frames 0 (max 50 ms), fps 49.7, frame p95 33.4 ms — NOT representative (headless)

### 2026-11-05T01:44:39.594Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 120 ms · ready 2889 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 91 draw calls, 740345 tris
- orbit: 91 draw calls, 740345 tris
- scope-step1: 60 draw calls, 478193 tris
- scope-step2: 43 draw calls, 451134 tris
- scope-step3: 57 draw calls, 467782 tris
- scope-step4: 48 draw calls, 415314 tris
- scope-step5: 45 draw calls, 412054 tris
- scope-step6: 44 draw calls, 414429 tris
- scope-step7: 42 draw calls, 353397 tris
- scope-rig: 35 draw calls, 335425 tris
- outside: 92 draw calls, 740346 tris
- olv: 92 draw calls, 740346 tris
- clamp: 92 draw calls, 740346 tris
- xray: 92 draw calls, 740346 tris
- opacity-cutaway: 91 draw calls, 740345 tris
- m4-scope: 122 draw calls, 957309 tris
- m4-tools: 130 draw calls, 959581 tris
- m4-cautery: 130 draw calls, 959185 tris
- m4-staple: 118 draw calls, 933802 tris
- m4-outside-hands: 99 draw calls, 732986 tris
- heap 9.6 → 10.5 MB
- long frames 0 (max 50 ms), fps 59.5, frame p95 16.7 ms — NOT representative (headless)

### 2026-11-05T01:49:08.174Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 128 ms · ready 2922 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 91 draw calls, 740345 tris
- orbit: 91 draw calls, 740345 tris
- scope-step1: 60 draw calls, 478193 tris
- scope-step2: 43 draw calls, 451134 tris
- scope-step3: 57 draw calls, 467782 tris
- scope-step4: 48 draw calls, 415314 tris
- scope-step5: 45 draw calls, 412054 tris
- scope-step6: 44 draw calls, 414429 tris
- scope-step7: 41 draw calls, 353396 tris
- scope-rig: 34 draw calls, 335424 tris
- outside: 91 draw calls, 740345 tris
- olv: 91 draw calls, 740345 tris
- clamp: 91 draw calls, 740345 tris
- xray: 91 draw calls, 740345 tris
- opacity-cutaway: 92 draw calls, 740346 tris
- m4-scope: 122 draw calls, 957309 tris
- m4-tools: 130 draw calls, 959581 tris
- m4-cautery: 130 draw calls, 959185 tris
- m4-staple: 118 draw calls, 933802 tris
- m4-outside-hands: 99 draw calls, 732986 tris
- heap 9.6 → 10.5 MB
- long frames 0 (max 33 ms), fps 55.4, frame p95 33.3 ms — NOT representative (headless)

### 2026-11-05T01:53:21.165Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 120 ms · ready 2629 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 91 draw calls, 740345 tris
- orbit: 92 draw calls, 740346 tris
- scope-step1: 61 draw calls, 478194 tris
- scope-step2: 44 draw calls, 451135 tris
- scope-step3: 58 draw calls, 467783 tris
- scope-step4: 49 draw calls, 415315 tris
- scope-step5: 46 draw calls, 412055 tris
- scope-step6: 45 draw calls, 414430 tris
- scope-step7: 42 draw calls, 353397 tris
- scope-rig: 35 draw calls, 335425 tris
- outside: 92 draw calls, 740346 tris
- olv: 92 draw calls, 740346 tris
- clamp: 92 draw calls, 740346 tris
- xray: 92 draw calls, 740346 tris
- opacity-cutaway: 92 draw calls, 740346 tris
- m4-scope: 122 draw calls, 957309 tris
- m4-tools: 59 draw calls, 467831 tris
- m4-cautery: 131 draw calls, 959186 tris
- m4-staple: 118 draw calls, 933802 tris
- m4-outside-hands: 99 draw calls, 732986 tris
- heap 9.6 → 10.5 MB
- long frames 2 (max 67 ms), fps 58.5, frame p95 16.7 ms — NOT representative (headless)

### 2026-11-05T02:11:53.401Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 116 ms · ready 2952 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 91 draw calls, 740345 tris
- orbit: 91 draw calls, 740345 tris
- scope-step1: 60 draw calls, 478193 tris
- scope-step2: 43 draw calls, 451134 tris
- scope-step3: 57 draw calls, 467782 tris
- scope-step4: 48 draw calls, 415314 tris
- scope-step5: 45 draw calls, 412054 tris
- scope-step6: 44 draw calls, 414429 tris
- scope-step7: 41 draw calls, 353396 tris
- scope-rig: 34 draw calls, 335424 tris
- outside: 91 draw calls, 740345 tris
- olv: 91 draw calls, 740345 tris
- clamp: 92 draw calls, 740346 tris
- xray: 92 draw calls, 740346 tris
- opacity-cutaway: 92 draw calls, 740346 tris
- m4-scope: 122 draw calls, 957309 tris
- m4-tools: 60 draw calls, 467832 tris
- m4-cautery: 131 draw calls, 959186 tris
- m4-staple: 46 draw calls, 442196 tris
- m4-outside-hands: 99 draw calls, 732986 tris
- heap 9.6 → 10.5 MB
- long frames 1 (max 350 ms), fps 58.1, frame p95 16.8 ms — NOT representative (headless)

### 2026-11-05T02:16:22.113Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 148 ms · ready 3159 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 91 draw calls, 740345 tris
- orbit: 91 draw calls, 740345 tris
- scope-step1: 60 draw calls, 478193 tris
- scope-step2: 43 draw calls, 451134 tris
- scope-step3: 57 draw calls, 467782 tris
- scope-step4: 48 draw calls, 415314 tris
- scope-step5: 45 draw calls, 412054 tris
- scope-step6: 44 draw calls, 414429 tris
- scope-step7: 41 draw calls, 353396 tris
- scope-rig: 34 draw calls, 335424 tris
- outside: 91 draw calls, 740345 tris
- olv: 92 draw calls, 740346 tris
- clamp: 92 draw calls, 740346 tris
- xray: 92 draw calls, 740346 tris
- opacity-cutaway: 91 draw calls, 740345 tris
- m4-scope: 58 draw calls, 467783 tris
- m4-tools: 131 draw calls, 959582 tris
- m4-cautery: 130 draw calls, 959185 tris
- m4-staple: 46 draw calls, 442196 tris
- m4-outside-hands: 99 draw calls, 732986 tris
- heap 9.6 → 10.6 MB
- long frames 2 (max 67 ms), fps 56.3, frame p95 33.3 ms — NOT representative (headless)

### 2026-11-05T02:19:04.551Z PASS (headless SwiftShader, preset medium, 1280×720, script: orbit + window.__sim.probeScript)
- FCP 108 ms · ready 2620 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 92 draw calls, 740409 tris
- orbit: 92 draw calls, 740409 tris
- scope-step1: 60 draw calls, 478193 tris
- scope-step2: 43 draw calls, 451134 tris
- scope-step3: 57 draw calls, 467782 tris
- scope-step4: 48 draw calls, 415314 tris
- scope-step5: 45 draw calls, 412054 tris
- scope-step6: 44 draw calls, 414429 tris
- scope-step7: 41 draw calls, 353396 tris
- scope-rig: 34 draw calls, 335424 tris
- outside: 92 draw calls, 740409 tris
- olv: 92 draw calls, 740409 tris
- clamp: 93 draw calls, 740410 tris
- xray: 93 draw calls, 740410 tris
- opacity-cutaway: 92 draw calls, 740409 tris
- m4-scope: 123 draw calls, 957373 tris
- m4-tools: 131 draw calls, 959645 tris
- m4-cautery: 64 draw calls, 468783 tris
- m4-staple: 138 draw calls, 959838 tris
- m4-outside-hands: 100 draw calls, 733050 tris
- heap 9.6 → 10.6 MB
- long frames 0 (max 50 ms), fps 55, frame p95 33.3 ms — NOT representative (headless)

### 2026-11-05T02:27:26.715Z FAIL (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 200 ms · ready 4067 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 92 draw calls, 740409 tris, p95 16.7 ms, 0 long
- orbit: 93 draw calls, 740410 tris, p95 33.4 ms, 4 long
- scope-step1: 60 draw calls, 478193 tris, p95 33.3 ms, 1 long
- scope-step2: 44 draw calls, 451135 tris, p95 33.4 ms, 0 long
- scope-step3: 57 draw calls, 467782 tris, p95 16.7 ms, 0 long
- scope-step4: 48 draw calls, 415314 tris, p95 16.7 ms, 0 long
- scope-step5: 46 draw calls, 412055 tris, p95 16.7 ms, 0 long
- scope-step6: 45 draw calls, 414430 tris, p95 16.7 ms, 0 long
- scope-step7: 42 draw calls, 353397 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 335425 tris, p95 16.7 ms, 0 long
- outside: 93 draw calls, 740410 tris, p95 16.7 ms, 0 long
- olv: 92 draw calls, 740409 tris, p95 16.7 ms, 0 long
- clamp: 93 draw calls, 740410 tris, p95 16.7 ms, 0 long
- xray: 93 draw calls, 740410 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 92 draw calls, 740409 tris, p95 50 ms, 1 long
- m4-scope: 123 draw calls, 957373 tris, p95 66.6 ms, 2 long
- m4-tools: 131 draw calls, 959645 tris, p95 16.7 ms, 0 long
- m4-cautery: 64 draw calls, 468783 tris, p95 33.4 ms, 0 long
- m4-staple: 64 draw calls, 468167 tris, p95 33.3 ms, 0 long
- m4-outside-hands: 100 draw calls, 733050 tris, p95 33.4 ms, 0 long
- heap 9.6 → 10.6 MB
- long frames 8 (max 100 ms), fps 55, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 50 s · programs 32 → 32 · 68 calls / 491362 tris peak (complication 67 / 482127) · p95 16.8 ms · 11 long (max 333 ms) · heap 9.7 → 11.2 MB (15.2 %)
- practice run 2: 49 s · programs 32 → 32 · 68 calls / 491362 tris peak (complication 67 / 482127) · p95 16.8 ms · 5 long (max 100 ms) · heap 9.9 → 11.2 MB (13.8 %)
- practice run 3: 49 s · programs 32 → 32 · 68 calls / 491362 tris peak (complication 67 / 482127) · p95 16.8 ms · 5 long (max 117 ms) · heap 9.9 → 11.2 MB (14 %)
- practice heap: per run 15.2 / 13.8 / 14 %, run 1 → 3 end 0 % (budget < 10 %; reload per run, see qa/perf.json heapMethod)

### 2026-11-05T02:33:41.805Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 328 ms · ready 5139 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 93 draw calls, 740730 tris, p95 16.7 ms, 1 long
- orbit: 92 draw calls, 740729 tris, p95 33.4 ms, 3 long
- scope-step1: 60 draw calls, 478513 tris, p95 33.4 ms, 0 long
- scope-step2: 43 draw calls, 451454 tris, p95 16.7 ms, 0 long
- scope-step3: 57 draw calls, 468102 tris, p95 16.7 ms, 0 long
- scope-step4: 48 draw calls, 415634 tris, p95 16.7 ms, 0 long
- scope-step5: 45 draw calls, 412374 tris, p95 16.7 ms, 0 long
- scope-step6: 44 draw calls, 414749 tris, p95 16.7 ms, 0 long
- scope-step7: 41 draw calls, 353716 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 335745 tris, p95 16.7 ms, 0 long
- outside: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- olv: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- clamp: 93 draw calls, 740730 tris, p95 16.8 ms, 0 long
- xray: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 92 draw calls, 740729 tris, p95 83.3 ms, 4 long
- m4-scope: 58 draw calls, 468103 tris, p95 66.6 ms, 3 long
- m4-tools: 131 draw calls, 960285 tris, p95 16.7 ms, 0 long
- m4-cautery: 134 draw calls, 960781 tris, p95 33.4 ms, 0 long
- m4-staple: 137 draw calls, 960477 tris, p95 33.2 ms, 0 long
- m4-outside-hands: 100 draw calls, 733370 tris, p95 16.7 ms, 0 long
- heap 9.5 → 10.6 MB
- long frames 11 (max 167 ms), fps 56.3, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 32 → 32 · 68 calls / 491683 tris peak (complication 68 / 482448) · p95 16.8 ms · 12 long (max 333 ms) · heap 9.7 → 11.4 MB (16.8 %)
- practice run 2: 51 s · programs 32 → 32 · 68 calls / 491682 tris peak (complication 68 / 482448) · p95 16.8 ms · 7 long (max 100 ms) · heap 9.9 → 11.4 MB (15.2 %)
- practice run 3: 51 s · programs 32 → 32 · 68 calls / 491682 tris peak (complication 67 / 482447) · p95 16.8 ms · 8 long (max 83 ms) · heap 9.9 → 11.4 MB (15.3 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16.8 / 15.2 / 15.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T02:40:09.885Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 156 ms · ready 2859 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- orbit: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 478513 tris, p95 16.7 ms, 0 long
- scope-step2: 43 draw calls, 451454 tris, p95 16.7 ms, 0 long
- scope-step3: 57 draw calls, 468102 tris, p95 16.7 ms, 0 long
- scope-step4: 48 draw calls, 415634 tris, p95 16.7 ms, 0 long
- scope-step5: 45 draw calls, 412374 tris, p95 16.7 ms, 0 long
- scope-step6: 44 draw calls, 414749 tris, p95 16.7 ms, 0 long
- scope-step7: 41 draw calls, 353716 tris, p95 16.8 ms, 0 long
- scope-rig: 34 draw calls, 335744 tris, p95 16.7 ms, 0 long
- outside: 92 draw calls, 740729 tris, p95 16.8 ms, 0 long
- olv: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- clamp: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- xray: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 92 draw calls, 740729 tris, p95 50 ms, 1 long
- m4-scope: 123 draw calls, 958013 tris, p95 50 ms, 0 long
- m4-tools: 131 draw calls, 960285 tris, p95 16.7 ms, 0 long
- m4-cautery: 132 draw calls, 964466 tris, p95 16.8 ms, 0 long
- m4-staple: 67 draw calls, 482400 tris, p95 33.3 ms, 0 long
- m4-outside-hands: 101 draw calls, 733371 tris, p95 33.4 ms, 0 long
- heap 9.6 → 10.6 MB
- long frames 1 (max 67 ms), fps 50.4, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 32 → 32 · 68 calls / 489561 tris peak (complication 67 / 482447) · p95 16.8 ms · 4 long (max 83 ms) · heap 9.7 → 11.4 MB (16.9 %)
- practice run 2: 51 s · programs 32 → 32 · 68 calls / 489561 tris peak (complication 68 / 482448) · p95 16.8 ms · 4 long (max 150 ms) · heap 9.9 → 11.4 MB (15.3 %)
- practice run 3: 51 s · programs 32 → 32 · 68 calls / 489561 tris peak (complication 67 / 482447) · p95 16.8 ms · 4 long (max 150 ms) · heap 9.9 → 11.4 MB (15.3 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16.9 / 15.3 / 15.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T02:50:47.491Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 128 ms · ready 3174 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 92 draw calls, 740729 tris, p95 16.8 ms, 0 long
- orbit: 92 draw calls, 740729 tris, p95 16.8 ms, 0 long
- scope-step1: 61 draw calls, 478514 tris, p95 16.7 ms, 0 long
- scope-step2: 44 draw calls, 451455 tris, p95 16.8 ms, 0 long
- scope-step3: 60 draw calls, 468983 tris, p95 16.7 ms, 0 long
- scope-step4: 49 draw calls, 415635 tris, p95 16.7 ms, 0 long
- scope-step5: 46 draw calls, 412375 tris, p95 16.7 ms, 0 long
- scope-step6: 45 draw calls, 414750 tris, p95 16.7 ms, 0 long
- scope-step7: 42 draw calls, 353717 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 335745 tris, p95 16.7 ms, 0 long
- outside: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- olv: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- clamp: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- xray: 93 draw calls, 740730 tris, p95 33.4 ms, 0 long
- opacity-cutaway: 92 draw calls, 740729 tris, p95 50 ms, 1 long
- m4-scope: 126 draw calls, 958894 tris, p95 66.7 ms, 2 long
- m4-tools: 133 draw calls, 961165 tris, p95 16.8 ms, 0 long
- m4-cautery: 130 draw calls, 961026 tris, p95 50 ms, 1 long
- m4-staple: 141 draw calls, 974391 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 100 draw calls, 733370 tris, p95 16.7 ms, 0 long
- heap 9.6 → 10.6 MB
- long frames 4 (max 83 ms), fps 57.1, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 32 → 32 · 68 calls / 489122 tris peak (complication 67 / 482447) · p95 16.8 ms · 9 long (max 100 ms) · heap 9.7 → 11.4 MB (17.3 %)
- practice run 2: 51 s · programs 32 → 32 · 69 calls / 489122 tris peak (complication 67 / 482447) · p95 16.7 ms · 5 long (max 83 ms) · heap 9.9 → 11.4 MB (15.1 %)
- practice run 3: 51 s · programs 32 → 32 · 68 calls / 489122 tris peak (complication 67 / 482447) · p95 16.8 ms · 4 long (max 83 ms) · heap 9.9 → 11.4 MB (15.4 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 17.3 / 15.1 / 15.4 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T02:54:55.305Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 148 ms · ready 2853 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- orbit: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 478513 tris, p95 16.7 ms, 0 long
- scope-step2: 43 draw calls, 451454 tris, p95 16.7 ms, 0 long
- scope-step3: 59 draw calls, 468982 tris, p95 16.7 ms, 0 long
- scope-step4: 48 draw calls, 415634 tris, p95 16.7 ms, 0 long
- scope-step5: 45 draw calls, 412374 tris, p95 16.7 ms, 0 long
- scope-step6: 44 draw calls, 414749 tris, p95 16.8 ms, 0 long
- scope-step7: 41 draw calls, 353716 tris, p95 16.8 ms, 0 long
- scope-rig: 34 draw calls, 335744 tris, p95 16.8 ms, 0 long
- outside: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- olv: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- clamp: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- xray: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 92 draw calls, 740729 tris, p95 50 ms, 1 long
- m4-scope: 125 draw calls, 958893 tris, p95 83.3 ms, 2 long
- m4-tools: 133 draw calls, 961165 tris, p95 16.7 ms, 0 long
- m4-cautery: 129 draw calls, 954035 tris, p95 33.3 ms, 1 long
- m4-staple: 136 draw calls, 952477 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 100 draw calls, 733370 tris, p95 50 ms, 0 long
- heap 9.6 → 10.6 MB
- long frames 4 (max 100 ms), fps 52.9, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 32 → 32 · 66 calls / 479589 tris peak (complication 65 / 469366) · p95 16.8 ms · 8 long (max 117 ms) · heap 9.7 → 11.4 MB (17 %)
- practice run 2: 51 s · programs 32 → 32 · 66 calls / 479589 tris peak (complication 65 / 469366) · p95 16.8 ms · 5 long (max 83 ms) · heap 9.9 → 11.4 MB (15.1 %)
- practice run 3: 51 s · programs 32 → 32 · 67 calls / 479590 tris peak (complication 65 / 469366) · p95 16.8 ms · 12 long (max 167 ms) · heap 9.9 → 11.4 MB (15.4 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 17 / 15.1 / 15.4 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T03:02:18.134Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 156 ms · ready 2877 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- orbit: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 478513 tris, p95 16.7 ms, 0 long
- scope-step2: 43 draw calls, 451454 tris, p95 16.8 ms, 0 long
- scope-step3: 59 draw calls, 468982 tris, p95 16.7 ms, 0 long
- scope-step4: 48 draw calls, 415634 tris, p95 16.7 ms, 0 long
- scope-step5: 45 draw calls, 412374 tris, p95 16.7 ms, 0 long
- scope-step6: 44 draw calls, 414749 tris, p95 16.7 ms, 0 long
- scope-step7: 41 draw calls, 353716 tris, p95 16.8 ms, 0 long
- scope-rig: 34 draw calls, 335744 tris, p95 16.7 ms, 0 long
- outside: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- olv: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- clamp: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- xray: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 92 draw calls, 740729 tris, p95 66.6 ms, 2 long
- m4-scope: 125 draw calls, 958893 tris, p95 83.3 ms, 2 long
- m4-tools: 133 draw calls, 961165 tris, p95 16.7 ms, 0 long
- m4-cautery: 131 draw calls, 961466 tris, p95 33.3 ms, 0 long
- m4-staple: 138 draw calls, 960917 tris, p95 33.4 ms, 0 long
- m4-outside-hands: 100 draw calls, 733370 tris, p95 33.3 ms, 0 long
- heap 9.6 → 10.6 MB
- long frames 4 (max 100 ms), fps 56.3, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 32 → 32 · 67 calls / 486029 tris peak (complication 65 / 469366) · p95 16.8 ms · 4 long (max 150 ms) · heap 9.7 → 11.4 MB (16.9 %)
- practice run 2: 51 s · programs 32 → 32 · 68 calls / 486029 tris peak (complication 65 / 469366) · p95 16.7 ms · 5 long (max 250 ms) · heap 9.9 → 11.4 MB (15.3 %)
- practice run 3: 51 s · programs 32 → 32 · 67 calls / 486029 tris peak (complication 66 / 469367) · p95 16.8 ms · 4 long (max 150 ms) · heap 9.9 → 11.4 MB (15.2 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16.9 / 15.3 / 15.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T03:05:45.874Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 144 ms · ready 3319 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- orbit: 92 draw calls, 740729 tris, p95 33.3 ms, 0 long
- scope-step1: 60 draw calls, 478513 tris, p95 33.4 ms, 0 long
- scope-step2: 43 draw calls, 451454 tris, p95 33.4 ms, 0 long
- scope-step3: 60 draw calls, 468983 tris, p95 16.8 ms, 0 long
- scope-step4: 48 draw calls, 415634 tris, p95 16.8 ms, 0 long
- scope-step5: 45 draw calls, 412374 tris, p95 16.7 ms, 0 long
- scope-step6: 44 draw calls, 414749 tris, p95 16.7 ms, 0 long
- scope-step7: 41 draw calls, 353716 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 335744 tris, p95 16.8 ms, 0 long
- outside: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- olv: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- clamp: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- xray: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 92 draw calls, 740729 tris, p95 50 ms, 1 long
- m4-scope: 125 draw calls, 958893 tris, p95 83.3 ms, 2 long
- m4-tools: 134 draw calls, 961166 tris, p95 16.7 ms, 0 long
- m4-cautery: 61 draw calls, 469788 tris, p95 16.7 ms, 0 long
- m4-staple: 65 draw calls, 468927 tris, p95 33.3 ms, 0 long
- m4-outside-hands: 100 draw calls, 733370 tris, p95 33.3 ms, 0 long
- heap 9.6 → 10.6 MB
- long frames 3 (max 100 ms), fps 55.8, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 32 → 32 · 67 calls / 486030 tris peak (complication 66 / 469367) · p95 16.8 ms · 10 long (max 467 ms) · heap 9.7 → 11.4 MB (17 %)
- practice run 2: 51 s · programs 32 → 32 · 67 calls / 486029 tris peak (complication 66 / 469367) · p95 16.8 ms · 4 long (max 183 ms) · heap 9.9 → 11.4 MB (15.3 %)
- practice run 3: 51 s · programs 32 → 32 · 67 calls / 486030 tris peak (complication 65 / 469366) · p95 16.8 ms · 8 long (max 183 ms) · heap 9.9 → 11.4 MB (15.4 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 17 / 15.3 / 15.4 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T03:14:38.654Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 112 ms · ready 2546 ms · transfer 11.4 MB
- programs 32 → 32 · textures 169 (≈ 106.8 MB)
- ready: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- orbit: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 478513 tris, p95 16.7 ms, 0 long
- scope-step2: 43 draw calls, 451454 tris, p95 16.7 ms, 0 long
- scope-step3: 59 draw calls, 468982 tris, p95 16.7 ms, 0 long
- scope-step4: 48 draw calls, 415634 tris, p95 16.7 ms, 0 long
- scope-step5: 45 draw calls, 412374 tris, p95 16.7 ms, 0 long
- scope-step6: 44 draw calls, 414749 tris, p95 16.7 ms, 0 long
- scope-step7: 41 draw calls, 353716 tris, p95 16.8 ms, 0 long
- scope-rig: 34 draw calls, 335744 tris, p95 16.7 ms, 0 long
- outside: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- olv: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- clamp: 92 draw calls, 740729 tris, p95 16.8 ms, 0 long
- xray: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 92 draw calls, 740729 tris, p95 50 ms, 1 long
- m4-scope: 60 draw calls, 468983 tris, p95 49.9 ms, 1 long
- m4-tools: 133 draw calls, 961165 tris, p95 16.7 ms, 0 long
- m4-cautery: 61 draw calls, 469788 tris, p95 16.7 ms, 0 long
- m4-staple: 65 draw calls, 468927 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 100 draw calls, 733370 tris, p95 16.8 ms, 0 long
- heap 9.6 → 10.6 MB
- long frames 2 (max 100 ms), fps 54.5, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 32 → 32 · 67 calls / 486029 tris peak (complication 65 / 469366) · p95 16.8 ms · 7 long (max 183 ms) · heap 9.7 → 11.4 MB (16.9 %)
- practice run 2: 51 s · programs 32 → 32 · 67 calls / 486030 tris peak (complication 66 / 469367) · p95 16.8 ms · 6 long (max 83 ms) · heap 9.9 → 11.4 MB (15.2 %)
- practice run 3: 51 s · programs 32 → 32 · 67 calls / 486029 tris peak (complication 65 / 469366) · p95 16.8 ms · 6 long (max 83 ms) · heap 9.9 → 11.4 MB (15.3 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16.9 / 15.2 / 15.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T04:27:31.199Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 108 ms · ready 3837 ms · transfer 11.4 MB
- programs 32 → 32 · textures 88 (≈ 73.1 MB)
- ready: 92 draw calls, 740729 tris, p95 16.7 ms, 1 long
- orbit: 92 draw calls, 740729 tris, p95 33.3 ms, 4 long
- scope-step1: 60 draw calls, 478513 tris, p95 33.4 ms, 0 long
- scope-step2: 40 draw calls, 415460 tris, p95 33.2 ms, 0 long
- scope-step3: 58 draw calls, 456983 tris, p95 16.7 ms, 0 long
- scope-step4: 48 draw calls, 409635 tris, p95 16.7 ms, 0 long
- scope-step5: 46 draw calls, 412375 tris, p95 16.7 ms, 0 long
- scope-step6: 45 draw calls, 414750 tris, p95 16.7 ms, 0 long
- scope-step7: 41 draw calls, 331862 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 313890 tris, p95 16.7 ms, 0 long
- outside: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- olv: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- clamp: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- xray: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 92 draw calls, 740729 tris, p95 50 ms, 1 long
- m4-scope: 58 draw calls, 456983 tris, p95 50 ms, 1 long
- m4-tools: 129 draw calls, 937165 tris, p95 16.8 ms, 0 long
- m4-cautery: 127 draw calls, 937466 tris, p95 16.7 ms, 0 long
- m4-staple: 134 draw calls, 936917 tris, p95 33.4 ms, 0 long
- m4-outside-hands: 100 draw calls, 733370 tris, p95 16.7 ms, 0 long
- heap 9.5 → 10.5 MB
- long frames 7 (max 117 ms), fps 58.1, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 32 → 32 · 67 calls / 486030 tris peak (complication 65 / 469366) · p95 16.8 ms · 16 long (max 217 ms) · heap 9.5 → 11.2 MB (17.7 %)
- practice run 2: 51 s · programs 32 → 32 · 67 calls / 486030 tris peak (complication 65 / 469366) · p95 16.8 ms · 9 long (max 117 ms) · heap 9.7 → 11.2 MB (15.7 %)
- practice run 3: 51 s · programs 32 → 32 · 67 calls / 486029 tris peak (complication 65 / 469366) · p95 16.8 ms · 9 long (max 133 ms) · heap 9.7 → 11.2 MB (15.7 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 17.7 / 15.7 / 15.7 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T04:49:49.425Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 104 ms · ready 3533 ms · transfer 11.4 MB
- programs 32 → 32 · textures 88 (≈ 73.1 MB)
- ready: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- orbit: 92 draw calls, 740729 tris, p95 16.8 ms, 0 long
- scope-step1: 60 draw calls, 478513 tris, p95 16.8 ms, 0 long
- scope-step2: 40 draw calls, 415460 tris, p95 16.7 ms, 0 long
- scope-step3: 57 draw calls, 456982 tris, p95 16.7 ms, 0 long
- scope-step4: 46 draw calls, 380696 tris, p95 16.7 ms, 0 long
- scope-step5: 45 draw calls, 412374 tris, p95 16.7 ms, 0 long
- scope-step6: 44 draw calls, 414749 tris, p95 16.8 ms, 0 long
- scope-step7: 38 draw calls, 280739 tris, p95 16.8 ms, 0 long
- scope-rig: 31 draw calls, 262767 tris, p95 16.7 ms, 0 long
- outside: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- olv: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- clamp: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- xray: 93 draw calls, 740730 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 92 draw calls, 740729 tris, p95 33.5 ms, 0 long
- m4-scope: 121 draw calls, 934893 tris, p95 49.9 ms, 0 long
- m4-tools: 59 draw calls, 457031 tris, p95 16.7 ms, 0 long
- m4-cautery: 127 draw calls, 937466 tris, p95 16.8 ms, 0 long
- m4-staple: 134 draw calls, 936917 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 101 draw calls, 733371 tris, p95 16.7 ms, 0 long
- heap 9.5 → 10.4 MB
- long frames 0 (max 50 ms), fps 55.4, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 32 → 32 · 67 calls / 486029 tris peak (complication 66 / 469367) · p95 16.7 ms · 5 long (max 183 ms) · heap 9.6 → 11.3 MB (17.3 %)
- practice run 2: 51 s · programs 32 → 32 · 67 calls / 486029 tris peak (complication 66 / 469367) · p95 16.8 ms · 6 long (max 100 ms) · heap 9.7 → 11.2 MB (15.5 %)
- practice run 3: 51 s · programs 32 → 32 · 67 calls / 486029 tris peak (complication 66 / 469367) · p95 16.8 ms · 6 long (max 83 ms) · heap 9.7 → 11.3 MB (15.6 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 17.3 / 15.5 / 15.6 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T04:58:03.485Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 156 ms · ready 2869 ms · transfer 11.4 MB
- programs 32 → 32 · textures 88 (≈ 73.1 MB)
- ready: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- orbit: 92 draw calls, 740729 tris, p95 16.8 ms, 0 long
- scope-step1: 60 draw calls, 478513 tris, p95 16.7 ms, 0 long
- scope-step2: 40 draw calls, 415460 tris, p95 33.3 ms, 0 long
- scope-step3: 57 draw calls, 456982 tris, p95 16.7 ms, 0 long
- scope-step4: 46 draw calls, 380696 tris, p95 16.7 ms, 0 long
- scope-step5: 45 draw calls, 412374 tris, p95 33.3 ms, 0 long
- scope-step6: 45 draw calls, 414750 tris, p95 16.7 ms, 0 long
- scope-step7: 39 draw calls, 280740 tris, p95 16.7 ms, 0 long
- scope-rig: 32 draw calls, 262768 tris, p95 16.7 ms, 0 long
- outside: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- olv: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- clamp: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- xray: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 92 draw calls, 740729 tris, p95 83.3 ms, 3 long
- m4-scope: 58 draw calls, 456983 tris, p95 83.3 ms, 2 long
- m4-tools: 129 draw calls, 937165 tris, p95 16.7 ms, 0 long
- m4-cautery: 59 draw calls, 457788 tris, p95 16.8 ms, 0 long
- m4-staple: 134 draw calls, 936917 tris, p95 16.8 ms, 0 long
- m4-outside-hands: 100 draw calls, 733370 tris, p95 16.7 ms, 0 long
- heap 9.5 → 10.5 MB
- long frames 5 (max 100 ms), fps 56.3, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 32 → 32 · 68 calls / 486029 tris peak (complication 65 / 469366) · p95 16.8 ms · 4 long (max 83 ms) · heap 9.6 → 11.3 MB (17.2 %)
- practice run 2: 51 s · programs 32 → 32 · 67 calls / 486030 tris peak (complication 66 / 469367) · p95 16.7 ms · 5 long (max 83 ms) · heap 9.7 → 11.3 MB (15.5 %)
- practice run 3: 51 s · programs 32 → 32 · 68 calls / 486029 tris peak (complication 66 / 469367) · p95 16.8 ms · 4 long (max 83 ms) · heap 9.7 → 11.3 MB (15.5 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 17.2 / 15.5 / 15.5 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T05:31:46.503Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 124 ms · ready 2757 ms · transfer 11.4 MB
- programs 32 → 32 · textures 88 (≈ 73.1 MB)
- ready: 92 draw calls, 740729 tris, p95 16.8 ms, 0 long
- orbit: 93 draw calls, 740730 tris, p95 33.3 ms, 2 long
- scope-step1: 60 draw calls, 478513 tris, p95 33.3 ms, 0 long
- scope-step2: 40 draw calls, 415460 tris, p95 33.4 ms, 0 long
- scope-step3: 56 draw calls, 450982 tris, p95 16.7 ms, 0 long
- scope-step4: 48 draw calls, 396290 tris, p95 16.7 ms, 0 long
- scope-step5: 46 draw calls, 412375 tris, p95 16.7 ms, 0 long
- scope-step6: 45 draw calls, 414750 tris, p95 16.7 ms, 0 long
- scope-step7: 41 draw calls, 293865 tris, p95 16.8 ms, 0 long
- scope-rig: 30 draw calls, 251860 tris, p95 16.7 ms, 0 long
- outside: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- olv: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- clamp: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- xray: 92 draw calls, 740729 tris, p95 16.8 ms, 1 long
- opacity-cutaway: 92 draw calls, 740729 tris, p95 66.6 ms, 2 long
- m4-scope: 57 draw calls, 450983 tris, p95 50 ms, 1 long
- m4-tools: 127 draw calls, 925165 tris, p95 16.7 ms, 0 long
- m4-cautery: 125 draw calls, 925466 tris, p95 33.4 ms, 1 long
- m4-staple: 131 draw calls, 916917 tris, p95 33.4 ms, 0 long
- m4-outside-hands: 100 draw calls, 733370 tris, p95 33.2 ms, 0 long
- heap 9.5 → 10.5 MB
- long frames 7 (max 350 ms), fps 50, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 32 → 32 · 66 calls / 486029 tris peak (complication 65 / 469366) · p95 33.3 ms · 16 long (max 117 ms) · heap 9.6 → 11.4 MB (18.9 %)
- practice run 2: 51 s · programs 32 → 32 · 66 calls / 486029 tris peak (complication 65 / 469366) · p95 33.3 ms · 14 long (max 117 ms) · heap 9.8 → 11.4 MB (17.2 %)
- practice run 3: 51 s · programs 32 → 32 · 66 calls / 486029 tris peak (complication 65 / 469366) · p95 16.8 ms · 9 long (max 100 ms) · heap 9.7 → 11.4 MB (17.2 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 18.9 / 17.2 / 17.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T05:41:01.265Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 132 ms · ready 2544 ms · transfer 11.4 MB
- programs 32 → 32 · textures 88 (≈ 73.1 MB)
- ready: 92 draw calls, 740729 tris, p95 16.8 ms, 1 long
- orbit: 93 draw calls, 740730 tris, p95 33.4 ms, 1 long
- scope-step1: 60 draw calls, 478513 tris, p95 33.4 ms, 0 long
- scope-step2: 40 draw calls, 415460 tris, p95 16.7 ms, 0 long
- scope-step3: 55 draw calls, 442984 tris, p95 16.8 ms, 0 long
- scope-step4: 47 draw calls, 396289 tris, p95 33.3 ms, 0 long
- scope-step5: 45 draw calls, 412374 tris, p95 16.7 ms, 0 long
- scope-step6: 44 draw calls, 414749 tris, p95 16.7 ms, 0 long
- scope-step7: 40 draw calls, 293864 tris, p95 16.7 ms, 0 long
- scope-rig: 29 draw calls, 251859 tris, p95 16.7 ms, 0 long
- outside: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- olv: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- clamp: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- xray: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 92 draw calls, 740729 tris, p95 66.8 ms, 2 long
- m4-scope: 92 draw calls, 740729 tris, p95 83.3 ms, 3 long
- m4-tools: 125 draw calls, 909169 tris, p95 16.8 ms, 0 long
- m4-cautery: 123 draw calls, 909470 tris, p95 16.7 ms, 0 long
- m4-staple: 129 draw calls, 900921 tris, p95 16.8 ms, 0 long
- m4-outside-hands: 100 draw calls, 733370 tris, p95 33.4 ms, 0 long
- heap 9.5 → 10.5 MB
- long frames 7 (max 150 ms), fps 54.6, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 32 → 32 · 66 calls / 486030 tris peak (complication 65 / 469366) · p95 16.8 ms · 13 long (max 183 ms) · heap 9.6 → 11.4 MB (19 %)
- practice run 2: 51 s · programs 32 → 32 · 66 calls / 486029 tris peak (complication 65 / 469366) · p95 16.8 ms · 13 long (max 100 ms) · heap 9.7 → 11.4 MB (17.1 %)
- practice run 3: 51 s · programs 32 → 32 · 66 calls / 486029 tris peak (complication 65 / 469366) · p95 33.3 ms · 13 long (max 100 ms) · heap 9.7 → 11.4 MB (17.1 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 19 / 17.1 / 17.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T05:48:32.884Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 104 ms · ready 2586 ms · transfer 11.4 MB
- programs 32 → 32 · textures 88 (≈ 73.1 MB)
- ready: 92 draw calls, 740729 tris, p95 16.7 ms, 1 long
- orbit: 92 draw calls, 740729 tris, p95 33.4 ms, 1 long
- scope-step1: 60 draw calls, 478513 tris, p95 33.3 ms, 0 long
- scope-step2: 40 draw calls, 415460 tris, p95 33.4 ms, 0 long
- scope-step3: 55 draw calls, 442984 tris, p95 16.7 ms, 0 long
- scope-step4: 47 draw calls, 396289 tris, p95 16.7 ms, 0 long
- scope-step5: 45 draw calls, 412374 tris, p95 16.7 ms, 0 long
- scope-step6: 44 draw calls, 414749 tris, p95 16.7 ms, 0 long
- scope-step7: 40 draw calls, 293864 tris, p95 16.7 ms, 0 long
- scope-rig: 29 draw calls, 251859 tris, p95 16.7 ms, 0 long
- outside: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- olv: 93 draw calls, 740730 tris, p95 16.7 ms, 0 long
- clamp: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- xray: 93 draw calls, 740730 tris, p95 33.3 ms, 1 long
- opacity-cutaway: 92 draw calls, 740729 tris, p95 66.7 ms, 3 long
- m4-scope: 117 draw calls, 906897 tris, p95 116.7 ms, 3 long
- m4-tools: 125 draw calls, 909169 tris, p95 16.7 ms, 0 long
- m4-cautery: 123 draw calls, 909470 tris, p95 33.3 ms, 0 long
- m4-staple: 61 draw calls, 440369 tris, p95 33.2 ms, 0 long
- m4-outside-hands: 100 draw calls, 733370 tris, p95 16.7 ms, 0 long
- heap 9.5 → 10.5 MB
- long frames 9 (max 417 ms), fps 58.1, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 32 → 32 · 65 calls / 486029 tris peak (complication 65 / 469366) · p95 16.8 ms · 20 long (max 450 ms) · heap 9.6 → 11.4 MB (18.9 %)
- practice run 2: 51 s · programs 32 → 32 · 66 calls / 486030 tris peak (complication 65 / 469366) · p95 16.8 ms · 11 long (max 100 ms) · heap 9.7 → 11.4 MB (17.2 %)
- practice run 3: 51 s · programs 32 → 32 · 66 calls / 486030 tris peak (complication 66 / 469367) · p95 33.3 ms · 13 long (max 117 ms) · heap 9.7 → 11.4 MB (17.1 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 18.9 / 17.2 / 17.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T06:15:54.882Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 104 ms · ready 2625 ms · transfer 11.4 MB
- programs 32 → 32 · textures 88 (≈ 73.1 MB)
- ready: 92 draw calls, 740729 tris, p95 16.8 ms, 1 long
- orbit: 92 draw calls, 740729 tris, p95 33.4 ms, 2 long
- scope-step1: 50 draw calls, 440516 tris, p95 16.7 ms, 0 long
- scope-step2: 33 draw calls, 389462 tris, p95 16.7 ms, 0 long
- scope-step3: 45 draw calls, 411849 tris, p95 16.7 ms, 0 long
- scope-step4: 37 draw calls, 361291 tris, p95 33.3 ms, 0 long
- scope-step5: 36 draw calls, 380376 tris, p95 16.7 ms, 0 long
- scope-step6: 33 draw calls, 376751 tris, p95 16.7 ms, 0 long
- scope-step7: 30 draw calls, 263866 tris, p95 16.7 ms, 0 long
- scope-rig: 20 draw calls, 219861 tris, p95 16.7 ms, 0 long
- outside: 92 draw calls, 740729 tris, p95 16.8 ms, 0 long
- olv: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- clamp: 92 draw calls, 740729 tris, p95 16.7 ms, 0 long
- xray: 92 draw calls, 740729 tris, p95 16.7 ms, 1 long
- opacity-cutaway: 92 draw calls, 740729 tris, p95 50 ms, 1 long
- m4-scope: 93 draw calls, 838625 tris, p95 50.1 ms, 2 long
- m4-tools: 101 draw calls, 840897 tris, p95 16.8 ms, 0 long
- m4-cautery: 100 draw calls, 844198 tris, p95 16.7 ms, 0 long
- m4-staple: 107 draw calls, 841089 tris, p95 33.3 ms, 0 long
- m4-outside-hands: 100 draw calls, 733370 tris, p95 16.7 ms, 0 long
- heap 9.5 → 10.5 MB
- long frames 7 (max 233 ms), fps 58.1, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 32 → 32 · 55 calls / 451031 tris peak (complication 54 / 431368) · p95 33.3 ms · 13 long (max 100 ms) · heap 9.6 → 11.4 MB (18.9 %)
- practice run 2: 51 s · programs 32 → 32 · 55 calls / 451032 tris peak (complication 55 / 431369) · p95 33.3 ms · 19 long (max 317 ms) · heap 9.7 → 11.4 MB (17.2 %)
- practice run 3: 51 s · programs 32 → 32 · 54 calls / 451031 tris peak (complication 55 / 431369) · p95 16.8 ms · 11 long (max 267 ms) · heap 9.7 → 11.4 MB (17.3 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 18.9 / 17.2 / 17.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T11:17:16.359Z PASS (headless real GPU (ANGLE/Vulkan), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 328 ms · ready 5695 ms · transfer 11.41 MB
- programs 34 → 34 · textures 89 (≈ 74 MB)
- ready: 94 draw calls, 756983 tris, p95 116.7 ms, 5 long
- orbit: 95 draw calls, 756984 tris, p95 166.6 ms, 59 long
- scope-step1: 50 draw calls, 440516 tris, p95 50 ms, 1 long
- scope-step2: 33 draw calls, 389462 tris, p95 50 ms, 1 long
- scope-step3: 44 draw calls, 411848 tris, p95 16.7 ms, 1 long
- scope-step4: 37 draw calls, 361291 tris, p95 83.4 ms, 2 long
- scope-step5: 36 draw calls, 380376 tris, p95 83.3 ms, 3 long
- scope-step6: 34 draw calls, 376752 tris, p95 66.7 ms, 2 long
- scope-step7: 30 draw calls, 263866 tris, p95 83.3 ms, 3 long
- scope-rig: 20 draw calls, 219861 tris, p95 83.3 ms, 3 long
- outside: 94 draw calls, 756983 tris, p95 133.4 ms, 2 long
- olv: 95 draw calls, 756984 tris, p95 16.7 ms, 0 long
- clamp: 95 draw calls, 756984 tris, p95 16.7 ms, 0 long
- xray: 95 draw calls, 756984 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 95 draw calls, 756984 tris, p95 16.8 ms, 0 long
- m4-scope: 94 draw calls, 838626 tris, p95 16.8 ms, 0 long
- m4-tools: 101 draw calls, 840897 tris, p95 16.7 ms, 0 long
- m4-cautery: 100 draw calls, 844198 tris, p95 50 ms, 1 long
- m4-staple: 105 draw calls, 832649 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 102 draw calls, 749624 tris, p95 16.8 ms, 0 long
- heap 9.7 → 10.8 MB
- long frames 83 (max 417 ms), fps 55.4, frame p95 133.4 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 34 → 34 · 55 calls / 451032 tris peak (complication 54 / 431368) · p95 33.3 ms · 26 long (max 150 ms) · heap 9.9 → 11.7 MB (18.6 %)
- practice run 2: 51 s · programs 34 → 34 · 55 calls / 451032 tris peak (complication 55 / 431369) · p95 33.3 ms · 19 long (max 200 ms) · heap 10 → 11.7 MB (16.8 %)
- practice run 3: 51 s · programs 34 → 34 · 56 calls / 451032 tris peak (complication 54 / 431368) · p95 33.3 ms · 13 long (max 133 ms) · heap 10 → 11.7 MB (16.8 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 18.6 / 16.8 / 16.8 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T11:43:36.979Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 132 ms · ready 4734 ms · transfer 11.42 MB
- programs 36 → 36 · textures 91 (≈ 74 MB)
- ready: 94 draw calls, 755975 tris, p95 16.8 ms, 0 long
- orbit: 95 draw calls, 755976 tris, p95 33.3 ms, 2 long
- scope-step1: 52 draw calls, 454189 tris, p95 16.7 ms, 0 long
- scope-step2: 35 draw calls, 390103 tris, p95 16.7 ms, 0 long
- scope-step3: 46 draw calls, 412489 tris, p95 16.7 ms, 0 long
- scope-step4: 38 draw calls, 361931 tris, p95 33.3 ms, 1 long
- scope-step5: 41 draw calls, 405050 tris, p95 33.4 ms, 0 long
- scope-step6: 34 draw calls, 364359 tris, p95 83.3 ms, 3 long
- scope-step7: 32 draw calls, 264507 tris, p95 16.8 ms, 0 long
- scope-rig: 22 draw calls, 220502 tris, p95 16.8 ms, 0 long
- outside: 95 draw calls, 755976 tris, p95 16.7 ms, 0 long
- olv: 95 draw calls, 755976 tris, p95 16.7 ms, 0 long
- clamp: 94 draw calls, 755975 tris, p95 16.7 ms, 0 long
- xray: 94 draw calls, 755975 tris, p95 16.7 ms, 1 long
- opacity-cutaway: 94 draw calls, 755975 tris, p95 16.8 ms, 0 long
- m4-scope: 94 draw calls, 838257 tris, p95 33.4 ms, 0 long
- m4-tools: 98 draw calls, 839217 tris, p95 33.4 ms, 0 long
- m4-cautery: 97 draw calls, 843318 tris, p95 33.3 ms, 0 long
- m4-staple: 107 draw calls, 843381 tris, p95 33.3 ms, 0 long
- m4-outside-hands: 102 draw calls, 749372 tris, p95 33.4 ms, 0 long
- heap 10.2 → 11.3 MB
- long frames 7 (max 150 ms), fps 46.5, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 36 → 36 · 55 calls / 452956 tris peak (complication 54 / 433912) · p95 33.3 ms · 25 long (max 333 ms) · heap 10.3 → 12.2 MB (17.9 %)
- practice run 2: 51 s · programs 36 → 36 · 54 calls / 452956 tris peak (complication 54 / 433912) · p95 33.3 ms · 18 long (max 183 ms) · heap 10.5 → 12.2 MB (16.4 %)
- practice run 3: 51 s · programs 36 → 36 · 55 calls / 452955 tris peak (complication 55 / 433913) · p95 33.3 ms · 16 long (max 150 ms) · heap 10.5 → 12.2 MB (16.4 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 17.9 / 16.4 / 16.4 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T11:53:47.839Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 124 ms · ready 2972 ms · transfer 11.42 MB
- programs 36 → 36 · textures 91 (≈ 74 MB)
- ready: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- orbit: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- scope-step1: 51 draw calls, 454188 tris, p95 16.7 ms, 0 long
- scope-step2: 34 draw calls, 390102 tris, p95 16.7 ms, 0 long
- scope-step3: 45 draw calls, 412488 tris, p95 16.7 ms, 0 long
- scope-step4: 38 draw calls, 361931 tris, p95 33.4 ms, 1 long
- scope-step5: 40 draw calls, 405049 tris, p95 16.7 ms, 1 long
- scope-step6: 34 draw calls, 364359 tris, p95 16.7 ms, 0 long
- scope-step7: 31 draw calls, 264506 tris, p95 16.7 ms, 0 long
- scope-rig: 21 draw calls, 220501 tris, p95 16.7 ms, 0 long
- outside: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- olv: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- clamp: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- xray: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- m4-scope: 94 draw calls, 838321 tris, p95 16.7 ms, 0 long
- m4-tools: 48 draw calls, 412969 tris, p95 33.4 ms, 0 long
- m4-cautery: 97 draw calls, 843382 tris, p95 33.3 ms, 0 long
- m4-staple: 49 draw calls, 406337 tris, p95 16.8 ms, 0 long
- m4-outside-hands: 103 draw calls, 749437 tris, p95 50 ms, 0 long
- heap 10.2 → 11.3 MB
- long frames 2 (max 67 ms), fps 50.7, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 36 → 36 · 55 calls / 453643 tris peak (complication 54 / 433912) · p95 33.3 ms · 14 long (max 267 ms) · heap 10.4 → 12.2 MB (17.9 %)
- practice run 2: 51 s · programs 36 → 36 · 54 calls / 453643 tris peak (complication 55 / 433913) · p95 33.3 ms · 28 long (max 233 ms) · heap 10.5 → 12.2 MB (16.6 %)
- practice run 3: 51 s · programs 36 → 36 · 54 calls / 453643 tris peak (complication 54 / 433912) · p95 33.3 ms · 19 long (max 117 ms) · heap 10.9 → 12.2 MB (12.4 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 17.9 / 16.6 / 12.4 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T12:02:04.461Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 132 ms · ready 2979 ms · transfer 11.42 MB
- programs 36 → 36 · textures 91 (≈ 74 MB)
- ready: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- orbit: 94 draw calls, 756039 tris, p95 33.3 ms, 1 long
- scope-step1: 51 draw calls, 454188 tris, p95 50 ms, 1 long
- scope-step2: 37 draw calls, 391959 tris, p95 50 ms, 1 long
- scope-step3: 46 draw calls, 414312 tris, p95 16.7 ms, 0 long
- scope-step4: 41 draw calls, 363979 tris, p95 50 ms, 1 long
- scope-step5: 42 draw calls, 406905 tris, p95 16.7 ms, 0 long
- scope-step6: 35 draw calls, 366214 tris, p95 33.3 ms, 0 long
- scope-step7: 32 draw calls, 264507 tris, p95 16.7 ms, 0 long
- scope-rig: 22 draw calls, 220502 tris, p95 16.7 ms, 0 long
- outside: 95 draw calls, 756040 tris, p95 16.8 ms, 0 long
- olv: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- clamp: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- xray: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 95 draw calls, 756040 tris, p95 16.8 ms, 0 long
- m4-scope: 48 draw calls, 414314 tris, p95 16.7 ms, 0 long
- m4-tools: 103 draw calls, 843154 tris, p95 33.4 ms, 0 long
- m4-cautery: 103 draw calls, 847478 tris, p95 16.7 ms, 0 long
- m4-staple: 51 draw calls, 408193 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 105 draw calls, 751484 tris, p95 33.3 ms, 1 long
- heap 10.3 → 11.4 MB
- long frames 5 (max 100 ms), fps 53.3, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 36 → 36 · 56 calls / 455499 tris peak (complication 56 / 435768) · p95 33.3 ms · 16 long (max 133 ms) · heap 10.5 → 12.3 MB (18.1 %)
- practice run 2: 51 s · programs 36 → 36 · 56 calls / 455499 tris peak (complication 56 / 435768) · p95 33.2 ms · 14 long (max 117 ms) · heap 10.6 → 12.4 MB (16.6 %)
- practice run 3: 51 s · programs 36 → 36 · 56 calls / 455499 tris peak (complication 56 / 435768) · p95 33.3 ms · 12 long (max 117 ms) · heap 10.6 → 12.3 MB (16.4 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 18.1 / 16.6 / 16.4 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T12:18:39.421Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 136 ms · ready 2880 ms · transfer 11.42 MB
- programs 36 → 36 · textures 91 (≈ 74 MB)
- ready: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- orbit: 94 draw calls, 756039 tris, p95 16.8 ms, 0 long
- scope-step1: 51 draw calls, 454188 tris, p95 16.7 ms, 0 long
- scope-step2: 36 draw calls, 391958 tris, p95 16.7 ms, 0 long
- scope-step3: 46 draw calls, 414312 tris, p95 16.7 ms, 0 long
- scope-step4: 41 draw calls, 363979 tris, p95 33.4 ms, 0 long
- scope-step5: 43 draw calls, 406906 tris, p95 33.3 ms, 0 long
- scope-step6: 36 draw calls, 366406 tris, p95 16.7 ms, 0 long
- scope-step7: 31 draw calls, 264506 tris, p95 16.8 ms, 0 long
- scope-rig: 21 draw calls, 220501 tris, p95 33.4 ms, 0 long
- outside: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- olv: 94 draw calls, 756039 tris, p95 16.8 ms, 0 long
- clamp: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- xray: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- m4-scope: 98 draw calls, 842193 tris, p95 16.7 ms, 0 long
- m4-tools: 102 draw calls, 843153 tris, p95 33.4 ms, 1 long
- m4-cautery: 103 draw calls, 847478 tris, p95 33.3 ms, 0 long
- m4-staple: 110 draw calls, 838909 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 105 draw calls, 751484 tris, p95 33.4 ms, 0 long
- heap 10.3 → 11.4 MB
- long frames 1 (max 67 ms), fps 53.3, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 36 → 36 · 57 calls / 455499 tris peak (complication 56 / 435768) · p95 33.3 ms · 14 long (max 133 ms) · heap 10.5 → 12.3 MB (18 %)
- practice run 2: 51 s · programs 36 → 36 · 57 calls / 455500 tris peak (complication 56 / 435768) · p95 33.3 ms · 16 long (max 233 ms) · heap 10.6 → 12.4 MB (16.6 %)
- practice run 3: 51 s · programs 36 → 36 · 56 calls / 455500 tris peak (complication 57 / 435769) · p95 16.8 ms · 13 long (max 100 ms) · heap 10.6 → 12.3 MB (16.5 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 18 / 16.6 / 16.5 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T12:22:02.827Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 124 ms · ready 2787 ms · transfer 11.42 MB
- programs 36 → 36 · textures 91 (≈ 74 MB)
- ready: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- orbit: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- scope-step1: 51 draw calls, 454188 tris, p95 16.7 ms, 0 long
- scope-step2: 36 draw calls, 391958 tris, p95 16.7 ms, 0 long
- scope-step3: 46 draw calls, 414312 tris, p95 16.7 ms, 0 long
- scope-step4: 41 draw calls, 363979 tris, p95 16.7 ms, 0 long
- scope-step5: 43 draw calls, 406906 tris, p95 16.7 ms, 0 long
- scope-step6: 36 draw calls, 366406 tris, p95 16.7 ms, 0 long
- scope-step7: 31 draw calls, 264506 tris, p95 16.7 ms, 0 long
- scope-rig: 21 draw calls, 220501 tris, p95 16.7 ms, 0 long
- outside: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- olv: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- clamp: 95 draw calls, 756040 tris, p95 16.8 ms, 0 long
- xray: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- m4-scope: 48 draw calls, 414314 tris, p95 16.7 ms, 0 long
- m4-tools: 49 draw calls, 414793 tris, p95 33.4 ms, 1 long
- m4-cautery: 49 draw calls, 418846 tris, p95 33.4 ms, 0 long
- m4-staple: 111 draw calls, 847317 tris, p95 16.8 ms, 0 long
- m4-outside-hands: 105 draw calls, 751484 tris, p95 33.4 ms, 0 long
- heap 10.3 → 11.4 MB
- long frames 1 (max 100 ms), fps 54.5, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 36 → 36 · 56 calls / 455499 tris peak (complication 56 / 435768) · p95 16.8 ms · 11 long (max 133 ms) · heap 10.5 → 12.3 MB (18.1 %)
- practice run 2: 51 s · programs 36 → 36 · 57 calls / 455499 tris peak (complication 57 / 435769) · p95 33.3 ms · 17 long (max 150 ms) · heap 10.6 → 12.4 MB (16.6 %)
- practice run 3: 51 s · programs 36 → 36 · 56 calls / 455500 tris peak (complication 57 / 435769) · p95 33.3 ms · 17 long (max 117 ms) · heap 10.6 → 12.3 MB (16.5 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 18.1 / 16.6 / 16.5 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T12:45:35.067Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 104 ms · ready 2645 ms · transfer 11.42 MB
- programs 36 → 36 · textures 92 (≈ 74 MB)
- ready: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- orbit: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- scope-step1: 51 draw calls, 454188 tris, p95 16.8 ms, 0 long
- scope-step2: 36 draw calls, 391958 tris, p95 16.7 ms, 0 long
- scope-step3: 47 draw calls, 414344 tris, p95 50 ms, 1 long
- scope-step4: 40 draw calls, 363787 tris, p95 16.7 ms, 0 long
- scope-step5: 41 draw calls, 406873 tris, p95 16.7 ms, 0 long
- scope-step6: 37 draw calls, 366407 tris, p95 16.7 ms, 0 long
- scope-step7: 32 draw calls, 264507 tris, p95 16.7 ms, 0 long
- scope-rig: 22 draw calls, 220502 tris, p95 16.7 ms, 0 long
- outside: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- olv: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- clamp: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- xray: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- m4-scope: 100 draw calls, 842226 tris, p95 16.7 ms, 0 long
- m4-tools: 103 draw calls, 843185 tris, p95 33.4 ms, 0 long
- m4-cautery: 48 draw calls, 418654 tris, p95 50.1 ms, 2 long
- m4-staple: 109 draw calls, 838877 tris, p95 16.8 ms, 0 long
- m4-outside-hands: 105 draw calls, 751484 tris, p95 33.3 ms, 0 long
- heap 10.4 → 11.4 MB
- long frames 3 (max 333 ms), fps 51.4, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 36 → 36 · 57 calls / 455500 tris peak (complication 56 / 435768) · p95 33.3 ms · 13 long (max 150 ms) · heap 10.5 → 12.4 MB (17.9 %)
- practice run 2: 51 s · programs 36 → 36 · 56 calls / 455499 tris peak (complication 56 / 435768) · p95 16.8 ms · 11 long (max 200 ms) · heap 10.6 → 12.4 MB (16.5 %)
- practice run 3: 51 s · programs 36 → 36 · 57 calls / 455499 tris peak (complication 57 / 435769) · p95 33.3 ms · 19 long (max 317 ms) · heap 10.6 → 12.4 MB (16.4 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 17.9 / 16.5 / 16.4 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T13:01:17.431Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 280 ms · ready 7325 ms · transfer 11.42 MB
- programs 36 → 36 · textures 92 (≈ 74 MB)
- ready: 95 draw calls, 756040 tris, p95 166.7 ms, 2 long
- orbit: 95 draw calls, 756040 tris, p95 66.7 ms, 18 long
- scope-step1: 51 draw calls, 454188 tris, p95 16.7 ms, 0 long
- scope-step2: 37 draw calls, 391959 tris, p95 16.8 ms, 1 long
- scope-step3: 47 draw calls, 414344 tris, p95 133.4 ms, 3 long
- scope-step4: 41 draw calls, 363788 tris, p95 66.6 ms, 3 long
- scope-step5: 41 draw calls, 406873 tris, p95 50 ms, 1 long
- scope-step6: 36 draw calls, 366406 tris, p95 16.7 ms, 0 long
- scope-step7: 31 draw calls, 264506 tris, p95 66.6 ms, 2 long
- scope-rig: 21 draw calls, 220501 tris, p95 33.4 ms, 0 long
- outside: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- olv: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- clamp: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- xray: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- m4-scope: 99 draw calls, 842225 tris, p95 33.3 ms, 0 long
- m4-tools: 103 draw calls, 843185 tris, p95 16.7 ms, 0 long
- m4-cautery: 102 draw calls, 847286 tris, p95 33.3 ms, 0 long
- m4-staple: 109 draw calls, 838877 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 105 draw calls, 751484 tris, p95 16.7 ms, 0 long
- heap 10.3 → 11.5 MB
- long frames 30 (max 2466 ms), fps 54.1, frame p95 66.6 ms — NOT representative (headless, test-driven)
- practice run 1: 52 s · programs 36 → 36 · 57 calls / 448413 tris peak (complication 57 / 435769) · p95 33.3 ms · 22 long (max 250 ms) · heap 10.5 → 12.4 MB (18.1 %)
- practice run 2: 51 s · programs 36 → 36 · 57 calls / 455500 tris peak (complication 57 / 435769) · p95 16.8 ms · 17 long (max 167 ms) · heap 10.6 → 12.4 MB (16.5 %)
- practice run 3: 51 s · programs 36 → 36 · 56 calls / 455499 tris peak (complication 57 / 435769) · p95 33.3 ms · 18 long (max 167 ms) · heap 10.6 → 12.4 MB (16.5 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 18.1 / 16.5 / 16.5 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T13:33:00.935Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 104 ms · ready 3832 ms · transfer 11.43 MB
- programs 36 → 36 · textures 103 (≈ 75.5 MB)
- ready: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- orbit: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- scope-step1: 51 draw calls, 454188 tris, p95 16.7 ms, 0 long
- scope-step2: 36 draw calls, 391958 tris, p95 16.7 ms, 0 long
- scope-step3: 47 draw calls, 414344 tris, p95 16.8 ms, 1 long
- scope-step4: 41 draw calls, 363788 tris, p95 16.7 ms, 0 long
- scope-step5: 42 draw calls, 406874 tris, p95 16.8 ms, 0 long
- scope-step6: 36 draw calls, 366406 tris, p95 33.3 ms, 0 long
- scope-step7: 32 draw calls, 264507 tris, p95 16.7 ms, 0 long
- scope-rig: 22 draw calls, 220502 tris, p95 16.8 ms, 0 long
- outside: 95 draw calls, 756040 tris, p95 16.8 ms, 0 long
- olv: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- clamp: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- xray: 94 draw calls, 756039 tris, p95 16.7 ms, 1 long
- opacity-cutaway: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- m4-scope: 99 draw calls, 842225 tris, p95 16.7 ms, 0 long
- m4-tools: 104 draw calls, 843186 tris, p95 33.3 ms, 0 long
- m4-cautery: 102 draw calls, 847414 tris, p95 33.4 ms, 0 long
- m4-staple: 109 draw calls, 839325 tris, p95 33.3 ms, 0 long
- m4-outside-hands: 105 draw calls, 751708 tris, p95 33.4 ms, 0 long
- heap 10.5 → 11.7 MB
- long frames 2 (max 317 ms), fps 53.3, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 36 → 36 · 57 calls / 455852 tris peak (complication 56 / 435992) · p95 33.3 ms · 13 long (max 267 ms) · heap 10.6 → 12.6 MB (18.7 %)
- practice run 2: 51 s · programs 36 → 36 · 57 calls / 455852 tris peak (complication 56 / 435992) · p95 16.8 ms · 7 long (max 117 ms) · heap 10.8 → 12.6 MB (16.9 %)
- practice run 3: 51 s · programs 36 → 36 · 57 calls / 455851 tris peak (complication 57 / 435993) · p95 16.8 ms · 11 long (max 133 ms) · heap 10.8 → 12.6 MB (17.1 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 18.7 / 16.9 / 17.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T13:40:28.729Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 112 ms · ready 3809 ms · transfer 11.43 MB
- programs 36 → 36 · textures 103 (≈ 75.5 MB)
- ready: 94 draw calls, 756039 tris, p95 16.8 ms, 0 long
- orbit: 94 draw calls, 756039 tris, p95 16.8 ms, 0 long
- scope-step1: 51 draw calls, 454188 tris, p95 16.7 ms, 0 long
- scope-step2: 36 draw calls, 391958 tris, p95 16.7 ms, 0 long
- scope-step3: 47 draw calls, 414344 tris, p95 33.3 ms, 0 long
- scope-step4: 41 draw calls, 363788 tris, p95 33.3 ms, 0 long
- scope-step5: 41 draw calls, 406873 tris, p95 50 ms, 0 long
- scope-step6: 36 draw calls, 366406 tris, p95 16.7 ms, 0 long
- scope-step7: 31 draw calls, 264506 tris, p95 16.7 ms, 0 long
- scope-rig: 21 draw calls, 220501 tris, p95 16.7 ms, 0 long
- outside: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- olv: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- clamp: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- xray: 95 draw calls, 756040 tris, p95 16.8 ms, 1 long
- opacity-cutaway: 95 draw calls, 756040 tris, p95 16.8 ms, 0 long
- m4-scope: 99 draw calls, 842225 tris, p95 16.7 ms, 0 long
- m4-tools: 103 draw calls, 843185 tris, p95 33.4 ms, 0 long
- m4-cautery: 102 draw calls, 847414 tris, p95 33.4 ms, 0 long
- m4-staple: 53 draw calls, 416857 tris, p95 33.2 ms, 0 long
- m4-outside-hands: 105 draw calls, 751708 tris, p95 16.7 ms, 0 long
- heap 10.5 → 11.7 MB
- long frames 1 (max 83 ms), fps 52.9, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 36 → 36 · 57 calls / 455851 tris peak (complication 56 / 435992) · p95 16.8 ms · 16 long (max 367 ms) · heap 10.6 → 12.6 MB (18.5 %)
- practice run 2: 51 s · programs 36 → 36 · 57 calls / 455851 tris peak (complication 57 / 435993) · p95 33.3 ms · 16 long (max 100 ms) · heap 10.8 → 12.6 MB (17.1 %)
- practice run 3: 52 s · programs 36 → 36 · 56 calls / 455851 tris peak (complication 56 / 435992) · p95 33.3 ms · 15 long (max 417 ms) · heap 10.8 → 12.6 MB (17.1 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 18.5 / 17.1 / 17.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T13:59:08.411Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 112 ms · ready 4329 ms · transfer 11.43 MB
- programs 36 → 36 · textures 104 (≈ 75.5 MB)
- ready: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- orbit: 94 draw calls, 756039 tris, p95 16.8 ms, 0 long
- scope-step1: 51 draw calls, 454188 tris, p95 16.7 ms, 0 long
- scope-step2: 36 draw calls, 391958 tris, p95 16.8 ms, 1 long
- scope-step3: 48 draw calls, 414345 tris, p95 16.7 ms, 0 long
- scope-step4: 40 draw calls, 363787 tris, p95 16.8 ms, 0 long
- scope-step5: 41 draw calls, 406873 tris, p95 16.7 ms, 0 long
- scope-step6: 36 draw calls, 366406 tris, p95 33.3 ms, 0 long
- scope-step7: 31 draw calls, 264506 tris, p95 16.7 ms, 0 long
- scope-rig: 21 draw calls, 220501 tris, p95 16.7 ms, 0 long
- outside: 94 draw calls, 756039 tris, p95 16.8 ms, 0 long
- olv: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- clamp: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- xray: 95 draw calls, 756040 tris, p95 16.8 ms, 1 long
- opacity-cutaway: 95 draw calls, 756040 tris, p95 16.7 ms, 0 long
- m4-scope: 99 draw calls, 842225 tris, p95 16.7 ms, 0 long
- m4-tools: 103 draw calls, 843185 tris, p95 33.3 ms, 0 long
- m4-cautery: 102 draw calls, 847414 tris, p95 33.4 ms, 0 long
- m4-staple: 109 draw calls, 839325 tris, p95 33.3 ms, 0 long
- m4-outside-hands: 105 draw calls, 751708 tris, p95 49.9 ms, 1 long
- heap 10.7 → 11.8 MB
- long frames 3 (max 283 ms), fps 50, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 36 → 36 · 57 calls / 455852 tris peak (complication 57 / 435993) · p95 33.3 ms · 13 long (max 333 ms) · heap 10.8 → 12.8 MB (18.6 %)
- practice run 2: 51 s · programs 36 → 36 · 56 calls / 455851 tris peak (complication 57 / 435993) · p95 33.3 ms · 17 long (max 117 ms) · heap 10.9 → 12.8 MB (16.8 %)
- practice run 3: 51 s · programs 36 → 36 · 56 calls / 455851 tris peak (complication 57 / 435993) · p95 33.3 ms · 11 long (max 183 ms) · heap 10.9 → 12.8 MB (16.9 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 18.6 / 16.8 / 16.9 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T14:33:54.051Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 108 ms · ready 2967 ms · transfer 11.43 MB
- programs 36 → 36 · textures 104 (≈ 75.5 MB)
- ready: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- orbit: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- scope-step1: 51 draw calls, 454188 tris, p95 16.7 ms, 0 long
- scope-step2: 36 draw calls, 391958 tris, p95 16.7 ms, 1 long
- scope-step3: 48 draw calls, 414345 tris, p95 16.7 ms, 0 long
- scope-step4: 40 draw calls, 363787 tris, p95 33.4 ms, 0 long
- scope-step5: 41 draw calls, 406873 tris, p95 33.4 ms, 0 long
- scope-step6: 36 draw calls, 366406 tris, p95 49.9 ms, 0 long
- scope-step7: 31 draw calls, 264506 tris, p95 16.8 ms, 0 long
- scope-rig: 21 draw calls, 220501 tris, p95 16.7 ms, 0 long
- outside: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- olv: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- clamp: 94 draw calls, 756039 tris, p95 16.8 ms, 0 long
- xray: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 94 draw calls, 756039 tris, p95 16.7 ms, 0 long
- m4-scope: 48 draw calls, 414345 tris, p95 16.8 ms, 0 long
- m4-tools: 50 draw calls, 414825 tris, p95 33.4 ms, 0 long
- m4-cautery: 49 draw calls, 418719 tris, p95 33.3 ms, 0 long
- m4-staple: 112 draw calls, 847797 tris, p95 33.3 ms, 0 long
- m4-outside-hands: 105 draw calls, 751708 tris, p95 50.1 ms, 2 long
- heap 10.7 → 11.8 MB
- long frames 3 (max 283 ms), fps 46.2, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 36 → 36 · 56 calls / 455851 tris peak (complication 57 / 435993) · p95 33.3 ms · 20 long (max 217 ms) · heap 10.8 → 12.8 MB (18.4 %)
- practice run 2: 51 s · programs 36 → 36 · 56 calls / 455851 tris peak (complication 56 / 435992) · p95 33.3 ms · 19 long (max 167 ms) · heap 10.9 → 12.8 MB (17.1 %)
- practice run 3: 51 s · programs 36 → 36 · 56 calls / 455851 tris peak (complication 57 / 435993) · p95 33.3 ms · 16 long (max 150 ms) · heap 10.9 → 12.8 MB (16.9 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 18.4 / 17.1 / 16.9 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T16:04:37.581Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–7, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 120 ms · ready 3993 ms · transfer 10.19 MB
- programs 32 → 32 · textures 80 (≈ 32.8 MB)
- ready: 88 draw calls, 1008964 tris, p95 16.8 ms, 1 long
- orbit: 88 draw calls, 1008964 tris, p95 16.7 ms, 0 long
- scope-step1: 45 draw calls, 715112 tris, p95 33.4 ms, 1 long
- scope-step2: 43 draw calls, 675849 tris, p95 50 ms, 1 long
- scope-step3: 45 draw calls, 692099 tris, p95 50 ms, 1 long
- scope-step4: 41 draw calls, 643751 tris, p95 33.4 ms, 0 long
- scope-step5: 42 draw calls, 635120 tris, p95 50 ms, 1 long
- scope-step6: 38 draw calls, 598859 tris, p95 16.7 ms, 0 long
- scope-step7: 31 draw calls, 549347 tris, p95 16.8 ms, 0 long
- scope-rig: 21 draw calls, 523535 tris, p95 16.7 ms, 0 long
- outside: 87 draw calls, 1008963 tris, p95 16.7 ms, 0 long
- olv: 87 draw calls, 1008963 tris, p95 16.7 ms, 0 long
- clamp: 87 draw calls, 1008963 tris, p95 16.7 ms, 0 long
- xray: 87 draw calls, 1008963 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 87 draw calls, 1008963 tris, p95 16.7 ms, 0 long
- m4-scope: 94 draw calls, 1397543 tris, p95 33.3 ms, 0 long
- m4-tools: 98 draw calls, 1398503 tris, p95 33.3 ms, 0 long
- m4-cautery: 100 draw calls, 1411980 tris, p95 33.4 ms, 1 long
- m4-staple: 54 draw calls, 674956 tris, p95 33.3 ms, 1 long
- m4-outside-hands: 99 draw calls, 982315 tris, p95 50 ms, 1 long
- heap 10.7 → 11.8 MB
- long frames 8 (max 100 ms), fps 45, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 42 s · programs 32 → 32 · 54 calls / 706295 tris peak (complication 53 / 686763) · p95 33.4 ms · 25 long (max 300 ms) · heap 10.8 → 12.7 MB (17.7 %)
- practice run 2: 41 s · programs 32 → 32 · 54 calls / 706295 tris peak (complication 53 / 686763) · p95 33.4 ms · 23 long (max 400 ms) · heap 11 → 12.8 MB (16.1 %)
- practice run 3: 41 s · programs 32 → 32 · 55 calls / 706295 tris peak (complication 54 / 686764) · p95 33.4 ms · 26 long (max 317 ms) · heap 11 → 12.8 MB (16.2 %)
- practice heap: run 1 → 3 end 0.8 % (gate, budget < 10 %); per run 17.7 / 16.1 / 16.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T17:49:02.074Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 128 ms · ready 5567 ms · transfer 10.21 MB
- programs 35 → 35 · textures 90 (≈ 32.8 MB)
- ready: 94 draw calls, 1008964 tris, p95 16.8 ms, 1 long
- orbit: 94 draw calls, 1008964 tris, p95 16.8 ms, 0 long
- scope-step1: 52 draw calls, 715113 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 675849 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 692099 tris, p95 33.3 ms, 0 long
- scope-step4: 53 draw calls, 687999 tris, p95 16.7 ms, 0 long
- scope-step5: 49 draw calls, 663286 tris, p95 16.7 ms, 0 long
- scope-step6: 52 draw calls, 658335 tris, p95 33.4 ms, 1 long
- scope-step7: 52 draw calls, 629684 tris, p95 16.7 ms, 0 long
- scope-step8: 50 draw calls, 627828 tris, p95 16.7 ms, 1 long
- scope-step9: 32 draw calls, 549347 tris, p95 16.7 ms, 0 long
- scope-rig: 30 draw calls, 543347 tris, p95 16.7 ms, 0 long
- outside: 93 draw calls, 1008963 tris, p95 16.7 ms, 0 long
- olv: 94 draw calls, 1008964 tris, p95 16.7 ms, 0 long
- clamp: 93 draw calls, 1008963 tris, p95 16.7 ms, 0 long
- xray: 93 draw calls, 1008963 tris, p95 16.7 ms, 1 long
- opacity-cutaway: 93 draw calls, 1008963 tris, p95 16.7 ms, 0 long
- m4-scope: 106 draw calls, 1397543 tris, p95 16.7 ms, 0 long
- m4-tools: 110 draw calls, 1398503 tris, p95 33.3 ms, 0 long
- m4-cautery: 53 draw calls, 702189 tris, p95 50 ms, 1 long
- m4-staple: 58 draw calls, 669897 tris, p95 33.4 ms, 0 long
- m4-outside-hands: 110 draw calls, 992918 tris, p95 33.4 ms, 0 long
- heap 11.7 → 12.9 MB
- long frames 5 (max 200 ms), fps 47.4, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 44 s · programs 35 → 35 · 62 calls / 709163 tris peak (complication 58 / 684325) · p95 33.4 ms · 21 long (max 350 ms) · heap 11.8 → 13.9 MB (17.8 %)
- practice run 2: 45 s · programs 35 → 35 · 62 calls / 709163 tris peak (complication 56 / 674747) · p95 49.9 ms · 35 long (max 317 ms) · heap 12 → 13.9 MB (15.9 %)
- practice run 3: 45 s · programs 35 → 35 · 61 calls / 702172 tris peak (complication 57 / 684324) · p95 49.9 ms · 37 long (max 250 ms) · heap 12 → 13.9 MB (16 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 17.8 / 15.9 / 16 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T17:52:21.026Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 112 ms · ready 4940 ms · transfer 10.21 MB
- programs 35 → 35 · textures 90 (≈ 32.8 MB)
- ready: 93 draw calls, 1008963 tris, p95 16.8 ms, 0 long
- orbit: 94 draw calls, 1008964 tris, p95 16.8 ms, 1 long
- scope-step1: 51 draw calls, 715112 tris, p95 16.7 ms, 0 long
- scope-step2: 50 draw calls, 675850 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 692099 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 687999 tris, p95 33.3 ms, 1 long
- scope-step5: 49 draw calls, 663286 tris, p95 16.7 ms, 0 long
- scope-step6: 52 draw calls, 658335 tris, p95 16.7 ms, 0 long
- scope-step7: 52 draw calls, 629684 tris, p95 33.3 ms, 0 long
- scope-step8: 51 draw calls, 627829 tris, p95 16.7 ms, 0 long
- scope-step9: 32 draw calls, 549347 tris, p95 16.7 ms, 0 long
- scope-rig: 30 draw calls, 543347 tris, p95 16.7 ms, 0 long
- outside: 93 draw calls, 1008963 tris, p95 33.3 ms, 0 long
- olv: 93 draw calls, 1008963 tris, p95 16.7 ms, 0 long
- clamp: 94 draw calls, 1008964 tris, p95 16.7 ms, 0 long
- xray: 94 draw calls, 1008964 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 94 draw calls, 1008964 tris, p95 16.7 ms, 0 long
- m4-scope: 106 draw calls, 1397543 tris, p95 16.7 ms, 0 long
- m4-tools: 110 draw calls, 1398503 tris, p95 50 ms, 1 long
- m4-cautery: 53 draw calls, 702189 tris, p95 33.3 ms, 0 long
- m4-staple: 130 draw calls, 1380425 tris, p95 50 ms, 1 long
- m4-outside-hands: 110 draw calls, 992918 tris, p95 33.4 ms, 0 long
- heap 11.7 → 12.9 MB
- long frames 4 (max 100 ms), fps 45.9, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 44 s · programs 35 → 35 · 62 calls / 709163 tris peak (complication 56 / 674747) · p95 33.4 ms · 29 long (max 250 ms) · heap 11.8 → 13.9 MB (18 %)
- practice run 2: 44 s · programs 35 → 35 · 62 calls / 709163 tris peak (complication 60 / 693003) · p95 33.4 ms · 26 long (max 117 ms) · heap 12 → 13.9 MB (16.2 %)
- practice run 3: 44 s · programs 35 → 35 · 62 calls / 709163 tris peak (complication 57 / 684324) · p95 33.4 ms · 27 long (max 283 ms) · heap 12 → 13.9 MB (16.3 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 18 / 16.2 / 16.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T18:09:50.514Z PASS (headless real GPU (ANGLE/Vulkan), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA32 + 1 complication))
- FCP 104 ms · ready 5202 ms · transfer 10.21 MB
- programs 35 → 35 · textures 90 (≈ 32.8 MB)
- ready: 93 draw calls, 1008963 tris, p95 16.8 ms, 0 long
- orbit: 94 draw calls, 1008964 tris, p95 33.3 ms, 2 long
- scope-step1: 51 draw calls, 715112 tris, p95 16.7 ms, 0 long
- scope-step2: 50 draw calls, 675850 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 692099 tris, p95 50 ms, 1 long
- scope-step4: 53 draw calls, 687999 tris, p95 66.7 ms, 2 long
- scope-step5: 50 draw calls, 663287 tris, p95 16.8 ms, 0 long
- scope-step6: 52 draw calls, 658335 tris, p95 16.8 ms, 0 long
- scope-step7: 52 draw calls, 629684 tris, p95 33.3 ms, 0 long
- scope-step8: 51 draw calls, 627829 tris, p95 16.7 ms, 0 long
- scope-step9: 32 draw calls, 549347 tris, p95 16.7 ms, 0 long
- scope-rig: 30 draw calls, 543347 tris, p95 16.7 ms, 0 long
- outside: 94 draw calls, 1008964 tris, p95 50.1 ms, 2 long
- olv: 94 draw calls, 1008964 tris, p95 16.7 ms, 0 long
- clamp: 94 draw calls, 1008964 tris, p95 16.7 ms, 0 long
- xray: 94 draw calls, 1008964 tris, p95 33.4 ms, 0 long
- opacity-cutaway: 94 draw calls, 1008964 tris, p95 16.8 ms, 0 long
- m4-scope: 106 draw calls, 1397543 tris, p95 16.8 ms, 0 long
- m4-tools: 54 draw calls, 692580 tris, p95 33.3 ms, 0 long
- m4-cautery: 110 draw calls, 1408448 tris, p95 50.1 ms, 2 long
- m4-staple: 58 draw calls, 669897 tris, p95 49.9 ms, 0 long
- m4-outside-hands: 110 draw calls, 992918 tris, p95 66.7 ms, 4 long
- heap 11.7 → 12.9 MB
- long frames 13 (max 150 ms), fps 32.9, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 47 s · programs 35 → 35 · 62 calls / 709163 tris peak (complication 56 / 674747) · p95 66.7 ms · 104 long (max 417 ms) · heap 11.8 → 13.8 MB (17.1 %)
- practice run 2: 44 s · programs 35 → 35 · 62 calls / 709163 tris peak (complication 56 / 674747) · p95 50 ms · 50 long (max 317 ms) · heap 12 → 13.9 MB (15.7 %)
- practice run 3: 44 s · programs 35 → 35 · 62 calls / 709163 tris peak (complication 55 / 674746) · p95 49.9 ms · 43 long (max 300 ms) · heap 12 → 13.9 MB (16.2 %)
- practice heap: run 1 → 3 end 0.7 % (gate, budget < 10 %); per run 17.1 / 15.7 / 16.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T18:27:50.364Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 132 ms · ready 4631 ms · transfer 10.47 MB
- programs 35 → 35 · textures 96 (≈ 32.8 MB)
- ready: 96 draw calls, 1011963 tris, p95 16.7 ms, 0 long
- orbit: 97 draw calls, 1011964 tris, p95 33.4 ms, 1 long
- scope-step1: 54 draw calls, 718112 tris, p95 16.8 ms, 0 long
- scope-step2: 54 draw calls, 679042 tris, p95 16.8 ms, 0 long
- scope-step3: 56 draw calls, 708133 tris, p95 33.4 ms, 0 long
- scope-step4: 56 draw calls, 688114 tris, p95 66.6 ms, 2 long
- scope-step5: 55 draw calls, 671594 tris, p95 16.8 ms, 0 long
- scope-step6: 59 draw calls, 676904 tris, p95 16.7 ms, 0 long
- scope-step7: 59 draw calls, 649301 tris, p95 16.7 ms, 0 long
- scope-step8: 57 draw calls, 647445 tris, p95 16.7 ms, 0 long
- scope-step9: 39 draw calls, 566940 tris, p95 16.7 ms, 0 long
- scope-rig: 29 draw calls, 542695 tris, p95 33.4 ms, 0 long
- outside: 96 draw calls, 1011963 tris, p95 50 ms, 1 long
- olv: 97 draw calls, 1011964 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1011964 tris, p95 16.7 ms, 0 long
- xray: 96 draw calls, 1011963 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 96 draw calls, 1011963 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1416577 tris, p95 16.8 ms, 0 long
- m4-tools: 117 draw calls, 1417536 tris, p95 33.3 ms, 0 long
- m4-cautery: 58 draw calls, 705044 tris, p95 50.1 ms, 2 long
- m4-staple: 138 draw calls, 1390208 tris, p95 33.4 ms, 0 long
- m4-outside-hands: 114 draw calls, 996034 tris, p95 50 ms, 0 long
- heap 11.9 → 13.2 MB
- long frames 6 (max 150 ms), fps 45, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 44 s · programs 35 → 35 · 75 calls / 721929 tris peak (complication 64 / 700133) · p95 33.4 ms · 36 long (max 150 ms) · heap 12.1 → 14.1 MB (17.2 %)
- practice run 2: 44 s · programs 35 → 35 · 76 calls / 721929 tris peak (complication 65 / 700134) · p95 49.9 ms · 36 long (max 167 ms) · heap 12.2 → 14.1 MB (15.5 %)
- practice run 3: 44 s · programs 35 → 35 · 75 calls / 721929 tris peak (complication 64 / 700133) · p95 33.4 ms · 31 long (max 183 ms) · heap 12.2 → 14.1 MB (15.7 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 17.2 / 15.5 / 15.7 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-05T18:31:06.386Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 120 ms · ready 4821 ms · transfer 10.47 MB
- programs 35 → 35 · textures 96 (≈ 32.8 MB)
- ready: 96 draw calls, 1011963 tris, p95 16.7 ms, 0 long
- orbit: 96 draw calls, 1011963 tris, p95 16.8 ms, 0 long
- scope-step1: 54 draw calls, 718112 tris, p95 16.7 ms, 0 long
- scope-step2: 54 draw calls, 679042 tris, p95 16.7 ms, 0 long
- scope-step3: 55 draw calls, 708132 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 688114 tris, p95 33.4 ms, 0 long
- scope-step5: 54 draw calls, 671593 tris, p95 16.7 ms, 0 long
- scope-step6: 58 draw calls, 676903 tris, p95 33.4 ms, 0 long
- scope-step7: 59 draw calls, 649301 tris, p95 16.7 ms, 0 long
- scope-step8: 57 draw calls, 647445 tris, p95 16.7 ms, 0 long
- scope-step9: 39 draw calls, 566940 tris, p95 16.7 ms, 0 long
- scope-rig: 29 draw calls, 542695 tris, p95 16.8 ms, 0 long
- outside: 97 draw calls, 1011964 tris, p95 33.4 ms, 1 long
- olv: 96 draw calls, 1011963 tris, p95 16.7 ms, 0 long
- clamp: 96 draw calls, 1011963 tris, p95 16.7 ms, 0 long
- xray: 96 draw calls, 1011963 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 97 draw calls, 1011964 tris, p95 50 ms, 1 long
- m4-scope: 113 draw calls, 1416576 tris, p95 16.7 ms, 0 long
- m4-tools: 117 draw calls, 1417536 tris, p95 33.3 ms, 1 long
- m4-cautery: 118 draw calls, 1418080 tris, p95 33.4 ms, 1 long
- m4-staple: 65 draw calls, 687806 tris, p95 33.2 ms, 0 long
- m4-outside-hands: 113 draw calls, 996033 tris, p95 50.1 ms, 2 long
- heap 11.9 → 13.2 MB
- long frames 6 (max 67 ms), fps 44.2, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 45 s · programs 35 → 35 · 76 calls / 721928 tris peak (complication 65 / 700134) · p95 50 ms · 53 long (max 283 ms) · heap 12.1 → 14.1 MB (16.8 %)
- practice run 2: 44 s · programs 35 → 35 · 75 calls / 721929 tris peak (complication 64 / 700133) · p95 33.4 ms · 25 long (max 167 ms) · heap 12.2 → 14.1 MB (15.5 %)
- practice run 3: 44 s · programs 35 → 35 · 75 calls / 721928 tris peak (complication 64 / 700133) · p95 49.9 ms · 32 long (max 250 ms) · heap 12.2 → 14.1 MB (15.7 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16.8 / 15.5 / 15.7 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T00:23:12.132Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 112 ms · ready 4171 ms · transfer 10.36 MB
- programs 35 → 35 · textures 96 (≈ 32.8 MB)
- ready: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- orbit: 96 draw calls, 1002122 tris, p95 16.8 ms, 0 long
- scope-step1: 54 draw calls, 708271 tris, p95 16.8 ms, 0 long
- scope-step2: 55 draw calls, 682325 tris, p95 33.4 ms, 0 long
- scope-step3: 53 draw calls, 681670 tris, p95 66.7 ms, 2 long
- scope-step4: 56 draw calls, 665343 tris, p95 33.3 ms, 0 long
- scope-step5: 54 draw calls, 661763 tris, p95 33.4 ms, 0 long
- scope-step6: 59 draw calls, 667057 tris, p95 33.4 ms, 0 long
- scope-step7: 59 draw calls, 639454 tris, p95 50 ms, 1 long
- scope-step8: 57 draw calls, 637598 tris, p95 33.3 ms, 0 long
- scope-step9: 39 draw calls, 557099 tris, p95 33.4 ms, 0 long
- scope-rig: 29 draw calls, 532854 tris, p95 16.7 ms, 0 long
- outside: 97 draw calls, 1002123 tris, p95 33.3 ms, 0 long
- olv: 97 draw calls, 1002123 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1002123 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1002123 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 96 draw calls, 1002122 tris, p95 16.8 ms, 0 long
- m4-scope: 54 draw calls, 681671 tris, p95 16.8 ms, 0 long
- m4-tools: 56 draw calls, 682151 tris, p95 33.4 ms, 0 long
- m4-cautery: 117 draw calls, 1394620 tris, p95 33.4 ms, 0 long
- m4-staple: 137 draw calls, 1370547 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 113 draw calls, 986203 tris, p95 33.3 ms, 0 long
- heap 12 → 13.2 MB
- long frames 3 (max 83 ms), fps 44.7, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 42 s · programs 35 → 35 · 73 calls / 712087 tris peak (complication 65 / 690304) · p95 33.4 ms · 31 long (max 167 ms) · heap 12.1 → 14.1 MB (16.8 %)
- practice run 2: 42 s · programs 35 → 35 · 73 calls / 712087 tris peak (complication 65 / 690304) · p95 50 ms · 30 long (max 250 ms) · heap 12.2 → 14.1 MB (15.3 %)
- practice run 3: 42 s · programs 35 → 35 · 73 calls / 712088 tris peak (complication 65 / 690304) · p95 50 ms · 32 long (max 200 ms) · heap 12.2 → 14.1 MB (15.1 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16.8 / 15.3 / 15.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T02:38:12.600Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 128 ms · ready 4392 ms · transfer 10.36 MB
- programs 35 → 35 · textures 96 (≈ 32.8 MB)
- ready: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- orbit: 96 draw calls, 1002122 tris, p95 16.8 ms, 0 long
- scope-step1: 54 draw calls, 708271 tris, p95 16.7 ms, 0 long
- scope-step2: 56 draw calls, 682326 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 681670 tris, p95 49.9 ms, 1 long
- scope-step4: 56 draw calls, 665343 tris, p95 50 ms, 1 long
- scope-step5: 55 draw calls, 661764 tris, p95 16.8 ms, 0 long
- scope-step6: 58 draw calls, 667056 tris, p95 33.4 ms, 1 long
- scope-step7: 59 draw calls, 639454 tris, p95 33.4 ms, 1 long
- scope-step8: 58 draw calls, 637599 tris, p95 16.7 ms, 0 long
- scope-step9: 40 draw calls, 557100 tris, p95 16.7 ms, 0 long
- scope-rig: 29 draw calls, 532854 tris, p95 16.7 ms, 0 long
- outside: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1002123 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1002123 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1002123 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 97 draw calls, 1002123 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1380274 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1375233 tris, p95 16.8 ms, 0 long
- m4-cautery: 118 draw calls, 1398398 tris, p95 50 ms, 0 long
- m4-staple: 70 draw calls, 683790 tris, p95 16.8 ms, 0 long
- m4-outside-hands: 113 draw calls, 986203 tris, p95 33.3 ms, 0 long
- heap 12 → 13.2 MB
- long frames 4 (max 117 ms), fps 50, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 42 s · programs 35 → 35 · 73 calls / 712087 tris peak (complication 65 / 690495) · p95 50 ms · 40 long (max 200 ms) · heap 12.1 → 14.2 MB (17.1 %)
- practice run 2: 42 s · programs 35 → 35 · 73 calls / 712087 tris peak (complication 65 / 690495) · p95 49.9 ms · 38 long (max 333 ms) · heap 12.3 → 14.2 MB (15.5 %)
- practice run 3: 45 s · programs 35 → 35 · 73 calls / 712087 tris peak (complication 65 / 690495) · p95 66.6 ms · 91 long (max 783 ms) · heap 12.3 → 14.2 MB (15.5 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 17.1 / 15.5 / 15.5 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T02:55:11.608Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 132 ms · ready 4227 ms · transfer 10.36 MB
- programs 35 → 35 · textures 96 (≈ 32.8 MB)
- ready: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- orbit: 96 draw calls, 1002122 tris, p95 16.8 ms, 1 long
- scope-step1: 54 draw calls, 708271 tris, p95 16.8 ms, 0 long
- scope-step2: 56 draw calls, 682326 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 681670 tris, p95 33.4 ms, 0 long
- scope-step4: 56 draw calls, 665343 tris, p95 66.7 ms, 2 long
- scope-step5: 54 draw calls, 661763 tris, p95 33.3 ms, 0 long
- scope-step6: 59 draw calls, 667057 tris, p95 50 ms, 0 long
- scope-step7: 59 draw calls, 639454 tris, p95 33.3 ms, 0 long
- scope-step8: 58 draw calls, 637599 tris, p95 33.3 ms, 0 long
- scope-step9: 40 draw calls, 557100 tris, p95 16.7 ms, 0 long
- scope-rig: 29 draw calls, 532854 tris, p95 16.7 ms, 0 long
- outside: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1002123 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1002123 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1002123 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 97 draw calls, 1002123 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1380274 tris, p95 16.8 ms, 0 long
- m4-tools: 114 draw calls, 1375234 tris, p95 33.4 ms, 1 long
- m4-cautery: 118 draw calls, 1398398 tris, p95 33.3 ms, 0 long
- m4-staple: 141 draw calls, 1376360 tris, p95 33.3 ms, 0 long
- m4-outside-hands: 113 draw calls, 986203 tris, p95 33.4 ms, 0 long
- heap 12 → 13.2 MB
- long frames 4 (max 83 ms), fps 49, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 42 s · programs 35 → 35 · 74 calls / 712088 tris peak (complication 65 / 690495) · p95 50 ms · 32 long (max 350 ms) · heap 12.1 → 14.2 MB (17 %)
- practice run 2: 42 s · programs 35 → 35 · 73 calls / 712087 tris peak (complication 65 / 690495) · p95 50 ms · 45 long (max 200 ms) · heap 12.3 → 14.2 MB (15.5 %)
- practice run 3: 42 s · programs 35 → 35 · 73 calls / 712088 tris peak (complication 66 / 690496) · p95 50 ms · 39 long (max 400 ms) · heap 12.3 → 14.2 MB (15.7 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 17 / 15.5 / 15.7 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T04:17:51.800Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 136 ms · ready 4480 ms · transfer 10.38 MB
- programs 36 → 36 · textures 96 (≈ 32.8 MB)
- ready: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- orbit: 96 draw calls, 1002122 tris, p95 16.7 ms, 2 long
- scope-step1: 54 draw calls, 708271 tris, p95 16.8 ms, 0 long
- scope-step2: 55 draw calls, 682325 tris, p95 33.3 ms, 0 long
- scope-step3: 53 draw calls, 681670 tris, p95 66.7 ms, 2 long
- scope-step4: 56 draw calls, 665343 tris, p95 33.5 ms, 1 long
- scope-step5: 55 draw calls, 661764 tris, p95 33.4 ms, 0 long
- scope-step6: 59 draw calls, 667057 tris, p95 33.4 ms, 0 long
- scope-step7: 61 draw calls, 643135 tris, p95 33.3 ms, 1 long
- scope-step8: 57 draw calls, 637598 tris, p95 33.4 ms, 1 long
- scope-step9: 39 draw calls, 557099 tris, p95 16.7 ms, 0 long
- scope-rig: 29 draw calls, 532854 tris, p95 16.7 ms, 0 long
- outside: 97 draw calls, 1002123 tris, p95 16.7 ms, 0 long
- olv: 96 draw calls, 1002122 tris, p95 16.8 ms, 0 long
- clamp: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- xray: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 96 draw calls, 1002122 tris, p95 16.8 ms, 0 long
- m4-scope: 111 draw calls, 1380273 tris, p95 16.8 ms, 0 long
- m4-tools: 56 draw calls, 682151 tris, p95 33.3 ms, 0 long
- m4-cautery: 118 draw calls, 1398398 tris, p95 50 ms, 0 long
- m4-staple: 141 draw calls, 1376360 tris, p95 33.4 ms, 0 long
- m4-outside-hands: 113 draw calls, 986203 tris, p95 33.4 ms, 0 long
- heap 13.6 → 14.8 MB
- long frames 7 (max 117 ms), fps 50.4, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 36 → 36 · 74 calls / 712088 tris peak (complication 65 / 690495) · p95 50 ms · 40 long (max 417 ms) · heap 13.7 → 15.8 MB (15.6 %)
- practice run 2: 48 s · programs 36 → 36 · 73 calls / 712087 tris peak (complication 66 / 690496) · p95 49.9 ms · 38 long (max 167 ms) · heap 13.8 → 15.8 MB (14.5 %)
- practice run 3: 49 s · programs 36 → 36 · 73 calls / 712088 tris peak (complication 66 / 690496) · p95 50 ms · 71 long (max 400 ms) · heap 13.8 → 15.8 MB (14.1 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.6 / 14.5 / 14.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T04:21:25.114Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 116 ms · ready 4056 ms · transfer 10.38 MB
- programs 36 → 36 · textures 96 (≈ 32.8 MB)
- ready: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- orbit: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- scope-step1: 55 draw calls, 708272 tris, p95 16.7 ms, 0 long
- scope-step2: 56 draw calls, 682326 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 681670 tris, p95 33.4 ms, 0 long
- scope-step4: 56 draw calls, 665343 tris, p95 66.7 ms, 3 long
- scope-step5: 55 draw calls, 661764 tris, p95 16.7 ms, 0 long
- scope-step6: 59 draw calls, 667057 tris, p95 50 ms, 1 long
- scope-step7: 60 draw calls, 643134 tris, p95 33.4 ms, 0 long
- scope-step8: 57 draw calls, 637598 tris, p95 33.4 ms, 1 long
- scope-step9: 40 draw calls, 557100 tris, p95 16.8 ms, 0 long
- scope-rig: 29 draw calls, 532854 tris, p95 16.7 ms, 0 long
- outside: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- olv: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1002123 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1002123 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 97 draw calls, 1002123 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1380274 tris, p95 16.7 ms, 0 long
- m4-tools: 115 draw calls, 1381233 tris, p95 33.4 ms, 0 long
- m4-cautery: 118 draw calls, 1398398 tris, p95 33.4 ms, 0 long
- m4-staple: 141 draw calls, 1376360 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 113 draw calls, 986203 tris, p95 33.3 ms, 0 long
- heap 13.6 → 14.9 MB
- long frames 6 (max 117 ms), fps 52.9, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 36 → 36 · 73 calls / 712087 tris peak (complication 65 / 690495) · p95 33.5 ms · 30 long (max 183 ms) · heap 13.7 → 15.8 MB (15.8 %)
- practice run 2: 49 s · programs 36 → 36 · 73 calls / 712087 tris peak (complication 66 / 690496) · p95 49.9 ms · 34 long (max 267 ms) · heap 13.8 → 15.9 MB (14.9 %)
- practice run 3: 49 s · programs 36 → 36 · 73 calls / 712087 tris peak (complication 65 / 690495) · p95 33.4 ms · 32 long (max 300 ms) · heap 13.8 → 15.8 MB (14.6 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.8 / 14.9 / 14.6 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T04:47:39.332Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 124 ms · ready 5796 ms · transfer 11.73 MB
- programs 38 → 38 · textures 102 (≈ 56.8 MB)
- ready: 97 draw calls, 1002123 tris, p95 16.7 ms, 0 long
- orbit: 97 draw calls, 1002123 tris, p95 33.4 ms, 5 long
- scope-step1: 54 draw calls, 708271 tris, p95 33.3 ms, 0 long
- scope-step2: 56 draw calls, 682326 tris, p95 33.3 ms, 0 long
- scope-step3: 53 draw calls, 681670 tris, p95 33.4 ms, 0 long
- scope-step4: 56 draw calls, 665343 tris, p95 16.8 ms, 0 long
- scope-step5: 54 draw calls, 661763 tris, p95 16.7 ms, 0 long
- scope-step6: 58 draw calls, 667056 tris, p95 16.7 ms, 0 long
- scope-step7: 61 draw calls, 643135 tris, p95 16.8 ms, 0 long
- scope-step8: 58 draw calls, 637599 tris, p95 16.7 ms, 0 long
- scope-step9: 40 draw calls, 557100 tris, p95 16.7 ms, 0 long
- scope-rig: 30 draw calls, 532855 tris, p95 16.7 ms, 0 long
- outside: 96 draw calls, 1002122 tris, p95 33.3 ms, 0 long
- olv: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- clamp: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1002123 tris, p95 16.8 ms, 1 long
- opacity-cutaway: 97 draw calls, 1002123 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1380274 tris, p95 16.7 ms, 0 long
- m4-tools: 115 draw calls, 1381233 tris, p95 33.4 ms, 0 long
- m4-cautery: 58 draw calls, 698980 tris, p95 33.4 ms, 0 long
- m4-staple: 141 draw calls, 1376360 tris, p95 33.4 ms, 0 long
- m4-outside-hands: 113 draw calls, 986203 tris, p95 33.5 ms, 0 long
- heap 14.1 → 15.4 MB
- long frames 6 (max 167 ms), fps 50.4, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 38 → 38 · 73 calls / 702240 tris peak (complication 65 / 690495) · p95 50 ms · 38 long (max 433 ms) · heap 14.1 → 16.3 MB (15.3 %)
- practice run 2: 49 s · programs 38 → 38 · 73 calls / 712087 tris peak (complication 65 / 690495) · p95 49.9 ms · 42 long (max 450 ms) · heap 14.3 → 16.3 MB (13.9 %)
- practice run 3: 49 s · programs 38 → 38 · 73 calls / 712088 tris peak (complication 65 / 690495) · p95 49.9 ms · 36 long (max 267 ms) · heap 14.3 → 16.3 MB (13.8 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.3 / 13.9 / 13.8 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T15:06:58.670Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 144 ms · ready 4513 ms · transfer 10.63 MB
- programs 38 → 38 · textures 96 (≈ 32.8 MB)
- ready: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- orbit: 97 draw calls, 1002123 tris, p95 33.4 ms, 2 long
- scope-step1: 54 draw calls, 708271 tris, p95 33.4 ms, 0 long
- scope-step2: 55 draw calls, 682325 tris, p95 16.7 ms, 1 long
- scope-step3: 53 draw calls, 681670 tris, p95 66.6 ms, 2 long
- scope-step4: 56 draw calls, 665343 tris, p95 33.4 ms, 0 long
- scope-step5: 55 draw calls, 661764 tris, p95 33.3 ms, 0 long
- scope-step6: 58 draw calls, 667056 tris, p95 33.4 ms, 0 long
- scope-step7: 60 draw calls, 643134 tris, p95 50.1 ms, 2 long
- scope-step8: 57 draw calls, 637598 tris, p95 16.7 ms, 0 long
- scope-step9: 39 draw calls, 557099 tris, p95 16.8 ms, 0 long
- scope-rig: 29 draw calls, 532854 tris, p95 16.7 ms, 0 long
- outside: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- olv: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- clamp: 96 draw calls, 1002122 tris, p95 16.8 ms, 0 long
- xray: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1380274 tris, p95 16.7 ms, 0 long
- m4-tools: 115 draw calls, 1381233 tris, p95 33.3 ms, 1 long
- m4-cautery: 58 draw calls, 698980 tris, p95 33.4 ms, 0 long
- m4-staple: 141 draw calls, 1376360 tris, p95 33.3 ms, 0 long
- m4-outside-hands: 113 draw calls, 986203 tris, p95 50.1 ms, 2 long
- heap 13.6 → 14.9 MB
- long frames 10 (max 100 ms), fps 48.6, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 38 → 38 · 73 calls / 712087 tris peak (complication 66 / 690496) · p95 50 ms · 49 long (max 317 ms) · heap 13.7 → 15.8 MB (15.6 %)
- practice run 2: 49 s · programs 38 → 38 · 74 calls / 712087 tris peak (complication 65 / 690495) · p95 50 ms · 54 long (max 350 ms) · heap 13.8 → 15.8 MB (14.5 %)
- practice run 3: 49 s · programs 38 → 38 · 73 calls / 712087 tris peak (complication 66 / 690496) · p95 50 ms · 46 long (max 400 ms) · heap 13.8 → 15.9 MB (14.8 %)
- practice heap: run 1 → 3 end 0.6 % (gate, budget < 10 %); per run 15.6 / 14.5 / 14.8 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T15:31:28.609Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 108 ms · ready 5463 ms · transfer 10.66 MB
- programs 52 → 52 · textures 104 (≈ 32.8 MB)
- ready: 98 draw calls, 1115754 tris, p95 16.7 ms, 2 long
- orbit: 98 draw calls, 1115754 tris, p95 33.2 ms, 3 long
- scope-step1: 52 draw calls, 695146 tris, p95 16.7 ms, 0 long
- scope-step2: 50 draw calls, 667152 tris, p95 16.7 ms, 0 long
- scope-step3: 57 draw calls, 715584 tris, p95 16.7 ms, 0 long
- scope-step4: 58 draw calls, 678568 tris, p95 16.8 ms, 0 long
- scope-step5: 57 draw calls, 689996 tris, p95 16.8 ms, 0 long
- scope-step6: 61 draw calls, 678788 tris, p95 33.4 ms, 0 long
- scope-step7: 63 draw calls, 654879 tris, p95 49.9 ms, 1 long
- scope-step8: 65 draw calls, 730331 tris, p95 16.7 ms, 0 long
- scope-step9: 41 draw calls, 703895 tris, p95 16.7 ms, 0 long
- scope-rig: 41 draw calls, 703895 tris, p95 16.7 ms, 0 long
- outside: 99 draw calls, 1115755 tris, p95 16.7 ms, 0 long
- olv: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- clamp: 96 draw calls, 1002122 tris, p95 16.8 ms, 0 long
- xray: 96 draw calls, 1002122 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 96 draw calls, 1002122 tris, p95 33.4 ms, 0 long
- m4-scope: 116 draw calls, 1431610 tris, p95 16.7 ms, 0 long
- m4-tools: 116 draw calls, 1431610 tris, p95 49.9 ms, 1 long
- m4-cautery: 103 draw calls, 1378462 tris, p95 66.7 ms, 3 long
- m4-staple: 113 draw calls, 1394394 tris, p95 50 ms, 1 long
- m4-outside-hands: 99 draw calls, 991003 tris, p95 50 ms, 1 long
- heap 15 → 16.3 MB
- long frames 12 (max 283 ms), fps 35.8, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 50 s · programs 52 → 52 · 75 calls / 712088 tris peak (complication 65 / 690495) · p95 50.1 ms · 94 long (max 300 ms) · heap 14.8 → 17 MB (14.7 %)
- practice run 2: 51 s · programs 52 → 52 · 75 calls / 712088 tris peak (complication 66 / 690496) · p95 66.6 ms · 102 long (max 300 ms) · heap 15 → 17 MB (13.6 %)
- practice run 3: 50 s · programs 52 → 52 · 75 calls / 712087 tris peak (complication 66 / 690496) · p95 66.6 ms · 112 long (max 300 ms) · heap 15 → 17 MB (13.6 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.7 / 13.6 / 13.6 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T16:45:24.955Z PASS (headless real GPU (ANGLE/Vulkan), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 296 ms · ready 11586 ms · transfer 10.66 MB
- programs 52 → 52 · textures 104 (≈ 32.8 MB)
- ready: 99 draw calls, 1115755 tris, p95 66.7 ms, 5 long
- orbit: 99 draw calls, 1206675 tris, p95 66.6 ms, 28 long
- scope-step1: 55 draw calls, 697419 tris, p95 33.3 ms, 0 long
- scope-step2: 51 draw calls, 667153 tris, p95 33.3 ms, 0 long
- scope-step3: 55 draw calls, 698160 tris, p95 49.9 ms, 0 long
- scope-step4: 60 draw calls, 678661 tris, p95 66.6 ms, 2 long
- scope-step5: 55 draw calls, 682157 tris, p95 49.9 ms, 1 long
- scope-step6: 59 draw calls, 670949 tris, p95 50.1 ms, 2 long
- scope-step7: 64 draw calls, 654880 tris, p95 49.9 ms, 0 long
- scope-step8: 64 draw calls, 730330 tris, p95 49.9 ms, 1 long
- scope-step9: 39 draw calls, 545991 tris, p95 33.3 ms, 0 long
- scope-rig: 40 draw calls, 546083 tris, p95 33.4 ms, 0 long
- outside: 98 draw calls, 1115754 tris, p95 49.9 ms, 0 long
- olv: 98 draw calls, 1206674 tris, p95 50 ms, 0 long
- clamp: 99 draw calls, 1004395 tris, p95 33.4 ms, 0 long
- xray: 99 draw calls, 1004395 tris, p95 33.4 ms, 1 long
- opacity-cutaway: 99 draw calls, 1004395 tris, p95 33.4 ms, 1 long
- m4-scope: 113 draw calls, 1396763 tris, p95 50 ms, 1 long
- m4-tools: 115 draw calls, 1386654 tris, p95 50 ms, 0 long
- m4-cautery: 117 draw calls, 1391494 tris, p95 50 ms, 1 long
- m4-staple: 117 draw calls, 1391494 tris, p95 50 ms, 0 long
- m4-outside-hands: 102 draw calls, 994283 tris, p95 66.7 ms, 2 long
- heap 15 → 16.3 MB
- long frames 45 (max 500 ms), fps 22.8, frame p95 66.6 ms — NOT representative (headless, test-driven)
- practice run 1: 50 s · programs 52 → 52 · 76 calls / 712088 tris peak (complication 66 / 690496) · p95 50.1 ms · 100 long (max 400 ms) · heap 14.9 → 17.1 MB (14.7 %)
- practice run 2: 49 s · programs 52 → 52 · 75 calls / 712088 tris peak (complication 65 / 690495) · p95 50 ms · 51 long (max 333 ms) · heap 15 → 17 MB (13.6 %)
- practice run 3: 49 s · programs 52 → 52 · 75 calls / 712088 tris peak (complication 65 / 690495) · p95 50 ms · 47 long (max 367 ms) · heap 15 → 17.1 MB (13.5 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.7 / 13.6 / 13.5 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T17:32:04.453Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 148 ms · ready 7796 ms · transfer 10.66 MB
- programs 52 → 52 · textures 104 (≈ 32.8 MB)
- ready: 99 draw calls, 1115755 tris, p95 50 ms, 3 long
- orbit: 99 draw calls, 1115755 tris, p95 33.4 ms, 9 long
- scope-step1: 53 draw calls, 708179 tris, p95 33.4 ms, 0 long
- scope-step2: 52 draw calls, 680186 tris, p95 16.7 ms, 0 long
- scope-step3: 58 draw calls, 698476 tris, p95 16.7 ms, 0 long
- scope-step4: 60 draw calls, 678661 tris, p95 16.7 ms, 0 long
- scope-step5: 60 draw calls, 696485 tris, p95 16.7 ms, 0 long
- scope-step6: 55 draw calls, 740556 tris, p95 33.5 ms, 0 long
- scope-step7: 59 draw calls, 729759 tris, p95 49.9 ms, 1 long
- scope-step8: 65 draw calls, 728683 tris, p95 16.7 ms, 0 long
- scope-step9: 37 draw calls, 544150 tris, p95 16.7 ms, 0 long
- scope-rig: 39 draw calls, 546082 tris, p95 16.8 ms, 0 long
- outside: 99 draw calls, 1115755 tris, p95 33.4 ms, 0 long
- olv: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- clamp: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- xray: 96 draw calls, 1002122 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 96 draw calls, 1002122 tris, p95 33.4 ms, 0 long
- m4-scope: 116 draw calls, 1397079 tris, p95 16.8 ms, 0 long
- m4-tools: 52 draw calls, 683956 tris, p95 66.7 ms, 2 long
- m4-cautery: 117 draw calls, 1391494 tris, p95 49.9 ms, 0 long
- m4-staple: 56 draw calls, 690652 tris, p95 33.4 ms, 0 long
- m4-outside-hands: 101 draw calls, 994282 tris, p95 49.9 ms, 0 long
- heap 15 → 16.3 MB
- long frames 15 (max 450 ms), fps 39.6, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 52 → 52 · 76 calls / 712088 tris peak (complication 67 / 690991) · p95 50 ms · 76 long (max 467 ms) · heap 14.9 → 17.1 MB (14.9 %)
- practice run 2: 48 s · programs 52 → 52 · 75 calls / 712087 tris peak (complication 66 / 690496) · p95 50 ms · 46 long (max 233 ms) · heap 15 → 17 MB (13.4 %)
- practice run 3: 49 s · programs 52 → 52 · 75 calls / 712088 tris peak (complication 66 / 690496) · p95 50 ms · 58 long (max 367 ms) · heap 15 → 17 MB (13.5 %)
- practice heap: run 1 → 3 end -0.6 % (gate, budget < 10 %); per run 14.9 / 13.4 / 13.5 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T17:35:30.044Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 116 ms · ready 5310 ms · transfer 10.66 MB
- programs 52 → 52 · textures 104 (≈ 32.8 MB)
- ready: 98 draw calls, 1115754 tris, p95 16.8 ms, 2 long
- orbit: 99 draw calls, 1115755 tris, p95 16.8 ms, 2 long
- scope-step1: 53 draw calls, 708179 tris, p95 33.4 ms, 0 long
- scope-step2: 52 draw calls, 680186 tris, p95 16.7 ms, 0 long
- scope-step3: 56 draw calls, 698383 tris, p95 16.7 ms, 0 long
- scope-step4: 58 draw calls, 678568 tris, p95 16.7 ms, 0 long
- scope-step5: 59 draw calls, 696484 tris, p95 16.7 ms, 0 long
- scope-step6: 55 draw calls, 740556 tris, p95 50 ms, 0 long
- scope-step7: 59 draw calls, 729759 tris, p95 33.4 ms, 0 long
- scope-step8: 64 draw calls, 728682 tris, p95 33.4 ms, 0 long
- scope-step9: 39 draw calls, 545991 tris, p95 16.7 ms, 0 long
- scope-rig: 40 draw calls, 546083 tris, p95 16.7 ms, 0 long
- outside: 99 draw calls, 1115755 tris, p95 16.7 ms, 0 long
- olv: 96 draw calls, 1002122 tris, p95 16.8 ms, 0 long
- clamp: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- xray: 96 draw calls, 1002122 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 96 draw calls, 1002122 tris, p95 16.8 ms, 0 long
- m4-scope: 114 draw calls, 1396986 tris, p95 16.8 ms, 0 long
- m4-tools: 109 draw calls, 1382558 tris, p95 50 ms, 1 long
- m4-cautery: 118 draw calls, 1391495 tris, p95 33.4 ms, 0 long
- m4-staple: 56 draw calls, 690652 tris, p95 33.3 ms, 0 long
- m4-outside-hands: 101 draw calls, 994282 tris, p95 50 ms, 0 long
- heap 14.9 → 16.2 MB
- long frames 5 (max 217 ms), fps 45.6, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 52 → 52 · 76 calls / 712087 tris peak (complication 66 / 690496) · p95 50 ms · 48 long (max 233 ms) · heap 14.8 → 17 MB (14.7 %)
- practice run 2: 49 s · programs 52 → 52 · 75 calls / 712087 tris peak (complication 65 / 690495) · p95 50 ms · 43 long (max 167 ms) · heap 15 → 17 MB (13.4 %)
- practice run 3: 49 s · programs 52 → 52 · 76 calls / 712087 tris peak (complication 66 / 690496) · p95 50 ms · 61 long (max 183 ms) · heap 15 → 17 MB (13.6 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.7 / 13.4 / 13.6 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T19:09:05.067Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 132 ms · ready 5509 ms · transfer 10.66 MB
- programs 52 → 52 · textures 104 (≈ 32.8 MB)
- ready: 97 draw calls, 1101527 tris, p95 16.8 ms, 0 long
- orbit: 98 draw calls, 1101528 tris, p95 33.3 ms, 2 long
- scope-step1: 54 draw calls, 807584 tris, p95 16.8 ms, 0 long
- scope-step2: 51 draw calls, 665959 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 683964 tris, p95 16.7 ms, 0 long
- scope-step4: 58 draw calls, 664342 tris, p95 16.7 ms, 0 long
- scope-step5: 57 draw calls, 682225 tris, p95 16.7 ms, 0 long
- scope-step6: 52 draw calls, 639865 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 716291 tris, p95 33.4 ms, 1 long
- scope-step8: 63 draw calls, 716163 tris, p95 33.3 ms, 0 long
- scope-step9: 38 draw calls, 531855 tris, p95 33.4 ms, 0 long
- scope-rig: 38 draw calls, 531855 tris, p95 16.7 ms, 0 long
- outside: 97 draw calls, 1101527 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1101527 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1101527 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1101527 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 97 draw calls, 1101527 tris, p95 50 ms, 0 long
- m4-scope: 112 draw calls, 1368532 tris, p95 33.3 ms, 0 long
- m4-tools: 58 draw calls, 686013 tris, p95 50.1 ms, 2 long
- m4-cautery: 58 draw calls, 686013 tris, p95 33.4 ms, 1 long
- m4-staple: 114 draw calls, 1362848 tris, p95 33.4 ms, 0 long
- m4-outside-hands: 100 draw calls, 980055 tris, p95 49.9 ms, 0 long
- heap 15 → 16.3 MB
- long frames 6 (max 150 ms), fps 43.4, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 50 s · programs 52 → 52 · 75 calls / 712088 tris peak (complication 66 / 690496) · p95 50.1 ms · 87 long (max 333 ms) · heap 14.9 → 17.1 MB (14.7 %)
- practice run 2: 49 s · programs 52 → 52 · 76 calls / 712087 tris peak (complication 65 / 690495) · p95 50 ms · 46 long (max 217 ms) · heap 15.1 → 17.1 MB (13.3 %)
- practice run 3: 50 s · programs 52 → 52 · 76 calls / 712087 tris peak (complication 65 / 690495) · p95 50.1 ms · 79 long (max 267 ms) · heap 15.1 → 17.1 MB (13.4 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.7 / 13.3 / 13.4 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T19:19:25.251Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 136 ms · ready 5367 ms · transfer 10.66 MB
- programs 52 → 52 · textures 104 (≈ 32.8 MB)
- ready: 97 draw calls, 1101527 tris, p95 16.7 ms, 0 long
- orbit: 98 draw calls, 1101528 tris, p95 16.8 ms, 3 long
- scope-step1: 54 draw calls, 807584 tris, p95 16.7 ms, 0 long
- scope-step2: 51 draw calls, 665959 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 683964 tris, p95 16.7 ms, 0 long
- scope-step4: 57 draw calls, 664341 tris, p95 16.8 ms, 0 long
- scope-step5: 59 draw calls, 682258 tris, p95 16.7 ms, 0 long
- scope-step6: 52 draw calls, 639865 tris, p95 16.8 ms, 0 long
- scope-step7: 64 draw calls, 716131 tris, p95 33.3 ms, 0 long
- scope-step8: 64 draw calls, 716164 tris, p95 33.3 ms, 0 long
- scope-step9: 38 draw calls, 531855 tris, p95 33.3 ms, 1 long
- scope-rig: 38 draw calls, 531855 tris, p95 16.7 ms, 0 long
- outside: 97 draw calls, 1101527 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1101527 tris, p95 16.8 ms, 0 long
- clamp: 97 draw calls, 1101527 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1101527 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 97 draw calls, 1101527 tris, p95 33.3 ms, 0 long
- m4-scope: 112 draw calls, 1368532 tris, p95 16.8 ms, 0 long
- m4-tools: 113 draw calls, 1368533 tris, p95 49.9 ms, 0 long
- m4-cautery: 117 draw calls, 1372436 tris, p95 16.8 ms, 1 long
- m4-staple: 55 draw calls, 676425 tris, p95 33.4 ms, 1 long
- m4-outside-hands: 100 draw calls, 980055 tris, p95 33.4 ms, 0 long
- heap 15 → 16.3 MB
- long frames 6 (max 100 ms), fps 45.6, frame p95 33.3 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 52 → 52 · 75 calls / 712088 tris peak (complication 66 / 690496) · p95 50 ms · 48 long (max 267 ms) · heap 14.9 → 17.1 MB (14.8 %)
- practice run 2: 49 s · programs 52 → 52 · 75 calls / 712087 tris peak (complication 66 / 690496) · p95 50 ms · 67 long (max 283 ms) · heap 15.1 → 17.1 MB (13.1 %)
- practice run 3: 49 s · programs 52 → 52 · 75 calls / 712088 tris peak (complication 65 / 690495) · p95 50 ms · 55 long (max 317 ms) · heap 15.1 → 17.1 MB (13.3 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.8 / 13.1 / 13.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T20:12:48.307Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 128 ms · ready 5286 ms · transfer 10.66 MB
- programs 54 → 54 · textures 104 (≈ 32.8 MB)
- ready: 97 draw calls, 1101527 tris, p95 16.7 ms, 1 long
- orbit: 98 draw calls, 1101528 tris, p95 16.8 ms, 2 long
- scope-step1: 55 draw calls, 807676 tris, p95 16.7 ms, 0 long
- scope-step2: 51 draw calls, 666050 tris, p95 16.7 ms, 0 long
- scope-step3: 57 draw calls, 698976 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 651116 tris, p95 33.4 ms, 0 long
- scope-step5: 55 draw calls, 669100 tris, p95 49.9 ms, 1 long
- scope-step6: 57 draw calls, 641781 tris, p95 16.8 ms, 0 long
- scope-step7: 63 draw calls, 716039 tris, p95 33.3 ms, 1 long
- scope-step8: 63 draw calls, 716072 tris, p95 16.7 ms, 0 long
- scope-step9: 37 draw calls, 531763 tris, p95 16.7 ms, 0 long
- scope-rig: 38 draw calls, 531855 tris, p95 16.7 ms, 0 long
- outside: 97 draw calls, 1101527 tris, p95 16.7 ms, 0 long
- olv: 98 draw calls, 1101528 tris, p95 16.7 ms, 0 long
- clamp: 98 draw calls, 1101528 tris, p95 16.7 ms, 0 long
- xray: 98 draw calls, 1101528 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 98 draw calls, 1101528 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1411211 tris, p95 16.7 ms, 0 long
- m4-tools: 56 draw calls, 698884 tris, p95 50 ms, 0 long
- m4-cautery: 105 draw calls, 1351403 tris, p95 49.9 ms, 1 long
- m4-staple: 110 draw calls, 1352907 tris, p95 33.4 ms, 1 long
- m4-outside-hands: 97 draw calls, 976775 tris, p95 66.6 ms, 3 long
- heap 15 → 16.5 MB
- long frames 10 (max 200 ms), fps 39.6, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 54 → 54 · 76 calls / 712088 tris peak (complication 65 / 690495) · p95 50 ms · 49 long (max 367 ms) · heap 15 → 17.2 MB (14.4 %)
- practice run 2: 49 s · programs 54 → 54 · 75 calls / 702240 tris peak (complication 66 / 690496) · p95 50 ms · 57 long (max 333 ms) · heap 15.1 → 17.1 MB (13.5 %)
- practice run 3: 50 s · programs 54 → 54 · 75 calls / 712087 tris peak (complication 66 / 690496) · p95 66.6 ms · 110 long (max 383 ms) · heap 15.1 → 17.2 MB (13.6 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.4 / 13.5 / 13.6 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T20:16:57.026Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 364 ms · ready 8610 ms · transfer 10.66 MB
- programs 54 → 54 · textures 104 (≈ 32.8 MB)
- ready: 97 draw calls, 1101527 tris, p95 33.3 ms, 1 long
- orbit: 98 draw calls, 1101528 tris, p95 33.4 ms, 5 long
- scope-step1: 55 draw calls, 807676 tris, p95 16.7 ms, 0 long
- scope-step2: 51 draw calls, 666050 tris, p95 16.7 ms, 0 long
- scope-step3: 56 draw calls, 698975 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 651116 tris, p95 33.4 ms, 0 long
- scope-step5: 55 draw calls, 669100 tris, p95 33.3 ms, 0 long
- scope-step6: 56 draw calls, 641780 tris, p95 50 ms, 0 long
- scope-step7: 63 draw calls, 716015 tris, p95 33.4 ms, 1 long
- scope-step8: 63 draw calls, 716048 tris, p95 16.7 ms, 0 long
- scope-step9: 37 draw calls, 531739 tris, p95 16.8 ms, 0 long
- scope-rig: 38 draw calls, 531831 tris, p95 16.8 ms, 0 long
- outside: 98 draw calls, 1101528 tris, p95 16.8 ms, 0 long
- olv: 97 draw calls, 1101527 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1101527 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1101527 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 97 draw calls, 1101527 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1411211 tris, p95 16.8 ms, 0 long
- m4-tools: 114 draw calls, 1411211 tris, p95 50.1 ms, 2 long
- m4-cautery: 52 draw calls, 669076 tris, p95 49.9 ms, 0 long
- m4-staple: 110 draw calls, 1352907 tris, p95 50 ms, 1 long
- m4-outside-hands: 97 draw calls, 976775 tris, p95 66.6 ms, 2 long
- heap 15 → 16.5 MB
- long frames 12 (max 467 ms), fps 35.5, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 52 s · programs 54 → 54 · 76 calls / 712087 tris peak (complication 65 / 690495) · p95 66.7 ms · 164 long (max 400 ms) · heap 15 → 17.2 MB (14.6 %)
- practice run 2: 50 s · programs 54 → 54 · 76 calls / 711803 tris peak (complication 65 / 690495) · p95 66.6 ms · 103 long (max 350 ms) · heap 15.1 → 17.1 MB (13.3 %)
- practice run 3: 51 s · programs 54 → 54 · 76 calls / 712087 tris peak (complication 65 / 690495) · p95 50.1 ms · 93 long (max 333 ms) · heap 15.1 → 17.5 MB (15.9 %)
- practice heap: run 1 → 3 end 1.7 % (gate, budget < 10 %); per run 14.6 / 13.3 / 15.9 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T20:52:35.409Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 120 ms · ready 5383 ms · transfer 10.67 MB
- programs 54 → 54 · textures 107 (≈ 32.8 MB)
- ready: 98 draw calls, 1101527 tris, p95 16.7 ms, 1 long
- orbit: 98 draw calls, 1101527 tris, p95 16.8 ms, 2 long
- scope-step1: 55 draw calls, 807584 tris, p95 33.3 ms, 1 long
- scope-step2: 51 draw calls, 665958 tris, p95 16.8 ms, 0 long
- scope-step3: 56 draw calls, 698883 tris, p95 16.8 ms, 0 long
- scope-step4: 56 draw calls, 651116 tris, p95 33.4 ms, 0 long
- scope-step5: 56 draw calls, 669100 tris, p95 50 ms, 0 long
- scope-step6: 57 draw calls, 641780 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 725498 tris, p95 33.4 ms, 1 long
- scope-step8: 64 draw calls, 725531 tris, p95 16.7 ms, 1 long
- scope-step9: 38 draw calls, 531740 tris, p95 16.7 ms, 0 long
- scope-rig: 39 draw calls, 531832 tris, p95 16.7 ms, 0 long
- outside: 99 draw calls, 1101528 tris, p95 16.7 ms, 0 long
- olv: 99 draw calls, 1101528 tris, p95 16.7 ms, 0 long
- clamp: 99 draw calls, 1101528 tris, p95 16.7 ms, 0 long
- xray: 98 draw calls, 1101527 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 98 draw calls, 1101527 tris, p95 33.3 ms, 1 long
- m4-scope: 115 draw calls, 1411179 tris, p95 16.7 ms, 0 long
- m4-tools: 116 draw calls, 1411211 tris, p95 50 ms, 1 long
- m4-cautery: 55 draw calls, 669764 tris, p95 33.4 ms, 1 long
- m4-staple: 112 draw calls, 1352907 tris, p95 33.4 ms, 0 long
- m4-outside-hands: 98 draw calls, 976775 tris, p95 50 ms, 0 long
- heap 15.1 → 16.6 MB
- long frames 9 (max 167 ms), fps 40.5, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 54 → 54 · 69 calls / 712088 tris peak (complication 66 / 690495) · p95 50 ms · 45 long (max 150 ms) · heap 15.1 → 17.3 MB (14.4 %)
- practice run 2: 48 s · programs 54 → 54 · 70 calls / 712087 tris peak (complication 66 / 690495) · p95 50 ms · 45 long (max 250 ms) · heap 15.2 → 17.3 MB (13.3 %)
- practice run 3: 48 s · programs 54 → 54 · 70 calls / 712088 tris peak (complication 66 / 690495) · p95 50 ms · 45 long (max 333 ms) · heap 15.2 → 17.2 MB (13.3 %)
- practice heap: run 1 → 3 end -0.6 % (gate, budget < 10 %); per run 14.4 / 13.3 / 13.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T21:21:26.706Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 104 ms · ready 5204 ms · transfer 10.67 MB
- programs 55 → 55 · textures 108 (≈ 32.8 MB)
- ready: 106 draw calls, 1496437 tris, p95 16.8 ms, 2 long
- orbit: 106 draw calls, 1496437 tris, p95 33.4 ms, 4 long
- scope-step1: 62 draw calls, 1189552 tris, p95 16.8 ms, 0 long
- scope-step2: 53 draw calls, 666051 tris, p95 16.7 ms, 0 long
- scope-step3: 57 draw calls, 698884 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 651116 tris, p95 33.2 ms, 0 long
- scope-step5: 56 draw calls, 669100 tris, p95 33.3 ms, 0 long
- scope-step6: 57 draw calls, 641780 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 725498 tris, p95 33.4 ms, 0 long
- scope-step8: 63 draw calls, 725530 tris, p95 16.8 ms, 0 long
- scope-step9: 37 draw calls, 531739 tris, p95 16.7 ms, 0 long
- scope-rig: 38 draw calls, 531831 tris, p95 16.7 ms, 0 long
- outside: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- olv: 99 draw calls, 1101528 tris, p95 16.8 ms, 0 long
- clamp: 99 draw calls, 1101528 tris, p95 33.3 ms, 0 long
- xray: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 99 draw calls, 1101528 tris, p95 33.4 ms, 0 long
- m4-scope: 116 draw calls, 1411211 tris, p95 16.7 ms, 0 long
- m4-tools: 116 draw calls, 1411211 tris, p95 50 ms, 1 long
- m4-cautery: 107 draw calls, 1351403 tris, p95 33.4 ms, 0 long
- m4-staple: 112 draw calls, 1352907 tris, p95 50 ms, 1 long
- m4-outside-hands: 98 draw calls, 976775 tris, p95 33.4 ms, 1 long
- heap 15.3 → 16.6 MB
- long frames 9 (max 183 ms), fps 40.9, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 55 → 55 · 70 calls / 712087 tris peak (complication 66 / 690495) · p95 50 ms · 39 long (max 150 ms) · heap 15.1 → 17.3 MB (14.6 %)
- practice run 2: 49 s · programs 55 → 55 · 70 calls / 712088 tris peak (complication 66 / 690495) · p95 50 ms · 44 long (max 267 ms) · heap 15.2 → 17.3 MB (13.6 %)
- practice run 3: 48 s · programs 55 → 55 · 69 calls / 712088 tris peak (complication 67 / 690496) · p95 50 ms · 57 long (max 233 ms) · heap 15.2 → 17.3 MB (13.3 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.6 / 13.6 / 13.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T21:29:04.075Z PASS (headless real GPU (ANGLE/Vulkan), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 120 ms · ready 5121 ms · transfer 10.67 MB
- programs 55 → 55 · textures 108 (≈ 32.8 MB)
- ready: 105 draw calls, 1496436 tris, p95 16.8 ms, 1 long
- orbit: 106 draw calls, 1496437 tris, p95 33.4 ms, 4 long
- scope-step1: 62 draw calls, 1189552 tris, p95 16.8 ms, 0 long
- scope-step2: 52 draw calls, 666050 tris, p95 33.3 ms, 0 long
- scope-step3: 57 draw calls, 698975 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 651116 tris, p95 33.3 ms, 0 long
- scope-step5: 56 draw calls, 669100 tris, p95 33.3 ms, 0 long
- scope-step6: 57 draw calls, 641780 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 725498 tris, p95 33.4 ms, 0 long
- scope-step8: 63 draw calls, 725530 tris, p95 16.8 ms, 0 long
- scope-step9: 37 draw calls, 531739 tris, p95 16.7 ms, 0 long
- scope-rig: 38 draw calls, 531831 tris, p95 16.8 ms, 0 long
- outside: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- olv: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- clamp: 105 draw calls, 1496436 tris, p95 33.3 ms, 0 long
- xray: 105 draw calls, 1496436 tris, p95 33.3 ms, 0 long
- opacity-cutaway: 105 draw calls, 1496436 tris, p95 33.3 ms, 0 long
- m4-scope: 57 draw calls, 698884 tris, p95 16.7 ms, 0 long
- m4-tools: 116 draw calls, 1411211 tris, p95 33.4 ms, 0 long
- m4-cautery: 107 draw calls, 1351403 tris, p95 33.4 ms, 0 long
- m4-staple: 55 draw calls, 669764 tris, p95 33.4 ms, 0 long
- m4-outside-hands: 98 draw calls, 976775 tris, p95 50.1 ms, 2 long
- heap 15.3 → 16.6 MB
- long frames 7 (max 150 ms), fps 40.7, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 71 calls / 712087 tris peak (complication 66 / 690495) · p95 50 ms · 58 long (max 367 ms) · heap 15.1 → 17.3 MB (14.9 %)
- practice run 2: 49 s · programs 55 → 55 · 70 calls / 712087 tris peak (complication 66 / 690495) · p95 50 ms · 44 long (max 150 ms) · heap 15.2 → 17.3 MB (13.5 %)
- practice run 3: 49 s · programs 55 → 55 · 70 calls / 712088 tris peak (complication 67 / 690496) · p95 50 ms · 47 long (max 167 ms) · heap 15.2 → 17.2 MB (13.4 %)
- practice heap: run 1 → 3 end -0.6 % (gate, budget < 10 %); per run 14.9 / 13.5 / 13.4 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T21:44:57.314Z PASS (headless real GPU (ANGLE/Vulkan), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 108 ms · ready 5128 ms · transfer 10.67 MB
- programs 55 → 55 · textures 108 (≈ 32.8 MB)
- ready: 106 draw calls, 1496437 tris, p95 16.8 ms, 3 long
- orbit: 106 draw calls, 1496437 tris, p95 33.4 ms, 3 long
- scope-step1: 62 draw calls, 1189552 tris, p95 16.7 ms, 0 long
- scope-step2: 52 draw calls, 666050 tris, p95 16.7 ms, 0 long
- scope-step3: 57 draw calls, 698975 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 651116 tris, p95 33.3 ms, 0 long
- scope-step5: 57 draw calls, 669101 tris, p95 33.4 ms, 0 long
- scope-step6: 57 draw calls, 641780 tris, p95 33.3 ms, 0 long
- scope-step7: 64 draw calls, 725498 tris, p95 33.4 ms, 0 long
- scope-step8: 63 draw calls, 725530 tris, p95 16.7 ms, 0 long
- scope-step9: 37 draw calls, 531739 tris, p95 33.4 ms, 0 long
- scope-rig: 38 draw calls, 531831 tris, p95 16.7 ms, 0 long
- outside: 106 draw calls, 1496437 tris, p95 16.7 ms, 0 long
- olv: 105 draw calls, 1496436 tris, p95 33.3 ms, 0 long
- clamp: 99 draw calls, 1101528 tris, p95 33.3 ms, 0 long
- xray: 105 draw calls, 1496436 tris, p95 50 ms, 1 long
- opacity-cutaway: 106 draw calls, 1496437 tris, p95 33.3 ms, 0 long
- m4-scope: 116 draw calls, 1411211 tris, p95 16.7 ms, 0 long
- m4-tools: 116 draw calls, 1411211 tris, p95 49.9 ms, 0 long
- m4-cautery: 53 draw calls, 669076 tris, p95 33.4 ms, 0 long
- m4-staple: 112 draw calls, 1352907 tris, p95 49.9 ms, 1 long
- m4-outside-hands: 98 draw calls, 976775 tris, p95 33.4 ms, 0 long
- heap 15.3 → 16.6 MB
- long frames 8 (max 150 ms), fps 42.4, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 70 calls / 712087 tris peak (complication 67 / 690496) · p95 50 ms · 53 long (max 350 ms) · heap 15.1 → 17.3 MB (14.4 %)
- practice run 2: 48 s · programs 55 → 55 · 70 calls / 712088 tris peak (complication 67 / 690496) · p95 50 ms · 55 long (max 167 ms) · heap 15.2 → 17.3 MB (13.5 %)
- practice run 3: 49 s · programs 55 → 55 · 70 calls / 712087 tris peak (complication 66 / 690495) · p95 50 ms · 52 long (max 267 ms) · heap 15.2 → 17.3 MB (13.6 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.4 / 13.5 / 13.6 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T23:12:28.650Z PASS (headless real GPU (ANGLE/Vulkan), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 112 ms · ready 5199 ms · transfer 10.67 MB
- programs 55 → 55 · textures 108 (≈ 32.8 MB)
- ready: 105 draw calls, 1496436 tris, p95 16.8 ms, 1 long
- orbit: 106 draw calls, 1496437 tris, p95 33.4 ms, 4 long
- scope-step1: 56 draw calls, 794644 tris, p95 33.3 ms, 1 long
- scope-step2: 52 draw calls, 666050 tris, p95 16.7 ms, 0 long
- scope-step3: 57 draw calls, 698975 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 651116 tris, p95 66.6 ms, 2 long
- scope-step5: 56 draw calls, 669100 tris, p95 16.8 ms, 0 long
- scope-step6: 56 draw calls, 641688 tris, p95 16.8 ms, 0 long
- scope-step7: 63 draw calls, 725406 tris, p95 33.3 ms, 0 long
- scope-step8: 62 draw calls, 725438 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 531647 tris, p95 16.7 ms, 0 long
- scope-rig: 38 draw calls, 531831 tris, p95 16.7 ms, 0 long
- outside: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- olv: 105 draw calls, 1496436 tris, p95 33.3 ms, 0 long
- clamp: 99 draw calls, 1101528 tris, p95 33.3 ms, 0 long
- xray: 99 draw calls, 1101528 tris, p95 33.4 ms, 0 long
- opacity-cutaway: 99 draw calls, 1101528 tris, p95 50 ms, 1 long
- m4-scope: 116 draw calls, 1411211 tris, p95 16.7 ms, 0 long
- m4-tools: 116 draw calls, 1411211 tris, p95 33.4 ms, 0 long
- m4-cautery: 53 draw calls, 669076 tris, p95 50 ms, 1 long
- m4-staple: 112 draw calls, 1352907 tris, p95 50 ms, 1 long
- m4-outside-hands: 98 draw calls, 976775 tris, p95 33.4 ms, 1 long
- heap 15.3 → 16.8 MB
- long frames 12 (max 367 ms), fps 31.4, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 70 calls / 712087 tris peak (complication 67 / 690496) · p95 50 ms · 53 long (max 417 ms) · heap 15.1 → 17.3 MB (14.9 %)
- practice run 2: 49 s · programs 55 → 55 · 69 calls / 712088 tris peak (complication 66 / 690495) · p95 50 ms · 56 long (max 383 ms) · heap 15.2 → 17.6 MB (15.4 %)
- practice run 3: 49 s · programs 55 → 55 · 70 calls / 712088 tris peak (complication 66 / 690495) · p95 50 ms · 46 long (max 250 ms) · heap 15.2 → 17.3 MB (13.5 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.9 / 15.4 / 13.5 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T23:31:28.504Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 124 ms · ready 5363 ms · transfer 10.67 MB
- programs 55 → 55 · textures 108 (≈ 32.8 MB)
- ready: 105 draw calls, 1496436 tris, p95 16.7 ms, 1 long
- orbit: 106 draw calls, 1496437 tris, p95 33.4 ms, 2 long
- scope-step1: 61 draw calls, 1188176 tris, p95 33.2 ms, 0 long
- scope-step2: 51 draw calls, 664674 tris, p95 16.7 ms, 0 long
- scope-step3: 56 draw calls, 697508 tris, p95 16.8 ms, 0 long
- scope-step4: 55 draw calls, 649740 tris, p95 33.3 ms, 0 long
- scope-step5: 55 draw calls, 667724 tris, p95 33.5 ms, 0 long
- scope-step6: 55 draw calls, 640312 tris, p95 16.8 ms, 0 long
- scope-step7: 62 draw calls, 724030 tris, p95 33.3 ms, 0 long
- scope-step8: 61 draw calls, 724062 tris, p95 16.7 ms, 0 long
- scope-step9: 37 draw calls, 530364 tris, p95 16.8 ms, 0 long
- scope-rig: 39 draw calls, 543489 tris, p95 16.7 ms, 0 long
- outside: 106 draw calls, 1496437 tris, p95 16.7 ms, 0 long
- olv: 106 draw calls, 1496437 tris, p95 16.7 ms, 0 long
- clamp: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- xray: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 105 draw calls, 1496436 tris, p95 33.4 ms, 0 long
- m4-scope: 115 draw calls, 1408460 tris, p95 16.7 ms, 0 long
- m4-tools: 114 draw calls, 1408459 tris, p95 50 ms, 1 long
- m4-cautery: 105 draw calls, 1348651 tris, p95 33.4 ms, 1 long
- m4-staple: 110 draw calls, 1350155 tris, p95 33.4 ms, 1 long
- m4-outside-hands: 98 draw calls, 976775 tris, p95 50 ms, 0 long
- heap 15.3 → 16.8 MB
- long frames 6 (max 183 ms), fps 40.9, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 69 calls / 710711 tris peak (complication 65 / 689119) · p95 50 ms · 44 long (max 300 ms) · heap 15.1 → 17.3 MB (14.7 %)
- practice run 2: 48 s · programs 55 → 55 · 70 calls / 710712 tris peak (complication 66 / 689120) · p95 50 ms · 51 long (max 217 ms) · heap 15.2 → 17.3 MB (13.5 %)
- practice run 3: 48 s · programs 55 → 55 · 69 calls / 710711 tris peak (complication 66 / 689120) · p95 50 ms · 49 long (max 217 ms) · heap 15.2 → 17.3 MB (13.6 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.7 / 13.5 / 13.6 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-06T23:42:04.156Z PASS (headless real GPU (ANGLE/Vulkan), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 156 ms · ready 5638 ms · transfer 10.67 MB
- programs 55 → 55 · textures 108 (≈ 32.8 MB)
- ready: 105 draw calls, 1496436 tris, p95 16.7 ms, 1 long
- orbit: 106 draw calls, 1496437 tris, p95 33.4 ms, 5 long
- scope-step1: 55 draw calls, 793268 tris, p95 16.7 ms, 0 long
- scope-step2: 52 draw calls, 664675 tris, p95 16.8 ms, 0 long
- scope-step3: 56 draw calls, 697508 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 649740 tris, p95 33.4 ms, 0 long
- scope-step5: 55 draw calls, 667724 tris, p95 16.7 ms, 0 long
- scope-step6: 55 draw calls, 640312 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 724030 tris, p95 33.4 ms, 0 long
- scope-step8: 60 draw calls, 722926 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 529227 tris, p95 16.7 ms, 0 long
- scope-rig: 37 draw calls, 529320 tris, p95 16.7 ms, 0 long
- outside: 106 draw calls, 1496437 tris, p95 16.7 ms, 0 long
- olv: 105 draw calls, 1496436 tris, p95 33.4 ms, 0 long
- clamp: 105 draw calls, 1496436 tris, p95 33.3 ms, 0 long
- xray: 99 draw calls, 1101528 tris, p95 33.3 ms, 0 long
- opacity-cutaway: 105 draw calls, 1496436 tris, p95 50 ms, 1 long
- m4-scope: 114 draw calls, 1408459 tris, p95 16.7 ms, 0 long
- m4-tools: 114 draw calls, 1408459 tris, p95 33.4 ms, 0 long
- m4-cautery: 105 draw calls, 1348651 tris, p95 49.9 ms, 0 long
- m4-staple: 110 draw calls, 1350155 tris, p95 50 ms, 1 long
- m4-outside-hands: 99 draw calls, 976776 tris, p95 50.1 ms, 2 long
- heap 15.3 → 16.8 MB
- long frames 10 (max 200 ms), fps 42.1, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 69 calls / 710427 tris peak (complication 66 / 689120) · p95 50 ms · 42 long (max 167 ms) · heap 15.1 → 17.3 MB (14.5 %)
- practice run 2: 49 s · programs 55 → 55 · 69 calls / 700864 tris peak (complication 66 / 689120) · p95 50 ms · 55 long (max 450 ms) · heap 15.2 → 17.3 MB (13.5 %)
- practice run 3: 49 s · programs 55 → 55 · 69 calls / 710712 tris peak (complication 65 / 689119) · p95 50 ms · 41 long (max 317 ms) · heap 15.2 → 17.2 MB (13.3 %)
- practice heap: run 1 → 3 end -0.6 % (gate, budget < 10 %); per run 14.5 / 13.5 / 13.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-07T01:55:31.724Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 116 ms · ready 5081 ms · transfer 10.67 MB
- programs 55 → 55 · textures 108 (≈ 32.8 MB)
- ready: 104 draw calls, 1476442 tris, p95 16.8 ms, 2 long
- orbit: 104 draw calls, 1476442 tris, p95 33.4 ms, 4 long
- scope-step1: 61 draw calls, 1188176 tris, p95 33.3 ms, 0 long
- scope-step2: 51 draw calls, 664674 tris, p95 33.4 ms, 0 long
- scope-step3: 55 draw calls, 677605 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 629746 tris, p95 33.4 ms, 0 long
- scope-step5: 55 draw calls, 647731 tris, p95 33.4 ms, 0 long
- scope-step6: 56 draw calls, 620411 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 704128 tris, p95 49.9 ms, 1 long
- scope-step8: 61 draw calls, 703025 tris, p95 16.8 ms, 0 long
- scope-step9: 34 draw calls, 509233 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 522358 tris, p95 16.7 ms, 0 long
- outside: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- olv: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- clamp: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- xray: 105 draw calls, 1496436 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 105 draw calls, 1496436 tris, p95 33.4 ms, 0 long
- m4-scope: 114 draw calls, 1408459 tris, p95 16.7 ms, 0 long
- m4-tools: 114 draw calls, 1408459 tris, p95 33.3 ms, 0 long
- m4-cautery: 105 draw calls, 1348651 tris, p95 33.4 ms, 0 long
- m4-staple: 110 draw calls, 1350155 tris, p95 33.3 ms, 1 long
- m4-outside-hands: 98 draw calls, 976775 tris, p95 50 ms, 0 long
- heap 15.3 → 16.8 MB
- long frames 8 (max 217 ms), fps 38.7, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 70 calls / 712088 tris peak (complication 67 / 690496) · p95 50 ms · 51 long (max 333 ms) · heap 15.1 → 17.3 MB (14.5 %)
- practice run 2: 49 s · programs 55 → 55 · 70 calls / 712087 tris peak (complication 67 / 690496) · p95 50 ms · 51 long (max 383 ms) · heap 15.3 → 17.3 MB (13.4 %)
- practice run 3: 49 s · programs 55 → 55 · 69 calls / 712088 tris peak (complication 66 / 690495) · p95 50 ms · 51 long (max 250 ms) · heap 15.3 → 17.4 MB (14 %)
- practice heap: run 1 → 3 end 0.6 % (gate, budget < 10 %); per run 14.5 / 13.4 / 14 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-07T02:30:37.017Z PASS (headless real GPU (ANGLE/Vulkan), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 132 ms · ready 5357 ms · transfer 10.67 MB
- programs 55 → 55 · textures 108 (≈ 32.8 MB)
- ready: 105 draw calls, 1476443 tris, p95 33.4 ms, 2 long
- orbit: 105 draw calls, 1476443 tris, p95 49.9 ms, 2 long
- scope-step1: 61 draw calls, 1188176 tris, p95 50 ms, 1 long
- scope-step2: 52 draw calls, 664675 tris, p95 16.8 ms, 0 long
- scope-step3: 55 draw calls, 677514 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 629746 tris, p95 33.4 ms, 0 long
- scope-step5: 54 draw calls, 647730 tris, p95 16.8 ms, 0 long
- scope-step6: 56 draw calls, 620411 tris, p95 33.3 ms, 1 long
- scope-step7: 62 draw calls, 704128 tris, p95 49.9 ms, 0 long
- scope-step8: 61 draw calls, 703025 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 509234 tris, p95 16.7 ms, 0 long
- scope-rig: 37 draw calls, 522359 tris, p95 16.7 ms, 0 long
- outside: 106 draw calls, 1496437 tris, p95 16.7 ms, 0 long
- olv: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- clamp: 105 draw calls, 1496436 tris, p95 33.2 ms, 0 long
- xray: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 105 draw calls, 1496436 tris, p95 33.4 ms, 1 long
- m4-scope: 115 draw calls, 1408460 tris, p95 16.7 ms, 0 long
- m4-tools: 115 draw calls, 1408460 tris, p95 50 ms, 0 long
- m4-cautery: 105 draw calls, 1348651 tris, p95 33.4 ms, 0 long
- m4-staple: 55 draw calls, 668389 tris, p95 50.1 ms, 2 long
- m4-outside-hands: 98 draw calls, 976775 tris, p95 49.9 ms, 0 long
- heap 15.3 → 16.8 MB
- long frames 9 (max 283 ms), fps 33.8, frame p95 49.9 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 70 calls / 712087 tris peak (complication 66 / 690495) · p95 50 ms · 70 long (max 383 ms) · heap 15.1 → 17.3 MB (14.5 %)
- practice run 2: 49 s · programs 55 → 55 · 69 calls / 712087 tris peak (complication 67 / 690496) · p95 50.1 ms · 86 long (max 417 ms) · heap 15.3 → 17.3 MB (13.3 %)
- practice run 3: 50 s · programs 55 → 55 · 70 calls / 712088 tris peak (complication 67 / 690496) · p95 50 ms · 69 long (max 283 ms) · heap 15.3 → 17.3 MB (13.6 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.5 / 13.3 / 13.6 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-07T03:45:34.505Z PASS (headless real GPU (ANGLE/Vulkan), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 136 ms · ready 7121 ms · transfer 10.67 MB
- programs 55 → 55 · textures 108 (≈ 32.8 MB)
- ready: 104 draw calls, 1476442 tris, p95 16.8 ms, 2 long
- orbit: 105 draw calls, 1476443 tris, p95 50 ms, 4 long
- scope-step1: 61 draw calls, 1200073 tris, p95 16.7 ms, 0 long
- scope-step2: 50 draw calls, 663538 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 676378 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 629746 tris, p95 33.3 ms, 1 long
- scope-step5: 54 draw calls, 650754 tris, p95 33.4 ms, 0 long
- scope-step6: 56 draw calls, 623526 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 707152 tris, p95 33.4 ms, 0 long
- scope-step8: 61 draw calls, 706049 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 512257 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 525382 tris, p95 16.7 ms, 0 long
- outside: 99 draw calls, 1101528 tris, p95 16.7 ms, 0 long
- olv: 99 draw calls, 1101528 tris, p95 33.3 ms, 0 long
- clamp: 105 draw calls, 1496436 tris, p95 33.4 ms, 1 long
- xray: 99 draw calls, 1101528 tris, p95 16.8 ms, 1 long
- opacity-cutaway: 105 draw calls, 1496436 tris, p95 50 ms, 1 long
- m4-scope: 114 draw calls, 1419221 tris, p95 16.7 ms, 0 long
- m4-tools: 112 draw calls, 1406247 tris, p95 50.1 ms, 2 long
- m4-cautery: 103 draw calls, 1346379 tris, p95 66.7 ms, 3 long
- m4-staple: 110 draw calls, 1347883 tris, p95 49.9 ms, 1 long
- m4-outside-hands: 99 draw calls, 976775 tris, p95 50 ms, 1 long
- heap 15.3 → 16.8 MB
- long frames 17 (max 350 ms), fps 32.3, frame p95 50 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 71 calls / 712088 tris peak (complication 66 / 690495) · p95 50 ms · 67 long (max 283 ms) · heap 15.1 → 17.4 MB (15.1 %)
- practice run 2: 49 s · programs 55 → 55 · 71 calls / 712088 tris peak (complication 66 / 690495) · p95 50 ms · 50 long (max 350 ms) · heap 15.3 → 17.3 MB (13.5 %)
- practice run 3: 49 s · programs 55 → 55 · 71 calls / 712087 tris peak (complication 67 / 690496) · p95 50 ms · 52 long (max 183 ms) · heap 15.3 → 17.3 MB (13.5 %)
- practice heap: run 1 → 3 end -0.6 % (gate, budget < 10 %); per run 15.1 / 13.5 / 13.5 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-07T04:04:04.695Z PASS (headless real GPU (ANGLE/Vulkan), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 156 ms · ready 5389 ms · transfer 10.67 MB
- programs 55 → 55 · textures 108 (≈ 32.8 MB)
- ready: 105 draw calls, 1476443 tris, p95 33.3 ms, 1 long
- orbit: 104 draw calls, 1476442 tris, p95 49.9 ms, 6 long
- scope-step1: 61 draw calls, 1200073 tris, p95 16.7 ms, 0 long
- scope-step2: 50 draw calls, 663538 tris, p95 33.5 ms, 0 long
- scope-step3: 53 draw calls, 676377 tris, p95 16.8 ms, 0 long
- scope-step4: 54 draw calls, 629746 tris, p95 33.4 ms, 0 long
- scope-step5: 54 draw calls, 650754 tris, p95 33.4 ms, 0 long
- scope-step6: 56 draw calls, 623435 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 707152 tris, p95 33.3 ms, 0 long
- scope-step8: 60 draw calls, 706048 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 512257 tris, p95 16.8 ms, 0 long
- scope-rig: 36 draw calls, 525382 tris, p95 16.7 ms, 0 long
- outside: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- olv: 99 draw calls, 1101528 tris, p95 16.7 ms, 0 long
- clamp: 100 draw calls, 1101529 tris, p95 16.7 ms, 0 long
- xray: 105 draw calls, 1496436 tris, p95 33.4 ms, 0 long
- opacity-cutaway: 105 draw calls, 1496436 tris, p95 33.4 ms, 0 long
- m4-scope: 56 draw calls, 709405 tris, p95 16.7 ms, 0 long
- m4-tools: 56 draw calls, 696464 tris, p95 33.3 ms, 1 long
- m4-cautery: 51 draw calls, 666564 tris, p95 33.3 ms, 0 long
- m4-staple: 110 draw calls, 1347883 tris, p95 50.1 ms, 2 long
- m4-outside-hands: 99 draw calls, 976775 tris, p95 33.4 ms, 0 long
- heap 15.3 → 16.9 MB
- long frames 10 (max 133 ms), fps 39.6, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 71 calls / 712087 tris peak (complication 66 / 690495) · p95 50 ms · 44 long (max 350 ms) · heap 15.1 → 17.4 MB (14.9 %)
- practice run 2: 49 s · programs 55 → 55 · 71 calls / 712088 tris peak (complication 67 / 690496) · p95 50 ms · 53 long (max 383 ms) · heap 15.3 → 17.3 MB (13.5 %)
- practice run 3: 49 s · programs 55 → 55 · 70 calls / 712087 tris peak (complication 66 / 690495) · p95 50 ms · 46 long (max 383 ms) · heap 15.3 → 17.3 MB (13.5 %)
- practice heap: run 1 → 3 end -0.6 % (gate, budget < 10 %); per run 14.9 / 13.5 / 13.5 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-07T05:46:50.098Z PASS (headless real GPU (ANGLE/Vulkan), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 120 ms · ready 5115 ms · transfer 10.67 MB
- programs 55 → 55 · textures 108 (≈ 32.8 MB)
- ready: 104 draw calls, 1476442 tris, p95 16.7 ms, 1 long
- orbit: 105 draw calls, 1476443 tris, p95 49.9 ms, 1 long
- scope-step1: 61 draw calls, 1200073 tris, p95 33.4 ms, 0 long
- scope-step2: 50 draw calls, 663538 tris, p95 33.4 ms, 0 long
- scope-step3: 54 draw calls, 676378 tris, p95 16.8 ms, 0 long
- scope-step4: 54 draw calls, 629746 tris, p95 33.4 ms, 1 long
- scope-step5: 54 draw calls, 650754 tris, p95 16.7 ms, 0 long
- scope-step6: 55 draw calls, 623434 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 707152 tris, p95 33.4 ms, 0 long
- scope-step8: 60 draw calls, 706048 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 512257 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 525382 tris, p95 16.7 ms, 0 long
- outside: 100 draw calls, 1101529 tris, p95 16.7 ms, 0 long
- olv: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- clamp: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- xray: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 105 draw calls, 1496436 tris, p95 33.4 ms, 0 long
- m4-scope: 114 draw calls, 1419221 tris, p95 16.7 ms, 0 long
- m4-tools: 112 draw calls, 1406247 tris, p95 33.3 ms, 0 long
- m4-cautery: 103 draw calls, 1346379 tris, p95 33.4 ms, 0 long
- m4-staple: 54 draw calls, 667252 tris, p95 50 ms, 1 long
- m4-outside-hands: 99 draw calls, 976775 tris, p95 33.4 ms, 0 long
- heap 15.4 → 16.9 MB
- long frames 4 (max 183 ms), fps 40.2, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 71 calls / 711803 tris peak (complication 67 / 690496) · p95 50 ms · 36 long (max 250 ms) · heap 15.1 → 17.3 MB (14.8 %)
- practice run 2: 48 s · programs 55 → 55 · 71 calls / 712088 tris peak (complication 66 / 690495) · p95 49.9 ms · 38 long (max 133 ms) · heap 15.2 → 17.3 MB (13.7 %)
- practice run 3: 48 s · programs 55 → 55 · 71 calls / 712087 tris peak (complication 67 / 690496) · p95 50 ms · 39 long (max 233 ms) · heap 15.3 → 17.3 MB (13.6 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.8 / 13.7 / 13.6 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-07T06:49:20.263Z PASS (headless real GPU (ANGLE/Vulkan), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 132 ms · ready 5395 ms · transfer 10.67 MB
- programs 55 → 55 · textures 108 (≈ 32.8 MB)
- ready: 104 draw calls, 1476442 tris, p95 16.7 ms, 1 long
- orbit: 105 draw calls, 1476443 tris, p95 33.4 ms, 2 long
- scope-step1: 55 draw calls, 805165 tris, p95 16.7 ms, 0 long
- scope-step2: 50 draw calls, 663538 tris, p95 16.8 ms, 0 long
- scope-step3: 53 draw calls, 676377 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 629746 tris, p95 33.4 ms, 1 long
- scope-step5: 54 draw calls, 649826 tris, p95 16.8 ms, 0 long
- scope-step6: 55 draw calls, 622506 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 707152 tris, p95 33.4 ms, 1 long
- scope-step8: 61 draw calls, 705121 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 512257 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 525382 tris, p95 16.7 ms, 0 long
- outside: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- olv: 99 draw calls, 1101528 tris, p95 16.7 ms, 0 long
- clamp: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- xray: 105 draw calls, 1496436 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 105 draw calls, 1496436 tris, p95 33.3 ms, 0 long
- m4-scope: 57 draw calls, 709406 tris, p95 16.8 ms, 0 long
- m4-tools: 56 draw calls, 696464 tris, p95 50 ms, 1 long
- m4-cautery: 103 draw calls, 1346379 tris, p95 33.4 ms, 0 long
- m4-staple: 110 draw calls, 1347883 tris, p95 33.3 ms, 1 long
- m4-outside-hands: 99 draw calls, 976775 tris, p95 50 ms, 1 long
- heap 15.4 → 16.9 MB
- long frames 8 (max 300 ms), fps 37.5, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 71 calls / 712087 tris peak (complication 66 / 690495) · p95 50 ms · 49 long (max 200 ms) · heap 15.1 → 17.4 MB (14.9 %)
- practice run 2: 48 s · programs 55 → 55 · 71 calls / 712087 tris peak (complication 66 / 690495) · p95 50 ms · 42 long (max 150 ms) · heap 15.2 → 17.4 MB (13.8 %)
- practice run 3: 49 s · programs 55 → 55 · 71 calls / 712088 tris peak (complication 67 / 690496) · p95 50 ms · 50 long (max 267 ms) · heap 15.3 → 17.3 MB (13.7 %)
- practice heap: run 1 → 3 end -0.6 % (gate, budget < 10 %); per run 14.9 / 13.8 / 13.7 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-07T07:08:41.705Z PASS (headless real GPU (ANGLE/Vulkan), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 120 ms · ready 5348 ms · transfer 10.67 MB
- programs 55 → 55 · textures 108 (≈ 32.8 MB)
- ready: 104 draw calls, 1476442 tris, p95 16.8 ms, 2 long
- orbit: 104 draw calls, 1476442 tris, p95 33.4 ms, 2 long
- scope-step1: 61 draw calls, 1200073 tris, p95 16.7 ms, 0 long
- scope-step2: 50 draw calls, 663538 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 676378 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 629746 tris, p95 33.3 ms, 0 long
- scope-step5: 54 draw calls, 649826 tris, p95 33.4 ms, 0 long
- scope-step6: 56 draw calls, 622507 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 707152 tris, p95 33.3 ms, 0 long
- scope-step8: 61 draw calls, 705121 tris, p95 16.8 ms, 0 long
- scope-step9: 35 draw calls, 512258 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 525382 tris, p95 16.8 ms, 0 long
- outside: 99 draw calls, 1101528 tris, p95 16.7 ms, 0 long
- olv: 105 draw calls, 1496436 tris, p95 16.8 ms, 0 long
- clamp: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- xray: 105 draw calls, 1496436 tris, p95 33.2 ms, 0 long
- opacity-cutaway: 105 draw calls, 1496436 tris, p95 33.4 ms, 0 long
- m4-scope: 114 draw calls, 1419221 tris, p95 33.3 ms, 0 long
- m4-tools: 113 draw calls, 1406279 tris, p95 33.4 ms, 0 long
- m4-cautery: 103 draw calls, 1346379 tris, p95 33.4 ms, 1 long
- m4-staple: 110 draw calls, 1347883 tris, p95 33.4 ms, 0 long
- m4-outside-hands: 99 draw calls, 976775 tris, p95 66.6 ms, 2 long
- heap 15.4 → 16.9 MB
- long frames 7 (max 167 ms), fps 34, frame p95 33.4 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 70 calls / 712087 tris peak (complication 67 / 690496) · p95 50 ms · 55 long (max 317 ms) · heap 15.1 → 17.4 MB (14.7 %)
- practice run 2: 49 s · programs 55 → 55 · 70 calls / 712088 tris peak (complication 67 / 690496) · p95 50 ms · 57 long (max 267 ms) · heap 15.3 → 17.4 MB (13.9 %)
- practice run 3: 48 s · programs 55 → 55 · 70 calls / 712087 tris peak (complication 66 / 690495) · p95 50 ms · 53 long (max 300 ms) · heap 15.2 → 17.3 MB (13.8 %)
- practice heap: run 1 → 3 end -0.6 % (gate, budget < 10 %); per run 14.7 / 13.9 / 13.8 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-07T07:12:17.598Z PASS (headless real GPU (ANGLE/Vulkan), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 112 ms · ready 5573 ms · transfer 10.67 MB
- programs 55 → 55 · textures 108 (≈ 32.8 MB)
- ready: 105 draw calls, 1476443 tris, p95 49.9 ms, 2 long
- orbit: 104 draw calls, 1476442 tris, p95 33.4 ms, 3 long
- scope-step1: 61 draw calls, 1200073 tris, p95 33.4 ms, 0 long
- scope-step2: 50 draw calls, 663538 tris, p95 16.8 ms, 0 long
- scope-step3: 53 draw calls, 676377 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 629746 tris, p95 33.4 ms, 0 long
- scope-step5: 54 draw calls, 649826 tris, p95 50 ms, 1 long
- scope-step6: 56 draw calls, 622507 tris, p95 49.9 ms, 1 long
- scope-step7: 62 draw calls, 707152 tris, p95 50 ms, 1 long
- scope-step8: 60 draw calls, 705120 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 512258 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 512350 tris, p95 16.7 ms, 0 long
- outside: 99 draw calls, 1101528 tris, p95 16.7 ms, 0 long
- olv: 105 draw calls, 1496436 tris, p95 33.3 ms, 1 long
- clamp: 105 draw calls, 1496436 tris, p95 16.7 ms, 0 long
- xray: 105 draw calls, 1496436 tris, p95 49.9 ms, 0 long
- opacity-cutaway: 105 draw calls, 1496436 tris, p95 50 ms, 0 long
- m4-scope: 113 draw calls, 1419220 tris, p95 33.3 ms, 0 long
- m4-tools: 113 draw calls, 1406279 tris, p95 33.4 ms, 0 long
- m4-cautery: 103 draw calls, 1346379 tris, p95 33.4 ms, 0 long
- m4-staple: 110 draw calls, 1347883 tris, p95 33.4 ms, 1 long
- m4-outside-hands: 99 draw calls, 976775 tris, p95 50 ms, 1 long
- heap 15.3 → 16.8 MB
- long frames 11 (max 200 ms), fps 39.6, frame p95 50 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 72 calls / 712087 tris peak (complication 67 / 690496) · p95 50 ms · 52 long (max 367 ms) · heap 15.1 → 17.3 MB (14.6 %)
- practice run 2: 49 s · programs 55 → 55 · 70 calls / 712087 tris peak (complication 67 / 690496) · p95 50 ms · 40 long (max 467 ms) · heap 15.3 → 17.4 MB (13.5 %)
- practice run 3: 49 s · programs 55 → 55 · 71 calls / 712087 tris peak (complication 66 / 690495) · p95 50 ms · 56 long (max 350 ms) · heap 15.3 → 17.4 MB (13.7 %)
- practice heap: run 1 → 3 end 0.6 % (gate, budget < 10 %); per run 14.6 / 13.5 / 13.7 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T18:26:03.171Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 108 ms · ready 3345 ms · transfer 10.68 MB
- programs 55 → 55 · textures 114 (≈ 34.2 MB)
- ready: 104 draw calls, 1476442 tris, p95 16.7 ms, 1 long
- orbit: 104 draw calls, 1476442 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1200073 tris, p95 16.7 ms, 0 long
- scope-step2: 50 draw calls, 663538 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 676377 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 629747 tris, p95 16.7 ms, 0 long
- scope-step5: 55 draw calls, 649827 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 622507 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 707153 tris, p95 16.8 ms, 0 long
- scope-step8: 61 draw calls, 705121 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 512258 tris, p95 16.7 ms, 0 long
- scope-rig: 37 draw calls, 525383 tris, p95 16.7 ms, 0 long
- outside: 106 draw calls, 1496437 tris, p95 16.7 ms, 0 long
- olv: 106 draw calls, 1496437 tris, p95 16.7 ms, 0 long
- clamp: 100 draw calls, 1101529 tris, p95 16.7 ms, 0 long
- xray: 106 draw calls, 1496437 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 106 draw calls, 1496437 tris, p95 16.7 ms, 0 long
- m4-scope: 57 draw calls, 709406 tris, p95 16.7 ms, 0 long
- m4-tools: 115 draw calls, 1406312 tris, p95 16.7 ms, 0 long
- m4-cautery: 104 draw calls, 1346380 tris, p95 16.7 ms, 0 long
- m4-staple: 112 draw calls, 1347916 tris, p95 33.3 ms, 0 long
- m4-outside-hands: 101 draw calls, 976808 tris, p95 16.7 ms, 0 long
- heap 15.8 → 17.3 MB
- long frames 1 (max 67 ms), fps 52.9, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 55 → 55 · 72 calls / 712088 tris peak (complication 67 / 690496) · p95 16.8 ms · 4 long (max 67 ms) · heap 15.5 → 17.7 MB (14.4 %)
- practice run 2: 48 s · programs 55 → 55 · 71 calls / 712087 tris peak (complication 66 / 690495) · p95 16.8 ms · 5 long (max 67 ms) · heap 15.6 → 17.7 MB (13.4 %)
- practice run 3: 48 s · programs 55 → 55 · 71 calls / 712087 tris peak (complication 66 / 690495) · p95 16.8 ms · 5 long (max 67 ms) · heap 15.7 → 17.7 MB (13.3 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.4 / 13.4 / 13.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T18:40:00.431Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 136 ms · ready 3389 ms · transfer 10.68 MB
- programs 55 → 55 · textures 114 (≈ 34.2 MB)
- ready: 104 draw calls, 1477174 tris, p95 16.8 ms, 1 long
- orbit: 104 draw calls, 1477174 tris, p95 16.8 ms, 0 long
- scope-step1: 55 draw calls, 805653 tris, p95 16.8 ms, 0 long
- scope-step2: 49 draw calls, 663690 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 676865 tris, p95 16.8 ms, 0 long
- scope-step4: 54 draw calls, 630234 tris, p95 16.7 ms, 0 long
- scope-step5: 54 draw calls, 650314 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 622995 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 707641 tris, p95 16.7 ms, 0 long
- scope-step8: 61 draw calls, 705609 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 512746 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- outside: 100 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- olv: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- clamp: 100 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- xray: 100 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- m4-scope: 57 draw calls, 709894 tris, p95 16.8 ms, 0 long
- m4-tools: 114 draw calls, 1407440 tris, p95 16.7 ms, 0 long
- m4-cautery: 104 draw calls, 1347600 tris, p95 16.8 ms, 0 long
- m4-staple: 55 draw calls, 667741 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 101 draw calls, 977540 tris, p95 16.7 ms, 0 long
- heap 15.7 → 17.3 MB
- long frames 1 (max 67 ms), fps 53.7, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 55 → 55 · 70 calls / 711712 tris peak (complication 67 / 690852) · p95 16.8 ms · 5 long (max 67 ms) · heap 15.5 → 17.7 MB (14.5 %)
- practice run 2: 48 s · programs 55 → 55 · 69 calls / 711711 tris peak (complication 66 / 690851) · p95 16.8 ms · 5 long (max 67 ms) · heap 15.7 → 17.7 MB (13.3 %)
- practice run 3: 48 s · programs 55 → 55 · 70 calls / 711712 tris peak (complication 67 / 690852) · p95 16.7 ms · 5 long (max 67 ms) · heap 15.7 → 17.8 MB (13.2 %)
- practice heap: run 1 → 3 end 0.6 % (gate, budget < 10 %); per run 14.5 / 13.3 / 13.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T18:44:57.101Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 136 ms · ready 3794 ms · transfer 10.68 MB
- programs 55 → 55 · textures 114 (≈ 34.2 MB)
- ready: 104 draw calls, 1477174 tris, p95 16.8 ms, 1 long
- orbit: 104 draw calls, 1477174 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1200561 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 663690 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 676865 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 630234 tris, p95 16.7 ms, 0 long
- scope-step5: 54 draw calls, 650314 tris, p95 16.7 ms, 0 long
- scope-step6: 55 draw calls, 622994 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 707640 tris, p95 16.7 ms, 0 long
- scope-step8: 60 draw calls, 705608 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 512745 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 512745 tris, p95 16.7 ms, 0 long
- outside: 105 draw calls, 1497168 tris, p95 16.7 ms, 0 long
- olv: 105 draw calls, 1497168 tris, p95 16.8 ms, 0 long
- clamp: 105 draw calls, 1497168 tris, p95 16.7 ms, 0 long
- xray: 105 draw calls, 1497168 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 105 draw calls, 1497168 tris, p95 16.7 ms, 0 long
- m4-scope: 56 draw calls, 709893 tris, p95 16.8 ms, 0 long
- m4-tools: 113 draw calls, 1407439 tris, p95 16.8 ms, 0 long
- m4-cautery: 103 draw calls, 1347599 tris, p95 16.7 ms, 0 long
- m4-staple: 111 draw calls, 1349135 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 100 draw calls, 977539 tris, p95 16.7 ms, 0 long
- heap 15.8 → 17.3 MB
- long frames 1 (max 183 ms), fps 53.7, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 55 → 55 · 69 calls / 711712 tris peak (complication 67 / 690852) · p95 16.8 ms · 19 long (max 183 ms) · heap 15.5 → 17.8 MB (14.6 %)
- practice run 2: 48 s · programs 55 → 55 · 70 calls / 711711 tris peak (complication 66 / 690851) · p95 16.7 ms · 4 long (max 67 ms) · heap 15.7 → 17.7 MB (13.2 %)
- practice run 3: 48 s · programs 55 → 55 · 70 calls / 711711 tris peak (complication 67 / 690852) · p95 16.8 ms · 5 long (max 67 ms) · heap 15.7 → 17.7 MB (13.2 %)
- practice heap: run 1 → 3 end -0.6 % (gate, budget < 10 %); per run 14.6 / 13.2 / 13.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T19:02:27.679Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 60 ms · ready 3394 ms · transfer 10.69 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- ready: 104 draw calls, 1477174 tris, p95 16.8 ms, 1 long
- orbit: 104 draw calls, 1477174 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1200561 tris, p95 16.8 ms, 0 long
- scope-step2: 49 draw calls, 663690 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 676865 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 630234 tris, p95 16.7 ms, 0 long
- scope-step5: 54 draw calls, 650314 tris, p95 16.7 ms, 0 long
- scope-step6: 55 draw calls, 622994 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 707640 tris, p95 16.7 ms, 0 long
- scope-step8: 60 draw calls, 705608 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 512745 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 512745 tris, p95 16.7 ms, 0 long
- outside: 105 draw calls, 1497168 tris, p95 16.7 ms, 0 long
- olv: 106 draw calls, 1497169 tris, p95 16.8 ms, 0 long
- clamp: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- xray: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- m4-scope: 115 draw calls, 1420473 tris, p95 16.7 ms, 0 long
- m4-tools: 56 draw calls, 696861 tris, p95 16.7 ms, 0 long
- m4-cautery: 104 draw calls, 1347600 tris, p95 16.7 ms, 0 long
- m4-staple: 55 draw calls, 667741 tris, p95 16.8 ms, 0 long
- m4-outside-hands: 101 draw calls, 977540 tris, p95 16.7 ms, 0 long
- heap 16.1 → 17.7 MB
- long frames 1 (max 100 ms), fps 50.7, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 55 → 55 · 70 calls / 711711 tris peak (complication 66 / 690851) · p95 16.8 ms · 79 long (max 133 ms) · heap 15.8 → 18.1 MB (14.3 %)
- practice run 2: 48 s · programs 55 → 55 · 69 calls / 711712 tris peak (complication 66 / 690851) · p95 16.8 ms · 84 long (max 133 ms) · heap 16 → 18.1 MB (13.3 %)
- practice run 3: 48 s · programs 55 → 55 · 69 calls / 711712 tris peak (complication 66 / 690851) · p95 16.8 ms · 78 long (max 150 ms) · heap 16 → 18.1 MB (13.5 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.3 / 13.3 / 13.5 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T19:36:39.276Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 68 ms · ready 4141 ms · transfer 10.69 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 796 ms · high 7.0 ms/frame → high
- ready: 104 draw calls, 1477174 tris, p95 16.7 ms, 1 long
- orbit: 105 draw calls, 1477175 tris, p95 16.7 ms, 0 long
- scope-step1: 62 draw calls, 1200562 tris, p95 16.7 ms, 0 long
- scope-step2: 50 draw calls, 663691 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 689563 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 643268 tris, p95 16.7 ms, 0 long
- scope-step5: 55 draw calls, 663347 tris, p95 16.7 ms, 0 long
- scope-step6: 55 draw calls, 635691 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 720673 tris, p95 16.7 ms, 0 long
- scope-step8: 61 draw calls, 718641 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 525778 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 525778 tris, p95 16.7 ms, 0 long
- outside: 99 draw calls, 1102260 tris, p95 16.7 ms, 1 long
- olv: 105 draw calls, 1497168 tris, p95 16.7 ms, 0 long
- clamp: 105 draw calls, 1497168 tris, p95 16.7 ms, 0 long
- xray: 105 draw calls, 1497168 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 105 draw calls, 1497168 tris, p95 16.7 ms, 0 long
- m4-scope: 111 draw calls, 1416456 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1420136 tris, p95 16.7 ms, 1 long
- m4-cautery: 52 draw calls, 680085 tris, p95 16.7 ms, 1 long
- m4-staple: 110 draw calls, 1361736 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 100 draw calls, 977539 tris, p95 16.8 ms, 0 long
- heap 16.2 → 17.7 MB
- long frames 4 (max 283 ms), fps 48.3, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-19T19:40:30.599Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 60 ms · ready 3367 ms · transfer 10.69 MB
- programs 55 → 55 · textures 115 (≈ 12.5 MB)
- ready: 104 draw calls, 1476214 tris, p95 16.7 ms, 0 long
- orbit: 104 draw calls, 1476214 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1199601 tris, p95 16.8 ms, 0 long
- scope-step2: 49 draw calls, 662730 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 688602 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 642308 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 662388 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 634732 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 719714 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 717682 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 524819 tris, p95 16.8 ms, 0 long
- scope-rig: 36 draw calls, 524819 tris, p95 16.8 ms, 0 long
- outside: 106 draw calls, 1496209 tris, p95 16.8 ms, 0 long
- olv: 106 draw calls, 1496209 tris, p95 16.7 ms, 0 long
- clamp: 106 draw calls, 1496209 tris, p95 16.7 ms, 0 long
- xray: 106 draw calls, 1496209 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 100 draw calls, 1101301 tris, p95 16.7 ms, 0 long
- m4-scope: 54 draw calls, 704918 tris, p95 16.7 ms, 0 long
- m4-tools: 114 draw calls, 1418217 tris, p95 16.7 ms, 0 long
- m4-cautery: 105 draw calls, 1358713 tris, p95 16.7 ms, 0 long
- m4-staple: 111 draw calls, 1359817 tris, p95 16.8 ms, 0 long
- m4-outside-hands: 101 draw calls, 976580 tris, p95 16.7 ms, 0 long
- heap 16.2 → 17.7 MB
- long frames 0 (max 50 ms), fps 60, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-19T19:44:19.770Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 64 ms · ready 4155 ms · transfer 10.69 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 775 ms · high 7.4 ms/frame → high
- ready: 105 draw calls, 1477175 tris, p95 16.7 ms, 1 long
- orbit: 105 draw calls, 1477175 tris, p95 16.7 ms, 0 long
- scope-step1: 62 draw calls, 1200562 tris, p95 16.7 ms, 0 long
- scope-step2: 50 draw calls, 663691 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 689563 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 643268 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 663348 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 635692 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 720674 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 718642 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 525779 tris, p95 16.8 ms, 0 long
- scope-rig: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- outside: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- olv: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- clamp: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- xray: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 106 draw calls, 1497169 tris, p95 16.8 ms, 0 long
- m4-scope: 112 draw calls, 1416457 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1420136 tris, p95 16.7 ms, 1 long
- m4-cautery: 104 draw calls, 1360632 tris, p95 16.8 ms, 1 long
- m4-staple: 110 draw calls, 1361736 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 100 draw calls, 977539 tris, p95 16.7 ms, 0 long
- heap 16.1 → 17.7 MB
- long frames 4 (max 117 ms), fps 48, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 71 calls / 713967 tris peak (complication 67 / 691723) · p95 16.8 ms · 66 long (max 150 ms) · heap 15.9 → 18.2 MB (14.6 %)
- practice run 2: 49 s · programs 55 → 55 · 70 calls / 713967 tris peak (complication 67 / 691723) · p95 16.8 ms · 67 long (max 167 ms) · heap 16 → 18.2 MB (13.4 %)
- practice run 3: 49 s · programs 55 → 55 · 69 calls / 713968 tris peak (complication 67 / 691723) · p95 16.8 ms · 67 long (max 183 ms) · heap 16 → 18.2 MB (13.5 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.6 / 13.4 / 13.5 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T19:44:57.119Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 88 ms · ready 3388 ms · transfer 10.69 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- ready: 104 draw calls, 1477174 tris, p95 16.7 ms, 1 long
- orbit: 104 draw calls, 1477174 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1200561 tris, p95 16.8 ms, 0 long
- scope-step2: 49 draw calls, 663690 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 689562 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 643267 tris, p95 16.7 ms, 0 long
- scope-step5: 55 draw calls, 663347 tris, p95 16.7 ms, 0 long
- scope-step6: 55 draw calls, 635691 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 720673 tris, p95 16.7 ms, 0 long
- scope-step8: 61 draw calls, 718641 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 525778 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 525778 tris, p95 16.7 ms, 0 long
- outside: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- olv: 100 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- clamp: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- xray: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- m4-scope: 113 draw calls, 1418297 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1420136 tris, p95 16.8 ms, 1 long
- m4-cautery: 104 draw calls, 1360632 tris, p95 16.7 ms, 0 long
- m4-staple: 110 draw calls, 1361736 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 100 draw calls, 977539 tris, p95 16.7 ms, 0 long
- heap 16.1 → 17.7 MB
- long frames 3 (max 117 ms), fps 48, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-19T20:03:21.242Z PASS (headless real GPU (ANGLE/OpenGL), preset high, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 132 ms · ready 3383 ms · transfer 10.69 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- ready: 104 draw calls, 1478454 tris, p95 16.7 ms, 1 long
- orbit: 104 draw calls, 1478454 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1201841 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 664970 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 690842 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 644547 tris, p95 16.7 ms, 0 long
- scope-step5: 55 draw calls, 664627 tris, p95 16.8 ms, 0 long
- scope-step6: 55 draw calls, 636971 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 721953 tris, p95 16.7 ms, 0 long
- scope-step8: 61 draw calls, 719921 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 527058 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 527058 tris, p95 16.7 ms, 0 long
- outside: 105 draw calls, 1498448 tris, p95 16.7 ms, 0 long
- olv: 106 draw calls, 1498449 tris, p95 16.8 ms, 0 long
- clamp: 106 draw calls, 1498449 tris, p95 16.7 ms, 0 long
- xray: 106 draw calls, 1498449 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 106 draw calls, 1498449 tris, p95 16.7 ms, 0 long
- m4-scope: 111 draw calls, 1416017 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1422696 tris, p95 16.7 ms, 1 long
- m4-cautery: 52 draw calls, 681365 tris, p95 16.7 ms, 1 long
- m4-staple: 110 draw calls, 1364296 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 100 draw calls, 978819 tris, p95 16.7 ms, 0 long
- heap 16.1 → 17.7 MB
- long frames 3 (max 100 ms), fps 47.4, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-19T20:03:57.972Z PASS (headless real GPU (ANGLE/OpenGL), preset ultra, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 72 ms · ready 3305 ms · transfer 10.69 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- ready: 104 draw calls, 1478454 tris, p95 16.8 ms, 1 long
- orbit: 104 draw calls, 1478454 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1201841 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 664970 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 690842 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 644547 tris, p95 16.7 ms, 0 long
- scope-step5: 55 draw calls, 664627 tris, p95 16.8 ms, 0 long
- scope-step6: 55 draw calls, 636971 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 721953 tris, p95 16.7 ms, 0 long
- scope-step8: 61 draw calls, 719921 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 527058 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 527058 tris, p95 16.7 ms, 0 long
- outside: 106 draw calls, 1498449 tris, p95 16.8 ms, 0 long
- olv: 106 draw calls, 1498449 tris, p95 16.7 ms, 0 long
- clamp: 100 draw calls, 1103541 tris, p95 16.7 ms, 0 long
- xray: 106 draw calls, 1498449 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 100 draw calls, 1103541 tris, p95 16.8 ms, 0 long
- m4-scope: 112 draw calls, 1419017 tris, p95 16.7 ms, 0 long
- m4-tools: 55 draw calls, 710837 tris, p95 16.8 ms, 1 long
- m4-cautery: 104 draw calls, 1363192 tris, p95 16.8 ms, 1 long
- m4-staple: 53 draw calls, 681621 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 100 draw calls, 978819 tris, p95 16.7 ms, 0 long
- heap 16.1 → 17.7 MB
- long frames 4 (max 117 ms), fps 48, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-19T20:13:20.455Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 56 ms · ready 3906 ms · transfer 10.69 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 566 ms · high 6.9 ms/frame → high
- ready: 104 draw calls, 1477174 tris, p95 16.7 ms, 0 long
- orbit: 104 draw calls, 1477174 tris, p95 16.8 ms, 0 long
- scope-step1: 55 draw calls, 805653 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 663690 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 689562 tris, p95 16.8 ms, 0 long
- scope-step4: 55 draw calls, 643267 tris, p95 16.7 ms, 0 long
- scope-step5: 55 draw calls, 663347 tris, p95 16.7 ms, 0 long
- scope-step6: 55 draw calls, 635691 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 720673 tris, p95 16.7 ms, 0 long
- scope-step8: 61 draw calls, 718641 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 525778 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 525778 tris, p95 16.7 ms, 0 long
- outside: 106 draw calls, 1497169 tris, p95 16.8 ms, 0 long
- olv: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- clamp: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- xray: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1416457 tris, p95 16.7 ms, 0 long
- m4-tools: 55 draw calls, 709557 tris, p95 16.8 ms, 1 long
- m4-cautery: 104 draw calls, 1360632 tris, p95 16.8 ms, 0 long
- m4-staple: 53 draw calls, 680341 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 100 draw calls, 977539 tris, p95 16.7 ms, 0 long
- heap 16.1 → 17.7 MB
- long frames 2 (max 117 ms), fps 49.3, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 70 calls / 713967 tris peak (complication 67 / 691723) · p95 16.8 ms · 67 long (max 150 ms) · heap 15.9 → 18.2 MB (14.5 %)
- practice run 2: 49 s · programs 55 → 55 · 69 calls / 713967 tris peak (complication 67 / 691723) · p95 16.8 ms · 68 long (max 150 ms) · heap 16 → 18.2 MB (13.6 %)
- practice run 3: 49 s · programs 55 → 55 · 69 calls / 713967 tris peak (complication 67 / 691723) · p95 16.8 ms · 71 long (max 167 ms) · heap 16 → 18.2 MB (13.5 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.5 / 13.6 / 13.5 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T20:14:18.800Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 124 ms · ready 3304 ms · transfer 10.69 MB
- programs 55 → 55 · textures 115 (≈ 12.5 MB)
- ready: 105 draw calls, 1476215 tris, p95 16.7 ms, 1 long
- orbit: 105 draw calls, 1476215 tris, p95 16.7 ms, 0 long
- scope-step1: 62 draw calls, 1199602 tris, p95 16.7 ms, 0 long
- scope-step2: 50 draw calls, 662731 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 688603 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 642308 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 662388 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 634732 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 719714 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 717682 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 524819 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 524819 tris, p95 16.8 ms, 0 long
- outside: 106 draw calls, 1496209 tris, p95 16.7 ms, 0 long
- olv: 106 draw calls, 1496209 tris, p95 16.7 ms, 0 long
- clamp: 106 draw calls, 1496209 tris, p95 16.7 ms, 0 long
- xray: 106 draw calls, 1496209 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 106 draw calls, 1496209 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1414537 tris, p95 16.7 ms, 0 long
- m4-tools: 114 draw calls, 1418217 tris, p95 16.7 ms, 0 long
- m4-cautery: 105 draw calls, 1358713 tris, p95 16.7 ms, 0 long
- m4-staple: 111 draw calls, 1359817 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 101 draw calls, 976580 tris, p95 16.7 ms, 0 long
- heap 16.1 → 17.7 MB
- long frames 1 (max 50 ms), fps 60, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-19T20:20:17.828Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 68 ms · ready 3352 ms · transfer 10.69 MB
- programs 55 → 55 · textures 115 (≈ 12.5 MB)
- ready: 105 draw calls, 1476215 tris, p95 16.7 ms, 1 long
- orbit: 105 draw calls, 1476215 tris, p95 16.7 ms, 0 long
- scope-step1: 62 draw calls, 1199602 tris, p95 16.8 ms, 0 long
- scope-step2: 50 draw calls, 662731 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 688603 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 642308 tris, p95 16.8 ms, 0 long
- scope-step5: 56 draw calls, 662388 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 634732 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 719714 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 717682 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 524819 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 524819 tris, p95 16.7 ms, 0 long
- outside: 106 draw calls, 1496209 tris, p95 16.7 ms, 0 long
- olv: 106 draw calls, 1496209 tris, p95 16.7 ms, 0 long
- clamp: 100 draw calls, 1101301 tris, p95 16.7 ms, 0 long
- xray: 106 draw calls, 1496209 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 106 draw calls, 1496209 tris, p95 16.8 ms, 0 long
- m4-scope: 111 draw calls, 1411537 tris, p95 16.7 ms, 0 long
- m4-tools: 114 draw calls, 1418217 tris, p95 16.7 ms, 0 long
- m4-cautery: 105 draw calls, 1358713 tris, p95 16.7 ms, 0 long
- m4-staple: 111 draw calls, 1359817 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 101 draw calls, 976580 tris, p95 16.7 ms, 0 long
- heap 16.1 → 17.7 MB
- long frames 1 (max 67 ms), fps 60, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 55 → 55 · 70 calls / 711727 tris peak (complication 67 / 689483) · p95 16.7 ms · 4 long (max 67 ms) · heap 15.9 → 18.2 MB (14.5 %)
- practice run 2: 48 s · programs 55 → 55 · 72 calls / 711727 tris peak (complication 67 / 689483) · p95 16.8 ms · 5 long (max 67 ms) · heap 16 → 18.2 MB (13.4 %)
- practice run 3: 48 s · programs 55 → 55 · 71 calls / 711727 tris peak (complication 67 / 689483) · p95 16.7 ms · 5 long (max 67 ms) · heap 16 → 18.2 MB (13.3 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.5 / 13.4 / 13.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T20:27:05.247Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 68 ms · ready 4063 ms · transfer 10.69 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 700 ms · high 7.0 ms/frame → high
- ready: 105 draw calls, 1477175 tris, p95 16.7 ms, 0 long
- orbit: 105 draw calls, 1477175 tris, p95 16.7 ms, 0 long
- scope-step1: 62 draw calls, 1200562 tris, p95 16.7 ms, 0 long
- scope-step2: 50 draw calls, 663691 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 689563 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 643268 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 663348 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 635692 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 720674 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 718642 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- outside: 100 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- olv: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- clamp: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- xray: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- m4-scope: 113 draw calls, 1418297 tris, p95 16.7 ms, 0 long
- m4-tools: 114 draw calls, 1420137 tris, p95 16.7 ms, 1 long
- m4-cautery: 104 draw calls, 1360632 tris, p95 16.7 ms, 1 long
- m4-staple: 110 draw calls, 1361736 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 100 draw calls, 977539 tris, p95 16.7 ms, 0 long
- heap 16.1 → 17.7 MB
- long frames 3 (max 100 ms), fps 49.3, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 71 calls / 713967 tris peak (complication 67 / 691723) · p95 16.8 ms · 65 long (max 150 ms) · heap 15.9 → 18.2 MB (14.5 %)
- practice run 2: 49 s · programs 55 → 55 · 70 calls / 713968 tris peak (complication 67 / 691723) · p95 16.8 ms · 68 long (max 150 ms) · heap 16 → 18.2 MB (13.5 %)
- practice run 3: 49 s · programs 55 → 55 · 69 calls / 713967 tris peak (complication 67 / 691723) · p95 16.8 ms · 68 long (max 150 ms) · heap 16 → 18.2 MB (13.6 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.5 / 13.5 / 13.6 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T20:34:06.788Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 68 ms · ready 4131 ms · transfer 10.69 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 757 ms · high 7.4 ms/frame → high
- ready: 104 draw calls, 1477174 tris, p95 16.7 ms, 1 long
- orbit: 104 draw calls, 1477174 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1200561 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 663690 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 689563 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 643268 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 663348 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 635692 tris, p95 16.8 ms, 0 long
- scope-step7: 64 draw calls, 720674 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 718642 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- outside: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- olv: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- clamp: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- xray: 106 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 106 draw calls, 1497169 tris, p95 16.8 ms, 0 long
- m4-scope: 54 draw calls, 705878 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1420136 tris, p95 16.7 ms, 1 long
- m4-cautery: 104 draw calls, 1360632 tris, p95 16.7 ms, 0 long
- m4-staple: 53 draw calls, 680341 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 100 draw calls, 977539 tris, p95 16.7 ms, 0 long
- heap 16.2 → 17.7 MB
- long frames 3 (max 117 ms), fps 48, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 69 calls / 713967 tris peak (complication 68 / 691724) · p95 16.8 ms · 61 long (max 200 ms) · heap 15.9 → 18.2 MB (14.7 %)
- practice run 2: 49 s · programs 55 → 55 · 70 calls / 713967 tris peak (complication 68 / 691724) · p95 16.8 ms · 66 long (max 167 ms) · heap 16 → 18.2 MB (13.6 %)
- practice run 3: 49 s · programs 55 → 55 · 69 calls / 713967 tris peak (complication 68 / 691724) · p95 16.8 ms · 67 long (max 150 ms) · heap 16 → 18.2 MB (13.5 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.7 / 13.6 / 13.5 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T20:51:48.830Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 76 ms · ready 4225 ms · transfer 10.7 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 555 ms · high 7.9 ms/frame → high
- ready: 101 draw calls, 1477174 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1477174 tris, p95 16.7 ms, 0 long
- scope-step1: 58 draw calls, 1200561 tris, p95 16.7 ms, 0 long
- scope-step2: 46 draw calls, 663690 tris, p95 16.7 ms, 0 long
- scope-step3: 50 draw calls, 689562 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 643267 tris, p95 16.7 ms, 0 long
- scope-step5: 55 draw calls, 663347 tris, p95 16.8 ms, 0 long
- scope-step6: 55 draw calls, 635691 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 720673 tris, p95 16.7 ms, 0 long
- scope-step8: 61 draw calls, 718641 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 525778 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 525778 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1497169 tris, p95 16.8 ms, 0 long
- olv: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- m4-scope: 106 draw calls, 1416457 tris, p95 16.7 ms, 0 long
- m4-tools: 52 draw calls, 709557 tris, p95 16.8 ms, 1 long
- m4-cautery: 97 draw calls, 1360296 tris, p95 16.7 ms, 0 long
- m4-staple: 104 draw calls, 1361736 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 98 draw calls, 977540 tris, p95 16.7 ms, 0 long
- heap 16.2 → 17.8 MB
- long frames 2 (max 100 ms), fps 47.7, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 63 calls / 713967 tris peak (complication 61 / 702826) · p95 16.8 ms · 78 long (max 150 ms) · heap 15.9 → 18.3 MB (15.1 %)
- practice run 2: 49 s · programs 55 → 55 · 68 calls / 723792 tris peak (complication 60 / 702378) · p95 16.8 ms · 73 long (max 183 ms) · heap 16.1 → 18.3 MB (14.1 %)
- practice run 3: 49 s · programs 55 → 55 · 63 calls / 715407 tris peak (complication 61 / 702826) · p95 16.8 ms · 82 long (max 167 ms) · heap 16.1 → 18.3 MB (13.9 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.1 / 14.1 / 13.9 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T21:01:54.977Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 96 ms · ready 4440 ms · transfer 10.7 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 781 ms · high 7.4 ms/frame → high
- ready: 101 draw calls, 1477174 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1477174 tris, p95 16.8 ms, 0 long
- scope-step1: 58 draw calls, 1200561 tris, p95 16.7 ms, 0 long
- scope-step2: 46 draw calls, 663690 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 689563 tris, p95 16.8 ms, 0 long
- scope-step4: 56 draw calls, 643268 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 663348 tris, p95 16.8 ms, 0 long
- scope-step6: 56 draw calls, 635692 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 720674 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 718642 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 525779 tris, p95 16.8 ms, 0 long
- scope-rig: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- outside: 97 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- m4-scope: 107 draw calls, 1418297 tris, p95 16.7 ms, 0 long
- m4-tools: 52 draw calls, 709557 tris, p95 16.7 ms, 1 long
- m4-cautery: 98 draw calls, 1360632 tris, p95 16.8 ms, 1 long
- m4-staple: 50 draw calls, 680341 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 97 draw calls, 977539 tris, p95 16.7 ms, 0 long
- heap 16.2 → 17.8 MB
- long frames 4 (max 117 ms), fps 47.1, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 66 calls / 715407 tris peak (complication 61 / 702826) · p95 16.8 ms · 74 long (max 167 ms) · heap 15.9 → 18.4 MB (15.2 %)
- practice run 2: 49 s · programs 55 → 55 · 65 calls / 715407 tris peak (complication 61 / 702826) · p95 16.8 ms · 75 long (max 167 ms) · heap 16.1 → 18.4 MB (14.1 %)
- practice run 3: 49 s · programs 55 → 55 · 65 calls / 715408 tris peak (complication 62 / 702827) · p95 16.8 ms · 76 long (max 150 ms) · heap 16.1 → 18.4 MB (14.1 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.2 / 14.1 / 14.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T21:06:47.870Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 60 ms · ready 3284 ms · transfer 10.7 MB
- programs 55 → 55 · textures 115 (≈ 12.5 MB)
- ready: 101 draw calls, 1476214 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1476214 tris, p95 16.7 ms, 0 long
- scope-step1: 58 draw calls, 1199601 tris, p95 16.7 ms, 0 long
- scope-step2: 46 draw calls, 662730 tris, p95 16.7 ms, 0 long
- scope-step3: 50 draw calls, 688602 tris, p95 16.8 ms, 0 long
- scope-step4: 55 draw calls, 642307 tris, p95 16.7 ms, 0 long
- scope-step5: 55 draw calls, 662387 tris, p95 16.7 ms, 0 long
- scope-step6: 55 draw calls, 634731 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 719713 tris, p95 16.7 ms, 0 long
- scope-step8: 61 draw calls, 717681 tris, p95 16.8 ms, 0 long
- scope-step9: 35 draw calls, 524818 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 524818 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1496208 tris, p95 16.7 ms, 0 long
- olv: 102 draw calls, 1496208 tris, p95 16.7 ms, 0 long
- clamp: 102 draw calls, 1496208 tris, p95 16.7 ms, 0 long
- xray: 102 draw calls, 1496208 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 96 draw calls, 1101300 tris, p95 16.7 ms, 0 long
- m4-scope: 106 draw calls, 1416376 tris, p95 16.7 ms, 0 long
- m4-tools: 107 draw calls, 1418216 tris, p95 16.7 ms, 0 long
- m4-cautery: 98 draw calls, 1358712 tris, p95 16.7 ms, 0 long
- m4-staple: 104 draw calls, 1359816 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 97 draw calls, 976579 tris, p95 16.8 ms, 0 long
- heap 16.2 → 17.7 MB
- long frames 1 (max 67 ms), fps 59.5, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 55 → 55 · 66 calls / 711728 tris peak (complication 62 / 700587) · p95 16.7 ms · 6 long (max 67 ms) · heap 15.9 → 18.4 MB (15.2 %)
- practice run 2: 48 s · programs 55 → 55 · 64 calls / 711727 tris peak (complication 62 / 700587) · p95 16.8 ms · 4 long (max 67 ms) · heap 16.1 → 18.3 MB (13.9 %)
- practice run 3: 48 s · programs 55 → 55 · 64 calls / 711728 tris peak (complication 62 / 700587) · p95 16.8 ms · 5 long (max 67 ms) · heap 16.1 → 18.4 MB (14 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.2 / 13.9 / 14 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T21:32:54.216Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 80 ms · ready 3931 ms · transfer 10.7 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 570 ms · high 7.2 ms/frame → high
- ready: 102 draw calls, 1477175 tris, p95 16.8 ms, 0 long
- orbit: 102 draw calls, 1477175 tris, p95 16.7 ms, 0 long
- scope-step1: 59 draw calls, 1200562 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 663691 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 689563 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 643268 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 663348 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 635692 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 720674 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 718642 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- outside: 97 draw calls, 1102261 tris, p95 16.8 ms, 0 long
- olv: 97 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- m4-scope: 106 draw calls, 1416457 tris, p95 16.7 ms, 0 long
- m4-tools: 107 draw calls, 1420136 tris, p95 16.7 ms, 1 long
- m4-cautery: 98 draw calls, 1360632 tris, p95 16.7 ms, 1 long
- m4-staple: 104 draw calls, 1361736 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 97 draw calls, 977539 tris, p95 16.7 ms, 0 long
- heap 16.3 → 17.8 MB
- long frames 3 (max 117 ms), fps 47.4, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 65 calls / 715407 tris peak (complication 61 / 702826) · p95 16.8 ms · 73 long (max 150 ms) · heap 16 → 18.4 MB (15.1 %)
- practice run 2: 49 s · programs 55 → 55 · 65 calls / 715407 tris peak (complication 61 / 702826) · p95 16.8 ms · 74 long (max 150 ms) · heap 16.1 → 18.4 MB (14.2 %)
- practice run 3: 49 s · programs 55 → 55 · 63 calls / 715408 tris peak (complication 62 / 702827) · p95 16.8 ms · 72 long (max 167 ms) · heap 16.1 → 18.4 MB (14.2 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.1 / 14.2 / 14.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T21:56:11.729Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 72 ms · ready 4054 ms · transfer 10.7 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 710 ms · high 7.3 ms/frame → high
- ready: 101 draw calls, 1477174 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1477175 tris, p95 16.7 ms, 0 long
- scope-step1: 59 draw calls, 1200562 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 663691 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 689563 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 643268 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 663348 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 635692 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 720674 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 718642 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 525779 tris, p95 16.8 ms, 0 long
- outside: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 97 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- m4-scope: 107 draw calls, 1418297 tris, p95 16.7 ms, 0 long
- m4-tools: 52 draw calls, 709557 tris, p95 16.7 ms, 1 long
- m4-cautery: 49 draw calls, 680085 tris, p95 16.8 ms, 1 long
- m4-staple: 104 draw calls, 1361736 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 977539 tris, p95 16.7 ms, 0 long
- heap 16.2 → 17.8 MB
- long frames 4 (max 117 ms), fps 48.3, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 64 calls / 713967 tris peak (complication 60 / 702634) · p95 16.8 ms · 74 long (max 167 ms) · heap 16 → 18.4 MB (15.2 %)
- practice run 2: 49 s · programs 55 → 55 · 63 calls / 715407 tris peak (complication 61 / 702826) · p95 16.8 ms · 76 long (max 167 ms) · heap 16.1 → 18.4 MB (14.3 %)
- practice run 3: 49 s · programs 55 → 55 · 63 calls / 713967 tris peak (complication 61 / 702826) · p95 16.8 ms · 75 long (max 150 ms) · heap 16.1 → 18.4 MB (14.1 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.2 / 14.3 / 14.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T22:12:16.269Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 112 ms · ready 4054 ms · transfer 10.7 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 713 ms · high 7.4 ms/frame → high
- ready: 102 draw calls, 1477175 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1477175 tris, p95 16.7 ms, 0 long
- scope-step1: 53 draw calls, 805654 tris, p95 16.8 ms, 0 long
- scope-step2: 47 draw calls, 663691 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 689563 tris, p95 16.8 ms, 0 long
- scope-step4: 56 draw calls, 643268 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 663348 tris, p95 16.8 ms, 0 long
- scope-step6: 56 draw calls, 635692 tris, p95 16.8 ms, 0 long
- scope-step7: 64 draw calls, 720674 tris, p95 16.8 ms, 0 long
- scope-step8: 62 draw calls, 718642 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- outside: 96 draw calls, 1102260 tris, p95 16.7 ms, 0 long
- olv: 102 draw calls, 1497168 tris, p95 16.7 ms, 0 long
- clamp: 96 draw calls, 1102260 tris, p95 16.8 ms, 0 long
- xray: 102 draw calls, 1497168 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 102 draw calls, 1497168 tris, p95 16.7 ms, 0 long
- m4-scope: 51 draw calls, 707717 tris, p95 16.8 ms, 0 long
- m4-tools: 107 draw calls, 1420136 tris, p95 16.7 ms, 1 long
- m4-cautery: 98 draw calls, 1360632 tris, p95 16.7 ms, 0 long
- m4-staple: 104 draw calls, 1361736 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 97 draw calls, 977539 tris, p95 16.7 ms, 0 long
- heap 16.2 → 17.8 MB
- long frames 3 (max 117 ms), fps 47.7, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 64 calls / 715407 tris peak (complication 61 / 702826) · p95 16.8 ms · 76 long (max 167 ms) · heap 16 → 18.4 MB (15.3 %)
- practice run 2: 49 s · programs 55 → 55 · 65 calls / 715407 tris peak (complication 61 / 702826) · p95 16.8 ms · 82 long (max 183 ms) · heap 16.1 → 18.4 MB (14.2 %)
- practice run 3: 49 s · programs 55 → 55 · 65 calls / 715408 tris peak (complication 62 / 702827) · p95 16.8 ms · 73 long (max 167 ms) · heap 16.1 → 18.4 MB (14.1 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.3 / 14.2 / 14.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T22:35:28.047Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 68 ms · ready 4042 ms · transfer 10.7 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 614 ms · high 7.8 ms/frame → high
- ready: 101 draw calls, 1477174 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1477175 tris, p95 16.7 ms, 0 long
- scope-step1: 59 draw calls, 1200562 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 663691 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 689563 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 643268 tris, p95 16.8 ms, 0 long
- scope-step5: 55 draw calls, 663347 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 635692 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 720673 tris, p95 16.7 ms, 0 long
- scope-step8: 61 draw calls, 718641 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 525778 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 525778 tris, p95 16.7 ms, 1 long
- outside: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1497169 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 97 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- m4-scope: 107 draw calls, 1418297 tris, p95 16.7 ms, 0 long
- m4-tools: 107 draw calls, 1420136 tris, p95 16.7 ms, 1 long
- m4-cautery: 98 draw calls, 1360632 tris, p95 16.7 ms, 0 long
- m4-staple: 104 draw calls, 1361736 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 97 draw calls, 977539 tris, p95 16.8 ms, 0 long
- heap 16.2 → 17.8 MB
- long frames 3 (max 133 ms), fps 46.2, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 63 calls / 715379 tris peak (complication 61 / 702826) · p95 16.8 ms · 88 long (max 167 ms) · heap 16 → 18.4 MB (15.4 %)
- practice run 2: 49 s · programs 55 → 55 · 64 calls / 713967 tris peak (complication 61 / 702635) · p95 16.8 ms · 82 long (max 150 ms) · heap 16.1 → 18.4 MB (14.3 %)
- practice run 3: 49 s · programs 55 → 55 · 66 calls / 715408 tris peak (complication 62 / 702827) · p95 16.8 ms · 78 long (max 183 ms) · heap 16.1 → 18.4 MB (14.2 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.4 / 14.3 / 14.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T23:07:02.437Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 64 ms · ready 4155 ms · transfer 10.7 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 765 ms · high 7.3 ms/frame → high
- ready: 101 draw calls, 1477174 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1477174 tris, p95 16.7 ms, 0 long
- scope-step1: 58 draw calls, 1200561 tris, p95 16.7 ms, 0 long
- scope-step2: 46 draw calls, 663690 tris, p95 16.7 ms, 0 long
- scope-step3: 50 draw calls, 689562 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 643267 tris, p95 16.8 ms, 0 long
- scope-step5: 55 draw calls, 663347 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 636027 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 720673 tris, p95 16.8 ms, 0 long
- scope-step8: 61 draw calls, 718641 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 525778 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 525778 tris, p95 16.8 ms, 0 long
- outside: 103 draw calls, 1497169 tris, p95 16.8 ms, 0 long
- olv: 97 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1497169 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- m4-scope: 52 draw calls, 707718 tris, p95 16.7 ms, 0 long
- m4-tools: 107 draw calls, 1420136 tris, p95 16.8 ms, 1 long
- m4-cautery: 49 draw calls, 680085 tris, p95 16.7 ms, 1 long
- m4-staple: 50 draw calls, 680341 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 977539 tris, p95 16.7 ms, 0 long
- heap 16.3 → 17.8 MB
- long frames 4 (max 100 ms), fps 46.2, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 55 → 55 · 67 calls / 713967 tris peak (complication 61 / 702682) · p95 16.8 ms · 75 long (max 150 ms) · heap 16 → 18.4 MB (15.3 %)
- practice run 2: 49 s · programs 55 → 55 · 66 calls / 713967 tris peak (complication 60 / 702378) · p95 16.8 ms · 78 long (max 183 ms) · heap 16.1 → 18.4 MB (14.1 %)
- practice run 3: 49 s · programs 55 → 55 · 65 calls / 713967 tris peak (complication 61 / 702682) · p95 16.8 ms · 83 long (max 167 ms) · heap 16.1 → 18.4 MB (14.1 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.3 / 14.1 / 14.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T23:12:48.643Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 72 ms · ready 4160 ms · transfer 10.7 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 794 ms · high 7.8 ms/frame → high
- ready: 102 draw calls, 1477175 tris, p95 16.8 ms, 0 long
- orbit: 102 draw calls, 1477175 tris, p95 16.7 ms, 0 long
- scope-step1: 59 draw calls, 1200562 tris, p95 16.8 ms, 0 long
- scope-step2: 47 draw calls, 663691 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 689563 tris, p95 16.8 ms, 0 long
- scope-step4: 56 draw calls, 643268 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 663348 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 636028 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 720674 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 718642 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- m4-scope: 107 draw calls, 1418297 tris, p95 16.7 ms, 0 long
- m4-tools: 107 draw calls, 1420136 tris, p95 16.8 ms, 1 long
- m4-cautery: 98 draw calls, 1360632 tris, p95 16.7 ms, 1 long
- m4-staple: 104 draw calls, 1361736 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 977539 tris, p95 16.7 ms, 0 long
- heap 16.2 → 17.8 MB
- long frames 3 (max 100 ms), fps 47.7, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 68 calls / 715407 tris peak (complication 60 / 702378) · p95 16.8 ms · 75 long (max 150 ms) · heap 16 → 18.4 MB (15.2 %)
- practice run 2: 49 s · programs 55 → 55 · 67 calls / 715407 tris peak (complication 60 / 702378) · p95 16.8 ms · 77 long (max 183 ms) · heap 16.1 → 18.4 MB (14.2 %)
- practice run 3: 49 s · programs 55 → 55 · 66 calls / 713967 tris peak (complication 61 / 702682) · p95 16.8 ms · 78 long (max 150 ms) · heap 16.1 → 18.4 MB (14 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.2 / 14.2 / 14 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T23:14:04.502Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 56 ms · ready 3346 ms · transfer 10.7 MB
- programs 55 → 55 · textures 115 (≈ 12.5 MB)
- ready: 101 draw calls, 1476214 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1476215 tris, p95 16.7 ms, 0 long
- scope-step1: 59 draw calls, 1199602 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 662731 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 688603 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 642308 tris, p95 16.8 ms, 0 long
- scope-step5: 56 draw calls, 662388 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 635068 tris, p95 16.8 ms, 0 long
- scope-step7: 64 draw calls, 719714 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 717682 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 524819 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 524819 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1496209 tris, p95 16.8 ms, 0 long
- olv: 103 draw calls, 1496209 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1496209 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1496209 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1496209 tris, p95 16.7 ms, 0 long
- m4-scope: 106 draw calls, 1414537 tris, p95 16.7 ms, 0 long
- m4-tools: 108 draw calls, 1418217 tris, p95 16.7 ms, 0 long
- m4-cautery: 99 draw calls, 1358713 tris, p95 16.7 ms, 0 long
- m4-staple: 51 draw calls, 679382 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 98 draw calls, 976580 tris, p95 16.7 ms, 0 long
- heap 16.2 → 17.8 MB
- long frames 1 (max 50 ms), fps 60, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-19T23:23:36.305Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 108 ms · ready 4043 ms · transfer 10.7 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 755 ms · high 7.7 ms/frame → high
- ready: 102 draw calls, 1477175 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1477175 tris, p95 16.7 ms, 0 long
- scope-step1: 59 draw calls, 1200562 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 663691 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 689563 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 643268 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 663348 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 636028 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 720673 tris, p95 16.7 ms, 0 long
- scope-step8: 61 draw calls, 718641 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 525778 tris, p95 16.8 ms, 0 long
- scope-rig: 35 draw calls, 525778 tris, p95 16.7 ms, 1 long
- outside: 96 draw calls, 1102260 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- m4-scope: 107 draw calls, 1418297 tris, p95 16.7 ms, 0 long
- m4-tools: 107 draw calls, 1420136 tris, p95 16.7 ms, 1 long
- m4-cautery: 49 draw calls, 680085 tris, p95 16.7 ms, 1 long
- m4-staple: 104 draw calls, 1361736 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 98 draw calls, 977540 tris, p95 16.7 ms, 0 long
- heap 16.3 → 17.9 MB
- long frames 5 (max 150 ms), fps 43.9, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 65 calls / 715407 tris peak (complication 60 / 702378) · p95 16.8 ms · 81 long (max 167 ms) · heap 16 → 18.4 MB (15.3 %)
- practice run 2: 49 s · programs 55 → 55 · 65 calls / 715407 tris peak (complication 60 / 702378) · p95 16.8 ms · 82 long (max 183 ms) · heap 16.1 → 18.4 MB (14.1 %)
- practice run 3: 49 s · programs 55 → 55 · 67 calls / 713968 tris peak (complication 61 / 702682) · p95 16.8 ms · 80 long (max 167 ms) · heap 16.1 → 18.4 MB (14.4 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.3 / 14.1 / 14.4 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T23:29:25.020Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 64 ms · ready 4060 ms · transfer 10.7 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 740 ms · high 7.7 ms/frame → high
- ready: 102 draw calls, 1477175 tris, p95 16.7 ms, 0 long
- orbit: 102 draw calls, 1477175 tris, p95 16.7 ms, 0 long
- scope-step1: 59 draw calls, 1200562 tris, p95 16.8 ms, 0 long
- scope-step2: 47 draw calls, 663691 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 689563 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 643268 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 663348 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 636028 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 720674 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 718642 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 525779 tris, p95 16.8 ms, 0 long
- outside: 96 draw calls, 1102260 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1102261 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- m4-scope: 107 draw calls, 1418297 tris, p95 16.7 ms, 0 long
- m4-tools: 52 draw calls, 709557 tris, p95 16.8 ms, 1 long
- m4-cautery: 98 draw calls, 1360632 tris, p95 16.7 ms, 0 long
- m4-staple: 105 draw calls, 1361737 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 98 draw calls, 977540 tris, p95 16.8 ms, 0 long
- heap 16.3 → 17.8 MB
- long frames 2 (max 100 ms), fps 48, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 67 calls / 713967 tris peak (complication 60 / 702378) · p95 16.8 ms · 69 long (max 167 ms) · heap 16 → 18.5 MB (15.4 %)
- practice run 2: 49 s · programs 55 → 55 · 66 calls / 713967 tris peak (complication 61 / 702682) · p95 16.8 ms · 78 long (max 167 ms) · heap 16.1 → 18.4 MB (14.2 %)
- practice run 3: 49 s · programs 55 → 55 · 65 calls / 713968 tris peak (complication 60 / 702378) · p95 16.8 ms · 77 long (max 167 ms) · heap 16.1 → 18.5 MB (14.4 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.4 / 14.2 / 14.4 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-19T23:50:30.746Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 88 ms · ready 3985 ms · transfer 10.7 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 614 ms · high 8.1 ms/frame → high
- ready: 101 draw calls, 1477174 tris, p95 16.7 ms, 0 long
- orbit: 102 draw calls, 1477175 tris, p95 16.7 ms, 0 long
- scope-step1: 59 draw calls, 1200562 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 663691 tris, p95 16.8 ms, 0 long
- scope-step3: 51 draw calls, 689563 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 643268 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 663348 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 636028 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 720673 tris, p95 16.7 ms, 0 long
- scope-step8: 61 draw calls, 718641 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 525778 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 525778 tris, p95 16.7 ms, 1 long
- outside: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- m4-scope: 106 draw calls, 1416457 tris, p95 16.8 ms, 0 long
- m4-tools: 107 draw calls, 1420136 tris, p95 16.8 ms, 1 long
- m4-cautery: 49 draw calls, 680085 tris, p95 16.8 ms, 1 long
- m4-staple: 104 draw calls, 1361736 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 977539 tris, p95 16.7 ms, 0 long
- heap 16.3 → 17.8 MB
- long frames 4 (max 117 ms), fps 46.8, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 66 calls / 713967 tris peak (complication 60 / 702378) · p95 16.8 ms · 74 long (max 150 ms) · heap 16 → 18.4 MB (15.3 %)
- practice run 2: 49 s · programs 55 → 55 · 66 calls / 715407 tris peak (complication 60 / 702378) · p95 16.8 ms · 75 long (max 150 ms) · heap 16.1 → 18.4 MB (14.4 %)
- practice run 3: 49 s · programs 55 → 55 · 65 calls / 715408 tris peak (complication 61 / 702379) · p95 16.8 ms · 74 long (max 150 ms) · heap 16.1 → 18.4 MB (14.2 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.3 / 14.4 / 14.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T03:25:59.553Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 60 ms · ready 4063 ms · transfer 10.7 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 730 ms · high 8.3 ms/frame → high
- ready: 101 draw calls, 1477174 tris, p95 16.8 ms, 0 long
- orbit: 102 draw calls, 1477175 tris, p95 16.7 ms, 0 long
- scope-step1: 59 draw calls, 1200562 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 663691 tris, p95 16.8 ms, 0 long
- scope-step3: 51 draw calls, 689563 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 643268 tris, p95 16.8 ms, 0 long
- scope-step5: 55 draw calls, 663347 tris, p95 16.8 ms, 0 long
- scope-step6: 57 draw calls, 636028 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 720673 tris, p95 16.8 ms, 0 long
- scope-step8: 61 draw calls, 718641 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 525778 tris, p95 16.8 ms, 0 long
- scope-rig: 35 draw calls, 525778 tris, p95 16.7 ms, 1 long
- outside: 102 draw calls, 1497168 tris, p95 16.7 ms, 0 long
- olv: 96 draw calls, 1102260 tris, p95 16.7 ms, 0 long
- clamp: 96 draw calls, 1102260 tris, p95 16.7 ms, 0 long
- xray: 96 draw calls, 1102260 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 96 draw calls, 1102260 tris, p95 16.7 ms, 0 long
- m4-scope: 106 draw calls, 1418296 tris, p95 16.7 ms, 0 long
- m4-tools: 107 draw calls, 1420136 tris, p95 83.4 ms, 2 long
- m4-cautery: 98 draw calls, 1360632 tris, p95 16.7 ms, 0 long
- m4-staple: 104 draw calls, 1361736 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 97 draw calls, 977539 tris, p95 16.7 ms, 0 long
- heap 16.2 → 17.9 MB
- long frames 4 (max 133 ms), fps 46.8, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 68 calls / 715519 tris peak (complication 61 / 715379) · p95 16.8 ms · 89 long (max 167 ms) · heap 16 → 18.5 MB (15.3 %)
- practice run 2: 49 s · programs 55 → 55 · 65 calls / 715519 tris peak (complication 60 / 714884) · p95 16.8 ms · 97 long (max 167 ms) · heap 16.1 → 18.5 MB (14.3 %)
- practice run 3: 50 s · programs 55 → 55 · 65 calls / 715551 tris peak (complication 60 / 714884) · p95 16.8 ms · 103 long (max 233 ms) · heap 16.1 → 18.4 MB (14.2 %)
- practice heap: run 1 → 3 end -0.5 % (gate, budget < 10 %); per run 15.3 / 14.3 / 14.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T03:53:46.453Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 64 ms · ready 4114 ms · transfer 10.7 MB
- programs 55 → 55 · textures 115 (≈ 35 MB)
- tier benchmark 748 ms · high 7.3 ms/frame → high
- ready: 101 draw calls, 1477174 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1477174 tris, p95 16.8 ms, 0 long
- scope-step1: 58 draw calls, 1200561 tris, p95 16.7 ms, 0 long
- scope-step2: 46 draw calls, 663690 tris, p95 16.8 ms, 0 long
- scope-step3: 50 draw calls, 689562 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 643268 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 663348 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 636028 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 720674 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 718642 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 525779 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 525779 tris, p95 16.8 ms, 0 long
- outside: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1497169 tris, p95 16.7 ms, 0 long
- m4-scope: 107 draw calls, 1418297 tris, p95 16.7 ms, 0 long
- m4-tools: 107 draw calls, 1420136 tris, p95 16.7 ms, 1 long
- m4-cautery: 98 draw calls, 1360632 tris, p95 16.7 ms, 1 long
- m4-staple: 50 draw calls, 680341 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 977539 tris, p95 16.7 ms, 0 long
- heap 16.3 → 17.8 MB
- long frames 4 (max 100 ms), fps 46.5, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 49 s · programs 55 → 55 · 66 calls / 715519 tris peak (complication 59 / 714883) · p95 16.8 ms · 79 long (max 150 ms) · heap 16 → 18.4 MB (15.3 %)
- practice run 2: 49 s · programs 55 → 55 · 67 calls / 715519 tris peak (complication 60 / 714884) · p95 16.8 ms · 83 long (max 150 ms) · heap 16.1 → 18.5 MB (14.6 %)
- practice run 3: 49 s · programs 55 → 55 · 67 calls / 715519 tris peak (complication 59 / 714883) · p95 16.8 ms · 92 long (max 167 ms) · heap 16.1 → 18.4 MB (14.1 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.3 / 14.6 / 14.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T04:28:48.494Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 84 ms · ready 3478 ms · transfer 20.65 MB
- programs 66 → 66 · textures 136 (≈ 12.5 MB)
- ready: 95 draw calls, 1148966 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1543875 tris, p95 16.7 ms, 0 long
- scope-step1: 55 draw calls, 873826 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 731431 tris, p95 16.7 ms, 0 long
- scope-step3: 52 draw calls, 708185 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 698010 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 719050 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 690970 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 775423 tris, p95 16.7 ms, 0 long
- scope-step8: 63 draw calls, 774527 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 601765 tris, p95 16.7 ms, 0 long
- scope-rig: 37 draw calls, 602149 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- m4-scope: 104 draw calls, 1432924 tris, p95 16.7 ms, 0 long
- m4-tools: 108 draw calls, 1455253 tris, p95 16.7 ms, 0 long
- m4-cautery: 101 draw calls, 1449829 tris, p95 16.7 ms, 0 long
- m4-staple: 106 draw calls, 1437900 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 98 draw calls, 1021026 tris, p95 16.7 ms, 0 long
- heap 16.4 → 18 MB
- long frames 1 (max 67 ms), fps 59.5, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T04:31:23.440Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 128 ms · ready 3520 ms · transfer 25.35 MB
- programs 66 → 66 · textures 136 (≈ 35 MB)
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 732390 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 709144 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 698969 tris, p95 16.8 ms, 1 long
- scope-step5: 55 draw calls, 720009 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 691929 tris, p95 16.8 ms, 1 long
- scope-step7: 62 draw calls, 776382 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 775486 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602724 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 603108 tris, p95 16.8 ms, 0 long
- outside: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- olv: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 104 draw calls, 1434844 tris, p95 16.7 ms, 0 long
- m4-tools: 109 draw calls, 1459013 tris, p95 16.7 ms, 1 long
- m4-cautery: 99 draw calls, 1451364 tris, p95 16.8 ms, 1 long
- m4-staple: 105 draw calls, 1439819 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.3 → 18 MB
- long frames 6 (max 133 ms), fps 46.2, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T04:35:04.771Z PASS (headless real GPU (ANGLE/OpenGL), preset ultra, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 60 ms · ready 3497 ms · transfer 25.35 MB
- programs 66 → 66 · textures 136 (≈ 35 MB)
- ready: 101 draw calls, 1546114 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1546114 tris, p95 16.8 ms, 0 long
- scope-step1: 61 draw calls, 1270974 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 733671 tris, p95 16.7 ms, 0 long
- scope-step3: 52 draw calls, 710425 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 700249 tris, p95 16.7 ms, 1 long
- scope-step5: 55 draw calls, 721289 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 693210 tris, p95 16.8 ms, 0 long
- scope-step7: 62 draw calls, 777662 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 776766 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 604004 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 604388 tris, p95 16.7 ms, 1 long
- outside: 97 draw calls, 1171201 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1171201 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1566109 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1566109 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1566109 tris, p95 16.7 ms, 0 long
- m4-scope: 104 draw calls, 1437404 tris, p95 16.7 ms, 0 long
- m4-tools: 107 draw calls, 1459732 tris, p95 16.7 ms, 1 long
- m4-cautery: 50 draw calls, 726516 tris, p95 16.8 ms, 1 long
- m4-staple: 50 draw calls, 714122 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 97 draw calls, 1023265 tris, p95 16.7 ms, 0 long
- heap 16.4 → 18 MB
- long frames 5 (max 117 ms), fps 45.6, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T04:41:54.650Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 72 ms · ready 4332 ms · transfer 25.35 MB
- programs 66 → 66 · textures 136 (≈ 35 MB)
- tier benchmark 774 ms · high 7.4 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.8 ms, 0 long
- scope-step1: 55 draw calls, 874786 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732391 tris, p95 16.7 ms, 0 long
- scope-step3: 52 draw calls, 709145 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 698969 tris, p95 16.7 ms, 1 long
- scope-step5: 55 draw calls, 720009 tris, p95 16.8 ms, 0 long
- scope-step6: 56 draw calls, 691929 tris, p95 16.8 ms, 1 long
- scope-step7: 62 draw calls, 776382 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 775486 tris, p95 16.8 ms, 0 long
- scope-step9: 35 draw calls, 602724 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 603108 tris, p95 16.8 ms, 0 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- clamp: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- xray: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- m4-scope: 49 draw calls, 717620 tris, p95 16.7 ms, 0 long
- m4-tools: 51 draw calls, 727795 tris, p95 16.7 ms, 1 long
- m4-cautery: 98 draw calls, 1450980 tris, p95 16.7 ms, 1 long
- m4-staple: 105 draw calls, 1439819 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.4 → 18 MB
- long frames 6 (max 133 ms), fps 44.4, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T04:53:11.490Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 100 ms · ready 3813 ms · transfer 25.35 MB
- programs 65 → 65 · textures 133 (≈ 86 MB)
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 732390 tris, p95 16.7 ms, 0 long
- scope-step3: 52 draw calls, 709145 tris, p95 16.8 ms, 0 long
- scope-step4: 54 draw calls, 698969 tris, p95 16.7 ms, 0 long
- scope-step5: 55 draw calls, 720009 tris, p95 16.8 ms, 1 long
- scope-step6: 55 draw calls, 690969 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 776382 tris, p95 16.7 ms, 0 long
- scope-step8: 62 draw calls, 775486 tris, p95 16.8 ms, 0 long
- scope-step9: 35 draw calls, 602724 tris, p95 16.8 ms, 0 long
- scope-rig: 35 draw calls, 602724 tris, p95 16.8 ms, 0 long
- outside: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 49 draw calls, 717620 tris, p95 16.7 ms, 0 long
- m4-tools: 107 draw calls, 1458052 tris, p95 16.7 ms, 1 long
- m4-cautery: 49 draw calls, 725235 tris, p95 16.7 ms, 1 long
- m4-staple: 105 draw calls, 1439819 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 98 draw calls, 1021986 tris, p95 16.8 ms, 0 long
- heap 16.5 → 18.2 MB
- long frames 5 (max 133 ms), fps 44.4, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T04:53:53.953Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 120 ms · ready 3479 ms · transfer 20.66 MB
- programs 65 → 65 · textures 133 (≈ 34.2 MB)
- ready: 101 draw calls, 1543874 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1543874 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1268733 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 731430 tris, p95 16.7 ms, 0 long
- scope-step3: 52 draw calls, 708185 tris, p95 16.8 ms, 0 long
- scope-step4: 55 draw calls, 698010 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 719050 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 690970 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 775423 tris, p95 16.8 ms, 0 long
- scope-step8: 63 draw calls, 774527 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 601765 tris, p95 16.7 ms, 0 long
- scope-rig: 37 draw calls, 602149 tris, p95 16.8 ms, 0 long
- outside: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1168961 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- m4-scope: 49 draw calls, 716660 tris, p95 16.7 ms, 0 long
- m4-tools: 108 draw calls, 1456133 tris, p95 16.7 ms, 0 long
- m4-cautery: 101 draw calls, 1449829 tris, p95 16.7 ms, 0 long
- m4-staple: 106 draw calls, 1437900 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 98 draw calls, 1021026 tris, p95 16.7 ms, 0 long
- heap 16.6 → 18.3 MB
- long frames 1 (max 67 ms), fps 60, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T05:00:19.793Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 108 ms · ready 4165 ms · transfer 25.5 MB
- programs 65 → 65 · textures 133 (≈ 86 MB)
- tier benchmark 612 ms · high 7.6 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 55 draw calls, 874786 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732391 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 707417 tris, p95 16.8 ms, 0 long
- scope-step4: 53 draw calls, 697241 tris, p95 16.7 ms, 1 long
- scope-step5: 57 draw calls, 720618 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 692409 tris, p95 16.7 ms, 1 long
- scope-step7: 64 draw calls, 777450 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 776682 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602724 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 603108 tris, p95 16.7 ms, 1 long
- outside: 97 draw calls, 1169921 tris, p95 16.8 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 109 draw calls, 1437885 tris, p95 16.7 ms, 0 long
- m4-tools: 112 draw calls, 1460086 tris, p95 16.8 ms, 1 long
- m4-cautery: 99 draw calls, 1451364 tris, p95 16.8 ms, 0 long
- m4-staple: 106 draw calls, 1439820 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.7 → 18.4 MB
- long frames 6 (max 133 ms), fps 42.6, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T05:16:45.484Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 64 ms · ready 4167 ms · transfer 25.5 MB
- programs 65 → 65 · textures 133 (≈ 98 MB)
- tier benchmark 644 ms · high 8.1 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 732390 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 707417 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 697241 tris, p95 16.7 ms, 1 long
- scope-step5: 56 draw calls, 720617 tris, p95 16.8 ms, 1 long
- scope-step6: 56 draw calls, 692409 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 777450 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 776682 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602724 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 603108 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 109 draw calls, 1437885 tris, p95 16.7 ms, 0 long
- m4-tools: 53 draw calls, 729235 tris, p95 16.7 ms, 1 long
- m4-cautery: 100 draw calls, 1451748 tris, p95 16.8 ms, 1 long
- m4-staple: 105 draw calls, 1439819 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.8 → 18.5 MB
- long frames 6 (max 117 ms), fps 44.7, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T05:22:35.620Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 64 ms · ready 3581 ms · transfer 25.5 MB
- programs 65 → 65 · textures 133 (≈ 98 MB)
- ready: 95 draw calls, 1149926 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.8 ms, 0 long
- scope-step1: 54 draw calls, 874785 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 732390 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 707417 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 697241 tris, p95 16.8 ms, 1 long
- scope-step5: 57 draw calls, 720618 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 692409 tris, p95 16.7 ms, 1 long
- scope-step7: 65 draw calls, 777578 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 776682 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602724 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 603108 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- clamp: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 109 draw calls, 1437885 tris, p95 16.8 ms, 0 long
- m4-tools: 108 draw calls, 1459001 tris, p95 16.8 ms, 1 long
- m4-cautery: 99 draw calls, 1451364 tris, p95 16.7 ms, 1 long
- m4-staple: 105 draw calls, 1439819 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.7 → 18.5 MB
- long frames 6 (max 133 ms), fps 44.2, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T05:23:54.079Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 72 ms · ready 3461 ms · transfer 20.8 MB
- programs 65 → 65 · textures 133 (≈ 46.2 MB)
- ready: 101 draw calls, 1543874 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1543874 tris, p95 16.8 ms, 0 long
- scope-step1: 60 draw calls, 1268733 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 731430 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 706457 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 696282 tris, p95 16.7 ms, 0 long
- scope-step5: 57 draw calls, 719658 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 691450 tris, p95 16.8 ms, 0 long
- scope-step7: 65 draw calls, 776491 tris, p95 16.8 ms, 0 long
- scope-step8: 66 draw calls, 775723 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 601765 tris, p95 16.7 ms, 0 long
- scope-rig: 37 draw calls, 602149 tris, p95 16.7 ms, 0 long
- outside: 97 draw calls, 1168961 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1563869 tris, p95 16.8 ms, 0 long
- clamp: 103 draw calls, 1563869 tris, p95 16.8 ms, 0 long
- xray: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- m4-scope: 109 draw calls, 1435965 tris, p95 16.7 ms, 0 long
- m4-tools: 111 draw calls, 1459418 tris, p95 16.7 ms, 0 long
- m4-cautery: 100 draw calls, 1449445 tris, p95 16.7 ms, 0 long
- m4-staple: 51 draw calls, 711883 tris, p95 16.8 ms, 0 long
- m4-outside-hands: 98 draw calls, 1021026 tris, p95 16.7 ms, 0 long
- heap 16.8 → 18.5 MB
- long frames 1 (max 67 ms), fps 60, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T05:33:54.059Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 108 ms · ready 3549 ms · transfer 25.5 MB
- programs 65 → 65 · textures 131 (≈ 98.4 MB)
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.8 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 732390 tris, p95 16.7 ms, 0 long
- scope-step3: 50 draw calls, 707416 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 697241 tris, p95 16.7 ms, 1 long
- scope-step5: 56 draw calls, 720617 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 692537 tris, p95 16.8 ms, 1 long
- scope-step7: 64 draw calls, 777450 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 776682 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602724 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 603108 tris, p95 16.7 ms, 0 long
- outside: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- clamp: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- m4-scope: 109 draw calls, 1437885 tris, p95 16.7 ms, 0 long
- m4-tools: 110 draw calls, 1461337 tris, p95 16.7 ms, 1 long
- m4-cautery: 99 draw calls, 1451364 tris, p95 16.7 ms, 1 long
- m4-staple: 105 draw calls, 1439819 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.8 → 18.5 MB
- long frames 5 (max 117 ms), fps 45, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T05:34:45.706Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 72 ms · ready 3769 ms · transfer 20.8 MB
- programs 65 → 65 · textures 131 (≈ 46.7 MB)
- ready: 101 draw calls, 1543874 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1543874 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1268733 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 731430 tris, p95 16.7 ms, 0 long
- scope-step3: 50 draw calls, 706456 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 696281 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 719657 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 691449 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 776490 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 775722 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 601764 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 601764 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1563868 tris, p95 16.7 ms, 0 long
- olv: 96 draw calls, 1168960 tris, p95 16.7 ms, 0 long
- clamp: 102 draw calls, 1563868 tris, p95 16.7 ms, 0 long
- xray: 102 draw calls, 1563868 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 102 draw calls, 1563868 tris, p95 16.7 ms, 0 long
- m4-scope: 108 draw calls, 1435964 tris, p95 16.7 ms, 0 long
- m4-tools: 111 draw calls, 1458165 tris, p95 16.8 ms, 0 long
- m4-cautery: 50 draw calls, 724659 tris, p95 16.8 ms, 0 long
- m4-staple: 105 draw calls, 1437899 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 97 draw calls, 1021025 tris, p95 16.7 ms, 0 long
- heap 16.8 → 18.5 MB
- long frames 1 (max 67 ms), fps 60, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T05:37:50.784Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 72 ms · ready 4346 ms · transfer 25.5 MB
- programs 65 → 65 · textures 131 (≈ 98.4 MB)
- tier benchmark 796 ms · high 8.0 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732391 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 707417 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 697241 tris, p95 16.7 ms, 1 long
- scope-step5: 56 draw calls, 720617 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 692409 tris, p95 16.7 ms, 1 long
- scope-step7: 64 draw calls, 777450 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 776682 tris, p95 16.8 ms, 0 long
- scope-step9: 35 draw calls, 602724 tris, p95 16.8 ms, 0 long
- scope-rig: 36 draw calls, 603108 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 109 draw calls, 1437885 tris, p95 16.7 ms, 0 long
- m4-tools: 111 draw calls, 1461509 tris, p95 16.7 ms, 1 long
- m4-cautery: 99 draw calls, 1451364 tris, p95 16.8 ms, 1 long
- m4-staple: 105 draw calls, 1439819 tris, p95 33.3 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.8 → 18.5 MB
- long frames 6 (max 117 ms), fps 45, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T05:39:04.815Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 112 ms · ready 4231 ms · transfer 25.5 MB
- programs 65 → 65 · textures 131 (≈ 98.4 MB)
- tier benchmark 647 ms · high 8.0 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.8 ms, 0 long
- scope-step2: 48 draw calls, 732391 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 707417 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 697241 tris, p95 16.8 ms, 0 long
- scope-step5: 56 draw calls, 720617 tris, p95 16.8 ms, 1 long
- scope-step6: 56 draw calls, 692409 tris, p95 16.7 ms, 0 long
- scope-step7: 65 draw calls, 777578 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 776682 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602724 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 603108 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 109 draw calls, 1437885 tris, p95 16.7 ms, 0 long
- m4-tools: 110 draw calls, 1461337 tris, p95 16.8 ms, 1 long
- m4-cautery: 98 draw calls, 1450980 tris, p95 16.8 ms, 1 long
- m4-staple: 105 draw calls, 1439819 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.8 → 18.6 MB
- long frames 4 (max 117 ms), fps 46.2, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T06:05:06.151Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 64 ms · ready 4632 ms · transfer 25.5 MB
- programs 65 → 65 · textures 131 (≈ 98.4 MB)
- tier benchmark 759 ms · high 7.5 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 54 draw calls, 874785 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 732390 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 707417 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 697241 tris, p95 16.8 ms, 1 long
- scope-step5: 56 draw calls, 720617 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 692537 tris, p95 16.8 ms, 0 long
- scope-step7: 65 draw calls, 777578 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 776682 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602724 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 603108 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- clamp: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- xray: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- m4-scope: 109 draw calls, 1437885 tris, p95 16.7 ms, 0 long
- m4-tools: 112 draw calls, 1461337 tris, p95 16.7 ms, 1 long
- m4-cautery: 50 draw calls, 725619 tris, p95 16.7 ms, 1 long
- m4-staple: 52 draw calls, 725923 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.9 → 18.7 MB
- long frames 5 (max 100 ms), fps 41.4, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T06:14:39.077Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 72 ms · ready 4168 ms · transfer 25.5 MB
- programs 65 → 65 · textures 131 (≈ 98.4 MB)
- tier benchmark 570 ms · high 7.6 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 732390 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 707417 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 697193 tris, p95 16.8 ms, 0 long
- scope-step5: 56 draw calls, 720569 tris, p95 16.8 ms, 1 long
- scope-step6: 56 draw calls, 692313 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 777448 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 776680 tris, p95 16.8 ms, 0 long
- scope-step9: 35 draw calls, 602676 tris, p95 16.8 ms, 0 long
- scope-rig: 36 draw calls, 603060 tris, p95 16.8 ms, 0 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- m4-scope: 109 draw calls, 1450917 tris, p95 16.7 ms, 0 long
- m4-tools: 110 draw calls, 1461337 tris, p95 16.7 ms, 1 long
- m4-cautery: 49 draw calls, 725235 tris, p95 16.7 ms, 0 long
- m4-staple: 105 draw calls, 1439819 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.9 → 18.6 MB
- long frames 4 (max 133 ms), fps 46.2, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T06:18:30.835Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 1 practice runs (PA01→PA33 + 1 complication))
- FCP 72 ms · ready 3588 ms · transfer 20.8 MB
- programs 65 → 65 · textures 131 (≈ 46.7 MB)
- ready: 101 draw calls, 1543874 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1543874 tris, p95 16.8 ms, 0 long
- scope-step1: 60 draw calls, 1268733 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 731430 tris, p95 16.8 ms, 0 long
- scope-step3: 51 draw calls, 706457 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 696234 tris, p95 16.8 ms, 0 long
- scope-step5: 57 draw calls, 719610 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 691354 tris, p95 16.7 ms, 0 long
- scope-step7: 66 draw calls, 776617 tris, p95 16.7 ms, 0 long
- scope-step8: 66 draw calls, 775721 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 601717 tris, p95 16.8 ms, 0 long
- scope-rig: 37 draw calls, 602101 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- m4-scope: 109 draw calls, 1435965 tris, p95 16.7 ms, 0 long
- m4-tools: 111 draw calls, 1459418 tris, p95 16.7 ms, 0 long
- m4-cautery: 51 draw calls, 724660 tris, p95 16.7 ms, 0 long
- m4-staple: 106 draw calls, 1437900 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 98 draw calls, 1021026 tris, p95 16.7 ms, 0 long
- heap 16.9 → 18.7 MB
- long frames 1 (max 67 ms), fps 60, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 65 → 65 · 70 calls / 771618 tris peak (complication 63 / 767164) · p95 16.8 ms · 6 long (max 67 ms) · heap 16.7 → 19.2 MB (15.2 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T06:22:26.486Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 1 practice runs (PA01→PA33 + 1 complication))
- FCP 64 ms · ready 3602 ms · transfer 25.5 MB
- programs 65 → 65 · textures 131 (≈ 98.4 MB)
- ready: 101 draw calls, 1544834 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 732390 tris, p95 16.7 ms, 0 long
- scope-step3: 50 draw calls, 707416 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 697193 tris, p95 16.7 ms, 1 long
- scope-step5: 57 draw calls, 720570 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 692441 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 777448 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 776680 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602676 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 603060 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- m4-scope: 109 draw calls, 1437885 tris, p95 16.7 ms, 0 long
- m4-tools: 111 draw calls, 1461509 tris, p95 16.8 ms, 1 long
- m4-cautery: 99 draw calls, 1451364 tris, p95 16.7 ms, 1 long
- m4-staple: 105 draw calls, 1439819 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 98 draw calls, 1021986 tris, p95 16.7 ms, 0 long
- heap 16.9 → 18.6 MB
- long frames 4 (max 133 ms), fps 45.9, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 50 s · programs 65 → 65 · 69 calls / 772578 tris peak (complication 63 / 768124) · p95 16.8 ms · 96 long (max 167 ms) · heap 16.7 → 19.2 MB (15.2 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T06:24:26.541Z PASS (headless real GPU (ANGLE/OpenGL), preset high, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 1 practice runs (PA01→PA33 + 1 complication))
- FCP 112 ms · ready 3647 ms · transfer 25.5 MB
- programs 65 → 65 · textures 131 (≈ 98.4 MB)
- ready: 101 draw calls, 1546114 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1546114 tris, p95 16.8 ms, 0 long
- scope-step1: 60 draw calls, 1270973 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 733670 tris, p95 16.7 ms, 0 long
- scope-step3: 50 draw calls, 708696 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 698473 tris, p95 16.8 ms, 1 long
- scope-step5: 57 draw calls, 721850 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 693593 tris, p95 16.8 ms, 1 long
- scope-step7: 64 draw calls, 778728 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 777960 tris, p95 16.8 ms, 0 long
- scope-step9: 35 draw calls, 603956 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 604340 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1566108 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1566109 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1171201 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1566109 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1566109 tris, p95 16.7 ms, 0 long
- m4-scope: 110 draw calls, 1453478 tris, p95 16.8 ms, 0 long
- m4-tools: 112 draw calls, 1463897 tris, p95 16.8 ms, 1 long
- m4-cautery: 50 draw calls, 726899 tris, p95 16.8 ms, 1 long
- m4-staple: 105 draw calls, 1442379 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 97 draw calls, 1023265 tris, p95 16.7 ms, 0 long
- heap 16.9 → 18.6 MB
- long frames 5 (max 117 ms), fps 46.5, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 50 s · programs 65 → 65 · 69 calls / 773649 tris peak (complication 60 / 768137) · p95 16.8 ms · 94 long (max 183 ms) · heap 16.7 → 19.2 MB (15.2 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T06:26:44.785Z PASS (headless real GPU (ANGLE/OpenGL), preset ultra, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 1 practice runs (PA01→PA33 + 1 complication))
- FCP 120 ms · ready 3624 ms · transfer 25.5 MB
- programs 65 → 65 · textures 131 (≈ 98.4 MB)
- ready: 101 draw calls, 1546114 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1546114 tris, p95 16.8 ms, 0 long
- scope-step1: 60 draw calls, 1270973 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 733670 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 708697 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 698473 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 721849 tris, p95 16.7 ms, 1 long
- scope-step6: 56 draw calls, 693593 tris, p95 16.7 ms, 0 long
- scope-step7: 64 draw calls, 778728 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 777960 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 603957 tris, p95 16.7 ms, 0 long
- scope-rig: 37 draw calls, 604341 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1566108 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1566109 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1566109 tris, p95 16.8 ms, 0 long
- xray: 97 draw calls, 1171201 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1566109 tris, p95 16.7 ms, 0 long
- m4-scope: 109 draw calls, 1440445 tris, p95 16.7 ms, 0 long
- m4-tools: 110 draw calls, 1463897 tris, p95 16.7 ms, 1 long
- m4-cautery: 49 draw calls, 726515 tris, p95 16.7 ms, 1 long
- m4-staple: 105 draw calls, 1442379 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1023265 tris, p95 16.8 ms, 0 long
- heap 16.9 → 18.6 MB
- long frames 5 (max 133 ms), fps 46.2, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 50 s · programs 65 → 65 · 69 calls / 773858 tris peak (complication 63 / 769404) · p95 16.8 ms · 97 long (max 200 ms) · heap 16.7 → 19.2 MB (15.2 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T06:52:04.990Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 76 ms · ready 4296 ms · transfer 25.5 MB
- programs 65 → 65 · textures 131 (≈ 98.4 MB)
- tier benchmark 646 ms · high 8.1 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732391 tris, p95 16.8 ms, 0 long
- scope-step3: 51 draw calls, 707417 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 697193 tris, p95 16.8 ms, 1 long
- scope-step5: 57 draw calls, 720570 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 692313 tris, p95 16.8 ms, 1 long
- scope-step7: 64 draw calls, 777448 tris, p95 16.8 ms, 0 long
- scope-step8: 65 draw calls, 776680 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 602677 tris, p95 16.8 ms, 0 long
- scope-rig: 37 draw calls, 603061 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1564828 tris, p95 16.8 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 110 draw calls, 1450918 tris, p95 16.7 ms, 0 long
- m4-tools: 110 draw calls, 1461337 tris, p95 16.8 ms, 1 long
- m4-cautery: 99 draw calls, 1451364 tris, p95 16.7 ms, 1 long
- m4-staple: 105 draw calls, 1439819 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.8 ms, 0 long
- heap 16.9 → 18.6 MB
- long frames 6 (max 117 ms), fps 46.2, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T06:52:43.934Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 112 ms · ready 4273 ms · transfer 25.5 MB
- programs 65 → 65 · textures 131 (≈ 98.4 MB)
- tier benchmark 649 ms · high 7.9 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 732390 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 707417 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 697193 tris, p95 16.7 ms, 1 long
- scope-step5: 56 draw calls, 720569 tris, p95 16.8 ms, 0 long
- scope-step6: 56 draw calls, 692313 tris, p95 16.8 ms, 1 long
- scope-step7: 64 draw calls, 777448 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 776680 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602676 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 603060 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- clamp: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- xray: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 96 draw calls, 1169920 tris, p95 16.7 ms, 0 long
- m4-scope: 52 draw calls, 718816 tris, p95 16.8 ms, 0 long
- m4-tools: 53 draw calls, 729235 tris, p95 16.8 ms, 1 long
- m4-cautery: 49 draw calls, 725235 tris, p95 16.7 ms, 1 long
- m4-staple: 105 draw calls, 1439819 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 17.5 → 18.6 MB
- long frames 6 (max 117 ms), fps 45, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T06:56:53.312Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 76 ms · ready 4528 ms · transfer 25.5 MB
- programs 65 → 65 · textures 131 (≈ 98.4 MB)
- tier benchmark 858 ms · high 10.0 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732391 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 707417 tris, p95 16.8 ms, 0 long
- scope-step4: 53 draw calls, 697193 tris, p95 16.7 ms, 1 long
- scope-step5: 56 draw calls, 720569 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 692313 tris, p95 16.7 ms, 1 long
- scope-step7: 64 draw calls, 777448 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 776680 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602676 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 603060 tris, p95 16.7 ms, 0 long
- outside: 96 draw calls, 1169920 tris, p95 16.8 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- xray: 97 draw calls, 1169921 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 110 draw calls, 1450918 tris, p95 16.7 ms, 0 long
- m4-tools: 111 draw calls, 1460085 tris, p95 16.8 ms, 1 long
- m4-cautery: 49 draw calls, 725235 tris, p95 16.7 ms, 0 long
- m4-staple: 105 draw calls, 1439819 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.9 → 18.6 MB
- long frames 5 (max 100 ms), fps 47.1, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 50 s · programs 65 → 65 · 69 calls / 773858 tris peak (complication 63 / 769404) · p95 16.8 ms · 99 long (max 183 ms) · heap 16.7 → 19.2 MB (15.4 %)
- practice run 2: 50 s · programs 65 → 65 · 69 calls / 774731 tris peak (complication 63 / 769404) · p95 16.8 ms · 99 long (max 200 ms) · heap 16.8 → 19.2 MB (14.3 %)
- practice run 3: 50 s · programs 65 → 65 · 69 calls / 773652 tris peak (complication 63 / 769404) · p95 16.8 ms · 96 long (max 183 ms) · heap 16.8 → 19.2 MB (14.3 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.4 / 14.3 / 14.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T07:02:37.996Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 76 ms · ready 5461 ms · transfer 25.5 MB
- programs 65 → 65 · textures 131 (≈ 98.4 MB)
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 732390 tris, p95 16.7 ms, 0 long
- scope-step3: 50 draw calls, 707416 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 697193 tris, p95 16.8 ms, 1 long
- scope-step5: 57 draw calls, 720570 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 692313 tris, p95 16.7 ms, 1 long
- scope-step7: 65 draw calls, 777576 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 776680 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602676 tris, p95 16.8 ms, 0 long
- scope-rig: 36 draw calls, 603060 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- xray: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- m4-scope: 109 draw calls, 1437885 tris, p95 16.7 ms, 0 long
- m4-tools: 110 draw calls, 1461337 tris, p95 16.8 ms, 1 long
- m4-cautery: 99 draw calls, 1451364 tris, p95 16.8 ms, 1 long
- m4-staple: 50 draw calls, 712842 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 98 draw calls, 1021986 tris, p95 16.7 ms, 0 long
- heap 16.9 → 18.6 MB
- long frames 6 (max 117 ms), fps 44.7, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T07:03:20.614Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 64 ms · ready 3514 ms · transfer 20.8 MB
- programs 65 → 65 · textures 131 (≈ 46.7 MB)
- ready: 101 draw calls, 1543874 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1543874 tris, p95 16.8 ms, 0 long
- scope-step1: 60 draw calls, 1268733 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 731430 tris, p95 16.7 ms, 0 long
- scope-step3: 52 draw calls, 709048 tris, p95 16.8 ms, 0 long
- scope-step4: 54 draw calls, 696617 tris, p95 16.8 ms, 0 long
- scope-step5: 59 draw calls, 720581 tris, p95 16.8 ms, 0 long
- scope-step6: 57 draw calls, 691481 tris, p95 16.7 ms, 0 long
- scope-step7: 65 draw calls, 776616 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 775720 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 601716 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 602100 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1563868 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1459802 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1460186 tris, p95 16.7 ms, 0 long
- m4-cautery: 101 draw calls, 1449829 tris, p95 16.7 ms, 0 long
- m4-staple: 109 draw calls, 1451365 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 98 draw calls, 1021026 tris, p95 16.7 ms, 0 long
- heap 16.9 → 18.7 MB
- long frames 1 (max 67 ms), fps 60, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T07:54:17.656Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 64 ms · ready 3706 ms · transfer 25.5 MB
- programs 67 → 67 · textures 131 (≈ 98.4 MB)
- ready: 101 draw calls, 1544834 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 54 draw calls, 874785 tris, p95 16.7 ms, 0 long
- scope-step2: 47 draw calls, 732390 tris, p95 16.7 ms, 0 long
- scope-step3: 51 draw calls, 709624 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 697577 tris, p95 16.7 ms, 0 long
- scope-step5: 59 draw calls, 721541 tris, p95 16.7 ms, 1 long
- scope-step6: 57 draw calls, 692441 tris, p95 16.8 ms, 0 long
- scope-step7: 65 draw calls, 777576 tris, p95 16.7 ms, 0 long
- scope-step8: 66 draw calls, 777553 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602676 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 603060 tris, p95 16.7 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.7 ms, 0 long
- m4-tools: 112 draw calls, 1461849 tris, p95 16.7 ms, 1 long
- m4-cautery: 49 draw calls, 725235 tris, p95 16.8 ms, 1 long
- m4-staple: 107 draw calls, 1452900 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 17 → 18.7 MB
- long frames 6 (max 167 ms), fps 39.8, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T07:57:14.061Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 112 ms · ready 3565 ms · transfer 20.81 MB
- programs 67 → 67 · textures 131 (≈ 46.7 MB)
- ready: 101 draw calls, 1543874 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1543874 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1268733 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 731814 tris, p95 16.7 ms, 0 long
- scope-step3: 52 draw calls, 709048 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 696617 tris, p95 16.7 ms, 0 long
- scope-step5: 59 draw calls, 720581 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 691481 tris, p95 16.7 ms, 0 long
- scope-step7: 65 draw calls, 776616 tris, p95 16.7 ms, 0 long
- scope-step8: 66 draw calls, 775721 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 601717 tris, p95 16.8 ms, 0 long
- scope-rig: 37 draw calls, 602101 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1563869 tris, p95 16.8 ms, 0 long
- clamp: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1459802 tris, p95 16.7 ms, 0 long
- m4-tools: 114 draw calls, 1460346 tris, p95 16.7 ms, 0 long
- m4-cautery: 101 draw calls, 1449829 tris, p95 16.7 ms, 0 long
- m4-staple: 109 draw calls, 1451365 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 98 draw calls, 1021026 tris, p95 16.7 ms, 0 long
- heap 17 → 18.7 MB
- long frames 1 (max 67 ms), fps 60, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T08:10:09.149Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 72 ms · ready 4284 ms · transfer 25.5 MB
- programs 67 → 67 · textures 131 (≈ 98.4 MB)
- tier benchmark 645 ms · high 7.3 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732774 tris, p95 16.7 ms, 0 long
- scope-step3: 52 draw calls, 710008 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 697577 tris, p95 16.8 ms, 1 long
- scope-step5: 59 draw calls, 721541 tris, p95 16.7 ms, 1 long
- scope-step6: 57 draw calls, 692441 tris, p95 16.8 ms, 1 long
- scope-step7: 65 draw calls, 777576 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 776680 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602676 tris, p95 16.8 ms, 0 long
- scope-rig: 37 draw calls, 603061 tris, p95 16.7 ms, 1 long
- outside: 96 draw calls, 1169920 tris, p95 16.7 ms, 0 long
- olv: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.7 ms, 0 long
- m4-tools: 115 draw calls, 1462821 tris, p95 16.7 ms, 1 long
- m4-cautery: 100 draw calls, 1451748 tris, p95 16.7 ms, 1 long
- m4-staple: 108 draw calls, 1453284 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 17 → 18.8 MB
- long frames 8 (max 150 ms), fps 40.2, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 67 → 67 · 69 calls / 774859 tris peak (complication 63 / 769404) · p95 16.8 ms · 102 long (max 217 ms) · heap 16.7 → 19.3 MB (15.2 %)
- practice run 2: 50 s · programs 67 → 67 · 69 calls / 773858 tris peak (complication 64 / 769405) · p95 16.8 ms · 101 long (max 200 ms) · heap 16.8 → 19.3 MB (14.3 %)
- practice run 3: 51 s · programs 67 → 67 · 69 calls / 774859 tris peak (complication 63 / 769404) · p95 16.8 ms · 98 long (max 200 ms) · heap 16.9 → 19.3 MB (14.3 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.2 / 14.3 / 14.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T08:25:58.646Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 64 ms · ready 4623 ms · transfer 25.51 MB
- programs 67 → 67 · textures 131 (≈ 98.4 MB)
- tier benchmark 845 ms · high 7.6 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.8 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 697577 tris, p95 16.7 ms, 1 long
- scope-step5: 59 draw calls, 721541 tris, p95 16.8 ms, 1 long
- scope-step6: 57 draw calls, 692441 tris, p95 16.7 ms, 0 long
- scope-step7: 65 draw calls, 777576 tris, p95 16.8 ms, 1 long
- scope-step8: 65 draw calls, 776680 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602676 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 603060 tris, p95 16.8 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- olv: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- m4-scope: 54 draw calls, 729620 tris, p95 16.8 ms, 0 long
- m4-tools: 115 draw calls, 1462821 tris, p95 16.7 ms, 1 long
- m4-cautery: 50 draw calls, 725619 tris, p95 16.8 ms, 1 long
- m4-staple: 53 draw calls, 726307 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 17.1 → 18.8 MB
- long frames 8 (max 217 ms), fps 35.8, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T08:31:27.414Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 112 ms · ready 4571 ms · transfer 25.51 MB
- programs 67 → 67 · textures 131 (≈ 98.4 MB)
- tier benchmark 700 ms · high 7.5 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.8 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 697577 tris, p95 16.7 ms, 1 long
- scope-step5: 59 draw calls, 721541 tris, p95 16.7 ms, 1 long
- scope-step6: 57 draw calls, 692441 tris, p95 16.7 ms, 1 long
- scope-step7: 64 draw calls, 777448 tris, p95 16.8 ms, 1 long
- scope-step8: 65 draw calls, 776680 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602676 tris, p95 16.8 ms, 1 long
- scope-rig: 36 draw calls, 603060 tris, p95 16.7 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.7 ms, 0 long
- m4-tools: 115 draw calls, 1462438 tris, p95 16.7 ms, 1 long
- m4-cautery: 50 draw calls, 725619 tris, p95 16.7 ms, 1 long
- m4-staple: 53 draw calls, 726307 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 98 draw calls, 1021986 tris, p95 16.7 ms, 0 long
- heap 17 → 18.8 MB
- long frames 10 (max 200 ms), fps 35.8, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 67 → 67 · 69 calls / 773490 tris peak (complication 63 / 769404) · p95 100 ms · 133 long (max 200 ms) · heap 16.8 → 19.3 MB (15.2 %)
- practice run 2: 51 s · programs 67 → 67 · 69 calls / 773652 tris peak (complication 63 / 769404) · p95 83.4 ms · 129 long (max 233 ms) · heap 17 → 19.4 MB (14.4 %)
- practice run 3: 52 s · programs 67 → 67 · 69 calls / 773858 tris peak (complication 63 / 769404) · p95 83.3 ms · 123 long (max 217 ms) · heap 16.9 → 19.3 MB (14 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.2 / 14.4 / 14 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T08:39:57.745Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 92 ms · ready 4928 ms · transfer 25.51 MB
- programs 67 → 67 · textures 131 (≈ 98.4 MB)
- tier benchmark 958 ms · high 7.8 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732774 tris, p95 16.7 ms, 0 long
- scope-step3: 52 draw calls, 710008 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 697577 tris, p95 16.7 ms, 1 long
- scope-step5: 59 draw calls, 721541 tris, p95 16.7 ms, 1 long
- scope-step6: 57 draw calls, 692441 tris, p95 16.7 ms, 1 long
- scope-step7: 66 draw calls, 777577 tris, p95 16.8 ms, 0 long
- scope-step8: 66 draw calls, 777553 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 602676 tris, p95 16.7 ms, 0 long
- scope-rig: 37 draw calls, 603061 tris, p95 16.7 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1169921 tris, p95 16.8 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.8 ms, 0 long
- m4-tools: 114 draw calls, 1462437 tris, p95 16.7 ms, 1 long
- m4-cautery: 50 draw calls, 725619 tris, p95 16.7 ms, 1 long
- m4-staple: 108 draw calls, 1453284 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.8 → 18.5 MB
- long frames 8 (max 183 ms), fps 34, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 67 → 67 · 69 calls / 773858 tris peak (complication 63 / 769404) · p95 99.9 ms · 126 long (max 233 ms) · heap 16.5 → 19.1 MB (15.5 %)
- practice run 2: 51 s · programs 67 → 67 · 69 calls / 773927 tris peak (complication 63 / 769404) · p95 83.3 ms · 120 long (max 217 ms) · heap 16.7 → 19.2 MB (15.1 %)
- practice run 3: 51 s · programs 67 → 67 · 69 calls / 773652 tris peak (complication 63 / 769404) · p95 83.3 ms · 119 long (max 217 ms) · heap 16.7 → 19.1 MB (14.4 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.5 / 15.1 / 14.4 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T08:41:26.526Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 84 ms · ready 5476 ms · transfer 25.51 MB
- programs 67 → 67 · textures 131 (≈ 98.4 MB)
- ready: 101 draw calls, 1544834 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.8 ms, 0 long
- scope-step2: 48 draw calls, 732774 tris, p95 16.7 ms, 0 long
- scope-step3: 52 draw calls, 710008 tris, p95 16.8 ms, 0 long
- scope-step4: 55 draw calls, 697578 tris, p95 16.8 ms, 1 long
- scope-step5: 59 draw calls, 721541 tris, p95 16.7 ms, 0 long
- scope-step6: 57 draw calls, 692441 tris, p95 16.8 ms, 1 long
- scope-step7: 65 draw calls, 777576 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 776680 tris, p95 16.8 ms, 1 long
- scope-step9: 35 draw calls, 602676 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 603060 tris, p95 16.8 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.7 ms, 0 long
- m4-tools: 56 draw calls, 730335 tris, p95 16.7 ms, 1 long
- m4-cautery: 50 draw calls, 725619 tris, p95 16.7 ms, 1 long
- m4-staple: 108 draw calls, 1453284 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.8 ms, 0 long
- heap 16.7 → 18.5 MB
- long frames 8 (max 183 ms), fps 36, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T08:50:37.826Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 68 ms · ready 3890 ms · transfer 20.81 MB
- programs 67 → 67 · textures 131 (≈ 46.7 MB)
- ready: 102 draw calls, 1543875 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1543875 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1268734 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 731815 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 709049 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 696618 tris, p95 16.7 ms, 0 long
- scope-step5: 60 draw calls, 720582 tris, p95 16.7 ms, 0 long
- scope-step6: 58 draw calls, 691482 tris, p95 16.7 ms, 0 long
- scope-step7: 66 draw calls, 776617 tris, p95 16.7 ms, 0 long
- scope-step8: 66 draw calls, 775721 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 601717 tris, p95 16.8 ms, 0 long
- scope-rig: 37 draw calls, 602101 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1563869 tris, p95 16.8 ms, 0 long
- olv: 103 draw calls, 1563869 tris, p95 16.8 ms, 0 long
- clamp: 97 draw calls, 1168961 tris, p95 16.8 ms, 0 long
- xray: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 97 draw calls, 1168961 tris, p95 16.7 ms, 0 long
- m4-scope: 54 draw calls, 728660 tris, p95 16.7 ms, 0 long
- m4-tools: 115 draw calls, 1460518 tris, p95 16.8 ms, 0 long
- m4-cautery: 101 draw calls, 1449829 tris, p95 16.7 ms, 0 long
- m4-staple: 109 draw calls, 1451365 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 98 draw calls, 1021026 tris, p95 16.7 ms, 0 long
- heap 16.8 → 18.5 MB
- long frames 1 (max 83 ms), fps 60, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T09:05:13.305Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 124 ms · ready 4850 ms · transfer 25.51 MB
- programs 67 → 67 · textures 131 (≈ 98.4 MB)
- tier benchmark 731 ms · high 7.3 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.8 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662427 tris, p95 16.7 ms, 1 long
- scope-step5: 58 draw calls, 686391 tris, p95 16.8 ms, 1 long
- scope-step6: 54 draw calls, 655211 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.7 ms, 1 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.7 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.7 ms, 0 long
- m4-tools: 114 draw calls, 1462437 tris, p95 16.7 ms, 1 long
- m4-cautery: 50 draw calls, 725619 tris, p95 16.7 ms, 1 long
- m4-staple: 108 draw calls, 1453284 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.8 → 18.5 MB
- long frames 9 (max 200 ms), fps 36.5, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T09:17:07.925Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 72 ms · ready 4609 ms · transfer 25.51 MB
- programs 67 → 67 · textures 131 (≈ 98.4 MB)
- tier benchmark 713 ms · high 7.3 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732391 tris, p95 16.8 ms, 0 long
- scope-step3: 52 draw calls, 710008 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662427 tris, p95 16.8 ms, 1 long
- scope-step5: 56 draw calls, 685803 tris, p95 16.8 ms, 1 long
- scope-step6: 54 draw calls, 655211 tris, p95 16.8 ms, 1 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.8 ms, 1 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.8 ms, 1 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.8 ms, 1 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.8 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.7 ms, 0 long
- m4-tools: 57 draw calls, 730719 tris, p95 16.7 ms, 1 long
- m4-cautery: 50 draw calls, 725619 tris, p95 16.8 ms, 1 long
- m4-staple: 53 draw calls, 726307 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.8 → 18.5 MB
- long frames 11 (max 200 ms), fps 36.4, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 52 s · programs 67 → 67 · 69 calls / 773895 tris peak (complication 63 / 769404) · p95 83.4 ms · 126 long (max 233 ms) · heap 16.7 → 19.2 MB (14.6 %)
- practice run 2: 52 s · programs 67 → 67 · 69 calls / 773270 tris peak (complication 63 / 769404) · p95 83.4 ms · 128 long (max 250 ms) · heap 16.7 → 19.2 MB (14.7 %)
- practice run 3: 51 s · programs 67 → 67 · 69 calls / 773270 tris peak (complication 63 / 769404) · p95 83.4 ms · 127 long (max 200 ms) · heap 16.7 → 19.2 MB (14.9 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.6 / 14.7 / 14.9 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T09:26:20.629Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 112 ms · ready 4602 ms · transfer 25.51 MB
- programs 67 → 67 · textures 131 (≈ 98.4 MB)
- tier benchmark 881 ms · high 7.3 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 52 draw calls, 710008 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662427 tris, p95 16.7 ms, 1 long
- scope-step5: 56 draw calls, 685803 tris, p95 16.7 ms, 0 long
- scope-step6: 54 draw calls, 655211 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.8 ms, 0 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.7 ms, 1 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 567911 tris, p95 16.8 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.7 ms, 0 long
- m4-tools: 57 draw calls, 730719 tris, p95 16.7 ms, 1 long
- m4-cautery: 100 draw calls, 1451748 tris, p95 16.7 ms, 1 long
- m4-staple: 108 draw calls, 1453284 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 98 draw calls, 1021986 tris, p95 16.8 ms, 0 long
- heap 16.8 → 18.5 MB
- long frames 8 (max 283 ms), fps 34.3, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 67 → 67 · 69 calls / 773652 tris peak (complication 63 / 769404) · p95 83.4 ms · 126 long (max 200 ms) · heap 16.6 → 19.2 MB (15.7 %)
- practice run 2: 51 s · programs 67 → 67 · 69 calls / 773652 tris peak (complication 63 / 769404) · p95 83.4 ms · 125 long (max 217 ms) · heap 16.7 → 19.2 MB (14.7 %)
- practice run 3: 51 s · programs 67 → 67 · 69 calls / 773270 tris peak (complication 63 / 769404) · p95 83.4 ms · 126 long (max 200 ms) · heap 16.7 → 19.1 MB (14.7 %)
- practice heap: run 1 → 3 end -0.5 % (gate, budget < 10 %); per run 15.7 / 14.7 / 14.7 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T09:35:20.666Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 76 ms · ready 4846 ms · transfer 25.51 MB
- programs 67 → 67 · textures 131 (≈ 98.4 MB)
- tier benchmark 850 ms · high 9.7 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.8 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 662428 tris, p95 16.7 ms, 1 long
- scope-step5: 58 draw calls, 686391 tris, p95 16.7 ms, 0 long
- scope-step6: 54 draw calls, 655211 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.8 ms, 1 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.8 ms, 1 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.8 ms, 0 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.8 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1169921 tris, p95 16.8 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.8 ms, 0 long
- m4-tools: 57 draw calls, 730719 tris, p95 16.8 ms, 1 long
- m4-cautery: 100 draw calls, 1451748 tris, p95 16.7 ms, 1 long
- m4-staple: 53 draw calls, 726307 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.8 → 18.5 MB
- long frames 8 (max 200 ms), fps 36.4, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 67 → 67 · 69 calls / 773652 tris peak (complication 60 / 768137) · p95 99.9 ms · 127 long (max 233 ms) · heap 16.5 → 19.2 MB (15.8 %)
- practice run 2: 52 s · programs 67 → 67 · 69 calls / 773686 tris peak (complication 63 / 769404) · p95 100 ms · 127 long (max 233 ms) · heap 16.7 → 19.2 MB (14.7 %)
- practice run 3: 52 s · programs 67 → 67 · 69 calls / 774731 tris peak (complication 63 / 769404) · p95 99.9 ms · 128 long (max 250 ms) · heap 16.7 → 19.1 MB (14.7 %)
- practice heap: run 1 → 3 end -0.5 % (gate, budget < 10 %); per run 15.8 / 14.7 / 14.7 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T09:55:21.595Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 68 ms · ready 4587 ms · transfer 25.51 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- tier benchmark 892 ms · high 7.5 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662427 tris, p95 16.7 ms, 1 long
- scope-step5: 59 draw calls, 686392 tris, p95 16.8 ms, 1 long
- scope-step6: 54 draw calls, 655211 tris, p95 16.8 ms, 0 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.7 ms, 1 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.7 ms, 1 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.7 ms, 1 long
- outside: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.7 ms, 0 long
- m4-tools: 57 draw calls, 730719 tris, p95 16.7 ms, 1 long
- m4-cautery: 50 draw calls, 725619 tris, p95 16.8 ms, 1 long
- m4-staple: 53 draw calls, 726307 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.9 → 18.7 MB
- long frames 9 (max 217 ms), fps 33, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T10:01:23.547Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 68 ms · ready 3726 ms · transfer 25.51 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- ready: 101 draw calls, 1544834 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732774 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662427 tris, p95 16.7 ms, 1 long
- scope-step5: 58 draw calls, 686391 tris, p95 16.7 ms, 1 long
- scope-step6: 54 draw calls, 655211 tris, p95 16.8 ms, 1 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.8 ms, 1 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.7 ms, 1 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.7 ms, 1 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.7 ms, 0 long
- m4-tools: 114 draw calls, 1462437 tris, p95 16.7 ms, 1 long
- m4-cautery: 100 draw calls, 1451748 tris, p95 16.8 ms, 1 long
- m4-staple: 108 draw calls, 1453284 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 16.9 → 18.7 MB
- long frames 10 (max 200 ms), fps 35.1, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T10:02:05.811Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 68 ms · ready 3635 ms · transfer 20.82 MB
- programs 66 → 66 · textures 131 (≈ 45.9 MB)
- ready: 101 draw calls, 1543874 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1543874 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1268733 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 731814 tris, p95 16.7 ms, 0 long
- scope-step3: 52 draw calls, 709048 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 661467 tris, p95 16.7 ms, 0 long
- scope-step5: 58 draw calls, 685431 tris, p95 16.7 ms, 0 long
- scope-step6: 54 draw calls, 654251 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 741134 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 740954 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 566950 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 566950 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1563868 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1168961 tris, p95 16.8 ms, 0 long
- clamp: 97 draw calls, 1168961 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1563869 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1459802 tris, p95 16.7 ms, 0 long
- m4-tools: 57 draw calls, 729376 tris, p95 16.8 ms, 0 long
- m4-cautery: 51 draw calls, 724660 tris, p95 16.8 ms, 0 long
- m4-staple: 109 draw calls, 1451365 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 98 draw calls, 1021026 tris, p95 16.7 ms, 0 long
- heap 16.9 → 18.7 MB
- long frames 1 (max 67 ms), fps 60, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T10:22:18.285Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 112 ms · ready 4727 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- tier benchmark 931 ms · high 7.5 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662427 tris, p95 16.8 ms, 1 long
- scope-step5: 56 draw calls, 685803 tris, p95 16.7 ms, 1 long
- scope-step6: 54 draw calls, 655211 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.8 ms, 0 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.7 ms, 1 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.7 ms, 1 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.7 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1169921 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.7 ms, 0 long
- m4-tools: 57 draw calls, 730719 tris, p95 16.7 ms, 1 long
- m4-cautery: 100 draw calls, 1451748 tris, p95 16.7 ms, 1 long
- m4-staple: 109 draw calls, 1453285 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 17.5 → 19.3 MB
- long frames 10 (max 233 ms), fps 36, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 51 s · programs 66 → 66 · 69 calls / 773858 tris peak (complication 63 / 769404) · p95 100 ms · 129 long (max 233 ms) · heap 17.3 → 19.9 MB (15.6 %)
- practice run 2: 52 s · programs 66 → 66 · 69 calls / 773686 tris peak (complication 63 / 769404) · p95 83.4 ms · 129 long (max 900 ms) · heap 17.4 → 20 MB (14.6 %)
- practice run 3: 52 s · programs 66 → 66 · 69 calls / 773270 tris peak (complication 63 / 769404) · p95 83.4 ms · 128 long (max 250 ms) · heap 17.4 → 20 MB (14.7 %)
- practice heap: run 1 → 3 end 0.5 % (gate, budget < 10 %); per run 15.6 / 14.6 / 14.7 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T10:57:03.608Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 124 ms · ready 4641 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- tier benchmark 731 ms · high 7.5 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.8 ms, 0 long
- scope-step1: 55 draw calls, 874786 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 52 draw calls, 710008 tris, p95 16.8 ms, 0 long
- scope-step4: 54 draw calls, 662428 tris, p95 16.8 ms, 1 long
- scope-step5: 58 draw calls, 686391 tris, p95 16.8 ms, 1 long
- scope-step6: 55 draw calls, 655212 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.8 ms, 0 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.8 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.7 ms, 0 long
- m4-tools: 114 draw calls, 1462437 tris, p95 16.7 ms, 1 long
- m4-cautery: 100 draw calls, 1451748 tris, p95 16.8 ms, 1 long
- m4-staple: 53 draw calls, 726307 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 17.5 → 19.3 MB
- long frames 8 (max 217 ms), fps 35.8, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 137 s · programs 66 → 66 · 69 calls / 773652 tris peak (complication 63 / 769404) · p95 83.4 ms · 109 long (max 56381 ms) · heap 17.3 → 20.1 MB (16 %)
- practice run 2: 136 s · programs 66 → 66 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 83.4 ms · 106 long (max 55181 ms) · heap 17.4 → 20.1 MB (15.1 %)
- practice run 3: 134 s · programs 66 → 66 · 70 calls / 773489 tris peak (complication 63 / 769404) · p95 83.4 ms · 105 long (max 53865 ms) · heap 17.4 → 20 MB (14.8 %)
- practice heap: run 1 → 3 end -0.5 % (gate, budget < 10 %); per run 16 / 15.1 / 14.8 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T11:10:50.200Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 60 ms · ready 4591 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- tier benchmark 736 ms · high 7.8 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.8 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662427 tris, p95 16.7 ms, 1 long
- scope-step5: 58 draw calls, 686391 tris, p95 16.7 ms, 1 long
- scope-step6: 54 draw calls, 655211 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.7 ms, 1 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.8 ms, 1 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.7 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.8 ms, 0 long
- m4-tools: 56 draw calls, 730335 tris, p95 16.8 ms, 1 long
- m4-cautery: 100 draw calls, 1451748 tris, p95 16.8 ms, 1 long
- m4-staple: 53 draw calls, 726307 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 17.5 → 19.3 MB
- long frames 10 (max 217 ms), fps 34.1, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 135 s · programs 66 → 66 · 69 calls / 773927 tris peak (complication 63 / 769404) · p95 83.3 ms · 108 long (max 54698 ms) · heap 17.3 → 20 MB (16 %)
- practice run 2: 135 s · programs 66 → 66 · 70 calls / 773653 tris peak (complication 63 / 769404) · p95 83.4 ms · 108 long (max 54565 ms) · heap 17.4 → 20.1 MB (15.2 %)
- practice run 3: 135 s · programs 66 → 66 · 69 calls / 773652 tris peak (complication 63 / 769404) · p95 83.4 ms · 108 long (max 55181 ms) · heap 17.4 → 20.1 MB (15.1 %)
- practice heap: run 1 → 3 end 0.5 % (gate, budget < 10 %); per run 16 / 15.2 / 15.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T11:13:23.078Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 64 ms · ready 4549 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- tier benchmark 742 ms · high 7.5 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.8 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732774 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.8 ms, 0 long
- scope-step4: 54 draw calls, 662428 tris, p95 16.7 ms, 1 long
- scope-step5: 56 draw calls, 685803 tris, p95 16.8 ms, 1 long
- scope-step6: 54 draw calls, 655211 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.7 ms, 1 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.8 ms, 1 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.7 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- m4-scope: 54 draw calls, 729620 tris, p95 16.7 ms, 0 long
- m4-tools: 114 draw calls, 1462437 tris, p95 16.7 ms, 1 long
- m4-cautery: 100 draw calls, 1451748 tris, p95 16.7 ms, 1 long
- m4-staple: 53 draw calls, 726307 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.8 ms, 0 long
- heap 17.5 → 19.3 MB
- long frames 9 (max 233 ms), fps 33.8, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T11:35:14.074Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 136 ms · ready 4582 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- tier benchmark 752 ms · high 7.4 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.8 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.8 ms, 0 long
- scope-step3: 52 draw calls, 710008 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662427 tris, p95 16.7 ms, 1 long
- scope-step5: 56 draw calls, 685803 tris, p95 16.7 ms, 1 long
- scope-step6: 54 draw calls, 655211 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.8 ms, 0 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.8 ms, 1 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.7 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.7 ms, 0 long
- m4-tools: 57 draw calls, 730719 tris, p95 16.8 ms, 1 long
- m4-cautery: 50 draw calls, 725619 tris, p95 16.7 ms, 1 long
- m4-staple: 53 draw calls, 726307 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 17.5 → 19.3 MB
- long frames 9 (max 200 ms), fps 33, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 135 s · programs 66 → 66 · 70 calls / 773895 tris peak (complication 63 / 769404) · p95 83.4 ms · 108 long (max 54831 ms) · heap 17.3 → 20 MB (16 %)
- practice run 2: 136 s · programs 66 → 66 · 69 calls / 773652 tris peak (complication 63 / 769404) · p95 83.4 ms · 107 long (max 55348 ms) · heap 17.4 → 20.1 MB (15.2 %)
- practice run 3: 134 s · programs 66 → 66 · 69 calls / 773652 tris peak (complication 63 / 769404) · p95 83.4 ms · 107 long (max 54348 ms) · heap 17.4 → 20.1 MB (15.1 %)
- practice heap: run 1 → 3 end 0.5 % (gate, budget < 10 %); per run 16 / 15.2 / 15.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T11:53:50.734Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 112 ms · ready 4800 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- tier benchmark 864 ms · high 7.5 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662427 tris, p95 16.8 ms, 1 long
- scope-step5: 58 draw calls, 686391 tris, p95 16.8 ms, 1 long
- scope-step6: 54 draw calls, 655211 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 567911 tris, p95 16.8 ms, 1 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.8 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 54 draw calls, 729620 tris, p95 16.7 ms, 0 long
- m4-tools: 56 draw calls, 730335 tris, p95 16.8 ms, 1 long
- m4-cautery: 100 draw calls, 1451748 tris, p95 16.7 ms, 1 long
- m4-staple: 53 draw calls, 726307 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 98 draw calls, 1021986 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.3 MB
- long frames 9 (max 233 ms), fps 35.6, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 100 s · programs 66 → 66 · 68 calls / 776089 tris peak (complication 64 / 769405) · p95 133.3 ms · 131 long (max 18916 ms) · heap 17.3 → 20.2 MB (16.7 %)
- practice run 2: 99 s · programs 66 → 66 · 69 calls / 773104 tris peak (complication 63 / 769404) · p95 116.6 ms · 126 long (max 18566 ms) · heap 17.5 → 20.1 MB (15.2 %)
- practice run 3: 105 s · programs 66 → 66 · 68 calls / 773104 tris peak (complication 63 / 769404) · p95 133.3 ms · 141 long (max 20583 ms) · heap 17.5 → 20.1 MB (15.1 %)
- practice heap: run 1 → 3 end -0.5 % (gate, budget < 10 %); per run 16.7 / 15.2 / 15.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T11:54:35.373Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 56 ms · ready 4594 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- tier benchmark 711 ms · high 7.5 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732774 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662427 tris, p95 16.8 ms, 1 long
- scope-step5: 58 draw calls, 686391 tris, p95 16.8 ms, 1 long
- scope-step6: 54 draw calls, 654828 tris, p95 16.7 ms, 1 long
- scope-step7: 61 draw calls, 741710 tris, p95 16.8 ms, 0 long
- scope-step8: 64 draw calls, 728881 tris, p95 16.7 ms, 1 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.8 ms, 1 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.8 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.7 ms, 0 long
- m4-tools: 114 draw calls, 1462437 tris, p95 16.8 ms, 1 long
- m4-cautery: 50 draw calls, 725619 tris, p95 16.7 ms, 1 long
- m4-staple: 53 draw calls, 726307 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.4 MB
- long frames 10 (max 167 ms), fps 34, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T12:00:14.804Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 1 practice runs (PA01→PA33 + 1 complication))
- FCP 72 ms · ready 4888 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- tier benchmark 710 ms · high 8.6 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 55 draw calls, 874786 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.8 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662427 tris, p95 16.7 ms, 1 long
- scope-step5: 56 draw calls, 685803 tris, p95 16.8 ms, 1 long
- scope-step6: 54 draw calls, 655211 tris, p95 16.8 ms, 1 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.8 ms, 1 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.7 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 54 draw calls, 729620 tris, p95 16.7 ms, 0 long
- m4-tools: 56 draw calls, 730335 tris, p95 16.7 ms, 1 long
- m4-cautery: 50 draw calls, 725619 tris, p95 16.7 ms, 1 long
- m4-staple: 108 draw calls, 1453284 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 98 draw calls, 1021986 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.3 MB
- long frames 9 (max 200 ms), fps 35, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 101 s · programs 66 → 66 · 68 calls / 773104 tris peak (complication 59 / 767977) · p95 116.7 ms · 133 long (max 167 ms) · heap 17.3 → 20.2 MB (16.3 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T12:13:52.153Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 1 practice runs (PA01→PA33 + 1 complication))
- FCP 64 ms · ready 4592 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- tier benchmark 738 ms · high 7.4 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.8 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.8 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 662428 tris, p95 16.7 ms, 1 long
- scope-step5: 58 draw calls, 686391 tris, p95 16.7 ms, 1 long
- scope-step6: 54 draw calls, 655211 tris, p95 16.8 ms, 1 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.8 ms, 1 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.8 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- m4-scope: 54 draw calls, 729620 tris, p95 16.7 ms, 0 long
- m4-tools: 114 draw calls, 1462437 tris, p95 16.7 ms, 1 long
- m4-cautery: 100 draw calls, 1451748 tris, p95 16.7 ms, 1 long
- m4-staple: 108 draw calls, 1453284 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.8 ms, 0 long
- heap 17.6 → 19.4 MB
- long frames 9 (max 217 ms), fps 35.3, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 100 s · programs 66 → 66 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 133.3 ms · 137 long (max 167 ms) · heap 17.3 → 20.1 MB (16.3 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T12:18:42.477Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 1 practice runs (PA01→PA33 + 1 complication))
- FCP 116 ms · ready 7345 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- tier benchmark 822 ms · high 7.4 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 55 draw calls, 874786 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 52 draw calls, 710008 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662427 tris, p95 16.7 ms, 1 long
- scope-step5: 56 draw calls, 685803 tris, p95 16.7 ms, 1 long
- scope-step6: 54 draw calls, 655211 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.7 ms, 1 long
- scope-step8: 66 draw calls, 741915 tris, p95 16.8 ms, 1 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.8 ms, 0 long
- scope-rig: 36 draw calls, 567911 tris, p95 16.8 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- m4-scope: 53 draw calls, 729619 tris, p95 16.7 ms, 0 long
- m4-tools: 115 draw calls, 1462821 tris, p95 16.7 ms, 1 long
- m4-cautery: 50 draw calls, 725619 tris, p95 16.7 ms, 1 long
- m4-staple: 108 draw calls, 1453284 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.4 MB
- long frames 10 (max 200 ms), fps 35.5, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 101 s · programs 66 → 66 · 68 calls / 773089 tris peak (complication 63 / 769404) · p95 116.8 ms · 132 long (max 18966 ms) · heap 17.5 → 20.1 MB (14.9 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 14.9 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T12:24:22.355Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 120 ms · ready 5734 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- tier benchmark 743 ms · high 7.5 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.8 ms, 0 long
- scope-step4: 53 draw calls, 662427 tris, p95 16.7 ms, 1 long
- scope-step5: 56 draw calls, 685803 tris, p95 16.8 ms, 1 long
- scope-step6: 54 draw calls, 654828 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.7 ms, 1 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.8 ms, 1 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.7 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- m4-scope: 54 draw calls, 729620 tris, p95 16.8 ms, 0 long
- m4-tools: 114 draw calls, 1462437 tris, p95 16.7 ms, 1 long
- m4-cautery: 50 draw calls, 725619 tris, p95 16.7 ms, 1 long
- m4-staple: 108 draw calls, 1453284 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.4 MB
- long frames 10 (max 183 ms), fps 36.5, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 47 s · programs 66 → 66 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 116.6 ms · 119 long (max 767 ms) · heap 17.3 → 20.2 MB (16.3 %)
- practice run 2: 47 s · programs 66 → 66 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 116.7 ms · 127 long (max 800 ms) · heap 17.5 → 20.1 MB (14.9 %)
- practice run 3: 47 s · programs 66 → 66 · 70 calls / 776089 tris peak (complication 63 / 769404) · p95 116.7 ms · 127 long (max 850 ms) · heap 17.5 → 20.1 MB (15.2 %)
- practice heap: run 1 → 3 end -0.5 % (gate, budget < 10 %); per run 16.3 / 14.9 / 15.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T12:30:28.092Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 60 ms · ready 4659 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- tier benchmark 754 ms · high 8.1 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662427 tris, p95 16.7 ms, 1 long
- scope-step5: 58 draw calls, 686391 tris, p95 16.7 ms, 1 long
- scope-step6: 55 draw calls, 655212 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 742094 tris, p95 66.7 ms, 2 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.8 ms, 1 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.7 ms, 1 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.7 ms, 1 long
- outside: 96 draw calls, 1169920 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.7 ms, 0 long
- m4-tools: 55 draw calls, 730163 tris, p95 16.7 ms, 1 long
- m4-cautery: 50 draw calls, 725619 tris, p95 33.3 ms, 1 long
- m4-staple: 53 draw calls, 726307 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.8 ms, 0 long
- heap 17.6 → 19.4 MB
- long frames 12 (max 183 ms), fps 33.5, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T12:34:55.414Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 68 ms · ready 4821 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- tier benchmark 893 ms · high 7.9 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.8 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.8 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662427 tris, p95 16.7 ms, 1 long
- scope-step5: 56 draw calls, 685803 tris, p95 66.7 ms, 2 long
- scope-step6: 53 draw calls, 654827 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 742094 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 741914 tris, p95 16.7 ms, 1 long
- scope-step9: 35 draw calls, 567910 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 567910 tris, p95 16.7 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 112 draw calls, 1461722 tris, p95 16.7 ms, 0 long
- m4-tools: 57 draw calls, 730719 tris, p95 16.7 ms, 1 long
- m4-cautery: 50 draw calls, 725619 tris, p95 16.8 ms, 1 long
- m4-staple: 53 draw calls, 726307 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.4 MB
- long frames 10 (max 183 ms), fps 35.6, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 66 → 66 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 116.7 ms · 122 long (max 833 ms) · heap 17.3 → 20 MB (15.8 %)
- practice run 2: 47 s · programs 66 → 66 · 69 calls / 773652 tris peak (complication 63 / 769404) · p95 150 ms · 128 long (max 883 ms) · heap 17.5 → 20.1 MB (14.9 %)
- practice run 3: 48 s · programs 66 → 66 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 116.7 ms · 126 long (max 767 ms) · heap 17.5 → 20.1 MB (14.7 %)
- practice heap: run 1 → 3 end 0.5 % (gate, budget < 10 %); per run 15.8 / 14.9 / 14.7 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T12:46:19.151Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 128 ms · ready 4107 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- ready: 102 draw calls, 1544835 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 710009 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662523 tris, p95 16.7 ms, 0 long
- scope-step5: 56 draw calls, 685899 tris, p95 16.8 ms, 1 long
- scope-step6: 54 draw calls, 655403 tris, p95 16.8 ms, 1 long
- scope-step7: 62 draw calls, 742334 tris, p95 16.7 ms, 0 long
- scope-step8: 66 draw calls, 742155 tris, p95 16.8 ms, 1 long
- scope-step9: 35 draw calls, 568030 tris, p95 16.8 ms, 0 long
- scope-rig: 35 draw calls, 568030 tris, p95 16.7 ms, 0 long
- outside: 96 draw calls, 1169920 tris, p95 16.7 ms, 0 long
- olv: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- m4-scope: 111 draw calls, 1461721 tris, p95 16.8 ms, 0 long
- m4-tools: 57 draw calls, 730719 tris, p95 16.7 ms, 1 long
- m4-cautery: 100 draw calls, 1451748 tris, p95 16.7 ms, 1 long
- m4-staple: 108 draw calls, 1453284 tris, p95 33.4 ms, 1 long
- m4-outside-hands: 97 draw calls, 1021985 tris, p95 16.8 ms, 0 long
- heap 17.6 → 19.4 MB
- long frames 7 (max 233 ms), fps 33.6, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T12:47:18.869Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 76 ms · ready 3844 ms · transfer 20.82 MB
- programs 66 → 66 · textures 131 (≈ 45.9 MB)
- ready: 101 draw calls, 1543874 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1543874 tris, p95 16.8 ms, 0 long
- scope-step1: 60 draw calls, 1268733 tris, p95 16.8 ms, 0 long
- scope-step2: 48 draw calls, 731814 tris, p95 16.7 ms, 0 long
- scope-step3: 52 draw calls, 709048 tris, p95 16.8 ms, 0 long
- scope-step4: 53 draw calls, 661563 tris, p95 16.8 ms, 0 long
- scope-step5: 56 draw calls, 684939 tris, p95 16.7 ms, 0 long
- scope-step6: 54 draw calls, 654443 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 741374 tris, p95 16.8 ms, 0 long
- scope-step8: 65 draw calls, 741194 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 567070 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 567070 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1563868 tris, p95 16.7 ms, 0 long
- olv: 102 draw calls, 1563868 tris, p95 16.7 ms, 0 long
- clamp: 102 draw calls, 1563868 tris, p95 16.7 ms, 0 long
- xray: 102 draw calls, 1563868 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 102 draw calls, 1563868 tris, p95 16.8 ms, 0 long
- m4-scope: 111 draw calls, 1459801 tris, p95 16.7 ms, 0 long
- m4-tools: 112 draw calls, 1459929 tris, p95 16.7 ms, 0 long
- m4-cautery: 50 draw calls, 724659 tris, p95 16.7 ms, 0 long
- m4-staple: 53 draw calls, 725347 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 97 draw calls, 1021025 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.4 MB
- long frames 1 (max 67 ms), fps 59.5, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T13:13:43.524Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 72 ms · ready 4719 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- tier benchmark 726 ms · high 7.7 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.8 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732391 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 745158 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662523 tris, p95 16.8 ms, 1 long
- scope-step5: 58 draw calls, 686487 tris, p95 16.8 ms, 1 long
- scope-step6: 53 draw calls, 655019 tris, p95 83.3 ms, 2 long
- scope-step7: 61 draw calls, 741950 tris, p95 16.8 ms, 1 long
- scope-step8: 63 draw calls, 728737 tris, p95 16.8 ms, 1 long
- scope-step9: 35 draw calls, 568030 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 568030 tris, p95 16.8 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 58 draw calls, 765869 tris, p95 16.8 ms, 1 long
- m4-cautery: 51 draw calls, 760769 tris, p95 16.8 ms, 1 long
- m4-staple: 110 draw calls, 1523584 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 98 draw calls, 1057135 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 11 (max 200 ms), fps 35.5, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T13:16:14.011Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 76 ms · ready 4117 ms · transfer 25.52 MB
- programs 66 → 66 · textures 131 (≈ 95.4 MB)
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 745159 tris, p95 16.7 ms, 0 long
- scope-step4: 53 draw calls, 662523 tris, p95 16.7 ms, 1 long
- scope-step5: 56 draw calls, 685899 tris, p95 16.7 ms, 1 long
- scope-step6: 54 draw calls, 655403 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 742334 tris, p95 16.7 ms, 1 long
- scope-step8: 65 draw calls, 742154 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 568030 tris, p95 16.8 ms, 0 long
- scope-rig: 35 draw calls, 568030 tris, p95 16.7 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.8 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 117 draw calls, 1532738 tris, p95 16.8 ms, 1 long
- m4-cautery: 103 draw calls, 1522049 tris, p95 16.8 ms, 1 long
- m4-staple: 110 draw calls, 1523584 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 98 draw calls, 1057135 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.5 MB
- long frames 9 (max 167 ms), fps 31.4, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T13:17:18.033Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 64 ms · ready 3865 ms · transfer 20.82 MB
- programs 66 → 66 · textures 131 (≈ 45.9 MB)
- ready: 102 draw calls, 1543875 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1543875 tris, p95 16.8 ms, 0 long
- scope-step1: 61 draw calls, 1268734 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 731815 tris, p95 16.8 ms, 0 long
- scope-step3: 54 draw calls, 744199 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 661564 tris, p95 16.8 ms, 0 long
- scope-step5: 59 draw calls, 685528 tris, p95 16.7 ms, 0 long
- scope-step6: 55 draw calls, 654444 tris, p95 16.7 ms, 0 long
- scope-step7: 63 draw calls, 741375 tris, p95 16.7 ms, 0 long
- scope-step8: 66 draw calls, 741195 tris, p95 16.7 ms, 0 long
- scope-step9: 36 draw calls, 567071 tris, p95 16.7 ms, 0 long
- scope-rig: 36 draw calls, 567071 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1563869 tris, p95 16.8 ms, 0 long
- olv: 97 draw calls, 1168961 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1168961 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1530102 tris, p95 16.7 ms, 0 long
- m4-tools: 117 draw calls, 1530818 tris, p95 16.7 ms, 0 long
- m4-cautery: 103 draw calls, 1520129 tris, p95 16.7 ms, 0 long
- m4-staple: 111 draw calls, 1521665 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 99 draw calls, 1056176 tris, p95 16.7 ms, 0 long
- heap 17.7 → 19.6 MB
- long frames 1 (max 67 ms), fps 58.5, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T13:39:47.992Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) (practice skipped))
- FCP 136 ms · ready 4592 ms · transfer 25.52 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 716 ms · high 7.7 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.8 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732391 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 745159 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 652030 tris, p95 16.8 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.8 ms, 1 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.8 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1532021 tris, p95 16.7 ms, 1 long
- m4-cautery: 107 draw calls, 1526145 tris, p95 16.7 ms, 1 long
- m4-staple: 54 draw calls, 761457 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 98 draw calls, 1057135 tris, p95 16.8 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 7 (max 200 ms), fps 32.7, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice skipped (PERF_PRACTICE_RUNS=0)

### 2026-11-20T13:52:51.279Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 128 ms · ready 4758 ms · transfer 25.52 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 918 ms · high 7.6 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.8 ms, 0 long
- scope-step2: 48 draw calls, 732774 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 745159 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 652030 tris, p95 16.7 ms, 0 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.7 ms, 0 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.8 ms, 1 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.8 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.8 ms, 0 long
- m4-tools: 113 draw calls, 1532021 tris, p95 16.8 ms, 1 long
- m4-cautery: 53 draw calls, 762817 tris, p95 16.7 ms, 1 long
- m4-staple: 54 draw calls, 761457 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 98 draw calls, 1057135 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 6 (max 217 ms), fps 34.8, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 47 s · programs 64 → 64 · 69 calls / 773652 tris peak (complication 63 / 769404) · p95 116.8 ms · 130 long (max 883 ms) · heap 17.4 → 20.2 MB (16.2 %)
- practice run 2: 48 s · programs 64 → 64 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 116.7 ms · 126 long (max 850 ms) · heap 17.5 → 20.1 MB (14.8 %)
- practice run 3: 47 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 64 / 769405) · p95 116.7 ms · 131 long (max 833 ms) · heap 17.5 → 20.2 MB (15.2 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16.2 / 14.8 / 15.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T14:26:30.427Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 116 ms · ready 4809 ms · transfer 25.52 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 880 ms · high 7.6 ms/frame → high
- ready: 95 draw calls, 1149926 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.8 ms, 0 long
- scope-step3: 54 draw calls, 745159 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 652030 tris, p95 16.7 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.7 ms, 1 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.8 ms, 1 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 554998 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1532021 tris, p95 16.8 ms, 1 long
- m4-cautery: 53 draw calls, 762817 tris, p95 16.8 ms, 1 long
- m4-staple: 51 draw calls, 760769 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 93 draw calls, 1056287 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 8 (max 200 ms), fps 33.6, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 64 → 64 · 69 calls / 773090 tris peak (complication 63 / 769404) · p95 150 ms · 128 long (max 900 ms) · heap 17.4 → 20.2 MB (16.3 %)
- practice run 2: 48 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 116.7 ms · 128 long (max 733 ms) · heap 17.5 → 20.1 MB (14.9 %)
- practice run 3: 47 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 116.7 ms · 125 long (max 700 ms) · heap 17.5 → 20.2 MB (15.3 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16.3 / 14.9 / 15.3 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T14:53:20.663Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 64 ms · ready 4600 ms · transfer 25.52 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 703 ms · high 7.6 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 55 draw calls, 874786 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732391 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 745159 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 652030 tris, p95 16.7 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 643071 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1532021 tris, p95 16.7 ms, 1 long
- m4-cautery: 106 draw calls, 1526144 tris, p95 16.8 ms, 1 long
- m4-staple: 51 draw calls, 760769 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 93 draw calls, 1056287 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 6 (max 217 ms), fps 36, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 116.6 ms · 126 long (max 800 ms) · heap 17.4 → 20.2 MB (16.1 %)
- practice run 2: 48 s · programs 64 → 64 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 150 ms · 128 long (max 850 ms) · heap 17.5 → 20.1 MB (14.8 %)
- practice run 3: 48 s · programs 64 → 64 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 149.9 ms · 128 long (max 917 ms) · heap 17.5 → 20.1 MB (14.8 %)
- practice heap: run 1 → 3 end -0.5 % (gate, budget < 10 %); per run 16.1 / 14.8 / 14.8 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T15:51:46.188Z PASS (headless real GPU (ANGLE/OpenGL), preset low, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 112 ms · ready 3796 ms · transfer 20.83 MB
- programs 64 → 64 · textures 128 (≈ 43.7 MB)
- ready: 101 draw calls, 1543874 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1543874 tris, p95 16.8 ms, 0 long
- scope-step1: 60 draw calls, 1268733 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 731814 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 744198 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 651070 tris, p95 16.8 ms, 0 long
- scope-step5: 55 draw calls, 670270 tris, p95 16.7 ms, 0 long
- scope-step6: 56 draw calls, 642111 tris, p95 16.8 ms, 0 long
- scope-step7: 63 draw calls, 726834 tris, p95 16.8 ms, 0 long
- scope-step8: 65 draw calls, 728651 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 554038 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 554038 tris, p95 16.8 ms, 0 long
- outside: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1168961 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1563869 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 103 draw calls, 1563869 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1530102 tris, p95 16.7 ms, 0 long
- m4-tools: 114 draw calls, 1530102 tris, p95 16.7 ms, 0 long
- m4-cautery: 107 draw calls, 1524225 tris, p95 16.7 ms, 0 long
- m4-staple: 111 draw calls, 1521665 tris, p95 16.7 ms, 0 long
- m4-outside-hands: 99 draw calls, 1056176 tris, p95 16.8 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 1 (max 83 ms), fps 55.8, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 43 s · programs 64 → 64 · 70 calls / 773850 tris peak (complication 59 / 765737) · p95 16.8 ms · 9 long (max 200 ms) · heap 17.4 → 20.1 MB (15.8 %)
- practice run 2: 43 s · programs 64 → 64 · 69 calls / 770863 tris peak (complication 59 / 765737) · p95 16.8 ms · 8 long (max 200 ms) · heap 17.6 → 20.2 MB (14.9 %)
- practice run 3: 43 s · programs 64 → 64 · 69 calls / 770863 tris peak (complication 64 / 767165) · p95 16.8 ms · 9 long (max 183 ms) · heap 17.5 → 20.1 MB (15 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.8 / 14.9 / 15 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T15:55:16.182Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 124 ms · ready 3901 ms · transfer 25.52 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- ready: 101 draw calls, 1544834 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732774 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 745158 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 652030 tris, p95 16.8 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.7 ms, 1 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.8 ms, 0 long
- scope-step7: 63 draw calls, 729633 tris, p95 16.8 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.8 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.8 ms, 0 long
- m4-tools: 113 draw calls, 1532021 tris, p95 16.7 ms, 1 long
- m4-cautery: 106 draw calls, 1526144 tris, p95 16.8 ms, 1 long
- m4-staple: 51 draw calls, 760769 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 93 draw calls, 1056287 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 7 (max 217 ms), fps 34.1, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 47 s · programs 64 → 64 · 69 calls / 772209 tris peak (complication 63 / 768124) · p95 116.6 ms · 122 long (max 483 ms) · heap 17.4 → 20.1 MB (16.1 %)
- practice run 2: 47 s · programs 64 → 64 · 69 calls / 772369 tris peak (complication 63 / 768124) · p95 116.7 ms · 128 long (max 550 ms) · heap 17.5 → 20.1 MB (14.9 %)
- practice run 3: 47 s · programs 64 → 64 · 69 calls / 772372 tris peak (complication 63 / 768124) · p95 116.7 ms · 124 long (max 583 ms) · heap 17.5 → 20.1 MB (14.9 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16.1 / 14.9 / 14.9 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T15:58:40.155Z PASS (headless real GPU (ANGLE/OpenGL), preset high, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 108 ms · ready 3850 ms · transfer 25.52 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- ready: 102 draw calls, 1546115 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1546115 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1270974 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 734055 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 746438 tris, p95 16.8 ms, 1 long
- scope-step4: 55 draw calls, 653310 tris, p95 16.7 ms, 1 long
- scope-step5: 55 draw calls, 672510 tris, p95 16.8 ms, 1 long
- scope-step6: 55 draw calls, 644350 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 729073 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 730890 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 556277 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 556278 tris, p95 16.8 ms, 1 long
- outside: 102 draw calls, 1566108 tris, p95 16.7 ms, 0 long
- olv: 102 draw calls, 1566108 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1171201 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1566109 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1566109 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1534582 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1534581 tris, p95 16.7 ms, 1 long
- m4-cautery: 106 draw calls, 1528704 tris, p95 16.7 ms, 1 long
- m4-staple: 110 draw calls, 1526144 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 98 draw calls, 1058415 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 9 (max 233 ms), fps 32.3, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 64 → 64 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 116.7 ms · 126 long (max 750 ms) · heap 17.3 → 20.2 MB (16.4 %)
- practice run 2: 48 s · programs 64 → 64 · 70 calls / 773089 tris peak (complication 63 / 769404) · p95 133.2 ms · 127 long (max 900 ms) · heap 17.5 → 20.1 MB (14.8 %)
- practice run 3: 49 s · programs 64 → 64 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 150 ms · 132 long (max 900 ms) · heap 17.5 → 20.1 MB (14.9 %)
- practice heap: run 1 → 3 end -0.5 % (gate, budget < 10 %); per run 16.4 / 14.8 / 14.9 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-11-20T16:02:03.818Z PASS (headless real GPU (ANGLE/OpenGL), preset ultra, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 68 ms · ready 3891 ms · transfer 25.52 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- ready: 102 draw calls, 1546115 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1546115 tris, p95 16.8 ms, 0 long
- scope-step1: 61 draw calls, 1270974 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 734055 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 746438 tris, p95 16.7 ms, 1 long
- scope-step4: 55 draw calls, 653310 tris, p95 16.7 ms, 1 long
- scope-step5: 55 draw calls, 672510 tris, p95 16.8 ms, 0 long
- scope-step6: 55 draw calls, 644350 tris, p95 16.7 ms, 1 long
- scope-step7: 63 draw calls, 730913 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 730890 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 556277 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 556278 tris, p95 16.7 ms, 1 long
- outside: 96 draw calls, 1171200 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1566109 tris, p95 16.7 ms, 0 long
- clamp: 97 draw calls, 1171201 tris, p95 16.7 ms, 0 long
- xray: 97 draw calls, 1171201 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 97 draw calls, 1171201 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1534582 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1534581 tris, p95 16.7 ms, 1 long
- m4-cautery: 106 draw calls, 1528704 tris, p95 16.7 ms, 1 long
- m4-staple: 102 draw calls, 1524608 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 93 draw calls, 1057567 tris, p95 16.7 ms, 0 long
- heap 17.5 → 19.5 MB
- long frames 8 (max 267 ms), fps 35.3, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 133.3 ms · 131 long (max 817 ms) · heap 17.4 → 20.1 MB (15.7 %)
- practice run 2: 48 s · programs 64 → 64 · 70 calls / 776089 tris peak (complication 63 / 769404) · p95 150.1 ms · 131 long (max 850 ms) · heap 17.5 → 20.1 MB (14.9 %)
- practice run 3: 48 s · programs 64 → 64 · 69 calls / 773090 tris peak (complication 63 / 769404) · p95 166.6 ms · 130 long (max 817 ms) · heap 17.5 → 20.1 MB (15 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.7 / 14.9 / 15 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-12-03T03:45:56.076Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 128 ms · ready 4567 ms · transfer 25.52 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 722 ms · high 7.6 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.8 ms, 0 long
- scope-step1: 55 draw calls, 874786 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.8 ms, 0 long
- scope-step3: 53 draw calls, 745158 tris, p95 16.8 ms, 0 long
- scope-step4: 55 draw calls, 652030 tris, p95 16.8 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.8 ms, 1 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.8 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1532021 tris, p95 16.7 ms, 1 long
- m4-cautery: 53 draw calls, 762817 tris, p95 16.7 ms, 1 long
- m4-staple: 110 draw calls, 1523584 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 98 draw calls, 1057135 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 7 (max 233 ms), fps 34.6, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 47 s · programs 64 → 64 · 69 calls / 773652 tris peak (complication 64 / 769405) · p95 116.6 ms · 124 long (max 817 ms) · heap 17.3 → 20.1 MB (15.9 %)
- practice run 2: 47 s · programs 64 → 64 · 69 calls / 773090 tris peak (complication 63 / 769404) · p95 116.7 ms · 128 long (max 850 ms) · heap 17.5 → 20.1 MB (14.9 %)
- practice run 3: 48 s · programs 64 → 64 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 150 ms · 131 long (max 800 ms) · heap 17.5 → 20.2 MB (15.1 %)
- practice heap: run 1 → 3 end 0.5 % (gate, budget < 10 %); per run 15.9 / 14.9 / 15.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-12-03T03:50:45.648Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 60 ms · ready 4752 ms · transfer 25.52 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 889 ms · high 7.7 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.8 ms, 0 long
- scope-step2: 48 draw calls, 732391 tris, p95 16.8 ms, 0 long
- scope-step3: 54 draw calls, 745159 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 650190 tris, p95 16.8 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.7 ms, 1 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 55 draw calls, 764770 tris, p95 16.7 ms, 1 long
- m4-cautery: 106 draw calls, 1526144 tris, p95 16.7 ms, 1 long
- m4-staple: 110 draw calls, 1523584 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 98 draw calls, 1057135 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 7 (max 233 ms), fps 33.3, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 64 → 64 · 70 calls / 773089 tris peak (complication 63 / 769404) · p95 116.6 ms · 126 long (max 833 ms) · heap 17.4 → 20.1 MB (16 %)
- practice run 2: 47 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 116.7 ms · 127 long (max 900 ms) · heap 17.5 → 20.1 MB (14.8 %)
- practice run 3: 48 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 116.6 ms · 125 long (max 833 ms) · heap 17.5 → 20.1 MB (15 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16 / 14.8 / 15 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-12-03T04:13:27.821Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 64 ms · ready 4751 ms · transfer 25.52 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 925 ms · high 7.5 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.8 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.8 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 745159 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 652030 tris, p95 16.7 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.7 ms, 1 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1532021 tris, p95 16.7 ms, 1 long
- m4-cautery: 53 draw calls, 762817 tris, p95 16.7 ms, 1 long
- m4-staple: 54 draw calls, 761457 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 98 draw calls, 1057135 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 7 (max 250 ms), fps 35.1, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 149.9 ms · 130 long (max 783 ms) · heap 17.4 → 20.6 MB (18.4 %)
- practice run 2: 47 s · programs 64 → 64 · 70 calls / 776089 tris peak (complication 59 / 767977) · p95 116.6 ms · 124 long (max 833 ms) · heap 17.5 → 20.1 MB (14.7 %)
- practice run 3: 48 s · programs 64 → 64 · 70 calls / 773200 tris peak (complication 63 / 769404) · p95 150 ms · 131 long (max 783 ms) · heap 17.5 → 20.2 MB (15.1 %)
- practice heap: run 1 → 3 end -1.9 % (gate, budget < 10 %); per run 18.4 / 14.7 / 15.1 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-12-03T04:19:16.375Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 120 ms · ready 4596 ms · transfer 25.52 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 720 ms · high 7.8 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.8 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 745159 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 650190 tris, p95 16.7 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.8 ms, 1 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 54 draw calls, 764769 tris, p95 16.7 ms, 1 long
- m4-cautery: 106 draw calls, 1526144 tris, p95 16.8 ms, 1 long
- m4-staple: 54 draw calls, 761457 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 98 draw calls, 1057135 tris, p95 16.8 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 6 (max 233 ms), fps 35.3, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 149.9 ms · 132 long (max 767 ms) · heap 17.3 → 20.1 MB (16.1 %)
- practice run 2: 48 s · programs 64 → 64 · 70 calls / 773089 tris peak (complication 63 / 769404) · p95 116.7 ms · 127 long (max 867 ms) · heap 17.5 → 20.2 MB (15.1 %)
- practice run 3: 47 s · programs 64 → 64 · 70 calls / 776089 tris peak (complication 63 / 769404) · p95 116.7 ms · 129 long (max 833 ms) · heap 17.5 → 20.1 MB (14.8 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16.1 / 15.1 / 14.8 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-12-03T04:42:18.797Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 64 ms · ready 4643 ms · transfer 25.53 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 821 ms · high 7.6 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.7 ms, 0 long
- scope-step1: 54 draw calls, 874785 tris, p95 16.8 ms, 0 long
- scope-step2: 48 draw calls, 732774 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 745158 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 650190 tris, p95 16.8 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.8 ms, 1 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.8 ms, 0 long
- scope-step7: 63 draw calls, 729633 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.8 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1532021 tris, p95 16.7 ms, 1 long
- m4-cautery: 106 draw calls, 1526144 tris, p95 16.7 ms, 1 long
- m4-staple: 110 draw calls, 1523584 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 98 draw calls, 1057135 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 7 (max 200 ms), fps 32.9, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 64 → 64 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 150 ms · 129 long (max 800 ms) · heap 17.4 → 20.1 MB (15.9 %)
- practice run 2: 47 s · programs 64 → 64 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 116.6 ms · 126 long (max 733 ms) · heap 17.5 → 20.1 MB (14.9 %)
- practice run 3: 48 s · programs 64 → 64 · 70 calls / 776089 tris peak (complication 63 / 769404) · p95 149.9 ms · 131 long (max 817 ms) · heap 17.5 → 20.1 MB (14.8 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.9 / 14.9 / 14.8 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-12-03T04:49:33.884Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 56 ms · ready 4531 ms · transfer 25.53 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 706 ms · high 7.6 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 745159 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 652030 tris, p95 16.7 ms, 0 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.7 ms, 1 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 729611 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.8 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1532021 tris, p95 16.7 ms, 1 long
- m4-cautery: 106 draw calls, 1526144 tris, p95 16.7 ms, 1 long
- m4-staple: 52 draw calls, 760770 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 93 draw calls, 1056287 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 6 (max 200 ms), fps 36.4, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 47 s · programs 64 → 64 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 116.7 ms · 127 long (max 767 ms) · heap 17.4 → 20.2 MB (16.2 %)
- practice run 2: 47 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 116.6 ms · 121 long (max 850 ms) · heap 17.5 → 20.1 MB (15 %)
- practice run 3: 47 s · programs 64 → 64 · 69 calls / 776089 tris peak (complication 58 / 767976) · p95 149.9 ms · 126 long (max 767 ms) · heap 17.5 → 20.2 MB (15.2 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16.2 / 15 / 15.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-12-03T05:08:43.759Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 56 ms · ready 4710 ms · transfer 25.53 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 816 ms · high 7.6 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.8 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.8 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.7 ms, 0 long
- scope-step2: 48 draw calls, 732774 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 745158 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 650190 tris, p95 16.8 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.8 ms, 0 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.8 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1532021 tris, p95 16.7 ms, 1 long
- m4-cautery: 106 draw calls, 1526144 tris, p95 16.8 ms, 1 long
- m4-staple: 110 draw calls, 1523584 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 98 draw calls, 1057135 tris, p95 16.8 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 5 (max 217 ms), fps 36, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 64 → 64 · 69 calls / 773652 tris peak (complication 63 / 769404) · p95 149.9 ms · 129 long (max 783 ms) · heap 17.4 → 20.1 MB (16 %)
- practice run 2: 48 s · programs 64 → 64 · 70 calls / 776089 tris peak (complication 63 / 769404) · p95 116.7 ms · 123 long (max 933 ms) · heap 17.8 → 20.1 MB (13.1 %)
- practice run 3: 47 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 116.7 ms · 128 long (max 783 ms) · heap 17.5 → 20.1 MB (15 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16 / 13.1 / 15 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-12-03T05:14:19.390Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 64 ms · ready 4679 ms · transfer 25.53 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 840 ms · high 7.5 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.8 ms, 0 long
- scope-step2: 48 draw calls, 732391 tris, p95 16.8 ms, 0 long
- scope-step3: 53 draw calls, 745158 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 652030 tris, p95 16.7 ms, 1 long
- scope-step5: 56 draw calls, 671231 tris, p95 16.8 ms, 1 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.8 ms, 0 long
- m4-tools: 113 draw calls, 1532021 tris, p95 16.7 ms, 1 long
- m4-cautery: 106 draw calls, 1526144 tris, p95 16.7 ms, 1 long
- m4-staple: 110 draw calls, 1523584 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 98 draw calls, 1057135 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 8 (max 250 ms), fps 34.8, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 116.7 ms · 130 long (max 767 ms) · heap 17.4 → 20.2 MB (16.1 %)
- practice run 2: 47 s · programs 64 → 64 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 116.7 ms · 130 long (max 833 ms) · heap 17.5 → 20.3 MB (15.6 %)
- practice run 3: 47 s · programs 64 → 64 · 70 calls / 773653 tris peak (complication 63 / 769404) · p95 133.2 ms · 129 long (max 883 ms) · heap 17.5 → 20.1 MB (15 %)
- practice heap: run 1 → 3 end -0.5 % (gate, budget < 10 %); per run 16.1 / 15.6 / 15 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-12-03T05:33:48.466Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 60 ms · ready 4679 ms · transfer 25.53 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 874 ms · high 7.5 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 745158 tris, p95 16.7 ms, 0 long
- scope-step4: 56 draw calls, 652031 tris, p95 16.8 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 33.3 ms, 1 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.8 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 54 draw calls, 764769 tris, p95 16.8 ms, 1 long
- m4-cautery: 53 draw calls, 762817 tris, p95 16.7 ms, 1 long
- m4-staple: 102 draw calls, 1522048 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 93 draw calls, 1056287 tris, p95 16.8 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 8 (max 250 ms), fps 35.1, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 116.7 ms · 126 long (max 700 ms) · heap 17.6 → 20.1 MB (14.3 %)
- practice run 2: 48 s · programs 64 → 64 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 116.7 ms · 126 long (max 717 ms) · heap 17.5 → 20.2 MB (15.1 %)
- practice run 3: 48 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 116.7 ms · 130 long (max 900 ms) · heap 17.5 → 20.2 MB (15.2 %)
- practice heap: run 1 → 3 end 0.5 % (gate, budget < 10 %); per run 14.3 / 15.1 / 15.2 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-12-03T05:41:04.220Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 108 ms · ready 4592 ms · transfer 25.53 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 707 ms · high 7.5 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 101 draw calls, 1544834 tris, p95 16.8 ms, 0 long
- scope-step1: 60 draw calls, 1269693 tris, p95 16.8 ms, 0 long
- scope-step2: 48 draw calls, 732774 tris, p95 16.7 ms, 0 long
- scope-step3: 54 draw calls, 745159 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 652030 tris, p95 16.7 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.7 ms, 0 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.8 ms, 1 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.8 ms, 0 long
- m4-tools: 54 draw calls, 764769 tris, p95 16.8 ms, 1 long
- m4-cautery: 106 draw calls, 1526144 tris, p95 16.7 ms, 1 long
- m4-staple: 110 draw calls, 1523584 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 98 draw calls, 1057135 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 6 (max 233 ms), fps 35.8, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 47 s · programs 64 → 64 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 150 ms · 128 long (max 700 ms) · heap 17.4 → 20.2 MB (16 %)
- practice run 2: 47 s · programs 64 → 64 · 70 calls / 773090 tris peak (complication 63 / 769404) · p95 116.7 ms · 125 long (max 767 ms) · heap 17.5 → 20.1 MB (15 %)
- practice run 3: 47 s · programs 64 → 64 · 70 calls / 776089 tris peak (complication 63 / 769404) · p95 116.7 ms · 124 long (max 883 ms) · heap 17.5 → 20.1 MB (14.7 %)
- practice heap: run 1 → 3 end -0.5 % (gate, budget < 10 %); per run 16 / 15 / 14.7 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-12-03T05:59:11.438Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 64 ms · ready 4564 ms · transfer 25.53 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 723 ms · high 7.5 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 745158 tris, p95 16.7 ms, 0 long
- scope-step4: 54 draw calls, 650190 tris, p95 16.8 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.8 ms, 0 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.8 ms, 1 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 65 draw calls, 729611 tris, p95 16.7 ms, 0 long
- scope-step9: 35 draw calls, 554998 tris, p95 16.7 ms, 0 long
- scope-rig: 35 draw calls, 554998 tris, p95 16.7 ms, 0 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1532021 tris, p95 16.7 ms, 1 long
- m4-cautery: 106 draw calls, 1526144 tris, p95 16.7 ms, 1 long
- m4-staple: 110 draw calls, 1523584 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 98 draw calls, 1057135 tris, p95 16.7 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 6 (max 217 ms), fps 35.1, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 64 → 64 · 70 calls / 776089 tris peak (complication 63 / 769404) · p95 150 ms · 131 long (max 917 ms) · heap 17.3 → 20.1 MB (16.2 %)
- practice run 2: 47 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 149.9 ms · 127 long (max 783 ms) · heap 17.5 → 20.1 MB (14.7 %)
- practice run 3: 47 s · programs 64 → 64 · 70 calls / 773652 tris peak (complication 63 / 769404) · p95 116.8 ms · 126 long (max 767 ms) · heap 17.5 → 20.1 MB (14.9 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 16.2 / 14.7 / 14.9 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-12-03T07:56:58.611Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 56 ms · ready 4580 ms · transfer 25.53 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 766 ms · high 8.4 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 745158 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 652030 tris, p95 16.7 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.7 ms, 0 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.8 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 1 long
- outside: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- olv: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 55 draw calls, 764770 tris, p95 16.7 ms, 0 long
- m4-tools: 113 draw calls, 1532021 tris, p95 16.7 ms, 1 long
- m4-cautery: 53 draw calls, 762817 tris, p95 16.8 ms, 1 long
- m4-staple: 51 draw calls, 760769 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 93 draw calls, 1056287 tris, p95 16.8 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 7 (max 217 ms), fps 36, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 47 s · programs 64 → 64 · 69 calls / 773652 tris peak (complication 63 / 769404) · p95 100.1 ms · 126 long (max 833 ms) · heap 17.3 → 20.1 MB (15.8 %)
- practice run 2: 48 s · programs 64 → 64 · 69 calls / 773090 tris peak (complication 63 / 769404) · p95 133.3 ms · 129 long (max 933 ms) · heap 17.5 → 20.2 MB (14.9 %)
- practice run 3: 48 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 133.3 ms · 131 long (max 850 ms) · heap 17.5 → 20.1 MB (15 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.8 / 14.9 / 15 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-12-03T11:18:44.906Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 72 ms · ready 4635 ms · transfer 25.53 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 840 ms · high 8.4 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.8 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.8 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.8 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 745158 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 652030 tris, p95 16.7 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.7 ms, 1 long
- scope-step6: 55 draw calls, 643070 tris, p95 49.9 ms, 1 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.8 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 1 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- clamp: 96 draw calls, 1169920 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 54 draw calls, 764769 tris, p95 16.7 ms, 1 long
- m4-cautery: 54 draw calls, 762818 tris, p95 16.8 ms, 1 long
- m4-staple: 102 draw calls, 1522048 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 93 draw calls, 1056287 tris, p95 16.8 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 8 (max 200 ms), fps 37.5, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 47 s · programs 64 → 64 · 69 calls / 773090 tris peak (complication 63 / 769404) · p95 116.7 ms · 129 long (max 733 ms) · heap 17.4 → 20.1 MB (15.9 %)
- practice run 2: 47 s · programs 64 → 64 · 70 calls / 776089 tris peak (complication 63 / 769404) · p95 116.7 ms · 130 long (max 883 ms) · heap 17.5 → 20.1 MB (15.2 %)
- practice run 3: 48 s · programs 64 → 64 · 70 calls / 776089 tris peak (complication 63 / 769404) · p95 116.7 ms · 128 long (max 833 ms) · heap 17.5 → 20.1 MB (14.9 %)
- practice heap: run 1 → 3 end 0 % (gate, budget < 10 %); per run 15.9 / 15.2 / 14.9 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-12-03T13:02:35.402Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 88 ms · ready 4576 ms · transfer 25.53 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 746 ms · high 8.4 ms/frame → high
- ready: 102 draw calls, 1544835 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 745158 tris, p95 16.8 ms, 1 long
- scope-step4: 55 draw calls, 652030 tris, p95 16.7 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.8 ms, 1 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.7 ms, 0 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.8 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.8 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 1 long
- outside: 96 draw calls, 1169920 tris, p95 16.8 ms, 0 long
- olv: 97 draw calls, 1169921 tris, p95 16.8 ms, 0 long
- clamp: 97 draw calls, 1169921 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.8 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.8 ms, 0 long
- m4-tools: 113 draw calls, 1532021 tris, p95 16.7 ms, 1 long
- m4-cautery: 53 draw calls, 762817 tris, p95 33.4 ms, 1 long
- m4-staple: 51 draw calls, 760769 tris, p95 16.7 ms, 1 long
- m4-outside-hands: 93 draw calls, 1056287 tris, p95 16.8 ms, 0 long
- heap 17.6 → 19.6 MB
- long frames 8 (max 200 ms), fps 36, frame p95 16.8 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 64 → 64 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 150 ms · 132 long (max 900 ms) · heap 17.4 → 20.2 MB (16.3 %)
- practice run 2: 48 s · programs 64 → 64 · 69 calls / 776089 tris peak (complication 63 / 769404) · p95 150 ms · 135 long (max 867 ms) · heap 17.5 → 20.2 MB (15.4 %)
- practice run 3: 47 s · programs 64 → 64 · 69 calls / 774490 tris peak (complication 64 / 769405) · p95 116.7 ms · 129 long (max 800 ms) · heap 17.5 → 20.1 MB (15 %)
- practice heap: run 1 → 3 end -0.5 % (gate, budget < 10 %); per run 16.3 / 15.4 / 15 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod

### 2026-12-29T11:14:40.263Z PASS (headless real GPU (ANGLE/OpenGL), preset medium, 1280×720, script: orbit + window.__sim.probeScript (guided steps 1–9, rig, outside, OLV, clamp, X-ray, M4) + 3 practice runs (PA01→PA33 + 1 complication))
- FCP 56 ms · ready 4633 ms · transfer 25.58 MB
- programs 64 → 64 · textures 128 (≈ 86.4 MB)
- tier benchmark 756 ms · high 7.5 ms/frame → high
- ready: 101 draw calls, 1544834 tris, p95 16.7 ms, 1 long
- orbit: 102 draw calls, 1544835 tris, p95 16.7 ms, 0 long
- scope-step1: 61 draw calls, 1269694 tris, p95 16.7 ms, 0 long
- scope-step2: 49 draw calls, 732775 tris, p95 16.7 ms, 0 long
- scope-step3: 53 draw calls, 745158 tris, p95 16.7 ms, 0 long
- scope-step4: 55 draw calls, 652030 tris, p95 16.8 ms, 1 long
- scope-step5: 55 draw calls, 671230 tris, p95 16.7 ms, 0 long
- scope-step6: 55 draw calls, 643070 tris, p95 16.7 ms, 1 long
- scope-step7: 62 draw calls, 727793 tris, p95 16.7 ms, 0 long
- scope-step8: 64 draw calls, 729610 tris, p95 16.7 ms, 0 long
- scope-step9: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- scope-rig: 34 draw calls, 554997 tris, p95 16.7 ms, 0 long
- outside: 102 draw calls, 1564828 tris, p95 16.7 ms, 0 long
- olv: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- clamp: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- xray: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- opacity-cutaway: 103 draw calls, 1564829 tris, p95 16.7 ms, 0 long
- m4-scope: 114 draw calls, 1532022 tris, p95 16.7 ms, 0 long
- m4-tools: 54 draw calls, 764769 tris, p95 16.7 ms, 1 long
- m4-cautery: 106 draw calls, 1526144 tris, p95 16.7 ms, 1 long
- m4-staple: 54 draw calls, 761457 tris, p95 16.8 ms, 1 long
- m4-outside-hands: 98 draw calls, 1057135 tris, p95 16.8 ms, 1 long
- heap 17.6 → 19.6 MB
- long frames 7 (max 233 ms), fps 32.1, frame p95 16.7 ms — NOT representative (headless, test-driven)
- practice run 1: 48 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 150 ms · 133 long (max 800 ms) · heap 17.4 → 20.2 MB (16.2 %)
- practice run 2: 48 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 133.3 ms · 129 long (max 917 ms) · heap 17.5 → 20.1 MB (15 %)
- practice run 3: 48 s · programs 64 → 64 · 69 calls / 773089 tris peak (complication 63 / 769404) · p95 133.3 ms · 132 long (max 833 ms) · heap 17.6 → 20.3 MB (15.4 %)
- practice heap: run 1 → 3 end 0.5 % (gate, budget < 10 %); per run 16.2 / 15 / 15.4 % (informational, incl. lazy debrief chunk); reload per run, see qa/perf.json heapMethod
- bullectomy (full operation, high): ready 1002 ms · transfer 5.5 MB · programs 13 → 13 · 24 calls / 181294 tris peak · p95 16.7 ms · 0 long
