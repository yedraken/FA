// Learner actions on a question's figures: record feedback (which teaches matching), remove / move the figure,
// and find a verified replacement. Browser-only (IndexedDB); the decision logic is in imageFeedback.ts.

import { updateOne } from "../db/qbankDb";
import type { MediaItem, Question, QuestionImage } from "../types";
import { uid } from "../util/id";
import { imageAiConfig } from "../ai/client";
import { getBuiltInAtlasMedia, listAllMediaWithAtlas } from "./atlasDiagrams";
import { conceptKey, recordImageFeedback, type ImageFeedbackReason } from "./imageFeedback";
import { getMedia, rankReservoirMediaScored, saveMedia, triageImageForQuestion } from "./reservoir";

export interface FeedbackOutcome {
  question: Question;
  /** What happened to the figure on this question */
  action: "kept" | "removed" | "moved_to_explanation";
  placement: "stem" | "explanation";
  /** False for generated graphs / PDF crops that aren't Reservoir items (only this question changes) */
  learned: boolean;
}

/** Target words for a question (what any figure must show). */
export function figureTarget(q: Question) {
  return {
    title: q.sourceFact?.title || q.explanation?.faFactTag || "",
    fact: [q.sourceFact?.fact, q.explanation?.educationalObjective].filter(Boolean).join(" "),
    hiddenDiagnosis: q.explanation?.faFactTag || undefined,
    testedConcept: q.explanation?.educationalObjective || q.sourceFact?.title,
    system: q.system,
  };
}

export function figureConceptKey(q: Question): string {
  const t = figureTarget(q);
  return conceptKey([t.hiddenDiagnosis, t.testedConcept, t.title]);
}

/** Atomic patch of the stored question so edits made meanwhile (explanation arriving, tags) are never overwritten. */
async function patchImages(q: Question, fn: (images: QuestionImage[]) => QuestionImage[]): Promise<Question> {
  const next = await updateOne("questions", q.id, (cur) => {
    const fresh = cur ?? q;
    const images = fn(fresh.images ?? []);
    return { ...fresh, images: images.length ? images : undefined, updatedAt: Date.now() };
  });
  return next ?? q;
}

async function loadFigureMedia(mediaId: string): Promise<MediaItem | undefined> {
  return (await getMedia(mediaId).catch(() => undefined)) ?? getBuiltInAtlasMedia(mediaId);
}

export async function applyImageFeedback(q: Question, imageId: string, reason: ImageFeedbackReason): Promise<FeedbackOutcome> {
  const img = (q.images ?? []).find((im) => im.id === imageId);
  const placement = (img?.placement ?? "stem") as "stem" | "explanation";
  if (!img) return { question: q, action: "kept", placement, learned: false };
  let learned = false;
  if (img.mediaId) {
    const media = await loadFigureMedia(img.mediaId);
    if (media) {
      // Built-in atlas figures are saved into the Reservoir the first time they get a verdict.
      await saveMedia(recordImageFeedback(media, figureConceptKey(q), reason));
      learned = true;
    }
  }
  if (reason === "good") return { question: q, action: "kept", placement, learned };
  if (reason === "reveals_answer" && placement === "stem") {
    const question = await patchImages(q, (ims) => ims.map((im) => (im.id === imageId ? { ...im, placement: "explanation" as const } : im)));
    return { question, action: "moved_to_explanation", placement, learned };
  }
  const question = await patchImages(q, (ims) => ims.filter((im) => im.id !== imageId));
  return { question, action: "removed", placement, learned };
}

export interface ReplacementResult {
  question: Question;
  media: MediaItem;
  verified: boolean;
}

/**
 * Finds the best Reservoir figure for this question and slot that the learner hasn't rejected, verifies it with
 * Vision when available, and attaches it. Without Vision nothing is attached automatically: the caller opens the
 * manual picker with `candidates` instead, matching the Create-block rule that unverified figures are never auto-used.
 */
export async function findAndAttachReplacement(
  q: Question,
  placement: "stem" | "explanation",
  opts: { signal?: AbortSignal; onStatus?: (msg: string) => void } = {},
): Promise<{ attached?: ReplacementResult; candidates: MediaItem[]; reason?: string }> {
  const target = figureTarget(q);
  const pool = await listAllMediaWithAtlas(true);
  const used = new Set((q.images ?? []).map((im) => im.mediaId).filter((x): x is string => !!x));
  const ranked = rankReservoirMediaScored(
    { ...target, includeTeaching: placement === "explanation", placement },
    pool.filter((m) => placement === "explanation" || ["histology", "radiology", "ecg", "pathology", "dermatology", "microbiology"].includes(m.kind)),
    used,
    6,
  );
  const candidates = ranked.map((r) => r.item);
  if (!candidates.length) return { candidates, reason: "No other Reservoir figure matches this concept." };
  if (!imageAiConfig()) return { candidates, reason: "Vision checking is off, so pick a replacement yourself." };
  const correct = q.choices.find((c) => c.id === q.correctChoiceId)?.text;
  for (let i = 0; i < Math.min(4, candidates.length); i++) {
    if (opts.signal?.aborted) break;
    const meta = candidates[i];
    const full = meta.dataUrl ? meta : await loadFigureMedia(meta.id);
    if (!full?.dataUrl) continue;
    opts.onStatus?.(`Checking “${full.title.slice(0, 60)}” (${i + 1}/${Math.min(4, candidates.length)})…`);
    const v = await triageImageForQuestion(
      full.dataUrl,
      full.title,
      { stem: q.stem, leadIn: q.leadIn, hiddenDiagnosis: target.hiddenDiagnosis, testedConcept: target.testedConcept, correctText: correct },
      opts.signal,
      { source: "replace" },
    ).catch(() => null);
    if (!v || opts.signal?.aborted) continue;
    if (placement === "stem" ? v.placement !== "stem" : v.placement === "reject") continue;
    if (!(await getMedia(full.id).catch(() => undefined))) await saveMedia({ ...full, createdAt: Date.now() });
    const figure: QuestionImage = {
      id: uid("fig"),
      mediaId: full.id,
      ...(full.graphSpec ? { graphSpec: full.graphSpec } : {}),
      caption: placement === "stem" ? v.blindedCaption || full.caption : full.caption || full.title,
      attribution: full.attribution,
      sourceRef: full.sourceRef,
      placement,
    };
    const question = await patchImages(q, (ims) => (ims.some((im) => im.mediaId === full.id) ? ims : [...ims, figure]));
    return { attached: { question, media: full, verified: true }, candidates };
  }
  return { candidates, reason: "None of the closest figures passed the Vision check." };
}
