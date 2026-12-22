"use client";
import { useState, useEffect, useRef } from "react";
import {Prediction} from "@/components/Prediction";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  actions,
  planStudy,
  pickQuestions,
  loadStudy,
  type Plan,
  type Topic,
} from "@/lib/planner";
import { getOne, putOne } from "@/lib/db/qbankDb";
import { recordReview } from "@/lib/srs/deck";
import {
  maskClozeFront,
  revealClozeAnswer,
} from "@/lib/flashcards/medicalPipeline";
import { Markdown } from "@/components/ui/Markdown";
import {
  EXAM_LABELS,
  type Exam,
  type Block,
  type SrsRating,
  type SrsCard,
} from "@/lib/types";
import { uid } from "@/lib/util/id";
import { btn, card } from "@/components/ui/buttons";
import { sourceRefPdfHref } from "@/lib/util/sourceRef";
import { QuestionFigures } from "@/components/simulator/QuestionFigures";
import { getExam } from "@/lib/exam";
import { wardHref } from "@/lib/ward/links";
type Context = { blocks:Block[];plan: Plan; rows: Topic[]; mode: string; after?: Block };
export default function Focus() {
  const router = useRouter();
  const [ctx, set] = useState<Context>(),
    [error, fail] = useState("");
  const [busy, working] = useState(false),
    lock = useRef(false);
  const [stage, move] = useState("intro"),
    [shown, show] = useState(false),
    [index, go] = useState(0);
  const [passed, pass] = useState(0);
  useEffect(() => {
    let alive = true;
    async function init() {
      const params = new URLSearchParams(location.search);
      const id = params.get("after");
      const after = id ? await getOne("blocks", id) : undefined;
      const exam = after?.exam ?? ((params.get("exam") as Exam) || getExam());
      const data=await loadStudy();
      const plan = planStudy(data, exam);
      const mode = after?.focus?.mode || params.get("mode") || "mixed";
      const first = plan.rows.find((t) => t.key === params.get("topic"));
      const rows = after?.focus
        ? after.focus.topics.flatMap(
            (k) => plan.rows.find((t) => t.key === k) ?? [],
          )
        : first
          ? [
              first,
              ...(mode === "mixed"
                ? plan.rows.filter((t) => t !== first).slice(0, 4)
                : []),
            ]
          : [];
      if (!alive) return;
      if (!rows.length)
        throw Error(
          params.get("topic")
            ? "This topic is no longer available. Choose another priority in Stats."
            : "Choose a topic to practise from your priorities in Stats.",
        );
      set({blocks:data.blocks, plan, rows, mode, after });
      move(
        after || mode === "ward"
          ? "case"
          : mode === "recall"
            ? "cards"
            : "intro",
      );
    }
    void init().catch((e) => {
      if (alive) fail(e instanceof Error ? e.message : String(e));
    });
    return () => {
      alive = false;
    };
  }, []);
  if (!ctx)
    return error ? (
      <div className={`${card} mx-auto mt-6 max-w-md space-y-3 p-5 text-center`} role="alert">
        <p className="text-sm">{error}</p>
        <Link href="/stats/" className={btn.primary}>
          Back to Stats
        </Link>
      </div>
    ) : (
      <p className="mt-6 text-center text-sm text-app-muted">Preparing your practice…</p>
    );
  const { plan, rows, mode, after } = ctx;
  const t = rows[0];
  const qs = pickQuestions(rows, mode);
  const example =
    t.failed.at(-1)?.q || t.qs.find((q) => q.sourceFact.fact) || qs[0];
  const encounter = rows.flatMap((x) => x.cases).find((e) => e.truth);
  const due = rows
    .flatMap((x) => x.due)
    .filter((c) =>
      c.flashcardId
        ? plan.fc.has(c.flashcardId)
        : rows.some((x) =>
            x.qs.some(
              (q) =>
                q.id === c.questionId &&
                !q.images?.length &&
                !q.stimulus &&
                !q.ehrTabs?.length &&
                !q.arrowHeaders?.length,
            ),
          ),
    )
    .sort((a, b) => a.due - b.due)
    .slice(0, 5);
  const current = due[index];
  const fc = plan.fc.get(current?.flashcardId || "");
  const q = plan.questions.find((x) => x.id === current?.questionId);
  const prompt = fc
    ? maskClozeFront(fc.front)
    : [
        q?.stem,
        q?.leadIn,
        ...(q?.choices.map((c) => c.id + ". " + c.text) || []),
      ].join("\n\n");
  const answer = fc
    ? [
        revealClozeAnswer(fc.front).answers.join(" · "),
        fc.back,
        fc.mechanismPearl,
      ]
        .filter(Boolean)
        .join("\n\n")
    : [
        q?.choices.find((c) => c.id === q.correctChoiceId)?.text,
        q?.explanation.educationalObjective || q?.sourceFact.fact,
      ].join("\n\n");
  const pdf = sourceRefPdfHref(example?.sourceFact.ref);
  function next(s: string) {
    move(s);
    show(false);
    window.scrollTo(0, 0);
  }
  async function save(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    working(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(String(e));
    } finally {
      lock.current = false;
      working(false);
    }
  }
  async function launch() {
    if (!qs.length) {
      next("case");
      return;
    }
    const b: Block = {
      id: uid("focus"),
      title: "Focused practice",
      exam: t.exam,
      kind: "review",
      createdAt: Date.now(),
      questionIds: qs.map((q) => q.id),
      focus: { topics: rows.map((x) => x.key), mode },
      settings: {
        exam: t.exam,
        count: qs.length,
        uworldPercent: 50,
        nichePercent: 50,
        formats: ["vignette"],
        mode: mode === "timed" ? "timed" : "tutor",
        llmReview: false,
      },
    };
    await putOne("blocks", b);
    router.push("/exam/?id=" + encodeURIComponent(b.id));
  }
  async function grade(c: SrsCard, r: SrsRating) {
    const fresh = await getOne("cards", c.id);
    if (
      fresh &&
      !fresh.suspended &&
      fresh.due === c.due &&
      fresh.reps === c.reps
    ) {
      await recordReview(fresh, r);
      if (r >= 3) pass((v) => v + 1);
    }
    go((i) => i + 1);
    show(false);
    window.scrollTo(0, 0);
  }
  const session = plan.sessions.find((s) => s.blockId === after?.id);

  const steps = ["Learn", "Questions", "Case", "Recall"].filter(
    (_, i) =>
      i === 3 ||
      (mode !== "recall" &&
        (i === 2 || (mode !== "ward" && (i === 0 || qs.length > 0)))),
  );
  return (
    <main className="mx-auto max-w-2xl space-y-4 pb-12">
      <Link href="/stats/" className="text-sm text-app-accent">
        ← Stats
      </Link>
      <p className="text-sm text-app-muted">
        {EXAM_LABELS[t.exam]} ·{" "}
        {mode === "mixed"
          ? "Fix my weaknesses"
          : mode === "ward"
            ? actions.ward
            : mode === "recall"
              ? actions.recall
              : actions[t.action]}
      </p>
      <ol
        aria-label="Practice sequence"
        className="grid grid-flow-col auto-cols-fr gap-1 text-center text-xs font-semibold"
      >
        {steps.map((name, i) => {
          const currentStep =
            stage === "intro"
              ? 0
              : stage === "case"
                ? steps.indexOf("Case")
                : current
                  ? steps.indexOf("Recall")
                  : steps.length;
          return (
            <li
              key={name}
              aria-current={i === currentStep ? "step" : undefined}
              className={
                "rounded-lg py-2 " +
                (i === currentStep
                  ? "bg-app-accent text-white"
                  : i < currentStep
                    ? "bg-app-accent-soft text-app-accent"
                    : "bg-app-surface text-app-muted")
              }
            >
              {name}
            </li>
          );
        })}
      </ol>
      <h1 className="break-words text-2xl font-bold">{stage==="intro"?"Focused practice":t.title}</h1>
      {error && <p role="alert">{error}</p>}
      {stage === "intro" && (
        <section className={card + " space-y-4 p-4"}>
          <p className="text-sm">
            {qs.length} questions ·{" "}
            {encounter ? "1 saved case" : "Clinical reasoning"} · {due.length}{" "}
            due reviews · Reassessment
          </p>
          {mode !== "timed" &&
            rows.slice(0, 3).map((x) => {
              const source = x.qs[0];
              const lesson=ctx.blocks.find(b=>b.id===source?.blockId)?.readiness?.bigIdeas.find(i=>i.relatedFactIds.includes(source?.sourceFact.factId??""));
              const idea = lesson?.corePrinciple || source?.explanation.educationalObjective || source?.sourceFact.fact;
              return source ? (
                <details key={x.key} open={false}>
                  <summary className="cursor-pointer font-semibold">
                    Show hint · topic {rows.indexOf(x)+1}
                  </summary>
                  {idea && <p className="my-2">{idea}</p>}
                  {x.exam==="step1"&&<Prediction q={source} docId={source.sourceFact.ref?.docId??""} page={source.sourceFact.ref?.pdfPage??1}/>}
                  <details>
                    <summary>Show source detail</summary>
                    <Markdown
                      text={
                        source.sourceFact.fact ||
                        source.explanation.educationalObjective
                      }
                    />
                    {source.images && (
                      <QuestionFigures
                        images={source.images}
                        show="explanation"
                      />
                    )}
                  </details>
                </details>
              ) : null;
            })}
          {pdf && (
            <Link className="block text-app-accent" href={pdf}>
              Open source page →
            </Link>
          )}
          {mode === "read" && (
            <p>
              For each item, identify the task and highlight the qualifier that
              rules out your first instinct.
            </p>
          )}
          <button
            disabled={busy}
            className={btn.primary}
            onClick={() => save(launch)}
          >
            {qs.length
              ? "Start " +
                qs.length +
                (mode === "timed" ? " timed" : " tutor") +
                " questions"
              : "Continue to practice"}
          </button>
        </section>
      )}
      {stage === "case" && (
        <section className={card + " space-y-4 p-4"}>
          <h2 className="font-semibold">Clinical decision</h2>
          <Link className="block text-app-accent" href="/ward/">Ward quick drills · ECG, radiology and previous decisions</Link>
          {encounter?.truth ? (
            <>
              <p>{encounter.truth.handoff || encounter.truth.chiefComplaint}</p>
              <p>What is the likely diagnosis and safest next step?</p>
              <details>
                <summary>Compare with your debrief</summary>
                <Markdown text={encounter.evaluation!.debrief} />
                <Link href={"/ward/?id=" + encodeURIComponent(encounter.id)}>
                  Open case →
                </Link>
              </details>
            </>
          ) : example ? (
            <>
              <p>{example.stem}</p>
              <p>Which finding changes your decision? Explain the mechanism.</p>
              <details>
                <summary>Compare your reasoning</summary>
                <Markdown
                  text={
                    example.explanation.walkthrough || example.sourceFact.fact
                  }
                />
              </details>
            </>
          ) : (
            <p>No saved case yet.</p>
          )}
          {example && (
            <Link
              className="block text-app-accent"
              href={wardHref({
                q: example.id,
                topic: example.sourceFact.title,
                mode: "disclosure",
                modifier: "realistic",
              })}
            >
              Optional new Ward case · AI
            </Link>
          )}
          <button className={btn.primary} onClick={() => next("cards")}>
            Continue to recall →
          </button>
        </section>
      )}
      {stage === "cards" && current && (
        <section className={card + " space-y-4 p-4"}>
          <b>
            Recall {index + 1} of {due.length}
          </b>
          {fc?.diagram?.startsWith("data:image/") && (
            <img alt="Find the missing label" src={fc.diagram} />
          )}
          <Markdown text={prompt} />
          {shown ? (
            <>
              <Markdown text={answer} />
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {["Again", "Hard", "Good", "Easy"].map((s, i) => (
                  <button
                    className={btn.secondary}
                    disabled={busy}
                    key={s}
                    onClick={() =>
                      save(() => grade(current, (i + 1) as SrsRating))
                    }
                  >
                    {s}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <button className={btn.primary} onClick={() => show(true)}>
              Reveal answer
            </button>
          )}
        </section>
      )}
      {stage === "cards" && !current && (
        <section className={card + " space-y-3 p-4"}>
          <h2 className="text-xl font-bold">Session complete · Reassess</h2>
          {session && (
            <p>
              {
                after!.questionIds.filter(
                  (id) =>
                    plan.questions.find((q) => q.id === id)?.correctChoiceId ===
                      session.items[id]?.selected &&
                    session.items[id]?.selected,
                ).length
              }
              /{after!.questionIds.length} questions correct
            </p>
          )}
          <p>
            {index
              ? passed + " of " + index + " reviews rated Good or Easy."
              : "No eligible cards due for this topic."}
          </p>
          {example && (
            <>
              <p>
                Without looking, explain the rule behind{" "}
                {example.sourceFact.title}. What would change your answer?
              </p>
              <details>
                <summary>Check the rule</summary>
                <Markdown
                  text={
                    example.explanation.educationalObjective ||
                    example.sourceFact.fact
                  }
                />
              </details>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Link href="/stats/" className={btn.primary}>
              See updated priorities →
            </Link>
            <Link href="/quick/" className={btn.secondary}>
              Another timed session
            </Link>
          </div>
        </section>
      )}
    </main>
  );
}
