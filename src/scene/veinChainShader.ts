// T922 (HILUM_SLICE_A §A4): the vein-chain part of the shared tissue shader patch (materials.ts patch()). Every tissue
// program carries it from load (one program set, 0 new programs): it runs only where the per-mesh uChainRow > 0 (the
// manifest centreline veins, set by veinChain.ts). Data: one RGBA32F texture, CHAIN_TEX_W texels wide (K used), 4 rows
// per vein (K = the vein's native shipped point count, T993, read from its row 8: no define, so no program depends on it):
//   row 0 chain particle position (world) + rendered radius factor
//   row 1 soft target (the morph-only centreline the vertex sits on today) + fill (1 round … 0 flat)
//   row 2 rotation (quaternion) carrying the target tangent onto the chain tangent
//   row 3 chain tangent + strain colour weight (0..1)
//   rows 4–7 the same for the lobe side after a split (T923); row 8 texel 0: cut arc (2 = whole), K (.y, T993),
//   T995b seam bands (.z heart side, .w lobe side, arc: vertices this close to the cut pinch onto the stapled end's
//   seam line; 0 while whole); row 8 texel 1: sealed (flattened) span each side of the cut, pinch ramp (arc)
// The vertex keeps today's position (morphs + pulse + grasp + push) and moves by the chain's deviation from its target:
// radial offset r = p − target(s), rotated by q(s), its cross-section scaled (radius factor, fill flattening along the
// flatten axis), re-centred on the chain. Chain == targets and factors 1 → the identity, exactly.
import { Color, DataTexture, FloatType, NearestFilter, RGBAFormat, Vector2, Vector3, Vector4 } from 'three';
import { centrelineVeins } from './veinCentreline';
import { veinChainConfig as C } from './veinChain.config';
import { physicsConfig } from '../sim/physics/physics.config';
import { onTunableChange } from '../core/tuning';
import { STRAND_VERTEX_PARS, strandVertexOpen, strandVertexPush } from './strandFollow';

/** Per-vertex arc position 0..1 along its vein's centreline (0 = heart end), added to the vein geometry at load. */
export const CHAIN_S_ATTR = 'aChainS';
/** Data texture width = the most points one vein may have (veinChain.config texWidth; fixed); each vein's K is in its row 8. */
export const CHAIN_TEX_W = C.texWidth;
export const CHAIN_VEINS = centrelineVeins().length;

const texData = new Float32Array(CHAIN_TEX_W * Math.max(1, CHAIN_VEINS) * C.rowsPerVein * 4);
/** Built once at module load (bound to every tissue program from the compile stage); veinChain.ts writes its data. */
export const chainTexture = new DataTexture(
  texData,
  CHAIN_TEX_W,
  Math.max(1, CHAIN_VEINS) * C.rowsPerVein,
  RGBAFormat,
  FloatType,
);
chainTexture.magFilter = chainTexture.minFilter = NearestFilter;
chainTexture.generateMipmaps = false;
chainTexture.needsUpdate = true;

const strainColor = new Color(C.strain.color);
/** Shared by every tissue program; mutate `.value`s only. */
export const chainUniforms = {
  uChainTex: { value: chainTexture },
  /** x: K of the first vein (diagnostics; the shader reads each vein's K from its row 8, T993), y: strain colour amount, z: flatten widening at fill 0, w: tension-fill floor (widening starts below). */
  uChainParams: {
    value: new Vector4(CHAIN_TEX_W, C.strain.amount, C.flattenWiden, physicsConfig.output.fillMinTension),
  },
  /** World axis the cross-section flattens along (T923: the jaw closing normal). */
  uChainFlatAxis: { value: new Vector3(...C.flattenAxis).normalize() },
  uChainStrainColor: { value: new Vector3(strainColor.r, strainColor.g, strainColor.b) },
  /** T923 stapled ends: x = fill of the sealed span, y = T995 fill of the seam line (veinChain.config seal; the spans
   *  are per vein, row 8). */
  uChainSeal: { value: new Vector2(C.seal.fill, C.seal.seamFill) },
};
// T924 ?tune: re-push the config-backed uniform values after a tuned change (uniform values only, 0 new programs).
onTunableChange(() => {
  const p = chainUniforms.uChainParams.value;
  p.set(p.x, C.strain.amount, C.flattenWiden, physicsConfig.output.fillMinTension);
  chainUniforms.uChainSeal.value.set(C.seal.fill, C.seal.seamFill);
});

/** Vertex declarations (before main). uChainRow is per mesh (materials.ts MeshUniforms). */
export const CHAIN_VERTEX_PARS = /* glsl */ `
uniform sampler2D uChainTex;
uniform vec4 uChainParams;
uniform vec3 uChainFlatAxis;
uniform float uChainRow;
uniform vec2 uChainSeal;
attribute float ${CHAIN_S_ATTR};
varying float vChainStrain;
varying float vChainSide;
${STRAND_VERTEX_PARS}vec4 chainAt( int row, int k, float a ) {
	return mix( texelFetch( uChainTex, ivec2( k, row ), 0 ), texelFetch( uChainTex, ivec2( k + 1, row ), 0 ), a );
}
`;

/** Vertex body: after every other offset of `transformed`, before vTissueWorld / project_vertex. */
export const CHAIN_VERTEX = /* glsl */ `
	vChainStrain = 0.0;
	vChainSide = 0.0;
${strandVertexOpen(CHAIN_S_ATTR)}		float chainS = clamp( chainSv, 0.0, 1.0 ); // T1013: strands (uChainRow < 0) read row / arc / weight per vertex
		int chainR = ( int( chainRowF + 0.5 ) - 1 ) * ${C.rowsPerVein};
		// T923: after a split the lobe side reads the second row set (the cut arc sits in texel 0 of row 8); T993: .y = K.
		vec4 chainCK = texelFetch( uChainTex, ivec2( 0, chainR + 8 ), 0 );
		float chainCut = chainCK.x;
		float chainKv = max( chainCK.y, 2.0 );
		float chainF = chainS * ( chainKv - 1.0 );
		int chainK = int( min( floor( chainF ), chainKv - 2.0 ) );
		float chainA = chainF - float( chainK );
		bool chainLobe = chainS >= chainCut;
		if ( chainLobe ) chainR += 4;
		// T995: triangles spanning the cut (one corner on each side) join the two stumps: dropped in the fragment stage.
		vChainSide = chainLobe ? 1.0 : 0.0;
		vec4 chainP = chainAt( chainR, chainK, chainA );
		vec4 chainT = chainAt( chainR + 1, chainK, chainA );
		vec4 chainQ = normalize( chainAt( chainR + 2, chainK, chainA ) );
		vec4 chainD = chainAt( chainR + 3, chainK, chainA );
		// T923: next to the cut both stapled ends are sealed flat (fill → seal.x), easing out over the seal span.
		// T995b: row 8 texel 0 .z / .w = this side's seam band (heart / lobe; 0 while whole), texel 1 = sealed span, pinch
		// ramp (arc). Over the ramp the two walls close down to the seam fill (seal.y; T995c: the ramp only ever lowers the
		// fill toward the seam, it never flattens the rest of the stump); inside the band every vertex
		// pinches onto the piece's cut end (the texel past the cut on the heart side, the one before it on the lobe
		// side): the ring closes into one straight seam across the vessel.
		vec2 chainCS = texelFetch( uChainTex, ivec2( 1, chainR - ( chainLobe ? 4 : 0 ) + 8 ), 0 ).xy;
		float chainDc = abs( chainS - chainCut );
		float chainBand = chainLobe ? chainCK.w : chainCK.z;
		chainT.w = min( chainT.w, mix( uChainSeal.x, 1.0, smoothstep( 0.5 * chainCS.x, chainCS.x, chainDc ) ) );
		if ( chainBand > 0.0 ) chainT.w = min( chainT.w, mix( uChainSeal.y, 1.0, smoothstep( chainBand, chainBand + chainCS.y, chainDc ) ) );
		bool chainSeam = chainDc < chainBand;
		if ( chainSeam ) {
			chainT.w = uChainSeal.y;
			int chainKc = int( min( floor( clamp( chainCut, 0.0, 1.0 ) * ( chainKv - 1.0 ) ), chainKv - 2.0 ) ) + ( chainLobe ? 0 : 1 );
			chainP.xyz = texelFetch( uChainTex, ivec2( chainKc, chainR ), 0 ).xyz;
		}
		vec3 chainTan = normalize( chainD.xyz );
		vChainStrain = chainD.w * chainWt;
		// Cross-section scales: along the flatten axis (fill) and across it (keeps the perimeter once jaws flatten it below
		// the tension floor), both × radius factor.
		vec3 chainFa = uChainFlatAxis - dot( uChainFlatAxis, chainTan ) * chainTan;
		float chainFl = length( chainFa );
		chainFa = chainFl > 1e-4 ? chainFa / chainFl : vec3( 0.0 );
		float chainSf = chainP.w * ( chainFl > 1e-4 ? chainT.w : 1.0 );
		float chainWk = clamp( ( uChainParams.w - chainT.w ) / max( uChainParams.w, 1e-4 ), 0.0, 1.0 ); // jaw-flat only
		float chainSp = chainP.w * ( chainFl > 1e-4 ? 1.0 + uChainParams.z * ( 1.0 - chainT.w ) * chainWk : 1.0 );
		vec3 chainW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
		vec3 chainOff = chainW - chainT.xyz;
		chainOff += 2.0 * cross( chainQ.xyz, cross( chainQ.xyz, chainOff ) + chainQ.w * chainOff );
		float chainAx = chainSeam ? 0.0 : dot( chainOff, chainTan );
		vec3 chainRad = chainOff - chainAx * chainTan;
${strandVertexPush('chainRad', 'chainAx')}		float chainRf = dot( chainRad, chainFa );
		chainRad = ( chainRad - chainRf * chainFa ) * chainSp + chainRf * chainSf * chainFa;
		chainW = chainP.xyz + chainAx * chainTan + chainRad;
		transformed = mix( transformed, inverse( mat3( modelMatrix ) ) * ( chainW - modelMatrix[3].xyz ), chainWt );
#ifndef FLAT_SHADED
		// Normal: same rotation, inverse cross-section scale (world space via the orthonormal view rotation).
		vec3 chainN = transpose( mat3( viewMatrix ) ) * vNormal;
		chainN += 2.0 * cross( chainQ.xyz, cross( chainQ.xyz, chainN ) + chainQ.w * chainN );
		float chainNa = dot( chainN, chainTan );
		vec3 chainNr = chainN - chainNa * chainTan;
		float chainNf = dot( chainNr, chainFa );
		chainNr = ( chainNr - chainNf * chainFa ) / chainSp + chainNf / max( chainSf, 1e-3 ) * chainFa;
		vNormal = normalize( mix( vNormal, mat3( viewMatrix ) * normalize( chainNa * chainTan + chainNr ), chainWt ) );
#endif
	}
`;

/** Fragment declarations. */
export const CHAIN_FRAG_PARS = /* glsl */ `
uniform vec4 uChainParams;
uniform vec3 uChainStrainColor;
varying float vChainStrain;
varying float vChainSide;
`;
/** Fragment body (after the base colour): strain lightens the vein wall. T995: a triangle across a divided vein's cut
 *  (vChainSide strictly between its 0 / 1 corners) is not drawn: the two stapled ends stand apart. (Every tissue program
 *  already discards for its clipping planes, so this adds no early-z cost.) */
export const CHAIN_FRAG = /* glsl */ `
	if ( vChainSide > ${C.seal.sideEps.toFixed(4)} && vChainSide < ${(1 - C.seal.sideEps).toFixed(4)} ) discard;
	if ( vChainStrain > 0.0 ) diffuseColor.rgb = mix( diffuseColor.rgb, uChainStrainColor, uChainParams.y * vChainStrain );
`;
