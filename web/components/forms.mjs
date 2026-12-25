import { attrs, escapeHtml, idList } from './html.mjs';

function described(id, hint, error) {
  const hintId = hint ? `${id}-hint` : null;
  const errorId = error ? `${id}-error` : null;
  return { hintId, errorId, describedBy: idList(hintId, errorId) };
}

function labelled(id, label, required) {
  const marker = required ? ' <span aria-hidden="true">*</span>' : '';
  return `<label class="field__label" for="${escapeHtml(id)}">${escapeHtml(label)}${marker}</label>`;
}

function messages(hintId, hint, errorId, error) {
  const hintHtml = hintId ? `<span class="field__hint" id="${escapeHtml(hintId)}">${escapeHtml(hint)}</span>` : '';
  const errorHtml = errorId ? `<span class="field__error" id="${escapeHtml(errorId)}">${escapeHtml(error)}</span>` : '';
  return { hintHtml, errorHtml };
}

/**
 * Text input with a visible label, an optional hint and an optional error.
 * Hint and error are tied to the input with aria-describedby.
 */
export function Field({ id, label, type = 'text', name = id, value = '', hint, error, required = false, autocomplete }) {
  if (!id || !label) throw new Error('Field needs an id and a visible label');
  const { hintId, errorId, describedBy } = described(id, hint, error);
  const { hintHtml, errorHtml } = messages(hintId, hint, errorId, error);
  const input = `<input${attrs({
    class: 'field__control',
    id,
    name,
    type,
    value: value === '' ? null : value,
    required,
    autocomplete,
    'aria-describedby': describedBy,
    'aria-invalid': error ? 'true' : null,
  })}>`;
  return `<div class="field">${labelled(id, label, required)}${hintHtml}${input}${errorHtml}</div>`;
}

/** Multi-line input with the same label, hint and error wiring as Field. */
export function TextArea({ id, label, name = id, value = '', hint, error, required = false, maxLength, rows = 4 }) {
  if (!id || !label) throw new Error('TextArea needs an id and a visible label');
  const { hintId, errorId, describedBy } = described(id, hint, error);
  const { hintHtml, errorHtml } = messages(hintId, hint, errorId, error);
  const area = `<textarea${attrs({
    class: 'field__control',
    id,
    name,
    rows,
    required,
    maxlength: maxLength,
    'aria-describedby': describedBy,
    'aria-invalid': error ? 'true' : null,
  })}>${escapeHtml(value)}</textarea>`;
  return `<div class="field">${labelled(id, label, required)}${hintHtml}${area}${errorHtml}</div>`;
}

/** Native select with the same label, hint and error wiring as Field. */
export function Select({ id, label, name = id, options, selected, hint, error, required = false }) {
  if (!id || !label) throw new Error('Select needs an id and a visible label');
  if (!Array.isArray(options) || options.length === 0) throw new Error('Select needs options');
  const { hintId, errorId, describedBy } = described(id, hint, error);
  const { hintHtml, errorHtml } = messages(hintId, hint, errorId, error);
  const opts = options
    .map((o) => `<option${attrs({ value: o.value, selected: o.value === selected })}>${escapeHtml(o.label)}</option>`)
    .join('');
  const select = `<select${attrs({
    class: 'field__control',
    id,
    name,
    required,
    'aria-describedby': describedBy,
    'aria-invalid': error ? 'true' : null,
  })}>${opts}</select>`;
  return `<div class="field">${labelled(id, label, required)}${hintHtml}${select}${errorHtml}</div>`;
}

/**
 * Checkbox or radio group inside a fieldset with a legend. Hint and error
 * are tied to the fieldset with aria-describedby.
 */
export function ChoiceGroup({ id, legend, type = 'checkbox', name = id, options, checked = [], hint, error }) {
  if (type !== 'checkbox' && type !== 'radio') throw new Error(`Unknown ChoiceGroup type: ${type}`);
  if (!id || !legend) throw new Error('ChoiceGroup needs an id and a legend');
  const { hintId, errorId, describedBy } = described(id, hint, error);
  const { hintHtml, errorHtml } = messages(hintId, hint, errorId, error);
  const items = options
    .map((o, i) => {
      const optId = `${id}-${i}`;
      const input = `<input${attrs({ type, id: optId, name, value: o.value, checked: checked.includes(o.value), disabled: o.disabled })}>`;
      return `<div class="choice">${input}<label for="${escapeHtml(optId)}">${escapeHtml(o.label)}</label></div>`;
    })
    .join('');
  return `<fieldset${attrs({ class: 'choice-group', id, 'aria-describedby': describedBy })}><legend>${escapeHtml(legend)}</legend>${hintHtml}${items}${errorHtml}</fieldset>`;
}
