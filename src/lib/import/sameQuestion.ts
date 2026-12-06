// Deciding whether two extracted pieces are the same exam question, and merging them.
//
// Pieces of one question come from different places: the question screenshot and the answered screenshot, a
// scrolled second page, the text path and the image path of the same PDF. They are merged when it's certain
// (same Question Id; same stem and options), checked by a small AI call when it's borderline, and otherwise flagged
// for review — never silently left as duplicates.

import { activeAiConfig, hasKey } from "../ai/client";
import { callJson } from "../ai/providers";
import type { RunLogger } from "./importLog";
import type { ParsedQuestion } from "./parseText";

type Q = ParsedQuestion & { partial?: boolean; matchedImageIndices?: number[]; explanationImageIndices?: number[]; imageCaptions?: Record<string, string> };

const letters = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Share of the shorter text's 8-character pieces found in the longer one (0–1). Insensitive to spacing and shifts. */
export function textContainment(a: string, b: string): number {
  const x = letters(a);
  const y = letters(b);
  if (x.length < 30 || y.length < 30) return 0;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  const grams = new Set<string>();
  for (let i = 0; i + 8 <= long.length; i += 1) grams.add(long.slice(i, i + 8));
  let hit = 0;
  let total = 0;
  for (let i = 0; i + 8 <= short.length; i += 4) {
    total++;
    if (grams.has(short.slice(i, i + 8))) hit++;
  }
  return total ? hit / total : 0;
}

/** Share of option texts the two have in common (letters ignored). */
export function optionOverlap(a: ParsedQuestion, b: ParsedQuestion): number {
  const A = new Set(a.choices.map((c) => letters(c.text)).filter(Boolean));
  const B = new Set(b.choices.map((c) => letters(c.text)).filter(Boolean));
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const x of A) if (B.has(x) || [...B].some((y) => y.length > 4 && (x.endsWith(y) || y.endsWith(x)))) n++;
  return n / Math.min(A.size, B.size);
}

export type Verdict = "same" | "different" | "unsure";

/** Rule-based judgement of two pieces, with the reason (shown in the log). */
export function judgeByRules(a: ParsedQuestion, b: ParsedQuestion): { verdict: Verdict; reason: string } {
  if (a.externalId && b.externalId) {
    return a.externalId === b.externalId ? { verdict: "same", reason: `same Question Id ${a.externalId}` } : { verdict: "different", reason: "different Question Ids" };
  }
  const stem = textContainment(`${a.stem} ${a.leadIn}`, `${b.stem} ${b.leadIn}`);
  const opts = optionOverlap(a, b);
  if (opts >= 0.8 && stem >= 0.5) return { verdict: "same", reason: `same options and stem (${Math.round(stem * 100)}% stem overlap)` };
  if (stem >= 0.85 && (opts >= 0.6 || !a.choices.length || !b.choices.length)) return { verdict: "same", reason: `stem is a continuation (${Math.round(stem * 100)}% overlap)` };
  if (opts >= 0.6 || stem >= 0.35) return { verdict: "unsure", reason: `options ${Math.round(opts * 100)}% / stem ${Math.round(stem * 100)}% alike` };
  return { verdict: "different", reason: "nothing in common" };
}

const score = (q: ParsedQuestion) => q.choices.length * 1000 + (q.correct ? 500 : 0) + q.stem.length + (q.explanation?.length ?? 0) / 5;

/** Merges two pieces of one question: the more complete one leads, the other fills gaps. */
export function mergePair(a: Q, b: Q): Q {
  const [p, o] = score(a) >= score(b) ? [a, b] : [b, a];
  const figs = [...(p.figures ?? []), ...(o.figures ?? [])].filter(
    (f, i, all) => all.findIndex((g) => g.imageIndex === f.imageIndex && JSON.stringify(g.bbox) === JSON.stringify(f.bbox)) === i,
  );
  const minDef = (...xs: (number | undefined)[]) => {
    const v = xs.filter((x): x is number => x != null);
    return v.length ? Math.min(...v) : undefined;
  };
  const maxDef = (...xs: (number | undefined)[]) => {
    const v = xs.filter((x): x is number => x != null);
    return v.length ? Math.max(...v) : undefined;
  };
  const correct = p.correct ?? (o.correct && p.choices.some((c) => c.id === o.correct) ? o.correct : undefined);
  const explanation = [p.explanation, o.explanation].filter(Boolean).sort((x, y) => y!.length - x!.length)[0];
  const merged: Q = {
    ...p,
    number: p.number ?? o.number,
    externalId: p.externalId ?? o.externalId,
    stem: p.stem.length >= o.stem.length * 0.6 ? p.stem : o.stem,
    leadIn: p.leadIn || o.leadIn,
    correct,
    keySource: p.correct ? p.keySource : o.keySource,
    explanation,
    educationalObjective: p.educationalObjective ?? o.educationalObjective,
    systemHint: p.systemHint ?? o.systemHint,
    topicHint: p.topicHint ?? o.topicHint,
    sourcePage: minDef(p.sourcePage, o.sourcePage),
    endPage: maxDef(p.endPage, o.endPage, p.sourcePage, o.sourcePage),
    explanationPage: minDef(p.explanationPage, o.explanationPage),
    explanationEndPage: maxDef(p.explanationEndPage, o.explanationEndPage),
    ...(p.sourceImages || o.sourceImages ? { sourceImages: [...new Set([...(p.sourceImages ?? []), ...(o.sourceImages ?? [])])].sort((a, b) => a - b) } : {}),
    ...(figs.length ? { figures: figs } : {}),
    matchedImageIndices: [...new Set([...(p.matchedImageIndices ?? []), ...(o.matchedImageIndices ?? [])])],
    explanationImageIndices: [...new Set([...(p.explanationImageIndices ?? []), ...(o.explanationImageIndices ?? [])])],
    imageCaptions: { ...(o.imageCaptions ?? {}), ...(p.imageCaptions ?? {}) },
    partial: !!(p.partial && o.partial),
    warnings: [...new Set([...p.warnings, ...o.warnings])].filter((w) => !(correct && w.startsWith("No answer")) && !(explanation && /explanation/i.test(w) && /no |missing/i.test(w))),
  };
  return merged;
}

const SAME_SYSTEM = `You decide whether two pieces of text extracted from question-bank screenshots/PDF pages belong to the SAME exam question (e.g. the question screen and the answered screen, or two scrolled parts) or to two DIFFERENT questions that merely share a topic or answer options.
Same question = same patient/vignette and same lead-in (wording may be cut off or partly repeated). Different = a different patient or a different question asked, even if the options are similar.
Return ONLY JSON: {"same": true|false, "confidence": 0.0-1.0, "reason": "short"}`;

function brief(q: ParsedQuestion): string {
  return [
    q.externalId ? `Question Id: ${q.externalId}` : "",
    q.number != null ? `Item number: ${q.number}` : "",
    `Stem: ${q.stem.slice(0, 700)}`,
    `Lead-in: ${q.leadIn}`,
    `Options: ${q.choices.map((c) => `${c.id}. ${c.text}`).join(" | ")}`,
    q.explanation ? `Explanation starts: ${q.explanation.slice(0, 200)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export async function aiSameQuestion(a: ParsedQuestion, b: ParsedQuestion, signal?: AbortSignal): Promise<{ same: boolean; confidence: number; reason: string }> {
  const r = await callJson<{ same?: unknown; confidence?: unknown; reason?: unknown }>(activeAiConfig(), {
    system: SAME_SYSTEM,
    prompt: `Piece 1:\n${brief(a)}\n\nPiece 2:\n${brief(b)}\n\nSame question?`,
    maxTokens: 300,
    literal: true,
    thinkingBudget: 0,
    timeoutMs: 45_000,
    signal,
    label: "import:same-question",
  });
  return { same: r.same === true, confidence: Math.max(0, Math.min(1, Number(r.confidence) || 0)), reason: String(r.reason ?? "").slice(0, 160) };
}

/**
 * Finds pieces that are the same question and merges them. Certain cases by rules; borderline pairs that sit near
 * each other (≤ 3 pages / screenshots apart) go to a small AI check; what's still unclear is flagged for review.
 */
export async function mergeSameQuestions<T extends Q>(
  input: T[],
  opts: { log?: RunLogger | null; useAi?: boolean; signal?: AbortSignal } = {},
): Promise<T[]> {
  const log = opts.log;
  let qs = [...input];
  const pos = (q: ParsedQuestion) => q.sourcePage ?? 0;
  let merges = 0;
  const flagged: string[] = [];
  const decided = new Map<string, Verdict>();
  const label = (q: ParsedQuestion, i: number) => `Q${q.number ?? i + 1}${q.externalId ? ` (id ${q.externalId})` : ""} p.${q.sourcePage ?? "?"}`;
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < qs.length; i++) {
      for (let j = i + 1; j < qs.length; j++) {
        const a = qs[i];
        const b = qs[j];
        const key = `${i}:${j}:${qs.length}`;
        if (decided.get(key) === "different") continue;
        let { verdict, reason } = judgeByRules(a, b);
        if (verdict === "unsure" && Math.abs(pos(a) - pos(b)) > 3) verdict = "different";
        if (verdict === "unsure" && opts.useAi && hasKey() && !opts.signal?.aborted) {
          try {
            const r = await aiSameQuestion(a, b, opts.signal);
            log?.info(`Same question? ${label(a, i)} vs ${label(b, j)}: AI says ${r.same ? "SAME" : "different"} (${Math.round(r.confidence * 100)}%) — ${r.reason}`);
            if (r.confidence >= 0.7) {
              verdict = r.same ? "same" : "different";
              reason = `AI check: ${r.reason}`;
            }
          } catch (e) {
            log?.warn(`Same-question AI check failed (${(e as Error).message}) — flagged for review instead`);
          }
        }
        if (verdict === "same") {
          log?.decision(`Merged ${label(a, i)} + ${label(b, j)} into one question — ${reason}`);
          const m = mergePair(a, b) as T;
          qs = [...qs.slice(0, i), m, ...qs.slice(i + 1, j), ...qs.slice(j + 1)];
          merges++;
          changed = true;
          decided.clear();
          break outer;
        }
        if (verdict === "unsure") {
          const note = `May be the same question as ${label(b, j)} — check, and use “Merge ↑” if so.`;
          if (!a.warnings.includes(note)) {
            qs[i] = { ...a, warnings: [...a.warnings, note.replace(label(b, j), label(b, j))] };
            qs[j] = { ...b, warnings: [...b.warnings, `May be the same question as ${label(a, i)} — check, and use “Merge ↑” if so.`] };
            flagged.push(`${label(a, i)} ↔ ${label(b, j)} (${reason})`);
          }
        }
        decided.set(key, "different");
      }
    }
  }
  if (merges) log?.info(`Same-question check: ${merges} merge(s), ${qs.length} question(s) left`);
  if (flagged.length) log?.warn(`Couldn't tell whether these are the same question — flagged in review`, flagged.join("\n"));
  return qs.sort((x, y) => (x.sourcePage ?? 0) - (y.sourcePage ?? 0) || (x.number ?? 0) - (y.number ?? 0));
}
