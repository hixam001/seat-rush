/** Draw when each request of a concurrency run waited and ran (demo mode only). */
import { e } from './ui.js';

/**
 * @param {object[]} results per request: { traceId, booking? , error? }
 * @param {object[]} traces from GET /demo/traces
 */
export function raceTimeline(results, traces) {
  const byId = new Map(traces.map((t) => [t.id, t]));
  const rows = results.map((r, i) => {
    const t = byId.get(r.traceId);
    const call = t?.steps.find((s) => s.statement.includes('book_seats('));
    if (!call) return null;
    const wait = t.steps.find((s) => s.statement === 'wait for a free connection');
    return {
      n: i + 1, won: Boolean(r.booking), why: r.booking ? 'Got the lock and held the seats' : r.error.message,
      waitFrom: wait ? t.at + wait.startMs : null, waitMs: wait ? wait.ms : 0,
      from: t.at + call.startMs, ms: call.ms,
    };
  }).filter(Boolean);
  if (!rows.length) return { html: '', draw() {} };

  const start = Math.min(...rows.map((r) => r.waitFrom ?? r.from));
  const span = Math.max(1, ...rows.map((r) => r.from + r.ms - start));
  rows.sort((a, b) => a.from + a.ms - (b.from + b.ms));
  const pct = (ms) => `${Math.max(0, (ms / span) * 100)}%`;
  const html = `<section aria-labelledby="race-heading"><h2 id="race-heading">Race timeline</h2>
    <p class="muted">In the order they finished. The pale bar is waiting for a free database connection; the dark bar is
      time inside book_seats, which includes waiting for the seat lock. Full width is ${Math.round(span)} ms.</p>
    <ol class="race">${rows.map((r, i) => `<li data-row="${i}">
      <span>Request ${r.n}: <span class="${r.won ? 'status--confirmed' : 'muted'}">${e(r.why)}</span>
        (${e(r.ms)} ms${r.waitMs ? `, after ${e(r.waitMs)} ms queued` : ''})</span>
      <span class="race__track" aria-hidden="true"><span class="race__wait"></span><span class="race__run${r.won ? ' race__run--won' : ''}"></span></span>
    </li>`).join('')}</ol></section>`;

  // Positions are set from script, not style attributes.
  function draw(el) {
    el.querySelectorAll('.race li').forEach((li) => {
      const r = rows[Number(li.dataset.row)];
      const [wait, run] = li.querySelector('.race__track').children;
      if (r.waitFrom !== null) Object.assign(wait.style, { left: pct(r.waitFrom - start), width: pct(r.waitMs) });
      Object.assign(run.style, { left: pct(r.from - start), width: pct(r.ms) });
    });
  }
  return { html, draw };
}
