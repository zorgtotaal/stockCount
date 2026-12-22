// Start of the app: link the phone (setup link or koppelcode), load what is cached, show the right screen.

import { h, confirmDialog, alertDialog, closeSheets, fill, onSheetClosed } from './ui.js';
import * as cfg from './config.js';
import { errorText, ApiError } from './api.js';
import { S, subscribe, loadLocal, start, clearCaches } from './store.js';
import { entered, parseRoute, startTrail, track } from './nav.js';
import { bottomBar, frame, refreshSync, restButtons } from './parts.js';
import { unlockAudio } from './sound.js';
import * as welkom from './screens/welkom.js';
import * as koppelen from './screens/koppelen.js';
import * as startScreen from './screens/start.js';
import * as locatie from './screens/locatie.js';
import * as scannen from './screens/scannen.js';
import * as lijst from './screens/lijst.js';
import * as artikel from './screens/artikel.js';
import { mountControle, mountAfsluiten, resumeRuns } from './screens/controle.js';

const app = document.getElementById('app');
const banner = document.getElementById('melding');

const SCREENS = {
  '': startScreen.mount,
  welkom: welkom.mount,
  locatie: locatie.mount,
  scan: scannen.mount,
  lijst: lijst.mount,
  artikel: artikel.mount,
  controle: mountControle,
  afsluiten: mountAfsluiten,
  koppelen: (root) => koppelen.mount(root, { linked: true, onCode: useKoppelcode }),
};

/**
 * A koppelcode from the koppel screen (scanned or pasted) takes the same route as the koppellink:
 * put it in the address as "#setup=<code>" and start again, so boot() checks and stores it.
 */
function useKoppelcode(code) {
  history.replaceState(null, '', location.pathname + location.search + '#setup=' + code);
  location.reload();
}

let cleanup = null;
let linked = false;

function message(title, text, reload = false) {
  const bar = bottomBar({ slot: false });
  if (reload) bar.button({ text: 'Herlaad', key: 'herlaad', primary: true, onclick: () => location.reload() });
  fill(app, frame(bar, [h('div', { class: 'heading top' }, h('h1', null, title), h('p', { class: 'sub', 'data-t': 'bericht' }, text))]));
}

function render() {
  if (!linked) return;
  track();
  closeSheets();
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  const route = parseRoute(location.hash);
  let name = route.name in SCREENS ? route.name : '';
  if (!cfg.getNaam().trim() && name !== 'koppelen') name = 'welkom'; // first of all: who is counting
  window.scrollTo(0, 0);
  entered(name);
  restButtons();
  try {
    cleanup = SCREENS[name](app, route) || null;
  } catch (e) {
    console.error(e);
    message('Voorraadtelling', 'Er ging iets mis op dit scherm. Herlaad de pagina.', true);
  }
}

// ---------- line at the top, only for the two things that need a person ----------
// Everything else about saving is in the sync state at the top right of every screen.

function renderBanner() {
  const text = S.storageError ? 'Bewaren op deze telefoon lukt niet. Houd deze pagina open tot alles verstuurd is.'
    : S.net === 'sleutel' ? errorText(new ApiError('sleutel')) : '';
  banner.hidden = !text || !linked;
  if (banner.textContent !== text) banner.textContent = text;
}

// ---------- start-up ----------

async function boot() {
  // 1. Setup link: "#setup=..." holds the address and key of the API. Take it out of the address bar at once.
  const setup = cfg.readSetupFragment(location.hash);
  if (setup) {
    history.replaceState(null, '', location.pathname + location.search);
    const old = cfg.getApi();
    if (setup.error) {
      if (!old) { koppelen.mount(app, { melding: 'De koppellink is niet compleet. Scan of plak de koppelcode, of open de link opnieuw.', onCode: useKoppelcode }); return; }
      await alertDialog({ title: 'De koppellink is niet compleet', text: 'De telefoon blijft gekoppeld zoals hij was.' });
    } else if (old && old.u !== setup.u) {
      const ok = await confirmDialog({
        title: 'Deze telefoon opnieuw koppelen?',
        text: 'Deze telefoon is al gekoppeld. Met deze link wordt hij aan een andere telling gekoppeld.',
        ok: 'Ja, opnieuw koppelen',
      });
      if (ok) { await clearCaches(); cfg.setApi(setup); }
    } else {
      cfg.setApi(setup);
    }
    if (cfg.getApi()) history.replaceState(null, '', location.pathname + location.search + '#/welkom');
  }

  // 2. Not linked: the koppel screen (scan or paste the koppelcode). Nothing is sent anywhere.
  if (!cfg.getApi()) {
    koppelen.mount(app, { onCode: useKoppelcode });
    return;
  }
  linked = true;

  // 3. Show what this phone already has, then talk to the API.
  await loadLocal();
  const open = resumeRuns();
  if (open && cfg.getNaam().trim()) history.replaceState(null, '', location.pathname + location.search + (open === 'telling' ? '#/controle' : '#/afsluiten'));
  window.addEventListener('hashchange', render);
  subscribe(() => { renderBanner(); refreshSync(); });
  onSheetClosed(restButtons);
  startTrail();
  render();
  renderBanner();
  start();
}

// The setup link opened while the app is already on screen only changes the part after "#":
// start again, so the link is handled like on a fresh visit.
window.addEventListener('hashchange', () => { if (location.hash.startsWith('#setup=')) location.reload(); });

// sound is only allowed after a touch; iPhones want a finished tap (touchend or click)
for (const type of ['pointerdown', 'touchend', 'click']) document.addEventListener(type, unlockAudio, { passive: true });

window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); });
window.addEventListener('error', () => {
  // never leave a blank page behind
  if (!app.firstElementChild) message('Voorraadtelling', 'Er ging iets mis. Herlaad de pagina.');
});

if ('serviceWorker' in navigator) {
  // updateViaCache 'none': the browser always asks the site for a new sw.js, so a new version of the
  // app is noticed at the next start (see sw.js for how the files are then replaced).
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {}); });
}

boot().catch((e) => {
  console.error(e);
  message('Voorraadtelling', 'De app kon niet starten. Herlaad de pagina.', true);
});
