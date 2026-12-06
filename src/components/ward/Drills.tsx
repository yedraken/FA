"use client";
// Quick ward drills (60–90 s each), usable inside the exam view and on the Ward page:
//   ✍️ Blank-page problem representation + 3-tier DDx + A&P (graded against your DDx atlas)
//   ⚖️ Script concordance 3-pack (scored against a 10-attending panel)
//   📊 Pre/post-test odds with test/treat thresholds (Brier-scored)

import { useEffect, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { Markdown } from "@/components/ui/Markdown";
import { hasKey } from "@/lib/ai/client";
import { addFlashcards, createNote } from "@/lib/notes";
import { FLASHCARD_DECKS, examOf, type Exam, type FlashcardDeck, type OrganSystem, type Question } from "@/lib/types";
import { uid } from "@/lib/util/id";
import { matchTopicToDdx } from "@/lib/ward/ddxCatalog";
import { SCT_LABELS, brier, posttest, sctItemCredit, sctScore, thresholdDecision } from "@/lib/ward/scoring";
import { gradeBlankPageSynthesis, generateBayesianDrill, generateSctSet, questionTopic } from "@/lib/ward/service";
import { loadCatalog, putEncounter } from "@/lib/ward/store";
import type { BayesianDrill, BayesianDrillRecord, SctDrillRecord, SctItem, SyndromeDdxSchema, SynthesisRecord, WardEncounter } from "@/lib/ward/types";
import { wardTheme, type WardTheme } from "./theme";

export interface DrillSubject {
  topic: string;
  context?: string;
  vignette?: string;
  answer?: string;
  objective?: string;
  system: OrganSystem;
  exam: Exam;
  questionId?: string;
}

export function subjectFromQuestion(q: Question): DrillSubject {
  const { topic, context } = questionTopic(q);
  return {
    topic,
    context,
    vignette: `${q.stem}\n\n${q.leadIn}`,
    answer: q.choices.find((c) => c.id === q.correctChoiceId)?.text,
    objective: q.explanation.educationalObjective,
    system: q.system,
    exam: examOf(q),
    questionId: q.id,
  };
}

async function saveDrill(s: DrillSubject, mode: WardEncounter["mode"], drill: WardEncounter["drill"]): Promise<void> {
  const now = Date.now();
  await putEncounter({
    id: uid("ward"),
    mode,
    ...(s.questionId ? { questionId: s.questionId } : {}),
    topic: s.topic,
    system: s.system,
    exam: s.exam,
    modifier: "clean",
    status: "done",
    clockMin: 0,
    turns: [],
    orders: [],
    drill,
    createdAt: now,
    updatedAt: now,
  });
}

const lines = (s: string) =>
  s
    .split(/\n|;|,(?![^(]*\))/)
    .map((x) => x.trim())
    .filter(Boolean);

/** The DDx complaint that best fits a vignette (presenting problem first, else where the answer sits). */
export async function referenceSchemaFor(s: DrillSubject): Promise<SyndromeDdxSchema | undefined> {
  const cat = await loadCatalog();
  const byComplaint = matchTopicToDdx((s.vignette ?? "").slice(0, 600), cat, 5).find((m) => m.kind === "complaint");
  if (byComplaint) return byComplaint.schema;
  return matchTopicToDdx(s.answer || s.topic, cat, 3)[0]?.schema;
}

function DrillCaptureBar({
  subject,
  theme,
  noteTitle,
  noteText,
  defaultFront,
  defaultBack,
  defaultDeck = "clinical_pearls",
}: {
  subject: DrillSubject;
  theme: WardTheme;
  noteTitle: string;
  noteText: string;
  defaultFront: string;
  defaultBack: string;
  defaultDeck?: FlashcardDeck;
}) {
  const T = wardTheme(theme);
  const [open, setOpen] = useState(false);
  const [front, setFront] = useState(defaultFront);
  const [back, setBack] = useState(defaultBack);
  const [deck, setDeck] = useState<FlashcardDeck>(defaultDeck);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    setFront(defaultFront);
    setBack(defaultBack);
  }, [defaultFront, defaultBack]);

  const showToast = (m: string) => {
    setToast(m);
    setTimeout(() => setToast((cur) => (cur === m ? null : cur)), 3200);
  };

  const saveNote = async () => {
    await createNote({
      title: noteTitle,
      text: noteText,
      source: "ward",
      system: subject.system,
      topic: subject.topic,
      questionId: subject.questionId,
    });
    showToast("Saved to Notes (Ward)");
  };

  const saveCard = async () => {
    if (!front.trim() || !back.trim()) return;
    await addFlashcards(
      [{ front: front.trim(), back: back.trim(), tier: "key_fact", deck, context: `Ward drill · ${subject.topic}` }],
      { topic: subject.topic, system: subject.system, questionId: subject.questionId, deck },
    );
    const meta = FLASHCARD_DECKS.find((d) => d.id === deck);
    setOpen(false);
    showToast(`Added card to ${meta?.label ?? "Review"}`);
  };

  return (
    <div className={`space-y-2 border-t ${T.border} pt-2`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={T.btn} onClick={() => void saveNote()}>
          ☆ Save to Notes
        </button>
        <button type="button" className={T.btn} onClick={() => setOpen((v) => !v)}>
          {open ? "Close card maker" : "+ Make flashcard"}
        </button>
        {toast && <span className="text-xs font-medium text-emerald-600">✓ {toast}</span>}
      </div>
      {open && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={T.muted}>Deck:</span>
            <select
              aria-label="Flashcard deck"
              value={deck}
              onChange={(e) => setDeck(e.target.value as FlashcardDeck)}
              className={`rounded border ${T.border} bg-transparent px-2 py-1 text-xs font-medium`}
            >
              {FLASHCARD_DECKS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.icon} {d.label}
                </option>
              ))}
            </select>
          </div>
          <textarea className={`${T.input} min-h-12`} value={front} onChange={(e) => setFront(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="Front (question / clinical cue)" />
          <textarea className={`${T.input} min-h-14`} value={back} onChange={(e) => setBack(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="Back (clinical pearl / insight)" />
          <button type="button" className={T.accentBtn} disabled={!front.trim() || !back.trim()} onClick={() => void saveCard()}>
            Save flashcard
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

export function BlankPageDrill({ subject, theme = "app", stage = "post", onDone }: { subject: DrillSubject; theme?: WardTheme; stage?: "pre" | "post"; onDone?: (r: SynthesisRecord) => void }) {
  const T = wardTheme(theme);
  const [pr, setPr] = useState("");
  const [likely, setLikely] = useState("");
  const [mnm, setMnm] = useState("");
  const [mimics, setMimics] = useState("");
  const [ap, setAp] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<SynthesisRecord | null>(null);
  const [schema, setSchema] = useState<SyndromeDdxSchema | undefined>();

  useEffect(() => {
    setResult(null);
    void referenceSchemaFor(subject).then(setSchema);
  }, [subject]);

  const grade = async () => {
    if (!hasKey()) return openSettings();
    setBusy(true);
    setErr(null);
    try {
      const attempt = { problemRepresentation: pr.trim(), likely: lines(likely), mustNotMiss: lines(mnm), mimics: lines(mimics), assessmentPlan: ap.trim() };
      const g = await gradeBlankPageSynthesis({ vignette: subject.vignette ?? subject.context ?? subject.topic, answer: subject.answer, objective: subject.objective, schema, attempt });
      const rec: SynthesisRecord = { kind: "synthesis", stage, ...attempt, grade: g };
      setResult(rec);
      await saveDrill(subject, "synthesis", rec);
      onDone?.(rec);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 text-sm">
      <p className={T.muted}>Commit before you look anything up: a one-line problem representation, a 3-tier differential and your assessment &amp; plan.</p>
      <label className="block">
        <span className="text-xs font-semibold">Problem representation (one line)</span>
        <textarea className={`${T.input} min-h-14`} value={pr} onChange={(e) => setPr(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="e.g. 24M with T1DM, acute severe epigastric pain + vomiting, high anion gap acidosis, lipaemic serum" />
      </label>
      <div className="grid gap-2 sm:grid-cols-3">
        {(
          [
            ["Likely", likely, setLikely],
            ["⚑ Must not miss", mnm, setMnm],
            ["Mimics", mimics, setMimics],
          ] as const
        ).map(([label, v, set]) => (
          <label key={label} className="block">
            <span className="text-xs font-semibold">{label}</span>
            <textarea className={`${T.input} min-h-20`} value={v} onChange={(e) => set(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="one per line" />
          </label>
        ))}
      </div>
      <label className="block">
        <span className="text-xs font-semibold">Assessment &amp; plan</span>
        <textarea className={`${T.input} min-h-16`} value={ap} onChange={(e) => setAp(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="Leading diagnosis because…; next steps: …" />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={T.accentBtn} disabled={busy || (!pr.trim() && !likely.trim())} onClick={() => void grade()}>
          {busy ? "Grading…" : "Grade my synthesis"}
        </button>
        {schema && <span className={`text-xs ${T.muted}`}>Graded against your DDx for “{schema.presentingProblem}”</span>}
        {err && <span className="text-xs text-red-600">{err}</span>}
      </div>
      {result?.grade && (
        <div className={`space-y-2 rounded-md border ${T.border} ${T.panel} p-3`}>
          <div className="flex items-center gap-2">
            <span className="text-lg font-bold">{result.grade.score}/100</span>
            {result.grade.missed.length > 0 && <span className="text-xs text-red-600">Missed: {result.grade.missed.join(", ")}</span>}
          </div>
          {result.grade.qualifiers.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {result.grade.qualifiers.map((q) => (
                <span key={q} className={`${T.chip} ${q.startsWith("missing:") ? "!border-amber-500 text-amber-600" : ""}`}>
                  {q}
                </span>
              ))}
            </div>
          )}
          <Markdown text={result.grade.feedback} />
          {schema && (
            <details className="text-xs">
              <summary className="cursor-pointer font-semibold">⚑ Must-not-miss on your “{schema.presentingProblem}” list</summary>
              <p className="mt-1">{schema.buckets.mustNotMiss.map((e) => e.diagnosis).join(" · ")}</p>
            </details>
          )}
          <DrillCaptureBar
            subject={subject}
            theme={theme}
            noteTitle={`A&P synthesis: ${subject.topic}`}
            noteText={`**Problem representation:** ${result.problemRepresentation || "—"}\n\n**Score:** ${result.grade.score}/100${result.grade.missed.length ? `\n\n**Missed must-not-miss:** ${result.grade.missed.join(", ")}` : ""}\n\n${result.grade.feedback}`}
            defaultFront={`Clinical synthesis (${subject.topic}): what must-not-miss diagnoses & bedside plan decide this presentation?`}
            defaultBack={result.grade.missed.length ? `Must-not-miss: ${result.grade.missed.join(", ")}. ${result.grade.feedback.slice(0, 320)}` : result.grade.feedback.slice(0, 360)}
            defaultDeck="clinical_pearls"
          />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

export function SctDrill({ subject, theme = "app" }: { subject: DrillSubject; theme?: WardTheme }) {
  const T = wardTheme(theme);
  const [set, setSet] = useState<{ vignette: string; items: SctItem[] } | null>(null);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const make = async () => {
    if (!hasKey()) return openSettings();
    setBusy(true);
    setErr(null);
    setDone(false);
    try {
      const s = await generateSctSet(subject.topic, subject.context, subject.exam);
      setSet(s);
      setAnswers(s.items.map(() => null));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!set) return;
    setDone(true);
    const rec: SctDrillRecord = { kind: "sct", vignette: set.vignette, items: set.items, answers, score: sctScore(set.items, answers) };
    await saveDrill(subject, "sct", rec);
  };

  return (
    <div className="space-y-2 text-sm">
      <p className={T.muted}>Grey-zone reasoning: how does each new finding shift your hypothesis? Scored against how 10 attendings answered.</p>
      {!set && (
        <button type="button" className={T.accentBtn} disabled={busy} onClick={() => void make()}>
          {busy ? "Writing the SCT set…" : "Start an SCT 3-pack"}
        </button>
      )}
      {err && <p className="text-xs text-red-600">{err}</p>}
      {set && (
        <>
          <div className={`rounded-md border ${T.border} ${T.panel} px-3 py-2`}>{set.vignette}</div>
          {set.items.map((it, i) => (
            <div key={i} className={`rounded-md border ${T.border} px-3 py-2`}>
              <div>
                If you were thinking of <strong>{it.hypothesis}</strong>… and then you find <strong>{it.newInfo}</strong>, the hypothesis becomes:
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {SCT_LABELS.map((l, k) => {
                  const pick = answers[i] === k;
                  const votes = it.panel[k];
                  return (
                    <button
                      key={l}
                      type="button"
                      disabled={done}
                      onClick={() => setAnswers(answers.map((a, j) => (j === i ? k : a)))}
                      className={`relative min-w-[96px] flex-1 overflow-hidden rounded border px-2 py-1 text-xs ${pick ? "border-sky-500 bg-sky-500/15 font-semibold" : T.border}`}
                    >
                      {done && <span className="absolute inset-y-0 left-0 bg-emerald-500/20" style={{ width: `${votes * 10}%` }} aria-hidden />}
                      <span className="relative">
                        {k - 2 > 0 ? `+${k - 2}` : k - 2} {l}
                        {done ? ` · ${votes}/10` : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
              {done && (
                <div className={`mt-1 text-xs ${T.muted}`}>
                  Credit {Math.round(sctItemCredit(it, answers[i]) * 100)}% — {it.rationale}
                </div>
              )}
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            {!done ? (
              <button type="button" className={T.accentBtn} disabled={answers.some((a) => a == null)} onClick={() => void submit()}>
                Compare with the panel
              </button>
            ) : (
              <>
                <span className="text-base font-bold">Concordance {sctScore(set.items, answers)}%</span>
                <button type="button" className={T.btn} onClick={() => void make()} disabled={busy}>
                  {busy ? "Writing…" : "Another 3-pack"}
                </button>
              </>
            )}
          </div>
          {done && set.items.length > 0 && (
            <DrillCaptureBar
              subject={subject}
              theme={theme}
              noteTitle={`SCT reasoning: ${subject.topic}`}
              noteText={`${set.vignette}\n\n${set.items.map((it) => `- **${it.hypothesis}** + *${it.newInfo}*: ${it.rationale}`).join("\n")}`}
              defaultFront={`If thinking of ${set.items[0].hypothesis} and you find ${set.items[0].newInfo}, how does your probability shift?`}
              defaultBack={set.items[0].rationale}
              defaultDeck="clinical_pearls"
            />
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

function ProbBar({ pre, post, testT, treatT }: { pre?: number; post?: number; testT: number; treatT: number }) {
  return (
    <div className="relative h-7 w-full overflow-hidden rounded border border-black/10" role="img" aria-label="Probability with test and treatment thresholds">
      <div className="absolute inset-y-0 left-0 bg-slate-400/20" style={{ width: `${testT * 100}%` }} />
      <div className="absolute inset-y-0 bg-amber-400/20" style={{ left: `${testT * 100}%`, width: `${(treatT - testT) * 100}%` }} />
      <div className="absolute inset-y-0 right-0 bg-red-400/20" style={{ width: `${(1 - treatT) * 100}%` }} />
      <span className="absolute left-1 top-1 text-[10px] opacity-70">no test</span>
      <span className="absolute top-1 text-[10px] opacity-70" style={{ left: `${testT * 100 + 1}%` }}>
        test
      </span>
      <span className="absolute right-1 top-1 text-[10px] opacity-70">treat</span>
      {pre != null && <span className="absolute inset-y-0 w-0.5 bg-sky-600" style={{ left: `${pre * 100}%` }} title={`Pre-test ${Math.round(pre * 100)}%`} />}
      {post != null && <span className="absolute inset-y-0 w-1 bg-fuchsia-600" style={{ left: `${post * 100}%` }} title={`Post-test ${Math.round(post * 100)}%`} />}
    </div>
  );
}

export function BayesDrill({ subject, theme = "app" }: { subject: DrillSubject; theme?: WardTheme }) {
  const T = wardTheme(theme);
  const [d, setD] = useState<BayesianDrill | null>(null);
  const [pre, setPre] = useState(30);
  const [step, setStep] = useState<"pre" | "post" | "done">("pre");
  const [post, setPost] = useState(50);
  const [decision, setDecision] = useState<"stop" | "test" | "treat" | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const make = async () => {
    if (!hasKey()) return openSettings();
    setBusy(true);
    setErr(null);
    try {
      setD(await generateBayesianDrill(subject.topic, subject.context));
      setStep("pre");
      setPre(30);
      setPost(50);
      setDecision(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const lr = d ? (d.result === "positive" ? d.lrPositive : d.lrNegative) : 1;
  const refPost = d ? posttest(d.referencePretest, lr) : 0;
  const yourPost = d ? posttest(pre / 100, lr) : 0;

  const finish = async () => {
    if (!d) return;
    setStep("done");
    const rec: BayesianDrillRecord = { kind: "bayesian", drill: d, studentPretest: pre / 100, studentPosttest: post / 100, decision: decision ?? undefined, brier: brier(post / 100, refPost) };
    await saveDrill(subject, "bayesian", rec);
  };

  return (
    <div className="space-y-2 text-sm">
      <p className={T.muted}>Commit to a pre-test probability, update it with a test result (odds × LR), then decide: stop, test or treat.</p>
      {!d && (
        <button type="button" className={T.accentBtn} disabled={busy} onClick={() => void make()}>
          {busy ? "Writing the drill…" : "Start a pre/post odds drill"}
        </button>
      )}
      {err && <p className="text-xs text-red-600">{err}</p>}
      {d && (
        <>
          <div className={`rounded-md border ${T.border} ${T.panel} px-3 py-2`}>{d.vignette}</div>
          <label className="block">
            <span className="text-xs font-semibold">
              Your pre-test probability of {d.condition}: {pre}%
            </span>
            <input type="range" min={1} max={99} value={pre} disabled={step !== "pre"} onChange={(e) => setPre(Number(e.target.value))} className="w-full" />
          </label>
          {step === "pre" ? (
            <button type="button" className={T.accentBtn} onClick={() => setStep("post")}>
              Order the test
            </button>
          ) : (
            <>
              <div className={`rounded-md border ${T.border} px-3 py-2`}>
                <strong>{d.test}</strong> came back <strong className={d.result === "positive" ? "text-red-600" : "text-emerald-600"}>{d.result}</strong>.
                {step === "done" && (
                  <span className={T.muted}>
                    {" "}
                    (LR+ ≈ {d.lrPositive}, LR− ≈ {d.lrNegative})
                  </span>
                )}
              </div>
              <label className="block">
                <span className="text-xs font-semibold">Your post-test probability: {post}%</span>
                <input type="range" min={1} max={99} value={post} disabled={step === "done"} onChange={(e) => setPost(Number(e.target.value))} className="w-full" />
              </label>
              <div className="flex flex-wrap gap-1.5">
                {(["stop", "test", "treat"] as const).map((k) => (
                  <button key={k} type="button" disabled={step === "done"} onClick={() => setDecision(k)} className={`${T.btn} ${decision === k ? "!border-sky-500 !bg-sky-500/15" : ""}`}>
                    {k === "stop" ? "Stop testing (rule out)" : k === "test" ? "Test further" : "Treat now"}
                  </button>
                ))}
              </div>
              {step === "post" && (
                <button type="button" className={T.accentBtn} disabled={!decision} onClick={() => void finish()}>
                  Check my numbers
                </button>
              )}
            </>
          )}
          {step === "done" && (
            <div className={`space-y-2 rounded-md border ${T.border} ${T.panel} p-3`}>
              <ProbBar pre={d.referencePretest} post={refPost} testT={d.testThreshold} treatT={d.treatThreshold} />
              <div className="grid gap-1 text-xs sm:grid-cols-2">
                <div>
                  Reference pre-test: <strong>{Math.round(d.referencePretest * 100)}%</strong> (yours {pre}%)
                </div>
                <div>
                  Reference post-test: <strong>{Math.round(refPost * 100)}%</strong> (yours {post}%; from your own pre-test the maths gives {Math.round(yourPost * 100)}%)
                </div>
                <div>
                  Brier score: <strong>{brier(post / 100, refPost)}</strong> (0 = perfectly calibrated)
                </div>
                <div>
                  Thresholds: test {Math.round(d.testThreshold * 100)}% · treat {Math.round(d.treatThreshold * 100)}% → best move:{" "}
                  <strong>{thresholdDecision(refPost, d.testThreshold, d.treatThreshold)}</strong>
                  {decision && decision !== thresholdDecision(refPost, d.testThreshold, d.treatThreshold) ? ` (you chose ${decision})` : " ✓"}
                </div>
              </div>
              <Markdown text={d.explanation} />
              <DrillCaptureBar
                subject={subject}
                theme={theme}
                noteTitle={`Bayes odds: ${d.condition} (${d.test})`}
                noteText={`**${d.test}** for **${d.condition}**: LR+ ≈ ${d.lrPositive}, LR− ≈ ${d.lrNegative}.\n\n${d.explanation}`}
                defaultFront={`How strongly does ${d.test} shift probability for ${d.condition} (LR+ / LR−)?`}
                defaultBack={`LR+ ≈ ${d.lrPositive}, LR− ≈ ${d.lrNegative}. ${d.explanation}`}
                defaultDeck="clinical_pearls"
              />
              <button type="button" className={T.btn} onClick={() => void make()} disabled={busy}>
                {busy ? "Writing…" : "Another drill"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
