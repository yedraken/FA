// Study Goals, Exam Countdown & Daily Progress tracking for the Dashboard Command Center.

import type { Attempt } from "./stats";
import type { Exam } from "./types";

const GOAL_KEY = "fa-qbank:study-goal";

export interface StudyGoalConfig {
  /** ISO YYYY-MM-DD target exam date per exam track */
  examDates: Partial<Record<Exam, string>>;
  /** Daily questions target (default 20) */
  dailyTarget: number;
}

export const DEFAULT_STUDY_GOAL: StudyGoalConfig = {
  examDates: {},
  dailyTarget: 20,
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

export interface DailyProgressSummary {
  todayCount: number;
  dailyTarget: number;
  pctOfGoal: number;
  streakDays: number;
  daysUntilExam: number | null;
}

function localDayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Pure daily goal, streak, and exam countdown computation. */
export function computeDailyProgress(
  attempts: readonly Attempt[],
  dailyTarget: number,
  examDateIso?: string,
  now = Date.now(),
): DailyProgressSummary {
  const safeTarget = Math.max(1, dailyTarget || 20);
  const byDay = new Map<string, number>();
  for (const a of attempts) {
    const k = localDayKey(a.at);
    byDay.set(k, (byDay.get(k) ?? 0) + 1);
  }

  const todayStr = localDayKey(now);
  const todayCount = byDay.get(todayStr) ?? 0;
  const pctOfGoal = Math.min(100, Math.round((todayCount / safeTarget) * 100));

  // Consecutive active study days ending today (or yesterday if not started today yet)
  let streakDays = 0;
  const cursor = new Date(now);
  cursor.setHours(12, 0, 0, 0);
  if (!byDay.has(localDayKey(cursor.getTime()))) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (byDay.has(localDayKey(cursor.getTime()))) {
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
    dailyTarget: safeTarget,
    pctOfGoal,
    streakDays,
    daysUntilExam,
  };
}
