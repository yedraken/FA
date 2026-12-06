"use client";

import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { btn, input } from "@/components/ui/buttons";
import { configFor, helperProblem, imageReaderProblem, loadAiSettings, saveAiSettings, type AiSettings } from "@/lib/ai/client";
import { aiParallelism, getParallelOverride, modelSupportsVision, PROVIDERS, PROVIDER_ORDER, setParallelOverride } from "@/lib/ai/providers";

/** Cheap, fast vision models suggested when a reader provider is picked. */
const HELPER_DEFAULT_MODEL: Partial<Record<Provider, string>> = {
  gemini: "gemini-2.5-flash",
  deepseek: "deepseek-flash",
  openai: "gpt-5-mini",
  anthropic: "claude-haiku-5-5",
  openrouter: "google/gemini-2.5-flash",
  groq: "llama-3.3-70b-versatile",
  xai: "grok-3-mini",
};

const READER_DEFAULT_MODEL: Partial<Record<Provider, string>> = {
  gemini: "gemini-2.5-flash-lite",
  deepseek: "deepseek-flash",
  openai: "gpt-5-mini",
  openrouter: "google/gemini-2.5-flash-lite",
  mistral: "pixtral-12b-latest",
};
import { testConnection } from "@/lib/ai/service";
import { runtimeName } from "@/lib/ai/transport";
import type { Provider } from "@/lib/types";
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
          {s.imageReader
            ? ""
            : !spec.vision
              ? " This provider is text-only — set an Image reader below for screenshots and Vision mode."
              : !modelSupportsVision(p, s.models[p])
                ? ` ⚠ The model "${s.models[p]}" can't read images — set an Image reader below${p === "deepseek" ? " (deepseek-flash uses the same key)" : ""}, or image features fall back to text.`
                : " This model can read images (screenshots, Vision mode, figure labelling)."}
        </p>

        <fieldset className="space-y-2 rounded-lg border border-app-border px-3 py-3 text-sm">
          <legend className="px-1 font-medium">Image reader (optional)</legend>
          <p className="text-xs text-app-muted">
            A second, cheap and fast model that reads every image — screenshots, PDF pages in Vision mode, figures. It turns them into text, and your main model above
            does the thinking (pulling out facts, piecing questions together, writing). Good pairs: <b>Gemini 2.5 Flash-Lite</b> (fast, several pages at once, has
            a free tier) or <b>deepseek-flash</b> (very cheap, same DeepSeek key, one page at a time).
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs font-medium">Reader provider</span>
              <select
                className={input}
                aria-label="Image reader provider"
                value={s.imageReader?.provider ?? ""}
                onChange={(e) => {
                  const rp = e.target.value as Provider;
                  if (!rp) return update({ imageReader: undefined });
                  update({ imageReader: { provider: rp, model: READER_DEFAULT_MODEL[rp] ?? PROVIDERS[rp].models[0] } });
                }}
              >
                <option value="">Off — main model reads images</option>
                {PROVIDER_ORDER.filter((id) => PROVIDERS[id].vision).map((id) => (
                  <option key={id} value={id}>
                    {PROVIDERS[id].label}
                    {configured(id) ? " ●" : ""}
                  </option>
                ))}
              </select>
            </label>
            {s.imageReader && (
              <label className="block">
                <span className="mb-1 block text-xs font-medium">Reader model</span>
                <input
                  className={input}
                  aria-label="Image reader model"
                  list={`reader-models-${s.imageReader.provider}`}
                  value={s.imageReader.model ?? ""}
                  placeholder={READER_DEFAULT_MODEL[s.imageReader.provider] ?? "model id"}
                  onChange={(e) => update({ imageReader: { ...s.imageReader!, model: e.target.value.trim() || undefined } })}
                />
                <datalist id={`reader-models-${s.imageReader.provider}`}>
                  {[READER_DEFAULT_MODEL[s.imageReader.provider], ...PROVIDERS[s.imageReader.provider].models]
                    .filter((m, i, a): m is string => !!m && a.indexOf(m) === i)
                    .map((m) => (
                      <option key={m} value={m} />
                    ))}
                </datalist>
              </label>
            )}
          </div>
          {s.imageReader && s.imageReader.provider !== p && PROVIDERS[s.imageReader.provider].keyRequired && (
            <label className="block">
              <span className="mb-1 block text-xs font-medium">{PROVIDERS[s.imageReader.provider].label} API key (for the reader)</span>
              <input
                className={input}
                type={show ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                aria-label="Image reader API key"
                placeholder={`Paste your ${PROVIDERS[s.imageReader.provider].label} key — ${PROVIDERS[s.imageReader.provider].keyHint}`}
                value={s.keys[s.imageReader.provider] ?? ""}
                onChange={(e) => update({ keys: { ...s.keys, [s.imageReader!.provider]: e.target.value.trim() } })}
              />
            </label>
          )}
          {s.imageReader &&
            (imageReaderProblem(s) ? (
              <p className="text-xs font-medium text-app-bad">Reader not ready: {imageReaderProblem(s)}. Images go to the main model until it is.</p>
            ) : (
              <p className="text-xs text-app-good">
                ✓ {PROVIDERS[s.imageReader.provider].label} ({s.imageReader.model || s.models[s.imageReader.provider]}) reads images · {spec.label} ({s.models[p]}) does the rest ·
                up to {aiParallelism(s.imageReader.provider)} image calls at once.
              </p>
            ))}
        </fieldset>

        <fieldset className="space-y-2 rounded-lg border border-app-border px-3 py-3 text-sm">
          <legend className="px-1 font-medium">Fast helper model (optional)</legend>
          <p className="text-xs text-app-muted">
            A cheaper, faster model for support work: pulling facts out of First Aid pages and writing explanations in the background. Writing the
            questions and the AI critic always use your main model above.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs font-medium">Helper provider</span>
              <select
                className={input}
                aria-label="Helper provider"
                value={s.helper?.provider ?? ""}
                onChange={(e) => {
                  const hp = e.target.value as Provider;
                  if (!hp) return update({ helper: undefined });
                  update({ helper: { provider: hp, model: HELPER_DEFAULT_MODEL[hp] ?? PROVIDERS[hp].models[0] } });
                }}
              >
                <option value="">Off — main model does everything</option>
                {PROVIDER_ORDER.map((id) => (
                  <option key={id} value={id}>
                    {PROVIDERS[id].label}
                    {configured(id) ? " ●" : ""}
                  </option>
                ))}
              </select>
            </label>
            {s.helper && (
              <label className="block">
                <span className="mb-1 block text-xs font-medium">Helper model</span>
                <input
                  className={input}
                  aria-label="Helper model"
                  list={`helper-models-${s.helper.provider}`}
                  value={s.helper.model ?? ""}
                  placeholder={HELPER_DEFAULT_MODEL[s.helper.provider] ?? "model id"}
                  onChange={(e) => update({ helper: { ...s.helper!, model: e.target.value.trim() || undefined } })}
                />
                <datalist id={`helper-models-${s.helper.provider}`}>
                  {[HELPER_DEFAULT_MODEL[s.helper.provider], ...PROVIDERS[s.helper.provider].models]
                    .filter((m, i, a): m is string => !!m && a.indexOf(m) === i)
                    .map((m) => (
                      <option key={m} value={m} />
                    ))}
                </datalist>
              </label>
            )}
          </div>
          {s.helper && s.helper.provider !== p && s.helper.provider !== s.imageReader?.provider && PROVIDERS[s.helper.provider].keyRequired && (
            <label className="block">
              <span className="mb-1 block text-xs font-medium">{PROVIDERS[s.helper.provider].label} API key (for the helper)</span>
              <input
                className={input}
                type={show ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                aria-label="Helper API key"
                placeholder={`Paste your ${PROVIDERS[s.helper.provider].label} key — ${PROVIDERS[s.helper.provider].keyHint}`}
                value={s.keys[s.helper.provider] ?? ""}
                onChange={(e) => update({ keys: { ...s.keys, [s.helper!.provider]: e.target.value.trim() } })}
              />
            </label>
          )}
          {s.helper &&
            (helperProblem(s) ? (
              <p className="text-xs font-medium text-app-bad">Helper not ready: {helperProblem(s)}. The main model is used until it is.</p>
            ) : (
              <p className="text-xs text-app-good">
                ✓ {PROVIDERS[s.helper.provider].label} ({s.helper.model || s.models[s.helper.provider]}) extracts facts and writes explanations · {spec.label} ({s.models[p]}) writes and
                checks the questions.
              </p>
            ))}
        </fieldset>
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
