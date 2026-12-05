// Multi-token search, tag normalization, and topic/tag aggregation for the Question Library.

import type { Question } from "../types";

export function normalizeQuestionTags(raw: string | string[]): string[] {
  const arr = Array.isArray(raw) ? raw : raw.split(/[,;\n]+/);
  return Array.from(
    new Set(
      arr
        .map((t) =>
          t
            .trim()
            .replace(/^#+/, "")
            .toLowerCase()
            .replace(/\s+/g, "-"),
        )
        .filter((t) => t.length >= 2 && t.length <= 40),
    ),
  ).slice(0, 24);
}

/** Derived searchable topic label for grouping/filtering questions. */
export function questionTopicLabel(q: Question): string {
  const tag = q.explanation.faFactTag?.trim();
  if (tag && tag.length <= 72) return tag;
  const title = q.sourceFact.title?.trim();
  if (title) return title.slice(0, 72);
  return q.system;
}

/** Full-text + structured prefix search (`tag:foo`, `#foo`, `system:renal`, `topic:heart`, `has:image`). */
export function questionMatchesQuery(q: Question, rawQuery: string): boolean {
  const trimmed = rawQuery.trim();
  if (!trimmed) return true;

  const tokens = trimmed.match(/"[^"]+"|\S+/g) ?? [];
  if (!tokens.length) return true;

  const qTags = (q.tags ?? []).map((t) => t.toLowerCase());
  const topicText = `${q.sourceFact.title} ${q.sourceFact.fact} ${q.explanation.faFactTag}`.toLowerCase();
  const fullHaystack = [
    q.stem,
    q.leadIn,
    ...(q.choices ?? []).map((c) => c.text),
    ...(q.ehrTabs ?? []).flatMap((t) => [t.label, t.text ?? "", ...(t.table ?? []).flat()]),
    q.stimulus?.title ?? "",
    q.stimulus?.markdown ?? "",
    q.explanation.educationalObjective,
    q.explanation.walkthrough,
    q.explanation.faFactTag,
    q.explanation.comparisonTable,
    q.sourceExplanation ?? "",
    q.sourceFact.title,
    q.sourceFact.fact,
    q.sourceFact.ref?.label ?? "",
    q.sourceFact.ref?.docName ?? "",
    q.system,
    q.yieldTag,
    q.discipline ?? "",
    q.importInfo?.form ?? "",
    q.importInfo?.externalId ?? "",
    ...qTags,
  ]
    .join(" ")
    .toLowerCase();

  for (const rawTok of tokens) {
    const tok = rawTok.replace(/^"|"$/g, "").toLowerCase();
    if (!tok) continue;

    if (tok.startsWith("#") || tok.startsWith("tag:")) {
      const want = tok.startsWith("#") ? tok.slice(1) : tok.slice(4);
      if (!want) continue;
      if (!qTags.some((t) => t.includes(want))) return false;
      continue;
    }

    if (tok.startsWith("system:")) {
      const want = tok.slice(7);
      if (want && !q.system.toLowerCase().includes(want)) return false;
      continue;
    }

    if (tok.startsWith("topic:")) {
      const want = tok.slice(6);
      if (want && !topicText.includes(want)) return false;
      continue;
    }

    if (tok === "has:image" || tok === "has:figure" || tok === "has:media") {
      if (!(q.images && q.images.length > 0)) return false;
      continue;
    }

    if (tok === "has:graph") {
      if (!(q.images && q.images.some((im) => !!im.graphSpec))) return false;
      continue;
    }

    if (!fullHaystack.includes(tok)) return false;
  }

  return true;
}

export function collectTopTags(questions: Question[], limit = 24): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const q of questions) {
    for (const t of q.tags ?? []) {
      const norm = t.toLowerCase();
      counts.set(norm, (counts.get(norm) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, limit);
}

export function collectTopTopics(questions: Question[], limit = 40): { topic: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const q of questions) {
    const label = questionTopicLabel(q);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([topic, count]) => ({ topic, count }))
    .sort((a, b) => b.count - a.count || a.topic.localeCompare(b.topic))
    .slice(0, limit);
}
