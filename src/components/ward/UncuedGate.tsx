"use client";
// Un-cued mode: the answer options stay hidden until you commit a problem representation, your leading
// diagnosis and the next step — like the wards, where nobody gives you five options.

import { useState, type KeyboardEvent } from "react";
import { uid } from "@/lib/util/id";
import { examOf, type Question } from "@/lib/types";
import { putEncounter } from "@/lib/ward/store";
import type { SynthesisRecord } from "@/lib/ward/types";

const KEY = "fa-qbank:uncued";
export function uncuedEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}
export function setUncued(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* no storage */
  }
}

export function UncuedGate({ q, onReveal }: { q: Question; onReveal: (commit: { pr: string; dx: string; next: string }) => void }) {
  const [pr, setPr] = useState("");
  const [dx, setDx] = useState("");
  const [next, setNext] = useState("");
  const commit = async () => {
    const rec: SynthesisRecord = { kind: "synthesis", stage: "pre", problemRepresentation: pr.trim(), likely: dx.trim() ? [dx.trim()] : [], mustNotMiss: [], mimics: [], assessmentPlan: next.trim() };
    const now = Date.now();
    await putEncounter({ id: uid("ward"), mode: "synthesis", questionId: q.id, topic: q.sourceFact.title, system: q.system, exam: examOf(q), modifier: "clean", status: "done", clockMin: 0, turns: [], orders: [], drill: rec, createdAt: now, updatedAt: now }).catch(() => {});
    onReveal({ pr: pr.trim(), dx: dx.trim(), next: next.trim() });
  };
  const stop = (e: KeyboardEvent) => e.stopPropagation();
  return (
    <div className="mb-4 rounded-md border-2 border-dashed border-ex-border bg-ex-panel px-4 py-3 text-sm" aria-label="Un-cued commitment">
      <div className="mb-2 font-semibold">Un-cued mode — commit before you see the options</div>
      <div className="grid gap-2">
        <input className="w-full rounded border border-ex-border bg-ex-bg px-2 py-1.5 text-ex-text" placeholder="One-line problem representation" value={pr} onChange={(e) => setPr(e.target.value)} onKeyDown={stop} />
        <div className="grid gap-2 sm:grid-cols-2">
          <input className="w-full rounded border border-ex-border bg-ex-bg px-2 py-1.5 text-ex-text" placeholder="Leading diagnosis" value={dx} onChange={(e) => setDx(e.target.value)} onKeyDown={stop} />
          <input className="w-full rounded border border-ex-border bg-ex-bg px-2 py-1.5 text-ex-text" placeholder="Next step (test / treatment / answer to the lead-in)" value={next} onChange={(e) => setNext(e.target.value)} onKeyDown={stop} />
        </div>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <button type="button" className="rounded-md bg-ex-nav-active px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60" disabled={!pr.trim() || !dx.trim()} onClick={() => void commit()}>
          Commit &amp; show the options
        </button>
        <button type="button" className="text-xs text-ex-muted underline" onClick={() => onReveal({ pr: "", dx: "", next: "" })}>
          Skip for this question
        </button>
      </div>
    </div>
  );
}
