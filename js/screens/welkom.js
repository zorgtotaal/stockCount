// Setup screen: shows the link status, asks who is counting, switches the camera on, explains the app.

import { h, clear, nf, fill, put } from '../ui.js';
import { errorText } from '../api.js';
import * as cfg from '../config.js';
import { S, subscribe, connect, reloadAll } from '../store.js';
import { askCamera, cameraPermission } from '../scanner.js';
import { goBack } from '../nav.js';
import { icon } from '../icons.js';
import { bottomBar, frame, heading, syncState, topBar } from '../parts.js';

const HINT = {
  geweigerd: 'Geweigerd. Zet de camera voor deze site aan bij de instellingen van je browser',
  geen: 'Geen camera gevonden. Tellen kan ook met de lijst of een Bluetooth-scanner',
};

export function mount(root) {
  let cam = 'onbekend';

  const known = !!cfg.getNaam().trim();
  const status = h('div', { class: 'card row', 'data-t': 'koppeling' });
  const naam = h('input', {
    id: 'naam', class: 'field', type: 'text', value: cfg.getNaam(), maxlength: 40,
    autocomplete: 'given-name', autocapitalize: 'words', enterkeyhint: 'done',
    oninput: () => update(),
    onchange: () => cfg.setNaam(naam.value),
  });
  const camCard = h('div', { class: 'card row', 'data-t': 'camera' });
  const bar = bottomBar({ slot: false });

  const step = (n, title, sub) => h('div', { class: 'row top' },
    h('div', { class: 'dot' }, n),
    h('div', { class: 'grow' }, h('div', { class: 'title' }, title), h('div', { class: 'small muted' }, sub)));

  fill(root, frame(bar, [
    known ? topBar({ back: 'Start' }) : h('div', { class: 'topbar' }, h('span'), h('div', { class: 'right' }, syncState())),
    known ? heading('Instellingen', 'Voor deze telefoon') : heading('Welkom bij de voorraadtelling', 'Eenmalig instellen op deze telefoon'),
    status,
    h('div', { class: 'card col gap8' },
      h('label', { for: 'naam', class: 'title' }, 'Wie telt er op deze telefoon?'),
      naam,
      h('div', { class: 'small muted' }, 'Je naam staat bij elke telling in de lijst')),
    camCard,
    h('div', { class: 'card col gap12' },
      h('div', { class: 'title' }, 'Zo werkt het'),
      step('1', 'Kies de locatie', 'Magazijn, showroom of werkplaats, of zonder locatie'),
      step('2', 'Scan de barcode', 'Elke scan telt 1 erbij, met plus en min pas je aan'),
      step('3', 'Tik op Klaar met dit artikel', 'Bezig wordt Afgerond, daarna telt scannen niet meer mee'),
      step('4', 'Alles wordt direct opgeslagen', `Versturen naar ${cfg.systeem()} gebeurt later, na controle`)),
    h('div', { class: 'card flush' },
      h('button', { class: 'navrow', 'data-t': 'herladen', onclick: () => reloadAll() }, h('span', { class: 'grow' }, h('span', { class: 'a' }, 'Gegevens opnieuw laden'), h('span', { class: 'b' }, 'Haalt alle artikelen en tellingen op'))),
      h('a', { class: 'navrow', href: '#/koppelen', 'data-t': 'opnieuw-koppelen' }, h('span', { class: 'grow' }, h('span', { class: 'a' }, 'Telefoon opnieuw koppelen'), h('span', { class: 'b' }, 'Toestel ' + cfg.getToestel())), icon('right'))),
  ]));

  function renderStatus() {
    clear(status);
    let dot; let title; let sub; let retry = false;
    const telling = S.meta.telling_naam ? S.meta.telling_naam + ' · ' : '';
    if (S.net === 'sleutel') {
      dot = h('div', { class: 'dot bad' }, icon('alert', 18)); title = 'De koppeling klopt niet'; sub = errorText(S.netError); retry = true;
    } else if (S.articles.length) {
      dot = h('div', { class: 'dot' }, icon('check', 18)); title = 'Gekoppeld';
      sub = `${telling}${nf(S.articles.length)} artikelen geladen`;
    } else if (S.artState === 'fout' || (S.net !== 'ok' && S.net !== 'onbekend')) {
      dot = h('div', { class: 'dot bad' }, icon('alert', 18)); title = 'Laden is niet gelukt'; sub = errorText(S.artError || S.netError); retry = true;
    } else {
      dot = h('div', { class: 'spin' }); title = 'Verbinding maken'; sub = S.artState === 'laden' ? 'Artikelen laden…' : 'Even geduld…';
    }
    put(status, dot, h('div', { class: 'grow' }, h('div', { class: 'title' }, title), h('div', { class: 'small muted' }, sub)),
      S.net === 'sleutel' ? h('a', { class: 'choice', 'data-t': 'koppelen', href: '#/koppelen' }, 'Koppelen')
        : retry ? h('button', { class: 'choice', 'data-t': 'opnieuw', onclick: () => connect() }, 'Opnieuw') : null);
  }

  function renderCam() {
    clear(camCard);
    const on = cam === 'aan';
    const sub = on ? 'De camera staat aan' : HINT[cam] || 'Kies Toestaan als je telefoon erom vraagt';
    put(camCard, 
      h('div', { class: 'grow' },
        h('div', { class: 'title' }, 'Camera voor het scannen'),
        h('div', { class: 'small ' + (cam === 'geweigerd' ? '' : 'muted'), 'data-t': 'camera-status' }, sub)),
      on ? h('div', { class: 'dot' }, icon('check', 18))
        : h('button', { class: 'choice', 'data-t': 'camera-aan', onclick: enableCam }, cam === 'geweigerd' ? 'Opnieuw' : 'Camera aanzetten'));
  }

  async function enableCam() {
    cam = await askCamera();
    if (cam === 'aan') cfg.setCameraWanted(true);
    renderCam();
  }

  function update() {
    bar.button({ text: known ? 'Opslaan' : 'Start met tellen', key: 'start', primary: true, disabled: !naam.value.trim() || !S.articles.length, onclick: start });
  }

  function start() {
    cfg.setNaam(naam.value);
    goBack('');
  }

  const render = () => { renderStatus(); update(); };
  render();
  renderCam();
  cameraPermission().then((p) => { if (p === 'aan' || p === 'geweigerd') { cam = p; renderCam(); } });
  return subscribe(render);
}
