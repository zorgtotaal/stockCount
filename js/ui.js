// Small DOM helpers, dialogs and formatters. No innerHTML is used anywhere: all text goes
// through text nodes, so article names and notes can never be interpreted as markup.

/**
 * Create an element. attrs: class, text, dataset, on<event> handlers, other attributes.
 * Children may be nodes, strings, numbers, arrays, null/false (skipped).
 */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'hidden') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  add(el, children);
  return el;
}

function add(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) add(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

/** Add children (nodes, text, arrays; null and false are skipped) to an element. */
export function put(el, ...children) {
  add(el, children);
  return el;
}

/** Replace everything inside an element. */
export function fill(el, ...children) {
  clear(el);
  add(el, children);
  return el;
}

const nfmt = new Intl.NumberFormat('nl-NL');
/** 1387 -> "1.387" */
export function nf(n) {
  return typeof n === 'number' && isFinite(n) ? nfmt.format(n) : String(n ?? '');
}

/** Date or ISO string -> "14:02" */
export function hhmm(d) {
  const dt = d instanceof Date ? d : new Date(d);
  if (isNaN(dt)) return '';
  return String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
}

/** How a location code is shown to people. */
export function locLabel(loc) {
  if (loc === '-' || loc === '' || loc == null) return 'Geen locatie';
  return loc;
}

/** "Hoeveel liggen er op <location>?", also when there is no location. */
export function howMany(loc) {
  return locLabel(loc) === 'Geen locatie' ? 'Hoeveel zijn er zonder locatie?' : 'Hoeveel liggen er op ' + locLabel(loc) + '?';
}

export function plural(n, one, many) {
  return n === 1 ? one : many;
}

// ---------- dialogs ----------

const layer = () => document.getElementById('lagen');
let openDialogs = 0;

function openOverlay(build) {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const close = (value) => {
      overlay.remove();
      openDialogs--;
      document.removeEventListener('keydown', onKey, true);
      if (previous && previous.focus) { try { previous.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
      resolve(value);
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(null); } };
    const dialog = h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true' });
    const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(null); } }, dialog);
    const focusEl = build(dialog, close);
    layer().append(overlay);
    openDialogs++;
    document.addEventListener('keydown', onKey, true);
    (focusEl || dialog.querySelector('button')).focus({ preventScroll: true });
  });
}

export function dialogOpen() { return openDialogs > 0; }

/** Yes/no question. Resolves true only when the confirm button is pressed. lines: [[label, value], ...] */
export function confirmDialog({ title, text, lines, note, ok = 'Ja', cancel = 'Annuleer', danger = false }) {
  return openOverlay((d, close) => {
    const okBtn = h('button', { class: 'btn primary' + (danger ? ' danger' : ''), 'data-t': 'dialog-ok', onclick: () => close(true) }, ok);
    const cancelBtn = h('button', { class: 'btn', 'data-t': 'dialog-cancel', onclick: () => close(null) }, cancel);
    put(d, h('h2', null, title), text ? h('p', null, text) : null,
      lines ? h('div', { class: 'sum', 'data-t': 'dialog-regels' }, lines.map(([l, v]) => h('div', { class: 'row between' }, h('span', null, l), h('strong', null, v)))) : null,
      note ? h('p', { class: 'muted' }, note) : null, okBtn, cancelBtn);
    return cancelBtn; // the safe choice gets the focus
  }).then((v) => v === true);
}

/** Message with one button. */
export function alertDialog({ title, text, ok = 'OK' }) {
  return openOverlay((d, close) => {
    const b = h('button', { class: 'btn primary', 'data-t': 'dialog-ok', onclick: () => close(true) }, ok);
    d.append(h('h2', null, title), text ? h('p', null, text) : null, b);
    return b;
  });
}

/** Ask for a text or a whole number. Resolves the entered string, or null when cancelled. */
export function promptDialog({ title, text, value = '', number = false, ok = 'Opslaan', maxLength = 200 }) {
  return openOverlay((d, close) => {
    const input = h('input', {
      class: 'field', type: 'text', value: String(value), maxlength: maxLength, 'data-t': 'dialog-input',
      inputmode: number ? 'numeric' : null, pattern: number ? '[0-9]*' : null,
      autocomplete: 'off', autocapitalize: number ? 'off' : 'sentences', enterkeyhint: 'done',
    });
    const submit = () => {
      let v = input.value.trim();
      if (number) {
        if (!/^\d{1,6}$/.test(v)) { input.focus(); input.select(); return; }
        v = String(parseInt(v, 10));
      }
      close(v);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submit(); } });
    d.append(
      h('h2', null, title), text ? h('p', null, text) : null, input,
      h('button', { class: 'btn primary', 'data-t': 'dialog-ok', onclick: submit }, ok),
      h('button', { class: 'btn', 'data-t': 'dialog-cancel', onclick: () => close(null) }, 'Annuleer'),
    );
    setTimeout(() => { try { input.select(); } catch (e) { /* ignore */ } }, 0);
    return input;
  });
}

/**
 * Pick one of a few options. options: [{value, label, sub}]. Resolves the chosen value, or null.
 */
export function choiceDialog({ title, text, options, selected, ok = 'Kies' }) {
  return openOverlay((d, close) => {
    let current = selected;
    const buttons = options.map((o) => h('button', {
      class: 'pick', role: 'radio', 'data-t': 'choice', 'data-v': o.value,
      onclick: () => { current = o.value; mark(); },
    }, h('div', { class: 'n' }, o.label), o.sub ? h('div', { class: 's' }, o.sub) : null));
    const mark = () => buttons.forEach((b) => {
      const on = b.dataset.v === String(current);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.classList.toggle('sel', on);
    });
    mark();
    const okBtn = h('button', { class: 'btn primary', 'data-t': 'dialog-ok', onclick: () => close(current) }, ok);
    d.append(
      h('h2', null, title), text ? h('p', null, text) : null,
      h('div', { class: 'col gap8', role: 'radiogroup' }, buttons),
      okBtn,
      h('button', { class: 'btn', 'data-t': 'dialog-cancel', onclick: () => close(null) }, 'Annuleer'),
    );
    return okBtn;
  });
}

let toastTimer = 0;
export function toast(text, ms = 2500) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = h('div', { class: 'toast', role: 'status' }, text);
  layer().append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), ms);
}
