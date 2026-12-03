// T1001 (Hilum slice §B4): strain warning over the scope view — a warning sign and one short line. Shown when the
// lobe is pulled past the reflection limit ('overPull') or the stapler is refused round a vein without a free
// window ('noFreeWindow'). Purely informative: no tear, no bleed, no logged complication. The DOM is built once at
// mount; show/hide only write when the state changes (safe to call every frame). role=status + aria-live=polite.
import { STRAIN_TEXT, type StrainKind } from '../content/practiceText';
import './strainWarning.css';

export type { StrainKind };

export interface StrainWarning {
  readonly el: HTMLElement;
  /** Current kind, null while hidden. */
  readonly kind: StrainKind | null;
  show(kind: StrainKind): void;
  hide(): void;
  /** T1135: an informative line without the warning sign (kind stays null); writes only when the text changes. */
  note(line: string): void;
}

/** Minimal document surface used (lets unit tests pass a stub). */
export interface DocLike {
  createElement(tag: string): HTMLElement;
}

let active: StrainWarning | null = null;

/** Build the warning once (call at load) inside `host`; it becomes the target of show/hideStrainWarning. */
export function mountStrainWarning(
  host: HTMLElement,
  doc: DocLike = document,
  lines: Readonly<Record<StrainKind, string>> = STRAIN_TEXT,
): StrainWarning {
  const el = doc.createElement('div');
  el.className = 'strain-warning';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.hidden = true;
  const sign = doc.createElement('span');
  sign.className = 'strain-warning-sign';
  sign.setAttribute('aria-hidden', 'true');
  sign.textContent = '!';
  const text = doc.createElement('span');
  text.className = 'strain-warning-text';
  el.append(sign, text);
  host.append(el);
  let kind: StrainKind | null = null;
  let shown = '';
  const w: StrainWarning = {
    el,
    get kind() {
      return kind;
    },
    show(k) {
      if (kind === k) return;
      kind = k;
      el.dataset.kind = k;
      text.textContent = shown = lines[k];
      el.hidden = false;
    },
    hide() {
      if (!shown) return;
      kind = null;
      shown = '';
      el.hidden = true;
    },
    note(line) {
      if (kind === null && shown === line) return;
      kind = null;
      el.dataset.kind = 'note';
      text.textContent = shown = line;
      el.hidden = false;
    },
  };
  active = w;
  // Debug handle (frames / e2e): window.__strainWarning.show('overPull').
  (globalThis as { __strainWarning?: StrainWarning }).__strainWarning = w;
  return w;
}

/** Show the mounted warning (no-op before mount or when already showing `kind`). */
export function showStrainWarning(kind: StrainKind): void {
  active?.show(kind);
}

/** Hide the mounted warning (no-op when hidden). */
export function hideStrainWarning(): void {
  active?.hide();
}
