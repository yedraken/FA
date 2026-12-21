"use client";
import { useEffect, useRef, useState } from "react";
import type { Question } from "@/lib/types";
import { reviewReasoning } from "@/lib/ai/service";
import { createNote } from "@/lib/notes";

type ReasoningResult = Awaited<ReturnType<typeof reviewReasoning>>;

function storageKey(qid: string): string {
  return `fa-qbank:reasoning-check:v1:${qid}`;
}

export function ReasoningCheck({
  q,
  selected,
  onDiscussInTutor,
}: {
  q: Question;
  selected?: string;
  onDiscussInTutor?: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ReasoningResult>(null);
  const [savedNote, setSavedNote] = useState(false);
  const activeQidRef = useRef(q.id);

  useEffect(() => {
    activeQidRef.current = q.id;
    setBusy(false);
    setSavedNote(false);
    setError("");
    if (typeof window === "undefined") return;
    try {
      const raw = window.sessionStorage.getItem(storageKey(q.id));
      if (!raw) {
        setReason("");
        setResult(null);
        return;
      }
      const parsed = JSON.parse(raw) as { reason?: string; result?: ReasoningResult };
      setReason(typeof parsed.reason === "string" ? parsed.reason : "");
      setResult(parsed.result ?? null);
    } catch {
      setReason("");
      setResult(null);
    }
  }, [q.id]);

  const persist = (qid: string, nextReason: string, nextResult: ReasoningResult) => {
    if (typeof window === "undefined") return;
    try {
      window.sessionStorage.setItem(storageKey(qid), JSON.stringify({ reason: nextReason, result: nextResult }));
    } catch {
      /* ignore sessionStorage quota */
    }
  };

  async function check() {
    const targetQid = q.id;
    const submittedReason = reason;
    setBusy(true);
    setError("");
    setResult(null);
    setSavedNote(false);
    try {
      const review = await reviewReasoning(q, selected, submittedReason);
      persist(targetQid, submittedReason, review);
      if (activeQidRef.current !== targetQid) return;
      setResult(review);
      if (!review) setError("No supported feedback returned. Compare your reasoning with the key below.");
    } catch {
      if (activeQidRef.current !== targetQid) return;
      setError("AI feedback unavailable. Check your provider settings or use the answer comparison below.");
    } finally {
      if (activeQidRef.current === targetQid) setBusy(false);
    }
  }

  async function saveToNotes() {
    if (!result || savedNote) return;
    const text = [
      `**My reasoning:** ${reason.trim()}`,
      `**Deciding clue:** "${result.clue}"`,
      `**Feedback:** ${result.feedback}`,
      `**Follow-up pivot:** ${result.challenge} → ${result.answer}`,
    ].join("\n\n");
    await createNote({
      title: `Reasoning check · ${q.sourceFact.title}`,
      text,
      source: "insight",
      q,
    });
    setSavedNote(true);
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
          setSavedNote(false);
        }}
        placeholder="Which clue mattered, and why?"
        className="w-full rounded border border-ex-border bg-ex-bg p-2"
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="rounded border border-ex-border px-3 py-1.5 text-xs font-semibold hover:bg-ex-panel disabled:opacity-50"
          disabled={!reason.trim() || busy}
          onClick={() => void check()}
        >
          {busy ? "Checking…" : "Get AI feedback"}
        </button>
        <span className="text-xs text-ex-muted">
          Sends the question and your reasoning to your AI provider.
        </span>
      </div>
      <div aria-live="polite">
        {error}
        {result && (
          <div className="space-y-2 border-l-2 border-ex-border px-3 py-1">
            <blockquote>“{result.clue}”</blockquote>
            <p>{result.feedback}</p>
            <p className="font-medium">{result.challenge}</p>
            <details>
              <summary className="cursor-pointer">Reveal follow-up answer</summary>
              {result.answer}
            </details>
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <button
                type="button"
                disabled={savedNote}
                onClick={() => void saveToNotes()}
                className="rounded border border-ex-border bg-ex-bg px-2.5 py-1 font-medium hover:border-ex-nav-active disabled:opacity-60"
              >
                {savedNote ? "✓ Saved to Notes" : "Save feedback to Notes"}
              </button>
              {onDiscussInTutor && (
                <button
                  type="button"
                  onClick={onDiscussInTutor}
                  className="rounded border border-ex-border bg-ex-bg px-2.5 py-1 font-medium hover:border-ex-nav-active"
                >
                  Discuss in Tutor →
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
