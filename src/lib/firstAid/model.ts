import type {
  Block,
  ExtractedFact,
  ItemState,
  Question,
  Session,
} from "../types";
import type { DifficultyTier } from "../ai/schemas";
export const presets = { Foundation: 0.8, Standard: 0.4, Challenge: 0 };
export type Preset = keyof typeof presets;
export interface Section {
  docId: string;
  edition: string;
  name: string;
  start: number;
  end: number;
  pages: number;
  preset: Preset;
  niche: boolean;
  target: number;
  retest?: boolean;
  facts: ExtractedFact[];
  completedPages: number[];
  attempted: string[];
  held: { reason: string; question?: Question }[];
  ready?: boolean;
  firstReady?: number;
}
export function mix(count: number, preset: Preset, niche: boolean) {
  const detail = niche ? Math.round(count / 5) : 0;
  const easy = Math.round((count - detail) * presets[preset]);
  return { easy, applied: count - detail - easy, detail };
}
export function objectives(section: Section) {
  const seen = new Set<string>();
  const queue = section.facts.filter((f) => {
    const key = normalise(f.title);
    if (seen.has(key) || !key) return false;
    seen.add(key);
    return true;
  });
  const { detail } = mix(section.target, section.preset, section.niche);
  const rare = queue.filter((f) => f.kind === "niche_pearl").slice(0, detail);
  const core = queue
    .filter((f) => f.kind === "big_concept")
    .slice(0, section.target - rare.length);
  const easy = Math.round(core.length * presets[section.preset]);
  return [...core, ...rare].map(
    (fact, i): { fact: ExtractedFact; tier: DifficultyTier } => ({
      fact,
      tier: i < easy ? "foundation" : i < core.length ? "clinical" : "niche",
    }),
  );
}
export const normalise = (s: string) =>
  s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
export function nextPage(s: Section) {
  return (
    "/pdf/?" +
    new URLSearchParams({
      doc: s.docId,
      page: String(Math.min(s.end + 1, s.pages)),
      fa: "1",
    })
  );
}
export const intervals = [1, 3, 7, 21];
export type Weakness = {
  q: Question;
  item: ItemState;
  stage: number;
  due: number;
  at: number;
};
export function progress(
  blocks: Block[],
  sessions: Map<string, Session>,
  questions: Map<string, Question>,
) {
  const weak = new Map<string, Weakness>(),
    tested = new Set<string>(),
    read = new Set<string>(),
    seen = new Set<string>();
  let delayed = 0,
    passed = 0,
    completed = 0,
    first = 0,
    correct = 0,
    explained = 0,
    checks = 0;
  const ordered = blocks
    .filter((b) => b.fa)
    .sort(
      (a, b) =>
        (sessions.get(a.id)?.completedAt ?? Infinity) -
        (sessions.get(b.id)?.completedAt ?? Infinity),
    );
  for (const b of ordered) {
    const fa = b.fa!,
      s = sessions.get(b.id);
    if (!fa.retest)
      for (let p = fa.start; p <= fa.end; p++) read.add(fa.edition + ":" + p);
    if (s?.status !== "completed") continue;
    if (!fa.retest) completed++;
    for (const id of b.questionIds) {
      const q = questions.get(id),
        item = s.items[id];
      if (!q?.conceptId || !item?.selected || seen.has(id)) continue;
      if (item.rubric && (item.rubric[0] < 3 || item.rubric[1] < 3)) continue;
      seen.add(id);
      const key = q.conceptId,
        old = weak.get(key),
        at = s.completedAt ?? s.startedAt;
      tested.add(key);
      if (item.explained != null) {
        checks++;
        if (item.explained) explained++;
      }
      const right = item.selected === (item.keySnapshot || q.correctChoiceId);
      const success = right && item.confidence !== "low" && !item.hinted;
      if (!fa.retest) {
        first++;
        if (right) correct++;
      }
      if (!success) {
        weak.set(key, { q, item, stage: 0, at, due: at + 86400000 });
      }
      if (fa.retest && old && at >= old.due) {
        delayed++;
        if (success) {
          passed++;
          const stage = old.stage + 1;
          weak.set(key, {
            ...old,
            stage,
            at,
            due:
              stage >= intervals.length
                ? Infinity
                : at + intervals[stage] * 86400000,
          });
        }
      }
    }
  }
  return {
    weak: [...weak.values()].sort((a, b) => a.due - b.due),
    read: read.size,
    tested: tested.size,
    delayed,
    passed,
    completed,
    first,
    correct,
    explained,
    checks,
  };
}
