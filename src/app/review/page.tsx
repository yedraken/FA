"use client";

import {locatedDiagram} from '@/lib/media/living'
import {Suggestion} from "@/components/Plan";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DECK_CHANGED_EVENT, openSettings } from "@/components/AppShell";
import { RetentionPicker } from "@/components/review/RetentionPicker";
import { ReviewTabs } from "@/components/review/ReviewTabs";
import { FlashcardMaker } from "@/components/notes/FlashcardMaker";
import { EhrChartView } from "@/components/simulator/EhrChartView";
import { HL } from "@/components/simulator/Highlight";
import { OptionList } from "@/components/simulator/OptionList";
import { QuestionFigures } from "@/components/simulator/QuestionFigures";
import { GuidelineCheckBadge, GuidelineStyleToggle } from "@/components/ui/GuidelineCheckBadge";
import { Markdown } from "@/components/ui/Markdown";
import { Modal } from "@/components/ui/Modal";
import { ClinicalLinksButton } from "@/components/ward/ClinicalLinksButton";
import { SourceAnchorLink } from "@/components/ui/SourceAnchorLink";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { hasKey } from "@/lib/ai/client";
import { makeQuestionFlashcards } from "@/lib/ai/service";
import { deleteOne, getAll, putMany, putOne } from "@/lib/db/qbankDb";
import { useExam } from "@/lib/exam";
import { buildAnkiTsv, downloadText } from "@/lib/export/anki";
import {
  cognitiveLevelToTier,
  detectContextLeaks,
  examFocusForExam,
  hasClozeSyntax,
  maskClozeFront,
  revealClozeAnswer,
  wordCount,
} from "@/lib/flashcards/medicalPipeline";
import { useGuidelineStyle } from "@/lib/guidelines";
import {
  getReviewBatchRuntime,
  resetReviewBatchSession,
  updateReviewBatchSession,
  upsertBackgroundJob,
  useReviewBatchSession,
} from "@/lib/jobs/jobStore";
import { addFlashcards, allFlashcards, deleteFlashcard, quickDraftQuestionFlashcards, updateFlashcard } from "@/lib/notes";
import { applySrsGuardrails, DEFAULT_SRS_DAILY_CAPS, dueCards, isLeech, loadDeck, loadSrsDailyCaps, recordReview, saveSrsDailyCaps, siblingGroupKey, srsScheduler, syncMistakeCards } from "@/lib/srs/deck";
import { FSRS6, formatInterval, previewIntervals } from "@/lib/srs/fsrs";
import { summarizeSrs } from "@/lib/stats";
import {
  COGNITIVE_LEVEL_META,
  FLASHCARD_DECKS,
  FLASHCARD_TIERS,
  deckOfFlashcard,
  type Flashcard,
  type FlashcardCognitiveLevel,
  type FlashcardDeck,
  type FlashcardExamFocus,
  type FlashcardSourceType,
  type FlashcardTier,
  type FlashcardType,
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

const COGNITIVE_LEVELS = Object.keys(COGNITIVE_LEVEL_META) as FlashcardCognitiveLevel[];

const SOURCE_TYPES: { id: FlashcardSourceType; label: string }[] = [
  { id: "question", label: "Question" },
  { id: "pdf", label: "PDF" },
  { id: "tutor", label: "Tutor" },
  { id: "note", label: "Note" },
  { id: "ward", label: "Ward" },
];

/** Drawing thousands of rows at once freezes phones, so the table grows in steps. */
const CARDS_PER_PAGE = 50;

type DeckMode = "all" | "flashcards" | "questions";
type ExportScope = "both" | "flashcards" | "questions";

function tierMetaFor(tier?: FlashcardTier) {
  return FLASHCARD_TIERS.find((t) => t.id === (tier ?? "key_fact")) ?? FLASHCARD_TIERS[1];
}

function deckMetaFor(fc: Flashcard) {
  const id = deckOfFlashcard(fc);
  return FLASHCARD_DECKS.find((d) => d.id === id) ?? FLASHCARD_DECKS[0];
}

function cardFormatOf(fc: Flashcard): FlashcardType {
  return fc.cardType === "cloze" || hasClozeSyntax(fc.front) ? "cloze" : "qa";
}

function sourceTypeOf(fc: Flashcard): FlashcardSourceType {
  if (fc.sourceType) return fc.sourceType;
  if (fc.questionId) return "question";
  if (fc.sourceRef?.docId) return "pdf";
  return "note";
}

export default function ReviewPage() {
  const exam = useExam();
  const guidelineRegion = useGuidelineStyle();

  const [cards, setCards] = useState<SrsCard[]>([]);
  const [logs, setLogs] = useState<ReviewLog[]>([]);
  const [qs, setQs] = useState<Map<string, Question>>(new Map());
  const [fcs, setFcs] = useState<Map<string, Flashcard>>(new Map());
  const [loaded, setLoaded] = useState(false);

  const [deckMode, setDeckMode] = useState<DeckMode>("flashcards");
  const [dailyCaps, setDailyCaps] = useState(DEFAULT_SRS_DAILY_CAPS);
  const [burySiblings, setBurySiblings] = useState(true);
  const [deckFilter, setDeckFilter] = useState<FlashcardDeck | "all">("all");
  const [formatFilter, setFormatFilter] = useState<FlashcardType | "all">("all");
  const [cognitiveFilter, setCognitiveFilter] = useState<FlashcardCognitiveLevel | "all">("all");
  const [sourceFilter, setSourceFilter] = useState<FlashcardSourceType | "all">("all");
  const [tierFilter, setTierFilter] = useState<FlashcardTier | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [tableLimit, setTableLimit] = useState(CARDS_PER_PAGE);
  const [examFocus, setExamFocus] = useState<FlashcardExamFocus>(() => examFocusForExam(exam));
  const [studyMode, setStudyMode] = useState<"due" | "cram">("due");
  const [cramQueue, setCramQueue] = useState<SrsCard[]>([]);

  const [studying, setStudying] = useState(false);
  const [current, setCurrent] = useState<SrsCard | null>(null);
  const [picked, setPicked] = useState<string | undefined>();
  const [shown, setShown] = useState(false);
  const [doneCount, setDoneCount] = useState(0);

  const [onlyNewExport, setOnlyNewExport] = useState(true);
  const [exportScope, setExportScope] = useState<ExportScope>("both");

  const [makerTarget, setMakerTarget] = useState<{ q?: Question; missedChoiceId?: string; blank?: boolean } | null>(null);
  const [editingCard, setEditingCard] = useState<Flashcard | null>(null);
  const { batchState, batchMsg, batchErr } = useReviewBatchSession();
  const setBatchState = (v: { done: number; total: number } | null) => updateReviewBatchSession({ batchState: v });
  const setBatchMsg = (v: string | null) => updateReviewBatchSession({ batchMsg: v });
  const setBatchErr = (v: string | null) => updateReviewBatchSession({ batchErr: v });
  const ratingBusyRef = useRef(false);

  useEffect(() => {
    setExamFocus(examFocusForExam(exam));
  }, [exam]);

  const load = useCallback(async () => {
    await syncMistakeCards();
    const [{ cards: cs, questions, flashcards }, ls] = await Promise.all([loadDeck(), getAll("reviewLogs")]);
    setDailyCaps(loadSrsDailyCaps());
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

  const hasFlashcardOnlyFilter =
    deckFilter !== "all" ||
    formatFilter !== "all" ||
    cognitiveFilter !== "all" ||
    sourceFilter !== "all" ||
    tierFilter !== "all";

  const hasAnyFilter = hasFlashcardOnlyFilter || !!searchQuery.trim();

  const clearAllFilters = () => {
    setDeckFilter("all");
    setFormatFilter("all");
    setCognitiveFilter("all");
    setSourceFilter("all");
    setTierFilter("all");
    setSearchQuery("");
  };

  const matchesFilter = useCallback(
    (
      c: SrsCard,
      mode: DeckMode = deckMode,
      tier: FlashcardTier | "all" = tierFilter,
      deck: FlashcardDeck | "all" = deckFilter,
      fmt: FlashcardType | "all" = formatFilter,
      cog: FlashcardCognitiveLevel | "all" = cognitiveFilter,
      src: FlashcardSourceType | "all" = sourceFilter,
      needleRaw: string = searchQuery,
    ) => {
      const needle = needleRaw.trim().toLowerCase();
      if (mode === "questions") {
        if (c.flashcardId) return false;
        if (needle) {
          const q = qs.get(c.questionId);
          const hay = `${q?.sourceFact.title ?? ""} ${q?.system ?? ""} ${q?.explanation.faFactTag ?? ""} ${(q?.tags ?? []).join(" ")}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      }
      if (mode === "flashcards" && !c.flashcardId) return false;
      if (c.flashcardId) {
        const fc = fcs.get(c.flashcardId);
        if (!fc) return false;
        if (deck !== "all" && deckOfFlashcard(fc) !== deck) return false;
        if (fmt !== "all" && cardFormatOf(fc) !== fmt) return false;
        if (cog !== "all" && fc.cognitiveLevel !== cog) return false;
        if (src !== "all" && sourceTypeOf(fc) !== src) return false;
        if (tier !== "all" && (fc.tier ?? "key_fact") !== tier) return false;
        if (needle) {
          const hay = `${fc.front} ${fc.back} ${fc.mechanismPearl ?? ""} ${fc.context ?? ""} ${fc.distractorContrast ?? ""} ${fc.topic ?? ""} ${fc.system ?? ""} ${(fc.tags ?? []).join(" ")}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      }
      // Question cards: hide when the user narrowed to a flashcard-specific filter
      if (deck !== "all" || fmt !== "all" || cog !== "all" || src !== "all" || tier !== "all") return false;
      if (needle) {
        const q = qs.get(c.questionId);
        const hay = `${q?.sourceFact.title ?? ""} ${q?.system ?? ""} ${q?.explanation.faFactTag ?? ""} ${(q?.tags ?? []).join(" ")}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    },
    [deckMode, tierFilter, deckFilter, formatFilter, cognitiveFilter, sourceFilter, searchQuery, fcs, qs],
  );

  const filteredAllCards = useMemo(() => cards.filter((c) => matchesFilter(c)), [cards, matchesFilter]);
  const sorted = useMemo(() => [...filteredAllCards].sort((a, b) => a.due - b.due), [filteredAllCards]);
  const activeFilteredCards = useMemo(() => filteredAllCards.filter((c) => !c.suspended), [filteredAllCards]);
  const rawFilteredDue = useMemo(() => dueCards(activeFilteredCards), [activeFilteredCards]);
  const cardById = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const todayStats = useMemo(() => {
    const todayStr = new Date().toDateString();
    let reviewedToday = 0;
    let newToday = 0;
    const seenSiblingKeysToday = new Set<string>();
    for (const l of logs) {
      if (new Date(l.reviewedAt).toDateString() === todayStr) {
        reviewedToday++;
        if (l.stateBefore === "new") newToday++;
        const c = cardById.get(l.cardId);
        const key = c?.flashcardId ? siblingGroupKey(fcs.get(c.flashcardId)) : "";
        if (key) seenSiblingKeysToday.add(key);
      }
    }
    return { reviewedToday, newToday, seenSiblingKeysToday };
  }, [logs, cardById, fcs]);
  const guardedDue = useMemo(
    () =>
      applySrsGuardrails(rawFilteredDue, fcs, {
        reviewedToday: todayStats.reviewedToday,
        newToday: todayStats.newToday,
        seenSiblingKeysToday: todayStats.seenSiblingKeysToday,
        caps: dailyCaps,
        burySiblings,
      }),
    [rawFilteredDue, fcs, todayStats, dailyCaps, burySiblings],
  );
  const filteredDue = guardedDue.queue;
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
    const byFormat: Record<FlashcardType, number> = {
      cloze: 0,
      qa: 0,
    };
    const byCognitive: Record<FlashcardCognitiveLevel, number> = {
      diagnosis: 0,
      mechanism: 0,
      investigation: 0,
      management: 0,
      pharmacology: 0,
      differentiator: 0,
    };
    const bySource: Record<FlashcardSourceType, number> = {
      question: 0,
      pdf: 0,
      tutor: 0,
      note: 0,
      ward: 0,
    };
    for (const c of flashcardCards) {
      const fc = c.flashcardId ? fcs.get(c.flashcardId) : undefined;
      if (!fc) continue;
      const t = fc.tier || "key_fact";
      byTier[t] = (byTier[t] ?? 0) + 1;
      const d = deckOfFlashcard(fc);
      byDeck[d] = (byDeck[d] ?? 0) + 1;
      byFormat[cardFormatOf(fc)] += 1;
      if (fc.cognitiveLevel) byCognitive[fc.cognitiveLevel] = (byCognitive[fc.cognitiveLevel] ?? 0) + 1;
      bySource[sourceTypeOf(fc)] += 1;
    }
    return {
      all: cards.length,
      flashcards: flashcardCards.length,
      questions: questionCards.length,
      byTier,
      byDeck,
      byFormat,
      byCognitive,
      bySource,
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
        return matchesFilter(
          c,
          scopeMode,
          exportScope === "questions" ? "all" : tierFilter,
          exportScope === "questions" ? "all" : deckFilter,
          exportScope === "questions" ? "all" : formatFilter,
          exportScope === "questions" ? "all" : cognitiveFilter,
          exportScope === "questions" ? "all" : sourceFilter,
          searchQuery,
        );
      }),
    [cards, onlyNewExport, exportScope, matchesFilter, tierFilter, deckFilter, formatFilter, cognitiveFilter, sourceFilter, searchQuery],
  );

  const nextDue = useCallback(
    (pool: SrsCard[], nextReviewedToday?: number, nextNewToday?: number, nextSeenSiblings?: ReadonlySet<string>) => {
      const filteredPool = pool.filter((c) => !c.suspended && matchesFilter(c));
      const d = applySrsGuardrails(dueCards(filteredPool), fcs, {
        reviewedToday: nextReviewedToday ?? todayStats.reviewedToday,
        newToday: nextNewToday ?? todayStats.newToday,
        seenSiblingKeysToday: nextSeenSiblings ?? todayStats.seenSiblingKeysToday,
        caps: dailyCaps,
        burySiblings,
      }).queue;
      setCurrent(d[0] ?? null);
      setPicked(undefined);
      setShown(false);
    },
    [matchesFilter, fcs, todayStats, dailyCaps, burySiblings],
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
        const nextSeen = new Set(todayStats.seenSiblingKeysToday);
        const justKey = current.flashcardId ? siblingGroupKey(fcs.get(current.flashcardId)) : "";
        if (justKey) nextSeen.add(justKey);
        nextDue(
          pool,
          todayStats.reviewedToday + 1,
          todayStats.newToday + (current.state === "new" ? 1 : 0),
          nextSeen,
        );
      }
    } finally {
      ratingBusyRef.current = false;
    }
  };

  useEffect(() => {
    if (!studying || !current || makerTarget || editingCard) return;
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
        sourceType: "question",
        parentSourceId: q.id,
      });
      added += drafted.length;
      processed += 1;
    }
    await load();
    setBatchMsg(
      `Created ${added} medical flashcard${added === 1 ? "" : "s"} (source-based cloze) from ${processed} missed question${processed === 1 ? "" : "s"} ($0 offline).`,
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
    getReviewBatchRuntime().abortCtrl = ac;
    setBatchState({ done: 0, total: targets.length });
    const jobId = "review:batch-cards";
    upsertBackgroundJob({
      id: jobId,
      kind: "review",
      title: "AI Flashcard Batch",
      detail: `0 / ${targets.length} questions…`,
      status: "running",
      href: "/review/",
      done: 0,
      total: targets.length,
    });
    let created = 0;
    let enriched = 0;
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
            examFocus,
            guidelineRegion,
            existingCards: runningExisting,
            signal: ac.signal,
          });
          if (drafted.length) {
            const batchEnriched = drafted.filter((d) => d.action === "enrich_existing" && d.targetCardId).length;
            const batchCreated = drafted.length - batchEnriched;
            const saved = await addFlashcards(drafted, {
              questionId: q.id,
              topic: q.sourceFact.title,
              system: q.system,
              sourceRef: q.sourceFact.ref,
              sourceType: "question",
              parentSourceId: q.id,
            });
            const savedIds = new Set(saved.map((s) => s.id));
            runningExisting = [...saved, ...runningExisting.filter((e) => !savedIds.has(e.id))];
            created += batchCreated;
            enriched += batchEnriched;
          }
          processed += 1;
        }
        setBatchState({ done: i + 1, total: targets.length });
        upsertBackgroundJob({
          id: jobId,
          kind: "review",
          title: "AI Flashcard Batch",
          detail: `${i + 1} / ${targets.length} questions (${created + enriched} cards)…`,
          status: "running",
          href: "/review/",
          done: i + 1,
          total: targets.length,
        });
      }
      await load();
      const summaryParts = [
        created > 0 ? `${created} new` : "",
        enriched > 0 ? `${enriched} enriched existing` : "",
      ]
        .filter(Boolean)
        .join(" + ");
      if (ac.signal.aborted) {
        const msg = `Stopped after ${processed}/${targets.length} — saved ${summaryParts || "0 cards"}.`;
        setBatchMsg(msg);
        upsertBackgroundJob({ id: jobId, kind: "review", title: "AI Flashcard Batch", detail: msg, status: "done", href: "/review/" });
      } else {
        const msg = `Saved ${summaryParts || "0"} medical flashcard${created + enriched === 1 ? "" : "s"} (${examFocus} focus) across ${processed} missed question${processed === 1 ? "" : "s"}.`;
        setBatchMsg(msg);
        upsertBackgroundJob({ id: jobId, kind: "review", title: "AI Flashcard Batch", detail: msg, status: "done", href: "/review/" });
      }
    } catch (e) {
      await load();
      if (e instanceof DOMException && e.name === "AbortError") {
        if (created + enriched > 0 || processed > 0) {
          const msg = `Stopped after ${processed}/${targets.length} — saved ${created} new${enriched ? ` + ${enriched} enriched` : ""}.`;
          setBatchMsg(msg);
          upsertBackgroundJob({ id: jobId, kind: "review", title: "AI Flashcard Batch", detail: msg, status: "done", href: "/review/" });
        }
      } else {
        const errText = e instanceof Error ? e.message : "AI flashcard batch failed";
        setBatchErr(errText);
        upsertBackgroundJob({ id: jobId, kind: "review", title: "AI Flashcard Batch", detail: errText, status: "error", href: "/review/" });
      }
    } finally {
      setBatchState(null);
      if (getReviewBatchRuntime().abortCtrl === ac) getReviewBatchRuntime().abortCtrl = null;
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
      initialDeck={deckFilter !== "all" ? deckFilter : undefined}
      onClose={() => setMakerTarget(null)}
      onDone={(n) => {
        void load();
        setBatchMsg(`Saved ${n} medical flashcard${n === 1 ? "" : "s"} to your review deck.`);
      }}
    />
  );

  const editModal = (
    <EditFlashcardModal
      card={editingCard}
      onClose={() => setEditingCard(null)}
      onSaved={(updated) => {
        setFcs((prev) => {
          const next = new Map(prev);
          next.set(updated.id, updated);
          return next;
        });
        setEditingCard(null);
      }}
    />
  );

  // ---------- Study view ----------
  if (studying) {
    const fc = current?.flashcardId ? fcs.get(current.flashcardId) : undefined;
    const q = current && !current.flashcardId ? qs.get(current.questionId) : undefined;
    const origQ = fc?.questionId ? qs.get(fc.questionId) : undefined;
    const previews = current ? previewIntervals(current, Date.now(), FSRS6, srsScheduler()) : null;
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
            const isCloze = cardFormatOf(fc) === "cloze";
            const clozeRevealed = isCloze ? revealClozeAnswer(fc.front) : null;
            const cogMeta = fc.cognitiveLevel ? COGNITIVE_LEVEL_META[fc.cognitiveLevel] : undefined;
            const pearl = fc.mechanismPearl || fc.context;
            const leaks = detectContextLeaks(fc.front);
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
                <span className="flex-1" />
                {studyMode === "cram" && <span className="font-medium text-app-accent">Self-paced consolidation</span>}
                <button
                  type="button"
                  onClick={() => setEditingCard(fc)}
                  className="rounded border border-app-border bg-app-surface px-2 py-0.5 text-xs font-medium text-app-text hover:border-app-accent/50"
                >
                  Edit card
                </button>
              </div>
              <div className="px-6 py-8">
                {isLeech(current) && (
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                    <span>
                      <strong>Leech ({current.lapses} lapses)</strong> — re-learn the underlying mechanism before drilling again:
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {(fc.sourceRef ?? origQ?.sourceFact.ref) && (
                        <SourceAnchorLink sourceRef={fc.sourceRef ?? origQ?.sourceFact.ref} titleHint={fc.topic ?? origQ?.sourceFact.title} compact />
                      )}
                      {fc.topic && (
                        <Link
                          href={`/ward/?topic=${encodeURIComponent(fc.topic)}&mode=speed_hx`}
                          className="font-semibold underline"
                        >
                          3-min Ward case
                        </Link>
                      )}
                      <button type="button" className="font-semibold underline" onClick={() => setEditingCard(fc)}>
                        Rewrite card
                      </button>
                    </div>
                  </div>
                )}
                {leaks.length > 0 && (
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-app-amber/40 bg-app-amber-soft/60 px-3 py-2 text-xs text-app-amber">
                    <span>Context leak in front ({leaks.join(", ")}) — rewrite so this card stands alone.</span>
                    <button type="button" className="font-semibold underline" onClick={() => setEditingCard(fc)}>
                      Fix front
                    </button>
                  </div>
                )}
                {fc.diagram?.startsWith("data:image/") && <img alt="Recall the hidden label" src={shown && fc.locate?locatedDiagram(fc.locate,fc.diagram):fc.diagram} className="max-h-80 mx-auto"/>}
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
                    <div className="mt-3">
                      <GuidelineCheckBadge
                        text={`Q: ${fc.front}\nA: ${fc.back || clozeRevealed?.answers.join(", ") || ""}`}
                        topic={fc.topic}
                        context={pearl}
                        compact
                        onApplyCorrection={async (corrected) => {
                          const updated = await updateFlashcard(fc, {
                            mechanismPearl: corrected,
                            context: corrected,
                          });
                          setFcs((prev) => {
                            const next = new Map(prev);
                            next.set(updated.id, updated);
                            return next;
                          });
                        }}
                      />
                    </div>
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
                  ? "You worked through every card in this filter. Switch decks/filters, restart consolidation, or return to the deck."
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
                        Extract medical flashcards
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
        {editModal}
      </>
    );
  }

  // ---------- Deck overview ----------

  return (
    <>
      <div className="space-y-6">
        <div className="space-y-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Review</h1>
            <p className="mt-1 text-sm text-app-muted">
              Your flashcards and the questions you missed, brought back just before you forget them.
            </p>
          </div>
          <ReviewTabs />
          <div className="flex flex-wrap items-center gap-2">
            <button className={btn.primary} onClick={() => startStudy("due")} disabled={!filteredDue.length}>
              {!loaded ? "Loading your cards…" : filteredDue.length ? `Review ${filteredDue.length} due` : "Nothing due"}
            </button>
            <button className={btn.secondary} onClick={() => startStudy("cram")} disabled={!activeFilteredCards.length}>
              Consolidate all{loaded ? ` (${activeFilteredCards.length})` : ""}
            </button>
            <button type="button" className={btn.secondary} onClick={() => setMakerTarget({ blank: true })}>
              + New flashcard
            </button>
            <GuidelineStyleToggle />
          </div>
        </div>

        <Suggestion place="review"/>

        {/* Deck mode, Flashcard Deck, Format, Cognitive Level, Source & Search filter bar (nothing to filter in an empty deck) */}
        {cards.length > 0 && (
        <div className={`${card} space-y-3 p-4`}>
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
                    if (m === "questions") {
                      setDeckFilter("all");
                      setFormatFilter("all");
                      setCognitiveFilter("all");
                      setSourceFilter("all");
                      setTierFilter("all");
                    }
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

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                className={`${inputBase} w-full min-w-0 py-1.5 text-xs sm:w-64`}
                placeholder="Search fronts, answers, pearls, #tags…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search review cards"
              />
              {hasAnyFilter && (
                <button type="button" className="text-xs font-medium text-app-accent hover:underline" onClick={clearAllFilters}>
                  Clear filters
                </button>
              )}
            </div>
          </div>

          <details className="group" open={showFilters} onToggle={(e) => setShowFilters(e.currentTarget.open)}>
          <summary className="inline-flex min-h-8 cursor-pointer items-center text-xs font-semibold text-app-accent">
            Filters and daily limits{hasFlashcardOnlyFilter ? " · filter on" : ""}
          </summary>
          <div className="mt-2 space-y-3">
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-app-border bg-app-bg/50 px-3 py-1.5 text-xs text-app-muted">
            <span className="font-semibold text-app-text">Daily limits:</span>
            <label className="inline-flex min-h-7 items-center gap-1">
              Daily cap
              <select
                aria-label="Daily review cap"
                className="min-h-7 rounded border border-app-border bg-app-surface px-1.5 py-1 text-xs text-app-text"
                value={dailyCaps.maxReviewsPerDay}
                onChange={(e) => {
                  const next = { ...dailyCaps, maxReviewsPerDay: Number(e.target.value) };
                  setDailyCaps(next);
                  saveSrsDailyCaps(next);
                }}
              >
                {[25, 30, 50, 80, 120, 0].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? "Unlimited" : `${n}/day`}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex min-h-7 items-center gap-1">
              New/day
              <select
                aria-label="Daily new card cap"
                className="min-h-7 rounded border border-app-border bg-app-surface px-1.5 py-1 text-xs text-app-text"
                value={dailyCaps.maxNewPerDay}
                onChange={(e) => {
                  const next = { ...dailyCaps, maxNewPerDay: Number(e.target.value) };
                  setDailyCaps(next);
                  saveSrsDailyCaps(next);
                }}
              >
                {[10, 20, 25, 40, 0].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? "Unlimited" : `${n}`}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex min-h-7 cursor-pointer items-center gap-1.5">
              <input type="checkbox" checked={burySiblings} onChange={(e) => setBurySiblings(e.target.checked)} />
              Hold back related cards until another day
            </label>
            <RetentionPicker />
            {(guardedDue.buriedCount > 0 || guardedDue.cappedCount > 0) && (
              <span className="text-[11px] text-app-accent">
                {guardedDue.buriedCount > 0 ? `${guardedDue.buriedCount} related card(s) held back` : ""}
                {guardedDue.buriedCount > 0 && guardedDue.cappedCount > 0 ? " · " : ""}
                {guardedDue.cappedCount > 0 ? `${guardedDue.cappedCount} deferred by cap` : ""}
              </span>
            )}
          </div>

          {deckMode !== "questions" && (
            <>
              <div className="flex flex-wrap items-center gap-1.5" aria-label="Flashcard deck filter">
                <span className="mr-1 text-xs font-medium text-app-muted">Deck:</span>
                <button
                  type="button"
                  onClick={() => setDeckFilter("all")}
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors ${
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
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors ${
                      deckFilter === d.id
                        ? "border-app-accent bg-app-accent text-white"
                        : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                    }`}
                  >
                    {d.icon ? `${d.icon} ` : ""}{d.short} ({counts.byDeck[d.id] ?? 0})
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5" aria-label="Cognitive level filter">
                <span className="mr-1 text-xs font-medium text-app-muted">Level:</span>
                <button
                  type="button"
                  onClick={() => setCognitiveFilter("all")}
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors ${
                    cognitiveFilter === "all"
                      ? "border-app-accent bg-app-accent-soft text-app-accent"
                      : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                  }`}
                >
                  All levels
                </button>
                {COGNITIVE_LEVELS.map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setCognitiveFilter(lvl)}
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors ${
                      cognitiveFilter === lvl
                        ? "border-app-accent bg-app-accent-soft text-app-accent"
                        : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                    }`}
                  >
                    {COGNITIVE_LEVEL_META[lvl].label} ({counts.byCognitive[lvl] ?? 0})
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
                <div className="flex flex-wrap items-center gap-1" aria-label="Card format filter">
                  <span className="mr-1 font-medium text-app-muted">Format:</span>
                  {(
                    [
                      ["all", "All"],
                      ["cloze", `Cloze (${counts.byFormat.cloze})`],
                      ["qa", `Q&A (${counts.byFormat.qa})`],
                    ] as const
                  ).map(([fmt, label]) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setFormatFilter(fmt)}
                      className={`rounded-full border px-2.5 py-0.5 font-medium transition-colors ${
                        formatFilter === fmt
                          ? "border-app-accent bg-app-accent-soft text-app-accent"
                          : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <label className="flex items-center gap-1.5 text-app-muted">
                  <span className="font-medium">Source:</span>
                  <select
                    aria-label="Filter by source type"
                    className={`${inputBase} w-auto py-1 text-xs`}
                    value={sourceFilter}
                    onChange={(e) => setSourceFilter(e.target.value as FlashcardSourceType | "all")}
                  >
                    <option value="all">All sources</option>
                    {SOURCE_TYPES.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label} ({counts.bySource[s.id] ?? 0})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex items-center gap-1.5 text-app-muted">
                  <span className="font-medium">Tier:</span>
                  <select
                    aria-label="Filter by legacy tier"
                    className={`${inputBase} w-auto py-1 text-xs`}
                    value={tierFilter}
                    onChange={(e) => setTierFilter(e.target.value as FlashcardTier | "all")}
                  >
                    <option value="all">All tiers</option>
                    {FLASHCARD_TIERS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.short} ({counts.byTier[t.id] ?? 0})
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </>
          )}
          </div>
          </details>
        </div>
        )}

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {[
            ["Due now", summary.dueNow],
            ["Due today", summary.dueToday],
            ["In deck", summary.total],
            ["Reviewed today", summary.reviewsToday],
            ["Retention (30 d)", summary.trueRetention == null ? "—" : `${summary.trueRetention}%`],
          ].map(([k, v]) => (
            <div key={String(k)} className={`${card} px-4 py-3`}>
              <div className="text-xs text-app-muted">{k}</div>
              <div className="text-2xl font-semibold tabular-nums">{loaded ? v : "…"}</div>
            </div>
          ))}
        </div>

        {(missesWithoutCards.length > 0 || batchMsg || batchErr) && (
          <section className={`${card} border-app-accent/30 bg-app-accent-soft/20 p-5`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold">Extract medical flashcards from missed questions</h2>
                <p className="mt-1 text-sm text-app-muted">
                  {missesWithoutCards.length > 0
                    ? `${missesWithoutCards.length} missed question${missesWithoutCards.length === 1 ? " does" : "s do"} not have medical flashcards yet. Distill each into 1–3 single-decision Cloze or Q&A cards (<30w front, 1–8w back) with Mechanism Pearls, Look-Alike Contrast against your missed option, and automatic deduplication.`
                    : "All missed questions currently have medical flashcards linked."}
                </p>
              </div>
              {missesWithoutCards.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    className="inline-flex items-center overflow-hidden rounded-lg border border-app-border bg-app-surface text-xs"
                    role="group"
                    aria-label="Exam focus for batch extraction"
                  >
                    <button
                      type="button"
                      onClick={() => setExamFocus("preclinical")}
                      className={`px-2.5 py-2 font-medium transition ${
                        examFocus === "preclinical" ? "bg-app-accent text-white" : "text-app-muted hover:text-app-text"
                      }`}
                      title="Emphasize pathophysiology, biochemistry, microbiology, histopathology, and drug mechanisms"
                    >
                      Preclinical
                    </button>
                    <button
                      type="button"
                      onClick={() => setExamFocus("clinical")}
                      className={`border-l border-app-border px-2.5 py-2 font-medium transition ${
                        examFocus === "clinical" ? "bg-app-accent text-white" : "text-app-muted hover:text-app-text"
                      }`}
                      title="Emphasize initial vs gold-standard investigations, first-line management, red flags, and stabilization"
                    >
                      Clinical
                    </button>
                  </div>
                  <button className={btn.primary} onClick={() => void batchExtractAi()} disabled={!!batchState}>
                    {batchState
                      ? `Extracting ${batchState.done}/${batchState.total}…`
                      : `Generate medical flashcards (AI${missesWithoutCards.length > 10 ? " · next 10" : ""})`}
                  </button>
                  <button className={btn.secondary} onClick={() => void batchExtractQuick()} disabled={!!batchState}>
                    Quick-extract ($0 offline)
                  </button>
                  {batchState && (
                    <button className={btn.danger} onClick={() => getReviewBatchRuntime().abortCtrl?.abort()}>
                      Stop
                    </button>
                  )}
                </div>
              )}
            </div>
            {(batchMsg || batchErr) && (
              <div className="mt-2 flex items-center justify-between gap-2">
                <div className="space-y-0.5">
                  {batchMsg && <p className="text-xs font-medium text-app-good">{batchMsg}</p>}
                  {batchErr && <p className="text-xs font-medium text-app-bad">{batchErr}</p>}
                </div>
                {!batchState && (
                  <button
                    type="button"
                    onClick={resetReviewBatchSession}
                    className="shrink-0 rounded px-2 py-0.5 text-[11px] font-medium text-app-muted hover:bg-app-surface hover:text-app-text"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        {cards.length > 0 && (
        <section className={`${card} p-5`}>
          <h2 className="mb-1 text-base font-semibold">Export to Anki</h2>
          <p className="mb-3 text-sm text-app-muted">
            Downloads a tab-separated file Anki imports directly (File → Import) into{" "}
            <code>{exportScope === "flashcards" ? "Step 1 QBank::Key Facts" : "Step 1 QBank::Mistakes"}</code> with Cloze &amp; Q&amp;A formatting, Mechanism Pearls, Look-Alike Contrast, deck/level/source tags (
            <code>deck::...</code>, <code>level::...</code>, <code>source::...</code>, <code>type::cloze</code>), and source page citations.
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
          {hasAnyFilter && exportScope !== "questions" && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-app-muted">
              {deckFilter !== "all" && (
                <span className="rounded bg-app-accent-soft px-2 py-0.5 font-medium text-app-accent">
                  Deck: {FLASHCARD_DECKS.find((d) => d.id === deckFilter)?.label}
                </span>
              )}
              {formatFilter !== "all" && (
                <span className="rounded bg-app-accent-soft px-2 py-0.5 font-medium text-app-accent">
                  Format: {formatFilter === "cloze" ? "Cloze" : "Q&A"}
                </span>
              )}
              {cognitiveFilter !== "all" && (
                <span className="rounded bg-app-accent-soft px-2 py-0.5 font-medium text-app-accent">
                  Level: {COGNITIVE_LEVEL_META[cognitiveFilter].label}
                </span>
              )}
              {sourceFilter !== "all" && (
                <span className="rounded bg-app-accent-soft px-2 py-0.5 font-medium text-app-accent">
                  Source: {SOURCE_TYPES.find((s) => s.id === sourceFilter)?.label}
                </span>
              )}
              {tierFilter !== "all" && (
                <span className="rounded bg-app-accent-soft px-2 py-0.5 font-medium text-app-accent">
                  Tier: {tierMetaFor(tierFilter).label}
                </span>
              )}
              {searchQuery.trim() && (
                <span className="rounded bg-app-accent-soft px-2 py-0.5 font-medium text-app-accent">
                  Query: “{searchQuery.trim()}”
                </span>
              )}
              <button
                type="button"
                className="font-medium text-app-accent hover:underline"
                onClick={clearAllFilters}
              >
                Clear filters
              </button>
            </div>
          )}
        </section>
        )}

        <section className={card}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-app-border px-5 py-3">
            <h2 className="text-base font-semibold">Cards ({sorted.length})</h2>
            <div className="flex items-center gap-3 text-xs">
              <button type="button" className="font-medium text-app-accent hover:underline" onClick={() => setMakerTarget({ blank: true })}>
                + New flashcard
              </button>
              <Link href="/notes/" prefetch={false} className="font-medium text-app-muted hover:text-app-accent hover:underline">
                Open Notes &amp; Cards →
              </Link>
            </div>
          </div>
          {loaded && !sorted.length ? (
            <p className="px-5 py-8 text-center text-sm text-app-muted">
              {cards.length ? (
                "No cards match the current filters."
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
                    <th className="px-5 py-2">Card / Topic</th>
                    <th className="px-3 py-2">State</th>
                    <th className="px-3 py-2">Due</th>
                    <th className="px-3 py-2">Stability</th>
                    <th className="px-3 py-2">Difficulty</th>
                    <th className="px-3 py-2">Lapses</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-app-border">
                  {sorted.slice(0, tableLimit).map((c) => {
                    const q = c.flashcardId ? undefined : qs.get(c.questionId);
                    const f = c.flashcardId ? fcs.get(c.flashcardId) : undefined;
                    const qCardCount = q ? fcCountByQ.get(q.id) ?? 0 : 0;
                    const tierMeta = f ? tierMetaFor(f.tier) : undefined;
                    const deckMeta = f ? deckMetaFor(f) : undefined;
                    const isCloze = f ? cardFormatOf(f) === "cloze" : false;
                    const cogMeta = f?.cognitiveLevel ? COGNITIVE_LEVEL_META[f.cognitiveLevel] : undefined;
                    const srcType = f ? sourceTypeOf(f) : undefined;
                    const hasLeak = f ? detectContextLeaks(f.front).length > 0 : false;
                    const displayFront = f ? (isCloze ? maskClozeFront(f.front) : f.front) : q?.sourceFact.title ?? c.questionId;
                    const ref = f?.sourceRef ?? q?.sourceFact.ref;
                    const dueIn = c.due - Date.now();
                    return (
                      <tr key={c.id} className={c.suspended ? "opacity-50" : ""}>
                        <td className="max-w-[26rem] px-4 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {f && (
                              <span className="rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[10px] font-semibold text-app-text">
                                {isCloze ? "Cloze" : "Q&A"}
                              </span>
                            )}
                            {f && deckMeta && (
                              <span className="rounded bg-app-bg px-1.5 py-0.5 text-[10px] font-semibold text-app-text">
                                {deckMeta.short}
                              </span>
                            )}
                            {f && (cogMeta || tierMeta) && (
                              <span className="rounded bg-app-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-app-accent">
                                {cogMeta ? cogMeta.short : tierMeta?.short}
                              </span>
                            )}
                            {f && srcType && (
                              <span className="rounded bg-app-bg px-1.5 py-0.5 text-[10px] font-medium uppercase text-app-muted">
                                {srcType}
                              </span>
                            )}
                            {hasLeak && (
                              <span
                                className="rounded bg-app-amber-soft px-1.5 py-0.5 text-[10px] font-semibold text-app-amber"
                                title="Front contains context-dependent phrasing — click Edit to make it standalone"
                              >
                                Context leak
                              </span>
                            )}
                            {q && qCardCount > 0 && (
                              <span className="rounded bg-app-good-soft px-1.5 py-0.5 text-[10px] font-semibold text-app-good">
                                {qCardCount} card{qCardCount === 1 ? "" : "s"}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className="max-w-[22rem] truncate font-medium" title={displayFront}>
                              {displayFront}
                            </span>
                            {ref && <SourceAnchorLink sourceRef={ref} titleHint={f?.topic ?? q?.sourceFact.title} compact />}
                          </div>
                          {f && (f.mechanismPearl || f.distractorContrast || (f.tags && f.tags.length > 0)) && (
                            <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-app-muted">
                              {f.mechanismPearl && (
                                <span className="rounded bg-app-bg px-1.5 py-0.5 text-app-text" title={f.mechanismPearl}>
                                  Pearl
                                </span>
                              )}
                              {f.distractorContrast && (
                                <span className="rounded bg-app-amber-soft/70 px-1.5 py-0.5 text-app-amber" title={f.distractorContrast}>
                                  Contrast
                                </span>
                              )}
                              {(f.tags ?? []).slice(0, 3).map((t) => (
                                <span key={t} className="rounded-full border border-app-border px-1.5 py-0.5">
                                  {t}
                                </span>
                              ))}
                            </div>
                          )}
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
                          {f && (
                            <button className={`${btn.ghost} px-2 py-1 text-xs`} onClick={() => setEditingCard(f)}>
                              Edit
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
              {sorted.length > tableLimit && (
                <div className="flex flex-wrap items-center justify-center gap-3 border-t border-app-border px-5 py-3 text-sm">
                  <span className="text-app-muted">
                    Showing {tableLimit} of {sorted.length}
                  </span>
                  <button type="button" className={btn.secondary} onClick={() => setTableLimit((n) => n + 2 * CARDS_PER_PAGE)}>
                    Show more cards
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
      {makerModal}
      {editModal}
    </>
  );
}

function EditFlashcardModal({
  card: fc,
  onClose,
  onSaved,
}: {
  card: Flashcard | null;
  onClose: () => void;
  onSaved: (updated: Flashcard) => void;
}) {
  const [cardType, setCardType] = useState<FlashcardType>("qa");
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [pearl, setPearl] = useState("");
  const [contrast, setContrast] = useState("");
  const [cognitiveLevel, setCognitiveLevel] = useState<FlashcardCognitiveLevel>("diagnosis");
  const [deck, setDeck] = useState<FlashcardDeck>("qbank");
  const [tagsText, setTagsText] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!fc) return;
    setCardType(cardFormatOf(fc));
    setFront(fc.front);
    setBack(fc.back);
    setPearl(fc.mechanismPearl ?? fc.context ?? "");
    setContrast(fc.distractorContrast ?? "");
    setCognitiveLevel(fc.cognitiveLevel ?? "diagnosis");
    setDeck(deckOfFlashcard(fc));
    setTagsText((fc.tags ?? []).join(", "));
  }, [fc]);

  const isCloze = cardType === "cloze" || hasClozeSyntax(front);
  const fWords = wordCount(front);
  const bWords = wordCount(back);
  const leaks = detectContextLeaks(front);
  const canSave = !!fc && !!front.trim() && (isCloze ? hasClozeSyntax(front) : !!back.trim());

  const save = async () => {
    if (!fc || !canSave) return;
    setSaving(true);
    try {
      const cleanTags = tagsText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const updated = await updateFlashcard(fc, {
        cardType: isCloze ? "cloze" : "qa",
        front: front.trim(),
        back: isCloze ? back.trim() : back.trim(),
        mechanismPearl: pearl.trim() || undefined,
        context: pearl.trim() || undefined,
        distractorContrast: contrast.trim() || undefined,
        cognitiveLevel,
        tier: cognitiveLevelToTier(cognitiveLevel),
        deck,
        tags: cleanTags.length ? Array.from(new Set(cleanTags)) : undefined,
      });
      onSaved(updated);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={!!fc} onClose={onClose} title="Edit medical flashcard" width="max-w-2xl">
      {fc && (
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              className={`${inputBase} w-auto py-1 text-xs font-medium`}
              value={isCloze ? "cloze" : "qa"}
              aria-label="Card format"
              onChange={(e) => {
                const next = e.target.value as FlashcardType;
                setCardType(next);
                if (next === "cloze") setBack("");
              }}
            >
              <option value="qa">Q&amp;A</option>
              <option value="cloze">Cloze ({"{{c1::...}}"})</option>
            </select>
            <select
              className={`${inputBase} w-auto py-1 text-xs font-medium`}
              value={cognitiveLevel}
              aria-label="Cognitive level"
              onChange={(e) => setCognitiveLevel(e.target.value as FlashcardCognitiveLevel)}
            >
              {COGNITIVE_LEVELS.map((lvl) => (
                <option key={lvl} value={lvl}>
                  {COGNITIVE_LEVEL_META[lvl].label}
                </option>
              ))}
            </select>
            <select
              className={`${inputBase} w-auto py-1 text-xs font-medium`}
              value={deck}
              aria-label="Flashcard deck"
              onChange={(e) => setDeck(e.target.value as FlashcardDeck)}
            >
              {FLASHCARD_DECKS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
            <span className="flex-1" />
            <span className={`text-[11px] tabular-nums ${fWords > 30 ? "font-semibold text-app-amber" : "text-app-muted"}`}>
              Front: {fWords}/30w
            </span>
          </div>

          {leaks.length > 0 && (
            <p className="rounded-md bg-app-amber-soft px-2.5 py-1.5 text-xs font-medium text-app-amber">
              Context leak detected ({leaks.join(", ")}) — rewrite front so it stands alone weeks later.
            </p>
          )}

          <div className={isCloze ? "space-y-2" : "grid gap-3 sm:grid-cols-[1.5fr_1fr]"}>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-app-muted">
                {isCloze ? "Cloze sentence (use {{c1::answer}})" : "Front (decisive clinical prompt, <30 words)"}
              </span>
              <textarea className={`${input} min-h-20 text-xs`} value={front} onChange={(e) => setFront(e.target.value)} />
              {isCloze && hasClozeSyntax(front) && (
                <div className="mt-1 rounded bg-app-bg px-2 py-1 text-[11px] text-app-muted">
                  Preview: <span className="text-app-text">{maskClozeFront(front)}</span>
                </div>
              )}
            </label>
            {!isCloze && (
              <label className="block">
                <span className="mb-1 flex items-center justify-between text-xs font-medium text-app-muted">
                  <span>Back (1–8 words)</span>
                  <span className={bWords > 8 ? "font-semibold text-app-amber" : ""}>{bWords}/8w</span>
                </span>
                <textarea className={`${input} min-h-20 text-xs font-medium`} value={back} onChange={(e) => setBack(e.target.value)} />
              </label>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-app-muted">Mechanism pearl (1–2 sentences)</span>
              <textarea
                className={`${input} min-h-16 text-xs`}
                value={pearl}
                placeholder="Pathophysiology, rationale, or memory hook…"
                onChange={(e) => setPearl(e.target.value)}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-app-muted">Look-alike contrast (vs closest mimic)</span>
              <textarea
                className={`${input} min-h-16 text-xs`}
                value={contrast}
                placeholder="Separates this answer from its closest clinical mimic…"
                onChange={(e) => setContrast(e.target.value)}
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-app-muted">Tags (comma-separated)</span>
            <input
              className={`${input} py-1.5 text-xs`}
              value={tagsText}
              placeholder="e.g. Cardiology, Pharmacology"
              onChange={(e) => setTagsText(e.target.value)}
            />
          </label>

          <div className="flex justify-end gap-2 border-t border-app-border pt-3">
            <button type="button" className={btn.secondary} onClick={onClose}>
              Cancel
            </button>
            <button type="button" className={btn.primary} disabled={!canSave || saving} onClick={() => void save()}>
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
