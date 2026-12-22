// Beeps and vibration. The audio is made on the spot (no sound files).

let ctx = null;

/** Browsers only allow sound after a touch; call this from any tap. */
export function unlockAudio() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume();
  } catch (e) { /* no sound on this phone */ }
}

function tone(freq, start, dur, type = 'sine', vol = 0.25) {
  if (!ctx || ctx.state !== 'running') return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  const t0 = ctx.currentTime + start;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

function vibrate(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) { /* not supported */ }
}

// The last signal is kept so a test can see which one was given.
export const last = { kind: '', at: 0 };
function mark(kind) { last.kind = kind; last.at = Date.now(); }

// One family for "counted" (one short high beep) and one for "not counted" (two low tones), so the
// difference can be heard without looking. iPhones cannot vibrate, there the sound does all the work.

/** A barcode was recognised and counted. */
export function beepOk() { mark('ok'); tone(1400, 0, 0.12, 'sine', 0.35); vibrate(60); }
/** The barcode is not in the article list, or the scan was refused. */
export function beepUnknown() { mark('onbekend'); tone(220, 0, 0.18, 'square', 0.2); tone(180, 0.22, 0.25, 'square', 0.2); vibrate([90, 70, 90]); }
/** The article is finished: the scan was read but not counted. */
export function beepCheck() { mark('nakijken'); tone(400, 0, 0.16, 'triangle', 0.4); tone(290, 0.18, 0.28, 'triangle', 0.4); vibrate(300); }
/** The barcode belongs to more than one article: a choice is needed. */
export function beepChoose() { mark('kies'); tone(700, 0, 0.1); tone(700, 0.16, 0.1); vibrate([40, 50, 40]); }
