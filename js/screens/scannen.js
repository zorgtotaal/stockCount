// Scan screen: camera, Bluetooth scanner and typed barcodes all end up in handleCode().

import { h, clear, nf, toast, promptDialog, dialogOpen, locLabel, howMany, fill, put } from '../ui.js';
import { NO_LOC } from '../loc.js';
import { checkPanel } from '../checkmode.js';
import * as cfg from '../config.js';
import {
  subscribe, lookupCode, addCount, setCount, countAt, locsOf, totalOf, statusOf, noteOf, setNote,
  addUnknown, takesPart,
} from '../store.js';
import { CameraScanner, cameraAvailable } from '../scanner.js';
import { listenForScanner } from '../wedge.js';
import { beepOk, beepCheck, beepUnknown, beepChoose, unlockAudio } from '../sound.js';
import { markKlaar } from '../acties.js';
import { go, takePendingScan } from '../nav.js';

export function mount(root) {
  const loc = cfg.getLocatie();
  if (!loc) { go('locatie', { replace: true }); return undefined; }

  // card: null | {kind: 'art', a, code, undone, checked} (checked: scanned in check mode, not counted) | {kind: 'kies', code, list} | {kind: 'onbekend', code, aantal}
  //       | {kind: 'bewaard', code}
  let card = null;
  let camState = 'uit'; // uit | start | aan | geweigerd | geen
  let flashTimer = 0;

  const video = h('video', { playsinline: true, muted: true, 'aria-hidden': 'true' });
  const camBox = h('div', { class: 'camera', role: 'img', 'aria-label': 'Camerabeeld met scankader', 'data-t': 'camera' });
  const cardHost = h('div', { 'data-t': 'kaart' });
  const manual = h('input', {
    class: 'field', type: 'text', placeholder: 'Barcode intypen', 'aria-label': 'Barcode intypen', 'data-t': 'intypen',
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go', maxlength: 60,
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); submitManual(); } },
  });

  fill(root, h('div', { class: 'screen' },
    h('div', { class: 'row between' },
      h('a', { class: 'link', href: '#/' }, 'Terug'),
      h('a', { class: 'btn auto compact', href: '#/locatie', 'data-t': 'locatie' }, loc === NO_LOC ? 'Geen locatie' : 'Locatie ' + locLabel(loc))),
    camBox,
    cardHost,
    h('div', { class: 'row gap8' }, manual, h('button', { class: 'btn auto', 'data-t': 'intypen-ok', onclick: submitManual }, 'OK')),
    h('div', { class: 'spacer' }),
    h('a', { class: 'btn', href: '#/lijst' }, 'Barcode lukt niet? Zoek het artikel'),
    h('p', { class: 'foot' }, 'De Bluetooth-scanner werkt op dit scherm ook'),
  ));

  // ---------- camera ----------

  const scanner = new CameraScanner(video, (code) => handleCode(code));

  function renderCam() {
    clear(camBox);
    put(camBox, video);
    if (camState === 'aan') {
      put(camBox, 
        h('div', { class: 'hint' }, 'Richt op de barcode'),
        h('div', { class: 'frame' }),
        h('button', { class: 'cam-btn left', 'data-t': 'camera-uit', onclick: () => { cfg.setCameraWanted(false); stopCam(); } }, 'Camera uit'),
        scanner.torchSupported
          ? h('button', { class: 'cam-btn right' + (scanner.torchOn ? ' on' : ''), 'aria-pressed': String(scanner.torchOn), onclick: async () => { await scanner.setTorch(!scanner.torchOn); renderCam(); } }, scanner.torchOn ? 'Lamp uit' : 'Lamp aan')
          : null);
      camBox.dataset.decoder = scanner.kind;
      return;
    }
    const msg = {
      uit: 'De camera staat uit',
      start: 'Camera starten…',
      geweigerd: 'De camera is geweigerd. Zet hem aan bij de instellingen van je browser voor deze site',
      geen: 'Geen camera beschikbaar. Gebruik de Bluetooth-scanner of typ de barcode',
    }[camState];
    put(camBox, h('div', { class: 'cam-msg' }, h('div', null, msg),
      camState === 'uit' || camState === 'geweigerd'
        ? h('button', { class: 'cam-btn', style: 'position:static', 'data-t': 'camera-aan', onclick: () => { cfg.setCameraWanted(true); startCam(); } }, 'Camera aanzetten')
        : null));
  }

  async function startCam() {
    if (camState === 'start' || camState === 'aan') return;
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
    scanner.pause(blocking());
    renderCam();
  }

  function stopCam() {
    scanner.stop();
    camState = 'uit';
    renderCam();
  }

  function flash(kind) {
    camBox.classList.remove('hit', 'miss', 'check');
    camBox.classList.add(kind);
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => camBox.classList.remove('hit', 'miss', 'check'), 600);
  }

  const onVisible = () => {
    if (document.hidden) { if (camState === 'aan') { scanner.stop(); camState = 'uit'; renderCam(); } }
    else if (cfg.getCameraWanted() && camState === 'uit') startCam();
  };
  document.addEventListener('visibilitychange', onVisible);

  // ---------- scans ----------

  /** A choice or an unsaved unknown barcode is on screen: the camera waits. */
  const blocking = () => !!card && (card.kind === 'kies' || card.kind === 'onbekend');

  function setCard(c) {
    card = c;
    scanner.pause(blocking());
    renderCard();
  }

  function handleCode(raw) {
    const code = String(raw || '').trim();
    if (!code) return;
    if (card && card.kind === 'onbekend') { toast('Sla eerst de onbekende barcode op, of kies Overslaan'); return; }
    const list = lookupCode(code);
    if (!list.length) {
      beepUnknown();
      flash('miss');
      setCard({ kind: 'onbekend', code, aantal: 1 });
    } else if (list.length === 1) {
      count(list[0], code);
    } else {
      beepChoose();
      setCard({ kind: 'kies', code, list });
    }
  }

  function count(a, code) {
    // Finished article: check mode. The scan only shows what was counted, nothing is added.
    if (statusOf(a.id) === 'geteld') {
      beepCheck();
      flash('check');
      setCard({ kind: 'art', a, code, undone: false, checked: true });
      return;
    }
    addCount(a, loc, 1, code);
    beepOk();
    flash('hit');
    setCard({ kind: 'art', a, code, undone: false });
  }

  function submitManual() {
    const v = manual.value.trim();
    if (!v) return;
    manual.value = '';
    unlockAudio();
    handleCode(v);
  }

  // ---------- cards ----------

  function renderCard() {
    clear(cardHost);
    if (!card) return;
    if (card.kind === 'art') put(cardHost, artCard());
    else if (card.kind === 'kies') put(cardHost, chooseCard());
    else if (card.kind === 'onbekend') put(cardHost, unknownCard());
    else if (card.kind === 'bewaard') {
      put(cardHost, h('div', { class: 'card', 'data-t': 'onbekend-bewaard' },
        h('div', { class: 'tag' }, 'Onbekende barcode opgeslagen'),
        h('div', { class: 'art-sub' }, card.code + ' staat in de lijst met onbekende barcodes bij Controle en versturen')));
    }
  }

  function checkCard() {
    const { a, code } = card;
    const note = noteOf(a.id);
    return h('div', { class: 'card check col gap12', 'data-t': 'artikelkaart', 'data-id': a.id, 'data-status': 'geteld' },
      checkPanel(a, card.checked ? 'Deze scan is niet geteld' : ''),
      h('div', null,
        h('div', { class: 'art-name', 'data-t': 'kaart-naam' }, a.naam),
        h('div', { class: 'art-sub' }, [a.artnr ? 'Art.nr. ' + a.artnr : '', a.variant, code || a.barcode].filter(Boolean).join(' · '))),
      note ? h('div', { class: 'note-line', 'data-t': 'kaart-notitie' }, 'Notitie: ' + note) : null,
      h('a', { class: 'btn', href: '#/artikel/' + encodeURIComponent(a.id), 'data-t': 'open-artikel' }, 'Bekijk artikel'));
  }

  function artCard() {
    const { a, code } = card;
    if (statusOf(a.id) === 'geteld') return checkCard();
    const n = countAt(a.id, loc) || 0;
    const status = statusOf(a.id);
    const others = locsOf(a.id).filter(([l, v]) => l !== loc && v > 0);
    const note = noteOf(a.id);
    return h('div', { class: 'card col gap12', 'data-t': 'artikelkaart', 'data-id': a.id, 'data-status': status },
      h('div', null,
        h('div', { class: 'row between' },
          h('div', { class: 'tag' + (card.undone || card.checked ? ' orange' : ''), 'data-t': 'kaart-tag' }, card.checked ? 'Heropend: de volgende scan telt weer mee' : card.undone ? 'Ongedaan gemaakt' : 'Gescand en opgeslagen'),
          h('a', { class: 'link slim', href: '#/artikel/' + encodeURIComponent(a.id), 'data-t': 'open-artikel' }, 'Bekijk artikel')),
        h('div', { class: 'art-name', 'data-t': 'kaart-naam' }, a.naam),
        a.artnr ? h('div', { class: 'art-nr', 'data-t': 'kaart-artnr' }, 'Art.nr. ' + a.artnr) : null,
        h('div', { class: 'art-sub' }, [a.variant, code || a.barcode].filter(Boolean).join(' · ')),
        takesPart(a) ? null : h('div', { class: 'tag orange', style: 'margin-top:4px' }, 'Telt niet mee (boven de drempel)')),
      h('div', { class: 'row between' },
        h('button', { class: 'sq big', 'aria-label': 'Eén minder', 'data-t': 'min', disabled: n <= 0, onclick: () => { addCount(a, loc, -1, code); } }, '−'),
        h('button', { class: 'center', style: 'background:none;border:0;padding:0;min-height:56px', 'aria-label': 'Aantal typen', 'data-t': 'aantal-typen', onclick: typeCount },
          h('div', { class: 'count-big', 'data-t': 'aantal' }, nf(n)),
          h('div', { class: 'muted', style: 'font-size:12px' }, loc === NO_LOC ? 'geteld zonder locatie' : 'geteld op deze locatie')),
        h('button', { class: 'sq big', 'aria-label': 'Eén meer', 'data-t': 'plus', onclick: () => { addCount(a, loc, 1, code); } }, '+')),
      h('div', { class: 'note-line' }, `In ${cfg.systeem()} staat nu: ` + nf(a.voorraad),
        others.length ? ` · ook geteld: ${others.map(([l, v]) => `${locLabel(l)} ${nf(v)}`).join(', ')} (totaal ${nf(totalOf(a.id))})` : ''),
      note ? h('div', { class: 'note-line', 'data-t': 'kaart-notitie' }, 'Notitie: ' + note) : null,
      h('div', { class: 'row gap8' },
        h('button', { class: 'btn snug', 'data-t': 'ongedaan', disabled: card.undone || card.checked || status === 'niet', onclick: undo }, 'Ongedaan maken'),
        h('button', { class: 'btn snug', 'data-t': 'notitie', onclick: editNote }, 'Notitie')),
      h('button', { class: 'btn primary', 'data-t': 'klaar', disabled: status === 'niet', onclick: () => markKlaar(a) }, 'Klaar'),
    );
  }

  function undo() {
    if (!card || card.kind !== 'art' || card.undone || card.checked) return;
    addCount(card.a, loc, -1, card.code);
    card.undone = true;
    renderCard();
  }

  async function typeCount() {
    const { a } = card;
    const v = await promptDialog({ title: howMany(loc), value: countAt(a.id, loc) || 0, number: true });
    if (v !== null) setCount(a, loc, Number(v));
  }

  async function editNote() {
    const { a } = card;
    const v = await promptDialog({ title: 'Notitie bij dit artikel', value: noteOf(a.id) });
    if (v !== null && v !== noteOf(a.id)) setNote(a, v);
  }

  function chooseCard() {
    return h('div', { class: 'card col gap10', 'data-t': 'kieskaart' },
      h('div', null,
        h('div', { class: 'tag orange' }, `Deze barcode hoort bij ${card.list.length} artikelen`),
        h('div', { class: 'art-name' }, 'Welk artikel is het?'),
        h('div', { class: 'art-sub' }, card.code)),
      card.list.map((a) => h('button', { class: 'pick', 'data-t': 'kies', 'data-id': a.id, onclick: () => count(a, card.code) },
        h('div', { class: 'n' }, a.naam),
        h('div', { class: 's' }, [a.artnr ? 'Art.nr. ' + a.artnr : '', a.variant].filter(Boolean).join(' · ') || 'Zonder artikelnummer'))),
      h('button', { class: 'btn', 'data-t': 'kies-annuleer', onclick: () => setCard(null) }, 'Annuleer'));
  }

  function unknownCard() {
    const c = card;
    const num = h('div', { class: 'count-big', 'data-t': 'onbekend-aantal' }, nf(c.aantal));
    const minus = h('button', { class: 'sq big', 'aria-label': 'Eén minder', onclick: () => step(-1) }, '−');
    const note = h('input', {
      class: 'field mt', id: 'wat', type: 'text', maxlength: 200, 'data-t': 'onbekend-notitie', autocomplete: 'off', enterkeyhint: 'done',
      oninput: () => { save.disabled = !note.value.trim(); },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); store(); } },
    });
    const save = h('button', { class: 'btn primary', 'data-t': 'onbekend-opslaan', disabled: true, onclick: store }, 'Opslaan');
    function step(d) { c.aantal = Math.max(1, c.aantal + d); num.textContent = nf(c.aantal); minus.disabled = c.aantal <= 1; }
    function store() {
      if (!note.value.trim()) { note.focus(); return; }
      addUnknown(c.code, loc, c.aantal, note.value);
      setCard({ kind: 'bewaard', code: c.code });
    }
    minus.disabled = true;
    return h('div', { class: 'card col gap12', 'data-t': 'onbekendkaart' },
      h('div', null,
        h('div', { class: 'tag red' }, 'Onbekende barcode'),
        h('div', { class: 'art-name', 'data-t': 'onbekend-code' }, c.code),
        h('div', { class: 'art-sub' }, 'Staat niet in de artikellijst. Leg vast wat het is, dan gaat er niets verloren')),
      h('div', { class: 'row between' },
        minus,
        h('div', { class: 'center' }, num, h('div', { class: 'muted', style: 'font-size:12px' }, loc === NO_LOC ? 'stuks zonder locatie' : 'stuks op ' + locLabel(loc))),
        h('button', { class: 'sq big', 'aria-label': 'Eén meer', 'data-t': 'onbekend-plus', onclick: () => step(1) }, '+')),
      h('div', null, h('label', { class: 'label', for: 'wat' }, 'Wat is het?'), note),
      h('div', { class: 'row gap8' },
        h('button', { class: 'btn', 'data-t': 'onbekend-overslaan', onclick: () => setCard(null) }, 'Overslaan'),
        save));
  }

  // ---------- wiring ----------

  const stopWedge = listenForScanner((code) => { unlockAudio(); handleCode(code); }, () => !dialogOpen());
  // counts can change while the card is shown (plus, minus, another phone): keep the article card fresh
  const unsub = subscribe(() => { if (card && card.kind === 'art') renderCard(); });

  renderCam();
  if (cfg.getCameraWanted()) startCam();
  const waiting = takePendingScan();
  if (waiting) handleCode(waiting);

  return () => {
    stopWedge();
    unsub();
    document.removeEventListener('visibilitychange', onVisible);
    clearTimeout(flashTimer);
    scanner.stop();
  };
}
