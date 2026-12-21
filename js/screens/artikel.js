// One article: counts per location, note, not present, finished / reopen.

import { h, clear, nf, toast, promptDialog, confirmDialog, locLabel, fill } from '../ui.js';
import * as cfg from '../config.js';
import {
  S, subscribe, article, addCount, setCount, locsOf, totalOf, statusOf, noteOf, setNote, setAfwezig,
  setHeropen, mainLocation, takesPart,
} from '../store.js';
import { markKlaar, chooseMainLocation } from '../acties.js';
import { go } from '../nav.js';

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
    const main = mainLocation(id);

    const tile = (cls, n, t, key) => h('div', { class: 'tile ' + cls, 'data-t': key }, h('div', { class: 'n' }, n), h('div', { class: 't' }, t));

    fill(top, 
      h('div', null,
        h('h1', { class: 'small', 'data-t': 'naam' }, a.naam),
        h('p', { class: 'sub' },
          h('strong', { style: 'color:var(--ink)', 'data-t': 'artnr' }, a.artnr ? 'Art.nr. ' + a.artnr : 'Zonder artikelnummer'),
          a.variant ? ' · ' + a.variant : '',
          h('br'), 'Barcode ' + (a.barcode || a.ean || 'geen'))),
      takesPart(a) ? null : h('div', { class: 'card warn small', 'data-t': 'boven-drempel' }, 'Telt niet mee (boven de drempel)'),
      h('div', { class: 'tiles' },
        tile(status === 'geteld' ? 'green' : status === 'bezig' ? 'orange' : '', status === 'niet' ? '—' : nf(total), 'Geteld totaal', 'totaal'),
        tile('', nf(a.voorraad), `In ${cfg.systeem()}`, 'systeem'),
        tile('', status === 'niet' ? '—' : (diff > 0 ? '+' : '') + nf(diff), 'Verschil', 'verschil')),
      h('div', { class: 'card col gap14' },
        h('div', { class: 'title' }, 'Geteld per locatie'),
        rows.length ? rows.map(([l, v]) => h('div', { class: 'loc-row', 'data-t': 'locatie-rij', 'data-loc': l },
          h('div', { class: 'nm' }, locLabel(l)),
          h('button', { class: 'sq', 'aria-label': 'Eén minder', 'data-t': 'min', disabled: !v, onclick: () => addCount(a, l, -1) }, '−'),
          h('button', { class: 'num', 'aria-label': 'Aantal typen', 'data-t': 'aantal', onclick: () => type(a, l, v) }, v === undefined ? '—' : nf(v)),
          h('button', { class: 'sq', 'aria-label': 'Eén meer', 'data-t': 'plus', onclick: () => addCount(a, l, 1) }, '+')))
          : h('div', { class: 'small muted' }, 'Nog niet geteld. Voeg een locatie toe om te tellen.'),
        main.options.length >= 2 ? h('div', { class: 'row between', 'data-t': 'hoofdlocatie' },
          h('div', { class: 'grow', style: 'font-size:15px' }, `Locatie in ${cfg.systeem()}: `, h('strong', { 'data-t': 'hoofdlocatie-waarde' }, locLabel(main.loc))),
          h('button', { class: 'btn auto compact', 'data-t': 'hoofdlocatie-wijzig', onclick: () => chooseMainLocation(a) }, 'Wijzig')) : null,
        h('button', { class: 'btn', 'data-t': 'locatie-toevoegen', onclick: () => go(`locatie?voor=artikel&id=${encodeURIComponent(id)}`) }, 'Locatie toevoegen')),
    );

    fill(bottom, 
      h('button', { class: 'btn', 'data-t': 'afwezig', onclick: () => absent(a) }, 'Niet aanwezig: zet op 0'),
      status === 'geteld'
        ? [h('div', { class: 'row between' },
          h('div', { class: 'row gap8' }, h('div', { class: 'dot check' }, '✓'), h('div', { class: 'title' }, 'Dit artikel is klaar')),
          h('button', { class: 'btn auto compact', 'data-t': 'heropen', onclick: () => setHeropen(a) }, 'Heropenen')),
        h('a', { class: 'btn primary', href: '#/lijst' }, 'Terug naar lijst')]
        : h('button', { class: 'btn primary', 'data-t': 'klaar', disabled: status === 'niet', onclick: () => done(a) }, 'Klaar met dit artikel'),
    );
  }

  async function type(a, l, v) {
    const s = await promptDialog({ title: 'Hoeveel liggen er op ' + locLabel(l) + '?', value: v === undefined ? '' : v, number: true });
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

  render();
  const unsub = subscribe(render);
  return () => { saveNote(); unsub(); };
}
