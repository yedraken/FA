import { mastery } from "./conceptStore";
import type { Question, Flashcard, SrsCard, ReviewLog, Session } from "./types";
import type { WardEncounter } from "./ward/types";
export function buildQueue(
  minutes: number,
  qs: Question[],
  fc: Flashcard[],
  cards: SrsCard[],
  logs: ReviewLog[],
  sessions: Session[],
  ward: WardEncounter[],
  now = Date.now(),
  priorities:import("./planner").Topic[]=[] ,
) {
  const scores=new Map(priorities.flatMap(t=>t.qs.map(q=>[q.id,t.score] as const)))
  const m = mastery(qs, sessions, ward, logs, cards, fc);
  const questions = new Map(qs.map((q) => [q.id, q]));
  const flash = new Map(fc.map((f) => [f.id, f]));
  const byQuestion = new Map(
    cards.filter((c) => !c.flashcardId).map((c) => [c.questionId, c]),
  );
  const tasks: {
    id: string;
    kind: string;
    front: string;
    back: string;
    image?: string;
    locate?:Flashcard['locate'];
    card?: SrsCard;
    q?: Question;
    wardId?: string;
  }[] = [];
  const seen = new Set<string>();
  function add(t: (typeof tasks)[number]) {
    if (!seen.has(t.id) && t.front.trim() && t.back.trim()) {
      tasks.push(t);
      seen.add(t.id);
    }
  }
  const due = cards
    .filter((c) => !c.suspended && c.due <= now)
    .sort((a, b) => a.due - b.due);
  function flashTask(c: SrsCard) {
    const f = flash.get(c.flashcardId!);
    if (f)
      add({
        id: c.id,
        kind: f.diagram
          ? "Diagram"
          : f.sourceType === "ward"
            ? "Ward"
            : "Recall",
        front: f.front,
        back:
          [f.back, f.mechanismPearl, f.distractorContrast]
            .filter(Boolean)
            .join("\n\n") || f.front,
        image: f.diagram, locate:f.locate,
        card: c,
      });
  }
  function question(q: Question) {
    if (
      q.ehrTabs?.length ||
      q.stimulus ||
      q.images?.some((i) => i.placement !== "explanation") ||
      q.arrowHeaders?.length
    )
      return;
    const card = byQuestion.get(q.id);
    if (card && (card.suspended || card.due > now)) return;
    const answer = q.choices.find((c) => c.id === q.correctChoiceId);
    if (answer)
      add({
        id: "q:" + q.id,
        q,
        card,
        kind: "Question",
        front: [
          q.stem,
          q.leadIn,
          ...q.choices.map((c) => c.id + ". " + c.text),
        ].join("\n\n"),
        back: [
          answer.id + ". " + answer.text,
          q.explanation.educationalObjective || q.sourceFact.fact,
        ].join("\n\n"),
      });
  }
  const weak = qs
    .filter((q) => m.get(m.resolve(q)).answered > 0)
    .sort((a, b) => (scores.get(b.id)??m.weakness(b)) - (scores.get(a.id)??m.weakness(a)));
  if (minutes >= 5 || !minutes) {
    const q = weak.find(
      (q) =>
        m.weakness(q) > 0 &&
        !byQuestion.get(q.id)?.suspended &&
        (byQuestion.get(q.id)?.due ?? 0) <= now,
    );
    if (q) question(q);
    const e = ward
      .filter((e) => e.truth && e.evaluation && e.status === "done")
      .sort(
        (a, b) =>
          Number(b.questionId === q?.id) - Number(a.questionId === q?.id) ||
          a.evaluation!.score - b.evaluation!.score,
      )[0];
    if (e?.truth)
      add({
        id: "w:" + e.id,
        kind: "Ward decision",
        front:
          (e.truth.handoff || e.truth.chiefComplaint) +
          "\n\nWhat is your working diagnosis and next step?",
        back: e.truth.diagnosis + "\n\n" + e.evaluation!.debrief,
        wardId: e.id,
      });
    else if (q)
      add({
        id: "wq:" + q.id,
        kind: "Clinical reasoning",
        front: q.stem + "\n\nWhich finding best supports your answer?",
        back: q.explanation.walkthrough || q.sourceFact.fact,
      });
  }
  if (minutes === 3 || minutes === 10 || !minutes) {
    const diagram = due.find((c) => flash.get(c.flashcardId!)?.diagram);
    if (diagram) flashTask(diagram);
  }
  for (const c of due) {
    if (c.flashcardId) flashTask(c);
    else {
      const q = questions.get(c.questionId);
      if (q) question(q);
    }
  }
  for (const q of weak) if (!byQuestion.has(q.id)) question(q);
  return tasks.slice(
    0,
    ({ 1: 5, 3: 8, 5: 10, 10: 20 } as Record<number, number>)[minutes] ??
      tasks.length,
  );
}
