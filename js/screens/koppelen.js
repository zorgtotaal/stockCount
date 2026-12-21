// Koppel screen: link this phone with the koppelcode, either scanned (QR code on the koppelpagina)
// or pasted. Shown whenever the phone is not linked, so also on the first start of the app from
// the home screen, which has its own storage and does not see a link opened in the browser.
// A valid code is handed to the setup-link route in main.js, so it is checked and stored exactly
// like the koppellink.

import { h, clear, fill, put } from '../ui.js';
import * as cfg from '../config.js';
import { CameraScanner, cameraAvailable, QR_FORMATS } from '../scanner.js';

const GEEN_CODE = 'Dit is geen geldige koppelcode. Kopieer of scan de code opnieuw van de koppelpagina.';

/**
 * opts.linked: the phone is already linked (opened from the settings screen).
 * opts.melding: a message to show at the top (e.g. a damaged koppellink).
 * opts.onCode(code): called with a valid code; main.js stores it through the link route.
 */
export function mount(root, opts = {}) {
  let camState = 'uit'; // uit | start | aan | geweigerd | geen
  let done = false;

  const video = h('video', { playsinline: true, muted: true, 'aria-hidden': 'true' });
  const camBox = h('div', { class: 'camera square', role: 'img', 'aria-label': 'Camerabeeld voor de koppelcode', 'data-t': 'koppel-camera' });
  const scanBtn = h('button', { class: 'btn primary', 'data-t': 'scan-koppelcode', onclick: () => startCam() }, 'Scan koppelcode');
  const fout = h('p', { class: 'koppel-fout', role: 'alert', 'data-t': 'koppel-fout', hidden: true });
  const veld = h('textarea', {
    id: 'koppelcode', class: 'field code', rows: 3, 'data-t': 'koppelcode',
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
    placeholder: 'Plak hier de koppelcode',
    oninput: () => { fout.hidden = true; },
  });
  const plakBtn = h('button', { class: 'btn', 'data-t': 'koppel', onclick: () => tryCode(veld.value) }, 'Koppelen');

  fill(root, h('div', { class: 'screen' },
    opts.linked ? h('a', { class: 'link', style: 'align-self:flex-start', href: '#/welkom', 'data-t': 'terug' }, 'Terug') : null,
    h('div', null,
      h('h1', null, 'Telefoon koppelen'),
      h('p', { class: 'sub', 'data-t': 'bericht' }, opts.melding
        || (opts.linked ? 'Koppel deze telefoon opnieuw met een nieuwe koppelcode.' : 'Deze telefoon is nog niet gekoppeld.'))),
    h('div', { class: 'card col gap12' },
      h('div', { class: 'title' }, 'Scan de koppelcode'),
      h('div', { class: 'small muted' }, 'Open de koppelpagina op een computer op kantoor en richt de camera op de QR-code.'),
      camBox,
      scanBtn),
    h('div', { class: 'card col gap8' },
      h('label', { for: 'koppelcode', class: 'title' }, 'Of plak de koppelcode'),
      h('div', { class: 'small muted' }, 'Kopieer de code op de koppelpagina met Kopieer koppelcode en plak hem hier.'),
      veld,
      plakBtn),
    fout,
    h('p', { class: 'foot' }, 'Een koppellink gekregen? Open die link, dan is de telefoon ook gekoppeld.'),
  ));

  // ---------- camera ----------

  const scanner = new CameraScanner(video, (text) => {
    if (done) return;
    const r = cfg.readKoppelcode(text);
    if (r && !r.error) { scanner.stop(); accept(r); return; }
    showFout('Deze QR-code is geen koppelcode. Scan de code op de koppelpagina.');
  }, { formats: QR_FORMATS });

  function renderCam() {
    clear(camBox);
    camBox.hidden = camState === 'uit';
    scanBtn.hidden = camState === 'aan' || camState === 'start';
    put(camBox, video);
    if (camState === 'aan') {
      put(camBox, h('div', { class: 'hint' }, 'Richt op de QR-code'), h('div', { class: 'frame qr' }),
        h('button', { class: 'cam-btn left', 'data-t': 'koppel-camera-uit', onclick: stopCam }, 'Camera uit'));
      camBox.dataset.decoder = scanner.kind;
      return;
    }
    const msg = {
      start: 'Camera starten…',
      geweigerd: 'De camera is geweigerd. Zet de camera aan bij de instellingen van de telefoon, of plak de koppelcode.',
      geen: 'Geen camera beschikbaar. Plak de koppelcode.',
    }[camState];
    if (msg) put(camBox, h('div', { class: 'cam-msg', 'data-t': 'koppel-camera-status' }, msg));
  }

  async function startCam() {
    if (camState === 'start' || camState === 'aan') return;
    fout.hidden = true;
    if (!cameraAvailable()) { camState = 'geen'; renderCam(); return; }
    camState = 'start';
    renderCam();
    try {
      await scanner.start();
      camState = scanner.stream ? 'aan' : 'uit';
    } catch (e) {
      scanner.stop();
      camState = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'geweigerd' : 'geen';
    }
    if (done) { scanner.stop(); return; }
    renderCam();
  }

  function stopCam() {
    scanner.stop();
    camState = 'uit';
    renderCam();
  }

  const onVisible = () => { if (document.hidden && camState === 'aan') stopCam(); };
  document.addEventListener('visibilitychange', onVisible);

  // ---------- code ----------

  function showFout(text) {
    fout.textContent = text;
    fout.hidden = false;
  }

  function tryCode(text) {
    const r = cfg.readKoppelcode(text);
    if (!r) { showFout('Plak eerst de koppelcode in het vak.'); veld.focus(); return; }
    if (r.error) { showFout(GEEN_CODE); veld.focus(); return; }
    accept(r);
  }

  function accept(r) {
    if (done) return;
    done = true;
    stopCam();
    opts.onCode(r.code);
  }

  renderCam();
  return () => {
    done = true;
    scanner.stop();
    document.removeEventListener('visibilitychange', onVisible);
  };
}
