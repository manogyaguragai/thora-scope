// T860 port + structure shorthands for the step files (ids + labels: src/content/anatomy.json `ports`).
import type { PortId } from '../types';

export const INF: PortId = 'port_inferior_8ICS'; // Inferior port
export const ANT: PortId = 'port_anterior_5ICS'; // Anterior port
export const ASUP: PortId = 'port_anterosuperior_3ICS'; // Anterior-superior port (T911 moves it to the 3rd space)
export const RUL = 'lung_upper_lobe_right';
export const RML = 'lung_middle_lobe_right';
export const RLL = 'lung_lower_lobe_right';
export const VEIN = 'middle_lobe_vein';
export const BR = 'middle_lobe_bronchus';
export const ART = 'middle_lobe_artery';
export const PLEURA = 'mediastinal_pleura_hilum';
export const STRANDS = 'hilar_connective_tissue';
export const PHRENIC = 'phrenic_nerve_right';
/** T988c: the stapled stump left on a divided structure's parent (src/scene/stumps.ts names it `stump_<segment>`);
 *  shown while the structure itself is hidden, so a stump view frames these meshes. */
export const STUMP_PREFIX = 'stump_';
export const stumpOf = (name: string): string => `${STUMP_PREFIX}${name}`;
