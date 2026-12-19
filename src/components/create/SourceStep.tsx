/**
 * Step 1 of Create: the sources — pasted notes, reference PDF pages (one PDF or a multi-PDF topic search),
 * screenshots, or a topic alone — and the Extract / Draft buttons with their progress, errors and log.
 */
import { ImportLogPanel } from "@/components/import/ImportLogPanel";
import { ImageDropzone } from "@/components/ingestion/ImageDropzone";
import { MultiPdfTopicGatherer } from "@/components/ingestion/MultiPdfTopicGatherer";
import { PdfRangePicker } from "@/components/ingestion/PdfRangePicker";
import { SourceTray } from "@/components/ingestion/SourceTray";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { STEP2_DISCIPLINES } from "@/lib/data/step2Blueprint";
import { setBlockTitle, setExtracting, setImages, setPdfPick, setSettings, setSnippets, setTab, setTopic, setTopicDiscipline, type CreateTab } from "@/lib/create/session";
import { getCreateRuntime, useCreateSession } from "@/lib/jobs/jobStore";
import type { MultiPdfSelectionItem } from "@/lib/pdf/pdfLibrary";
import type { Discipline, Exam } from "@/lib/types";
import { PdfTopicSearch } from "./PdfTopicSearch";

export function SourceStep({
  exam,
  keyed,
  pdfMode,
  setPdfMode,
  multiPdfSelection,
  setMultiPdfSelection,
  autoVisionTables,
  setAutoVisionTables,
  pdfTopicQuery,
  setPdfTopicQuery,
  canExtract,
  inputSummary,
  extractDisabledHint,
  onExtract,
  onPlanTopic,
}: {
  exam: Exam;
  keyed: boolean;
  pdfMode: "multi" | "single";
  setPdfMode: (m: "multi" | "single") => void;
  multiPdfSelection: MultiPdfSelectionItem[];
  setMultiPdfSelection: (s: MultiPdfSelectionItem[]) => void;
  autoVisionTables: boolean;
  setAutoVisionTables: (on: boolean) => void;
  pdfTopicQuery: string;
  setPdfTopicQuery: (q: string) => void;
  canExtract: boolean;
  /** What's been added across tabs, e.g. "1,200 words of text · 4 PDF page(s)". */
  inputSummary: string;
  extractDisabledHint: string | null;
  onExtract: () => void;
  onPlanTopic: () => void;
}) {
  const { tab, snippets, topic, topicDiscipline, pdfPick, images, extracting, extractErrors, settings, phase } = useCreateSession();
  const step2 = exam === "step2ck";
  return (
    <section className={`${card} p-5`}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h2 className="mr-3 text-base font-semibold">1 · {step2 ? "Sources (any PDF or notes)" : "Reference content (First Aid or any PDF)"}</h2>
        {(
          [
            ["text", step2 ? "Paste notes" : "Paste text"],
            ["pdf", "Reference PDF"],
            ["images", step2 ? "Screenshots / flowcharts" : "Screenshots"],
            ["topic", step2 ? "Topic / blueprint only" : "Topic only"],
          ] as [CreateTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-full px-3 py-1 text-sm font-medium transition ${tab === id ? "bg-app-accent text-white" : "bg-app-bg text-app-muted hover:text-app-text"}`}
          >
            {label}
            {id === "pdf" && pdfPick.pages.length > 0 && ` (${pdfPick.pages.length})`}
            {id === "images" && images.length > 0 && ` (${images.length})`}
          </button>
        ))}
      </div>
      {tab === "text" && <SourceTray exam={exam} snippets={snippets} onChange={setSnippets} />}
      {tab === "topic" && (
        <div className="space-y-3">
          <p className="text-sm text-app-muted">
            {step2
              ? "No notes handy? Name a topic or shelf area and the model drafts the decision points from current guidelines. Or skip this entirely: with no facts, Generate builds a pure blueprint block (gap-filled across the physician tasks) for the shelf you pick below."
              : "Name a topic and the model lists the high-yield facts to test from its own knowledge."}
          </p>
          <textarea
            className={`${input} min-h-24`}
            placeholder={step2 ? "e.g. OB/GYN shelf — third-trimester bleeding + prenatal screening" : "e.g. Lysosomal storage diseases"}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-2">
            {step2 && (
              <select className={`${inputBase} w-auto`} value={topicDiscipline} onChange={(e) => setTopicDiscipline(e.target.value as Discipline | "")} aria-label="Discipline">
                <option value="">Any discipline</option>
                {STEP2_DISCIPLINES.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            )}
            <button type="button" className={btn.primary} onClick={onPlanTopic} disabled={!keyed || !topic.trim() || !!extracting}>
              {extracting ? "Planning…" : step2 ? "Draft decision points" : "Draft testable facts"}
            </button>
            {!keyed && <span className="text-xs text-app-amber">Add an API key in Settings to use Topic mode.</span>}
          </div>
        </div>
      )}
      {tab === "pdf" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setPdfMode("multi")}
                className={`rounded-lg border px-2.5 py-1 font-medium transition ${
                  pdfMode === "multi"
                    ? "border-app-accent bg-app-accent-soft text-app-accent"
                    : "border-app-border bg-app-bg text-app-muted hover:text-app-text"
                }`}
              >
                Search across all PDFs (Multi-PDF)
              </button>
              <button
                type="button"
                onClick={() => setPdfMode("single")}
                className={`rounded-lg border px-2.5 py-1 font-medium transition ${
                  pdfMode === "single"
                    ? "border-app-accent bg-app-accent-soft text-app-accent"
                    : "border-app-border bg-app-bg text-app-muted hover:text-app-text"
                }`}
              >
                Pick pages in 1 PDF
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {([
                { pct: 100, label: "UWorld" },
                { pct: 50, label: "Hybrid" },
                { pct: 0, label: "Free 120" },
              ] as const).map((preset) => (
                <button
                  key={preset.pct}
                  type="button"
                  onClick={() => setSettings((s) => ({ ...s, uworldPercent: preset.pct }))}
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    Math.abs(settings.uworldPercent - preset.pct) <= 10
                      ? "border-app-accent bg-app-accent text-white"
                      : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {pdfMode === "multi" ? (
            <MultiPdfTopicGatherer
              selection={multiPdfSelection}
              onChange={setMultiPdfSelection}
              autoVisionTables={autoVisionTables}
              onAutoVisionTablesChange={setAutoVisionTables}
              onTopicPicked={(q) => {
                setBlockTitle((t) => t || `${q} — Multi-PDF`);
              }}
            />
          ) : (
            <div className="space-y-3">
              <PdfTopicSearch pdfTopicQuery={pdfTopicQuery} setPdfTopicQuery={setPdfTopicQuery} />
              <PdfRangePicker value={pdfPick} onChange={setPdfPick} what="First Aid or any reference PDF" />
            </div>
          )}
        </div>
      )}
      {tab === "images" && <ImageDropzone images={images} onChange={setImages} active={tab === "images"} />}

      <div className={`mt-4 flex flex-wrap items-center gap-3 border-t border-app-border pt-4 ${tab === "topic" ? "hidden" : ""}`}>
        <button type="button" className={btn.primary} onClick={onExtract} disabled={!canExtract}>
          {extracting ? `Extracting… ${extracting.done}/${extracting.total}` : step2 ? "Extract decision points" : "Extract testable facts"}
        </button>
        {extracting && (
          <button
            type="button"
            className={btn.secondary}
            onClick={() => {
              getCreateRuntime().extractAbortCtrl?.abort();
              setExtracting(null);
            }}
          >
            Stop
          </button>
        )}
        <span className="text-sm text-app-muted">{inputSummary || extractDisabledHint || "Add content from any tab — they are combined."}</span>
      </div>
      {extractErrors.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm text-app-bad">
          {extractErrors.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      )}
      <div className="mt-3">
        <ImportLogPanel running={!!extracting || phase === "writing"} kinds={["generate", "extract"]} title="Generation log" />
      </div>
    </section>
  );
}
