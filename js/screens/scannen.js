// Scan screen: camera, Bluetooth scanner and typed barcodes all end up in handleCode().
// The parts of the screen never move: a scan changes what is in the card, in the message slot and
// on the button, and nothing else.

import { h, promptDialog, dialogOpen, howMany, fill } from '../ui.js';
import { icon } from '../icons.js';
import * as cfg from '../config.js';
import {
  subscribe, article, lookupCode, addCount, setCount, countAt, locsOf, totalOf, statusOf, noteOf, setHeropen, undoScan, addUnknown, isLocked,
} from '../store.js';
import { CameraScanner, cameraAvailable } from '../scanner.js';
import { listenForScanner } from '../wedge.js';
import { beepOk, beepCheck, beepUnknown, beepChoose, unlockAudio } from '../sound.js';
import { markKlaar, takeIn } from '../acties.js';
import { articleCard, bottomBar, cardHead, countRow, frame, HERE, LEFT_OUT, LOCKED, locBar, placeCard, topBar } from '../parts.js';
import { cameFrom, go, takeNews, takePendingScan } from '../nav.js';

// what was on the card, for the way back from the article screen or the location screen
let kept = null;

export function mount(root) {
  const loc = cfg.getLocatie();
  if (!loc) { go('locatie', { replace: true }); return undefined; }

  // card: null | {kind: 'art', id, code} | {kind: 'kies', code, list} | {kind: 'onbekend', code, aantal, wat}
  let card = kept && kept.loc === loc && ['artikel', 'locatie'].includes(cameFrom()) ? kept.card : null;
  // the last message in the slot: null | {type: 'plus', first} (a scan that can be undone) | {type: 'tekst', text}
  let msg = null;
  let camState = 'uit'; // uit | start | aan | geweigerd | geen
  let flashTimer = 0;

  const bar = bottomBar();
  const video = h('video', { playsinline: true, muted: true, 'aria-hidden': 'true' });
  const mark = h('div', { class: 'frame' });
  const camMsg = h('div', { class: 'cam-msg' });
  const camOff = h('button', { class: 'cam-btn left', 'aria-label': 'Camera uit', 'data-t': 'camera-uit', onclick: () => { cfg.setCameraWanted(false); stopCam(); } }, icon('camoff', 22));
  const lamp = h('button', { class: 'cam-btn right', 'data-t': 'lamp', onclick: async () => { await scanner.setTorch(!scanner.torchOn); renderCam(); } }, icon('lamp', 22));
  const camBox = h('div', { class: 'camera', role: 'group', 'aria-label': 'Camerabeeld met scankader', 'data-t': 'camera' }, video, mark, camMsg, camOff, lamp);
  const cardHost = h('div', { class: 'cardhost', 'data-t': 'kaart' });
  const manual = h('input', {
    class: 'field', type: 'text', placeholder: 'Barcode intypen', 'aria-label': 'Barcode intypen', 'data-t': 'intypen',
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go', maxlength: 60,
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); submitManual(); } },
  });

  fill(root, frame(bar, [
    topBar({ back: 'Start' }),
    locBar(loc, () => go('locatie')),
    camBox,
    h('div', { class: 'typerow' }, manual, h('button', { class: 'choice', 'data-t': 'intypen-ok', onclick: submitManual }, 'OK')),
    cardHost,
  ]));

  // ---------- camera ----------

  const scanner = new CameraScanner(video, (code) => handleCode(code));

  function renderCam() {
    const on = camState === 'aan';
    const wait = on && blocking();
    camBox.dataset.state = camState;
    camBox.classList.toggle('wait', wait);
    video.hidden = mark.hidden = camOff.hidden = !on;
    lamp.hidden = !on || !scanner.torchSupported;
    lamp.setAttribute('aria-pressed', String(!!scanner.torchOn));
    lamp.setAttribute('aria-label', scanner.torchOn ? 'Lamp uit' : 'Lamp aan');
    camMsg.hidden = on;
    if (on) {
      camBox.dataset.decoder = scanner.kind;
      const flashing = ['hit', 'miss', 'check'].find((c) => camBox.classList.contains(c));
      fill(mark, wait ? [icon('pause', 20), 'Camera wacht'] : flashing === 'hit' ? icon('check', 36) : flashing === 'check' ? icon('lock', 32) : null);
      return;
    }
    const text = {
      uit: 'De camera staat uit',
      start: 'Camera starten…',
      geweigerd: 'De camera is geweigerd. Zet hem aan bij de instellingen van je browser voor deze site',
      geen: 'Geen camera gevonden. Gebruik de Bluetooth-scanner of typ de barcode',
    }[camState];
    fill(camMsg, h('span', null, text), camState === 'uit' || camState === 'geweigerd'
      ? h('button', { class: 'cam-btn wide', 'data-t': 'camera-aan', onclick: () => { cfg.setCameraWanted(true); startCam(); } }, camState === 'uit' ? 'Camera aanzetten' : 'Opnieuw')
      : null);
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
    renderCam();
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { camBox.classList.remove('hit', 'miss', 'check'); renderCam(); }, 900);
  }

  const onVisible = () => {
    if (document.hidden) { if (camState === 'aan') stopCam(); }
    else if (cfg.getCameraWanted() && camState === 'uit') startCam();
  };
  document.addEventListener('visibilitychange', onVisible);

  // ---------- scans ----------

  /** A choice or an unsaved unknown barcode is on screen: the camera waits. */
  const blocking = () => !!card && (card.kind === 'kies' || card.kind === 'onbekend');

  function show(c, m = null) {
    card = c;
    msg = m;
    kept = { loc, card };
    scanner.pause(blocking());
    renderCam();
    render();
  }

  function handleCode(raw) {
    const code = String(raw || '').trim();
    if (!code) return;
    if (card && card.kind === 'onbekend') {
      beepUnknown();
      msg = { type: 'tekst', text: 'Bewaar eerst deze barcode' };
      render();
      return;
    }
    const list = lookupCode(code);
    if (!list.length) {
      beepUnknown();
      show({ kind: 'onbekend', code, aantal: 1, wat: '' });
      flash('miss');
    } else if (list.length === 1) {
      count(list[0], code);
    } else {
      beepChoose();
      show({ kind: 'kies', code, list });
    }
  }

  function count(a, code) {
    // Finished, or left out of the count: the scan only shows the article, nothing is added.
    if (isLocked(statusOf(a.id))) {
      beepCheck();
      show({ kind: 'art', id: a.id, code });
      flash('check');
      return;
    }
    const first = countAt(a.id, loc) === undefined;
    addCount(a, loc, 1, code);
    beepOk();
    show({ kind: 'art', id: a.id, code }, { type: 'plus', first });
    flash('hit');
  }

  function submitManual() {
    const v = manual.value.trim();
    if (!v) return;
    manual.value = '';
    unlockAudio();
    handleCode(v);
  }

  // ---------- card, message slot and button ----------

  const toList = { text: 'Zoek in de lijst', key: 'zoek-lijst', onclick: () => go('lijst') };
  const skip = { text: 'Overslaan', key: 'overslaan', onclick: () => show(null) };

  function render() {
    const said = msg && msg.type === 'tekst' ? { text: msg.text, icon: 'check' } : null;
    if (!card) {
      placeCard(cardHost, 'wacht', waitingCard);
      bar.message(said);
      bar.button(toList);
    } else if (card.kind === 'kies') {
      placeCard(cardHost, 'kies ' + card.code, chooseCard);
      bar.message({ text: 'Nog niet geteld', action: skip });
      bar.button(toList);
    } else if (card.kind === 'onbekend') {
      placeCard(cardHost, 'onbekend ' + card.code, unknownCard);
      bar.message({ text: said ? said.text : 'Nog niet bewaard', action: skip });
      bar.button({ text: 'Bewaar en scan verder', key: 'onbekend-opslaan', primary: true, disabled: !card.wat.trim(), onclick: store });
    } else {
      renderArticle(said);
    }
  }

  function renderArticle(said) {
    const a = article(card.id);
    if (!a) { show(null); return; }
    const { code } = card;
    const n = countAt(a.id, loc);
    const status = statusOf(a.id);
    const total = totalOf(a.id);
    const elsewhere = locsOf(a.id).some(([l, v]) => l !== loc && v > 0);
    const step = (d) => { msg = null; addCount(a, loc, d, code); };
    placeCard(cardHost, JSON.stringify(['art', a.id, code, n, status, total, elsewhere, noteOf(a.id), a.voorraad, a.naam, a.locatieSysteem]), () => articleCard({
      a, code, status,
      rows: [{ loc, title: 'Geteld', sub: HERE(loc), n: status === 'niet' ? undefined : status === 'uit' ? n : n || 0, onStep: step, onType: typeCount }],
      total: elsewhere ? total : undefined,
      counted: status === 'niet' || status === 'uit' ? undefined : total,
      same: a.locatieSysteem === loc,
      link: h('a', { class: 'link', href: `#/artikel/${encodeURIComponent(a.id)}?van=scan`, 'data-t': 'open-artikel' }, 'Details', icon('right', 18)),
    }));
    if (status === 'geteld') {
      bar.message(LOCKED);
      bar.button({ text: 'Heropenen', key: 'heropen', onclick: () => { msg = { type: 'tekst', text: 'Heropend · scannen telt weer mee' }; setHeropen(a); } });
      return;
    }
    if (status === 'uit') {
      bar.message(LEFT_OUT);
      bar.button({ text: 'Weer meetellen', key: 'meetellen', onclick: () => { msg = { type: 'tekst', text: 'Telt weer mee' }; takeIn(a); } });
      return;
    }
    bar.message(msg && msg.type === 'plus' ? { text: '+1 gescand', icon: 'check', action: { text: 'Ongedaan maken', key: 'ongedaan', onclick: undo } } : said);
    if (status === 'niet') bar.button(toList);
    else bar.button({ text: 'Klaar met dit artikel', key: 'klaar', primary: true, onclick: async () => { msg = null; await markKlaar(a); render(); } });
  }

  function undo() {
    if (!msg || msg.type !== 'plus') return;
    const { first } = msg;
    msg = { type: 'tekst', text: 'Scan ongedaan gemaakt' };
    undoScan(article(card.id), loc, first, card.code);
    render();
  }

  async function typeCount() {
    const a = article(card.id);
    const v = await promptDialog({ title: howMany(loc), value: countAt(a.id, loc) ?? '', number: true });
    if (v !== null) { msg = null; setCount(a, loc, Number(v)); render(); }
  }

  const waitingCard = () => h('div', { class: 'card art waiting', 'data-t': 'wachtkaart' }, h('div', { class: 'name' }, 'Scan een barcode'), h('div', { class: 'sub' }, 'Elke scan telt één erbij'));

  function chooseCard() {
    return h('div', { class: 'card art choose', 'data-t': 'kieskaart' },
      cardHead(h('span', { class: 'pill dark' }, `${card.list.length} artikelen`), 'Welk artikel is het?', card.code),
      h('div', { class: 'picks' }, card.list.map((a) => h('button', { class: 'pick', 'data-t': 'kies', 'data-id': a.id, onclick: () => count(a, card.code) },
        h('span', { class: 'a' }, a.naam), h('span', { class: 'b' }, [a.artnr, a.variant].filter(Boolean).join(' · ') || 'Zonder artikelnummer')))));
  }

  function unknownCard() {
    const c = card;
    const host = h('div');
    const draw = () => fill(host, countRow({ loc, title: 'Aantal', sub: HERE(loc), n: c.aantal, min: 1,
      onStep: (d) => { c.aantal = Math.max(1, c.aantal + d); draw(); }, onType: async () => {
        const v = await promptDialog({ title: 'Hoeveel zijn het er?', value: c.aantal, number: true });
        if (v !== null) { c.aantal = Math.max(1, Number(v)); draw(); }
      } }));
    draw();
    const wat = h('input', {
      class: 'field', id: 'wat', type: 'text', maxlength: 200, value: c.wat, 'data-t': 'onbekend-notitie', autocomplete: 'off', enterkeyhint: 'done',
      placeholder: 'Bijvoorbeeld: krukdop grijs',
      oninput: () => { c.wat = wat.value; render(); },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); store(); } },
    });
    return h('div', { class: 'card art unknown', 'data-t': 'onbekendkaart' },
      cardHead(h('span', { class: 'pill dark' }, 'Onbekend'), c.code, 'Deze barcode staat niet in de lijst', null, 'onbekend-code'),
      host, h('label', { for: 'wat' }, 'Wat is het?'), wat);
  }

  function store() {
    if (!card.wat.trim()) { document.getElementById('wat').focus(); return; }
    addUnknown(card.code, loc, card.aantal, card.wat);
    show(null, { type: 'tekst', text: 'Barcode bewaard' });
  }

  // ---------- wiring ----------

  const stopWedge = listenForScanner((code) => { unlockAudio(); handleCode(code); }, () => !dialogOpen());
  // counts can change while the card is shown (plus, minus, another phone): keep the article card fresh
  const unsub = subscribe(() => { if (card && card.kind === 'art') render(); });

  const news = takeNews();
  if (card && card.code) scanner.hold(card.code); // still in front of the camera: not a new scan
  show(card, news ? { type: 'tekst', text: news } : null);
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
