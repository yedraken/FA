"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { Modal } from "@/components/ui/Modal";
import { SourceAnchorLink } from "@/components/ui/SourceAnchorLink";
import { QuestionFigures } from "@/components/simulator/QuestionFigures";
import { deleteBlock, getAll, putMany, putOne, renameBlock, saveBlockWithQuestions } from "@/lib/db/qbankDb";
import { markBackedUp } from "@/lib/storageSafety";
import { buildAnkiTsv, buildMarkdown, downloadText } from "@/lib/export/anki";
import { blockScore } from "@/lib/stats";
import { archiveAndRestartSession, listBlockAttempts } from "@/lib/sessionHistory";
import { EXAM_PRESETS, makeSections, makeSectionsForPreset } from "@/lib/examSections";
import { DISCIPLINES, EXAM_LABELS, IMPORT_SOURCE_LABELS, ORGAN_SYSTEMS, STEP2_SYSTEMS, examOf, isImported, type ImportSourceKind, type Block, type Exam, type ExamMode, type PhysicianTask, type Question, type Session } from "@/lib/types";
import { TASK_SHORT } from "@/lib/data/step2Blueprint";
import { useExam } from "@/lib/exam";
import { uid } from "@/lib/util/id";
import { collectTopTags, collectTopTopics, normalizeQuestionTags, questionMatchesQuery, questionTopicLabel } from "@/lib/util/questionSearch";
import { collectLocalSnapshot, importStudySnapshot, parseStudySnapshot } from "@/lib/sync/backup";
import { withSyncPaused } from "@/lib/sync/fileSyncAdapter";

type StatusFilter = "all" | "missed" | "flagged" | "missed_flagged" | "correct" | "unseen";
type GranFilter = "all" | "niche_pearl" | "big_concept" | PhysicianTask;
type OriginFilter = "all" | "generated" | "imported" | ImportSourceKind;
type ExhibitFilter = "all" | "with_media" | "text_only";
type SortOrder = "newest" | "missed" | "topic";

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
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set());
  const [displayLimit, setDisplayLimit] = useState(300);
  const [origin, setOrigin] = useState<OriginFilter>("all");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [topicFilter, setTopicFilter] = useState("all");
  const [blockFilter, setBlockFilter] = useState("all");
  const [exhibitFilter, setExhibitFilter] = useState<ExhibitFilter>("all");
  const [sortBy, setSortBy] = useState<SortOrder>("newest");
  const [tagDrafts, setTagDrafts] = useState<Record<string, string>>({});
  const [batchTagInput, setBatchTagInput] = useState("");
  const [builder, setBuilder] = useState<{ open: boolean; mode: ExamMode; title: string; preset: string; size: number; perSection: number; minutes: number; shuffle: boolean; importedPct: number }>({
    open: false,
    mode: "tutor",
    title: "",
    preset: "usmle_block_2026",
    size: 20,
    perSection: 20,
    minutes: 30,
    shuffle: true,
    importedPct: 50,
  });
  const [confirmDelete, setConfirmDelete] = useState<Block | null>(null);
  const [renamingBlockId, setRenamingBlockId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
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

  const topTags = useMemo(() => collectTopTags(questions, 28), [questions]);
  const topTopics = useMemo(() => collectTopTopics(questions, 50), [questions]);

  const filtered = useMemo(() => {
    const res = views.filter((v) => {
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
      if (selectedTag && !(v.q.tags ?? []).some((t) => t.toLowerCase() === selectedTag)) return false;
      if (topicFilter !== "all" && questionTopicLabel(v.q) !== topicFilter) return false;
      if (blockFilter !== "all" && v.q.blockId !== blockFilter) return false;
      const hasMedia = !!(v.q.images && v.q.images.length > 0);
      if (exhibitFilter === "with_media" && !hasMedia) return false;
      if (exhibitFilter === "text_only" && hasMedia) return false;
      if (query.trim() && !questionMatchesQuery(v.q, query)) return false;
      return true;
    });
    if (sortBy === "missed") {
      return [...res].sort((a, b) => Number(b.everMissed) - Number(a.everMissed) || Number(b.flagged) - Number(a.flagged) || b.q.createdAt - a.q.createdAt);
    }
    if (sortBy === "topic") {
      return [...res].sort((a, b) => questionTopicLabel(a.q).localeCompare(questionTopicLabel(b.q)) || b.q.createdAt - a.q.createdAt);
    }
    return res;
  }, [views, status, gran, system, query, examFilter, discipline, origin, selectedTag, topicFilter, blockFilter, exhibitFilter, sortBy]);

  const updateQuestionTags = async (q: Question, nextTags: string[]) => {
    const norm = normalizeQuestionTags(nextTags);
    const updated: Question = { ...q, tags: norm.length ? norm : undefined };
    await putOne("questions", updated);
    setQuestions((prev) => prev.map((x) => (x.id === q.id ? updated : x)));
  };

  const batchTagFiltered = async () => {
    const toAdd = normalizeQuestionTags(batchTagInput);
    if (!toAdd.length || !filtered.length) return;
    const updatedList: Question[] = filtered.map((v) => {
      const merged = normalizeQuestionTags([...(v.q.tags ?? []), ...toAdd]);
      return { ...v.q, tags: merged };
    });
    await putMany("questions", updatedList);
    const byId = new Map(updatedList.map((q) => [q.id, q]));
    setQuestions((prev) => prev.map((x) => byId.get(x.id) ?? x));
    setBatchTagInput("");
    setMsg(`Added ${toAdd.map((t) => `#${t}`).join(", ")} to ${updatedList.length} matching question(s).`);
  };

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
        for (const q of set) {
          if (seen.has(q.id)) continue;
          seen.add(q.id);
          ids.push(q.id);
        }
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
    const sections =
      preset && preset.id !== "custom" && preset.format === "self_assessment"
        ? makeSectionsForPreset(ids, { ...preset, perSection: builder.perSection, minutes: builder.minutes })
        : makeSections(ids, builder.perSection, builder.minutes, 16);
    const multi = sections.length > 1;
    const selfAssessment = multi || preset?.format === "self_assessment";
    const b: Block = {
      id: uid("blk"),
      title: builder.title.trim() || `${selfAssessment ? "Mock exam" : "Custom block"} — ${ids.length} questions`,
      createdAt: Date.now(),
      questionIds: sections.flatMap((x) => x.questionIds),
      settings: { count: ids.length, uworldPercent: 50, nichePercent: 50, formats: ["vignette", "ehr", "arrow"], mode: selfAssessment ? "timed" : builder.mode, llmReview: false },
      kind: selfAssessment ? "assessment" : "review",
      exam: examFilter !== "all" ? examFilter : examOf(filtered[0]?.q),
      sections,
      format: multi ? "self_assessment" : "standard",
      breakMinutes: multi ? preset?.breakMinutes ?? 45 : undefined,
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
    const snap = await collectLocalSnapshot({ includeMedia: true });
    if (await downloadText(`usmle-studio-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(snap), "application/json")) markBackedUp();
    else setMsg("The backup may not have been saved. Check your files, or use Backup & Sync instead.");
  };
  const importBackup = async (file: File) => {
    try {
      const snap = parseStudySnapshot(JSON.parse(await file.text()));
      const { summary } = await withSyncPaused(() => importStudySnapshot(snap, "merge"));
      setMsg(
        `Merged backup: +${summary.addedQuestions} question(s), +${summary.addedBlocks} block(s), ${summary.mergedSessions} session(s) updated, +${summary.addedMedia} reservoir figure(s).`,
      );
      await load();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const restart = async (b: Block) => {
    const next = archiveAndRestartSession(b, smap.get(b.id), qmap);
    await putOne("sessions", next);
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
          <Link href="/sync/" prefetch={false} className={btn.primary}>
            Google Drive Sync &amp; Storage
          </Link>
          <button className={btn.secondary} onClick={exportBackup} title="Exports questions, progress, flashcards & figures (excludes bulky PDFs)">
            Quick Backup (.json)
          </button>
          <label className={`${btn.secondary} cursor-pointer`}>
            Merge Backup
            <input type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && void importBackup(e.target.files[0])} />
          </label>
          <Link href="/sync/#reset" prefetch={false} className={btn.ghost}>
            Reset Data…
          </Link>
        </div>
      </div>
      {msg && <p className="rounded-lg bg-app-accent-soft px-3 py-2 text-sm text-app-accent">{msg}</p>}

      <section className={card}>
        <h2 className="border-b border-app-border px-5 py-3 text-base font-semibold">Blocks</h2>
        {loaded && blocks.length === 0 ? (
          <div className="px-5 py-8 text-center text-sm text-app-muted">
            No blocks yet. <Link href="/create/" prefetch={false} className="text-app-accent underline">Create one</Link> or try the{" "}
            <Link
              href={globalExam === "msra_cps" ? "/exam/?id=demo_msra_cps" : globalExam === "step2ck" ? "/exam/?id=demo_step2ck" : "/exam/?id=demo_cardio_renal"}
              prefetch={false}
              className="text-app-accent underline"
            >
              demo block
            </Link>
            .
          </div>
        ) : (
          <ul className="divide-y divide-app-border">
            {blocks.filter((b) => examFilter === "all" || examOf(b) === examFilter).map((b) => {
              const s = smap.get(b.id);
              const sc = blockScore(b, s, qmap);
              const attempts = listBlockAttempts(b, s, qmap);
              const latest = attempts[attempts.length - 1];
              const deltaText =
                latest && latest.deltaExamPct !== null
                  ? ` (${latest.deltaExamPct >= 0 ? "+" : ""}${latest.deltaExamPct}% vs #${latest.attemptNumber - 1})`
                  : "";
              const attemptPrefix = attempts.length > 1 ? `Attempt #${latest?.attemptNumber ?? attempts.length} · ` : "";
              const omittedSuffix = sc.omitted > 0 && sc.attemptedPct !== null ? ` · ${sc.attemptedPct}% attempted` : "";
              const stateLabel = !s
                ? "Not started"
                : s.status === "completed"
                  ? `${attemptPrefix}Completed · ${sc.correct}/${b.questionIds.length} (${sc.examPct}% exam${omittedSuffix})${deltaText}`
                  : `${attemptPrefix}In progress · ${Object.values(s.items).filter((i) => i.selected).length}/${b.questionIds.length} answered`;
              const firstPdfRef = b.questionIds
                .map((id) => qmap.get(id)?.sourceFact?.ref)
                .find((r) => !!r?.docId);
              const isRenaming = renamingBlockId === b.id;
              return (
                <li key={b.id} className="flex flex-wrap items-center gap-2.5 px-5 py-3">
                  <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                    {isRenaming ? (
                      <form
                        className="flex flex-wrap items-center gap-2"
                        onSubmit={async (e) => {
                          e.preventDefault();
                          const updated = await renameBlock(b.id, renameDraft);
                          if (updated) {
                            setBlocks((prev) => prev.map((x) => (x.id === b.id ? updated : x)));
                            setMsg(`Renamed block to “${updated.title}”.`);
                          }
                          setRenamingBlockId(null);
                        }}
                      >
                        <input
                          autoFocus
                          className={`${inputBase} min-w-[180px] flex-1 py-1 text-sm`}
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") setRenamingBlockId(null);
                          }}
                          aria-label="New block title"
                        />
                        <button type="submit" className={`${btn.primary} py-1 text-xs`}>
                          Save
                        </button>
                        <button type="button" className={`${btn.ghost} py-1 text-xs`} onClick={() => setRenamingBlockId(null)}>
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className="truncate font-medium">{b.title}</span>
                        <span className="shrink-0 whitespace-nowrap rounded bg-app-bg px-1.5 py-0.5 text-[11px] uppercase tracking-wide text-app-muted">{b.kind}</span>
                        <span className="shrink-0 whitespace-nowrap rounded bg-app-accent-soft px-1.5 py-0.5 text-[11px] font-semibold text-app-accent">{EXAM_LABELS[examOf(b)]}</span>
                      </div>
                    )}
                    <div className="text-xs text-app-muted">
                      {new Date(b.createdAt).toLocaleDateString()} · {b.questionIds.length} questions
                      {b.sections && b.sections.length > 1 ? ` in ${b.sections.length} blocks` : ""} · {b.format === "self_assessment" ? "Self-assessment" : (s?.mode ?? b.settings.mode) === "timed" ? "Timed" : "Tutor"} · {stateLabel}
                    </div>
                  </div>
                  <Link href={`/exam/?id=${b.id}`} prefetch={false} className={btn.primary}>
                    {!s ? "Start" : s.status === "completed" ? "Review" : "Resume"}
                  </Link>
                  {b.format!=="self_assessment" && (s?.mode??b.settings.mode)==="tutor" && <Link className={btn.secondary} prefetch={false} href={`/exam/?id=${b.id}&ideas=1`}>Big Ideas</Link>}
                  {firstPdfRef?.docId && (
                    <Link
                      href={`/pdf/?doc=${encodeURIComponent(firstPdfRef.docId)}${firstPdfRef.pdfPage ? `&page=${firstPdfRef.pdfPage}` : ""}`}
                      prefetch={false}
                      className={btn.secondary}
                      title={`Open source PDF${firstPdfRef.docName ? ` (${firstPdfRef.docName})` : ""}`}
                    >
                      View PDF
                    </Link>
                  )}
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
                  {!isRenaming && (
                    <button
                      type="button"
                      className={btn.ghost}
                      onClick={() => {
                        setRenamingBlockId(b.id);
                        setRenameDraft(b.title);
                      }}
                    >
                      Rename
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
            <input
              className={`${inputBase} min-w-[220px] flex-1`}
              placeholder="Search stems, topics, #tags, system:renal, has:image, has:graph…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search questions"
            />
            {query && (
              <button type="button" className={btn.ghost} onClick={() => setQuery("")}>
                Clear
              </button>
            )}
            <select className={`${inputBase} w-auto`} value={sortBy} onChange={(e) => setSortBy(e.target.value as SortOrder)} aria-label="Sort">
              <option value="newest">Sort: Newest</option>
              <option value="missed">Sort: Missed / flagged first</option>
              <option value="topic">Sort: Topic A–Z</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select className={`${inputBase} w-auto`} value={examFilter} onChange={(e) => setExamFilter(e.target.value as Exam | "all")} aria-label="Exam">
              <option value="all">All exams</option>
              <option value="step1">{EXAM_LABELS.step1}</option>
              <option value="step2ck">{EXAM_LABELS.step2ck}</option>
              <option value="msra_cps">{EXAM_LABELS.msra_cps}</option>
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
            {topTopics.length > 0 && (
              <select className={`${inputBase} max-w-[220px]`} value={topicFilter} onChange={(e) => setTopicFilter(e.target.value)} aria-label="Topic">
                <option value="all">All topics ({topTopics.length})</option>
                {topTopics.map((t) => (
                  <option key={t.topic} value={t.topic}>
                    {t.topic} ({t.count})
                  </option>
                ))}
              </select>
            )}
            {blocks.length > 0 && (
              <select className={`${inputBase} max-w-[200px]`} value={blockFilter} onChange={(e) => setBlockFilter(e.target.value)} aria-label="Block">
                <option value="all">All blocks</option>
                {blocks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                  </option>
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
            <select className={`${inputBase} w-auto`} value={exhibitFilter} onChange={(e) => setExhibitFilter(e.target.value as ExhibitFilter)} aria-label="Exhibits">
              <option value="all">All exhibits</option>
              <option value="with_media">With images / graphs</option>
              <option value="text_only">Text only</option>
            </select>
          </div>

          {topTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span className="text-xs font-medium text-app-muted">Tags:</span>
              {selectedTag && (
                <button
                  type="button"
                  className="rounded-full border border-app-border px-2 py-0.5 text-xs text-app-muted hover:text-app-text"
                  onClick={() => setSelectedTag(null)}
                >
                  All tags ✕
                </button>
              )}
              {topTags.map((t) => (
                <button
                  key={t.tag}
                  type="button"
                  onClick={() => setSelectedTag(selectedTag === t.tag ? null : t.tag)}
                  className={`rounded-full px-2.5 py-0.5 text-xs transition ${
                    selectedTag === t.tag
                      ? "bg-app-accent font-semibold text-white"
                      : "bg-app-bg text-app-muted hover:bg-app-accent-soft hover:text-app-accent"
                  }`}
                >
                  #{t.tag} <span className="opacity-70">({t.count})</span>
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-sm text-app-muted">{filtered.length} matching</span>
            {filtered.length > 0 && (
              <>
                <button
                  type="button"
                  className={btn.ghost}
                  onClick={() => {
                    const visible = filtered.slice(0, displayLimit);
                    const allOpen = visible.length > 0 && visible.every((v) => openIds.has(v.q.id));
                    setOpenIds(allOpen ? new Set() : new Set(visible.map((v) => v.q.id)));
                  }}
                >
                  {filtered.slice(0, displayLimit).length > 0 && filtered.slice(0, displayLimit).every((v) => openIds.has(v.q.id))
                    ? "Collapse all"
                    : `Expand all (${Math.min(filtered.length, displayLimit)})`}
                </button>
                <form
                  className="flex items-center gap-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void batchTagFiltered();
                  }}
                >
                  <input
                    className={`${inputBase} w-36 py-1 text-xs`}
                    placeholder="Batch tag (e.g. high-yield)"
                    value={batchTagInput}
                    onChange={(e) => setBatchTagInput(e.target.value)}
                    aria-label="Batch tag matching questions"
                  />
                  <button type="submit" className={btn.ghost} disabled={!batchTagInput.trim()}>
                    + Tag {filtered.length}
                  </button>
                </form>
              </>
            )}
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
          {filtered.slice(0, displayLimit).map((v) => {
            const qTags = v.q.tags ?? [];
            const figCount = v.q.images?.length ?? 0;
            const isOpen = openIds.has(v.q.id);
            const draft = tagDrafts[v.q.id] ?? "";
            return (
              <li key={v.q.id} className="px-5 py-2.5">
                <button
                  className="flex w-full flex-wrap items-center gap-2 text-left text-sm"
                  onClick={() => {
                    setOpenIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(v.q.id)) next.delete(v.q.id);
                      else next.add(v.q.id);
                      return next;
                    });
                  }}
                >
                  <span className={`w-5 text-center ${v.lastCorrect === undefined ? "text-app-muted" : v.lastCorrect ? "text-app-good" : "text-app-bad"}`}>
                    {v.lastCorrect === undefined ? "·" : v.lastCorrect ? "✓" : "✗"}
                  </span>
                  {v.flagged && <span className="text-app-bad">⚑</span>}
                  <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${v.q.granularity === "niche_pearl" ? "bg-app-amber-soft text-app-amber" : "bg-app-accent-soft text-app-accent"}`}>
                    {v.q.physicianTask ? TASK_SHORT[v.q.physicianTask] : v.q.granularity === "niche_pearl" ? "Niche" : "Core"}
                  </span>
                  {figCount > 0 && (
                    <span className="rounded bg-app-bg px-1.5 py-0.5 text-[11px] text-app-muted" title={`${figCount} attached figure(s)`}>
                      {figCount}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate font-medium">{questionTopicLabel(v.q)}</span>
                  {qTags.slice(0, 3).map((t) => (
                    <span key={t} className="hidden rounded-full bg-app-bg px-2 py-0.5 text-[11px] text-app-muted sm:inline">
                      #{t}
                    </span>
                  ))}
                  <span className="text-xs text-app-muted">
                    {v.q.system} · {v.q.style === "uworld" ? "UWorld" : "Free 120"} · {v.q.format}
                  </span>
                  <span className="text-xs text-app-muted">{isOpen ? "▾" : "▸"}</span>
                </button>
                {isOpen && (
                  <div className="mt-2 space-y-3 rounded-lg border border-app-border/60 bg-app-bg p-3.5 text-sm">
                    {v.q.stem && <p className="whitespace-pre-line leading-relaxed text-app-text">{v.q.stem}</p>}
                    {v.q.images && v.q.images.length > 0 && <QuestionFigures images={v.q.images} show="all" />}
                    <p className="font-medium text-app-text">{v.q.leadIn}</p>
                    {v.q.format === "arrow" && v.q.arrowHeaders && v.q.arrowHeaders.length > 0 ? (
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-app-border text-left text-app-muted">
                              <th className="py-1 pr-2">Option</th>
                              {v.q.arrowHeaders.map((col, idx) => (
                                <th key={idx} className="px-2 py-1">{col}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {v.q.choices.map((c) => {
                              const correct = c.id === v.q.correctChoiceId;
                              return (
                                <tr key={c.id} className={correct ? "bg-app-good-soft/60 font-semibold text-app-good" : ""}>
                                  <td className="py-1 pr-2">{c.id}.</td>
                                  {(c.cells ?? []).map((arr, idx) => (
                                    <td key={idx} className="px-2 py-1">{arr}</td>
                                  ))}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <ul className="space-y-1 text-[13px]">
                        {v.q.choices.map((c) => {
                          const correct = c.id === v.q.correctChoiceId;
                          return (
                            <li
                              key={c.id}
                              className={`rounded px-2 py-1 ${correct ? "bg-app-good-soft font-medium text-app-good" : "text-app-text/90"}`}
                            >
                              <span className="mr-1.5 font-semibold">{c.id}.</span>
                              {c.text}
                              {correct && <span className="ml-2 text-xs">✓ Correct</span>}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    {v.q.explanation.educationalObjective && (
                      <p className="rounded-md bg-app-surface px-2.5 py-2 text-xs text-app-muted border border-app-border">
                        <strong className="text-app-text">Educational Objective: </strong>
                        {v.q.explanation.educationalObjective}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium text-app-muted">Tags:</span>
                      {qTags.map((t) => (
                        <span key={t} className="inline-flex items-center gap-1 rounded-full bg-app-surface px-2 py-0.5 text-xs border border-app-border">
                          <button type="button" className="hover:text-app-accent" onClick={() => setSelectedTag(t)}>
                            #{t}
                          </button>
                          <button
                            type="button"
                            className="text-app-muted hover:text-app-bad"
                            aria-label={`Remove tag ${t}`}
                            onClick={() => void updateQuestionTags(v.q, qTags.filter((x) => x !== t))}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                      <form
                        className="inline-flex items-center gap-1"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const added = normalizeQuestionTags(draft);
                          if (!added.length) return;
                          void updateQuestionTags(v.q, [...qTags, ...added]);
                          setTagDrafts((prev) => ({ ...prev, [v.q.id]: "" }));
                        }}
                      >
                        <input
                          className={`${inputBase} w-32 py-0.5 text-xs`}
                          placeholder="+ Add tag…"
                          value={draft}
                          onChange={(e) => setTagDrafts((prev) => ({ ...prev, [v.q.id]: e.target.value }))}
                          aria-label="Add tag to question"
                        />
                        <button type="submit" className={btn.ghost} disabled={!draft.trim()}>
                          Add
                        </button>
                      </form>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 pt-0.5">
                      <Link className="text-sm font-medium text-app-accent hover:underline" href={`/exam/?id=${v.q.blockId}&q=${v.q.id}`} prefetch={false}>
                        Open question → tutor, visuals, notes, generate similar
                      </Link>
                      <SourceAnchorLink sourceRef={v.q.sourceFact.ref} titleHint={v.q.sourceFact.title} compact />
                    </div>
                  </div>
                )}
              </li>
            );
          })}
          {filtered.length > displayLimit && (
            <li className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm text-app-muted">
              <span>
                Showing {displayLimit} of {filtered.length} matching questions.
              </span>
              <div className="flex gap-2">
                <button type="button" className={btn.secondary} onClick={() => setDisplayLimit((n) => n + 300)}>
                  Load 300 more
                </button>
                <button type="button" className={btn.primary} onClick={() => setDisplayLimit(filtered.length)}>
                  Show all {filtered.length}
                </button>
              </div>
            </li>
          )}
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
