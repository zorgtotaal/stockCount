// Warehouse location codes: a letter, a dot and three or four two-digit parts, e.g. A.11.01.03.02.

export const SHOWROOM = 'SHOWROOM';
export const WERKPLAATS = 'WERKPLAATS';
export const NO_LOC = '-';        // counted without a location; sent to the API as an empty location

/** One spelling per location. The former location WINKEL is part of SHOWROOM. */
export function normLoc(loc) {
  const s = String(loc === null || loc === undefined ? '' : loc).trim();
  const u = s.toUpperCase();
  if (u === 'WINKEL') return SHOWROOM;
  return u === SHOWROOM || u === WERKPLAATS ? u : s;
}

const RE = /^([AB])\.(\d{2})\.(\d{2})\.(\d{2})(?:\.(\d{2}))?$/;

/** "A.11.01.03.02" -> {letter: 'A', parts: [11, 1, 3, 2]}; the last part is null in a three-part code. */
export function parseLoc(code) {
  const m = RE.exec(code || '');
  if (!m) return null;
  return { letter: m[1], parts: [Number(m[2]), Number(m[3]), Number(m[4]), m[5] === undefined ? null : Number(m[5])] };
}

const pad = (n) => String(n).padStart(2, '0');

export function formatLoc({ letter, parts }) {
  return letter + '.' + parts.filter((p) => p !== null).map(pad).join('.');
}

/** The next compartment: last part + 1. Returns null when there is no next one. */
export function nextLoc(code) {
  const p = parseLoc(code);
  if (!p) return null;
  const i = p.parts[3] === null ? 2 : 3;
  if (p.parts[i] >= 99) return null;
  p.parts[i] += 1;
  return formatLoc(p);
}

/**
 * What a person types: "A.11.01.03.02", "a 11 1 3 2" or "a11010302". Returns the code in the one
 * notation, a named location, or null when it is not a location.
 */
export function readLoc(text) {
  const u = normLoc(text);
  if (u === SHOWROOM || u === WERKPLAATS) return u;
  const s = u.toUpperCase().replace(/\s+/g, '.');
  const m = /^([AB])\.?(.+)$/.exec(s);
  if (!m) return null;
  const parts = /^\d+$/.test(m[2]) && m[2].length > 2 ? m[2].match(/\d{1,2}/g) : m[2].split(/[.,\-/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4 || !parts.every((p) => /^\d{1,2}$/.test(p))) return null;
  if (/^\d+$/.test(m[2]) && m[2].length % 2) return null;
  return formatLoc({ letter: m[1], parts: parts.map(Number) });
}
