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

/** Whole number with a real minus sign, and (plus) a + in front of a positive one: "+9", "−3". */
export function signed(n, plus = true) {
  return (n < 0 ? '−' : n > 0 && plus ? '+' : '') + nf(Math.abs(n));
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

// ---------- sheets: questions and choices, always at the bottom of the screen ----------

const layer = () => document.getElementById('lagen');
const open = new Set();        // the close functions of the open sheets
const REST_MS = 600;           // the buttons of a new sheet lie where the finger just was: wait a moment

let afterClose = () => {};
/** fn is called when a sheet closes (main.js: the button below it rests for a moment). */
export function onSheetClosed(fn) { afterClose = fn; }

/**
 * Show a sheet. build(sheet, close) fills it and may return the element that gets the focus.
 * Resolves the value given to close(), or null when it was dismissed.
 */
export function openSheet(title, build) {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const close = (value) => {
      if (!open.delete(close)) return;
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      if (vv) { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); }
      if (previous && previous.isConnected && previous.focus) previous.focus({ preventScroll: true });
      afterClose();
      resolve(value === undefined ? null : value);
    };
    const sheet = h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabindex: '-1' }, h('h2', null, title));
    const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay && !sheet.classList.contains('rest')) close(null); } }, sheet);
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(null); }
      if (e.key !== 'Tab') return;
      const f = [...sheet.querySelectorAll('button, input, a')].filter((x) => !x.disabled && x.offsetParent);
      const i = f.indexOf(document.activeElement);
      if (f.length && (e.shiftKey ? i <= 0 : i === f.length - 1)) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
    };
    // stay above the keyboard of the phone
    const vv = window.visualViewport;
    const fit = () => { overlay.style.top = vv.offsetTop + 'px'; overlay.style.height = vv.height + 'px'; };
    if (vv) { fit(); vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); }
    const focusEl = build(sheet, close);
    sheet.classList.add('rest');
    setTimeout(() => sheet.classList.remove('rest'), REST_MS);
    layer().append(overlay);
    open.add(close);
    document.addEventListener('keydown', onKey, true);
    (focusEl || sheet).focus({ preventScroll: true });
  });
}

export function dialogOpen() { return open.size > 0; }
/** Another screen opened (the back button of the phone): what was asked no longer matters. */
export function closeSheets() { for (const close of [...open]) close(null); }

/** The buttons of a sheet. */
export const sheetButtons = (...buttons) => h('div', { class: 'buttons' }, buttons);
export const sheetText = (text) => (text ? h('p', { class: 'muted' }, text) : null);
const cancelButton = (close, text = 'Annuleren') => h('button', { class: 'btn', 'data-t': 'dialog-cancel', onclick: () => close(null) }, text);

/** Yes/no question. Resolves true only when the confirm button is pressed. */
export function confirmDialog({ title, text, ok = 'Ja', danger = false, okFirst = danger }) {
  return openSheet(title, (d, close) => {
    const okBtn = h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), 'data-t': 'dialog-ok', onclick: () => close(true) }, ok);
    const cancelBtn = cancelButton(close);
    put(d, sheetText(text), okFirst ? sheetButtons(okBtn, cancelBtn) : sheetButtons(cancelBtn, okBtn));
    return cancelBtn; // the safe choice gets the focus
  }).then((v) => v === true);
}

/** Message with one button. */
export function alertDialog({ title, text, ok = 'OK' }) {
  return openSheet(title, (d, close) => {
    const b = h('button', { class: 'btn', 'data-t': 'dialog-ok', onclick: () => close(true) }, ok);
    put(d, sheetText(text), sheetButtons(b));
    return b;
  });
}

/**
 * Ask for a text or a whole number. Resolves the entered string, or null when cancelled.
 * check(text) may return a message: the sheet then stays open and shows it.
 */
export function promptDialog({ title, text, value = '', number = false, ok = 'Opslaan', maxLength = 200, placeholder = '', caps = 'sentences', check = null }) {
  return openSheet(title, (d, close) => {
    const input = h('input', {
      class: 'field' + (number ? ' number' : ''), type: 'text', value: String(value), maxlength: maxLength, 'data-t': 'dialog-input', 'aria-label': title,
      inputmode: number ? 'numeric' : null, pattern: number ? '[0-9]*' : null, placeholder,
      autocomplete: 'off', autocapitalize: number ? 'off' : caps, enterkeyhint: 'done',
      oninput: () => { error.hidden = true; },
    });
    const error = h('p', { class: 'error-text', role: 'alert', 'data-t': 'dialog-fout', hidden: true });
    const submit = () => {
      let v = input.value.trim();
      const wrong = number && !/^\d{1,6}$/.test(v) ? 'Typ een heel getal van 0 tot 999.999' : check ? check(v) : '';
      if (wrong) { error.textContent = wrong; error.hidden = false; input.focus(); input.select(); return; }
      if (number) v = String(parseInt(v, 10));
      close(v);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submit(); } });
    put(d, sheetText(text), h('div', { class: 'group' }, input, error),
      sheetButtons(cancelButton(close), h('button', { class: 'btn primary', 'data-t': 'dialog-ok', onclick: submit }, ok)));
    setTimeout(() => { try { input.select(); } catch (e) { /* ignore */ } }, 0);
    return input;
  });
}

/** Pick one of a few options. options: [{value, label, side, sub}]. Resolves the chosen value, or null. */
export function choiceDialog({ title, text, options, selected, ok = 'Kies' }) {
  return openSheet(title, (d, close) => {
    let current = selected;
    const buttons = options.map((o) => h('button', {
      class: 'radio', role: 'radio', 'data-t': 'choice', 'data-v': o.value,
      onclick: () => { current = o.value; mark(); },
    }, h('span', { class: 'mark' }), h('span', { class: 'grow' }, h('span', { class: 'a' }, o.label), o.sub ? h('span', { class: 'b' }, o.sub) : null), h('span', { class: 'side' }, o.side || '')));
    const mark = () => buttons.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === String(current))));
    mark();
    put(d, sheetText(text), h('div', { class: 'group', role: 'radiogroup', 'aria-label': title }, buttons),
      sheetButtons(cancelButton(close), h('button', { class: 'btn primary', 'data-t': 'dialog-ok', onclick: () => close(current) }, ok)));
    return buttons.find((b) => b.getAttribute('aria-checked') === 'true');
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
