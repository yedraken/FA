/** Step 4 of Create: the running or finished block — counts, preview/answers toggles, retry and Start, then every slot. */
import Link from "next/link";
import { btn, card } from "@/components/ui/buttons";
import { setOpenSlots, setRevealGenAnswers } from "@/lib/create/session";
import { useCreateSession } from "@/lib/jobs/jobStore";
import type { Exam } from "@/lib/types";
import { GenerationProgress } from "./GenerationProgress";
import { SlotRow } from "./SlotRow";

export function GenerationStep({
  exam,
  doneCount,
  failed,
  busy,
  genElapsedSec,
  onRetry,
  onRetryFailed,
  onStart,
}: {
  exam: Exam;
  doneCount: number;
  failed: number;
  busy: boolean;
  genElapsedSec: number;
  onRetry: (slotIndex: number) => void;
  onRetryFailed: () => void;
  onStart: () => void;
}) {
  const { slots, facts, generatedMap, openSlots: openSlotsArr, revealGenAnswers, phase } = useCreateSession();
  const openSlots = new Set(openSlotsArr);
  const step2 = exam === "step2ck";
  const quarantinedCount = slots.reduce((n, s) => n + (s.quarantinedIds?.length ?? 0), 0);
  const resumableCount = slots.filter((s) => s.state === "error" || s.state === "cancelled" || s.state === "queued").length;
  return (
    <section className={`${card} p-5`}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-base font-semibold">4 · Generation</h2>
        <span className="text-sm text-app-muted">
          {doneCount}/{slots.length} ready
          {quarantinedCount ? ` · ${quarantinedCount} quarantined` : ""}
          {failed ? ` · ${failed} failed` : ""}
          {busy ? ` · ${Math.floor(genElapsedSec / 60)}:${String(genElapsedSec % 60).padStart(2, "0")}` : ""}
        </span>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {doneCount > 0 && (
            <>
              <button
                type="button"
                className={btn.secondary}
                onClick={() => {
                  const readyIdx = slots.map((s, i) => ((s.state === "done" || s.state === "quarantined") && ((s.questionIds?.length ?? 0) + (s.quarantinedIds?.length ?? 0)) > 0 ? i : -1)).filter((i) => i >= 0);
                  const allOpen = readyIdx.length > 0 && readyIdx.every((i) => openSlots.has(i));
                  setOpenSlots(allOpen ? new Set() : new Set(readyIdx));
                }}
              >
                {slots.some((s, i) => (s.state === "done" || s.state === "quarantined") && ((s.questionIds?.length ?? 0) + (s.quarantinedIds?.length ?? 0)) > 0 && !openSlots.has(i))
                  ? `View all generated (${doneCount + quarantinedCount})`
                  : "Collapse all"}
              </button>
              {openSlots.size > 0 && (
                <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-app-border bg-app-bg px-2.5 py-1.5 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={revealGenAnswers}
                    onChange={(e) => setRevealGenAnswers(e.target.checked)}
                  />
                  Show answers
                </label>
              )}
            </>
          )}
          {resumableCount > 0 && !busy && (
            <button type="button" className={btn.secondary} onClick={onRetryFailed}>
              {failed === resumableCount ? `Retry failed (${failed})` : `Resume remaining (${resumableCount})`}
            </button>
          )}
          {doneCount > 0 && (
            <button className={btn.primary} onClick={onStart} disabled={busy && doneCount < 1}>
              {busy ? `Start with ${doneCount} ready` : `Start block (${doneCount})`}
            </button>
          )}
          {phase === "done" && (
            <Link href="/library/" prefetch={false} className={btn.secondary}>
              Library
            </Link>
          )}
        </span>
      </div>

      {/* Live progress bar & status strip */}
      <GenerationProgress failed={failed} />

      <ol className="divide-y divide-app-border rounded-lg border border-app-border">
        {slots.map((s, i) => (
          <SlotRow
            key={i}
            s={s}
            i={i}
            facts={facts}
            generatedMap={generatedMap}
            openSlots={openSlots}
            revealGenAnswers={revealGenAnswers}
            step2={step2}
            busy={busy}
            onRetry={() => onRetry(i)}
          />
        ))}
      </ol>
    </section>
  );
}
