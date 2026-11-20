// Port geometry (CONTEXT §7.2, ADR-004). Positions come from the v10 port nodes' glTF extras (Blender world, Z-up:
// skin_point, pleura_point, axis_into_chest, inner_diameter_mm, role, ui_label), never from the port node transforms
// (those carry meshopt dequantisation offsets). The manifest label / role win over the extras. Load time only.
import { Vector3 } from 'three';
import type { Object3D } from 'three';
import { PORTS } from '../content/anatomy';

export interface Port {
  id: string;
  /** Anatomical-position label (ADR-004). */
  label: string;
  skin: Vector3;
  /** Fulcrum / remote centre of motion. */
  pleura: Vector3;
  /** Unit, pointing into the chest. */
  axis: Vector3;
  /** Bore Ø (m), extras `inner_diameter_mm`; absent on hand-built ports. */
  innerDiameterM?: number;
  /** Step 2–3 role text (manifest, else extras `role`). */
  role?: string;
}

/** UI labels by port id, from the model manifest (src/content/anatomy.json `ports`, T910). Unknown ports fall back
 *  to the extras' `ui_label`, then their node name. */
export const PORT_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(PORTS).map(([id, p]) => [id, p.label]),
);

const PORT_ORDER: readonly string[] = Object.keys(PORTS);
function portRank(id: string): number {
  const i = PORT_ORDER.indexOf(id);
  return i < 0 ? PORT_ORDER.length : i;
}

/** Minimum cos(pleura − skin, axis) for a port to count as consistent. */
export const PORT_AXIS_MIN_COS = 0.99;

const EXTRAS = ['skin_point', 'pleura_point', 'axis_into_chest'] as const;

/** Blender Z-up (x, y, z) → glTF (x, z, −y). */
export function blenderToGltf(v: readonly number[], out: Vector3): Vector3 {
  const [x, y, z] = v;
  if (x === undefined || y === undefined || z === undefined)
    throw new Error(`Bad port vector [${v.join(', ')}]`);
  return out.set(x, z, -y);
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** All ports under root (nodes carrying the three port extras), in manifest order (unknown ids last, by id). Throws if none or inconsistent. */
export function readPorts(root: Object3D): Port[] {
  const ports: Port[] = [];
  const missing: string[] = [];
  root.traverse((o) => {
    const ud = o.userData as Record<string, unknown>;
    const has = EXTRAS.filter((k) => Array.isArray(ud[k]));
    if (has.length === 0) {
      if (o.name.startsWith('port_') && !o.name.includes('.')) missing.push(o.name);
      return;
    }
    if (has.length !== EXTRAS.length)
      throw new Error(`Port "${o.name}": extras incomplete (has ${has.join(', ')})`);
    const skin = blenderToGltf(ud.skin_point as number[], new Vector3());
    const pleura = blenderToGltf(ud.pleura_point as number[], new Vector3());
    const axis = blenderToGltf(ud.axis_into_chest as number[], new Vector3()).normalize();
    const cos = pleura.clone().sub(skin).normalize().dot(axis);
    if (!(cos >= PORT_AXIS_MIN_COS))
      throw new Error(
        `Port "${o.name}": pleura − skin not parallel to axis_into_chest (cos ${cos.toFixed(3)})`,
      );
    const spec = PORTS[o.name];
    const mm = ud.inner_diameter_mm;
    const port: Port = { id: o.name, label: spec?.label ?? str(ud.ui_label) ?? o.name, skin, pleura, axis };
    const role = spec?.role ?? str(ud.role);
    if (role !== undefined) port.role = role;
    if (typeof mm === 'number' && mm > 0) port.innerDiameterM = mm / 1000;
    ports.push(port);
  });
  if (ports.length === 0)
    throw new Error(
      `No port extras (skin_point/pleura_point/axis_into_chest) found${missing.length ? ` on ${missing.join(', ')}` : ''}; ` +
        're-export the model with glTF extras enabled.',
    );
  return ports.sort((a, b) => portRank(a.id) - portRank(b.id) || (a.id < b.id ? -1 : 1));
}

/**
 * T985: the base scene's step cameras (cam_1..7) name their port in a `port` extra using pre-v10 ids. Each v10 port
 * node's `replaces` extra names the id it supersedes, so those references are rewritten to the v10 ids here (no old
 * id is spelled in code). Returns the old → new map. Load time only.
 */
export function remapLegacyPortRefs(root: Object3D): Record<string, string> {
  const map: Record<string, string> = {};
  root.traverse((o) => {
    const old = str((o.userData as Record<string, unknown>).replaces);
    if (old && o.name.startsWith('port_')) map[old] = o.name;
  });
  root.traverse((o) => {
    const ud = o.userData as Record<string, unknown>;
    const ref = str(ud.port);
    if (ref && map[ref]) ud.port = map[ref];
  });
  return map;
}
