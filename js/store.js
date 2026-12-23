// Data of the count on this phone.
//
// - The article list comes from the API and is cached (IndexedDB) per list version.
// - Counts are never edited: every change is an event that is appended ("plus 1 at this location",
//   "set to 4", "finished", ...). Events made on this phone go to an outbox that is kept until
//   the API has confirmed them.
// - Everything shown (totals per article, green/orange, progress) is derived here from
//   articles + events.

import { api, ApiError } from './api.js';
import * as cfg from './config.js';
import { db } from './db.js';
import { normLoc, SHOWROOM, WERKPLAATS, NO_LOC } from './loc.js';

const POLL_MS = 20000;
const BATCH = 200;

export const S = {
  meta: cfg.getMeta(),        // telling_naam, drempel, artikelen_versie, artikelen_aantal
  articles: [],               // all articles, sorted by name
  artState: 'leeg',           // leeg | laden | klaar | fout
  artError: null,
  net: 'onbekend',            // onbekend | ok | verbinding | sleutel | api
  netError: null,
  lastSaved: cfg.getLastSaved(),
  storageError: false,
  eventsLoaded: false,        // true after the first successful fetch of events from the API
};

let artVersie = '';           // version of the list in memory
let artLoadedFor = '';        // the version the API asked for when that list was loaded
const byId = new Map();       // option_id (string) -> article
const byCode = new Map();     // barcode or ean (lower case) -> [article, ...]

let serverEvents = [];        // events as stored by the API, in its order
const seenIds = new Set();    // event ids present in serverEvents
let outbox = cfg.outboxLoad(); // [{s: seq, st: 'w' (waiting) | 'v' (sent, not yet seen in the list), a: ackedAt, ev}]
let counts = new Map();       // option_id -> {locs: Map(loc -> value), klaar, hoofd, note, counted, teller, tijd}
let restored = new Set();     // wipes that were taken back ('herstel'): they never happened
let unknowns = [];            // 'onbekend' events: barcodes that are not in the article list
let statsCache = null;

// ---------- change notification ----------

const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
let queued = false;
function notify() {
  statsCache = null;
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    for (const fn of [...listeners]) { try { fn(); } catch (e) { console.error(e); } }
  });
}

// ---------- articles ----------

/**
 * Some column names of the API contain the name of the system behind it. The app knows those
 * columns by the fixed part of their name and uses its own names from here on.
 */
export function neutralColumn(k) {
  const name = String(k);
  if (/^voorraad_/.test(name)) return 'voorraad_systeem';
  if (/^locatie_/.test(name) && !/^locatie_(wordt|actie|voor|verzonden|na|resultaat)$/.test(name)) return 'locatie_systeem';
  if (/_nu$/.test(name)) return 'systeem_nu';
  return name;
}

function setArticles(versie, kolommen, rijen) {
  const ix = {};
  kolommen.forEach((k, i) => { ix[neutralColumn(k)] = i; });
  const col = (r, name) => { const i = ix[name]; const v = i === undefined ? '' : r[i]; return v === null || v === undefined ? '' : v; };
  const list = [];
  byId.clear();
  byCode.clear();
  for (const r of rijen) {
    const rawId = col(r, 'option_id');
    if (rawId === '') continue;
    const artikelnummer = String(col(r, 'artikelnummer')).trim();
    const lev = String(col(r, 'leverancier_artikelnummer')).trim();
    const a = {
      id: String(rawId),
      rawId,
      artikelnummer,
      lev,
      artnr: artikelnummer || lev,               // what is shown as "Art.nr."
      naam: String(col(r, 'naam')).trim() || '(zonder naam)',
      variant: String(col(r, 'variant')).trim(),
      barcode: String(col(r, 'barcode')).trim(),
      ean: String(col(r, 'ean')).trim(),
      voorraad: Number(col(r, 'voorraad_systeem')) || 0,
      locatieSysteem: normLoc(col(r, 'locatie_systeem')),
    };
    a.hay = [a.naam, a.variant, a.artikelnummer, a.lev, a.barcode, a.ean].join(' ').toLowerCase();
    list.push(a);
    byId.set(a.id, a);
    for (const code of new Set([a.barcode.toLowerCase(), a.ean.toLowerCase()])) {
      if (!code) continue;
      const arr = byCode.get(code);
      if (arr) arr.push(a); else byCode.set(code, [a]);
    }
  }
  const coll = new Intl.Collator('nl', { sensitivity: 'base', numeric: true });
  list.sort((x, y) => coll.compare(x.naam, y.naam) || coll.compare(x.variant, y.variant) || coll.compare(x.id, y.id));
  // articles with the same name are told apart by their variant in the list
  const names = new Map();
  for (const a of list) names.set(a.naam, (names.get(a.naam) || 0) + 1);
  for (const a of list) a.sameName = names.get(a.naam) > 1;
  S.articles = list;
  artVersie = String(versie || '');
  S.artState = 'klaar';
  S.artError = null;
}

let articlesLoading = null;
/** Load the article list when there is none yet, or when the API reports another version. */
export function ensureArticles(force = false) {
  const want = String(S.meta.artikelen_versie || '');
  const current = S.articles.length > 0 && (!want || want === artVersie || want === artLoadedFor);
  if (current && !force) return Promise.resolve();
  if (articlesLoading) return articlesLoading;
  articlesLoading = (async () => {
    if (!S.articles.length) { S.artState = 'laden'; notify(); }
    try {
      const r = await api.artikelen();
      if (!Array.isArray(r.kolommen) || !Array.isArray(r.rijen)) throw new ApiError('api', 'artikelen');
      setArticles(r.versie, r.kolommen, r.rijen);
      artLoadedFor = want;
      await db.kvSet('artikelen', { versie: r.versie, voor: want, kolommen: r.kolommen, rijen: r.rijen });
      setNet('ok');
    } catch (e) {
      if (!S.articles.length) { S.artState = 'fout'; S.artError = e; }
      noteError(e);
    } finally {
      articlesLoading = null;
      notify();
    }
  })();
  return articlesLoading;
}

export const article = (id) => byId.get(String(id)) || null;

/**
 * All articles whose barcode or EAN equals the scanned code. The code is also tried with one
 * leading zero added or removed (a UPC-A code is sometimes read as EAN-13 and the other way round).
 */
export function lookupCode(code) {
  const c = String(code || '').trim().toLowerCase();
  if (!c) return [];
  const tries = [c, '0' + c];
  if (c.length > 1 && c.startsWith('0')) tries.push(c.slice(1));
  const found = [];
  for (const t of tries) for (const a of byCode.get(t) || []) if (!found.includes(a)) found.push(a);
  return found;
}

export const drempel = () => (typeof S.meta.drempel === 'number' ? S.meta.drempel : Infinity);
/** Articles above the threshold are not part of the count. */
export const takesPart = (a) => a.voorraad <= drempel();

// ---------- derived state ----------

function entry(id) {
  let c = counts.get(id);
  if (!c) { c = { locs: new Map(), klaar: false, hoofd: '', note: '', counted: false, teller: '', tijd: '', uit: false }; counts.set(id, c); }
  return c;
}

const num = (v) => { const n = Number(v); return isFinite(n) ? Math.trunc(n) : 0; };

function apply(ev) {
  if (ev.type === 'onbekend') { unknowns.push(ev); return; }
  if (ev.option_id === '' || ev.option_id === null || ev.option_id === undefined) return;
  const c = entry(String(ev.option_id));
  switch (ev.type) {
    case 'plus':
    case 'zet': {
      const loc = normLoc(ev.locatie) || NO_LOC;
      c.locs.set(loc, ev.type === 'zet' ? Math.max(0, num(ev.aantal)) : (c.locs.get(loc) || 0) + num(ev.aantal));
      c.counted = true;
      c.teller = ev.teller || '';
      c.tijd = ev.ontvangen_op || ev.tijd_telefoon || '';
      break;
    }
    case 'klaar': c.klaar = true; break;
    case 'heropen': c.klaar = false; break;
    case 'hoofdlocatie': c.hoofd = normLoc(ev.locatie); break;
    case 'verplaats': {                      // everything counted at one location now lies at another
      const van = normLoc(ev.notitie) || NO_LOC;
      const naar = normLoc(ev.locatie) || NO_LOC;
      if (van === naar || !c.locs.has(van)) break;
      const n = Math.max(0, c.locs.get(van));
      c.locs.delete(van);
      c.locs.set(naar, Math.max(0, c.locs.get(naar) || 0) + n);
      if (c.hoofd === van) c.hoofd = naar;
      break;
    }
    case 'meetellen':                        // 'nee': left out of the count; what was counted is kept, but does not count
      if (ev.notitie === 'nee' || ev.notitie === 'ja') c.uit = ev.notitie === 'nee';
      break;
    case 'wis': {                            // the note stays
      if (restored.has(ev.event_id)) break;
      // with a location ('-' = counted without location) only that location is wiped; without one, or
      // when nothing is left, the article is not counted again
      const loc = normLoc(ev.locatie);
      if (loc) {
        if (!c.locs.delete(loc)) break;
        if (c.hoofd === loc) c.hoofd = '';
        if (c.locs.size) break;
      }
      Object.assign(c, { locs: new Map(), klaar: false, hoofd: '', counted: false, teller: '', tijd: '' });
      break;
    }
    case 'notitie': c.note = ev.notitie === null || ev.notitie === undefined ? '' : String(ev.notitie); break;
    default: /* a type this version does not know: ignore */
  }
}

function rebuild() {
  counts = new Map();
  unknowns = [];
  restored = new Set();
  for (const ev of serverEvents) if (ev.type === 'herstel') restored.add(String(ev.notitie));
  for (const o of outbox) if (o.ev.type === 'herstel') restored.add(String(o.ev.notitie));
  for (const ev of serverEvents) apply(ev);
  for (const o of outbox) if (!seenIds.has(o.ev.event_id)) apply(o.ev);
}

/** null when nothing is known about the article yet. */
export const countOf = (id) => counts.get(String(id)) || null;

/**
 * 'niet' (not counted) | 'bezig' (orange: counted, not finished) | 'geteld' (green: finished) |
 * 'uit' ("telt niet mee": left out of the count by hand, whatever was counted)
 */
export function statusOf(id) {
  const c = counts.get(String(id));
  if (c && c.uit) return 'uit';
  if (!c || !c.counted) return 'niet';
  return c.klaar ? 'geteld' : 'bezig';
}

/** Count at one location; a sum below 0 counts as 0. undefined when never counted there. */
export function countAt(id, loc) {
  const c = counts.get(String(id));
  return c && c.locs.has(loc) ? Math.max(0, c.locs.get(loc)) : undefined;
}

/** [[location, value], ...] in the order in which they were first counted. */
export function locsOf(id) {
  const c = counts.get(String(id));
  return c ? [...c.locs].map(([loc, v]) => [loc, Math.max(0, v)]) : [];
}

export function totalOf(id) {
  let t = 0;
  for (const [, v] of locsOf(id)) t += v;
  return t;
}

export const noteOf = (id) => { const c = counts.get(String(id)); return c ? c.note : ''; };

const isWarehouse = (loc) => loc !== SHOWROOM && loc !== WERKPLAATS && loc !== NO_LOC;

/**
 * The location that goes into the stock system for this article:
 * the chosen one when it still holds stock; else the only location with stock; else the warehouse
 * compartment with the most (first counted on a tie); else showroom or werkplaats with the most;
 * else (only counted without location) '-': the location in the stock system then stays as it is.
 * Returns {loc, chosen, options: [[loc, value], ...]} where options are the locations with stock.
 */
export function mainLocation(id) {
  const c = counts.get(String(id));
  const options = locsOf(id).filter(([, v]) => v > 0);
  if (!options.length) return { loc: '', chosen: false, options };
  if (c.hoofd && options.some(([loc]) => loc === c.hoofd)) return { loc: c.hoofd, chosen: true, options };
  if (options.length === 1) return { loc: options[0][0], chosen: false, options };
  const wh = options.filter(([loc]) => isWarehouse(loc));
  const known = options.filter(([loc]) => loc !== NO_LOC);
  const pool = wh.length ? wh : known.length ? known : options;
  let best = pool[0];
  for (const o of pool) if (o[1] > best[1]) best = o;
  return { loc: best[0], chosen: false, options };
}

/** Barcodes that were scanned but are not in the article list (newest first). */
export const unknownList = () => unknowns.slice().reverse();

/** Nothing can be counted on this article now: finished, or left out of the count. */
export const isLocked = (status) => status === 'geteld' || status === 'uit';

/** Progress over the articles that take part: {totaal, geteld, bezig, niet}. uit: left out by hand, not in totaal. */
export function stats() {
  if (statsCache) return statsCache;
  const st = { totaal: 0, geteld: 0, bezig: 0, niet: 0, uit: 0 };
  for (const a of S.articles) {
    const status = statusOf(a.id);
    if (status === 'uit') { st.uit++; continue; }
    if (!takesPart(a)) continue;
    st.totaal++;
    st[status]++;
  }
  statsCache = st;
  return st;
}

/** Every article that is still orange, also the ones above the threshold. */
export const bezigArticles = () => S.articles.filter((a) => statusOf(a.id) === 'bezig');

// ---------- making events ----------

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const x = Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

function makeEvent(type, fields) {
  return {
    event_id: uuid(),
    tijd_telefoon: new Date().toISOString(),
    teller: cfg.getNaam(),
    type,
    option_id: '',
    barcode: '',
    locatie: '',
    aantal: '',
    notitie: '',
    ...fields,
    ...(fields.locatie === NO_LOC && type !== 'hoofdlocatie' && type !== 'wis' ? { locatie: '' } : {}),
    toestel: cfg.getToestel(),
  };
}

function emit(type, fields) {
  const ev = makeEvent(type, fields);
  const o = { s: cfg.nextSeq(), st: 'w', a: 0, ev };
  if (!cfg.outboxPut(o)) S.storageError = true;
  outbox.push(o);
  apply(ev);
  notify();
  scheduleFlush(0);
  return ev;
}

/**
 * Many events at once, [[type, fields], ...], in this order: all of them are stored on this phone or
 * none (false: they do not fit). Sending goes on by itself, in batches of BATCH.
 */
function emitAll(list) {
  const made = [];
  for (const [type, fields] of list) {
    const o = { s: cfg.nextSeq(), st: 'w', a: 0, ev: makeEvent(type, fields) };
    if (!cfg.outboxPut(o)) { for (const m of made) cfg.outboxRemove(m.ev.event_id); return false; }
    made.push(o);
  }
  for (const o of made) outbox.push(o);
  if (made.some((o) => o.ev.type === 'herstel')) rebuild(); else for (const o of made) apply(o.ev);
  notify();
  scheduleFlush(0);
  return made.map((o) => o.ev);
}

const ref = (a, barcode) => ({ option_id: a.rawId, barcode: barcode || a.barcode || a.ean || '' });

/** Add n (may be negative) to the count of this article at this location. A scan is +1. */
export function addCount(a, loc, n, barcode) {
  return emit('plus', { ...ref(a, barcode), locatie: loc, aantal: n });
}

/** Set the count of this article at this location to an exact number (typed in). */
export function setCount(a, loc, aantal) {
  return emit('zet', { ...ref(a), locatie: loc, aantal: Math.max(0, num(aantal)) });
}

/** Green: this article is finished. */
export const setKlaar = (a) => emit('klaar', ref(a));
/** Back to orange. */
export const setHeropen = (a) => emit('heropen', ref(a));
/** Which of the counted locations goes into the stock system. */
export const setHoofdlocatie = (a, loc) => emit('hoofdlocatie', { ...ref(a), locatie: loc });
export const setNote = (a, text) => emit('notitie', { ...ref(a), notitie: String(text).trim().slice(0, 300) });

/**
 * Does the API handle this event type in the preview and when sending? An older API stores an
 * unknown type but does nothing with it, so the app only makes these events when the API says so.
 */
export const canDo = (type) => Array.isArray(S.meta.functies) && S.meta.functies.includes(type);

// ---------- many articles at once; each returns false when it does not fit on this phone ----------

/** "Telt niet mee" (mee = false) and "Weer meetellen" (mee = true). Only when canDo('meetellen'). */
export const setMeetellen = (list, mee) => emitAll(list.map((a) => ['meetellen', { ...ref(a), notitie: mee ? 'ja' : 'nee' }])) !== false;
export const finishAll = (list) => emitAll(list.map((a) => ['klaar', ref(a)])) !== false;
export const reopenAll = (list) => emitAll(list.map((a) => ['heropen', ref(a)])) !== false;
/** Wipe whole articles. Returns what restoreAll() needs to take it back. Only when canDo('herstel'). */
export const wipeAll = (list) => emitAll(list.map((a) => ['wis', { ...ref(a), aantal: totalOf(a.id), notitie: wipeText(locsOf(a.id)) }]));
/** The wipes never happened: numbers, and the time and name of the counts, are what they were. */
export const restoreAll = (wipes) => emitAll(wipes.map((w) => ['herstel', { option_id: w.option_id, barcode: w.barcode, notitie: w.event_id }])) !== false;

/** Everything counted at `van` lies at `naar`. The time of the count stays what it was. */
export function moveCount(a, van, naar) {
  const n = countAt(a.id, van);
  if (n === undefined || van === naar) return;
  emit('verplaats', { ...ref(a), locatie: naar, aantal: n, notitie: van === NO_LOC ? '' : van });
}

const wipeText = (locs) => locs.map(([l, v]) => `${l === NO_LOC ? 'geen locatie' : l}: ${v}`).join(', ').slice(0, 300);

/** The article is not counted again. The wiped numbers go along, so the sheet shows what was removed. */
export function wipeCount(a) {
  emit('wis', { ...ref(a), aantal: totalOf(a.id), notitie: wipeText(locsOf(a.id)) });
}

/** Wipe what was counted at one location; the rest stays. Only when canDo('wis_locatie'). */
export function wipeLocation(a, loc) {
  const n = countAt(a.id, loc);
  if (n !== undefined) emit('wis', { ...ref(a), locatie: loc, aantal: n, notitie: wipeText([[loc, n]]) });
}

/**
 * Take back a scan: 1 less. When that scan was the first count at this location, the location is not
 * counted again (instead of counted with 0), if the API knows how.
 */
export function undoScan(a, loc, wasFirst, barcode) {
  if (wasFirst && countAt(a.id, loc) === 1 && canDo('wis_locatie')) wipeLocation(a, loc);
  else addCount(a, loc, -1, barcode);
}

/** "Niet aanwezig": every counted location to 0, or one count of 0 at the given location. */
export function setAfwezig(a, loc) {
  const locs = locsOf(a.id);
  if (!locs.length) { setCount(a, loc || NO_LOC, 0); return; }
  for (const [l, v] of locs) if (v !== 0) setCount(a, l, 0);
}

/** A barcode that is not in the article list: keep it with a count and a note. */
export function addUnknown(barcode, loc, aantal, note) {
  return emit('onbekend', { barcode: String(barcode), locatie: loc, aantal: Math.max(0, num(aantal)), notitie: String(note).trim().slice(0, 300) });
}

export const pendingCount = () => outbox.reduce((n, o) => n + (o.st === 'w' ? 1 : 0), 0);

// ---------- network state ----------

function setNet(state, err = null) {
  if (S.net !== state) { S.net = state; S.netError = err; notify(); }
}
function noteError(e) {
  if (e instanceof ApiError) setNet(e.kind === 'koppeling' ? 'api' : e.kind, e);
  else { console.error(e); setNet('api', e); }
}

function applyMeta(r) {
  const m = { ...S.meta };
  for (const k of ['telling_naam', 'drempel', 'artikelen_versie', 'artikelen_aantal']) {
    if (r[k] !== undefined && r[k] !== null && r[k] !== '') m[k] = k === 'drempel' || k === 'artikelen_aantal' ? Number(r[k]) : r[k];
  }
  // the list of functions belongs to the API that answers now: no list = an older API
  if ('totaal' in r || 'events_aantal' in r) m.functies = Array.isArray(r.functies) ? r.functies : [];
  if (JSON.stringify(m) !== JSON.stringify(S.meta)) {
    S.meta = m;
    cfg.setMeta(m);
    notify();
  }
}

// ---------- sending the outbox ----------

let flushing = false;
let flushTimer = 0;
let backoff = 0;

function scheduleFlush(ms) {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, ms);
}

function dropFromOutbox(o) {
  cfg.outboxRemove(o.ev.event_id);
  const i = outbox.indexOf(o);
  if (i >= 0) outbox.splice(i, 1);
}

export async function flush() {
  if (flushing) return;
  const batch = outbox.filter((o) => o.st === 'w').slice(0, BATCH);
  if (!batch.length) return;
  flushing = true;
  clearTimeout(flushTimer);
  let again = 0;
  try {
    const r = await api.postEvents(batch.map((o) => o.ev));
    const saved = new Set(Array.isArray(r.opgeslagen) ? r.opgeslagen : []);
    const now = Date.now();
    let missing = 0;
    for (const o of batch) {
      const id = o.ev.event_id;
      if (!saved.has(id)) { missing++; continue; }
      if (seenIds.has(id)) dropFromOutbox(o);
      else { o.st = 'v'; o.a = now; cfg.outboxPut(o); }
    }
    if (missing < batch.length) { S.lastSaved = now; cfg.setLastSaved(now); }
    if (missing) throw new ApiError('api', 'niet alles opgeslagen');
    backoff = 0;
    setNet('ok');
    again = 0;
  } catch (e) {
    noteError(e);
    backoff = Math.min(60000, backoff ? backoff * 2 : 2000);
    again = backoff;
  } finally {
    flushing = false;
    notify();
  }
  if (pendingCount() > 0) scheduleFlush(again);
}

/** Send everything that waits, batch after batch. Stops at the first failure or after the time limit. */
export async function flushAll(limitMs = 60000) {
  const until = Date.now() + limitMs;
  while (pendingCount() > 0 && Date.now() < until) {
    if (flushing) { await new Promise((r) => setTimeout(r, 150)); continue; }
    await flush();
    if (S.net !== 'ok') break;
  }
  return pendingCount() === 0;
}

// ---------- fetching events ----------

let pulling = null;

export function pull() {
  if (pulling) return pulling;
  pulling = (async () => {
    const startedAt = Date.now();
    try {
      let r = await api.events(serverEvents.length);
      if (typeof r.totaal === 'number' && r.totaal < serverEvents.length) {
        // The list at the API got shorter (a new count was started): start again from nothing.
        serverEvents = [];
        seenIds.clear();
        await db.eventsClear();
        r = await api.events(0);
      }
      const fresh = Array.isArray(r.events) ? r.events : [];
      if (fresh.length) {
        for (const ev of fresh) { serverEvents.push(ev); seenIds.add(ev.event_id); }
        await db.eventsAdd(fresh);
      }
      const complete = typeof r.totaal !== 'number' || r.totaal === serverEvents.length;
      for (const o of [...outbox]) {
        if (o.st !== 'v') continue;
        // Confirmed and visible in the list: done. Confirmed before this fetch started but not in
        // the complete list: the API no longer has it (list was reset), so the list is right.
        if (seenIds.has(o.ev.event_id) || (complete && o.a && o.a < startedAt)) dropFromOutbox(o);
      }
      S.eventsLoaded = true;
      applyMeta(r);
      setNet('ok');
      rebuild();
      notify();
      ensureArticles();
    } catch (e) {
      noteError(e);
    } finally {
      pulling = null;
    }
  })();
  return pulling;
}

// ---------- start-up and polling ----------

let started = false;

/** Read what is cached on this phone, so the app is usable at once, also without connection. */
export async function loadLocal() {
  const [cached, events] = await Promise.all([db.kvGet('artikelen'), db.eventsAll()]);
  if (cached && Array.isArray(cached.rijen) && Array.isArray(cached.kolommen)) {
    setArticles(cached.versie, cached.kolommen, cached.rijen);
    artLoadedFor = String(cached.voor || '');
  }
  serverEvents = events;
  for (const ev of events) seenIds.add(ev.event_id);
  rebuild();
  notify();
}

/** First contact with the API: who are we linked to, is the list current, what has been counted. */
export async function connect() {
  try {
    const r = await api.ping();
    applyMeta(r);
    setNet('ok');
  } catch (e) {
    noteError(e);
  }
  await ensureArticles();
  await pull();
  flush();
}

export function start() {
  if (started) return;
  started = true;
  connect();
  setInterval(() => { if (!document.hidden) { pull(); if (pendingCount()) flush(); } }, POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { pull(); backoff = 0; flush(); } });
  window.addEventListener('online', () => { backoff = 0; flush(); pull(); });
  window.addEventListener('beforeunload', (e) => {
    if (pendingCount() > 0) { e.preventDefault(); e.returnValue = ''; }
  });
}

/** Throw away the cached list and events (never the outbox) and fetch everything again. */
export async function reloadAll() {
  serverEvents = [];
  seenIds.clear();
  await db.eventsClear();
  await db.kvDelete('artikelen');
  artVersie = '';
  artLoadedFor = '';
  S.articles = [];
  byId.clear();
  byCode.clear();
  S.artState = 'leeg';
  S.eventsLoaded = false;
  rebuild();
  notify();
  await connect();
}

/** Used when the phone is linked to another API address: old cached data does not belong there. */
export async function clearCaches() {
  await db.eventsClear();
  await db.kvDelete('artikelen');
  cfg.setMeta({});
  S.meta = {};
}

/** Save a new threshold at the API. Throws ApiError. */
export async function saveDrempel(value) {
  const r = await api.drempel(value, cfg.getNaam());
  applyMeta({ drempel: r.drempel !== undefined ? r.drempel : value });
  notify();
}
