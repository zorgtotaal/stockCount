// "Controle en versturen" and "Telling afsluiten".
//
// Both work the same way: ask the API for a preview (made in the background, polled), show it,
// and only after an explicit confirmation send it. Sending goes in batches: the app keeps asking
// for the next batch until the API says it is done. The run that is being sent is remembered on
// the phone, so a reload or a lost connection continues where it stopped.

import { h, nf, hhmm, toast, confirmDialog, alertDialog, plural, locLabel, fill } from '../ui.js';
import { api, ApiError, errorText } from '../api.js';
import * as cfg from '../config.js';
import {
  subscribe, article, drempel, saveDrempel, stats, pendingCount, flushAll, pull, unknownList,
  bezigArticles, setKlaar, neutralColumn,
} from '../store.js';
import { makeXlsx, download } from '../xlsx.js';
import { icon } from '../icons.js';
import { bottomBar, frame, heading, topBar } from '../parts.js';
import { goBack } from '../nav.js';

const POLL_MS = 3000;
const PAGE = 200;                 // table rows shown at once
const PREVIEW_VALID_MS = 30 * 60 * 1000;
const AUTO_RESUME_MS = 10 * 60 * 1000;
const KEY = (soort) => 'vt.run.' + soort;

// ---------- the two flows (kept outside the screen, so they go on when another screen is open) ----------

const flows = {};
let onChange = null; // set by the mounted screen

function flow(soort) {
  if (!flows[soort]) {
    flows[soort] = {
      soort, fase: 'start',   // start | controle | voorbeeld | versturen | onderbroken | resultaat
      runId: '', token: 0, run: null, rows: [], telling: {}, progress: null, log: [],
      error: '', warn: '', filter: 'alles', limit: PAGE, checked: false, at: 0,
    };
  }
  return flows[soort];
}

function changed(f) {
  try {
    if (['controle', 'voorbeeld', 'versturen', 'onderbroken'].includes(f.fase)) {
      localStorage.setItem(KEY(f.soort), JSON.stringify({ fase: f.fase, runId: f.runId, at: f.at, progress: f.progress }));
    } else {
      localStorage.removeItem(KEY(f.soort));
    }
  } catch (e) { /* ignore */ }
  if (onChange) onChange();
}

function reset(f, error = '') {
  f.token++;
  Object.assign(f, { fase: 'start', runId: '', run: null, rows: [], telling: {}, progress: null, log: [], error, warn: '', filter: 'alles', limit: PAGE, checked: false });
  changed(f);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const toObjects = (kolommen, rijen) => { const names = (kolommen || []).map(neutralColumn); return (rijen || []).map((r) => Object.fromEntries(names.map((k, i) => [k, r[i]]))); };
const int = (v) => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v));

/** Is any send running or waiting to be continued? (used for the warning before leaving the page) */
export const sending = () => Object.values(flows).some((f) => f.fase === 'versturen');

/** Called once at start-up: pick up a preview or send that was going on before a reload. */
export function resumeRuns() {
  let open = '';
  for (const soort of ['telling', 'afsluiten']) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY(soort))); } catch (e) { /* ignore */ }
    if (!saved || !saved.runId) continue;
    const f = flow(soort);
    const age = Date.now() - (saved.at || 0);
    Object.assign(f, { runId: saved.runId, at: saved.at || 0, progress: saved.progress || null });
    if (saved.fase === 'versturen' || saved.fase === 'onderbroken') {
      open = soort;
      if (saved.fase === 'versturen' && age < AUTO_RESUME_MS) { f.fase = 'versturen'; sendLoop(f); } else { f.fase = 'onderbroken'; changed(f); }
    } else if (age < PREVIEW_VALID_MS) {
      f.fase = 'controle';
      pollPreview(f);
    } else {
      reset(f);
    }
  }
  return open; // the screen to open, when a send was interrupted
}

async function startPreview(f) {
  const token = ++f.token;
  Object.assign(f, { fase: 'controle', run: null, rows: [], error: '', warn: '', progress: null, log: [], checked: false, at: Date.now() });
  changed(f);
  try {
    // counts that are still on this phone are not in the preview: send them first
    if (pendingCount() > 0) await flushAll();
    if (pendingCount() > 0) throw new ApiError('verbinding');
    const r = await api.controle(f.soort, cfg.getNaam());
    if (token !== f.token) return;
    f.runId = r.run_id;
    changed(f);
    pollPreview(f);
  } catch (e) {
    if (token === f.token) reset(f, pendingCount() > 0
      ? `Er ${plural(pendingCount(), 'wacht', 'wachten')} nog ${nf(pendingCount())} ${plural(pendingCount(), 'telling', 'tellingen')} op verbinding op deze telefoon. Die moeten eerst opgeslagen zijn.`
      : errorText(e));
  }
}

async function pollPreview(f) {
  const token = ++f.token;
  for (;;) {
    try {
      const r = await api.run(f.runId);
      if (token !== f.token) return;
      f.run = r.run || null;
      f.warn = '';
      const status = f.run && f.run.status;
      if (status === 'klaar') break;
      if (status === 'fout') { reset(f, 'De controle is mislukt. Probeer het opnieuw.'); return; }
    } catch (e) {
      if (token !== f.token) return;
      if (e instanceof ApiError && e.kind === 'verbinding') f.warn = 'Geen verbinding, opnieuw proberen…';
      else { reset(f, errorText(e)); return; }
    }
    changed(f);
    await sleep(POLL_MS);
    if (token !== f.token) return;
  }
  try {
    const r = await api.controleRijen(f.runId);
    if (token !== f.token) return;
    f.rows = toObjects(r.kolommen, r.rijen);
    f.telling = r.telling || {};
    f.fase = 'voorbeeld';
    f.filter = 'alles';
    f.limit = PAGE;
    changed(f);
  } catch (e) {
    if (token === f.token) reset(f, errorText(e));
  }
}

async function sendLoop(f) {
  const token = ++f.token;
  f.fase = 'versturen';
  f.warn = '';
  f.error = '';
  f.at = Date.now();
  changed(f);
  let wait = 2000;
  for (;;) {
    try {
      const r = await api.versturen(f.runId, cfg.getNaam());
      if (token !== f.token) return;
      const before = f.progress ? f.progress.gedaan : -1;
      f.progress = { totaal: int(r.totaal) || 0, gedaan: int(r.gedaan) || 0, ok: int(r.ok_aantal) || 0, afwijking: int(r.afwijking) || 0, fout: int(r.fout) || 0, overgeslagen: int(r.overgeslagen) || 0 };
      f.at = Date.now();
      f.warn = '';
      wait = 2000;
      if (r.status === 'klaar') break;
      changed(f);
      // No step forward (for instance another call for this run is still being handled): wait a
      // moment instead of asking again at once.
      if (f.progress.gedaan <= before) { await sleep(2000); if (token !== f.token) return; }
    } catch (e) {
      if (token !== f.token) return;
      const temporary = e instanceof ApiError && (e.kind === 'verbinding' || (e.kind === 'api' && e.code.startsWith('http')));
      if (!temporary) {
        // refused by the API: nothing more is sent from here
        if (e instanceof ApiError && e.code === 'verlopen' && !f.progress) { reset(f, errorText(e)); return; }
        f.fase = f.progress ? 'onderbroken' : 'voorbeeld';
        f.error = errorText(e);
        if (!f.rows.length && f.fase === 'voorbeeld') { reset(f, errorText(e)); return; }
        changed(f);
        return;
      }
      f.warn = (e.kind === 'verbinding' ? 'Geen verbinding' : 'De server gaf een fout') + '. Het versturen gaat vanzelf verder…';
      changed(f);
      await sleep(wait);
      wait = Math.min(30000, wait * 2);
      if (token !== f.token) return;
    }
  }
  await loadResult(f, token);
}

async function loadResult(f, token) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await api.synclog(f.runId);
      if (token !== f.token) return;
      f.log = toObjects(r.kolommen, r.rijen);
      f.fase = 'resultaat';
      f.warn = '';
      changed(f);
      pull();
      return;
    } catch (e) {
      if (token !== f.token) return;
      f.warn = 'Alles is verstuurd. Het resultaat ophalen lukt nog niet, opnieuw proberen…';
      changed(f);
      await sleep(Math.min(30000, 3000 * (attempt + 1)));
      if (token !== f.token) return;
    }
  }
}

window.addEventListener('beforeunload', (e) => { if (sending()) { e.preventDefault(); e.returnValue = ''; } });

// ---------- helpers for showing rows ----------

const ORDER = { wijzigen: 0, overgeslagen: 2, 'telt niet mee': 3, uitgesloten: 4, 'al verstuurd': 5, klopt: 6 };
const needsWork = (r) => r.actie === 'wijzigen' || r.locatie_actie === 'wijzigen';
const rank = (r) => (needsWork(r) ? (r.actie === 'wijzigen' ? 0 : 1) : ORDER[r.actie] ?? 7);

function artnrOf(r) {
  if (r.artikelnummer) return String(r.artikelnummer);
  const a = article(r.option_id);
  return a ? a.artnr : '';
}
const artikelText = (r) => [r.naam, r.variant].filter(Boolean).join(' · ');
const shortTime = (r) => (r.geteld_op ? hhmm(r.geteld_op) : '');

function sendLabel(stock, labels) {
  const a = stock ? `${nf(stock)} ${plural(stock, 'voorraadwijziging', 'voorraadwijzigingen')}` : '';
  const b = labels ? `${nf(labels)} ${plural(labels, 'locatie', 'locaties')}` : '';
  return [a, b].filter(Boolean).join(' en ');
}

function td(label, value, cls = '') {
  const v = value === null || value === undefined ? '' : value;
  return h('td', { class: cls + (v === '' ? ' leeg' : ''), 'data-l': label }, v);
}

function progressCard(text, p, warn) {
  const barFill = h('div');
  barFill.style.width = (p && p.totaal ? Math.round((p.gedaan / p.totaal) * 100) : 0) + '%';
  return h('div', { class: 'card col gap12', 'data-t': 'voortgang' },
    h('div', { class: 'row' }, h('div', { class: 'spin' }), h('div', { class: 'progress-line', 'data-t': 'voortgang-tekst' }, text)),
    p ? h('div', { class: 'bar' }, barFill) : null,
    warn ? h('div', { class: 'small', style: 'color:var(--orange-ink)' }, warn) : null);
}

const tile = (cls, n, t, key) => h('div', { class: 'tile ' + cls, 'data-t': 'tegel-' + key }, h('div', { class: 'n' }, nf(n)), h('div', { class: 't' }, t));

function fileDate() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

// ---------- result of a send (same for both screens) ----------

const worst = (r) => {
  const all = [r.resultaat, r.locatie_resultaat].filter(Boolean);
  for (const k of ['FOUT', 'AFWIJKING', 'OVERGESLAGEN']) if (all.includes(k)) return k;
  return all.length ? 'OK' : '';
};

const againButton = (f, again) => ({ text: f.soort === 'telling' ? 'Nieuwe controle maken' : 'Sluiten', key: 'opnieuw', onclick: again });
const resumeButton = (f) => ({ text: 'Ga verder met versturen', key: 'verder', primary: true, onclick: () => sendLoop(f) });

function resultView(f) {
  const count = { OK: 0, AFWIJKING: 0, FOUT: 0, OVERGESLAGEN: 0 };
  for (const r of f.log) { const w = worst(r); if (w in count) count[w]++; }
  const order = { FOUT: 0, AFWIJKING: 1, OVERGESLAGEN: 2, OK: 3 };
  const rows = f.log.slice().sort((a, b) => (order[worst(a)] ?? 4) - (order[worst(b)] ?? 4));
  const headers = ['Art.nr.', 'Artikel', 'Voor', 'Verzonden', 'Na', 'Resultaat', 'Locatie verzonden', 'Locatie resultaat', 'Melding'];
  const values = (r) => [artnrOf(r), String(r.naam ?? ''), int(r.voor) ?? '', int(r.verzonden) ?? '', int(r.na) ?? '', String(r.resultaat ?? ''), String(r.locatie_verzonden ?? ''), String(r.locatie_resultaat ?? ''), String(r.melding ?? '')];
  const bad = count.AFWIJKING + count.FOUT;
  return [
    h('div', { class: 'card ' + (bad ? 'warn' : ''), 'data-t': 'resultaat' },
      h('div', { class: 'title' }, bad
        ? `Verstuurd, maar ${nf(bad)} ${plural(bad, 'regel klopt', 'regels kloppen')} niet. Kijk die na in ${cfg.systeem()}`
        : 'Alles is verstuurd en teruggelezen')),
    h('div', { class: 'tiles' },
      tile('green', count.OK, 'OK', 'ok'), tile(count.AFWIJKING ? 'orange' : '', count.AFWIJKING, 'Afwijking', 'afwijking'),
      tile(count.FOUT ? 'red' : '', count.FOUT, 'Fout', 'fout'), tile('', count.OVERGESLAGEN, 'Overgeslagen', 'overgeslagen')),
    h('div', { class: 'card flush' },
      h('table', { class: 'tbl', 'data-t': 'resultaat-tabel' },
        h('thead', null, h('tr', null, headers.map((x, i) => h('th', { class: i >= 2 && i <= 4 ? 'r' : '' }, x)))),
        h('tbody', null, rows.slice(0, f.limit).map((r) => {
          const w = worst(r);
          return h('tr', { class: w === 'FOUT' ? 'bad' : w === 'AFWIJKING' || w === 'OVERGESLAGEN' ? 'warnrow' : '', 'data-resultaat': w },
            td('Art.nr.', artnrOf(r), 'nw'), td(null, String(r.naam ?? ''), 'b full'),
            td('Voor', int(r.voor) === null ? '' : nf(int(r.voor)), 'r'), td('Verzonden', int(r.verzonden) === null ? '' : nf(int(r.verzonden)), 'r'),
            td('Na', int(r.na) === null ? '' : nf(int(r.na)), 'r'), td('Resultaat', r.resultaat || '', 'bb'),
            td('Locatie', r.locatie_verzonden || '', 'nw'), td('Locatie resultaat', r.locatie_resultaat || ''),
            td(null, r.melding || '', 'm full'));
        })))),
    rows.length > f.limit ? h('button', { class: 'choice', onclick: () => { f.limit += PAGE; changed(f); } }, `Toon meer (nog ${nf(rows.length - f.limit)})`) : null,
    h('div', { class: 'actions' },
      h('button', { class: 'choice', 'data-t': 'download-resultaat', onclick: () => download(makeXlsx('Resultaat', headers, rows.map(values)), `resultaat-${fileDate()}.xlsx`) }, 'Download resultaat als Excel')),
  ];
}

function interruptedCard(f) {
  const p = f.progress;
  return h('div', { class: 'card warn col gap12', 'data-t': 'onderbroken' },
    h('div', { class: 'title' }, 'Het versturen is onderbroken' + (p ? `: ${nf(p.gedaan)} van ${nf(p.totaal)} gedaan` : '')),
    f.error ? h('div', { class: 'small' }, f.error) : null);
}

function sendingCard(f) {
  const p = f.progress;
  const text = p ? `Versturen: ${nf(p.gedaan)} van ${nf(p.totaal)}` + (p.afwijking || p.fout ? ` · ${nf(p.afwijking)} afwijking, ${nf(p.fout)} fout` : '') : 'Versturen…';
  return [progressCard(text, p || { gedaan: 0, totaal: 1 }, f.warn),
    h('p', { class: 'small muted' }, 'Laat deze pagina open tot het versturen klaar is')];
}

// ---------- screen: Controle en versturen ----------

const FILTERS = [['alles', 'Alles'], ['wijzigt', 'Wijzigt'], ['klopt', 'Klopt al'], ['al verstuurd', 'Al verstuurd'], ['telt niet mee', 'Telt niet mee'], ['uitgesloten', 'Uitgesloten'], ['overgeslagen', 'Overgeslagen']];
const head = () => ['Art.nr.', 'Artikel', 'Locatie', cfg.systeemKop() + ' nu', 'Geteld', 'Wordt', 'Locatie ' + cfg.systeemWoord(), 'Locatie wordt', 'Toelichting'];

function wordtText(r) {
  if (r.actie === 'wijzigen' || r.actie === 'klopt') return int(r.wordt) === null ? '' : nf(int(r.wordt));
  return 'blijft';
}
/** Where it was counted; an older API writes "-" for a count without location. */
const locatiesText = (r) => (r.locaties ? String(r.locaties).split(', ').map((x) => x.replace(/^-: /, 'geen locatie: ')).join(', ') : 'geen');
const countedText = (r) => (int(r.geteld) !== null ? nf(int(r.geteld)) : 'niet geteld');
function locWordtText(r) { return r.locatie_actie === 'wijzigen' ? String(r.locatie_wordt || '') : ''; }

function controleValues(r) {
  return [artnrOf(r), artikelText(r), locatiesText(r), int(r.systeem_nu) ?? '', int(r.geteld) ?? countedText(r),
    r.actie === 'wijzigen' || r.actie === 'klopt' ? int(r.wordt) ?? '' : 'blijft',
    String(r.locatie_systeem || ''), locWordtText(r), String(r.toelichting || '')];
}

export function mountControle(root) {
  const f = flow('telling');
  const bar = bottomBar({ slot: false });
  const page = frame(bar, null, { wide: true });
  const el = page.querySelector('.col');
  fill(root, page);
  let editing = false;       // threshold line in edit mode
  let showUnknown = false;

  function drempelCard() {
    const d = drempel();
    if (editing) {
      const input = h('input', { class: 'field', type: 'text', inputmode: 'numeric', pattern: '[0-9]*', value: isFinite(d) ? String(d) : '', maxlength: 7, 'aria-label': 'Drempel', 'data-t': 'drempel-invoer', style: 'max-width:120px', onkeydown: (e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { editing = false; render(); } } });
      const save = async () => {
        if (!/^\d{1,7}$/.test(input.value.trim())) { input.focus(); return; }
        okBtn.disabled = true;
        try {
          await saveDrempel(parseInt(input.value.trim(), 10));
          editing = false;
          // the preview on screen was made with the old threshold
          if (f.fase === 'voorbeeld') reset(f); else render();
          toast('Drempel opgeslagen');
        } catch (e) {
          okBtn.disabled = false;
          await alertDialog({ title: 'Opslaan is niet gelukt', text: errorText(e) });
        }
      };
      const okBtn = h('button', { class: 'sq', 'aria-label': 'Drempel opslaan', 'data-t': 'drempel-opslaan', onclick: save }, icon('check', 22));
      setTimeout(() => { try { input.focus(); input.select(); } catch (e) { /* ignore */ } }, 0);
      return h('div', { class: 'card row', 'data-t': 'drempel' },
        h('div', { class: 'grow' },
          h('div', { style: 'font-size:15px' }, `Artikelen met meer dan dit aantal stuks in ${cfg.systeem()} tellen niet mee`),
          h('div', { class: 'small muted', style: 'margin-top:2px' }, 'Opslaan met het vinkje')),
        input, okBtn,
        h('button', { class: 'sq', 'aria-label': 'Niet wijzigen', 'data-t': 'drempel-annuleer', onclick: () => { editing = false; render(); } }, icon('cross', 22)));
    }
    return h('div', { class: 'card row', 'data-t': 'drempel' },
      h('div', { class: 'grow' },
        h('div', { style: 'font-size:15px' }, 'Artikelen met meer dan ', h('strong', { 'data-t': 'drempel-waarde' }, isFinite(d) ? nf(d) : '…'), ` stuks in ${cfg.systeem()} tellen niet mee`),
        h('div', { class: 'small muted', style: 'margin-top:2px' }, 'Opgeslagen. Wijzigen kan met het potlood, opslaan met het vinkje')),
      h('button', { class: 'sq', 'aria-label': 'Drempel wijzigen', 'data-t': 'drempel-wijzig', disabled: f.fase === 'versturen' || f.fase === 'controle', onclick: () => { editing = true; render(); } }, icon('pen', 22)));
  }

  function closeCard() {
    const n = f.fase === 'voorbeeld' && typeof f.telling.niet_geteld === 'number' ? f.telling.niet_geteld : stats().niet;
    return h('div', { class: 'card row' },
      h('div', { class: 'grow' },
        h('div', { class: 'title', 'data-t': 'niet-geteld-regel' }, `${nf(n)} ${plural(n, 'artikel is', 'artikelen zijn')} nog niet geteld`),
        h('div', { class: 'small muted', style: 'margin-top:2px' }, 'Op 0 zetten is een aparte stap, aan het eind van de telling')),
      h('a', { class: 'choice', href: '#/afsluiten', 'data-t': 'afsluiten' }, 'Telling afsluiten'));
  }

  function unknownCard() {
    const list = unknownList();
    const n = f.fase === 'voorbeeld' && typeof f.telling.onbekend === 'number' ? f.telling.onbekend : list.length;
    if (!n && !list.length) return null;
    return h('div', { class: 'card col gap12', 'data-t': 'onbekend' },
      h('div', { class: 'row between' },
        h('div', { class: 'grow' },
          h('div', { class: 'title', 'data-t': 'onbekend-regel' }, `Onbekende barcodes: ${nf(n)}`),
          h('div', { class: 'small muted', style: 'margin-top:2px' }, `Gescand maar niet in de artikellijst. Deze gaan niet naar ${cfg.systeem()}`)),
        list.length ? h('button', { class: 'choice', 'data-t': 'onbekend-toon', onclick: () => { showUnknown = !showUnknown; render(); } }, showUnknown ? 'Verberg' : 'Bekijk') : null),
      showUnknown ? h('table', { class: 'tbl', 'data-t': 'onbekend-tabel' },
        h('thead', null, h('tr', null, ['Barcode', 'Aantal', 'Locatie', 'Wat is het', 'Door'].map((x, i) => h('th', { class: i === 1 ? 'r' : '' }, x)))),
        h('tbody', null, list.slice(0, 300).map((e) => h('tr', null,
          td(null, String(e.barcode ?? ''), 'b full'), td('Aantal', nf(Number(e.aantal) || 0), 'r'), td('Locatie', locLabel(e.locatie)),
          td(null, String(e.notitie ?? ''), 'full'), td('Door', [e.teller, hhmm(e.ontvangen_op || e.tijd_telefoon)].filter(Boolean).join(', '), 'm'))))) : null);
  }

  function render() {
    const parts = [
      topBar({ back: 'Start' }),
      heading('Controle en versturen', 'Alleen wat afgerond is wordt verstuurd. Er verandert niets voordat je op versturen drukt'),
    ];
    let button = null;
    if (f.error) parts.push(h('div', { class: 'card error', 'data-t': 'fout' }, f.error));

    if (f.fase === 'start') {
      button = { text: 'Controle maken', key: 'controle-maken', primary: true, onclick: () => startPreview(f) };
      parts.push(
        h('div', { class: 'card col gap8' },
          h('div', { class: 'title' }, 'Maak eerst de controle'),
          h('div', { class: 'small muted' }, `De tellingen worden vergeleken met wat er nu in ${cfg.systeem()} staat. Dat duurt ongeveer een minuut. Daarna zie je per artikel wat er gaat veranderen`)),
        h('div', { class: 'pair' }, drempelCard(), closeCard()),
        unknownCard());
    } else if (f.fase === 'controle') {
      const r = f.run;
      const text = r && Number(r.totaal) > 0 ? `Controle maken: ${nf(Number(r.gedaan) || 0)} van ${nf(Number(r.totaal))}` : 'Controle maken…';
      parts.push(progressCard(text, r && Number(r.totaal) > 0 ? { gedaan: Number(r.gedaan) || 0, totaal: Number(r.totaal) } : null, f.warn));
      button = { text: 'Stoppen', key: 'stoppen', onclick: () => reset(f) };
    } else if (f.fase === 'voorbeeld') {
      parts.push(...preview());
      button = sendButton;
    } else if (f.fase === 'versturen') {
      parts.push(...sendingCard(f));
    } else if (f.fase === 'onderbroken') {
      parts.push(interruptedCard(f));
      button = resumeButton(f);
    } else if (f.fase === 'resultaat') {
      parts.push(...resultView(f));
      button = againButton(f, () => reset(f));
    }
    fill(el, parts);
    bar.button(button);
  }

  let sendButton = null;     // made together with the preview
  function preview() {
    const count = { wijzigen: 0, klopt: 0, 'al verstuurd': 0, 'telt niet mee': 0, uitgesloten: 0, overgeslagen: 0 };
    let labels = 0;
    for (const r of f.rows) { if (r.actie in count) count[r.actie]++; if (r.locatie_actie === 'wijzigen') labels++; }
    const work = f.rows.filter(needsWork).length;
    const sorted = f.rows.slice().sort((a, b) => rank(a) - rank(b));
    const shown = sorted.filter((r) => f.filter === 'alles' || (f.filter === 'wijzigt' ? needsWork(r) : r.actie === f.filter));
    sendButton = { text: work ? `Verstuur ${sendLabel(count.wijzigen, labels)} naar ${cfg.systeem()}` : 'Er is niets te versturen', key: 'verstuur', primary: true, disabled: !work, onclick: () => confirmSend(count.wijzigen, labels) };

    const body = shown.slice(0, f.limit).map((r) => h('tr', { 'data-actie': r.actie, 'data-id': r.option_id },
      td('Art.nr.', artnrOf(r), 'nw'),
      h('td', { class: 'b full' }, String(r.naam ?? ''), r.variant ? h('span', { class: 'v' }, r.variant) : null),
      td('Geteld op', locatiesText(r)),
      td(cfg.systeemKop() + ' nu', int(r.systeem_nu) === null ? '' : nf(int(r.systeem_nu)), 'r'),
      td('Geteld', countedText(r), 'r'),
      td('Wordt', wordtText(r), 'r bb'),
      td('Locatie ' + cfg.systeemWoord(), String(r.locatie_systeem || 'geen'), 'nw'),
      td('Locatie wordt', locWordtText(r), 'bb nw'),
      td(null, String(r.toelichting || ''), 'm full')));

    return [
      h('div', { class: 'tiles' },
        tile('green', count.wijzigen, 'Voorraad wijzigt', 'wijzigt'),
        tile('', count.klopt, 'Klopt al', 'klopt'),
        tile('', count['al verstuurd'], 'Al verstuurd', 'al-verstuurd'),
        tile('', f.telling.niet_geteld ?? stats().niet, 'Nog niet geteld, blijft', 'niet-geteld'),
        tile('', count['telt niet mee'], 'Telt niet mee, blijft', 'telt-niet-mee'),
        tile('', count.uitgesloten, 'Uitgesloten', 'uitgesloten'),
        tile(count.overgeslagen ? 'orange' : '', count.overgeslagen, 'Overgeslagen', 'overgeslagen')),
      labels ? h('div', { class: 'small muted', 'data-t': 'locaties-regel' }, `Bij ${nf(labels)} ${plural(labels, 'artikel', 'artikelen')} wijzigt ook de locatie in ${cfg.systeem()}`) : null,
      h('div', { class: 'filters wrap' }, FILTERS.map(([key, text]) => h('button', {
        class: 'filter', 'data-t': 'filter-' + key.replace(/ /g, '-'), 'aria-pressed': String(f.filter === key),
        onclick: () => { f.filter = key; f.limit = PAGE; render(); },
      }, text))),
      h('div', { class: 'card flush' },
        shown.length ? h('table', { class: 'tbl', 'data-t': 'controle-tabel' },
          h('thead', null, h('tr', null, head().map((x, i) => h('th', { class: i >= 3 && i <= 5 ? 'r' : '' }, x)))),
          h('tbody', null, body))
          : h('div', { class: 'small muted', style: 'padding:16px' }, f.rows.length ? 'Geen regels bij dit filter' : 'Er is nog niets geteld')),
      shown.length > f.limit ? h('button', { class: 'choice', 'data-t': 'toon-meer', onclick: () => { f.limit += PAGE; render(); } }, `Toon meer (nog ${nf(shown.length - f.limit)})`) : null,
      h('div', { class: 'pair' }, drempelCard(), closeCard()),
      unknownCard(),
      h('div', { class: 'actions' },
        h('button', { class: 'choice', 'data-t': 'download', onclick: () => download(makeXlsx('Controle', head(), shown.map(controleValues)), `controle-${fileDate()}.xlsx`) }, 'Download als Excel'),
        h('button', { class: 'choice', 'data-t': 'controle-opnieuw', onclick: () => startPreview(f) }, 'Controle opnieuw maken'),
        h('span', { class: 'small muted' }, 'Elke regel wordt daarna teruggelezen en afgevinkt')),
    ];
  }

  async function confirmSend(stock, labels) {
    const label = sendLabel(stock, labels);
    const ok = await confirmDialog({
      title: `${label.charAt(0).toUpperCase() + label.slice(1)} naar ${cfg.systeem()} versturen?`,
      text: (stock ? `De voorraad van ${nf(stock)} ${plural(stock, 'artikel', 'artikelen')} wordt in ${cfg.systeem()} overschreven met wat er geteld is. ` : '')
        + (labels ? `Bij ${nf(labels)} ${plural(labels, 'artikel', 'artikelen')} wordt de locatie aangepast. ` : '')
        + 'Dit kan niet ongedaan worden gemaakt.',
      ok: `Ja, verstuur ${label}`,
    });
    if (ok && await allSaved()) sendLoop(f);
  }

  onChange = render;
  // progress numbers and unknown barcodes on the start view follow the counting
  const unsub = subscribe(() => { if (f.fase === 'start' && !editing) render(); });
  render();
  if (f.fase === 'voorbeeld' && Date.now() - f.at > PREVIEW_VALID_MS) reset(f);
  pull();
  return () => { onChange = null; unsub(); };
}

/** What was last chosen on this phone ("telt niet mee") must be known before anything is sent. */
async function allSaved() {
  if (!pendingCount() || await flushAll(15000)) return true;
  await alertDialog({ title: 'Nog niet verstuurd', text: `Er ${plural(pendingCount(), 'wacht', 'wachten')} nog ${nf(pendingCount())} ${plural(pendingCount(), 'telling', 'tellingen')} op verbinding op deze telefoon. Probeer het opnieuw als er verbinding is.` });
  return false;
}

// ---------- screen: Telling afsluiten ----------

const headClose = () => ['Art.nr.', 'Artikel', 'Locatie in ' + cfg.systeem(), cfg.systeemKop() + ' nu', 'Wordt', 'Toelichting'];

function closeLoc(r) {
  if (r.locatie_systeem) return String(r.locatie_systeem);
  const a = article(r.option_id);
  return (a && a.locatieSysteem) || 'geen';
}
const closeValues = (r) => [artnrOf(r), artikelText(r), closeLoc(r), int(r.systeem_nu) ?? '', r.actie === 'wijzigen' ? int(r.wordt) ?? 0 : 'blijft', String(r.toelichting || '')];

export function mountAfsluiten(root) {
  const f = flow('afsluiten');
  const bar = bottomBar({ slot: false });
  const page = frame(bar, null, { wide: true });
  const el = page.querySelector('.col');
  fill(root, page);

  function render() {
    const parts = [
      topBar({ back: 'Controle', to: 'controle' }),
      heading('Telling afsluiten', 'Doe dit pas als alles geteld is. Dit zijn de artikelen die niemand geteld heeft'),
    ];
    let button = null;
    if (f.error) parts.push(h('div', { class: 'card error', 'data-t': 'fout' }, f.error));

    if (f.fase === 'start') {
      const out = stats().uit;
      button = { text: 'Lijst maken', key: 'lijst-maken', primary: true, onclick: () => startPreview(f) };
      parts.push(h('div', { class: 'card col gap8' },
        h('div', { class: 'title' }, 'Maak eerst de lijst'),
        h('div', { class: 'small muted' }, `Je krijgt een lijst van alle artikelen die niet geteld zijn en nu nog voorraad hebben in ${cfg.systeem()}. Pas na jouw akkoord gaan die naar 0`),
        out ? h('div', { class: 'small muted', 'data-t': 'telt-niet-mee-regel' }, `${nf(out)} ${plural(out, 'artikel telt', 'artikelen tellen')} niet mee en ${plural(out, 'blijft', 'blijven')} zoals ${plural(out, 'het', 'ze')} in ${cfg.systeem()} ${plural(out, 'staat', 'staan')}`) : null));
    } else if (f.fase === 'controle') {
      const r = f.run;
      const text = r && Number(r.totaal) > 0 ? `Lijst maken: ${nf(Number(r.gedaan) || 0)} van ${nf(Number(r.totaal))}` : 'Lijst maken…';
      parts.push(progressCard(text, r && Number(r.totaal) > 0 ? { gedaan: Number(r.gedaan) || 0, totaal: Number(r.totaal) } : null, f.warn));
      button = { text: 'Stoppen', key: 'stoppen', onclick: () => reset(f) };
    } else if (f.fase === 'voorbeeld') {
      parts.push(...preview());
      button = sendButton;
    } else if (f.fase === 'versturen') {
      parts.push(...sendingCard(f));
    } else if (f.fase === 'onderbroken') {
      parts.push(interruptedCard(f));
      button = resumeButton(f);
    } else if (f.fase === 'resultaat') {
      parts.push(...resultView(f));
      button = againButton(f, () => { reset(f); goBack('controle'); });
    }
    fill(el, parts);
    bar.button(button);
  }

  let sendButton = null;     // made together with the preview
  function preview() {
    const count = { wijzigen: 0, 'telt niet mee': 0, uitgesloten: 0, overgeslagen: 0 };
    for (const r of f.rows) if (r.actie in count) count[r.actie]++;
    const n = count.wijzigen;
    const all = typeof f.telling.niet_geteld === 'number' ? f.telling.niet_geteld : f.rows.length - count['telt niet mee'];
    const zero = Math.max(0, all - (f.rows.length - count['telt niet mee']));     // not counted and already 0: not in the list
    const bezig = Number(f.telling.bezig) || 0;
    const sorted = f.rows.slice().sort((a, b) => rank(a) - rank(b));
    const blocked = bezig > 0;
    sendButton = { text: `Zet ${nf(n)} ${plural(n, 'artikel', 'artikelen')} op 0 in ${cfg.systeem()}`, key: 'verstuur', primary: true, disabled: blocked || !n || !f.checked, onclick: () => confirmSend(n) };

    const body = sorted.slice(0, f.limit).map((r) => h('tr', { 'data-actie': r.actie, 'data-id': r.option_id },
      td('Art.nr.', artnrOf(r), 'nw'),
      h('td', { class: 'b full' }, String(r.naam ?? ''), r.variant ? h('span', { class: 'v' }, r.variant) : null),
      td('Locatie in ' + cfg.systeem(), closeLoc(r), 'nw'),
      td(cfg.systeemKop() + ' nu', int(r.systeem_nu) === null ? '' : nf(int(r.systeem_nu)), 'r'),
      td('Wordt', r.actie === 'wijzigen' ? nf(int(r.wordt) ?? 0) : 'blijft', 'r bb'),
      td(null, String(r.toelichting || ''), 'm full')));

    const check = h('input', { id: 'zeker', class: 'tickbox', type: 'checkbox', checked: f.checked, disabled: blocked || !n, 'data-t': 'zeker', onchange: () => { f.checked = check.checked; render(); } });

    return [
      h('div', { class: 'tiles' },
        tile('', Math.max(0, all - count.uitgesloten), 'Niet geteld', 'niet-geteld'),
        tile('orange', n, 'Gaat naar 0', 'naar-0'),
        tile('', zero, 'Staat al op 0', 'al-0'),
        tile('', count['telt niet mee'], 'Telt niet mee, blijft', 'telt-niet-mee'),
        tile('', count.uitgesloten, 'Boven de drempel, blijft', 'uitgesloten'),
        count.overgeslagen ? tile('', count.overgeslagen, 'Overgeslagen, blijft', 'overgeslagen') : null),
      blocked ? h('div', { class: 'card warn col gap12', 'data-t': 'nog-bezig' },
        h('div', { class: 'title' }, `${nf(bezig)} ${plural(bezig, 'artikel staat', 'artikelen staan')} nog op Bezig`),
        h('div', { class: 'small' }, 'Afsluiten kan pas als alles wat geteld is ook afgerond is. Kijk ze na, of rond ze in één keer af. Maak daarna de lijst opnieuw'),
        h('div', { class: 'actions' },
          h('button', { class: 'choice', 'data-t': 'alles-klaar', onclick: markAll }, `Rond alle ${nf(bezig)} af`),
          h('a', { class: 'link', href: '#/lijst?filter=bezig', 'data-t': 'bekijk-bezig' }, 'Bekijk wat nog bezig is'))) : null,
      h('div', { class: 'card flush' },
        sorted.length ? h('table', { class: 'tbl', 'data-t': 'afsluit-tabel' },
          h('thead', null, h('tr', null, headClose().map((x, i) => h('th', { class: i === 3 || i === 4 ? 'r' : '' }, x)))),
          h('tbody', null, body))
          : h('div', { class: 'small muted', style: 'padding:16px' }, `Er zijn geen ongetelde artikelen met voorraad in ${cfg.systeem()}`)),
      sorted.length > f.limit ? h('button', { class: 'choice', 'data-t': 'toon-meer', onclick: () => { f.limit += PAGE; render(); } }, `Toon meer (nog ${nf(sorted.length - f.limit)})`) : null,
      h('label', { class: 'card row', for: 'zeker' }, check,
        h('span', null, `Ik heb de lijst bekeken. Deze ${nf(n)} ${plural(n, 'artikel ligt', 'artikelen liggen')} er niet en ${plural(n, 'mag', 'mogen')} op 0`)),
      h('div', { class: 'actions' },
        h('button', { class: 'choice', 'data-t': 'download', onclick: () => download(makeXlsx('Afsluiten', headClose(), sorted.map(closeValues)), `afsluiten-${fileDate()}.xlsx`) }, 'Download lijst als Excel'),
        h('button', { class: 'choice', 'data-t': 'lijst-opnieuw', onclick: () => startPreview(f) }, 'Lijst opnieuw maken'),
        h('span', { class: 'small muted' }, 'Elke regel wordt daarna teruggelezen en afgevinkt')),
    ];
  }

  async function markAll() {
    await pull();
    const list = bezigArticles();
    if (!list.length) { toast('Op deze telefoon staat niets meer op Bezig. Maak de lijst opnieuw'); reset(f); return; }
    const ok = await confirmDialog({
      title: `${nf(list.length)} ${plural(list.length, 'artikel', 'artikelen')} afronden?`,
      text: `Alles wat nu bezig is wordt afgerond, met de aantallen die er nu staan. Bij de volgende controle gaan die mee naar ${cfg.systeem()}.`,
      ok: `Rond ${nf(list.length)} af`,
    });
    if (!ok) return;
    for (const a of list) setKlaar(a);
    await flushAll();
    reset(f);
    toast('Afgerond. Maak de lijst opnieuw');
  }

  async function confirmSend(n) {
    const ok = await confirmDialog({
      title: `${nf(n)} ${plural(n, 'artikel', 'artikelen')} op 0 zetten in ${cfg.systeem()}?`,
      text: `De voorraad van ${nf(n)} ${plural(n, 'artikel dat niet geteld is', 'artikelen die niet geteld zijn')} gaat in ${cfg.systeem()} naar 0. Dit kan niet ongedaan worden gemaakt.`,
      ok: `Ja, zet ${nf(n)} op 0`,
      danger: true,
    });
    if (ok && await allSaved()) sendLoop(f);
  }

  onChange = render;
  render();
  if (f.fase === 'voorbeeld' && Date.now() - f.at > PREVIEW_VALID_MS) reset(f);
  return () => { onChange = null; };
}
