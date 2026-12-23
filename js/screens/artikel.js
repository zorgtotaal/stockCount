// One article: the same card as on the scan screen, with a line for every location, and the note.

import { h, promptDialog, dialogOpen, howMany, locLabel, fill } from '../ui.js';
import { icon } from '../icons.js';
import * as cfg from '../config.js';
import {
  S, subscribe, article, addCount, setCount, locsOf, totalOf, statusOf, noteOf, setNote, setHeropen, takesPart, isLocked,
} from '../store.js';
import { markAbsent, markKlaar, moreActions, takeIn } from '../acties.js';
import { listenForScanner } from '../wedge.js';
import { articleCard, bottomBar, frame, LEFT_OUT, LOCKED, placeCard, topBar } from '../parts.js';
import { extraLocs, go, goBack, setPendingScan, takeNews } from '../nav.js';

export function mount(root, route) {
  const id = route.args[0];
  const fromScan = route.query.get('van') === 'scan';
  const back = fromScan ? 'scan' : 'lijst';
  const extra = extraLocs(id);   // locations that were added here but have no count yet
  let news = takeNews();

  const bar = bottomBar();
  const cardHost = h('div', { class: 'cardhost' });
  const add = h('button', { class: 'choice', 'data-t': 'locatie-toevoegen', onclick: () => go(`locatie?voor=artikel&id=${encodeURIComponent(id)}`) });
  const note = h('input', {
    id: 'notitie', class: 'field', type: 'text', maxlength: 300, placeholder: 'Typ hier een notitie', 'data-t': 'notitie', autocomplete: 'off', enterkeyhint: 'done',
    onchange: saveNote,
    onkeydown: (e) => { if (e.key === 'Enter') note.blur(); },
  });
  const more = h('button', { class: 'sq more', 'aria-label': 'Meer acties', 'data-t': 'meer', onclick: async () => { await moreActions(article(id), cfg.getLocatie()); news = takeNews() || news; if (!locsOf(id).length) extra.clear(); render(); } }, icon('dots', 24));

  fill(root, frame(bar, [
    topBar({ back: fromScan ? 'Scannen' : 'Lijst', to: back, more }),
    cardHost,
    add,
    h('div', { class: 'group tight' }, h('label', { class: 'label', for: 'notitie' }, 'Notitie'), note),
  ]));

  function saveNote() {
    const a = article(id);
    if (a && note.value.trim() !== noteOf(id)) setNote(a, note.value);
  }

  function render() {
    const a = article(id);
    more.hidden = add.hidden = !a;
    note.disabled = !a;
    if (!a) {
      placeCard(cardHost, 'geen', () => h('div', { class: 'card art waiting', 'data-t': 'geen-artikel' }, h('div', { class: 'sub' }, S.articles.length ? 'Dit artikel staat niet (meer) in de lijst' : 'De artikelen zijn nog niet geladen')));
      bar.message(null);
      bar.button(null);
      return;
    }
    if (document.activeElement !== note) note.value = noteOf(id);

    const status = statusOf(id);
    const current = cfg.getLocatie();
    const locked = isLocked(status);
    const list = locsOf(id).slice();
    // lines: every counted location, then added ones, and the current location when nothing is counted yet
    if (!locked) for (const l of extra) if (!list.some(([x]) => x === l)) list.push([l, undefined]);
    if (!list.length && current) list.push([current, undefined]);
    const total = totalOf(id);
    const change = (fn) => { news = ''; fn(); };

    placeCard(cardHost, JSON.stringify([a.id, list, status, total, current, a.voorraad, a.naam, a.locatieSysteem, takesPart(a)]), () => articleCard({
      a, status, whole: true,
      rows: list.length ? list.map(([l, n]) => ({
        loc: l, title: locLabel(l), sub: n !== undefined ? 'geteld' : l === current && !locked ? 'hier tel je nu' : 'nog niet geteld', n,
        onStep: (d) => change(() => addCount(a, l, d)), onType: () => type(a, l, n),
      })) : [h('div', { class: 'countrow empty', 'data-t': 'geen-plek' }, 'Kies eerst een locatie om te tellen')],
      total: list.length > 1 && status !== 'niet' ? total : undefined,
      counted: status === 'niet' || status === 'uit' ? undefined : total,
      same: list.length === 1 && list[0][0] === a.locatieSysteem,
    }));

    add.disabled = locked;
    const text = list.length ? 'Tel ook op een andere locatie' : 'Kies een locatie';
    if (add.dataset.text !== text) { add.dataset.text = text; fill(add, icon('plus'), text); }

    const said = news ? { text: news, icon: 'check' } : null;
    if (status === 'uit') {
      bar.message(LEFT_OUT);
      bar.button({ text: 'Weer meetellen', key: 'meetellen', onclick: () => { news = 'Telt weer mee'; takeIn(a); } });
    } else if (locked) {
      bar.message(LOCKED);
      bar.button({ text: 'Heropenen', key: 'heropen', onclick: () => { news = 'Heropend · scannen telt weer mee'; setHeropen(a); } });
    } else if (status === 'niet') {
      bar.message(said);
      bar.button({ text: 'Niet aanwezig: zet op 0', key: 'afwezig', onclick: async () => { if (await markAbsent(a, current)) { news = 'Op 0 gezet'; render(); } } });
    } else {
      bar.message(said);
      bar.button({ text: 'Klaar met dit artikel', key: 'klaar', primary: true, onclick: () => done(a) });
    }
  }

  async function type(a, l, n) {
    const s = await promptDialog({ title: howMany(l), value: n === undefined ? '' : n, number: true });
    if (s !== null) { news = ''; setCount(a, l, Number(s)); }
  }

  async function done(a) {
    saveNote();
    if (await markKlaar(a)) goBack(back);
  }

  render();
  // a Bluetooth scan on this screen counts (or checks) like on the scan screen
  const stopWedge = listenForScanner((code) => { setPendingScan(code); goBack('scan', { push: true }); }, () => !dialogOpen());
  const unsub = subscribe(render);
  return () => { stopWedge(); saveNote(); unsub(); };
}
