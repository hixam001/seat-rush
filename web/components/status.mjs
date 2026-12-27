import { escapeHtml } from './html.mjs';

/** Shown when a list or view has no data yet. `action` is trusted HTML. */
export function EmptyState({ title, message, action = '' }) {
  return `<section class="state" aria-label="${escapeHtml(title)}"><p class="state__title">${escapeHtml(title)}</p><p>${escapeHtml(message)}</p>${action}</section>`;
}

/** Shown while data loads. Announced politely through role="status". */
export function LoadingState({ message = 'Loading…' }) {
  return `<div class="state" role="status" aria-live="polite"><span class="spinner" aria-hidden="true"></span>${escapeHtml(message)}</div>`;
}

/** Shown when a request fails. Announced at once through role="alert". */
export function ErrorState({ title = 'Something went wrong', message, action = '' }) {
  return `<div class="state state--error" role="alert"><p class="state__title">${escapeHtml(title)}</p><p>${escapeHtml(message)}</p>${action}</div>`;
}

/**
 * Add a toast message to the shared live region from the Shell. Messages
 * are removed after `timeoutMs`; pass 0 to keep them.
 */
export function showToast(region, message, { timeoutMs = 6000, timers = globalThis } = {}) {
  const doc = region.ownerDocument;
  const item = doc.createElement('p');
  item.className = 'toast';
  item.textContent = message;
  region.appendChild(item);
  if (timeoutMs > 0) timers.setTimeout(() => item.remove(), timeoutMs);
  return item;
}

const BADGE_TONES = new Set(['neutral', 'primary', 'secondary', 'success', 'warning', 'danger']);

/**
 * Status pill: always a visible word ("Held", "Sold out"), tinted by tone.
 * `live` adds a pulsing dot for values that update on their own.
 */
export function Badge({ label, tone = 'neutral', live = false }) {
  if (!label) throw new Error('Badge needs a visible label');
  if (!BADGE_TONES.has(tone)) throw new Error(`Unknown Badge tone: ${tone}`);
  const dot = live ? '<span class="badge__dot" aria-hidden="true"></span>' : '';
  return `<span class="badge badge--${tone}">${dot}${escapeHtml(label)}</span>`;
}
