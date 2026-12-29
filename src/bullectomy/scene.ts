// Meshes, materials and instruments. Everything is created once at load; the frame loop only writes uniforms,
// matrices, visibility and which pose buffers are bound.
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  FrontSide,
  GLSL3,
  Group,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
} from 'three';
import type { Side, WebGLRenderer } from 'three';
import { bull } from './config';
import type { BullectomyGeo, PartName, TissueName } from './geometry';
import { TISSUES } from './geometry';
import { buildNoise } from './noise';
import { FRAGMENT, VERTEX } from './shaders';

const FAR = 9; // parked position of a tool's contact shadow
const pair4 = (): [Vector4, Vector4] => [new Vector4(), new Vector4()];
const pairM = (): [Matrix4, Matrix4] => [new Matrix4(), new Matrix4()];

/** Uniforms shared by every tissue material. Index 0 = grasper, 1 = stapler. */
export function createUniforms(cutY: number) {
  return {
    uN: { value: buildNoise() },
    uL: { value: new Vector3() }, // light
    uEye: { value: new Vector3() },
    uE: { value: bull.light as number },
    uCutY: { value: -1 }, // how far the cut has run along y
    uGlow: { value: 0 }, // guide band on the planned line …
    uGlowOK: { value: 0 }, // … green when the stapler is in place
    uGy0: { value: 0 },
    uGy1: { value: cutY },
    uT: { value: 0 },
    uS0a: { value: new Vector3(FAR, FAR, FAR) }, // shadow capsules: grasper, stapler
    uS0b: { value: new Vector3(FAR, FAR, FAR + 1) },
    uS1a: { value: new Vector3(FAR, FAR, FAR) },
    uS1b: { value: new Vector3(FAR, FAR, FAR + 1) },
    uSr: { value: new Vector2(0.0028, 0.0062) }, // their radii
    uMix: { value: 0 }, // blend between the two bound poses
    uPull: { value: new Vector3() },
    uMove: { value: new Vector3() }, // freed wedge
    uFree: { value: 0 },
    uBeat: { value: 0 },
    uAl: { value: 1 },
    uCa: { value: pair4() }, // dent: start of the tool axis, radius
    uCb: { value: pair4() }, // dent: end of the axis, dimple width
    uCn: {
      value: [new Vector3(-0.2, 0.1, 1).normalize(), new Vector3(-0.3, 0, 1).normalize()] as [
        Vector3,
        Vector3,
      ],
    }, // dent: push direction
    uTi: { value: pairM() }, // jaws: world → tool
    uTf: { value: pairM() }, // jaws: tool → world
    uQa: { value: pair4() }, // jaws: gap planes
    uQb: { value: pair4() }, // jaws: tissue half thickness, centre line, weight
    uQc: { value: pair4() }, // jaws: half width, softness, hinge z, cut-edge tuck
  };
}
export type Uniforms = ReturnType<typeof createUniforms>;

/** Look and behaviour of each mesh (shader defines). */
const LOOK: Record<TissueName, string> = {
  cavity: 'WALL BEAT',
  rll: 'LUNG BEAT DENT',
  rml: 'LUNG BEAT DENT',
  remnant: 'LUNG SOFT DENT',
  wedge: 'LUNG SOFT WEDGE DENT',
  remnant_cap: 'EDGE SOFT STAPLED DENT',
  wedge_cap: 'EDGE SOFT WEDGE STAPLED DENT',
  bulla: 'BULLA SOFT WEDGE DENT',
  staples_w1: 'STAPLE SOFT WEDGE STAPLED DENT',
  staples_r1: 'STAPLE SOFT STAPLED DENT',
  blood_w1: 'BLOOD SOFT WEDGE STAPLED DENT',
  blood_r1: 'BLOOD SOFT STAPLED DENT',
  staples_w2: 'STAPLE SOFT WEDGE STAPLED DENT',
  staples_r2: 'STAPLE SOFT STAPLED DENT',
  blood_w2: 'BLOOD SOFT WEDGE STAPLED DENT',
  blood_r2: 'BLOOD SOFT STAPLED DENT',
};
const DOUBLE = new Set<TissueName>(['cavity', 'remnant_cap', 'wedge_cap']);

/** Instrument finishes: r, g, b, roughness, metalness. */
const FINISH: Record<string, readonly [number, number, number, number, number]> = {
  pnx_steel: [0.42, 0.42, 0.415, 0.3, 0.62],
  pnx_steel_dark: [0.17, 0.17, 0.175, 0.36, 0.5],
  pnx_deck: [0.72, 0.68, 0.57, 0.45, 0],
  pnx_mark: [0.012, 0.012, 0.012, 0.5, 0],
  pnx_slot: [0.05, 0.045, 0.04, 0.6, 0],
  pnx_shaft: [0.035, 0.037, 0.04, 0.4, 0],
  pnx_word: [0.75, 0.72, 0.62, 0.45, 0],
};
const FINISH_SLOTS = 8; // array size in the shader

export class Tissue {
  private a = -1;
  private b = -1;
  constructor(
    readonly mesh: Mesh,
    private readonly pos: BufferAttribute[],
    private readonly nor: BufferAttribute[],
  ) {
    this.bind(0, 0);
  }
  get poses(): number {
    return this.pos.length;
  }
  /** Bind the two poses that uMix blends between. */
  bind(a: number, b: number): void {
    const last = this.pos.length - 1;
    const g = this.mesh.geometry;
    if (a !== this.a) {
      g.setAttribute('pA', this.pos[Math.min(a, last)] as BufferAttribute);
      g.setAttribute('nA', this.nor[Math.min(a, last)] as BufferAttribute);
      this.a = a;
    }
    if (b !== this.b) {
      g.setAttribute('pB', this.pos[Math.min(b, last)] as BufferAttribute);
      g.setAttribute('nB', this.nor[Math.min(b, last)] as BufferAttribute);
      this.b = b;
    }
  }
}

export interface BullScene {
  scene: Scene;
  camera: PerspectiveCamera;
  uniforms: Uniforms;
  tissue: Record<TissueName, Tissue>;
  stapler: { group: Group; anvil: Mesh; slider: Mesh };
  grasper: { group: Group; upper: Mesh; lower: Mesh };
}

const definesOf = (list: string): Record<string, number> =>
  Object.fromEntries(list.split(' ').map((d) => [d, 1]));

export function buildScene(geo: BullectomyGeo): BullScene {
  const scene = new Scene();
  scene.matrixWorldAutoUpdate = true;
  const { fovDeg, near, far } = bull.camera;
  const camera = new PerspectiveCamera(fovDeg, 1, near, far);
  camera.up.set(0, 0, 1);
  const uniforms = createUniforms(geo.key.cutY);
  const material = (defines: Record<string, number>, side: Side, extra = {}): ShaderMaterial =>
    new ShaderMaterial({
      glslVersion: GLSL3,
      defines,
      side,
      uniforms: { ...uniforms, ...extra },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
    });
  const addMesh = (g: BufferGeometry, m: ShaderMaterial, order = 0): Mesh => {
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false; // the shader moves vertices; bounds are not known on the CPU
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = order;
    return mesh;
  };

  const tissue = {} as Record<TissueName, Tissue>;
  for (const name of TISSUES) {
    const d = geo.tissue[name];
    const g = new BufferGeometry();
    const pos = d.pos.map((p) => new BufferAttribute(p, 3, true));
    g.setIndex(new BufferAttribute(d.index, 1));
    g.setAttribute('rest', new BufferAttribute(d.rest, 3, true));
    g.setAttribute('aux', new BufferAttribute(d.aux, 4, true));
    g.setAttribute('position', pos[0] as BufferAttribute);
    const m = material({ TISSUE: 1, ...definesOf(LOOK[name]) }, DOUBLE.has(name) ? DoubleSide : FrontSide);
    const mesh = addMesh(g, m, name === 'bulla' ? 5 : 0);
    mesh.name = name;
    scene.add(mesh);
    tissue[name] = new Tissue(
      mesh,
      pos,
      d.nor.map((n) => new BufferAttribute(n, 3, true)),
    );
  }
  // The blisters hide their own far side (depth first, then colour), so they read as one cluster.
  const bulla = tissue.bulla.mesh;
  const skin = bulla.material as ShaderMaterial;
  skin.transparent = true;
  skin.depthWrite = false;
  const depth = material({ TISSUE: 1, ...definesOf(LOOK.bulla) }, FrontSide);
  depth.colorWrite = false;
  scene.add(addMesh(bulla.geometry, depth, 4));

  const finish = geo.materials.map((n) => FINISH[n] ?? [0, 0, 0, 0.5, 0]);
  while (finish.length < FINISH_SLOTS) finish.push([0, 0, 0, 0.5, 0]);
  const steel = material({ INST: 1, WORD: geo.materials.indexOf('pnx_word') }, DoubleSide, {
    uCol: { value: finish.map((c) => new Vector3(c[0], c[1], c[2])) },
    uRM: { value: finish.map((c) => new Vector2(c[3], c[4])) },
  });
  const part = (name: PartName, parent: Group | Mesh): Mesh => {
    const p = geo.parts[name];
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(p.pos, 3));
    g.setAttribute('normal', new BufferAttribute(p.nor, 3, true));
    g.setAttribute('mid', new BufferAttribute(Float32Array.from(p.mat), 1));
    g.setIndex(new BufferAttribute(p.index, 1));
    const mesh = addMesh(g, steel);
    mesh.name = name;
    if (name !== 'st_body' && name !== 'gr_body') {
      mesh.position.fromArray(geo.hinge[name]);
      mesh.matrixAutoUpdate = true;
    }
    parent.add(mesh);
    return mesh;
  };
  const tool = (): Group => {
    const g = new Group();
    g.matrixAutoUpdate = false;
    scene.add(g);
    return g;
  };
  const st = tool();
  part('st_body', st);
  part('st_cart', st);
  const anvil = part('st_anvil', st);
  const slider = part('st_slider', anvil);
  const gr = tool();
  part('gr_body', gr);
  const upper = part('gr_up', gr);
  const lower = part('gr_lo', gr);
  return {
    scene,
    camera,
    uniforms,
    tissue,
    stapler: { group: st, anvil, slider },
    grasper: { group: gr, upper, lower },
  };
}

/** Compile every program and upload every pose buffer now, so nothing compiles or uploads during the operation. */
export async function warmUp(
  renderer: WebGLRenderer,
  s: BullScene,
  onProgress: (fraction: number) => void,
): Promise<void> {
  const all = Object.values(s.tissue);
  for (const t of all) t.mesh.visible = true;
  await renderer.compileAsync(s.scene, s.camera);
  const poses = Math.max(...all.map((t) => t.poses));
  for (let i = 0; i < poses; i++) {
    for (const t of all) t.bind(i, i);
    renderer.render(s.scene, s.camera);
    onProgress((i + 1) / poses);
    await new Promise((r) => setTimeout(r));
  }
  for (const t of all) t.bind(0, 0);
}
