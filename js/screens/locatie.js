// Choosing a location: SHOWROOM, WERKPLAATS, a warehouse compartment or none. The same screen for the
// location where is being counted, for one more location of an article and for a location that changes.

import { h, promptDialog, fill, locLabel } from '../ui.js';
import { icon } from '../icons.js';
import * as cfg from '../config.js';
import { parseLoc, formatLoc, nextLoc, normLoc, readLoc, SHOWROOM, WERKPLAATS, NO_LOC } from '../loc.js';
import { article, moveCount } from '../store.js';
import { bottomBar, frame, heading, square, topBar } from '../parts.js';
import { cameFrom, extraLocs, go, goBack, setNews } from '../nav.js';

export function mount(root, route) {
  // "artikel": an extra location for one article, the current location stays as it is
  // "verplaats": the new location for what was counted at one location of an article
  const mode = route.query.get('voor');
  const forArticle = mode === 'artikel' || mode === 'verplaats' ? route.query.get('id') : null;
  const van = mode === 'verplaats' ? normLoc(route.query.get('van')) : '';
  const current = cfg.getLocatie();
  const recent = cfg.getRecent().filter((l) => l !== (forArticle ? van : current));
  const start = parseLoc(current) || [van, ...recent].map(parseLoc).find(Boolean) || { letter: 'A', parts: [1, 1, 1, 1] };
  const st = { letter: start.letter, parts: start.parts.slice() };

  const back = forArticle ? `artikel/${encodeURIComponent(forArticle)}` : cameFrom() === 'scan' ? 'scan' : '';
  const bar = bottomBar({ slot: false });
  const letter = h('button', { class: 'sq letter', 'data-t': 'letter', 'aria-label': 'Wissel tussen A en B', onclick: () => { stepping(); st.letter = st.letter === 'A' ? 'B' : 'A'; render(); } });
  const values = [0, 1, 2, 3].map((i) => h('button', { class: 'val', 'data-t': 'deel-' + i, onclick: () => type(i) }));
  const part = (i) => h('div', { class: 'part' },
    square('plus', 'Hoger', 'plus-' + i, false, () => step(i, 1)), values[i], square('minus', 'Lager', 'min-' + i, false, () => step(i, -1)));
  const dot = () => h('div', { class: 'sep', 'aria-hidden': 'true' }, '.');
  const next = h('button', { class: 'choice', 'data-t': 'volgende', onclick: () => { stepping(); Object.assign(st, parseLoc(nextLoc(formatLoc(st)))); render(); } });
  const chosen = h('span', { class: 'sr', role: 'status', 'data-t': 'gekozen' });
  const none = noLocation();

  fill(root, frame(bar, [
    topBar({ back: forArticle ? 'Artikel' : back ? 'Scannen' : 'Start', to: back }),
    van ? heading('Waar ligt het?', `Nu: ${locLabel(van)}`)
      : forArticle ? heading('Waar ligt het nog meer?', 'Alleen voor dit artikel')
        : heading('Waar tel je?', 'Blijft staan tot je een andere kiest'),
    h('div', { class: 'two' },
      h('button', { class: 'choice', 'data-t': 'showroom', disabled: van === SHOWROOM, onclick: () => choose(SHOWROOM) }, 'SHOWROOM'),
      h('button', { class: 'choice', 'data-t': 'werkplaats', disabled: van === WERKPLAATS, onclick: () => choose(WERKPLAATS) }, 'WERKPLAATS')),
    h('div', { class: 'card stepcard' },
      h('div', { class: 'between head' }, h('div', { class: 'label' }, 'Magazijn'),
        h('button', { class: 'link', 'data-t': 'typ-locatie', onclick: typeAll }, icon('pen', 18), 'Typ de locatie')),
      h('div', { class: 'stepper' },
        h('div', { class: 'ab' }, letter, h('span', { 'aria-hidden': 'true' }, 'A of B')),
        dot(), part(0), dot(), part(1), dot(), part(2), dot(), part(3)),
      next, chosen),
    recent.length ? h('div', { class: 'group tight' }, h('div', { class: 'label' }, 'Laatst gebruikt'),
      h('div', { class: 'two' }, recent.slice(0, 4).map((l, i) => h('button', { class: 'choice' + (i > 1 ? ' more' : ''), 'data-t': 'recent', onclick: () => choose(l) }, l)))) : null,
    none.el,
  ]));

  function choose(loc) {
    if (van) {
      const a = article(forArticle);
      if (a && loc !== van) { moveCount(a, van, loc); setNews('Locatie gewijzigd'); }
      goBack(back);
      return;
    }
    if (forArticle) { extraLocs(forArticle).add(loc); goBack(back); return; }
    cfg.setLocatie(loc);
    if (back) goBack('scan'); else go('scan', { replace: true });
  }

  const countsWithout = () => !forArticle && cfg.getLocatie() === NO_LOC;
  /** Someone who sets a compartment wants to count there: "Geen locatie" goes off. */
  function stepping() { if (countsWithout()) cfg.setLocatie(cfg.getRecent()[0] || ''); }

  function step(i, d) {
    stepping();
    const v = st.parts[i];
    if (i === 3) {
      // the last part may be empty: a code with three parts
      if (v === null) { if (d > 0) st.parts[3] = 1; } else if (v + d < 1) st.parts[3] = null; else st.parts[3] = Math.min(99, v + d);
    } else {
      st.parts[i] = Math.max(0, Math.min(99, v + d));
    }
    render();
  }

  async function type(i) {
    const v = await promptDialog({
      title: 'Typ het nummer',
      text: i === 3 ? 'Twee cijfers. Leeg laten geeft een code met drie delen.' : 'Twee cijfers.',
      value: st.parts[i] === null ? '' : String(st.parts[i]).padStart(2, '0'), maxLength: 2, ok: 'Gebruik dit nummer',
      check: (t) => (/^\d{1,2}$/.test(t) || (t === '' && i === 3) ? '' : 'Typ een nummer van 0 tot 99'),
    });
    if (v === null) return;
    stepping();
    st.parts[i] = v === '' ? null : Number(v);
    render();
  }

  async function typeAll() {
    const v = await promptDialog({
      title: 'Typ de locatie', text: 'Bijvoorbeeld A.11.01.03.02', value: formatLoc(st), maxLength: 20, caps: 'characters', ok: 'Gebruik deze locatie',
      check: (t) => (readLoc(t) ? readLoc(t) === van ? 'Hier ligt het nu al' : '' : 'Typ een letter A of B en drie of vier nummers'),
    });
    if (v !== null) choose(readLoc(v));
  }

  // Counting without a location is a switch, on until it is switched off or a location is chosen.
  // For one article it is a choice like the others.
  function noLocation() {
    if (forArticle) {
      return { draw() {}, el: van === NO_LOC ? null : h('button', { class: 'choice', 'data-t': 'geen-locatie', onclick: () => choose(NO_LOC) }, 'Geen locatie') };
    }
    const sub = h('span', { class: 'b' });
    const el = h('button', { class: 'card switch', role: 'switch', 'data-t': 'geen-locatie', onclick: () => {
      cfg.setLocatie(countsWithout() ? (cfg.getRecent()[0] || '') : NO_LOC);
      render();
    } }, h('span', { class: 'grow' }, h('span', { class: 'a' }, 'Geen locatie'), sub), h('span', { class: 'knob', 'aria-hidden': 'true' }));
    return { el, draw() {
      const on = countsWithout();
      el.setAttribute('aria-checked', String(on));
      sub.textContent = on ? 'Staat aan: je telt zonder locatie' : 'Tel zonder locatie in te vullen';
    } };
  }

  function render() {
    const code = formatLoc(st);
    letter.textContent = st.letter;
    values.forEach((el, i) => {
      const v = st.parts[i] === null ? '––' : String(st.parts[i]).padStart(2, '0');
      el.textContent = v;
      el.setAttribute('aria-label', (v === '––' ? 'leeg' : v) + ', nummer typen');
      el.classList.toggle('empty', st.parts[i] === null);
    });
    chosen.textContent = code;
    const after = nextLoc(code);
    next.disabled = !after;
    next.textContent = after ? 'Volgende vak: ' + after : 'Dit is het laatste vak';
    none.draw();
    if (countsWithout()) bar.button({ text: 'Tel zonder locatie', key: 'gebruik-geen', primary: true, onclick: () => choose(NO_LOC) });
    else bar.button({ text: 'Gebruik deze locatie', key: 'gebruik', primary: true, disabled: code === van, onclick: () => choose(code) });
  }
  render();
}
