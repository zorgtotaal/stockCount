// Settings that live on this phone only: the link to the API (address + key), the name of the
// person counting, the chosen location. Nothing of this is in the code; it arrives with the
// private setup link and stays in localStorage.

import { normLoc, NO_LOC } from './loc.js';

const K = {
  api: 'vt.api',
  naam: 'vt.naam',
  toestel: 'vt.toestel',
  locatie: 'vt.locatie',
  recent: 'vt.recent',
  meta: 'vt.meta',
  camera: 'vt.camera',
  saved: 'vt.opgeslagen',
};

function get(key, fallback = null) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : JSON.parse(v);
  } catch (e) { return fallback; }
}
function set(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage full or blocked */ }
}

// ---------- setup link ----------

function b64urlDecode(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * Read "#setup=<base64url(JSON {u, k, s})>" from the address: u = address of the API, k = key,
 * s = optional name of the system the counts are sent to. Returns {u, k, s}, or null when there
 * is no setup fragment, or {error} when the fragment is damaged.
 */
export function readSetupFragment(hash) {
  const m = /^#setup=(.+)$/.exec(hash || '');
  if (!m) return null;
  try {
    const o = JSON.parse(b64urlDecode(decodeURIComponent(m[1])));
    const u = String(o.u || '').trim();
    const k = String(o.k || '').trim();
    const url = new URL(u);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (!k || !(url.protocol === 'https:' || (url.protocol === 'http:' && local))) return { error: true };
    return { u: url.href, k, s: cleanName(o.s) };
  } catch (e) {
    return { error: true };
  }
}

/**
 * Read a koppelcode as it was scanned (QR code) or pasted: the whole koppellink, "setup=<code>",
 * or only <code>. Gives the same result as readSetupFragment, so the checks are the same as for
 * the link: {u, k, s}, null for empty input, or {error} when it is not a valid code.
 * The code itself is in .code, so the caller can hand it to the link route unchanged.
 */
export function readKoppelcode(input) {
  const s = String(input === null || input === undefined ? '' : input).replace(/\s+/g, '');
  if (!s) return null;
  const m = /(?:^|[#?&])setup=([^#&]+)/.exec(s);
  const code = m ? m[1] : s;
  if (!/^[A-Za-z0-9_%-]+={0,2}$/.test(code)) return { error: true };
  const r = readSetupFragment('#setup=' + code);
  return r.error ? r : { ...r, code };
}

export const getApi = () => get(K.api);
export const setApi = (cfg) => { set(K.api, { u: cfg.u, k: cfg.k, s: cleanName(cfg.s) }); sysName = null; };

// ---------- name of the system the counts go to ----------
// The name is not in the code. It comes with the setup link (field s) and is used in the texts
// on screen. Without it the app says "het systeem".

function cleanName(s) {
  return String(s === null || s === undefined ? '' : s).replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 30);
}
let sysName = null;
function storedName() {
  if (sysName === null) sysName = cleanName((get(K.api) || {}).s);
  return sysName;
}
/** For the middle of a sentence: "in <name>" or "in het systeem". */
export const systeem = () => storedName() || 'het systeem';
/** As the first word of a column title: "<name> nu" or "Systeem nu". */
export const systeemKop = () => storedName() || 'Systeem';
/** After another word in a column title: "Locatie <name>" or "Locatie systeem". */
export const systeemWoord = () => storedName() || 'systeem';

// ---------- person and phone ----------

export const getNaam = () => get(K.naam, '');
export const setNaam = (naam) => set(K.naam, String(naam).trim().slice(0, 40));

/** Random id of this phone, sent along with every count so two phones can be told apart. */
export function getToestel() {
  let t = get(K.toestel);
  if (!t) {
    const a = new Uint8Array(4);
    crypto.getRandomValues(a);
    t = 'T-' + Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
    set(K.toestel, t);
  }
  return t;
}

// ---------- location ----------

/** '' = not chosen yet, '-' = counting without a location. */
export const getLocatie = () => normLoc(get(K.locatie, ''));
export function setLocatie(loc) {
  const prev = getLocatie();
  set(K.locatie, loc);
  // remember the last few used locations (newest first, no doubles)
  const recent = [loc, prev, ...getRecent()].filter((x, i, arr) => x && x !== NO_LOC && arr.indexOf(x) === i);
  set(K.recent, recent.slice(0, 7));
}
export const getRecent = () => get(K.recent, []).map(normLoc).filter((x, i, arr) => arr.indexOf(x) === i);

// ---------- cached answers of the API ----------

export const getMeta = () => get(K.meta, {});
export const setMeta = (meta) => set(K.meta, meta);

export const getCameraWanted = () => get(K.camera, true);
export const setCameraWanted = (on) => set(K.camera, !!on);

export const getLastSaved = () => get(K.saved, 0);
export const setLastSaved = (ms) => set(K.saved, ms);

// ---------- outbox: one localStorage entry per event, so nothing is ever overwritten ----------

const OB = 'vt.ob.';

export function outboxLoad() {
  const list = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(OB)) continue;
      try {
        const o = JSON.parse(localStorage.getItem(key));
        if (o && o.ev && o.ev.event_id) list.push(o);
      } catch (e) { /* skip a damaged entry */ }
    }
  } catch (e) { /* storage blocked */ }
  list.sort((a, b) => a.s - b.s);
  return list;
}

/** Returns false when the entry could not be written (storage full or blocked). */
export function outboxPut(entry) {
  try {
    localStorage.setItem(OB + entry.ev.event_id, JSON.stringify(entry));
    return true;
  } catch (e) { return false; }
}

export function outboxRemove(eventId) {
  try { localStorage.removeItem(OB + eventId); } catch (e) { /* ignore */ }
}

export function nextSeq() {
  const n = (get('vt.seq', 0) || 0) + 1;
  set('vt.seq', n);
  return n;
}
