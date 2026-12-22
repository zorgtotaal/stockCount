// Actions on an article that are used on more than one screen.

import { alertDialog, choiceDialog, confirmDialog, locLabel, nf, toast } from './ui.js';
import { systeem } from './config.js';
import { NO_LOC } from './loc.js';
import { go } from './nav.js';
import { canDo, locsOf, mainLocation, setHoofdlocatie, setKlaar, wipeCount } from './store.js';

/**
 * Ask which of the counted locations goes into the stock system. Stores the answer.
 * Resolves the chosen location, or null when cancelled.
 */
export async function chooseMainLocation(a) {
  const m = mainLocation(a.id);
  const loc = await choiceDialog({
    title: `Je hebt dit artikel op ${m.options.length} plekken geteld. Welke locatie komt in ${systeem()}?`,
    text: `In ${systeem()} past maar één locatie. De aantallen per plek blijven bewaard.`,
    options: m.options.map(([l, v]) => ({ value: l, label: locLabel(l), sub: `${nf(v)} geteld` + (l === NO_LOC ? ` · locatie in ${systeem()} blijft` : '') })),
    selected: m.loc,
    ok: 'Deze locatie',
  });
  if (loc === null) return null;
  if (loc !== m.loc || !m.chosen) setHoofdlocatie(a, loc);
  return loc;
}

/**
 * Mark an article as finished (green). When it lies at two or more locations, first ask once
 * which location goes into the stock system (a count without location is no choice). Resolves false when the question was cancelled.
 */
export async function markKlaar(a) {
  const m = mainLocation(a.id);
  if (m.options.filter(([l]) => l !== NO_LOC).length >= 2 && !m.chosen) {
    const loc = await chooseMainLocation(a);
    if (loc === null) return false;
  }
  setKlaar(a);
  return true;
}

/** False, with a message, when the API is too old for this. Nothing is stored then. */
async function apiCan(type) {
  if (canDo(type)) return true;
  await alertDialog({ title: 'Dit werkt nog niet', text: 'De server moet eerst bijgewerkt worden. Er is niets veranderd aan je telling.' });
  return false;
}

/** "Locatie wijzigen": which counted location (only asked when there are more), then the location screen. */
export async function startMove(a) {
  if (!await apiCan('verplaats')) return;
  const options = locsOf(a.id).filter(([, v]) => v > 0);
  if (!options.length) return;
  let van = options[0][0];
  if (options.length > 1) {
    van = await choiceDialog({
      title: 'Welke locatie wil je wijzigen?',
      options: options.map(([l, v]) => ({ value: l, label: locLabel(l), sub: `${nf(v)} geteld` })),
      selected: van,
      ok: 'Kies de nieuwe locatie',
    });
    if (van === null) return;
  }
  go(`locatie?voor=verplaats&id=${encodeURIComponent(a.id)}&van=${encodeURIComponent(van)}`);
}

/** "Telling wissen": the article is not counted again, after a question that shows what goes. */
export async function askWipe(a) {
  if (!await apiCan('wis')) return false;
  const ok = await confirmDialog({
    title: 'Telling van dit artikel wissen?',
    text: 'Dit wordt gewist:',
    lines: locsOf(a.id).map(([l, v]) => [locLabel(l), nf(v)]),
    note: `Het artikel is daarna weer niet geteld. In ${systeem()} verandert nu niets.`,
    ok: 'Ja, wis de telling',
    danger: true,
  });
  if (!ok) return false;
  wipeCount(a);
  toast('Telling gewist');
  return true;
}
