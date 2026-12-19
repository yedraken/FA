// The model grades each dimension. Enforce limits here even for malformed replies.
//
// Strict (default): every placement needs an exact visible match (35/35). Calibrated (opt-in, explanation only):
// a near-exact match (≥ 30/35) is accepted for the explanation when the figure also shares a lexicon concept
// with the question and nothing is flagged misleading. Stems are always strict: a wrong exhibit before the
// answer misleads, a near-miss teaching figure after it still teaches.

export type ImageStrictness = "strict" | "calibrated";

export interface PlacementOptions {
  strictness?: ImageStrictness;
  /** The figure's title/caption shares a lexicon concept with the tested concept (semantic.ts) */
  sharedConcept?: boolean;
}

const MAXIMA = [35, 25, 15, 10, 10, 5];

/** Why a verdict was rejected (or "accepted"), for acceptance statistics and calibration. */
export type VerdictCode =
  | "accepted"
  | "malformed"
  | "misleading"
  | "not_exact"
  | "weak_relevance"
  | "weak_teaching"
  | "unclear"
  | "low_total"
  | "stem_criteria"
  | "model_rejected";

function validScores(raw: Record<string, unknown>): number[] | null {
  const scores = raw.scores;
  if (!Array.isArray(scores) || scores.length !== MAXIMA.length) return null;
  if (scores.some((v, i) => !Number.isInteger(v) || v < 0 || v > MAXIMA[i])) return null;
  return scores as number[];
}

export function imagePlacement(raw: Record<string, unknown>, opts: PlacementOptions = {}): "stem" | "explanation" | "reject" {
  return gradeImage(raw, opts).placement;
}

/** Placement plus the reason code behind it. */
export function gradeImage(
  raw: Record<string, unknown>,
  opts: PlacementOptions = {},
): { placement: "stem" | "explanation" | "reject"; code: VerdictCode; total: number; scores: number[] | null } {
  const scores = validScores(raw);
  if (!scores) return { placement: "reject", code: "malformed", total: 0, scores: null };
  const total = scores.reduce((sum, n) => sum + n, 0);
  const out = (placement: "stem" | "explanation" | "reject", code: VerdictCode) => ({ placement, code, total, scores });
  if (raw.misleading !== false) return out("reject", "misleading");
  if (raw.placement === "reject") return out("reject", "model_rejected");
  const supportsBase = scores[1] >= 15 && scores[2] >= 8 && scores[3] >= 6;
  const exact = raw.exactMatch === true && scores[0] === 35;
  if (exact && supportsBase) {
    if (raw.placement === "stem" && raw.clinicalFinding === true && raw.answerLabels === false && total >= 90) return out("stem", "accepted");
    if (raw.placement === "explanation" && total >= 75) return out("explanation", "accepted");
    // Calibrated: an exact figure that fails the stem rules (e.g. it carries answer labels) still teaches after
    // the answer. Callers that need a stem exhibit only accept placement "stem", so stems stay strict.
    if (opts.strictness === "calibrated" && raw.placement === "stem" && total >= 75) return out("explanation", "accepted");
    if (raw.placement === "stem") return out("reject", "stem_criteria");
    return out("reject", "low_total");
  }
  // Calibrated: near-exact teaching figures may follow the answer (never the stem).
  if (opts.strictness === "calibrated" && opts.sharedConcept && scores[0] >= 30 && supportsBase && total >= 75) {
    return out("explanation", "accepted");
  }
  if (!exact) return out("reject", "not_exact");
  if (scores[1] < 15) return out("reject", "weak_relevance");
  if (scores[2] < 8) return out("reject", "weak_teaching");
  return out("reject", "unclear");
}
