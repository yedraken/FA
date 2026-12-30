/** Step 3 of Create: block configuration and the Generate / Stop controls with elapsed time and status. */
import { Suggestion } from "@/components/Plan";
import { btn, card } from "@/components/ui/buttons";
import { useAiSettings } from "@/lib/ai/client";
import { economy } from "@/lib/ai/economy";
import { estimateGenerationCost, formatUsd } from "@/lib/ai/pricing";
import { setSettings } from "@/lib/create/session";
import { getCreateRuntime, useCreateSession } from "@/lib/jobs/jobStore";
import type { depthMix } from "@/lib/readiness";
import type { Exam } from "@/lib/types";
import { BlockBasicsPanel } from "./BlockBasicsPanel";
import { FormatVisualsPanel } from "./FormatVisualsPanel";

type DepthMix = ReturnType<typeof depthMix>;

export function BlockConfigStep({
  exam,
  selectedCount,
  mix,
  broaderMix,
  missingCore,
  reservoirCount,
  onPinMedia,
  reviewFirst,
  setReviewFirst,
  hasBrief,
  canGenerate,
  busy,
  doneCount,
  genElapsedSec,
  onGenerate,
}: {
  exam: Exam;
  selectedCount: number;
  mix: DepthMix;
  broaderMix: (DepthMix & { n: number }) | null | undefined;
  missingCore: boolean;
  reservoirCount: number;
  onPinMedia: () => void;
  reviewFirst: boolean;
  setReviewFirst: (on: boolean) => void;
  /** A Big Ideas brief exists for the selected facts. */
  hasBrief: boolean;
  canGenerate: boolean;
  busy: boolean;
  doneCount: number;
  genElapsedSec: number;
  onGenerate: () => void;
}) {
  const { facts, settings, phase, bpProgress, slots, genStatus, genError } = useCreateSession();
  const ai = useAiSettings();
  const step2 = exam === "step2ck";
  const est = estimateGenerationCost({
    provider: ai.provider,
    model: ai.models[ai.provider] ?? "",
    count: settings.count,
    llmReview: settings.llmReview,
    economyMode: economy(),
  });
  return (
      <section className={`${card} p-5`}>
    <Suggestion place="create" apply={n=>setSettings(s=>({...s,nichePercent:n,progression:n>=75?"niche_drill":"big_first"}))}/>
        <h2 className="mb-1 text-base font-semibold">3 · {step2 ? "Blueprint & block configuration" : "Block configuration"}</h2>
        {step2 && facts.length === 0 && (
          <p className="mb-4 text-sm text-app-muted">
            No notes yet — this block will be built purely from the Step 2 CK blueprint for the task mix and discipline you choose (great for shelf practice). Add notes or a topic above to anchor it.
          </p>
        )}
        {!(step2 && facts.length === 0) && <div className="mb-3" />}
        <div className="grid gap-6 lg:grid-cols-2">
          <BlockBasicsPanel exam={exam} selectedCount={selectedCount} mix={mix} broaderMix={broaderMix} missingCore={missingCore} />
          <FormatVisualsPanel exam={exam} reservoirCount={reservoirCount} onPinMedia={onPinMedia} />
        </div>

    <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-app-border pt-4">
      {settings.mode==="tutor" && <label className="w-full text-sm"><input type="checkbox" checked={reviewFirst} onChange={e=>setReviewFirst(e.target.checked)}/> Review Big Ideas before question 1 · {hasBrief?"saved lesson and readiness checks":"local review, no extra AI"}</label>}
      <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-app-border bg-app-bg px-3 py-2 text-xs text-app-muted">
        <span>
          Est. cost ({ai.provider} · {ai.models[ai.provider]}):{" "}
          <strong className="text-app-text">{est.isLocalFree ? "Local ($0.00)" : formatUsd(est.estimatedUsd)}</strong>
        </span>
        <span className="tabular-nums">
          ~{Math.round(est.estimatedInputTokens / 1000)}k in / {Math.round(est.estimatedOutputTokens / 1000)}k out tokens
        </span>
      </div>
      <button className={btn.primary} onClick={onGenerate} disabled={!canGenerate || busy}>
        {phase === "blueprint"
          ? `Planning blueprint${bpProgress ? ` (${bpProgress.done}/${bpProgress.total})` : ""}…`
          : phase === "writing"
            ? `Writing items… ${doneCount}/${slots.length || settings.count}`
            : `Generate ${settings.count} questions`}
      </button>
      {busy && (
        <button
          className={btn.secondary}
          onClick={() => getCreateRuntime().abortCtrl?.abort()}
        >
          Stop
        </button>
      )}
      {busy && (
        <span className="text-xs font-medium tabular-nums text-app-muted">
          {Math.floor(genElapsedSec / 60)}:{String(genElapsedSec % 60).padStart(2, "0")} elapsed
          {genStatus ? ` · ${genStatus}` : ""}
        </span>
      )}
      {genError && <span className="text-sm text-app-bad">{genError}</span>}
    </div>
    </section>
  );
}
