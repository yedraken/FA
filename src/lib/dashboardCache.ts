// Indexed queries and cached summaries for the dashboard so larger libraries do not
// re-read or recompute entire collections on every tab switch or render.

import { getAll, getByIndexRange, getDbMutationEpoch, listPdfDocs, mediaCount } from "./db/qbankDb";
import { loadStudy, planStudy, type Plan } from "./planner";
import { buildAttempts, summarize, summarizeSrs, type Attempt, type SrsSummary, type StatsSummary } from "./stats";
import { computeDailyProgress, type DailyProgressSummary, type StudyGoalConfig } from "./studyPlan";
import { dueAtomicFlashcards } from "./srs/deck";
import { examOf, type Block, type Exam, type PdfDoc, type Question, type ReviewLog, type Session } from "./types";
import type { WardEncounter } from "./ward/types";

export interface DashboardSnapshot {
  exam: Exam;
  epoch: number;
  computedAt: number;
  blocks: Block[];
  examBlocks: Block[];
  sessions: Map<string, Session>;
  questions: Map<string, Question>;
  examAttempts: Attempt[];
  allAttemptsCount: number;
  allReviewLogsCount: number;
  stats: StatsSummary;
  srs: SrsSummary;
  daily: DailyProgressSummary;
  scopedPlan: Plan;
  scopedLogs: ReviewLog[];
  scopedWard: WardEncounter[];
  faRecall: [number, number];
  dueFlashcards: number;
  pdfDocs: Omit<PdfDoc, "blob">[];
  pdfCount: number;
  mediaCount: number;
}

/** Lightweight serializable summary persisted in localStorage for instant first paint before IDB resolves. */
export interface CachedDashboardPreview {
  exam: Exam;
  savedAt: number;
  dayKey: string;
  firstAttemptPct: number | null;
  weeklyDeltaPct: number | null;
  retentionPct: number | null;
  dueToday: number;
  streakDays: number;
  daysUntilExam: number | null;
  todayCount: number;
  dailyTarget: number;
  pctOfGoal: number;
  topTopicTitle?: string;
  topTopicSystem?: string;
  systemMastery: { key: string; pct: number; total: number }[];
}

const PREVIEW_PREFIX = "fa-qbank:dash-preview:v1:";

type LoadedStudy = Awaited<ReturnType<typeof loadStudy>>;

let cachedStudy: { epoch: number; promise: Promise<LoadedStudy> } | null = null;
const snapshotCache = new Map<string, DashboardSnapshot>();

function localDayKey(ts = Date.now()): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function invalidateDashboardCache(): void {
  cachedStudy = null;
  snapshotCache.clear();
}

/** Load study collections with automatic epoch-based deduplication/caching. */
export async function loadStudyCached(): Promise<LoadedStudy> {
  const epoch = getDbMutationEpoch();
  if (cachedStudy && cachedStudy.epoch === epoch) {
    return cachedStudy.promise;
  }
  const promise = loadStudy();
  cachedStudy = { epoch, promise };
  try {
    return await promise;
  } catch (e) {
    if (cachedStudy?.promise === promise) cachedStudy = null;
    throw e;
  }
}

/** Fast indexed count of due cards without scanning all flashcards/questions. */
export async function countDueCardsIndexed(now = Date.now()): Promise<number> {
  if (typeof IDBKeyRange === "undefined") {
    const all = await getAll("cards");
    return all.filter((c) => !c.suspended && c.due <= now).length;
  }
  const due = await getByIndexRange("cards", "due", IDBKeyRange.upperBound(now));
  return due.filter((c) => !c.suspended).length;
}

/** Fast indexed fetch of recent review logs (last N days) using the reviewedAt index. */
export async function getRecentReviewLogsIndexed(days = 30, now = Date.now()): Promise<ReviewLog[]> {
  const since = now - days * 86_400_000;
  if (typeof IDBKeyRange === "undefined") {
    const all = await getAll("reviewLogs");
    return all.filter((l) => l.reviewedAt >= since);
  }
  return getByIndexRange("reviewLogs", "reviewedAt", IDBKeyRange.lowerBound(since));
}

export function readDashboardPreview(exam: Exam): CachedDashboardPreview | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PREVIEW_PREFIX + exam);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedDashboardPreview;
    if (parsed.exam !== exam || parsed.dayKey !== localDayKey()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeDashboardPreview(snap: DashboardSnapshot): void {
  if (typeof window === "undefined") return;
  try {
    const top = snap.scopedPlan.rows.find((t) => t.tries.length || t.cases.length || t.due.length);
    const weeklyDeltaPct =
      snap.scopedPlan.thisWeek != null && snap.scopedPlan.lastWeek != null
        ? snap.scopedPlan.thisWeek - snap.scopedPlan.lastWeek
        : null;
    const preview: CachedDashboardPreview = {
      exam: snap.exam,
      savedAt: Date.now(),
      dayKey: localDayKey(),
      firstAttemptPct: snap.scopedPlan.first,
      weeklyDeltaPct,
      retentionPct: snap.srs.trueRetention,
      dueToday: snap.dueFlashcards,
      streakDays: snap.daily.streakDays,
      daysUntilExam: snap.daily.daysUntilExam,
      todayCount: snap.daily.todayCount,
      dailyTarget: snap.daily.dailyTarget,
      pctOfGoal: snap.daily.pctOfGoal,
      topTopicTitle: top?.title,
      topTopicSystem: top?.system,
      systemMastery: snap.stats.bySystem.slice(0, 6).map((b) => ({ key: b.key, pct: b.pct, total: b.total })),
    };
    window.localStorage.setItem(PREVIEW_PREFIX + snap.exam, JSON.stringify(preview));
  } catch {
    /* ignore quota errors */
  }
}

/**
 * Build (or return cached) exam-scoped dashboard summary.
 * Automatically invalidates whenever any IndexedDB write increments `dbMutationEpoch`,
 * the exam changes, the day rolls over, or study goal settings change.
 */
export async function loadDashboardSnapshot(
  exam: Exam,
  goal: StudyGoalConfig,
  now = Date.now(),
): Promise<DashboardSnapshot> {
  const epoch = getDbMutationEpoch();
  const cacheKey = `${exam}|${epoch}|${localDayKey(now)}|${goal.dailyTarget}|${goal.examDates[exam] ?? ""}`;
  const hit = snapshotCache.get(cacheKey);
  if (hit) return hit;

  const [study, pdfDocs, mCount] = await Promise.all([
    loadStudyCached(),
    listPdfDocs(),
    mediaCount(),
  ]);

  const sortedBlocks = [...study.blocks].sort((x, y) => y.createdAt - x.createdAt);
  const examBlocks = sortedBlocks.filter((b) => examOf(b) === exam);
  const sessions = new Map(study.sessions.map((x) => [x.blockId, x]));
  const questions = new Map(study.questions.map((x) => [x.id, x]));
  const scopedPlan = planStudy(study, exam, now);
  const allAttempts = buildAttempts(study.sessions, questions);
  const examAttempts = scopedPlan.attempts;
  const stats = summarize(examAttempts, scopedPlan.sessions, 30, examBlocks);
  const srs = summarizeSrs(scopedPlan.cards, scopedPlan.logs, now);

  // Exam-scoped daily progress: uses ONLY scoped reviewLogs, scoped wardEncounters, and exam faBlocks!
  const daily = computeDailyProgress(examAttempts, goal.dailyTarget, goal.examDates[exam], now, {
    reviewLogs: scopedPlan.logs,
    wardEncounters: scopedPlan.ward,
    faBlocks: examBlocks.filter((b) => !!b.fa),
  });

  const faIds = new Set(examBlocks.filter((x) => x.fa).flatMap((x) => x.questionIds));
  const faReviews = scopedPlan.logs.filter((l) => faIds.has(l.questionId));
  const faRecall: [number, number] = [faReviews.filter((l) => l.rating >= 3).length, faReviews.length];
  const dueFlashcards = dueAtomicFlashcards(scopedPlan.cards, now).length;

  const snap: DashboardSnapshot = {
    exam,
    epoch,
    computedAt: now,
    blocks: sortedBlocks,
    examBlocks,
    sessions,
    questions,
    examAttempts,
    allAttemptsCount: allAttempts.length,
    allReviewLogsCount: study.logs.length,
    stats,
    srs,
    daily,
    scopedPlan,
    scopedLogs: scopedPlan.logs,
    scopedWard: scopedPlan.ward,
    faRecall,
    dueFlashcards,
    pdfDocs,
    pdfCount: pdfDocs.length,
    mediaCount: mCount,
  };

  // Bound cache size cleanly
  if (snapshotCache.size > 12) snapshotCache.clear();
  snapshotCache.set(cacheKey, snap);
  writeDashboardPreview(snap);
  return snap;
}
