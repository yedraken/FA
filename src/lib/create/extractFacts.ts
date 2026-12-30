/**
 * Stage 1 of Create: turn sources into testable facts.
 *
 * - extractFacts: pasted notes, one PDF (page text, with Vision for pages whose text is missing or jumbled),
 *   several PDFs at once, and screenshots are cut into chunks; each chunk goes to the helper model in parallel.
 *   The facts are merged with any kept by hand, tagged with where they came from, and the source is saved.
 * - planTopicFacts: "Topic only" — the model lists the facts to test from its own knowledge.
 *
 * Starting either cancels the other. Progress goes to the Create session and the background-jobs list.
 */
import type { PastedImage } from "@/components/ingestion/ImageDropzone";
import type { PdfPick } from "@/components/ingestion/PdfRangePicker";
import type { SourceSnippet } from "@/components/ingestion/SourceTray";
import { activeVision, helperAiConfig, imageAiConfig } from "@/lib/ai/client";
import { aiParallelism, type ImagePart } from "@/lib/ai/providers";
import { mergeFacts } from "@/lib/ai/schemas";
import { extract as runExtract, extractionChunkSize, topicPlan } from "@/lib/ai/service";
import { putOne } from "@/lib/db/qbankDb";
import { startImportLog } from "@/lib/import/importLog";
import { getCreateRuntime, getCreateState, upsertBackgroundJob } from "@/lib/jobs/jobStore";
import { getPageTexts, getPdfDoc, type MultiPdfSelectionItem } from "@/lib/pdf/pdfLibrary";
import { pageQualityOf } from "@/lib/pdf/pageQuality";
import { openPdf, renderPagePng } from "@/lib/pdf/pdfProcessor";
import { extractPdfWithXberg } from "@/lib/pdf/xbergClient";
import type { Discipline, Exam, Source } from "@/lib/types";
import { chunkText, mapLimit } from "@/lib/util/async";
import { uid } from "@/lib/util/id";
import { enrichExtractedFacts, formatSourceRefLabel, type PdfEnrichContext } from "@/lib/util/sourceRef";
import { getCachedFactsForPages, putCachedFactsForPages } from "./factCache";
import { setBlockTitle, setExtractErrors, setExtracting, setFacts, setSettings, setSourceId, setSourceTitle } from "./session";

/** PDF pages sent to the vision model per call. */
const VISION_PAGES_PER_CALL = 2;

function dataUrlToPart(dataUrl: string): ImagePart {
  const m = dataUrl.match(/^data:(image\/[a-z+]+);base64,(.*)$/);
  return { mimeType: m?.[1] ?? "image/png", base64: m?.[2] ?? "" };
}

export async function planTopicFacts({ topic, exam, topicDiscipline }: { topic: string; exam: Exam; topicDiscipline: Discipline | "" }): Promise<void> {
  const step2 = exam === "step2ck";
  if (!topic.trim()) return;
  const rt = getCreateRuntime();
  rt.extractAbortCtrl?.abort();
  const ctrl = new AbortController();
  rt.extractAbortCtrl = ctrl;
  setExtractErrors([]);
  setExtracting({ done: 0, total: 1 });
  upsertBackgroundJob({
    id: "create",
    kind: "create",
    title: "Drafting testable facts",
    detail: topic.slice(0, 48),
    status: "running",
    href: "/create/",
  });
  try {
    const r = await topicPlan(topic, exam, topicDiscipline || undefined, ctrl.signal);
    if (ctrl.signal.aborted) return;
    const merged = mergeFacts([getCreateState().facts, r.facts]);
    setFacts(merged);
    const title = getCreateState().sourceTitle || r.sourceTitle || topic.slice(0, 80);
    setSourceTitle(title);
    if (!getCreateState().blockTitle) setBlockTitle(title);
    if (step2 && topicDiscipline) setSettings((s) => ({ ...s, step2: { ...s.step2!, discipline: topicDiscipline } }));
    upsertBackgroundJob({
      id: "create",
      kind: "create",
      title: "Facts ready",
      detail: `${merged.length} testable fact(s) drafted`,
      status: "done",
      href: "/create/",
    });
  } catch (e) {
    if (!ctrl.signal.aborted && (e as Error).name !== "AbortError") {
      setExtractErrors([(e as Error).message]);
      upsertBackgroundJob({ id: "create", kind: "create", title: "Extraction failed", detail: (e as Error).message, status: "error", href: "/create/" });
    }
  } finally {
    if (rt.extractAbortCtrl === ctrl) rt.extractAbortCtrl = null;
    setExtracting(null);
  }
}

export interface ExtractInput {
  exam: Exam;
  /** All pasted snippets combined. */
  text: string;
  snippets: SourceSnippet[];
  pdfMode: "multi" | "single";
  multiPdfSelection: MultiPdfSelectionItem[];
  multiPdfPageCount: number;
  /** Multi-PDF: read pages whose text isn't clean as images. */
  autoVisionTables: boolean;
  pdfPick: PdfPick;
  images: PastedImage[];
  sourceTitle: string;
}

export async function extractFacts(input: ExtractInput): Promise<void> {
  const { exam, text, snippets, pdfMode, multiPdfSelection, multiPdfPageCount, autoVisionTables, pdfPick, images, sourceTitle } = input;
  const rt = getCreateRuntime();
  rt.extractAbortCtrl?.abort();
  const ctrl = new AbortController();
  rt.extractAbortCtrl = ctrl;
  setExtractErrors([]);
  const nextSourceId = uid("src");
  const jobs: { text: string; images: ImagePart[]; label: string; pdfMeta?: PdfEnrichContext }[] = [];
  const pastedText = text.trim();
  let pdfText = "";
  const visionTexts: string[] = [];
  let pdfMetaForText: PdfEnrichContext | undefined;
  const pdfNotes: string[] = [];

  // Multi-PDF topic synthesis: combine selected pages across multiple indexed PDFs
  if (pdfMode === "multi" && multiPdfSelection.length > 0) {
    const providerSupportsVision = activeVision();
    const multiTextParts: string[] = [];
    for (const item of multiPdfSelection) {
      if (!item.pages.length) continue;
      const doc = await getPdfDoc(item.docId);
      if (!doc) continue;
      const pageTexts = await getPageTexts(doc.id, item.pages);
      const pageTextMap = new Map(pageTexts.map((pt) => [pt.page, pt.text]));
      const shortName = doc.name.replace(/\.pdf$/i, "");
      const visionPages =
        autoVisionTables && providerSupportsVision
          ? item.pages.filter((p) => {
              const rec = pageTexts.find((pt) => pt.page === p);
              return !rec || (rec.textSource !== "ai" && rec.textSource !== "user" && pageQualityOf(rec).quality !== "good");
            })
          : [];
      const textPages = item.pages.filter((p) => !visionPages.includes(p));
      pdfNotes.push(
        `Multi-PDF "${doc.name}": ${textPages.length} text page(s), ${visionPages.length} Vision table/diagram page(s)`,
      );
      if (visionPages.length) {
        const pdf = await openPdf(doc.id, doc.blob);
        for (let i = 0; i < visionPages.length; i += VISION_PAGES_PER_CALL) {
          const group = visionPages.slice(i, i + VISION_PAGES_PER_CALL);
          const imgs = await Promise.all(group.map(async (p) => ({ mimeType: "image/png", base64: await renderPagePng(pdf, p) })));
          const t = pageTexts
            .filter((pt) => group.includes(pt.page))
            .map((pt) => `[${shortName} · p.${pt.page}]\n${pt.text}`)
            .join("\n\n");
          if (t.trim()) visionTexts.push(t);
          jobs.push({
            text: t,
            images: imgs,
            label: `${shortName} pp. ${group.join(", ")} (Vision table/diagram read)`,
            pdfMeta: {
              docId: doc.id,
              docName: doc.name,
              pages: group,
              pageCount: doc.pageCount,
              pageOffset: doc.pageOffset ?? 0,
              pageTextMap,
            },
          });
        }
      }
      if (textPages.length) {
        const joined = pageTexts
          .filter((pt) => textPages.includes(pt.page))
          .map((pt) => `[${shortName} · p.${pt.page}]\n${pt.text}`)
          .join("\n\n");
        if (joined.trim()) {
          multiTextParts.push(joined);
          if (!pdfMetaForText) {
            pdfMetaForText = {
              docId: doc.id,
              docName: doc.name,
              pages: textPages,
              pageCount: doc.pageCount,
              pageOffset: doc.pageOffset ?? 0,
              pageTextMap,
            };
          }
        }
      }
    }
    if (multiTextParts.length) {
      pdfText = multiTextParts.join("\n\n");
    }
    if (!sourceTitle && multiPdfSelection.length) {
      setSourceTitle(
        multiPdfSelection.length === 1
          ? `${multiPdfSelection[0].docName.replace(/\.pdf$/i, "")} (${multiPdfPageCount}p)`
          : `${multiPdfSelection.length} PDFs synthesized (${multiPdfPageCount} pages)`,
      );
    }
  } else if (pdfPick.docId && pdfPick.pages.length) {
    const doc = await getPdfDoc(pdfPick.docId);
    if (doc) {
      let pageTexts = await getPageTexts(doc.id, pdfPick.pages);
      const pageTextMap = new Map(pageTexts.map((pt) => [pt.page, pt.text]));
      if (pdfPick.pages.some((p) => !(pageTextMap.get(p) ?? "").trim())) {
        const xb = await extractPdfWithXberg(doc.blob, doc.name);
        if (xb && xb.pages.length > 0) {
          for (const xp of xb.pages) {
            if (xp.text.trim() && !(pageTextMap.get(xp.page) ?? "").trim()) {
              pageTextMap.set(xp.page, xp.text);
            }
          }
          pageTexts = pdfPick.pages.map((p) => ({
            id: `${doc.id}:${p}`,
            docId: doc.id,
            page: p,
            text: pageTextMap.get(p) ?? "",
          }));
        }
      }
      const rawPdfText = pageTexts.map((pt) => `[PDF page ${pt.page}]\n${pt.text}`).join("\n\n");
      const hasSelectableText = rawPdfText.replace(/\[PDF page \d+\]/g, "").trim().length > 0;
      // Model-aware: e.g. DeepSeek only reads images on deepseek-flash. A text-only model falls back to page text
      // instead of failing every call.
      const providerSupportsVision = activeVision();
      const useVision = providerSupportsVision && (pdfPick.vision || !hasSelectableText);
      // Smart mix: pages whose extracted text is jumbled or missing (and not already fixed by AI or by you)
      // are read from their image; clean pages stay as cheap text.
      const weakPages =
        providerSupportsVision && !useVision
          ? pdfPick.pages.filter((p) => {
              const rec = pageTexts.find((pt) => pt.page === p);
              return !rec || (rec.textSource !== "ai" && rec.textSource !== "user" && pageQualityOf(rec).quality !== "good");
            })
          : [];
      const visionPages = useVision ? pdfPick.pages : weakPages;
      const textPages = pdfPick.pages.filter((p) => !visionPages.includes(p));
      pdfNotes.push(
        `PDF "${doc.name}": page text from ${doc.textEngine === "xberg" ? "Xberg" : doc.textEngine === "pdfjs" ? "pdf.js (Xberg wasn't available when this PDF was indexed — re-index it in the PDF library to use Xberg)" : "the PDF library"}`,
        ...pdfPick.pages.map((p) => {
          const rec = pageTexts.find((pt) => pt.page === p);
          const qual = rec ? pageQualityOf(rec) : null;
          return `  p.${p}: ${rec ? `${rec.text.length} chars, quality ${qual?.quality}${rec.textSource && rec.textSource !== "extracted" ? ` (fixed by ${rec.textSource})` : ""}` : "no text"} → ${visionPages.includes(p) ? `sent as an IMAGE${useVision ? (pdfPick.vision ? " (Vision mode on)" : " (no text)") : " (text quality not good)"}` : "sent as text"}`;
        }),
      );

      if (visionPages.length) {
        const pdf = await openPdf(doc.id, doc.blob);
        for (let i = 0; i < visionPages.length; i += VISION_PAGES_PER_CALL) {
          const group = visionPages.slice(i, i + VISION_PAGES_PER_CALL);
          const imgs = await Promise.all(group.map(async (p) => ({ mimeType: "image/png", base64: await renderPagePng(pdf, p) })));
          const t = pageTexts
            .filter((pt) => group.includes(pt.page))
            .map((pt) => `[PDF page ${pt.page}]\n${pt.text}`)
            .join("\n\n");
          if (t.replace(/\[PDF page \d+\]/g, "").trim()) visionTexts.push(t);
          jobs.push({
            text: t,
            images: imgs,
            label: `PDF pages ${group.join(", ")}${useVision ? "" : " (read from image — extracted text was jumbled)"}`,
            pdfMeta: {
              docId: doc.id,
              docName: doc.name,
              pages: group,
              pageCount: doc.pageCount,
              pageOffset: doc.pageOffset ?? 0,
              pageTextMap,
            },
          });
        }
      }
      if (textPages.length) {
        if (!hasSelectableText) {
          setExtractErrors(["The selected pages have no extractable text (scanned PDF) and the current provider is text-only. Switch to a vision provider (Gemini, OpenAI, Anthropic, DeepSeek…) in Settings."]);
          return;
        }
        pdfText = pageTexts
          .filter((pt) => textPages.includes(pt.page))
          .map((pt) => `[PDF page ${pt.page}]\n${pt.text}`)
          .join("\n\n");
        pdfMetaForText = {
          docId: doc.id,
          docName: doc.name,
          pages: textPages,
          pageCount: doc.pageCount,
          pageOffset: doc.pageOffset ?? 0,
          pageTextMap,
        };
      }
      if (!sourceTitle) setSourceTitle(`${doc.name} p. ${pdfPick.pages[0]}${pdfPick.pages.length > 1 ? `–${pdfPick.pages[pdfPick.pages.length - 1]}` : ""}`);
    }
  }
  const pastedChunks = chunkText(pastedText, extractionChunkSize());
  pastedChunks.forEach((c, i) =>
    jobs.push({
      text: c,
      images: [],
      label: pastedChunks.length > 1 ? `notes part ${i + 1} of ${pastedChunks.length}` : "pasted notes",
    }),
  );
  const pdfChunks = chunkText(pdfText, extractionChunkSize());
  pdfChunks.forEach((c, i) =>
    jobs.push({
      text: c,
      images: [],
      label: pdfChunks.length > 1 ? `PDF part ${i + 1} of ${pdfChunks.length}` : "PDF pages",
      ...(pdfMetaForText ? { pdfMeta: pdfMetaForText } : {}),
    }),
  );
  for (let i = 0; i < images.length; i += 2) {
    jobs.push({ text: "", images: images.slice(i, i + 2).map((im) => dataUrlToPart(im.dataUrl)), label: `screenshots ${i + 1}–${Math.min(images.length, i + 2)}` });
  }
  if (!jobs.length) return;
  const helperCfg = helperAiConfig();
  const xlog = startImportLog(`Extract facts — ${jobs.length} chunk(s)${pdfPick.pages.length ? `, PDF pages ${pdfPick.pages.length}` : ""}`, "extract");
  {
    const reader = imageAiConfig();
    const imgJobs = jobs.filter((j) => j.images.length).length;
    xlog.info(
      `Facts by ${helperCfg.provider}/${helperCfg.model}${imgJobs ? ` · page images read by ${reader ? `${reader.provider}/${reader.model}` : "nothing"}` : ""} · ${Math.max(1, Math.min(4, aiParallelism(helperCfg.provider)))} at a time`,
      [...pdfNotes, ...jobs.map((j) => `${j.label}: ${j.text.length} chars${j.images.length ? ` + ${j.images.length} image(s)` : ""}`)].join("\n"),
    );
  }

  const savedSourceText = [pastedText, pdfText, ...visionTexts].filter(Boolean).join("\n\n");
  const firstSnippetLabel = snippets.find((x) => x.text.trim())?.label?.trim();
  setExtracting({ done: 0, total: jobs.length });
  upsertBackgroundJob({
    id: "create",
    kind: "create",
    title: "Extracting testable facts",
    detail: `0/${jobs.length} source chunks…`,
    status: "running",
    href: "/create/",
    done: 0,
    total: jobs.length,
  });
  const errors: string[] = [];
  let completed = 0;
  const results = await mapLimit(jobs, Math.max(1, Math.min(4, aiParallelism(helperCfg.provider))), async (job) => {
    if (ctrl.signal.aborted) return null;
    try {
      // Reuse previously extracted facts for unchanged PDF text pages
      if (job.pdfMeta && !job.images?.length && job.pdfMeta.pages.length > 0) {
        const pageEntries = job.pdfMeta.pages.map((p) => ({ page: p, text: job.pdfMeta!.pageTextMap.get(p) ?? "" }));
        const hit = getCachedFactsForPages(job.pdfMeta.docId, pageEntries, exam);
        if (hit.missingPages.length === 0 && hit.cachedFacts.length > 0) {
          xlog.info(`${job.label}: reused ${hit.cachedFacts.length} cached fact(s) from ${hit.cachedPages.length} page(s) (0 tokens)`);
          return {
            sourceTitle: job.pdfMeta.docName,
            facts: hit.cachedFacts,
          };
        }
      }
      const res = await runExtract({ text: job.text, images: job.images, chunkLabel: job.label || undefined }, exam, ctrl.signal);
      xlog.info(`${job.label}: ${res.facts.length} fact(s)`, res.facts.map((f) => `[${f.kind}] ${f.title}`).join("\n"));
      const fallbackLabel = getCreateState().sourceTitle || firstSnippetLabel || res.sourceTitle || job.label || "Imported material";
      const enriched = enrichExtractedFacts(res.facts, {
        pdf: job.pdfMeta,
        sourceId: savedSourceText ? nextSourceId : undefined,
        label: job.pdfMeta ? formatSourceRefLabel({ docId: job.pdfMeta.docId, docName: job.pdfMeta.docName, pdfPage: job.pdfMeta.pages[0] }) : fallbackLabel,
        rawText: job.text || undefined,
      });
      if (job.pdfMeta && enriched.length > 0) {
        putCachedFactsForPages(job.pdfMeta.docId, job.pdfMeta.pageTextMap, enriched, exam);
      }
      return {
        ...res,
        facts: enriched,
      };
    } catch (e) {
      if (!ctrl.signal.aborted && (e as Error).name !== "AbortError") {
        errors.push(`${job.label || "Extraction"}: ${(e as Error).message}`);
        xlog.error(`${job.label || "Extraction"} failed: ${(e as Error).message}`);
      }
      return null;
    } finally {
      completed++;
      setExtracting((p) => (p ? { ...p, done: p.done + 1 } : p));
      upsertBackgroundJob({
        id: "create",
        kind: "create",
        title: "Extracting testable facts",
        detail: `${completed}/${jobs.length} source chunks…`,
        status: "running",
        href: "/create/",
        done: completed,
        total: jobs.length,
      });
    }
  });
  if (rt.extractAbortCtrl === ctrl) rt.extractAbortCtrl = null;
  setExtracting(null);
  setExtractErrors(errors);
  if (ctrl.signal.aborted) {
    xlog.end("cancelled");
    return;
  }
  {
    const okN = results.filter(Boolean).length;
    const factN = results.reduce((n, r) => n + (r?.facts.length ?? 0), 0);
    xlog.end(okN ? "done" : "error", `${factN} fact(s) from ${okN}/${jobs.length} chunk(s)${errors.length ? `, ${errors.length} failed` : ""}`);
  }
  const ok = results.filter((r): r is NonNullable<typeof r> => !!r);
  if (!ok.length) {
    upsertBackgroundJob({
      id: "create",
      kind: "create",
      title: "Extraction finished with errors",
      detail: errors[0] || "No facts extracted",
      status: "error",
      href: "/create/",
    });
    return;
  }
  const merged = mergeFacts([getCreateState().facts.filter((f) => f.custom || f.sourceLabel === "Topic mode"), ...ok.map((r) => r.facts)]);
  setFacts(merged);
  const title = getCreateState().sourceTitle || ok[0].sourceTitle;
  setSourceTitle(title);
  if (!getCreateState().blockTitle) setBlockTitle(title);
  const src: Source = { id: nextSourceId, title, createdAt: Date.now(), text: savedSourceText.slice(0, 200_000), imageCount: images.length, facts: merged };
  await putOne("sources", src);
  setSourceId(src.id);
  upsertBackgroundJob({
    id: "create",
    kind: "create",
    title: "Facts extracted",
    detail: `${merged.length} testable fact(s) ready in Create`,
    status: "done",
    href: "/create/",
  });
}
