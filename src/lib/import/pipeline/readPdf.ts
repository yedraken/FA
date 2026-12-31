/**
 * Reads the chosen PDF pages into questions. Cheapest route first:
 *
 * 1. Text: Xberg (desktop engine) or the text stored when the PDF was added, else pdf.js. A text layer stamped
 *    identically onto many pages is detected and ignored.
 * 2. Screenshot PDFs (one big picture per page) are read straight from those pictures.
 * 3. Routes, depending on settings and how good the text is:
 *    - Vision mode, or a screenshot PDF with poor text → two-pass Vision on every page.
 *    - Almost no text → Vision if a model can read images, otherwise Xberg OCR.
 *    - "AI Smart Piece-Together" → line pointers over every page (the AI only says which line is which).
 *    - Default → free local parse, line pointers for pages that don't parse, Vision only for pages still broken.
 * 4. Embedded figures are collected (page scans and screenshot pages are not figures) and passed to finishParse.
 */
import { cleanExtractedText, isGluedToken } from "../cleanText";
import { grayThumb, thumbsNearlyIdentical } from "../figures";
import { assembleWithLinePointers } from "../linePointers";
import { localOcrEnabled, localOcrStatus } from "../localOcr";
import { visionAvailable } from "../aiImport";
import { applyExplanations, parseDocument, parseExplanationsText, type ParsedQuestion } from "../parseText";
import { cleanPages, parseWithPointerRepair, runTwoPassVision } from "../twoPassVision";
import { pageSimilarity, staleTextPages } from "../validate";
import { hasKey } from "@/lib/ai/client";
import { getImportState } from "@/lib/jobs/jobStore";
import { assessPageText } from "@/lib/pdf/pageQuality";
import { getPageTexts, getPdfDoc } from "@/lib/pdf/pdfLibrary";
import {
  extractPdfPageImages,
  filterExtractedPdfImages,
  getPageText,
  openPdf,
  parsePageRange,
  renderPagePng,
  type ExtractedPdfImage,
} from "@/lib/pdf/pdfProcessor";
import { extractPdfWithXberg, loadXbergConfig, xbergImagesAffordable } from "@/lib/pdf/xbergClient";
import type { SourceRef } from "@/lib/types";
import { memoryBudget } from "@/lib/util/device";
import { formatSourceRefLabel } from "@/lib/util/sourceRef";
import { finishParse } from "./finishParse";
import { compactPages, setImportNote, setPdfPageOffset, setPdfSourceRef, type ImportRun, type SourceImage } from "./shared";
import { getImportV2Config, isImportV2Active } from "../v2/featureFlag";
import { buildImportManifest, diffImportManifests, formatManifestDiffSummary } from "../v2/manifest";
import { reconstructQuestionsV2 } from "../v2/reconstruct";

export async function readPdfPages(run: ImportRun): Promise<void> {
  const { snap, log, setStatus, respace } = run;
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
  if (run.signal.aborted) return;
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
  run.placementPdf = pdf;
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
      if (run.signal.aborted) break;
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
      run.onMissingKey();
      throw new Error("Add an API key to read scanned or complex PDF pages with Vision mode.");
    }
    if (!canReadImages) {
      throw new Error("No AI model here can read images. In Settings pick a vision model or set an Image reader (e.g. Gemini Flash-Lite or deepseek-flash), or turn off “Vision mode”.");
    }
    const queue: number[] = [];
    const keptTexts: { page: number; text: string; id?: string; hasKeyCue: boolean }[] = [];
    const skippedAliases: { page: number; aliasOf: number; reason: string }[] = [];
    const keptThumbs: { page: number; thumb: NonNullable<Awaited<ReturnType<typeof grayThumb>>> }[] = [];
    const extractId = (s: string) => s.match(/\b(?:question\s*(?:id|1d|ld|w)|qid)\s*[:#.]?\s*(\d{3,8})\b/i)?.[1];
    const hasAnswerCue = (s: string) => /\b(?:correct\s+answer|answered\s+correctly|explanation|educational\s+objective|attending\s+tip)\b|[✓✔]|\(\s*\d{1,3}\s*%\s*\)/i.test(s);
    for (let qi = 0; qi < pagesToRead.length; qi++) {
      const p = pagesToRead[qi];
      const t = staleSet.has(p) ? "" : cleanExtractedText(byPage.get(p) ?? "");
      const pid = extractId(t);
      const pCue = hasAnswerCue(t);
      // Never skip on text similarity if the page is a screenshot (visual checkmark/red X/strikeout isn't in text!),
      // has a different Question Id, or introduces new answer/explanation cues.
      if (!shotImage && t.length >= 200) {
        const textDup = keptTexts.find(
          (k) =>
            pageSimilarity(k.text, t) >= 0.96 &&
            (!pid || !k.id || pid === k.id) &&
            (!pCue || k.hasKeyCue) &&
            Math.abs(k.text.length - t.length) <= Math.max(20, t.length * 0.03),
        );
        if (textDup) {
          skippedAliases.push({ page: p, aliasOf: textDup.page, reason: "identical text" });
          continue;
        }
      }
      // Genuine pixel-identical duplicate capture (chroma + local peak diff checked, so a checkmark or radio pick is NEVER skipped)
      if (shotImage) {
        if (qi % 25 === 0) setStatus(`${prefix} — checking for identical duplicate captures ${qi + 1}/${pagesToRead.length}…`);
        const th = await grayThumb(await shotImage.get(p)!());
        const imgDup = th ? keptThumbs.slice(-3).find((k) => thumbsNearlyIdentical(k.thumb, th)) : undefined;
        if (imgDup) {
          skippedAliases.push({ page: p, aliasOf: imgDup.page, reason: "identical pixels" });
          continue;
        }
        if (th) keptThumbs.push({ page: p, thumb: th });
      }
      queue.push(p);
      if (t.length >= 200) keptTexts.push({ page: p, text: t, id: pid, hasKeyCue: pCue });
    }
    const skippedPages = skippedAliases.map((s) => s.page);
    if (skippedAliases.length) {
      log.decision(
        `Aliased ${skippedAliases.length} identical duplicate capture(s): ${skippedAliases.map((s) => `p.${s.page}→p.${s.aliasOf} (${s.reason})`).join(", ")}`,
      );
    }
    const r = await runTwoPassVision(
      queue.map((p) => ({
        page: p,
        label: `page ${p}`,
        image: shotImage?.get(p) ?? (async () => `data:image/png;base64,${await renderPagePng(pdf, p, 1500)}`),
        extractedText: staleSet.has(p) ? undefined : byPage.get(p),
      })),
      { keyText: snap.keyText, log, onStatus: setStatus, signal: run.signal, statusPrefix: prefix, localOcr: localOk, releaseUnused: true },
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

  const applyV2IfEnabled = (
    legacyQs: ParsedQuestion[],
    sharedPages: { page: number; text: string }[],
    extraExpText?: string,
  ) => {
    const v2Cfg = getImportV2Config();
    const useV2 = isImportV2Active("pdf");
    if (!useV2 && !v2Cfg.compareMode) return { questions: legacyQs, unassignedFigures: undefined, comparisonDiff: null };
    // Runs strictly over the ALREADY extracted/OCR'd page texts — zero duplicate AI calls!
    const v2 = reconstructQuestionsV2(
      sharedPages.map((p) => ({ page: p.page, text: p.text })),
      { extraKey: snap.keyText, extraExplanations: extraExpText, sourceKind: "pdf" },
    );
    let comparisonDiff = null;
    if (v2Cfg.compareMode) {
      const legacyManifest = buildImportManifest(legacyQs, { engine: "legacy", totalPages: sharedPages.length });
      comparisonDiff = diffImportManifests(legacyManifest, v2.manifest);
      log.decision("Side-by-side comparison (Legacy vs Import Bank V2 — shared OCR)", formatManifestDiffSummary(comparisonDiff));
    }
    if (useV2) {
      log.decision(`Import Bank V2 (pdf): ${v2.questions.length} question(s), ${v2.regions.length} region(s) accounted for`);
      return { questions: v2.questions, unassignedFigures: v2.unassignedFigures, comparisonDiff };
    }
    return { questions: legacyQs, unassignedFigures: undefined, comparisonDiff };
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
    if (run.signal.aborted) return;
    const sharedOcrPages = allWantedPages.filter((p) => r.ocr.has(p)).map((p) => ({ page: p, text: r.ocr.get(p)! }));
    const v2Out = applyV2IfEnabled(r.questions, sharedOcrPages);
    const extras = await extrasFor(v2Out.questions, allWantedPages);
    await finishParse(
      run,
      await respace(v2Out.questions),
      r.images,
      extras.length ? { docName: doc.name, images: extras } : undefined,
      {
        unassignedFigures: [...(r.unassignedFigures ?? []), ...(v2Out.unassignedFigures ?? [])],
        comparisonDiff: v2Out.comparisonDiff,
      },
    );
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
      if (run.signal.aborted) return;
      const sharedOcrPages = allWantedPages.filter((p) => r.ocr.has(p)).map((p) => ({ page: p, text: r.ocr.get(p)! }));
      const v2Out = applyV2IfEnabled(r.questions, sharedOcrPages);
      const extras = await extrasFor(v2Out.questions, allWantedPages);
      await finishParse(
        run,
        await respace(v2Out.questions),
        r.images,
        extras.length ? { docName: doc.name, images: extras } : undefined,
        {
          unassignedFigures: [...(r.unassignedFigures ?? []), ...(v2Out.unassignedFigures ?? [])],
          comparisonDiff: v2Out.comparisonDiff,
        },
      );
    } else if (sparseText) {
      log.decision("Scanned PDF and nothing can read images → trying Xberg OCR");
      setStatus("Sparse text detected — trying local Xberg OCR…");
      const xbOcr = await extractPdfWithXberg(doc.blob, doc.name, { ocr: true, extractImages: snap.extractPdfFigs && xbergImagesAffordable(doc.pageCount, allWantedPages.length), outputFormat: "plain" });
      const ocrMap = new Map((xbOcr?.pages ?? []).map((x) => [x.page, x.text]));
      const ocrLen = [...ocrMap.values()].join("").replace(/\s/g, "").length;
      log.info(xbOcr ? `Xberg OCR: ${ocrMap.size} page(s), ${ocrLen} characters, ${xbOcr.images.length} image(s)` : "Xberg OCR not available here");
      if (xbOcr && ocrLen >= 50 * allWantedPages.length * 0.2) {
        const ocrImgs = filterExtractedPdfImages(xbOcr.images.filter((im) => wantedSet.has(im.page)), allWantedPages.length);
        const ocrPageInputs = snap.pick.pages.map((p) => ({ page: p, text: ocrMap.get(p) ?? "" }));
        const ocrExpRaw = [expPages.map((p) => `[PDF page ${p}]\n${ocrMap.get(p) ?? ""}`).join("\n"), snap.expText].filter(Boolean).join("\n\n");
        const r = await parseWithPointerRepair(
          ocrPageInputs,
          {
            keyText: snap.keyText,
            expText: ocrExpRaw,
            images: ocrImgs,
            useAi: hasKey(),
            log,
            onStatus: setStatus,
            signal: run.signal,
          },
        );
        const v2Out = applyV2IfEnabled(r.questions, ocrPageInputs, ocrExpRaw);
        if (v2Out.questions.length) {
          await finishParse(run, await respace(v2Out.questions), [], { docName: doc.name, images: ocrImgs }, { unassignedFigures: v2Out.unassignedFigures, comparisonDiff: v2Out.comparisonDiff });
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
      const assembled = await assembleWithLinePointers(cleanRows, extractedImages, { onStatus: setStatus, signal: run.signal, log, label: "import:pointers" });
      if (run.signal.aborted) return;
      let qs = assembled.questions as (ParsedQuestion & { partial?: boolean })[];
      if (assembled.failedPages.length) {
        const fp = new Set(assembled.failedPages);
        const local = parseDocument(cleanRows.filter((r) => fp.has(r.page)).map((r) => `[PDF page ${r.page}]\n${r.text}`).join("\n"), snap.keyText);
        log.decision(`Page(s) ${compactPages(assembled.failedPages)} couldn't be mapped → local parser gave ${local.questions.length} question(s) for them`);
        qs = [...qs, ...local.questions].sort((a, b) => (a.sourcePage ?? 0) - (b.sourcePage ?? 0));
        setImportNote(`The AI couldn't map page(s) ${compactPages(assembled.failedPages)} — those were parsed locally instead. Check them. (Details in the import log.)`);
      }
      await finishParse(run, await respace(qs), [], { docName: doc.name, images: extractedImages });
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
        signal: run.signal,
      });
      if (run.signal.aborted) return;
      let qs = r.questions as (ParsedQuestion & { partial?: boolean })[];
      if (expRaw.trim() && r.pointerPages.length) qs = applyExplanations(qs, parseExplanationsText(expRaw)) as typeof qs;
      let visionImgs: SourceImage[] = [];
      let extraUnassigned: import("../v2/types").UnassignedMediaItem[] = [];
      const staleQ = snap.pick.pages.filter((p) => staleSet.has(p));
      if (staleQ.length && hasKey() && canReadImages) r.unfixedPages = [...new Set([...r.unfixedPages, ...staleQ])].sort((a, b) => a - b);
      if (r.unfixedPages.length && (fixWithAi || staleQ.length) && canReadImages) {
        log.decision(`Page(s) ${compactPages(r.unfixedPages)} ${staleQ.length ? "have no usable text or" : ""} still don't make sense from their text → two-pass Vision on just those`);
        const v = await twoPass(r.unfixedPages, `${qs.length} question(s) parsed — fixing`);
        if (run.signal.aborted) return;
        const inRange = (q: ParsedQuestion, p: number) => q.sourcePage != null && p >= q.sourcePage && p <= (q.endPage ?? q.sourcePage);
        const keep = qs.filter((q) => !r.unfixedPages.some((p) => inRange(q, p)));
        qs = [...keep, ...v.questions].sort((a, b) => (a.sourcePage ?? 0) - (b.sourcePage ?? 0) || (a.number ?? 0) - (b.number ?? 0));
        visionImgs = v.images;
        extraUnassigned = v.unassignedFigures ?? [];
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
        if (run.signal.aborted) return;
        const ex = await extrasFor(v.questions, allWantedPages);
        await finishParse(run, await respace(v.questions), v.images, ex.length ? { docName: doc.name, images: ex } : undefined, { unassignedFigures: v.unassignedFigures });
      } else {
        const v2Out = applyV2IfEnabled(qs, qPageTexts, expRaw);
        await finishParse(
          run,
          await respace(v2Out.questions),
          visionImgs,
          extras.length ? { docName: doc.name, images: extras } : undefined,
          {
            unassignedFigures: [...extraUnassigned, ...(v2Out.unassignedFigures ?? [])],
            comparisonDiff: v2Out.comparisonDiff,
          },
        );
      }
    }
  }
}
