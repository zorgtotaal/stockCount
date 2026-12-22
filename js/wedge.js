// A Bluetooth barcode scanner behaves like a keyboard that types very fast and ends with Enter.
// This listens for such a burst anywhere on the page and hands the code over as a scan.

const MAX_GAP_MS = 70;   // people do not type this fast for a whole code
const MIN_LENGTH = 4;

/**
 * Start listening. onScan(code) is called for every burst while isActive() is true (it is false
 * while a dialog is open). Returns a function that stops it.
 * When the burst was typed into an input field, the typed characters are removed from it again.
 */
export function listenForScanner(onScan, isActive = () => true) {
  let buf = '';
  let lastAt = 0;

  const onKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (!isActive()) { buf = ''; return; }
    const now = performance.now();
    if (e.key === 'Enter') {
      const isBurst = buf.length >= MIN_LENGTH && now - lastAt <= MAX_GAP_MS * 3;
      const code = buf;
      buf = '';
      if (!isBurst) return;
      e.preventDefault();
      e.stopPropagation();
      const el = document.activeElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && typeof el.value === 'string' && el.value.endsWith(code)) {
        el.value = el.value.slice(0, -code.length);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (el && el !== document.body) {
        el.blur(); // the scanner counts as a keyboard: without this the last tapped button gets a focus ring
      }
      onScan(code);
      return;
    }
    if (e.key.length !== 1) return;            // Shift, arrows and so on
    if (now - lastAt > MAX_GAP_MS) buf = '';   // too slow: this is a person typing, start again
    buf += e.key;
    lastAt = now;
  };

  document.addEventListener('keydown', onKey, true);
  return () => document.removeEventListener('keydown', onKey, true);
}
