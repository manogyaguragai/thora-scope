import { MeshStandardMaterial } from 'three';
import type { Mesh, WebGLProgramParametersWithUniforms } from 'three';
import { describe, expect, it } from 'vitest';
import { loadScene } from './helpers/instrumentsGlb';
import { instruments } from '../../src/scene/instruments.config';
import { buildInstruments } from '../../src/scene/instruments';
import type { InstrumentSet } from '../../src/scene/instruments';

const PS = instruments.peanutStain;

/** Runs a material's onBeforeCompile on a stub and returns its uniforms (the soil / stain hook). */
function uniforms(name: string, set: InstrumentSet): Record<string, { value: unknown }> {
  let mat: MeshStandardMaterial | null = null;
  set.root.traverse((o) => {
    const m = (o as Mesh).material as MeshStandardMaterial | undefined;
    if (m?.name === name) mat = m;
  });
  if (!mat) throw new Error(`no material ${name}`);
  const p = {
    uniforms: {},
    fragmentShader: '#include <common>\n#include <map_fragment>\n#include <metalnessmap_fragment>',
  } as unknown as WebGLProgramParametersWithUniforms;
  (mat as MeshStandardMaterial).onBeforeCompile(p, undefined as never);
  return p.uniforms as Record<string, { value: unknown }>;
}

describe('peanut stain (T930)', () => {
  it('rises with dissection contact time at the config rate, capped at max', async () => {
    const set = buildInstruments(await loadScene()); // the rigs take the glb's nodes: one scene per set
    expect(set.peanutStain).toBe(0);
    set.stainPeanut(1000);
    expect(set.peanutStain).toBeCloseTo(PS.perS, 6);
    set.stainPeanut(2000);
    expect(set.peanutStain).toBeCloseTo(3 * PS.perS, 6);
    set.stainPeanut(1e6);
    expect(set.peanutStain).toBe(PS.max);
    set.setPeanutStain(-1);
    expect(set.peanutStain).toBe(0);
  });

  it('resets when the peanut is re-inserted (resetOnReinsert)', async () => {
    const set = buildInstruments(await loadScene()); // the rigs take the glb's nodes: one scene per set
    set.setPeanutStain(0.6);
    set.peanutInserted();
    expect(set.peanutStain).toBe(PS.resetOnReinsert ? 0 : 0.6);
  });

  it('drives only the peanut material uniform; same shader hook source everywhere', async () => {
    const set = buildInstruments(await loadScene()); // the rigs take the glb's nodes: one scene per set
    const peanut = uniforms('instrument:peanut', set);
    const gauze = uniforms('instrument:gauze', set);
    set.setPeanutStain(0.3); // T1016b: below the stain cap (0.45)
    expect(peanut.stainAmount?.value).toBe(0.3);
    expect(gauze.stainAmount?.value).toBe(0);
  });

  it('wordmark sleeves paint the text through the soil uniform when enabled', async () => {
    const u = uniforms('instrument:mark-shaft', buildInstruments(await loadScene()));
    expect(u.soilAmount?.value).toBe(instruments.wordmark.enabled ? 0.5 : 0);
  });
});
