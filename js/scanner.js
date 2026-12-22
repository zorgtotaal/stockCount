// Live barcode scanning with the camera of the phone.
//
// Decoder: the BarcodeDetector of the browser when it exists and knows our barcode types
// (Android Chrome), otherwise the bundled decoder in /vendor (iPhone Safari and others).
// Adding "?decoder=wasm" to the address forces the bundled decoder, for testing.
// The barcode types for counting are below; the koppel screen asks for QR codes only (QR_FORMATS).

const FORMATS = ['ean_13', 'ean_8', 'code_128', 'upc_a', 'upc_e', 'itf', 'code_39'];
export const QR_FORMATS = ['qr_code'];
const SAME_CODE_MS = 1500;   // the same barcode is ignored until it has been out of view this long
const SCAN_EVERY_MS = 120;
const MAX_WIDTH = 1280;      // frames are scaled down to this width before decoding

const detectors = new Map();

/** Resolves {kind: 'native' | 'wasm', detect(source)} for the given barcode types. */
export function getDetector(wanted = FORMATS) {
  const key = wanted.join(',');
  if (detectors.has(key)) return detectors.get(key);
  // the browser's own detector is used only when it knows the types that matter most
  const needed = wanted.includes('ean_13') ? ['ean_13', 'code_128'] : wanted;
  const promise = (async () => {
    const forceWasm = new URLSearchParams(location.search).get('decoder') === 'wasm';
    if (!forceWasm && 'BarcodeDetector' in window) {
      try {
        const supported = await window.BarcodeDetector.getSupportedFormats();
        const formats = wanted.filter((f) => supported.includes(f));
        if (needed.every((f) => formats.includes(f))) {
          const d = new window.BarcodeDetector({ formats });
          return { kind: 'native', detect: (src) => d.detect(src) };
        }
      } catch (e) { /* fall through to the bundled decoder */ }
    }
    const mod = await import('../vendor/barcode-detector.js');
    const d = new mod.BarcodeDetector({ formats: wanted });
    return { kind: 'wasm', detect: (src) => d.detect(src) };
  })();
  detectors.set(key, promise);
  promise.catch(() => { detectors.delete(key); });
  return promise;
}

export const cameraAvailable = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

const VIDEO = { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } };

/**
 * Ask for the camera once (used by the setup screen), then let go of it again.
 * Resolves 'aan' | 'geweigerd' | 'geen' (no camera or not possible in this browser).
 */
export async function askCamera() {
  if (!cameraAvailable()) return 'geen';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: VIDEO });
    stream.getTracks().forEach((t) => t.stop());
    return 'aan';
  } catch (e) {
    return e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'geweigerd' : 'geen';
  }
}

/** 'aan' | 'geweigerd' | 'vraag' | 'onbekend', without showing a prompt. */
export async function cameraPermission() {
  try {
    const p = await navigator.permissions.query({ name: 'camera' });
    return p.state === 'granted' ? 'aan' : p.state === 'denied' ? 'geweigerd' : 'vraag';
  } catch (e) {
    return 'onbekend';
  }
}

export class CameraScanner {
  /**
   * video: the <video> element that shows the picture.
   * onCode(code, format): called for every accepted barcode.
   * formats: the barcode types to look for (default: the types used for counting).
   */
  constructor(video, onCode, { formats = FORMATS } = {}) {
    this.video = video;
    this.onCode = onCode;
    this.formats = formats;
    this.stream = null;
    this.track = null;
    this.timer = 0;
    this.busy = false;
    this.paused = false;
    this.torchSupported = false;
    this.torchOn = false;
    this.kind = '';
    this.detector = null;
    this.lastCode = '';
    this.lastSeenAt = 0;
    this.canvas = document.createElement('canvas');
  }

  /** Starts the camera. Throws the camera error (its name tells why) when that fails. */
  async start() {
    if (this.stream) return;
    if (!cameraAvailable()) { const e = new Error('no camera'); e.name = 'NotFoundError'; throw e; }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: VIDEO });
    this.stream = stream;
    this.track = stream.getVideoTracks()[0];
    const v = this.video;
    v.setAttribute('playsinline', '');
    v.muted = true;
    v.srcObject = stream;
    try { await v.play(); } catch (e) { /* starts as soon as the browser allows */ }

    // Continuous autofocus and the lamp, where the phone offers them.
    let caps = {};
    try { caps = this.track.getCapabilities ? this.track.getCapabilities() : {}; } catch (e) { /* ignore */ }
    if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
      this.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
    }
    this.torchSupported = !!caps.torch;

    const detector = await getDetector(this.formats);
    if (this.stream !== stream) return; // stopped while the decoder was loading
    this.kind = detector.kind;
    this.detector = detector;
    this.lastSeenAt = Date.now();  // for a code that was put on hold before the start
    this.timer = setInterval(() => this.tick(), SCAN_EVERY_MS);
  }

  async tick() {
    const v = this.video;
    if (this.busy || this.paused || !this.stream || v.readyState < 2 || !v.videoWidth) return;
    this.busy = true;
    try {
      // Decode only the part of the picture that is visible on screen (the box crops the video).
      const box = v.getBoundingClientRect();
      const vw = v.videoWidth;
      const vh = v.videoHeight;
      const scale = Math.max(box.width / vw, box.height / vh) || 1;
      const sw = Math.min(vw, box.width / scale);
      const sh = Math.min(vh, box.height / scale);
      const sx = (vw - sw) / 2;
      const sy = (vh - sh) / 2;
      const k = Math.min(1, MAX_WIDTH / sw);
      const c = this.canvas;
      c.width = Math.max(1, Math.round(sw * k));
      c.height = Math.max(1, Math.round(sh * k));
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height);
      const source = this.kind === 'wasm' ? g.getImageData(0, 0, c.width, c.height) : c;
      const found = await this.detector.detect(source);
      const hit = (found || []).find((f) => f && f.rawValue);
      if (hit && !this.paused && this.stream) {
        const now = Date.now();
        const same = hit.rawValue === this.lastCode && now - this.lastSeenAt < SAME_CODE_MS;
        this.lastCode = hit.rawValue;
        this.lastSeenAt = now;
        if (!same) this.onCode(hit.rawValue, hit.format);
      }
    } catch (e) {
      /* a frame that cannot be read is simply skipped */
    } finally {
      this.busy = false;
    }
  }

  /** Stop looking for barcodes for a moment (while a choice is on screen). */
  pause(on) {
    // the barcode that is still in view when it goes on again is not a new scan
    if (this.paused && !on) this.lastSeenAt = Date.now();
    this.paused = !!on;
  }

  /** This code was already handled: ignore it until it has been out of view. */
  hold(code) { this.lastCode = code; this.lastSeenAt = Date.now(); }

  async setTorch(on) {
    if (!this.track || !this.torchSupported) return false;
    try {
      await this.track.applyConstraints({ advanced: [{ torch: !!on }] });
      this.torchOn = !!on;
    } catch (e) { /* lamp not available after all */ }
    return this.torchOn;
  }

  stop() {
    clearInterval(this.timer);
    this.timer = 0;
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.track = null;
    this.torchOn = false;
    try { this.video.srcObject = null; } catch (e) { /* ignore */ }
  }
}
