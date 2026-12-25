import { escapeHtml } from './html.mjs';
import { Link } from './actions.mjs';

/**
 * Page shell: skip link, header with brand and primary nav, a focusable main
 * landmark, footer, and the shared polite live region for toasts.
 * `content` is trusted HTML built from the other components.
 */
export function Shell({ title, navItems = [], currentHref, content, footer = 'SeatRush' }) {
  const nav = navItems
    .map((item) => `<li>${Link({ href: item.href, label: item.label, current: item.href === currentHref })}</li>`)
    .join('');
  return [
    '<a class="skip-link" href="#main">Skip to main content</a>',
    '<header class="shell-header"><div class="shell-header__inner">',
    '<a class="shell-brand" href="/">SeatRush</a>',
    `<nav class="shell-nav" aria-label="Primary"><ul>${nav}</ul></nav>`,
    '</div></header>',
    `<main class="shell-main" id="main" tabindex="-1"><h1>${escapeHtml(title)}</h1>${content}</main>`,
    `<footer class="shell-footer"><div class="shell-footer__inner"><p>${escapeHtml(footer)}</p></div></footer>`,
    '<div class="toast-region" id="toast-region" role="status" aria-live="polite" aria-atomic="false"></div>',
  ].join('');
}
