"use client";

import {Suggestion} from "@/components/Plan";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useEffectEvent, useMemo, useState } from "react";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { DEMO_BLOCKS } from "@/lib/data/demoBlocks";
import { getAll, saveBlockWithQuestions } from "@/lib/db/qbankDb";
import { useExam } from "@/lib/exam";
import {
  defaultMockPresetForExam,
  EXAM_PRESETS,
  makeSections,
  makeSectionsForPreset,
  type ExamPreset,
} from "@/lib/examSections";
import {
  EXAM_LABELS,
  ORGAN_SYSTEMS,
  STEP2_SYSTEMS,
  examOf,
  isImported,
  type Block,
  type Exam,
  type Question,
  type Session,
} from "@/lib/types";
import { uid } from "@/lib/util/id";
import { collectTopTags } from "@/lib/util/questionSearch";

type PracticeMode = "tutor" | "random_timed" | "mock";
type PoolStatus = "all" | "unused" | "incorrect" | "flagged" | "incorrect_flagged";
type PoolOrigin = "all" | "imported" | "generated";

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

interface QStatus {
  q: Question;
  seen: boolean;
  everMissed: boolean;
  flagged: boolean;
}

const MOCK_PRESET_IDS = [
  "step1_mock_2026",
  "step2ck_mock_2026",
  "msra_cps_mock",
  "step1_half_mock_2026",
  "step2ck_half_mock_2026",
  "msra_cps_half",
  "nbme",
  "free120",
  "shelf",
];

export default function BlockModePage() {
  const router = useRouter();
  const globalExam = useExam();
  const [examFilter, setExamFilter] = useState<Exam | "all">(globalExam);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loaded, setLoaded] = useState(false);

  // Mode & block configuration
  const [reviewFirst,setReviewFirst]=useState(false);
  const [practiceMode, setPracticeMode] = useState<PracticeMode>("random_timed");
  const [poolStatus, setPoolStatus] = useState<PoolStatus>("all");
  const [poolOrigin, setPoolOrigin] = useState<PoolOrigin>("all");
  const [selectedSystems, setSelectedSystems] = useState<string[]>([]);
  const [selectedTag, setSelectedTag] = useState<string>("all");

  // Single-block / Tutor / Random Timed settings (default: May 2026 20 Q · 30 min, or 20 Q · 17 min for MSRA)
  const [blockSize, setBlockSize] = useState(20);
  const [blockMinutes, setBlockMinutes] = useState(globalExam === "msra_cps" ? 17 : 30);
  const [shuffleTutor, setShuffleTutor] = useState(true);
  const [titleDraft, setTitleDraft] = useState("");

  // Mock Exam settings (default: May 2026 Step 1 14×20, Step 2 CK 16×18-20, or MSRA CPS 86Q · 75m)
  const [mockPresetId, setMockPresetId] = useState<string>(() => defaultMockPresetForExam(globalExam).id);
  const [customMockBlocks, setCustomMockBlocks] = useState(14);
  const [customMockPerBlock, setCustomMockPerBlock] = useState(20);
  const [customMockMinutes, setCustomMockMinutes] = useState(30);
  const [customMockBreak, setCustomMockBreak] = useState(45);
  const [useCustomMock, setUseCustomMock] = useState(false);
  const [busy, setBusy] = useState(false);

  // Switching exam resets the filters and mock settings to that exam's defaults; the block size is kept.
  const applyExamDefaults = useEffectEvent((globalExam: Exam) => {
    setExamFilter(globalExam);
    const def = defaultMockPresetForExam(globalExam);
    setMockPresetId(def.id);
    setCustomMockBlocks(def.sections);
    setCustomMockPerBlock(def.perSection);
    setCustomMockMinutes(def.minutes);
    setCustomMockBreak(def.breakMinutes ?? 45);
    setBlockMinutes(globalExam === "msra_cps" ? Math.max(1, Math.round((blockSize * 52) / 60)) : Math.max(1, Math.round(blockSize * 1.5)));
    setSelectedSystems([]);
  });
  useEffect(() => applyExamDefaults(globalExam), [globalExam]);

  const loadData = useCallback(async () => {
    const [qs, ss] = await Promise.all([getAll("questions"), getAll("sessions")]);
    setQuestions(qs);
    setSessions(ss);
    setLoaded(true);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const statuses = useMemo<QStatus[]>(() => {
    const map = new Map<string, QStatus>(
      questions.map((q) => [q.id, { q, seen: false, everMissed: false, flagged: false }]),
    );
    for (const s of sessions) {
      for (const [qid, st] of Object.entries(s.items)) {
        const cur = map.get(qid);
        if (!cur) continue;
        if (st.flagged) cur.flagged = true;
        if (st.answeredAt && st.selected) {
          cur.seen = true;
          if (st.selected !== cur.q.correctChoiceId) cur.everMissed = true;
        }
      }
    }
    return [...map.values()];
  }, [questions, sessions]);

  const examScoped = useMemo(
    () => statuses.filter((s) => examFilter === "all" || examOf(s.q) === examFilter),
    [statuses, examFilter],
  );

  const statusCounts = useMemo(
    () => ({
      all: examScoped.length,
      unused: examScoped.filter((s) => !s.seen).length,
      incorrect: examScoped.filter((s) => s.everMissed).length,
      flagged: examScoped.filter((s) => s.flagged).length,
      incorrect_flagged: examScoped.filter((s) => s.everMissed || s.flagged).length,
    }),
    [examScoped],
  );

  const availableTags = useMemo(() => collectTopTags(examScoped.map((s) => s.q), 24), [examScoped]);

  const statusAndOriginFiltered = useMemo(() => {
    return examScoped.filter((s) => {
      if (poolStatus === "unused" && s.seen) return false;
      if (poolStatus === "incorrect" && !s.everMissed) return false;
      if (poolStatus === "flagged" && !s.flagged) return false;
      if (poolStatus === "incorrect_flagged" && !(s.everMissed || s.flagged)) return false;
      if (poolOrigin === "imported" && !isImported(s.q)) return false;
      if (poolOrigin === "generated" && isImported(s.q)) return false;
      if (selectedTag !== "all" && !(s.q.tags ?? []).some((t) => t.toLowerCase() === selectedTag)) return false;
      return true;
    });
  }, [examScoped, poolStatus, poolOrigin, selectedTag]);

  const systemList = useMemo(() => {
    const base =
      examFilter === "step2ck"
        ? [...STEP2_SYSTEMS]
        : examFilter === "step1"
          ? [...ORGAN_SYSTEMS]
          : Array.from(new Set<string>([...ORGAN_SYSTEMS, ...STEP2_SYSTEMS]));
    const counts = new Map<string, number>();
    for (const s of statusAndOriginFiltered) {
      counts.set(s.q.system, (counts.get(s.q.system) ?? 0) + 1);
    }
    return base.map((name) => ({ name, count: counts.get(name) ?? 0 })).filter((x) => x.count > 0);
  }, [examFilter, statusAndOriginFiltered]);

  const matchingPool = useMemo(() => {
    if (!selectedSystems.length) return statusAndOriginFiltered;
    const set = new Set(selectedSystems);
    return statusAndOriginFiltered.filter((s) => set.has(s.q.system));
  }, [statusAndOriginFiltered, selectedSystems]);

  const activeMockPreset: ExamPreset =
    EXAM_PRESETS.find((p) => p.id === mockPresetId) ?? defaultMockPresetForExam(globalExam);

  const previewPlan = useMemo(() => {
    const avail = matchingPool.length;
    if (practiceMode === "mock") {
      const targetSections = useCustomMock ? customMockBlocks : activeMockPreset.sections;
      const perSec = useCustomMock ? customMockPerBlock : activeMockPreset.perSection;
      const minPerSec = useCustomMock ? undefined : activeMockPreset.minPerSection;
      const mins = useCustomMock ? customMockMinutes : activeMockPreset.minutes;
      const brk = useCustomMock ? customMockBreak : activeMockPreset.breakMinutes ?? 45;
      const maxTotal = useCustomMock ? targetSections * perSec : activeMockPreset.targetTotal ?? targetSections * perSec;
      const pickedCount = Math.min(avail, maxTotal);
      const fakeIds = Array.from({ length: pickedCount }, (_, i) => `q_${i}`);
      const secs = makeSectionsForPreset(fakeIds, {
        perSection: perSec,
        minPerSection: minPerSec,
        sections: targetSections,
        minutes: mins,
      });
      return {
        pickedCount,
        targetTotal: maxTotal,
        sections: secs,
        breakMinutes: brk,
        totalMinutes: secs.reduce((s, x) => s + x.minutes, 0),
      };
    }
    const count = Math.min(avail, Math.max(1, blockSize));
    const mins =
      practiceMode === "random_timed"
        ? Math.max(1, Math.round((blockMinutes * count) / Math.max(1, blockSize)))
        : 0;
    return {
      pickedCount: count,
      targetTotal: blockSize,
      sections: count ? [{ title: "Block 1", questionIds: Array.from({ length: count }, (_, i) => `q_${i}`), minutes: mins || 30 }] : [],
      breakMinutes: undefined,
      totalMinutes: mins,
    };
  }, [
    matchingPool.length,
    practiceMode,
    useCustomMock,
    customMockBlocks,
    customMockPerBlock,
    customMockMinutes,
    customMockBreak,
    activeMockPreset,
    blockSize,
    blockMinutes,
  ]);

  const toggleSystem = (sys: string) =>
    setSelectedSystems((prev) => (prev.includes(sys) ? prev.filter((x) => x !== sys) : [...prev, sys]));

  /** Keeps linked item sets (drug ads / abstracts) intact and in order while respecting the target size. */
  const pickOrderedIds = (targetCount: number, doShuffle: boolean): string[] => {
    const ordered = doShuffle ? shuffle(matchingPool) : [...matchingPool].sort((a, b) => b.q.createdAt - a.q.createdAt);
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const item of ordered) {
      if (ids.length >= targetCount) break;
      if (seen.has(item.q.id)) continue;
      if (item.q.setId) {
        const setQs = questions
          .filter((q) => q.setId === item.q.setId)
          .sort((a, b) => (a.setIndex ?? 0) - (b.setIndex ?? 0));
        for (const sq of setQs) {
          if (!seen.has(sq.id)) {
            seen.add(sq.id);
            ids.push(sq.id);
          }
        }
      } else {
        seen.add(item.q.id);
        ids.push(item.q.id);
      }
    }
    return ids.slice(0, Math.max(targetCount, ids.length));
  };

  const launch = async () => {
    if (!matchingPool.length || busy) return;
    setBusy(true);
    try {
      const targetExam: Exam = examFilter !== "all" ? examFilter : examOf(matchingPool[0]?.q);
      const blockId = uid("blk");

      if (practiceMode === "mock") {
        const targetSections = useCustomMock ? customMockBlocks : activeMockPreset.sections;
        const perSec = useCustomMock ? customMockPerBlock : activeMockPreset.perSection;
        const minPerSec = useCustomMock ? undefined : activeMockPreset.minPerSection;
        const mins = useCustomMock ? customMockMinutes : activeMockPreset.minutes;
        const brk = useCustomMock ? customMockBreak : activeMockPreset.breakMinutes ?? 45;
        const maxTotal = useCustomMock ? targetSections * perSec : activeMockPreset.targetTotal ?? targetSections * perSec;

        const ids = pickOrderedIds(Math.min(matchingPool.length, maxTotal), true);
        const sections = makeSectionsForPreset(ids, {
          perSection: perSec,
          minPerSection: minPerSec,
          sections: targetSections,
          minutes: mins,
        });
        const finalIds = sections.flatMap((s) => s.questionIds);
        const defaultTitle = useCustomMock
          ? `Custom Mock (${sections.length} × ${perSec}Q · ${mins}m)`
          : `${activeMockPreset.label} (${sections.length} blk · ${finalIds.length}Q)`;
        const block: Block = {
          id: blockId,
          title: titleDraft.trim() || defaultTitle,
          createdAt: Date.now(),
          questionIds: finalIds,
          settings: {
            count: finalIds.length,
            uworldPercent: 50,
            nichePercent: 50,
            formats: ["vignette", "ehr", "arrow"],
            mode: "timed",
            llmReview: false,
            exam: targetExam,
          },
          kind: "assessment",
          exam: targetExam,
          sections,
          format: "self_assessment",
          breakMinutes: brk,
        };
        await saveBlockWithQuestions(block, []);
        router.push(`/exam/?id=${blockId}`);
        return;
      }

      const doShuffle = practiceMode === "random_timed" ? true : shuffleTutor;
      const ids = pickOrderedIds(Math.min(matchingPool.length, Math.max(1, blockSize)), doShuffle);
      const perSec = Math.max(1, ids.length);
      const mins =
        practiceMode === "random_timed"
          ? Math.max(1, Math.round((blockMinutes * ids.length) / Math.max(1, blockSize)))
          : Math.max(1, Math.round(ids.length * 1.5));
      const sections = makeSections(ids, perSec, mins, 1);
      const examMode = practiceMode === "random_timed" ? "timed" : "tutor";
      const defaultTitle =
        practiceMode === "random_timed"
          ? `Random Timed Block — ${ids.length}Q · ${mins} min`
          : `Tutor Block — ${ids.length}Q`;

      const block: Block = {
        id: blockId,
        title: titleDraft.trim() || defaultTitle,
        createdAt: Date.now(),
        questionIds: ids,
        settings: {
          count: ids.length,
          uworldPercent: 50,
          nichePercent: 50,
          formats: ["vignette", "ehr", "arrow"],
          mode: examMode,
          llmReview: false,
          exam: targetExam,
        },
        kind: "review",
        exam: targetExam,
        sections,
        format: "standard",
      };
      await saveBlockWithQuestions(block, []);
      router.push(`/exam/?id=${blockId}&mode=${examMode}${reviewFirst && examMode==="tutor"?"&ideas=1":""}`);
    } finally {
      setBusy(false);
    }
  };

  const loadDemoToBank = async () => {
    const key =
      globalExam === "msra_cps" ? "demo_msra_cps" : globalExam === "step2ck" ? "demo_step2ck" : "demo_cardio_renal";
    const demo = DEMO_BLOCKS[key];
    if (!demo) return;
    await saveBlockWithQuestions(demo.block, demo.questions);
    await loadData();
  };

  const chip = (active: boolean) =>
    `rounded-full px-3 py-1 text-xs font-medium transition ${
      active ? "bg-app-accent text-white" : "bg-app-bg text-app-muted hover:text-app-text"
    }`;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Suggestion place="blocks"/>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">Block &amp; Mock Mode</h1>
            <span className="rounded-full bg-app-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-app-accent">
              {globalExam === "msra_cps" ? "NHS England MSRA CPS (86Q · 75m)" : "May 2026 USMLE & MSRA"}
            </span>
          </div>
          <p className="mt-1 text-sm text-app-muted">
            {globalExam === "msra_cps" ? (
              <>
                Launch <strong>Tutor</strong>, <strong>Random Timed</strong> (52s/item), or full <strong>MSRA CPS Mock</strong> papers (86 Q · 75 min · Band 1–4 scaled scoring) from your QBank.
              </>
            ) : (
              <>
                Launch <strong>Tutor</strong>, <strong>Random Timed</strong> (20 Q · 30 min), or authentic <strong>Full Mock</strong> exams (Step 1: 14 × 20 Q · 30 min · Step 2 CK: 16 × 18–20 Q · 30 min · MSRA CPS: 86 Q · 75 min) from your QBank.
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/create/" prefetch={false} className={btn.secondary}>
            + Generate Qs
          </Link>
          <Link href="/import/" prefetch={false} className={btn.secondary}>
            + Import UWorld / AMBOSS
          </Link>
        </div>
      </header>

      {/* 1. Mode Selection Cards */}
      <section className="grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="Practice mode">
        {(
          [
            {
              id: "tutor" as const,
              title: "Tutor Mode",
              badge: "Untimed · Instant Review",
              desc: "Answer one item at a time with immediate UWorld/NICE-depth explanations, Socratic Tutor, Visual Lookup, and flashcards.",
            },
            {
              id: "random_timed" as const,
              title: "Random Timed Mode",
              badge: globalExam === "msra_cps" ? "20 Q · 17 min (52s/Q)" : "20 Q · 30 min (May 2026)",
              desc: "Randomly shuffled timed block with strict exam countdown. Tutor, Visuals, and explanations unlock after submission.",
            },
            {
              id: "mock" as const,
              title: "Full Mock Exam",
              badge:
                globalExam === "msra_cps"
                  ? "86Q · 75m (52s/Q)"
                  : globalExam === "step2ck"
                    ? "16 × 18–20Q · 30m"
                    : "14 × 20Q · 30m",
              desc: "Authentic exam simulation with locked sections, break timer when applicable, and full Score Report.",
            },
          ] as const
        ).map((m) => {
          const active = practiceMode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setPracticeMode(m.id)}
              className={`rounded-xl border p-4 text-left transition ${
                active
                  ? "border-app-accent bg-app-accent-soft/60 shadow-sm ring-1 ring-app-accent/30"
                  : "border-app-border bg-app-surface hover:border-app-accent/40"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-base font-semibold ${active ? "text-app-accent" : "text-app-text"}`}>{m.title}</span>
                <span className="rounded-full bg-app-bg px-2 py-0.5 text-[10px] font-semibold text-app-muted">{m.badge}</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-app-muted">{m.desc}</p>
            </button>
          );
        })}
      </section>

      {/* 2. Mode-Specific Configuration */}
      <section className={`${card} space-y-4 p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">
            {practiceMode === "tutor"
              ? "Tutor Block Setup"
              : practiceMode === "random_timed"
                ? "Random Timed Block Setup"
                : "Mock Exam Format (USMLE, NBME & MSRA CPS)"}
          </h2>
          <select
            className={`${inputBase} w-auto text-xs`}
            value={examFilter}
            onChange={(e) => setExamFilter(e.target.value as Exam | "all")}
            aria-label="Exam track"
          >
            <option value="step1">{EXAM_LABELS.step1} pool</option>
            <option value="step2ck">{EXAM_LABELS.step2ck} pool</option>
            <option value="msra_cps">{EXAM_LABELS.msra_cps} pool</option>
            <option value="all">All exams</option>
          </select>
        </div>

        {practiceMode !== "mock" ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-medium text-app-muted">Quick block sizes:</span>
              {[
                { q: 10, m: 15, label: "10Q · 15m (Quick)" },
                { q: 20, m: 17, label: "20Q · 17m (MSRA 52s/Q)" },
                { q: 20, m: 30, label: "20Q · 30m (May 2026 Official)" },
                { q: 40, m: 60, label: "40Q · 60m (Legacy)" },
                { q: 86, m: 75, label: "86Q · 75m (Full MSRA CPS)" },
              ].map((p) => (
                <button
                  key={`${p.q}-${p.m}`}
                  type="button"
                  onClick={() => {
                    setBlockSize(p.q);
                    setBlockMinutes(p.m);
                  }}
                  className={`rounded-lg border px-2.5 py-1 font-medium transition ${
                    blockSize === p.q && blockMinutes === p.m
                      ? "border-app-accent bg-app-accent-soft text-app-accent"
                      : "border-app-border bg-app-bg/50 text-app-muted hover:text-app-text"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm">
                <span className="mb-1 block font-medium">Questions</span>
                <input
                  type="number"
                  min={1}
                  max={90}
                  className={input}
                  value={blockSize}
                  onChange={(e) => {
                    const q = Math.max(1, Math.min(90, Number(e.target.value) || 20));
                    setBlockSize(q);
                    setBlockMinutes(
                      examFilter === "msra_cps" ? Math.max(1, Math.round((q * 52) / 60)) : Math.max(1, Math.round(q * 1.5)),
                    );
                  }}
                />
              </label>
              {practiceMode === "random_timed" ? (
                <label className="text-sm">
                  <span className="mb-1 block font-medium">Timer (minutes)</span>
                  <input
                    type="number"
                    min={1}
                    max={180}
                    className={input}
                    value={blockMinutes}
                    onChange={(e) => setBlockMinutes(Math.max(1, Math.min(180, Number(e.target.value) || 30)))}
                  />
                </label>
              ) : (
                <div className="flex items-end pb-2">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={shuffleTutor} onChange={(e) => setShuffleTutor(e.target.checked)} />
                    Shuffle question order
                  </label>
                </div>
              )}
              <label className="text-sm">
                <span className="mb-1 block font-medium">Block title (optional)</span>
                <input
                  className={input}
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  placeholder={practiceMode === "random_timed" ? "Random Timed · 20Q" : "Tutor Review · 20Q"}
                />
              </label>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-2.5 sm:grid-cols-2">
              {MOCK_PRESET_IDS.map((id) => {
                const p = EXAM_PRESETS.find((x) => x.id === id);
                if (!p) return null;
                const active = !useCustomMock && mockPresetId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setUseCustomMock(false);
                      setMockPresetId(p.id);
                    }}
                    className={`rounded-lg border p-3 text-left transition ${
                      active
                        ? "border-app-accent bg-app-accent-soft/60"
                        : "border-app-border bg-app-bg/35 hover:border-app-accent/40"
                    }`}
                  >
                    <div className="text-sm font-semibold text-app-text">{p.label}</div>
                    <div className="mt-0.5 text-xs text-app-muted">{p.hint}</div>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setUseCustomMock(true)}
                className={`rounded-lg border p-3 text-left transition ${
                  useCustomMock
                    ? "border-app-accent bg-app-accent-soft/60"
                    : "border-app-border bg-app-bg/35 hover:border-app-accent/40"
                }`}
              >
                <div className="text-sm font-semibold text-app-text">Custom Multi-Block Mock</div>
                <div className="mt-0.5 text-xs text-app-muted">Choose exact number of blocks, items/block, timer &amp; break pool</div>
              </button>
            </div>

            {useCustomMock && (
              <div className="grid gap-3 rounded-xl border border-app-border bg-app-bg/40 p-3.5 sm:grid-cols-4">
                <label className="text-xs">
                  <span className="mb-1 block font-medium">Blocks (1–16)</span>
                  <input
                    type="number"
                    min={1}
                    max={16}
                    className={input}
                    value={customMockBlocks}
                    onChange={(e) => setCustomMockBlocks(Math.max(1, Math.min(16, Number(e.target.value) || 4)))}
                  />
                </label>
                <label className="text-xs">
                  <span className="mb-1 block font-medium">Questions / block</span>
                  <input
                    type="number"
                    min={5}
                    max={60}
                    className={input}
                    value={customMockPerBlock}
                    onChange={(e) => setCustomMockPerBlock(Math.max(5, Math.min(60, Number(e.target.value) || 20)))}
                  />
                </label>
                <label className="text-xs">
                  <span className="mb-1 block font-medium">Minutes / block</span>
                  <input
                    type="number"
                    min={5}
                    max={120}
                    className={input}
                    value={customMockMinutes}
                    onChange={(e) => setCustomMockMinutes(Math.max(5, Math.min(120, Number(e.target.value) || 30)))}
                  />
                </label>
                <label className="text-xs">
                  <span className="mb-1 block font-medium">Break pool (min)</span>
                  <input
                    type="number"
                    min={0}
                    max={90}
                    className={input}
                    value={customMockBreak}
                    onChange={(e) => setCustomMockBreak(Math.max(0, Math.min(90, Number(e.target.value) || 45)))}
                  />
                </label>
              </div>
            )}

            <label className="block text-sm">
              <span className="mb-1 block font-medium">Mock exam title (optional)</span>
              <input
                className={input}
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                placeholder={useCustomMock ? "Custom Mock Exam" : activeMockPreset.label}
              />
            </label>
          </div>
        )}
      </section>

      {/* 3. Question Pool Filters */}
      <section className={`${card} space-y-4 p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Question Pool</h2>
          <span className="text-sm font-medium text-app-accent">{matchingPool.length} matching question(s)</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["all", `All (${statusCounts.all})`],
              ["unused", `Unused (${statusCounts.unused})`],
              ["incorrect", `Incorrect (${statusCounts.incorrect})`],
              ["flagged", `Flagged (${statusCounts.flagged})`],
              ["incorrect_flagged", `Incorrect + Flagged (${statusCounts.incorrect_flagged})`],
            ] as [PoolStatus, string][]
          ).map(([id, label]) => (
            <button key={id} type="button" className={chip(poolStatus === id)} onClick={() => setPoolStatus(id)}>
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex min-w-0 max-w-full items-center gap-1.5">
            <span className="shrink-0 text-xs font-medium text-app-muted">Source:</span>
            <select
              className={`${inputBase} min-w-0 max-w-full w-auto py-1 text-xs`}
              value={poolOrigin}
              onChange={(e) => setPoolOrigin(e.target.value as PoolOrigin)}
              aria-label="Question origin"
            >
              <option value="all">AI + Imported (UWorld / AMBOSS / NBME)</option>
              <option value="imported">Imported Qs only</option>
              <option value="generated">AI-generated Qs only</option>
            </select>
          </label>
          {availableTags.length > 0 && (
            <label className="flex min-w-0 max-w-full items-center gap-1.5">
              <span className="shrink-0 text-xs font-medium text-app-muted">Tag:</span>
              <select
                className={`${inputBase} min-w-0 max-w-full w-auto py-1 text-xs`}
                value={selectedTag}
                onChange={(e) => setSelectedTag(e.target.value)}
                aria-label="Filter by tag"
              >
                <option value="all">All tags</option>
                {availableTags.map((t) => (
                  <option key={t.tag} value={t.tag}>
                    #{t.tag} ({t.count})
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {systemList.length > 0 ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-app-muted">
                Organ Systems ({selectedSystems.length === 0 ? "All included" : `${selectedSystems.length} selected`})
              </span>
              <div className="flex gap-2">
                <button type="button" className="text-app-accent hover:underline" onClick={() => setSelectedSystems(systemList.map((x) => x.name))}>
                  Select all
                </button>
                {selectedSystems.length > 0 && (
                  <button type="button" className="text-app-muted hover:underline" onClick={() => setSelectedSystems([])}>
                    Reset (all)
                  </button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {systemList.map((s) => {
                const checked = selectedSystems.includes(s.name);
                return (
                  <label
                    key={s.name}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs transition ${
                      checked
                        ? "border-app-accent bg-app-accent-soft/60 font-semibold text-app-accent"
                        : "border-app-border bg-app-bg/40 text-app-text hover:border-app-accent/40"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <input type="checkbox" checked={checked} onChange={() => toggleSystem(s.name)} />
                      <span className="truncate">{s.name}</span>
                    </span>
                    <span className="shrink-0 tabular-nums text-app-muted">{s.count}</span>
                  </label>
                );
              })}
            </div>
          </div>
        ) : loaded && examScoped.length === 0 ? (
          <div className="rounded-xl border border-dashed border-app-border p-5 text-center text-sm text-app-muted">
            <p>No {examFilter === "all" ? "" : `${EXAM_LABELS[examFilter]} `}questions in your QBank yet.</p>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <button type="button" className={btn.primary} onClick={() => void loadDemoToBank()}>
                Load Demo Questions (5 Qs)
              </button>
              <Link href="/create/" prefetch={false} className={btn.secondary}>
                Generate Questions
              </Link>
              <Link href="/import/" prefetch={false} className={btn.secondary}>
                Import UWorld / AMBOSS PDF
              </Link>
            </div>
          </div>
        ) : null}
      </section>

      {/* 4. Launch Summary Bar */}
      <section className={`${card} flex flex-wrap items-center justify-between gap-4 p-5`}>
        <div className="space-y-0.5">
          <div className="text-sm font-semibold">
            {previewPlan.pickedCount === 0
              ? "No matching questions selected"
              : practiceMode === "mock"
                ? `${previewPlan.sections.length} block(s) · ${previewPlan.pickedCount} question(s) · ${previewPlan.totalMinutes} min exam + ${previewPlan.breakMinutes ?? 45} min break pool`
                : practiceMode === "random_timed"
                  ? `1 random timed block · ${previewPlan.pickedCount} question(s) · ${previewPlan.totalMinutes} min`
                  : `1 untimed tutor block · ${previewPlan.pickedCount} question(s)`}
          </div>
          {practiceMode === "mock" && previewPlan.pickedCount > 0 && previewPlan.pickedCount < previewPlan.targetTotal && (
            <p className="text-xs text-app-muted">
              Your current pool has {previewPlan.pickedCount} of {previewPlan.targetTotal} full-mock items — builds a{" "}
              {previewPlan.sections.length}-block mock ({previewPlan.sections.map((s) => `${s.questionIds.length}Q`).join(" + ")}) with breaks so you can practice realistic pacing right away.
            </p>
          )}
          {practiceMode === "mock" && previewPlan.pickedCount >= previewPlan.targetTotal && (
            <p className="text-xs text-app-good">
              ✓ Full {activeMockPreset.label} ready ({previewPlan.sections.map((s) => s.questionIds.length).join(", ")} Qs across {previewPlan.sections.length} blocks).
            </p>
          )}
        </div>
        {practiceMode!=="mock" && practiceMode!=="random_timed" && <label className="text-sm"><input type="checkbox" checked={reviewFirst} onChange={e=>setReviewFirst(e.target.checked)}/> Review Big Ideas before question 1</label>}
        <button
          type="button"
          className={btn.primary}
          disabled={previewPlan.pickedCount === 0 || busy}
          onClick={() => void launch()}
        >
          {busy
            ? "Building…"
            : practiceMode === "mock"
              ? `Start Mock Exam (${previewPlan.sections.length} blk)`
              : practiceMode === "random_timed"
                ? `Start Random Timed (${previewPlan.pickedCount}Q)`
                : `Start Tutor Block (${previewPlan.pickedCount}Q)`}
        </button>
      </section>
    </div>
  );
}
