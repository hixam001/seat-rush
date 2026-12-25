/** Escape text for safe use inside HTML text and attribute values. */
export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Build an attribute string from an object. `false`, `null` and `undefined`
 * values are left out; `true` gives a bare boolean attribute.
 */
export function attrs(map) {
  return Object.entries(map)
    .filter(([, v]) => v !== false && v !== null && v !== undefined)
    .map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${escapeHtml(v)}"`))
    .join('');
}

/** Join id references for aria-describedby, dropping empty ones. */
export function idList(...ids) {
  const list = ids.filter(Boolean);
  return list.length ? list.join(' ') : null;
}
