// T924 (HILUM_SLICE_A §A5): live tuning registry behind ?tune. Owners register their live config objects at load;
// the lazy panel (src/ui/tunePanel.ts) edits them in place and exports JSON. Numeric fields only. No three import,
// no per-frame work: writes happen on input events. Every registered value is a placeholder, surgeon to set.

export const TUNE_NOTE = 'placeholder, surgeon to set';
/** localStorage key: values saved by the panel, re-applied at registration on the next ?tune load. */
export const TUNE_STORAGE_KEY = 'thorascope.tune';

export interface TunableSpec {
  /** Dotted path into the registered object, e.g. 'damping' or 'seal.arc'. */
  key: string;
  min: number;
  max: number;
  step: number;
  unit: string;
  /** Free text shown beside the value; defaults to TUNE_NOTE. */
  note?: string;
  /** The owner copies this value at load: the change applies after a reload (with ?tune, saved values re-apply). */
  reload?: boolean;
}

export interface TunableGroup {
  name: string;
  specs: readonly TunableSpec[];
  /** Values at registration (before any saved override). */
  defaults: Readonly<Record<string, number>>;
  get(key: string): number;
  /** Clamps to [min, max], writes the live object, notifies onTunableChange listeners. Returns the stored value. */
  set(key: string, v: number): number;
  reset(): void;
}

export type TuneValues = Record<string, Record<string, number>>;
export interface TuneExport {
  app: string;
  version: string;
  timestamp: string;
  note: string;
  values: TuneValues;
}

const groups = new Map<string, TunableGroup>();
const listeners = new Set<() => void>();
const changeListeners = new Set<() => void>();
const changed = (): void => {
  for (const fn of changeListeners) fn();
};
let saved: TuneValues | null = null;

type Bag = Record<string, unknown>;
function parentOf(obj: object, key: string): [Bag, string] {
  const parts = key.split('.');
  let o = obj as Bag;
  for (let i = 0; i < parts.length - 1; i++) o = o[parts[i] ?? ''] as Bag;
  return [o, parts[parts.length - 1] ?? ''];
}

export function clampTune(spec: TunableSpec, v: number): number {
  if (!Number.isFinite(v)) return spec.min;
  return Math.min(spec.max, Math.max(spec.min, v));
}

/** Saved overrides apply only when the page was opened with ?tune (never in normal sessions). */
function savedValues(): TuneValues {
  if (saved) return saved;
  saved = {};
  try {
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('tune'))
      saved = JSON.parse(localStorage.getItem(TUNE_STORAGE_KEY) ?? '{}') as TuneValues;
  } catch {
    saved = {};
  }
  return saved;
}

/**
 * Load time: expose numeric fields of a live config object to the ?tune panel. The object is mutated in place, so
 * systems that read it per frame / per action pick changes up at once; `reload` specs are copied by their owner.
 * Uniform-backed values: the uniform owner subscribes with onTunableChange (uniform `.value`s only: 0 new programs).
 */
export function registerTunable(group: string, obj: object, specs: readonly TunableSpec[]): TunableGroup {
  const defaults: Record<string, number> = {};
  const byKey = new Map<string, TunableSpec>();
  for (const s of specs) {
    const [o, k] = parentOf(obj, s.key);
    const v = o[k];
    if (typeof v !== 'number') throw new Error(`tunable ${group}.${s.key} is not a number`);
    defaults[s.key] = v;
    byKey.set(s.key, s);
  }
  const write = (key: string, v: number): number => {
    const s = byKey.get(key);
    if (!s) throw new Error(`unknown tunable ${group}.${key}`);
    const c = clampTune(s, v);
    const [o, k] = parentOf(obj, key);
    o[k] = c;
    return c;
  };
  const g: TunableGroup = {
    name: group,
    specs,
    defaults,
    get: (key) => {
      const [o, k] = parentOf(obj, key);
      return o[k] as number;
    },
    set: (key, v) => {
      const c = write(key, v);
      changed();
      return c;
    },
    reset: () => {
      for (const s of specs) write(s.key, defaults[s.key] ?? s.min);
      changed();
    },
  };
  const over = savedValues()[group];
  if (over) for (const [key, v] of Object.entries(over)) if (byKey.has(key)) write(key, v);
  if (over) changed();
  groups.set(group, g);
  for (const fn of listeners) fn();
  return g;
}

export function tunableGroups(): readonly TunableGroup[] {
  return [...groups.values()];
}

/** Panel: re-render when a group registers later (lazy chunks). Returns an unsubscribe. */
export function onTunableRegister(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Uniform owners: re-push uniform `.value`s after any tuned change (event-driven, never per frame). */
export function onTunableChange(fn: () => void): () => void {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

export function tuneValues(): TuneValues {
  const out: TuneValues = {};
  for (const g of groups.values()) {
    const vals: Record<string, number> = {};
    for (const s of g.specs) vals[s.key] = g.get(s.key);
    out[g.name] = vals;
  }
  return out;
}

export function exportTune(version: string, now: Date = new Date()): TuneExport {
  return { app: 'ThoraScope', version, timestamp: now.toISOString(), note: TUNE_NOTE, values: tuneValues() };
}

/** Apply {group: {key: value}} (or a full export); unknown groups/keys are skipped. Returns the count applied. */
export function importTune(data: unknown): number {
  const src = (data as Partial<TuneExport>)?.values ?? data;
  if (!src || typeof src !== 'object') return 0;
  let n = 0;
  for (const [name, vals] of Object.entries(src as Record<string, unknown>)) {
    const g = groups.get(name);
    if (!g || !vals || typeof vals !== 'object') continue;
    for (const [key, v] of Object.entries(vals as Record<string, unknown>)) {
      if (typeof v !== 'number' || !g.specs.some((s) => s.key === key)) continue;
      g.set(key, v);
      n++;
    }
  }
  return n;
}

/** Test helper: forget every group and saved override. */
export function clearTunables(): void {
  groups.clear();
  saved = null;
}
