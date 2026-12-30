"use client";

/**
 * Create a block, in four steps:
 *   1. SourceStep — notes, PDF pages, screenshots or a topic → facts (lib/create/extractFacts).
 *   2. FactsStep — choose and star the facts; optional Big Ideas brief.
 *   3. BlockConfigStep — size, style, difficulty, formats and visuals, then Generate (lib/create/generateBlock).
 *   4. GenerationStep — live progress per slot, retry, and Start.
 * The Create session (sources, facts, settings, a running generation) lives in jobStore and survives leaving the
 * page. This file keeps the page-only state (multi-PDF selection, Big Ideas brief, Reservoir list) and wires it up.
 * MSRA has its own studio.
 */
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { BlockConfigStep } from "@/components/create/BlockConfigStep";
import { FactsStep } from "@/components/create/FactsStep";
import { GenerationStep } from "@/components/create/GenerationStep";
import { DEFAULT_FORMATS } from "@/components/create/options";
import { SourceStep } from "@/components/create/SourceStep";
import { useCreateHandoff } from "@/components/create/useCreateHandoff";
import { useElapsedSeconds } from "@/components/create/useElapsedSeconds";
import { useReservoirPool } from "@/components/create/useReservoirPool";
import { applyBigIdeasToFacts } from "@/components/ingestion/BigIdeasBrief";
import { combineSnippets, newSnippet } from "@/components/ingestion/SourceTray";
import { MediaPickerModal } from "@/components/media/MediaPickerModal";
import { MsraCreateStudio } from "@/components/msra/MsraCreateStudio";
import { btn } from "@/components/ui/buttons";
import { hasKey, useAiSettings } from "@/lib/ai/client";
import { extractFacts, planTopicFacts } from "@/lib/create/extractFacts";
import { generateBlock, retryFailedSlots, startBlock } from "@/lib/create/generateBlock";
import { setFacts, setPinnedMedia, setSettings, setSnippets } from "@/lib/create/session";
import { useExam } from "@/lib/exam";
import { getQuestions } from "@/lib/db/qbankDb";
import { clearCreateCheckpoint, getCreateState, loadCreateCheckpoint, resetCreateSession, restoreCreateCheckpoint, useCreateSession, type CreateCheckpoint } from "@/lib/jobs/jobStore";
import type { MultiPdfSelectionItem } from "@/lib/pdf/pdfLibrary";
import { depthMix } from "@/lib/readiness";
import { EXAM_LABELS, examOfKind, type BigIdeasBriefData } from "@/lib/types";

export default function CreatePage() {
  const router = useRouter();
  const ai = useAiSettings();
  const exam = useExam();
  const { snippets, topic, topicDiscipline, pdfPick, images, extracting, extractErrors, facts, sourceTitle, sourceId, settings, phase, genError, genStartedAt, slots } =
    useCreateSession();

  const text = useMemo(() => combineSnippets(snippets), [snippets]);
  const { items: reservoirPool, pool } = useReservoirPool(exam);
  const [mediaModalOpen, setMediaModalOpen] = useState(false);
  const [pdfMode, setPdfMode] = useState<"multi" | "single">("multi");
  const [multiPdfSelection, setMultiPdfSelection] = useState<MultiPdfSelectionItem[]>([]);
  const [autoVisionTables, setAutoVisionTables] = useState(true);
  const [pdfTopicQuery, setPdfTopicQuery] = useState("");
  const [savedCheckpoint, setSavedCheckpoint] = useState<CreateCheckpoint | null>(null);

  useEffect(() => {
    if (slots.length > 0 || phase !== "idle") {
      setSavedCheckpoint(null);
      return;
    }
    setSavedCheckpoint(loadCreateCheckpoint());
  }, [slots.length, phase]);

  // Switching exam swaps the extraction schema, categories and formats.
  useEffect(() => {
    const cur = getCreateState();
    if (cur.phase === "blueprint" || cur.phase === "writing" || cur.extracting) return;
    if (cur.settings.exam !== exam) {
      setSettings((s) => (s.exam === exam ? s : { ...s, exam, formats: DEFAULT_FORMATS[exam] }));
      setFacts((fs) => fs.filter((f) => examOfKind(f.kind) === exam));
      setSnippets((sn) => sn.map((x) => (x.text.trim() ? x : { ...x, kind: newSnippet(exam).kind })));
    }
  }, [exam]);

  // Hand-off from PDF library, Stats ("Drill weak topics"), or Media Reservoir ("Create Q").
  useCreateHandoff(exam, setPdfTopicQuery);

  // Big Ideas brief for the current fact selection (dropped when the selection changes).
  const [lesson, setLesson] = useState<{ scope: string; data: BigIdeasBriefData | null } | null>(null);
  const [reviewFirst, setReviewFirst] = useState(false);
  const scope = useMemo(() => JSON.stringify([exam, sourceId, facts.filter((f) => f.selected).map((f) => [f.id, f.title, f.fact, f.kind, f.sourceRef])]), [exam, sourceId, facts]);
  const bigIdeasBrief = lesson?.scope === scope ? lesson.data : null;
  const plannedFacts = useMemo(() => (bigIdeasBrief ? applyBigIdeasToFacts(facts, bigIdeasBrief) : facts), [facts, bigIdeasBrief]);

  // How the planned block covers the selected facts (Step 1 core vs niche), and a broader mix if one exists.
  const mix = depthMix(plannedFacts, settings);
  const broaderMix = useMemo(() => {
    if (exam !== "step1" || !mix.repeats || !mix.core || !mix.niche || settings.progression === "foundations_only") return null;
    return Array.from({ length: 21 }, (_, i) => i * 5)
      .filter((n) => settings.progression !== "niche_drill" || n >= 75)
      .map((n) => ({ n, ...depthMix(plannedFacts, { ...settings, nichePercent: n }) }))
      .filter((m) => m.repeats < mix.repeats)
      .sort((a, b) => a.repeats - b.repeats || Math.abs(a.n - settings.nichePercent) - Math.abs(b.n - settings.nichePercent))[0];
  }, [exam, settings, plannedFacts, mix.repeats, mix.core, mix.niche]);
  const missingCore = exam === "step1" && settings.progression === "foundations_only" && !mix.core;

  const keyed = hasKey(ai);
  const selectedCount = facts.filter((f) => f.selected).length;
  const multiPdfPageCount = multiPdfSelection.reduce((sum, s) => sum + s.pages.length, 0);
  const canExtract = keyed && !extracting && (text.trim().length > 40 || pdfPick.pages.length > 0 || multiPdfPageCount > 0 || images.length > 0);
  const step2 = exam === "step2ck";
  // Step 2 CK can build a block purely from the blueprint (no notes): every slot is gap-filled.
  const canGenerate = !missingCore && keyed && settings.formats.length > 0 && (selectedCount > 0 || step2);

  const doneCount = slots.reduce((n, s) => n + (s.questionIds?.length ?? 0), 0);
  const failed = slots.filter((s) => s.state === "error").length;
  const busy = phase === "blueprint" || phase === "writing";
  const genElapsedSec = useElapsedSeconds(genStartedAt, busy);

  const inputSummary = useMemo(() => {
    const parts: string[] = [];
    const filled = snippets.filter((x) => x.text.trim()).length;
    if (text.trim()) parts.push(`${filled > 1 ? `${filled} sources · ` : ""}${text.trim().split(/\s+/).length.toLocaleString()} words of text`);
    if (pdfPick.pages.length) parts.push(`${pdfPick.pages.length} PDF page(s)${pdfPick.vision ? " (vision)" : ""}`);
    if (images.length) parts.push(`${images.length} screenshot(s)`);
    return parts.join(" · ");
  }, [text, snippets, pdfPick, images]);

  const extractDisabledHint = !keyed
    ? "Add an API key first to extract facts."
    : !canExtract && !extracting
      ? "Paste ≥ 40 characters of notes, pick PDF pages, or drop screenshots to enable extraction."
      : null;

  const start = async () => {
    const id = await startBlock();
    if (id) router.push(`/exam/?id=${id}`);
  };

  if (exam === "msra_cps") {
    return <MsraCreateStudio />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Create a {EXAM_LABELS[exam]} block</h1>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            {[
              { label: "1 · Sources", done: facts.length > 0 },
              { label: step2 ? "2 · Decision points" : "2 · Facts", done: facts.length > 0 && selectedCount > 0 },
              { label: "3 · Visuals & Config", done: slots.length > 0 },
              { label: "4 · Generate", done: phase === "done" },
            ].map((st, idx) => (
              <span
                key={st.label}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium ${
                  st.done ? "bg-app-good-soft text-app-good" : "bg-app-surface text-app-muted border border-app-border"
                }`}
              >
                {idx > 0 && <span className="sr-only">→</span>}
                {st.label}
              </span>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(facts.length > 0 ||
            slots.length > 0 ||
            !!topic.trim() ||
            snippets.some((s) => s.text.trim().length > 0) ||
            images.length > 0 ||
            pdfPick.pages.length > 0 ||
            !!genError ||
            extractErrors.length > 0) &&
            !busy &&
            !extracting && (
              <button type="button" className={btn.ghost} onClick={resetCreateSession} title="Clear all sources, facts, and progress to start a fresh block">
                Start fresh
              </button>
            )}
          {!keyed && (
            <button type="button" className={btn.primary} onClick={openSettings}>
              Add an API key to start
            </button>
          )}
        </div>
      </div>

      {savedCheckpoint && slots.length === 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-app-amber/40 bg-app-amber-soft px-4 py-3 text-sm">
          <div className="min-w-0">
            <strong className="block text-app-text">Paused generation found: {savedCheckpoint.block.title}</strong>
            <span className="text-xs text-app-muted">
              {savedCheckpoint.slots.filter((s) => s.state === "done").length}/{savedCheckpoint.slots.length} slots finished · saved{" "}
              {new Date(savedCheckpoint.savedAt).toLocaleString()}
            </span>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className={btn.primary}
              onClick={async () => {
                const allIds = savedCheckpoint.slots.flatMap((s) => [...(s.questionIds ?? []), ...(s.quarantinedIds ?? [])]);
                const loadedQs = allIds.length ? await getQuestions(allIds) : [];
                restoreCreateCheckpoint(savedCheckpoint, loadedQs);
                setSavedCheckpoint(null);
              }}
            >
              Restore &amp; resume
            </button>
            <button
              type="button"
              className={btn.ghost}
              onClick={() => {
                clearCreateCheckpoint();
                setSavedCheckpoint(null);
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Step 1 */}
      <SourceStep
        exam={exam}
        keyed={keyed}
        pdfMode={pdfMode}
        setPdfMode={setPdfMode}
        multiPdfSelection={multiPdfSelection}
        setMultiPdfSelection={setMultiPdfSelection}
        autoVisionTables={autoVisionTables}
        setAutoVisionTables={setAutoVisionTables}
        pdfTopicQuery={pdfTopicQuery}
        setPdfTopicQuery={setPdfTopicQuery}
        canExtract={canExtract}
        inputSummary={inputSummary}
        extractDisabledHint={extractDisabledHint}
        onExtract={() =>
          void extractFacts({ exam, text, snippets, pdfMode, multiPdfSelection, multiPdfPageCount, autoVisionTables, pdfPick, images, sourceTitle })
        }
        onPlanTopic={() => void planTopicFacts({ topic, exam, topicDiscipline })}
      />

      {/* Step 2 */}
      {facts.length > 0 && (
        <FactsStep
          exam={exam}
          text={text}
          facts={facts}
          selectedCount={selectedCount}
          bigIdeasBrief={bigIdeasBrief}
          scope={scope}
          onChangeBrief={(data) => setLesson({ scope, data })}
        />
      )}

      {/* Step 3 */}
      {(facts.length > 0 || step2) && (
        <BlockConfigStep
          exam={exam}
          selectedCount={selectedCount}
          mix={mix}
          broaderMix={broaderMix}
          missingCore={missingCore}
          reservoirCount={reservoirPool.length}
          onPinMedia={() => setMediaModalOpen(true)}
          reviewFirst={reviewFirst}
          setReviewFirst={setReviewFirst}
          hasBrief={!!bigIdeasBrief}
          canGenerate={canGenerate}
          busy={busy}
          doneCount={doneCount}
          genElapsedSec={genElapsedSec}
          onGenerate={() => void generateBlock({ exam, plannedFacts, bigIdeasBrief, reviewFirst, pool })}
        />
      )}

      {/* Step 4 */}
      {slots.length > 0 && (
        <GenerationStep
          exam={exam}
          doneCount={doneCount}
          failed={failed}
          busy={busy}
          genElapsedSec={genElapsedSec}
          onRetry={(i) => void retryFailedSlots(pool, [i])}
          onRetryFailed={() => void retryFailedSlots(pool)}
          onStart={() => void start()}
        />
      )}

      <MediaPickerModal
        open={mediaModalOpen}
        onClose={() => setMediaModalOpen(false)}
        title="Pin exhibit from Reservoir, Online Search, or Graph Studio"
        onPick={(picked) => {
          const m = picked.mediaItem;
          if (!m) return;
          setPinnedMedia((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
          pool.add(m);
        }}
      />
    </div>
  );
}
