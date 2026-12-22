// Setup screen: shows the link status, asks who is counting, switches the camera on, explains the app.

import { h, clear, nf, fill, put } from '../ui.js';
import { errorText } from '../api.js';
import * as cfg from '../config.js';
import { S, subscribe, connect, reloadAll } from '../store.js';
import { askCamera, cameraPermission } from '../scanner.js';
import { go } from '../nav.js';

const HINT = {
  geweigerd: 'Geweigerd. Zet de camera voor deze site aan bij de instellingen van je browser',
  geen: 'Geen camera gevonden. Tellen kan ook met de lijst of een Bluetooth-scanner',
};

export function mount(root) {
  let cam = 'onbekend';

  const status = h('div', { class: 'card row', 'data-t': 'koppeling' });
  const naam = h('input', {
    id: 'naam', class: 'field', type: 'text', value: cfg.getNaam(), maxlength: 40,
    autocomplete: 'given-name', autocapitalize: 'words', enterkeyhint: 'done',
    oninput: () => update(),
    onchange: () => cfg.setNaam(naam.value),
  });
  const camCard = h('div', { class: 'card row', 'data-t': 'camera' });
  const startBtn = h('button', { class: 'btn primary', 'data-t': 'start', onclick: start }, 'Start met tellen');

  const step = (n, title, sub) => h('div', { class: 'row top' },
    h('div', { class: 'dot' }, n),
    h('div', null, h('div', { class: 'title' }, title), h('div', { class: 'small muted' }, sub)));

  fill(root, h('div', { class: 'screen' },
    h('div', null,
      h('h1', null, 'Welkom bij de voorraadtelling'),
      h('p', { class: 'sub' }, 'Eenmalig instellen op deze telefoon')),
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
      step('3', 'Tik op Klaar als het artikel geteld is', 'Oranje is bezig, groen is klaar'),
      step('4', 'Alles wordt direct opgeslagen', `Versturen naar ${cfg.systeem()} gebeurt later, na controle`)),
    h('div', { class: 'spacer' }),
    startBtn,
    h('div', { class: 'row between' },
      h('button', { class: 'link', 'data-t': 'herladen', onclick: reload }, 'Gegevens opnieuw laden'),
      h('span', { class: 'small muted' }, 'Toestel ' + cfg.getToestel())),
    h('a', { class: 'link', href: '#/koppelen', 'data-t': 'opnieuw-koppelen' }, 'Telefoon opnieuw koppelen'),
  ));

  function renderStatus() {
    clear(status);
    let dot; let title; let sub; let retry = false;
    const telling = S.meta.telling_naam ? S.meta.telling_naam + ' · ' : '';
    if (S.net === 'sleutel') {
      dot = h('div', { class: 'dot bad' }, '!'); title = 'De koppeling klopt niet'; sub = errorText(S.netError); retry = true;
    } else if (S.articles.length) {
      dot = h('div', { class: 'dot check' }, '✓'); title = 'Gekoppeld';
      sub = `${telling}${nf(S.articles.length)} artikelen geladen`;
    } else if (S.artState === 'fout' || (S.net !== 'ok' && S.net !== 'onbekend')) {
      dot = h('div', { class: 'dot bad' }, '!'); title = 'Laden is niet gelukt'; sub = errorText(S.artError || S.netError); retry = true;
    } else {
      dot = h('div', { class: 'spin' }); title = 'Verbinding maken'; sub = S.artState === 'laden' ? 'Artikelen laden…' : 'Even geduld…';
    }
    put(status, dot, h('div', { class: 'grow' }, h('div', { class: 'title' }, title), h('div', { class: 'small muted' }, sub)),
      S.net === 'sleutel' ? h('a', { class: 'btn auto compact', 'data-t': 'koppelen', href: '#/koppelen' }, 'Koppelen')
        : retry ? h('button', { class: 'btn auto compact', 'data-t': 'opnieuw', onclick: () => connect() }, 'Opnieuw') : null);
  }

  function renderCam() {
    clear(camCard);
    const on = cam === 'aan';
    const sub = on ? 'De camera staat aan' : HINT[cam] || 'Kies Toestaan als je telefoon erom vraagt';
    put(camCard, 
      h('div', { class: 'grow' },
        h('div', { class: 'title' }, 'Camera voor het scannen'),
        h('div', { class: 'small ' + (cam === 'geweigerd' ? '' : 'muted'), 'data-t': 'camera-status' }, sub)),
      on ? h('div', { class: 'dot check', 'aria-label': 'Camera staat aan' }, '✓')
        : h('button', { class: 'btn auto', 'data-t': 'camera-aan', onclick: enableCam }, cam === 'geweigerd' ? 'Opnieuw' : 'Camera aanzetten'));
  }

  async function enableCam() {
    cam = await askCamera();
    if (cam === 'aan') cfg.setCameraWanted(true);
    renderCam();
  }

  function update() {
    startBtn.disabled = !naam.value.trim() || !S.articles.length;
  }

  function start() {
    cfg.setNaam(naam.value);
    go('', { replace: true });
  }

  async function reload() {
    await reloadAll();
  }

  const render = () => { renderStatus(); update(); };
  render();
  renderCam();
  cameraPermission().then((p) => { if (p === 'aan' || p === 'geweigerd') { cam = p; renderCam(); } });
  return subscribe(render);
}
