// Realism materials (CONTEXT §8): every mesh gets MeshPhysicalMaterial variants built ONCE at load (§6.5, §6.10).
// One shared shader patch (uniform-driven per tissue class) + one constant program cache key, so tissues share programs.
// X-ray/opacity only swap pre-compiled variants and set opacity; nothing toggles transparent/defines at runtime.
// Clipping: every variant has the same fixed-length clippingPlanes = [shared cut-away, ...per-mesh division planes],
// parked far away until used; moving a plane only mutates its values, so programs never change.
import {
  BufferAttribute,
  Color,
  DataArrayTexture,
  DataTexture,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshPhysicalMaterial,
  Plane,
  RepeatWrapping,
  ShaderChunk,
  Vector2,
  Vector3,
  Vector4,
} from 'three';
import type {
  Camera,
  Material,
  MeshStandardMaterial,
  Object3D,
  Scene,
  Texture,
  WebGLProgramParametersWithUniforms,
  WebGLRenderer,
} from 'three';
import { config } from '../core/config';
import { cauteryConfig } from './cautery.config';
import { CONTACT_APPLY, CONTACT_PARS, contactShadowUniforms, setContactShadowEnabled } from './contactShadow';
import { addOpenedAttribute, BLUNT_ATTR, OPEN_THRESHOLD, OPENED_ATTR } from './effects';
import {
  CHAIN_FRAG,
  CHAIN_FRAG_PARS,
  CHAIN_VERTEX,
  CHAIN_VERTEX_PARS,
  chainUniforms,
} from './veinChainShader';
import { scopeFalloffUniforms, setupLights } from './lights';
import {
  DISSECTABLE,
  FALLBACK_TISSUE,
  HIDDEN_AT_LOAD,
  MESH_LOOK,
  PULSE,
  STRUCTURES,
  TISSUES,
  TISSUE_RULES,
  look,
  paletteParams,
} from './materials.config';
import type { Palette, TissueClass, TissueParams } from './materials.config';
import {
  PACK_TRIPLANAR_CONST,
  PACK_TRIPLANAR_PARS,
  TISSUE_DETAIL_PARS,
  buildTissueDetailTexture,
  hash,
  packTriplanarPlanes,
} from './tissueTextures';
import { FAMILIES } from './tissueTextures.config';
import { getTextureSet, loadedTexturePack } from './texturePacks';
import { WATER_TISSUE_FRAG, waterUniforms } from './water';
import { waterConfig } from './water.config';

interface Variants {
  opaque: MeshPhysicalMaterial; // default look (keeps the glTF's own BLEND for pleura/pericardium/connective)
  transparent: MeshPhysicalMaterial; // X-ray / opacity < 1
  baseOpacity: number;
  xray: number; // X-ray opacity cap (look.xrayByClass, else look.xrayOpacity)
  opacity: number; // user opacity (layer panel)
  fade: number; // transient multiplier (guided visibility fades), × opacity
  division: readonly Plane[]; // clippingPlanes[1..N] of both variants
  own: MeshUniforms; // shared by both variants
  layer: 'film' | 'fat' | null; // T990 hilar layer kind
}
/** T807 per-mesh uniforms: step-focus highlight weight (0..1).
 *  T822/T842: uCutOn = 1 on DISSECTABLE layers (they carry the per-vertex opened attribute), fixed at load. */
interface MeshUniforms {
  uFocus: { value: number };
  uCutOn: { value: number };
  uRestScale: { value: Vector3 }; // T824: world scale of the mesh (quantised glb positions → metres)
  uPulse: { value: number }; // T831: heartbeat pulse amplitude in metres (manifest weight × look.pulse; 0 = still)
  uNormalFix: { value: Vector2 }; // T807/T831: normal-fix smoothstep edges (0, 0 = off, e.g. meshes with morph normals)
  uWaterOn: { value: number }; // T842: 1 = inside the right pleural cavity (irrigation tint / caustics apply)
  uPushOn: { value: number }; // T850: 1 = lung tissue classes (the instrument tip indents them, pushUniforms)
  uChainRow: { value: number }; // T922: vein-chain data row + 1 (0 = off), set by veinChain.ts via setChainRow
  uInflate: { value: number }; // T991: lobe inflation 0 collapsed … 1 inflated (lobule-line tint), 1 elsewhere
  uStripV: { value: Vector4 }; // T1017 strip-UV end fade: V min, V max, fade width in V (0 = off)
  // T999 dissection mask (bindDissectionMask; off until bound): on, tension max offset m (sheet), mask tap reach m
  uDissect: { value: Vector4 };
  uDissectPull: { value: Vector4 }; // line of pull (world unit xyz), retract_hilum morph slot (−1 = none)
  uDissectAxis: { value: Vector4 }; // line of pull in rest object axes (fibre-aligned noise)
  uDissectUv: { value: Vector4 }; // maskUv = (uv − xy) · zw
  uDissectMask: { value: Texture | null };
  uDissectUpper: { value: Texture | null }; // T999b: the layer above's mask (fill: the sheet's), null on the sheet
}
interface TissueUniforms {
  uTissueMap: { value: Vector4 }; // retint, mapLuma, speckle, lobular
  uTissueWrap: { value: number };
  uTissueScatter: { value: Color }; // colour × strength
  uTissueRim: { value: Color }; // colour × strength
  uTissueExtra: { value: Vector2 }; // T807: env-reflection scale; T831: membrane veil (grazing alpha boost)
  uTissueDetailA: { value: Vector4 }; // T824: family, scale (0 = off), bump, albedo
  uTissueDetailB: { value: Vector4 }; // T824: mask colour (linear rgb), mask strength
  uTissueBlood: { value: number }; // T824: blood-staining strength (0 = off)
  uTissuePack: { value: Vector4 }; // T989: ORM.B mode (0 off, 1 fat thickness, 2 height, 3 lobules), 3 mode params
  uTissuePackB: { value: Vector4 }; // T989: warm tint (linear rgb), B without an ORM map
  uTissuePackC: { value: Vector4 }; // T1017: red-hue saturation of the UV set's base colour (1 = as authored)
  uTissueLayer: { value: Vector4 }; // T990: kind (0 off, 1 film, 2 fat), alpha thin, alpha thick, map strength
  uTissueLayerB: { value: Vector4 }; // T990: vein tint (linear rgb), tint amount
  uTissueLayerC: { value: Vector4 }; // T990: vein alpha, specular alpha, base-map saturation, roughness-map strength
  uTissueTri: { value: Vector4 }; // T991 triplanar: tiles per metre, normal strength, AO intensity, saturation
  uTissueTriD: { value: Vector4 }; // T991b mottle amount, mottle cells per tile, anti-repeat layer, line lift
  uTissueTriE: { value: Vector4 }; // T991b roughness variation, T991c line break, ORM.G strength, ORM.G mean
  uTissueTriB: { value: Vector4 }; // T991 lobule-line tint when collapsed (linear rgb), amount
  uTissueTriC: { value: Vector4 }; // T991 lobule-line tint when inflated (linear rgb), amount
  uTriMap: { value: Texture | null }; // T991 the triplanar set (declared only by TISSUE_TRIPLANAR programs)
  uTriNormal: { value: Texture | null };
  uTriOrm: { value: Texture | null };
}

declare global {
  interface Window {
    /** Test/debug hook (e2e screenshots, X-ray program check). */
    __look?: {
      setXray: (on: boolean) => void;
      setOpacity: (name: string, a: number) => void;
      setCutaway: (normal: readonly [number, number, number], constant: number) => void;
      parkCutaway: () => void;
      setPalette: (p: Palette) => void;
      setHeartbeat: (v: number) => void;
      /** T940: instrument contact shadow on/off (strength uniforms only). */
      setContactShadow: (on: boolean) => void;
      /** T940: capsule slots written this frame (2 per visible instrument). */
      contactCapsules: () => number;
      /** T999: dissection tension scale (1 = config, 0 = off). */
      setDissectionTension: (k: number) => void;
    };
  }
}

const variants = new Map<Mesh, Variants>();
/** T826: per tissue class, its uniforms + every variant material (setPalette writes their colour values). */
const byClass = new Map<TissueClass, { u: TissueUniforms; mats: MeshPhysicalMaterial[] }>();
let palette: Palette = look.palette.default;
let xray = false;

const PARK_NORMAL = new Vector3(0, 0, 1);
const parked = (): Plane => new Plane(PARK_NORMAL.clone(), config.clipping.parkConstant);
/** Global cut-away plane (§6.5), index 0 of every realism material's clippingPlanes. */
const cutaway = parked();

/** Move the cut-away plane (world space; points with n·p + c < 0 are clipped). Mutates values only. */
export function setCutawayPlane(normal: Vector3, constant: number): void {
  cutaway.set(normal, constant);
}
export function parkCutaway(): void {
  cutaway.set(PARK_NORMAL, config.clipping.parkConstant);
}
/** The mesh's local division planes (staple-divide, §6.4): mutate their values, never replace them. */
export function getDivisionPlanes(mesh: Mesh): readonly Plane[] | undefined {
  return variants.get(mesh)?.division;
}

const N = look.noise;
const CUT = cauteryConfig.dissect;
/** T842: dissectable meshes, each with its zeroed opened attribute from load (effects.ts CutPool writes it). */
export const openedLayers: Mesh[] = [];
// Opened-field bands (effects.ts: field = 1 − d / (falloff × radius)) of the coagulated rim / browned edge.
const RIM_BAND = CUT.rimWidth / CUT.falloff;
const BURN_BAND = CUT.burnWidth / CUT.falloff;
const TORN = CUT.blunt;
const f = (x: number): string => x.toFixed(4);
const vec3 = (v: readonly number[]): string => `vec3(${v.map(f).join(', ')})`;
const BLOOD = look.blood;
const LAYER = look.hilarLayer;
const DIS = look.dissect;
/** T999 vertex attribute on bound layers: mask-UV step per metre along the line of pull (load time). */
const PULL_UV_ATTR = 'aDissectPullUv';
/** T998/T999b load-time attribute (dissectionMasks.ts sets it): uv at which a layer samples the layer above's mask. */
export const DISSECT_UPPER_UV_ATTR = 'dissectUpperUv';
const UPPER_UV_ATTR = DISSECT_UPPER_UV_ATTR;
const PULL_MORPH = 'retract_hilum';
/** T999b: ring taps of the 7-tap mask softening disc (unit circle, 60° apart), compile-time constants. */
const DISC_TAPS: readonly (readonly [number, number])[] = Array.from({ length: 6 }, (_, i) => [
  Math.cos((i * Math.PI) / 3),
  Math.sin((i * Math.PI) / 3),
]);
/** T990 shader names of the hilar layers' glTF `_THICK` / `_VEIN_SHOW` (GLTFLoader lower-cases custom attributes). */
const THICK_ATTR = 'aThick';
/** T1017: vec2 (glTF `_VEIN_SHOW`, metres to the layer's open mesh boundary): one attribute slot for both. */
const LAYER_B_ATTR = 'aLayerB';
/** T990 load time: `_THICK` under its shader name (same BufferAttribute: one GPU buffer); T1017 + aLayerB. */
function addLayerAttributes(mesh: Mesh): void {
  const g = mesh.geometry;
  const n = g.getAttribute('position').count;
  g.setAttribute(THICK_ATTR, g.getAttribute('_thick') ?? new BufferAttribute(new Float32Array(n).fill(1), 1));
  const vein = g.getAttribute('_vein_show');
  const edge = layerEdgeDistance(mesh, LAYER.edgeReachM);
  const b = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    b[2 * i] = vein ? vein.getX(i) : 0;
    b[2 * i + 1] = edge[i] ?? LAYER.edgeReachM;
  }
  g.setAttribute(LAYER_B_ATTR, new BufferAttribute(b, 2));
}
/**
 * T1017 load time: per vertex, the distance in metres (rest pose, along mesh edges, capped at `reach`) to the sheet's
 * open boundary. Vertices are welded by position first, so UV-seam duplicates are not boundary. (The shipped layers are
 * nearly closed thin shells, 30 open edges each: treating their fold-backs as rim drew see-through streaks along the
 * interior creases, so their shard silhouettes are softened by the grazing fade instead.)
 */
export function layerEdgeDistance(mesh: Mesh, reach: number): Float32Array {
  const g = mesh.geometry;
  const pos = g.getAttribute('position');
  const n = pos.count;
  const s = new Vector3().setFromMatrixScale(mesh.matrixWorld);
  const key = new Map<string, number>();
  const weld = new Int32Array(n);
  const p: Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const v = new Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).multiply(s);
    const k = `${Math.round(v.x * 1e5)},${Math.round(v.y * 1e5)},${Math.round(v.z * 1e5)}`; // 10 µm
    let w = key.get(k);
    if (w === undefined) {
      w = p.length;
      key.set(k, w);
      p.push(v);
    }
    weld[i] = w;
  }
  const idx = g.getIndex();
  const tris = idx ? idx.count : n;
  const vert = (t: number): number => weld[idx ? idx.getX(t) : t] ?? 0;
  const m = p.length;
  const edges = new Map<number, number>(); // welded edge (a·m + b, a < b) → triangle count
  const adj: number[][] = Array.from({ length: m }, () => []);
  for (let t = 0; t + 2 < tris; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = vert(t + e);
      const b = vert(t + ((e + 1) % 3));
      if (a === b) continue;
      const id = Math.min(a, b) * m + Math.max(a, b);
      const c = edges.get(id) ?? 0;
      edges.set(id, c + 1);
      if (c === 0) {
        adj[a]?.push(b);
        adj[b]?.push(a);
      }
    }
  const d = new Float32Array(m).fill(reach);
  const queue: number[] = [];
  for (const [id, c] of edges) {
    if (c !== 1) continue;
    for (const v of [Math.floor(id / m), id % m])
      if (d[v] !== 0) {
        d[v] = 0;
        queue.push(v);
      }
  }
  // label-correcting relaxation (bounded by reach: only a band along the boundary is visited)
  for (let q = 0; q < queue.length; q++) {
    const a = queue[q] ?? 0;
    const pa = p[a];
    if (!pa) continue;
    for (const b of adj[a] ?? []) {
      const pb = p[b];
      const nd = (d[a] ?? reach) + (pb ? pa.distanceTo(pb) : reach);
      if (nd < (d[b] ?? reach)) {
        d[b] = nd;
        queue.push(b);
      }
    }
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = d[weld[i] ?? 0] ?? reach;
  return out;
}
const BLOOD_LAYER = FAMILIES.indexOf('blood');
const BLOOD_RGB = new Color(BLOOD.color).toArray(); // linear working space
const CLOT_RGB = new Color(BLOOD.clot).toArray();
/** T824: the procedural detail atlas, one texture bound to every tissue program from load (built on first use). */
const detailUniforms: { uTissueDetail: { value: DataArrayTexture | null } } = {
  uTissueDetail: { value: null },
};

const PARS = /* glsl */ `
#include <lights_physical_pars_fragment>
uniform vec4 uTissueMap;
uniform float uTissueWrap;
uniform vec3 uTissueScatter;
uniform vec3 uTissueRim;
uniform vec2 uTissueExtra;
uniform vec2 uNormalFix;
uniform float uFocus;
uniform vec3 uFocusColor;
uniform float uCutOn;
uniform float uWaterLevel;
uniform float uWaterTime;
uniform vec3 uWaterDisc;
uniform float uWaterOn;
uniform vec3 uScopeFalloff;
varying float vOpened;
varying float vBlunt;
uniform vec4 uTissueDetailA;
uniform vec4 uTissueDetailB;
uniform float uTissueBlood;
uniform vec4 uTissuePack;
uniform vec4 uTissuePackB;
uniform vec4 uTissuePackC;
uniform vec4 uStripV;
uniform vec4 uTissueLayer;
uniform vec4 uTissueLayerB;
uniform vec4 uTissueLayerC;
varying float vThick;
varying float vVeinShow;
varying float vLayerEdge;
uniform vec4 uDissect;
uniform vec4 uDissectAxis;
uniform sampler2D uDissectMask;
uniform sampler2D uDissectUpper;
varying vec2 vDissectUv;
varying vec2 vDissectUpperUv;
varying float vDissectStretch; // T999c: edge tension × reflection (stretched-fibre cue)
// T999 cheap ALU value noise (rest space) for the mask edge breakup.
float dissectHash( vec3 p ) {
	p = fract( p * 0.3183099 + 0.1 ) * 17.0;
	return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float dissectNoise( vec3 p ) {
	vec3 i = floor( p );
	vec3 w = fract( p );
	w = w * w * ( 3.0 - 2.0 * w );
	return mix( mix( mix( dissectHash( i ), dissectHash( i + vec3( 1, 0, 0 ) ), w.x ),
			mix( dissectHash( i + vec3( 0, 1, 0 ) ), dissectHash( i + vec3( 1, 1, 0 ) ), w.x ), w.y ),
		mix( mix( dissectHash( i + vec3( 0, 0, 1 ) ), dissectHash( i + vec3( 1, 0, 1 ) ), w.x ),
			mix( dissectHash( i + vec3( 0, 1, 1 ) ), dissectHash( i + vec3( 1, 1, 1 ) ), w.x ), w.y ), w.z );
}
// T989 fat thickness (ORM.B, set in the map chunk) → back-scatter / wrap factors of the lighting below.
float tissuePackScatter = 1.0;
float tissuePackWrap = 1.0;
varying vec3 vTissueWorld;
varying vec3 vTissueRestPos;
varying vec3 vTissueRestN;
${TISSUE_DETAIL_PARS}
${PACK_TRIPLANAR_PARS}
${CHAIN_FRAG_PARS}
${CONTACT_PARS}
void RE_Direct_Tissue( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	float ndl = dot( geometryNormal, directLight.direction );
	float tissueWrapK = uTissueWrap * tissuePackWrap;
	float wrapped = saturate( ( ndl + tissueWrapK ) / ( 1.0 + tissueWrapK ) );
	// Wrap lighting (soft terminator) + red-shifted back-scatter where light grazes: cheap subsurface look.
	reflectedLight.directDiffuse += directLight.color * ( BRDF_Lambert( material.diffuseContribution ) * ( wrapped - saturate( ndl ) )
		+ uTissueScatter * tissuePackScatter * material.diffuseContribution * RECIPROCAL_PI * wrapped * ( 1.0 - saturate( ndl ) ) );
	float fres = pow( 1.0 - saturate( dot( geometryNormal, geometryViewDir ) ), ${f(look.rimPower)} );
	reflectedLight.directSpecular += directLight.color * uTissueRim * fres;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Tissue
`;

// Grasp-and-pull (§6.4): world-space offset around the grasp point, smooth falloff, zero offset = no-op.
// Uniforms are shared by every tissue program and present from load; only their values change (T404 retract.ts).
const GRASP_PARS = /* glsl */ `
uniform vec3 uGraspPoint;
uniform vec3 uGraspOffset;
uniform float uGraspRadius;
uniform vec3 uRestScale;
uniform float uPulse;
uniform float uHeartbeat;
uniform float uCutOn;
uniform float uPushOn;
uniform vec3 uPushPoint;
uniform vec3 uPushDir;
uniform float uPushRadius;
attribute float ${OPENED_ATTR};
attribute float ${BLUNT_ATTR};
attribute float ${THICK_ATTR};
attribute vec2 ${LAYER_B_ATTR};
uniform vec4 uTissueLayer;
uniform vec4 uDissect;
uniform vec4 uDissectPull;
uniform vec4 uDissectUv;
uniform sampler2D uDissectMask;
attribute vec2 ${PULL_UV_ATTR};
attribute vec2 ${UPPER_UV_ATTR};
varying vec2 vDissectUv;
varying vec2 vDissectUpperUv;
varying float vDissectStretch; // T999c: edge tension × reflection (stretched-fibre cue)
varying float vThick;
varying float vVeinShow;
varying float vLayerEdge;
varying float vOpened;
varying float vBlunt;
varying vec3 vTissueWorld;
varying vec3 vTissueRestPos;
varying vec3 vTissueRestN;
${CHAIN_VERTEX_PARS}
void main() {
	vOpened = uCutOn > 0.0 ? ${OPENED_ATTR} : 0.0; // only dissectable layers carry the attribute
	vBlunt = uCutOn > 0.0 ? ${BLUNT_ATTR} : 0.0;
	vThick = uTissueLayer.x > 0.5 ? ${THICK_ATTR} : 1.0; // T990: only the hilar layers carry the attributes
	vVeinShow = uTissueLayer.x > 0.5 ? ${LAYER_B_ATTR}.x : 0.0;
	vLayerEdge = uTissueLayer.x > 0.5 ? ${LAYER_B_ATTR}.y : ${f(LAYER.edgeReachM)}; // T1017
	vDissectUv = ( uv - uDissectUv.xy ) * uDissectUv.zw; // T999
	vDissectStretch = 0.0;
	vDissectUpperUv = ( ${UPPER_UV_ATTR} - uDissectUv.xy ) * uDissectUv.zw; // T999b: where the layer above is sampled
	// T824: PRE-morph rest pose (metres, object axes) so the procedural detail stays glued to the tissue.
	vTissueRestPos = position * uRestScale;
	vTissueRestN = normal / uRestScale;`;
const GRASP_VERTEX = /* glsl */ `
	// T831 heartbeat pulse: radial push along the (morphed) normal, world metres → object units via uRestScale.
	if ( uPulse * uHeartbeat > 0.0 ) transformed += normalize( objectNormal ) * ( uPulse * uHeartbeat ) / uRestScale;
	if ( dot( uGraspOffset, uGraspOffset ) > 0.0 ) {
		float graspK = 1.0 - smoothstep( 0.0, uGraspRadius, distance( ( modelMatrix * vec4( transformed, 1.0 ) ).xyz, uGraspPoint ) );
		transformed += inverse( mat3( modelMatrix ) ) * ( uGraspOffset * graspK );
	}
	// T850 lung push: the instrument tip indents the lung (world offset uPushDir = depth × direction, smooth falloff).
	if ( uPushOn * dot( uPushDir, uPushDir ) > 0.0 ) {
		float pushK = 1.0 - smoothstep( 0.0, uPushRadius, distance( ( modelMatrix * vec4( transformed, 1.0 ) ).xyz, uPushPoint ) );
		// world → local without a per-vertex inverse: valid for rotation + uniform scale (all scene meshes).
		transformed += transpose( mat3( modelMatrix ) ) * ( uPushDir * pushK ) / dot( modelMatrix[0].xyz, modelMatrix[0].xyz );
	}
	// T999 tension: near an opened edge the sheet (and the fat it carries) draws apart along the line of pull, × the
	// retract_hilum weight (mask taps ahead / behind along the pull; inside the opening and on intact sheet: 0).
	if ( uDissect.y > 0.0 && uDissectPull.w >= 0.0 ) {
		float dissectRefl = 0.0;
#if defined( USE_MORPHTARGETS ) && ! defined( USE_INSTANCING_MORPH )
		dissectRefl = saturate( morphTargetInfluences[ int( uDissectPull.w ) ] );
#endif
		vec2 dissectStep = ${PULL_UV_ATTR} * uDissect.z * uDissectUv.zw;
		float dissectM = texture2D( uDissectMask, vDissectUv ).r;
		// T999c: taps at ⅓, ⅔, 1 of the reach on either side, averaged: the offset falls off linearly with the distance
		// from the cut (slope pullMaxM / pullReachM < 1), so the sheet stretches instead of folding over itself
		float dissectB = ( texture2D( uDissectMask, vDissectUv - dissectStep * 0.3333 ).r
			+ texture2D( uDissectMask, vDissectUv - dissectStep * 0.6667 ).r + texture2D( uDissectMask, vDissectUv - dissectStep ).r ) / 3.0;
		float dissectA = ( texture2D( uDissectMask, vDissectUv + dissectStep * 0.3333 ).r
			+ texture2D( uDissectMask, vDissectUv + dissectStep * 0.6667 ).r + texture2D( uDissectMask, vDissectUv + dissectStep ).r ) / 3.0;
		// T1002b: capped reflection weight; the pull fades where the field round the vertex is nearly all cleared
		dissectRefl = min( dissectRefl, ${f(DIS.tensionReflCap)} );
		float dissectFade = 1.0 - smoothstep( ${f(DIS.tensionFade[0])}, ${f(DIS.tensionFade[1])}, 0.5 * ( dissectA + dissectB ) );
		float dissectK = uDissect.y * dissectRefl * dissectFade * ( 1.0 - dissectM ) * ( dissectB - dissectA );
		vDissectStretch = dissectRefl * dissectFade * ( 1.0 - dissectM ) * max( dissectA, dissectB );
		transformed += transpose( mat3( modelMatrix ) ) * ( uDissectPull.xyz * dissectK ) / dot( modelMatrix[0].xyz, modelMatrix[0].xyz );
	}
${CHAIN_VERTEX}
	vTissueWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
#include <project_vertex>`;

// T807: focus rim colour, shared by every tissue program.
const sharedLook = {
  uFocusColor: { value: new Color(look.focus.color).multiplyScalar(look.focus.strength) },
  uHeartbeat: { value: 0 }, // T831: state.heartbeat (0 diastole … 1 systole), setHeartbeat
};
/** T831: per-frame heartbeat (state.heartbeat) for the manifest `pulse` meshes; a uniform write, never a program change. */
export function setHeartbeat(v: number): void {
  sharedLook.uHeartbeat.value = v;
}
const FOCUS = /* glsl */ `
#include <emissivemap_fragment>
	if ( uFocus > 0.0 ) {
		float focusRim = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), ${f(look.focus.rimPower)} );
		totalEmissiveRadiance += uFocus * ( uFocusColor * focusRim + diffuseColor.rgb * ${f(look.focus.self)} );
	}
	// T831 membrane veil: a thin sheet reads denser (milky) toward grazing angles; transparent variants only.
	// T900b: … but feathered to clear over the last ${f(look.edges.veilFeather)} of N·V at the silhouette (an edge-on sheet
	// was an opaque, dark sub-pixel sliver: the dotted outlines on the opened pleura and strands).
	if ( uTissueExtra.y > 0.0 ) {
		float tissueNv = saturate( dot( normal, normalize( vViewPosition ) ) );
		diffuseColor.a = mix( diffuseColor.a, 1.0, uTissueExtra.y * pow( 1.0 - tissueNv, ${f(look.rimPower)} ) )
			* smoothstep( 0.0, ${f(look.edges.veilFeather)}, tissueNv );
	}
`;
// T807: POSITION-only glb morphs leave collapsed/retracted surfaces with rest-pose normals; where such a normal
// turns away from the true (screen-derivative) surface normal it lit as dark blotches. Blend toward the derivative
// normal there, before three builds its tangent frames from it. T831: per mesh, off when it ships morph normals.
const TBN_ANCHOR =
  '#if defined( USE_NORMALMAP_TANGENTSPACE ) || defined( USE_CLEARCOAT_NORMALMAP ) || defined( USE_ANISOTROPY )';
const NORMAL_BEGIN = ShaderChunk.normal_fragment_begin.replace(
  TBN_ANCHOR,
  /* glsl */ `
	vec3 tissueFlat = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
	if ( uNormalFix.y > 0.0 ) normal = normalize( mix( tissueFlat, normal, smoothstep( uNormalFix.x, uNormalFix.y, dot( normal, tissueFlat ) ) ) );
	if ( uTissueDetailA.z > 0.0 ) normal = tissueBump( - vViewPosition, normal, tissueTd.xy, uTissueDetailA.z );
	// T900b: at silhouettes the interpolated normal can turn away from / graze the lens; under the coaxial headlight that
	// sub-pixel sliver shades black or flares with fresnel (dotted outlines on lung / fat / bronchus edges on the
	// no-MSAA preset). Bend it back to at least N·V ≈ ${f(look.edges.minNv)}, continuously.
	float tissueNv0 = abs( dot( normal, normalize( vViewPosition ) ) ); // T1017: before the bend (film grazing fade)
	normal = normalize( normal + normalize( vViewPosition ) * max( 0.0, ${f(look.edges.minNv)} - dot( normal, normalize( vViewPosition ) ) ) );
${TBN_ANCHOR}`,
);
// T991 triplanar normal map: whiteout blend → a rest-pose object normal; its tangential tilt is carried into view space
// through the screen-space Jacobian rest → view (derivatives of vTissueRestPos and the view position), so the relief
// follows the morphed / chain-moved surface without tangents and stays glued to the rest-pose texture.
const NORMAL_MAPS = /* glsl */ `
	vec3 tissueN0 = normal;
#include <normal_fragment_maps>
	normal = normalize( mix( tissueN0, normal, tissueStripFade ) ); // T1017 strip-UV end fade
#ifdef TISSUE_TRIPLANAR
	vec3 triRx = dFdx( vTissueRestPos );
	vec3 triRy = dFdy( vTissueRestPos );
	vec3 triVx = dFdx( - vViewPosition );
	vec3 triVy = dFdy( - vViewPosition );
	normal = tissueTriTilt( normal, tissueTriNormalMap( uTriNormal, triN, triP, triW, triDx, triDy, uTissueTri.y ), triN,
		triRx, triRy, triVx, triVy );
#endif
`;
// T991b wet micro-normal on the triplanar meshes (no UVs): the shared noise texture (clearcoat normal map) projected
// in rest space at microTileM, tilted into view space like the relief; three's UV path otherwise.
const CLEARCOAT_MAPS = /* glsl */ `
#if defined( TISSUE_TRIPLANAR ) && defined( USE_CLEARCOAT_NORMALMAP )
	{
		vec3 triMp = vTissueRestPos * ${PACK_TRIPLANAR_CONST.microTiles};
		clearcoatNormal = tissueTriTilt( clearcoatNormal, tissueTriNormalMap( clearcoatNormalMap, triN, triMp, triW,
			dFdx( triMp ), dFdy( triMp ), clearcoatNormalScale.x ), triN, triRx, triRy, triVx, triVy );
	}
#elif defined( USE_CLEARCOAT )
	vec3 tissueCc0 = clearcoatNormal;
#include <clearcoat_normal_fragment_maps>
	clearcoatNormal = normalize( mix( tissueCc0, clearcoatNormal, tissueStripFade ) ); // T1017 strip-UV end fade
#endif
`;
const ENV = /* glsl */ `
#include <lights_fragment_maps>
	radiance *= uTissueExtra.x;
	clearcoatRadiance *= uTissueExtra.x;
`;
// T991 triplanar ORM.R occlusion on the indirect light (three's aomap_fragment does this for UV maps).
const TRI_AO = /* glsl */ `
#ifdef TISSUE_TRIPLANAR
	reflectedLight.indirectDiffuse *= ( tissueTriOrm.r - 1.0 ) * uTissueTri.z + 1.0;
	reflectedLight.indirectSpecular *= ( tissueTriOrm.r - 1.0 ) * uTissueTri.z + 1.0;
#endif
`;
// T842 irrigation: below the saline surface (uWaterLevel, world Y) depth tint + caustics (water.ts).
// T990 wet film: the film's own specular glints raise its alpha (a near-clear sheet keeps its glistening highlight).
const SPEC_ALPHA = /* glsl */ `
	// T990c: direct light only (the env term at grazing angles veiled the whole film milky) and × opacity (a layer faded
	// to 0 in the layer panel / X-ray must vanish, glints included).
	if ( uTissueLayerC.y > 0.0 ) {
		vec3 tissueSpec = reflectedLight.directSpecular;
#ifdef USE_CLEARCOAT
		tissueSpec += clearcoatSpecularDirect;
#endif
		diffuseColor.a = saturate( diffuseColor.a + opacity * uTissueLayerC.y * dot( tissueSpec, ${vec3(look.lumaWeights)} ) );
	}`;
const WATER = `${WATER_TISSUE_FRAG}${SPEC_ALPHA}
	// T900b scope-only exposure falloff with distance from the lens (uScopeFalloff: on, start m, exponent).
	outgoingLight *= mix( 1.0, pow( uScopeFalloff.y / max( length( vViewPosition ), uScopeFalloff.y ), uScopeFalloff.z ), uScopeFalloff.x );
	// T1017 film: fade toward grazing angles (soft shard silhouettes); with the open-edge fade (map chunk)
	if ( uTissueLayer.x > 0.5 && uTissueLayer.x < 1.5 ) tissueLayerEdge *= smoothstep( ${f(LAYER.filmGraze[0])}, ${f(LAYER.filmGraze[1])}, tissueNv0 );
	diffuseColor.a *= tissueDissectKeep * tissueLayerEdge; // T999: last, so glints / veil / blood never refill an opening
#include <opaque_fragment>`;

export interface GraspUniforms {
  uGraspPoint: { value: Vector3 };
  uGraspOffset: { value: Vector3 };
  uGraspRadius: { value: number };
}
/** The one grasp-and-pull uniform set shared by all tissue materials; mutate `.value`s only. */
export const graspUniforms: GraspUniforms = {
  uGraspPoint: { value: new Vector3() },
  uGraspOffset: { value: new Vector3() },
  uGraspRadius: { value: 1 },
};

/** T850: the one lung-push uniform set (tip indent: world centre, depth × direction, radius); mutate `.value`s only.
 *  Applied where the per-mesh uPushOn is 1 (PUSHED classes), compiled at load like the grasp. */
export const pushUniforms = {
  uPushPoint: { value: new Vector3() },
  uPushDir: { value: new Vector3() },
  uPushRadius: { value: 1 },
};
const PUSHED: readonly TissueClass[] = ['collapsedLung', 'ventilatedLung', 'lobePleura'];

const MAP = /* glsl */ `
#ifdef TISSUE_TRIPLANAR
	// T991 shipped set, triplanar in rest-pose object space (metres × tiles per metre): glued to the tissue.
	vec3 triN = normalize( vTissueRestN );
	vec3 triW = tissueTriWeights( triN );
	vec3 triP = vTissueRestPos * uTissueTri.x;
	vec3 triDx = dFdx( triP );
	vec3 triDy = dFdy( triP );
	vec3 triCol = tissueTri( uTriMap, triP, triW, triDx, triDy ).rgb;
	tissueTriOrm = tissueTri( uTriOrm, triP, triW, triDx, triDy ).rgb;
	// T991b low-frequency rest-position noise (mottling, roughness variation, anti-repeat blend)
	vec3 triNp = triP * uTissueTriD.y;
	tissueTriMottle = 0.65 * tissueVNoise( triNp ) + 0.35 * tissueVNoise( triNp * ${PACK_TRIPLANAR_CONST.octave2} + 17.0 );
#if TISSUE_TRIPLANAR > 2
	if ( uTissueTriD.z > 0.0 ) {
		// a second sample in a rotated, rescaled, offset frame, blended by noise: the tile grid stops repeating
		float triMix = uTissueTriD.z * smoothstep( ${PACK_TRIPLANAR_CONST.ramp[0]}, ${PACK_TRIPLANAR_CONST.ramp[1]},
			tissueVNoise( triP * ${PACK_TRIPLANAR_CONST.noiseScale} + 5.0 ) );
		vec3 tri2P = TRI_ROT2 * triP / TRI_SCALE2 + TRI_OFFSET2;
		vec3 tri2W = tissueTriWeights( TRI_ROT2 * triN );
		vec3 tri2Dx = TRI_ROT2 * triDx / TRI_SCALE2;
		vec3 tri2Dy = TRI_ROT2 * triDy / TRI_SCALE2;
		vec3 tri2Col = tissueTri( uTriMap, tri2P, tri2W, tri2Dx, tri2Dy ).rgb;
		vec3 tri2Orm = tissueTri( uTriOrm, tri2P, tri2W, tri2Dx, tri2Dy ).rgb;
		triCol = mix( triCol, tri2Col, triMix );
		tissueTriOrm = mix( tissueTriOrm, tri2Orm, triMix );
	}
#endif
	// T991b lobule lines (ORM.B): the authored darkening brightened back, flanks most, core least → thinner, fainter
	// (multiplicative: a lift toward the set mean drew pale channels on the darker mottle), no threshold
	triCol *= 1.0 + uTissueTriD.w * ( smoothstep( 0.0, ${PACK_TRIPLANAR_CONST.lineEdge}, tissueTriOrm.b )
		- ${PACK_TRIPLANAR_CONST.lineKeep} * smoothstep( ${PACK_TRIPLANAR_CONST.lineEdge}, 1.0, tissueTriOrm.b ) );
	// T991c broken lobule network (all tiers): in irregular rest-space noise patches the authored line darkening
	// (≈ lineDark × ORM.B) is cancelled, so the web survives as broken pieces. Multiplicative and linear in B: no halo,
	// no colour swap (swapping to the second sample, or filling from a coarse mip, drew the web as pale / smeared bands).
	tissueTriBreak = uTissueTriE.y * smoothstep( ${PACK_TRIPLANAR_CONST.breakRamp[0]}, ${PACK_TRIPLANAR_CONST.breakRamp[1]},
		tissueVNoise( triP * ${PACK_TRIPLANAR_CONST.breakCells} + 31.0 ) );
	triCol *= 1.0 + tissueTriBreak * ${PACK_TRIPLANAR_CONST.lineDark} * tissueTriOrm.b;
	triCol *= 1.0 + uTissueTriD.x * ( 2.0 * tissueTriMottle - 1.0 );
	triCol = mix( vec3( dot( triCol, ${vec3(look.lumaWeights)} ) ), triCol, uTissueTri.w ); // saturation
	diffuseColor.rgb *= triCol;
#endif
	float tissueStripFade = 1.0; // T1017 strip-UV end fade (1 = full detail)
	float tissueLayerEdge = 1.0; // T1017 film open-edge × grazing fade (applied last)
#ifdef USE_MAP
	vec4 sampledDiffuseColor = texture2D( map, vMapUv );
	if ( uStripV.z > 0.0 ) {
		tissueStripFade = smoothstep( uStripV.x, uStripV.x + uStripV.z, vMapUv.y )
			* ( 1.0 - smoothstep( uStripV.y - uStripV.z, uStripV.y, vMapUv.y ) );
		sampledDiffuseColor = mix( texture2D( map, vMapUv, ${f(look.stripFadeBias)} ), sampledDiffuseColor, tissueStripFade );
	}
	// T989 shipped set: as authored × tint; T990 hilar film: at low strength (uTissueLayer.w, 1 elsewhere)
	// T990b: hilar layers keep the map's luminance detail but drop most of its hue (its pink blobs are cut by UV seams).
	if ( uTissuePack.x > 0.5 ) {
		sampledDiffuseColor.rgb = mix( vec3( dot( sampledDiffuseColor.rgb, ${vec3(look.lumaWeights)} ) ), sampledDiffuseColor.rgb, uTissueLayerC.z );
		// T1017 red hues only (vessels), weighted smoothly by g / r: the fat's yellow keeps its saturation
		if ( uTissuePackC.x < 1.0 ) {
			float tissueRed = 1.0 - smoothstep( ${f(look.packRedHue[0])}, ${f(look.packRedHue[1])},
				sampledDiffuseColor.g / max( sampledDiffuseColor.r, 0.001 ) );
			sampledDiffuseColor.rgb = mix( vec3( dot( sampledDiffuseColor.rgb, ${vec3(look.lumaWeights)} ) ), sampledDiffuseColor.rgb,
				mix( 1.0, uTissuePackC.x, tissueRed ) );
		}
		diffuseColor *= mix( vec4( 1.0 ), sampledDiffuseColor, uTissueLayer.w );
	}
	else {
		// Retint: blend the baked hue toward material.color, keeping map luminance (normalised to the class mean) as detail.
		vec3 mapDetail = mix( sampledDiffuseColor.rgb, vec3( dot( sampledDiffuseColor.rgb, ${vec3(look.lumaWeights)} ) ), uTissueMap.x );
		diffuseColor *= vec4( clamp( mapDetail / uTissueMap.y, ${f(look.detailRange[0])}, ${f(look.detailRange[1])} ), sampledDiffuseColor.a );
	}
#endif
	float tissueDissectRim = 0.0; // T999
	float tissueDissectWindow = 0.0; // T999b: fill under an opened sheet
	float tissueDissectKeep = 1.0;
	// T989 packed ORM.B (continuous, no thresholds): 1 = fat thickness → soft back-scatter / wrap + warmth; 2 = height.
	float tissuePackB = uTissuePackB.w;
	if ( uTissuePack.x > 0.5 ) {
#ifdef USE_ROUGHNESSMAP
		tissuePackB = texture2D( roughnessMap, vRoughnessMapUv ).b;
#endif
#ifdef TISSUE_TRIPLANAR
		tissuePackB = tissueTriOrm.b;
#endif
		tissuePackB = mix( uTissuePackB.w, tissuePackB, tissueStripFade ); // T1017 strip-UV end fade
		if ( uTissuePack.x < 1.5 ) {
			tissuePackScatter = mix( uTissuePack.y, 1.0, tissuePackB );
			tissuePackWrap = mix( uTissuePack.z, 1.0, tissuePackB );
			diffuseColor.rgb *= mix( vec3( 1.0 ), uTissuePackB.rgb, uTissuePack.w * tissuePackB );
		} else if ( uTissuePack.x < 2.5 ) diffuseColor.rgb *= 1.0 + uTissuePack.y * ( tissuePackB - uTissuePack.z );
#ifdef TISSUE_TRIPLANAR
		else {
			// T991 lobule lines + speckle (ORM.B) tinted by the lobe's inflation state (smooth, no threshold).
			vec4 triLine = mix( uTissueTriB, uTissueTriC, uInflate );
			diffuseColor.rgb *= mix( vec3( 1.0 ), triLine.rgb, triLine.a * tissuePackB * ( 1.0 - tissueTriBreak ) );
		}
#endif
	}
	// T990 hilar layers: alpha follows _THICK on a smooth ramp (fat only where there is fat; the film thin over the
	// veins), _VEIN_SHOW adds the blue-grey tint (and a little film density) over a middle lobe vein.
	if ( uTissueLayer.x > 0.5 ) {
		// The per-vertex _THICK / _VEIN_SHOW steps are broken up by the set's height (B − mean), only inside the step
		// (envelope 4x(1 − x): 0 on fully thin / thick tissue), so edges follow the fat lobules, not the triangles.
		float tissueH = ${f(LAYER.edgeBreak)} * ( tissuePackB - uTissuePack.z ) * 4.0;
		float tissueThick = smoothstep( ${f(LAYER.thickRamp[0])}, ${f(LAYER.thickRamp[1])},
			vThick + tissueH * vThick * ( 1.0 - vThick ) );
		float tissueVein = smoothstep( ${f(LAYER.thickRamp[0])}, ${f(LAYER.thickRamp[1])},
			vVeinShow + tissueH * vVeinShow * ( 1.0 - vVeinShow ) );
		diffuseColor.a *= saturate( mix( uTissueLayer.y, uTissueLayer.z, tissueThick ) + uTissueLayerC.x * tissueVein );
		diffuseColor.rgb = mix( diffuseColor.rgb, uTissueLayerB.rgb, uTissueLayerB.w * tissueVein );
		// T1017 open mesh boundary: alpha → 0 over the last edgeFeatherM, broken by the height like the step above. Fat:
		// now (before its clear-fragment discard); film: last (after its glints raise the alpha).
		float tissueEdgeE = saturate( vLayerEdge / ${f(LAYER.edgeFeatherM)} );
		tissueEdgeE = smoothstep( 0.0, 1.0, saturate( tissueEdgeE + ${f(LAYER.edgeRimBreak)} * tissueH * tissueEdgeE * ( 1.0 - tissueEdgeE ) ) );
		if ( uTissueLayer.x > 1.5 ) diffuseColor.a *= tissueEdgeE;
		else tissueLayerEdge = tissueEdgeE;
		// T999 dissection mask (T998, this layer's UV space), eroded by the height (ORM.B) and fibre-stretched rest-space
		// noise only inside the mask's ramp: soft, ragged along fibres / lobules, never a disc; intact stays intact.
		if ( uDissect.x > 0.5 ) {
			// 7-tap disc (radius uDissect.w ≈ blurM): a field soft enough for the erosion to move the edge by ~mm
			float dissectM = texture2D( uDissectMask, vDissectUv ).r;
${DISC_TAPS.map((t, i) => `			float dissectT${i} = texture2D( uDissectMask, vDissectUv + uDissect.w * vec2( ${f(t[0])}, ${f(t[1])} ) ).r;\n			dissectM += dissectT${i};`).join('\n')}
			dissectM /= ${f(DISC_TAPS.length + 1)};
			// T1002b: a texel painted (nearly) full stays open: the disc taps no longer pull it back along UV-island seams
			// (unpainted texels just outside an island), whose strips stretched into shards at full reflection
			float dissectSolid = texture2D( uDissectMask, vDissectUv ).r;
			// … and the fat (under the sheet; its mask is gated by the sheet's, so seam texels stay unpainted) opens where
			// any disc tap is solid: seam slivers narrower than blurM close (its edge is hidden under the sheet's rim)
			if ( uTissueLayer.x > 1.5 ) dissectSolid = ${DISC_TAPS.reduce((acc: string, _, i) => `max( ${acc}, dissectT${i} )`, 'dissectSolid')};
			dissectM = max( dissectM, smoothstep( ${f(DIS.solidOpen[0])}, ${f(DIS.solidOpen[1])}, dissectSolid ) );
			dissectM = max( dissectM, uDissectAxis.w ); // T1002c: whole layer cleared (setDissectionClear)
			vec3 dissectQ = vTissueRestPos * ${f(DIS.noiseCells)};
			dissectQ -= uDissectAxis.xyz * dot( dissectQ, uDissectAxis.xyz ) * ${f(1 - 1 / DIS.fibreStretch)};
			float dissectN = 0.65 * dissectNoise( dissectQ ) + 0.35 * dissectNoise( dissectQ * 2.7 + 11.0 );
			float dissectE = dissectM + 4.0 * dissectM * ( 1.0 - dissectM )
				* ( ${f(DIS.height)} * ( tissuePackB - uTissuePack.z ) + ${f(DIS.noise)} * ( dissectN - 0.5 ) );
			float dissectOpen = smoothstep( ${f(DIS.open[0])}, ${f(DIS.open[1])}, dissectE );
			// T999c fibre streaks along the pull (rest space, strongly stretched): the rim and the tension cue follow them
			vec3 dissectS = vTissueRestPos * ${f(DIS.streakCells)};
			dissectS -= uDissectAxis.xyz * dot( dissectS, uDissectAxis.xyz ) * ${f(1 - 1 / DIS.streakStretch)};
			float dissectStreak = smoothstep( 0.3, 0.8, dissectNoise( dissectS ) );
			// T999c soft torn-film edge: a feathered band on the smooth (un-eroded) field, brightness along the streaks
			tissueDissectRim = smoothstep( ${f(DIS.open[0] - DIS.rimWidth)}, ${f(DIS.open[0])}, dissectM ) * ( 1.0 - dissectOpen )
				* mix( ${f(DIS.rimStreakFloor)}, 1.0, dissectStreak );
			tissueDissectKeep = 1.0 - dissectOpen;
			float dissectPull = vDissectStretch * dissectStreak;
			if ( uTissueLayer.x < 1.5 ) { // sheet: thin wet rolled edge + stretched, thinning sheen along the pull
				diffuseColor.rgb = mix( diffuseColor.rgb, ${vec3(DIS.rimRgb)}, ${f(DIS.rimMix)} * tissueDissectRim
					+ ${f(DIS.stretchMix)} * dissectPull );
				diffuseColor.a = max( diffuseColor.a, ${f(DIS.rimAlpha)} * tissueDissectRim + ${f(DIS.stretchAlpha)} * dissectPull );
			} else {
				diffuseColor.rgb *= 1.0 + ${f(DIS.stretchFatLift)} * dissectPull; // fat thinned into pale strands
				diffuseColor.rgb *= 1.0 - ${f(DIS.fatEdgeDark)} * tissueDissectRim; // fat: cut edge
				// T999b window: where the sheet above is opened the fat lies bare: deeper tint, matte (no film sheen)
				float dissectU = texture2D( uDissectUpper, vDissectUpperUv ).r;
				tissueDissectWindow = smoothstep( ${f(DIS.open[0])}, ${f(DIS.open[1])}, dissectU
					+ 4.0 * dissectU * ( 1.0 - dissectU ) * ${f(DIS.height)} * ( tissuePackB - uTissuePack.z ) );
				diffuseColor.rgb *= mix( vec3( 1.0 ), ${vec3(DIS.windowRgb)}, tissueDissectWindow );
			}
		}
		if ( uTissueLayer.x > 1.5 && diffuseColor.a * tissueDissectKeep < ${f(LAYER.clearAlpha)} ) discard;
	}
#ifdef USE_CLEARCOAT_NORMALMAP
	if ( uTissueMap.z + uTissueMap.w > 0.0 ) {
		float speck = texture2D( clearcoatNormalMap, vClearcoatNormalMapUv * ${f(N.speckleTiling)} ).a;
		float lobule = texture2D( clearcoatNormalMap, vClearcoatNormalMapUv * ${f(N.lobularTiling)} ).a;
		float border = smoothstep( ${f(N.lobularEdge[0])}, ${f(N.lobularEdge[1])}, lobule );
		// Anthracotic dots cluster along lobule borders (irregular density instead of an even polka-dot grid).
		float dots = smoothstep( ${f(N.speckleEdge[0])}, ${f(N.speckleEdge[1])}, speck ) * mix( ${f(N.speckleFloor)}, 1.0, border );
		diffuseColor.rgb *= ( 1.0 - uTissueMap.z * dots ) * ( 1.0 - uTissueMap.w * border );
	}
#endif
	// T824 procedural triplanar detail (sampled before the cut discard; uniform-gated, so derivatives stay valid).
	vec4 tissueTd = vec4( 0.0, 0.0, 0.5, 0.0 );
	float tissueWet = 0.0;
	if ( uTissueDetailA.y > 0.0 ) {
		tissueTd = tissueDetail( vTissueRestPos, normalize( vTissueRestN ), uTissueDetailA.y, int( uTissueDetailA.x ) );
		diffuseColor.rgb *= 1.0 + uTissueDetailA.w * ( 2.0 * tissueTd.z - 1.0 );
		diffuseColor.rgb = mix( diffuseColor.rgb, uTissueDetailB.rgb, uTissueDetailB.w * tissueTd.w );
	}
	if ( uTissueBlood > 0.0 ) {
		vec4 tissueBl = tissueDetail( vTissueRestPos, normalize( vTissueRestN ), ${f(BLOOD.scale)}, ${BLOOD_LAYER} );
		tissueWet = uTissueBlood * tissueBl.z;
		diffuseColor.rgb = mix( diffuseColor.rgb, ${vec3(BLOOD_RGB)}, tissueWet );
		diffuseColor.rgb = mix( diffuseColor.rgb, ${vec3(CLOT_RGB)}, uTissueBlood * tissueBl.w );
		diffuseColor.a = mix( diffuseColor.a, 1.0, tissueWet ); // blood on a translucent veil is opaque
	}
	// T842 persistent cautery openings: where the interpolated opened field passes the threshold the layer is gone
	// (what lies beneath shows); just outside a thin browned edge, then a pale, opaque, slightly glossy coagulated rim.
	// T852 blunt (peanut) openings (vBlunt): no coagulum; a soft, moist, thinning torn fringe instead.
	float tissueCutRim = 0.0;
	float tissueTorn = 0.0;
	if ( uCutOn > 0.0 ) {
		if ( vOpened > ${f(OPEN_THRESHOLD)} ) discard;
		float cutBand = smoothstep( ${f(OPEN_THRESHOLD - RIM_BAND)}, ${f(OPEN_THRESHOLD)}, vOpened );
		tissueCutRim = cutBand * ( 1.0 - vBlunt );
		tissueTorn = cutBand * vBlunt;
		float cutBurn = smoothstep( ${f(OPEN_THRESHOLD - BURN_BAND)}, ${f(OPEN_THRESHOLD)}, vOpened ) * ( 1.0 - vBlunt );
		diffuseColor.rgb = mix( mix( diffuseColor.rgb, ${vec3(CUT.rimRgb)}, tissueCutRim ), ${vec3(CUT.burnRgb)}, cutBurn );
		diffuseColor.rgb = mix( diffuseColor.rgb, ${vec3(TORN.tornRgb)}, ${f(TORN.tornMix)} * tissueTorn );
		diffuseColor.a = mix( diffuseColor.a, 1.0, tissueCutRim ) * ( 1.0 - ${f(TORN.tornThin)} * tissueTorn );
	}
`;
// T854 baked vertex colour (build-time colour transfer, scripts/optimize-assets.mjs): retinted like the map above.
const VERTEX_COLOR = /* glsl */ `
#if defined( USE_COLOR_ALPHA )
	diffuseColor *= vColor;
#elif defined( USE_COLOR )
	vec3 tissueVc = mix( vColor.rgb, vec3( dot( vColor.rgb, ${vec3(look.lumaWeights)} ) ), uTissueMap.x );
	diffuseColor.rgb *= clamp( tissueVc / uTissueMap.y, ${f(look.detailRange[0])}, ${f(look.detailRange[1])} );
#endif
${CHAIN_FRAG}`;
const ROUGH = /* glsl */ `
#include <roughnessmap_fragment>
#ifdef TISSUE_TRIPLANAR
	// T991 ORM.G (× the look's roughness); T991c: toward the set mean by E.z (the lung set's lines are smoother: under
	// the broader wet sheen they drew the lobule web as pale glossy bands)
	roughnessFactor *= mix( uTissueTriE.w, tissueTriOrm.g, uTissueTriE.z );
	roughnessFactor *= 1.0 + uTissueTriE.x * ( 2.0 * tissueTriMottle - 1.0 ); // T991b wet / matte patches
#endif
	// T990c hilar layers: ORM.G toward its set mean (the sheet's UV islands drew a roughness step at every seam).
	roughnessFactor = mix( roughness * ${f(LAYER.ormGMean)}, roughnessFactor, uTissueLayerC.w );
	roughnessFactor = mix( roughnessFactor, ${f(BLOOD.roughness)}, tissueWet );
	roughnessFactor = mix( roughnessFactor, ${f(CUT.rimRoughness)}, tissueCutRim );
	roughnessFactor = mix( roughnessFactor, ${f(TORN.tornRoughness)}, tissueTorn );
	roughnessFactor = mix( roughnessFactor, ${f(DIS.rimRoughness)}, tissueDissectRim ); // T999 wet rolled edge
	roughnessFactor = mix( roughnessFactor, ${f(DIS.windowRoughness)}, tissueDissectWindow ); // T999b bare fat: matte
`;

function patch(shader: WebGLProgramParametersWithUniforms, u: TissueUniforms, own: MeshUniforms): void {
  Object.assign(
    shader.uniforms,
    u,
    graspUniforms,
    pushUniforms,
    sharedLook,
    waterUniforms,
    detailUniforms,
    contactShadowUniforms, // T940: fixed capsule array from load (values only change)
    chainUniforms, // T922: vein-chain data texture (values only change)
    scopeFalloffUniforms, // T900b: scope-only distance falloff (values only change)
    own,
  );
  shader.vertexShader = shader.vertexShader
    .replace('void main() {', GRASP_PARS)
    .replace('#include <project_vertex>', GRASP_VERTEX);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <lights_physical_pars_fragment>', PARS)
    .replace('#include <map_fragment>', MAP)
    .replace('#include <color_fragment>', VERTEX_COLOR)
    .replace('#include <roughnessmap_fragment>', ROUGH)
    .replace('#include <normal_fragment_begin>', NORMAL_BEGIN)
    .replace('#include <normal_fragment_maps>', NORMAL_MAPS)
    .replace('#include <clearcoat_normal_fragment_maps>', CLEARCOAT_MAPS)
    .replace('#include <emissivemap_fragment>', FOCUS)
    .replace('#include <lights_fragment_maps>', ENV)
    .replace('#include <aomap_fragment>', `${TRI_AO}${CONTACT_APPLY}`)
    .replace('#include <opaque_fragment>', WATER);
}
const cacheKey = (): string => 'tissue-v1'; // one patch for all tissues → programs differ only by three's own params

export function tissueOf(name: string): TissueClass {
  for (const [re, cls] of TISSUE_RULES) if (re.test(name)) return cls;
  return FALLBACK_TISSUE;
}

/** Tileable noise, built once: RGB = micro-normal from value-noise fBm, A = Worley F1 (cell units, clamped to 1). */
export function buildNoiseTexture(): DataTexture {
  const S = N.size;
  const height = new Float32Array(S * S);
  for (let o = 0; o < N.heightOctaves; o++) {
    const cells = N.heightCells << o;
    const amp = 0.5 ** o;
    for (let y = 0; y < S; y++) {
      const fy = (y / S) * cells;
      const iy = Math.floor(fy);
      const ty = (fy - iy) * (fy - iy) * (3 - 2 * (fy - iy));
      for (let x = 0; x < S; x++) {
        const fx = (x / S) * cells;
        const ix = Math.floor(fx);
        const tx = (fx - ix) * (fx - ix) * (3 - 2 * (fx - ix));
        const x1 = (ix + 1) % cells;
        const y1 = (iy + 1) % cells;
        const a = hash(ix, iy, N.seed + o) + (hash(x1, iy, N.seed + o) - hash(ix, iy, N.seed + o)) * tx;
        const b = hash(ix, y1, N.seed + o) + (hash(x1, y1, N.seed + o) - hash(ix, y1, N.seed + o)) * tx;
        height[y * S + x] = (height[y * S + x] ?? 0) + amp * (a + (b - a) * ty);
      }
    }
  }
  const W = N.worleyCells;
  const data = new Uint8Array(S * S * 4);
  const n = new Vector2();
  const at = (x: number, y: number): number => height[((y + S) % S) * S + ((x + S) % S)] ?? 0;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      n.set(at(x - 1, y) - at(x + 1, y), at(x, y - 1) - at(x, y + 1)).multiplyScalar(N.heightAmp);
      const inv = 1 / Math.hypot(n.x, n.y, 1);
      let f1 = 1;
      const cx = (x / S) * W;
      const cy = (y / S) * W;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const gx = Math.floor(cx) + dx;
          const gy = Math.floor(cy) + dy;
          const wx = (gx + W) % W;
          const wy = (gy + W) % W;
          const px = gx + hash(wx, wy, N.seed ^ 0x5bd1);
          const py = gy + hash(wy, wx, N.seed ^ 0x1b87);
          f1 = Math.min(f1, Math.hypot(px - cx, py - cy));
        }
      }
      const i = (y * S + x) * 4;
      data[i] = Math.round((n.x * inv * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((n.y * inv * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      data[i + 3] = Math.round(f1 * 255);
    }
  }
  const tex = new DataTexture(data, S, S);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.repeat.set(N.microTiling, N.microTiling);
  tex.needsUpdate = true;
  return tex;
}

// T950 quality tier: wet-film (clearcoat micro-normal) scale, set before applyRealism; load time only.
let wetFilmScale = 1;
export function setWetFilmScale(s: number): void {
  wetFilmScale = s;
}

function makeMaterial(
  src: MeshStandardMaterial,
  cls: TissueClass,
  u: TissueUniforms,
  own: MeshUniforms,
  noise: DataTexture,
  transparent: boolean,
  opacity: number,
  clippingPlanes: Plane[],
  vertexColors: boolean,
): MeshPhysicalMaterial {
  const t: TissueParams = TISSUES[cls];
  const baked = t.bakedMaps ?? true;
  // T989: a shipped pack set on the mesh's own UVs (own slots: map, normal, ORM → roughness + AO); fixed at load.
  // T991: tileM → the set is triplanar-projected (own samplers, TISSUE_TRIPLANAR define), not on the UV slots.
  const packSet = t.pack?.set ? getTextureSet(t.pack.set) : undefined;
  const tri = !!packSet && !!t.pack?.tileM;
  const set = tri ? undefined : packSet;
  const ns = t.pack?.normalScale ?? 1;
  const m = new MeshPhysicalMaterial({
    name: `${src.name}:${transparent ? 'transparent' : 'opaque'}`,
    color: paletteParams(cls, palette).color,
    map: set ? set.map : baked && !tri ? src.map : null,
    vertexColors: baked && vertexColors, // fixed at load (USE_COLOR is a define)
    normalMap: set ? set.normalMap : baked && !tri ? src.normalMap : null,
    // glTF tangent-space normals on derivative tangents (no tangent attribute): y flipped, as GLTFLoader does.
    normalScale: set ? new Vector2(ns, -ns) : src.normalScale,
    roughnessMap: set ? set.orm : baked && !tri ? src.roughnessMap : null, // roughness below multiplies the map's G
    aoMap: set?.orm ?? null, // ORM.R
    aoMapIntensity: t.pack?.aoIntensity ?? 1,
    roughness: t.roughness,
    metalness: 0,
    clearcoat: t.clearcoat,
    clearcoatRoughness: t.clearcoatRoughness,
    clearcoatNormalMap: noise,
    clearcoatNormalScale: new Vector2(t.microNormal * wetFilmScale, t.microNormal * wetFilmScale),
    side: src.side,
    opacity,
    transparent,
    depthWrite: !transparent,
    forceSinglePass: true, // double-sided transparents: one pass, no per-frame side flips/needsUpdate
    clippingPlanes,
  });
  // T991 load-time variant: plane count per the tier's pack (fixed at load; programs differ only by this define).
  if (tri) m.defines = { ...m.defines, TISSUE_TRIPLANAR: packTriplanarPlanes(loadedTexturePack()) };
  m.onBeforeCompile = (shader) => patch(shader, u, own);
  m.customProgramCacheKey = cacheKey;
  return m;
}

/** TissueParams.detail → the T824 per-class uniforms (scale 0 = off, no fetches). Blood: per palette. */
function detailOf(t: TissueParams): Pick<TissueUniforms, 'uTissueDetailA' | 'uTissueDetailB'> {
  const d = t.detail;
  const c = new Color(d?.maskColor ?? '#000000');
  return {
    uTissueDetailA: {
      value: new Vector4(d ? FAMILIES.indexOf(d.family) : 0, d?.scale ?? 0, d?.bump ?? 0, d?.albedo ?? 0),
    },
    uTissueDetailB: { value: new Vector4(c.r, c.g, c.b, d?.mask ?? 0) },
  };
}

/** T989 TissueParams.pack → the per-look ORM.B uniforms (mode 0 = off). */
function packOf(t: TissueParams): Pick<TissueUniforms, 'uTissuePack' | 'uTissuePackB' | 'uTissuePackC'> {
  const p = t.pack;
  const warm = new Color(p?.warm ?? '#ffffff');
  const mode = !p ? 0 : p.b === 'fatThickness' ? 1 : p.b === 'height' ? 2 : 3; // T991: 3 = lobules
  const params =
    p?.b === 'fatThickness'
      ? [p.scatterThin ?? 1, p.wrapThin ?? 1, p.warmAmount ?? 0]
      : [p?.heightAlbedo ?? 0, p?.heightMean ?? 0, 0];
  return {
    uTissuePack: { value: new Vector4(mode, ...params) },
    uTissuePackB: { value: new Vector4(warm.r, warm.g, warm.b, p?.bFallback ?? 1) },
    uTissuePackC: { value: new Vector4(p?.redSaturation ?? 1, 0, 0, 0) },
  };
}

/** T990 TissueParams.layer → the hilar layer uniforms (kind 0 = off; map strength 1 = as authored). */
function layerOf(t: TissueParams): Pick<TissueUniforms, 'uTissueLayer' | 'uTissueLayerB' | 'uTissueLayerC'> {
  const l = t.layer;
  const tint = new Color(l?.veinTint ?? '#000000');
  return {
    uTissueLayer: {
      value: new Vector4(
        !l ? 0 : l.kind === 'film' ? 1 : 2,
        l?.alphaThin ?? 1,
        l?.alphaThick ?? 1,
        l?.mapStrength ?? 1,
      ),
    },
    uTissueLayerB: { value: new Vector4(tint.r, tint.g, tint.b, l?.veinTintAmount ?? 0) },
    uTissueLayerC: {
      value: new Vector4(
        l?.veinAlpha ?? 0,
        l?.specAlpha ?? 0,
        l?.mapSaturation ?? 1,
        l?.roughMapStrength ?? 1,
      ),
    },
  };
}

/** T991 TissueParams.pack with tileM → the triplanar uniforms (samplers null when not triplanar / no pack loaded). */
function triOf(
  t: TissueParams,
): Pick<
  TissueUniforms,
  | 'uTissueTri'
  | 'uTissueTriB'
  | 'uTissueTriC'
  | 'uTissueTriD'
  | 'uTissueTriE'
  | 'uTriMap'
  | 'uTriNormal'
  | 'uTriOrm'
> {
  const p = t.pack;
  const set = p?.tileM && p.set ? getTextureSet(p.set) : undefined;
  const lc = new Color(p?.lines?.collapsed ?? '#ffffff');
  const li = new Color(p?.lines?.inflated ?? '#ffffff');
  const v = p?.variation;
  return {
    uTissueTri: {
      value: new Vector4(
        p?.tileM ? 1 / p.tileM : 0,
        p?.normalScale ?? 1,
        p?.aoIntensity ?? 1,
        v?.saturation ?? 1,
      ),
    },
    uTissueTriD: {
      value: new Vector4(v?.mottle ?? 0, v?.mottleCells ?? 1, v?.antiRepeat ?? 0, v?.lineLift ?? 0),
    },
    uTissueTriE: {
      value: new Vector4(
        v?.roughnessVariation ?? 0,
        v?.lineBreak ?? 0,
        v?.roughMap?.[0] ?? 1,
        v?.roughMap?.[1] ?? 1,
      ),
    },
    uTissueTriB: { value: new Vector4(lc.r, lc.g, lc.b, p?.lines?.collapsedAmount ?? 0) },
    uTissueTriC: { value: new Vector4(li.r, li.g, li.b, p?.lines?.inflatedAmount ?? 0) },
    uTriMap: { value: set?.map ?? null },
    uTriNormal: { value: set?.normalMap ?? null },
    uTriOrm: { value: set?.orm ?? null },
  };
}

/** T991: a lobe's inflation (1 − its collapse_<lobe> influence) into its uInflate before each draw: a uniform write
 *  from a closure built at load (no allocation per frame). */
function bindInflation(mesh: Mesh, own: MeshUniforms): void {
  const lobe = STRUCTURES[mesh.name]?.lobe;
  const slot = lobe ? mesh.morphTargetDictionary?.[`collapse_${lobe}`] : undefined;
  if (slot === undefined) return;
  mesh.onBeforeRender = () => {
    const c = mesh.morphTargetInfluences?.[slot] ?? 0;
    own.uInflate.value = 1 - (c < 0 ? 0 : c > 1 ? 1 : c);
  };
}

/** T1017: the mesh's V range (strip UVs) + fade width (0 = off: no UVs or no fade). */
function stripRange(mesh: Mesh, width: number): Vector4 {
  const uv = mesh.geometry.getAttribute('uv');
  if (!width || !uv) return new Vector4();
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = 0; i < uv.count; i++) {
    const v = uv.getY(i);
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return new Vector4(lo, hi, width, 0);
}

/** TissueParams.normalFix → smoothstep edges (true = look.normalFix; off = 0, 0). T831: off for meshes whose morphs
 *  carry normals (the rest-normal problem it fixes does not exist there; it would only facet a correct normal). */
function normalFixEdges(n: TissueParams['normalFix'], mesh: Mesh): Vector2 {
  if (!n || mesh.geometry.morphAttributes.normal) return new Vector2();
  return new Vector2(...(n === true ? look.normalFix : n));
}

function apply(mesh: Mesh, v: Variants): void {
  const a = (xray ? Math.min(v.opacity, v.xray) : v.opacity) * v.fade;
  if (a >= 1) {
    mesh.material = v.opaque;
    return;
  }
  v.transparent.opacity = v.baseOpacity * a;
  mesh.material = v.transparent;
}

/** T826 colour palette: writes material.color + the retint/rim uniforms of the compiled variants (no recompile). */
export function setPalette(p: Palette): void {
  palette = p;
  for (const [cls, { u, mats }] of byClass) {
    const c = paletteParams(cls, p);
    for (const m of mats) m.color.set(c.color);
    u.uTissueMap.value.x = c.retint;
    u.uTissueRim.value.set(c.rim).multiplyScalar(TISSUES[cls].rimStrength);
    u.uTissueScatter.value.set(TISSUES[cls].scatter).multiplyScalar(c.scatterStrength);
    u.uTissueBlood.value = c.blood;
  }
}
export const getPalette = (): Palette => palette;

export function setXray(on: boolean): void {
  xray = on;
  for (const [mesh, v] of variants) apply(mesh, v);
}

export function setOpacity(mesh: Mesh, a: number): void {
  const v = variants.get(mesh);
  if (!v) return;
  v.opacity = a;
  apply(mesh, v);
}

/** Guided fade factor; multiplies the layer opacity, so a fade ending at 1 restores the layer-panel look. */
export function setFade(mesh: Mesh, f: number): void {
  const v = variants.get(mesh);
  if (!v || v.fade === f) return;
  v.fade = f;
  apply(mesh, v);
}

/** T807 step-focus highlight weight (0 = off … 1 = full rim); a uniform write, never a program change. */
export function setFocusHighlight(mesh: Mesh, k: number): void {
  const v = variants.get(mesh);
  if (v) v.own.uFocus.value = k;
}

/** T922: the mesh renders from vein-chain data row `row` − 1 (0 = off, today's morph-only mesh); a uniform write. */
export function setChainRow(mesh: Mesh, row: number): void {
  const v = variants.get(mesh);
  if (v) v.own.uChainRow.value = row;
}

/** T999 layers bound to a dissection mask (their own uniforms), for the tension debug scale. */
const dissectBound: MeshUniforms[] = [];
let dissectTensionK = 1;
let dissectClearK = 0;
function writeDissect(): void {
  for (const o of dissectBound) {
    o.uDissect.value.y =
      o.uDissectPull.value.w >= 0 ? look.dissect.pullMaxM * dissectTensionK * (1 - dissectClearK) : 0;
    o.uDissectAxis.value.w = dissectClearK;
  }
}
/** T999 debug / frames: scale the sheet tension (1 = config, 0 = off). A uniform write. */
export function setDissectionTension(k: number): void {
  dissectTensionK = k;
  writeDissect();
}
/** T1002c: the hilar sheet + fat cleared everywhere by `k` (0 = masks only … 1 = gone: the remaining fascia cleared;
 *  the eroded mask edge dissolves, the tension fades with it). Uniform writes only, skipped when unchanged. */
export function setDissectionClear(k: number): void {
  if (k === dissectClearK) return;
  dissectClearK = k;
  writeDissect();
}
const _p0 = new Vector3();
const _e1 = new Vector3();
const _e2 = new Vector3();
/**
 * T999 load time: bind a T998 dissection mask (this layer's R8 target) to a hilar layer's variants. Uniform values
 * only (the sampler + uniforms are in every tissue program from the first compile: no new program). The line of pull
 * is the mean direction of the layer's retract_hilum morph (world); the layer gets the tension offset and a per-vertex
 * mask-UV step per metre along that line, plus the erosion blur radius in mask UV (surface gradients of u, v in the
 * rest pose). False when the mesh has no hilar-layer look.
 */
export function bindDissectionMask(
  mesh: Mesh,
  mask: Texture,
  uvTransform: Vector4,
  upper: Texture | null = null,
): boolean {
  const v = variants.get(mesh);
  if (!v?.layer) return false;
  const o = v.own;
  o.uDissectMask.value = mask;
  o.uDissectUpper.value = upper;
  o.uDissectUv.value.copy(uvTransform);
  const g = mesh.geometry;
  const slot = mesh.morphTargetDictionary?.[PULL_MORPH];
  const delta = slot === undefined ? undefined : g.morphAttributes.position?.[slot];
  const pos = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  const axis = _p0.set(0, 0, 0);
  if (delta)
    for (let i = 0; i < delta.count; i++)
      axis.add(
        _e1
          .fromBufferAttribute(delta, i)
          .sub(g.morphTargetsRelative ? _e2.set(0, 0, 0) : _e2.fromBufferAttribute(pos, i)),
      );
  const pull = slot !== undefined && axis.lengthSq() > 0;
  o.uDissectAxis.value.set(...axis.normalize().toArray(), 0);
  mesh.updateWorldMatrix(true, false);
  axis.transformDirection(mesh.matrixWorld);
  o.uDissectPull.value.set(axis.x, axis.y, axis.z, pull ? (slot as number) : -1);
  const grad = uv ? uvGradients(mesh, axis) : null;
  const blur = (grad?.perMetre ?? 0) * look.dissect.blurM * uvTransform.z;
  // the fat is carried by the sheet: both layers' edges draw apart (the near-clear film alone would not show it)
  const tension = pull && grad ? look.dissect.pullMaxM : 0;
  o.uDissect.value.set(1, tension, look.dissect.pullReachM, blur);
  if (tension > 0 && grad) g.setAttribute(PULL_UV_ATTR, grad.pullUv);
  if (!dissectBound.includes(o)) dissectBound.push(o);
  return true;
}

/** Rest-pose surface gradients of u, v (triangle-wise, area-weighted): per vertex (dot(∇u, P), dot(∇v, P)) = uv
 *  change per metre along world direction P, and the mesh's mean uv per metre (rms of |∇u|, |∇v|). Load time only. */
function uvGradients(mesh: Mesh, pull: Vector3): { pullUv: BufferAttribute; perMetre: number } {
  const g = mesh.geometry;
  const pos = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  const n = pos.count;
  const world = new Float32Array(n * 3);
  for (let i = 0; i < n; i++)
    _p0
      .fromBufferAttribute(pos, i)
      .applyMatrix4(mesh.matrixWorld)
      .toArray(world, i * 3);
  const acc = new Float32Array(n * 3); // du, dv, weight
  const idx = g.getIndex();
  const tris = idx ? idx.count / 3 : n / 3;
  const at = (k: number): number => (idx ? idx.getX(k) : k);
  let rms = 0;
  let area = 0;
  for (let t = 0; t < tris; t++) {
    const a = at(t * 3);
    const b = at(t * 3 + 1);
    const c = at(t * 3 + 2);
    _e1.fromArray(world, b * 3).sub(_p0.fromArray(world, a * 3));
    _e2.fromArray(world, c * 3).sub(_p0);
    const g11 = _e1.dot(_e1);
    const g12 = _e1.dot(_e2);
    const g22 = _e2.dot(_e2);
    const det = g11 * g22 - g12 * g12;
    if (!(det > 0)) continue;
    // gradient of f on the triangle = α e1 + β e2 with [α β] = G⁻¹ [df1 df2]; dot with P via e·P
    const p1 = _e1.dot(pull);
    const p2 = _e2.dot(pull);
    const w = Math.sqrt(det); // 2 × area
    let g2 = 0;
    for (let k = 0; k < 2; k++) {
      const f0 = k ? uv.getY(a) : uv.getX(a);
      const d1 = (k ? uv.getY(b) : uv.getX(b)) - f0;
      const d2 = (k ? uv.getY(c) : uv.getX(c)) - f0;
      const al = (g22 * d1 - g12 * d2) / det;
      const be = (g11 * d2 - g12 * d1) / det;
      g2 += al * al * g11 + 2 * al * be * g12 + be * be * g22;
      const s = (al * p1 + be * p2) * w;
      for (const i of [a, b, c]) acc[i * 3 + k] = (acc[i * 3 + k] as number) + s;
    }
    for (const i of [a, b, c]) acc[i * 3 + 2] = (acc[i * 3 + 2] as number) + w;
    rms += Math.sqrt(g2 / 2) * w;
    area += w;
  }
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const w = acc[i * 3 + 2] as number;
    out[i * 2] = w > 0 ? (acc[i * 3] as number) / w : 0;
    out[i * 2 + 1] = w > 0 ? (acc[i * 3 + 1] as number) / w : 0;
  }
  return { pullUv: new BufferAttribute(out, 2), perMetre: area > 0 ? rms / area : 0 };
}

/**
 * Replace every mesh material under root with its tissue variants. Load-time only.
 * Returns proxies (shared geometry + transparent variant) for the loader's compile stage, so X-ray never compiles.
 */
export function applyMaterials(
  root: Object3D,
  lookOf?: (name: string) => TissueClass | undefined, // T1100 slice-1 meshes: their look by name (flag-on only)
): Group {
  const proxies = new Group();
  const noise = buildNoiseTexture();
  detailUniforms.uTissueDetail.value ??= buildTissueDetailTexture();
  const replaced = new Set<Material>();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const src = mesh.material as MeshStandardMaterial;
    const cls = lookOf?.(mesh.name) ?? MESH_LOOK[mesh.name] ?? tissueOf(mesh.name); // T989: drawn look (pack surfaces), else the class
    const t: TissueParams = TISSUES[cls];
    let entry = byClass.get(cls);
    if (!entry) {
      const c = paletteParams(cls, palette);
      const u: TissueUniforms = {
        uTissueMap: { value: new Vector4(c.retint, t.mapLuma, t.speckle, t.lobular) },
        uTissueWrap: { value: t.wrap },
        uTissueScatter: { value: new Color(t.scatter).multiplyScalar(c.scatterStrength) },
        uTissueRim: { value: new Color(c.rim).multiplyScalar(t.rimStrength) },
        uTissueExtra: { value: new Vector2(t.env ?? 1, t.veil ?? 0) },
        ...detailOf(t),
        uTissueBlood: { value: c.blood }, // T824 blood-staining strength, per palette (T846b)
        ...packOf(t),
        ...layerOf(t),
        ...triOf(t),
      };
      entry = { u, mats: [] };
      byClass.set(cls, entry);
    }
    const u = entry.u;
    const baseOpacity = src.transparent ? (t.opacity ?? src.opacity) : 1;
    const division = Array.from({ length: config.clipping.divisionPlanes }, parked);
    const planes = [cutaway, ...division];
    // A config opacity of 1 makes a glTF BLEND mesh truly opaque; T990 hilar layers always blend (per-vertex alpha).
    const blend = (src.transparent && baseOpacity < 1) || !!t.layer;
    if (t.layer) {
      addLayerAttributes(mesh);
      mesh.renderOrder = t.layer.renderOrder;
    }
    const dissectable = DISSECTABLE.test(mesh.name);
    if (dissectable) {
      addOpenedAttribute(mesh);
      openedLayers.push(mesh);
    }
    const own: MeshUniforms = {
      uFocus: { value: 0 },
      uCutOn: { value: dissectable ? 1 : 0 },
      uRestScale: { value: new Vector3().setFromMatrixScale(mesh.matrixWorld) },
      uPulse: { value: (PULSE[mesh.name] ?? 0) * look.pulse.amplitudeM },
      uNormalFix: { value: normalFixEdges(t.normalFix, mesh) },
      uWaterOn: { value: waterConfig.dryMeshes.test(mesh.name) ? 0 : 1 },
      uPushOn: { value: PUSHED.includes(cls) ? 1 : 0 },
      uChainRow: { value: 0 },
      uInflate: { value: 1 },
      uStripV: { value: stripRange(mesh, t.pack?.stripFadeV ?? 0) },
      uDissect: { value: new Vector4() },
      uDissectPull: { value: new Vector4(0, 0, 0, -1) },
      uDissectAxis: { value: new Vector4() },
      uDissectUv: { value: new Vector4(0, 0, 1, 1) },
      uDissectMask: { value: null },
      uDissectUpper: { value: null },
    };
    if (t.pack?.b === 'lobules') bindInflation(mesh, own);
    if (HIDDEN_AT_LOAD.includes(mesh.name)) mesh.visible = false; // T831 manifest `hidden` (warm-up still compiles it)
    const vc = mesh.geometry.hasAttribute('color');
    const opaque = makeMaterial(src, cls, u, own, noise, blend, baseOpacity, planes, vc);
    if (blend) opaque.depthWrite = t.layer?.depthWrite ?? src.depthWrite;
    const transparent = makeMaterial(src, cls, u, own, noise, true, baseOpacity, planes, vc);
    const bias = look.depthBias[mesh.name] ?? look.depthBias[mesh.parent?.name ?? ''];
    if (bias)
      for (const m of [opaque, transparent]) {
        m.polygonOffset = true;
        [m.polygonOffsetFactor, m.polygonOffsetUnits] = bias;
      }
    entry.mats.push(opaque, transparent);
    const xr = look.xrayByClass[cls] ?? look.xrayOpacity;
    variants.set(mesh, {
      opaque,
      transparent,
      baseOpacity,
      xray: xr,
      opacity: 1,
      fade: 1,
      division,
      own,
      layer: t.layer?.kind ?? null,
    });
    mesh.material = opaque;
    replaced.add(src);
    proxies.add(new Mesh(mesh.geometry, transparent));
  });
  for (const m of replaced) m.dispose(); // textures stay: they are reused by the variants
  return proxies;
}

/**
 * Look entry (load time, before the loader's upload/compile stages): lights + env on the rendered camera, tissue
 * variants with clipping planes. Returns the transparent-variant proxies to register for warm-up compilation.
 */
export function applyRealism(scene: Scene, renderer: WebGLRenderer, camera: Camera, root: Object3D): Group {
  renderer.localClippingEnabled = true;
  setupLights(scene, camera, renderer);
  const proxies = applyMaterials(root);
  const n = new Vector3();
  window.__look = {
    setXray,
    setOpacity: (name, a) => {
      const mesh = scene.getObjectByName(name) as Mesh | undefined;
      if (mesh) setOpacity(mesh, a);
    },
    setCutaway: (normal, constant) => setCutawayPlane(n.set(...normal).normalize(), constant),
    parkCutaway,
    setPalette,
    setHeartbeat,
    setContactShadow: setContactShadowEnabled,
    contactCapsules: () => contactShadowUniforms.uCapCount.value,
    setDissectionTension,
  };
  return proxies;
}
