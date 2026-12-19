/** Xberg fast PDF engine: status, connection settings and re-index options (desktop app or local server). */
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import type { PdfReader } from "./usePdfReader";

export function XbergEnginePanel({ r }: { r: PdfReader }) {
  const {
    refreshXberg,
    updateXberg,
    xbergCfg,
    xbergStatus,
    xbergTesting,
  } = r;
  return (
    <details className={`${card} px-4 py-3 text-sm`}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2.5">
        <span className="font-semibold">Fast PDF Engine (Xberg)</span>
        {xbergCfg.enabled && xbergStatus?.available ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-app-good-soft px-2.5 py-0.5 text-xs font-semibold text-app-good">
            ● Active ·{" "}
            {xbergStatus.backend === "node"
              ? `Native Rust${xbergStatus.version ? ` v${xbergStatus.version}` : ""}`
              : xbergStatus.backend === "cli"
                ? "Local CLI"
                : "Local Server"}
          </span>
        ) : !xbergCfg.enabled ? (
          <span className="rounded-full bg-app-bg px-2.5 py-0.5 text-xs text-app-muted">Disabled (using pdf.js)</span>
        ) : (
          <span className="rounded-full bg-app-bg px-2.5 py-0.5 text-xs text-app-muted">
            pdf.js fallback · Configure Xberg for PC speed
          </span>
        )}
        <span className="ml-auto text-xs font-medium text-app-accent">Configure ▾</span>
      </summary>

      <div className="mt-3 space-y-3 border-t border-app-border pt-3 text-xs">
        <p className="text-app-muted">
          <strong>Xberg</strong> (Rust) extracts entire 800-page textbooks &amp; UWorld/NBME PDFs in seconds on PC instead of slow page-by-page browser parsing.
          The PC desktop app bundles native <code className="rounded bg-app-bg px-1 py-0.5">@xberg-io/xberg</code> automatically; in a web browser, run{" "}
          <code className="rounded bg-app-bg px-1 py-0.5">xberg serve</code> locally and click <strong>Test Connection</strong>.
        </p>

        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={xbergCfg.enabled}
              onChange={(e) => updateXberg({ enabled: e.target.checked })}
            />
            Enable Xberg fast extraction
          </label>
          <label className="flex cursor-pointer items-center gap-2" title="Runs local Xberg OCR on scanned/image-only PDF pages">
            <input
              type="checkbox"
              checked={xbergCfg.ocr}
              onChange={(e) => updateXberg({ ocr: e.target.checked })}
            />
            Local OCR for scanned PDFs
          </label>
          <label className="flex items-center gap-1.5 text-xs">
            Output:
            <select
              className={`${inputBase} w-auto py-1 text-xs`}
              value={xbergCfg.outputFormat}
              onChange={(e) => updateXberg({ outputFormat: e.target.value === "markdown" ? "markdown" : "plain" })}
            >
              <option value="plain">Plain text (best for tables)</option>
              <option value="markdown">Markdown</option>
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-[220px] flex-1">
            <span className="mb-1 block font-medium text-app-muted">Local `xberg serve` URL (browser / fallback)</span>
            <input
              className={`${input} font-mono text-xs`}
              value={xbergCfg.serverUrl}
              onChange={(e) => updateXberg({ serverUrl: e.target.value })}
              placeholder="http://127.0.0.1:8000"
            />
          </label>
          <button
            type="button"
            className={btn.secondary}
            disabled={xbergTesting}
            onClick={() => void refreshXberg(true)}
          >
            {xbergTesting ? "Checking…" : "Test Connection"}
          </button>
        </div>

        {xbergStatus && (
          <div className="rounded-lg bg-app-bg px-3 py-2 text-xs text-app-muted">
            Status: <strong className="text-app-text">{xbergStatus.detail}</strong>
            {!xbergStatus.available && (
              <div className="mt-1.5 space-y-1 font-mono text-[11px] text-app-text/80">
                <div>PC Desktop App: bundled automatically via @xberg-io/xberg</div>
                <div>Windows CLI: scoop bucket add xberg https://github.com/xberg-io/scoop-bucket &amp;&amp; scoop install xberg</div>
                <div>Browser local server: xberg serve --host 127.0.0.1 --port 8000</div>
              </div>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
