// T985 (HILUM_SLICE_B §B1, Q24): how the loader / picker treat manifest node roles (src/content/anatomy.json `nodes`).
export const nodeRolesConfig = {
  /** Object layer of pickOnly / centreline meshes: no camera ever enables it (cameras render layer 0 only), the
   *  picker raycasts its meshes directly, so they stay hittable for labels and the phrenic danger zone. */
  hiddenLayer: 29,
  /** The drawn surface that covers the pickOnly structures (Q24). */
  cover: 'mediastinal_surface',
  /** pickOnly structures a cover hit resolves to (nearest within coverMaxDistM); otherwise the cover keeps the hit
   *  and labels as pericardial fat (src/content/labels.ts). T985b: not the pericardium — it lies ~0.5 mm under the
   *  cover almost everywhere, so it would swallow every hit; it is still named where the cover is absent. */
  coverResolvesTo: ['superior_vena_cava', 'phrenic_nerve_right'] as readonly string[],
  /** Owner (Q24): "within a few mm" of the cover hit (m). */
  coverMaxDistM: 0.003,
} as const;
