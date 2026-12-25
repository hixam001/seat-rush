/** Under the hood panel: the database work behind your latest actions (demo mode only). */
import { e } from './ui.js';

const KEEP = 8;

export const traceStep = (step) => `<li class="step">
  <p><span class="db db--${e(step.db)}">${step.db === 'mongodb' ? 'MongoDB' : 'PostgreSQL'}</span>
    <span>${step.ms === null ? '' : `${e(step.ms)} ms`}</span>${step.error ? ` <strong class="status--cancelled">failed (${e(step.error)})</strong>` : ''}</p>
  <code>${e(step.statement)}</code>
  ${Object.keys(step.params).length ? `<code class="muted">${e(JSON.stringify(step.params))}</code>` : ''}
  ${step.why ? `<p class="muted">${e(step.why)}</p>` : ''}
</li>`;

const traceItem = (t, open) => `<li><details data-trace="${e(t.id)}"${open ? ' open' : ''}>
  <summary>${e(t.method)} ${e(t.path)} · ${e(t.status ?? '…')} · ${e(t.durationMs ?? '…')} ms · ${t.steps.length} database ${t.steps.length === 1 ? 'step' : 'steps'}</summary>
  ${t.steps.length ? `<ol class="steps">${t.steps.map(traceStep).join('')}</ol>` : '<p>No database work: answered by the API alone.</p>'}
</details></li>`;

/** Add the panel to `main`; returns the element so screens can be placed above it. */
export function mountHood(main, api) {
  const panel = document.createElement('details');
  panel.className = 'hood';
  panel.innerHTML = `<summary>Under the hood: what your actions did</summary>
    <p class="muted">Newest first. Personal values are hidden.</p>
    <ul class="cards stack hood__list"><li>Do something in the app to see it here.</li></ul>`;
  main.append(panel);
  const list = panel.querySelector('.hood__list');

  let ids = [];
  let timer = null;
  async function refresh() {
    timer = null;
    if (!panel.open || !ids.length) return;
    const open = new Set([...list.querySelectorAll('details[open]')].map((d) => d.dataset.trace));
    try {
      const { items } = await api('GET', '/demo/traces', { query: { ids: ids.join(',') } });
      list.innerHTML = items.map((t) => traceItem(t, open.has(t.id))).join('')
        || '<li>Those records are gone. Do something again.</li>';
    } catch {
      list.innerHTML = '<li>The trace could not be loaded.</li>';
    }
  }
  const later = () => { timer ??= setTimeout(refresh, 250); };
  window.addEventListener('seatrush:trace', (event) => {
    ids = [event.detail, ...ids].slice(0, KEEP);
    later();
  });
  panel.addEventListener('toggle', later);
  return panel;
}
