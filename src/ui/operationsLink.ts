import './operationsLink.css';

/** Header link back to the operation chooser. A full page load: the running operation is dropped cleanly. */
export function operationsLink(): HTMLAnchorElement {
  const a = document.createElement('a');
  a.className = 'operations-link';
  a.href = '/';
  a.textContent = 'All operations';
  return a;
}
