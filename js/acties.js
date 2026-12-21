// Actions on an article that are used on more than one screen.

import { choiceDialog, locLabel, nf } from './ui.js';
import { systeem } from './config.js';
import { mainLocation, setHoofdlocatie, setKlaar } from './store.js';

/**
 * Ask which of the counted locations goes into the stock system. Stores the answer.
 * Resolves the chosen location, or null when cancelled.
 */
export async function chooseMainLocation(a) {
  const m = mainLocation(a.id);
  const loc = await choiceDialog({
    title: `Je hebt dit artikel op ${m.options.length} plekken geteld. Welke locatie komt in ${systeem()}?`,
    text: `In ${systeem()} past maar één locatie. De aantallen per plek blijven bewaard.`,
    options: m.options.map(([l, v]) => ({ value: l, label: locLabel(l), sub: `${nf(v)} geteld` })),
    selected: m.loc,
    ok: 'Deze locatie',
  });
  if (loc === null) return null;
  if (loc !== m.loc || !m.chosen) setHoofdlocatie(a, loc);
  return loc;
}

/**
 * Mark an article as finished (green). When it lies at two or more locations, first ask once
 * which location goes into the stock system. Resolves false when the question was cancelled.
 */
export async function markKlaar(a) {
  const m = mainLocation(a.id);
  if (m.options.length >= 2 && !m.chosen) {
    const loc = await chooseMainLocation(a);
    if (loc === null) return false;
  }
  setKlaar(a);
  return true;
}
