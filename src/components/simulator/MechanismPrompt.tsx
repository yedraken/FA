"use client";

// After answering: when the question's disease has an organ plate, offer the interactive normal-vs-disease view.

import { useMemo, useState } from "react";
import { matchPlateState } from "@/lib/media/organPlates";
import { MechanismViewer } from "@/components/media/MechanismViewer";
import type { Question } from "@/lib/types";

export function MechanismPrompt({ q }: { q: Question }) {
  const [open, setOpen] = useState(false);
  const match = useMemo(
    () =>
      matchPlateState({
        title: q.sourceFact?.title,
        testedConcept: q.explanation?.faFactTag,
        fact: [q.sourceFact?.fact, q.explanation?.educationalObjective].filter(Boolean).join(" "),
        stem: q.stem,
      }),
    [q.sourceFact?.title, q.sourceFact?.fact, q.explanation?.faFactTag, q.explanation?.educationalObjective, q.stem],
  );
  // Only a clear disease match on the tested concept: anatomy plates and weak stem matches stay out of the way.
  if (!match || match.state.kind !== "disease" || match.score < 10) return null;
  return (
    <>
      <div className="mx-3 mt-3 flex flex-wrap items-center gap-2 rounded-md border border-ex-border bg-ex-panel px-3 py-2 text-sm" data-testid="mechanism-prompt">
        <span className="min-w-0 flex-1">
          <strong>Mechanism:</strong> {match.state.name} on the {match.plate.organ.toLowerCase()} plate, step by step, with the normal organ for comparison.
        </span>
        <button type="button" className="min-h-9 rounded border border-ex-border px-3 font-semibold" onClick={() => setOpen(true)}>
          Normal vs disease
        </button>
      </div>
      {open && <MechanismViewer plateId={match.plate.id} initialState={match.state.id} onClose={() => setOpen(false)} />}
    </>
  );
}
