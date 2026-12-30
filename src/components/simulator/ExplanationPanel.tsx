"use client";

import type { ImageFeedbackReason } from "@/lib/media/imageFeedback";
import {ReasoningCheck} from "./ReasoningCheck";
import { useState } from "react";
import Link from "next/link";
import { DECK_CHANGED_EVENT } from "@/components/AppShell";
import { FlashcardMaker } from "@/components/notes/FlashcardMaker";
import { QuestionNotes } from "@/components/notes/QuestionNotes";
import { Markdown } from "@/components/ui/Markdown";
import { QuestionFigures } from "@/components/simulator/QuestionFigures";
import { SourceAnchorLink } from "@/components/ui/SourceAnchorLink";
import { CLINICAL_PIVOTS, TASK_SHORT } from "@/lib/data/step2Blueprint";
import type { DraftFlashcard } from "@/lib/ai/service";
import { draftIssues, type MedicalCardDraft } from "@/lib/flashcards/medicalPipeline";
import { addFlashcards, quickDraftQuestionFlashcards } from "@/lib/notes";
import { FACT_KIND_META, IMPORT_SOURCE_LABELS, MISS_REASON_META, examOf, isImported } from "@/lib/types";
import type { MissReason, Question } from "@/lib/types";
import { normalizeQuestionTags } from "@/lib/util/questionSearch";
import {StudyBridge} from "../StudyBridge";
import { WardLaunchBar } from "@/components/ward/WardLaunchBar";
import type { WardTab } from "@/components/ward/WardDrawer";
import type { WardPersona } from "@/lib/ward/types";
import { QuickEditQuestionModal } from "@/components/simulator/QuickEditQuestionModal";
import { QualityRecordBadge } from "@/components/create/QualityRecordBadge";
import { buildClinicalReasoningComparison } from "@/lib/learning/reasoningCompare";
import { analyzeExplanationGrounding } from "@/lib/learning/grounding";

const REGEN_ISSUE_CHIPS = [
  "Confusing or vague stem",
  "Two plausible right answers",
  "Medically inaccurate detail",
  "Too niche / trivial",
];

export function ExplanationPanel({
  blockId,
  q,
  selected,
  missReason,
  onSetMissReason,
  inDeck,
  onAddToDeck,
  onSimilar,
  similarState,
  onOpenTutor,
  onOpenVisuals,
  onSwapImage,
  onToggleImagePlacement,
  onRemoveImage,
  onImageFeedback,
  onCompareImage,
  onRegenerate,
  regenState,
  canUndoEdit,
  onUndoEdit,
  onQuickEdit,
  onRemoveQuestion,
  onUpdateTags,
  onExplain,
  explainState,
  onOpenWard,
  onOpenPersona,
}: {
  blockId?: string;
  q: Question;
  selected?: string;
  missReason?: MissReason;
  onSetMissReason?: (reason: MissReason) => void;
  inDeck: boolean;
  onAddToDeck: () => void;
  onSimilar: (count: number, pivot?: string) => void;
  similarState: { busy: boolean; error?: string; blockId?: string; made?: number; count?: number };
  onOpenTutor: () => void;
  onOpenVisuals?: () => void;
  onSwapImage?: (imageId: string) => void;
  onToggleImagePlacement?: (imageId: string) => void;
  onRemoveImage?: (imageId: string) => void;
  onImageFeedback?: (imageId: string, reason: ImageFeedbackReason) => void;
  onCompareImage?: (imageId: string) => void;
  /** Regenerate this flawed question in-place with an optional issue description */
  onRegenerate?: (issueNote?: string) => void;
  regenState?: { busy: boolean; error?: string };
  canUndoEdit?: boolean;
  onUndoEdit?: () => void;
  onQuickEdit?: (updated: Question) => Promise<void>;
  onRemoveQuestion?: () => void;
  onUpdateTags?: (tags: string[]) => void;
  /** Imported questions: write a UWorld-style explanation with AI */
  onExplain?: () => void;
  explainState?: { busy: boolean; error?: string };
  /** Ward: open a drill in the drawer / the tutor in a ward role */
  onOpenWard?: (tab: WardTab) => void;
  onOpenPersona?: (p: WardPersona) => void;
}) {
  const [showSource, setShowSource] = useState(false);
  const [fcOpen, setFcOpen] = useState(false);
  const [fcInitialDrafts, setFcInitialDrafts] = useState<DraftFlashcard[] | undefined>(undefined);
  const [fcToast, setFcToast] = useState<string | null>(null);
  const [quickSaved, setQuickSaved] = useState(false);
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenIssue, setRegenIssue] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [count, setCount] = useState(3);
  const [tagDraft, setTagDraft] = useState("");
  const step2 = examOf(q) === "step2ck";
  const msra = examOf(q) === "msra_cps" || !!q.msra;
  const [pivot, setPivot] = useState<string>(CLINICAL_PIVOTS[0]);
  const [customPivot, setCustomPivot] = useState("");
  const correct = !!selected && selected === q.correctChoiceId;
  const correctChoice = q.choices.find((c) => c.id === q.correctChoiceId);
  const ex = q.explanation;
  const imported = isImported(q);
  const pending = q.explanationStatus === "pending";
  const hasAiExplanation = !pending && (!imported || q.explanationStatus === "generated");
  const qTags = q.tags ?? [];

  const saveQuickPearlCard = async () => {
    if (quickSaved) return;
    const drafts = quickDraftQuestionFlashcards(q, selected && !correct ? selected : undefined);
    const first = drafts[0];
    if (!first) {
      setFcInitialDrafts(undefined);
      setFcOpen(true);
      return;
    }
    const candidate: MedicalCardDraft = {
      action: "create",
      targetCardId: null,
      cardType: first.cardType ?? "qa",
      front: first.front,
      back: first.back,
      mechanismPearl: first.mechanismPearl ?? first.context ?? "",
      distractorContrast: first.distractorContrast ?? "",
      cognitiveLevel: first.cognitiveLevel ?? (selected && !correct ? "differentiator" : "mechanism"),
      tags: first.tags ?? [],
      tier: first.tier ?? "key_fact",
      deck: first.deck ?? "clinical_pearls",
      context: first.context,
    };
    if (draftIssues(candidate).length > 0) {
      setFcInitialDrafts(drafts);
      setFcOpen(true);
      return;
    }
    await addFlashcards([first], {
      questionId: q.id,
      topic: q.msra?.header || q.sourceFact.title,
      system: q.system,
      exam: examOf(q),
      deck: "clinical_pearls",
      sourceType: "question",
      parentSourceId: q.id,
    });
    setQuickSaved(true);
    setFcToast("Saved 1 card to Review");
    setTimeout(() => setFcToast(null), 3500);
    window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
  };

  return (
    <section className="mt-6 border-t-2 border-ex-border pt-5" aria-label="Explanation">
      <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md px-4 py-3 ${!selected ? "bg-ex-panel" : correct ? "bg-green-500/15" : "bg-red-500/15"}`}>
        <span className={`text-base font-bold ${!selected ? "text-ex-muted" : correct ? "text-green-700 dark:text-green-400" : "text-red-700"}`}>
          {!selected ? "Omitted" : correct ? "Correct" : "Incorrect"}
        </span>
        {selected && !correct && <span className="text-sm">Your answer: {selected}</span>}
        <span className="text-sm">
          Correct answer: <strong>{q.correctChoiceId}</strong>
          {q.format !== "arrow" && correctChoice ? ` — ${correctChoice.text}` : ""}
        </span>
        <span className="ml-auto flex flex-wrap gap-1.5 text-[11px] font-semibold">
          <span className="rounded bg-ex-bar px-2 py-0.5 text-ex-bar-text">
            {msra
              ? `MSRA CPS · ${q.msra?.format ?? (q.format === "msra_emq" ? "EMQ" : "SBA")}`
              : `${step2 ? "Step 2 CK · " : ""}${
                  imported
                    ? `Imported · ${IMPORT_SOURCE_LABELS[q.importInfo?.source ?? "other"]}${q.importInfo?.number ? ` #${q.importInfo.number}` : ""}`
                    : q.style === "uworld"
                      ? step2
                        ? "UWorld"
                        : "UWorld 3rd-Order"
                      : q.format === "ehr"
                        ? "Free 120 EHR"
                        : step2
                          ? "Free 120 / CMS"
                          : "Free 120"
                }`}
          </span>
          {msra && q.msra ? (
            <>
              <span className="rounded bg-sky-200 px-2 py-0.5 text-sky-900">{q.msra.domain}</span>
              <span className="rounded bg-ex-panel px-2 py-0.5 text-ex-muted">{q.msra.topicArea}</span>
            </>
          ) : imported ? null : step2 ? (
            <>
              {q.physicianTask && <span className="rounded bg-sky-200 px-2 py-0.5 text-sky-900">{TASK_SHORT[q.physicianTask]}</span>}
              {q.discipline && <span className="rounded bg-violet-200 px-2 py-0.5 text-violet-900">{q.discipline}</span>}
              <span className="rounded bg-ex-panel px-2 py-0.5 text-ex-muted">
                {q.system} · {FACT_KIND_META[q.granularity]?.short ?? ""}
              </span>
            </>
          ) : (
            <>
              <span className={`rounded px-2 py-0.5 ${q.granularity === "niche_pearl" ? "bg-amber-200 text-amber-900" : "bg-sky-200 text-sky-900"}`}>
                {q.granularity === "niche_pearl" ? "Niche FA Pearl" : "Core Mechanism"}
              </span>
              <span className="rounded bg-ex-panel px-2 py-0.5 text-ex-muted">
                {q.system} · {q.yieldTag}
              </span>
            </>
          )}
        </span>
      </div>
      {!pending && (ex.educationalObjective || ex.choiceBreakdown?.length>0 || q.sourceExplanation) && (
        <div key={q.id} className="rounded-lg border border-ex-border p-3 text-sm space-y-2">
          <strong>{correct?"Can you explain the deciding clue?":selected?"What would change your choice next time?":"Which clue narrows the options?"}</strong>
          <ReasoningCheck q={q} selected={selected} onDiscussInTutor={onOpenTutor} />
          <details>
            <summary className="cursor-pointer font-semibold">Compare with answer key</summary>
            {ex.educationalObjective ? <Markdown text={ex.educationalObjective}/> : !ex.choiceBreakdown?.length && q.sourceExplanation ? <Markdown text={q.sourceExplanation}/> : null}
            {[q.correctChoiceId,...(!correct&&selected?[selected]:[])].map(id=>{
              const reason=ex.choiceBreakdown?.find(b=>b.choiceId===id)?.text;
              return reason?<div key={id} className="my-2 border-l-2 border-ex-border pl-2"><b>{id===q.correctChoiceId?"Why the key fits":"Why your choice falls short"} · {q.choices.find(c=>c.id===id)?.text||id}</b><Markdown text={reason}/></div>:null
            })}
            <p>What single change would make {selected&&!correct?"your choice":"a competing answer"} more likely?</p>
            <button className="my-2 rounded border border-ex-border p-2" onClick={() => { setFcInitialDrafts(undefined); setFcOpen(true); }}>Turn this decision into cards</button>
          </details>
        </div>
      )}
      {!correct && selected && (() => {
        const cmp = buildClinicalReasoningComparison(q, selected);
        if (!cmp) return null;
        return (
          <div className="mt-3 rounded-lg border border-amber-500/35 bg-amber-500/5 p-3.5 text-xs space-y-2">
            <div className="font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300">
              Clinical reasoning comparison
            </div>
            <div className="grid gap-2 md:grid-cols-3">
              <div className="rounded-md border border-ex-border bg-ex-bg p-2.5">
                <div className="font-semibold text-ex-text">Where reasoning diverged</div>
                <p className="mt-1 leading-relaxed text-ex-muted">{cmp.whereDiverged}</p>
              </div>
              <div className="rounded-md border border-ex-border bg-ex-bg p-2.5">
                <div className="font-semibold text-ex-text">Deciding clue overlooked</div>
                <p className="mt-1 leading-relaxed text-ex-muted">“{cmp.overlookedClue}”</p>
              </div>
              <div className="rounded-md border border-ex-border bg-ex-bg p-2.5">
                <div className="font-semibold text-ex-text">What would make {cmp.selectedChoiceId} right</div>
                <p className="mt-1 leading-relaxed text-ex-muted">{cmp.whatWouldMakeSelectedCorrect}</p>
              </div>
            </div>
          </div>
        );
      })()}
      {!correct && selected && onSetMissReason && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-md border border-red-500/25 bg-red-500/5 px-3 py-2 text-xs">
          <span className="font-semibold text-ex-muted">Why did you miss this?</span>
          {(Object.keys(MISS_REASON_META) as MissReason[]).map((r) => {
            const active = missReason === r;
            return (
              <button
                key={r}
                type="button"
                title={MISS_REASON_META[r].tip}
                onClick={() => onSetMissReason(r)}
                className={`rounded-full border px-2.5 py-0.5 font-medium transition ${
                  active
                    ? "border-red-600 bg-red-600 text-white"
                    : "border-ex-border bg-ex-bg text-ex-text hover:border-red-500/50"
                }`}
              >
                {MISS_REASON_META[r].label}
              </button>
            );
          })}
        </div>
      )}
      {q.msra?.ukGuidelineRef && (
        <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
          🇬🇧 UK Guideline Anchor: {q.msra.ukGuidelineRef}
        </div>
      )}

      <div className="mt-5 space-y-6 text-[15px]">
        {q.keyNote && (
          <div className="rounded-md border border-amber-500/60 bg-amber-500/10 px-4 py-2 text-sm">
            <strong>Possible key issue (AI note):</strong> {q.keyNote} The imported answer key was kept as-is.
          </div>
        )}
        {imported && q.sourceExplanation && (
          <div className="rounded-md border border-ex-border px-4 py-3">
            <div className="mb-2 text-xs font-bold uppercase tracking-wide text-ex-muted">Original explanation ({IMPORT_SOURCE_LABELS[q.importInfo?.source ?? "other"]})</div>
            <Markdown text={q.sourceExplanation} />
          </div>
        )}
        {q.images && q.images.some((im) => im.placement === "explanation") && (
          <div>
            <div className="mb-2 text-xs font-bold uppercase tracking-wide text-ex-muted">Explanation figures</div>
            <QuestionFigures
              images={q.images}
              show="explanation"
              editable
              onSwap={onSwapImage}
              onTogglePlacement={onToggleImagePlacement}
              onRemove={onRemoveImage}
              onFeedback={onImageFeedback}
              onCompare={onCompareImage}
            />
          </div>
        )}
        {pending && (
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-dashed border-ex-border px-4 py-3 text-sm" role="status">
            {q.explanationError ? (
              <>
                <span className="flex-1 text-red-600">The explanation couldn&apos;t be written: {q.explanationError}</span>
                {onExplain && (
                  <button className="rounded bg-ex-bar px-3 py-1.5 font-semibold text-ex-bar-text disabled:opacity-50" onClick={onExplain} disabled={explainState?.busy}>
                    {explainState?.busy ? "Writing…" : "Try again"}
                  </button>
                )}
              </>
            ) : (
              <button className="rounded bg-ex-bar px-3 py-2 text-ex-bar-text" onClick={onExplain} disabled={explainState?.busy}>{explainState?.busy ? "Writing…" : "Get full explanation"}</button>
            )}
          </div>
        )}
        {imported && !hasAiExplanation && !pending && onExplain && (
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-dashed border-ex-border px-4 py-3 text-sm">
            <span className="flex-1">
              {q.sourceExplanation ? "Want the full UWorld-style breakdown (every option, comparison table)?" : "This imported question has no explanation yet."}
            </span>
            <button className="rounded bg-ex-bar px-3 py-1.5 font-semibold text-ex-bar-text disabled:opacity-50" onClick={onExplain} disabled={explainState?.busy}>
              {explainState?.busy ? "Writing…" : "Write UWorld-style explanation (AI)"}
            </button>
            {explainState?.error && <span className="w-full text-red-600">{explainState.error}</span>}
          </div>
        )}
        {imported && hasAiExplanation && <div className="text-xs font-bold uppercase tracking-wide text-ex-muted">AI explanation (UWorld-style, written against the imported key)</div>}
        {hasAiExplanation && <Markdown text={ex.walkthrough} />}
        {hasAiExplanation && ex.comparisonTable.trim() && (
          <div className="overflow-x-auto">
            <Markdown text={ex.comparisonTable} />
          </div>
        )}
        <div className="space-y-2">
          {ex.choiceBreakdown.map((b) => (
            <div key={b.choiceId} className={`rounded-md border-l-4 px-3 py-2 ${b.choiceId === q.correctChoiceId ? "border-green-600 bg-green-500/5" : b.choiceId === selected ? "border-red-600 bg-red-500/5" : "border-ex-border"}`}>
              <Markdown text={b.text} />
            </div>
          ))}
        </div>
        {ex.educationalObjective.trim() && (
          <div className="rounded-md border border-sky-400/50 bg-sky-500/10 px-4 py-3">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-sky-700 dark:text-sky-300">Educational objective</span>
              <button
                type="button"
                onClick={() => void saveQuickPearlCard()}
                disabled={quickSaved}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                  quickSaved
                    ? "border-green-600/40 bg-green-500/15 text-green-700 dark:text-green-300"
                    : "border-sky-500/40 bg-ex-bg text-sky-700 hover:bg-sky-500/15 dark:text-sky-300"
                }`}
              >
                {quickSaved ? "✓ Saved to FSRS Pearls" : "+ Save Pearl Card"}
              </button>
            </div>
            <Markdown text={ex.educationalObjective} />
          </div>
        )}
        <div className="rounded-md border border-ex-border">
          <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm">
            <button type="button" className="flex min-w-48 flex-1 items-center justify-between text-left font-semibold" onClick={() => setShowSource((v) => !v)}>
              <span>{imported ? "Source" : step2 ? "Decision rule / source" : "First Aid source anchor"} · {ex.faFactTag || q.sourceFact.title}</span>
              <span className="ml-2">{showSource ? "▴" : "▾"}</span>
            </button>
            <SourceAnchorLink sourceRef={q.sourceFact.ref} titleHint={ex.faFactTag || q.sourceFact.title} compact />
          </div>
          {showSource && (
            <div className="space-y-2 border-t border-ex-border px-4 py-3 text-sm">
              <div className="font-semibold">{q.sourceFact.title}</div>
              {q.sourceFact.fact && <p className="text-ex-muted">{imported ? `Topic: ${q.sourceFact.fact}` : q.sourceFact.fact}</p>}
              {q.sourceFact.ref?.excerpt && (
                <blockquote className="rounded border-l-4 border-app-accent bg-ex-panel px-3 py-2 text-xs italic text-ex-muted">
                  “{q.sourceFact.ref.excerpt}”
                </blockquote>
              )}
              {imported && <p className="text-xs text-ex-muted">Imported content stays on this device (and in your backups).</p>}
            </div>
          )}
        </div>
        {hasAiExplanation && (() => {
          const grounded = analyzeExplanationGrounding(q);
          if (!grounded.claims.length) return null;
          return (
            <details className="rounded-md border border-ex-border bg-ex-panel/50 px-4 py-2.5 text-xs">
              <summary className="cursor-pointer font-semibold text-ex-text">
                Source-grounded claims · {grounded.groundedCount} source-supported · {grounded.unverifiedCount} AI-synthesised
              </summary>
              <ul className="mt-2.5 space-y-2">
                {grounded.claims.map((c) => (
                  <li key={c.id} className="rounded border border-ex-border bg-ex-bg p-2.5 leading-relaxed">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          c.grounded
                            ? "bg-green-500/15 text-green-700 dark:text-green-300"
                            : "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                        }`}
                      >
                        {c.grounded ? "Source-supported" : "AI-synthesised · not directly verified in source"}
                      </span>
                      {c.pdfHref && (
                        <Link href={c.pdfHref} prefetch={false} className="font-semibold text-app-accent hover:underline">
                          Jump to {c.citationLabel || "passage"} →
                        </Link>
                      )}
                    </div>
                    <p className="mt-1.5 text-ex-text">{c.text}</p>
                  </li>
                ))}
              </ul>
            </details>
          );
        })()}
        {q.qualityRecord && <QualityRecordBadge record={q.qualityRecord} />}
        {q.qualityFlags.length > 0 && (
          <details className="text-xs text-ex-muted">
            <summary className="cursor-pointer">Item-writing notes ({q.qualityFlags.length})</summary>
            <ul className="mt-1 list-disc pl-5">
              {q.qualityFlags.map((f, i) => (
                <li key={i}>{f}</li>
              ))}
            </ul>
          </details>
        )}
        {/* Primary 3-Action Bar */}
        <div className="flex flex-wrap items-center gap-2.5 rounded-md border border-ex-border bg-ex-panel px-4 py-3">
          <button
            type="button"
            onClick={onOpenTutor}
            className="rounded-md bg-ex-nav-active px-4 py-2 text-sm font-semibold text-white hover:brightness-110"
          >
            Debrief with Tutor
          </button>
          <button
            type="button"
            onClick={() => {
              setFcInitialDrafts(undefined);
              setFcOpen(true);
            }}
            className="rounded-md border border-ex-border bg-ex-bg px-3.5 py-2 text-sm font-semibold hover:brightness-95"
          >
            Make Pivot Cards
          </button>
          <Link
            href={`/ward/?start=1&q=${encodeURIComponent(q.id)}&topic=${encodeURIComponent(ex.faFactTag || q.sourceFact.title)}&mode=speed_hx`}
            prefetch={false}
            className="rounded-md border border-ex-border bg-ex-bg px-3.5 py-2 text-sm font-semibold hover:brightness-95"
          >
            3-Min Ward Patient
          </Link>
          <button
            type="button"
            onClick={onAddToDeck}
            disabled={inDeck}
            className="ml-auto rounded-md border border-ex-border bg-ex-bg px-3 py-1.5 text-xs font-medium text-ex-muted hover:text-ex-text disabled:opacity-60"
          >
            {inDeck ? "✓ In review deck" : "+ Review deck"}
          </button>
          {fcToast && <span className="basis-full text-xs font-medium text-green-700 dark:text-green-400">✓ {fcToast}</span>}
          {similarState.busy && <span className="basis-full text-xs text-ex-muted">Writing {similarState.count ?? 1} new item(s) from fresh angles…</span>}
          {similarState.error && <span className="basis-full text-xs text-red-600">{similarState.error}</span>}
          {similarState.blockId && !similarState.busy && (
            <span className="basis-full text-xs">
              {similarState.made} new item(s) ready —{" "}
              <Link href={`/exam/?id=${similarState.blockId}`} prefetch={false} className="font-semibold text-ex-nav-active underline">
                open block
              </Link>{" "}
              (saved in Library)
            </span>
          )}
        </div>

        <StudyBridge blockId={blockId} key={q.id} q={q} />

        {/* Secondary tools tucked cleanly out of the main review flow */}
        <details className="rounded-md border border-ex-border bg-ex-bg/50 px-4 py-2.5 text-xs">
          <summary className="cursor-pointer font-semibold text-ex-muted hover:text-ex-text">
            More practice &amp; question tools (Similar Qs{step2 ? ", Flip Pivot" : ""}, Ward roles, Images, Edit, Tags)
          </summary>
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onSimilar(1)}
                disabled={similarState.busy}
                className="rounded border border-ex-border bg-ex-panel px-3 py-1.5 font-semibold text-ex-text hover:border-ex-nav-active disabled:opacity-60"
              >
                Test me again (different angle)
              </button>
              <span className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSimilar(count)}
                  disabled={similarState.busy}
                  className="rounded border border-ex-border bg-ex-panel px-2.5 py-1.5 font-medium hover:border-ex-nav-active disabled:opacity-60"
                >
                  Generate similar
                </button>
                <select value={count} onChange={(e) => setCount(Number(e.target.value))} className="rounded border border-ex-border bg-ex-panel px-1.5 py-1 text-xs text-ex-text" aria-label="How many similar questions">
                  {[2, 3, 5, 8, 10].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </span>
              {onOpenVisuals && (
                <button type="button" onClick={onOpenVisuals} className="rounded border border-ex-border bg-ex-panel px-2.5 py-1.5 font-medium hover:border-ex-nav-active">
                  Find / Swap images
                </button>
              )}
            </div>

            {step2 && q.format !== "abstract" && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-sky-400/50 bg-sky-500/10 px-3 py-2">
                <span className="font-semibold">Flip the clinical pivot:</span>
                <select
                  value={pivot}
                  onChange={(e) => setPivot(e.target.value)}
                  className="max-w-full rounded border border-ex-border bg-ex-bg px-1.5 py-1 text-xs text-ex-text"
                  aria-label="Clinical pivot"
                >
                  {CLINICAL_PIVOTS.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                  <option value="custom">Something else…</option>
                </select>
                {pivot === "custom" && (
                  <input
                    value={customPivot}
                    onChange={(e) => setCustomPivot(e.target.value)}
                    onKeyDown={(e) => e.stopPropagation()}
                    placeholder="e.g. The patient is on warfarin"
                    className="min-w-48 flex-1 rounded border border-ex-border bg-ex-bg px-2 py-1 text-xs text-ex-text"
                  />
                )}
                <button
                  type="button"
                  onClick={() => onSimilar(1, pivot === "custom" ? customPivot.trim() : pivot)}
                  disabled={similarState.busy || (pivot === "custom" && !customPivot.trim())}
                  className="rounded bg-sky-700 px-2.5 py-1 font-semibold text-white hover:brightness-110 disabled:opacity-60"
                >
                  Write sister vignette
                </button>
              </div>
            )}

            {onOpenWard && onOpenPersona && (
              <WardLaunchBar questionId={q.id} topic={ex.faFactTag || q.sourceFact.title} onOpenWard={onOpenWard} onOpenPersona={onOpenPersona} />
            )}

            {(onRegenerate || onQuickEdit || onRemoveQuestion || canUndoEdit) && (
              <div className="space-y-2 rounded-md border border-ex-border bg-ex-panel/50 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-ex-muted">Question quality:</span>
                  {onRegenerate && (
                    <button
                      type="button"
                      disabled={regenState?.busy}
                      onClick={() => setRegenOpen((v) => !v)}
                      className="rounded border border-ex-border bg-ex-bg px-2.5 py-1 font-semibold text-ex-text hover:border-ex-nav-active disabled:opacity-50"
                    >
                      {regenState?.busy ? "Regenerating question…" : "↻ Regenerate this question"}
                    </button>
                  )}
                  {onQuickEdit && (
                    <button
                      type="button"
                      onClick={() => setEditOpen(true)}
                      className="rounded border border-ex-border bg-ex-bg px-2.5 py-1 font-medium text-ex-text hover:border-ex-nav-active"
                    >
                      Quick edit
                    </button>
                  )}
                  {canUndoEdit && onUndoEdit && (
                    <button
                      type="button"
                      onClick={onUndoEdit}
                      className="rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 font-semibold text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                    >
                      Undo last change
                    </button>
                  )}
                  {onRemoveQuestion && (
                    confirmRemove ? (
                      <span className="ml-auto flex items-center gap-1.5">
                        <span className="text-red-600">Remove from this block?</span>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmRemove(false);
                            onRemoveQuestion();
                          }}
                          className="rounded bg-red-600 px-2 py-0.5 font-semibold text-white hover:bg-red-700"
                        >
                          Confirm remove
                        </button>
                        <button type="button" onClick={() => setConfirmRemove(false)} className="px-1.5 py-0.5 text-ex-muted hover:text-ex-text">
                          Cancel
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRemove(true)}
                        className="ml-auto rounded px-2 py-1 text-ex-muted hover:bg-red-500/10 hover:text-red-600"
                      >
                        Remove from block
                      </button>
                    )
                  )}
                </div>

                {regenState?.error && <p className="text-xs text-red-600">{regenState.error}</p>}

                {regenOpen && onRegenerate && (
                  <div className="space-y-2 border-t border-ex-border pt-2.5">
                    <div className="text-ex-muted">
                      Rewrites this question in-place on the same underlying fact and resets your attempt so it doesn&apos;t go to waste.
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {REGEN_ISSUE_CHIPS.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => setRegenIssue(chip)}
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                            regenIssue === chip
                              ? "border-ex-nav-active bg-ex-nav-active/15 text-ex-nav-active"
                              : "border-ex-border bg-ex-bg text-ex-muted hover:text-ex-text"
                          }`}
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={regenIssue}
                        onChange={(e) => setRegenIssue(e.target.value)}
                        onKeyDown={(e) => e.stopPropagation()}
                        placeholder="Optional note: what didn't make sense? (e.g. 'vitals contradict diagnosis')"
                        className="min-w-48 flex-1 rounded border border-ex-border bg-ex-bg px-2.5 py-1.5 text-xs text-ex-text"
                      />
                      <button
                        type="button"
                        disabled={regenState?.busy}
                        onClick={() => {
                          setRegenOpen(false);
                          onRegenerate(regenIssue.trim() || undefined);
                        }}
                        className="rounded bg-ex-nav-active px-3 py-1.5 font-semibold text-white hover:brightness-110 disabled:opacity-50"
                      >
                        {regenState?.busy ? "Rewriting…" : "Rewrite in-place"}
                      </button>
                      <button type="button" onClick={() => setRegenOpen(false)} className="px-2 py-1 text-ex-muted hover:text-ex-text">
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {onUpdateTags && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-ex-border bg-ex-panel/50 px-3 py-2">
                <span className="font-semibold text-ex-muted">Tags:</span>
                {qTags.map((t) => (
                  <span key={t} className="inline-flex items-center gap-1 rounded-full border border-ex-border bg-ex-bg px-2 py-0.5 text-ex-text">
                    #{t}
                    <button
                      type="button"
                      onClick={() => onUpdateTags(qTags.filter((x) => x !== t))}
                      className="text-ex-muted hover:text-red-500"
                      aria-label={`Remove tag ${t}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
                <form
                  className="inline-flex items-center gap-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const added = normalizeQuestionTags(tagDraft);
                    if (!added.length) return;
                    onUpdateTags([...qTags, ...added]);
                    setTagDraft("");
                  }}
                >
                  <input
                    value={tagDraft}
                    onChange={(e) => setTagDraft(e.target.value)}
                    onKeyDown={(e) => e.stopPropagation()}
                    placeholder="+ Add tag (e.g. high-yield)…"
                    className="w-44 rounded border border-ex-border bg-ex-bg px-2 py-0.5 text-xs text-ex-text focus:outline-none"
                    aria-label="Add custom tag"
                  />
                  <button
                    type="submit"
                    disabled={!tagDraft.trim()}
                    className="rounded border border-ex-border bg-ex-bg px-2 py-0.5 font-medium hover:brightness-95 disabled:opacity-50"
                  >
                    Add
                  </button>
                </form>
              </div>
            )}
          </div>
        </details>

        {editOpen && onQuickEdit && (
          <QuickEditQuestionModal
            q={q}
            open={editOpen}
            onClose={() => setEditOpen(false)}
            onSave={onQuickEdit}
          />
        )}
        {(q.images ?? []).some((im) => im.attribution || im.sourceRef) && (
          <div className="rounded-md border border-ex-border bg-ex-panel/60 px-3 py-2 text-xs text-ex-muted">
            <span className="font-semibold">Exhibit source: </span>
            {(q.images ?? [])
              .filter((im) => im.attribution || im.sourceRef)
              .map((im) => [im.attribution, im.sourceRef].filter(Boolean).join(" · "))
              .join(" | ")}
          </div>
        )}
        <QuestionNotes q={q} />
      </div>
      <FlashcardMaker
        open={fcOpen}
        q={q}
        missedChoiceId={selected && selected !== q.correctChoiceId ? selected : undefined}
        initialCards={fcInitialDrafts}
        onClose={() => {
          setFcOpen(false);
          setFcInitialDrafts(undefined);
        }}
        onDone={(n) => {
          setFcToast(`Added ${n} key-fact card${n === 1 ? "" : "s"} to Review`);
          setTimeout(() => setFcToast(null), 3500);
        }}
      />
    </section>
  );
}
