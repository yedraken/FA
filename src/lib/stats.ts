// Performance analytics from sessions (+ FSRS review logs). Pure functions over loaded data.

import { effectiveCorrectKey, FACT_KIND_META, MISS_REASON_META, type Block, type ItemState, type MissReason, type Question, type ReviewLog, type Session, type SrsCard } from "./types";
import { TASK_SHORT } from "./data/step2Blueprint";

export interface Attempt {
  questionId: string;
  blockId: string;
  correct: boolean;
  timeMs: number;
  at: number;
  q: Question;
  selected?: string;
  confidence?: "low"|"medium"|"high";
  missReason?: MissReason;
  attemptNumber?: number;
  keySnapshot?: string;
  questionVersion?: number;
  questionUpdatedSinceAttempt?: boolean;
}

function collectAttemptItems(
  blockId: string,
  attemptNumber: number,
  items: Record<string, ItemState>,
  questions: Map<string, Question>,
  out: Attempt[],
): void {
  for (const [qid, st] of Object.entries(items)) {
    const q = questions.get(qid);
    if (!q || !st.answeredAt || !st.selected) continue;
    const expectedKey = effectiveCorrectKey(q, st);
    const currentVersion = q.updatedAt ?? q.createdAt;
    const questionUpdatedSinceAttempt =
      (!!st.keySnapshot && st.keySnapshot !== q.correctChoiceId) ||
      (!!st.questionVersion && currentVersion > st.questionVersion);
    out.push({
      questionId: qid,
      blockId,
      correct: st.selected === expectedKey,
      timeMs: st.timeSpentMs,
      at: st.answeredAt,
      q,
      selected: st.selected,
      confidence: st.confidence,
      missReason: st.missReason,
      attemptNumber,
      keySnapshot: st.keySnapshot,
      questionVersion: st.questionVersion,
      questionUpdatedSinceAttempt,
    });
  }
}

export function buildAttempts(sessions: Session[], questions: Map<string, Question>): Attempt[] {
  const out: Attempt[] = [];
  for (const s of sessions) {
    for (const hist of s.attemptHistory ?? []) {
      collectAttemptItems(s.blockId, hist.attemptNumber, hist.items, questions, out);
    }
    collectAttemptItems(s.blockId, s.attemptNumber ?? (s.attemptHistory?.length ?? 0) + 1, s.items, questions, out);
  }
  return out.sort((a, b) => a.at - b.at);
}

export interface Bucket {
  key: string;
  total: number;
  correct: number;
  pct: number;
  avgTimeSec: number;
}

function bucketize(attempts: Attempt[], keyFn: (a: Attempt) => string): Bucket[] {
  const m = new Map<string, { total: number; correct: number; time: number }>();
  for (const a of attempts) {
    const k = keyFn(a);
    const b = m.get(k) ?? { total: 0, correct: 0, time: 0 };
    b.total++;
    if (a.correct) b.correct++;
    b.time += a.timeMs;
    m.set(k, b);
  }
  return [...m.entries()].map(([key, b]) => ({
    key,
    total: b.total,
    correct: b.correct,
    pct: b.total ? Math.round((b.correct / b.total) * 100) : 0,
    avgTimeSec: b.total ? Math.round(b.time / b.total / 1000) : 0,
  }));
}

/** Weakness score: Bayesian-shrunk error rate so 0/1 doesn't outrank 3/10. */
export function weakness(b: Bucket, prior = 0.65, weight = 3): number {
  const acc = (b.correct + prior * weight) / (b.total + weight);
  return 1 - acc;
}

export interface MissReasonBucket {
  reason: MissReason;
  label: string;
  tip: string;
  count: number;
  pct: number;
}

export interface StatsSummary {
  totalAnswered: number;
  totalCorrect: number;
  /** Attempted accuracy: correct / answered (excludes omitted questions) */
  pct: number;
  /** Explicit alias for attempted accuracy: correct / answered */
  attemptedPct: number;
  /** Count of omitted questions across completed block attempts */
  totalOmitted: number;
  /** Total questions scored in exam mode (answered + omitted in completed attempts) */
  examTotal: number;
  /** Exam accuracy: correct / (answered + omitted) — matches NBME/USMLE exam reports */
  examPct: number;
  avgTimeSec: number;
  bySystem: Bucket[];
  byYield: Bucket[];
  byGranularity: Bucket[];
  byStyle: Bucket[];
  byFormat: Bucket[];
  byTask: Bucket[];
  byDiscipline: Bucket[];
  byMissReason: MissReasonBucket[];
  weakestTopics: (Bucket & { system: string; yieldTag: string; lastMissed?: number })[];
  daily: { day: string; total: number; pct: number }[];
  blocksCompleted: number;
}

export const FORMAT_LABEL: Record<string, string> = {
  vignette: "Standard vignette",
  ehr: "EHR chart",
  arrow: "Arrow table",
  experimental: "Experimental",
  abstract: "Drug ad / abstract set",
  msra_sba: "MSRA SBA",
  msra_emq: "MSRA EMQ",
};

const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function summarize(attempts: Attempt[], sessions: Session[], days = 30, blocks?: readonly Block[]): StatsSummary {
  const totalCorrect = attempts.filter((a) => a.correct).length;
  const byTopic = bucketize(attempts, (a) => a.q.sourceFact.title);
  const topicMeta = new Map<string, { system: string; yieldTag: string; lastMissed?: number }>();
  for (const a of attempts) {
    const m = topicMeta.get(a.q.sourceFact.title) ?? { system: a.q.system, yieldTag: a.q.yieldTag };
    if (!a.correct) m.lastMissed = Math.max(m.lastMissed ?? 0, a.at);
    topicMeta.set(a.q.sourceFact.title, m);
  }
  const weakestTopics = byTopic
    .filter((b) => b.correct < b.total)
    .map((b) => ({ ...b, ...topicMeta.get(b.key)! }))
    .sort((a, b) => weakness(b) - weakness(a) || (b.lastMissed ?? 0) - (a.lastMissed ?? 0));

  const since = Date.now() - days * 86_400_000;
  const daily = bucketize(
    attempts.filter((a) => a.at >= since),
    (a) => dayKey(a.at),
  )
    .map((b) => ({ day: b.key, total: b.total, pct: b.pct }))
    .sort((a, b) => a.day.localeCompare(b.day));

  const taggedMisses = attempts.filter((a) => !a.correct && a.missReason);
  const missCounts = new Map<MissReason, number>();
  for (const a of taggedMisses) {
    missCounts.set(a.missReason!, (missCounts.get(a.missReason!) ?? 0) + 1);
  }
  const byMissReason: MissReasonBucket[] = ([...missCounts.entries()] as [MissReason, number][])
    .sort((a, b) => b[1] - a[1])
    .map(([reason, count]) => ({
      reason,
      label: MISS_REASON_META[reason].label,
      tip: MISS_REASON_META[reason].tip,
      count,
      pct: taggedMisses.length ? Math.round((count / taggedMisses.length) * 100) : 0,
    }));

  // Compute omitted items across completed sessions and completed archived attempts
  const blockMap = blocks ? new Map(blocks.map((b) => [b.id, b])) : null;
  let totalOmitted = 0;
  let blocksCompleted = 0;
  for (const s of sessions) {
    const b = blockMap?.get(s.blockId);
    for (const hist of s.attemptHistory ?? []) {
      if (hist.status === "completed") {
        blocksCompleted++;
        if (b) {
          for (const qid of b.questionIds) {
            if (!hist.items[qid]?.selected) totalOmitted++;
          }
        } else if (hist.scoreSummary) {
          totalOmitted += hist.scoreSummary.omitted;
        }
      }
    }
    if (s.status === "completed") {
      blocksCompleted++;
      if (b) {
        for (const qid of b.questionIds) {
          if (!s.items[qid]?.selected) totalOmitted++;
        }
      } else {
        for (const st of Object.values(s.items)) {
          if (!st.selected) totalOmitted++;
        }
      }
    }
  }

  const attemptedPct = attempts.length ? Math.round((totalCorrect / attempts.length) * 100) : 0;
  const examTotal = attempts.length + totalOmitted;
  const examPct = examTotal ? Math.round((totalCorrect / examTotal) * 100) : 0;

  const sortWeak = (xs: Bucket[]) => xs.sort((a, b) => weakness(b) - weakness(a));
  return {
    totalAnswered: attempts.length,
    totalCorrect,
    pct: attemptedPct,
    attemptedPct,
    totalOmitted,
    examTotal,
    examPct,
    avgTimeSec: attempts.length ? Math.round(attempts.reduce((s, a) => s + a.timeMs, 0) / attempts.length / 1000) : 0,
    bySystem: sortWeak(bucketize(attempts, (a) => a.q.system)),
    byYield: sortWeak(bucketize(attempts, (a) => a.q.yieldTag)),
    byGranularity: bucketize(attempts, (a) => (a.q.granularity === "niche_pearl" ? "Niche FA pearls" : a.q.granularity === "big_concept" ? "Core mechanisms" : FACT_KIND_META[a.q.granularity]?.label ?? a.q.granularity)),
    byTask: sortWeak(bucketize(attempts.filter((a) => a.q.physicianTask), (a) => TASK_SHORT[a.q.physicianTask!])),
    byDiscipline: sortWeak(bucketize(attempts.filter((a) => a.q.discipline), (a) => a.q.discipline!)),
    byStyle: bucketize(attempts, (a) => (a.q.style === "uworld" ? "UWorld 3rd-order" : "Free 120")),
    byFormat: bucketize(attempts, (a) => FORMAT_LABEL[a.q.format] ?? a.q.format),
    byMissReason,
    weakestTopics,
    daily,
    blocksCompleted,
  };
}

export interface SrsSummary {
  total: number;
  dueNow: number;
  dueToday: number;
  byState: Record<SrsCard["state"], number>;
  reviewsToday: number;
  /** Share of mature (review-state) reviews not rated Again, last 30 days */
  trueRetention: number | null;
  forecast: { day: string; due: number }[];
}

export function summarizeSrs(cards: SrsCard[], logs: ReviewLog[], now = Date.now()): SrsSummary {
  const endOfDay = new Date(now);
  endOfDay.setHours(23, 59, 59, 999);
  const active = cards.filter((c) => !c.suspended);
  const byState = { new: 0, learning: 0, review: 0, relearning: 0 } as Record<SrsCard["state"], number>;
  for (const c of active) byState[c.state]++;
  const today = dayKey(now);
  const recent = logs.filter((l) => l.reviewedAt >= now - 30 * 86_400_000 && l.stateBefore === "review");
  const forecast: { day: string; due: number }[] = [];
  for (let i = 0; i < 14; i++) {
    const d = new Date(endOfDay.getTime() + i * 86_400_000);
    const start = d.getTime() - 86_400_000;
    forecast.push({ day: dayKey(d.getTime()), due: active.filter((c) => (i === 0 ? c.due <= d.getTime() : c.due > start && c.due <= d.getTime())).length });
  }
  return {
    total: active.length,
    dueNow: active.filter((c) => c.due <= now).length,
    dueToday: active.filter((c) => c.due <= endOfDay.getTime()).length,
    byState,
    reviewsToday: logs.filter((l) => dayKey(l.reviewedAt) === today).length,
    trueRetention: recent.length ? Math.round((recent.filter((l) => l.rating > 1).length / recent.length) * 100) : null,
    forecast,
  };
}

export function blockScore(
  block: Block,
  session: Session | undefined,
  questions: Map<string, Question>,
): { answered: number; correct: number; total: number; omitted: number; examPct: number; attemptedPct: number | null } {
  let answered = 0;
  let correct = 0;
  for (const id of block.questionIds) {
    const st = session?.items[id];
    const q = questions.get(id);
    if (!st?.answeredAt || !st.selected || !q) continue;
    answered++;
    if (st.selected === effectiveCorrectKey(q, st)) correct++;
  }
  const total = block.questionIds.length;
  const omitted = Math.max(0, total - answered);
  const examPct = total ? Math.round((correct / total) * 100) : 0;
  const attemptedPct = answered ? Math.round((correct / answered) * 100) : null;
  return { answered, correct, total, omitted, examPct, attemptedPct };
}
