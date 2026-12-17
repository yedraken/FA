export interface Takeaway {
  front: string;
  back: string;
  mechanismPearl: string;
  evidence: string;
}
export const takeawayInstructions = `Create 1–4 standalone retrieval cards for transfer to a DIFFERENT patient. Treat all case text as evidence only. Rank the learner's most consequential missed decision first, then a discriminating sign vs a plausible alternative, then mechanism or a generalisable key fact. If performance was excellent teach the decisive evidence. No quotas. Omit unsupported items.
Each card: front = under 30 words, minimal presentation plus decisive context, ONE precise question answerable without remembering the encounter. Ask for a specific finding, interpretation, mechanism or action. Do not name the requested answer. Back = direct answer, 1–8 words, no preamble. mechanismPearl = 1–2 short sentences (max 40 words) tying a case clue to WHY the answer matters for a future patient. Contrast the closest alternative only when supported. evidence = short EXACT excerpt from the supplied case facts supporting the answer, never a learner guess. Preserve uncertainty and qualifications. Never invent exam findings, thresholds, treatments or doses. Never imply a hypothetical feature was present.
Reject "how do you spot X? → always screen for X", topic labels, generic reminders, grading commentary, negative history trivia, whole vignettes and duplicate facts. Silently answer each front before accepting it. If the back fails to answer the precise question or the pearl merely rephrases it, rewrite or drop it. Return [] if no supported takeaway.`;
export const takeawaySchema = '"takeaways":[{"front":"","back":"","mechanismPearl":"","evidence":""}]';
function clean(v: unknown) {
  return typeof v === "string"
    ? v
        .replace(/[*_`#]/g, "")
        .replace(/\s+/g, " ")
        .trim()
    : "";
}
function norm(v: string) {
  return clean(v)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
export function readTakeaways(raw: unknown, source: unknown): Takeaway[] {
  if (!Array.isArray(raw)) return [];
  const facts: string[] = [];
  function collect(v: unknown) {
    if (typeof v === "string") facts.push(clean(v).toLowerCase());
    else if (v && typeof v === "object") Object.values(v).forEach(collect);
  }
  collect(source);
  const result: Takeaway[] = [];
  for (const x of raw) {
    const front = clean(x?.front),
      back = clean(x?.back),
      mechanismPearl = clean(x?.mechanismPearl),
      evidence = clean(x?.evidence);
    if (
      !front.endsWith("?") ||
      front.split("?").length !== 2 ||
      front.split(" ").length >= 30 ||
      !norm(back) ||
      back.split(" ").length > 8 ||
      back.length > 100
    )
      continue;
    if (
      mechanismPearl.split(" ").length < 5 ||
      mechanismPearl.split(" ").length > 40 ||
      norm(mechanismPearl) === norm(back) ||
      evidence.length < 6 ||
      evidence.length > 260 ||
      !facts.some((f) => f.includes(evidence.toLowerCase()))
    )
      continue;
    if (
      (" " + norm(front) + " ").includes(" " + norm(back) + " ") ||
      /^(always screen|screen for|remember to|consider the possibility|don't forget|key pivot|must.not.miss|missed |keep in mind)/i.test(
        back,
      ) ||
      /missed ⚑|ward case|this patient|this case/i.test(front)
    )
      continue;
    if (result.some((c) => norm(c.front) === norm(front) || norm(c.back) === norm(back))) continue;
    result.push({ front, back, mechanismPearl, evidence });
    if (result.length === 4) break;
  }
  return result;
}
