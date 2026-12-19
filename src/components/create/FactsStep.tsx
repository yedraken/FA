/** Step 2 of Create: the extracted facts (or Step 2 CK decision points) to include, star or edit, and the Big Ideas brief. */
import { BigIdeasBrief } from "@/components/ingestion/BigIdeasBrief";
import { FactSelector } from "@/components/ingestion/FactSelector";
import { card } from "@/components/ui/buttons";
import { setFacts } from "@/lib/create/session";
import type { BigIdeasBriefData, Exam, ExtractedFact } from "@/lib/types";

export function FactsStep({
  exam,
  text,
  facts,
  selectedCount,
  bigIdeasBrief,
  scope,
  onChangeBrief,
}: {
  exam: Exam;
  /** The combined source text the brief is written from. */
  text: string;
  facts: ExtractedFact[];
  selectedCount: number;
  bigIdeasBrief: BigIdeasBriefData | null;
  /** Identifies the selected facts; the brief resets when it changes. */
  scope: string;
  onChangeBrief: (data: BigIdeasBriefData | null) => void;
}) {
  const step2 = exam === "step2ck";
  return (
    <section className={`${card} space-y-4 p-5`}>
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="text-base font-semibold">2 · {step2 ? "Decision points" : "Testable facts"}</h2>
        <span className="text-sm text-app-muted">
          Click a chip to include/exclude, ★ to prioritise it within the block, ⓘ to edit. {selectedCount} selected.
        </span>
      </div>
      <BigIdeasBrief
        sourceText={text}
        facts={facts}
        exam={exam}
        brief={bigIdeasBrief}
        key={scope}
        onChangeBrief={onChangeBrief}
      />
      <FactSelector facts={facts} onChange={setFacts} exam={exam} />
    </section>
  );
}
