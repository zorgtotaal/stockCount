// The only place that talks to the outside world: the API whose address came with the setup link.
// GET: key in the query. POST: plain text body with JSON, so the browser sends no preflight.

import { getApi } from './config.js';

export class ApiError extends Error {
  /** kind: 'koppeling' | 'verbinding' | 'sleutel' | 'api' ; code: the error word of the API, if any */
  constructor(kind, code = '') {
    super(kind + (code ? ': ' + code : ''));
    this.kind = kind;
    this.code = code;
  }
}

/** One clear Dutch sentence per kind of failure. */
export function errorText(err) {
  if (!(err instanceof ApiError)) return 'Er ging iets mis in de app. Herlaad de pagina en probeer het opnieuw.';
  switch (err.kind) {
    case 'koppeling': return 'Deze telefoon is nog niet gekoppeld. Koppel hem met de koppelcode of de koppellink.';
    case 'verbinding': return 'Geen verbinding. Controleer de wifi of het mobiele internet.';
    case 'sleutel': return 'De sleutel van deze telefoon klopt niet. Koppel de telefoon opnieuw.';
    default:
      if (err.code === 'bezig') return 'Er wordt op dit moment al verstuurd. Wacht tot dat klaar is.';
      if (err.code === 'verlopen') return 'Deze controle is verlopen: hij is ouder dan 30 minuten of er is een nieuwere. Maak de controle opnieuw.';
      return 'De server geeft een fout' + (err.code ? ' (' + err.code + ')' : '') + '. Probeer het zo opnieuw.';
  }
}

async function call(action, { params = {}, body = null, timeout = 30000 } = {}) {
  const cfg = getApi();
  if (!cfg) throw new ApiError('koppeling');
  const url = new URL(cfg.u);
  url.searchParams.set('a', action);
  const init = { method: 'GET', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' };
  if (body) {
    init.method = 'POST';
    init.headers = { 'Content-Type': 'text/plain' };
    init.body = JSON.stringify({ k: cfg.k, ...body });
  } else {
    url.searchParams.set('k', cfg.k);
  }
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  let res;
  try {
    res = await fetch(url, { ...init, signal: ctl.signal });
  } catch (e) {
    throw new ApiError('verbinding');
  } finally {
    clearTimeout(timer);
  }
  let data;
  try {
    data = await res.json();
  } catch (e) {
    throw new ApiError('api', 'http ' + res.status);
  }
  if (!data || data.ok !== true) {
    const code = String((data && data.error) || 'http ' + res.status);
    throw new ApiError(code === 'sleutel' ? 'sleutel' : 'api', code);
  }
  return data;
}

export const api = {
  ping: () => call('ping'),
  artikelen: () => call('artikelen', { timeout: 90000 }),
  events: (vanaf) => call('events', { params: { vanaf }, timeout: 60000 }),
  postEvents: (events) => call('events', { body: { events } }),
  drempel: (drempel, teller) => call('drempel', { body: { drempel, teller } }),
  controle: (soort, teller) => call('controle', { body: { soort, teller } }),
  // One batch takes about half a minute on the server: wait well past that, or the phone gives up
  // on a batch that is still running and then waits before asking again.
  versturen: (run_id, teller) => call('versturen', { body: { run_id, teller }, timeout: 150000 }),
  run: (run_id) => call('run', { params: { run_id } }),
  controleRijen: (run_id) => call('controle_rijen', { params: { run_id }, timeout: 90000 }),
  synclog: (run_id) => call('synclog', { params: { run_id }, timeout: 90000 }),
};
