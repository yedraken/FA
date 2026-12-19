// The model grades each dimension. Enforce limits here even for malformed replies.
export function imagePlacement(raw: Record<string, unknown>): "stem" | "explanation" | "reject" {
  const maxima = [35, 25, 15, 10, 10, 5];
  const scores = raw.scores;
  if (!Array.isArray(scores) || scores.length !== maxima.length ||
      scores.some((v, i) => !Number.isInteger(v) || v < 0 || v > maxima[i]) ||
      raw.exactMatch !== true || raw.misleading !== false || scores[0] !== 35 ||
      scores[1] < 15 || scores[2] < 8 || scores[3] < 6) return "reject";
  const total = scores.reduce((sum, n) => sum + n, 0);
  if (raw.placement === "stem" && raw.clinicalFinding === true && raw.answerLabels === false && total >= 90) return "stem";
  if (raw.placement === "explanation" && total >= 75) return "explanation";
  return "reject";
}
