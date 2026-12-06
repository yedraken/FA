"use client";

import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { btn, input } from "@/components/ui/buttons";
import { configFor, loadAiSettings, saveAiSettings, type AiSettings } from "@/lib/ai/client";
import { getParallelOverride, modelSupportsVision, PROVIDERS, PROVIDER_ORDER, setParallelOverride } from "@/lib/ai/providers";
import { testConnection } from "@/lib/ai/service";
import { runtimeName } from "@/lib/ai/transport";
import { formatReport, runDiagnostics, type DiagResult } from "@/lib/diagnostics";

export function ApiKeyModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [s, setS] = useState<AiSettings>(() => loadAiSettings());
  const [show, setShow] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [status, setStatus] = useState<{ kind: "idle" | "testing" | "ok" | "err"; msg?: string }>({ kind: "idle" });
  const [runtime, setRuntime] = useState("browser");
  const [parallel, setParallel] = useState<number | null>(() => getParallelOverride());
  const [diag, setDiag] = useState<{ running: boolean; results: DiagResult[] }>({ running: false, results: [] });
  const [diagCopied, setDiagCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setS(loadAiSettings());
      setStatus({ kind: "idle" });
      setRuntime(runtimeName());
    }
  }, [open]);

  const p = s.provider;
  const spec = PROVIDERS[p];
  const update = (patch: Partial<AiSettings>) => setS((prev) => ({ ...prev, ...patch }));
  const configured = (id: typeof p) => !!s.keys[id] || (id === "custom" && !!s.baseUrls.custom);

  const test = async () => {
    setStatus({ kind: "testing" });
    try {
      const r = await testConnection(configFor(s));
      setStatus(r.ok ? { kind: "ok", msg: `Connected to ${s.models[p]} in ${(r.ms / 1000).toFixed(1)} s` } : { kind: "err", msg: "The model answered, but not with the expected JSON. Try a different model." });
    } catch (e) {
      setStatus({ kind: "err", msg: (e as Error).message });
    }
  };

  const save = () => {
    saveAiSettings(s);
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title="AI provider & API keys" width="max-w-2xl">
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {PROVIDER_ORDER.map((id) => (
            <button
              key={id}
              onClick={() => {
                update({ provider: id });
                setStatus({ kind: "idle" });
              }}
              className={`relative rounded-lg border px-2 py-2 text-xs font-medium ${p === id ? "border-app-accent bg-app-accent-soft text-app-accent" : "border-app-border hover:bg-app-bg"}`}
            >
              {PROVIDERS[id].label}
              {configured(id) ? <span className="absolute right-1.5 top-1 text-[9px] text-app-good">●</span> : null}
            </button>
          ))}
        </div>
        {spec.note && <p className="rounded-lg bg-app-amber-soft px-3 py-2 text-xs text-app-amber">{spec.note}</p>}

        {(spec.keyRequired || p === "custom") && (
          <label className="block text-sm">
            <span className="mb-1 block font-medium">API key{!spec.keyRequired && " (optional)"}</span>
            <div className="flex gap-2">
              <input
                className={input}
                type={show ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                placeholder={`Paste your ${spec.label} key`}
                value={s.keys[p] ?? ""}
                onChange={(e) => update({ keys: { ...s.keys, [p]: e.target.value.trim() } })}
              />
              <button className={btn.secondary} onClick={() => setShow((v) => !v)} type="button">
                {show ? "Hide" : "Show"}
              </button>
            </div>
          </label>
        )}
        <p className="-mt-2 text-xs text-app-muted">{spec.keyHint}. Keys are stored only on this device and sent only to {spec.label}.</p>

        {(spec.baseUrlEditable || advanced) && (
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Endpoint URL</span>
            <input
              className={input}
              placeholder={spec.baseUrl || "https://your-endpoint/v1"}
              value={s.baseUrls[p] ?? ""}
              onChange={(e) => update({ baseUrls: { ...s.baseUrls, [p]: e.target.value.trim() } })}
            />
            <span className="mt-1 block text-xs text-app-muted">
              {spec.api === "openai" ? "OpenAI-compatible base URL (the app calls {URL}/chat/completions)." : "Leave empty for the default endpoint."}
            </span>
          </label>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Model</span>
            <input className={input} list={`models-${p}`} value={s.models[p] ?? ""} placeholder="model id" onChange={(e) => update({ models: { ...s.models, [p]: e.target.value.trim() } })} />
            <datalist id={`models-${p}`}>
              {spec.models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Tutor model (optional)</span>
            <input className={input} list={`models-${p}`} value={s.tutorModel ?? ""} placeholder="same as main model" onChange={(e) => update({ tutorModel: e.target.value.trim() || undefined })} />
          </label>
        </div>
        <p className="-mt-2 text-xs text-app-muted">
          Any model id your account can use. Question writing benefits from the strongest model; a cheaper, faster model is fine for the tutor chat, flashcards and insights.
          {!spec.vision
            ? " This provider is text-only."
            : !modelSupportsVision(p, s.models[p])
              ? ` ⚠ The model "${s.models[p]}" can't read images${p === "deepseek" ? " — use deepseek-flash for screenshots, Vision mode and figure labelling" : ""}; image features will fall back to text.`
              : " This model can read images (screenshots, Vision mode, figure labelling)."}
        </p>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">AI calls at the same time</span>
          <select
            className={`${input} w-auto`}
            value={parallel ?? "auto"}
            onChange={(e) => {
              const v = e.target.value === "auto" ? null : Number(e.target.value);
              setParallel(v);
              setParallelOverride(v);
            }}
            aria-label="AI calls at the same time"
          >
            <option value="auto">Auto — {spec.maxParallel ?? 1} for {spec.label}</option>
            {[1, 2, 3, 4, 6].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <span className="w-full text-xs text-app-muted">
            Used for big imports. Higher is faster but some providers (DeepSeek, Groq, free tiers) refuse parallel requests — if they do, the app automatically
            drops to one at a time and retries.
          </span>
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <button className={btn.secondary} onClick={() => void test()} disabled={status.kind === "testing" || (spec.keyRequired && !s.keys[p])}>
            {status.kind === "testing" ? "Testing…" : "Test connection"}
          </button>
          {!spec.baseUrlEditable && (
            <button className={btn.ghost} onClick={() => setAdvanced((v) => !v)}>
              {advanced ? "Hide endpoint" : "Custom endpoint…"}
            </button>
          )}
          {status.kind === "ok" && <span className="text-sm text-app-good">✓ {status.msg}</span>}
          {status.kind === "err" && <span className="text-sm text-app-bad">{status.msg}</span>}
        </div>
        {runtime === "browser" && (
          <p className="text-xs text-app-muted">
            Running in a web browser: Gemini, OpenAI, Claude and OpenRouter work directly. Some providers block browser requests (CORS) — the Windows and Android apps don&apos;t have that limit.
          </p>
        )}

        <details className="rounded-lg border border-app-border px-3 py-2 text-sm">
          <summary className="cursor-pointer font-medium">Diagnostics — check PDFs, crop, storage and AI on this device</summary>
          <p className="mt-1 text-xs text-app-muted">
            Runs every building block (PDF engine, page → image, crop, storage, your First Aid PDF, Xberg, an AI text call and an AI image call) and gives a report you
            can copy. Save your settings first so the AI check uses them.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={btn.secondary}
              disabled={diag.running}
              onClick={async () => {
                setDiag({ running: true, results: [] });
                const all = await runDiagnostics((r) => setDiag((d) => ({ ...d, results: [...d.results, r] })));
                setDiag({ running: false, results: all });
              }}
            >
              {diag.running ? "Running…" : "Run diagnostics"}
            </button>
            {diag.results.length > 0 && !diag.running && (
              <button
                type="button"
                className={btn.ghost}
                onClick={() => {
                  void navigator.clipboard?.writeText(formatReport(diag.results)).then(
                    () => setDiagCopied(true),
                    () => setDiagCopied(false),
                  );
                }}
              >
                {diagCopied ? "✓ Copied" : "Copy report"}
              </button>
            )}
          </div>
          {diag.results.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs">
              {diag.results.map((r, i) => (
                <li key={i} className={r.ok === false ? "text-app-bad" : r.ok ? "text-app-text" : "text-app-muted"}>
                  <span className="font-semibold">{r.ok === null ? "•" : r.ok ? "✓" : "✗"} {r.name}</span>
                  {r.ms != null ? <span className="text-app-muted"> ({r.ms} ms)</span> : null}: {r.detail}
                </li>
              ))}
            </ul>
          )}
        </details>

        <div className="flex justify-end gap-2 border-t border-app-border pt-4">
          <button className={btn.secondary} onClick={onClose}>
            Cancel
          </button>
          <button className={btn.primary} onClick={save}>
            Save
          </button>
        </div>
      </div>
    </Modal>
  );
}
