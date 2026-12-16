import type {
  BigIdeasBriefData,
  ExtractedFact,
  Question,
  SourceRef,
  FactKind,
  ConceptProgression,
} from "./types";
import { formatSourceRefLabel } from "./util/sourceRef";
export type StudyPoint = {
  id: string;
  title: string;
  fact: string;
  kind: FactKind;
  sourceRef?: SourceRef;
  sourceLabel?: string;
  system: string;
};
export function sectionsFor<T extends StudyPoint>(facts: readonly T[]) {
  const groups = new Map<string, { label: string; facts: T[] }>();
  for (const f of facts) {
    const r = f.sourceRef;
    const label = formatSourceRefLabel(r) || f.sourceLabel || f.system;
    const key = JSON.stringify([
      r?.docId || r?.docFingerprint,
      r?.pdfPage,
      label,
    ]);
    if (!groups.has(key)) groups.set(key, { label, facts: [] });
    groups.get(key)!.facts.push(f);
  }
  return [...groups.values()];
}
export function studyBatches(facts: readonly ExtractedFact[]) {
  const batches: ExtractedFact[][] = [];
  let batch: ExtractedFact[] = [];
  for (const section of sectionsFor(facts)) {
    if (batch.length && batch.length + section.facts.length > 18) {
      batches.push(batch);
      batch = [];
    }
    for (const f of section.facts) {
      if (batch.length >= 18) {
        batches.push(batch);
        batch = [];
      }
      batch.push(f);
    }
  }
  if (batch.length) batches.push(batch);
  return batches;
}
export function sampleAcross<T>(facts: readonly T[], limit: number) {
  if (facts.length <= limit) return [...facts];
  return Array.from(
    { length: limit },
    (_, i) =>
      facts[Math.round((i * (facts.length - 1)) / Math.max(1, limit - 1))],
  );
}
export function mergeBriefs(parts: BigIdeasBriefData[]): BigIdeasBriefData {
  return {
    summary:
      parts.length === 1
        ? parts[0].summary
        : parts.map((b, i) => i + 1 + ". " + b.summary).join("\n\n"),
    generatedAt: Date.now(),
    bigIdeas: parts.flatMap((b, i) =>
      b.bigIdeas.map((idea, j) => ({ ...idea, id: "idea-" + i + "-" + j })),
    ),
    readinessChecks: parts.flatMap((b, i) =>
      b.readinessChecks.map((check, j) => ({
        ...check,
        id: "check-" + i + "-" + j,
      })),
    ),
  };
}
export function blockPoints(qs: Question[]) {
  const points = new Map<string, StudyPoint>();
  for (const q of qs) {
    const fact =
      q.sourceFact.fact ||
      q.explanation.educationalObjective ||
      q.explanationBrief?.fact;
    if (!fact) continue;
    const id = JSON.stringify([
      q.sourceFact.factId ?? q.sourceFact.title,
      fact,
      q.sourceFact.ref?.docId,
      q.sourceFact.ref?.pdfPage,
    ]);
    points.set(id, {
      id,
      title: q.sourceFact.title || q.system,
      fact,
      system: q.system,
      kind: q.granularity,
      sourceRef: q.sourceFact.ref,
    });
  }
  return [...points.values()];
}
export function localOverview(points: StudyPoint[]): BigIdeasBriefData {
  const core = points.filter((p) =>
    ["big_concept", "management"].includes(p.kind),
  );
  const topics = core.length ? core : points;
  return {
    summary: core.length
      ? "Explain each core mechanism before checking the exceptions under By source."
      : "Start with the rules behind these details. Use By source to see their context.",
    generatedAt: 0,
    bigIdeas: topics.map((p) => ({
      id: p.id,
      title: p.title,
      corePrinciple: p.fact,
      linksTo: [],
      relatedFactIds: [p.id],
    })),
    readinessChecks: [],
  };
}
export function depthMix(
  facts: ExtractedFact[],
  settings: {
    count: number;
    nichePercent: number;
    progression?: ConceptProgression;
  },
) {
  const n = Math.max(1, Math.min(40, Math.round(settings.count)));
  const selected = facts.filter((f) => f.selected);
  const core = selected.filter((f) => f.kind === "big_concept");
  const niche = selected.filter((f) => f.kind === "niche_pearl");
  const foundations = settings.progression === "foundations_only";
  const pct = foundations
    ? 0
    : Math.max(
        settings.progression === "niche_drill" ? 75 : 0,
        Math.min(100, settings.nichePercent),
      );
  const wanted = Math.round((n * pct) / 100);
  const stars = (a: ExtractedFact[]) => a.filter((f) => f.starred).length;
  const ns = stars(niche),
    cs = stars(core);
  const nicheCount =
    !niche.length || foundations
      ? 0
      : !core.length
        ? n
        : ns + cs > n
          ? wanted
          : Math.min(n - cs, Math.max(ns, wanted));
  const bigCount = n - nicheCount;
  return {
    bigCount,
    nicheCount,
    core: core.length,
    niche: niche.length,
    conflict: ns + cs > n || (foundations && ns > 0),
    repeats:
      Math.max(0, bigCount - core.length) +
      Math.max(0, nicheCount - niche.length),
  };
}
