import { afterEach, expect, test } from 'vitest';
import {
  clearTunables,
  exportTune,
  importTune,
  onTunableChange,
  registerTunable,
  TUNE_NOTE,
  tunableGroups,
} from '../../src/core/tuning';

afterEach(() => clearTunables());

const specs = [
  { key: 'damping', min: 0, max: 10, step: 0.5, unit: '1/s' },
  { key: 'seal.arc', min: 0, max: 0.3, step: 0.01, unit: 'arc', reload: true },
];

test('set clamps to [min, max] and writes the live object (dotted keys too)', () => {
  const obj = { damping: 5, seal: { arc: 0.06 }, label: 'x' };
  const g = registerTunable('solver', obj, specs);
  expect(g.set('damping', 99)).toBe(10);
  expect(obj.damping).toBe(10);
  expect(g.set('damping', -3)).toBe(0);
  expect(g.set('seal.arc', 0.2)).toBe(0.2);
  expect(obj.seal.arc).toBe(0.2);
  expect(g.set('damping', Number.NaN)).toBe(0);
  g.reset();
  expect(obj).toEqual({ damping: 5, seal: { arc: 0.06 }, label: 'x' });
});

test('rejects non-numeric fields and unknown keys', () => {
  expect(() =>
    registerTunable('bad', { a: 'x' }, [{ key: 'a', min: 0, max: 1, step: 1, unit: '' }]),
  ).toThrow();
  const g = registerTunable('solver', { damping: 5, seal: { arc: 0.06 } }, specs);
  expect(() => g.set('nope', 1)).toThrow();
});

test('export shape: {app, version, timestamp, note, values: {group: {key: value}}}', () => {
  registerTunable('solver', { damping: 5, seal: { arc: 0.06 } }, specs);
  const s = { closeMs: 400 };
  registerTunable('stapling', s, [{ key: 'closeMs', min: 100, max: 2000, step: 50, unit: 'ms' }]);
  tunableGroups()[1]?.set('closeMs', 650);
  const out = exportTune('1.2.3', new Date('2026-11-20T00:00:00Z'));
  expect(out).toEqual({
    app: 'ThoraScope',
    version: '1.2.3',
    timestamp: '2026-11-20T00:00:00.000Z',
    note: TUNE_NOTE,
    values: { solver: { damping: 5, 'seal.arc': 0.06 }, stapling: { closeMs: 650 } },
  });
  expect(JSON.parse(JSON.stringify(out))).toEqual(out);
});

test('import applies known numeric values (clamped), skips the rest, notifies change listeners', () => {
  const obj = { damping: 5, seal: { arc: 0.06 } };
  registerTunable('solver', obj, specs);
  let calls = 0;
  const off = onTunableChange(() => calls++);
  const n = importTune({ values: { solver: { damping: 50, 'seal.arc': 'x', other: 1 }, ghost: { a: 1 } } });
  off();
  expect(n).toBe(1);
  expect(obj.damping).toBe(10);
  expect(obj.seal.arc).toBe(0.06);
  expect(calls).toBe(1);
});
