// IndexedDB cache for the two big things: the article list and the events already fetched.
// When IndexedDB is not available (some private modes) everything still works, only without
// a cache: the data is then fetched again after a reload.

const NAME = 'voorraadtelling';
const VERSION = 1;
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    let req;
    try {
      req = indexedDB.open(NAME, VERSION);
    } catch (e) { resolve(null); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('events')) db.createObjectStore('events', { autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function tx(store, mode, work) {
  return open().then((db) => {
    if (!db) return undefined;
    return new Promise((resolve) => {
      let result;
      let t;
      try { t = db.transaction(store, mode); } catch (e) { resolve(undefined); return; }
      t.oncomplete = () => resolve(result);
      t.onerror = () => resolve(undefined);
      t.onabort = () => resolve(undefined);
      work(t.objectStore(store), (v) => { result = v; });
    });
  });
}

export const db = {
  kvGet: (key) => tx('kv', 'readonly', (s, done) => { const r = s.get(key); r.onsuccess = () => done(r.result); }),
  kvSet: (key, value) => tx('kv', 'readwrite', (s) => { s.put(value, key); }),
  kvDelete: (key) => tx('kv', 'readwrite', (s) => { s.delete(key); }),
  eventsAll: () => tx('events', 'readonly', (s, done) => { const r = s.getAll(); r.onsuccess = () => done(r.result); }).then((v) => v || []),
  eventsAdd: (list) => tx('events', 'readwrite', (s) => { for (const e of list) s.add(e); }),
  eventsClear: () => tx('events', 'readwrite', (s) => { s.clear(); }),
};
