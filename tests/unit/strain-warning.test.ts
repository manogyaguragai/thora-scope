// T1001: stapler free-window refusal (§B4) + the strain warning (show/hide idempotent, no complication logged).
import { describe, expect, it } from 'vitest';
import { FREE_WINDOW_VEINS, freeWindowOk, type FreeWindowSource } from '../../src/sim/actions/staple';
import { VeinFreedom, BIN_BEHIND, BIN_FRONT, BIN_LEFT, BIN_RIGHT } from '../../src/sim/veinFreedom';
import { veinFreedomConfig } from '../../src/sim/veinFreedom.config';
import { ComplicationController } from '../../src/sim/complications';
import { STRAIN_TEXT } from '../../src/content/practiceText';
import {
  hideStrainWarning,
  mountStrainWarning,
  showStrainWarning,
  type DocLike,
} from '../../src/ui/strainWarning';

const JAW = veinFreedomConfig.jawWidthM;
const SEG = 0.005; // 5 mm segments

/** Freedom with 3 veins × 6 segments of SEG; `free` segments of vein 1 (V4) cleared all round. */
function freedomWith(freeSegs: number[]): VeinFreedom {
  const f = new VeinFreedom([6, 6, 6]);
  const a = { x: 0, y: 0, z: 0 };
  const b = { x: SEG, y: 0, z: 0 };
  const n = { x: 0, y: 0, z: 1 };
  const r = veinFreedomConfig.radiusM / 2;
  const tips = [
    { x: SEG / 2, y: 0, z: r }, // front
    { x: SEG / 2, y: r, z: 0 }, // one side
    { x: SEG / 2, y: -r, z: 0 }, // other side
    { x: SEG / 2, y: 0, z: -r }, // behind
  ];
  const bins = new Set<number>();
  for (const s of freeSegs) {
    for (const t of tips) {
      bins.add(f.addSample(1, s, t, a, b, n));
      f.endStroke();
    }
  }
  if (freeSegs.length) expect(bins).toEqual(new Set([BIN_FRONT, BIN_LEFT, BIN_RIGHT, BIN_BEHIND]));
  return f;
}

describe('freeWindowOk (T1001)', () => {
  it('refuses a middle lobe vein with no free window', () => {
    const f = freedomWith([]);
    for (const v of FREE_WINDOW_VEINS) expect(freeWindowOk(v, f)).toBe('no-free-window');
  });
  it('refuses when the free run is shorter than the jaw', () => {
    const f = freedomWith([2, 4]); // two 5 mm runs, not contiguous, < 12 mm
    expect(f.freeWindow(1)).toBeLessThan(JAW);
    expect(freeWindowOk('middle_lobe_vein_V4', f)).toBe('no-free-window');
  });
  it('allows once the free run is at least the jaw width', () => {
    const f = freedomWith([1, 2, 3]); // 15 mm ≥ 12 mm
    expect(f.freeWindow(1)).toBeGreaterThanOrEqual(JAW);
    expect(freeWindowOk('middle_lobe_vein_V4', f)).toBe('ok');
    expect(freeWindowOk('middle_lobe_vein', f)).toBe('no-free-window'); // per vein
    expect(freeWindowOk('middle_lobe_vein_V4', f, 0.02)).toBe('no-free-window'); // jaw width injected
  });
  it('leaves non-vein targets unaffected', () => {
    const never: FreeWindowSource = { hasWindow: () => false };
    for (const t of ['middle_lobe_artery', 'middle_lobe_bronchus', 'lung_middle_lobe_right', 'unknown']) {
      expect(freeWindowOk(t, never)).toBe('ok');
    }
  });
  it('allows every vein while no VeinFreedom is injected (before T1000 wiring)', () => {
    for (const v of FREE_WINDOW_VEINS) expect(freeWindowOk(v, null)).toBe('ok');
  });
});

/** Tiny DOM stub: just what mountStrainWarning touches. */
class StubEl {
  className = '';
  textContent: string | null = null;
  hidden = false;
  readonly dataset: Record<string, string> = {};
  readonly attrs: Record<string, string> = {};
  readonly children: StubEl[] = [];
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
  }
  append(...c: StubEl[]): void {
    this.children.push(...c);
  }
}
const stubDoc = { createElement: () => new StubEl() } as unknown as DocLike;

describe('strain warning (T1001)', () => {
  it('builds once, shows and hides idempotently, logs no complication', () => {
    const host = new StubEl();
    const cx = new ComplicationController(() => 0);
    const w = mountStrainWarning(host as unknown as HTMLElement, stubDoc);
    const el = w.el as unknown as StubEl;
    expect(host.children).toEqual([el]);
    expect(el.attrs.role).toBe('status');
    expect(el.attrs['aria-live']).toBe('polite');
    expect(el.hidden).toBe(true);
    const text = el.children[1] as StubEl;

    showStrainWarning('overPull');
    expect(el.hidden).toBe(false);
    expect(w.kind).toBe('overPull');
    expect(text.textContent).toBe(STRAIN_TEXT.overPull);
    text.textContent = 'sentinel'; // a repeat show must not rewrite the DOM
    showStrainWarning('overPull');
    expect(text.textContent).toBe('sentinel');

    showStrainWarning('noFreeWindow');
    expect(text.textContent).toBe(STRAIN_TEXT.noFreeWindow);
    expect(el.dataset.kind).toBe('noFreeWindow');

    hideStrainWarning();
    hideStrainWarning();
    expect(el.hidden).toBe(true);
    expect(w.kind).toBeNull();
    expect(host.children.length).toBe(1); // nothing new created
    expect(cx.log.length).toBe(0);
    expect(cx.pool).toBe(0);
  });
});
