// Actions on an article that are used on more than one screen.

import { h, nf, put, fill, plural, alertDialog, choiceDialog, confirmDialog, locLabel, openSheet, sheetButtons, sheetText } from './ui.js';
import { icon } from './icons.js';
import { systeem } from './config.js';
import { NO_LOC } from './loc.js';
import { go, setNews } from './nav.js';
import {
  canDo, countOf, locsOf, mainLocation, setHoofdlocatie, setKlaar, statusOf, totalOf, setAfwezig, wipeCount, wipeLocation,
  finishAll, reopenAll, restoreAll, setMeetellen, wipeAll,
} from './store.js';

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
  if (types.every(canDo)) return true;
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

// ---------- telt niet mee, and actions on many articles ----------

const Systeem = () => systeem().replace(/^./, (c) => c.toUpperCase()); // as the first word of a sentence
const isCounted = (a) => { const c = countOf(a.id); return !!c && c.counted; };
const count = (n) => `${nf(n)} ${plural(n, 'artikel', 'artikelen')}`;
const act = (close) => (ic, title, sub, key, off, chev) => h('button', { class: 'action', 'data-t': key, disabled: !!off, onclick: () => close(key) },
  icon(ic, 22), h('span', { class: 'grow' }, h('span', { class: 'a' }, title), h('span', { class: 'b' }, off || sub)), chev ? icon('right') : null);

async function tooMany() {
  await alertDialog({ title: 'Dit zijn er te veel tegelijk', text: 'Er is niets veranderd. Kies een kleinere groep.' });
  return null;
}

/**
 * "Telt niet mee": left out of the count, and not set to 0 at the end. Asks first.
 * Resolves {text, undo} when it was done, else null.
 */
async function leaveOut(list) {
  if (!await apiCan('meetellen')) return null;
  const todo = list.filter((a) => statusOf(a.id) !== 'uit');
  const n = todo.length;
  const already = list.length - n;
  const counted = todo.filter(isCounted).length;
  const ok = await confirmDialog({
    title: `${count(n)} ${plural(n, 'telt', 'tellen')} niet mee`,
    text: [
      `${plural(n, 'Het wordt', 'Ze worden')} niet geteld en bij het afsluiten niet op 0 gezet. ${Systeem()} blijft zoals het is.`,
      counted ? `${count(counted)} ${plural(counted, 'is', 'zijn')} al geteld; die ${plural(counted, 'telling telt', 'tellingen tellen')} dan niet mee.` : '',
      already ? `${count(already)} ${plural(already, 'telde', 'telden')} al niet mee.` : '',
    ].filter(Boolean).join(' '),
    ok: `Zet ${count(n)} op telt niet mee`,
    okFirst: true,
  });
  if (!ok) return null;
  if (!setMeetellen(todo, false)) return tooMany();
  return { text: `${nf(n)} ${plural(n, 'telt', 'tellen')} niet mee`, undo: () => setMeetellen(todo.filter((a) => statusOf(a.id) === 'uit'), true) };
}

/** "Weer meetellen": what was counted before counts again. */
export const takeIn = (a) => setMeetellen([a], true);
async function takeInAll(list) {
  if (!await apiCan('meetellen')) return null;
  const n = list.length;
  const ok = await confirmDialog({
    title: `${count(n)} ${plural(n, 'telt', 'tellen')} weer mee`,
    text: `${plural(n, 'Het hoort', 'Ze horen')} weer bij de telling. Wat al geteld was, telt weer.`,
    ok: `Laat ${count(n)} weer meetellen`,
    okFirst: true,
  });
  if (!ok) return null;
  if (!setMeetellen(list, true)) return tooMany();
  return { text: `${nf(n)} ${plural(n, 'telt', 'tellen')} weer mee`, undo: () => setMeetellen(list, false) };
}

const skippedText = (n, why) => (n ? `${count(n)} ${plural(n, 'wordt', 'worden')} overgeslagen: ${why}.` : '');
const withSkipped = (text, n) => text + (n ? `, ${nf(n)} overgeslagen` : '');

async function finishMany(list) {
  const todo = list.filter((a) => statusOf(a.id) === 'bezig');
  const n = todo.length;
  const more = todo.filter((a) => { const m = mainLocation(a.id); return m.options.length > 1 && !m.chosen; }).length;
  const ok = await confirmDialog({
    title: `${count(n)} afronden`,
    text: [
      `${plural(n, 'Het gaat', 'Ze gaan')} op afgerond met wat er nu geteld is.`,
      more ? `${count(more)} ${plural(more, 'ligt', 'liggen')} op meer locaties. De app kiest welke in ${systeem()} komt.` : '',
      skippedText(list.length - n, 'niet geteld, al afgerond of telt niet mee'),
    ].filter(Boolean).join(' '),
    ok: `Rond ${count(n)} af`,
    okFirst: true,
  });
  if (!ok) return null;
  if (!finishAll(todo)) return tooMany();
  return { text: withSkipped(`${nf(n)} afgerond`, list.length - n), undo: () => reopenAll(todo.filter((a) => statusOf(a.id) === 'geteld')) };
}

async function wipeMany(list) {
  if (!await apiCan('wis', 'herstel')) return null;
  const todo = list.filter((a) => isCounted(a) && statusOf(a.id) !== 'uit');
  const n = todo.length;
  const pieces = todo.reduce((t, a) => t + totalOf(a.id), 0);
  const ok = await confirmDialog({
    title: `Telling van ${count(n)} wissen`,
    text: [
      `Er ${plural(pieces, 'gaat', 'gaan')} ${nf(pieces)} ${plural(pieces, 'geteld stuk', 'getelde stuks')} weg. ${plural(n, 'Het artikel staat', 'De artikelen staan')} daarna op niet geteld.`,
      skippedText(list.length - n, 'niet geteld of telt niet mee'),
    ].filter(Boolean).join(' '),
    ok: `Wis de telling van ${count(n)}`,
    danger: true,
  });
  if (!ok) return null;
  const wipes = wipeAll(todo);
  if (!wipes) return tooMany();
  return { text: withSkipped(`${nf(n)} ${plural(n, 'telling', 'tellingen')} gewist`, list.length - n), undo: () => restoreAll(wipes) };
}

/** The sheet for the selected articles. Resolves {text, undo} when something was done, else null. */
export async function manyActions(list) {
  const allOut = list.every((a) => statusOf(a.id) === 'uit');
  const busy = list.some((a) => statusOf(a.id) === 'bezig');
  const counted = list.some((a) => isCounted(a) && statusOf(a.id) !== 'uit');
  const pick = await openSheet(count(list.length), (d, close) => {
    const row = act(close);
    put(d, h('div', { class: 'actionlist' },
      allOut ? row('plus', 'Weer meetellen', 'Horen weer bij de telling', 'veel-meetellen')
        : row('zero', 'Telt niet mee', `Blijft zoals het in ${systeem()} staat`, 'veel-telt-niet-mee'),
      row('check', 'Afronden', 'Zet ze op afgerond met wat geteld is', 'veel-afronden', busy ? '' : allOut ? 'Telt nu niet mee' : counted ? 'Alles wat geteld is, is al afgerond' : 'Er is nog niets geteld'),
      row('eraser', 'Telling wissen', 'Terug naar niet geteld', 'veel-wissen', counted ? '' : allOut ? 'Telt nu niet mee' : 'Er is nog niets geteld')),
    sheetButtons(h('button', { class: 'btn', 'data-t': 'dialog-cancel', onclick: () => close(null) }, 'Sluiten')));
  });
  const run = { 'veel-telt-niet-mee': leaveOut, 'veel-meetellen': takeInAll, 'veel-afronden': finishMany, 'veel-wissen': wipeMany }[pick];
  return run ? run(list) : null;
}

/** The sheet behind the "⋯" button. loc: where "Niet aanwezig" puts the 0 of an uncounted article. */
export async function moreActions(a, loc) {
  const status = statusOf(a.id);
  const none = status === 'niet';
  const moved = locsOf(a.id).some(([, v]) => v > 0);
  const out = status === 'uit' ? 'Telt nu niet mee' : '';
  const pick = await openSheet('Meer acties', (d, close) => {
    const row = act(close);
    put(d, h('div', { class: 'actionlist' },
      row('pin', 'Locatie wijzigen', 'Het artikel ligt ergens anders', 'locatie-wijzigen', out || (moved ? '' : 'Er is nog niets geteld'), true),
      row('nought', 'Niet aanwezig', 'Zet de telling op 0', 'afwezig', out || (status === 'geteld' ? 'Heropen eerst het artikel' : '')),
      row('eraser', 'Telling wissen', 'Kies per locatie wat weg moet', 'wissen', out || (none ? 'Er is nog niets geteld' : '')),
      out ? row('plus', 'Weer meetellen', 'Hoort weer bij de telling', 'meetellen')
        : row('zero', 'Telt niet mee', `Blijft zoals het in ${systeem()} staat`, 'telt-niet-mee')),
    sheetButtons(h('button', { class: 'btn', 'data-t': 'dialog-cancel', onclick: () => close(null) }, 'Sluiten')));
  });
  if (pick === 'locatie-wijzigen') await startMove(a);
  else if (pick === 'afwezig') { if (await markAbsent(a, loc)) setNews('Op 0 gezet'); }
  else if (pick === 'wissen') await startWipe(a);
  else if (pick === 'telt-niet-mee') await leaveOut([a]);
  else if (pick === 'meetellen') { takeIn(a); setNews('Telt weer mee'); }
}
