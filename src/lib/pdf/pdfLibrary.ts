// Whole-PDF library: import once, index every page's text in IndexedDB, search across pages.

import { getAll, getByIndex, getOne, listPdfDocs, putMany, putOne, sortPdfDocs } from "../db/qbankDb";
import { upsertBackgroundJob } from "../jobs/jobStore";
import type { PdfDoc, PdfPageText } from "../types";
import { uid } from "../util/id";
import { closePdf, getPageText, openPdf } from "./pdfProcessor";
import { memoryBudget } from "../util/device";
import { extractPdfWithXberg } from "./xbergClient";
import { extractedPageFields } from "./pageQuality";
import { computePdfFingerprint, loadSyncedPdfManifestCache, matchCanonicalPdfIdentity } from "./pdfIdentity";
import { notifyStudyProgressChanged, pageRange, unionPages } from "./readingProgress";
import { normalizeSearchText, termVariants } from "./searchText";

export const MAX_PDF_BYTES = 400 * 1024 * 1024;

export interface IndexPdfOptions {
  forceXberg?: boolean;
  ocr?: boolean;
  outputFormat?: "plain" | "markdown";
  onEngine?: (info: { engine: "xberg" | "pdfjs"; backend?: string; elapsedMs?: number }) => void;
}

/** Stores the PDF, then indexes page text in batches (resumable via `indexedPages`). */
export async function importPdf(file: File | Blob, name: string, onProgress?: (done: number, total: number) => void): Promise<PdfDoc> {
  const limit = Math.min(MAX_PDF_BYTES, memoryBudget().maxPdfBytes);
  if (file.size > limit)
    throw new Error(
      limit < MAX_PDF_BYTES
        ? `PDF is larger than ${Math.round(limit / 1048576)} MB — too big to open safely on a phone. Split it (or add it on the Windows app / a computer) and import the parts.`
        : "PDF is larger than 400 MB.",
    );
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  if (String.fromCharCode(...head) !== "%PDF-") throw new Error("That file is not a PDF.");
  const blob = file instanceof Blob ? file : new Blob([file]);
  const fingerprint = await computePdfFingerprint(blob);

  const probeId = uid("pdf_probe");
  const pdf = await openPdf(probeId, blob);
  const pageCount = pdf.numPages;
  const { extractPdfBookmarkOutline } = await import("./pdfOutline");
  const outline = await extractPdfBookmarkOutline(pdf).catch(() => []);
  // Only needed for the page count & outline: don't keep the whole file open in pdf.js while Xberg indexes a copy of it
  // (big PDFs were held 3× in memory at once). Indexing reopens it if Xberg isn't available.
  closePdf(probeId);

  // Check if this exact PDF already exists locally or on another synced device (prevents duplicates & keeps page notes linked!)
  const [localDocs, notes, highlights] = await Promise.all([
    listPdfDocs().catch(() => []),
    getAll("notes").catch(() => []),
    getAll("pdfHighlights").catch(() => []),
  ]);
  const manifest = loadSyncedPdfManifestCache();
  const matched = matchCanonicalPdfIdentity(
    { name, size: blob.size, pageCount, fingerprint },
    { localDocs, manifest, notes, highlights },
  );

  if (matched?.source === "local" && matched.localDoc) {
    const existing = await getOne("pdfDocs", matched.id);
    if (existing) {
      const patched: PdfDoc = {
        ...existing,
        fingerprint: existing.fingerprint ?? fingerprint,
        updatedAt: existing.updatedAt ?? Date.now(),
      };
      if (!existing.fingerprint) await putOne("pdfDocs", patched);
      return patched.indexedPages < patched.pageCount ? indexPdf(patched, onProgress) : patched;
    }
  }

  const canonicalId = matched?.id ?? uid("pdf");
  const syncedMeta = matched?.meta;
  const now = Date.now();
  const doc: PdfDoc = {
    id: canonicalId,
    name: syncedMeta?.name || name,
    size: blob.size,
    pageCount,
    addedAt: syncedMeta?.addedAt ?? now,
    updatedAt: syncedMeta?.updatedAt ?? now,
    fingerprint,
    ...(syncedMeta?.lastPage ? { lastPage: syncedMeta.lastPage } : {}),
    ...(syncedMeta?.category ? { category: syncedMeta.category } : {}),
    indexedPages: 0,
    pageOffset: syncedMeta?.pageOffset ?? 0,
    ...(syncedMeta?.outline?.length
      ? { outline: syncedMeta.outline, outlineVersion: syncedMeta.outlineVersion }
      : outline.length
        ? { outline }
        : {}),
    blob,
  };
  await putOne("pdfDocs", doc);
  return indexPdf(doc, onProgress);
}

export async function indexPdf(
  doc: PdfDoc,
  onProgress?: (done: number, total: number) => void,
  opts?: IndexPdfOptions,
): Promise<PdfDoc> {
  const jobId = `pdf:${doc.id}`;
  upsertBackgroundJob({
    id: jobId,
    kind: "pdf",
    title: `Indexing ${doc.name}`,
    detail: `0 / ${doc.pageCount} pages…`,
    status: "running",
    href: `/pdf/?doc=${encodeURIComponent(doc.id)}`,
    done: 0,
    total: doc.pageCount,
  });

  // Pages you or the AI already fixed keep their text through a re-index (the fresh extraction is kept as the original).
  const prior = new Map((await loadPageTexts(doc.id).catch(() => [] as PdfPageText[])).filter((p) => p.textSource === "ai" || p.textSource === "user").map((p) => [p.page, p]));
  const pageRecord = (p: number, text: string): PdfPageText => {
    const kept = prior.get(p);
    if (kept) return { ...kept, originalText: text };
    return { id: `${doc.id}:${p}`, docId: doc.id, page: p, text, ...extractedPageFields(text) };
  };

  try {
    // Fast path on PC (Electron native Rust / CLI / local xberg serve): extract the entire PDF in one native pass!
    if (doc.indexedPages === 0 || opts?.forceXberg) {
      const xb = await extractPdfWithXberg(doc.blob, doc.name, {
        ocr: opts?.ocr,
        outputFormat: opts?.outputFormat,
      });
      if (xb && xb.pages.length > 0) {
        const byPage = new Map(xb.pages.map((p) => [p.page, p.text]));
        const BATCH = 100;
        let current: PdfDoc = { ...doc, indexedPages: 0, textEngine: "xberg" };
        for (let start = 1; start <= doc.pageCount; start += BATCH) {
          const end = Math.min(doc.pageCount, start + BATCH - 1);
          const pages: PdfPageText[] = [];
          for (let p = start; p <= end; p++) {
            pages.push(pageRecord(p, byPage.get(p) ?? ""));
          }
          await putMany("pdfPages", pages);
          current = { ...current, indexedPages: end };
          await putOne("pdfDocs", current);
          pageCache.delete(doc.id);
          onProgress?.(end, doc.pageCount);
          upsertBackgroundJob({
            id: jobId,
            kind: "pdf",
            title: `Indexing ${doc.name}`,
            detail: `Xberg · ${end}/${doc.pageCount} pages`,
            status: "running",
            href: `/pdf/?doc=${encodeURIComponent(doc.id)}`,
            done: end,
            total: doc.pageCount,
          });
        }
        opts?.onEngine?.({ engine: "xberg", backend: xb.backend, elapsedMs: xb.elapsedMs });
        upsertBackgroundJob({
          id: jobId,
          kind: "pdf",
          title: `Indexed ${doc.name}`,
          detail: `Xberg · ${doc.pageCount} pages (${xb.elapsedMs} ms)`,
          status: "done",
          href: `/pdf/?doc=${encodeURIComponent(doc.id)}`,
          done: doc.pageCount,
          total: doc.pageCount,
        });
        return current;
      }
    }

    opts?.onEngine?.({ engine: "pdfjs" });
    const pdf = await openPdf(doc.id, doc.blob);
    const BATCH = 20;
    let current: PdfDoc = { ...doc, textEngine: doc.indexedPages > 0 ? doc.textEngine : "pdfjs" };
    for (let start = doc.indexedPages + 1; start <= doc.pageCount; start += BATCH) {
      const end = Math.min(doc.pageCount, start + BATCH - 1);
      const pages: PdfPageText[] = [];
      for (let p = start; p <= end; p++) {
        let text = "";
        try {
          text = await getPageText(pdf, p);
        } catch {
          text = "";
        }
        pages.push(pageRecord(p, text));
      }
      await putMany("pdfPages", pages);
      current = { ...current, indexedPages: end };
      await putOne("pdfDocs", current);
      pageCache.delete(doc.id);
      onProgress?.(end, doc.pageCount);
      upsertBackgroundJob({
        id: jobId,
        kind: "pdf",
        title: `Indexing ${doc.name}`,
        detail: `${end}/${doc.pageCount} pages…`,
        status: "running",
        href: `/pdf/?doc=${encodeURIComponent(doc.id)}`,
        done: end,
        total: doc.pageCount,
      });
    }
    upsertBackgroundJob({
      id: jobId,
      kind: "pdf",
      title: `Indexed ${doc.name}`,
      detail: `${doc.pageCount} pages ready`,
      status: "done",
      href: `/pdf/?doc=${encodeURIComponent(doc.id)}`,
      done: doc.pageCount,
      total: doc.pageCount,
    });
    return current;
  } catch (e) {
    upsertBackgroundJob({
      id: jobId,
      kind: "pdf",
      title: `PDF indexing failed`,
      detail: (e as Error).message,
      status: "error",
      href: `/pdf/?doc=${encodeURIComponent(doc.id)}`,
    });
    throw e;
  }
}

/** Re-indexes every page of an existing PDF from scratch (e.g. with Xberg or OCR enabled). */
export async function reindexPdf(
  doc: PdfDoc,
  onProgress?: (done: number, total: number) => void,
  opts?: IndexPdfOptions,
): Promise<PdfDoc> {
  const resetDoc: PdfDoc = { ...doc, indexedPages: 0 };
  pageCache.delete(doc.id);
  return indexPdf(resetDoc, onProgress, { ...opts, forceXberg: true });
}

const pageCache = new Map<string, PdfPageText[]>();

export function clearPdfPageCache(): void {
  pageCache.clear();
}

export async function loadPageTexts(docId: string): Promise<PdfPageText[]> {
  const hit = pageCache.get(docId);
  if (hit) return hit;
  const pages = (await getByIndex("pdfPages", "docId", docId)).sort((a, b) => a.page - b.page);
  pageCache.set(docId, pages);
  return pages;
}

export async function getPageTexts(docId: string, pages: number[]): Promise<PdfPageText[]> {
  const all = await loadPageTexts(docId);
  const want = new Set(pages);
  return all.filter((p) => want.has(p.page));
}

export async function getPdfDoc(docId: string): Promise<PdfDoc | undefined> {
  return getOne("pdfDocs", docId);
}

export async function setPageOffset(docId: string, offset: number): Promise<void> {
  const doc = await getOne("pdfDocs", docId);
  if (doc) await putOne("pdfDocs", { ...doc, pageOffset: offset, updatedAt: Date.now() });
}

/** Renames a stored PDF in IndexedDB without altering its binary blob, search index, outline, or linked notes. */
export async function renamePdfDoc(docId: string, newName: string): Promise<PdfDoc | undefined> {
  const clean = newName.trim().slice(0, 180);
  if (!clean) return undefined;
  const doc = await getOne("pdfDocs", docId);
  if (!doc) return undefined;
  const updated: PdfDoc = { ...doc, name: clean, updatedAt: Date.now() };
  await putOne("pdfDocs", updated);
  return updated;
}

/** Persists the last viewed 1-based page on a PDF so reading resumes cleanly across sessions & synced devices. */
/** Marks pages as read (no-op if already marked). Doesn't bump updatedAt: page sets merge by union, not by time. */
export async function markPdfPagesRead(docId: string, pages: number[]): Promise<void> {
  const doc = await getOne("pdfDocs", docId);
  if (!doc) return;
  const next = unionPages(doc.readPages, pages.filter((p) => p <= doc.pageCount));
  if (next.length === (doc.readPages?.length ?? 0)) return;
  await putOne("pdfDocs", { ...doc, readPages: next });
  notifyStudyProgressChanged();
}

/** A page quiz covered start..end: those pages count as read and quizzed, and "start reading here" is cleared. */
export async function markPdfPagesQuizzed(docId: string, start: number, end: number): Promise<void> {
  const doc = await getOne("pdfDocs", docId);
  if (!doc) return;
  const pages = pageRange(start, Math.min(end, doc.pageCount));
  await putOne("pdfDocs", {
    ...doc,
    readPages: unionPages(doc.readPages, pages),
    quizzedPages: unionPages(doc.quizzedPages, pages),
    readingStart: 0,
    readingStartAt: Date.now(),
  });
  notifyPdfDocsChanged();
  notifyStudyProgressChanged();
}

/** "Start reading here" for the page quiz (null clears it). */
export async function setPdfReadingStart(docId: string, page: number | null): Promise<void> {
  const doc = await getOne("pdfDocs", docId);
  if (!doc) return;
  await putOne("pdfDocs", { ...doc, readingStart: page ?? 0, readingStartAt: Date.now() });
  notifyPdfDocsChanged();
  notifyStudyProgressChanged();
}

export async function setPdfLastPage(docId: string, page: number): Promise<void> {
  const doc = await getOne("pdfDocs", docId);
  if (!doc || page < 1 || page > doc.pageCount || doc.lastPage === page) return;
  await putOne("pdfDocs", { ...doc, lastPage: page, updatedAt: Date.now() });
}

/** Lazily backfills a deterministic content fingerprint on legacy PDFs imported before v7. */
export async function ensurePdfFingerprint(doc: PdfDoc): Promise<PdfDoc> {
  if (doc.fingerprint) return doc;
  const fingerprint = await computePdfFingerprint(doc.blob);
  const updated: PdfDoc = { ...doc, fingerprint };
  await putOne("pdfDocs", updated);
  return updated;
}

export const printedPage = (pdfPage: number, offset: number) => pdfPage + offset;

// ---------- Search ----------

export { normalizeSearchText, termVariants };

export interface SearchHit {
  docId: string;
  page: number;
  score: number;
  snippet: { before: string; match: string; after: string };
}

/** Splits a query into terms; "quoted phrases" stay together. */
export function parseQuery(q: string): string[] {
  const terms: string[] = [];
  const re = /"([^"]+)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) {
    const t = normalizeSearchText(m[1] ?? m[2]);
    if (t.length >= 2) terms.push(t);
  }
  return terms;
}

/** Positions of every match of a term (any variant) in normalized text, as [start, end) pairs. */
function findTerm(norm: string, term: string): [number, number][] {
  const out: [number, number][] = [];
  for (const v of termVariants(term)) {
    let i = norm.indexOf(v);
    while (i >= 0 && out.length < 200) {
      out.push([i, i + v.length]);
      i = norm.indexOf(v, i + v.length);
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
}

const isWordChar = (c: string | undefined) => !!c && /[a-z0-9]/.test(c);

/** Normalized page text, cached per page object (page arrays are cached per document). */
const normCache = new WeakMap<PdfPageText, string>();
function normalizedPage(p: PdfPageText): string {
  let n = normCache.get(p);
  if (n === undefined) {
    n = normalizeSearchText(p.text);
    normCache.set(p, n);
  }
  return n;
}

/** Regex that finds a term (any variant) in raw text, tolerating any spacing/punctuation between its words. */
function rawTermRegex(term: string, flags = "i"): RegExp {
  const alts = termVariants(term)
    .sort((a, b) => b.length - a.length)
    .map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[\\s\\W]+"));
  return new RegExp(`(${alts.join("|")})`, flags);
}

/** A short excerpt around the first match: from the original text when the match is found there, else from the normalized text. */
function snippetFor(raw: string, norm: string, term: string, normMatch: [number, number]): SearchHit["snippet"] {
  const m = rawTermRegex(term).exec(raw);
  const [text, first, firstEnd] = m ? [raw, m.index, m.index + m[0].length] : [norm, normMatch[0], normMatch[1]];
  const start = Math.max(0, first - 80);
  const end = Math.min(text.length, firstEnd + 120);
  return {
    before: (start > 0 ? "…" : "") + text.slice(start, first).replace(/\s+/g, " "),
    match: text.slice(first, firstEnd).replace(/\s+/g, " "),
    after: text.slice(firstEnd, end).replace(/\s+/g, " ") + (end < text.length ? "…" : ""),
  };
}

/**
 * Searches page texts. Every term must appear (singular/plural and line-break hyphenation tolerated).
 * Ranking: whole-word matches beat partial ones, terms close together beat scattered ones, and `boostPages`
 * (e.g. pages in a chapter whose title matches) get a bonus.
 */
export function searchPageTexts(pages: PdfPageText[], query: string, limit = 200, opts?: { boostPages?: ReadonlySet<number> }): SearchHit[] {
  const terms = parseQuery(query);
  if (!terms.length) return [];
  const hits: SearchHit[] = [];
  for (const p of pages) {
    const norm = normalizedPage(p);
    let score = 0;
    let ok = true;
    const firstPositions: number[] = [];
    let firstMatch: [number, number] | null = null;
    let firstTerm = terms[0];
    for (const t of terms) {
      const found = findTerm(norm, t);
      if (!found.length) {
        ok = false;
        break;
      }
      for (const [a, b] of found.slice(0, 50)) score += isWordChar(norm[a - 1]) || isWordChar(norm[b]) ? 1 : 2;
      firstPositions.push(found[0][0]);
      if (!firstMatch) {
        firstMatch = found[0];
        firstTerm = t;
      }
    }
    if (!ok || !firstMatch) continue;
    if (terms.length > 1) {
      const spread = Math.max(...firstPositions) - Math.min(...firstPositions);
      if (spread < 120) score += 3;
      if (norm.includes(terms.join(" "))) score += 4;
    }
    if (opts?.boostPages?.has(p.page)) score += 5;
    hits.push({ docId: p.docId, page: p.page, score, snippet: snippetFor(p.text, norm, firstTerm, firstMatch) });
  }
  return hits.sort((a, b) => b.score - a.score || a.page - b.page).slice(0, limit);
}

/** Splits text into plain and matching parts so a viewer can wrap matches in <mark>. Works on the raw text. */
export function markSearchMatches(text: string, terms: string[]): { text: string; match: boolean }[] {
  if (!terms.length || !text) return [{ text, match: false }];
  const re = new RegExp(terms.map((t) => rawTermRegex(t, "").source).join("|"), "gi");
  const parts: { text: string; match: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (!m[0]) continue;
    if (m.index! > last) parts.push({ text: text.slice(last, m.index), match: false });
    parts.push({ text: m[0], match: true });
    last = m.index! + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), match: false });
  return parts;
}

export async function searchPdf(docId: string, query: string): Promise<SearchHit[]> {
  return searchPageTexts(await loadPageTexts(docId), query);
}

export interface MultiPdfHit extends SearchHit {
  printedPage: number;
  quality: "good" | "check" | "poor";
  /** Chapter / subchapter breadcrumb containing this page, when indexed */
  sectionTitle?: string;
}

export interface MultiPdfSearchGroup {
  docId: string;
  docName: string;
  pageCount: number;
  indexedPages: number;
  pageOffset: number;
  hits: MultiPdfHit[];
}

export interface MultiPdfSelectionItem {
  docId: string;
  docName: string;
  pages: number[];
  /** Subset of pages flagged as tabular/poor where Vision reading is recommended */
  visionPages?: number[];
}

/**
 * Searches across ALL indexed PDFs in parallel for a medical topic (outline chapter/subchapter boost
 * + phrase bonus + term density), returning top matching pages grouped cleanly by book.
 */
export async function searchAllPdfs(
  query: string,
  opts?: { docIds?: string[]; maxPerDoc?: number },
): Promise<MultiPdfSearchGroup[]> {
  const q = query.trim();
  const terms = parseQuery(q);
  if (!terms.length) return [];

  const maxPerDoc = opts?.maxPerDoc ?? 5;
  const allDocs = (await getAll("pdfDocs")).sort((a, b) => b.addedAt - a.addedAt);
  const docs = opts?.docIds?.length ? allDocs.filter((d) => opts.docIds!.includes(d.id)) : allDocs;
  const phrase = q.toLowerCase();
  const [{ pageQualityOf }, { findSectionForPage, inferOutlineFromPageTexts }] = await Promise.all([
    import("./pageQuality"),
    import("./pdfOutline"),
  ]);

  const groups = await Promise.all(
    docs.map(async (doc): Promise<MultiPdfSearchGroup> => {
      const pages = await loadPageTexts(doc.id);
      const outline = doc.outline?.length ? doc.outline : inferOutlineFromPageTexts(pages, doc.pageCount);
      const rawHits: MultiPdfHit[] = [];
      for (const p of pages) {
        const lower = p.text.toLowerCase();
        const section = findSectionForPage(outline, p.page);
        const secLower = section.breadcrumb.toLowerCase();
        if (!lower && !secLower) continue;

        let score = 0;
        if (secLower.includes(phrase)) score += 18;
        if (lower.includes(phrase)) score += 12;

        let matchedTerms = 0;
        let firstIdx = -1;
        for (const t of terms) {
          let count = 0;
          let i = lower.indexOf(t);
          const inSec = secLower.includes(t);
          if (i >= 0 || inSec) {
            matchedTerms++;
            if (i >= 0 && firstIdx < 0) firstIdx = i;
          }
          if (inSec) score += 6;
          while (i >= 0 && count < 40) {
            count++;
            i = lower.indexOf(t, i + t.length);
          }
          score += Math.min(8, count * 2);
        }
        // Require all terms for 1–2 term queries, or at least 60% of terms for longer multi-word queries
        const minTerms = terms.length <= 2 ? terms.length : Math.ceil(terms.length * 0.6);
        if (matchedTerms < minTerms || score <= 0) continue;
        const hitAt = firstIdx >= 0 ? firstIdx : 0;
        const start = Math.max(0, hitAt - 70);
        const end = Math.min(p.text.length, hitAt + terms[0].length + 110);
        const qual = pageQualityOf(p).quality;
        rawHits.push({
          docId: doc.id,
          page: p.page,
          printedPage: printedPage(p.page, doc.pageOffset ?? 0),
          quality: qual,
          sectionTitle: section.breadcrumb || undefined,
          score,
          snippet: {
            before: (start > 0 ? "…" : "") + p.text.slice(start, hitAt).replace(/\s+/g, " "),
            match: p.text.slice(hitAt, hitAt + terms[0].length),
            after: p.text.slice(hitAt + terms[0].length, end).replace(/\s+/g, " ") + (end < p.text.length ? "…" : ""),
          },
        });
      }
      rawHits.sort((a, b) => b.score - a.score || a.page - b.page);
      return {
        docId: doc.id,
        docName: doc.name,
        pageCount: doc.pageCount,
        indexedPages: doc.indexedPages,
        pageOffset: doc.pageOffset ?? 0,
        hits: rawHits.slice(0, maxPerDoc),
      };
    }),
  );

  return groups
    .filter((g) => g.hits.length > 0)
    .sort((a, b) => (b.hits[0]?.score ?? 0) - (a.hits[0]?.score ?? 0));
}

export const PDF_DOCS_CHANGED_EVENT = "fa-qbank:pdf-docs-changed";

function notifyPdfDocsChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(PDF_DOCS_CHANGED_EVENT));
  }
}

export async function listDocsFull(): Promise<PdfDoc[]> {
  return sortPdfDocs(await getAll("pdfDocs"));
}

/** Pure helper that moves `docId` one slot up or down within an ordered list of PDF IDs. */
export function computeReorderedPdfIds(orderedIds: string[], docId: string, direction: "up" | "down"): string[] {
  const idx = orderedIds.indexOf(docId);
  if (idx < 0) return [...orderedIds];
  const target = direction === "up" ? idx - 1 : idx + 1;
  if (target < 0 || target >= orderedIds.length) return [...orderedIds];
  const next = [...orderedIds];
  const [moved] = next.splice(idx, 1);
  next.splice(target, 0, moved);
  return next;
}

/** Marks one PDF as the default startup PDF (or pass null to clear the default pin). */
export async function setDefaultPdfDoc(docId: string | null): Promise<void> {
  const docs = await getAll("pdfDocs");
  if (!docs.length) return;
  const now = Date.now();
  const changed: PdfDoc[] = [];
  for (const d of docs) {
    const want = docId !== null && d.id === docId;
    if (!!d.isDefault !== want) {
      const next: PdfDoc = { ...d, updatedAt: now };
      if (want) next.isDefault = true;
      else delete next.isDefault;
      changed.push(next);
    }
  }
  if (changed.length) {
    await putMany("pdfDocs", changed);
    notifyPdfDocsChanged();
  }
}

/** Moves a PDF one position up or down in the saved PDF library order. */
export async function movePdfDocOrder(docId: string, direction: "up" | "down"): Promise<void> {
  const sorted = sortPdfDocs(await getAll("pdfDocs"));
  if (sorted.length < 2) return;
  const idx = sorted.findIndex((d) => d.id === docId);
  if (idx < 0) return;
  const target = direction === "up" ? idx - 1 : idx + 1;
  if (target < 0 || target >= sorted.length) return;
  // Don't silently swap past a pinned default PDF (unpin first if moving above/below it)
  if (sorted[idx].isDefault || sorted[target].isDefault) return;
  const nextIds = computeReorderedPdfIds(sorted.map((d) => d.id), docId, direction);
  const byId = new Map(sorted.map((d) => [d.id, d]));
  const now = Date.now();
  const updated: PdfDoc[] = nextIds.map((id, i) => ({
    ...byId.get(id)!,
    sortOrder: i,
    updatedAt: now,
  }));
  await putMany("pdfDocs", updated);
  notifyPdfDocsChanged();
}

const QBANK_NAME_RE =
  /(?:^|[\s._\-([/])(uw|uworld|nbme|cms|amboss|free\s*120|msra|passmed|passmedicine|quesmed|qbank|q-bank|self[- ]?assessment|practice\s+exam|practice\s+test|shelf|usmlerx|kaplan\s+q)(?:$|[\s._\-)\]/0-9])/i;

/** Infers whether a PDF is a Reference Book/Notes or an Imported QBank/Exam PDF. */
export function inferPdfCategory(
  doc: Pick<PdfDoc, "id" | "name" | "category">,
  importedQbankDocIds?: ReadonlySet<string>,
): "reference" | "qbank" {
  if (doc.category === "qbank" || doc.category === "reference") return doc.category;
  if (importedQbankDocIds?.has(doc.id)) return "qbank";
  if (QBANK_NAME_RE.test(doc.name)) return "qbank";
  return "reference";
}

/** Updates a stored PDF's category (`reference` or `qbank`) in IndexedDB. */
export async function setPdfCategory(docId: string, category: "reference" | "qbank"): Promise<void> {
  const doc = await getOne("pdfDocs", docId);
  if (!doc || doc.category === category) return;
  await putOne("pdfDocs", { ...doc, category });
  notifyPdfDocsChanged();
}

/** Returns the set of PDF docIds that have at least one imported QBank question linked to them. */
export async function loadImportedQbankPdfIds(): Promise<Set<string>> {
  try {
    const qs = await getAll("questions");
    const ids = new Set<string>();
    for (const q of qs) {
      if (q.origin === "imported" && q.sourceFact?.ref?.docId) {
        ids.add(q.sourceFact.ref.docId);
      }
    }
    return ids;
  } catch {
    return new Set();
  }
}

// ---------- Hand-off to the Create studio ----------

const SELECTION_KEY = "fa-qbank:pdf-selection";

export function stashSelection(docId: string, pages: number[]): void {
  try {
    sessionStorage.setItem(SELECTION_KEY, JSON.stringify({ docId, pages }));
  } catch {
    /* ignore */
  }
}

export function takeSelection(): { docId: string; pages: number[] } | null {
  try {
    const raw = sessionStorage.getItem(SELECTION_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(SELECTION_KEY);
    const v = JSON.parse(raw) as { docId?: unknown; pages?: unknown };
    if (typeof v.docId === "string" && Array.isArray(v.pages)) return { docId: v.docId, pages: v.pages.map(Number).filter((n) => n > 0) };
  } catch {
    /* ignore */
  }
  return null;
}
