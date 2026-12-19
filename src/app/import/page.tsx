"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { CropEditor } from "@/components/import/CropEditor";
import { ImageDropzone, type PastedImage } from "@/components/ingestion/ImageDropzone";
import { PdfRangePicker, type PdfPick } from "@/components/ingestion/PdfRangePicker";
import { MediaPickerModal } from "@/components/media/MediaPickerModal";
import { MedicalGraph } from "@/components/simulator/MedicalGraph";
import { Modal } from "@/components/ui/Modal";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { activeAiConfig, hasKey, imageAiConfig } from "@/lib/ai/client";
import { type ImagePart } from "@/lib/ai/providers";
import { coerceSystem } from "@/lib/ai/schemas";
import { putMany, putOne, saveQuestionBlocks } from "@/lib/db/qbankDb";
import { useExam } from "@/lib/exam";
import { EXAM_PRESETS, makeSections } from "@/lib/examSections";
import {
  explainImported,
  repairSpacingWithAi,
  applySpacingToQuestions,
  gluedTokensIn,
  tagQuestions,
  transcribeScreenshotFragments,
  visionAvailable,
  type AssembledQuestion,
} from "@/lib/import/aiImport";
import { startImportLog, type RunLogger } from "@/lib/import/importLog";
import { assembleWithLinePointers } from "@/lib/import/linePointers";
import { mergeSameQuestions } from "@/lib/import/sameQuestion";
import { sortScreenshots } from "@/lib/import/screenshotOrder";
import { cleanPages, parseWithPointerRepair, runTwoPassVision } from "@/lib/import/twoPassVision";
import { ImportLogPanel } from "@/components/import/ImportLogPanel";
import { assessPageText } from "@/lib/pdf/pageQuality";
import { mergeFragments, type ScreenshotFragment } from "@/lib/import/fragments";
import { auditQuestion, pageSimilarity, staleTextPages } from "@/lib/import/validate";

import { cleanExtractedText, isGluedToken } from "@/lib/import/cleanText";

/** Question numbers missing from 1…highest found (only when most questions carry numbers). */
function missingItemNumbers(nums: (number | undefined)[]): number[] {
  const have = nums.filter((n): n is number => n != null && n > 0 && n < 1000);
  if (have.length < 3 || have.length < nums.length * 0.6) return [];
  const set = new Set(have);
  const max = Math.max(...have);
  const out: number[] = [];
  for (let i = 1; i <= max; i++) if (!set.has(i)) out.push(i);
  return out.length <= max / 2 ? out : [];
}

/** "3, 4, 5, 9" → "3–5, 9" */
function compactPages(pages: number[]): string {
  const ps = [...new Set(pages)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < ps.length; i++) {
    let j = i;
    while (j + 1 < ps.length && ps[j + 1] === ps[j] + 1) j++;
    out.push(j > i ? `${ps[i]}–${ps[j]}` : String(ps[i]));
    i = j;
  }
  return out.join(", ");
}
import { buildImported, importedBlock, toDraft, validateDraft, type DraftFigure, type DraftQuestion } from "@/lib/import/build";
import { saveImportedDrafts } from "@/lib/jobs/importRunner";
import { placeFigure, type PlacementContext } from "@/lib/import/figurePlacement";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { cropDataUrl, dedupeSimilarFigures, grayThumb, thumbsNearlyIdentical, type BBox } from "@/lib/import/figures";
import { localOcrEnabled, localOcrStatus, setLocalOcrEnabled } from "@/lib/import/localOcr";
import { memoryBudget } from "@/lib/util/device";
import { fixQuestionWithAi, type FixFocus } from "@/lib/import/fixQuestion";
import OriginalPages, { clearOriginalCache, loadOriginal, type OriginalPageRef } from "@/components/import/OriginalPages";
import { Markdown } from "@/components/ui/Markdown";
import { applyAnswerKey, applyExplanations, parseAnswerKey, parseDocument, parseExplanationsText, type ParsedQuestion } from "@/lib/import/parseText";
import {
  getImportRuntime,
  getImportState,
  resetImportSession,
  updateImportState,
  upsertBackgroundJob,
  useImportSession,
  type ImportSourceImage,
} from "@/lib/jobs/jobStore";
import { findVerifiedOnlineImageForQuestion } from "@/lib/media/onlineSearch";
import { defaultBlindedCaption, listMedia, newMediaId, normalizeTags, saveMedia } from "@/lib/media/reservoir";
import { getPageTexts, getPdfDoc, setPdfCategory, takeSelection } from "@/lib/pdf/pdfLibrary";
import {
  extractPdfPageImages,
  filterExtractedPdfImages,
  getPageText,
  openPdf,
  parsePageRange,
  renderPagePng,
  type ExtractedPdfImage,
  findTextBottomOnPage,
} from "@/lib/pdf/pdfProcessor";
import { extractPdfWithXberg, loadXbergConfig, xbergImagesAffordable } from "@/lib/pdf/xbergClient";
import { EXAM_LABELS, IMPORT_SOURCE_LABELS, type ImportSourceKind, type MediaItem, type Question, type SourceRef } from "@/lib/types";
import { LETTERS, uid } from "@/lib/util/id";
import { hasRichMarkdown } from "@/lib/util/markdown";
import { formatSourceRefLabel } from "@/lib/util/sourceRef";
import { withoutKey } from "@/lib/util/withoutKey";

type Tab = "text" | "pdf" | "images";
type SourceImage = ImportSourceImage;

function toPart(dataUrl: string): ImagePart {
  const m = dataUrl.match(/^data:(image\/[a-z+]+);base64,(.*)$/);
  return { mimeType: m?.[1] ?? "image/png", base64: m?.[2] ?? "" };
}

const SOURCE_ORDER: ImportSourceKind[] = ["nbme_sa", "free120", "nbme_cms", "uworld", "amboss", "other"];

export default function ImportPage() {
  const exam = useExam();
  const st = useImportSession();
  const {
    importNote,
    autoFixPages,
    source,
    form,
    tab,
    text,
    pick,
    expPagesText,
    expText,
    useAiAssemble,
    shots,
    keyText,
    sources,
    drafts,
    busy,
    err,
    saveError,
    pdfSourceRef,
    pdfPageOffset,
    extractPdfFigs,
    saveFigsToReservoir,
    shotsInPieces,
    extractedFigCount,
    stitchedExpCount,
    presetId,
    perSection,
    minutes,
    combine,
    title,
    doTag,
    doExplain,
    saved,
  } = st;

  // Persistent session setters (survive tab switches and route unmounts)
  const setSource = (v: ImportSourceKind) => updateImportState({ source: v });
  const setForm = (v: string) => updateImportState({ form: v });
  const setTab = (v: Tab) => updateImportState({ tab: v });
  const setText = (v: string) => updateImportState({ text: v });
  const setPick = (v: PdfPick | ((p: PdfPick) => PdfPick)) =>
    updateImportState((p) => ({ ...p, pick: typeof v === "function" ? v(p.pick) : v }));
  const setExpPagesText = (v: string) => updateImportState({ expPagesText: v });
  const setExpText = (v: string) => updateImportState({ expText: v });
  const setUseAiAssemble = (v: boolean) => updateImportState({ useAiAssemble: v });
  const setShots = (v: PastedImage[]) => updateImportState({ shots: v });
  const setKeyText = (v: string) => updateImportState({ keyText: v });
  const setSources = (v: SourceImage[]) => updateImportState({ sources: v });
  const setDrafts = (v: DraftQuestion[] | ((p: DraftQuestion[]) => DraftQuestion[])) =>
    updateImportState((p) => ({ ...p, drafts: typeof v === "function" ? v(p.drafts) : v }));
  const setBusy = (v: string | null) => updateImportState({ busy: v });
  const setErr = (v: string | null) => updateImportState({ err: v });
  const setImportNote = (v: string | null) => updateImportState({ importNote: v });
  const setPdfSourceRef = (v: SourceRef | undefined) => updateImportState({ pdfSourceRef: v });
  const setPdfPageOffset = (v: number) => updateImportState({ pdfPageOffset: v });
  const setExtractPdfFigs = (v: boolean) => updateImportState({ extractPdfFigs: v });
  const setSaveFigsToReservoir = (v: boolean) => updateImportState({ saveFigsToReservoir: v });
  const piecesMode = shotsInPieces ?? (source === "amboss" || source === "uworld");
  const setExtractedFigCount = (v: number) => updateImportState({ extractedFigCount: v });
  const setStitchedExpCount = (v: number) => updateImportState({ stitchedExpCount: v });
  const setPresetId = (v: string) => updateImportState({ presetId: v });
  const setPerSection = (v: number) => updateImportState({ perSection: v });
  const setMinutes = (v: number) => updateImportState({ minutes: v });
  const setCombine = (v: boolean) => updateImportState({ combine: v });
  const setTitle = (v: string) => updateImportState({ title: v });
  const setDoTag = (v: boolean) => updateImportState({ doTag: v });
  const setDoExplain = (v: boolean) => updateImportState({ doExplain: v });
  const setSaved = (v: { blocks: { id: string; title: string }[]; reservoirCount: number } | null) => updateImportState({ saved: v });

  useEffect(() => {
    const sel = takeSelection();
    if (sel) {
      setTab("pdf");
      setPick((prev) => ({ ...prev, docId: sel.docId, pages: sel.pages }));
    }
  }, []);

  // Ephemeral modal / crop UI state
  const [cropFor, setCropFor] = useState<{ draft: string; figure?: string; source: number } | null>(null);
  const [confirmCopy, setConfirmCopy] = useState(false);
  const [pickerDraft, setPickerDraft] = useState<string | null>(null);
  const [cropBox, setCropBox] = useState<BBox | undefined>();
  const [onlyIssues, setOnlyIssues] = useState(false);
  // Review side by side with the original page(s), and "Fix with AI"
  const [sideBySide, setSideBySide] = useState(false);
  const [origOpen, setOrigOpen] = useState<Record<string, boolean>>({});
  const [previewOpen, setPreviewOpen] = useState<Record<string, boolean>>({});
  const [fixState, setFixState] = useState<Record<string, { busy?: boolean; note?: string; err?: string }>>({});
  const [imgFindState, setImgFindState] = useState<Record<string, { busy?: boolean; note?: string; err?: string }>>({});
  const [findingAllImgs, setFindingAllImgs] = useState<{ done: number; total: number } | null>(null);
  const [undoFix, setUndoFix] = useState<Record<string, DraftQuestion>>({});
  const [fixingAll, setFixingAll] = useState<{ done: number; total: number } | null>(null);
  const [figPage, setFigPage] = useState(1);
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
  const sourcesRef = useRef<SourceImage[]>(sources);
  /** The PDF being imported, used to locate figures relative to the answer options */
  const placementPdfRef = useRef<PDFDocumentProxy | null>(null);
  const logRef = useRef<RunLogger | null>(null);
  sourcesRef.current = sources;

  const preset = EXAM_PRESETS.find((p) => p.id === presetId) ?? EXAM_PRESETS[0];

  const included = drafts.filter((d) => d.include);
  const withIssues = included.filter((d) => validateDraft(d).length > 0).length;
  const missingKey = included.filter((d) => !d.correct).length;
  const totalDraftFigures = included.reduce((sum, d) => sum + d.figures.length, 0);

  const sourceLabel = IMPORT_SOURCE_LABELS[source];

  const reportImportJob = (detail: string, status: "running" | "done" | "error" = "running") => {
    upsertBackgroundJob({
      id: "import",
      kind: "import",
      title: status === "done" ? "Import ready for review" : status === "error" ? "Import error" : "Importing questions",
      detail,
      status,
      href: "/import/",
    });
  };

  // ---------- Parsing ----------
  const finishParse = async (
    parsed: (ParsedQuestion & { partial?: boolean; matchedImageIndices?: number[]; imageCaptions?: Record<string, string> })[],
    imgs: SourceImage[],
    extractedPdfImages?: { docName: string; images: ExtractedPdfImage[] },
  ) => {
    const placementPdf = placementPdfRef.current;
    const curKeyText = getImportState().keyText;
    // Pieces of one question can arrive from different paths (text, line pointers, page images, scrolled
    // screenshots): merge them by Question Id / matching stem + options, ask the AI about borderline pairs, flag the rest.
    parsed = await mergeSameQuestions(parsed, { log: logRef.current, useAi: true, signal: getImportRuntime().abortCtrl?.signal ?? undefined });
    const keyed = curKeyText.trim() ? applyAnswerKey(parsed, parseAnswerKey(curKeyText)) : parsed;
    const ds = keyed.map((p) => toDraft(p as ParsedQuestion & { partial?: boolean }));
    // Auto-crop AI-detected figures (from rendered page screenshots)
    for (const d of ds) {
      for (const f of d.figures) {
        const src = imgs[f.sourceIndex];
        if (!src || !f.bbox) continue;
        try {
          Object.assign(f, await cropDataUrl(src.dataUrl, f.bbox));
        } catch {
          /* leave uncropped; flagged in review */
        }
      }
      // The same picture captured several times (viewer screenshot, saved file, thumbnail) → keep the largest copy.
      if (d.figures.filter((f) => f.dataUrl).length > 1) {
        const keep = new Set(await dedupeSimilarFigures(d.figures));
        const dropped = d.figures.length - keep.size;
        if (dropped) {
          d.figures = d.figures.filter((_, i) => keep.has(i));
          logRef.current?.info(`Q${d.number ?? "?"}: ${dropped} duplicate copy/copies of the same figure dropped (kept the largest)`);
        }
      }
    }
    // Map extracted PDF images (from Xberg native Rust or pdf.js) onto matching questions (both stem AND explanation pages!)
    let attachedCount = 0;
    // Where does each question's option list end on its page? Figures below it belong to the explanation.
    const optionsBottom = new Map<string, number | null>();
    const ctxFor = async (d: DraftQuestion): Promise<PlacementContext> => {
      if (!optionsBottom.has(d.key)) {
        let y: number | null = null;
        if (placementPdf && d.optionsPage != null && d.lastOptionText) {
          try {
            y = await findTextBottomOnPage(placementPdf, d.optionsPage, d.lastOptionText);
          } catch {
            y = null;
          }
        }
        optionsBottom.set(d.key, y);
      }
      return { ...d, optionsBottomY: optionsBottom.get(d.key) };
    };
    // Xberg reports images per page without positions; borrow positions from pdf.js for the pages that need them.
    const pdfjsPageImages = new Map<number, ExtractedPdfImage[]>();
    const yTopOf = async (img: ExtractedPdfImage): Promise<number | undefined> => {
      if (img.yTop != null || !placementPdf) return img.yTop;
      if (!pdfjsPageImages.has(img.page)) {
        try {
          pdfjsPageImages.set(img.page, await extractPdfPageImages(placementPdf, img.page));
        } catch {
          pdfjsPageImages.set(img.page, []);
        }
      }
      const twin = pdfjsPageImages.get(img.page)!.find((o) => Math.abs(o.width - img.width) <= 2 && Math.abs(o.height - img.height) <= 2);
      return twin?.yTop;
    };
    const placeOn = async (d: DraftQuestion, img: ExtractedPdfImage, forced?: "explanation"): Promise<Pick<DraftFigure, "placement" | "placementSure">> => {
      if (forced) return { placement: forced, placementSure: true };
      const ctx = await ctxFor(d);
      const needsY = ctx.optionsPage != null && img.page === ctx.optionsPage;
      const r = placeFigure(img.page, needsY ? await yTopOf(img) : img.yTop, ctx);
      return { placement: r.placement, placementSure: r.sure };
    };
    if (extractedPdfImages && extractedPdfImages.images.length > 0 && ds.length > 0) {
      const usedImgIdx = new Set<number>();
      const pendingPlacement: { draft: DraftQuestion; img: ExtractedPdfImage; forced?: "explanation"; figIndex: number }[] = [];
      // 1. Honor explicit AI-matched image indices first (when Xberg + AI Smart Piece-Together ran)
      keyed.forEach((rawQ, qi) => {
        const matched = (rawQ as AssembledQuestion).matchedImageIndices ?? [];
        const expIdx = new Set((rawQ as AssembledQuestion).explanationImageIndices ?? []);
        const captions = (rawQ as AssembledQuestion).imageCaptions ?? {};
        const target = ds[qi];
        if (!target || !matched.length) return;
        for (const idx of matched) {
          const img = extractedPdfImages.images[idx];
          if (!img || usedImgIdx.has(idx)) continue;
          usedImgIdx.add(idx);
          pendingPlacement.push({ draft: target, img, forced: expIdx.has(idx) ? "explanation" : undefined, figIndex: target.figures.length });
          target.figures.push({
            id: uid("f_"),
            sourceIndex: -1,
            dataUrl: img.dataUrl,
            width: img.width,
            height: img.height,
            pdfPage: img.page,
            caption: captions[String(idx)] || defaultBlindedCaption("other"),
            sourceRef: `${extractedPdfImages.docName} · PDF p. ${img.page}`,
          });
          attachedCount++;
        }
      });
      // 2. Match remaining extracted PDF images by question page range OR later explanation page range
      extractedPdfImages.images.forEach((img, idx) => {
        if (usedImgIdx.has(idx)) return;
        let target = ds.find(
          (d) =>
            (d.sourcePage != null && img.page >= d.sourcePage && img.page <= (d.endPage ?? d.sourcePage)) ||
            (d.explanationPage != null && img.page >= d.explanationPage && img.page <= (d.explanationEndPage ?? d.explanationPage)),
        );
        if (!target) {
          const before = ds.filter(
            (d) =>
              (d.sourcePage != null && d.sourcePage <= img.page) ||
              (d.explanationPage != null && d.explanationPage <= img.page),
          );
          target = before[before.length - 1] ?? (ds.length === 1 ? ds[0] : undefined);
        }
        if (target) {
          pendingPlacement.push({ draft: target, img, figIndex: target.figures.length });
          target.figures.push({
            id: uid("f_"),
            sourceIndex: -1,
            dataUrl: img.dataUrl,
            width: img.width,
            height: img.height,
            pdfPage: img.page,
            caption: defaultBlindedCaption("other"),
            sourceRef: `${extractedPdfImages.docName} · PDF p. ${img.page}`,
          });
          attachedCount++;
        }
      });
      // Decide question vs explanation for every attached image (page + vertical position on the page).
      for (const pp of pendingPlacement) {
        const fig = pp.draft.figures[pp.figIndex];
        if (!fig) continue;
        Object.assign(fig, await placeOn(pp.draft, pp.img, pp.forced));
        if (fig.placement === "explanation") {
          if (!fig.caption || fig.caption === defaultBlindedCaption("other")) fig.caption = "Explanation figure";
          if (fig.sourceRef && !fig.sourceRef.endsWith("(explanation)")) fig.sourceRef += " (explanation)";
        }
      }
    }
    const expCount = ds.filter((d) => !!(d.explanation && d.explanation.trim().length > 20)).length;
    const log = logRef.current;
    if (log) {
      const allFigs = ds.flatMap((d) => d.figures.map((f) => ({ d, f })));
      if (allFigs.length) {
        log.info(
          `Figures: ${allFigs.length} attached (${allFigs.filter((x) => x.f.placement === "explanation").length} in explanations, ${allFigs.filter((x) => x.f.placementSure === false).length} placement guessed)`,
          allFigs
            .map(({ d, f }) => `Q${d.number ?? "?"}: ${f.bbox ? "cropped from page image" : f.dataUrl ? `PDF image p.${f.pdfPage ?? "?"}` : "?"} → ${f.placement ?? "stem"}${f.placementSure === false ? " (guessed)" : ""}${f.caption ? ` — ${f.caption}` : ""}`)
            .join("\n"),
        );
      }
      log.info(
        `Result: ${ds.length} question(s) · ${ds.filter((d) => d.correct).length} with a key · ${expCount} with an explanation`,
        ds
          .map((d, i) => {
            const a = auditQuestion(d as unknown as ParsedQuestion);
            return `Q${d.number ?? i + 1}${d.externalId ? ` (id ${d.externalId})` : ""} p.${d.sourcePage ?? "?"}${d.endPage && d.endPage !== d.sourcePage ? `–${d.endPage}` : ""} · ${d.choices.length} options · key ${d.correct ?? "—"}${d.keySource ? " (inferred)" : ""} · expl ${d.explanation ? `${d.explanation.length} chars` : "—"} · ${d.figures.length} fig${a.ok ? "" : ` · ⚠ ${a.problems.join(" ")}`}`;
          })
          .join("\n"),
      );
    }
    setExtractedFigCount(attachedCount);
    setStitchedExpCount(expCount);
    setSources(imgs);
    setDrafts(ds);
    // Gaps in the item numbering ("Item 7 of 40" never found) → say exactly which ones are missing.
    const gaps = missingItemNumbers(ds.map((d) => d.number));
    if (gaps.length) {
      logRef.current?.warn(`Item number(s) ${compactPages(gaps)} not found`);
      const prev = getImportState().importNote;
      setImportNote(
        `${prev ? prev + " " : ""}Item number(s) ${compactPages(gaps)} weren't found — their pages may be images only or cut off. Select just those pages and run them with Vision mode, or add them by hand.`,
      );
    }
    setSaved(null);
    updateImportState({ saveError: null });
    if (!ds.length) {
      const noMsg = "No questions were found. For PDFs without selectable text (scans/screenshots) use “Vision mode” or “AI Smart Piece-Together”.";
      setErr(noMsg);
      reportImportJob(noMsg, "error");
    } else {
      reportImportJob(
        `${ds.length} Q(s)${expCount ? ` · ${expCount} with explanations` : ""}${attachedCount ? ` · ${attachedCount} figure(s)` : ""}`,
        "done",
      );
    }
  };

  const parse = async () => {
    const rt = getImportRuntime();
    rt.abortCtrl?.abort();
    const ctrl = new AbortController();
    rt.abortCtrl = ctrl;

    const snap = getImportState();
    const what = snap.tab === "pdf" ? `PDF pages ${snap.pick.pages.length ? compactPages(snap.pick.pages) : "?"}` : snap.tab === "text" ? "pasted text" : `${snap.shots.length} screenshot(s)`;
    const log = startImportLog(`${IMPORT_SOURCE_LABELS[snap.source]}${snap.form.trim() ? ` ${snap.form.trim()}` : ""} — ${what}`);
    logRef.current = log;
    {
      const main = activeAiConfig();
      const reader = imageAiConfig();
      log.info(
        `Settings: main model ${hasKey() ? `${main.provider}/${main.model}` : "none (no API key)"} · images read by ${reader ? `${reader.provider}/${reader.model}` : "nothing"}`,
        {
          vision: snap.pick.vision,
          aiSmartPieceTogether: snap.useAiAssemble,
          autoFixPages: snap.autoFixPages,
          extractFigures: snap.extractPdfFigs,
          screenshotsInPieces: snap.shotsInPieces ?? (snap.source === "amboss" || snap.source === "uworld"),
          answerKeyTyped: !!snap.keyText.trim(),
        },
      );
    }
    setErr(null);
    setImportNote(null);
    setExtractedFigCount(0);
    setStitchedExpCount(0);
    let lastStatus = "";
    const setStatus = (m: string) => {
      setBusy(m);
      reportImportJob(m, "running");
      // progress counters change constantly — log only when the kind of work changes
      const kind = m.replace(/\d+/g, "#");
      if (kind !== lastStatus) log.step(m);
      lastStatus = kind;
    };
    /** Words still glued after the free local pass → one small, letter-checked AI call (if a key is set). */
    const respace = async <T extends ParsedQuestion>(qs: T[]): Promise<T[]> => {
      const tokens = gluedTokensIn(qs);
      if (tokens.length) log.info(`${tokens.length} word(s) still glued together${hasKey() ? " → one letter-checked AI spacing call" : " (no key — left as is)"}`, tokens.slice(0, 40).join(", "));
      if (!tokens.length || !hasKey() || ctrl.signal.aborted) return qs;
      const fixes = await repairSpacingWithAi(tokens, setStatus, ctrl.signal);
      return applySpacingToQuestions(qs, fixes);
    };
    setStatus("Reading…");
    try {
      if (snap.tab === "text") {
        setPdfSourceRef(undefined);
        placementPdfRef.current = null;
        setPdfPageOffset(0);
        const { questions, keyCount, explanationCount } = parseDocument(snap.text, snap.keyText, snap.expText);
        log.info(`Local parser: ${questions.length} question(s), ${keyCount} key(s), ${explanationCount} explanation(s) from ${snap.text.length} characters`);
        const bad = questions.map((q, i) => ({ q, i, a: auditQuestion(q) })).filter((x) => !x.a.ok);
        if (bad.length) log.warn(`${bad.length} question(s) look odd — fix them in review`, bad.map((x) => `Q${x.q.number ?? x.i + 1}: ${x.a.problems.join(" ")}`).join("\n"));
        await finishParse(questions, []);
      } else if (snap.tab === "pdf") {
        if (!snap.pick.docId || !snap.pick.pages.length) throw new Error("Choose a PDF and pages first.");
        const doc = await getPdfDoc(snap.pick.docId);
        if (!doc) throw new Error("PDF not found.");
        const expPages = snap.expPagesText.trim() ? parsePageRange(snap.expPagesText, doc.pageCount) : [];
        const allWantedPages = Array.from(new Set([...snap.pick.pages, ...expPages])).sort((a, b) => a - b);
        const wantedSet = new Set(allWantedPages);

        const firstPg = snap.pick.pages[0] ?? 1;
        const pageOffset = doc.pageOffset ?? 0;
        const printedPg = pageOffset ? firstPg + pageOffset : undefined;
        const ref: SourceRef = {
          docId: doc.id,
          docName: doc.name,
          pdfPage: firstPg,
          ...(printedPg != null ? { printedPage: printedPg } : {}),
        };
        ref.label = formatSourceRefLabel(ref);
        setPdfSourceRef(ref);
        setPdfPageOffset(pageOffset);

        // Single fast Xberg pass (on PC desktop / local xberg serve): extracts BOTH text AND native embedded images across all pages!
        setStatus("Checking Xberg fast PDF engine…");
        // Plain text for question parsing — markdown output adds **bold**, <sup> and headings that get in the way.
        const xbImages = snap.extractPdfFigs && xbergImagesAffordable(doc.pageCount, allWantedPages.length);
        // The text Xberg stored when the PDF was added is already what a second pass would give.
        const storedXbergText = doc.textEngine === "xberg" && doc.indexedPages >= doc.pageCount && loadXbergConfig().outputFormat === "plain";
        const xb =
          !xbImages && storedXbergText
            ? null
            : await extractPdfWithXberg(doc.blob, doc.name, {
                extractImages: xbImages,
                outputFormat: "plain",
              });
        if (ctrl.signal.aborted) return;
        log.info(
          xb && xb.pages.length
            ? `Xberg: text for ${xb.pages.filter((p) => p.text.trim()).length} page(s), ${xb.images.length} embedded image(s)`
            : storedXbergText
              ? "Using the page text Xberg stored when this PDF was added"
              : "Xberg not available here — using stored page text / pdf.js",
        );
        if (snap.extractPdfFigs && !xbImages)
          log.decision(`Big PDF (${doc.pageCount} pages) → embedded pictures are read page by page for the ${allWantedPages.length} page(s) in use, not all at once (saves memory)`);
        log.info(`PDF "${doc.name}" · ${doc.pageCount} pages · question pages ${compactPages(snap.pick.pages)}${expPages.length ? ` · explanation pages ${compactPages(expPages)}` : ""}${pageOffset ? ` · printed page offset ${pageOffset > 0 ? "+" : ""}${pageOffset}` : ""}`);

        const stored = await getPageTexts(doc.id, allWantedPages);
        const byPage = new Map(stored.map((t) => [t.page, t.text]));
        if (xb && xb.pages.length > 0) {
          for (const xp of xb.pages) {
            if (xp.text.trim()) byPage.set(xp.page, xp.text);
          }
        }

        const pdf = await openPdf(doc.id, doc.blob);
        placementPdfRef.current = pdf;
        /**
         * A screenshot/scanned PDF stores each page as one big image — that's the page, not a figure. Drop images that
         * cover most of the page height (position from pdf.js; Xberg images borrow it by matching size).
         */
        // only sizes + positions are kept (not the pictures) — a 400-page PDF would otherwise hold every page's pictures
        const pdfjsSpans = new Map<number, Pick<ExtractedPdfImage, "width" | "height" | "yTop" | "yBottom">[]>();
        const dropPageScans = async (list: ExtractedPdfImage[]): Promise<ExtractedPdfImage[]> => {
          const out: ExtractedPdfImage[] = [];
          for (const im of list) {
            let top = im.yTop;
            let bottom = im.yBottom;
            if (top == null || bottom == null) {
              if (!pdfjsSpans.has(im.page))
                pdfjsSpans.set(
                  im.page,
                  (await extractPdfPageImages(pdf, im.page).catch(() => [])).map(({ width, height, yTop, yBottom }) => ({ width, height, yTop, yBottom })),
                );
              const twin = pdfjsSpans.get(im.page)!.find((o) => Math.abs(o.width - im.width) <= 2 && Math.abs(o.height - im.height) <= 2);
              top = twin?.yTop;
              bottom = twin?.yBottom;
            }
            if (top != null && bottom != null && bottom - top > 0.75) continue;
            if (top == null && im.width * im.height >= 1_500_000 && list.filter((o) => o.page === im.page).length === 1) continue;
            out.push(im);
          }
          return out;
        };
        /**
         * A screenshot PDF stores every page as ONE picture of the same size (often not the full page height, so the
         * size check above misses it). Those pictures are the pages, not figures — figures are cut out of them by Vision.
         */
        const dropScreenshotPages = (list: ExtractedPdfImage[], targetPages: number[]): ExtractedPdfImage[] => {
          const perPage = new Map<number, ExtractedPdfImage[]>();
          for (const im of list) perPage.set(im.page, [...(perPage.get(im.page) ?? []), im]);
          const singles = targetPages.map((p) => perPage.get(p)).filter((x): x is ExtractedPdfImage[] => x?.length === 1).map((x) => x[0]);
          if (singles.length < Math.max(3, targetPages.length * 0.6)) return list;
          const sizeKey = (im: ExtractedPdfImage) => `${Math.round(im.width / 4)}x${Math.round(im.height / 4)}`;
          const counts = new Map<string, number>();
          for (const im of singles) counts.set(sizeKey(im), (counts.get(sizeKey(im)) ?? 0) + 1);
          const [topKey, topN] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
          if (topN < singles.length * 0.8) return list;
          const out = list.filter((im) => !((perPage.get(im.page)?.length ?? 0) === 1 && sizeKey(im) === topKey));
          if (out.length < list.length) log.decision(`Every page is one ${singles[0].width}×${singles[0].height} screenshot — not attaching those page pictures as figures (${list.length - out.length} skipped)`);
          return out;
        };
        const collectPdfImages = async (targetPages: number[]): Promise<ExtractedPdfImage[]> => {
          if (!snap.extractPdfFigs) return [];
          const tSet = new Set(targetPages);
          if (xb && xb.images.length > 0) {
            const xFiltered = await dropPageScans(
              dropScreenshotPages(
                filterExtractedPdfImages(
                  xb.images.filter((im) => tSet.has(im.page)),
                  targetPages.length,
                ),
                targetPages,
              ),
            );
            // Xberg saw the images; if they were all page screenshots there's nothing for pdf.js to find either.
            if (xFiltered.length > 0 || xb.images.some((im) => tSet.has(im.page))) return xFiltered;
          }
          const rawImgs: ExtractedPdfImage[] = [];
          for (let i = 0; i < targetPages.length; i++) {
            if (ctrl.signal.aborted) break;
            const p = targetPages[i];
            setStatus(`Extracting embedded figures from PDF page ${p} (${i + 1}/${targetPages.length})…`);
            try {
              const found = await extractPdfPageImages(pdf, p);
              // drop page-sized pictures (scans, screenshots) as each page is read, so a big screenshot PDF never has
              // every page picture in memory at once — they're not figures anyway
              const pageShot = !!shotImage && found.length === 1 && found[0].width >= 600;
              if (!pageShot) rawImgs.push(...found.filter((im) => !(im.yTop != null && im.yBottom != null && im.yBottom - im.yTop > 0.75)));
            } catch {
              /* skip unreadable image objects on this page */
            }
          }
          return dropPageScans(dropScreenshotPages(filterExtractedPdfImages(rawImgs, targetPages.length), targetPages));
        };

        // A text layer stamped identically onto many pages (some PDF tools do this to screenshot PDFs) looks clean but
        // has nothing to do with the page — those pages must be read from their images.
        let staleSet = new Set<number>();
        const checkStale = () => {
          const st = staleTextPages(allWantedPages.map((p) => ({ page: p, text: byPage.get(p) ?? "" })));
          const fresh = st.filter((p) => !staleSet.has(p));
          if (fresh.length) {
            log.decision(
              `The PDF's text layer repeats the same text on ${st.length} page(s) (${compactPages(st)}) while the pages are different pictures — ignoring that text and reading those pages from their images`,
              (byPage.get(st[0]) ?? "").slice(0, 600),
            );
          }
          staleSet = new Set(st);
        };
        checkStale();

        // Page-quality overview (what the parser is working with)
        {
          const q = { good: [] as number[], check: [] as number[], poor: [] as number[] };
          for (const p of allWantedPages) q[assessPageText(byPage.get(p) ?? "").quality].push(p);
          log.info(
            `Page text quality — good: ${q.good.length}, check: ${q.check.length}, poor/empty: ${q.poor.length}`,
            [q.check.length ? `check: ${compactPages(q.check)}` : "", q.poor.length ? `poor/empty: ${compactPages(q.poor)}` : ""].filter(Boolean).join("\n") || undefined,
          );
        }

        // On-device OCR (Windows app) reads page images for free; the vision model then only gets the pages that need it.
        const localOk = localOcrEnabled() && (await localOcrStatus()).available;
        const canReadImages = visionAvailable() || localOk;

        /**
         * Screenshot PDF: every page is one big picture. Those pictures are read directly — original pixels, no
         * re-drawing the page — and the text layer isn't tried first when it's stamped or missing.
         */
        let shotImage: Map<number, () => Promise<string>> | null = null;
        {
          const perPage = new Map<number, ExtractedPdfImage[]>();
          let checked: number[] = [];
          if (xb && xb.images.length) {
            for (const im of xb.images) if (wantedSet.has(im.page)) perPage.set(im.page, [...(perPage.get(im.page) ?? []), im]);
            checked = allWantedPages;
          } else {
            const step = Math.max(1, Math.floor(allWantedPages.length / 8));
            checked = allWantedPages.filter((_, i) => i % step === 0).slice(0, 8);
            for (const p of checked) perPage.set(p, await extractPdfPageImages(pdf, p).catch(() => []));
          }
          const singles = checked.filter((p) => perPage.get(p)?.length === 1 && perPage.get(p)![0].width >= 600);
          if (checked.length >= 2 && singles.length >= checked.length * 0.8) {
            const sample = perPage.get(singles[0])![0];
            shotImage = new Map(
              allWantedPages.map((p) => [
                p,
                async () => {
                  // Xberg gives the original image; pdf.js re-encodes, so ask it for full size and high quality
                  const own = xb?.images.length ? (perPage.get(p) ?? []) : await extractPdfPageImages(pdf, p, { maxSide: memoryBudget().pagePictureMaxSide, quality: 0.93 }).catch(() => []);
                  const big = own.filter((im) => im.width >= 600).sort((a, b) => b.width * b.height - a.width * a.height)[0];
                  return big?.dataUrl ?? `data:image/png;base64,${await renderPagePng(pdf, p, 1500)}`;
                },
              ]),
            );
            log.info(`Screenshot PDF: ${singles.length}/${checked.length} checked page(s) are one picture each (e.g. ${sample.width}×${sample.height}) — pages are read from those pictures directly`);
          }
        }

        /**
         * Two-pass Vision on page images: plain-text copy (one page per call) → local parser → line pointers.
         * Near-duplicate pages (the same item screenshotted while scrolling) are skipped.
         */
        const twoPass = async (pagesToRead: number[], prefix: string) => {
          if (!hasKey()) {
            openSettings();
            throw new Error("Add an API key to read scanned or complex PDF pages with Vision mode.");
          }
          if (!canReadImages) {
            throw new Error("No AI model here can read images. In Settings pick a vision model or set an Image reader (e.g. Gemini Flash-Lite or deepseek-flash), or turn off “Vision mode”.");
          }
          const queue: number[] = [];
          const keptTexts: string[] = [];
          const skippedPages: number[] = [];
          const keptThumbs: NonNullable<Awaited<ReturnType<typeof grayThumb>>>[] = [];
          for (let qi = 0; qi < pagesToRead.length; qi++) {
            const p = pagesToRead[qi];
            const t = staleSet.has(p) ? "" : cleanExtractedText(byPage.get(p) ?? "");
            if (t.length >= 200 && keptTexts.some((k) => pageSimilarity(k, t) >= 0.85)) {
              skippedPages.push(p);
              continue;
            }
            // the same screen captured twice in a row (identical pixels) — read once
            if (shotImage) {
              if (qi % 25 === 0) setStatus(`${prefix} — checking for repeated screenshots ${qi + 1}/${pagesToRead.length}…`);
              const th = await grayThumb(await shotImage.get(p)!());
              if (th && keptThumbs.slice(-3).some((k) => thumbsNearlyIdentical(k, th))) {
                skippedPages.push(p);
                continue;
              }
              if (th) keptThumbs.push(th);
            }
            queue.push(p);
            if (t.length >= 200) keptTexts.push(t);
          }
          if (skippedPages.length) log.decision(`Skipping repeated page(s) ${compactPages(skippedPages)} (the same screen or ≥85% the same text as a page already queued)`);
          const r = await runTwoPassVision(
            queue.map((p) => ({
              page: p,
              label: `page ${p}`,
              image: shotImage?.get(p) ?? (async () => `data:image/png;base64,${await renderPagePng(pdf, p, 1500)}`),
              extractedText: staleSet.has(p) ? undefined : byPage.get(p),
            })),
            { keyText: snap.keyText, log, onStatus: setStatus, signal: ctrl.signal, statusPrefix: prefix, localOcr: localOk, releaseUnused: true },
          );
          if (r.failedPages.length) {
            const prev = getImportState().importNote;
            setImportNote(`${prev ? prev + " " : ""}Vision couldn't read page(s) ${compactPages(r.failedPages)} — everything else was imported. Re-run just those pages. (Details in the import log.)`);
          }
          return { ...r, skipped: skippedPages.length };
        };
        /** Native PDF images for pages where Vision didn't box a figure. */
        const extrasFor = async (qs: ParsedQuestion[], visionPages: number[]) => {
          const covered = new Set(qs.flatMap((q) => (q.figures?.length ? [q.sourcePage, q.endPage] : [])).filter((x): x is number => x != null));
          const vp = new Set(visionPages);
          return (await collectPdfImages(allWantedPages)).filter((im) => !(vp.has(im.page) && covered.has(im.page)));
        };

        // Screenshot PDF whose text layer is stamped, missing or poor on most pages → straight to the pictures.
        const poorText = allWantedPages.filter((p) => staleSet.has(p) || assessPageText(byPage.get(p) ?? "").quality === "poor").length;
        const fastShots = !snap.pick.vision && !!shotImage && poorText >= allWantedPages.length * 0.5 && hasKey() && canReadImages;
        if (snap.pick.vision || fastShots) {
          log.decision(
            fastShots
              ? `Screenshot PDF and its text layer is ${staleSet.size >= poorText * 0.5 ? "a stamped copy" : "missing or poor"} on ${poorText}/${allWantedPages.length} page(s) → reading every page straight from its screenshot (text layer not tried)`
              : "Vision mode is on → every page is copied from its image (two-pass)",
          );
          const r = await twoPass(allWantedPages, fastShots ? "Screenshot PDF — reading" : xb ? "Reading (Xberg + Vision)" : "Reading");
          if (ctrl.signal.aborted) return;
          const extras = await extrasFor(r.questions, allWantedPages);
          await finishParse(await respace(r.questions), r.images, extras.length ? { docName: doc.name, images: extras } : undefined);
        } else {
          // Ensure every wanted page has text (using Xberg → IndexedDB → pdf.js)
          const pageRows: { page: number; text: string }[] = [];
          const gluedCount = (t: string) => t.split(/\s+/).filter(isGluedToken).length;
          const swappedPages: number[] = [];
          for (const p of allWantedPages) {
            let pageText = byPage.get(p) ?? (await getPageText(pdf, p));
            // PDFs printed from web pages often have no space characters; one engine may recover the gaps
            // between words better than the other — keep whichever has fewer glued words.
            const g = gluedCount(pageText);
            if (g >= 3) {
              const alt = await getPageText(pdf, p).catch(() => "");
              if (alt && gluedCount(alt) < g / 2 && alt.replace(/\s/g, "").length > pageText.replace(/\s/g, "").length * 0.6) {
                pageText = alt;
                swappedPages.push(p);
              }
            }
            byPage.set(p, pageText);
            pageRows.push({ page: p, text: pageText });
          }
          if (swappedPages.length) {
            setStatus(`Recovered word spacing on ${swappedPages.length} page(s) with the built-in PDF reader…`);
            log.decision(`Used pdf.js text instead of Xberg on page(s) ${compactPages(swappedPages)} (fewer glued words)`);
          }
          const expParts = expPages.map((p) => `[PDF page ${p}]\n${byPage.get(p) ?? ""}`);
          const expRaw = [expParts.join("\n"), snap.expText].filter((s) => s.trim()).join("\n\n");
          const allTextLen = pageRows.map((r) => r.text).join("").replace(/\s/g, "").length;
          checkStale();
          const sparseText = allTextLen < 50 * allWantedPages.length * 0.2 || staleSet.size >= allWantedPages.length * 0.5;
          const qPageTexts = snap.pick.pages.filter((p) => !staleSet.has(p)).map((p) => ({ page: p, text: byPage.get(p) ?? "" }));
          if (staleSet.size && !canReadImages) {
            setImportNote(
              `This PDF's text layer is copied onto ${staleSet.size} page(s) and doesn't match what's on them, so those pages can only be read from their images — set a model that can read images (or an Image reader) in Settings.`,
            );
          }
          log.info(`${allTextLen} characters of text on ${allWantedPages.length} page(s)${sparseText ? " — almost none: this is a scan or screenshot PDF" : ""}`);

          if (sparseText && hasKey() && canReadImages) {
            log.decision(
              staleSet.size >= allWantedPages.length * 0.5
                ? "Most pages' text layer is a stamped copy → reading every page from its image (two-pass Vision)"
                : "Scanned / screenshot PDF and a model can read images → two-pass Vision",
            );
            const r = await twoPass(allWantedPages, "Scanned PDF — reading");
            if (ctrl.signal.aborted) return;
            const extras = await extrasFor(r.questions, allWantedPages);
            await finishParse(await respace(r.questions), r.images, extras.length ? { docName: doc.name, images: extras } : undefined);
          } else if (sparseText) {
            log.decision("Scanned PDF and nothing can read images → trying Xberg OCR");
            setStatus("Sparse text detected — trying local Xberg OCR…");
            const xbOcr = await extractPdfWithXberg(doc.blob, doc.name, { ocr: true, extractImages: snap.extractPdfFigs && xbergImagesAffordable(doc.pageCount, allWantedPages.length), outputFormat: "plain" });
            const ocrMap = new Map((xbOcr?.pages ?? []).map((x) => [x.page, x.text]));
            const ocrLen = [...ocrMap.values()].join("").replace(/\s/g, "").length;
            log.info(xbOcr ? `Xberg OCR: ${ocrMap.size} page(s), ${ocrLen} characters, ${xbOcr.images.length} image(s)` : "Xberg OCR not available here");
            if (xbOcr && ocrLen >= 50 * allWantedPages.length * 0.2) {
              const ocrImgs = filterExtractedPdfImages(xbOcr.images.filter((im) => wantedSet.has(im.page)), allWantedPages.length);
              const r = await parseWithPointerRepair(
                snap.pick.pages.map((p) => ({ page: p, text: ocrMap.get(p) ?? "" })),
                {
                  keyText: snap.keyText,
                  expText: [expPages.map((p) => `[PDF page ${p}]\n${ocrMap.get(p) ?? ""}`).join("\n"), snap.expText].filter(Boolean).join("\n\n"),
                  images: ocrImgs,
                  useAi: hasKey(),
                  log,
                  onStatus: setStatus,
                  signal: ctrl.signal,
                },
              );
              if (r.questions.length) {
                await finishParse(await respace(r.questions), [], { docName: doc.name, images: ocrImgs });
                return;
              }
            }
            throw new Error("These pages have almost no selectable text (scanned or image-only). Add an API key and a model that can read images (or an Image reader) to read them.");
          } else if (snap.useAiAssemble && hasKey()) {
            // AI Smart Piece-Together = line pointers over every page: the AI only says which lines are which, the
            // text is copied exactly from the PDF.
            log.decision("“AI Smart Piece-Together” is on → line pointers over every page");
            const extractedImages = await collectPdfImages(allWantedPages);
            const cleanRows = cleanPages(pageRows);
            const assembled = await assembleWithLinePointers(cleanRows, extractedImages, { onStatus: setStatus, signal: ctrl.signal, log, label: "import:pointers" });
            if (ctrl.signal.aborted) return;
            let qs = assembled.questions as (ParsedQuestion & { partial?: boolean })[];
            if (assembled.failedPages.length) {
              const fp = new Set(assembled.failedPages);
              const local = parseDocument(cleanRows.filter((r) => fp.has(r.page)).map((r) => `[PDF page ${r.page}]\n${r.text}`).join("\n"), snap.keyText);
              log.decision(`Page(s) ${compactPages(assembled.failedPages)} couldn't be mapped → local parser gave ${local.questions.length} question(s) for them`);
              qs = [...qs, ...local.questions].sort((a, b) => (a.sourcePage ?? 0) - (b.sourcePage ?? 0));
              setImportNote(`The AI couldn't map page(s) ${compactPages(assembled.failedPages)} — those were parsed locally instead. Check them. (Details in the import log.)`);
            }
            await finishParse(await respace(qs), [], { docName: doc.name, images: extractedImages });
          } else {
            // Default: free local parse → line pointers for pages that don't make sense → Vision only for pages
            // whose text is too broken for that.
            const extractedImages = await collectPdfImages(allWantedPages);
            const fixWithAi = snap.autoFixPages && hasKey();
            const r = await parseWithPointerRepair(qPageTexts, {
              keyText: snap.keyText,
              expText: expRaw,
              images: extractedImages,
              useAi: fixWithAi,
              log,
              onStatus: setStatus,
              signal: ctrl.signal,
            });
            if (ctrl.signal.aborted) return;
            let qs = r.questions as (ParsedQuestion & { partial?: boolean })[];
            if (expRaw.trim() && r.pointerPages.length) qs = applyExplanations(qs, parseExplanationsText(expRaw)) as typeof qs;
            let visionImgs: SourceImage[] = [];
            const staleQ = snap.pick.pages.filter((p) => staleSet.has(p));
            if (staleQ.length && hasKey() && canReadImages) r.unfixedPages = [...new Set([...r.unfixedPages, ...staleQ])].sort((a, b) => a - b);
            if (r.unfixedPages.length && (fixWithAi || staleQ.length) && canReadImages) {
              log.decision(`Page(s) ${compactPages(r.unfixedPages)} ${staleQ.length ? "have no usable text or" : ""} still don't make sense from their text → two-pass Vision on just those`);
              const v = await twoPass(r.unfixedPages, `${qs.length} question(s) parsed — fixing`);
              if (ctrl.signal.aborted) return;
              const inRange = (q: ParsedQuestion, p: number) => q.sourcePage != null && p >= q.sourcePage && p <= (q.endPage ?? q.sourcePage);
              const keep = qs.filter((q) => !r.unfixedPages.some((p) => inRange(q, p)));
              qs = [...keep, ...v.questions].sort((a, b) => (a.sourcePage ?? 0) - (b.sourcePage ?? 0) || (a.number ?? 0) - (b.number ?? 0));
              visionImgs = v.images;
            } else if (r.unfixedPages.length) {
              log.warn(`Page(s) ${compactPages(r.unfixedPages)} are left as the local parser read them${!fixWithAi ? " (auto-fix is off or no API key)" : " (no model can read images)"}`);
            }
            if (r.pointerPages.length || visionImgs.length) {
              const prev = getImportState().importNote;
              setImportNote(
                `${prev ? prev + " " : ""}${r.pointerPages.length ? `Page(s) ${compactPages(r.pointerPages)} didn't parse cleanly and were mapped by the AI using the exact PDF text. ` : ""}${visionImgs.length ? `Page(s) ${compactPages(r.unfixedPages)} were copied from their images. ` : ""}(Details in the import log.)`,
              );
            }
            const visionPages = visionImgs.length ? r.unfixedPages : [];
            const extras = extractedImages.filter((im) => !visionPages.includes(im.page));
            if (!qs.length && hasKey() && canReadImages && !visionImgs.length) {
              log.decision("No questions found in the text → two-pass Vision on every page");
              const v = await twoPass(allWantedPages, "Auto-switching to Vision mode for");
              if (ctrl.signal.aborted) return;
              const ex = await extrasFor(v.questions, allWantedPages);
              await finishParse(await respace(v.questions), v.images, ex.length ? { docName: doc.name, images: ex } : undefined);
            } else {
              await finishParse(await respace(qs), visionImgs, extras.length ? { docName: doc.name, images: extras } : undefined);
            }
          }
        }
      } else {
        setPdfSourceRef(undefined);
        placementPdfRef.current = null;
        setPdfPageOffset(0);
        if (!snap.shots.length) throw new Error("Paste or drop screenshots first.");
        if (!hasKey()) {
          openSettings();
          throw new Error("Screenshots are read by your AI model — add an API key first.");
        }
        if (!visionAvailable()) throw new Error("The selected model can't read images. Pick a vision model (Gemini, OpenAI, Anthropic, DeepSeek…) in Settings.");
        // Put screenshots back in capture order so a screenshot with nothing to match on joins the right question:
        // 1. names with a timestamp ("2020-08-09_172125", "Screenshot 2024-05-01 at 10.31.22") sort by name;
        // 2. otherwise by the file's saved time (screenshots saved to disk keep their capture time);
        // 3. otherwise the order they were added (pastes keep their paste order).
        const ordered = sortScreenshots(snap.shots, (how) => log.decision(how));
        const imgs = ordered.map((s, i) => ({ dataUrl: s.dataUrl, label: s.name || `Screenshot ${i + 1}` }));
        if (snap.shotsInPieces ?? (snap.source === "amboss" || snap.source === "uworld")) {
          log.decision("Screenshots are “in pieces” → each screenshot becomes a fragment, then fragments are pieced together");
          // Web QBank screenshots: any order, one question spread over several shots → fragments → questions.
          const frags: ScreenshotFragment[] = [];
          for (let i = 0; i < imgs.length; i += 3) {
            if (ctrl.signal.aborted) return;
            setStatus(`Reading screenshots ${i + 1}–${Math.min(i + 3, imgs.length)} of ${imgs.length}…`);
            frags.push(...(await transcribeScreenshotFragments(imgs.slice(i, i + 3).map((x) => toPart(x.dataUrl)), i, ctrl.signal)));
          }
          if (ctrl.signal.aborted) return;
          setStatus("Piecing screenshots together into questions…");
          const pieced = mergeFragments(frags);
          log.info(`${frags.length} fragment(s) from ${imgs.length} screenshot(s) → ${pieced.length} question(s)`, frags.map((f, i) => `#${i + 1}: Q${f.number ?? "?"}${f.externalId ? ` id ${f.externalId}` : ""} · stem ${(f.stem ?? "").length} chars · options ${(f.choices ?? []).map((c) => c.id).join("")}`).join("\n"));
          await finishParse(pieced as (ParsedQuestion & { partial?: boolean })[], imgs);
          return;
        }
        log.decision(`${imgs.length} whole-page screenshot(s) → two-pass Vision (copy each as text, then parse)`);
        const r = await runTwoPassVision(
          imgs.map((x, i) => ({ page: i + 1, label: `screenshot ${i + 1}${x.label && !/^Screenshot \d+$/.test(x.label) ? ` (${x.label})` : ""}`, image: async () => x.dataUrl })),
          { keyText: snap.keyText, log, onStatus: setStatus, signal: ctrl.signal, statusPrefix: "Reading screenshots", localOcr: localOcrEnabled() },
        );
        if (ctrl.signal.aborted) return;
        if (r.failedPages.length) setImportNote(`Screenshot(s) ${compactPages(r.failedPages)} couldn't be read — everything else was imported. (Details in the import log.)`);
        await finishParse(await respace(r.questions), imgs);
      }
    } catch (e) {
      if (!ctrl.signal.aborted && (e as Error).name !== "AbortError") {
        const msg = (e as Error).message;
        setErr(msg);
        reportImportJob(msg, "error");
        log.error(msg, (e as Error).stack?.split("\n").slice(0, 6).join("\n"));
        log.end("error", msg);
      }
    } finally {
      if (rt.abortCtrl === ctrl) rt.abortCtrl = null;
      setBusy(null);
      if (ctrl.signal.aborted) log.end("cancelled");
      else {
        const ds = getImportState().drafts;
        log.end("done", `${ds.length} question(s) ready for review, ${ds.filter((d) => d.correct).length} with a key, ${ds.reduce((n, d) => n + d.figures.length, 0)} figure(s)`);
      }
    }
  };

  // ---------- Review edits ----------
  const patch = (key: string, fn: (d: DraftQuestion) => DraftQuestion) => setDrafts((ds) => ds.map((d) => (d.key === key ? fn(d) : d)));
  const mergeUp = (key: string) =>
    setDrafts((ds) => {
      const i = ds.findIndex((d) => d.key === key);
      if (i <= 0) return ds;
      const a = ds[i - 1];
      const b = ds[i];
      const merged: DraftQuestion = {
        ...a,
        stem: [a.stem, b.leadIn.trim() ? a.leadIn : "", b.stem].filter(Boolean).join("\n\n"),
        leadIn: b.leadIn || a.leadIn,
        choices: b.choices.length ? b.choices : a.choices,
        correct: b.correct ?? a.correct,
        explanation: [a.explanation, b.explanation].filter(Boolean).join("\n\n") || undefined,
        figures: [...a.figures, ...b.figures],
        sourcePage: a.sourcePage ?? b.sourcePage,
        endPage: Math.max(a.endPage ?? a.sourcePage ?? 0, b.endPage ?? b.sourcePage ?? 0) || undefined,
        sourceImages: a.sourceImages || b.sourceImages ? [...new Set([...(a.sourceImages ?? []), ...(b.sourceImages ?? [])])] : undefined,
        partial: false,
      };
      return [...ds.slice(0, i - 1), merged, ...ds.slice(i + 1)];
    });

  /** Save an individual extracted/cropped figure straight into the Media Reservoir during review. */
  const saveFigureToReservoir = async (draft: DraftQuestion, fig: DraftFigure) => {
    if (!fig.dataUrl || fig.mediaId) return;
    const figPageNum = fig.pdfPage ?? draft.sourcePage ?? pdfSourceRef?.pdfPage;
    const printedPg = figPageNum != null && pdfPageOffset ? figPageNum + pdfPageOffset : pdfSourceRef?.printedPage;
    const system = draft.systemHint ? coerceSystem(draft.systemHint, exam) : "Multisystem";
    const topicTitle = draft.topicHint || fig.caption || `${sourceLabel}${form.trim() ? ` · ${form.trim()}` : ""}${draft.number ? ` #${draft.number}` : ""}`;
    const item: MediaItem = {
      id: newMediaId(),
      title: topicTitle.slice(0, 120),
      caption: (fig.caption || defaultBlindedCaption("other")).trim().slice(0, 120),
      description: (draft.educationalObjective || draft.topicHint || draft.leadIn || topicTitle).slice(0, 320),
      kind: "other",
      system,
      tags: normalizeTags([
        source,
        ...(form.trim() ? [form.trim()] : []),
        ...(draft.topicHint ? draft.topicHint.split(/[\s,/-]+/) : []),
        ...(draft.systemHint ? [draft.systemHint] : []),
      ]),
      origin: pdfSourceRef?.docId ? "fa_pdf" : "upload",
      sourceRef: fig.sourceRef || pdfSourceRef?.label || topicTitle,
      ...(pdfSourceRef?.docId
        ? {
            pdfDocId: pdfSourceRef.docId,
            pdfDocName: pdfSourceRef.docName,
            pdfPage: figPageNum,
            ...(printedPg != null ? { pdfPrintedPage: printedPg } : {}),
          }
        : {}),
      dataUrl: fig.dataUrl,
      width: fig.width ?? 0,
      height: fig.height ?? 0,
      createdAt: Date.now(),
    };
    await saveMedia(item);
    patch(draft.key, (d) => ({
      ...d,
      figures: d.figures.map((x) => (x.id === fig.id ? { ...x, mediaId: item.id, sourceRef: item.sourceRef } : x)),
    }));
  };

  /** Renders a PDF page as a crop source (reuses it if already rendered). */
  const addPageAsSource = async (n: number): Promise<number | null> => {
    if (!pick.docId || !n) return null;
    const label = `Page ${n}`;
    const existing = sourcesRef.current.findIndex((x) => x.label === label);
    if (existing >= 0) return existing;
    const doc = await getPdfDoc(pick.docId);
    if (!doc || n > doc.pageCount) return null;
    const pdf = await openPdf(doc.id, doc.blob);
    const dataUrl = `data:image/png;base64,${await renderPagePng(pdf, n, 1500)}`;
    const next = [...sourcesRef.current, { dataUrl, label }];
    sourcesRef.current = next;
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
    patch(cropFor.draft, (d) => {
      if (cropFor.figure) return { ...d, figures: d.figures.map((f) => (f.id === cropFor.figure ? { ...f, bbox: cropBox, sourceIndex: cropFor.source, ...crop } : f)) };
      const f: DraftFigure = { id: uid("f_"), sourceIndex: cropFor.source, bbox: cropBox, ...crop };
      return { ...d, figures: [...d.figures, f] };
    });
    setCropFor(null);
  };

  // ---------- Save ----------
  const save = async (copyConfirmed = false) => {
    const current = getImportState();
    if (current.busy || Boolean(current.saved) !== copyConfirmed) return;
    updateImportState({ saveError: null });
    const list = current.drafts.filter((d) => d.include && d.choices.length >= 2 && d.correct);
    if (!list.length) {
      updateImportState({ saveError: "Nothing to save. Each question needs options and an answer key." });
      return;
    }
    const meta = {
      source,
      form: form.trim(),
      exam,
      ...(pdfSourceRef ? { sourceRef: pdfSourceRef } : {}),
      pageOffset: pdfPageOffset,
      saveFiguresToReservoir: saveFigsToReservoir,
    };
    const baseTitle = title.trim() || `${sourceLabel}${form.trim() ? ` ${form.trim()}` : ""}`;
    try {
      updateImportState({ busy: "Saving…", saving: true });
      const ai = hasKey();
      const r = await saveImportedDrafts(
        list,
        {
          meta,
          baseTitle,
          perSection,
          minutes,
          combine,
          breakMinutes: preset.breakMinutes ?? 45,
          pdfDocId: pdfSourceRef?.docId ?? (tab === "pdf" ? pick.docId : null),
        },
        {
          newBlockId: () => uid("blk"),
          build: buildImported,
          sections: makeSections,
          block: importedBlock,
          saveBlocks: saveQuestionBlocks,
          putQuestions: (qs) => putMany("questions", qs),
          putQuestion: (q) => putOne("questions", q),
          markPdf: (docId) => setPdfCategory(docId, "qbank"),
          ...(doTag && ai ? { tag: (qs: Question[], onProgress: (n: number) => void, onBatchFailure: () => void) => tagQuestions(qs, exam, onProgress, onBatchFailure) } : {}),
          ...(doExplain && ai ? { explain: explainImported } : {}),
        },
        {
          status: (msg) => {
            setBusy(msg);
            reportImportJob(msg, "running");
          },
          saved: (result) => setSaved(result),
        },
      );
      const warnings = [
        r.taggingIncomplete ? "Some optional AI tags were not applied" : "",
        r.explanationFailures ? `${r.explanationFailures} optional explanation(s) unavailable; generate them from review` : "",
      ].filter(Boolean).join(". ");
      if (warnings) setImportNote(`Questions saved. ${warnings}.`);
      reportImportJob(`Saved ${r.questions.length} question(s) in ${r.blocks.length} block(s)${warnings ? ` · ${warnings}` : ""}`, "done");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not save the import.";
      updateImportState({ saveError: msg });
      reportImportJob(msg, "error");
    } finally {
      updateImportState({ busy: null, saving: false });
    }
  };

  const shown = useMemo(() => (onlyIssues ? drafts.filter((d) => validateDraft(d).length) : drafts), [drafts, onlyIssues]);

  /** The original page(s) a question came from: PDF pages (question, then explanation) or its screenshots. */
  const originalsFor = (d: DraftQuestion): OriginalPageRef[] => {
    const range = (a?: number, b?: number) => (a == null ? [] : Array.from({ length: Math.min(6, Math.max(1, (b ?? a) - a + 1)) }, (_, i) => a + i));
    if (tab === "pdf" && pick.docId) {
      const docId = pick.docId;
      const qp = range(d.sourcePage, d.endPage);
      const ep = range(d.explanationPage, d.explanationEndPage).filter((p) => !qp.includes(p));
      const figPages = d.figures.map((f) => f.pdfPage).filter((p): p is number => p != null && !qp.includes(p) && !ep.includes(p));
      return [...qp.map((p) => ({ p, kind: "" })), ...ep.map((p) => ({ p, kind: " (explanation)" })), ...[...new Set(figPages)].map((p) => ({ p, kind: " (figure)" }))]
        .slice(0, 8)
        .map(({ p, kind }) => ({
          key: `pdf:${docId}:${p}`,
          label: `p. ${p}${kind}`,
          load: async () => {
            const doc = await getPdfDoc(docId);
            if (!doc) throw new Error("the PDF isn't in your library any more");
            const pdf = await openPdf(doc.id, doc.blob);
            // Screenshot PDFs often embed one large raster image per page — pull it directly for crisp display
            // (and fall back to full PDF page rasterization for normal text/vector PDFs).
            const own = await extractPdfPageImages(pdf, p, { maxSide: 1600, quality: 0.9 }).catch(() => []);
            const fullShot = own.length === 1 && own[0].width >= 600 && own[0].height >= 400 ? own[0] : null;
            if (fullShot?.dataUrl) return fullShot.dataUrl;
            return `data:image/png;base64,${await renderPagePng(pdf, p, 1300)}`;
          },
        }));
    }
    const idx = d.sourceImages?.length
      ? d.sourceImages
      : d.sourcePage != null
        ? range(d.sourcePage, d.endPage).map((p) => p - 1)
        : [...new Set(d.figures.map((f) => f.sourceIndex).filter((i) => i >= 0))];
    return idx
      .filter((i) => !!sources[i]?.dataUrl)
      .slice(0, 8)
      .map((i) => ({ key: `shot:${i}:${sources[i].dataUrl.length}`, label: sources[i].label || `Screenshot ${i + 1}`, load: async () => sources[i].dataUrl }));
  };

  /** AI re-reads the original page(s) for this question and fixes it (including tables & flowcharts). */
  const fixWithAi = async (d: DraftQuestion, focus: FixFocus = "all") => {
    if (!hasKey()) {
      openSettings();
      return;
    }
    setFixState((s) => ({ ...s, [d.key]: { busy: true } }));
    try {
      const refs = imageAiConfig() ? originalsFor(d).slice(0, 5) : [];
      const loaded = await Promise.all(
        refs.map(async (r) => {
          try {
            return { label: r.label, dataUrl: await loadOriginal(r) };
          } catch {
            return null;
          }
        }),
      );
      const pages = loaded.filter((p): p is { label: string; dataUrl: string } => !!p);
      const problems = validateDraft(d);
      const r = await fixQuestionWithAi({ ...d, hasVisualExhibit: d.figures.length > 0 }, problems, pages, undefined, focus);
      const latest = getImportState().drafts.find((x) => x.key === d.key);
      if (!latest) return;
      setUndoFix((u) => ({ ...u, [d.key]: latest }));
      patch(d.key, (x) => ({
        ...x,
        stem: r.stem,
        leadIn: r.leadIn,
        choices: r.choices,
        correct: r.correct,
        keySource: r.keyFrom === "explanation" ? "inferred-from-explanation" : r.keyFrom === "unchanged" ? x.keySource : undefined,
        ...(r.explanation ? { explanation: r.explanation } : {}),
        partial: false,
      }));
      if (focus === "tables_flowcharts" || hasRichMarkdown(r.stem) || hasRichMarkdown(r.explanation ?? "")) {
        setPreviewOpen((p) => ({ ...p, [d.key]: true }));
      }
      const how = r.usedImages ? `read ${r.usedImages} original page(s)` : "worked from the text only (no image-reading model or no original page)";
      setFixState((s) => ({ ...s, [d.key]: { note: `AI ${how}${r.notes ? ` — ${r.notes}` : ""}` } }));
    } catch (e) {
      setFixState((s) => ({ ...s, [d.key]: { err: (e as Error).message } }));
    }
  };

  /** Optional online image search + quick Vision AI check (stem vs explanation vs reject) for an imported question. */
  const findImageForDraft = async (d: DraftQuestion, sharedPool?: MediaItem[], sharedRefs?: Set<string>) => {
    setImgFindState((s) => ({ ...s, [d.key]: { busy: true } }));
    try {
      const pool = sharedPool ?? (await listMedia().catch(() => [] as MediaItem[]));
      const correctText = d.correct ? d.choices.find((c) => c.id === d.correct)?.text : undefined;
      const res = await findVerifiedOnlineImageForQuestion(
        {
          title: d.topicHint || correctText || d.leadIn,
          stem: d.stem,
          leadIn: d.leadIn,
          correctText,
          testedConcept: d.topicHint || correctText,
          system: d.systemHint ? coerceSystem(d.systemHint, exam) : undefined,
        },
        {
          existingPool: pool,
          usedRefs: sharedRefs ?? new Set<string>(),
          preferStem: false,
          allowGenericFallback: true,
          verifyWithVision: true,
        },
      );
      if (!res) {
        setImgFindState((s) => ({
          ...s,
          [d.key]: { err: "No matching open-access image passed the check for this question." },
        }));
        return;
      }
      patch(d.key, (x) => ({
        ...x,
        figures: [
          ...x.figures,
          {
            id: uid("fig"),
            sourceIndex: -1,
            bbox: [0, 0, 1, 1],
            caption: res.media.caption || res.media.title,
            dataUrl: res.media.dataUrl,
            mediaId: res.media.id,
            attribution: res.media.attribution,
            sourceRef: res.media.sourceRef,
            placement: res.placement,
            placementSure: res.visionChecked,
          },
        ],
      }));
      const who = res.visionChecked ? "Vision AI" : "Online search";
      const where = res.placement === "stem" ? "Question exhibit" : "Explanation figure";
      setImgFindState((s) => ({
        ...s,
        [d.key]: { note: `${who} → ${where}: ${res.reason}` },
      }));
    } catch (e) {
      setImgFindState((s) => ({ ...s, [d.key]: { err: (e as Error).message } }));
    }
  };

  const findImagesForAll = async () => {
    const list = getImportState().drafts.filter((d) => d.include && d.figures.length === 0);
    if (!list.length) return;
    setFindingAllImgs({ done: 0, total: list.length });
    const pool = await listMedia().catch(() => [] as MediaItem[]);
    const usedRefs = new Set<string>();
    let next = 0;
    let done = 0;
    await Promise.all(
      [0, 1].map(async () => {
        while (next < list.length) {
          const d = list[next++];
          await findImageForDraft(d, pool, usedRefs);
          setFindingAllImgs({ done: ++done, total: list.length });
        }
      }),
    );
    setFindingAllImgs(null);
  };

  const fixBatchWithAi = async (mode: "flagged" | "all" | "tables_flowcharts") => {
    if (!hasKey()) {
      openSettings();
      return;
    }
    const list = getImportState().drafts.filter((d) => d.include && (mode !== "flagged" || validateDraft(d).length > 0));
    if (!list.length) return;
    const focus: FixFocus = mode === "tables_flowcharts" ? "tables_flowcharts" : "all";
    setFixingAll({ done: 0, total: list.length });
    let next = 0;
    let done = 0;
    await Promise.all(
      [0, 1, 2].map(async () => {
        while (next < list.length) {
          const d = list[next++];
          await fixWithAi(d, focus);
          setFixingAll({ done: ++done, total: list.length });
        }
      }),
    );
    setFixingAll(null);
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
              setFixState({});
              setUndoFix({});
              setSideBySide(false);
              setOnlyIssues(false);
            }}
          >
            Start fresh
          </button>
        )}
      </header>

      {/* Step 1: source & input */}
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
            ] as [Tab, string][]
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
          <button className={btn.primary} onClick={() => void parse()} disabled={!!busy}>
            {busy ?? "Find questions"}
          </button>
          {busy && !st.saving && (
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

      {/* Step 2: review */}
      {drafts.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-semibold">Review {drafts.length} question(s)</h2>
            <span className="text-sm text-app-muted">
              {included.length} included · {withIssues} need attention · {missingKey} without key
              {stitchedExpCount > 0 ? ` · ${stitchedExpCount} with explanations` : ""}
              {extractedFigCount > 0 ? ` · ${extractedFigCount} PDF figure(s) extracted` : ""}
            </span>
            <span className="ml-auto flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} /> Show only questions with issues
              </label>
              <label className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={sideBySide} onChange={(e) => setSideBySide(e.target.checked)} /> Original pages side by side
              </label>
              {withIssues > 0 && (
                <button type="button" className={btn.secondary} disabled={!!fixingAll} onClick={() => void fixBatchWithAi("flagged")} title="The AI re-reads the original page(s) of every flagged question and fixes it">
                  {fixingAll ? `Fixing… ${fixingAll.done}/${fixingAll.total}` : `Fix ${withIssues} flagged with AI`}
                </button>
              )}
              {included.length > 0 && (
                <>
                  <button
                    type="button"
                    className={btn.secondary}
                    disabled={!!fixingAll}
                    onClick={() => void fixBatchWithAi("all")}
                    title="Run Fix with AI across ALL included questions (even those marked 'Looks good') to clean up OCR artifacts, options, tables, and formatting"
                  >
                    {fixingAll ? `Fixing… ${fixingAll.done}/${fixingAll.total}` : `Fix ALL (${included.length}) with AI`}
                  </button>
                  <button
                    type="button"
                    className={btn.secondary}
                    disabled={!!fixingAll}
                    onClick={() => void fixBatchWithAi("tables_flowcharts")}
                    title="Reformat tables into Markdown and pathways into flowcharts across all included questions"
                  >
                    Fix ALL tables/flowcharts
                  </button>
                </>
              )}
              {included.some((d) => d.figures.length === 0) && (
                <button
                  type="button"
                  className={btn.secondary}
                  disabled={!!findingAllImgs}
                  onClick={() => void findImagesForAll()}
                  title="Search Wikimedia & NIH Open-i for questions without figures and check each with Vision AI (stem vs explanation)"
                >
                  {findingAllImgs ? `Finding images… ${findingAllImgs.done}/${findingAllImgs.total}` : "Find images (AI)"}
                </button>
              )}
            </span>
          </div>
          <p className="text-xs text-app-muted">Check against the original — parsing is good, not perfect. Fix wording, tables/flowcharts, options and the key here; nothing is saved until you press Save.</p>

          {shown.map((d) => {
            const issues = validateDraft(d);
            const pos = drafts.indexOf(d);
            const showOrig = origOpen[d.key] ?? sideBySide;
            const showPreview = !!previewOpen[d.key];
            const hasRich = hasRichMarkdown(d.stem) || hasRichMarkdown(d.explanation ?? "");
            const fx = fixState[d.key];
            const imgFx = imgFindState[d.key];
            return (
              <article key={d.key} className={`${card} p-4 ${d.include ? "" : "opacity-55"} ${showOrig ? "lg:grid lg:grid-cols-2 lg:gap-4" : ""}`}>
                <div className="min-w-0">
                <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                  <label className="flex items-center gap-1.5 font-semibold">
                    <input type="checkbox" checked={d.include} onChange={(e) => patch(d.key, (x) => ({ ...x, include: e.target.checked }))} />
                    {d.number ? `#${d.number}` : `Item ${pos + 1}`}
                  </label>
                  {d.externalId && <span className="text-xs text-app-muted">ID {d.externalId}</span>}
                  {d.sourcePage != null && <span className="rounded bg-app-bg px-1.5 py-0.5 text-[11px] text-app-muted">p. {d.sourcePage}</span>}
                  {d.systemHint && <span className="rounded bg-app-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-app-accent">{d.systemHint}</span>}
                  {d.topicHint && <span className="max-w-[220px] truncate rounded bg-app-bg px-1.5 py-0.5 text-[11px] text-app-muted" title={d.topicHint}>{d.topicHint}</span>}
                  {issues.map((w) => (
                    <span key={w} className="rounded bg-app-amber-soft px-1.5 py-0.5 text-[11px] text-app-amber">
                      {w}
                    </span>
                  ))}
                  {!issues.length && <span className="rounded bg-app-good-soft px-1.5 py-0.5 text-[11px] text-app-good">Looks good</span>}
                  <span className="ml-auto flex flex-wrap gap-1">
                    <button className={btn.ghost} onClick={() => setOrigOpen((o) => ({ ...o, [d.key]: !showOrig }))} title="Show the page(s) this question came from next to it">
                      {showOrig ? "Hide original" : "Original"}
                    </button>
                    <button
                      type="button"
                      className={btn.ghost}
                      onClick={() => setPreviewOpen((p) => ({ ...p, [d.key]: !showPreview }))}
                      title="Preview formatted Markdown tables and pathway flowcharts"
                    >
                      {showPreview ? "Hide preview" : hasRich ? "Preview ●" : "Preview"}
                    </button>
                    <button
                      type="button"
                      className={btn.ghost}
                      disabled={fx?.busy}
                      onClick={() => void fixWithAi(d, "all")}
                      title="The AI re-reads the original page(s) and fixes wording, options, key, tables and flowcharts"
                    >
                      {fx?.busy ? "Fixing…" : "Fix with AI"}
                    </button>
                    <button
                      type="button"
                      className={btn.ghost}
                      disabled={fx?.busy}
                      onClick={() => void fixWithAi(d, "tables_flowcharts")}
                      title="Ask AI to convert garbled lab/comparison tables into Markdown tables and pathway diagrams into ```flowchart blocks"
                    >
                      Tables/flowcharts (AI)
                    </button>
                    <Link
                      href={`/create/?tab=pdf&uworld=1&topic=${encodeURIComponent(d.topicHint || (d.correct ? d.choices.find((c) => c.id === d.correct)?.text : "") || d.leadIn.slice(0, 70))}`}
                      prefetch={false}
                      className={btn.ghost}
                      title="Generate further UWorld-style questions on this concept from First Aid or any reference PDF in your library"
                    >
                      More UWorld Qs
                    </Link>
                    <button
                      type="button"
                      className={btn.ghost}
                      disabled={imgFx?.busy}
                      onClick={() => void findImageForDraft(d)}
                      title="Search Wikimedia & NIH Open-i and quickly check with Vision AI whether an image fits the question stem or explanation"
                    >
                      {imgFx?.busy ? "Finding image…" : "Find image"}
                    </button>
                    {undoFix[d.key] && !fx?.busy && (
                      <button
                        type="button"
                        className={btn.ghost}
                        onClick={() => {
                          const prev = undoFix[d.key];
                          patch(d.key, () => prev);
                          setUndoFix((s) => withoutKey(s, d.key));
                          setFixState((s) => withoutKey(s, d.key));
                        }}
                      >
                        Undo AI fix
                      </button>
                    )}
                    {pos > 0 && (
                      <button type="button" className={btn.ghost} onClick={() => mergeUp(d.key)} title="Merge into the previous question (split across pages)">
                        Merge ↑
                      </button>
                    )}
                    <button type="button" className={btn.ghost} onClick={() => setDrafts((ds) => ds.filter((x) => x.key !== d.key))}>
                      Delete
                    </button>
                  </span>
                </div>
                {fx?.note && <p className="mb-2 rounded bg-app-accent-soft/50 px-2 py-1 text-xs text-app-accent">{fx.note} — check it against the original.</p>}
                {fx?.err && <p className="mb-2 rounded bg-app-amber-soft px-2 py-1 text-xs text-app-amber">AI fix failed: {fx.err}</p>}
                {imgFx?.note && <p className="mb-2 rounded bg-app-good-soft px-2 py-1 text-xs text-app-good">✓ {imgFx.note}</p>}
                {imgFx?.err && <p className="mb-2 rounded bg-app-amber-soft px-2 py-1 text-xs text-app-amber">Image search: {imgFx.err}</p>}
                <textarea className={`${input} h-28 text-sm`} value={d.stem} onChange={(e) => patch(d.key, (x) => ({ ...x, stem: e.target.value }))} aria-label="Stem" />
                {showPreview && (
                  <div className="mt-2 space-y-2 rounded-lg border border-app-border bg-app-bg/50 p-3 text-sm">
                    <div className="text-[11px] font-bold uppercase tracking-wide text-app-muted">Rendered preview (tables &amp; flowcharts)</div>
                    <Markdown text={d.stem} />
                    {d.explanation && (
                      <div className="border-t border-app-border pt-2">
                        <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-app-muted">Explanation preview</div>
                        <Markdown text={d.explanation} />
                      </div>
                    )}
                  </div>
                )}
                <input className={`${input} mt-2 text-sm font-semibold`} value={d.leadIn} onChange={(e) => patch(d.key, (x) => ({ ...x, leadIn: e.target.value }))} aria-label="Lead-in" placeholder="Lead-in question" />
                <div className="mt-2 space-y-1">
                  {d.choices.map((c, ci) => (
                    <div key={ci} className="flex items-center gap-2">
                      <label className="flex w-12 shrink-0 items-center gap-1 text-sm font-semibold" title="Mark as correct">
                        <input
                          type="radio"
                          name={`key-${d.key}`}
                          checked={d.correct === c.id}
                          onChange={() => patch(d.key, (x) => ({ ...x, correct: c.id, keySource: undefined }))}
                          onClick={() => patch(d.key, (x) => ({ ...x, correct: c.id, keySource: undefined }))}
                        />
                        {c.id}
                      </label>
                      <input
                        className={`${input} py-1 text-sm`}
                        value={c.text}
                        onChange={(e) => patch(d.key, (x) => ({ ...x, choices: x.choices.map((cc, k) => (k === ci ? { ...cc, text: e.target.value } : cc)) }))}
                        aria-label={`Option ${c.id}`}
                      />
                      {ci === d.choices.length - 1 && d.choices.length > 2 && (
                        <button
                          className={btn.ghost}
                          aria-label="Remove last option"
                          onClick={() => patch(d.key, (x) => ({ ...x, choices: x.choices.slice(0, -1), correct: x.correct === c.id ? undefined : x.correct }))}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  ))}
                  {d.choices.length < LETTERS.length && (
                    <button className={btn.ghost} onClick={() => patch(d.key, (x) => ({ ...x, choices: [...x.choices, { id: LETTERS[x.choices.length], text: "" }] }))}>
                      + Option {LETTERS[d.choices.length]}
                    </button>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap items-start gap-3">
                  {d.figures.map((f) => (
                    <div key={f.id} className="rounded border border-app-border p-1.5 text-xs">
                      {f.graphSpec ? (
                        <div className="w-60 overflow-hidden rounded bg-white p-1">
                          <MedicalGraph spec={f.graphSpec} />
                        </div>
                      ) : f.dataUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={f.dataUrl} alt={f.caption || "Figure"} className="max-h-32 max-w-[220px] object-contain" />
                      ) : (
                        <div className="grid h-20 w-32 place-items-center text-app-muted">Not cropped</div>
                      )}
                      {f.caption && <div className="mt-1 max-w-[220px] truncate text-[11px] text-app-muted">{f.caption}</div>}
                      <div
                        className={`mt-1 inline-flex overflow-hidden rounded border text-[11px] ${f.placementSure === false ? "border-app-amber" : "border-app-border"}`}
                        role="radiogroup"
                        aria-label="Where this figure appears"
                        title={f.placementSure === false ? "Couldn't tell for sure — check against the original" : "Question = shown before answering · Explanation = shown after answering"}
                      >
                        {(["stem", "explanation"] as const).map((pl) => (
                          <button
                            key={pl}
                            type="button"
                            role="radio"
                            aria-checked={(f.placement ?? "stem") === pl}
                            className={`px-2 py-0.5 ${(f.placement ?? "stem") === pl ? "bg-app-accent font-semibold text-white" : "text-app-muted"}`}
                            onClick={() => patch(d.key, (x) => ({ ...x, figures: x.figures.map((ff) => (ff.id === f.id ? { ...ff, placement: pl, placementSure: true } : ff)) }))}
                          >
                            {pl === "stem" ? "Question" : "Explanation"}
                          </button>
                        ))}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {f.mediaId ? (
                          <span className="rounded bg-app-good-soft px-1.5 py-0.5 text-[10px] font-semibold text-app-good">✓ In Reservoir</span>
                        ) : f.dataUrl ? (
                          <button type="button" className={btn.ghost} onClick={() => void saveFigureToReservoir(d, f)}>
                            + Reservoir
                          </button>
                        ) : null}
                        {sources[f.sourceIndex]?.dataUrl && (
                          <button
                            type="button"
                            className={btn.ghost}
                            onClick={() => {
                              setCropBox(f.bbox);
                              setCropFor({ draft: d.key, figure: f.id, source: f.sourceIndex });
                            }}
                          >
                            Adjust crop
                          </button>
                        )}
                        <button type="button" className={btn.ghost} onClick={() => patch(d.key, (x) => ({ ...x, figures: x.figures.filter((ff) => ff.id !== f.id) }))}>
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                  <button type="button" className={btn.secondary} onClick={() => startAddFigure(d.key)}>
                    + Figure
                  </button>
                </div>

                <details className="mt-3 text-sm" open={!!d.explanation && d.explanation.length < 400}>
                  <summary className="cursor-pointer text-app-muted">{d.explanation ? "Source explanation (kept verbatim)" : "Add source explanation (optional)"}</summary>
                  <textarea className={`${input} mt-2 h-28 text-sm`} value={d.explanation ?? ""} onChange={(e) => patch(d.key, (x) => ({ ...x, explanation: e.target.value || undefined }))} />
                </details>
                </div>
                {showOrig && (
                  <div className="mt-3 min-w-0 lg:sticky lg:top-2 lg:mt-0 lg:self-start">
                    <OriginalPages
                      refs={originalsFor(d)}
                      onAttachCrop={(crop) => {
                        patch(d.key, (x) => ({
                          ...x,
                          figures: [
                            ...x.figures,
                            {
                              id: uid("fig"),
                              sourceIndex: -1,
                              bbox: crop.bbox,
                              caption: crop.placement === "explanation" ? `Explanation diagram (${crop.label})` : `Figure (${crop.label})`,
                              dataUrl: crop.dataUrl,
                              width: crop.width,
                              height: crop.height,
                              placement: crop.placement,
                              placementSure: true,
                            },
                          ],
                        }));
                      }}
                    />
                  </div>
                )}
              </article>
            );
          })}

          {/* Step 3: save */}
          <section className={`${card} space-y-4 p-5`}>
            <h2 className="text-base font-semibold">Save as exam</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <span className="mb-1 block font-medium">Format</span>
                <select
                  className={input}
                  value={presetId}
                  onChange={(e) => {
                    const p = EXAM_PRESETS.find((x) => x.id === e.target.value)!;
                    setPresetId(p.id);
                    if (p.id !== "custom") {
                      setPerSection(p.perSection);
                      setMinutes(p.minutes);
                      setCombine(p.format === "self_assessment");
                    }
                  }}
                >
                  {EXAM_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} — {p.hint}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                <span className="mb-1 block font-medium">Title</span>
                <input className={input} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`${sourceLabel}${form ? ` ${form}` : ""}`} />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <label className="flex items-center gap-1.5">
                Questions per block
                <input type="number" min={5} max={60} className={`${inputBase} w-20 px-2 py-1`} value={perSection} onChange={(e) => setPerSection(Math.max(5, Math.min(60, Number(e.target.value) || 40)))} />
              </label>
              <label className="flex items-center gap-1.5">
                Minutes per block
                <input type="number" min={5} max={180} className={`${inputBase} w-20 px-2 py-1`} value={minutes} onChange={(e) => setMinutes(Math.max(5, Math.min(180, Number(e.target.value) || 60)))} />
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={combine} onChange={(e) => setCombine(e.target.checked)} /> One multi-block exam with breaks (vs separate blocks)
              </label>
            </div>
            <p className="text-xs text-app-muted">
              {included.length} question(s) → {Math.max(1, Math.ceil(included.length / perSection))} block(s) of up to {perSection}, {minutes} min each
              {combine && included.length > perSection ? ", taken in one sitting with break screens and no answers until the end" : ""}.
            </p>
            <div className="flex flex-col gap-2 text-sm">
              {totalDraftFigures > 0 && (
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={saveFigsToReservoir} onChange={(e) => setSaveFigsToReservoir(e.target.checked)} />
                  <span>
                    Save imported/extracted figures ({totalDraftFigures}) into the <strong>Media Reservoir</strong> so they&apos;re searchable across all questions &amp; future AI sets
                  </span>
                </label>
              )}
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={doTag} onChange={(e) => setDoTag(e.target.checked)} /> Also refine organ system &amp; topic with AI (optional — UWorld/AMBOSS tags are already parsed offline)
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={doExplain} onChange={(e) => setDoExplain(e.target.checked)} /> Write UWorld-style explanations now (otherwise keep verbatim / generate on demand)
                </label>
              </div>
            </div>
            {!hasKey() && (doTag || doExplain) && <p className="text-xs text-app-amber">No API key set — optional AI tagging/explanations will be skipped. Offline import works completely without AI.</p>}
            <div className="flex flex-wrap items-center gap-3">
              {saveError && <p id="import-save-error" role="alert" className="w-full rounded-lg bg-app-bad-soft p-2 text-sm text-app-bad">{saveError}</p>}
              <button
                className={btn.primary}
                onClick={() => getImportState().saved ? setConfirmCopy(true) : void save()}
                disabled={!!busy || !included.length}
                aria-describedby={saveError ? "import-save-error" : undefined}
              >
                {busy ?? (saved ? "Save another copy" : `Save ${included.length} question(s)`)}
              </button>
              {saved && (
                <span className="text-sm">
                  Saved{" "}
                  {saved.blocks.map((b, i) => (
                    <span key={b.id}>
                      {i > 0 && ", "}
                      <Link className="font-semibold text-app-accent underline" href={`/exam/?id=${encodeURIComponent(b.id)}`} prefetch={false}>
                        {b.title}
                      </Link>
                    </span>
                  ))}
                  {saved.reservoirCount > 0 && (
                    <>
                      {" · "}
                      <Link href="/media/" prefetch={false} className="font-medium text-app-good underline">
                        +{saved.reservoirCount} figure(s) in Media Reservoir
                      </Link>
                    </>
                  )}
                  {(pdfSourceRef?.docId || (tab === "pdf" && pick.docId)) && (
                    <>
                      {" · "}
                      <Link
                        href={`/pdf/?doc=${encodeURIComponent((pdfSourceRef?.docId ?? pick.docId)!)}`}
                        prefetch={false}
                        className="font-medium text-app-accent underline"
                      >
                        Open QBank PDF
                      </Link>
                    </>
                  )}
                  {" · "}
                  <Link href="/library/" prefetch={false} className="underline">
                    Library
                  </Link>
                </span>
              )}
            </div>
          </section>
        </section>
      )}

      <Modal open={confirmCopy} onClose={() => setConfirmCopy(false)} title="Save another copy?" width="max-w-sm">
        <p className="text-sm">This import is already saved. Saving again creates duplicate questions and blocks in your library.</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" className={btn.secondary} onClick={() => setConfirmCopy(false)}>Cancel</button>
          <button type="button" className={btn.primary} onClick={() => {
            setConfirmCopy(false);
            void save(true);
          }}>Save copy</button>
        </div>
      </Modal>

      <Modal open={!!cropFor} onClose={() => setCropFor(null)} title="Crop figure" width="max-w-4xl">
        {cropFor && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {sources.some((s) => s.dataUrl) && (
                <select className={inputBase} value={cropFor.source} onChange={(e) => setCropFor({ ...cropFor, source: Number(e.target.value) })} aria-label="Source image">
                  {(!sources[cropFor.source]?.dataUrl || cropFor.source < 0) && <option value={-1}>Choose…</option>}
                  {sources.map((s, i) =>
                    s.dataUrl ? (
                      <option key={i} value={i}>
                        {s.label}
                      </option>
                    ) : null,
                  )}
                </select>
              )}
              {pick.docId && (
                <>
                  <label className="flex items-center gap-1.5">
                    PDF page
                    <input type="number" min={1} className={`${inputBase} w-20 px-2 py-1`} value={figPage} onChange={(e) => setFigPage(Number(e.target.value) || 1)} />
                  </label>
                  <button
                    className={btn.secondary}
                    onClick={async () => {
                      const i = await addPageAsSource(figPage);
                      if (i !== null) {
                        setCropBox(undefined);
                        setCropFor((c) => (c ? { ...c, source: i } : c));
                      }
                    }}
                  >
                    Show page
                  </button>
                </>
              )}
            </div>
            {sources[cropFor.source]?.dataUrl ? (
              <CropEditor key={cropFor.source} src={sources[cropFor.source].dataUrl} box={cropBox} onChange={setCropBox} />
            ) : (
              <p className="text-sm text-app-muted">Pick the page that shows the figure (or enter a PDF page number and click Show page).</p>
            )}
            <div className="flex justify-end gap-2">
              <button className={btn.secondary} onClick={() => setCropFor(null)}>
                Cancel
              </button>
              <button className={btn.primary} disabled={!cropBox} onClick={() => void saveCrop()}>
                Save figure
              </button>
            </div>
          </div>
        )}
      </Modal>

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
          patch(pickerDraft, (d) => ({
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
