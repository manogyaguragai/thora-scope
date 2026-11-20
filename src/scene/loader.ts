import { Box3, LoaderUtils, Sphere, Vector3 } from 'three';
import type { BufferAttribute, CompressedTexture, Material, Mesh, Object3D, WebGLRenderer } from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { nodesWithRole } from '../content/anatomy';
import { config } from '../core/config';
import type { QualityName } from '../core/quality';
import { readPorts, remapLegacyPortRefs } from '../sim/ports';
import { instrumentModelled } from './instruments.config';
import { nodeRolesConfig } from './nodeRoles.config';
import { loadTexturePack, texturePackUrl } from './texturePacks';

const RIGHT_LOBES = ['lung_upper_lobe_right', 'lung_middle_lobe_right', 'lung_lower_lobe_right'];
const HEART = 'heart_rest';

export interface LoadedModel {
  gltf: GLTF;
  /** `[axis] PASS|FAIL ...` line (CONTEXT §7.1). */
  axis: string;
  /** T1007: the parsed instruments glb scene (modelled grasper / peanut / stapler), handed to buildInstruments. */
  instruments: Object3D;
}

/** T1007: the instruments glb sits next to the main model. */
export const instrumentsUrl = (): string =>
  config.modelUrl.slice(0, config.modelUrl.lastIndexOf('/') + 1) + instrumentModelled.file;

/** Download progress in bytes; total is 0 when the server sends no Content-Length. */
export type ByteProgress = (loaded: number, total: number) => void;

/** Streamed fetch so progress is real bytes (§6.9 stage 1). Matches the `<link rel="preload" as="fetch">`. */
async function fetchModel(url: string, onProgress: ByteProgress): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Model download failed (HTTP ${res.status}).`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress(loaded, total);
  }
  return new Blob(chunks).arrayBuffer();
}

/**
 * Download (bytes via onProgress), then decode; onDecode fires between the two (§6.9 stages 1–2).
 * T986: with a `tier`, that tier's texture pack (only that one) downloads in parallel; its bytes are summed into
 * the progress and it is parsed after the main glb, before the KTX2 transcoder is torn down (texturePacks.ts).
 * T1007: the instruments glb downloads in parallel too (bytes summed) and is parsed with the same loader.
 * KTX2 transcode and meshopt decode both run in workers (same pool size), torn down once both are parsed.
 * `textureDownscale` (quality preset) halves every mipmapped KTX2 texture of the main glb before upload (never the pack).
 */
export async function loadModel(
  renderer: WebGLRenderer,
  onProgress: ByteProgress,
  onDecode: () => void,
  textureDownscale = false,
  tier: QualityName | null = null,
): Promise<LoadedModel> {
  // Per-file loaded/total bytes, summed; total 0 until every file's Content-Length is known. Load time only.
  const loaded = [0, 0, 0];
  const totals = tier ? [0, 0, 0] : [0, 0];
  const track =
    (i: number): ByteProgress =>
    (l, t) => {
      loaded[i] = l;
      totals[i] = t;
      const known = totals.every((x) => x > 0);
      onProgress(
        loaded.reduce((x, y) => x + y, 0),
        known ? totals.reduce((x, y) => x + y, 0) : 0,
      );
    };
  // Decoders are a lazy chunk fetched in parallel with the glb (keeps ~40 KB gz out of the initial JS budget).
  const instUrl = instrumentsUrl();
  const [data, instData, pack, { GLTFLoader }, { KTX2Loader }, { MeshoptDecoder }] = await Promise.all([
    fetchModel(config.modelUrl, track(0)),
    fetchModel(instUrl, track(1)),
    tier ? fetchModel(texturePackUrl(tier), track(2)) : null,
    import('three/examples/jsm/loaders/GLTFLoader.js'),
    import('three/examples/jsm/loaders/KTX2Loader.js'),
    import('three/examples/jsm/libs/meshopt_decoder.module.js'),
  ]);
  const ktx2 = new KTX2Loader().setTranscoderPath(config.decoderPath).detectSupport(renderer);
  const loader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
  MeshoptDecoder.useWorkers(ktx2.workerPool.pool);
  try {
    onDecode();
    const gltf = await loader.parseAsync(data, LoaderUtils.extractUrlBase(config.modelUrl));
    if (textureDownscale) {
      const seen = new Set<CompressedTexture>();
      gltf.scene.traverse((o) => dropTopMip(o, seen));
    }
    if (tier && pack) {
      const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
      const sets = await loadTexturePack(tier, { loader, data: pack, maxAnisotropy });
      console.info(`[texpack] ${texturePackUrl(tier)}: ${sets.size} sets (${tier})`);
    }
    const inst = await loader.parseAsync(instData, LoaderUtils.extractUrlBase(instUrl));
    readPorts(gltf.scene); // T985: fail the load early on missing / inconsistent v10 port extras
    remapLegacyPortRefs(gltf.scene); // base step cameras' `port` extras → v10 ids
    applyNodeRoles(gltf.scene);
    gltf.scene.traverse(morphSafeBounds);
    freezeStatic(gltf.scene);
    const axis = checkAxis(gltf.scene);
    console.info(axis);
    return { gltf, axis, instruments: inst.scene };
  } finally {
    ktx2.dispose(); // main glb + texture pack parsed; free the transcoder workers
    MeshoptDecoder.useWorkers(0); // and the meshopt ones
  }
}

/**
 * T985 (HILUM_SLICE_B §B1): manifest roles at load. pickOnly structures (covered by mediastinal_surface) and the
 * centreline LINES move to a layer no camera renders; centrelines are also hidden (data only, never picked). Both
 * stay in the scene graph; the picker still raycasts the pickOnly meshes. Port sleeves draw as shipped (the `port_`
 * prefix gives them the trocar look and keeps them out of picking). Returns the nodes found per role.
 */
export function applyNodeRoles(root: Object3D): { pickOnly: string[]; centreline: string[] } {
  const found = { pickOnly: [] as string[], centreline: [] as string[] };
  for (const role of ['pickOnly', 'centreline'] as const)
    for (const name of nodesWithRole(role)) {
      const node = root.getObjectByName(name);
      if (!node) continue;
      found[role].push(name);
      node.traverse((o) => {
        o.layers.set(nodeRolesConfig.hiddenLayer);
        if (role === 'centreline') o.visible = false;
      });
    }
  return found;
}

/** Low-preset texture cap: drop mip 0 of each KTX2 texture (half size, quarter memory). Load time only. */
function dropTopMip(o: Object3D, seen: Set<CompressedTexture>): void {
  const mats = (o as Object3D & { material?: Material | Material[] }).material;
  if (!mats) return;
  for (const m of Array.isArray(mats) ? mats : [mats])
    for (const v of Object.values(m)) {
      const t = v as CompressedTexture | null;
      const next = t?.isCompressedTexture ? t.mipmaps[1] : undefined;
      if (!t || !next || seen.has(t)) continue;
      seen.add(t);
      t.mipmaps.shift();
      t.image = { width: next.width, height: next.height } as typeof t.image;
    }
}

/**
 * §6.10: nothing in the glb moves (morphs aside; the camera rig drives its own camera), so compute matrices
 * once and skip the whole subtree in every frame's matrix update.
 */
function freezeStatic(root: Object3D): void {
  root.updateMatrixWorld(true);
  root.traverse((o) => (o.matrixAutoUpdate = false));
  root.matrixWorldAutoUpdate = false;
}

const tmpV = new Vector3();
const tmpBox = new Box3();
/**
 * §6.10 frustum culling stays on for morphed meshes: GLTFLoader's bounds assume the morph weights sum to ≤ 1, but
 * the lobes run collapse + shift + retract together. Radius = max over vertices of (distance from the rest-pose
 * box centre + sum of that vertex's target displacements), so any mix of weights in [-1, 1] stays inside. Load time.
 */
function morphSafeBounds(o: Object3D): void {
  const g = (o as Mesh).geometry;
  const targets = g?.morphAttributes.position;
  if (!targets?.length || !g.morphTargetsRelative) return;
  const pos = g.getAttribute('position') as BufferAttribute;
  const s = (g.boundingSphere ??= new Sphere());
  tmpBox.setFromBufferAttribute(pos).getCenter(s.center);
  let r = 0;
  for (let i = 0; i < pos.count; i++) {
    let d = tmpV.fromBufferAttribute(pos, i).distanceTo(s.center);
    for (const t of targets) d += tmpV.fromBufferAttribute(t, i).length();
    r = Math.max(r, d);
  }
  s.radius = r;
}

/** §7.1: +Y = patient's right (up). Right-lung bbox centre Y must exceed heart_rest's (same method as inspect-assets). */
export function checkAxis(root: Object3D): string {
  root.updateMatrixWorld(true);
  const lung = new Box3();
  for (const name of RIGHT_LOBES) {
    const o = root.getObjectByName(name);
    if (o) lung.expandByObject(o);
  }
  const heartObj = root.getObjectByName(HEART);
  if (lung.isEmpty() || !heartObj) return `[axis] FAIL missing ${lung.isEmpty() ? 'right lobes' : HEART}`;
  const lungY = (lung.min.y + lung.max.y) / 2;
  const heart = new Box3().setFromObject(heartObj);
  const heartY = (heart.min.y + heart.max.y) / 2;
  const pass = lungY > heartY;
  return `[axis] ${pass ? 'PASS' : 'FAIL'} right-lung Y=${lungY.toFixed(4)} heart_rest Y=${heartY.toFixed(4)}`;
}
