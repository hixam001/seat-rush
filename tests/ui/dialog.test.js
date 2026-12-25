'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../../web/components/dialog.mjs');

/** Minimal stand-ins for document, dialog and focusable elements. */
function setup() {
  const doc = { activeElement: null };
  const el = (name, extra = {}) => ({
    name,
    focus() { doc.activeElement = this; },
    closest() { return null; },
    ...extra,
  });
  const opener = el('opener');
  const handlers = {};
  const dialog = {
    open: false,
    showModal() { this.open = true; },
    close() { this.open = false; },
    addEventListener(type, fn) { handlers[type] = fn; },
    contains: (node) => items.includes(node),
  };
  const cancel = el('cancel', { value: 'cancel' });
  const confirm = el('confirm', { value: 'confirm' });
  cancel.closest = () => cancel;
  confirm.closest = () => confirm;
  const items = [el('link'), cancel, confirm];
  dialog.querySelectorAll = () => items;
  return { doc, dialog, opener, items, handlers, cancel, confirm };
}

function key(k, shiftKey = false) {
  return { key: k, shiftKey, prevented: false, preventDefault() { this.prevented = true; } };
}

test('Dialog markup: native dialog labelled by its heading and described by its body', async () => {
  const { Dialog } = await load();
  const html = Dialog({ id: 'd', title: 'Cancel this booking?', body: '<p>Seats return to sale.</p>' });
  assert.match(html, /^<dialog class="dialog" id="d" aria-labelledby="d-title" aria-describedby="d-body">/);
  assert.match(html, /<h2 id="d-title">Cancel this booking\?<\/h2>/);
  assert.match(html, /<button class="button button--secondary" type="button" id="d-cancel" value="cancel">Cancel<\/button>/);
});

test('Dialog: opening moves focus to the first control', async () => {
  const { createDialogController } = await load();
  const s = setup();
  s.opener.focus();
  const c = createDialogController(s.dialog, { doc: s.doc });
  c.open(s.opener);
  assert.equal(c.isOpen(), true);
  assert.equal(s.doc.activeElement, s.items[0]);
});

test('Dialog: Tab from the last control wraps to the first', async () => {
  const { createDialogController } = await load();
  const s = setup();
  const c = createDialogController(s.dialog, { doc: s.doc });
  c.open(s.opener);
  s.items[2].focus();
  const ev = key('Tab');
  s.handlers.keydown(ev);
  assert.equal(ev.prevented, true);
  assert.equal(s.doc.activeElement, s.items[0]);
});

test('Dialog: Shift+Tab from the first control wraps to the last', async () => {
  const { createDialogController } = await load();
  const s = setup();
  const c = createDialogController(s.dialog, { doc: s.doc });
  c.open(s.opener);
  const ev = key('Tab', true);
  s.handlers.keydown(ev);
  assert.equal(ev.prevented, true);
  assert.equal(s.doc.activeElement, s.items[2]);
});

test('Dialog: Tab in the middle is left to the browser', async () => {
  const { createDialogController } = await load();
  const s = setup();
  const c = createDialogController(s.dialog, { doc: s.doc });
  c.open(s.opener);
  s.items[1].focus();
  const ev = key('Tab');
  s.handlers.keydown(ev);
  assert.equal(ev.prevented, false);
  assert.equal(s.doc.activeElement, s.items[1]);
});

test('Dialog: Escape closes, reports dismiss and returns focus to the opener', async () => {
  const { createDialogController } = await load();
  const s = setup();
  const results = [];
  const c = createDialogController(s.dialog, { doc: s.doc, onClose: (r) => results.push(r) });
  c.open(s.opener);
  const ev = key('Escape');
  s.handlers.keydown(ev);
  assert.equal(ev.prevented, true);
  assert.equal(c.isOpen(), false);
  assert.equal(s.doc.activeElement, s.opener);
  assert.deepEqual(results, ['dismiss']);
});

test('Dialog: action buttons close with their value and restore focus', async () => {
  const { createDialogController } = await load();
  const s = setup();
  const results = [];
  const c = createDialogController(s.dialog, { doc: s.doc, onClose: (r) => results.push(r) });
  c.open(s.opener);
  s.handlers.click({ target: s.confirm });
  assert.equal(c.isOpen(), false);
  assert.equal(s.doc.activeElement, s.opener);
  c.open(s.opener);
  s.handlers.click({ target: s.cancel });
  assert.deepEqual(results, ['confirm', 'cancel']);
});

test('trapTarget: focus outside the region is pulled back in', async () => {
  const { trapTarget } = await load();
  const a = {}; const b = {}; const outside = {};
  assert.equal(trapTarget([a, b], outside, false), a);
  assert.equal(trapTarget([a, b], outside, true), b);
  assert.equal(trapTarget([], outside, false), null);
});
