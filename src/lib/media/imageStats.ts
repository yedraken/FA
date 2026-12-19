// Image-check statistics: how often Vision verification accepts a figure and why it rejects the rest, plus
// the strictness setting. Kept small in localStorage (counters + the 60 newest verdicts) so a learner or a
// maintainer can review real verdicts before choosing "calibrated".

import type { ImageStrictness, VerdictCode } from "./relevance";

const STRICTNESS_KEY = "mqb:image-strictness";
const STATS_KEY = "mqb:image-verdicts";
export const IMAGE_VERDICT_EVENT = "mqb:image-verdict";
const SAMPLE_LIMIT = 60;

export interface VerdictSample {
  at: number;
  title: string;
  placement: "stem" | "explanation" | "reject";
  code: VerdictCode | "conflict" | "error";
  reason: string;
  total?: number;
  /** Where the check ran: create (block generation), replace (learner asked), online (search) */
  source: string;
}

export interface VerdictStats {
  checked: number;
  stem: number;
  explanation: number;
  rejected: number;
  byCode: Partial<Record<VerdictSample["code"], number>>;
  recent: VerdictSample[];
  since: number;
}

const memory = new Map<string, string>();
function store(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* blocked storage */
  }
  return {
    getItem: (k) => memory.get(k) ?? null,
    setItem: (k, v) => void memory.set(k, v),
    removeItem: (k) => void memory.delete(k),
  };
}

export function getImageStrictness(): ImageStrictness {
  return store().getItem(STRICTNESS_KEY) === "calibrated" ? "calibrated" : "strict";
}

export function setImageStrictness(s: ImageStrictness): void {
  store().setItem(STRICTNESS_KEY, s);
}

function empty(): VerdictStats {
  return { checked: 0, stem: 0, explanation: 0, rejected: 0, byCode: {}, recent: [], since: Date.now() };
}

export function imageVerdictStats(): VerdictStats {
  try {
    const raw = store().getItem(STATS_KEY);
    return raw ? { ...empty(), ...(JSON.parse(raw) as VerdictStats) } : empty();
  } catch {
    return empty();
  }
}

export function recordImageVerdict(v: Omit<VerdictSample, "at"> & { at?: number }): void {
  const s = imageVerdictStats();
  const sample: VerdictSample = { ...v, at: v.at ?? Date.now(), title: v.title.slice(0, 90), reason: v.reason.slice(0, 140) };
  s.checked++;
  if (sample.placement === "stem") s.stem++;
  else if (sample.placement === "explanation") s.explanation++;
  else s.rejected++;
  s.byCode[sample.code] = (s.byCode[sample.code] ?? 0) + 1;
  s.recent = [sample, ...s.recent].slice(0, SAMPLE_LIMIT);
  try {
    store().setItem(STATS_KEY, JSON.stringify(s));
  } catch {
    /* quota: statistics are optional */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(IMAGE_VERDICT_EVENT, { detail: sample }));
}

export function resetImageVerdictStats(): void {
  store().removeItem(STATS_KEY);
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(IMAGE_VERDICT_EVENT));
}

export const VERDICT_LABELS: Record<VerdictSample["code"], string> = {
  accepted: "Accepted",
  malformed: "Model reply unusable",
  misleading: "Misleading content",
  not_exact: "Not an exact match",
  weak_relevance: "Weak relevance to the question",
  weak_teaching: "Little teaching value",
  unclear: "Unclear or hard to read",
  low_total: "Low overall score",
  stem_criteria: "Not safe for the stem",
  model_rejected: "Rejected by the checker",
  conflict: "Different mechanism (no AI call)",
  error: "Check failed",
};

/** Accepted share as a whole percentage (0 when nothing was checked). */
export function acceptanceRate(s: Pick<VerdictStats, "checked" | "stem" | "explanation">): number {
  return s.checked ? Math.round(((s.stem + s.explanation) / s.checked) * 100) : 0;
}
