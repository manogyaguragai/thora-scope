// T924 (HILUM_SLICE_A §A5): ?tune panel. Lazy chunk, loaded only when the URL has ?tune. Plain DOM, no three import,
// event-driven (no per-frame work). Edits the live config objects registered in src/core/tuning.ts and exports JSON.
import {
  exportTune,
  importTune,
  onTunableRegister,
  TUNE_NOTE,
  TUNE_STORAGE_KEY,
  tunableGroups,
  tuneValues,
} from '../core/tuning';
import type { TunableGroup, TunableSpec } from '../core/tuning';
import { version } from '../../package.json';
import './tune.css';

let uid = 0;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** Saved values re-apply on the next ?tune load (load-time copies need it). */
function save(): void {
  try {
    localStorage.setItem(TUNE_STORAGE_KEY, JSON.stringify(tuneValues()));
  } catch {
    // storage blocked: the export still works
  }
}

function field(g: TunableGroup, s: TunableSpec, refresh: Set<() => void>): HTMLElement {
  const id = `tune-${uid++}`;
  const hint = `${id}-hint`;
  const common = { min: String(s.min), max: String(s.max), step: String(s.step) };
  const range = h('input', { ...common, type: 'range', id });
  const num = h('input', { ...common, type: 'number', className: 'tune-num' });
  range.setAttribute('aria-describedby', hint);
  num.setAttribute('aria-label', `${s.key} (${s.unit})`);
  num.setAttribute('aria-describedby', hint);
  num.dataset['key'] = `${g.name}.${s.key}`;
  const show = (): void => {
    const v = g.get(s.key);
    range.value = num.value = String(Number(v.toPrecision(4))); // display only; the live value keeps its precision
  };
  const apply = (raw: string): void => {
    g.set(s.key, Number(raw));
    show();
    save();
  };
  range.addEventListener('input', () => apply(range.value));
  num.addEventListener('change', () => apply(num.value));
  refresh.add(show);
  show();
  const note = `${s.unit} · ${s.note ?? TUNE_NOTE}${s.reload ? ' · reload to apply' : ''}`;
  return h(
    'div',
    { className: 'tune-field' },
    h('label', { htmlFor: id, className: 'tune-key' }, s.key),
    h('div', { className: 'tune-row' }, range, num),
    h('p', { id: hint, className: 'tune-note' }, note),
  );
}

function groupEl(g: TunableGroup, refresh: Set<() => void>): HTMLElement {
  const fields = new Set<() => void>();
  const reset = h('button', { type: 'button', className: 'tune-button', textContent: `Reset ${g.name}` });
  reset.addEventListener('click', () => {
    g.reset();
    for (const fn of fields) fn();
    save();
  });
  const det = h('details', { className: 'tune-group' }, h('summary', {}, g.name));
  for (const s of g.specs) det.append(field(g, s, fields));
  det.append(reset);
  for (const fn of fields) refresh.add(fn);
  return det;
}

function download(json: string): void {
  const a = h('a', {
    href: URL.createObjectURL(new Blob([json], { type: 'application/json' })),
    download: `thorascope-tune-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
  });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 0);
}

/** Mount once; returns an unmount. Groups registered later (lazy chunks) are appended as they arrive. */
export function mountTunePanel(host: HTMLElement = document.body): () => void {
  const refresh = new Set<() => void>();
  const shown = new Set<string>();
  const list = h('div', { className: 'tune-groups' });
  const status = h('p', { className: 'tune-note', role: 'status' });
  const btn = (text: string, fn: () => void): HTMLButtonElement => {
    const b = h('button', { type: 'button', className: 'tune-button', textContent: text });
    b.addEventListener('click', fn);
    return b;
  };
  const json = (): string => JSON.stringify(exportTune(version), null, 2);
  const paste = h('textarea', { className: 'tune-paste', rows: 3, placeholder: 'Paste exported JSON' });
  paste.setAttribute('aria-label', 'Import tuning JSON');
  const actions = h(
    'div',
    { className: 'tune-actions' },
    btn('Export JSON', () => download(json())),
    btn('Copy JSON', () => {
      void navigator.clipboard?.writeText(json()).then(
        () => (status.textContent = 'Copied.'),
        () => (status.textContent = 'Copy blocked: use Export.'),
      );
    }),
    paste,
    btn('Import JSON', () => {
      try {
        const n = importTune(JSON.parse(paste.value));
        for (const fn of refresh) fn();
        save();
        status.textContent = `Imported ${n} values.`;
      } catch {
        status.textContent = 'Import failed: not valid JSON.';
      }
    }),
  );
  const root = h(
    'details',
    { className: 'tune-panel' },
    h('summary', { className: 'tune-title' }, 'Tune'),
    h('p', { className: 'tune-note' }, `Every value: ${TUNE_NOTE}.`),
    list,
    actions,
    status,
  );
  root.dataset['testid'] = 'tune-panel';
  const sync = (): void => {
    for (const g of tunableGroups())
      if (!shown.has(g.name)) {
        shown.add(g.name);
        list.append(groupEl(g, refresh));
      }
  };
  sync();
  const off = onTunableRegister(sync);
  host.append(root);
  return () => {
    off();
    root.remove();
  };
}
