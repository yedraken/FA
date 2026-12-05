"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { CropEditor } from "@/components/import/CropEditor";
import { ImageDropzone, type PastedImage } from "@/components/ingestion/ImageDropzone";
import { PdfRangePicker, type PdfPick } from "@/components/ingestion/PdfRangePicker";
import { MediaPickerModal, type PickedFigure } from "@/components/media/MediaPickerModal";
import { MedicalGraph } from "@/components/simulator/MedicalGraph";
import { Modal } from "@/components/ui/Modal";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { hasKey } from "@/lib/ai/client";
import type { ImagePart } from "@/lib/ai/providers";
import { coerceSystem } from "@/lib/ai/schemas";
import { putMany, putOne, saveBlockWithQuestions } from "@/lib/db/qbankDb";
import { useExam } from "@/lib/exam";
import { EXAM_PRESETS, makeSections } from "@/lib/examSections";
import { explainImported, mergeAcrossBoundary, tagQuestions, transcribeImages, visionAvailable } from "@/lib/import/aiImport";
import { buildImported, importedBlock, toDraft, validateDraft, type DraftFigure, type DraftQuestion } from "@/lib/import/build";
import { cropDataUrl, type BBox } from "@/lib/import/figures";
import { applyAnswerKey, parseAnswerKey, parseDocument, type ParsedQuestion } from "@/lib/import/parseText";
import { defaultBlindedCaption, newMediaId, normalizeTags, saveMedia } from "@/lib/media/reservoir";
import { getPageTexts, getPdfDoc, takeSelection } from "@/lib/pdf/pdfLibrary";
import { extractPdfPageImages, filterExtractedPdfImages, getPageText, openPdf, renderPagePng, type ExtractedPdfImage } from "@/lib/pdf/pdfProcessor";
import { extractPdfWithXberg } from "@/lib/pdf/xbergClient";
import { EXAM_LABELS, IMPORT_SOURCE_LABELS, type Asset, type ImportSourceKind, type MediaItem, type Question, type SourceRef } from "@/lib/types";
import { LETTERS, uid } from "@/lib/util/id";
import { formatSourceRefLabel } from "@/lib/util/sourceRef";

type Tab = "text" | "pdf" | "images";
interface SourceImage {
  dataUrl: string;
  label: string;
}

function toPart(dataUrl: string): ImagePart {
  const m = dataUrl.match(/^data:(image\/[a-z+]+);base64,(.*)$/);
  return { mimeType: m?.[1] ?? "image/png", base64: m?.[2] ?? "" };
}

const SOURCE_ORDER: ImportSourceKind[] = ["nbme_sa", "free120", "nbme_cms", "uworld", "amboss", "other"];

export default function ImportPage() {
  const exam = useExam();
  const [source, setSource] = useState<ImportSourceKind>("nbme_sa");
  const [form, setForm] = useState("");
  const [tab, setTab] = useState<Tab>("pdf");
  const [text, setText] = useState("");
  const [pick, setPick] = useState<PdfPick>({ docId: null, pages: [], vision: false });
  useEffect(() => {
    const sel = takeSelection();
    if (sel) {
      setTab("pdf");
      setPick((prev) => ({ ...prev, docId: sel.docId, pages: sel.pages }));
    }
  }, []);
  const [shots, setShots] = useState<PastedImage[]>([]);
  const [keyText, setKeyText] = useState("");

  const [sources, setSources] = useState<SourceImage[]>([]);
  const [drafts, setDrafts] = useState<DraftQuestion[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [cropFor, setCropFor] = useState<{ draft: string; figure?: string; source: number } | null>(null);
  const [pickerDraft, setPickerDraft] = useState<string | null>(null);
  const [cropBox, setCropBox] = useState<BBox | undefined>();
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [figPage, setFigPage] = useState(1);
  const [pdfSourceRef, setPdfSourceRef] = useState<SourceRef | undefined>();
  const [pdfPageOffset, setPdfPageOffset] = useState(0);
  const [extractPdfFigs, setExtractPdfFigs] = useState(true);
  const [saveFigsToReservoir, setSaveFigsToReservoir] = useState(true);
  const [extractedFigCount, setExtractedFigCount] = useState(0);
  const sourcesRef = useRef<SourceImage[]>([]);
  sourcesRef.current = sources;

  const [presetId, setPresetId] = useState("nbme");
  const preset = EXAM_PRESETS.find((p) => p.id === presetId)!;
  const [perSection, setPerSection] = useState(preset.perSection);
  const [minutes, setMinutes] = useState(preset.minutes);
  const [combine, setCombine] = useState(true);
  const [title, setTitle] = useState("");
  const [doTag, setDoTag] = useState(false);
  const [doExplain, setDoExplain] = useState(false);
  const [saved, setSaved] = useState<{ blocks: { id: string; title: string }[]; reservoirCount: number } | null>(null);

  const included = drafts.filter((d) => d.include);
  const withIssues = included.filter((d) => validateDraft(d).length > 0).length;
  const missingKey = included.filter((d) => !d.correct).length;
  const totalDraftFigures = included.reduce((sum, d) => sum + d.figures.length, 0);

  const sourceLabel = IMPORT_SOURCE_LABELS[source];

  // ---------- Parsing ----------
  const finishParse = async (
    parsed: (ParsedQuestion & { partial?: boolean })[],
    imgs: SourceImage[],
    extractedPdfImages?: { docName: string; images: ExtractedPdfImage[] },
  ) => {
    const keyed = keyText.trim() ? applyAnswerKey(parsed, parseAnswerKey(keyText)) : parsed;
    const ds = keyed.map((p) => toDraft(p as ParsedQuestion & { partial?: boolean }));
    // auto-crop AI-detected figures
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
    }
    // Map offline-extracted PDF images onto the questions spanning their page
    let attachedCount = 0;
    if (extractedPdfImages && extractedPdfImages.images.length > 0 && ds.length > 0) {
      for (const img of extractedPdfImages.images) {
        let target = ds.find(
          (d) =>
            d.sourcePage != null &&
            img.page >= d.sourcePage &&
            img.page <= (d.endPage ?? d.sourcePage),
        );
        if (!target) {
          // Fallback: nearest question that started on or before this page
          const before = ds.filter((d) => d.sourcePage != null && d.sourcePage <= img.page);
          target = before[before.length - 1] ?? (ds.length === 1 ? ds[0] : undefined);
        }
        if (target) {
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
      }
    }
    setExtractedFigCount(attachedCount);
    setSources(imgs);
    setDrafts(ds);
    setSaved(null);
    if (!ds.length) setErr("No questions were found. For PDFs without selectable text (scans/screenshots) use “Vision mode”.");
  };

  const parse = async () => {
    setErr(null);
    setExtractedFigCount(0);
    setBusy("Reading…");
    try {
      if (tab === "text") {
        setPdfSourceRef(undefined);
        setPdfPageOffset(0);
        const { questions } = parseDocument(text, keyText);
        await finishParse(questions, []);
      } else if (tab === "pdf") {
        if (!pick.docId || !pick.pages.length) throw new Error("Choose a PDF and pages first.");
        const doc = await getPdfDoc(pick.docId);
        if (!doc) throw new Error("PDF not found.");
        const firstPg = pick.pages[0] ?? 1;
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
        const pdf = await openPdf(doc.id, doc.blob);
        const runPdfVision = async (statusPrefix = "Reading") => {
          if (!hasKey()) {
            openSettings();
            throw new Error("Add an API key to read scanned or complex PDF pages with Vision mode.");
          }
          if (!visionAvailable()) throw new Error("The selected provider can't read images. Pick a vision provider (Gemini, OpenAI, Anthropic, DeepSeek…) in Settings, or turn off “Vision mode”.");
          const imgs: SourceImage[] = [];
          const all: (ParsedQuestion & { partial?: boolean })[] = [];
          for (let i = 0; i < pick.pages.length; i += 2) {
            const pages = pick.pages.slice(i, i + 2);
            setBusy(`${statusPrefix} pages ${pages[0]}–${pages[pages.length - 1]} with Vision (${Math.min(i + 2, pick.pages.length)}/${pick.pages.length})…`);
            const offset = imgs.length;
            for (const p of pages) imgs.push({ dataUrl: `data:image/png;base64,${await renderPagePng(pdf, p, 1500)}`, label: `Page ${p}` });
            all.push(...(await transcribeImages(imgs.slice(offset).map((x) => toPart(x.dataUrl)), offset, pages[0])));
          }
          await finishParse(mergeAcrossBoundary(all), imgs);
        };
        if (pick.vision) {
          await runPdfVision("Reading");
        } else {
          const stored = await getPageTexts(doc.id, pick.pages);
          const byPage = new Map(stored.map((t) => [t.page, t.text]));
          const missingAny = pick.pages.some((p) => !byPage.has(p) || !(byPage.get(p) ?? "").trim());
          if (missingAny) {
            setBusy("Extracting PDF text with Xberg…");
            const xb = await extractPdfWithXberg(doc.blob, doc.name);
            if (xb && xb.pages.length > 0) {
              for (const xp of xb.pages) {
                if (xp.text.trim() && !(byPage.get(xp.page) ?? "").trim()) {
                  byPage.set(xp.page, xp.text);
                }
              }
            }
          }
          const parts: string[] = [];
          for (const p of pick.pages) {
            const pageText = byPage.get(p) ?? (await getPageText(pdf, p));
            parts.push(`[PDF page ${p}]\n${pageText}`);
          }
          const raw = parts.join("\n");
          const sparseText = raw.replace(/\[PDF page \d+\]/g, "").replace(/\s/g, "").length < 50 * pick.pages.length * 0.2;
          if (sparseText) {
            // Try Xberg with OCR if available before falling back to paid AI Vision
            setBusy("Sparse text detected — trying local Xberg OCR…");
            const xbOcr = await extractPdfWithXberg(doc.blob, doc.name, { ocr: true });
            const ocrParts =
              xbOcr && xbOcr.pages.length > 0
                ? pick.pages.map((p) => `[PDF page ${p}]\n${xbOcr.pages.find((x) => x.page === p)?.text ?? ""}`)
                : [];
            const ocrRaw = ocrParts.join("\n");
            const ocrUsable = ocrRaw.replace(/\[PDF page \d+\]/g, "").replace(/\s/g, "").length >= 50 * pick.pages.length * 0.2;
            if (ocrUsable) {
              const { questions } = parseDocument(ocrRaw, keyText);
              if (questions.length > 0) {
                await finishParse(questions, []);
                return;
              }
            }
            if (hasKey() && visionAvailable()) {
              await runPdfVision("Scanned PDF detected — Vision reading");
            } else {
              throw new Error("These pages have almost no selectable text (scanned or image-only). Add an API key or tick “Vision mode” to transcribe them.");
            }
          } else {
            const { questions } = parseDocument(raw, keyText);
            if (!questions.length && hasKey() && visionAvailable()) {
              await runPdfVision("Auto-switching to Vision mode for");
            } else {
              let extractedImages: ExtractedPdfImage[] = [];
              if (extractPdfFigs && questions.length > 0) {
                const rawImgs: ExtractedPdfImage[] = [];
                for (let i = 0; i < pick.pages.length; i++) {
                  const p = pick.pages[i];
                  setBusy(`Extracting embedded figures from PDF page ${p} (${i + 1}/${pick.pages.length})…`);
                  try {
                    const found = await extractPdfPageImages(pdf, p);
                    rawImgs.push(...found);
                  } catch {
                    /* skip unreadable image objects on this page */
                  }
                }
                extractedImages = filterExtractedPdfImages(rawImgs, pick.pages.length);
              }
              await finishParse(questions, [], { docName: doc.name, images: extractedImages });
            }
          }
        }
      } else {
        setPdfSourceRef(undefined);
        setPdfPageOffset(0);
        if (!shots.length) throw new Error("Paste or drop screenshots first.");
        if (!hasKey()) {
          openSettings();
          throw new Error("Screenshots are read by your AI model — add an API key first.");
        }
        if (!visionAvailable()) throw new Error("The selected model can't read images. Pick a vision model (Gemini, OpenAI, Anthropic…) in Settings.");
        const imgs = shots.map((s, i) => ({ dataUrl: s.dataUrl, label: s.name || `Screenshot ${i + 1}` }));
        const all: (ParsedQuestion & { partial?: boolean })[] = [];
        for (let i = 0; i < imgs.length; i += 2) {
          setBusy(`Transcribing screenshots ${i + 1}–${Math.min(i + 2, imgs.length)} of ${imgs.length}…`);
          all.push(...(await transcribeImages(imgs.slice(i, i + 2).map((x) => toPart(x.dataUrl)), i)));
        }
        await finishParse(mergeAcrossBoundary(all), imgs);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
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
        stem: [a.stem, a.leadIn, b.stem].filter(Boolean).join("\n\n"),
        leadIn: b.leadIn || a.leadIn,
        choices: b.choices.length ? b.choices : a.choices,
        correct: b.correct ?? a.correct,
        explanation: [a.explanation, b.explanation].filter(Boolean).join("\n\n") || undefined,
        figures: [...a.figures, ...b.figures],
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
    if (!src) return;
    const crop = await cropDataUrl(src.dataUrl, cropBox);
    patch(cropFor.draft, (d) => {
      if (cropFor.figure) return { ...d, figures: d.figures.map((f) => (f.id === cropFor.figure ? { ...f, bbox: cropBox, sourceIndex: cropFor.source, ...crop } : f)) };
      const f: DraftFigure = { id: uid("f_"), sourceIndex: cropFor.source, bbox: cropBox, ...crop };
      return { ...d, figures: [...d.figures, f] };
    });
    setCropFor(null);
  };

  // ---------- Save ----------
  const save = async () => {
    setErr(null);
    const list = drafts.filter((d) => d.include && d.choices.length >= 2 && d.correct);
    if (!list.length) {
      setErr("Nothing to save — each question needs options and an answer key.");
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
    const out: { id: string; title: string }[] = [];
    const allQs: Question[] = [];
    let reservoirCount = 0;
    try {
      setBusy("Saving…");
      const groups: { title: string; drafts: DraftQuestion[]; multi: boolean }[] = [];
      if (combine && list.length > perSection) groups.push({ title: baseTitle, drafts: list, multi: true });
      else
        for (let i = 0; i < list.length; i += perSection)
          groups.push({ title: list.length > perSection ? `${baseTitle} · Block ${i / perSection + 1}` : baseTitle, drafts: list.slice(i, i + perSection), multi: false });
      for (const g of groups) {
        const blockId = uid("blk");
        const { questions, assets, mediaItems } = buildImported(g.drafts, meta, blockId);
        const sections = makeSections(
          questions.map((q) => q.id),
          perSection,
          minutes,
          g.multi ? 16 : 1,
        );
        const b = importedBlock(meta, g.title, questions, sections, blockId, g.multi ? preset.breakMinutes ?? 45 : undefined);
        b.settings.mode = g.multi || source.startsWith("nbme") || source === "free120" ? "timed" : "tutor";
        if (assets.length) await putMany("assets", assets as Asset[]);
        if (mediaItems.length) {
          await putMany("media", mediaItems);
          reservoirCount += mediaItems.length;
        }
        await saveBlockWithQuestions(b, questions);
        out.push({ id: blockId, title: g.title });
        allQs.push(...questions);
      }
      setSaved({ blocks: out, reservoirCount });
      if (doTag && hasKey()) {
        setBusy(`Tagging systems & topics with AI (0/${allQs.length})…`);
        const tagged = await tagQuestions(allQs, exam, (n) => setBusy(`Tagging systems & topics with AI (${n}/${allQs.length})…`));
        await putMany("questions", tagged);
        allQs.splice(0, allQs.length, ...tagged);
      }
      if (doExplain && hasKey()) {
        for (let i = 0; i < allQs.length; i++) {
          setBusy(`Writing UWorld-style explanations (${i + 1}/${allQs.length})…`);
          try {
            const { explanation, keyNote } = await explainImported(allQs[i]);
            await putOne("questions", { ...allQs[i], explanation, explanationStatus: "generated", keyNote });
          } catch {
            /* explanation can be written later from review */
          }
        }
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const shown = useMemo(() => (onlyIssues ? drafts.filter((d) => validateDraft(d).length) : drafts), [drafts, onlyIssues]);

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header>
        <h1 className="text-2xl font-bold">Import questions</h1>
        <p className="text-sm text-app-muted">
          Bring in NBME self-assessments, Free 120, shelf forms, UWorld, AMBOSS or any similar-style questions from PDFs, screenshots or pasted text, then take them in the
          exam simulator ({EXAM_LABELS[exam]}). Text PDFs are parsed on your device for free; scans and screenshots are read by your AI model.
        </p>
        <p className="mt-1 text-xs text-app-muted">
          Only import material you have access to. Imported questions stay on this device (and in backups you export) — nothing is uploaded except the pages you send to your
          own AI provider for reading.
        </p>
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
          <div className="space-y-2.5">
            <PdfRangePicker value={pick} onChange={setPick} what="a question PDF (UWorld Q&A, AMBOSS, NBME form…)" autoSelectAllMax={120} />
            {!pick.vision && (
              <label className="flex items-start gap-2 rounded-lg border border-app-border bg-app-bg/50 px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  checked={extractPdfFigs}
                  onChange={(e) => setExtractPdfFigs(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-medium">Extract embedded PDF figures automatically</span>{" "}
                  <span className="rounded bg-app-good-soft px-1.5 py-0.5 text-[11px] font-semibold text-app-good">$0 · Offline</span>
                  <span className="mt-0.5 block text-xs text-app-muted">
                    Pulls clinical images, ECGs, pathology photos, and charts directly out of UWorld/AMBOSS/NBME PDFs, filters out watermarks &amp; logos, attaches them to matching questions, and can save them to your Media Reservoir.
                  </span>
                </span>
              </label>
            )}
            <p className="text-xs text-app-muted">
              Digital UWorld/AMBOSS/NBME PDFs parse offline at $0 (with embedded images). If a PDF is scanned or can&apos;t be parsed as text, Vision mode kicks in automatically when an API key is set — or tick Vision mode above to force AI page reading.
            </p>
          </div>
        )}
        {tab === "images" && (
          <div>
            <ImageDropzone images={shots} onChange={setShots} active={tab === "images"} />
            <p className="mt-2 text-xs text-app-muted">
              Paste (Ctrl+V) or drop question screenshots in order. UWorld/AMBOSS review screens work too — the correct answer and explanation are captured when visible.
              Highlights, strike-throughs and toolbars are ignored.
            </p>
          </div>
        )}
        {tab === "text" && (
          <textarea className={`${input} h-56 font-mono text-xs`} value={text} onChange={(e) => setText(e.target.value)} placeholder={"1. A 45-year-old man…\nWhich of the following…?\nA. …\nB. …\n\nAnswer: B"} />
        )}

        <details className="text-sm" open={!!keyText}>
          <summary className="cursor-pointer font-medium">Answer key (optional)</summary>
          <textarea className={`${input} mt-2 h-20 font-mono text-xs`} value={keyText} onChange={(e) => setKeyText(e.target.value)} placeholder={"1:C 2:A 3:E …  or one per line: 1. C"} />
          <p className="mt-1 text-xs text-app-muted">An “Answer Key” page at the end of a PDF (or UWorld/AMBOSS ✓ markers) is detected automatically. Keys here override it.</p>
        </details>

        <div className="flex flex-wrap items-center gap-3">
          <button className={btn.primary} onClick={() => void parse()} disabled={!!busy}>
            {busy ?? "Find questions"}
          </button>
          {err && <span className="text-sm text-app-bad">{err}</span>}
        </div>
      </section>

      {/* Step 2: review */}
      {drafts.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-semibold">Review {drafts.length} question(s)</h2>
            <span className="text-sm text-app-muted">
              {included.length} included · {withIssues} need attention · {missingKey} without key
              {extractedFigCount > 0 ? ` · ${extractedFigCount} PDF figure(s) extracted` : ""}
            </span>
            <label className="ml-auto flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} /> Show only questions with issues
            </label>
          </div>
          <p className="text-xs text-app-muted">Check against the original — parsing is good, not perfect. Fix wording, options and the key here; nothing is saved until you press Save.</p>

          {shown.map((d) => {
            const issues = validateDraft(d);
            const pos = drafts.indexOf(d);
            return (
              <article key={d.key} className={`${card} p-4 ${d.include ? "" : "opacity-55"}`}>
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
                  <span className="ml-auto flex gap-1">
                    {pos > 0 && (
                      <button className={btn.ghost} onClick={() => mergeUp(d.key)} title="Merge into the previous question (split across pages)">
                        Merge ↑
                      </button>
                    )}
                    <button className={btn.ghost} onClick={() => setDrafts((ds) => ds.filter((x) => x.key !== d.key))}>
                      Delete
                    </button>
                  </span>
                </div>
                <textarea className={`${input} h-28 text-sm`} value={d.stem} onChange={(e) => patch(d.key, (x) => ({ ...x, stem: e.target.value }))} aria-label="Stem" />
                <input className={`${input} mt-2 text-sm font-semibold`} value={d.leadIn} onChange={(e) => patch(d.key, (x) => ({ ...x, leadIn: e.target.value }))} aria-label="Lead-in" placeholder="Lead-in question" />
                <div className="mt-2 space-y-1">
                  {d.choices.map((c, ci) => (
                    <div key={ci} className="flex items-center gap-2">
                      <label className="flex w-12 shrink-0 items-center gap-1 text-sm font-semibold" title="Mark as correct">
                        <input type="radio" name={`key-${d.key}`} checked={d.correct === c.id} onChange={() => patch(d.key, (x) => ({ ...x, correct: c.id }))} />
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
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {f.mediaId ? (
                          <span className="rounded bg-app-good-soft px-1.5 py-0.5 text-[10px] font-semibold text-app-good">✓ In Reservoir</span>
                        ) : f.dataUrl ? (
                          <button type="button" className={btn.ghost} onClick={() => void saveFigureToReservoir(d, f)}>
                            + Reservoir
                          </button>
                        ) : null}
                        {sources[f.sourceIndex] && (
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
              <button className={btn.primary} onClick={() => void save()} disabled={!!busy || !included.length}>
                {busy ?? `Save ${included.length} question(s)`}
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

      <Modal open={!!cropFor} onClose={() => setCropFor(null)} title="Crop figure" width="max-w-4xl">
        {cropFor && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {sources.length > 0 && (
                <select className={inputBase} value={cropFor.source} onChange={(e) => setCropFor({ ...cropFor, source: Number(e.target.value) })} aria-label="Source image">
                  {cropFor.source < 0 && <option value={-1}>Choose…</option>}
                  {sources.map((s, i) => (
                    <option key={i} value={i}>
                      {s.label}
                    </option>
                  ))}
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
            {sources[cropFor.source] ? (
              <CropEditor key={cropFor.source} src={sources[cropFor.source].dataUrl} box={cropBox} onChange={setCropBox} />
            ) : (
              <p className="text-sm text-app-muted">Pick the page that shows the figure.</p>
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
