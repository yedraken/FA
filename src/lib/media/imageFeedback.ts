// Learner feedback on attached figures. Verdicts live on the MediaItem itself (so they travel with backups and
// sync) and feed straight back into matching: a figure marked wrong for a concept is never offered for that
// concept again, a figure that gives the answer away is kept out of question stems, and poor or misleading
// figures are blocked everywhere. Pure functions here; the UI persists the returned item with saveMedia.

import type { MediaFeedback, MediaItem } from "../types";
import { tokenizeMedicalText } from "./medicalTokens";

export type ImageFeedbackReason = "good" | "wrong_concept" | "reveals_answer" | "poor_quality" | "misleading";

export const IMAGE_FEEDBACK_REASONS: { id: Exclude<ImageFeedbackReason, "good">; label: string; hint: string }[] = [
  { id: "wrong_concept", label: "Wrong topic or mechanism", hint: "Never use it for this concept again" },
  { id: "reveals_answer", label: "Gives the answer away", hint: "Keep it out of question stems" },
  { id: "poor_quality", label: "Unreadable or poor quality", hint: "Block it everywhere" },
  { id: "misleading", label: "Misleading or inaccurate", hint: "Block it everywhere" },
];

const FILLER = new Set(["deficiency", "disease", "syndrome", "type", "pathway", "mechanism", "finding", "diagram", "figure", "image"]);

/** Order-free concept key for a question: the specific words of its diagnosis, tested concept and topic. */
export function conceptKey(parts: (string | undefined | null)[]): string {
  const tokens = tokenizeMedicalText(parts.filter(Boolean).join(" ")).filter((t) => !FILLER.has(t));
  return [...new Set(tokens)].sort().slice(0, 10).join(" ");
}

/** Key for a question record (diagnosis, tested concept, fact title). */
export function questionConceptKey(q: {
  sourceFact?: { title?: string };
  explanation?: { faFactTag?: string; educationalObjective?: string };
  hiddenDiagnosis?: string;
  testedConcept?: string;
}): string {
  return conceptKey([q.hiddenDiagnosis, q.testedConcept, q.explanation?.faFactTag, q.sourceFact?.title]);
}

function overlap(a: string, b: string): number {
  if (!a || !b) return 0;
  const A = new Set(a.split(" "));
  const B = new Set(b.split(" "));
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  // Overlap coefficient: a short key fully inside a longer one counts as the same concept.
  return inter / Math.min(A.size, B.size);
}

const SAME_CONCEPT = 0.6;

const nearKey = (keys: string[] | undefined, key: string) => !!keys?.some((k) => overlap(k, key) >= SAME_CONCEPT);

const keep = (keys: string[] | undefined, key: string) => [key, ...(keys ?? []).filter((k) => k !== key)].slice(0, 40);

/** Returns the figure with this verdict recorded (pure; persist with saveMedia). */
export function recordImageFeedback(media: MediaItem, key: string, reason: ImageFeedbackReason, now = Date.now()): MediaItem {
  const prev: MediaFeedback = media.feedback ?? { up: 0, down: 0, updatedAt: now };
  const next: MediaFeedback = { ...prev, updatedAt: now, lastReason: reason };
  if (reason === "good") {
    next.up = prev.up + 1;
    if (key) next.approvedFor = keep(prev.approvedFor, key);
    // A later thumbs-up for the same concept lifts an earlier "wrong concept" verdict.
    if (key) next.rejectedFor = prev.rejectedFor?.filter((k) => overlap(k, key) < SAME_CONCEPT);
  } else {
    next.down = prev.down + 1;
    if (key) next.approvedFor = prev.approvedFor?.filter((k) => overlap(k, key) < SAME_CONCEPT);
    if (reason === "wrong_concept" && key) next.rejectedFor = keep(prev.rejectedFor, key);
    if (reason === "reveals_answer" && key) next.stemBlockedFor = keep(prev.stemBlockedFor, key);
    if (reason === "poor_quality" || reason === "misleading") next.blocked = true;
  }
  for (const k of ["approvedFor", "rejectedFor", "stemBlockedFor"] as const) if (next[k] && !next[k]!.length) delete next[k];
  const out: MediaItem = { ...media, feedback: next };
  // A figure that gives the answer away is still a fine teaching figure after the answer.
  if (reason === "reveals_answer" && out.usage !== "teaching") out.usage = "teaching";
  return out;
}

/** Clears every verdict on a figure (from the Reservoir editor). */
export function clearImageFeedback(media: MediaItem): MediaItem {
  const { feedback: _f, ...rest } = media;
  void _f;
  return rest;
}

export type FeedbackVerdict = "blocked" | "preferred" | "neutral";

/** How past feedback affects offering this figure for a concept and placement. */
export function feedbackVerdict(media: Pick<MediaItem, "feedback">, key: string, placement: "stem" | "explanation" = "explanation"): FeedbackVerdict {
  const f = media.feedback;
  if (!f) return "neutral";
  if (f.blocked) return "blocked";
  if (key && nearKey(f.rejectedFor, key)) return "blocked";
  if (placement === "stem" && key && nearKey(f.stemBlockedFor, key)) return "blocked";
  if (key && nearKey(f.approvedFor, key)) return "preferred";
  return "neutral";
}

export function isBlockedByFeedback(media: Pick<MediaItem, "feedback">, key: string, placement: "stem" | "explanation" = "explanation"): boolean {
  return feedbackVerdict(media, key, placement) === "blocked";
}

/** Short summary for badges in the Reservoir. */
export function feedbackSummary(media: Pick<MediaItem, "feedback">): string | null {
  const f = media.feedback;
  if (!f || (!f.up && !f.down)) return null;
  if (f.blocked) return "Blocked by your feedback";
  const parts = [f.up ? `${f.up} good` : "", f.down ? `${f.down} wrong` : ""].filter(Boolean);
  return parts.join(" · ");
}
