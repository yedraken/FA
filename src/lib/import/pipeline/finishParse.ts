/**
 * Last step of every import path: turns parsed questions into review drafts.
 *
 * 1. Merges pieces of the same question that arrived by different routes, then applies a typed answer key.
 * 2. Crops figures the AI boxed on page images and drops duplicate copies of the same picture.
 * 3. Attaches images extracted from the PDF (AI-matched first, then by page range) and decides for each one
 *    whether it belongs to the question or the explanation (page + position relative to the options).
 * 4. Logs a per-question summary, flags gaps in item numbering and publishes the drafts to the import session.
 */
import { defaultBlindedCaption } from "@/lib/media/reservoir";
import { extractPdfPageImages, findTextBottomOnPage, type ExtractedPdfImage } from "@/lib/pdf/pdfProcessor";
import { uid } from "@/lib/util/id";
import type { AssembledQuestion } from "../aiImport";
import { toDraft, type DraftFigure, type DraftQuestion } from "../build";
import { placeFigure, type PlacementContext } from "../figurePlacement";
import { cropDataUrl, dedupeSimilarFiguresDetailed } from "../figures";
import { applyAnswerKey, parseAnswerKey, type ParsedQuestion } from "../parseText";
import { mergeSameQuestions } from "../sameQuestion";
import { auditQuestion } from "../validate";
import type { ImportManifestDiff, UnassignedMediaItem } from "../v2/types";
import { getImportRuntime, getImportState, updateImportState } from "@/lib/jobs/jobStore";
import {
  compactPages,
  missingItemNumbers,
  reportImportJob,
  setErr,
  setExtractedFigCount,
  setImportNote,
  setSources,
  setStitchedExpCount,
  type ImportRun,
  type SourceImage,
} from "./shared";

export async function finishParse(
  run: ImportRun,
  parsed: (ParsedQuestion & { partial?: boolean; matchedImageIndices?: number[]; imageCaptions?: Record<string, string> })[],
  imgs: SourceImage[],
  extractedPdfImages?: { docName: string; images: ExtractedPdfImage[] },
  extras?: { unassignedFigures?: UnassignedMediaItem[]; comparisonDiff?: ImportManifestDiff | null },
): Promise<void> {
  const placementPdf = run.placementPdf;
  const curKeyText = getImportState().keyText;
  // Pieces of one question can arrive from different paths (text, line pointers, page images, scrolled
  // screenshots): merge them by Question Id / matching stem + options, ask the AI about borderline pairs, flag the rest.
  parsed = await mergeSameQuestions(parsed, { log: run.log, useAi: true, signal: getImportRuntime().abortCtrl?.signal ?? undefined });
  const keyed = curKeyText.trim() ? applyAnswerKey(parsed, parseAnswerKey(curKeyText)) : parsed;
  const ds = keyed.map((p) => toDraft(p as ParsedQuestion & { partial?: boolean }));
  const unassigned: UnassignedMediaItem[] = [...(extras?.unassignedFigures ?? [])];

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
    // Deduplicate ONLY confirmed perceptual-hash copies of the same picture, retaining all page references!
    if (d.figures.filter((f) => f.dataUrl).length > 1) {
      const { keptIndices, mergedFrom } = await dedupeSimilarFiguresDetailed(d.figures);
      const keep = new Set(keptIndices);
      const dropped = d.figures.length - keep.size;
      if (dropped) {
        for (const keptIdx of keptIndices) {
          const dupIdxs = mergedFrom[keptIdx] ?? [];
          if (!dupIdxs.length) continue;
          const keptFig = d.figures[keptIdx];
          const allPages = new Set<number>(keptFig.sourcePages ?? (keptFig.pdfPage != null ? [keptFig.pdfPage] : []));
          for (const di of dupIdxs) {
            const df = d.figures[di];
            if (df.pdfPage != null) allPages.add(df.pdfPage);
            for (const p of df.sourcePages ?? []) allPages.add(p);
          }
          if (allPages.size) keptFig.sourcePages = [...allPages].sort((a, b) => a - b);
        }
        d.figures = d.figures.filter((_, i) => keep.has(i));
        run.log.info(`Q${d.number ?? "?"}: ${dropped} confirmed duplicate copy/copies of the same figure merged (kept largest & retained page refs)`);
      }
    }
  }

  // Crop any unassigned figures that have a source screenshot & bbox so they preview cleanly in the tray
  for (const u of unassigned) {
    if (!u.dataUrl && u.imageIndex != null && u.bbox && imgs[u.imageIndex]?.dataUrl) {
      try {
        Object.assign(u, await cropDataUrl(imgs[u.imageIndex].dataUrl, u.bbox));
      } catch {
        /* leave preview empty if crop fails */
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
          sourcePages: [img.page],
          caption: captions[String(idx)] || defaultBlindedCaption("other"),
          sourceRef: `${extractedPdfImages.docName} · PDF p. ${img.page}`,
        });
        attachedCount++;
      }
    });
    // 2. Match remaining extracted PDF images ONLY by verified page ownership (sourcePages, exhibitPages, question range, or explanation range).
    //    Never blindly force-attach an unowned page's image to the previous question or ds[0] — hold in unassigned media tray instead!
    extractedPdfImages.images.forEach((img, idx) => {
      if (usedImgIdx.has(idx)) return;
      const target = ds.find(
        (d) =>
          !!d.sourcePages?.includes(img.page) ||
          !!d.exhibitPages?.includes(img.page) ||
          (d.sourcePage != null && img.page >= d.sourcePage && img.page <= (d.endPage ?? d.sourcePage)) ||
          (d.explanationPage != null && img.page >= d.explanationPage && img.page <= (d.explanationEndPage ?? d.explanationPage)),
      );
      if (target) {
        const forcedExp = target.exhibitPages?.includes(img.page) ? ("explanation" as const) : undefined;
        pendingPlacement.push({ draft: target, img, forced: forcedExp, figIndex: target.figures.length });
        target.figures.push({
          id: uid("f_"),
          sourceIndex: -1,
          dataUrl: img.dataUrl,
          width: img.width,
          height: img.height,
          pdfPage: img.page,
          sourcePages: [img.page],
          caption: defaultBlindedCaption("other"),
          sourceRef: `${extractedPdfImages.docName} · PDF p. ${img.page}`,
        });
        attachedCount++;
      } else {
        unassigned.push({
          id: uid("um_"),
          page: img.page,
          dataUrl: img.dataUrl,
          width: img.width,
          height: img.height,
          caption: `${extractedPdfImages.docName} · PDF p. ${img.page}`,
          placement: "explanation",
          reason: `PDF page ${img.page} did not match any question's owned pages or explanation span`,
          candidateOwners: ds
            .filter((d) => d.sourcePage != null && Math.abs(d.sourcePage - img.page) <= 5)
            .slice(0, 3)
            .map((d) => ({ recordId: d.key, externalId: d.externalId, number: d.number, score: 1, reason: `nearby p.${d.sourcePage}` })),
        });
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
  const log = run.log;
  if (log) {
    const allFigs = ds.flatMap((d) => d.figures.map((f) => ({ d, f })));
    if (allFigs.length || unassigned.length) {
      log.info(
        `Figures: ${allFigs.length} attached (${allFigs.filter((x) => x.f.placement === "explanation").length} in explanations, ${allFigs.filter((x) => x.f.placementSure === false).length} placement guessed)${unassigned.length ? ` · ${unassigned.length} unassigned in review tray` : ""}`,
        allFigs
          .map(({ d, f }) => `Q${d.number ?? "?"}: ${f.bbox ? "cropped from page image" : f.dataUrl ? `PDF image p.${f.pdfPage ?? "?"}` : "?"} → ${f.placement ?? "stem"}${f.placementSure === false ? " (guessed)" : ""}${f.caption ? ` — ${f.caption}` : ""}`)
          .join("\n") || undefined,
      );
    }
    log.info(
      `Result: ${ds.length} question(s) · ${ds.filter((d) => d.correct).length} with a key · ${expCount} with an explanation`,
      ds
        .map((d, i) => {
          const a = auditQuestion(d as unknown as ParsedQuestion);
          return `Q${d.number ?? i + 1}${d.externalId ? ` (id ${d.externalId})` : ""} p.${d.sourcePage ?? "?"}${d.endPage && d.endPage !== d.sourcePage ? `–${d.endPage}` : ""} · ${d.choices.length} options · key ${d.correct ?? "—"}${d.keySource ? ` (${d.keySource})` : ""} · expl ${d.explanation ? `${d.explanation.length} chars` : "—"} · ${d.figures.length} fig${a.ok ? "" : ` · ⚠ ${a.problems.join(" ")}`}`;
        })
        .join("\n"),
    );
  }
  setExtractedFigCount(attachedCount);
  setStitchedExpCount(expCount);
  setSources(imgs);
  updateImportState({
    drafts: ds,
    unassignedFigures: unassigned,
    comparisonDiff: extras?.comparisonDiff ?? null,
  });
  // Gaps in the item numbering ("Item 7 of 40" never found) → say exactly which ones are missing.
  const gaps = missingItemNumbers(ds.map((d) => d.number));
  if (gaps.length) {
    run.log.warn(`Item number(s) ${compactPages(gaps)} not found`);
    const prev = getImportState().importNote;
    setImportNote(
      `${prev ? prev + " " : ""}Item number(s) ${compactPages(gaps)} weren't found — their pages may be images only or cut off. Select just those pages and run them with Vision mode, or add them by hand.`,
    );
  }
  updateImportState({ saved: null });
  updateImportState({ saveError: null });
  if (!ds.length) {
    const noMsg = "No questions were found. For PDFs without selectable text (scans/screenshots) use “Vision mode” or “AI Smart Piece-Together”.";
    setErr(noMsg);
    reportImportJob(noMsg, "error");
  } else {
    reportImportJob(
      `${ds.length} Q(s)${expCount ? ` · ${expCount} with explanations` : ""}${attachedCount ? ` · ${attachedCount} figure(s)` : ""}${unassigned.length ? ` · ${unassigned.length} unassigned figure(s)` : ""}`,
      "done",
    );
  }
}
