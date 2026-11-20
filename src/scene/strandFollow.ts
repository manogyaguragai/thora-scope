// T1013: the hilar strands (dissect layer 3, shape-key driven) wrap the middle-lobe veins. Once the vein chain moves a
// vein (grasp / stapler) the strands stayed put and their shards poked through the moved tube. Load time: every strand
// vertex near a chain vein gets (chain row + 1, arc s, follow weight); the shared chain vertex patch (veinChainShader.ts)
// then moves it with that vein exactly like the vein's own vertices, blended by the weight. The strand mesh switches
// to this per-vertex mode with uChainRow = −1 (a uniform; every tissue program carries the code from load: 0 new).
import { Float32BufferAttribute } from 'three';
import type { BufferGeometry, Mesh, Object3D } from 'three';
import { nodesWithRole } from '../content/anatomy';
import type { NodeRole } from '../content/anatomy';
import type { VeinCentreline } from './veinCentreline';
import { strandFollowConfig as F } from './strandFollow.config';

/** Per vertex: x = chain row + 1 (0 = none), y = arc 0..1 on that vein, z = follow weight 0..1, w = the vein's rest
 *  radius there (m). */
export const STRAND_FOLLOW_ATTR = 'aChainFollow';
/** uChainRow value of a mesh that reads its chain row per vertex. */
export const STRAND_ROW = -1;

/** Vertex declarations (appended to the chain pars). */
export const STRAND_VERTEX_PARS = /* glsl */ `
attribute vec4 ${STRAND_FOLLOW_ATTR};
`;
/** Picks row / arc / weight: the mesh's own (veins) or per vertex (strands, uChainRow < 0). Opens the chain block. */
export const strandVertexOpen = (sAttr: string): string => /* glsl */ `
	float chainRowF = uChainRow;
	float chainSv = ${sAttr};
	float chainWt = 1.0;
	float chainRr = 0.0;
	if ( uChainRow < -0.5 ) {
		chainRowF = ${STRAND_FOLLOW_ATTR}.x;
		chainSv = ${STRAND_FOLLOW_ATTR}.y;
		chainWt = ${STRAND_FOLLOW_ATTR}.z;
		chainRr = ${STRAND_FOLLOW_ATTR}.w * ${F.clearance.toFixed(4)};
	}
	if ( chainRowF > 0.5 && chainWt > 0.0 ) {
`;

/** After the radial offset (morph-target frame, before the cross-section scales): a strand vertex the shape keys left
 *  inside its vein's tube is pushed out to the clearance radius, so the scaled tube never shows it through the wall. */
export const strandVertexPush = (rad: string, ax: string): string => /* glsl */ `
		if ( chainRr > 0.0 && abs( ${ax} ) < chainRr ) {
			float chainRl = length( ${rad} );
			if ( chainRl > 1e-6 && chainRl < chainRr ) ${rad} *= chainRr / chainRl;
		}
`;

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Load time: the follow attribute on the strand mesh(es) under `root`; `lines[i]` renders from chain row i + 1.
 * Returns the strand meshes that got it (the caller sets their row to STRAND_ROW).
 */
export function bindStrandFollow(root: Object3D, lines: readonly VeinCentreline[]): Mesh[] {
  const out: Mesh[] = [];
  if (!lines.length) return out;
  root.updateMatrixWorld(true);
  for (const name of nodesWithRole(F.role as NodeRole)) {
    const mesh = root.getObjectByName(name) as Mesh | undefined;
    if (!mesh?.isMesh) continue;
    const geo = mesh.geometry as BufferGeometry;
    const pos = geo.getAttribute('position');
    const e = mesh.matrixWorld.elements;
    const data = new Float32Array(pos.count * 4);
    let followed = 0;
    for (let v = 0; v < pos.count; v++) {
      const lx = pos.getX(v), ly = pos.getY(v), lz = pos.getZ(v); // prettier-ignore
      const x = (e[0] ?? 1) * lx + (e[4] ?? 0) * ly + (e[8] ?? 0) * lz + (e[12] ?? 0);
      const y = (e[1] ?? 0) * lx + (e[5] ?? 1) * ly + (e[9] ?? 0) * lz + (e[13] ?? 0);
      const z = (e[2] ?? 0) * lx + (e[6] ?? 0) * ly + (e[10] ?? 1) * lz + (e[14] ?? 0);
      let best = Infinity, row = 0, s = 0, rr = 0; // prettier-ignore
      for (let l = 0; l < lines.length; l++) {
        const line = lines[l] as VeinCentreline;
        const p = line.points;
        for (let i = 0; i < line.k - 1; i++) {
          const ax = p[i * 3] ?? 0, ay = p[i * 3 + 1] ?? 0, az = p[i * 3 + 2] ?? 0; // prettier-ignore
          const dx = (p[i * 3 + 3] ?? 0) - ax, dy = (p[i * 3 + 4] ?? 0) - ay, dz = (p[i * 3 + 5] ?? 0) - az; // prettier-ignore
          const len2 = dx * dx + dy * dy + dz * dz || 1e-30;
          const u = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / len2));
          const r = (line.restRadius[i] ?? 0) * (1 - u) + (line.restRadius[i + 1] ?? 0) * u || 1e-6;
          // Distance in rest radii, so a thin branch and the trunk get the same band.
          const d = Math.hypot(ax + u * dx - x, ay + u * dy - y, az + u * dz - z) / r;
          if (d < best) {
            best = d;
            row = l + 1;
            s = (i + u) / (line.k - 1);
            rr = r;
          }
        }
      }
      const w = 1 - smooth(F.inner, F.outer, best);
      if (w <= 0) row = 0;
      else followed++;
      data[v * 4] = row;
      data[v * 4 + 1] = s;
      data[v * 4 + 2] = w;
      data[v * 4 + 3] = w > 0 ? rr : 0;
    }
    if (!followed) continue;
    geo.setAttribute(STRAND_FOLLOW_ATTR, new Float32BufferAttribute(data, 4));
    out.push(mesh);
  }
  return out;
}
