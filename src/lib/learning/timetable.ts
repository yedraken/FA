// Adaptive Exam Countdown & Timetable: builds a daily study schedule from exam date,
// available daily study hours, remaining syllabus/questions, weak concepts, and overdue reviews,
// automatically rescheduling missed days across the remaining calendar.

import type { Topic } from "../planner";
import type { Attempt } from "../stats";

export interface TimetableDay {
  dateIso: string;
  label: string;
  isToday: boolean;
  isCatchUp: boolean;
  questionsTarget: number;
  reviewsTarget: number;
  estimatedMinutes: number;
  focusTopic: string;
  focusSystem: string;
  focusHref?: string;
}

export interface AdaptiveTimetable {
  daysRemaining: number | null;
  dailyStudyHours: number;
  missedDaysLastWeek: number;
  overdueReviews: number;
  remainingQuestions: number;
  rescheduledNotice: string | null;
  paceStatus: "on_track" | "behind" | "ahead" | "no_date";
  recommendedDailyQuestions: number;
  recommendedDailyMinutes: number;
  schedule: TimetableDay[];
}

function dayIso(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function shortDayLabel(ts: number, idx: number): string {
  if (idx === 0) return "Today";
  if (idx === 1) return "Tomorrow";
  return new Date(ts).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

export function buildAdaptiveTimetable(opts: {
  examDateIso?: string;
  dailyStudyHours?: number;
  dailyQuestionGoal: number;
  totalQuestions: number;
  answeredUniqueQuestions: number;
  dueCardsCount: number;
  overdueCardsCount: number;
  weakTopics: readonly Pick<Topic, "title" | "system" | "key" | "exam" | "action">[];
  recentAttempts: readonly Attempt[];
  now?: number;
}): AdaptiveTimetable {
  const now = opts.now ?? Date.now();
  const dailyStudyHours = Math.max(0.5, Math.min(12, opts.dailyStudyHours ?? 2));
  const remainingQuestions = Math.max(0, opts.totalQuestions - opts.answeredUniqueQuestions);

  let daysRemaining: number | null = null;
  if (opts.examDateIso && /^\d{4}-\d{2}-\d{2}$/.test(opts.examDateIso)) {
    const [y, m, d] = opts.examDateIso.split("-").map(Number);
    const targetMidnight = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
    const todayMidnight = new Date(now);
    todayMidnight.setHours(0, 0, 0, 0);
    daysRemaining = Math.ceil((targetMidnight - todayMidnight.getTime()) / 86_400_000);
  }

  // Count missed days over the preceding 6 full calendar days (excluding today so morning users aren't penalized)
  const activeDays = new Set(opts.recentAttempts.map((a) => dayIso(a.at)));
  let missedDaysLastWeek = 0;
  for (let back = 1; back <= 6; back++) {
    const k = dayIso(now - back * 86_400_000);
    if (!activeDays.has(k)) missedDaysLastWeek++;
  }
  // Only count missed days as needing rescheduling if the user has started studying at least once
  const hasPriorHistory = opts.recentAttempts.length > 0;
  const effectiveMissed = hasPriorHistory ? Math.min(missedDaysLastWeek, 4) : 0;

  // Max questions feasible within available study hours (~2.5 min/Q with review + ~0.4 min/flashcard)
  const availableMin = Math.round(dailyStudyHours * 60);
  const maxQPerDay = Math.max(5, Math.floor((availableMin * 0.72) / 2.5));

  const effectiveDays = daysRemaining !== null ? Math.max(1, daysRemaining) : 14;
  const rawNeededPerDay = remainingQuestions > 0 ? Math.ceil(remainingQuestions / effectiveDays) : opts.dailyQuestionGoal;
  const catchUpBonus = effectiveMissed > 0 ? Math.ceil((effectiveMissed * Math.min(opts.dailyQuestionGoal, 20)) / Math.min(7, effectiveDays)) : 0;
  const recommendedDailyQuestions = Math.max(
    5,
    Math.min(maxQPerDay, Math.max(opts.dailyQuestionGoal, rawNeededPerDay) + catchUpBonus),
  );

  // Spread overdue FSRS cards over 3 days so the user isn't buried in a single wall
  const spreadOverdue = Math.ceil(opts.overdueCardsCount / 3);
  const baseReviews = Math.max(0, opts.dueCardsCount - opts.overdueCardsCount);

  let paceStatus: AdaptiveTimetable["paceStatus"] = "no_date";
  if (daysRemaining !== null) {
    if (daysRemaining <= 0) paceStatus = "behind";
    else if (rawNeededPerDay > maxQPerDay || effectiveMissed >= 2) paceStatus = "behind";
    else if (remainingQuestions === 0 || rawNeededPerDay < opts.dailyQuestionGoal * 0.75) paceStatus = "ahead";
    else paceStatus = "on_track";
  }

  const rescheduledNotice =
    effectiveMissed > 0
      ? `Rescheduled ${effectiveMissed} missed day${effectiveMissed === 1 ? "" : "s"} (+${catchUpBonus} Q/day) and spread ${opts.overdueCardsCount} overdue review${opts.overdueCardsCount === 1 ? "" : "s"} across the next 3 days.`
      : opts.overdueCardsCount >= 10
        ? `Spread ${opts.overdueCardsCount} overdue reviews across the next 3 days to keep daily sessions sustainable.`
        : null;

  const scheduleDays = Math.min(7, effectiveDays);
  const topics = opts.weakTopics.length
    ? opts.weakTopics
    : [{ title: "Mixed high-yield review", system: "Multisystem", key: "", exam: "step1" as const, action: "apply" as const }];

  const schedule: TimetableDay[] = [];
  for (let i = 0; i < scheduleDays; i++) {
    const ts = now + i * 86_400_000;
    const topic = topics[i % topics.length];
    const isCatchUp = i < 3 && (effectiveMissed > 0 || opts.overdueCardsCount >= 10);
    const reviewsTarget = i === 0 ? Math.min(60, baseReviews + spreadOverdue) : i < 3 ? Math.min(50, Math.round(baseReviews * 0.5) + spreadOverdue) : Math.max(8, Math.round(baseReviews * 0.4));
    const qTarget = isCatchUp ? recommendedDailyQuestions : Math.max(5, Math.min(maxQPerDay, Math.max(opts.dailyQuestionGoal, rawNeededPerDay)));
    const estMin = Math.min(availableMin, Math.round(qTarget * 2.2 + reviewsTarget * 0.45));
    schedule.push({
      dateIso: dayIso(ts),
      label: shortDayLabel(ts, i),
      isToday: i === 0,
      isCatchUp,
      questionsTarget: qTarget,
      reviewsTarget,
      estimatedMinutes: Math.max(10, estMin),
      focusTopic: topic.title,
      focusSystem: topic.system,
      ...(topic.key
        ? { focusHref: `/focus/?exam=${topic.exam}&topic=${encodeURIComponent(topic.key)}&mode=${topic.action}` }
        : {}),
    });
  }

  return {
    daysRemaining,
    dailyStudyHours,
    missedDaysLastWeek: effectiveMissed,
    overdueReviews: opts.overdueCardsCount,
    remainingQuestions,
    rescheduledNotice,
    paceStatus,
    recommendedDailyQuestions,
    recommendedDailyMinutes: schedule[0]?.estimatedMinutes ?? Math.round(dailyStudyHours * 60),
    schedule,
  };
}
