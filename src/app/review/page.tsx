"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DECK_CHANGED_EVENT, openSettings } from "@/components/AppShell";
import { FlashcardMaker } from "@/components/notes/FlashcardMaker";
import { EhrChartView } from "@/components/simulator/EhrChartView";
import { HL } from "@/components/simulator/Highlight";
import { OptionList } from "@/components/simulator/OptionList";
import { QuestionFigures } from "@/components/simulator/QuestionFigures";
import { Markdown } from "@/components/ui/Markdown";
import { ClinicalLinksButton } from "@/components/ward/ClinicalLinksButton";
import { SourceAnchorLink } from "@/components/ui/SourceAnchorLink";
import { btn, card, inputBase } from "@/components/ui/buttons";
import { hasKey } from "@/lib/ai/client";
import { makeQuestionFlashcards } from "@/lib/ai/service";
import { deleteOne, getAll, putMany, putOne } from "@/lib/db/qbankDb";
import { buildAnkiTsv, downloadText } from "@/lib/export/anki";
import { hasClozeSyntax, maskClozeFront, revealClozeAnswer } from "@/lib/flashcards/medicalPipeline";
import { addFlashcards, allFlashcards, deleteFlashcard, quickDraftQuestionFlashcards } from "@/lib/notes";
import { loadDeck, recordReview, syncMistakeCards, dueCards } from "@/lib/srs/deck";
import { FSRS6, formatInterval, previewIntervals } from "@/lib/srs/fsrs";
import { summarizeSrs } from "@/lib/stats";
import {
  COGNITIVE_LEVEL_META,
  FLASHCARD_DECKS,
  FLASHCARD_TIERS,
  deckOfFlashcard,
  type Flashcard,
  type FlashcardDeck,
  type FlashcardTier,
  type Question,
  type ReviewLog,
  type SrsCard,
  type SrsRating,
} from "@/lib/types";
import { isRichStemBlock, splitStemBlocks } from "@/lib/util/markdown";

const RATINGS: { r: SrsRating; label: string; cls: string }[] = [
  { r: 1, label: "Again", cls: "bg-red-600" },
  { r: 2, label: "Hard", cls: "bg-amber-600" },
  { r: 3, label: "Good", cls: "bg-green-600" },
  { r: 4, label: "Easy", cls: "bg-sky-600" },
];

type DeckMode = "all" | "flashcards" | "questions";
type ExportScope = "both" | "flashcards" | "questions";

function tierMetaFor(tier?: FlashcardTier) {
  return FLASHCARD_TIERS.find((t) => t.id === (tier ?? "key_fact")) ?? FLASHCARD_TIERS[1];
}

function deckMetaFor(fc: Flashcard) {
  const id = deckOfFlashcard(fc);
  return FLASHCARD_DECKS.find((d) => d.id === id) ?? FLASHCARD_DECKS[0];
}

export default function ReviewPage() {
  const [cards, setCards] = useState<SrsCard[]>([]);
  const [logs, setLogs] = useState<ReviewLog[]>([]);
  const [qs, setQs] = useState<Map<string, Question>>(new Map());
  const [fcs, setFcs] = useState<Map<string, Flashcard>>(new Map());
  const [loaded, setLoaded] = useState(false);

  const [deckMode, setDeckMode] = useState<DeckMode>("all");
  const [deckFilter, setDeckFilter] = useState<FlashcardDeck | "all">("all");
  const [tierFilter, setTierFilter] = useState<FlashcardTier | "all">("all");
  const [studyMode, setStudyMode] = useState<"due" | "cram">("due");
  const [cramQueue, setCramQueue] = useState<SrsCard[]>([]);

  const [studying, setStudying] = useState(false);
  const [current, setCurrent] = useState<SrsCard | null>(null);
  const [picked, setPicked] = useState<string | undefined>();
  const [shown, setShown] = useState(false);
  const [doneCount, setDoneCount] = useState(0);

  const [onlyNewExport, setOnlyNewExport] = useState(true);
  const [exportScope, setExportScope] = useState<ExportScope>("both");

  const [makerTarget, setMakerTarget] = useState<{ q: Question; missedChoiceId?: string } | null>(null);
  const [batchState, setBatchState] = useState<{ done: number; total: number } | null>(null);
  const [batchMsg, setBatchMsg] = useState<string | null>(null);
  const [batchErr, setBatchErr] = useState<string | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);
  const ratingBusyRef = useRef(false);

  useEffect(() => () => batchAbortRef.current?.abort(), []);

  const load = useCallback(async () => {
    await syncMistakeCards();
    const [{ cards: cs, questions, flashcards }, ls] = await Promise.all([loadDeck(), getAll("reviewLogs")]);
    setCards(cs);
    setQs(questions);
    setFcs(flashcards);
    setLogs(ls);
    setLoaded(true);
    return cs;
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const fcCountByQ = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of fcs.values()) {
      if (f.questionId) map.set(f.questionId, (map.get(f.questionId) ?? 0) + 1);
    }
    return map;
  }, [fcs]);

  const matchesFilter = useCallback(
    (c: SrsCard, mode: DeckMode = deckMode, tier: FlashcardTier | "all" = tierFilter, deck: FlashcardDeck | "all" = deckFilter) => {
      if (mode === "questions") return !c.flashcardId;
      if (mode === "flashcards" && !c.flashcardId) return false;
      if (c.flashcardId) {
        const fc = fcs.get(c.flashcardId);
        if (!fc) return false;
        if (deck !== "all" && deckOfFlashcard(fc) !== deck) return false;
        if (tier !== "all" && (fc.tier ?? "key_fact") !== tier) return false;
        return true;
      }
      // Question cards: hide when the user narrowed to a specific flashcard deck
      if (deck !== "all") return false;
      return true;
    },
    [deckMode, tierFilter, deckFilter, fcs],
  );

  const filteredAllCards = useMemo(() => cards.filter((c) => matchesFilter(c)), [cards, matchesFilter]);
  const activeFilteredCards = useMemo(() => filteredAllCards.filter((c) => !c.suspended), [filteredAllCards]);
  const filteredDue = useMemo(() => dueCards(activeFilteredCards), [activeFilteredCards]);
  const due = useMemo(() => dueCards(cards), [cards]);
  const summary = useMemo(() => summarizeSrs(cards, logs), [cards, logs]);

  const counts = useMemo(() => {
    const flashcardCards = cards.filter((c) => !!c.flashcardId);
    const questionCards = cards.filter((c) => !c.flashcardId);
    const byTier: Record<FlashcardTier, number> = {
      big_picture: 0,
      key_fact: 0,
      discriminator: 0,
      causal_chain: 0,
      detail: 0,
    };
    const byDeck: Record<FlashcardDeck, number> = {
      qbank: 0,
      clinical_pearls: 0,
      my_insights: 0,
      ward_dominoes: 0,
    };
    for (const c of flashcardCards) {
      const fc = c.flashcardId ? fcs.get(c.flashcardId) : undefined;
      if (!fc) continue;
      const t = fc.tier || "key_fact";
      byTier[t] = (byTier[t] ?? 0) + 1;
      const d = deckOfFlashcard(fc);
      byDeck[d] = (byDeck[d] ?? 0) + 1;
    }
    return {
      all: cards.length,
      flashcards: flashcardCards.length,
      questions: questionCards.length,
      byTier,
      byDeck,
    };
  }, [cards, fcs]);

  const missesWithoutCards = useMemo(
    () => cards.filter((c) => !c.flashcardId && !c.suspended && qs.has(c.questionId) && !(fcCountByQ.get(c.questionId) ?? 0)),
    [cards, qs, fcCountByQ],
  );

  const exportCandidates = useMemo(
    () =>
      cards.filter((c) => {
        if (c.suspended) return false;
        if (onlyNewExport && c.exportedAt) return false;
        const scopeMode: DeckMode = exportScope === "flashcards" ? "flashcards" : exportScope === "questions" ? "questions" : "all";
        return matchesFilter(c, scopeMode, tierFilter, exportScope === "questions" ? "all" : deckFilter);
      }),
    [cards, onlyNewExport, exportScope, matchesFilter, tierFilter, deckFilter],
  );

  const nextDue = useCallback(
    (pool: SrsCard[]) => {
      const filteredPool = pool.filter((c) => !c.suspended && matchesFilter(c));
      const d = dueCards(filteredPool);
      setCurrent(d[0] ?? null);
      setPicked(undefined);
      setShown(false);
    },
    [matchesFilter],
  );

  const startStudy = (mode: "due" | "cram") => {
    setStudyMode(mode);
    setStudying(true);
    setDoneCount(0);
    setPicked(undefined);
    setShown(false);
    if (mode === "cram") {
      const now = Date.now();
      const ordered = [...activeFilteredCards].sort(
        (a, b) =>
          Number(b.due <= now) - Number(a.due <= now) ||
          Number(Boolean(b.flashcardId)) - Number(Boolean(a.flashcardId)) ||
          a.due - b.due,
      );
      setCramQueue(ordered);
      setCurrent(ordered[0] ?? null);
    } else {
      setCramQueue([]);
      setCurrent(filteredDue[0] ?? null);
    }
  };

  const cramStep = useCallback(
    (repeatLater: boolean) => {
      if (!current) return;
      const rest = cramQueue.slice(1);
      const nextQueue = repeatLater
        ? (() => {
            const insertAt = Math.min(3, rest.length);
            return [...rest.slice(0, insertAt), current, ...rest.slice(insertAt)];
          })()
        : rest;
      setCramQueue(nextQueue);
      setCurrent(nextQueue[0] ?? null);
      setPicked(undefined);
      setShown(false);
      if (!repeatLater) setDoneCount((n) => n + 1);
    },
    [cramQueue, current],
  );

  const rate = async (r: SrsRating) => {
    if (!current || ratingBusyRef.current) return;
    ratingBusyRef.current = true;
    try {
      const updated = await recordReview(current, r);
      const pool = cards.map((c) => (c.id === updated.id ? updated : c));
      setCards(pool);
      setLogs((l) => [
        ...l,
        {
          id: "tmp",
          cardId: updated.id,
          questionId: updated.questionId,
          rating: r,
          reviewedAt: Date.now(),
          elapsedDays: 0,
          scheduledDays: 0,
          stateBefore: current.state,
        },
      ]);
      setDoneCount((n) => n + 1);
      window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
      if (studyMode === "cram") {
        const rest = cramQueue.slice(1);
        setCramQueue(rest);
        setCurrent(rest[0] ?? null);
        setPicked(undefined);
        setShown(false);
      } else {
        nextDue(pool);
      }
    } finally {
      ratingBusyRef.current = false;
    }
  };

  useEffect(() => {
    if (!studying || !current || makerTarget) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (!shown && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        setShown(true);
      } else if (shown && ["1", "2", "3", "4"].includes(e.key)) {
        void rate(Number(e.key) as SrsRating);
      } else if (shown && studyMode === "cram" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === "k" || e.key === "K") {
          e.preventDefault();
          cramStep(false);
        } else if (e.key === "r" || e.key === "R") {
          e.preventDefault();
          cramStep(true);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const batchExtractQuick = async () => {
    if (!missesWithoutCards.length || batchState) return;
    setBatchErr(null);
    setBatchMsg(null);
    let added = 0;
    let processed = 0;
    for (const c of missesWithoutCards) {
      const q = qs.get(c.questionId);
      if (!q) continue;
      const drafted = quickDraftQuestionFlashcards(q, c.missedWith);
      if (!drafted.length) continue;
      await addFlashcards(drafted, {
        questionId: q.id,
        topic: q.sourceFact.title,
        system: q.system,
        sourceRef: q.sourceFact.ref,
      });
      added += drafted.length;
      processed += 1;
    }
    await load();
    setBatchMsg(
      `Created ${added} key-fact flashcard${added === 1 ? "" : "s"} from ${processed} missed question${processed === 1 ? "" : "s"} ($0 offline).`,
    );
  };

  const batchExtractAi = async () => {
    if (!hasKey()) {
      openSettings();
      return;
    }
    const targets = missesWithoutCards.slice(0, 10);
    if (!targets.length || batchState) return;
    setBatchErr(null);
    setBatchMsg(null);
    const ac = new AbortController();
    batchAbortRef.current = ac;
    setBatchState({ done: 0, total: targets.length });
    let added = 0;
    let processed = 0;
    try {
      let runningExisting = await allFlashcards().catch(() => []);
      for (let i = 0; i < targets.length; i++) {
        if (ac.signal.aborted) break;
        const c = targets[i];
        const q = qs.get(c.questionId);
        if (q) {
          const drafted = await makeQuestionFlashcards(q, {
            missedChoiceId: c.missedWith,
            existingCards: runningExisting,
            signal: ac.signal,
          });
          if (drafted.length) {
            const saved = await addFlashcards(drafted, {
              questionId: q.id,
              topic: q.sourceFact.title,
              system: q.system,
              sourceRef: q.sourceFact.ref,
              sourceType: "question",
              parentSourceId: q.id,
            });
            runningExisting = [...saved, ...runningExisting];
            added += drafted.length;
          }
          processed += 1;
        }
        setBatchState({ done: i + 1, total: targets.length });
      }
      await load();
      if (ac.signal.aborted) {
        setBatchMsg(`Stopped after ${processed}/${targets.length} — saved ${added} card${added === 1 ? "" : "s"}.`);
      } else {
        setBatchMsg(
          `Generated ${added} AI key-fact flashcard${added === 1 ? "" : "s"} across ${processed} missed question${processed === 1 ? "" : "s"}.`,
        );
      }
    } catch (e) {
      await load();
      if (e instanceof DOMException && e.name === "AbortError") {
        if (added > 0 || processed > 0) {
          setBatchMsg(`Stopped after ${processed}/${targets.length} — saved ${added} card${added === 1 ? "" : "s"}.`);
        }
      } else {
        setBatchErr(e instanceof Error ? e.message : "AI flashcard batch failed");
      }
    } finally {
      setBatchState(null);
      batchAbortRef.current = null;
    }
  };

  const exportAnki = async () => {
    const pool = exportCandidates;
    const items = pool.flatMap((c) => {
      const q = !c.flashcardId ? qs.get(c.questionId) : undefined;
      return q ? [{ card: c, question: q, missedWith: c.missedWith }] : [];
    });
    const flash = pool.flatMap((c) => (c.flashcardId && fcs.get(c.flashcardId) ? [fcs.get(c.flashcardId)!] : []));
    if (!items.length && !flash.length) return;
    const deckName = exportScope === "flashcards" ? "Step 1 QBank::Key Facts" : "Step 1 QBank::Mistakes";
    const prefix = exportScope === "flashcards" ? "step1-key-facts" : "step1-mistakes";
    downloadText(
      `${prefix}-${new Date().toISOString().slice(0, 10)}.txt`,
      buildAnkiTsv(items, { deck: deckName, includeDiscriminatorCards: true }, flash),
    );
    const now = Date.now();
    const marked = pool.map((c) => ({ ...c, exportedAt: now }));
    await putMany("cards", marked);
    setCards((cs) => cs.map((c) => marked.find((m) => m.id === c.id) ?? c));
  };

  const toggleSuspend = async (c: SrsCard) => {
    const u = { ...c, suspended: !c.suspended };
    await putOne("cards", u);
    setCards((cs) => cs.map((x) => (x.id === c.id ? u : x)));
    window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
  };
  const remove = async (c: SrsCard) => {
    const fc = c.flashcardId ? fcs.get(c.flashcardId) : undefined;
    if (fc) {
      await deleteFlashcard(fc);
      setFcs((prev) => {
        const next = new Map(prev);
        next.delete(fc.id);
        return next;
      });
      setCards((cs) => cs.filter((x) => x.id !== c.id));
    } else {
      await deleteOne("cards", c.id);
      setCards((cs) => cs.filter((x) => x.id !== c.id));
      window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
    }
  };

  const makerModal = (
    <FlashcardMaker
      open={!!makerTarget}
      q={makerTarget?.q}
      missedChoiceId={makerTarget?.missedChoiceId}
      onClose={() => setMakerTarget(null)}
      onDone={(n) => {
        void load();
        setBatchMsg(`Added ${n} key-fact flashcard${n === 1 ? "" : "s"} to your review deck.`);
      }}
    />
  );

  // ---------- Study view ----------
  if (studying) {
    const fc = current?.flashcardId ? fcs.get(current.flashcardId) : undefined;
    const q = current && !current.flashcardId ? qs.get(current.questionId) : undefined;
    const origQ = fc?.questionId ? qs.get(fc.questionId) : undefined;
    const previews = current ? previewIntervals(current, Date.now()) : null;
    const fcTier = fc ? tierMetaFor(fc.tier) : undefined;

    return (
      <>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <button className={btn.secondary} onClick={() => setStudying(false)}>
              ← Deck
            </button>
            <span className="text-sm text-app-muted">
              {studyMode === "cram"
                ? `${doneCount} consolidated · ${cramQueue.length} remaining`
                : `${doneCount} reviewed · ${filteredDue.length} due in filter (${due.length} total)`}
            </span>
          </div>

          {current && fc ? (() => {
            const isCloze = fc.cardType === "cloze" || hasClozeSyntax(fc.front);
            const clozeRevealed = isCloze ? revealClozeAnswer(fc.front) : null;
            const cogMeta = fc.cognitiveLevel ? COGNITIVE_LEVEL_META[fc.cognitiveLevel] : undefined;
            const pearl = fc.mechanismPearl || fc.context;
            return (
            <div className={`${card} overflow-hidden`}>
              <div className="flex flex-wrap items-center gap-2 border-b border-app-border bg-app-bg px-5 py-2 text-xs text-app-muted">
                <span className="rounded bg-app-surface px-1.5 py-0.5 font-semibold uppercase">{current.state}</span>
                <span className="rounded bg-app-surface px-1.5 py-0.5 font-semibold text-app-text">
                  {isCloze ? "Cloze" : "Q&A"}
                </span>
                {(() => {
                  const dm = deckMetaFor(fc);
                  return (
                    <span className="rounded bg-app-surface px-1.5 py-0.5 font-semibold text-app-text">
                      {dm.short}
                    </span>
                  );
                })()}
                {cogMeta ? (
                  <span className="rounded bg-app-accent-soft px-1.5 py-0.5 font-semibold text-app-accent">{cogMeta.label}</span>
                ) : (
                  fcTier && <span className="rounded bg-app-accent-soft px-1.5 py-0.5 font-semibold text-app-accent">{fcTier.label}</span>
                )}
                {fc.system && <span>{fc.system}</span>}
                {fc.topic && <span>· {fc.topic}</span>}
                {fc.topic && <ClinicalLinksButton topic={fc.topic} context={`${fc.front}\n${fc.back}`} system={fc.system} questionId={fc.questionId} className="rounded px-1.5 py-0.5 text-xs font-medium text-app-accent hover:bg-app-surface" />}
                {studyMode === "cram" && <span className="ml-auto font-medium text-app-accent">Self-paced consolidation</span>}
              </div>
              <div className="px-6 py-8">
                <Markdown
                  text={isCloze ? (shown ? clozeRevealed!.revealedMarkdown : maskClozeFront(fc.front)) : fc.front}
                  className="text-lg font-medium"
                />
                {!shown ? (
                  <button className={`${btn.primary} mt-6`} onClick={() => setShown(true)}>
                    Show answer <span className="opacity-70">(Space)</span>
                  </button>
                ) : (
                  <>
                    {(!isCloze || fc.back.trim() || (clozeRevealed && clozeRevealed.answers.length > 0)) && (
                      <div className="mt-5 border-t border-app-border pt-5">
                        <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-app-muted">Answer</div>
                        {isCloze && !fc.back.trim() ? (
                          <div className="text-base font-semibold text-app-accent">
                            {clozeRevealed?.answers.join(" · ")}
                          </div>
                        ) : (
                          <Markdown text={fc.back} className="text-base font-semibold" />
                        )}
                      </div>
                    )}
                    {pearl && (
                      <div className="mt-4 rounded-lg border border-app-border bg-app-bg px-3.5 py-2.5 text-xs text-app-text">
                        <span className="font-semibold text-app-accent">Mechanism Pearl: </span>
                        {pearl}
                      </div>
                    )}
                    {fc.distractorContrast && (
                      <div className="mt-2.5 rounded-lg border border-app-amber/40 bg-app-amber-soft/50 px-3.5 py-2.5 text-xs text-app-text">
                        <span className="font-semibold text-app-amber">Look-Alike Contrast: </span>
                        {fc.distractorContrast}
                      </div>
                    )}
                    {fc.tags && fc.tags.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1">
                        {fc.tags.map((t) => (
                          <span key={t} className="rounded-full border border-app-border bg-app-bg px-2 py-0.5 text-[11px] text-app-muted">
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                    {(fc.sourceRef || origQ?.sourceFact.ref || origQ || fc.sourceType) && (
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        {fc.sourceType && (
                          <span className="rounded border border-app-border bg-app-bg px-2 py-0.5 text-[11px] font-medium uppercase text-app-muted">
                            Source: {fc.sourceType}
                          </span>
                        )}
                        <SourceAnchorLink
                          sourceRef={fc.sourceRef ?? origQ?.sourceFact.ref}
                          titleHint={fc.topic ?? origQ?.sourceFact.title}
                          compact
                        />
                        {origQ && (
                          <Link
                            href={`/exam/?id=${encodeURIComponent(origQ.blockId)}&q=${encodeURIComponent(origQ.id)}`}
                            prefetch={false}
                            className="inline-flex items-center gap-1 rounded-md border border-app-border bg-app-surface px-2 py-0.5 text-xs font-medium text-app-accent hover:border-app-accent/40"
                          >
                            Open original question →
                          </Link>
                        )}
                      </div>
                    )}
                    {studyMode === "cram" && (
                      <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-app-border pt-4">
                        <button className={btn.primary} onClick={() => cramStep(false)}>
                          Got it → Next <span className="opacity-70">(K)</span>
                        </button>
                        <button className={btn.secondary} onClick={() => cramStep(true)}>
                          Still shaky (repeat shortly) <span className="opacity-70">(R)</span>
                        </button>
                      </div>
                    )}
                    <div className="mt-4 border-t border-app-border pt-4">
                      {studyMode === "cram" && <div className="mb-2 text-xs text-app-muted">Or log an FSRS review (updates due date):</div>}
                      <div className="flex flex-wrap gap-2">
                        {RATINGS.map(({ r, label, cls }) => (
                          <button key={r} onClick={() => void rate(r)} className={`flex min-w-24 flex-col items-center rounded-lg px-4 py-2 text-white hover:brightness-110 ${cls}`}>
                            <span className="text-sm font-semibold">
                              {label} <span className="opacity-70">({r})</span>
                            </span>
                            <span className="text-xs opacity-90">{previews ? formatInterval(previews[r]) : ""}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
            );
          })() : !current || !q ? (
            <div className={`${card} p-10 text-center`}>
              <p className="text-lg font-semibold">
                {studyMode === "cram" ? "Consolidation session complete" : "All caught up"}
              </p>
              <p className="mt-1 text-sm text-app-muted">
                {studyMode === "cram"
                  ? "You worked through every card in this filter. Switch decks/tiers, restart consolidation, or return to the deck."
                  : "Nothing else is due in the current filter. FSRS will bring cards back right before you are likely to forget them."}
              </p>
            </div>
          ) : (
            <div data-exam-theme="uworld-light" className={`${card} exam-stem overflow-hidden bg-ex-bg text-ex-text`}>
              <div className="flex flex-wrap items-center gap-2 border-b border-ex-border bg-ex-panel px-5 py-2 text-xs text-ex-muted">
                <span className="rounded bg-ex-bg px-1.5 py-0.5 font-semibold uppercase">{current.state}</span>
                <span>
                  {q.system} · {q.yieldTag}
                </span>
                {current.lapses > 0 && <span>· {current.lapses} lapse(s)</span>}
                {current.missedWith && current.missedWith !== q.correctChoiceId && (
                  <span>· you originally chose {current.missedWith}</span>
                )}
              </div>
              <div className="px-6 py-5">
                {q.stimulus && (
                  <details className="mb-4 rounded-md border border-ex-border bg-ex-panel px-4 py-2" open>
                    <summary className="cursor-pointer text-sm font-semibold">{q.stimulus.title}</summary>
                    <Markdown text={q.stimulus.markdown} className="mt-2 text-[14px]" />
                  </details>
                )}
                {q.stem &&
                  splitStemBlocks(q.stem).map((p, i) =>
                    isRichStemBlock(p) ? (
                      <div key={i} className="mb-4">
                        <Markdown text={p} />
                      </div>
                    ) : (
                      <p key={i} className="mb-4">
                        <HL unit={`r${i}`} text={p} />
                      </p>
                    ),
                  )}
                {q.images && q.images.length > 0 && <QuestionFigures images={q.images} />}
                {q.ehrTabs && (
                  <div className="mb-4">
                    <EhrChartView tabs={q.ehrTabs} qid={q.id} />
                  </div>
                )}
                <p className="mb-4 font-semibold">{q.leadIn}</p>
                <OptionList q={q} selected={picked} struck={[]} locked={shown} reveal={shown} onSelect={setPicked} onToggleStrike={() => undefined} />

                {!shown ? (
                  <div className="mt-6">
                    <button className={btn.primary} onClick={() => setShown(true)}>
                      Show answer <span className="opacity-70">(Space)</span>
                    </button>
                  </div>
                ) : (
                  <div className="mt-6 space-y-4 text-[15px]">
                    {q.images && q.images.some((im) => im.placement === "explanation") && <QuestionFigures images={q.images} show="explanation" />}
                    <div className="rounded-md border border-sky-400/50 bg-sky-500/10 px-4 py-3">
                      <div className="mb-1 text-xs font-bold uppercase tracking-wide text-sky-700">Educational objective</div>
                      <Markdown text={q.explanation.educationalObjective} />
                    </div>
                    {current.missedWith && current.missedWith !== q.correctChoiceId && (
                      <div className="rounded-md border-l-4 border-red-600 bg-red-500/5 px-3 py-2">
                        <Markdown text={q.explanation.choiceBreakdown.find((b) => b.choiceId === current.missedWith)?.text ?? ""} />
                      </div>
                    )}
                    <details>
                      <summary className="cursor-pointer text-sm font-semibold">Full explanation</summary>
                      <div className="mt-3 space-y-4">
                        <Markdown text={q.explanation.walkthrough} />
                        <div className="overflow-x-auto">
                          <Markdown text={q.explanation.comparisonTable} />
                        </div>
                      </div>
                    </details>
                    <div className="flex flex-wrap items-center gap-2 border-t border-ex-border pt-3">
                      <SourceAnchorLink sourceRef={q.sourceFact.ref} titleHint={q.sourceFact.title} compact />
                      <button
                        type="button"
                        className={btn.secondary}
                        onClick={() => setMakerTarget({ q, missedChoiceId: current.missedWith })}
                      >
                        Make key-fact flashcards
                      </button>
                    </div>
                    {studyMode === "cram" && (
                      <div className="flex flex-wrap items-center gap-2 border-t border-ex-border pt-3">
                        <button className={btn.primary} onClick={() => cramStep(false)}>
                          Got it → Next <span className="opacity-70">(K)</span>
                        </button>
                        <button className={btn.secondary} onClick={() => cramStep(true)}>
                          Still shaky (repeat shortly) <span className="opacity-70">(R)</span>
                        </button>
                      </div>
                    )}
                    <div className="border-t border-ex-border pt-4">
                      {studyMode === "cram" && <div className="mb-2 text-xs text-ex-muted">Or log an FSRS review (updates due date):</div>}
                      <div className="flex flex-wrap gap-2">
                        {RATINGS.map(({ r, label, cls }) => (
                          <button key={r} onClick={() => void rate(r)} className={`flex min-w-24 flex-col items-center rounded-lg px-4 py-2 text-white hover:brightness-110 ${cls}`}>
                            <span className="text-sm font-semibold">
                              {label} <span className="opacity-70">({r})</span>
                            </span>
                            <span className="text-xs opacity-90">{previews ? formatInterval(previews[r]) : ""}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        {makerModal}
      </>
    );
  }

  // ---------- Deck overview ----------
  const sorted = [...filteredAllCards].sort((a, b) => a.due - b.due);

  return (
    <>
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Mistakes &amp; Key-Fact Review</h1>
            <p className="mt-1 text-sm text-app-muted">
              Missed questions and tiered key-fact flashcards extracted from them — scheduled with {FSRS6.name} at 90% desired retention, or drilled self-paced.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className={btn.primary} onClick={() => startStudy("due")} disabled={!filteredDue.length}>
              {filteredDue.length ? `Review ${filteredDue.length} due` : "Nothing due"}
            </button>
            <button className={btn.secondary} onClick={() => startStudy("cram")} disabled={!activeFilteredCards.length}>
              Consolidate all ({activeFilteredCards.length})
            </button>
          </div>
        </div>

        {/* Deck mode, Flashcard Deck & Tier filter bar */}
        <div className="space-y-2.5">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Deck mode">
              {(
                [
                  ["all", `All (${counts.all})`],
                  ["flashcards", `Flashcards (${counts.flashcards})`],
                  ["questions", `Missed Vignettes (${counts.questions})`],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={deckMode === m}
                  onClick={() => {
                    setDeckMode(m);
                    if (m === "questions") setDeckFilter("all");
                  }}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    deckMode === m
                      ? "border-app-accent bg-app-accent text-white"
                      : "border-app-border bg-app-surface text-app-muted hover:border-app-accent/40 hover:text-app-text"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {deckMode !== "questions" && (
              <div className="flex flex-wrap items-center gap-1.5" aria-label="Flashcard deck filter">
                <button
                  type="button"
                  onClick={() => setDeckFilter("all")}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                    deckFilter === "all"
                      ? "border-app-accent bg-app-accent text-white"
                      : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                  }`}
                >
                  All decks
                </button>
                {FLASHCARD_DECKS.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    title={d.hint}
                    onClick={() => setDeckFilter(d.id)}
                    className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                      deckFilter === d.id
                        ? "border-app-accent bg-app-accent text-white"
                        : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                    }`}
                  >
                    {d.icon} {d.short} ({counts.byDeck[d.id] ?? 0})
                  </button>
                ))}
              </div>
            )}
          </div>

          {deckMode !== "questions" && (
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Flashcard tier filter">
              <span className="mr-1 text-xs font-medium text-app-muted">Tier:</span>
              <button
                type="button"
                onClick={() => setTierFilter("all")}
                className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors ${
                  tierFilter === "all"
                    ? "border-app-accent bg-app-accent-soft text-app-accent"
                    : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                }`}
              >
                All tiers
              </button>
              {FLASHCARD_TIERS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  title={t.hint}
                  onClick={() => setTierFilter(t.id)}
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors ${
                    tierFilter === t.id
                      ? "border-app-accent bg-app-accent-soft text-app-accent"
                      : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                  }`}
                >
                  {t.short} ({counts.byTier[t.id] ?? 0})
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[
            ["Due now", summary.dueNow],
            ["Due today", summary.dueToday],
            ["In deck", summary.total],
            ["Reviewed today", summary.reviewsToday],
            ["Retention (30 d)", summary.trueRetention == null ? "—" : `${summary.trueRetention}%`],
          ].map(([k, v]) => (
            <div key={String(k)} className={`${card} px-4 py-3`}>
              <div className="text-xs text-app-muted">{k}</div>
              <div className="text-2xl font-semibold tabular-nums">{v}</div>
            </div>
          ))}
        </div>

        {(missesWithoutCards.length > 0 || batchMsg || batchErr) && (
          <section className={`${card} border-app-accent/30 bg-app-accent-soft/20 p-5`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">Extract key-fact flashcards from missed questions</h2>
                <p className="mt-1 text-sm text-app-muted">
                  {missesWithoutCards.length > 0
                    ? `${missesWithoutCards.length} missed question${missesWithoutCards.length === 1 ? " does" : "s do"} not have standalone key-fact flashcards yet. Distill them into Big Picture, Key Fact, Vs Mimic, and Fine Detail cards to consolidate on your own schedule.`
                    : "All missed questions currently have key-fact flashcards linked."}
                </p>
              </div>
              {missesWithoutCards.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button className={btn.primary} onClick={() => void batchExtractAi()} disabled={!!batchState}>
                    {batchState
                      ? `Extracting ${batchState.done}/${batchState.total}…`
                      : `Generate tiered flashcards (AI${missesWithoutCards.length > 10 ? " · next 10" : ""})`}
                  </button>
                  <button className={btn.secondary} onClick={() => void batchExtractQuick()} disabled={!!batchState}>
                    Quick-extract ($0 offline)
                  </button>
                  {batchState && (
                    <button className={btn.danger} onClick={() => batchAbortRef.current?.abort()}>
                      Stop
                    </button>
                  )}
                </div>
              )}
            </div>
            {batchMsg && <p className="mt-2 text-xs font-medium text-app-good">{batchMsg}</p>}
            {batchErr && <p className="mt-2 text-xs font-medium text-app-bad">{batchErr}</p>}
          </section>
        )}

        <section className={`${card} p-5`}>
          <h2 className="mb-1 text-base font-semibold">Export to Anki</h2>
          <p className="mb-3 text-sm text-app-muted">
            Downloads a tab-separated file Anki imports directly (File → Import) into{" "}
            <code>{exportScope === "flashcards" ? "Step 1 QBank::Key Facts" : "Step 1 QBank::Mistakes"}</code> with deck tags (
            <code>deck::clinical_pearls</code>, <code>deck::my_insights</code>, <code>deck::ward_dominoes</code>, <code>deck::qbank</code>), tier tags, memory hooks, and source page
            citations.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Anki export scope"
              className={`${inputBase} w-auto`}
              value={exportScope}
              onChange={(e) => setExportScope(e.target.value as ExportScope)}
            >
              <option value="both">Flashcards + Missed vignettes</option>
              <option value="flashcards">Flashcards only</option>
              <option value="questions">Missed vignettes only</option>
            </select>
            <button className={btn.secondary} onClick={() => void exportAnki()} disabled={!exportCandidates.length}>
              Download Anki file ({exportCandidates.length})
            </button>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={onlyNewExport} onChange={(e) => setOnlyNewExport(e.target.checked)} />
              Only cards not exported before
            </label>
          </div>
          {(tierFilter !== "all" || deckFilter !== "all") && exportScope !== "questions" && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-app-muted">
              {deckFilter !== "all" && (
                <span className="rounded bg-app-accent-soft px-2 py-0.5 font-medium text-app-accent">
                  Deck: {FLASHCARD_DECKS.find((d) => d.id === deckFilter)?.label}
                </span>
              )}
              {tierFilter !== "all" && (
                <span className="rounded bg-app-accent-soft px-2 py-0.5 font-medium text-app-accent">
                  Tier: {tierMetaFor(tierFilter).label}
                </span>
              )}
              <button
                type="button"
                className="font-medium text-app-accent hover:underline"
                onClick={() => {
                  setDeckFilter("all");
                  setTierFilter("all");
                }}
              >
                Clear filters
              </button>
            </div>
          )}
        </section>

        <section className={card}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-app-border px-5 py-3">
            <h2 className="text-base font-semibold">Cards ({sorted.length})</h2>
            <Link href="/notes/" prefetch={false} className="text-xs font-medium text-app-accent hover:underline">
              Browse &amp; edit flashcards in Notes →
            </Link>
          </div>
          {loaded && !sorted.length ? (
            <p className="px-5 py-8 text-center text-sm text-app-muted">
              {cards.length ? (
                "No cards match the current deck / tier filter."
              ) : (
                <>
                  No mistakes yet. Missed questions appear here automatically — try the{" "}
                  <Link className="text-app-accent underline" href="/exam/?id=demo_cardio_renal" prefetch={false}>
                    demo block
                  </Link>
                  .
                </>
              )}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-app-bg text-left text-xs text-app-muted">
                  <tr>
                    <th className="px-5 py-2">Topic</th>
                    <th className="px-3 py-2">State</th>
                    <th className="px-3 py-2">Due</th>
                    <th className="px-3 py-2">Stability</th>
                    <th className="px-3 py-2">Difficulty</th>
                    <th className="px-3 py-2">Lapses</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-app-border">
                  {sorted.map((c) => {
                    const q = c.flashcardId ? undefined : qs.get(c.questionId);
                    const f = c.flashcardId ? fcs.get(c.flashcardId) : undefined;
                    const qCardCount = q ? fcCountByQ.get(q.id) ?? 0 : 0;
                    const tierMeta = f ? tierMetaFor(f.tier) : undefined;
                    const deckMeta = f ? deckMetaFor(f) : undefined;
                    const ref = f?.sourceRef ?? q?.sourceFact.ref;
                    const dueIn = c.due - Date.now();
                    return (
                      <tr key={c.id} className={c.suspended ? "opacity-50" : ""}>
                        <td className="max-w-[20rem] px-4 py-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {f && deckMeta && (
                              <span className="rounded bg-app-bg px-1.5 py-0.5 text-[10px] font-semibold text-app-text">
                                {deckMeta.icon} {deckMeta.short}
                              </span>
                            )}
                            {f && tierMeta && (
                              <span className="rounded bg-app-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-app-accent">
                                {tierMeta.short}
                              </span>
                            )}
                            {q && qCardCount > 0 && (
                              <span className="rounded bg-app-good-soft px-1.5 py-0.5 text-[10px] font-semibold text-app-good">
                                {qCardCount} card{qCardCount === 1 ? "" : "s"}
                              </span>
                            )}
                            <span className="max-w-[17rem] truncate font-medium">{f ? f.front : q?.sourceFact.title ?? c.questionId}</span>
                            {ref && <SourceAnchorLink sourceRef={ref} titleHint={f?.topic ?? q?.sourceFact.title} compact />}
                          </div>
                        </td>
                        <td className="px-2.5 py-2">{c.state}</td>
                        <td className="px-2.5 py-2 tabular-nums">
                          {dueIn <= 0 ? <span className="font-semibold text-app-bad">now</span> : `in ${formatInterval(dueIn)}`}
                        </td>
                        <td className="px-2.5 py-2 tabular-nums">{c.state === "new" ? "—" : `${c.stability.toFixed(1)} d`}</td>
                        <td className="px-2.5 py-2 tabular-nums">{c.state === "new" ? "—" : c.difficulty.toFixed(1)}</td>
                        <td className="px-2.5 py-2 tabular-nums">{c.lapses}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">
                          {q && (
                            <button className={`${btn.ghost} px-2 py-1 text-xs`} onClick={() => setMakerTarget({ q, missedChoiceId: c.missedWith })}>
                              + Flashcards
                            </button>
                          )}
                          <button className={`${btn.ghost} px-2 py-1 text-xs`} onClick={() => void toggleSuspend(c)}>
                            {c.suspended ? "Unsuspend" : "Suspend"}
                          </button>
                          <button className={`${btn.ghost} px-2 py-1 text-xs`} onClick={() => void remove(c)}>
                            Remove
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
      {makerModal}
    </>
  );
}
