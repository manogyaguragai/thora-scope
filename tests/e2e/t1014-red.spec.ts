import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import type { Mesh, Object3D } from 'three';

// T1014: bright-red jagged shape in the practice step-1 inferior-port scope view. SAVE_FRAMES=1 only:
// frame + hide-test (each visible mesh hidden in turn, red-pixel count logged).
const SAVE = process.env.SAVE_FRAMES === '1';
const TIER = process.env.FRAME_TIER ?? 'medium';
const OUT = process.env.FRAME_OUT ?? 'qa/frames/HS/T1014';
const TAG = process.env.FRAME_TAG ?? 'before';
test.use({ viewport: { width: 1280, height: 720 } });

async function red(png: Buffer): Promise<number> {
  const x = await sharp(png).removeAlpha().raw().toBuffer();
  let n = 0;
  for (let i = 0; i < x.length; i += 3) {
    const [r, g, b] = [x[i] ?? 0, x[i + 1] ?? 0, x[i + 2] ?? 0];
    if (r > 170 && g < 80 && b < 90) n++;
  }
  return n;
}

test(`T1014 red hide test, quality=${TIER}`, async ({ page }) => {
  test.skip(!SAVE, 'SAVE_FRAMES=1 only');
  test.setTimeout(400_000);
  await page.goto(`/?mode=practice&quality=${TIER}`);
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 180_000 });
  await page.waitForFunction(() => window.__sim.m5?.engine != null, null, { timeout: 30_000 });
  mkdirSync(OUT, { recursive: true });
  await page.waitForTimeout(5000);
  const base = await page.screenshot({ path: `${OUT}/practice-s1-inferior-${TIER}-${TAG}.png` });
  console.log(`T1014 ${TAG} red px: ${await red(base)}`);
  if (process.env.DIAG === '1') {
    const info = await page.evaluate(() => {
      let root: Object3D | null = window.__sim.rig?.camera ?? null;
      while (root?.parent) root = root.parent;
      const d = root?.getObjectByName('diaphragm') as Mesh | undefined;
      const cam = window.__sim.rig?.camera;
      if (!d || !cam) return 'missing';
      const m = d.material as unknown as Record<string, unknown>;
      const g = d.geometry;
      g.computeBoundingBox();
      const bb = g.boundingBox?.clone().applyMatrix4(d.matrixWorld);
      const keys = [
        'name',
        'side',
        'transparent',
        'opacity',
        'roughness',
        'metalness',
        'clearcoat',
        'sheen',
        'transmission',
        'emissiveIntensity',
        'envMapIntensity',
        'vertexColors',
        'flatShading',
        'clippingPlanes',
      ];
      const props = keys.map((k) => `${k}=${JSON.stringify(m[k])?.slice(0, 80)}`).join(' ');
      const maps = ['map', 'normalMap', 'roughnessMap', 'aoMap', 'emissiveMap'].map(
        (k) => `${k}:${m[k] ? 'y' : 'n'}`,
      );
      const attrs = Object.keys(g.attributes).join(',');
      return `cam ${cam.position.toArray().map((v) => v.toFixed(3))} near ${(cam as unknown as { near: number }).near}
 bb ${bb?.min.toArray().map((v) => v.toFixed(3))} .. ${bb?.max.toArray().map((v) => v.toFixed(3))}
 ${props}
 maps ${maps} emissive ${(m.emissive as { getHexString(): string })?.getHexString()} color ${(m.color as { getHexString(): string }).getHexString()}
 attrs ${attrs} index ${g.index?.count} verts ${g.attributes.position?.count} onBeforeCompile ${typeof m.onBeforeCompile}`;
    });
    console.log(`T1014 diag ${info}`);
    const cam = await page.evaluate(() => {
      const c = window.__sim.rig?.camera as import('three').PerspectiveCamera;
      let root: Object3D | null = c;
      while (root?.parent) root = root.parent;
      const infl: Record<string, number[]> = {};
      for (const n of [
        'lung_lower_lobe_right',
        'lung_middle_lobe_right',
        'lung_upper_lobe_right',
        'diaphragm',
      ]) {
        const m = root?.getObjectByName(n) as Mesh | undefined;
        infl[n] = [...(m?.morphTargetInfluences ?? [])].map((v) => +v.toFixed(3));
        (infl as Record<string, unknown>)[`${n}_dict`] = m?.morphTargetDictionary;
      }
      return { m: c.matrixWorld.elements, fov: c.fov, aspect: c.aspect, near: c.near, infl };
    });
    console.log(`T1014 cam ${JSON.stringify(cam)}`);
    await page.getByRole('button', { name: 'Two-lung' }).click();
    await page.waitForTimeout(4000);
    const two = await page.screenshot({ path: `${OUT}/practice-s1-inferior-${TIER}-twolung.png` });
    console.log(`T1014 two-lung red px: ${await red(two)}`);
    await page.getByRole('button', { name: 'One-lung' }).click();
    await page.waitForTimeout(4000);
    await page.evaluate(() => window.__look?.setOpacity('diaphragm', 0));
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/practice-s1-inferior-${TIER}-nodiaphragm.png` });
  }
  if (process.env.HIDE !== '1') return;
  const list = await page.evaluate(() => {
    let root: Object3D | null = window.__sim.rig?.camera ?? null;
    while (root?.parent) root = root.parent;
    const out: string[] = [];
    root?.traverseVisible((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      const mat = m.material as { name?: string; color?: { getHexString(): string }; transparent?: boolean };
      out.push(`${m.name}|${m.uuid}|${mat?.name}|${mat?.color?.getHexString?.()}|${mat?.transparent}`);
    });
    return out;
  });
  for (const l of list) {
    const [name, uuid] = l.split('|');
    await page.evaluate((u) => {
      let root: Object3D | null = window.__sim.rig?.camera ?? null;
      while (root?.parent) root = root.parent;
      const o = root?.getObjectByProperty('uuid', u);
      if (o) o.visible = false;
    }, uuid);
    await page.waitForTimeout(250);
    const n = await red(await page.screenshot());
    console.log(`T1014 hide ${name}: red ${n}  [${l}]`);
    await page.evaluate((u) => {
      let root: Object3D | null = window.__sim.rig?.camera ?? null;
      while (root?.parent) root = root.parent;
      const o = root?.getObjectByProperty('uuid', u);
      if (o) o.visible = true;
    }, uuid);
  }
  expect(true).toBe(true);
});

// Sweep: practice default view in each port + guided step starts (SWEEP=1).
test(`T1014 sweep, quality=${TIER}`, async ({ page }) => {
  test.skip(!SAVE || process.env.SWEEP !== '1', 'SAVE_FRAMES=1 SWEEP=1 only');
  test.setTimeout(900_000);
  const dir = `${OUT}/sweep`;
  mkdirSync(dir, { recursive: true });
  await page.goto(`/?mode=practice&quality=${TIER}`);
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 180_000 });
  await page.waitForFunction(() => window.__sim.m5?.engine != null, null, { timeout: 30_000 });
  for (const port of ['Inferior port', 'Anterior-superior port', 'Anterior port']) {
    await page
      .getByRole('button', { name: new RegExp(`^${port}`) })
      .first()
      .click();
    await page.waitForTimeout(3000);
    const tag = port.split(' ')[0]?.toLowerCase() ?? 'port';
    const shot = await page.screenshot({ path: `${dir}/practice-${tag}.png` });
    console.log(`T1014 sweep practice ${tag}: red ${await red(shot)}`);
  }
  for (let step = 1; step <= 9; step++) {
    await page.goto(`/?view=scope&step=${step}&quality=${TIER}`);
    await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 180_000 });
    await page.waitForTimeout(3000);
    const shot = await page.screenshot({ path: `${dir}/guided-s${step}.png` });
    console.log(`T1014 sweep guided s${step}: red ${await red(shot)}`);
  }
  // T1018: explore default views, steps 2–6
  for (let step = 2; step <= 6; step++) {
    await page.goto(`/?mode=explore&view=scope&step=${step}&quality=${TIER}`);
    await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 180_000 });
    await page.waitForTimeout(3000);
    const shot = await page.screenshot({ path: `${dir}/explore-s${step}.png` });
    console.log(`T1014 sweep explore s${step}: red ${await red(shot)}`);
  }
  expect(true).toBe(true);
});
