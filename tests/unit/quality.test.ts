import { afterEach, describe, expect, test, vi } from 'vitest';
import { config } from '../../src/core/config';
import {
  benchCap,
  classifyDevice,
  loadBenchResult,
  qualityOverride,
  saveBenchResult,
  selectTier,
  tierFromBenchmark,
} from '../../src/core/quality';
import type { QualityName } from '../../src/core/quality';

const SWIFTSHADER =
  'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)';
const INTEL = 'ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)';
const NVIDIA = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002503) Direct3D11 vs_5_0 ps_5_0, D3D11)';
const AMD_IGPU = 'ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)';

describe('classifyDevice', () => {
  test('software rasterisers → low', () => {
    expect(classifyDevice({ gpu: SWIFTSHADER, cores: 16, memoryGB: 8 })).toBe('low');
    expect(classifyDevice({ gpu: 'llvmpipe (LLVM 15.0.7, 256 bits)', cores: 8, memoryGB: NaN })).toBe('low');
  });
  test('integrated / unknown → medium', () => {
    expect(classifyDevice({ gpu: INTEL, cores: 8, memoryGB: 8 })).toBe('medium');
    expect(classifyDevice({ gpu: AMD_IGPU, cores: 8, memoryGB: 8 })).toBe('medium');
    expect(classifyDevice({ gpu: '', cores: NaN, memoryGB: NaN })).toBe('medium');
  });
  test('discrete → high, capped by weak CPU/RAM', () => {
    expect(classifyDevice({ gpu: NVIDIA, cores: 8, memoryGB: 8 })).toBe('high');
    expect(classifyDevice({ gpu: NVIDIA, cores: 8, memoryGB: NaN })).toBe('high');
    expect(classifyDevice({ gpu: NVIDIA, cores: 3, memoryGB: 8 })).toBe('medium');
    expect(classifyDevice({ gpu: NVIDIA, cores: 2, memoryGB: 8 })).toBe('low');
    expect(classifyDevice({ gpu: INTEL, cores: 8, memoryGB: 2 })).toBe('low');
  });
});

test('?quality= override', () => {
  expect(qualityOverride(new URLSearchParams('quality=low'))).toBe('low');
  expect(qualityOverride(new URLSearchParams('quality=high'))).toBe('high');
  expect(qualityOverride(new URLSearchParams('quality=ultra'))).toBe('ultra');
  expect(qualityOverride(new URLSearchParams('quality=extreme'))).toBeNull();
  expect(qualityOverride(new URLSearchParams('quality=toString'))).toBeNull();
  expect(qualityOverride(new URLSearchParams(''))).toBeNull();
});

describe('tier selection (T950)', () => {
  const fast = config.quality.benchmark.maxFrameMs / 2;
  const slow = config.quality.benchmark.maxFrameMs * 2;

  test('benchmark cap: one tier above the device class, never from low', () => {
    expect(benchCap('low')).toBe('low');
    expect(benchCap('medium')).toBe('high');
    expect(benchCap('high')).toBe('ultra');
    expect(benchCap('ultra')).toBe('ultra');
  });

  test('benchmark: highest tier ≤ cap within budget; unmeasured or all slow → low', () => {
    expect(tierFromBenchmark({ ultra: fast }, 'ultra')).toBe('ultra');
    expect(tierFromBenchmark({ ultra: slow, high: fast }, 'ultra')).toBe('high');
    expect(tierFromBenchmark({ ultra: fast, high: fast }, 'high')).toBe('high'); // cap wins
    expect(tierFromBenchmark({ high: slow, medium: fast }, 'high')).toBe('medium');
    expect(tierFromBenchmark({ high: slow, medium: slow }, 'high')).toBe('low');
    expect(tierFromBenchmark({}, 'high')).toBe('low'); // budget ran out before any tier was timed
  });

  test('GPU class × benchmark × stored override × URL override', () => {
    const cases: [QualityName, QualityName | null, QualityName | null, QualityName | null, QualityName][] = [
      // gpuClass, bench, stored, url → tier
      ['medium', null, null, null, 'medium'], // first visit: device class until the benchmark result is stored
      ['medium', 'high', null, null, 'high'], // benchmark promotes one tier
      ['medium', 'ultra', null, null, 'high'], // … capped
      ['high', 'ultra', null, null, 'ultra'],
      ['high', 'low', null, null, 'low'], // benchmark demotes freely
      ['low', 'high', null, null, 'low'], // low class is never promoted
      ['medium', 'high', 'low', null, 'low'], // settings choice beats the benchmark
      ['low', null, 'ultra', null, 'ultra'], // … and the device class (the user asked for it)
      ['high', 'ultra', 'medium', 'low', 'low'], // ?quality= beats everything (e2e lock)
    ];
    for (const [gpuClass, bench, stored, url, want] of cases)
      expect(selectTier({ gpuClass, bench, stored, url }), `${gpuClass}/${bench}/${stored}/${url}`).toBe(
        want,
      );
  });

  describe('benchmark result persistence', () => {
    afterEach(() => vi.unstubAllGlobals());
    test('round-trips, validates, and survives blocked storage', () => {
      const store = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      });
      expect(loadBenchResult()).toBeNull();
      saveBenchResult({ tier: 'high', gpu: 'X' });
      expect(loadBenchResult()).toEqual({ tier: 'high', gpu: 'X' });
      store.set(config.quality.benchmark.storageKey, '{"tier":"extreme","gpu":"X"}');
      expect(loadBenchResult()).toBeNull();
      const boom = (): never => {
        throw new Error('SecurityError');
      };
      vi.stubGlobal('localStorage', { getItem: boom, setItem: boom });
      expect(loadBenchResult()).toBeNull();
      expect(() => saveBenchResult({ tier: 'low', gpu: '' })).not.toThrow();
    });
  });
});
