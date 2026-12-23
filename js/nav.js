// Moving between screens. The screen is in the address after "#/", so the back button works.
//
// The app also remembers which screens lie behind the current one (the trail), so a button that
// returns to an earlier screen really goes back in the history instead of adding a new page.

const TRAIL = 'vt.pad';
let trail = [];
let at = 0;
try { trail = JSON.parse(sessionStorage.getItem(TRAIL)) || []; } catch (e) { /* no trail */ }

/** Call at every change of screen, before anything else reads the trail. */
export function track() {
  const st = history.state;
  if (st && typeof st.n === 'number') {
    at = st.n;                                  // back or forward, or a reload
  } else {
    at = trail.length ? at + 1 : 0;             // a new page in the history
    trail.length = Math.min(trail.length, at);
    history.replaceState({ n: at }, '');
  }
  trail[at] = location.hash;
  try { sessionStorage.setItem(TRAIL, JSON.stringify(trail)); } catch (e) { /* ignore */ }
}

// A state of a screen that the back button leaves (selecting in the list): one extra step in the
// history with the same address, so nothing is drawn again.
let layer = null;
export function openLayer(onBack) {
  at += 1;
  trail.length = at;
  trail[at] = location.hash;
  history.pushState({ n: at }, '');
  layer = onBack;
}
/** Leave it from the screen itself (back = true), or because another screen opened. */
export function closeLayer(back) {
  if (!layer) return;
  layer = null;
  if (back) history.back();
}
window.addEventListener('popstate', () => {
  if (!history.state || typeof history.state.n !== 'number') return;
  at = history.state.n;
  if (layer) { const fn = layer; layer = null; fn(); }
});

/** At start-up: a page without a place in the trail starts a new one. */
export function startTrail() {
  if (!(history.state && typeof history.state.n === 'number')) trail = [];
  track();
}

/** Go to a screen, e.g. go('artikel/123') or go('lijst?filter=bezig'). */
export function go(path, { replace = false } = {}) {
  const hash = '#/' + path;
  if (replace) {
    history.replaceState(history.state, '', location.pathname + location.search + hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else if (location.hash === hash) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    location.hash = hash;
  }
}

/**
 * Return to a screen: back in the history when it lies behind this one, else this page is
 * replaced by it (push: a new page is added instead).
 */
export function goBack(path, { push = false } = {}) {
  const want = parseRoute('#/' + path);
  for (let i = at - 1; i >= 0; i--) {
    if (!trail[i]) continue;
    const r = parseRoute(trail[i]);
    if (r.name === want.name && r.args.join('/') === want.args.join('/')) { history.go(i - at); return; }
  }
  go(path, { replace: !push });
}

/** '#/artikel/123?loc=A' -> {name: 'artikel', args: ['123'], query: URLSearchParams} */
export function parseRoute(hash) {
  const raw = (hash || '').replace(/^#\/?/, '');
  const [path, qs = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { name: parts[0] || '', args: parts.slice(1), query: new URLSearchParams(qs) };
}

/** The name of the screen that was shown before this one. */
let previous = '';
let current = '';
export function entered(name) { previous = current; current = name; }
export const cameFrom = () => previous;

// A barcode scanned on another screen (the list) is handed to the scan screen through here.
let pendingScan = null;
export function setPendingScan(code) { pendingScan = code; }
export function takePendingScan() { const c = pendingScan; pendingScan = null; return c; }

// What happened on one screen (location changed, count wiped) is told in the message slot of the next.
let news = '';
export function setNews(text) { news = text; }
export function takeNews() { const t = news; news = ''; return t; }

// A location picked for one article (not the current location) goes back to the article through here.
const extra = new Map();
export function extraLocs(id) {
  if (!extra.has(id)) extra.set(id, new Set());
  return extra.get(id);
}
