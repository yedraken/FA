import type { Note, Exam, Flashcard, Question, SrsCard, MissReason } from "./types";
import type { planStudy } from "./planner";
import { maskClozeFront, revealClozeAnswer } from "./flashcards/medicalPipeline";
const weights = { Due: 40, Miss: 25, Weak: 15, Visual: 10, Pearl: 10 };
export type Bucket = keyof typeof weights;
export type Task = {
  id: string;
  bucket: Bucket;
  kind: string;
  topic: string;
  front: string;
  back: string;
  detail?: string;
  image?: string;
  locate?: Flashcard["locate"];
  card?: SrsCard;
  draft?: Flashcard;
  reason?: MissReason;
  priority: number;
  group: string;
};
export type Pace = Record<string, number>;
const words = (s: string) => s.trim().split(/\s+/).length;
export function estimate(t: Task, pace: Pace) {
  const read = words(t.front) / 4 + Math.min(20, words(t.back) / 5) + (t.image ? 5 : 0);
  return Math.ceil(Math.max(read, pace[t.kind] || read + 5));
}
export function adapt(pace: Pace, t: Task, seconds: number) {
  return { ...pace, [t.kind]: 0.65 * estimate(t, pace) + 0.35 * Math.min(90, Math.max(3, seconds)) };
}
export function nextTask(
  tasks: Task[],
  seconds: number,
  pace: Pace,
  counts: Partial<Record<Bucket, number>>,
  last: string,
) {
  const fit = tasks.filter((t) => estimate(t, pace) <= seconds);
  const overdue = fit.filter((t) => t.card && t.card.due < Date.now() - 86400000);
  const pool = overdue.length ? overdue : fit;
  const different = pool.filter((t) => t.group !== last);
  const sum = Object.values(counts).reduce((a, b) => a + b, 0) + 1;
  const score = (t: Task) => weights[t.bucket] * sum - (counts[t.bucket] || 0) * 100 + t.priority;
  return (different.length ? different : pool).reduce<Task | undefined>(
    (best, t) => (!best || score(t) > score(best) ? t : best),
    undefined,
  );
}
export function mistakes(q: Question, wrong: string | undefined, exam: Exam, reason?: MissReason) {
  const right = q.choices.find((c) => c.id === q.correctChoiceId)?.text?.trim();
  const other = q.choices.find((c) => c.id === wrong)?.text?.trim();
  const fact = (q.explanation.educationalObjective || q.sourceFact.fact || "").trim();
  const why = q.explanation.choiceBreakdown.find((x) => x.choiceId === wrong)?.text?.trim();
  const topic = q.explanation.faFactTag || q.sourceFact.title || q.system;
  const drafts: Flashcard[] = [];
  if (!right || words(right) > 12 || q.format === "arrow" || q.ehrTabs?.length) return drafts;
  function add(kind: string, front: string, back: string, detail?: string) {
    if (!front || !back || words(front) > 36 || words(back) > 55) return;
    drafts.push({
      id: "micro_" + exam + "_" + q.id + "_" + kind + (kind === "contrast" ? "_" + wrong : ""),
      front,
      back,
      mechanismPearl: detail,
      exam,
      topic,
      system: q.system,
      questionId: q.id,
      sourceType: "question",
      parentSourceId: q.id,
      createdAt: Date.now(),
      tags: ["micro", kind],
      cardType: "qa",
    });
  }
  const phrase = new RegExp(
    "(?<![\\p{L}\\p{N}])" + right.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&") + "(?![\\p{L}\\p{N}])",
    "giu",
  );
  if (right.length > 2 && fact.match(phrase))
    add("fact", fact.replace(phrase, "_____"), right, q.explanation.walkthrough?.slice(0, 700));
  if (other && other !== right && why && fact)
    add("contrast", "What distinguishes " + right + " from " + other + " in " + topic + "?", fact, why);
  if (
    q.stem &&
    q.leadIn &&
    !q.stem.match(phrase) &&
    !q.leadIn.match(phrase) &&
    !/following|except|least likely|figure|image|exhibit/i.test(q.leadIn + " " + q.stem)
  )
    add("application", q.stem + " " + q.leadIn, right, fact);
  if (!drafts.length && fact && topic && topic !== q.system && fact !== topic)
    add("pearl", "What is the key point from your missed question on " + topic + "?", fact);
  const preferred =
    reason === "trap" || reason === "second_guessed"
      ? "contrast"
      : reason === "misread"
        ? "application"
        : "fact";
  return drafts.sort((a, b) => Number(b.tags?.includes(preferred)) - Number(a.tags?.includes(preferred)));
}
export function pack(
  plan: ReturnType<typeof planStudy>,
  exam: Exam,
  reasons: Record<string, MissReason>,
  now = Date.now(),
  notes: Note[] = [],
) {
  const tasks: Task[] = [],
    existing = new Set(plan.fc.keys()),
    seen = new Set<string>();
  const weak = new Map(plan.rows.flatMap((row, i) => row.qs.map((q) => [q.id, i] as const)));
  function push(f: Flashcard, bucket: Bucket, priority: number, card?: SrsCard, reason?: MissReason) {
    const cloze = revealClozeAnswer(f.front);
    const front = maskClozeFront(f.front),
      back = cloze.answers.length ? cloze.answers.join(" · ") : f.back;
    const key = front + "|" + back + "|" + (f.diagram || "");
    if (!front.trim() || !back.trim() || words(front) > 55 || words(back) > 80 || seen.has(key)) return;
    seen.add(key);
    const kind = f.diagram
      ? "Diagram"
      : f.tags?.includes("contrast")
        ? "Differentiate"
        : cloze.answers.length
          ? "Cloze"
          : f.tags?.includes("application")
            ? "Apply"
            : "Recall";
    tasks.push({
      id: f.id,
      group: f.questionId || f.topic || f.id,
      bucket,
      kind,
      topic: f.topic || f.system || "Recall",
      priority,
      reason,
      front,
      back,
      detail: [cloze.answers.length ? f.back : "", f.mechanismPearl, f.distractorContrast]
        .filter(Boolean)
        .join("\n\n"),
      image: f.diagram,
      locate: f.locate,
      card,
      draft: card ? undefined : f,
    });
  }
  for (const c of plan.cards
    .filter((c) => !c.suspended && c.due <= now && c.flashcardId)
    .sort((a, b) => a.due - b.due)) {
    const f = plan.fc.get(c.flashcardId!);
    if (f)
      push(
        f,
        f.diagram ? "Visual" : c.reps ? "Due" : "Pearl",
        Math.min(30, Math.floor((now - c.due) / 86400000) + c.lapses * 2),
        c,
      );
  }
  const blocked = new Set(plan.cards.filter((c) => !c.flashcardId && c.suspended).map((c) => c.questionId));
  const tried = new Set<string>();
  for (const a of [...plan.attempts].sort((a, b) => b.at - a.at)) {
    if (tried.has(a.questionId) || blocked.has(a.questionId)) continue;
    tried.add(a.questionId);
    if (a.correct) continue;
    const why = reasons[a.questionId] || a.missReason || (a.confidence === "high" ? "trap" : "knowledge");
    const rank = weak.get(a.questionId) ?? 100;
    mistakes(a.q, a.selected, exam, why).forEach((f, i) => {
      if (!existing.has(f.id))
        push(
          f,
          rank < 5 && now - a.at > 86400000 ? "Weak" : "Miss",
          Math.max(0, 12 - rank) - i * 4,
          undefined,
          why,
        );
    });
  }
  const inScope = new Set(plan.questions.map((q) => q.id));
  for (const n of notes) {
    if (
      !n.starred ||
      !n.questionId ||
      !inScope.has(n.questionId) ||
      blocked.has(n.questionId) ||
      n.flashcardIds?.length ||
      words(n.text) > 55
    )
      continue;
    const id = "micro_note_" + exam + "_" + n.id;
    if (existing.has(id) || !n.topic || n.topic === n.text) continue;
    push(
      {
        id,
        front: "Recall your starred insight on " + n.topic + ".",
        back: n.text,
        system: n.system,
        exam,
        questionId: n.questionId,
        noteId: n.id,
        topic: n.topic,
        createdAt: now,
        sourceType: n.source === "tutor" ? "tutor" : "note",
      },
      "Pearl",
      1,
    );
  }
  return tasks;
}
