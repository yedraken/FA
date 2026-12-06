// On-device text recognition with the OCR engine built into Windows 10/11 (Windows.Media.Ocr), driven through
// Windows PowerShell 5.1, which can call WinRT without any native Node module. Free, offline, ~0.1–0.3 s per page.
// Each call runs one PowerShell process over a batch of images; up to 3 processes run at once.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SCRIPT = String.raw`
param([string]$ListFile, [switch]$Check)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + "`" + String.raw`1' })[0]
function Await($op, [Type]$t) {
  $task = $asTaskGeneric.MakeGenericMethod($t).Invoke($null, @($op))
  $null = $task.Wait(-1)
  $task.Result
}
$engine = $null
foreach ($tag in @('en-US', 'en-GB')) {
  if (-not $engine) { try { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($tag)) } catch {} }
}
if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if (-not $engine) { Write-Output (@{ error = 'no-ocr-language' } | ConvertTo-Json -Compress); exit 0 }
if ($Check) { Write-Output (@{ ok = $true; lang = $engine.RecognizerLanguage.LanguageTag; maxDim = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension } | ConvertTo-Json -Compress); exit 0 }
foreach ($p in (Get-Content -LiteralPath $ListFile -Encoding UTF8)) {
  if (-not $p) { continue }
  try {
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($p)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $res = Await ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
    $lines = New-Object System.Collections.ArrayList
    foreach ($l in $res.Lines) {
      $x1 = 1e9; $y1 = 1e9; $x2 = 0; $y2 = 0
      foreach ($w in $l.Words) {
        $r = $w.BoundingRect
        if ($r.X -lt $x1) { $x1 = $r.X }; if ($r.Y -lt $y1) { $y1 = $r.Y }
        if ($r.X + $r.Width -gt $x2) { $x2 = $r.X + $r.Width }; if ($r.Y + $r.Height -gt $y2) { $y2 = $r.Y + $r.Height }
      }
      [void]$lines.Add(@{ t = $l.Text; x = [int]$x1; y = [int]$y1; w = [int]($x2 - $x1); h = [int]($y2 - $y1); n = $l.Words.Count })
    }
    Write-Output (@{ path = $p; width = $bmp.PixelWidth; height = $bmp.PixelHeight; lines = $lines } | ConvertTo-Json -Compress -Depth 5)
    $bmp.Dispose(); $stream.Dispose()
  } catch {
    Write-Output (@{ path = $p; error = $_.Exception.Message } | ConvertTo-Json -Compress)
  }
}
`;

let scriptPath = null;
function ensureScript() {
  if (scriptPath && fs.existsSync(scriptPath)) return scriptPath;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fa-ocr-"));
  scriptPath = path.join(dir, "ocr.ps1");
  // BOM so Windows PowerShell 5.1 reads the script as UTF-8
  fs.writeFileSync(scriptPath, "\ufeff" + SCRIPT, "utf8");
  return scriptPath;
}

function powershellExe() {
  const root = process.env.SystemRoot || "C:\\Windows";
  const p = path.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return fs.existsSync(p) ? p : "powershell.exe";
}

function runPs(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(powershellExe(), ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", ensureScript(), ...args], { windowsHide: true });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Windows OCR timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", () => {
      clearTimeout(timer);
      const rows = out
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.startsWith("{"))
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      if (!rows.length && err.trim()) reject(new Error(err.trim().split(/\r?\n/)[0]));
      else resolve(rows);
    });
  });
}

let statusPromise = null;
/** { available, lang?, maxDim?, reason? } — checked once per app run. */
function getStatus() {
  if (process.platform !== "win32") return Promise.resolve({ available: false, reason: "Windows OCR is only on Windows" });
  if (!statusPromise) {
    statusPromise = runPs(["-Check"], 30000)
      .then((rows) => {
        const r = rows[0] || {};
        if (r.ok) return { available: true, lang: r.lang, maxDim: r.maxDim || 2600 };
        return { available: false, reason: r.error === "no-ocr-language" ? "no OCR language pack installed (Settings → Time & language → Language)" : r.error || "no answer" };
      })
      .catch((e) => ({ available: false, reason: e.message }));
  }
  return statusPromise;
}

// At most 3 PowerShell processes at once.
let active = 0;
const waiting = [];
async function slot(fn) {
  if (active >= 3) await new Promise((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    const next = waiting.shift();
    if (next) next();
  }
}

/** images: [{ id, dataUrl }] → [{ id, width, height, lines: [{t,x,y,w,h,n}] } | { id, error }] */
async function recognize(req) {
  const images = (req && req.images) || [];
  if (!images.length) return [];
  const st = await getStatus();
  if (!st.available) throw new Error(`Windows OCR unavailable: ${st.reason}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fa-ocr-batch-"));
  try {
    const byPath = new Map();
    images.forEach((im, i) => {
      const m = /^data:image\/(png|jpe?g|bmp|gif|webp);base64,(.*)$/s.exec(im.dataUrl || "");
      if (!m) return;
      const file = path.join(dir, `${i}.${m[1] === "jpeg" ? "jpg" : m[1]}`);
      fs.writeFileSync(file, Buffer.from(m[2], "base64"));
      byPath.set(file.toLowerCase(), im.id);
    });
    const list = path.join(dir, "list.txt");
    fs.writeFileSync(list, "\ufeff" + [...byPath.keys()].map((k) => k).join("\r\n"), "utf8");
    const rows = await slot(() => runPs(["-ListFile", list], 60000 + images.length * 4000));
    const out = [];
    for (const r of rows) {
      const id = byPath.get(String(r.path || "").toLowerCase());
      if (id == null) continue;
      if (r.error) out.push({ id, error: r.error });
      else out.push({ id, width: r.width, height: r.height, lines: Array.isArray(r.lines) ? r.lines : r.lines ? [r.lines] : [] });
    }
    for (const im of images) if (!out.some((o) => o.id === im.id)) out.push({ id: im.id, error: "not read" });
    return out;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { getStatus, recognize, SCRIPT };
