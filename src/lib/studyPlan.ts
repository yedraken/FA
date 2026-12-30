// Study Goals, Exam Countdown & Daily Progress tracking for the Dashboard Command Center.

import type { Attempt } from "./stats";
import type { Exam } from "./types";

const GOAL_KEY = "fa-qbank:study-goal";

export interface StudyGoalConfig {
  /** ISO YYYY-MM-DD target exam date per exam track */
  examDates: Partial<Record<Exam, string>>;
  /** Daily questions target (default 20) */
  dailyTarget: number;
  /** Available study hours per day for adaptive timetable calculation (default 2) */
  dailyStudyHours?: number;
}

export const DEFAULT_STUDY_GOAL: StudyGoalConfig = {
  examDates: {},
  dailyTarget: 20,
  dailyStudyHours: 2,
};

export function loadStudyGoal(): StudyGoalConfig {
  if (typeof window === "undefined") return { ...DEFAULT_STUDY_GOAL, examDates: {} };
  try {
    const raw = window.localStorage.getItem(GOAL_KEY);
    if (!raw) return { ...DEFAULT_STUDY_GOAL, examDates: {} };
    const parsed = JSON.parse(raw) as Partial<StudyGoalConfig>;
    return {
      examDates: parsed.examDates && typeof parsed.examDates === "object" ? { ...parsed.examDates } : {},
      dailyTarget: Math.max(5, Math.min(200, Number(parsed.dailyTarget) || 20)),
      dailyStudyHours: Math.max(0.5, Math.min(12, Number(parsed.dailyStudyHours) || 2)),
    };
  } catch {
    return { ...DEFAULT_STUDY_GOAL, examDates: {} };
  }
}

export function saveStudyGoal(goal: StudyGoalConfig): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GOAL_KEY, JSON.stringify(goal));
  } catch {
    /* ignore */
  }
}

export interface DailyActivityExtras {
  reviewLogs?: readonly { reviewedAt: number }[];
  wardEncounters?: readonly { status: string; updatedAt: number }[];
  faBlocks?: readonly { fa?: { start: number; end: number; completedPages?: number[] }; createdAt: number; updatedAt?: number }[];
}

export interface DailyProgressSummary {
  todayCount: number;
  todayQuestions: number;
  todayReviews: number;
  todayWardCases: number;
  todayFaPages: number;
  dailyTarget: number;
  pctOfGoal: number;
  streakDays: number;
  daysUntilExam: number | null;
}

function localDayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Pure daily goal, streak, and exam countdown computation (credits QBank + optional FSRS reviews, Ward cases, and FA pages). */
export function computeDailyProgress(
  attempts: readonly Attempt[],
  dailyTarget: number,
  examDateIso?: string,
  now = Date.now(),
  extras?: DailyActivityExtras,
): DailyProgressSummary {
  const safeTarget = Math.max(1, dailyTarget || 20);
  const qByDay = new Map<string, number>();
  const activeDays = new Set<string>();
  for (const a of attempts) {
    const k = localDayKey(a.at);
    qByDay.set(k, (qByDay.get(k) ?? 0) + 1);
    activeDays.add(k);
  }

  const revByDay = new Map<string, number>();
  for (const l of extras?.reviewLogs ?? []) {
    if (!l.reviewedAt) continue;
    const k = localDayKey(l.reviewedAt);
    revByDay.set(k, (revByDay.get(k) ?? 0) + 1);
    activeDays.add(k);
  }

  const wardByDay = new Map<string, number>();
  for (const w of extras?.wardEncounters ?? []) {
    if (w.status !== "done" || !w.updatedAt) continue;
    const k = localDayKey(w.updatedAt);
    wardByDay.set(k, (wardByDay.get(k) ?? 0) + 1);
    activeDays.add(k);
  }

  const faPagesByDay = new Map<string, number>();
  for (const b of extras?.faBlocks ?? []) {
    if (!b.fa) continue;
    const pages = b.fa.completedPages?.length ?? 0;
    const ts = b.updatedAt ?? b.createdAt;
    if (pages <= 0 || !ts) continue;
    const k = localDayKey(ts);
    faPagesByDay.set(k, (faPagesByDay.get(k) ?? 0) + pages);
    activeDays.add(k);
  }

  const todayStr = localDayKey(now);
  const todayQuestions = qByDay.get(todayStr) ?? 0;
  const todayReviews = revByDay.get(todayStr) ?? 0;
  const todayWardCases = wardByDay.get(todayStr) ?? 0;
  const todayFaPages = faPagesByDay.get(todayStr) ?? 0;

  // Weighted unified study units: 1 Q = 1 unit, 5 FSRS reviews = 1 unit, 1 Ward case = 3 units, 2 FA pages = 1 unit
  const reviewUnits = Math.floor(todayReviews / 5);
  const wardUnits = todayWardCases * 3;
  const faUnits = todayFaPages > 0 ? Math.max(1, Math.ceil(todayFaPages / 2)) : 0;
  const todayCount = todayQuestions + reviewUnits + wardUnits + faUnits;
  const pctOfGoal = Math.min(100, Math.round((todayCount / safeTarget) * 100));

  // Consecutive active study days ending today (or yesterday if not started today yet)
  let streakDays = 0;
  const cursor = new Date(now);
  cursor.setHours(12, 0, 0, 0);
  if (!activeDays.has(localDayKey(cursor.getTime()))) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (activeDays.has(localDayKey(cursor.getTime()))) {
    streakDays++;
    cursor.setDate(cursor.getDate() - 1);
  }

  let daysUntilExam: number | null = null;
  if (examDateIso && /^\d{4}-\d{2}-\d{2}$/.test(examDateIso)) {
    const [y, m, d] = examDateIso.split("-").map(Number);
    const targetMidnight = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
    const todayMidnight = new Date(now);
    todayMidnight.setHours(0, 0, 0, 0);
    daysUntilExam = Math.ceil((targetMidnight - todayMidnight.getTime()) / 86_400_000);
  }

  return {
    todayCount,
    todayQuestions,
    todayReviews,
    todayWardCases,
    todayFaPages,
    dailyTarget: safeTarget,
    pctOfGoal,
    streakDays,
    daysUntilExam,
  };
}
