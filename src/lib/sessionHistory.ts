// Preserves every retake attempt for a block and supports attempt score comparisons
// without deleting historical sessions or allowing question edits to mutate past scores.

import {
  effectiveCorrectKey,
  type Block,
  type ExamMode,
  type ItemState,
  type Question,
  type Session,
  type SessionAttempt,
  type SessionAttemptScore,
} from "./types";
import { blockSections } from "./examSections";
import { uid } from "./util/id";

/** Compute exam accuracy (omitted = incorrect) and attempted accuracy (answered only) for a set of items. */
export function scoreAttemptItems(
  questionIds: readonly string[],
  items: Record<string, ItemState>,
  questions: Map<string, Question>,
): SessionAttemptScore {
  const total = questionIds.length;
  let answered = 0;
  let correct = 0;
  for (const id of questionIds) {
    const st = items[id];
    const q = questions.get(id);
    if (!q || !st?.selected) continue;
    answered++;
    if (st.selected === effectiveCorrectKey(q, st)) correct++;
  }
  const omitted = Math.max(0, total - answered);
  const examPct = total ? Math.round((correct / total) * 100) : 0;
  const attemptedPct = answered ? Math.round((correct / answered) * 100) : null;
  return { total, answered, correct, omitted, examPct, attemptedPct };
}

/** Snapshot original answer keys and question versions onto items so future regenerations never change history. */
export function snapshotItemsForAttempt(
  items: Record<string, ItemState>,
  questions: Map<string, Question>,
): Record<string, ItemState> {
  const out: Record<string, ItemState> = {};
  for (const [qid, st] of Object.entries(items)) {
    const q = questions.get(qid);
    if (!q) {
      out[qid] = { ...st };
      continue;
    }
    out[qid] = {
      ...st,
      keySnapshot: st.keySnapshot || q.correctChoiceId,
      questionVersion: st.questionVersion ?? q.updatedAt ?? q.createdAt,
    };
  }
  return out;
}

/**
 * Archive the current session into `attemptHistory` and return a fresh in-progress session for a retake.
 * Never deletes prior attempts. If the current session has zero answers and isn't completed, simply resets it
 * while preserving any existing `attemptHistory`.
 */
export function archiveAndRestartSession(
  block: Block,
  current: Session | undefined,
  questions: Map<string, Question>,
  modeOverride?: ExamMode,
  now = Date.now(),
): Session {
  const mode = modeOverride ?? current?.mode ?? block.settings.mode;
  const sections = blockSections(block);
  const sectionRemaining = sections.map((sec) => sec.minutes * 60);
  const priorHistory = [...(current?.attemptHistory ?? [])];

  const hasActivity =
    !!current &&
    (current.status === "completed" ||
      Object.values(current.items).some((st) => !!st.selected || !!st.answeredAt));

  let nextAttemptNumber = current?.attemptNumber ?? 1;

  if (current && hasActivity) {
    const snappedItems = snapshotItemsForAttempt(current.items, questions);
    const archived: SessionAttempt = {
      id: uid("att"),
      attemptNumber: current.attemptNumber ?? priorHistory.length + 1,
      mode: current.mode,
      status: current.status,
      startedAt: current.startedAt,
      completedAt: current.completedAt ?? now,
      items: snappedItems,
      scoreSummary: scoreAttemptItems(block.questionIds, snappedItems, questions),
    };
    priorHistory.push(archived);
    nextAttemptNumber = archived.attemptNumber + 1;
  }

  return {
    blockId: block.id,
    mode,
    status: "in_progress",
    currentIndex: 0,
    startedAt: now,
    attemptNumber: nextAttemptNumber,
    ...(priorHistory.length ? { attemptHistory: priorHistory } : {}),
    section: 0,
    sectionsDone: 0,
    sectionRemaining,
    items: {},
  };
}

export interface AttemptComparisonEntry {
  id: string;
  attemptNumber: number;
  isCurrent: boolean;
  mode: ExamMode;
  status: "in_progress" | "completed";
  startedAt: number;
  completedAt?: number;
  items: Record<string, ItemState>;
  score: SessionAttemptScore;
  /** Change in exam accuracy (percentage points) compared to the immediately preceding attempt */
  deltaExamPct: number | null;
  /** Change in attempted accuracy (percentage points) compared to the immediately preceding attempt */
  deltaAttemptedPct: number | null;
}

/** List all attempts (archived + current) for a block with score comparison deltas. */
export function listBlockAttempts(
  block: Block,
  session: Session | undefined,
  questions: Map<string, Question>,
): AttemptComparisonEntry[] {
  if (!session) return [];
  const entries: AttemptComparisonEntry[] = [];

  for (const h of session.attemptHistory ?? []) {
    const score = scoreAttemptItems(block.questionIds, h.items, questions);
    const prev = entries[entries.length - 1];
    entries.push({
      id: h.id,
      attemptNumber: h.attemptNumber,
      isCurrent: false,
      mode: h.mode,
      status: h.status,
      startedAt: h.startedAt,
      completedAt: h.completedAt,
      items: h.items,
      score,
      deltaExamPct: prev ? score.examPct - prev.score.examPct : null,
      deltaAttemptedPct:
        prev && score.attemptedPct !== null && prev.score.attemptedPct !== null
          ? score.attemptedPct - prev.score.attemptedPct
          : null,
    });
  }

  const currentHasActivity =
    session.status === "completed" ||
    Object.values(session.items).some((st) => !!st.selected || !!st.answeredAt) ||
    entries.length === 0;

  if (currentHasActivity) {
    const score = scoreAttemptItems(block.questionIds, session.items, questions);
    const prev = entries[entries.length - 1];
    entries.push({
      id: "current",
      attemptNumber: session.attemptNumber ?? entries.length + 1,
      isCurrent: true,
      mode: session.mode,
      status: session.status,
      startedAt: session.startedAt,
      completedAt: session.completedAt,
      items: session.items,
      score,
      deltaExamPct: prev ? score.examPct - prev.score.examPct : null,
      deltaAttemptedPct:
        prev && score.attemptedPct !== null && prev.score.attemptedPct !== null
          ? score.attemptedPct - prev.score.attemptedPct
          : null,
    });
  }

  return entries;
}
