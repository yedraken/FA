// Puts the offline ward voice into /public/voice so it ships inside the Windows and Android apps and the web build:
//   model/  Supertonic 2 (8-bit, about 96 MB), downloaded once from the pinned release below and checked by SHA-256
//   ort/    the ONNX Runtime WebAssembly engine, copied from node_modules
// Neither is committed. Without the model the app still works: ward mode falls back to the device's own voices.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "src/lib/ward/speech/model-files.json"), "utf8"));
const voice = join(root, "public", "voice");
const model = join(voice, "model");
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

const ortSrc = join(root, "node_modules/onnxruntime-web/dist");
if (existsSync(ortSrc)) {
  mkdirSync(join(voice, "ort"), { recursive: true });
  // .js, not .mjs: every platform (including the Android WebView) then serves them as JavaScript.
  copyFileSync(join(ortSrc, "ort.wasm.min.mjs"), join(voice, "ort", "ort.js"));
  copyFileSync(join(ortSrc, "ort-wasm-simd-threaded.mjs"), join(voice, "ort", "engine.js"));
  copyFileSync(join(ortSrc, "ort-wasm-simd-threaded.wasm"), join(voice, "ort", "engine.wasm"));
}

const complete = () => manifest.files.every((f) => existsSync(join(model, f.name)) && statSync(join(model, f.name)).size === f.bytes && sha(join(model, f.name)) === f.sha256);

async function download() {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(manifest.archive, { signal: AbortSignal.timeout(10 * 60_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise((done) => setTimeout(done, attempt * 5000));
    }
  }
}

if (complete()) {
  console.log("[ward-voice] voice model already in place");
} else {
  // Work in public/voice with relative names: `tar` on Windows reads "C:\…" as a remote host.
  const archive = "model.tar.bz2";
  try {
    mkdirSync(model, { recursive: true });
    console.log("[ward-voice] downloading the offline voice (about 85 MB)…");
    const data = await download();
    const got = createHash("sha256").update(data).digest("hex");
    if (got !== manifest.sha256) throw new Error(`the download doesn't match its checksum (${got})`);
    writeFileSync(join(voice, archive), data);
    execFileSync("tar", ["-xjf", archive, ...manifest.files.map((f) => `${manifest.folder}/${f.name}`)], { cwd: voice, stdio: "inherit" });
    for (const f of manifest.files) renameSync(join(voice, manifest.folder, f.name), join(model, f.name));
    if (!complete()) throw new Error("the unpacked files don't match the manifest");
    console.log("[ward-voice] voice model ready in public/voice/model");
  } catch (e) {
    rmSync(model, { recursive: true, force: true });
    console.error(`[ward-voice] could not fetch the offline voice: ${e.message}`);
    // Never publish an app that has quietly lost its voice; local builds carry on without it.
    if (process.env.CI) process.exitCode = 1;
    else console.warn("[ward-voice] continuing; ward mode will use the device's own voices");
  } finally {
    rmSync(join(voice, archive), { force: true });
    rmSync(join(voice, manifest.folder), { recursive: true, force: true });
  }
}
