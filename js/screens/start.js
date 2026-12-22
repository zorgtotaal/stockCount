// Start screen: progress, where is being counted, the way to the list and the check, and Scannen.

import { h, nf, fill } from '../ui.js';
import { icon } from '../icons.js';
import * as cfg from '../config.js';
import { S, subscribe, stats } from '../store.js';
import { bottomBar, frame, heading, locBar, navGroup, syncState } from '../parts.js';
import { go } from '../nav.js';
import { unlockAudio } from '../sound.js';

export function mount(root) {
  const bar = bottomBar({ slot: false });
  const loc = cfg.getLocatie();
  const fillEl = h('div');
  const done = h('span', { 'data-t': 'voortgang' });
  const busy = h('span', { class: 'muted', 'data-t': 'bezig-aantal' });

  bar.button({ text: 'Scannen', key: 'scannen', primary: true, onclick: () => { unlockAudio(); go(loc ? 'scan' : 'locatie'); } });
  fill(root, frame(bar, [
    h('div', { class: 'topbar' },
      h('a', { class: 'back user', href: '#/welkom', 'data-t': 'naam-link', 'aria-label': `${cfg.getNaam()}, naam of instellingen wijzigen` }, icon('user'), h('span', { class: 'cut' }, cfg.getNaam())),
      h('div', { class: 'right' }, syncState())),
    heading('Voorraadtelling', S.meta.telling_naam || ' '),
    h('div', { class: 'progress' }, h('div', { class: 'bar' }, fillEl), h('div', { class: 'between' }, done, busy)),
    locBar(loc, () => go('locatie')),
    navGroup([
      { title: 'Lijst met alle artikelen', sub: 'Zoek op naam of artikelnummer', key: 'lijst', href: '#/lijst' },
      { title: 'Controle en versturen', sub: 'Bekijk de verschillen en verstuur', key: 'controle', href: '#/controle' },
    ]),
  ]));

  function render() {
    const st = stats();
    fillEl.style.width = (st.totaal ? (st.geteld / st.totaal) * 100 : 0) + '%';
    fillEl.style.minWidth = st.geteld ? '10px' : '0';
    fill(done, h('b', null, nf(st.geteld)), ` van ${nf(st.totaal)} afgerond`);
    busy.textContent = `${nf(st.bezig)} bezig`;
    root.querySelector('[data-t=uitleg]').textContent = S.meta.telling_naam || ' ';
  }
  render();
  return subscribe(render);
}
