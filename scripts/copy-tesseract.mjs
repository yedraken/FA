// Copies the Tesseract OCR engine (WebAssembly), its worker and the English model into /public/tesseract so the
// app can read page images on the device without downloading anything (Android, browser, and Windows when its own
// OCR isn't set up). Only the LSTM builds are copied — the app always uses the LSTM engine — to keep the app small.
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nm = join(root, "node_modules");
const out = join(root, "public", "tesseract");

const worker = ["tesseract.js/dist/worker.min.js"].map((p) => join(nm, p)).find(existsSync);
const coreDir = join(nm, "tesseract.js-core");
const langDir = join(nm, "@tesseract.js-data", "eng");
if (!worker || !existsSync(coreDir)) {
  console.warn("[copy-tesseract] tesseract.js not installed; the app will load Tesseract from the CDN on first use.");
  process.exit(0);
}

function walk(dir, depth = 0) {
  if (depth > 4 || !existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p, depth + 1) : [p];
  });
}

mkdirSync(join(out, "core"), { recursive: true });
mkdirSync(join(out, "lang"), { recursive: true });
copyFileSync(worker, join(out, "worker.min.js"));

const coreFiles = readdirSync(coreDir).filter((f) => /^tesseract-core.*\.(js|wasm)$/.test(f));
const lstm = coreFiles.filter((f) => /lstm/.test(f));
let bytes = 0;
for (const f of lstm.length ? lstm : coreFiles) {
  copyFileSync(join(coreDir, f), join(out, "core", f));
  bytes += statSync(join(coreDir, f)).size;
}

// Prefer the small "best_int" English model; any eng.traineddata.gz otherwise.
const models = walk(langDir).filter((p) => /eng\.traineddata\.gz$/.test(p));
const model = models.find((p) => /best_int/.test(p)) ?? models.find((p) => /4\.0\.0/.test(p)) ?? models[0];
if (model) {
  copyFileSync(model, join(out, "lang", "eng.traineddata.gz"));
  bytes += statSync(model).size;
} else console.warn("[copy-tesseract] English model not found; it will be downloaded from the CDN on first use.");

console.log(`[copy-tesseract] copied worker, ${(lstm.length ? lstm : coreFiles).length} core file(s) and ${model ? "the English model" : "no model"} → public/tesseract (${(bytes / 1048576).toFixed(1)} MB)`);
