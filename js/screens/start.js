// Start screen: progress, current location and the three main buttons.

import { h, nf, hhmm, plural, locLabel, fill } from '../ui.js';
import * as cfg from '../config.js';
import { S, subscribe, stats, pendingCount } from '../store.js';
import { go } from '../nav.js';
import { unlockAudio } from '../sound.js';

export function mount(root) {
  const el = h('div', { class: 'screen' });
  fill(root, el);

  function render() {
    const st = stats();
    const loc = cfg.getLocatie();
    const pct = st.totaal ? Math.round((st.geteld / st.totaal) * 100) : 0;
    const wait = pendingCount();
    const saved = wait
      ? `${nf(wait)} ${plural(wait, 'telling wacht', 'tellingen wachten')} op verbinding`
      : S.lastSaved ? `Alles opgeslagen om ${hhmm(new Date(S.lastSaved))}` : 'Alles opgeslagen';
    const barFill = h('div');
    barFill.style.width = pct + '%';
    const tile = (cls, n, t) => h('div', { class: 'tile ' + cls, 'data-t': 'tegel-' + t.toLowerCase().replace(' ', '-') },
      h('div', { class: 'n' }, nf(n)), h('div', { class: 't' }, t));

    fill(el, 
      h('div', null,
        h('h1', null, 'Voorraadtelling'),
        h('p', { class: 'sub' }, [cfg.getNaam(), S.meta.telling_naam].filter(Boolean).join(' · '))),
      h('a', { class: 'link tight', href: '#/welkom' }, 'Naam of instellingen wijzigen'),
      h('div', { class: 'card col gap12' },
        h('div', { class: 'title', 'data-t': 'voortgang' }, `${nf(st.geteld)} van ${nf(st.totaal)} artikelen geteld`),
        h('div', { class: 'bar' }, barFill),
        h('div', { class: 'tiles' },
          tile('green', st.geteld, 'Geteld'), tile('orange', st.bezig, 'Bezig'), tile('', st.niet, 'Niet geteld'))),
      h('div', { class: 'card row between' },
        h('div', { class: 'grow' },
          h('div', { class: 'small muted', style: 'font-size:12px' }, 'Huidige locatie'),
          h('div', { class: 'loc-now', 'data-t': 'locatie' }, loc ? locLabel(loc) : 'Nog niet gekozen')),
        h('a', { class: 'btn auto', href: '#/locatie', 'data-t': 'wijzig-locatie' }, loc ? 'Wijzig' : 'Kies')),
      h('button', { class: 'btn primary', 'data-t': 'scannen', onclick: () => { unlockAudio(); go(loc ? 'scan' : 'locatie'); } }, 'Scannen'),
      h('a', { class: 'btn', href: '#/lijst', 'data-t': 'lijst' }, 'Lijst met alle artikelen'),
      h('a', { class: 'btn', href: '#/controle', 'data-t': 'controle' }, 'Controle en versturen'),
      h('div', { class: 'spacer' }),
      h('p', { class: 'foot', 'data-t': 'opgeslagen' }, saved),
    );
  }

  render();
  return subscribe(render);
}
