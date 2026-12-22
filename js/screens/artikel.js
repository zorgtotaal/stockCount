// One article: counts per location, note, not present, finished / reopen.

import { h, clear, nf, toast, promptDialog, confirmDialog, dialogOpen, howMany, locLabel, fill } from '../ui.js';
import * as cfg from '../config.js';
import {
  S, subscribe, article, addCount, setCount, locsOf, totalOf, statusOf, noteOf, setNote, setAfwezig,
  mainLocation, takesPart,
} from '../store.js';
import { markKlaar, chooseMainLocation, startMove, askWipe } from '../acties.js';
import { NO_LOC } from '../loc.js';
import { checkPanel } from '../checkmode.js';
import { listenForScanner } from '../wedge.js';
import { go, setPendingScan } from '../nav.js';

// locations that were added on this screen but have no count yet, per article
const added = new Map();

export function mount(root, route) {
  const id = route.args[0];
  const top = h('div', { class: 'col gap16' });
  const bottom = h('div', { class: 'col gap16' });
  const note = h('input', {
    id: 'notitie', class: 'field mt', type: 'text', maxlength: 300, 'data-t': 'notitie', autocomplete: 'off', enterkeyhint: 'done',
    onchange: saveNote,
    onkeydown: (e) => { if (e.key === 'Enter') note.blur(); },
  });
  const el = h('div', { class: 'screen' },
    h('a', { class: 'link', href: '#/lijst' }, 'Terug naar lijst'),
    top,
    h('div', null, h('label', { class: 'label', for: 'notitie' }, 'Notitie'), note),
    h('div', { class: 'spacer' }),
    bottom);
  fill(root, el);

  const extra = added.get(id) || new Set();
  added.set(id, extra);
  const fromPicker = route.query.get('loc');
  if (fromPicker) extra.add(fromPicker);

  function saveNote() {
    const a = article(id);
    if (a && note.value.trim() !== noteOf(id)) setNote(a, note.value);
  }

  function render() {
    const a = article(id);
    if (!a) {
      fill(top, h('div', { class: 'card' }, S.articles.length ? 'Dit artikel staat niet (meer) in de lijst.' : 'De artikelen zijn nog niet geladen.'));
      clear(bottom);
      note.disabled = true;
      return;
    }
    note.disabled = false;
    if (document.activeElement !== note) note.value = noteOf(id);

    const status = statusOf(id);
    const counted = locsOf(id);
    const total = totalOf(id);
    const diff = total - a.voorraad;
    const current = cfg.getLocatie();
    const names = counted.map(([l]) => l);
    // rows: every counted location, then added ones, and the current location when nothing is counted yet
    const rows = counted.slice();
    for (const l of extra) if (!names.includes(l)) rows.push([l, undefined]);
    if (!rows.length && current) rows.push([current, undefined]);
    const klaar = status === 'geteld';       // check mode: only looking, nothing counts
    const main = mainLocation(id);

    const tile = (cls, n, t, key) => h('div', { class: 'tile ' + cls, 'data-t': key }, h('div', { class: 'n' }, n), h('div', { class: 't' }, t));

    fill(top, 
      h('div', null,
        h('h1', { class: 'small', 'data-t': 'naam' }, a.naam),
        h('p', { class: 'sub' },
          [a.variant, 'Barcode ' + (a.barcode || a.ean || 'geen')].filter(Boolean).join(' · ')),
        h('div', { class: 'keys' },
          h('div', { class: 'key' }, h('div', { class: 't' }, 'Art.nr.'), h('div', { class: 'v', 'data-t': 'artnr' }, a.artnr || 'geen')),
          h('div', { class: 'key' }, h('div', { class: 't' }, `Locatie in ${cfg.systeem()}`), h('div', { class: 'v', 'data-t': 'locatie-systeem' }, a.locatieSysteem || 'geen'))),
        placeLine(a, klaar, main, current)),
      takesPart(a) ? null : h('div', { class: 'card warn small', 'data-t': 'boven-drempel' }, 'Telt niet mee (boven de drempel)'),
      klaar ? checkPanel(a) : null,
      h('div', { class: 'tiles' },
        tile(klaar ? 'green' : status === 'bezig' ? 'orange' : '', status === 'niet' ? '—' : nf(total), 'Geteld totaal', 'totaal'),
        tile('', nf(a.voorraad), `In ${cfg.systeem()}`, 'systeem'),
        tile('', status === 'niet' ? '—' : (diff > 0 ? '+' : '') + nf(diff), 'Verschil', 'verschil')),
      h('div', { class: 'card col gap14' },
        h('div', { class: 'title' }, klaar ? 'Locatie' : 'Geteld per locatie'),
        // check mode: the numbers per location are in the blue panel
        klaar ? null : rows.length ? rows.map(([l, v]) => h('div', { class: 'loc-row', 'data-t': 'locatie-rij', 'data-loc': l },
          h('div', { class: 'nm' }, locLabel(l)),
          h('button', { class: 'sq', 'aria-label': 'Eén minder', 'data-t': 'min', disabled: !v, onclick: () => addCount(a, l, -1) }, '−'),
          h('button', { class: 'num', 'aria-label': 'Aantal typen', 'data-t': 'aantal', onclick: () => type(a, l, v) }, v === undefined ? '—' : nf(v)),
          h('button', { class: 'sq', 'aria-label': 'Eén meer', 'data-t': 'plus', onclick: () => addCount(a, l, 1) }, '+')))
          : h('div', { class: 'small muted' }, 'Nog niet geteld. Voeg een locatie toe om te tellen.'),
        main.options.length >= 2 ? h('div', { class: 'row between', 'data-t': 'hoofdlocatie' },
          h('div', { class: 'grow', style: 'font-size:15px' }, `Gaat naar ${cfg.systeem()}: `, h('strong', { 'data-t': 'hoofdlocatie-waarde' }, main.loc === NO_LOC ? 'blijft ' + (a.locatieSysteem || 'leeg') : main.loc)),
          h('button', { class: 'btn auto compact', 'data-t': 'hoofdlocatie-wijzig', onclick: () => chooseMainLocation(a) }, 'Kies')) : null,
        h('div', { class: 'row gap8' },
          main.options.length ? h('button', { class: 'btn snug', 'data-t': 'locatie-wijzigen', onclick: () => startMove(a) }, 'Locatie wijzigen') : null,
          klaar ? null : h('button', { class: 'btn snug', 'data-t': 'locatie-toevoegen', onclick: () => go(`locatie?voor=artikel&id=${encodeURIComponent(id)}`) }, 'Locatie toevoegen'))),
    );

    fill(bottom, 
      klaar ? null : h('button', { class: 'btn', 'data-t': 'afwezig', onclick: () => absent(a) }, 'Niet aanwezig: zet op 0'),
      status === 'niet' ? null : h('button', { class: 'btn wipe', 'data-t': 'wissen', onclick: async () => { if (await askWipe(a)) { extra.clear(); render(); } } }, 'Telling wissen'),
      klaar
        ? h('a', { class: 'btn primary', href: '#/lijst' }, 'Terug naar lijst')
        : h('button', { class: 'btn primary', 'data-t': 'klaar', disabled: status === 'niet', onclick: () => done(a) }, 'Klaar met dit artikel'),
    );
  }

  async function type(a, l, v) {
    const s = await promptDialog({ title: howMany(l), value: v === undefined ? '' : v, number: true });
    if (s !== null) setCount(a, l, Number(s));
  }

  async function absent(a) {
    const ok = await confirmDialog({
      title: 'Ligt dit artikel er echt niet?',
      text: 'Alle getelde locaties van dit artikel gaan naar 0.',
      ok: 'Ja, zet op 0',
    });
    if (!ok) return;
    setAfwezig(a);
    toast('Op 0 gezet. Tik op Klaar als dit klopt');
  }

  async function done(a) {
    saveNote();
    if (await markKlaar(a)) go('lijst');
  }

  /** Second line under the known location, only when it says something else. */
  function placeLine(a, klaar, main, current) {
    const [text, loc] = klaar ? ['Geteld op', main.loc] : ['Je telt nu op', current];
    if (!loc || loc === a.locatieSysteem) return null;
    return h('div', { class: 'place', 'data-t': 'locatie-nu' }, loc === NO_LOC ? (klaar ? 'Geteld zonder locatie' : 'Je telt nu zonder locatie') : [text + ' ', h('strong', null, loc)]);
  }

  render();
  // a Bluetooth scan on this screen counts (or checks) like on the scan screen
  const stopWedge = listenForScanner((code) => { setPendingScan(code); go('scan'); }, () => !dialogOpen());
  const unsub = subscribe(render);
  return () => { stopWedge(); saveNote(); unsub(); };
}
