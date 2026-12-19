// Finds the embedded figures (histology, radiology, ECGs, diagrams, tables drawn as images) in any PDF,
// at any time — indexed or not — and labels them with the vision model for the Reservoir.
// Figures the model is unsure about are kept, flagged "Needs your label", so nothing is silently lost.

import { cacheGet, cacheSet, hashKey } from "../db/cacheDb";
import { activeAiConfig, activeVision, hasKey, imageAiConfig } from "../ai/client";
import { adaptiveCeiling, adaptiveStart, callJson, isBusyError } from "../ai/providers";
import { clampBox, cropDataUrl, type BBox } from "../import/figures";
import { getPageTexts, getPdfDoc, printedPage } from "../pdf/pdfLibrary";
import {
  extractPdfPageImages,
  extractPdfVectorDiagramRegions,
  filterExtractedPdfImages,
  getPageText,
  openPdf,
  renderPagePng,
  type ExtractedPdfImage,
} from "../pdf/pdfProcessor";
import { extractPdfWithXberg, xbergImagesAffordable } from "../pdf/xbergClient";
import type { Exam, MediaItem, MediaKind, OrganSystem } from "../types";
import { runAdaptivePool } from "../util/adaptivePool";
import { autoTagMediaImage, defaultBlindedCaption, downscaleDataUrl, LABEL_CONFIDENCE_THRESHOLD, newMediaId, normalizeTags } from "./reservoir";

export type CandidateStatus = "found" | "labelling" | "labelled" | "unsure" | "not_figure" | "duplicate" | "error" | "saved";

export interface FigureLabel {
  title: string;
  caption: string;
  description: string;
  kind: MediaKind;
  system: OrganSystem;
  tags: string[];
}

export interface FigureCandidate {
  key: string;
  page: number;
  dataUrl: string;
  width: number;
  height: number;
  signature: string;
  sourceKind?: "raster" | "vector_diagram" | "ai_diagram";
  status: CandidateStatus;
  selected: boolean;
  label: FigureLabel;
  note?: string;
  confidence?: number;
  /** Where the figure sits on its PDF page, normalized [x0, y0, x1, y1], when known */
  bbox?: BBox;
}

/** Short, stable fingerprint of an extracted image (dimensions + sampled bytes). */
export function figureSignature(img: Pick<ExtractedPdfImage, "width" | "height" | "dataUrl">): string {
  const d = img.dataUrl;
  const mid = Math.floor(d.length / 2);
  return `${img.width}x${img.height}:${d.length}:${d.slice(-48)}:${d.slice(mid, mid + 32)}`;
}

function blankLabel(docName: string, page: number, sourceKind?: ExtractedPdfImage["sourceKind"]): FigureLabel {
  const isDiagram = sourceKind === "vector_diagram" || sourceKind === "ai_diagram";
  return {
    title: `${isDiagram ? "Diagram / Pathway" : "Figure"} from ${docName} p. ${page}`,
    caption: defaultBlindedCaption(isDiagram ? "diagram" : "other"),
    description: "",
    kind: isDiagram ? "diagram" : "other",
    system: "Multisystem",
    tags: isDiagram ? ["diagram", "pathway"] : [],
  };
}

export interface AiLocatedFigureBox {
  title: string;
  kind: MediaKind;
  box: BBox;
}

/** Parses normalized [x1, y1, x2, y2] figure boxes returned by Vision AI diagram detection. */
export function parseAiDiagramBoxes(raw: unknown): AiLocatedFigureBox[] {
  const arr = Array.isArray((raw as { figures?: unknown[] })?.figures)
    ? ((raw as { figures: unknown[] }).figures as Record<string, unknown>[])
    : [];
  const out: AiLocatedFigureBox[] = [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const rawBox = item.box ?? item.bbox;
    if (!Array.isArray(rawBox) || rawBox.length < 4) continue;
    const nums = rawBox.slice(0, 4).map(Number);
    if (nums.some((n) => !Number.isFinite(n))) continue;
    // Support either 0..1 or 0..1000 coordinate grids
    const scale = nums.some((n) => n > 1.05) ? 1000 : 1;
    const box = clampBox([nums[0] / scale, nums[1] / scale, nums[2] / scale, nums[3] / scale]);
    const w = box[2] - box[0];
    const h = box[3] - box[1];
    // small figures in a 2-column page (≈ 8% wide) still count; bullets, icons and full-page boxes don't
    if (w < 0.07 || h < 0.045 || w * h < 0.006 || w * h > 0.9) continue;
    const kindRaw = String(item.kind ?? "diagram").toLowerCase();
    const kind: MediaKind =
      kindRaw === "graph" ||
      kindRaw === "histology" ||
      kindRaw === "pathology" ||
      kindRaw === "radiology" ||
      kindRaw === "dermatology" ||
      kindRaw === "ecg" ||
      kindRaw === "microbiology" ||
      kindRaw === "anatomy" ||
      kindRaw === "diagram"
        ? (kindRaw as MediaKind)
        : "diagram";
    out.push({
      title: String(item.title ?? "").trim().slice(0, 100) || "Medical diagram",
      kind,
      box,
    });
  }
  return out.slice(0, 12);
}

const AI_DIAGRAM_LOCATOR_SYSTEM = `You locate visual medical figures on a textbook/slide PDF page — specifically including vector-drawn biochemical pathways, cartoon illustrations, flowcharts, nephrons, graphs, ECGs, histology, and radiology.
Ignore plain prose paragraphs, page headers/footers, and tiny bullet icons.
Return each separate figure once (a figure with panels A/B/C is one figure unless the panels are clearly separate images). If there is no figure, return {"figures": []}.
Return JSON ONLY:
{
  "figures": [
    {
      "title": "Short descriptive title (e.g. Urea Cycle Pathway, Nephron Diuretic Sites)",
      "kind": "diagram" | "graph" | "histology" | "radiology" | "ecg" | "clinical_photo" | "table",
      "box": [x1, y1, x2, y2]
    }
  ]
}
Coordinates MUST be normalized 0.0 to 1.0 (top-left origin: [left, top, right, bottom]) tightly framing each visual figure AND its direct axis/pathway labels.`;

/** Margin added around AI boxes so labels at the very edge of a figure aren't clipped. */
const AI_BOX_PAD = 0.012;

async function locatePageDiagramsWithAi(
  pdf: Awaited<ReturnType<typeof openPdf>>,
  pageNumber: number,
  cfg: ReturnType<typeof activeAiConfig>,
  signal?: AbortSignal,
): Promise<{ crops: ExtractedPdfImage[]; titles: Map<string, AiLocatedFigureBox> }> {
  const pagePngBase64 = await renderPagePng(pdf, pageNumber, 1400);
  const raw = await callJson<{ figures?: unknown[] }>(cfg, {
    system: AI_DIAGRAM_LOCATOR_SYSTEM,
    prompt: "Find every pathway, cartoon diagram, flowchart, physiological graph, or clinical image on this page and return tight normalized bounding boxes.",
    images: [{ mimeType: "image/png", base64: pagePngBase64 }],
    maxTokens: 1500,
    thinkingBudget: 512,
    reasoningEffort: "low",
    signal,
    busyRetries: 0,
    keepModel: true,
    label: `figures:ai-locate p.${pageNumber}`,
  });
  const located = parseAiDiagramBoxes(raw);
  const titles = new Map<string, AiLocatedFigureBox>();
  if (!located.length) return { crops: [], titles };

  // crop from a sharper render than the one the model looked at, so small labels stay readable
  const sharp = await renderPagePng(pdf, pageNumber, 2000).catch(() => pagePngBase64);
  const pageUrl = `data:image/png;base64,${sharp}`;
  const crops: ExtractedPdfImage[] = [];
  for (const loc of located) {
    const box = clampBox([loc.box[0] - AI_BOX_PAD, loc.box[1] - AI_BOX_PAD, loc.box[2] + AI_BOX_PAD, loc.box[3] + AI_BOX_PAD]);
    try {
      const cropped = await cropDataUrl(pageUrl, box);
      if (cropped.width < 110 || cropped.height < 85) continue;
      // Include pageNumber so identically positioned columns across different pages never collide in aiTitles
      const signature = `aidiag:p${pageNumber}:${box.map((n) => n.toFixed(2)).join(",")}`;
      crops.push({
        page: pageNumber,
        dataUrl: cropped.dataUrl,
        width: cropped.width,
        height: cropped.height,
        yTop: box[1],
        yBottom: box[3],
        bbox: box,
        sourceKind: "ai_diagram",
        signature,
      });
      titles.set(signature, { ...loc, box });
    } catch {
      /* ignore uncroppable box */
    }
  }
  return { crops, titles };
}

function boxArea(b: BBox): number {
  return Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
}

function boxInter(a: BBox, b: BBox): number {
  return Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
}

/** Intersection over union. */
export function boxIou(a: BBox, b: BBox): number {
  const i = boxInter(a, b);
  return i > 0 ? i / (boxArea(a) + boxArea(b) - i) : 0;
}

/** Share of the smaller box covered by the other one. */
export function boxCover(a: BBox, b: BBox): number {
  const i = boxInter(a, b);
  return i > 0 ? i / Math.max(1e-6, Math.min(boxArea(a), boxArea(b))) : 0;
}

/** Best-known page rectangle of an extracted figure (raster images only know their vertical span without pageBox). */
export function figurePageBox(im: Pick<ExtractedPdfImage, "bbox" | "pageBox" | "yTop" | "yBottom">): BBox | null {
  if (im.bbox) return im.bbox as BBox;
  if (im.pageBox) return im.pageBox as BBox;
  if (im.yTop != null && im.yBottom != null) return [0.05, im.yTop, 0.95, im.yBottom];
  return null;
}

/**
 * Merges what the AI boxed on a page with what was found locally on the same page, without duplicates:
 * - an AI box that is the same figure as an embedded image → keep the embedded image (native resolution)
 * - a vector region that is the same diagram as / a fragment of an AI box → keep the AI box (labels stay with it)
 * - duplicate AI boxes → keep the first
 * Everything else from both sides is kept, so neither method can hide a figure the other one found.
 */
export function reconcilePageFigures(local: ExtractedPdfImage[], ai: ExtractedPdfImage[]): ExtractedPdfImage[] {
  const keptAi: ExtractedPdfImage[] = [];
  for (const a of ai) {
    const ab = a.bbox as BBox | undefined;
    if (!ab) continue;
    const sameRaster = local.some((l) => {
      if (l.sourceKind === "vector_diagram") return false;
      const lb = figurePageBox(l);
      if (!lb) return false;
      // only rasters with a real position can match precisely; vertical-only spans must also line up horizontally-wide
      return l.pageBox || l.bbox ? boxIou(lb, ab) >= 0.6 : boxIou(lb, ab) >= 0.75;
    });
    if (sameRaster) continue;
    if (keptAi.some((k) => boxCover(k.bbox as BBox, ab) >= 0.8)) continue;
    keptAi.push(a);
  }
  const keptLocal = local.filter((l) => {
    if (l.sourceKind !== "vector_diagram") return true;
    const lb = figurePageBox(l);
    if (!lb) return true;
    return !keptAi.some((a) => boxCover(a.bbox as BBox, lb) >= 0.5);
  });
  return [...keptLocal, ...keptAi];
}

/** Pages worth a vision call: anything with embedded images or real drawing. Pure-text pages are skipped. */
export function pageNeedsAiScan(stats: { graphicBoxes: number; images: number } | undefined): boolean {
  if (!stats) return true;
  return stats.images > 0 || stats.graphicBoxes >= 3;
}

export interface FindFiguresReport {
  pagesScanned: number;
  /** pages the vision model looked at */
  aiPages: number;
  /** pages skipped because they only contain text */
  aiSkippedTextPages: number;
  /** pages where the AI call failed (local results for those pages are still returned) */
  aiFailedPages: number[];
  /** first AI error, for the message */
  aiError?: string;
  stopped: boolean;
  /** pages restored from the scan cache instead of being scanned again */
  cachedPages?: number;
}

/** One page's scan result, cached so a stopped / crashed scan resumes without re-scanning or re-paying for AI. */
export interface ScannedPage {
  rasters: ExtractedPdfImage[];
  vectors: ExtractedPdfImage[];
  stats?: { graphicBoxes: number; images: number };
  ai?: ExtractedPdfImage[];
  aiTitles?: [string, AiLocatedFigureBox][];
  /** The AI locator finished for this page (or skipped it as text-only) */
  aiDone: boolean;
}

export interface PageScanCache {
  get(page: number): Promise<ScannedPage | undefined>;
  put(page: number, data: ScannedPage): Promise<void>;
}

/**
 * Pulls embedded raster images AND vector-drawn pathways / cartoon diagrams from the chosen pages.
 * With the AI locator on, every page that has any drawing on it is also boxed by the vision model — for any number
 * of pages, several pages at a time (the pool slows down automatically when the provider says it's busy).
 * Results stream in through `onPartial`; stopping keeps everything found so far.
 */
export async function findPdfFigures(
  docId: string,
  pages: number[],
  existing: MediaItem[],
  onProgress?: (msg: string) => void,
  signal?: AbortSignal,
  opts?: {
    includeVectorDiagrams?: boolean;
    useAiDiagramLocator?: boolean;
    /** Called with everything found so far whenever a page finishes */
    onPartial?: (cands: FigureCandidate[]) => void;
    onReport?: (r: FindFiguresReport) => void;
    /** Resumable scans: finished pages are restored from here and every newly finished page is stored */
    pageCache?: PageScanCache;
    /** Called once per finished page (for checkpoints / progress) */
    onPageDone?: (page: number) => void;
  },
): Promise<FigureCandidate[]> {
  const doc = await getPdfDoc(docId);
  if (!doc) throw new Error("PDF not found.");
  const includeVectors = opts?.includeVectorDiagrams !== false;
  const useAiLocator = opts?.useAiDiagramLocator === true && canAutoLabel();
  const wanted = new Set(pages);

  onProgress?.("Scanning for embedded figures, pathways & cartoon diagrams…");
  const xb = xbergImagesAffordable(doc.pageCount, pages.length)
    ? await extractPdfWithXberg(doc.blob, doc.name, { extractImages: true }).catch(() => null)
    : null;
  const xbRasters = new Map<number, ExtractedPdfImage[]>();
  if (xb && xb.images.length) {
    for (const im of xb.images) {
      if (!wanted.has(im.page)) continue;
      xbRasters.set(im.page, [...(xbRasters.get(im.page) ?? []), { ...im, sourceKind: "raster" as const }]);
    }
  }

  const pdf = await openPdf(doc.id, doc.blob);
  const rasterByPage = new Map<number, ExtractedPdfImage[]>();
  const vectorByPage = new Map<number, ExtractedPdfImage[]>();
  const statsByPage = new Map<number, { graphicBoxes: number; images: number }>();
  const aiByPage = new Map<number, ExtractedPdfImage[]>();
  const aiTitles = new Map<string, AiLocatedFigureBox>();
  const report: FindFiguresReport = { pagesScanned: 0, aiPages: 0, aiSkippedTextPages: 0, aiFailedPages: [], stopped: false };

  const known = new Set(existing.filter((m) => m.pdfDocId === docId && m.pdfSignature).map((m) => m.pdfSignature!));
  const assemble = (final: boolean): FigureCandidate[] => {
    const allRaster = pages.flatMap((p) => rasterByPage.get(p) ?? []);
    // repeated logos/watermarks are judged across all pages (final pass only — partial results show everything)
    const keptRaster = new Set(final ? filterExtractedPdfImages(allRaster, pages.length) : allRaster.filter((im) => filterExtractedPdfImages([im], 1).length));
    const seen = new Set<string>();
    const out: FigureCandidate[] = [];
    for (const p of pages) {
      const local = [...(rasterByPage.get(p) ?? []).filter((im) => keptRaster.has(im)), ...(vectorByPage.get(p) ?? [])];
      const merged = reconcilePageFigures(local, aiByPage.get(p) ?? []);
      for (const im of merged) {
        const signature = figureSignature(im);
        if (seen.has(signature)) continue;
        seen.add(signature);
        const dup = known.has(signature);
        const ai = im.signature ? aiTitles.get(im.signature) : undefined;
        const label = blankLabel(doc.name, im.page, im.sourceKind);
        if (ai) {
          label.title = `${ai.title} (${doc.name} p. ${im.page})`.slice(0, 100);
          if (ai.kind !== "diagram") {
            label.kind = ai.kind;
            label.caption = defaultBlindedCaption(ai.kind);
            label.tags = [];
          }
        }
        out.push({
          key: `${im.page}:${signature}`,
          page: im.page,
          dataUrl: im.dataUrl,
          width: im.width,
          height: im.height,
          signature,
          sourceKind: im.sourceKind ?? "raster",
          status: dup ? "duplicate" : "found",
          selected: !dup,
          label,
          ...(figurePageBox(im) && (im.bbox || im.pageBox) ? { bbox: figurePageBox(im)! } : {}),
        });
      }
    }
    return out;
  };

  const aiCfg = useAiLocator ? (imageAiConfig() ?? activeAiConfig()) : null;
  let aiDead = false;
  let lastPartial = 0;
  const aiDone = new Set<number>();
  const scanPage = async (i: number) => {
    const p = pages[i];
    if (signal?.aborted) return;
    // 0. resumed scan: restore a page finished in an earlier (stopped or crashed) run
    let restored: ScannedPage | undefined;
    let changed = false;
    if (!rasterByPage.has(p) && opts?.pageCache) {
      const cached = await opts.pageCache.get(p).catch(() => undefined);
      if (cached) {
        restored = cached;
        rasterByPage.set(p, cached.rasters ?? []);
        vectorByPage.set(p, cached.vectors ?? []);
        if (cached.stats) statsByPage.set(p, cached.stats);
        if (cached.ai) aiByPage.set(p, cached.ai);
        for (const [k, v] of cached.aiTitles ?? []) aiTitles.set(k, v);
        if (cached.aiDone) aiDone.add(p);
        report.pagesScanned++;
        report.cachedPages = (report.cachedPages ?? 0) + 1;
      }
    }
    // 1. local extraction (free) — cached so a busy-retry of the AI step doesn't redo it
    if (!rasterByPage.has(p)) {
      let pageRasters = xbRasters.get(p) ?? [];
      if (!pageRasters.length) {
        try {
          pageRasters = (await extractPdfPageImages(pdf, p, { withPageBox: true })).map((im) => ({ ...im, sourceKind: "raster" as const }));
        } catch {
          pageRasters = [];
        }
      }
      const existingBoxes: BBox[] = pageRasters.map(figurePageBox).filter((b): b is BBox => b !== null);
      let pageVectors: ExtractedPdfImage[] = [];
      if (includeVectors) {
        try {
          pageVectors = await extractPdfVectorDiagramRegions(pdf, p, { existingBoxes, onStats: (s) => statsByPage.set(p, s) });
        } catch {
          /* non-fatal vector scan error */
        }
      }
      rasterByPage.set(p, pageRasters);
      vectorByPage.set(p, pageVectors);
      report.pagesScanned++;
      changed = true;
    }
    // 2. AI boxes for cartoons, pathways and scanned figures
    let pageTitles: [string, AiLocatedFigureBox][] = [];
    if (aiCfg && !aiDead && !signal?.aborted && !aiDone.has(p)) {
      const stats = statsByPage.get(p);
      const hasRasters = (rasterByPage.get(p) ?? []).length > 0;
      if (!hasRasters && !pageNeedsAiScan(stats)) {
        report.aiSkippedTextPages++;
        aiDone.add(p);
        changed = true;
      } else {
        try {
          const found = await locatePageDiagramsWithAi(pdf, p, aiCfg, signal);
          aiByPage.set(p, found.crops);
          for (const [k, v] of found.titles) aiTitles.set(k, v);
          pageTitles = [...found.titles];
          report.aiPages++;
          aiDone.add(p);
          changed = true;
        } catch (e) {
          if (signal?.aborted) return;
          if (isBusyError(e)) throw e; // the pool cools down and retries this page
          const msg = (e as Error).message || String(e);
          report.aiFailedPages.push(p);
          report.aiError ??= msg;
          // a key / model / quota problem won't fix itself: stop calling the AI, keep scanning locally
          if (/api key|\b401\b|\b403\b|can't read images|not support image|model.*not.*found|\b404\b|quota|billing|permission/i.test(msg)) aiDead = true;
        }
      }
    }
    if (signal?.aborted) return;
    if (opts?.pageCache && changed) {
      await opts.pageCache
        .put(p, {
          rasters: rasterByPage.get(p) ?? [],
          vectors: vectorByPage.get(p) ?? [],
          stats: statsByPage.get(p),
          ai: aiByPage.get(p),
          aiTitles: pageTitles.length ? pageTitles : (restored?.aiTitles ?? []),
          aiDone: aiDone.has(p),
        })
        .catch(() => {});
    }
    opts?.onPageDone?.(p);
    if (opts?.onPartial && Date.now() - lastPartial > 1200) {
      lastPartial = Date.now();
      opts.onPartial(assemble(false));
    }
  };

  const limit = aiCfg ? adaptiveStart(aiCfg.provider) : 1;
  const ceiling = aiCfg ? Math.min(8, adaptiveCeiling(aiCfg.provider)) : 1;
  const { errors } = await runAdaptivePool(pages.length, limit, scanPage, {
    signal,
    ceiling,
    onProgress: (done, lim) =>
      onProgress?.(
        aiCfg
          ? `Scanning pages with AI — ${done}/${pages.length} done${lim > 1 ? ` (${lim} at a time)` : ""}…`
          : `Scanning page ${Math.min(pages.length, done + 1)}/${pages.length} for images & pathways…`,
      ),
    onWait: (s) => onProgress?.(`The AI provider asked us to slow down — waiting ${s}s, then continuing…`),
  }).catch((e: Error) => {
    // a key / model problem stops the AI part, but everything found locally is kept
    report.aiError ??= e.message;
    return { errors: new Map<number, Error>() };
  });
  for (const [i, e] of errors) {
    if (!report.aiFailedPages.includes(pages[i])) report.aiFailedPages.push(pages[i]);
    report.aiError ??= e.message;
  }
  report.stopped = !!signal?.aborted;
  report.aiFailedPages.sort((a, b) => a - b);
  opts?.onReport?.(report);
  const out = assemble(true);
  out.sort((a, b) => a.page - b.page);
  return out;
}

export function canAutoLabel(): boolean {
  return hasKey() && activeVision();
}

/** Labels one candidate with the vision model, using the page's text as context. */
export async function labelCandidate(docId: string, c: FigureCandidate, exam: Exam): Promise<FigureCandidate> {
  const doc = await getPdfDoc(docId);
  let pageText = (await getPageTexts(docId, [c.page]))[0]?.text ?? "";
  if (!pageText && doc) {
    try {
      pageText = await getPageText(await openPdf(doc.id, doc.blob), c.page);
    } catch {
      pageText = "";
    }
  }
  const small = await downscaleDataUrl(c.dataUrl, 1024);
  const meta = await autoTagMediaImage(small.dataUrl, {
    hint: `${doc?.name ?? "PDF"} page ${c.page}. Text on this page: ${pageText.replace(/\s+/g, " ").slice(0, 900)}`,
    exam,
  });
  const label: FigureLabel = { title: meta.title, caption: meta.caption, description: meta.description, kind: meta.kind, system: meta.system, tags: meta.tags };
  if (!meta.isMedicalFigure) return { ...c, label, status: "not_figure", selected: false, confidence: meta.confidence, note: meta.uncertainty || "Looks like a logo, icon or decoration." };
  const sure = meta.confidence >= LABEL_CONFIDENCE_THRESHOLD;
  return { ...c, label, status: sure ? "labelled" : "unsure", confidence: meta.confidence, note: sure ? undefined : meta.uncertainty || "The AI wasn't sure what this shows." };
}

/**
 * Labels many candidates with the vision model, several at a time (slows down by itself when the provider is busy).
 * `onEach` gets every candidate as its status changes (labelling → labelled / unsure / not_figure / error).
 */
export async function labelCandidates(
  docId: string,
  cands: FigureCandidate[],
  exam: Exam,
  opts: { signal?: AbortSignal; onEach?: (c: FigureCandidate) => void; onProgress?: (done: number, total: number, atOnce: number) => void } = {},
): Promise<void> {
  if (!cands.length) return;
  const cfg = imageAiConfig() ?? activeAiConfig();
  let fatal: string | null = null;
  await runAdaptivePool(
    cands.length,
    adaptiveStart(cfg.provider),
    async (i) => {
      const c = cands[i];
      if (opts.signal?.aborted) return;
      if (fatal) {
        opts.onEach?.({ ...c, status: "error", note: fatal });
        return;
      }
      opts.onEach?.({ ...c, status: "labelling" });
      try {
        // Labels are cached per figure, so resuming or re-running a scan never pays twice for the same figure.
        const key = `figlabel:${docId}:${exam}:${hashKey(c.signature)}`;
        const cached = await cacheGet<Pick<FigureCandidate, "label" | "status" | "confidence" | "note">>(key, 30 * 24 * 3600_000).catch(() => undefined);
        if (cached) {
          opts.onEach?.({ ...c, ...cached, selected: cached.status === "not_figure" ? false : c.selected });
          return;
        }
        const labelled = await labelCandidate(docId, c, exam);
        void cacheSet(key, { label: labelled.label, status: labelled.status, confidence: labelled.confidence, note: labelled.note }).catch(() => {});
        opts.onEach?.(labelled);
      } catch (e) {
        if (opts.signal?.aborted) return;
        if (isBusyError(e)) throw e;
        const msg = (e as Error).message;
        if (/api key|\b401\b|\b403\b|can't read images|quota|billing/i.test(msg)) fatal = msg;
        opts.onEach?.({ ...c, status: "error", note: msg });
      }
    },
    {
      signal: opts.signal,
      ceiling: Math.min(8, adaptiveCeiling(cfg.provider)),
      onProgress: (done, lim) => opts.onProgress?.(done, cands.length, lim),
    },
  ).catch(() => {
    /* busy retries exhausted: those figures stay "Not labelled" and are saved flagged */
  });
}

/** Converts a reviewed candidate into a Reservoir item. Unlabelled/unsure ones are flagged "Needs your label". */
export async function candidateToMedia(c: FigureCandidate, docId: string): Promise<MediaItem> {
  const doc = await getPdfDoc(docId);
  const scaled = await downscaleDataUrl(c.dataUrl, 1400);
  const printed = doc?.pageOffset ? printedPage(c.page, doc.pageOffset) : undefined;
  const needsLabel = c.status !== "labelled";
  return {
    id: newMediaId(),
    title: c.label.title.trim() || `Figure from ${doc?.name ?? "PDF"} p. ${c.page}`,
    caption: c.label.caption.trim() || defaultBlindedCaption(c.label.kind),
    description: c.label.description.trim(),
    kind: c.label.kind,
    system: c.label.system,
    tags: normalizeTags(c.label.tags),
    origin: "fa_pdf",
    sourceRef: `${doc?.name ?? "PDF"} · PDF p. ${c.page}${printed != null ? ` (printed p. ${printed})` : ""}`,
    pdfDocId: docId,
    pdfDocName: doc?.name,
    pdfPage: c.page,
    ...(printed != null ? { pdfPrintedPage: printed } : {}),
    pdfSignature: c.signature,
    ...(c.bbox ? { pdfBox: c.bbox } : {}),
    dataUrl: scaled.dataUrl,
    width: scaled.width,
    height: scaled.height,
    createdAt: Date.now(),
    ...(needsLabel ? { needsLabel: true, labelNote: c.note ?? "Not labelled yet." } : {}),
  };
}
