// Source of vendor/barcode-detector.js (the only bundled file in this app).
//
// It wraps the "barcode-detector" ponyfill (zxing-wasm underneath) and makes it load
// the .wasm file from the same folder as the bundle, so nothing is fetched from a CDN.
//
// Rebuild (only needed when the library is updated):
//   npm install barcode-detector esbuild
//   npx esbuild src/barcode-entry.js --bundle --format=esm --minify --target=es2020 \
//       --outfile=vendor/barcode-detector.js
//   cp node_modules/zxing-wasm/dist/reader/zxing_reader.wasm vendor/
// After bundling, replace the CDN address that the library carries as its default wasm location
// (search for "jsdelivr" in vendor/barcode-detector.js) by "./", so no outside address is left.
import { BarcodeDetector, prepareZXingModule } from 'barcode-detector/ponyfill';

prepareZXingModule({
  overrides: {
    locateFile: (path, prefix) =>
      path.endsWith('.wasm') ? new URL('./zxing_reader.wasm', import.meta.url).href : prefix + path,
  },
});

export { BarcodeDetector };
