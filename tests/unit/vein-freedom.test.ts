// T997: vein segment states (covered → front cleared → free) and the stapler free-window rule.
import { describe, expect, it } from 'vitest';
import {
  BIN_BEHIND,
  BIN_FRONT,
  BIN_LEFT,
  BIN_RIGHT,
  SEG_COVERED,
  SEG_FREE,
  SEG_FRONT_CLEARED,
  VeinFreedom,
} from '../../src/sim/veinFreedom';
import { veinFreedomConfig } from '../../src/sim/veinFreedom.config';

const L = 0.005; // segment length (m), along +x; bed normal +z (front), so left = u × n = −y.
const N = { x: 0, y: 0, z: 1 };
const r = 0.004;
const a = (s: number) => ({ x: s * L, y: 0, z: 0 });
const b = (s: number) => ({ x: (s + 1) * L, y: 0, z: 0 });
const mid = (s: number) => (s + 0.5) * L;
const tips = {
  front: (s: number) => ({ x: mid(s), y: 0, z: r }),
  behind: (s: number) => ({ x: mid(s), y: 0, z: -r }),
  left: (s: number) => ({ x: mid(s), y: -r, z: 0 }),
  right: (s: number) => ({ x: mid(s), y: r, z: 0 }),
};
type Side = keyof typeof tips;

function pass(f: VeinFreedom, v: number, s: number, side: Side): number {
  const bin = f.addSample(v, s, tips[side](s), a(s), b(s), N);
  f.endStroke();
  return bin;
}
function freeAll(f: VeinFreedom, v: number, s: number): void {
  for (const side of ['front', 'left', 'right', 'behind'] as Side[]) pass(f, v, s, side);
}

describe('VeinFreedom segment states', () => {
  it('bins the tip in the segment frame', () => {
    const f = new VeinFreedom([1]);
    expect(pass(f, 0, 0, 'front')).toBe(BIN_FRONT);
    expect(pass(f, 0, 0, 'left')).toBe(BIN_LEFT);
    expect(pass(f, 0, 0, 'right')).toBe(BIN_RIGHT);
    expect(pass(f, 0, 0, 'behind')).toBe(BIN_BEHIND);
    // Out of radius / past the ends: no bin.
    expect(f.addSample(0, 0, { x: mid(0), y: 0, z: 0.05 }, a(0), b(0), N)).toBe(-1);
    expect(f.addSample(0, 0, { x: 0.05, y: 0, z: r }, a(0), b(0), N)).toBe(-1);
  });

  it('goes covered → front cleared → free', () => {
    const f = new VeinFreedom([2]);
    expect(f.state(0, 0)).toBe(SEG_COVERED);
    pass(f, 0, 0, 'front');
    expect(f.state(0, 0)).toBe(SEG_FRONT_CLEARED);
    expect(f.state(0, 1)).toBe(SEG_COVERED);
    pass(f, 0, 0, 'left');
    pass(f, 0, 0, 'right');
    pass(f, 0, 0, 'behind');
    expect(f.state(0, 0)).toBe(SEG_FREE);
    f.reset();
    expect(f.state(0, 0)).toBe(SEG_COVERED);
  });

  it('needs both sides and behind: any two of the three is not enough', () => {
    const combos: Side[][] = [
      ['left', 'right'],
      ['left', 'behind'],
      ['right', 'behind'],
    ];
    for (const c of combos) {
      const f = new VeinFreedom([1]);
      pass(f, 0, 0, 'front');
      for (const s of c) pass(f, 0, 0, s);
      expect(f.state(0, 0)).toBe(SEG_FRONT_CLEARED);
    }
  });

  it('sides without a front pass stay covered', () => {
    const f = new VeinFreedom([1]);
    for (const s of ['left', 'right', 'behind'] as Side[]) pass(f, 0, 0, s);
    expect(f.state(0, 0)).toBe(SEG_COVERED);
  });

  it('intact overlying layers block front cleared', () => {
    let open = false;
    const f = new VeinFreedom([1], () => open);
    expect(pass(f, 0, 0, 'front')).toBe(-1);
    expect(f.state(0, 0)).toBe(SEG_COVERED);
    open = true;
    pass(f, 0, 0, 'front');
    expect(f.state(0, 0)).toBe(SEG_FRONT_CLEARED);
  });

  it('counts a pass per bin entry, not per sample', () => {
    const f = new VeinFreedom([1], undefined, { ...veinFreedomConfig, minPasses: 2 });
    for (let i = 0; i < 5; i++) f.addSample(0, 0, tips.front(0), a(0), b(0), N);
    expect(f.state(0, 0)).toBe(SEG_COVERED);
    f.endStroke();
    f.addSample(0, 0, tips.front(0), a(0), b(0), N);
    expect(f.state(0, 0)).toBe(SEG_FRONT_CLEARED);
  });
});

describe('VeinFreedom free window', () => {
  it('is the longest contiguous free run; a gap breaks it', () => {
    const f = new VeinFreedom([6, 3]);
    for (const s of [0, 1, 3, 4, 5]) freeAll(f, 0, s);
    pass(f, 0, 2, 'front'); // front cleared only: breaks the run
    expect(f.freeWindow(0)).toBeCloseTo(3 * L, 9);
    expect(f.freeWindow(1)).toBe(0);
  });

  it('allows the stapler only when the window reaches the jaw width', () => {
    const f = new VeinFreedom([4]);
    freeAll(f, 0, 0);
    freeAll(f, 0, 1);
    expect(f.freeWindow(0)).toBeCloseTo(2 * L, 9);
    expect(f.hasWindow(0)).toBe(2 * L >= veinFreedomConfig.jawWidthM);
    expect(f.hasWindow(0, 2 * L)).toBe(true);
    expect(f.hasWindow(0, 2 * L + 1e-4)).toBe(false);
    freeAll(f, 0, 2);
    expect(f.hasWindow(0, 0.012)).toBe(true);
  });
});
