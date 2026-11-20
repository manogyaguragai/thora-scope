// The single key-bindings config (CONTEXT §6.2). `code` is KeyboardEvent.code (layout-independent), `alt` extra
// codes for the same action; `label` is the human-readable description for the help overlay (M3).
import { PORTS } from '../content/anatomy';
import { interactionConfig } from '../sim/interaction.config';
export interface KeyBinding {
  readonly code: string;
  readonly alt?: readonly string[];
  readonly label: string;
  /** Help overlay section (ungrouped → 'General'). */
  readonly group?: string;
}

/** "Insert via" key label for the n-th port of interactionConfig.insertOrder (manifest label, lower-cased). */
function insertViaLabel(n: number): string {
  const id = interactionConfig.insertOrder[n] ?? '';
  return `Insert the instrument via the ${(PORTS[id]?.label ?? id).toLowerCase()}`;
}

export const keybindings = {
  toggleView: { code: 'KeyO', label: 'Toggle outside / scope view' },
  help: { code: 'Slash', label: 'Show / hide this help' },
  toggleSound: { code: 'KeyM', label: 'Monitor pulse beep on / off' },
  guidedNext: { code: 'PageDown', label: 'Next step / part', group: 'Guided walkthrough' },
  guidedPrev: { code: 'PageUp', label: 'Previous step / part', group: 'Guided walkthrough' },
  // Scope view, any tool (T816): hold to pivot the scope about its port, in screen terms.
  scopeUp: { code: 'ArrowUp', label: 'Hold: angle the scope view up', group: 'Scope' },
  scopeDown: { code: 'ArrowDown', label: 'Hold: angle the scope view down', group: 'Scope' },
  scopeLeft: { code: 'ArrowLeft', label: 'Hold: pan the scope view left', group: 'Scope' },
  scopeRight: { code: 'ArrowRight', label: 'Hold: pan the scope view right', group: 'Scope' },
  // Scope (§6.2): active with Hands (slot 1).
  horizonLock: { code: 'KeyH', label: 'Horizon lock on / off', group: 'Scope' },
  opticLeft: { code: 'KeyZ', label: '30° optic: rotate light post left', group: 'Scope' },
  opticRight: { code: 'KeyX', label: '30° optic: rotate light post right', group: 'Scope' },
  zoomIn: { code: 'Equal', alt: ['NumpadAdd'], label: 'Digital zoom in', group: 'Scope' },
  zoomOut: { code: 'Minus', alt: ['NumpadSubtract'], label: 'Digital zoom out', group: 'Scope' },
  nextPort: {
    code: 'KeyP',
    label: 'Shift+P: move the scope to the next port (plain P moves the instrument)',
    group: 'Scope',
  },
  snapToStep: { code: 'KeyV', label: 'Snap to the step view', group: 'Scope' },
  resetScope: { code: 'KeyR', label: 'Reset the scope view', group: 'Scope' },
  rollHeadLeft: { code: 'Comma', label: 'Roll the camera head left (unlocks the level)', group: 'Scope' },
  rollHeadRight: { code: 'Period', label: 'Roll the camera head right (unlocks the level)', group: 'Scope' },
  // Instruments (§6.4): active with a tool slot (2–9).
  instrumentWithdraw: { code: 'Escape', label: 'Withdraw the instrument to its port', group: 'Tools' },
  // T850: "Insert via" (the picker beside the port chips; order = interactionConfig.insertOrder) + node sample.
  // T912: labels from the manifest port labels (src/content/anatomy.json `ports`), in insertOrder.
  insertVia1: { code: 'KeyC', label: insertViaLabel(0), group: 'Tools' },
  insertVia2: { code: 'KeyN', label: insertViaLabel(1), group: 'Tools' },
  insertVia3: { code: 'KeyU', label: insertViaLabel(2), group: 'Tools' },
  recordSample: { code: 'KeyS', label: 'Record the grasped lymph-node sample', group: 'Tools' },
  // Viewing aids (§6.5).
  toggleLabels: { code: 'KeyL', label: 'Toggle all structure labels', group: 'Views & labels' },
  dismissLabel: { code: 'Escape', label: 'Dismiss structure label', group: 'Views & labels' },
  togglePip: {
    code: 'KeyI',
    label: "Surgeon's-view inset with the hands (scope view)",
    group: 'Views & labels',
  },
} as const satisfies Record<string, KeyBinding>;

/** Hotbar (§6.3): keys 1–9 select a slot, Q/E cycle. Listed separately in the help overlay (with tool names). */
export const HOTBAR_KEYS = {
  slots: Array.from({ length: 9 }, (_, i) => ({
    code: `Digit${i + 1}`,
    alt: [`Numpad${i + 1}`],
    label: `Select tool ${i + 1}`,
  })),
  prev: { code: 'KeyQ', label: 'Previous tool' },
  next: { code: 'KeyE', label: 'Next tool' },
} as const satisfies { slots: readonly KeyBinding[]; prev: KeyBinding; next: KeyBinding };

/** Context-action keys (§6.3; not slots). Labels live with the actions in src/sim/hotbar.ts. */
export const CONTEXT_KEYS = { bag: 'KeyB', ventilate: 'KeyA', hold: 'KeyG', chestTube: 'KeyT' } as const;

/** T971 (owner 2026-11-20): with the stapler in hand a held modifier turns the wheel into a head control (WheelEvent
 *  modifier flag per head axis); the plain wheel stays insert / withdraw for every tool. */
type WheelModifier = 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey';
export const STAPLER_WHEEL = {
  tilt: 'shiftKey', // bend the head left / right
  angulate: 'altKey', // bend it up / down
  roll: 'ctrlKey', // turn the jaws about the head's own axis
  keys: ['Shift / Alt / Ctrl', 'Wheel'],
  label: 'Stapler: bend the head left / right (Shift), up / down (Alt), rotate it (Ctrl)',
} as const satisfies {
  tilt: WheelModifier;
  angulate: WheelModifier;
  roll: WheelModifier;
  keys: readonly string[];
  label: string;
};

/** Does KeyboardEvent.code `code` trigger binding `b`? */
export const matchesKey = (b: KeyBinding, code: string): boolean =>
  b.code === code || (b.alt?.includes(code) ?? false);
