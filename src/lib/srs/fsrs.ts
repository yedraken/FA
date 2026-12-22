// Spaced repetition for the mistakes deck.
//
// Memory model: FSRS-6 (21 weights) — the version Anki ships and py-fsrs implements, with py-fsrs default
// weights. It sits behind the `MemoryModel` interface so an FSRS-7 implementation can replace it without
// touching the scheduler, the review UI or stored cards.

import type { SrsCard, SrsRating, SrsState } from "../types";

export const DAY_MS = 86_400_000;
const MIN_MS = 60_000;

export interface MemoryState {
  stability: number;
  difficulty: number;
}

export interface MemoryModel {
  readonly name: string;
  initial(rating: SrsRating): MemoryState;
  /** Probability of recall after `elapsedDays`. */
  retrievability(elapsedDays: number, stability: number): number;
  /** Next memory state; `elapsedDays < 1` means a same-day (short-term) review. */
  next(state: MemoryState, elapsedDays: number, rating: SrsRating): MemoryState;
  /** Interval in days at which recall probability falls to `desiredRetention`. */
  intervalDays(stability: number, desiredRetention: number): number;
}

export const FSRS6_DEFAULT_WEIGHTS = [
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629,
  1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
];

const S_MIN = 0.001;
const S_MAX = 36500;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function createFsrs6(w: number[] = FSRS6_DEFAULT_WEIGHTS): MemoryModel {
  if (w.length !== 21) throw new Error(`FSRS-6 needs 21 weights, got ${w.length}`);
  const decay = -w[20];
  const factor = Math.pow(0.9, 1 / decay) - 1;

  const d0 = (g: SrsRating) => clamp(w[4] - Math.exp(w[5] * (g - 1)) + 1, 1, 10);

  const nextDifficulty = (d: number, g: SrsRating) => {
    const delta = -w[6] * (g - 3);
    const damped = d + (delta * (10 - d)) / 9; // linear damping
    const reverted = w[7] * d0(4) + (1 - w[7]) * damped; // mean reversion toward D0(Easy)
    return clamp(reverted, 1, 10);
  };

  const retrievability = (t: number, s: number) => Math.pow(1 + (factor * Math.max(0, t)) / s, decay);

  const recallStability = (d: number, s: number, r: number, g: SrsRating) => {
    const hardPenalty = g === 2 ? w[15] : 1;
    const easyBonus = g === 4 ? w[16] : 1;
    return (
      s *
      (1 +
        Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9]) * (Math.exp((1 - r) * w[10]) - 1) * hardPenalty * easyBonus)
    );
  };

  const forgetStability = (d: number, s: number, r: number) => {
    const sf = w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp((1 - r) * w[14]);
    return Math.min(sf, s / Math.exp(w[17] * w[18]));
  };

  const shortTermStability = (s: number, g: SrsRating) => {
    let inc = Math.exp(w[17] * (g - 3 + w[18])) * Math.pow(s, -w[19]);
    if (g >= 3) inc = Math.max(inc, 1);
    return s * inc;
  };

  return {
    name: "FSRS-6",
    initial: (g) => ({ stability: clamp(w[g - 1], S_MIN, S_MAX), difficulty: d0(g) }),
    retrievability,
    next: (state, elapsedDays, g) => {
      const { stability: s, difficulty: d } = state;
      let ns: number;
      if (elapsedDays < 1) ns = shortTermStability(s, g);
      else {
        const r = retrievability(elapsedDays, s);
        ns = g === 1 ? forgetStability(d, s, r) : recallStability(d, s, r, g);
      }
      return { stability: clamp(ns, S_MIN, S_MAX), difficulty: nextDifficulty(d, g) };
    },
    intervalDays: (s, desired) => (s / factor) * (Math.pow(desired, 1 / decay) - 1),
  };
}

// ---------- Scheduler (learning steps + review intervals, py-fsrs style) ----------

export interface SchedulerOptions {
  desiredRetention: number;
  learningStepsMin: number[];
  relearningStepsMin: number[];
  maximumIntervalDays: number;
}

export const DEFAULT_SCHEDULER: SchedulerOptions = {
  desiredRetention: 0.9,
  learningStepsMin: [1, 10],
  relearningStepsMin: [10],
  maximumIntervalDays: 36500,
};

export interface ReviewOutcome {
  card: SrsCard;
  elapsedDays: number;
  scheduledDays: number;
  retrievability?: number;
}

export function newCard(questionId: string, origin: SrsCard["origin"], now: number, missedWith?: string): SrsCard {
  return {
    id: `card_${questionId}`,
    questionId,
    createdAt: now,
    due: now,
    stability: 0,
    difficulty: 0,
    state: "new",
    step: 0,
    reps: 0,
    lapses: 0,
    origin,
    missedWith,
    suspended: false,
  };
}

function reviewInterval(model: MemoryModel, s: number, opts: SchedulerOptions): number {
  const days = Math.round(model.intervalDays(s, opts.desiredRetention));
  return clamp(days, 1, opts.maximumIntervalDays);
}

export function review(
  card: SrsCard,
  rating: SrsRating,
  now: number,
  model: MemoryModel = FSRS6,
  opts: SchedulerOptions = DEFAULT_SCHEDULER,
): ReviewOutcome {
  const elapsedDays = card.lastReview ? Math.max(0, (now - card.lastReview) / DAY_MS) : 0;
  let r: number | undefined;
  let mem: MemoryState;
  if (card.state === "new") mem = model.initial(rating);
  else {
    if (elapsedDays >= 1) r = model.retrievability(elapsedDays, card.stability);
    mem = model.next({ stability: card.stability, difficulty: card.difficulty }, elapsedDays, rating);
  }

  let state: SrsState = card.state === "new" ? "learning" : card.state;
  let step = card.step;
  let lapses = card.lapses;
  let dueMs: number;

  const graduate = () => {
    state = "review";
    step = 0;
    return reviewInterval(model, mem.stability, opts) * DAY_MS;
  };

  if (state === "learning" || state === "relearning") {
    const steps = state === "learning" ? opts.learningStepsMin : opts.relearningStepsMin;
    if (!steps.length || rating === 4) dueMs = graduate();
    else if (rating === 1) {
      step = 0;
      dueMs = steps[0] * MIN_MS;
    } else if (rating === 2) {
      const cur = steps[Math.min(step, steps.length - 1)];
      const hardMin = step === 0 && steps.length >= 2 ? (steps[0] + steps[1]) / 2 : step === 0 ? cur * 1.5 : cur;
      dueMs = hardMin * MIN_MS;
    } else if (step + 1 >= steps.length) dueMs = graduate();
    else {
      step += 1;
      dueMs = steps[step] * MIN_MS;
    }
  } else {
    // review
    if (rating === 1) {
      lapses += 1;
      if (opts.relearningStepsMin.length) {
        state = "relearning";
        step = 0;
        dueMs = opts.relearningStepsMin[0] * MIN_MS;
      } else dueMs = reviewInterval(model, mem.stability, opts) * DAY_MS;
    } else dueMs = reviewInterval(model, mem.stability, opts) * DAY_MS;
  }

  const updated: SrsCard = {
    ...card,
    stability: mem.stability,
    difficulty: mem.difficulty,
    state,
    step,
    lapses,
    reps: card.reps + 1,
    lastReview: now,
    due: now + dueMs,
  };
  return { card: updated, elapsedDays, scheduledDays: dueMs / DAY_MS, retrievability: r };
}

/** Preview the due time for each rating (shown on the rating buttons). */
export function previewIntervals(card: SrsCard, now: number, model: MemoryModel = FSRS6, opts: SchedulerOptions = DEFAULT_SCHEDULER): Record<SrsRating, number> {
  const out = {} as Record<SrsRating, number>;
  for (const g of [1, 2, 3, 4] as SrsRating[]) out[g] = review(card, g, now, model, opts).card.due - now;
  return out;
}

export function formatInterval(ms: number): string {
  const min = ms / MIN_MS;
  if (min < 60) return `${Math.max(1, Math.round(min))}m`;
  const h = min / 60;
  if (h < 24) return `${Math.round(h)}h`;
  const d = ms / DAY_MS;
  if (d < 30) return `${Math.round(d)}d`;
  if (d < 365) return `${(d / 30).toFixed(1)}mo`;
  return `${(d / 365).toFixed(1)}y`;
}

export const FSRS6: MemoryModel = createFsrs6();
