"use client";

/**
 * Import questions, in three steps:
 *   1. ImportSourceForm — choose the source and run "Find questions" (lib/import/pipeline/runImport).
 *   2. Review — ReviewToolbar + one DraftReviewCard per question; AI fixes and image search in useDraftAiTools.
 *   3. SaveImportPanel — save as exam blocks (lib/import/pipeline/saveImport).
 * The import session (inputs, drafts, progress) lives in jobStore and survives leaving the page. This file only
 * keeps review UI state — filters, which panels are open, the crop and media-picker dialogs — and wires it up.
 */
import { useEffect, useMemo, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { DraftReviewCard } from "@/components/import/DraftReviewCard";
import { FigureCropModal, type CropTarget } from "@/components/import/FigureCropModal";
import { ImportSourceForm } from "@/components/import/ImportSourceForm";
import { clearOriginalCache } from "@/components/import/OriginalPages";
import { ReviewToolbar } from "@/components/import/ReviewToolbar";
import { SaveImportPanel } from "@/components/import/SaveImportPanel";
import { draftOriginals } from "@/components/import/draftOriginals";
import { useDraftAiTools } from "@/components/import/useDraftAiTools";
import { MediaPickerModal } from "@/components/media/MediaPickerModal";
import { Modal } from "@/components/ui/Modal";
import { btn } from "@/components/ui/buttons";
import { useExam } from "@/lib/exam";
import { validateDraft, type DraftFigure, type DraftQuestion } from "@/lib/import/build";
import { figureMediaItem, mergeIntoPrevious } from "@/lib/import/draftEdits";
import { cropDataUrl, type BBox } from "@/lib/import/figures";
import { findQuestions } from "@/lib/import/pipeline/runImport";
import { saveImport } from "@/lib/import/pipeline/saveImport";
import { patchDraft, setDrafts, setPick, setSources, setTab } from "@/lib/import/session";
import { getImportState, resetImportSession, useImportSession } from "@/lib/jobs/jobStore";
import { saveMedia } from "@/lib/media/reservoir";
import { getPdfDoc, takeSelection } from "@/lib/pdf/pdfLibrary";
import { openPdf, renderPagePng } from "@/lib/pdf/pdfProcessor";
import { EXAM_LABELS } from "@/lib/types";
import { uid } from "@/lib/util/id";

export default function ImportPage() {
  const exam = useExam();
  const { importNote, tab, text, pick, shots, sources, drafts, busy, err, saved, pdfSourceRef, pdfPageOffset, source, form, stitchedExpCount, extractedFigCount } =
    useImportSession();

  // A "send these pages to Import" selection from the PDF library.
  useEffect(() => {
    const sel = takeSelection();
    if (sel) {
      setTab("pdf");
      setPick((prev) => ({ ...prev, docId: sel.docId, pages: sel.pages }));
    }
  }, []);

  // Review UI state (not part of the saved session)
  const [cropFor, setCropFor] = useState<CropTarget | null>(null);
  const [cropBox, setCropBox] = useState<BBox | undefined>();
  const [figPage, setFigPage] = useState(1);
  const [pickerDraft, setPickerDraft] = useState<string | null>(null);
  const [confirmCopy, setConfirmCopy] = useState(false);
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [sideBySide, setSideBySide] = useState(false);
  const [origOpen, setOrigOpen] = useState<Record<string, boolean>>({});
  const [previewOpen, setPreviewOpen] = useState<Record<string, boolean>>({});

  const included = drafts.filter((d) => d.include);
  const withIssues = included.filter((d) => validateDraft(d).length > 0).length;
  const missingKey = included.filter((d) => !d.correct).length;
  const totalDraftFigures = included.reduce((sum, d) => sum + d.figures.length, 0);
  const shown = useMemo(() => (onlyIssues ? drafts.filter((d) => validateDraft(d).length) : drafts), [drafts, onlyIssues]);

  const originalsFor = (d: DraftQuestion) => draftOriginals(d, { tab, docId: pick.docId, sources });
  const { fixState, imgFindState, undoFix, fixingAll, findingAllImgs, fixWithAi, fixBatchWithAi, findImageForDraft, findImagesForAll, undoAiFix, resetFixes } = useDraftAiTools({
    exam,
    originalsFor,
    openPreview: (key) => setPreviewOpen((p) => ({ ...p, [key]: true })),
  });

  /** Save an individual extracted/cropped figure straight into the Media Reservoir during review. */
  const saveFigureToReservoir = async (draft: DraftQuestion, fig: DraftFigure) => {
    if (!fig.dataUrl || fig.mediaId) return;
    const item = figureMediaItem(draft, { ...fig, dataUrl: fig.dataUrl }, { exam, source, form, pdfSourceRef, pdfPageOffset });
    await saveMedia(item);
    patchDraft(draft.key, (d) => ({
      ...d,
      figures: d.figures.map((x) => (x.id === fig.id ? { ...x, mediaId: item.id, sourceRef: item.sourceRef } : x)),
    }));
  };

  /** Renders a PDF page as a crop source (reuses it if already rendered). */
  const addPageAsSource = async (n: number): Promise<number | null> => {
    if (!pick.docId || !n) return null;
    const label = `Page ${n}`;
    const existing = getImportState().sources.findIndex((x) => x.label === label);
    if (existing >= 0) return existing;
    const doc = await getPdfDoc(pick.docId);
    if (!doc || n > doc.pageCount) return null;
    const pdf = await openPdf(doc.id, doc.blob);
    const dataUrl = `data:image/png;base64,${await renderPagePng(pdf, n, 1500)}`;
    const next = [...getImportState().sources, { dataUrl, label }];
    setSources(next);
    return next.length - 1;
  };

  const startAddFigure = (draftKey: string) => {
    if (pick.docId) {
      setFigPage(pick.pages[0] ?? 1);
    }
    setCropBox(undefined);
    setCropFor(null);
    setPickerDraft(draftKey);
  };

  const saveCrop = async () => {
    if (!cropFor || !cropBox) return;
    const src = sources[cropFor.source];
    if (!src?.dataUrl) return;
    const crop = await cropDataUrl(src.dataUrl, cropBox);
    patchDraft(cropFor.draft, (d) => {
      if (cropFor.figure) return { ...d, figures: d.figures.map((f) => (f.id === cropFor.figure ? { ...f, bbox: cropBox, sourceIndex: cropFor.source, ...crop } : f)) };
      const f: DraftFigure = { id: uid("f_"), sourceIndex: cropFor.source, bbox: cropBox, ...crop };
      return { ...d, figures: [...d.figures, f] };
    });
    setCropFor(null);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <h1 className="text-2xl font-bold">Import questions</h1>
          <p className="text-sm text-app-muted">
            Bring in NBME self-assessments, Free 120, shelf forms, UWorld, AMBOSS or any similar-style questions from PDFs, screenshots or pasted text, then take them in the
            exam simulator ({EXAM_LABELS[exam]}). Later-page explanations &amp; embedded figures are automatically extracted and stitched onto each question.
          </p>
          <p className="mt-1 text-xs text-app-muted">
            Only import material you have access to. Imported questions stay on this device (and in backups you export) — nothing is uploaded except the pages you send to your
            own AI provider for reading.
          </p>
        </div>
        {(drafts.length > 0 || !!saved || !!text.trim() || shots.length > 0 || pick.pages.length > 0 || !!err || !!importNote) && !busy && (
          <button
            type="button"
            className={btn.ghost}
            title="Clear current import sources, drafts, and messages to start fresh"
            onClick={() => {
              resetImportSession();
              clearOriginalCache();
              setOrigOpen({});
              resetFixes();
              setSideBySide(false);
              setOnlyIssues(false);
            }}
          >
            Start fresh
          </button>
        )}
      </header>

      {/* Step 1: source & input */}
      <ImportSourceForm onFind={() => void findQuestions({ onMissingKey: openSettings })} />

      {/* Step 2: review */}
      {drafts.length > 0 && (
        <section className="space-y-3">
          <ReviewToolbar
            total={drafts.length}
            includedCount={included.length}
            withIssues={withIssues}
            missingKey={missingKey}
            stitchedExpCount={stitchedExpCount}
            extractedFigCount={extractedFigCount}
            anyWithoutFigures={included.some((d) => d.figures.length === 0)}
            onlyIssues={onlyIssues}
            sideBySide={sideBySide}
            fixingAll={fixingAll}
            findingAllImgs={findingAllImgs}
            onOnlyIssues={setOnlyIssues}
            onSideBySide={setSideBySide}
            onFixBatch={(mode) => void fixBatchWithAi(mode)}
            onFindImagesForAll={() => void findImagesForAll()}
          />

          {shown.map((d) => {
            const showOrig = origOpen[d.key] ?? sideBySide;
            const showPreview = !!previewOpen[d.key];
            return (
              <DraftReviewCard
                key={d.key}
                d={d}
                pos={drafts.indexOf(d)}
                sources={sources}
                showOrig={showOrig}
                showPreview={showPreview}
                fx={fixState[d.key]}
                imgFx={imgFindState[d.key]}
                canUndoFix={!!undoFix[d.key]}
                originals={() => originalsFor(d)}
                onToggleOriginal={() => setOrigOpen((o) => ({ ...o, [d.key]: !showOrig }))}
                onTogglePreview={() => setPreviewOpen((p) => ({ ...p, [d.key]: !showPreview }))}
                onFix={(focus) => void fixWithAi(d, focus)}
                onUndoFix={() => undoAiFix(d.key)}
                onFindImage={() => void findImageForDraft(d)}
                onMergeUp={() => setDrafts((ds) => mergeIntoPrevious(ds, d.key))}
                onDelete={() => setDrafts((ds) => ds.filter((x) => x.key !== d.key))}
                onAdjustCrop={(f) => {
                  setCropBox(f.bbox);
                  setCropFor({ draft: d.key, figure: f.id, source: f.sourceIndex });
                }}
                onSaveToReservoir={(f) => void saveFigureToReservoir(d, f)}
                onAddFigure={() => startAddFigure(d.key)}
              />
            );
          })}

          {/* Step 3: save */}
          <SaveImportPanel
            includedCount={included.length}
            totalDraftFigures={totalDraftFigures}
            onSave={() => (getImportState().saved ? setConfirmCopy(true) : void saveImport(exam))}
          />
        </section>
      )}

      <Modal open={confirmCopy} onClose={() => setConfirmCopy(false)} title="Save another copy?" width="max-w-sm">
        <p className="text-sm">This import is already saved. Saving again creates duplicate questions and blocks in your library.</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" className={btn.secondary} onClick={() => setConfirmCopy(false)}>Cancel</button>
          <button type="button" className={btn.primary} onClick={() => {
            setConfirmCopy(false);
            void saveImport(exam, true);
          }}>Save copy</button>
        </div>
      </Modal>

      <FigureCropModal
        cropFor={cropFor}
        setCropFor={setCropFor}
        cropBox={cropBox}
        setCropBox={setCropBox}
        sources={sources}
        pdfDocId={pick.docId}
        figPage={figPage}
        setFigPage={setFigPage}
        addPageAsSource={addPageAsSource}
        onSave={() => void saveCrop()}
      />

      <MediaPickerModal
        open={!!pickerDraft}
        onClose={() => setPickerDraft(null)}
        title="Add exhibit or medical figure"
        cropTab={
          sources.length > 0 || pick.docId ? (
            <div className="space-y-3 rounded-xl border border-app-border bg-app-bg/40 p-5 text-center">
              <p className="text-sm text-app-text">
                {sources.length > 0
                  ? `You have ${sources.length} uploaded screenshot(s) ready to crop.`
                  : "Crop directly from a page of your selected PDF."}
              </p>
              <button
                type="button"
                className={btn.primary}
                onClick={() => {
                  const target = pickerDraft;
                  setPickerDraft(null);
                  if (target) {
                    setCropBox(undefined);
                    setCropFor({ draft: target, source: sources.length ? 0 : -1 });
                  }
                }}
              >
                Open {sources.length > 0 ? "Screenshot" : "PDF Page"} Cropper
              </button>
            </div>
          ) : undefined
        }
        onPick={(picked) => {
          if (!pickerDraft) return;
          patchDraft(pickerDraft, (d) => ({
            ...d,
            figures: [
              ...d.figures,
              {
                id: uid("f_"),
                sourceIndex: -1,
                mediaId: picked.mediaItem?.id,
                graphSpec: picked.graphSpec,
                dataUrl: picked.dataUrl,
                width: picked.width,
                height: picked.height,
                caption: picked.caption,
                attribution: picked.attribution,
                sourceRef: picked.sourceRef,
              },
            ],
          }));
          setPickerDraft(null);
        }}
      />
    </div>
  );
}
