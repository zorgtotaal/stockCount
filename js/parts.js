// The fixed parts every screen is built from: the top line with the way back and the sync state,
// the "Je telt op" bar, the message slot with the one large button below it, and the article card.
// A state of a screen changes what is in these parts, never where they are.

import { h, nf, signed, fill, plural, locLabel } from './ui.js';
import { icon } from './icons.js';
import * as cfg from './config.js';
import { NO_LOC } from './loc.js';
import { S, pendingCount, takesPart, noteOf, isLocked } from './store.js';
import { goBack } from './nav.js';

// ---------- frame ----------

/** Content that scrolls, with the bottom bar always in view below it. */
export function frame(bar, content, { wide = false } = {}) {
  return h('div', { class: 'screen' + (wide ? ' wide' : '') },
    h('div', { class: 'content' }, h('div', { class: 'col' }, content)),
    bar ? bar.el : null);
}

export const heading = (title, sub, key = 'uitleg') => h('div', { class: 'heading' },
  h('h1', null, title), sub === null ? null : h('div', { class: 'sub', 'data-t': key }, sub));

/** The line at the top: the way back on the left; sync state (and the more-button) on the right. */
export function topBar({ back, to = '', onback, more = null }) {
  return h('div', { class: 'topbar' },
    h('a', { class: 'back', href: '#/' + to, 'data-t': 'terug', onclick: (e) => { e.preventDefault(); (onback || (() => goBack(to)))(); } }, icon('left'), back),
    h('div', { class: 'right' }, syncState(), more));
}

// ---------- sync state ----------

const SAVING_AFTER_MS = 1000; // sending normally takes a moment; only say something when it takes longer
let waitingSince = 0;
let syncTimer = 0;

function syncNow() {
  const n = pendingCount();
  if (!n) waitingSince = 0; else if (!waitingSince) waitingSince = Date.now();
  const kept = n ? ` · ${nf(n)} bewaard` : '';
  if (S.storageError) return ['alert', 'Bewaren lukt niet'];
  if (S.net === 'verbinding') return ['offline', 'Geen verbinding' + kept];
  if (S.net === 'sleutel') return ['alert', 'Niet gekoppeld' + kept];
  if (S.net === 'api') return ['alert', 'Serverfout' + kept];
  if (n) {
    const wait = waitingSince + SAVING_AFTER_MS - Date.now();
    if (wait <= 0) return ['wait', `${nf(n)} ${plural(n, 'wacht', 'wachten')} op opslaan`];
    clearTimeout(syncTimer);
    syncTimer = setTimeout(refreshSync, wait + 20);
  }
  return ['check', 'Opgeslagen'];
}

function drawSync(el) {
  const [ic, text] = syncNow();
  if (el.dataset.text === text) return;
  el.dataset.text = text;
  fill(el, icon(ic, 18), h('span', null, text));
}

export function syncState() {
  const el = h('div', { class: 'sync', role: 'status', 'data-t': 'opgeslagen' });
  drawSync(el);
  return el;
}

/** Called by main.js at every change of the store. */
export function refreshSync() { document.querySelectorAll('.sync').forEach(drawSync); }

// ---------- "Je telt op" ----------

/** The one place on a screen that says where is being counted, and where that is changed. */
export function locBar(loc, onclick) {
  const [label, value] = !loc ? ['Je telt op', 'nog geen locatie'] : loc === NO_LOC ? ['Je telt', 'zonder locatie'] : ['Je telt op', loc];
  const act = loc ? 'Wijzig' : 'Kies';
  return h('button', { class: 'locbar', 'aria-label': `${label} ${value}, ${act.toLowerCase()}`, 'data-t': 'wijzig-locatie', onclick },
    h('span', { class: 'where' }, h('span', { class: 'l' }, label), h('span', { class: 'v', 'data-t': 'locatie' }, value)),
    h('span', { class: 'act' }, icon('pen', 18), act));
}

// ---------- bottom bar: message slot and the large button ----------

// A second tap of a double tap must not hit the button that has just taken the place of the first
// one ("Klaar" becomes "Heropenen"). So the button rests for a moment after it changed, also when
// it changed because another screen opened.
export const REST_MS = 600;
let lastButton = '';
let restUntil = 0;

export function restButtons() {
  restUntil = performance.now() + REST_MS;
  document.querySelectorAll('.bottom .btn').forEach(rest);
}
function rest(btn) {
  const ms = restUntil - performance.now();
  if (ms <= 0) return;
  btn.classList.add('rest');
  setTimeout(() => { if (performance.now() >= restUntil - 5) btn.classList.remove('rest'); }, ms + 5);
}

/**
 * bar.message({text, icon, dark, action: {text, key, onclick}} or null) fills the slot; its height is
 * always reserved (reserve = false: only when there is a message, above a list). bar.button({text, key, primary, onclick, disabled, same} or null) sets the button;
 * same: it is still the same button when only its text changes, so it does not rest again.
 */
export function bottomBar({ slot = true, reserve = true } = {}) {
  let msg = null;
  let now = null;
  let sig = '';
  const slotEl = slot ? h('div', { class: 'slot', role: 'status', 'data-t': 'melding' }) : null;
  const btn = h('button', { class: 'btn', onclick: () => { if (now) now.onclick(); } });
  btn.hidden = true;
  if (slot && !reserve) slotEl.hidden = true;
  return {
    el: h('div', { class: 'bottom' }, slotEl, btn),
    message(m) {
      const s = m ? JSON.stringify([m.text, m.icon, m.dark, m.action && m.action.text]) : '';
      msg = m;
      if (s === sig) return;
      sig = s;
      if (!reserve) slotEl.hidden = !m;
      slotEl.className = 'slot' + (m ? (m.dark ? ' dark' : ' on') : '');
      fill(slotEl, m ? [
        h('span', { class: 'txt' }, m.icon ? icon(m.icon, 18) : null, h('span', { 'data-t': 'melding-tekst' }, m.text)),
        m.action ? h('button', { class: 'act', 'data-t': m.action.key, onclick: () => msg.action.onclick() }, m.action.text) : null,
      ] : null);
    },
    button(b) {
      now = b;
      btn.hidden = !b;
      if (!b) { lastButton = ''; return; }
      btn.className = 'btn' + (b.primary ? ' primary' : '');
      btn.dataset.t = b.key;
      btn.disabled = !!b.disabled;
      if (btn.textContent !== b.text) btn.textContent = b.text;
      const id = b.key + ' ' + (b.same ? '' : b.text);
      if (id !== lastButton) { lastButton = id; restUntil = performance.now() + REST_MS; }
      rest(btn);
    },
  };
}

/** The message on an article that is left out of the count, and on a finished one. */
export const LEFT_OUT = { text: 'Telt niet mee · scannen telt niet mee', icon: 'zero', dark: true };
export const LOCKED = { text: 'Afgerond · scannen telt niet mee', icon: 'lock', dark: true };

// ---------- article card ----------

export const PILL = {
  niet: () => h('span', { class: 'pill', 'data-t': 'status' }, 'Niet geteld'),
  bezig: () => h('span', { class: 'pill orange', 'data-t': 'status' }, 'Bezig'),
  geteld: () => h('span', { class: 'pill green', 'data-t': 'status' }, 'Afgerond'),
  uit: () => h('span', { class: 'pill dark', 'data-t': 'status' }, 'Telt niet mee'),
};

/** Square button for minus and plus. */
export const square = (ic, label, key, disabled, onclick) => h('button', { class: 'sq', 'aria-label': label, 'data-t': key, disabled, onclick }, icon(ic, 22));

const digits = (text) => (text.length > 6 ? ' d6' : text.length > 5 ? ' d5' : text.length > 3 ? ' d4' : '');

/** One line of counting: what and where, minus, the number (tap to type it), plus. n undefined: not counted. */
export function countRow({ loc = '', title, sub, n, locked = false, min = 0, onStep, onType }) {
  const text = n === undefined ? '–' : nf(n);
  return h('div', { class: 'countrow', 'data-t': 'locatie-rij', 'data-loc': loc },
    h('div', { class: 'lab' }, h('div', { class: 'a' }, title), h('div', { class: 'b' }, sub)),
    h('div', { class: 'ctl' },
      square('minus', 'Eén minder', 'min', locked || !n || n <= min, () => onStep(-1)),
      h('button', { class: 'num' + digits(text) + (n === undefined ? ' none' : ''), 'aria-label': `${n === undefined ? 'Nog niet geteld' : text}, aantal typen`, 'data-t': 'aantal-typen', disabled: locked, onclick: onType },
        h('span', { class: 'n', 'data-t': 'aantal' }, text), icon('pen', 14)),
      square('plus', 'Eén meer', 'plus', locked, () => onStep(1))));
}

/** The head of the card: status on the left, a link on the right, name and one line below it. */
export function cardHead(pills, name, sub, link = null, nameKey = 'kaart-naam') {
  return [
    h('div', { class: 'head' }, h('div', { class: 'pills' }, pills), link),
    h('div', { class: 'id' }, h('div', { class: 'name', 'data-t': nameKey }, name), h('div', { class: 'more', 'data-t': 'kaart-sub' }, sub)),
  ];
}

const inSystem = () => (cfg.systeem() === 'het systeem' ? 'In systeem' : 'In ' + cfg.systeem());

/** What the stock system says. Only to read, so it has the tint of the page. */
function refStrip(a, total, same) {
  const cell = (label, value, key) => h('div', { class: 'cell' }, h('div', { class: 'l' }, label), h('div', { class: 'v', 'data-t': key, title: value }, value));
  return h('div', { class: 'ref' + ((a.artnr || '').length > 11 ? ' long' : '') },
    h('div', { class: 'cells' },
      cell('Art.nr.', a.artnr || 'geen', 'kaart-artnr'),
      cell(inSystem(), signed(a.voorraad, false), 'systeem'),
      cell('Verschil', total === undefined ? '–' : signed(total - a.voorraad), 'verschil')),
    h('div', { class: 'place' }, h('span', { class: 'l' }, `Locatie in ${cfg.systeem()}`),
      same ? h('span', { class: 'same', 'data-t': 'locatie-systeem' }, icon('check', 16), 'zelfde locatie')
        : h('span', { class: 'v', 'data-t': 'locatie-systeem' }, a.locatieSysteem || 'geen')));
}

/**
 * The article card, the same on the scan screen and the article screen.
 * rows: [{loc, title, sub, n, onStep, onType}] or nodes; total: the number for "Totaal geteld" (undefined: no
 * such line); counted: what the difference is made with (undefined: not counted).
 */
export function articleCard({ a, status, rows, total, counted, same, link = null, code = '', whole = false }) {
  const locked = isLocked(status);
  const pills = [PILL[status](),
    takesPart(a) || status === 'uit' ? null : h('span', { class: 'pill dark', 'data-t': 'boven-drempel' }, 'Boven drempel'),
    noteOf(a.id) && !whole ? h('span', { class: 'pill', 'data-t': 'kaart-notitie' }, 'Notitie') : null];
  return h('div', { class: 'card art' + (whole ? ' whole' : ''), 'data-t': 'artikelkaart', 'data-id': a.id, 'data-status': status },
    cardHead(pills, a.naam, [a.variant, code || a.barcode || a.ean || 'geen barcode'].filter(Boolean).join(' · '), link),
    h('div', { class: 'rows' }, rows.map((r) => (r instanceof Node ? r : countRow({ ...r, locked })))),
    total === undefined ? null : h('div', { class: 'total' }, h('span', null, 'Totaal geteld'), h('span', { class: 'n', 'data-t': 'totaal' }, nf(total))),
    refStrip(a, counted, same));
}

/**
 * Put a card in its place. Only when something in it changed (sig), so a tap that is under way never
 * loses its button; the control that had the focus gets it back. Long names get a smaller letter.
 */
export function placeCard(host, sig, make) {
  if (host.dataset.sig === sig) return;
  host.dataset.sig = sig;
  const old = host.contains(document.activeElement) ? document.activeElement : null;
  const oldRow = old && old.closest('[data-loc]');
  fill(host, make());
  const name = host.querySelector('.name');
  if (name && name.scrollHeight > 26) name.classList.add('long');
  if (old && old.dataset.t) {
    const sel = `[data-t="${old.dataset.t}"]`;
    const row = oldRow && [...host.querySelectorAll('[data-loc]')].find((r) => r.dataset.loc === oldRow.dataset.loc);
    const next = (row || host).querySelector(sel);
    if (next && !next.disabled) next.focus({ preventScroll: true });
  }
}

/** Rows that open a screen, in one white group. rows: [{title, sub, key, onclick}] */
export const navGroup = (rows) => h('div', { class: 'card flush' }, rows.map((r) => h('a', { class: 'navrow', href: r.href || '#/', 'data-t': r.key, onclick: r.onclick ? (e) => { e.preventDefault(); r.onclick(); } : null },
  h('span', { class: 'grow' }, h('span', { class: 'a' }, r.title), h('span', { class: 'b' }, r.sub)), icon('right'))));

/** "Geteld / op deze locatie" for the scan screen; the location itself is in the bar at the top. */
export const HERE = (loc) => (locLabel(loc) === 'Geen locatie' ? 'zonder locatie' : 'op deze locatie');
