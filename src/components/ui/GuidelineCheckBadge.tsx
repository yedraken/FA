"use client";
// Compact US/UK clinical guideline style toggle and 1-click AI Guideline Fact-Checker badge
// for clinical pearls, notes, flashcards, and Ward debriefs.

import { useState } from "react";
import { openSettings } from "@/components/AppShell";
import { hasKey } from "@/lib/ai/client";
import {
  GUIDELINE_STYLES,
  guidelineSearchLinks,
  setGuidelineStyle,
  useGuidelineStyle,
  verifyClinicalPearl,
  type GuidelineCheckResult,
  type GuidelineStyle,
} from "@/lib/guidelines";

export function GuidelineStyleToggle({ compact = false }: { compact?: boolean }) {
  const style = useGuidelineStyle();
  return (
    <div className="inline-flex items-center gap-1.5 text-xs">
      {!compact && <span className="text-app-muted">Guidelines:</span>}
      <div className="inline-flex overflow-hidden rounded border border-app-border" role="radiogroup" aria-label="Clinical guideline style">
        {GUIDELINE_STYLES.map((g) => (
          <button
            key={g.id}
            type="button"
            role="radio"
            aria-checked={style === g.id}
            onClick={() => setGuidelineStyle(g.id as GuidelineStyle)}
            title={g.hint}
            className={`px-2 py-1 font-medium transition ${
              style === g.id ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"
            }`}
          >
            {g.short}
          </button>
        ))}
      </div>
    </div>
  );
}

const VERDICT_META: Record<GuidelineCheckResult["verdict"], { label: string; cls: string; border: string }> = {
  verified: {
    label: "AI check: no problem found",
    cls: "bg-app-accent-soft text-app-accent",
    border: "border-app-accent/40 bg-app-accent-soft/30",
  },
  nuance: {
    label: "AI check: ⚠ nuance or US–UK difference",
    cls: "bg-amber-500/15 text-amber-700",
    border: "border-amber-500/40 bg-amber-500/10",
  },
  caution: {
    label: "AI check: ✗ may be wrong",
    cls: "bg-app-bad-soft text-app-bad",
    border: "border-app-bad/40 bg-app-bad-soft/40",
  },
};

export function GuidelineCheckBadge({
  text,
  title,
  topic,
  context,
  onApplyCorrection,
  compact = false,
}: {
  text: string;
  title?: string;
  topic?: string;
  context?: string;
  onApplyCorrection?: (corrected: string) => void | Promise<void>;
  compact?: boolean;
}) {
  const style = useGuidelineStyle();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<GuidelineCheckResult | null>(null);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);

  const run = async () => {
    if (!text.trim() || busy) return;
    if (!hasKey()) {
      openSettings();
      return;
    }
    setBusy(true);
    setErr(null);
    setApplied(false);
    try {
      const r = await verifyClinicalPearl({ text, title, topic, context }, style);
      setResult(r);
      setOpen(true);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const meta = result ? VERDICT_META[result.verdict] : null;

  return (
    <div className="inline-block max-w-full align-top">
      <div className="inline-flex flex-wrap items-center gap-1.5">
        {!result ? (
          <button
            type="button"
            disabled={busy || !text.trim()}
            onClick={() => void run()}
            className={`rounded border border-app-border px-2 py-0.5 font-medium text-app-muted hover:border-app-accent hover:text-app-accent disabled:opacity-50 ${
              compact ? "text-[11px]" : "text-xs"
            }`}
            title="Ask your AI model whether this fits US and UK guidance. It answers from memory and doesn't open the guidelines."
          >
            {busy ? "Asking AI…" : "AI check (US/UK)"}
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className={`rounded px-2 py-0.5 text-xs font-semibold ${meta!.cls}`}
              title="Toggle guideline comparison details"
            >
              {meta!.label} {open ? "▴" : "▾"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void run()}
              className="rounded px-1.5 py-0.5 text-[11px] text-app-muted hover:bg-app-bg hover:text-app-text disabled:opacity-50"
              title="Re-check with current guideline style"
            >
              {busy ? "…" : "↻"}
            </button>
          </>
        )}
      </div>

      {err && <p className="mt-1 text-xs text-app-bad">{err}</p>}

      {result && open && (
        <div className={`mt-2 w-full max-w-xl rounded-lg border p-3 text-xs leading-relaxed ${meta!.border}`}>
          <div className="font-semibold text-app-text">{result.summary}</div>

          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {(style === "us" || style === "both") && (
              <div className="rounded bg-app-surface/80 p-2">
                <div className="mb-0.5 text-[10px] font-bold uppercase tracking-wide text-app-muted">🇺🇸 US / USMLE</div>
                <div>{result.usGuideline}</div>
              </div>
            )}
            {(style === "uk" || style === "both") && (
              <div className="rounded bg-app-surface/80 p-2">
                <div className="mb-0.5 text-[10px] font-bold uppercase tracking-wide text-app-muted">🇬🇧 UK / NICE &amp; BNF</div>
                <div>{result.ukGuideline}</div>
              </div>
            )}
          </div>

          {result.usUkDiff && (
            <div className="mt-2 rounded bg-app-surface/80 px-2 py-1.5">
              <strong className="text-app-text">US vs UK divergence:</strong> {result.usUkDiff}
            </div>
          )}

          {result.caveats.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-4 text-app-muted">
              {result.caveats.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          )}

          {result.correctedPearl && (
            <div className="mt-2 rounded border border-app-border bg-app-surface p-2">
              <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-app-muted">AI&apos;s suggested rewrite</div>
              <p className="text-app-text">{result.correctedPearl}</p>
              {onApplyCorrection && (
                <button
                  type="button"
                  disabled={applied}
                  onClick={async () => {
                    await onApplyCorrection(result.correctedPearl!);
                    setApplied(true);
                  }}
                  className="mt-1.5 rounded bg-app-accent px-2.5 py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                >
                  {applied ? "✓ Applied" : "Use this rewrite"}
                </button>
              )}
            </div>
          )}

          <div className="mt-2 rounded border border-app-amber/40 bg-app-amber-soft p-2">
            <strong>Not verified.</strong> This is what the AI remembers. No guideline was opened, so check it yourself:
            <span className="mt-1 flex flex-wrap gap-x-4">
              {guidelineSearchLinks(topic || title || text, style).map((l) => (
                <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-6 items-center font-semibold text-app-accent underline">
                  {l.label}
                </a>
              ))}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
