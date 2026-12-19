/**
 * Step 1 of the import: where the questions come from (source + form name), the input for the chosen tab
 * (PDF pages, screenshots or pasted text), PDF reading options, an optional answer key, and the
 * "Find questions" / Stop controls with the run's status, notes and log.
 */
import { useEffect, useState } from "react";
import { ImportLogPanel } from "@/components/import/ImportLogPanel";
import { ImageDropzone } from "@/components/ingestion/ImageDropzone";
import { PdfRangePicker } from "@/components/ingestion/PdfRangePicker";
import { btn, card, input } from "@/components/ui/buttons";
import { EXAM_PRESETS } from "@/lib/examSections";
import { localOcrEnabled, localOcrStatus, setLocalOcrEnabled } from "@/lib/import/localOcr";
import { reportImportJob } from "@/lib/import/pipeline/shared";
import {
  setBusy,
  setExpPagesText,
  setExpText,
  setExtractPdfFigs,
  setForm,
  setKeyText,
  setMinutes,
  setPerSection,
  setPick,
  setPresetId,
  setShots,
  setSource,
  setTab,
  setText,
  setUseAiAssemble,
  type ImportTab,
} from "@/lib/import/session";
import { getImportRuntime, updateImportState, useImportSession } from "@/lib/jobs/jobStore";
import { IMPORT_SOURCE_LABELS, type ImportSourceKind } from "@/lib/types";

const SOURCE_ORDER: ImportSourceKind[] = ["nbme_sa", "free120", "nbme_cms", "uworld", "amboss", "other"];

export function ImportSourceForm({ onFind }: { onFind: () => void }) {
  const { source, form, tab, pick, expPagesText, extractPdfFigs, autoFixPages, useAiAssemble, shots, shotsInPieces, text, expText, keyText, busy, saving, err, importNote } =
    useImportSession();
  const piecesMode = shotsInPieces ?? (source === "amboss" || source === "uworld");
  // On-device OCR (Windows app only): null = not available here
  const [localOcr, setLocalOcr] = useState<{ on: boolean; note: string } | null>(null);
  useEffect(() => {
    let live = true;
    void localOcrStatus().then((s) => {
      if (!live) return;
      if (s.available)
        setLocalOcr({
          on: localOcrEnabled(),
          note: `${s.name} ready${s.lang ? ` (${s.lang})` : ""}${s.engine === "tesseract" ? " — first use takes a few seconds to load" : ""}${s.reason ? ` · ${s.reason}` : ""}`,
        });
      else setLocalOcr({ on: false, note: `On-device OCR unavailable: ${s.reason ?? "unknown"}` });
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <section className={`${card} space-y-4 p-5`}>
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr]">
        <label className="text-sm">
          <span className="mb-1 block font-medium">Source</span>
          <select
            className={input}
            value={source}
            onChange={(e) => {
              const v = e.target.value as ImportSourceKind;
              setSource(v);
              const p = v === "free120" ? "free120" : v === "nbme_cms" ? "shelf" : v === "nbme_sa" ? "nbme" : "usmle_block_2026";
              setPresetId(p);
              const pp = EXAM_PRESETS.find((x) => x.id === p)!;
              setPerSection(pp.perSection);
              setMinutes(pp.minutes);
            }}
          >
            {SOURCE_ORDER.map((k) => (
              <option key={k} value={k}>
                {IMPORT_SOURCE_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium">Form / set name (optional)</span>
          <input className={input} value={form} onChange={(e) => setForm(e.target.value)} placeholder={source === "uworld" ? "e.g. Cardio incorrects" : "e.g. Form 30"} />
        </label>
      </div>

      <div className="flex gap-1 rounded-lg bg-app-bg p-1 text-sm" role="tablist">
        {(
          [
            ["pdf", "PDF"],
            ["images", "Screenshots"],
            ["text", "Paste text"],
          ] as [ImportTab, string][]
        ).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`flex-1 rounded-md px-3 py-1.5 ${tab === k ? "bg-app-surface font-semibold shadow-sm" : "text-app-muted"}`} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>

      {tab === "pdf" && (
        <div className="space-y-3">
          <PdfRangePicker value={pick} onChange={setPick} what="a question PDF (UWorld Q&A, AMBOSS, NBME form…)" autoSelectAllMax={120} />

          {pick.docId && (
            <label className="block rounded-lg border border-app-border bg-app-bg/40 px-3 py-2.5 text-sm">
              <span className="mb-1 block font-medium">
                Later explanation pages in this PDF <span className="font-normal text-app-muted">(optional — if explanations are in a separate back section)</span>
              </span>
              <input
                className={input}
                value={expPagesText}
                onChange={(e) => setExpPagesText(e.target.value)}
                placeholder="e.g. 12-25 (or leave blank if already included in the Pages range above)"
              />
              <span className="mt-1 block text-xs text-app-muted">
                Already selected a single range covering both questions and explanations (e.g. 1-25)? Leave this blank — later-page Answers &amp; Explanations are stitched automatically.
              </span>
            </label>
          )}

          <details className="rounded-xl border border-app-border bg-app-bg/40 p-3 text-sm">
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 font-semibold text-app-text">
              <span>Advanced PDF parsing &amp; Vision options</span>
              <span className="text-xs font-normal text-app-muted">
                {[
                  extractPdfFigs ? "Figures ON" : "Figures OFF",
                  !pick.vision && autoFixPages ? "Auto-fix Vision" : null,
                  !pick.vision && useAiAssemble ? "AI Assemble" : null,
                  localOcr?.on ? "Local OCR" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </summary>
            <div className="mt-3 space-y-2 border-t border-app-border/70 pt-3">
              <label className="flex items-start gap-2 rounded-lg border border-app-border bg-app-surface/70 px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  checked={extractPdfFigs}
                  onChange={(e) => setExtractPdfFigs(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-medium">Extract embedded PDF figures automatically</span>{" "}
                  <span className="rounded bg-app-good-soft px-1.5 py-0.5 text-[11px] font-semibold text-app-good">Xberg / Offline</span>
                  <span className="mt-0.5 block text-xs text-app-muted">
                    Pulls ECGs, pathology, radiology &amp; explanation diagrams, filters out logos/watermarks, and attaches them to matching questions.
                  </span>
                </span>
              </label>

              {localOcr && (
                <label className="flex items-start gap-2 rounded-lg border border-app-border bg-app-surface/70 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={localOcr.on}
                    disabled={/unavailable/.test(localOcr.note)}
                    onChange={(e) => {
                      setLocalOcrEnabled(e.target.checked);
                      setLocalOcr({ ...localOcr, on: e.target.checked });
                    }}
                  />
                  <span>
                    <span className="font-medium">Read page pictures on this device first (OCR)</span>
                    <span className="mt-0.5 block text-xs text-app-muted">
                      Free local OCR for big screenshot/scanned PDFs; only uncertain pages or choice marks go to your vision model.{" "}
                      <span className="italic">{localOcr.note}.</span>
                    </span>
                  </span>
                </label>
              )}
              {!pick.vision && (
                <label className="flex items-start gap-2 rounded-lg border border-app-accent/40 bg-app-accent-soft/40 px-3 py-2 text-sm">
                  <input type="checkbox" className="mt-0.5" checked={autoFixPages} onChange={(e) => updateImportState({ autoFixPages: e.target.checked })} />
                  <span>
                    <span className="font-medium">Fast parse + fix broken pages with Vision</span>{" "}
                    <span className="rounded bg-app-accent-soft px-1.5 py-0.5 text-[11px] font-semibold text-app-accent">Recommended</span>
                    <span className="mt-0.5 block text-xs text-app-muted">
                      Parses digital text instantly and sends only broken or scanned pages to your vision model.
                    </span>
                  </span>
                </label>
              )}
              {!pick.vision && (
                <label className="flex items-start gap-2 rounded-lg border border-app-border bg-app-surface/70 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={useAiAssemble}
                    onChange={(e) => setUseAiAssemble(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium">AI Smart Piece-Together (Xberg + AI)</span>{" "}
                    <span className="rounded bg-app-accent-soft px-1.5 py-0.5 text-[11px] font-semibold text-app-accent">Messy PDFs</span>
                    <span className="mt-0.5 block text-xs text-app-muted">
                      Combines fast extracted text + embedded image inventory with AI stitching for tricky multi-page layouts.
                    </span>
                  </span>
                </label>
              )}
            </div>
          </details>
        </div>
      )}
      {tab === "images" && (
        <div>
          <ImageDropzone images={shots} onChange={setShots} active={tab === "images"} />
          <label className="mt-2 flex items-start gap-2 rounded-lg border border-app-border bg-app-bg/50 px-3 py-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={piecesMode} onChange={(e) => updateImportState({ shotsInPieces: e.target.checked })} />
            <span>
              <span className="font-medium">Screenshots are in pieces / any order</span>
              <span className="mt-0.5 block text-xs text-app-muted">
                For web QBanks like AMBOSS and UWorld: one question spread over several screenshots (stem, lab table, options, each option&apos;s explanation), taken in any order and mixed with other questions. Each screenshot is read separately, then pieced together by the app&apos;s question number, the answer options and the stem. The key comes from the green check; the tip box and per-option explanations are kept.
              </span>
            </span>
          </label>
          <p className="mt-2 text-xs text-app-muted">
            Paste (Ctrl+V) or drop question &amp; explanation screenshots. {piecesMode ? "Order doesn't matter." : "Keep them in order — NBME/Free 120 style pages and separate explanation screenshots are stitched onto matching questions."}
          </p>
        </div>
      )}
      {tab === "text" && (
        <div className="space-y-3">
          <textarea className={`${input} h-56 font-mono text-xs`} value={text} onChange={(e) => setText(e.target.value)} placeholder={"1. A 45-year-old man…\nWhich of the following…?\nA. …\nB. …\n\nAnswer: B"} />
          <details className="text-sm" open={!!expText}>
            <summary className="cursor-pointer font-medium">Separate explanations text (optional)</summary>
            <textarea
              className={`${input} mt-2 h-28 font-mono text-xs`}
              value={expText}
              onChange={(e) => setExpText(e.target.value)}
              placeholder={"1. Correct Answer: B. Explanation text…\n2. Correct Answer: A. Explanation text…"}
            />
          </details>
        </div>
      )}

      <details className="text-sm" open={!!keyText}>
        <summary className="cursor-pointer font-medium">Answer key (optional)</summary>
        <textarea className={`${input} mt-2 h-20 font-mono text-xs`} value={keyText} onChange={(e) => setKeyText(e.target.value)} placeholder={"1:C 2:A 3:E …  or one per line: 1. C"} />
        <p className="mt-1 text-xs text-app-muted">An “Answer Key” / “Answers &amp; Explanations” section at the end of a PDF (or UWorld/AMBOSS ✓ markers) is detected automatically. Keys here override it.</p>
      </details>

      <div className="flex flex-wrap items-center gap-3">
        <button className={btn.primary} onClick={onFind} disabled={!!busy}>
          {busy ?? "Find questions"}
        </button>
        {busy && !saving && (
          <button
            type="button"
            className={btn.secondary}
            onClick={() => {
              getImportRuntime().abortCtrl?.abort();
              setBusy(null);
              reportImportJob("Import stopped", "error");
            }}
          >
            Stop
          </button>
        )}
        {err && <span className="text-sm text-app-bad">{err}</span>}
        {importNote && <span className="w-full rounded-lg bg-app-amber-soft px-3 py-2 text-sm text-app-amber">{importNote}</span>}
        <ImportLogPanel running={!!busy} />
      </div>
    </section>
  );
}
