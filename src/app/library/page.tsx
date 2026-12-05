"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { Modal } from "@/components/ui/Modal";
import { deleteBlock, deleteOne, getAll, putMany, saveBlockWithQuestions } from "@/lib/db/qbankDb";
import { buildAnkiTsv, buildMarkdown, downloadText } from "@/lib/export/anki";
import { blockScore } from "@/lib/stats";
import { EXAM_PRESETS, makeSections } from "@/lib/examSections";
import { DISCIPLINES, EXAM_LABELS, IMPORT_SOURCE_LABELS, ORGAN_SYSTEMS, STEP2_SYSTEMS, examOf, isImported, type ImportSourceKind, type Block, type Exam, type ExamMode, type PhysicianTask, type Question, type Session } from "@/lib/types";
import { TASK_SHORT } from "@/lib/data/step2Blueprint";
import { useExam } from "@/lib/exam";
import { uid } from "@/lib/util/id";

type StatusFilter = "all" | "missed" | "flagged" | "missed_flagged" | "correct" | "unseen";
type GranFilter = "all" | "niche_pearl" | "big_concept" | PhysicianTask;
type OriginFilter = "all" | "generated" | "imported" | ImportSourceKind;

function shuffle<T>(a: T[]): T[] {
  const x = [...a];
  for (let i = x.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [x[i], x[j]] = [x[j], x[i]];
  }
  return x;
}

interface QView {
  q: Question;
  lastSelected?: string;
  lastAt?: number;
  everMissed: boolean;
  flagged: boolean;
  seen: boolean;
  lastCorrect?: boolean;
}

export default function LibraryPage() {
  const router = useRouter();
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [gran, setGran] = useState<GranFilter>("all");
  const [system, setSystem] = useState("all");
  const globalExam = useExam();
  const [examFilter, setExamFilter] = useState<Exam | "all">(globalExam);
  const [discipline, setDiscipline] = useState("all");
  useEffect(() => {
    setExamFilter(globalExam);
    setGran("all");
    setSystem("all");
  }, [globalExam]);
  const [query, setQuery] = useState("");
  const [openQ, setOpenQ] = useState<string | null>(null);
  const [origin, setOrigin] = useState<OriginFilter>("all");
  const [builder, setBuilder] = useState<{ open: boolean; mode: ExamMode; title: string; preset: string; size: number; perSection: number; minutes: number; shuffle: boolean; importedPct: number }>({
    open: false,
    mode: "tutor",
    title: "",
    preset: "prometric",
    size: 40,
    perSection: 40,
    minutes: 60,
    shuffle: true,
    importedPct: 50,
  });
  const [confirmDelete, setConfirmDelete] = useState<Block | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [b, s, q] = await Promise.all([getAll("blocks"), getAll("sessions"), getAll("questions")]);
    setBlocks(b.sort((x, y) => y.createdAt - x.createdAt));
    setSessions(s);
    setQuestions(q);
    setLoaded(true);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const qmap = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  const smap = useMemo(() => new Map(sessions.map((s) => [s.blockId, s])), [sessions]);

  const views = useMemo<QView[]>(() => {
    const v = new Map<string, QView>(questions.map((q) => [q.id, { q, everMissed: false, flagged: false, seen: false }]));
    for (const s of sessions) {
      for (const [qid, st] of Object.entries(s.items)) {
        const cur = v.get(qid);
        if (!cur) continue;
        if (st.flagged) cur.flagged = true;
        if (st.answeredAt && st.selected) {
          cur.seen = true;
          const right = st.selected === cur.q.correctChoiceId;
          if (!right) cur.everMissed = true;
          if (!cur.lastAt || st.answeredAt > cur.lastAt) {
            cur.lastAt = st.answeredAt;
            cur.lastSelected = st.selected;
            cur.lastCorrect = right;
          }
        }
      }
    }
    return [...v.values()].sort((a, b) => b.q.createdAt - a.q.createdAt);
  }, [questions, sessions]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return views.filter((v) => {
      if (status === "missed" && !v.everMissed) return false;
      if (status === "flagged" && !v.flagged) return false;
      if (status === "missed_flagged" && !(v.everMissed || v.flagged)) return false;
      if (status === "correct" && !v.lastCorrect) return false;
      if (status === "unseen" && v.seen) return false;
      if (examFilter !== "all" && examOf(v.q) !== examFilter) return false;
      if (gran !== "all" && v.q.granularity !== gran && v.q.physicianTask !== gran) return false;
      if (system !== "all" && v.q.system !== system) return false;
      if (discipline !== "all" && v.q.discipline !== discipline) return false;
      if (origin === "generated" && isImported(v.q)) return false;
      if (origin === "imported" && !isImported(v.q)) return false;
      if (origin !== "all" && origin !== "generated" && origin !== "imported" && v.q.importInfo?.source !== origin) return false;
      if (needle) {
        const hay = `${v.q.sourceFact.title} ${v.q.leadIn} ${v.q.stem} ${v.q.explanation.educationalObjective}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [views, status, gran, system, query, examFilter, discipline, origin]);

  const pool = useMemo(() => {
    const imp = filtered.filter((v) => isImported(v.q));
    return { imported: imp.length, generated: filtered.length - imp.length };
  }, [filtered]);
  const hybrid = pool.imported > 0 && pool.generated > 0;

  /** Picks questions for the builder: keeps linked sets together, honours the imported/AI mix. */
  const pickQuestions = (): string[] => {
    const size = Math.min(builder.size, filtered.length);
    const order = (list: QView[]) => (builder.shuffle ? shuffle(list) : list);
    let chosen: QView[];
    if (hybrid) {
      const imp = order(filtered.filter((v) => isImported(v.q)));
      const gen = order(filtered.filter((v) => !isImported(v.q)));
      let nImp = Math.min(imp.length, Math.round((size * builder.importedPct) / 100));
      let nGen = Math.min(gen.length, size - nImp);
      nImp = Math.min(imp.length, size - nGen); // top up from the other pool if one runs short
      nGen = Math.min(gen.length, size - nImp);
      chosen = [...imp.slice(0, nImp), ...gen.slice(0, nGen)];
      if (builder.shuffle) chosen = shuffle(chosen);
    } else chosen = order(filtered).slice(0, size);
    // keep drug-ad / abstract sets intact and in order
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const v of chosen) {
      if (seen.has(v.q.id)) continue;
      if (v.q.setId) {
        const set = questions.filter((q) => q.setId === v.q.setId).sort((a, b) => (a.setIndex ?? 0) - (b.setIndex ?? 0));
        for (const q of set) if (!seen.has(q.id)) (seen.add(q.id), ids.push(q.id));
      } else {
        seen.add(v.q.id);
        ids.push(v.q.id);
      }
    }
    return ids;
  };

  const buildBlock = async () => {
    const ids = pickQuestions();
    if (!ids.length) return;
    const preset = EXAM_PRESETS.find((p) => p.id === builder.preset);
    const multi = ids.length > builder.perSection;
    const sections = makeSections(ids, builder.perSection, builder.minutes);
    const selfAssessment = multi || preset?.format === "self_assessment";
    const b: Block = {
      id: uid("blk"),
      title: builder.title.trim() || `${selfAssessment ? "Practice exam" : "Custom block"} — ${ids.length} questions`,
      createdAt: Date.now(),
      questionIds: sections.flatMap((x) => x.questionIds),
      settings: { count: ids.length, uworldPercent: 50, nichePercent: 50, formats: ["vignette", "ehr", "arrow"], mode: selfAssessment ? "timed" : builder.mode, llmReview: true },
      kind: selfAssessment ? "assessment" : "review",
      exam: examFilter !== "all" ? examFilter : examOf(filtered[0]?.q),
      sections,
      format: multi ? "self_assessment" : "standard",
      breakMinutes: multi ? preset?.breakMinutes ?? 10 : undefined,
    };
    await saveBlockWithQuestions(b, []);
    router.push(`/exam/?id=${b.id}${selfAssessment ? "" : `&mode=${builder.mode}`}`);
  };

  const exportAnki = () => {
    const items = filtered.map((v) => ({ question: v.q, missedWith: v.lastCorrect === false ? v.lastSelected : undefined }));
    downloadText(`step1-qbank-${new Date().toISOString().slice(0, 10)}.txt`, buildAnkiTsv(items, { deck: "Step 1 QBank", includeDiscriminatorCards: true }));
  };
  const exportMd = () => downloadText(`step1-qbank-${new Date().toISOString().slice(0, 10)}.md`, buildMarkdown(filtered.map((v) => v.q)), "text/markdown");

  const exportBackup = async () => {
    const [sources, cards, reviewLogs, notes, flashcards, tutorThreads, assets, media] = await Promise.all([
      getAll("sources"),
      getAll("cards"),
      getAll("reviewLogs"),
      getAll("notes"),
      getAll("flashcards"),
      getAll("tutorThreads"),
      getAll("assets"),
      getAll("media"),
    ]);
    const data = { app: "fa-step1-qbank", version: 4, exportedAt: Date.now(), blocks, questions, sessions, sources, cards, reviewLogs, notes, flashcards, tutorThreads, assets, media };
    downloadText(`step1-qbank-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data), "application/json");
  };
  const importBackup = async (file: File) => {
    try {
      const data = JSON.parse(await file.text()) as Record<string, unknown>;
      if (data.app !== "fa-step1-qbank") throw new Error("Not a QBank backup file.");
      const arr = <T,>(k: string) => (Array.isArray(data[k]) ? (data[k] as T[]) : []);
      await putMany("questions", arr<Question>("questions"));
      await putMany("blocks", arr<Block>("blocks"));
      await putMany("sessions", arr<Session>("sessions"));
      await putMany("sources", arr("sources"));
      await putMany("cards", arr("cards"));
      await putMany("reviewLogs", arr("reviewLogs"));
      await putMany("notes", arr("notes"));
      await putMany("flashcards", arr("flashcards"));
      await putMany("tutorThreads", arr("tutorThreads"));
      await putMany("assets", arr("assets"));
      await putMany("media", arr("media"));
      setMsg(`Imported ${arr("questions").length} questions, ${arr("blocks").length} blocks, and ${arr("media").length} reservoir figures.`);
      await load();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const restart = async (b: Block) => {
    await deleteOne("sessions", b.id);
    router.push(`/exam/?id=${b.id}`);
  };

  const chip = (active: boolean) => `rounded-full px-3 py-1 text-sm ${active ? "bg-app-accent text-white" : "bg-app-bg text-app-muted hover:text-app-text"}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Library</h1>
          <p className="mt-1 text-sm text-app-muted">
            {blocks.length} blocks · {questions.length} questions
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/import/" prefetch={false} className={btn.secondary}>
            Import NBME / UWorld…
          </Link>
          <button className={btn.secondary} onClick={exportBackup} title="Includes imported questions and figures — keep the file private">
            Back up everything
          </button>
          <label className={`${btn.secondary} cursor-pointer`}>
            Restore backup
            <input type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && void importBackup(e.target.files[0])} />
          </label>
        </div>
      </div>
      {msg && <p className="rounded-lg bg-app-accent-soft px-3 py-2 text-sm text-app-accent">{msg}</p>}

      <section className={card}>
        <h2 className="border-b border-app-border px-5 py-3 text-base font-semibold">Blocks</h2>
        {loaded && blocks.length === 0 ? (
          <div className="px-5 py-8 text-center text-sm text-app-muted">
            No blocks yet. <Link href="/create/" prefetch={false} className="text-app-accent underline">Create one</Link> or try the{" "}
            <Link href={globalExam === "step2ck" ? "/exam/?id=demo_step2ck" : "/exam/?id=demo_cardio_renal"} prefetch={false} className="text-app-accent underline">demo block</Link>.
          </div>
        ) : (
          <ul className="divide-y divide-app-border">
            {blocks.filter((b) => examFilter === "all" || examOf(b) === examFilter).map((b) => {
              const s = smap.get(b.id);
              const sc = blockScore(b, s, qmap);
              const stateLabel = !s ? "Not started" : s.status === "completed" ? `Completed · ${sc.correct}/${b.questionIds.length} (${Math.round((sc.correct / Math.max(1, b.questionIds.length)) * 100)}%)` : `In progress · ${Object.values(s.items).filter((i) => i.selected).length}/${b.questionIds.length} answered`;
              return (
                <li key={b.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium">{b.title}</span>
                      <span className="rounded bg-app-bg px-1.5 py-0.5 text-[11px] uppercase tracking-wide text-app-muted">{b.kind}</span>
                      <span className="rounded bg-app-accent-soft px-1.5 py-0.5 text-[11px] font-semibold text-app-accent">{EXAM_LABELS[examOf(b)]}</span>
                    </div>
                    <div className="text-xs text-app-muted">
                      {new Date(b.createdAt).toLocaleDateString()} · {b.questionIds.length} questions
                      {b.sections && b.sections.length > 1 ? ` in ${b.sections.length} blocks` : ""} · {b.format === "self_assessment" ? "Self-assessment" : (s?.mode ?? b.settings.mode) === "timed" ? "Timed" : "Tutor"} · {stateLabel}
                    </div>
                  </div>
                  <Link href={`/exam/?id=${b.id}`} prefetch={false} className={btn.primary}>
                    {!s ? "Start" : s.status === "completed" ? "Review" : "Resume"}
                  </Link>
                  {s?.status === "completed" && (
                    <Link href={`/report/?id=${b.id}`} prefetch={false} className={btn.ghost}>
                      Report
                    </Link>
                  )}
                  {s && (
                    <button className={btn.ghost} onClick={() => void restart(b)}>
                      Retake
                    </button>
                  )}
                  <button className={btn.ghost} onClick={() => setConfirmDelete(b)}>
                    Delete
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className={card}>
        <div className="space-y-3 border-b border-app-border px-5 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-2 text-base font-semibold">Questions</h2>
            {(
              [
                ["all", "All"],
                ["missed", "Missed"],
                ["flagged", "Flagged"],
                ["missed_flagged", "Incorrect + Flagged"],
                ["correct", "Last correct"],
                ["unseen", "Unseen"],
              ] as [StatusFilter, string][]
            ).map(([id, label]) => (
              <button key={id} className={chip(status === id)} onClick={() => setStatus(id)}>
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select className={`${inputBase} w-auto`} value={examFilter} onChange={(e) => setExamFilter(e.target.value as Exam | "all")} aria-label="Exam">
              <option value="all">Both exams</option>
              <option value="step1">{EXAM_LABELS.step1}</option>
              <option value="step2ck">{EXAM_LABELS.step2ck}</option>
            </select>
            {(examFilter === "step2ck"
              ? ([["all", "All tasks"], ...(Object.keys(TASK_SHORT) as PhysicianTask[]).map((t) => [t, TASK_SHORT[t]])] as [GranFilter, string][])
              : ([
                  ["all", "All yields"],
                  ["niche_pearl", "Niche pearls"],
                  ["big_concept", "Big concepts"],
                ] as [GranFilter, string][])
            ).map(([id, label]) => (
              <button key={id} className={chip(gran === id)} onClick={() => setGran(id)}>
                {label}
              </button>
            ))}
            <select className={`${inputBase} w-auto`} value={system} onChange={(e) => setSystem(e.target.value)} aria-label="System">
              <option value="all">All systems</option>
              {(examFilter === "step2ck" ? STEP2_SYSTEMS : examFilter === "step1" ? ORGAN_SYSTEMS : [...new Set<string>([...ORGAN_SYSTEMS, ...STEP2_SYSTEMS])]).map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            {examFilter === "step2ck" && (
              <select className={`${inputBase} w-auto`} value={discipline} onChange={(e) => setDiscipline(e.target.value)} aria-label="Discipline">
                <option value="all">All disciplines</option>
                {DISCIPLINES.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            )}
            <select className={`${inputBase} w-auto`} value={origin} onChange={(e) => setOrigin(e.target.value as OriginFilter)} aria-label="Origin">
              <option value="all">AI + imported</option>
              <option value="generated">AI-generated</option>
              <option value="imported">All imported</option>
              {(Object.keys(IMPORT_SOURCE_LABELS) as ImportSourceKind[]).map((k) => (
                <option key={k} value={k}>
                  Imported · {IMPORT_SOURCE_LABELS[k]}
                </option>
              ))}
            </select>
            <input className={`${inputBase} w-64`} placeholder="Search questions…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-sm text-app-muted">{filtered.length} matching</span>
            <span className="flex-1" />
            <button className={btn.primary} disabled={!filtered.length} onClick={() => setBuilder({ ...builder, open: true, size: Math.min(builder.size, filtered.length) || 40 })}>
              Build block from these
            </button>
            <button className={btn.secondary} disabled={!filtered.length} onClick={exportAnki}>
              Export Anki (.txt)
            </button>
            <button className={btn.secondary} disabled={!filtered.length} onClick={exportMd}>
              Export Markdown
            </button>
          </div>
        </div>
        <ul className="divide-y divide-app-border">
          {filtered.slice(0, 300).map((v) => (
            <li key={v.q.id} className="px-5 py-2.5">
              <button className="flex w-full flex-wrap items-center gap-2 text-left text-sm" onClick={() => setOpenQ(openQ === v.q.id ? null : v.q.id)}>
                <span className={`w-5 text-center ${v.lastCorrect === undefined ? "text-app-muted" : v.lastCorrect ? "text-app-good" : "text-app-bad"}`}>
                  {v.lastCorrect === undefined ? "·" : v.lastCorrect ? "✓" : "✗"}
                </span>
                {v.flagged && <span className="text-app-bad">⚑</span>}
                <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${v.q.granularity === "niche_pearl" ? "bg-app-amber-soft text-app-amber" : "bg-app-accent-soft text-app-accent"}`}>
                  {v.q.physicianTask ? TASK_SHORT[v.q.physicianTask] : v.q.granularity === "niche_pearl" ? "Niche" : "Core"}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">{v.q.sourceFact.title}</span>
                <span className="text-xs text-app-muted">
                  {v.q.system} · {v.q.style === "uworld" ? "UWorld" : "Free 120"} · {v.q.format}
                </span>
              </button>
              {openQ === v.q.id && (
                <div className="mt-2 space-y-2 rounded-lg bg-app-bg p-3 text-sm">
                  <p className="font-medium">{v.q.leadIn}</p>
                  <p>
                    Answer: <strong>{v.q.correctChoiceId}</strong>
                    {v.q.format !== "arrow" ? ` — ${v.q.choices.find((c) => c.id === v.q.correctChoiceId)?.text ?? ""}` : ""}
                  </p>
                  <p className="text-app-muted">{v.q.explanation.educationalObjective}</p>
                  <Link className="text-sm font-medium text-app-accent hover:underline" href={`/exam/?id=${v.q.blockId}&q=${v.q.id}`} prefetch={false}>
                    Open question → tutor, notes, generate similar
                  </Link>
                </div>
              )}
            </li>
          ))}
          {filtered.length > 300 && <li className="px-5 py-3 text-sm text-app-muted">Showing the first 300 — narrow the filters to see more.</li>}
          {loaded && filtered.length === 0 && <li className="px-5 py-6 text-center text-sm text-app-muted">No questions match.</li>}
        </ul>
      </section>

      <Modal open={builder.open} onClose={() => setBuilder({ ...builder, open: false })} title="Build a block or practice exam" width="max-w-lg">
        <div className="space-y-3 text-sm">
          <p className="text-app-muted">
            From {filtered.length} matching question(s){hybrid ? ` — ${pool.imported} imported, ${pool.generated} AI-generated` : ""}.
          </p>
          <input className={input} placeholder="Title" value={builder.title} onChange={(e) => setBuilder({ ...builder, title: e.target.value })} />
          <label className="block">
            <span className="mb-1 block font-medium">Format</span>
            <select
              className={input}
              value={builder.preset}
              onChange={(e) => {
                const p = EXAM_PRESETS.find((x) => x.id === e.target.value)!;
                setBuilder({
                  ...builder,
                  preset: p.id,
                  ...(p.id === "custom" ? {} : { perSection: p.perSection, minutes: p.minutes, size: Math.min(filtered.length, p.perSection * p.sections) }),
                  mode: p.format === "self_assessment" ? "timed" : builder.mode,
                });
              }}
            >
              {EXAM_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} — {p.hint}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-3">
            <label className="flex items-center gap-1.5">
              Questions
              <input type="number" min={1} max={Math.max(1, filtered.length)} className={`${inputBase} w-20 px-2 py-1`} value={builder.size} onChange={(e) => setBuilder({ ...builder, size: Math.max(1, Math.min(filtered.length, Number(e.target.value) || 1)) })} />
            </label>
            <label className="flex items-center gap-1.5">
              Per block
              <input type="number" min={5} max={60} className={`${inputBase} w-20 px-2 py-1`} value={builder.perSection} onChange={(e) => setBuilder({ ...builder, perSection: Math.max(5, Math.min(60, Number(e.target.value) || 40)) })} />
            </label>
            <label className="flex items-center gap-1.5">
              Min / block
              <input type="number" min={5} max={180} className={`${inputBase} w-20 px-2 py-1`} value={builder.minutes} onChange={(e) => setBuilder({ ...builder, minutes: Math.max(5, Math.min(180, Number(e.target.value) || 60)) })} />
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={builder.shuffle} onChange={(e) => setBuilder({ ...builder, shuffle: e.target.checked })} /> Shuffle
            </label>
          </div>
          {hybrid && (
            <label className="block">
              <span className="mb-1 block font-medium">
                Mix: {builder.importedPct}% imported · {100 - builder.importedPct}% AI-generated
              </span>
              <input type="range" min={0} max={100} step={10} value={builder.importedPct} onChange={(e) => setBuilder({ ...builder, importedPct: Number(e.target.value) })} className="w-full" />
            </label>
          )}
          {builder.size > builder.perSection ? (
            <p className="rounded-lg bg-app-bg px-3 py-2 text-xs">
              {Math.ceil(builder.size / builder.perSection)} blocks of up to {builder.perSection} in one sitting, {builder.minutes} min each, with break screens. Timed; answers and the
              score report appear at the end.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {(["tutor", "timed"] as ExamMode[]).map((m) => (
                <button key={m} className={`rounded-lg border p-2 ${builder.mode === m ? "border-app-accent bg-app-accent-soft" : "border-app-border"}`} onClick={() => setBuilder({ ...builder, mode: m })}>
                  {m === "tutor" ? "Tutor" : `Timed (${builder.minutes} min)`}
                </button>
              ))}
            </div>
          )}
          <div className="flex justify-end">
            <button className={btn.primary} onClick={() => void buildBlock()}>
              Start
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={!!confirmDelete} onClose={() => setConfirmDelete(null)} title="Delete block?" width="max-w-md">
        <p className="text-sm">
          “{confirmDelete?.title}” and its answers will be deleted. Questions that no other block uses are deleted too, along with their review cards. This cannot be undone.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button className={btn.secondary} onClick={() => setConfirmDelete(null)}>
            Cancel
          </button>
          <button
            className={btn.danger}
            onClick={async () => {
              if (confirmDelete) await deleteBlock(confirmDelete.id);
              setConfirmDelete(null);
              await load();
            }}
          >
            Delete
          </button>
        </div>
      </Modal>
    </div>
  );
}
