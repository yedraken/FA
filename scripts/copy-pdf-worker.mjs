// Copies the pdf.js worker and WASM image decoders (OpenJPEG JPEG2000, JBIG2, QCMS) into /public
// so the browser and Android WebView can decode and render all embedded PDF screenshots offline.
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const candidates = [
  "node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
  "node_modules/pdfjs-dist/build/pdf.worker.mjs",
];
const src = candidates.map((c) => join(root, c)).find((p) => existsSync(p));
if (!src) {
  console.warn("[copy-pdf-worker] pdfjs-dist worker not found; PDF upload will not work until `npm install` completes.");
  process.exit(0);
}
mkdirSync(join(root, "public"), { recursive: true });
// .js extension: served with a JavaScript MIME type everywhere (incl. the Android WebView), still loaded as an ES module worker.
copyFileSync(src, join(root, "public", "pdf.worker.min.js"));
console.log("[copy-pdf-worker] copied", src.replace(root, "."), "-> public/pdf.worker.min.js");

// Copy pdf.js WASM decoders (JPEG2000/openjpeg, JBIG2, QCMS) so scanned / screenshot PDFs never render blank!
const wasmSrc = join(root, "node_modules/pdfjs-dist/wasm");
const wasmDst = join(root, "public/pdf-wasm");
if (existsSync(wasmSrc)) {
  mkdirSync(wasmDst, { recursive: true });
  let count = 0;
  for (const name of readdirSync(wasmSrc)) {
    if (/\.(wasm|js)$/i.test(name)) {
      copyFileSync(join(wasmSrc, name), join(wasmDst, name));
      count++;
    }
  }
  console.log(`[copy-pdf-worker] copied ${count} WASM/fallback files -> public/pdf-wasm/`);
}
