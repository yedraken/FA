// 4-Dimension Concept Mastery Map: tracks every First Aid / study concept individually across
// Recognition (MCQ cue-assisted), Recall (active FSRS retrieval), Application (clinical vignettes & Ward),
// and Retention (delayed long-term recall >= 7 days or retests).

import { conceptId } from "../conceptStore";
import { buildAttempts } from "../stats";
import {
  examOf,
  type Exam,
  type Flashcard,
  type Question,
  type ReviewLog,
  type Session,
  type SourceRef,
  type SrsCard,
} from "../types";
import type { WardEncounter } from "../ward/types";

export type MasteryStage = "untested" | "novice" | "recognising" | "applying" | "mastered" | "fading";

export interface ConceptMasteryEntry {
  conceptId: string;
  title: string;
  system: string;
  exam: Exam;
  /** Recognition: MCQ performance on foundation/standard items (0..100 or null if untested) */
  recognition: number | null;
  /** Recall: active memory retrieval from FSRS flashcard/question reviews (0..100 or null) */
  recall: number | null;
  /** Application: 2nd/3rd-order UWorld vignettes, Step 2 clinical tasks, and Ward simulations (0..100 or null) */
  application: number | null;
  /** Retention: delayed recall >= 7 days after prior review or delayed retest (0..100 or null) */
  retention: number | null;
  /** Weighted composite mastery score (0..100) */
  masteryPct: number;
  stage: MasteryStage;
  totalAttempts: number;
  uniqueQuestions: number;
  highConfidenceErrors: number;
  dueCards: number;
  lastPractisedAt?: number;
  sourceRef?: SourceRef;
}

function avgPct(values: number[]): number | null {
  if (!values.length) return null;
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100);
}

export function buildConceptMasteryMap(opts: {
  questions: readonly Question[];
  sessions: readonly Session[];
  cards: readonly SrsCard[];
  logs: readonly ReviewLog[];
  flashcards: readonly Flashcard[];
  ward: readonly WardEncounter[];
  exam?: Exam | "all";
  now?: number;
}): ConceptMasteryEntry[] {
  const now = opts.now ?? Date.now();
  const examFilter = opts.exam ?? "all";
  const scopedQuestions = opts.questions.filter((q) => examFilter === "all" || examOf(q) === examFilter);
  const qById = new Map(scopedQuestions.map((q) => [q.id, q]));
  const attempts = buildAttempts([...opts.sessions], qById);
  const fcById = new Map(opts.flashcards.map((f) => [f.id, f]));

  interface Acc {
    conceptId: string;
    title: string;
    system: string;
    exam: Exam;
    recognition: number[];
    recall: number[];
    application: number[];
    retention: number[];
    uniqueQIds: Set<string>;
    totalAttempts: number;
    highConfidenceErrors: number;
    dueCards: number;
    lastPractisedAt?: number;
    sourceRef?: SourceRef;
  }

  const map = new Map<string, Acc>();
  const ensure = (cid: string, title: string, system: string, exam: Exam, ref?: SourceRef): Acc => {
    let entry = map.get(cid);
    if (!entry) {
      entry = {
        conceptId: cid,
        title,
        system,
        exam,
        recognition: [],
        recall: [],
        application: [],
        retention: [],
        uniqueQIds: new Set(),
        totalAttempts: 0,
        highConfidenceErrors: 0,
        dueCards: 0,
        sourceRef: ref,
      };
      map.set(cid, entry);
    } else if (!entry.sourceRef && ref?.docId) {
      entry.sourceRef = ref;
    }
    return entry;
  };

  for (const q of scopedQuestions) {
    const cid = conceptId(q);
    const title = (q.origin === "imported" && q.explanation.faFactTag) || q.sourceFact.title || q.system;
    ensure(cid, title, q.system, examOf(q), q.sourceFact.ref);
  }

  for (const a of attempts) {
    const cid = conceptId(a.q);
    const title = (a.q.origin === "imported" && a.q.explanation.faFactTag) || a.q.sourceFact.title || a.q.system;
    const acc = ensure(cid, title, a.q.system, examOf(a.q), a.q.sourceFact.ref);
    acc.totalAttempts++;
    acc.uniqueQIds.add(a.questionId);
    acc.lastPractisedAt = Math.max(acc.lastPractisedAt ?? 0, a.at);
    if (!a.correct && a.confidence === "high") acc.highConfidenceErrors++;

    const score = a.correct ? 1 : 0;
    // Recognition: direct/foundation/free120/single-step recognition
    const isApplied = a.q.style === "uworld" || !!a.q.physicianTask || a.q.format === "ehr" || a.q.format === "experimental";
    acc.recognition.push(score);
    if (isApplied) acc.application.push(score);
    if (a.attemptNumber && a.attemptNumber > 1) {
      // Repeat attempt on a later date contributes to retention if >= 3 days after creation
      if (a.at - a.q.createdAt >= 3 * 86_400_000) acc.retention.push(score);
    }
  }

  // Ward clinical encounters strongly measure Application
  for (const w of opts.ward) {
    if (examFilter !== "all" && w.exam !== examFilter) continue;
    if (w.status !== "done" || !w.evaluation) continue;
    const linkedQ = w.questionId ? qById.get(w.questionId) : undefined;
    const cid = linkedQ ? conceptId(linkedQ) : conceptId(w);
    const acc = ensure(cid, w.topic || linkedQ?.sourceFact.title || w.system, w.system, w.exam, linkedQ?.sourceFact.ref);
    acc.application.push(Math.max(0, Math.min(1, w.evaluation.score / 100)));
    acc.lastPractisedAt = Math.max(acc.lastPractisedAt ?? 0, w.updatedAt);
  }

  // Map SRS cards to concepts for due count & recall/retention logs
  const cardToConcept = new Map<string, string>();
  for (const c of opts.cards) {
    const fc = c.flashcardId ? fcById.get(c.flashcardId) : undefined;
    const q = qById.get(c.questionId || fc?.questionId || "");
    if (examFilter !== "all") {
      const owner = q ? examOf(q) : fc?.exam;
      if (owner && owner !== examFilter) continue;
    }
    const cid = q ? conceptId(q) : fc ? conceptId(fc) : null;
    if (!cid) continue;
    cardToConcept.set(c.id, cid);
    const acc = ensure(
      cid,
      q?.sourceFact.title || fc?.topic || "Concept",
      q?.system || fc?.system || "Multisystem",
      q ? examOf(q) : fc?.exam ?? "step1",
      q?.sourceFact.ref ?? fc?.sourceRef,
    );
    if (!c.suspended && c.due <= now) acc.dueCards++;
  }

  for (const l of opts.logs) {
    const cid = cardToConcept.get(l.cardId);
    if (!cid) continue;
    const acc = map.get(cid);
    if (!acc) continue;
    const pass = l.rating >= 3 ? 1 : 0;
    acc.recall.push(pass);
    if (l.elapsedDays >= 7 || l.stateBefore === "review") {
      acc.retention.push(pass);
    }
    acc.lastPractisedAt = Math.max(acc.lastPractisedAt ?? 0, l.reviewedAt);
  }

  const out: ConceptMasteryEntry[] = [];
  for (const acc of map.values()) {
    const recognition = avgPct(acc.recognition);
    const recall = avgPct(acc.recall);
    const application = avgPct(acc.application);
    const retention = avgPct(acc.retention);

    const dims = [
      { v: recognition, w: 0.2 },
      { v: recall, w: 0.25 },
      { v: application, w: 0.3 },
      { v: retention, w: 0.25 },
    ].filter((d): d is { v: number; w: number } => d.v !== null);

    const weightSum = dims.reduce((s, d) => s + d.w, 0);
    const masteryPct = weightSum > 0 ? Math.round(dims.reduce((s, d) => s + d.v * d.w, 0) / weightSum) : 0;

    let stage: MasteryStage = "untested";
    if (dims.length === 0) {
      stage = "untested";
    } else if (retention !== null && retention < 65 && (recognition ?? 0) >= 70) {
      stage = "fading";
    } else if (masteryPct >= 82 && (application === null || application >= 75) && (retention === null || retention >= 75)) {
      stage = "mastered";
    } else if (application !== null && application >= 65) {
      stage = "applying";
    } else if (recognition !== null && recognition >= 60) {
      stage = "recognising";
    } else {
      stage = "novice";
    }

    out.push({
      conceptId: acc.conceptId,
      title: acc.title,
      system: acc.system,
      exam: acc.exam,
      recognition,
      recall,
      application,
      retention,
      masteryPct,
      stage,
      totalAttempts: acc.totalAttempts,
      uniqueQuestions: acc.uniqueQIds.size,
      highConfidenceErrors: acc.highConfidenceErrors,
      dueCards: acc.dueCards,
      lastPractisedAt: acc.lastPractisedAt,
      sourceRef: acc.sourceRef,
    });
  }

  // Weakest tested concepts first, then fading, then untested
  const stageRank: Record<MasteryStage, number> = {
    novice: 0,
    fading: 1,
    recognising: 2,
    applying: 3,
    mastered: 4,
    untested: 5,
  };
  return out.sort(
    (a, b) =>
      stageRank[a.stage] - stageRank[b.stage] ||
      a.masteryPct - b.masteryPct ||
      b.highConfidenceErrors - a.highConfidenceErrors ||
      b.dueCards - a.dueCards,
  );
}
