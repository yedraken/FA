/** One slot of a Create run: its tags and state, retry on error, and a preview of the finished question(s). */
import Link from "next/link";
import { QuestionFigures } from "@/components/simulator/QuestionFigures";
import { btn } from "@/components/ui/buttons";
import { slotFact } from "@/lib/ai/schemas";
import { setOpenSlots } from "@/lib/create/session";
import { TASK_SHORT } from "@/lib/data/step2Blueprint";
import type { CreateSlotStatus } from "@/lib/jobs/jobStore";
import type { ExtractedFact, Question } from "@/lib/types";

import { approveQuarantinedQuestion } from "@/lib/create/generateBlock";
import { QualityRecordBadge } from "./QualityRecordBadge";

export function SlotRow({
  s,
  i,
  facts,
  generatedMap,
  openSlots,
  revealGenAnswers,
  step2,
  busy,
  onRetry,
}: {
  s: CreateSlotStatus;
  i: number;
  facts: ExtractedFact[];
  generatedMap: Record<string, Question>;
  openSlots: Set<number>;
  revealGenAnswers: boolean;
  step2: boolean;
  busy: boolean;
  onRetry: () => void;
}) {
  const fact = slotFact(s.plan, facts);
  const allIds = [...(s.questionIds ?? []), ...(s.quarantinedIds ?? [])];
  const slotQs = allIds.map((id) => generatedMap[id]).filter((q): q is Question => !!q);
  const canExpand = (s.state === "done" || s.state === "quarantined") && slotQs.length > 0;
  const isOpen = openSlots.has(i);
  const toggleSlot = () => {
    if (!canExpand) return;
    setOpenSlots((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  };
  return (
    <li className="px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="w-6 text-right tabular-nums text-app-muted">{i + 1}</span>
        <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${s.plan.granularity === "niche_pearl" || s.plan.task === "ethics" || s.plan.task === "safety" ? "bg-app-amber-soft text-app-amber" : "bg-app-accent-soft text-app-accent"}`}>
          {s.plan.task ? TASK_SHORT[s.plan.task] : s.plan.granularity === "niche_pearl" ? "Niche" : "Core"}
        </span>
        <span className="rounded bg-app-bg px-1.5 py-0.5 text-[11px] text-app-muted">
          {s.plan.style === "uworld" ? "UWorld" : step2 ? "Free 120/CMS" : "Free 120"} · {s.plan.format === "abstract" ? "drug ad set (2 Qs)" : s.plan.format}
          {s.plan.discipline ? ` · ${s.plan.discipline}` : ""}
        </span>
        <button
          type="button"
          disabled={!canExpand}
          onClick={toggleSlot}
          className={`min-w-0 flex-1 truncate text-left ${canExpand ? "font-medium hover:text-app-accent" : ""}`}
        >
          {fact?.id.startsWith("gap_") ? s.plan.testedConcept || fact.title : fact?.title ?? s.plan.testedConcept}
        </button>
        {s.mediaTitle && (
          <span className="max-w-36 truncate rounded bg-app-bg px-1.5 py-0.5 text-[11px] text-app-muted" title={`Exhibit: ${s.mediaTitle}`}>
            {s.mediaTitle}
          </span>
        )}
        {s.figure === "searching" && (
          <span className="animate-pulse rounded bg-violet-500/10 px-1.5 py-0.5 text-[11px] text-violet-700 dark:text-violet-300" title="Finding a Vision-verified explanation figure">
            Checking figure…
          </span>
        )}
        {s.state === "planning" && <span className="animate-pulse text-xs text-app-muted">Planning…</span>}
        {s.state === "media" && <span className="animate-pulse text-xs text-app-accent">Finding image…</span>}
        {s.state === "queued" && <span className="text-xs text-app-muted">Queued</span>}
        {s.state === "cancelled" && (
          <span className="flex items-center gap-2 text-xs text-app-amber">
            <span>Paused</span>
            <button type="button" className={btn.ghost} onClick={onRetry} disabled={busy}>
              Resume
            </button>
          </span>
        )}
        {s.state === "writing" && (
          <span className="animate-pulse text-xs text-app-accent" title={s.statusNote}>
            {s.statusNote ? s.statusNote.slice(0, 42) : "Writing…"}
          </span>
        )}
        {s.state === "quarantined" && (
          <span className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleSlot}
              className="inline-flex items-center gap-1 rounded border border-app-bad/30 bg-app-bad-soft px-2 py-0.5 text-xs font-semibold text-app-bad"
            >
              Quarantined {canExpand ? (isOpen ? "▾" : "▸ Review") : ""}
            </button>
            <button type="button" className={btn.ghost} onClick={onRetry} disabled={busy}>
              Repair
            </button>
          </span>
        )}
        {s.state === "done" && (
          <span className="flex items-center gap-1.5">
            {slotQs[0]?.qualityRecord && <QualityRecordBadge record={slotQs[0].qualityRecord} compact />}
            <button
              type="button"
              onClick={toggleSlot}
              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium text-app-good hover:bg-app-good-soft"
            >
              ✓ Ready{s.repaired ? " (repaired)" : ""} {canExpand ? (isOpen ? "▾" : "▸ Preview") : ""}
            </button>
          </span>
        )}
        {s.state === "error" && (
          <span className="flex items-center gap-2 text-app-bad">
            <span className="max-w-md truncate text-xs" title={s.error}>
              {s.error}
            </span>
            <button className={btn.ghost} onClick={onRetry} disabled={busy}>
              Retry
            </button>
          </span>
        )}
      </div>
      {isOpen && slotQs.length > 0 && (
        <div className="mt-2.5 space-y-3 rounded-lg border border-app-border/70 bg-app-bg p-3.5 text-sm">
          {slotQs.map((q, qi) => (
            <div key={q.id} className={qi > 0 ? "border-t border-app-border pt-3" : ""}>
              {q.qualityRecord && (
                <div className="mb-3">
                  <QualityRecordBadge
                    record={q.qualityRecord}
                    onRetry={!busy ? onRetry : undefined}
                    onApprove={
                      q.qualityRecord.status === "quarantined" && !q.qualityRecord.approvedByUser
                        ? () => void approveQuarantinedQuestion(q.id)
                        : undefined
                    }
                  />
                </div>
              )}
              {q.stem && <p className="whitespace-pre-line leading-relaxed text-app-text">{q.stem}</p>}
              {q.images && q.images.length > 0 && (
                <div className="my-2">
                  <QuestionFigures images={q.images} />
                </div>
              )}
              <p className="mt-2 font-medium text-app-text">{q.leadIn}</p>
              <ul className="mt-2 space-y-1 text-[13px]">
                {q.choices.map((c) => {
                  const correct = revealGenAnswers && c.id === q.correctChoiceId;
                  return (
                    <li
                      key={c.id}
                      className={`rounded px-2 py-1 ${correct ? "bg-app-good-soft font-medium text-app-good" : "text-app-text/90"}`}
                    >
                      <span className="mr-1.5 font-semibold">{c.id}.</span>
                      {q.format === "arrow" && c.cells?.length ? c.cells.join(" | ") : c.text}
                      {correct && <span className="ml-2 text-xs">✓ Correct</span>}
                    </li>
                  );
                })}
              </ul>
              {revealGenAnswers && q.explanation.educationalObjective && (
                <p className="mt-2 rounded-md border border-app-border bg-app-surface px-2.5 py-2 text-xs text-app-muted">
                  <strong className="text-app-text">Educational Objective: </strong>
                  {q.explanation.educationalObjective}
                </p>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                {!(s.quarantinedIds ?? []).includes(q.id) && (
                  <Link
                    href={`/exam/?id=${q.blockId}&q=${q.id}`}
                    prefetch={false}
                    className="font-medium text-app-accent hover:underline"
                  >
                    Open in Exam →
                  </Link>
                )}
                <span className="text-app-muted">{q.system}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}
