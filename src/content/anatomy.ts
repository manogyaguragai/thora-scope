// Typed view of the RML hilum model manifest (src/content/anatomy.json, docs/MODEL_INTEGRATION.md). Code derives
// hilum names, node roles, morph keys, divided / hidden sets, danger structures and texture packs from here, never
// from literals, so a new model version with the same contract is a drop-in (copy the file, bump `source`,
// npm run assets:optimize).
import raw from './anatomy.json' with { type: 'json' };

export interface Structure {
  tissue: string;
  group: string;
  lobe?: 'RUL' | 'RML' | 'RLL';
  /** Guided step that divides it (hidden from the next step on). */
  divideStep?: number;
  /** Guided step that clears it (lymph nodes; hidden from the next step on). */
  clearStep?: number;
  /** Guided step whose cautery dissection opens it (hidden from the next step on). */
  dissectStep?: number;
  dissectable?: boolean;
  /** Removed with the specimen after this step (hidden from the next step on). */
  removedAfterStep?: number;
  danger?: 'major' | 'minor';
  /** Heartbeat pulse weight (materials). */
  pulse?: number;
  /** Never shown. */
  hidden?: boolean;
  /** T921: fit a centreline for the vein chain (src/scene/veinCentreline.ts). `object` = shipped polyline in the glb
   *  (default `<name>_centreline`, wins over the fit); `heartSide` = structures the heart end lies against. */
  centreline?: { object?: string; heartSide?: readonly string[] };
}

/** T982 (HILUM_SLICE_B §B1): how a v10 glb node is treated (manifest `nodes`). */
export type NodeRole =
  | 'drawn'
  | 'pickOnly'
  | 'centreline'
  | 'port'
  | 'camera'
  | 'dissectLayer1'
  | 'dissectLayer2'
  | 'dissectLayer3';

export interface NodeSpec {
  role: NodeRole;
  /** Shape keys outside the shared `morphs` (e.g. `svc_fill` on mediastinal_surface). */
  morphs?: readonly string[];
  /** Custom vertex attributes shipped on the mesh (e.g. `_VEIN_SHOW`, `_THICK`). */
  attributes?: readonly string[];
  /** Tissue look override (e.g. `connective`). */
  look?: string;
}

/** T910 / T982: one port. The id is the v10 glb node name; UI label and role text for steps 2–3 (win over the
 *  node extras' `ui_label` / `role`). */
export interface PortSpec {
  label: string;
  role: string;
}

/** Quality tiers a texture pack exists for (mirrors config.quality names; no import: config imports this file). */
export type TextureTier = 'low' | 'medium' | 'high' | 'ultra';
export type TextureMap = 'basecolor' | 'normal' | 'orm';
/** Meaning of the packed (ORM) map's B channel; R = occlusion, G = roughness. */
export type PackedB = 'fatThickness' | 'height' | 'lobuleSpeckle' | 'none';

/** T982 (HILUM_SLICE_B §B2): one texture set of the per-tier KTX2 packs. */
export interface TextureSetSpec {
  maps: readonly TextureMap[];
  /** Master edge (px); a pack never upscales past it. */
  masterPx: number;
  packedB?: PackedB;
}

export interface TexturePacks {
  /** Pack edge (px) per quality tier. */
  tierPx: Readonly<Record<TextureTier, number>>;
  sets: Readonly<Record<string, TextureSetSpec>>;
}

export interface Anatomy {
  version: string;
  source: string;
  base: string;
  morphs: readonly string[];
  referenceCameras: readonly string[];
  nodes: Readonly<Record<string, NodeSpec>>;
  ports: Readonly<Record<string, PortSpec>>;
  texturePacks: TexturePacks;
  removedFromBase: readonly string[];
  structures: Readonly<Record<string, Structure>>;
}

export const ANATOMY: Anatomy = raw as unknown as Anatomy;

/** Port ids → specs from the manifest (`$comment` dropped). The single source of port ids, labels and roles. */
export const PORTS: Readonly<Record<string, PortSpec>> = Object.fromEntries(
  Object.entries(ANATOMY.ports).filter(([k]) => !k.startsWith('$')),
);

const withoutComment = <T>(rec: Readonly<Record<string, T>>): Readonly<Record<string, T>> =>
  Object.fromEntries(Object.entries(rec).filter(([k]) => !k.startsWith('$')));

/** T982: v10 glb node name → treatment (`$comment` dropped), in manifest order. */
export const NODES: Readonly<Record<string, NodeSpec>> = withoutComment(ANATOMY.nodes);

/** Role of a v10 glb node; undefined if the node is not a model node (e.g. base scene). */
export function nodeRole(name: string): NodeRole | undefined {
  return NODES[name]?.role;
}

/** Model node names with one of `roles`, in manifest order. */
export function nodesWithRole(...roles: readonly NodeRole[]): string[] {
  return Object.entries(NODES)
    .filter(([, n]) => roles.includes(n.role))
    .map(([name]) => name);
}

/** T982: texture set names → specs (`$comment` dropped). */
export const TEXTURE_SETS: Readonly<Record<string, TextureSetSpec>> = withoutComment(
  ANATOMY.texturePacks.sets,
);

/** Edge (px) of a set's maps in a tier's pack: the tier size, never above the set's master. */
export function texturePackPx(tier: TextureTier, set: string): number {
  const spec = TEXTURE_SETS[set];
  if (!spec) throw new Error(`texturePacks: unknown set ${set}`);
  return Math.min(ANATOMY.texturePacks.tierPx[tier], spec.masterPx);
}

/** Manifest structure names matching `pred`, in manifest order. */
export function structuresWhere(pred: (s: Structure, name: string) => boolean): string[] {
  return Object.entries(ANATOMY.structures)
    .filter(([n, s]) => pred(s, n))
    .map(([n]) => n);
}

/** Last guided step at which a structure is still shown (Infinity = never removed by the procedure). */
export function lastShownStep(s: Structure): number {
  return Math.min(
    s.divideStep ?? Infinity,
    s.clearStep ?? Infinity,
    s.dissectStep ?? Infinity,
    s.removedAfterStep ?? Infinity,
  );
}

/** Structures hidden at guided step n (0 = before any step): always-hidden + everything done in an earlier step. */
export function hiddenAtStep(n: number): string[] {
  return structuresWhere((s) => s.hidden === true || (n > 0 && n > lastShownStep(s)));
}
