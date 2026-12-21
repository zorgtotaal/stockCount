// Service worker: keeps the app itself (pages, scripts, decoder) on the phone, so it opens
// without connection. Answers of the API are never stored here: requests to other addresses and
// everything that is not a plain GET are left alone.

const VERSION = 'v1';
const CACHE = 'voorraadtelling-' + VERSION;
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
  'js/main.js',
  'js/acties.js',
  'js/api.js',
  'js/config.js',
  'js/db.js',
  'js/loc.js',
  'js/nav.js',
  'js/scanner.js',
  'js/sound.js',
  'js/store.js',
  'js/ui.js',
  'js/wedge.js',
  'js/xlsx.js',
  'js/screens/artikel.js',
  'js/screens/controle.js',
  'js/screens/lijst.js',
  'js/screens/locatie.js',
  'js/screens/scannen.js',
  'js/screens/start.js',
  'js/screens/welkom.js',
  'vendor/barcode-detector.js',
  'vendor/zxing_reader.wasm',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('voorraadtelling-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // the API: straight to the network
  // Fresh from the network when there is connection (so an update of the app arrives at once),
  // from the phone when there is none or when the network is too slow to wait for.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, { ignoreSearch: true })
      || (req.mode === 'navigate' ? await cache.match('index.html') : undefined);
    const fresh = fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    });
    if (!cached) return fresh;
    fresh.catch(() => {}); // the copy on the phone is used instead
    const slow = new Promise((resolve) => setTimeout(() => resolve(cached), 3000));
    return Promise.race([fresh.catch(() => cached), slow]);
  })());
});
