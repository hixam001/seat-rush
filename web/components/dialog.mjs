import { escapeHtml } from './html.mjs';
import { Button } from './actions.mjs';

export const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * Modal dialog markup on the native <dialog> element, labelled by its
 * heading and described by its body. `body` is trusted component HTML.
 */
export function Dialog({ id, title, body, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false }) {
  if (!id || !title) throw new Error('Dialog needs an id and a title');
  return [
    `<dialog class="dialog" id="${escapeHtml(id)}" aria-labelledby="${escapeHtml(id)}-title" aria-describedby="${escapeHtml(id)}-body">`,
    `<h2 id="${escapeHtml(id)}-title">${escapeHtml(title)}</h2>`,
    `<div id="${escapeHtml(id)}-body">${body}</div>`,
    '<div class="dialog__actions">',
    Button({ label: cancelLabel, variant: 'secondary', value: 'cancel', id: `${id}-cancel` }),
    Button({ label: confirmLabel, variant: danger ? 'danger' : 'primary', value: 'confirm', id: `${id}-confirm` }),
    '</div></dialog>',
  ].join('');
}

/**
 * Where Tab should move inside a trapped region. Returns the element to
 * focus, or null when the browser's own Tab move stays inside the region.
 */
export function trapTarget(focusables, active, shiftKey) {
  if (focusables.length === 0) return null;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const index = focusables.indexOf(active);
  if (index === -1) return shiftKey ? last : first;
  if (shiftKey && active === first) return last;
  if (!shiftKey && active === last) return first;
  return null;
}

/**
 * Behaviour for a Dialog element: opens modally, focuses the first control,
 * keeps Tab and Shift+Tab inside, closes on Escape or on either action
 * button, and returns focus to the control that opened it.
 * `onClose(result)` receives 'confirm', 'cancel' or 'dismiss'.
 */
export function createDialogController(dialog, { doc, onClose } = {}) {
  const ownerDoc = doc || dialog.ownerDocument;
  let opener = null;

  const focusables = () => Array.from(dialog.querySelectorAll(FOCUSABLE));

  function open(trigger) {
    opener = trigger || ownerDoc.activeElement;
    dialog.showModal();
    const items = focusables();
    if (items.length) items[0].focus();
  }

  function close(result) {
    if (!dialog.open) return;
    dialog.close();
    if (opener && typeof opener.focus === 'function') opener.focus();
    opener = null;
    if (onClose) onClose(result);
  }

  function handleKeydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close('dismiss');
      return;
    }
    if (event.key !== 'Tab') return;
    const target = trapTarget(focusables(), ownerDoc.activeElement, event.shiftKey);
    if (target) {
      event.preventDefault();
      target.focus();
    }
  }

  function handleClick(event) {
    const button = event.target && event.target.closest ? event.target.closest('button[value]') : null;
    if (button && dialog.contains(button)) close(button.value);
  }

  dialog.addEventListener('keydown', handleKeydown);
  dialog.addEventListener('click', handleClick);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close('dismiss');
  });

  return { open, close, handleKeydown, isOpen: () => Boolean(dialog.open) };
}
