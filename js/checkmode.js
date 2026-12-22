// Check mode: what is shown for an article that is finished (Klaar). Scans, plus and minus do not
// count then; the count is only there to read, until the article is reopened.

import { h, nf, locLabel } from './ui.js';
import { locsOf, totalOf, setHeropen } from './store.js';

/** The banner with the counted quantity (total, and per location) and the one button: Heropenen. */
export function checkPanel(a, extra = '') {
  const locs = locsOf(a.id).filter(([, v]) => v > 0);
  return h('div', { class: 'checkpanel', role: 'status', 'data-t': 'nakijken' },
    h('div', { class: 'bannr' }, '✓ Afgerond · telt niet mee'),
    h('div', { class: 'row between' },
      h('div', null,
        h('div', { class: 'huge', 'data-t': 'nakijken-aantal' }, nf(totalOf(a.id))),
        h('div', { class: 'small' }, 'geteld')),
      h('div', { class: 'where', 'data-t': 'nakijken-locaties' }, locs.length
        ? locs.map(([l, v]) => h('div', null, locLabel(l), ': ', h('strong', null, nf(v))))
        : 'niets gevonden')),
    extra ? h('div', { class: 'title', 'data-t': 'niet-geteld' }, extra) : null,
    h('button', { class: 'btn reopen', 'data-t': 'heropen', onclick: () => setHeropen(a) }, 'Heropenen'));
}
