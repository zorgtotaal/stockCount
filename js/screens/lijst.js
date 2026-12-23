// List of all articles with search and filters. Only the rows in view exist in the page, so the
// list stays smooth with thousands of articles.
//
// A long press on a row starts selecting: the rows get a tick box, the filters give way to "Selecteer
// alle N gevonden" and the button at the bottom asks what to do with the selected articles. Nothing
// moves, and leaving (Annuleer, or back) changes nothing.

import { h, nf, locLabel, plural, dialogOpen, closeSheets, fill, put, toast } from '../ui.js';
import { icon } from '../icons.js';
import { S, subscribe, article, countOf, statusOf, stats, totalOf, locsOf, takesPart } from '../store.js';
import { manyActions } from '../acties.js';
import { bottomBar, frame as screenFrame, heading, PILL, topBar } from '../parts.js';
import { selectGestures } from '../selectie.js';
import { listenForScanner } from '../wedge.js';
import { cameFrom, closeLayer, go, goBack, openLayer, setPendingScan } from '../nav.js';
import { getLocatie, systeemKop } from '../config.js';
import { unlockAudio } from '../sound.js';

const ROW = 76;       // height of one row
const EXTRA = 6;      // rows drawn above and below what is visible

// what the person was looking at survives a visit to an article
const keep = { q: '', filter: 'alles', top: 0 };

const FILTERS = [['alles', 'Alles'], ['niet', 'Niet geteld'], ['bezig', 'Bezig'], ['geteld', 'Afgerond'], ['uit', 'Telt niet mee']];

export function mount(root, route) {
  const preset = route.query.get('filter');
  if (preset && cameFrom() !== 'artikel' && FILTERS.some(([k]) => k === preset)) { keep.filter = preset; keep.q = ''; keep.top = 0; }

  let rows = [];
  let frame = 0;
  const drawn = new Map();   // id -> row in the page
  let selected = null;       // ids of the ticked articles while selecting, else null
  let run = null;            // the drag that is going on: {base, on, from, to}
  let done = null;           // what was just done with a selection: {text, undo}

  const bar = bottomBar({ reserve: false });
  const search = h('input', {
    id: 'zoek', class: 'field', type: 'search', value: keep.q, placeholder: 'Naam, artikelnummer of barcode', 'aria-label': 'Zoek op naam, artikelnummer of barcode', 'data-t': 'zoek',
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search',
    oninput: () => { keep.q = search.value; keep.top = 0; list.scrollTop = 0; refresh(); },
    onkeydown: (e) => { if (e.key === 'Enter') search.blur(); },
  });
  const filters = FILTERS.map(([key, label]) => h('button', {
    class: 'filter', 'data-t': 'filter-' + key, onclick: () => { keep.filter = key; keep.top = 0; list.scrollTop = 0; refresh(); showFilter(); },
  }, label));
  const filterBar = h('div', { class: 'filters scroll', role: 'group', 'aria-label': 'Filter' }, filters);
  const all = h('button', { class: 'choice all', 'data-t': 'selecteer-alle', onclick: toggleAll });
  const picked = h('div', { class: 'picked', role: 'status', 'data-t': 'geselecteerd' });
  const top = topBar({ back: 'Start' });
  const selBar = h('div', { class: 'topbar' }, h('button', { class: 'back stop', 'data-t': 'annuleer', onclick: () => stopSelecting(true) }, 'Annuleer'), picked);
  const strip = h('div', { class: 'strip', 'aria-hidden': 'true', 'data-t': 'vakjes' });
  const inner = h('div', { class: 'inner' }, strip);
  const list = h('div', { class: 'card flush vlist', 'data-t': 'lijst', onscroll: () => { keep.top = list.scrollTop; schedule(); } }, inner);

  const el = screenFrame(bar, [
    top,
    selBar,
    heading('Alle artikelen', ''),
    h('div', { class: 'search' }, icon('search'), search),
    filterBar,
    all,
    list,
  ]);
  el.classList.add('fixed');
  fill(root, el);
  const sub = el.querySelector('[data-t=uitleg]');

  function refresh() {
    const words = keep.q.toLowerCase().split(/\s+/).filter(Boolean);
    rows = [];
    for (const a of S.articles) {
      const st = statusOf(a.id);
      // above the threshold: not part of the count, only shown when searched for
      if (!words.length && !takesPart(a) && st !== 'uit') continue;
      let ok = true;
      for (const w of words) if (!a.hay.includes(w)) { ok = false; break; }
      if (!ok) continue;
      if (keep.filter === 'alles' || keep.filter === st) rows.push(a);
    }
    filters.forEach((b, i) => b.setAttribute('aria-pressed', String(FILTERS[i][0] === keep.filter)));
    const st = stats();
    sub.textContent = words.length || keep.filter !== 'alles' || selected ? `${nf(rows.length)} gevonden`
      : `${nf(st.geteld)} van ${nf(st.totaal)} afgerond` + (st.uit ? ` · ${nf(st.uit)} ${plural(st.uit, 'telt', 'tellen')} niet mee` : '');
    inner.style.height = rows.length * ROW + 'px';
    drawBars();
    draw();
  }

  /** The top line, the line above the list and the bottom button: for looking or for selecting. */
  function drawBars() {
    top.hidden = filterBar.hidden = !!selected;
    selBar.hidden = all.hidden = strip.hidden = !selected;
    if (!selected) {
      bar.message(done ? { text: done.text, icon: 'check', action: done.undo ? { text: 'Ongedaan maken', key: 'ongedaan', onclick: undo } : null } : null);
      bar.button({ text: 'Scannen', key: 'scannen', primary: true, onclick: () => { unlockAudio(); if (getLocatie()) goBack('scan', { push: true }); else go('locatie'); } });
      return;
    }
    const n = selected.size;
    picked.textContent = `${nf(n)} geselecteerd`;
    all.textContent = allPicked() ? 'Niets selecteren' : `Selecteer alle ${nf(rows.length)} gevonden`;
    all.disabled = !rows.length;
    bar.message(null);
    bar.button({ text: n ? `Kies wat je met ${nf(n)} ${plural(n, 'artikel', 'artikelen')} doet` : 'Tik aan wat je wilt kiezen', key: 'kies-actie', primary: true, same: true, disabled: !n, onclick: choose });
  }

  /** The filter that is on is in view, with a piece of the one before it. */
  function showFilter() {
    const i = FILTERS.findIndex(([k]) => k === keep.filter);
    filterBar.scrollLeft = i ? filters[i].offsetLeft - filters[0].offsetLeft - 40 : 0;
  }

  // ---------- selecting ----------

  const allPicked = () => rows.length > 0 && rows.every((a) => selected.has(a.id));

  function startSelecting() {
    if (selected) return;
    search.blur();
    selected = new Set();
    done = null;
    openLayer(() => { closeSheets(); stopSelecting(false); });
  }
  /** back: also take the extra step out of the history. */
  function stopSelecting(back) {
    if (!selected) return;
    selected = null;
    run = null;
    closeLayer(back);
    refresh();
  }

  function toggle(id) {
    if (!selected.delete(id)) selected.add(id);
    drawBars();
    draw();
  }
  function toggleAll() {
    if (allPicked()) selected.clear(); else for (const a of rows) selected.add(a.id);
    drawBars();
    draw();
  }

  const endGestures = selectGestures({
    list, strip,
    active: () => !!selected,
    rowAt: (y, clamp) => {
      const i = Math.floor((y - list.getBoundingClientRect().top - list.clientTop + list.scrollTop) / ROW);
      return clamp ? Math.max(0, Math.min(rows.length - 1, i)) : i >= 0 && i < rows.length ? i : -1;
    },
    start(i) {
      const entering = !selected;
      startSelecting();
      run = { base: new Set(selected), on: !selected.has(rows[i].id), from: i, to: i };
      extend(i);
      if (entering) refresh();
    },
    move: (i) => { if (selected && run && i !== run.to) extend(i); },
  });
  /** The rows from where the drag began up to here get ticked (or unticked); going back takes that back. */
  function extend(i) {
    const lo = Math.min(run.from, run.to, i);
    const hi = Math.max(run.from, run.to, i);
    run.to = i;
    for (let j = lo; j <= hi && j < rows.length; j++) {
      const { id } = rows[j];
      const inside = j >= Math.min(run.from, i) && j <= Math.max(run.from, i);
      if (inside ? run.on : run.base.has(id)) selected.add(id); else selected.delete(id);
    }
    drawBars();
    draw();
  }

  async function choose() {
    const list = [...selected].map(article).filter(Boolean);
    const r = list.length ? await manyActions(list) : null;
    if (!r) return;
    done = r;
    if (selected) stopSelecting(true); else refresh();
  }

  function undo() {
    const { undo: fn } = done;
    done = { text: 'Ongedaan gemaakt' };
    fn();
    refresh();
  }

  // ---------- rows ----------

  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; draw(); });
  }

  function draw() {
    const top = list.scrollTop;
    const height = list.clientHeight || 600;
    const first = Math.max(0, Math.floor(top / ROW) - EXTRA);
    const last = Math.min(rows.length, Math.ceil((top + height) / ROW) + EXTRA);
    const empty = inner.querySelector('.empty-list');
    if (empty) empty.remove();
    if (!rows.length) {
      for (const el of drawn.values()) el.remove();
      drawn.clear();
      put(inner, h('div', { class: 'empty-list', 'data-t': 'leeg' },
        S.articles.length ? 'Geen artikelen gevonden' : 'De artikelen zijn nog niet geladen',
        S.articles.length && keep.filter !== 'alles' ? h('button', { class: 'choice', 'data-t': 'zoek-alles', onclick: () => { keep.filter = 'alles'; refresh(); } }, 'Zoek in alle artikelen') : null));
      return;
    }
    // A row that stays in view keeps its element, so a finger that is on it is not lost.
    const seen = new Set();
    for (let i = first; i < last; i++) {
      const a = rows[i];
      seen.add(a.id);
      let el = drawn.get(a.id);
      if (!el) {
        el = h('a', { class: 'item', draggable: 'false', 'data-t': 'rij', 'data-id': a.id, onclick: (e) => { if (selected) { e.preventDefault(); toggle(a.id); } } });
        drawn.set(a.id, el);
      }
      fillRow(el, a);
      el.style.top = i * ROW + 'px';
      if (inner.children[i - first] !== el) inner.insertBefore(el, inner.children[i - first] || null);
    }
    for (const [id, el] of drawn) if (!seen.has(id)) { el.remove(); drawn.delete(id); }
  }

  function fillRow(el, a) {
    const st = statusOf(a.id);
    const c = countOf(a.id);
    const counted = !!c && c.counted;
    const locs = locsOf(a.id).filter(([, v]) => v > 0).map(([l]) => locLabel(l));
    // Second line: number (and variant when names are the same) may be shortened, the place never is. Only
    // with a tick box or "Telt niet mee" next to it a place that nobody counted at gives way: the line ends in dots.
    const lead = [a.artnr, a.sameName || !a.artnr ? a.variant : ''].filter(Boolean).join(' · ');
    const place = !takesPart(a) && st !== 'uit' ? 'boven de drempel'
      : !counted ? `${systeemKop()}: ${a.locatieSysteem || 'geen locatie'}`
        : !locs.length ? 'niets gevonden' : locs.length > 1 ? `${nf(locs.length)} locaties` : locs[0];
    const number = counted ? nf(totalOf(a.id)) : '–';
    const oneLine = st === 'uit' || (!!selected && !counted);
    const on = selected ? selected.has(a.id) : null;
    const sig = JSON.stringify([a.naam, lead, place, number, st, on]);
    if (el.dataset.sig === sig) return;
    el.dataset.sig = sig;
    el.dataset.status = st;
    if (selected) {
      el.removeAttribute('href');
      for (const [k, v] of [['role', 'checkbox'], ['tabindex', '0'], ['aria-checked', String(on)]]) el.setAttribute(k, v);
    } else {
      el.href = `#/artikel/${encodeURIComponent(a.id)}?van=lijst`;
      for (const k of ['role', 'tabindex', 'aria-checked']) el.removeAttribute(k);
    }
    fill(el,
      selected ? h('span', { class: 'box' }, on ? icon('check', 18) : null) : null,
      h('span', { class: 'grow' },
        h('span', { class: 'ln' }, h('span', { class: 'nm' }, a.naam), h('span', { class: 'n' }, number)),
        h('span', { class: 'ln' },
          h('span', { class: 'sb' }, oneLine ? h('span', { class: 'cut' }, [lead, place].filter(Boolean).join(' · '))
            : [lead ? h('span', { class: 'cut', 'data-t': 'rij-kop' }, lead) : null, h('span', { class: 'keep', 'data-t': 'rij-plek' }, (lead ? ' · ' : '') + place)]),
          st === 'niet' ? h('span', { class: 'plain' }, 'Niet geteld') : PILL[st]())),
      selected ? null : icon('right'));
  }

  // A Bluetooth scan while the list is open counts just like a scan on the scan screen.
  // While selecting it does nothing: no count, and nothing typed in the search field either.
  const stopWedge = listenForScanner((code) => {
    if (selected) { toast('Niet geteld: je bent aan het selecteren'); return; }
    setPendingScan(code);
    goBack('scan', { push: true });
  }, () => !dialogOpen());
  const unsub = subscribe(refresh);
  const onResize = () => schedule();
  window.addEventListener('resize', onResize);

  refresh();
  list.scrollTop = keep.top;
  draw();
  showFilter();

  return () => { closeLayer(false); endGestures(); stopWedge(); unsub(); window.removeEventListener('resize', onResize); cancelAnimationFrame(frame); };
}
