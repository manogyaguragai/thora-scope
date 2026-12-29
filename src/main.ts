import { AxesHelper, Box3, PerspectiveCamera, Scene } from 'three';
import type { Mesh } from 'three';
import type { M3 } from './app/wireM3';
import type { M4 } from './app/wireM4';
import type { M5, M5Context } from './app/wireM5';
import type { VitalsMonitor } from './app/wireM7';
import type { Stumps } from './scene/stumps';
import type { FissureGuide } from './scene/fissureGuide';
import {
  AdaptiveResolution,
  applyPixelRatio,
  loadQualityChoice,
  nextLowerPreset,
} from './core/adaptiveResolution';
import { config } from './core/config';
import { armReady } from './core/perf';
import { pickQuality, saveBenchResult } from './core/quality';
import type { QualityName, QualityPick } from './core/quality';
import { setContactShadowEnabled } from './scene/contactShadow';
import { createRenderer, holdRendering, releaseRendering, requestRender, startLoop } from './core/renderer';
import {
  registerWarmupHook,
  registerWarmupObject,
  registerWarmupView,
  runLoadingStages,
} from './scene/loadingStages';
import { beatWarmupViews } from './scene/beatViews';
import { WALK_STEPS } from './app/walkthrough/steps';
import { aimStepPoses, createCameraRig } from './scene/cameras';
import type { CameraRig, ViewMode } from './scene/cameras';
import { buildOtRoom } from './scene/otRoom';
import type { OtRoom } from './scene/otRoom';
import { createPostFx } from './scene/postfx';
import {
  applyRealism,
  graspUniforms,
  setChainRow,
  setFade,
  setHeartbeat,
  setWetFilmScale,
} from './scene/materials';
import { setCentrelinePoints } from './scene/veinCentreline';
import { buildMorphBindings, collectMorphMeshes, updateMorphs } from './scene/morphs';
import type { MorphBindings } from './scene/morphs';
import { ANATOMY } from './content/anatomy';
import type { Anatomy } from './content/anatomy';
import { GUIDED_STEPS } from './content/steps';
import { createGuided } from './sim/guided';
import type { Guided } from './sim/guided';
import { getMode, MODES, onModeChange, setMode } from './sim/modes';
import type { Mode } from './sim/modes';
import { tickSim } from './sim/physiology';
import { readPorts } from './sim/ports';
import { clampRMLReinflate, createState, releaseClamp, setLobe, startOLV } from './sim/state';
import type { AppState, Lobe } from './sim/state';
import type { ProbeResult } from './sim/probe';
import { applyVisibility, createStepVisibility, getStep, STEPS } from './sim/steps';
import { fissureGuideConfig } from './scene/fissureGuide.config';
import { mountGuidedPanel } from './ui/guidedPanel';
import { irisOpen, setOverall, setStage, showError } from './ui/loadingScreen';
import { isSlice1 } from './slice1/flag';
import { mountShell } from './ui/shell';
import type { Shell } from './ui/shell';

const params = new URLSearchParams(location.search);
// M3 controls + BVH picking: own chunk (keeps the initial JS in budget), fetched beside the glb download.
const m3Chunk = import('./app/wireM3');
const m4Chunk = import('./app/wireM4'); // M4 instruments + actions, own chunk
const veinChunk = import('./scene/veinChain'); // T922 vein chains (XPBD solver), built after the centreline fit
const stumpsChunk = import('./scene/stumps'); // T834 division stumps (built at load)
const fissureChunk = import('./scene/fissureGuide'); // T851 step-7 dotted fissure guide (built at load)
// T863 (FEEDBACK_GUIDED_v1 §2.4): every other lazy chunk (modes, panels, debrief, vitals) is fetched now and awaited
// in the warm-up stage, so nothing downloads after "ready"; they stay separate chunks (initial-JS budget).
const lateChunks = Promise.all([
  import('./app/wireM5'),
  import('./app/wireM6'),
  import('./ui/quiz'),
  import('./ui/physiologyPanel'),
  import('./ui/helpOverlay'),
  import('./ui/debrief'),
  import('./app/wireM7'),
]);
// T1100: ?slice=s1 only — the slice-1 chunk + its blockout/sim data download beside the base model (never otherwise).
const slice1Load = isSlice1()
  ? import('./slice1').then(async (s) => ({ s, data: await s.loadSlice1() }))
  : null;
const debug = params.has('debug');
const { holdFraction, stages } = config.loading;
// ?view=scope|outside (?scope = legacy alias from T105) and ?step=N (implies a step camera for the scope).
const urlStep = Number(params.get('step'));
const initialStep = STEPS.some((s) => s.step === urlStep) ? urlStep : 0;
const initialView: ViewMode =
  params.get('view') === 'scope' || (!params.has('view') && params.has('scope')) ? 'scope' : 'outside';

declare global {
  interface Window {
    __sim: {
      state: AppState;
      /** RML hilum model manifest (src/content/anatomy.json), for tests. */
      anatomy: Anatomy;
      morphs: MorphBindings | null;
      cmd: {
        startOLV: () => void;
        clamp: () => void;
        release: () => void;
        setLobe: (lobe: Lobe, v: number) => void;
      };
      /** Apply procedure step n (state tweens, hidden set, step camera); instant skips tweens/transition. */
      setStep: (n: number, instant?: boolean) => void;
      setView: (mode: ViewMode, instant?: boolean) => void;
      /** null until the model is loaded. */
      rig: CameraRig | null;
      /** Guided controller (transitioning = fades still running); null until the model is loaded. */
      guided: Guided | null;
      /** M3 controls (scope rig, picking, hotbar, viewing aids); null until the model is loaded. */
      m3: M3 | null;
      /** M4 instruments + surgical actions; null until the model is loaded. */
      m4: M4 | null;
      /** M5 practice run (lazy chunk, wired on the first switch to Practice). */
      m5: M5 | null;
      /** perf:probe scripted run (lazy chunk src/sim/probe.ts); phase(name) tags the stats that follow. */
      probeScript?: (phase: (name: string) => void) => Promise<ProbeResult>;
      /** e2e / probe: select a tool and place it on a target through the first port that works (lazy probe chunk). */
      placeTool?: (id: string, target: string, sub?: string, port?: string) => Promise<string>;
      /** T813 static OT room (outside view only); null until the model is loaded. */
      room: OtRoom | null;
      /** T834 division stumps + staple lines; null until the model is loaded. */
      stumps: Stumps | null;
      /** T851 step-7 fissure guide (segments fired = sim.fissure.fired); null until the model is loaded. */
      fissure: FissureGuide | null;
      /** T860 guided walkthrough engine (wired with M4 at load; types.ts WalkthroughHook). */
      walkthrough?: import('./app/walkthrough/types').WalkthroughHook;
      /** T861 walkthrough highlight (types.ts HighlightApi); set at load. */
      highlight?: import('./scene/highlight').Highlight;
      /** T922 chain-driven veins (test hooks: pushTest, stats, setEnabled); null until the model is loaded. */
      veinChain?: import('./scene/veinChain').VeinChain | null;
      /** T1100 slice 1 (`?slice=s1` only): bo_* meshes, sim data, config, debug views. */
      slice1?: import('./slice1').Slice1Handle;
    };
  }
}

const state = createState();
const sim: Window['__sim'] = {
  state,
  anatomy: ANATOMY,
  morphs: null,
  cmd: {
    startOLV: () => startOLV(state),
    clamp: () => clampRMLReinflate(state),
    release: () => releaseClamp(state),
    setLobe: (lobe, v) => setLobe(state, lobe, v),
  },
  setStep: () => {},
  setView: () => {},
  rig: null,
  guided: null,
  m3: null,
  m4: null,
  m5: null,
  room: null,
  stumps: null,
  fissure: null,
};
window.__sim = sim;

if (params.has('holdload')) {
  // Debug only (screenshots): freeze at the download stage; never loads.
  setStage(stages.download.label, holdFraction);
  setOverall(holdFraction * stages.download.weight);
} else {
  main().catch((e: unknown) =>
    showError(e instanceof Error ? e.message : String(e), {
      onRetry: () => location.reload(),
      onLowQuality: () => {
        const url = new URL(location.href);
        url.searchParams.set('quality', 'low');
        location.assign(url);
      },
    }),
  );
}

function makeRenderer(app: HTMLElement): {
  renderer: ReturnType<typeof createRenderer>;
  pick: QualityPick;
  locked: boolean;
} {
  // T950 tier: ?quality= wins, then the persisted settings choice, then the stored benchmark result, else the device
  // class. A chosen tier adapts unless locked (or set by URL). The benchmark runs only when nothing is stored.
  const choice = loadQualityChoice();
  const locked = choice.locked || params.has('quality');
  const pick = pickQuality(params, choice.preset); // throws if WebGL2 is missing
  const benchmark = pick.benchmark && !choice.locked;
  window.__perf.preset = pick.name;
  try {
    return { renderer: createRenderer(app, pick.preset), pick: { ...pick, benchmark }, locked };
  } catch {
    throw new Error('WebGL2 is not available. Use a current desktop Chrome, Edge, Firefox or Safari.');
  }
}

async function main(): Promise<void> {
  const app = document.getElementById('app');
  if (!app) throw new Error('#app missing');
  const { renderer, pick, locked } = makeRenderer(app);
  const { name, preset } = pick;
  setContactShadowEnabled(preset.contactShadow); // T950 tier switches (uniform / load-time values only)
  setWetFilmScale(preset.wetFilm);
  if (params.has('failload')) throw new Error('Forced load failure (?failload).');
  const post = createPostFx(renderer, preset);
  let quality = name;
  const adaptive = new AdaptiveResolution(Math.min(window.devicePixelRatio, preset.maxPixelRatio));
  adaptive.setMaxRatio(Math.min(window.devicePixelRatio, preset.maxPixelRatio), preset.minRatio); // T950 tier floor
  adaptive.setLocked(locked);
  if (params.has('perf'))
    void import('./ui/perfOverlay').then((m) => m.mountPerfOverlay(() => renderer.getPixelRatio()));
  // T924: ?tune panel (lazy chunk, never fetched without ?tune): live config tuning + JSON export.
  if (params.has('tune')) void import('./ui/tunePanel').then((m) => m.mountTunePanel());
  // Sustained low fps at the minimum ratio: step down one preset via uniforms + ratio ceiling only.
  // ponytail: MSAA / half-res targets keep the load-time preset (changing them needs a reload).
  const downgrade = (): void => {
    quality = nextLowerPreset(quality) ?? quality;
    const p = config.quality.presets[quality];
    window.__perf.preset = quality;
    post.uniforms.uCA.value = p.postFx.chromaticAberration ? config.postfx.chromaticAberration : 0;
    post.uniforms.uGrain.value = p.postFx.grain ? config.postfx.grain : 0;
    setContactShadowEnabled(p.contactShadow);
    adaptive.setMaxRatio(Math.min(window.devicePixelRatio, p.maxPixelRatio), p.minRatio); // clears the request
  };
  const scene = new Scene();
  // viewCamera: the one rendered camera; the rig (created at load) drives its pose for scope + outside views.
  const camera = new PerspectiveCamera(
    config.camera.fovDeg,
    window.innerWidth / window.innerHeight,
    config.camera.near,
    config.camera.far,
  );
  scene.add(camera); // the scope headlight (applyRealism) is its child, so it follows step cams and orbit

  let overlay: HTMLDivElement | null = null;
  if (debug) {
    scene.add(new AxesHelper(config.debug.axesSize));
    overlay = document.createElement('div');
    overlay.id = 'debug-overlay';
    overlay.style.cssText =
      'position:fixed;left:var(--space-2);bottom:var(--space-2);padding:var(--space-1);background:var(--color-surface);border:var(--border-width) solid var(--color-border);border-radius:var(--radius-sm);font:12px/1.4 monospace;white-space:pre;pointer-events:none';
    overlay.textContent = 'loading…';
    app.append(overlay);
  }

  let axisLine = '';
  const showHover = (name: string | null): void => {
    if (overlay) overlay.textContent = `${axisLine}\nhover: ${name ?? '—'}`;
  };

  let vitals: VitalsMonitor | null = null; // T814, lazy chunk wired after "ready"
  let lastNow = 0;
  function frame(now: number): void {
    if (lastNow) applyPixelRatio(renderer, adaptive.update(now - lastNow));
    lastNow = now;
    if (adaptive.downgradeRequested) downgrade();
    tickSim(state, now);
    setHeartbeat(state.heartbeat); // T831 code pulse on the PA tree / RML arteries / pericardium (uniform only)
    vitals?.tick(now);
    sim.rig?.update(now);
    sim.guided?.update(now);
    if (sim.morphs) updateMorphs(sim.morphs, state);
    sim.m3?.update(now);
    sim.m4?.update(now);
    sim.slice1?.tick(now); // T1101: slice-1 soft bodies (flag on only)
    sim.veinChain?.update(now); // T922: after morphs (channel values) and M4 (grasp offset, instruments)
    if (sim.m4) sim.fissure?.update(state, sim.m4.finish);
    sim.highlight?.update(now);
    sim.m5?.update(now);
    sim.stumps?.sync();
  }

  let m5Ctx: M5Context | null = null; // set once M4 is wired
  const mountUi = (g: Guided): Shell => {
    const shell = mountShell(app, setMode);
    mountGuidedPanel(shell, g, GUIDED_STEPS);
    let closePhysiology: (() => void) | null = null;
    onModeChange((m) => {
      shell.setMode(m);
      const m3 = sim.m3;
      if (m === 'practice' && m5Ctx && !sim.m5) {
        const c = m5Ctx;
        void import('./app/wireM5').then((p) => (sim.m5 ??= p.wireM5(c)));
      }
      if (m === 'quiz' && m3) {
        const gate = { holdRendering, releaseRendering, requestRender };
        void import('./app/wireM6').then((q) => q.enterQuiz({ host: shell.inspector, m3, ...gate }));
      }
      if (m !== 'physiology') {
        closePhysiology?.();
        closePhysiology = null;
        return;
      }
      void import('./ui/physiologyPanel').then(({ mountPhysiologyPanel }) => {
        if (getMode() === 'physiology' && !closePhysiology)
          closePhysiology = mountPhysiologyPanel(shell.inspector, sim);
      });
    });
    return shell;
  };

  const [{ wireM3 }, { wireM4 }, { buildStumps }, { buildFissureGuide }] = await Promise.all([
    m3Chunk,
    m4Chunk,
    stumpsChunk,
    fissureChunk,
  ]);
  const { buildHighlight } = await import('./scene/highlight'); // T861 (shares the fissure-guide chunk)
  registerWarmupHook(async () => void (await lateChunks));
  // T950: first visit (nothing stored): time the tiers offscreen. The result applies from the next load; a lower
  // result steps this session down now via the no-recompile downgrade path (a higher one waits for the reload).
  if (pick.benchmark)
    registerWarmupHook(async (r) => {
      const { runTierBenchmark } = await import('./core/tierBenchmark'); // first visit only (initial-JS budget)
      const b = await runTierBenchmark(r, scene, camera, pick.gpuClass);
      saveBenchResult({ tier: b.tier, gpu: pick.gpu });
      const ms = Object.entries(b.frameMs).map(([q, t]) => `${q} ${t.toFixed(1)}`);
      console.info(`[quality] benchmark ${b.ms.toFixed(0)} ms · ${ms.join(' · ')} ms/frame → ${b.tier}`);
      const order: readonly QualityName[] = config.quality.order;
      while (order.indexOf(quality) > order.indexOf(b.tier)) downgrade();
    });
  const slice1 = await slice1Load; // T1100: placed with the model so its programs compile in the loading stages
  setCentrelinePoints(preset.chainPoints); // T922: vein chain K = the tier's chainPoints (fixed for the session)
  const { axis } = await runLoadingStages(
    renderer,
    scene,
    camera,
    (gltf, instrumentsGlb) => {
      const m = gltf.scene;
      scene.add(m);
      registerWarmupObject(applyRealism(scene, renderer, camera, m)); // X-ray variants compile in stage 4
      if (slice1) sim.slice1 = slice1.s.installSlice1(scene, m, slice1.data);
      sim.morphs = buildMorphBindings(collectMorphMeshes(m));
      // T813: theatre fitted around the unmoved patient's skin, in the scene before the compile stage.
      const room = (sim.room = buildOtRoom(scene, new Box3().setFromObject(m.getObjectByName('skin') ?? m)));
      const v = createStepVisibility((name) => m.getObjectByName(name));
      applyVisibility(v, state); // default_hidden
      const r = (sim.rig = createCameraRig(
        camera,
        renderer.domElement,
        m.getObjectByName('thorax_root') ?? m,
        gltf.cameras,
        post.uniforms.uScopeMode,
        (mode) => {
          v.scope = mode === 'scope';
          room.setVisible(mode === 'outside');
          applyVisibility(v, state);
          sim.m3?.reapplyLayers();
        },
      ));
      // T886: the Guided-only scope hides (config.scope.guidedHidden) follow the mode.
      onModeChange(() => {
        applyVisibility(v, state);
        sim.m3?.reapplyLayers();
      });
      const ports = readPorts(m);
      aimStepPoses(r, m, ports); // T830: steps 2–5 aimed from their port at the hilum
      for (const c of beatWarmupViews(WALK_STEPS, ports, m, camera)) registerWarmupView(c); // T863
      const g = (sim.guided = createGuided({
        vis: v,
        state,
        setCamera: (cam, instant) => r.setScopeCamera(cam, instant),
        setFade: (o, a) => setFade(o as Mesh, a), // non-mesh nodes have no variants: they switch at the end
      }));
      sim.setStep = (n, instant = false) => g.goTo(n, instant);
      sim.setView = (mode, instant = false) => r.setView(mode, instant);
      sim.setStep(initialStep || config.steps.defaultStep, true); // guided is the default mode
      sim.setView(initialView, true);
      r.update(0);
      sim.probeScript = (phase) => import('./sim/probe').then((p) => p.runProbeScript(sim, scene, phase));
      sim.placeTool = (...a) => import('./sim/probe').then((p) => p.placeTool(sim, scene, ...a));
      const shell = mountUi(g); // under the loading screen until the iris opens
      const ui = {
        app,
        canvas: renderer.domElement,
        model: m,
        camera,
        rig: r,
        guided: g,
        state,
        vis: v,
        shell,
      };
      const ctx = { ...ui, setView: (mode: ViewMode) => sim.setView(mode), onHover: showHover };
      const m3 = (sim.m3 = wireM3(ctx));
      const m4 = (sim.m4 = wireM4({
        ...ctx,
        m3,
        instrumentsGlb, // T1007/T1008: modelled grasper, peanut, stapler
        scene,
        renderer,
        preset,
        fog: post.uniforms.uFog,
        gain: post.uniforms.uGain, // T860 reduced-motion dips
      }));
      // After picking (stumps are not pickable), before the compile stage (titanium program compiles at load).
      sim.stumps = buildStumps(m);
      const fg = (sim.fissure = buildFissureGuide(
        m,
        r.scopePoseOf(getStep(fissureGuideConfig.step).camera).position,
      ));
      m4.fissure = fg; // T853: the user's stapler seats on its next segment
      scene.add(fg.group);
      registerWarmupObject(fg.group);
      const hl = (sim.highlight = buildHighlight(m, fg.segments)); // T861: after applyRealism (clipping arrays), before compile
      scene.add(hl.group);
      registerWarmupObject(hl.group);
      m5Ctx = { ...ui, m3, m4, gain: post.uniforms.uGain, setStep: sim.setStep, setView: sim.setView };
    },
    preset.textureDownscale,
    name, // T986: this tier's texture pack only
  );
  // T922: the centrelines are fitted inside runLoadingStages (after place), so the chains are built here.
  sim.veinChain = (await veinChunk).buildVeinChain({
    root: scene,
    values: () => sim.morphs?.values ?? null,
    heartbeat: () => state.heartbeat,
    grasp: graspUniforms,
    instruments: () => sim.m4?.inst.root ?? null,
    setRow: setChainRow,
  });
  // T923: vein division = chain split (M4 fire), over-stretch → the practice bleed (wireM5 sets m4.onOverstretch).
  if (sim.m4) sim.m4.veinChain = sim.veinChain;
  if (sim.veinChain) sim.veinChain.onOverstretch = (name, p) => sim.m4?.onOverstretch?.(name, p);
  axisLine = axis;
  showHover(null);
  // Visible loop only after all five stages; "ready" once the lens has opened.
  startLoop(renderer, camera, frame, (now) => {
    post.render(scene, camera, now);
    sim.m4?.afterRender();
  });
  await irisOpen();
  armReady();
  void import('./app/wireM7').then(({ wireVitals }) => {
    const room = sim.room;
    vitals = wireVitals({ state, host: app });
    if (room) vitals.addMirror(room.screenCanvas, () => room.markScreenDirty());
  });
  const startMode = params.get('mode'); // ?mode=practice (practice retry reloads into a fresh case)
  if ((MODES as readonly string[]).includes(startMode ?? '')) setMode(startMode as Mode);
}
