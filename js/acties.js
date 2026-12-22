// Actions on an article that are used on more than one screen.

import { h, nf, put, fill, plural, alertDialog, choiceDialog, confirmDialog, locLabel, openSheet, sheetButtons, sheetText } from './ui.js';
import { icon } from './icons.js';
import { systeem } from './config.js';
import { NO_LOC } from './loc.js';
import { go, setNews } from './nav.js';
import { canDo, locsOf, mainLocation, setHoofdlocatie, setKlaar, statusOf, totalOf, setAfwezig, wipeCount, wipeLocation } from './store.js';

/**
 * "Klaar met dit artikel". When it lies at two or more locations, first ask which one goes into the
 * stock system; the last choice is already selected. Resolves false when the question was cancelled.
 */
export async function markKlaar(a) {
  const m = mainLocation(a.id);
  if (m.options.length >= 2) {
    const loc = await choiceDialog({
      title: `Welke locatie komt in ${systeem()}?`,
      text: `Kies er één. De aantallen tellen ${m.options.length === 2 ? 'allebei' : 'allemaal'} mee.`,
      options: m.options.map(([l, v]) => ({ value: l, label: locLabel(l), side: `${nf(v)} geteld`, sub: l === NO_LOC ? `De locatie in ${systeem()} blijft` : '' })),
      selected: m.loc,
      ok: 'Klaar met deze locatie',
    });
    if (loc === null) return false;
    if (loc !== m.loc || !m.chosen) setHoofdlocatie(a, loc);
  }
  if (statusOf(a.id) === 'bezig') setKlaar(a);
  return true;
}

/** False, with a message, when the API is too old for this. Nothing is stored then. */
async function apiCan(...types) {
  if (types.some(canDo)) return true;
  await alertDialog({ title: 'Dit werkt nog niet', text: 'De server moet eerst bijgewerkt worden. Er is niets veranderd aan je telling.' });
  return false;
}

/** "Locatie wijzigen": which counted location (only asked when there are more), then the location screen. */
async function startMove(a) {
  if (!await apiCan('verplaats')) return;
  const options = locsOf(a.id).filter(([, v]) => v > 0);
  let van = options[0][0];
  if (options.length > 1) {
    van = await choiceDialog({
      title: 'Welke locatie wijzigt?',
      options: options.map(([l, v]) => ({ value: l, label: locLabel(l), side: `${nf(v)} geteld` })),
      selected: van,
      ok: 'Kies de nieuwe locatie',
    });
    if (van === null) return;
  }
  go(`locatie?voor=verplaats&id=${encodeURIComponent(a.id)}&van=${encodeURIComponent(van)}`);
}

/**
 * "Niet aanwezig": the count becomes 0. Numbers that were counted only go after a question.
 * Resolves true when it was done.
 */
export async function markAbsent(a, loc) {
  const n = totalOf(a.id);
  if (n > 0 && !await confirmDialog({
    title: 'Ligt dit artikel er echt niet?',
    text: `Er ${plural(n, 'is', 'zijn')} nu ${nf(n)} geteld. Dat wordt 0, op elke locatie.`,
    ok: 'Zet op 0',
  })) return false;
  setAfwezig(a, loc);
  return true;
}

/** "Telling wissen": an eraser per location chooses, the red button confirms. */
async function startWipe(a) {
  if (!await apiCan('wis')) return;
  // a location that stands at 0 goes along with the last one; it is only listed when there is nothing else
  const all = locsOf(a.id);
  const rows = all.some(([, v]) => v > 0) ? all.filter(([, v]) => v > 0) : all;
  const picked = new Set(rows.length === 1 ? [rows[0][0]] : []);
  const chosen = await openSheet('Telling wissen', (d, close) => {
    const list = h('div', { class: 'wipelist' });
    const left = h('strong', { 'data-t': 'blijft-over' });
    const ok = h('button', { class: 'btn danger', 'data-t': 'dialog-ok', onclick: () => close([...picked]) });
    const items = rows.map(([l, v]) => {
      const sub = h('span', { class: 'b' });
      const btn = h('button', { class: 'sq', 'aria-label': 'Wis ' + locLabel(l), 'data-t': 'gum', onclick: () => { if (!picked.delete(l)) picked.add(l); draw(); } }, icon('eraser', 22));
      const el = h('div', { class: 'wiperow', 'data-t': 'wis-rij', 'data-loc': l },
        h('div', { class: 'grow' }, h('span', { class: 'a' }, locLabel(l)), sub), h('span', { class: 'n' }, nf(v)), btn);
      return { l, v, el, sub, btn };
    });
    function draw() {
      let gone = 0; let stays = 0;
      for (const it of items) {
        const on = picked.has(it.l);
        if (on) gone += it.v; else stays += it.v;
        it.el.classList.toggle('on', on);
        it.btn.setAttribute('aria-pressed', String(on));
        it.sub.textContent = on ? 'wordt gewist' : 'blijft staan';
      }
      left.textContent = picked.size === items.length ? 'niet geteld' : `${nf(stays)} geteld`;
      ok.disabled = !picked.size;
      ok.textContent = !picked.size ? 'Kies wat weg moet' : gone ? `Wis ${nf(gone)} ${plural(gone, 'stuk', 'stuks')}` : 'Wis de telling';
    }
    draw();
    put(d, sheetText('Tik op de gum bij wat weg moet.'), fill(list, items.map((it) => it.el)),
      h('div', { class: 'between strong' }, h('span', null, 'Blijft over'), left),
      sheetButtons(ok, h('button', { class: 'btn', 'data-t': 'dialog-cancel', onclick: () => close(null) }, 'Annuleren')));
  });
  if (!chosen || !chosen.length) return;
  if (chosen.length === rows.length) wipeCount(a);
  else {
    if (!await apiCan('wis_locatie')) return;
    for (const l of chosen) wipeLocation(a, l);
  }
  setNews(chosen.length === rows.length ? 'Telling gewist' : `Gewist: ${chosen.map(locLabel).join(', ')}`);
}

/** The sheet behind the "⋯" button. loc: where "Niet aanwezig" puts the 0 of an uncounted article. */
export async function moreActions(a, loc) {
  const status = statusOf(a.id);
  const none = status === 'niet';
  const moved = locsOf(a.id).some(([, v]) => v > 0);
  const pick = await openSheet('Meer acties', (d, close) => {
    const act = (ic, title, sub, key, off, chev) => h('button', { class: 'action', 'data-t': key, disabled: !!off, onclick: () => close(key) },
      icon(ic, 22), h('span', { class: 'grow' }, h('span', { class: 'a' }, title), h('span', { class: 'b' }, off || sub)), chev ? icon('right') : null);
    put(d, h('div', { class: 'actionlist' },
      act('pin', 'Locatie wijzigen', 'Het artikel ligt ergens anders', 'locatie-wijzigen', moved ? '' : 'Er is nog niets geteld', true),
      act('zero', 'Niet aanwezig', 'Zet de telling op 0', 'afwezig', status === 'geteld' ? 'Heropen eerst het artikel' : ''),
      act('eraser', 'Telling wissen', 'Kies per locatie wat weg moet', 'wissen', none ? 'Er is nog niets geteld' : '')),
    sheetButtons(h('button', { class: 'btn', 'data-t': 'dialog-cancel', onclick: () => close(null) }, 'Sluiten')));
  });
  if (pick === 'locatie-wijzigen') await startMove(a);
  else if (pick === 'afwezig') { if (await markAbsent(a, loc)) setNews('Op 0 gezet'); }
  else if (pick === 'wissen') await startWipe(a);
}
