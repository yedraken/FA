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
  system: Question["system"];
  yieldTag?: Question["yieldTag"];
  objective?: string;
  factId?: string;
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
  let count = 0;
  for (const section of sectionsFor(facts)) {
    if (count === 6 && batch.length) {
      batches.push(batch);
      batch = [];
      count = 0;
    }
    if (batch.length && batch.length + section.facts.length > 18) {
      batches.push(batch);
      batch = [];
      count = 0;
    }
    count++;
    for (const f of section.facts) {
      if (batch.length >= 18) {
        batches.push(batch);
        batch = [];
        count = 1;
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
      yieldTag: q.yieldTag,
      factId: q.sourceFact.factId,
      objective:
        q.explanation.educationalObjective || q.explanationBrief?.proof,
      kind: q.granularity,
      sourceRef: q.sourceFact.ref,
    });
  }
  return [...points.values()];
}
export function overviewSample(facts: readonly ExtractedFact[]) {
  const sections = sectionsFor(facts);
  const picked = sampleAcross(sections, 45).map((s) => s.facts.slice());
  const result: ExtractedFact[] = [];
  for (let i = 0; result.length < 45 && result.length < facts.length; i++) {
    for (const group of picked)
      if (group[i] && result.length < 45) result.push(group[i]);
  }
  return result;
}

export function guideFacts(points: StudyPoint[]) {
  return points.map((p, i) => ({
    ...p,
    id: "b" + i,
    selected: true,
    starred: false,
    yieldTag: p.yieldTag!,
    fact:
      p.objective && p.objective !== p.fact
        ? p.objective + " • " + p.fact
        : p.fact,
  }));
}

const frameworks: Record<Question["yieldTag"], [string, string, string]> = {
  Pharm: [
    "Target → pathway → intended and unintended effects",
    "Which effects would disappear if the intervention were more selective?",
    "Separate effects of the intended target from effects on other targets. Predict which remain when selectivity changes.",
  ],
  Pathophys: [
    "Initial disturbance → compensation → decompensation",
    "Which finding would reverse if compensation failed while the original problem persisted?",
    "Identify what changed first. Separate the direct effect from the response that opposes it, then remove that response.",
  ],
  Physiology: [
    "Controlled variable → sensor → feedback response",
    "What changes if the feedback signal is blocked?",
    "Name the variable being defended and the signal it sends. Compare the immediate disturbance with the later response.",
  ],
  Embryology: [
    "Developmental step → structure → function",
    "How would disrupting the same process earlier change the pattern?",
    "Trace the derivatives of the affected structure. Distinguish shared developmental origins from adjacent structures.",
  ],
  Anatomy: [
    "Location → structure at risk → functional deficit",
    "If the lesion moved beyond a branch point, which function would be spared?",
    "Trace the pathway and mark where branches leave. Use preserved function to localise the interruption.",
  ],
  Immunology: [
    "Trigger → immune response → tissue effect",
    "How would loss of one component change the response?",
    "Separate recognition, signalling and effector functions. Predict which steps still occur.",
  ],
  Micro: [
    "Exposure → entry → host defence → disease",
    "How could the same exposure lead to a different presentation in a different host?",
    "Distinguish properties of the organism from the host response. Change one host defence and predict the consequence.",
  ],
  "Biochem/Genetics": [
    "Gene or enzyme → pathway → phenotype",
    "What changes upstream and downstream if activity is reduced?",
    "Trace the relevant step, then compare the effect of losing the product with the effect of accumulating its precursor.",
  ],
  "Behavioral/Ethics": [
    "Stakeholders → competing principles → decision",
    "Which change in the situation would alter the decision?",
    "Identify the competing obligations. Change one assumption and explain whether the balance shifts.",
  ],
};
export function localOverview(points: StudyPoint[]): BigIdeasBriefData {
  const groups = new Map<string, StudyPoint[]>();
  for (const p of points) {
    const key = p.system + " · " + (p.yieldTag || "Mechanisms");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(p);
  }
  const ideas = Array.from(groups, ([title, ps]) => {
    const decision = ps.some(
      (p) => p.kind === "management" || p.kind === "contraindication",
    );
    const [corePrinciple, question, quickRefresher] = decision
      ? [
          "Clinical problem → treatment goal → constraints",
          "What change would make an otherwise appropriate intervention unsuitable?",
          "Start with the goal. Compare the expected benefit, immediate risks and what would require a different approach.",
        ]
      : (frameworks[ps[0].yieldTag ?? "Pathophys"] ?? frameworks.Pathophys);
    const id = "local-" + title;
    const linksTo = [...new Set(ps.map((p) => p.title))].slice(0, 4);
    return {
      idea: {
        id,
        title,
        relatedFactIds: ps.map((p) => p.factId || p.id),
        corePrinciple: ps[0].objective || ps[0].fact || corePrinciple,
        linksTo,
      },
      check: { id, conceptTitle: title, question, quickRefresher },
    };
  });
  return {
    summary:
      "Study outline · Use these models to reason through unfamiliar scenarios. Build a lesson for explanations tailored to your sources.",
    generatedAt: 0,
    bigIdeas: ideas.map((x) => x.idea),
    readinessChecks: ideas.map((x) => x.check),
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
