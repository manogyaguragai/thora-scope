// T940 (HILUM_SLICE_A §A7) instrument contact shadow. Every tissue program declares a FIXED array of capsules from
// load (contactShadowConfig.capacity); per frame the writer packs the visible instruments' shaft + tip capsules into
// it (unused slots radius 0, uCapCount = used). The tissue fragment darkens ambient/env by an analytic capsule
// occlusion and the direct light by a capsule soft shadow from the scope light. Shadow maps stay off (CONTEXT §6.10).
// Uniform writes only: no program change, no per-frame allocation.
import { Vector3, Vector4 } from 'three';
import type { Object3D } from 'three';
import { contactShadowConfig as C } from './contactShadow.config';
import type { CapsuleShape } from './contactShadow.config';

const CAP = C.capacity;

/** Shared by every tissue material (merged in materials.ts patch()); mutate `.value`s only. */
export const contactShadowUniforms = {
  /** xyz = capsule end A (world, tip side), w = radius (0 = unused slot). */
  uCapA: { value: Array.from({ length: CAP }, () => new Vector4()) },
  /** xyz = capsule end B (world). */
  uCapB: { value: Array.from({ length: CAP }, () => new Vector3()) },
  uCapCount: { value: 0 },
  /** ao strength, ao falloff (m), shadow strength, shadow softness. */
  uCapLook: { value: new Vector4() },
  /** shadow range (m), ao share on direct diffuse. */
  uCapLook2: { value: new Vector4(C.shadow.rangeM, C.ao.direct, 0, 0) },
  /** Shadow light position (world): the scope light beside the lens. */
  uCapLight: { value: new Vector3() },
};

let enabled = false;
/** T940/T950: tier switch. Strength uniforms only (0 = off), never a recompile. */
export function setContactShadowEnabled(on: boolean): void {
  enabled = on;
  contactShadowUniforms.uCapLook.value.set(
    on ? C.ao.strength : 0,
    C.ao.falloffM,
    on ? C.shadow.strength : 0,
    C.shadow.softness,
  );
  if (!on) contactShadowUniforms.uCapCount.value = 0;
}
setContactShadowEnabled(C.enabled);
export const contactShadowEnabled = (): boolean => enabled;

/** Fragment declarations (after the lights pars). Loop bound is the load-time capacity. */
export const CONTACT_PARS = /* glsl */ `
uniform vec4 uCapA[ ${CAP} ];
uniform vec3 uCapB[ ${CAP} ];
uniform float uCapCount;
uniform vec4 uCapLook;
uniform vec4 uCapLook2;
uniform vec3 uCapLight;
// x = ambient occlusion factor, y = direct-light shadow factor (1 = unoccluded). p, n world space.
vec2 tissueContact( vec3 p, vec3 n ) {
	float ao = 1.0;
	float sh = 1.0;
	vec3 toL = uCapLight - p;
	float lLen = max( length( toL ), 1e-4 );
	vec3 rd = toL / lLen;
	for ( int i = 0; i < ${CAP}; i++ ) {
		if ( float( i ) >= uCapCount ) break;
		float r = uCapA[ i ].w;
		if ( r <= 0.0 ) continue;
		vec3 a = uCapA[ i ].xyz;
		vec3 ba = uCapB[ i ] - a;
		vec3 pa = p - a;
		float baba = max( dot( ba, ba ), 1e-10 );
		vec3 d = a + ba * clamp( dot( pa, ba ) / baba, 0.0, 1.0 ) - p;
		float l = max( length( d ), 1e-5 );
		if ( l - r > uCapLook2.x ) continue;
		// Capsule (cylinder) occlusion: projected size r / l, cosine-weighted, faded out by uCapLook.y off the surface.
		float occ = saturate( dot( n, d / l ) * 0.5 + 0.5 ) * min( r / l, 1.0 ) * ( 1.0 - smoothstep( 0.0, uCapLook.y, l - r ) );
		ao *= 1.0 - uCapLook.x * occ;
		// Capsule soft shadow toward the light: closest approach of the light ray to the axis, penumbra ∝ distance.
		float dba = dot( rd, ba );
		float oaba = dot( pa, ba );
		float oad = dot( pa, rd );
		vec2 th = vec2( - oad * baba + dba * oaba, oaba - oad * dba ) / max( baba - dba * dba, 1e-10 );
		th.x = clamp( th.x, 1e-4, lLen );
		th.y = clamp( th.y, 0.0, 1.0 );
		float s = saturate( ( length( a + ba * th.y - p - rd * th.x ) - r ) / ( uCapLook.w * th.x ) + 0.5 );
		sh = min( sh, s * s * ( 3.0 - 2.0 * s ) );
	}
	return vec2( saturate( ao ), mix( 1.0, sh, uCapLook.z ) );
}
`;

/** Replaces `#include <aomap_fragment>` (after all lights accumulated, before the outgoing sum). */
export const CONTACT_APPLY = /* glsl */ `
#include <aomap_fragment>
	if ( uCapCount > 0.5 ) {
		vec2 tissueCt = tissueContact( vTissueWorld, normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz ) );
		reflectedLight.indirectDiffuse *= tissueCt.x;
		reflectedLight.indirectSpecular *= tissueCt.x;
		reflectedLight.directDiffuse *= mix( 1.0, tissueCt.x, uCapLook2.y ) * tissueCt.y;
		reflectedLight.directSpecular *= tissueCt.y;
	}
`;

/** One instrument the writer may pack: its root (position = tip, +Z toward the tip) + tool id (radii). */
export interface ContactSource {
  readonly obj: Object3D;
  readonly tool: string;
}

const shapes = new Map<string, CapsuleShape>();
function shapeOf(tool: string): CapsuleShape {
  let s = shapes.get(tool);
  if (!s) shapes.set(tool, (s = { ...C.shape, ...C.byTool[tool] })); // at most one per tool id
  return s;
}

function shown(o: Object3D): boolean {
  for (let p: Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

const tTip = new Vector3();
const tAxis = new Vector3();
const tOff = new Vector3(...C.shadow.lightOffset);

/** Writes one capsule into slot i: A = tip − axis·from, B = tip − axis·to (axis = tool +Z, toward the tip). */
function writeSlot(i: number, from: number, to: number, r: number): void {
  const U = contactShadowUniforms;
  (U.uCapA.value[i] as Vector4).set(
    tTip.x - tAxis.x * from,
    tTip.y - tAxis.y * from,
    tTip.z - tAxis.z * from,
    r,
  );
  (U.uCapB.value[i] as Vector3).copy(tTip).addScaledVector(tAxis, -to);
}

/**
 * Packs the visible sources (in order: active tool first) into the capsule slots: shaft + tip per tool, until the
 * capacity is full; later slots get radius 0. Sets the shadow light from `light` (the scope camera) + the config
 * offset. Allocation-free. Returns the used slot count.
 */
export function writeContactCapsules(sources: readonly ContactSource[], light: Object3D | null): number {
  const U = contactShadowUniforms;
  let n = 0;
  if (enabled) {
    for (let k = 0; k < sources.length && n + 2 <= CAP; k++) {
      const src = sources[k] as ContactSource;
      if (!shown(src.obj)) continue;
      src.obj.updateWorldMatrix(true, false);
      const e = src.obj.matrixWorld.elements;
      tTip.set(e[12] as number, e[13] as number, e[14] as number);
      tAxis.set(e[8] as number, e[9] as number, e[10] as number).normalize();
      const s = shapeOf(src.tool);
      writeSlot(n++, s.tipR, s.tipLen, s.tipR);
      writeSlot(n++, s.tipLen, s.shaftLen, s.shaftR);
    }
    if (light) {
      light.updateWorldMatrix(true, false);
      U.uCapLight.value.copy(tOff).applyMatrix4(light.matrixWorld);
    }
  }
  for (let i = n; i < CAP; i++) (U.uCapA.value[i] as Vector4).w = 0;
  U.uCapCount.value = n;
  return n;
}
