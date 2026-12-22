// Choosing the location where is being counted: SHOWROOM, WERKPLAATS, a warehouse compartment or none.

import { h, promptDialog, fill, locLabel, toast } from '../ui.js';
import * as cfg from '../config.js';
import { parseLoc, formatLoc, nextLoc, normLoc, SHOWROOM, WERKPLAATS, NO_LOC } from '../loc.js';
import { article, moveCount } from '../store.js';
import { go } from '../nav.js';

export function mount(root, route) {
  // "pick" mode: an extra location for one article, the current location stays as it is
  // "verplaats" mode: the new location for what was counted at one location of an article
  const mode = route.query.get('voor');
  const forArticle = mode === 'artikel' || mode === 'verplaats' ? route.query.get('id') : null;
  const van = mode === 'verplaats' ? normLoc(route.query.get('van')) : '';
  const current = cfg.getLocatie();
  const recent = cfg.getRecent().filter((l) => l !== current);
  const start = parseLoc(current) || [van, ...recent].map(parseLoc).find(Boolean) || { letter: 'A', parts: [1, 1, 1, 1] };
  const st = { letter: start.letter, parts: start.parts.slice() };

  const el = h('div', { class: 'screen' });
  fill(root, el);

  function choose(loc) {
    if (van) {
      const a = article(forArticle);
      if (a && loc !== van) { moveCount(a, van, loc); toast('Locatie gewijzigd: ' + locLabel(loc)); }
      go(`artikel/${encodeURIComponent(forArticle)}`, { replace: true });
      return;
    }
    if (forArticle) { go(`artikel/${encodeURIComponent(forArticle)}?loc=${encodeURIComponent(loc)}`, { replace: true }); return; }
    cfg.setLocatie(loc);
    go('scan', { replace: true });
  }

  function step(i, d) {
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
      value: st.parts[i] === null ? '' : String(st.parts[i]).padStart(2, '0'),
      ok: 'OK', maxLength: 2,
    });
    if (v === null) return;
    if (v === '' && i === 3) st.parts[3] = null;
    else if (/^\d{1,2}$/.test(v)) st.parts[i] = Number(v);
    render();
  }

  // Counting without a location: a switch that stays on until it is switched off (or a location is chosen).
  function noLocSwitch() {
    const on = cfg.getLocatie() === NO_LOC;
    return h('button', { class: 'card switch' + (on ? ' on' : ''), role: 'switch', 'aria-checked': String(on), 'data-t': 'geen-locatie', onclick: () => {
      cfg.setLocatie(on ? (cfg.getRecent()[0] || '') : NO_LOC);
      render();
    } },
    h('span', { class: 'grow' }, h('span', { class: 'title' }, 'Geen locatie'), h('span', { class: 'small muted' }, on ? 'Staat aan: je telt zonder locatie' : 'Tel zonder locatie, tot je dit uitzet')),
    h('span', { class: 'knob', 'aria-hidden': 'true' }));
  }

  function render() {
    const noLoc = !forArticle && cfg.getLocatie() === NO_LOC;
    const code = formatLoc(st);
    const next = nextLoc(code);
    const part = (i) => h('div', { class: 'part' },
      h('button', { class: 'sq', 'aria-label': 'Hoger', 'data-t': 'plus-' + i, onclick: () => step(i, 1) }, '+'),
      h('button', { class: 'val' + (st.parts[i] === null ? ' empty' : ''), 'data-t': 'deel-' + i, 'aria-label': 'Nummer typen', onclick: () => type(i) },
        st.parts[i] === null ? '––' : String(st.parts[i]).padStart(2, '0')),
      h('button', { class: 'sq', 'aria-label': 'Lager', 'data-t': 'min-' + i, onclick: () => step(i, -1) }, '−'));
    const sep = () => h('div', { class: 'sep' }, '.');

    fill(el, 
      h('div', { class: 'row between end' },
        h('div', null,
          h('h1', null, van ? 'Locatie wijzigen' : forArticle ? 'Locatie toevoegen' : 'Locatie kiezen'),
          h('p', { class: 'sub', 'data-t': 'uitleg' }, van ? `Nu: ${locLabel(van)}. Kies waar het ligt` : forArticle ? 'Kies de plek waar dit artikel ook ligt' : 'De locatie blijft staan tot je een andere kiest')),
        cfg.getLocatie() || forArticle ? h('button', { class: 'link', onclick: () => history.back() }, 'Terug') : null),
      h('div', { class: 'row gap8' },
        h('button', { class: 'btn tall', 'data-t': 'showroom', onclick: () => choose(SHOWROOM) }, 'SHOWROOM'),
        h('button', { class: 'btn tall', 'data-t': 'werkplaats', onclick: () => choose(WERKPLAATS) }, 'WERKPLAATS')),
      forArticle ? (van === NO_LOC ? null : h('button', { class: 'btn', 'data-t': 'geen-locatie', onclick: () => choose(NO_LOC) }, 'Geen locatie')) : noLocSwitch(),
      h('div', { class: 'card col gap16' },
        h('div', { class: 'title' }, 'Magazijn'),
        h('div', { class: 'stepper' },
          h('button', { class: 'letter', 'data-t': 'letter', 'aria-label': 'Wissel tussen A en B', onclick: () => { st.letter = st.letter === 'A' ? 'B' : 'A'; render(); } }, st.letter),
          sep(), part(0), sep(), part(1), sep(), part(2), sep(), part(3)),
        h('div', { class: 'small muted', style: 'font-size:14px' }, 'Gekozen: ', h('strong', { style: 'color:var(--ink)', 'data-t': 'gekozen' }, code),
          ' · tik op de letter voor A of B'),
        next ? h('button', { class: 'btn', 'data-t': 'volgende', onclick: () => { Object.assign(st, parseLoc(next)); render(); } }, 'Volgende vak: ' + next) : null),
      recent.length ? h('div', { class: 'card col gap10' },
        h('div', { class: 'title' }, 'Laatst gebruikt'),
        h('div', { class: 'row gap8 wrap' },
          recent.slice(0, 6).map((l) => h('button', { class: 'btn auto compact', style: 'min-height:48px', 'data-t': 'recent', onclick: () => choose(l) }, l)))) : null,
      h('div', { class: 'spacer' }),
      noLoc ? h('button', { class: 'btn primary', 'data-t': 'gebruik-geen', onclick: () => choose(NO_LOC) }, 'Tel zonder locatie') : null,
      h('button', { class: 'btn' + (noLoc ? '' : ' primary'), 'data-t': 'gebruik', disabled: code === van, onclick: () => choose(code) }, 'Gebruik ' + code),
    );
  }

  render();
}
