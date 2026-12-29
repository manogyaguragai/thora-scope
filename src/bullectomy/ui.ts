// Bullectomy screen: DOM once at start, then small updates only when a value changes. Styles in bullectomy.css.
import { Vector3 } from 'three';
import type { PerspectiveCamera } from 'three';
import { operationsLink } from '../ui/operationsLink';
import { bull } from './config';
import type { ViewName } from './config';
import { Phase } from './sim';
import type { Sim, ToolName } from './sim';
import { GUIDE, KEYS, MESSAGES, STEPS, TITLE } from './text';
import type { Tone } from './text';
import { clamp } from './maths';
import './bullectomy.css';

const { rules } = bull;
const TOOLS: readonly (readonly [ToolName, string])[] = [
  ['grasp', 'Grasper'],
  ['staple', 'Stapler'],
  ['scope', 'Scope'],
];
const VIEWS: readonly (readonly [ViewName, string])[] = [
  ['work', 'Working'],
  ['close', 'Close'],
  ['wide', 'Whole chest'],
];
const EDGE = 1.25; // pointer clamp when the stapler leaves the picture

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text) n.textContent = text;
  return n;
}
function button(className: string, text: string): HTMLButtonElement {
  const b = el('button', className, text);
  b.type = 'button';
  return b;
}
const setText = (n: HTMLElement, t: string): void => {
  if (n.textContent !== t) n.textContent = t;
};
const press = (b: HTMLElement, on: boolean): void => {
  const v = String(on);
  if (b.getAttribute('aria-pressed') !== v) b.setAttribute('aria-pressed', v);
};

export function mountUi(host: HTMLElement, canvas: HTMLCanvasElement) {
  const root = el('main', 'bull');
  const top = el('header', 'bull-top');
  const views = el('nav', 'bull-row');
  views.setAttribute('aria-label', 'View');
  const viewButtons = VIEWS.map(([id, label]) => {
    const b = button('bull-button', label);
    b.dataset.view = id;
    return b;
  });
  const labelsButton = button('bull-button', 'Labels');
  views.append(...viewButtons, labelsButton);
  top.append(el('span', 'bull-brand', 'ThoraScope'), el('h1', 'bull-title', TITLE), views, operationsLink());

  const left = el('aside', 'bull-side bull-left');
  left.setAttribute('aria-label', 'Steps');
  const list = el('ol', 'bull-steps');
  const steps = STEPS.map((s) => el('li', '', s));
  list.append(...steps);
  const keys = el('dl', 'bull-keys');
  for (const [k, what] of KEYS) keys.append(el('dt', '', k), el('dd', '', what));
  left.append(el('h2', 'bull-heading', 'Steps'), list, el('h2', 'bull-heading', 'Controls'), keys);

  const stage = el('div', 'bull-stage');
  canvas.className = 'bull-canvas';
  canvas.setAttribute('aria-label', 'Thoracoscope picture');
  const tags = el('div', 'bull-tags');
  const message = el('p', 'bull-message');
  message.setAttribute('role', 'status');
  message.hidden = true;
  const end = el('div', 'bull-end');
  end.hidden = true;
  const table = el('dl', 'bull-results');
  const again = button('bull-button bull-primary', 'Start again');
  const card = el('section', 'bull-card');
  card.setAttribute('aria-label', 'Result');
  card.append(el('h2', '', 'Wedge resected'), table, again);
  end.append(card);
  const lens = el('div', 'bull-lens'); // soft edge and vignette of the scope, over the picture, under the text
  stage.append(canvas, lens, tags, message, end);

  const side = el('aside', 'bull-side bull-right');
  side.setAttribute('aria-label', 'Instruments');
  const tools = el('div', 'bull-row bull-tools');
  const toolButtons = TOOLS.map(([id, label]) => {
    const b = button('bull-button', label);
    b.dataset.tool = id;
    return b;
  });
  tools.append(...toolButtons);
  const action = button('bull-action', '');
  const fill = el('span', 'bull-action-fill');
  const actionText = el('span', 'bull-action-text', 'Grasp');
  action.append(fill, actionText);
  const meter = el('div', 'bull-meter');
  meter.setAttribute('role', 'meter');
  meter.setAttribute('aria-label', 'Pull on the lung');
  meter.setAttribute('aria-valuemin', '0');
  meter.setAttribute('aria-valuemax', '100');
  const bar = el('span', 'bull-meter-bar');
  meter.append(bar);
  const cartridge = el('p', 'bull-note');
  side.append(
    el('h2', 'bull-heading', 'Instrument'),
    tools,
    action,
    el('h2', 'bull-heading', 'Pull on the lung'),
    meter,
    cartridge,
  );
  root.append(top, left, stage, side);
  host.append(root);

  // ── input ──
  function connect(sim: Sim): void {
    const { pointer, state } = sim;
    const aim = (e: PointerEvent): void => {
      const r = canvas.getBoundingClientRect();
      pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      pointer.y = 1 - ((e.clientY - r.top) / r.height) * 2;
      pointer.inside = true;
    };
    stage.addEventListener('pointermove', aim);
    stage.addEventListener('pointerdown', (e) => {
      if (end.contains(e.target as Node)) return;
      aim(e);
      if (e.pointerType !== 'mouse') stage.setPointerCapture(e.pointerId);
      else if (e.button === 0) sim.act(true);
    });
    // Leaving the picture quickly with the stapler still counts as pulling it back.
    stage.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse' || state.tool !== 'staple' || state.shut) return;
      aim(e);
      pointer.x = clamp(pointer.x, -EDGE, EDGE);
      pointer.y = clamp(pointer.y, -EDGE, EDGE);
    });
    addEventListener('pointerup', () => state.firing && sim.act(false));
    stage.addEventListener('contextmenu', (e) => e.preventDefault());
    stage.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        sim.wheel(-Math.sign(e.deltaY));
      },
      { passive: false },
    );
    action.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      action.setPointerCapture(e.pointerId);
      sim.act(true);
    });
    for (const n of ['pointerup', 'pointercancel'] as const) action.addEventListener(n, () => sim.act(false));
    toolButtons.forEach((b, i) =>
      b.addEventListener('click', () => {
        const id = (TOOLS[i] as (typeof TOOLS)[number])[0];
        sim.setTool(id);
        if (!pointer.inside) {
          pointer.inside = true;
          pointer.x = id === 'staple' ? 0.7 : 0;
          pointer.y = 0;
        }
      }),
    );
    viewButtons.forEach((b, i) =>
      b.addEventListener('click', () => sim.setView((VIEWS[i] as (typeof VIEWS)[number])[0])),
    );
    labelsButton.addEventListener('click', () => (labelsOn = !labelsOn));
    again.addEventListener('click', () => sim.reset());
    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const onControl = (e.target as Element | null)?.closest?.('button, a');
      const key = e.key.toLowerCase();
      if (e.code === 'Space') {
        if (onControl && onControl !== action) return; // Space presses the focused button as usual
        e.preventDefault();
        if (!e.repeat) sim.act(true);
      } else if (e.repeat) return;
      else if (key === 'enter' && onControl === action) sim.act(true);
      else if (key === '1') sim.setTool('grasp');
      else if (key === '2') sim.setTool('staple');
      else if (key === '3') sim.setTool('scope');
      else if (key === 'l') labelsOn = !labelsOn;
      else if (key === 'r') sim.reset();
    });
    addEventListener('keyup', (e) => {
      if (e.code === 'Space' || (e.key === 'Enter' && e.target === action)) sim.act(false);
    });
    addEventListener('blur', () => sim.act(false));
  }

  // ── labels ──
  let labelsOn = false;
  const at = new Vector3();
  const LABELS: readonly (readonly [string, (sim: Sim, out: Vector3) => boolean])[] = [
    [
      'Bullae',
      (s, o) => {
        s.graspPoint(o).add(s.state.pull);
        if (s.state.phase === Phase.Divided) o.add(s.state.free);
        o.x += 0.006;
        o.y -= 0.014;
        o.z += 0.016;
        return true;
      },
    ],
    [
      'Apex of upper lobe',
      (s, o) => {
        if (s.state.phase === Phase.Divided) o.set(0.318, -0.012, 1.137);
        else s.graspPoint(o).lerp(apexBase, 0.45);
        return true;
      },
    ],
    ['Right upper lobe', (_, o) => !!o.set(0.262, -0.018, 1.13)],
    [
      'Thoracic inlet', // hidden while the lifted lung covers it
      (s, o) => {
        o.set(0.425, -0.012, 1.158);
        const t = s.state;
        return t.view === 'wide' || t.lift < 0.25 || t.phase === Phase.Divided;
      },
    ],
    ['Chest wall', (_, o) => !!o.set(0.33, -0.015, 1.186)],
    ['Middle lobe', (_, o) => !!o.set(0.232, -0.046, 1.128)],
    ['Lower lobe', (_, o) => !!o.set(0.226, 0.022, 1.13)],
  ];
  const apexBase = new Vector3(0.31, -0.02, 1.12);
  const tagNodes = LABELS.map(([t]) => el('span', '', t));
  tags.append(...tagNodes);
  tags.hidden = true;
  function drawLabels(sim: Sim, camera: PerspectiveCamera): void {
    if (tags.hidden === labelsOn) tags.hidden = !labelsOn;
    if (!labelsOn) return;
    for (let i = 0; i < LABELS.length; i++) {
      const node = tagNodes[i] as HTMLElement;
      const show = (LABELS[i] as (typeof LABELS)[number])[1](sim, at);
      at.project(camera);
      const visible = show && at.z < 1 && Math.hypot(at.x, at.y) < bull.labelRadius;
      node.hidden = !visible;
      if (visible)
        node.style.transform = `translate(${at.x * 50 + 50}cqw, ${50 - at.y * 50}cqh) translate(-50%, -50%)`;
    }
  }

  // ── guidance ──
  let line = '';
  let tone: Tone = '';
  const set = (t: string, c: Tone = ''): void => {
    line = t;
    tone = c;
  };
  function guide(sim: Sim): void {
    const s = sim.state;
    const { flash } = sim;
    if (flash.left > 0) set(flash.text, flash.tone);
    else if (s.done) set('');
    else if (s.held && s.tension > rules.pullMax) set(GUIDE.pullBad, 'bad');
    else if (s.held && s.tension > rules.pullWarn) set(GUIDE.pullWarn, 'warn');
    else if (s.tool === 'scope') set(GUIDE.scope);
    else if (s.phase === Phase.Divided) set(s.opened < 1 ? '' : MESSAGES.liftClear);
    else if (s.shut) {
      if (s.clamp < 1) set(GUIDE.closing);
      else if (s.fired) set(s.slide > 0.03 ? GUIDE.sliderBack : GUIDE.fired);
      else set(s.firing ? GUIDE.firing : s.fire > 0 ? GUIDE.keepHolding : GUIDE.closed);
    } else if (!s.held)
      set(s.tool === 'staple' ? GUIDE.grasperFirst : sim.canGrasp() ? GUIDE.goodGrasp : GUIDE.approach);
    else if (s.phase === Phase.Lift && !sim.lifted()) set(s.tool === 'grasp' ? GUIDE.lift : GUIDE.liftFirst);
    else if (s.phase === Phase.Lift && s.tool === 'grasp') set(GUIDE.lifted);
    else if (s.tool === 'grasp') set(s.loaded ? GUIDE.holdSteady : GUIDE.holdReload);
    else if (!s.loaded) set(MESSAGES.reload);
    else set(sim.inPlace() ? GUIDE.inPosition : GUIDE.passStapler);
  }
  /** Text of the action button and whether it is off. */
  function actionOf(sim: Sim): readonly [string, boolean] {
    const s = sim.state;
    if (s.done) return ['Finished', true];
    if (s.tool === 'scope') return ['Scope', true];
    if (s.tool === 'grasp') {
      if (!s.held) return ['Grasp', !sim.canGrasp()];
      return s.phase === Phase.Lift ? ['Release', false] : ['Holding', true];
    }
    if (!s.shut) return ['Close jaws', !sim.inPlace()];
    if (s.clamp < 1) return ['Closing', true];
    return s.fired ? ['Open jaws', s.slide > 0.03] : ['Hold to fire', false];
  }
  function drawAction(sim: Sim): void {
    const s = sim.state;
    const [label, off] = actionOf(sim);
    setText(actionText, label);
    if (action.disabled !== off) action.disabled = off;
    fill.style.transform = `scaleX(${s.shut && !s.fired ? s.fire : 0})`;
  }
  const stepNow = (sim: Sim): number => {
    const s = sim.state;
    if (s.done) return STEPS.length;
    if (s.phase === Phase.Divided) return 4;
    if (s.phase >= Phase.FirstOpen) return 3;
    return s.held ? (sim.lifted() ? 2 : 1) : 0;
  };
  function drawResults(sim: Sim): void {
    const r = sim.results();
    const m = Math.floor(r.seconds / 60);
    const sec = String(Math.floor(r.seconds % 60)).padStart(2, '0');
    const rows = [
      ['Time', `${m}:${sec}`],
      ['Firings', String(r.firings)],
      ['Highest pull', `${Math.round(r.peak * 100)}%`],
      ['Distance from planned line', `${r.deviationMm.toFixed(1)} mm`],
    ] as const;
    table.replaceChildren(...rows.flatMap(([k, v]) => [el('dt', '', k), el('dd', '', v)]));
  }

  return {
    root,
    stage,
    connect,
    update(sim: Sim, camera: PerspectiveCamera): void {
      const s = sim.state;
      guide(sim);
      setText(message, line);
      if (message.dataset.tone !== tone) message.dataset.tone = tone;
      if (message.hidden !== !line) message.hidden = !line;
      drawAction(sim);
      const pct = Math.round(s.tension * 100);
      if (meter.getAttribute('aria-valuenow') !== String(pct))
        meter.setAttribute('aria-valuenow', String(pct));
      bar.style.transform = `scaleX(${s.tension})`;
      const level = s.tension > rules.pullMax ? 'bad' : s.tension > rules.pullWarn ? 'warn' : '';
      if (bar.dataset.tone !== level) bar.dataset.tone = level;
      const fired =
        (s.phase >= Phase.FirstOpen ? 1 : 0) + (s.phase === Phase.Divided ? 1 : 0) + (s.fired ? 1 : 0);
      setText(cartridge, `Cartridge: ${s.fired || !s.loaded ? 'used' : 'loaded'}. Firings: ${fired}`);
      toolButtons.forEach((b) => press(b, b.dataset.tool === s.tool));
      viewButtons.forEach((b) => press(b, b.dataset.view === s.view));
      press(labelsButton, labelsOn);
      const now = stepNow(sim);
      steps.forEach((li, i) => {
        const want = i < now ? 'done' : i === now ? 'current' : '';
        if (li.dataset.state === want) return;
        li.dataset.state = want;
        if (want === 'current') li.setAttribute('aria-current', 'step');
        else li.removeAttribute('aria-current');
      });
      const showEnd = s.done && s.t - s.doneAt > bull.text.resultsDelayS;
      if (end.hidden === showEnd) {
        if (showEnd) drawResults(sim);
        end.hidden = !showEnd;
        if (showEnd) again.focus({ preventScroll: true });
      }
      drawLabels(sim, camera);
    },
  };
}
