// List of all articles with search and filters. Only the rows in view exist in the page, so the
// list stays smooth with thousands of articles.

import { h, clear, nf, locLabel, dialogOpen, fill, put } from '../ui.js';
import { icon } from '../icons.js';
import { S, subscribe, statusOf, stats, totalOf, locsOf, takesPart } from '../store.js';
import { bottomBar, frame as screenFrame, heading, PILL, topBar } from '../parts.js';
import { listenForScanner } from '../wedge.js';
import { cameFrom, go, goBack, setPendingScan } from '../nav.js';
import { getLocatie, systeemKop } from '../config.js';
import { unlockAudio } from '../sound.js';

const ROW = 76;       // height of one row
const EXTRA = 6;      // rows drawn above and below what is visible

// what the person was looking at survives a visit to an article
const keep = { q: '', filter: 'alles', top: 0 };

const FILTERS = [['alles', 'Alles'], ['niet', 'Niet geteld'], ['bezig', 'Bezig'], ['geteld', 'Afgerond']];

export function mount(root, route) {
  const preset = route.query.get('filter');
  if (preset && cameFrom() !== 'artikel' && FILTERS.some(([k]) => k === preset)) { keep.filter = preset; keep.q = ''; keep.top = 0; }

  let rows = [];
  let frame = 0;

  const bar = bottomBar({ slot: false });
  const search = h('input', {
    id: 'zoek', class: 'field', type: 'search', value: keep.q, placeholder: 'Naam, artikelnummer of barcode', 'aria-label': 'Zoek op naam, artikelnummer of barcode', 'data-t': 'zoek',
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search',
    oninput: () => { keep.q = search.value; keep.top = 0; list.scrollTop = 0; refresh(); },
    onkeydown: (e) => { if (e.key === 'Enter') search.blur(); },
  });
  const filters = FILTERS.map(([key, label]) => h('button', {
    class: 'filter', 'data-t': 'filter-' + key, onclick: () => { keep.filter = key; keep.top = 0; list.scrollTop = 0; refresh(); },
  }, label));
  const inner = h('div', { class: 'inner' });
  const list = h('div', { class: 'card flush vlist', 'data-t': 'lijst', onscroll: () => { keep.top = list.scrollTop; schedule(); } }, inner);

  bar.button({ text: 'Scannen', key: 'scannen', primary: true, onclick: () => { unlockAudio(); if (getLocatie()) goBack('scan', { push: true }); else go('locatie'); } });
  const el = screenFrame(bar, [
    topBar({ back: 'Start' }),
    heading('Alle artikelen', ''),
    h('div', { class: 'search' }, icon('search'), search),
    h('div', { class: 'filters', role: 'group', 'aria-label': 'Filter' }, filters),
    list,
  ]);
  el.classList.add('fixed');
  fill(root, el);
  const sub = el.querySelector('[data-t=uitleg]');

  function refresh() {
    const words = keep.q.toLowerCase().split(/\s+/).filter(Boolean);
    rows = [];
    for (const a of S.articles) {
      // above the threshold: not part of the count, only shown when searched for
      if (!words.length && !takesPart(a)) continue;
      let ok = true;
      for (const w of words) if (!a.hay.includes(w)) { ok = false; break; }
      if (!ok) continue;
      const st = statusOf(a.id);
      if (keep.filter === 'alles' || keep.filter === st) rows.push(a);
    }
    filters.forEach((b, i) => b.setAttribute('aria-pressed', String(FILTERS[i][0] === keep.filter)));
    const st = stats();
    sub.textContent = words.length || keep.filter !== 'alles' ? `${nf(rows.length)} gevonden` : `${nf(st.geteld)} van ${nf(st.totaal)} afgerond`;
    inner.style.height = rows.length * ROW + 'px';
    draw();
  }

  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; draw(); });
  }

  function draw() {
    const top = list.scrollTop;
    const height = list.clientHeight || 600;
    const first = Math.max(0, Math.floor(top / ROW) - EXTRA);
    const last = Math.min(rows.length, Math.ceil((top + height) / ROW) + EXTRA);
    clear(inner);
    if (!rows.length) {
      put(inner, h('div', { class: 'empty-list', 'data-t': 'leeg' },
        S.articles.length ? 'Geen artikelen gevonden' : 'De artikelen zijn nog niet geladen',
        S.articles.length && keep.filter !== 'alles' ? h('button', { class: 'choice', 'data-t': 'zoek-alles', onclick: () => { keep.filter = 'alles'; refresh(); } }, 'Zoek in alle artikelen') : null));
      return;
    }
    for (let i = first; i < last; i++) put(inner, row(rows[i], i));
  }

  function row(a, i) {
    const st = statusOf(a.id);
    const locs = locsOf(a.id).filter(([, v]) => v > 0).map(([l]) => locLabel(l));
    // Second line: number (and variant when names are the same) may be shortened, the place never is.
    const lead = [a.artnr, a.sameName || !a.artnr ? a.variant : ''].filter(Boolean).join(' · ');
    const place = !takesPart(a) ? 'telt niet mee'
      : st === 'niet' ? `${systeemKop()}: ${a.locatieSysteem || 'geen locatie'}`
        : !locs.length ? 'niets gevonden' : locs.length > 1 ? `${nf(locs.length)} locaties` : locs[0];
    const el = h('a', { class: 'item', href: `#/artikel/${encodeURIComponent(a.id)}?van=lijst`, 'data-t': 'rij', 'data-id': a.id, 'data-status': st },
      h('span', { class: 'grow' },
        h('span', { class: 'ln' }, h('span', { class: 'nm' }, a.naam), h('span', { class: 'n' }, st === 'niet' ? '–' : nf(totalOf(a.id)))),
        h('span', { class: 'ln' },
          h('span', { class: 'sb' }, lead ? h('span', { class: 'cut', 'data-t': 'rij-kop' }, lead) : null, h('span', { class: 'keep', 'data-t': 'rij-plek' }, (lead ? ' · ' : '') + place)),
          st === 'niet' ? h('span', { class: 'plain' }, 'Niet geteld') : PILL[st]())),
      icon('right'));
    el.style.top = i * ROW + 'px';
    return el;
  }

  // A Bluetooth scan while the list is open counts just like a scan on the scan screen.
  const stopWedge = listenForScanner((code) => { setPendingScan(code); goBack('scan', { push: true }); }, () => !dialogOpen());
  const unsub = subscribe(refresh);
  const onResize = () => schedule();
  window.addEventListener('resize', onResize);

  refresh();
  list.scrollTop = keep.top;
  draw();

  return () => { stopWedge(); unsub(); window.removeEventListener('resize', onResize); cancelAnimationFrame(frame); };
}
