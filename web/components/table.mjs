import { attrs, escapeHtml } from './html.mjs';

/**
 * Data table with a caption, column header cells (scope="col") and an
 * optional row header column (scope="row"). Columns: { key, label, numeric, html }.
 * A column marked `html` holds trusted component output and is not escaped.
 * The wrapper scrolls on its own so the page never scrolls sideways; it is
 * focusable and labelled so keyboard users can scroll it too.
 */
export function Table({ id, caption, columns, rows, rowHeaderKey }) {
  if (!caption) throw new Error('Table needs a caption');
  if (!Array.isArray(columns) || columns.length === 0) throw new Error('Table needs columns');
  const captionId = id ? `${id}-caption` : null;
  const head = columns
    .map((c) => `<th${attrs({ scope: 'col', class: c.numeric ? 'num' : null })}>${escapeHtml(c.label)}</th>`)
    .join('');
  const body = rows
    .map((row) => {
      const cells = columns
        .map((c) => {
          const cls = c.numeric ? 'num' : null;
          const text = c.html ? String(row[c.key] ?? '') : escapeHtml(row[c.key] ?? '');
          return c.key === rowHeaderKey
            ? `<th${attrs({ scope: 'row', class: cls })}>${text}</th>`
            : `<td${attrs({ class: cls })}>${text}</td>`;
        })
        .join('');
      return `<tr>${cells}</tr>`;
    })
    .join('');
  const table = `<table${attrs({ class: 'table', id })}><caption${attrs({ id: captionId })}>${escapeHtml(caption)}</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
  return `<div${attrs({ class: 'table-wrap', role: 'region', tabindex: '0', 'aria-labelledby': captionId, 'aria-label': captionId ? null : caption })}>${table}</div>`;
}
