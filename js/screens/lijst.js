// List of all articles with search and filters. Only the rows in view exist in the page, so the
// list stays smooth with thousands of articles.

import { h, clear, nf, locLabel, dialogOpen, fill, put } from '../ui.js';
import { S, subscribe, statusOf, totalOf, locsOf, takesPart } from '../store.js';
import { listenForScanner } from '../wedge.js';
import { go, setPendingScan } from '../nav.js';
import { systeem } from '../config.js';

const ROW = 78;       // height of one row including the gap below it
const EXTRA = 6;      // rows drawn above and below what is visible

// what the person was looking at survives a visit to an article
const keep = { q: '', filter: 'alles', top: 0 };

const FILTERS = [['alles', 'Alles'], ['niet', 'Niet geteld'], ['bezig', 'Bezig'], ['geteld', 'Geteld']];
const STATUS = { niet: 'Niet geteld', bezig: 'Bezig', geteld: 'Geteld' };

export function mount(root, route) {
  const preset = route.query.get('filter');
  if (preset && FILTERS.some(([k]) => k === preset)) { keep.filter = preset; keep.q = ''; keep.top = 0; }

  let rows = [];
  let frame = 0;

  const search = h('input', {
    id: 'zoek', class: 'field mt', type: 'search', value: keep.q, 'data-t': 'zoek',
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search',
    oninput: () => { keep.q = search.value; keep.top = 0; list.scrollTop = 0; refresh(); },
  });
  const chips = h('div', { class: 'chips' });
  const inner = h('div', { class: 'inner' });
  const list = h('div', { class: 'vlist', 'data-t': 'lijst', onscroll: () => { keep.top = list.scrollTop; schedule(); } }, inner);

  fill(root, h('div', { class: 'screen fixed' },
    h('div', { class: 'row' },
      h('a', { class: 'link', href: '#/' }, 'Terug'),
      h('h1', { class: 'small' }, 'Alle artikelen')),
    h('div', null, h('label', { class: 'label', for: 'zoek' }, 'Zoek op naam, artikelnummer of barcode'), search),
    chips,
    list,
    h('p', { class: 'foot' }, 'Groen is geteld, oranje is bezig, wit is nog niet geteld'),
  ));

  function refresh() {
    const words = keep.q.toLowerCase().split(/\s+/).filter(Boolean);
    const count = { alles: 0, niet: 0, bezig: 0, geteld: 0 };
    rows = [];
    for (const a of S.articles) {
      // above the threshold: not part of the count, only shown when searched for
      if (!words.length && !takesPart(a)) continue;
      let ok = true;
      for (const w of words) if (!a.hay.includes(w)) { ok = false; break; }
      if (!ok) continue;
      const st = statusOf(a.id);
      count.alles++;
      count[st]++;
      if (keep.filter === 'alles' || keep.filter === st) rows.push(a);
    }
    fill(chips, FILTERS.map(([key, label]) => h('button', {
      class: 'chip' + (keep.filter === key ? ' on' : ''), 'data-t': 'filter-' + key, 'aria-pressed': String(keep.filter === key),
      onclick: () => { keep.filter = key; keep.top = 0; list.scrollTop = 0; refresh(); },
    }, label, h('span', { class: 'c', 'data-t': 'aantal-' + key }, nf(count[key])))));
    inner.style.height = Math.max(rows.length * ROW - 8, 0) + 'px';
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
        S.articles.length ? 'Geen artikelen gevonden' : 'De artikelen zijn nog niet geladen'));
      return;
    }
    for (let i = first; i < last; i++) put(inner, row(rows[i], i));
  }

  function row(a, i) {
    const st = statusOf(a.id);
    const locs = locsOf(a.id).filter(([, v]) => v > 0).map(([l]) => locLabel(l));
    // Second line: number and variant may be shortened with "…", the location never is. Two
    // locations fit on a phone; with more the row says how many more (the article screen has all).
    const lead = [a.artnr, a.variant];
    let tail = '';
    if (!takesPart(a)) lead.push('Telt niet mee (boven de drempel)');
    else if (st === 'niet') tail = `in ${systeem()}: ` + nf(a.voorraad);
    else if (locs.length) tail = locs.slice(0, 2).join(', ') + (locs.length > 2 ? ` +${locs.length - 2}` : '');
    else tail = 'niets gevonden';
    const leadText = lead.filter(Boolean).join(' · ');
    const el = h('a', { class: 'item ' + st, href: '#/artikel/' + encodeURIComponent(a.id), 'data-t': 'rij', 'data-id': a.id, 'data-status': st },
      h('div', { class: 'grow' },
        h('div', { class: 'nm' }, a.naam),
        h('div', { class: 'sb' },
          leadText ? h('span', { class: 'cut', 'data-t': 'rij-kop' }, leadText) : null,
          leadText && tail ? h('span', { class: 'dot-sep', 'aria-hidden': 'true' }, '·') : null,
          tail ? h('span', { class: 'keep', 'data-t': 'rij-plek' }, tail) : null)),
      h('div', { class: 'rt' },
        h('div', { class: 'n' }, st === 'niet' ? '—' : nf(totalOf(a.id))),
        h('div', { class: 'st' }, STATUS[st])));
    el.style.top = i * ROW + 'px';
    return el;
  }

  // A Bluetooth scan while the list is open counts just like a scan on the scan screen.
  const stopWedge = listenForScanner((code) => { setPendingScan(code); go('scan'); }, () => !dialogOpen());
  const unsub = subscribe(refresh);
  const onResize = () => schedule();
  window.addEventListener('resize', onResize);

  refresh();
  list.scrollTop = keep.top;
  draw();

  return () => { stopWedge(); unsub(); window.removeEventListener('resize', onResize); cancelAnimationFrame(frame); };
}
