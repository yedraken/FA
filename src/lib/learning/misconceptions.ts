// Misconception Detection Engine: identifies recurring reasoning errors across different questions
// and generates a targeted corrective mini-lesson plus contrast questions.

import { conceptId } from "../conceptStore";
import type { Attempt } from "../stats";
import { MISS_REASON_META, type MissReason } from "../types";

export interface MisconceptionEvidence {
  questionId: string;
  title: string;
  selectedText: string;
  correctText: string;
  confidence?: "low" | "medium" | "high";
  missReason?: MissReason;
  at: number;
}

export interface MisconceptionCluster {
  id: string;
  conceptId: string;
  title: string;
  system: string;
  severity: "high" | "medium";
  errorCount: number;
  highConfidenceCount: number;
  dominantReason: MissReason | "mixed";
  patternSummary: string;
  correctiveLesson: string;
  contrastChecks: { prompt: string; rule: string }[];
  evidence: MisconceptionEvidence[];
}

export function detectMisconceptions(attempts: readonly Attempt[], minErrors = 2): MisconceptionCluster[] {
  const misses = attempts.filter((a) => !a.correct);
  if (!misses.length) return [];

  // Group misses by canonical conceptId; if a concept has only 1 miss, also check system+yieldTag recurring traps
  const byConcept = new Map<string, Attempt[]>();
  for (const m of misses) {
    const cid = conceptId(m.q);
    const list = byConcept.get(cid) ?? [];
    list.push(m);
    byConcept.set(cid, list);
  }

  const clusters: MisconceptionCluster[] = [];

  for (const [cid, list] of byConcept.entries()) {
    const highConf = list.filter((a) => a.confidence === "high").length;
    // Surface if >= minErrors misses OR even 1 high-confidence miss combined with another miss in the same concept
    if (list.length < minErrors && highConf === 0) continue;
    if (list.length < minErrors && list.length < 2) continue;

    const latest = list[list.length - 1];
    const title = latest.q.sourceFact.title || latest.q.explanation.faFactTag || latest.q.system;
    const system = latest.q.system;

    const reasonCounts = new Map<MissReason, number>();
    for (const a of list) {
      if (a.missReason) reasonCounts.set(a.missReason, (reasonCounts.get(a.missReason) ?? 0) + 1);
    }
    const topReason = [...reasonCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const dominantReason = (topReason ?? "mixed") as MissReason | "mixed";

    const evidence: MisconceptionEvidence[] = list.slice(-5).map((a) => {
      const sel = a.q.choices.find((c) => c.id === a.selected)?.text ?? a.selected ?? "Omitted";
      const cor = a.q.choices.find((c) => c.id === (a.keySnapshot || a.q.correctChoiceId))?.text ?? a.q.correctChoiceId;
      return {
        questionId: a.questionId,
        title: a.q.sourceFact.title || a.q.leadIn.slice(0, 60),
        selectedText: sel,
        correctText: cor,
        confidence: a.confidence,
        missReason: a.missReason,
        at: a.at,
      };
    });

    const severity: "high" | "medium" = highConf >= 1 || list.length >= 3 ? "high" : "medium";
    const reasonPhrase =
      dominantReason === "mixed"
        ? "recurring concept confusion"
        : MISS_REASON_META[dominantReason].label.toLowerCase();

    const patternSummary = [
      `Missed ${list.length} question${list.length === 1 ? "" : "s"} on ${title}`,
      highConf > 0 ? `including ${highConf} high-confidence error${highConf === 1 ? "" : "s"}` : null,
      dominantReason !== "mixed" ? `(mostly ${reasonPhrase})` : null,
    ]
      .filter(Boolean)
      .join(", ") + ".";

    const uniqueObjectives = [
      ...new Set(
        list
          .map((a) => a.q.explanation.educationalObjective || a.q.sourceFact.fact)
          .filter((s): s is string => !!s && s.trim().length > 10),
      ),
    ].slice(0, 2);

    const confusedPairs = evidence
      .filter((e) => e.selectedText && e.correctText && e.selectedText !== e.correctText)
      .slice(0, 2);

    const correctiveParts = [
      uniqueObjectives[0] ? `Core rule: ${uniqueObjectives[0]}` : `Re-anchor the core mechanism for ${title} before jumping to pattern-matching.`,
      confusedPairs.length
        ? `Watch the trap: you chose “${confusedPairs[0].selectedText}” instead of “${confusedPairs[0].correctText}”. Verify the deciding discriminator in the stem before committing.`
        : null,
      dominantReason !== "mixed" ? `Habit fix: ${MISS_REASON_META[dominantReason].tip}` : null,
    ].filter(Boolean);

    const contrastChecks = confusedPairs.map((pair) => ({
      prompt: `What single clinical or lab clue separates “${pair.correctText}” from “${pair.selectedText}”?`,
      rule: uniqueObjectives[0] || `Confirm the specific discriminator required for ${pair.correctText}.`,
    }));

    clusters.push({
      id: `misc:${cid}`,
      conceptId: cid,
      title,
      system,
      severity,
      errorCount: list.length,
      highConfidenceCount: highConf,
      dominantReason,
      patternSummary,
      correctiveLesson: correctiveParts.join(" "),
      contrastChecks,
      evidence,
    });
  }

  return clusters.sort(
    (a, b) =>
      (b.severity === "high" ? 1 : 0) - (a.severity === "high" ? 1 : 0) ||
      b.highConfidenceCount - a.highConfidenceCount ||
      b.errorCount - a.errorCount,
  );
}
