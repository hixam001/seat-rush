import { attrs, escapeHtml } from './html.mjs';

const VARIANTS = new Set(['primary', 'secondary', 'danger']);

/** Native button. `variant` is primary, secondary or danger. */
export function Button({ label, variant = 'primary', type = 'button', disabled = false, id, name, value, controls, expanded }) {
  if (!label) throw new Error('Button needs a visible label');
  if (!VARIANTS.has(variant)) throw new Error(`Unknown Button variant: ${variant}`);
  const cls = variant === 'primary' ? 'button' : `button button--${variant}`;
  return `<button${attrs({
    class: cls,
    type,
    id,
    name,
    value,
    disabled,
    'aria-controls': controls,
    'aria-expanded': expanded === undefined ? null : String(expanded),
  })}>${escapeHtml(label)}</button>`;
}

/** Native link. `current` marks the active nav item with aria-current. */
export function Link({ href, label, current = false }) {
  if (!href || !label) throw new Error('Link needs href and a visible label');
  return `<a${attrs({ class: 'link', href, 'aria-current': current ? 'page' : null })}>${escapeHtml(label)}</a>`;
}
