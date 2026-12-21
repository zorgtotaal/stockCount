// Moving between screens. The screen is in the address after "#/", so the back button works.

/** Go to a screen, e.g. go('artikel/123') or go('lijst?filter=bezig'). */
export function go(path, { replace = false } = {}) {
  const hash = '#/' + path;
  if (replace) {
    history.replaceState(null, '', location.pathname + location.search + hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else if (location.hash === hash) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    location.hash = hash;
  }
}

/** '#/artikel/123?loc=A' -> {name: 'artikel', args: ['123'], query: URLSearchParams} */
export function parseRoute(hash) {
  const raw = (hash || '').replace(/^#\/?/, '');
  const [path, qs = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { name: parts[0] || '', args: parts.slice(1), query: new URLSearchParams(qs) };
}

// A barcode scanned on another screen (the list) is handed to the scan screen through here.
let pendingScan = null;
export function setPendingScan(code) { pendingScan = code; }
export function takePendingScan() { const c = pendingScan; pendingScan = null; return c; }
