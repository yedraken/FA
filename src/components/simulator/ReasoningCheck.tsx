"use client";
import { useState } from "react";
import type { Question } from "@/lib/types";
import { reviewReasoning } from "@/lib/ai/service";

export function ReasoningCheck({ q, selected }: { q: Question; selected?: string }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof reviewReasoning>>>(null);
  async function check() {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const review = await reviewReasoning(q, selected, reason);
      setResult(review);
      if (!review) setError("No supported feedback returned. Compare your reasoning with the key below.");
    } catch {
      setError("AI feedback unavailable. Check your provider settings or use the answer comparison below.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2" onKeyDown={(e) => e.stopPropagation()}>
      <textarea
        rows={2}
        aria-label="My deciding clue"
        maxLength={500}
        disabled={busy}
        value={reason}
        onChange={(e) => {
          setReason(e.target.value);
          setResult(null);
          setError("");
        }}
        placeholder="Which clue mattered, and why?"
        className="w-full rounded border border-ex-border bg-ex-bg p-2"
      />
      <button
        type="button"
        className="rounded border border-ex-border px-3 py-2 disabled:opacity-50"
        disabled={!reason.trim() || busy}
        onClick={() => void check()}
      >
        {busy ? "Checking…" : "Get AI feedback"}
      </button>
      <span className="ml-2 text-xs text-ex-muted">
        Sends the question and your reasoning to your AI provider.
      </span>
      <div aria-live="polite">
        {error}
        {result && (
          <div className="space-y-2 border-l-2 border-ex-border px-3">
            <blockquote>“{result.clue}”</blockquote>
            <p>{result.feedback}</p>
            <p className="font-medium">{result.challenge}</p>
            <details>
              <summary className="cursor-pointer">Reveal follow-up answer</summary>
              {result.answer}
            </details>
          </div>
        )}
      </div>
    </div>
  );
}
