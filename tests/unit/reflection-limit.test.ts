import { describe, expect, it } from 'vitest';
import { applyLimit, createLimitResult, reflectionLimit } from '../../src/sim/reflectionLimit';
import { reflectionConfig as C } from '../../src/sim/reflection.config';

const st = (f: number, r: number, v: boolean) => ({
  fasciaClearedShare: f,
  remainingClearedShare: r,
  veinDivided: v,
});

describe('reflectionLimit', () => {
  it('hits the table points', () => {
    expect(reflectionLimit(st(0, 0, false))).toBeCloseTo(0.3);
    expect(reflectionLimit(st(1, 0, false))).toBeCloseTo(0.55);
    expect(reflectionLimit(st(1, 0, true))).toBeCloseTo(0.55);
    expect(reflectionLimit(st(1, 1, true))).toBeCloseTo(1);
  });
  it('is monotonic in both shares', () => {
    let a = -1;
    let b = -1;
    for (let i = 0; i <= 100; i++) {
      const x = reflectionLimit(st(i / 100, 0, false));
      const y = reflectionLimit(st(1, i / 100, true));
      expect(x).toBeGreaterThanOrEqual(a);
      expect(y).toBeGreaterThanOrEqual(b);
      a = x;
      b = y;
    }
  });
  it('caps before division whatever the shares', () => {
    for (const f of [0, 0.5, 1, 2])
      for (const r of [0, 1, 5])
        expect(reflectionLimit(st(f, r, false))).toBeLessThanOrEqual(C.beforeDivisionMax);
  });
});

describe('applyLimit', () => {
  it('passes through under the limit and holds at it above', () => {
    const o = createLimitResult();
    expect(applyLimit(0.2, 0.3, o)).toEqual({ weight: 0.2, overPull: false, overBy: 0 });
    applyLimit(0.5, 0.3, o);
    expect(o.weight).toBe(0.3);
    expect(o.overBy).toBeCloseTo(0.2);
    expect(o.overPull).toBe(true);
  });
  it('uses hysteresis and returns the out object', () => {
    const o = createLimitResult();
    const mid = 0.3 + (C.overPullOn + C.overPullOff) / 2;
    expect(applyLimit(mid, 0.3, o)).toBe(o);
    expect(o.overPull).toBe(false); // below set threshold
    applyLimit(0.3 + C.overPullOn + 0.01, 0.3, o);
    expect(o.overPull).toBe(true);
    applyLimit(mid, 0.3, o);
    expect(o.overPull).toBe(true); // held by hysteresis
    applyLimit(0.3 + C.overPullOff / 2, 0.3, o);
    expect(o.overPull).toBe(false);
  });
});
