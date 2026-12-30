// Clinical Reasoning Comparison: after an incorrect answer, pinpoints where the learner's
// reasoning diverged, which clue in the vignette they overlooked, and what would need to change
// for their selected answer to become correct.

import { effectiveCorrectKey, type ItemState, type Question } from "../types";

export interface ClinicalReasoningComparison {
  selectedChoiceId: string;
  selectedText: string;
  correctChoiceId: string;
  correctText: string;
  whereDiverged: string;
  overlookedClue: string;
  whatWouldMakeSelectedCorrect: string;
}

const CLUE_SIGNAL_RE = /\b(\d+\s*(?:mm\s*hg|mg\/dl|meq\/l|mmol\/l|%|bpm|\/min|°c|hours?|days?|weeks?|months?)|elevated|decreased|increased|low|high|positive|negative|absent|bilateral|unilateral|sudden|acute|chronic|pregnant|allergy|history of|biopsy|x-ray|ct|ecg|ekg|murmur|rash|fever)\b/i;

function firstSentences(text: string, count = 2): string {
  const clean = text.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const parts = clean.split(/(?<=[.!?])\s+/).filter(Boolean);
  return parts.slice(0, count).join(" ");
}

function tokenSet(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 4),
  );
}

/** Find the most discriminating sentence in the vignette based on overlap with the key pivot / correct explanation. */
function findOverlookedClue(q: Question, correctReason: string): string {
  if (q.msra?.keyPivot && q.msra.keyPivot.trim().length >= 12) {
    return q.msra.keyPivot.trim();
  }
  const stemText =
    q.stem ||
    (q.ehrTabs ?? [])
      .map((t) => `${t.label}: ${t.text ?? (t.table ?? []).map((r) => r.join(" ")).join("; ")}`)
      .join(" ");
  const sentences = stemText
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 18);

  if (!sentences.length) {
    return q.explanation.educationalObjective || q.sourceFact.fact || "Review the final two sentences of the stem for the deciding qualifier.";
  }

  const targetTokens = tokenSet(`${correctReason} ${q.explanation.educationalObjective} ${q.sourceFact.fact}`);
  let best = sentences[sentences.length - 1];
  let bestScore = -1;

  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i];
    const words = tokenSet(s);
    let overlap = 0;
    for (const w of words) if (targetTokens.has(w)) overlap++;
    // Later sentences & quantitative/clinical-sign sentences carry higher discriminating value in NBME vignettes
    const score = overlap * 3 + (CLUE_SIGNAL_RE.test(s) ? 2 : 0) + (i >= sentences.length - 2 ? 1.5 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

/** Extract what clinical scenario would make the learner's selected distractor the right answer. */
function extractFlipCondition(selectedReason: string, selectedText: string, correctText: string): string {
  if (!selectedReason.trim()) {
    return `“${selectedText}” would fit a different presentation lacking the key discriminating feature pointing to “${correctText}”.`;
  }
  // Look for explicit contrast sentences like "would present with...", "is used when...", "is characterized by...", "instead..."
  const sentences = selectedReason
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean);
  const flipSentence = sentences.find((s) =>
    /\b(would|instead|characterized by|presents? with|indicated (?:for|when|in)|seen in|typically|requires?|if the patient|rather than)\b/i.test(s),
  );
  if (flipSentence) return flipSentence;
  return firstSentences(selectedReason, 2);
}

export function buildClinicalReasoningComparison(
  q: Question,
  selectedChoiceId?: string,
  itemState?: Pick<ItemState, "keySnapshot">,
): ClinicalReasoningComparison | null {
  if (!selectedChoiceId) return null;
  const correctChoiceId = effectiveCorrectKey(q, itemState);
  if (selectedChoiceId === correctChoiceId) return null;

  const selectedChoice = q.choices.find((c) => c.id === selectedChoiceId);
  const correctChoice = q.choices.find((c) => c.id === correctChoiceId);
  const selectedText = selectedChoice?.text ?? selectedChoiceId;
  const correctText = correctChoice?.text ?? correctChoiceId;

  const selectedReason = q.explanation.choiceBreakdown.find((b) => b.choiceId === selectedChoiceId)?.text ?? "";
  const correctReason = q.explanation.choiceBreakdown.find((b) => b.choiceId === correctChoiceId)?.text ?? "";

  const whereDiverged =
    firstSentences(correctReason, 1) ||
    firstSentences(q.explanation.educationalObjective, 1) ||
    `You chose ${selectedChoiceId} (${selectedText}), whereas the presentation specifically supports ${correctChoiceId} (${correctText}).`;

  const overlookedClue = findOverlookedClue(q, correctReason);
  const whatWouldMakeSelectedCorrect = extractFlipCondition(selectedReason, selectedText, correctText);

  return {
    selectedChoiceId,
    selectedText,
    correctChoiceId,
    correctText,
    whereDiverged,
    overlookedClue,
    whatWouldMakeSelectedCorrect,
  };
}
