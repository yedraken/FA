// Checkpoints for Reservoir PDF figure scans. A scan that is stopped, interrupted by a reload, or killed by Android
// can be resumed: finished pages come back from the page cache instantly (no repeated AI calls), and only the
// remaining pages are scanned. Stored in the disposable cache database (never in backups).

import { cacheDelete, cacheDeletePrefix, cacheGet, cacheSet } from "../db/cacheDb";
import type { PageScanCache, ScannedPage } from "./pdfFigures";

export interface ScanCheckpoint {
  docId: string;
  docName: string;
  pages: number[];
  /** Pages finished so far (may lag the page cache by a moment; the page cache is the source of truth) */
  done: number[];
  includeVectors: boolean;
  aiOn: boolean;
  startedAt: number;
  updatedAt: number;
  finished: boolean;
}

const jobKey = (docId: string) => `figscan:job:${docId}`;
const pagePrefix = (docId: string) => `figscan:page:${docId}:`;
const pageKey = (docId: string, vectors: boolean, page: number) => `${pagePrefix(docId)}${vectors ? "v" : "r"}:${page}`;

/** Cached pages expire after two weeks (re-scanning is free locally; this only bounds storage). */
export const PAGE_CACHE_MS = 14 * 24 * 3600_000;
/** A single cached page larger than this (many big images) isn't worth the storage. */
const MAX_PAGE_CHARS = 12_000_000;

export function loadScanCheckpoint(docId: string): Promise<ScanCheckpoint | undefined> {
  return cacheGet<ScanCheckpoint>(jobKey(docId)).catch(() => undefined);
}

export function saveScanCheckpoint(cp: ScanCheckpoint): Promise<void> {
  return cacheSet(jobKey(cp.docId), { ...cp, updatedAt: Date.now() }).catch(() => {});
}

/** Forget a scan; with `pages` also drop its cached page results so the next scan starts from scratch. */
export async function discardScanCheckpoint(docId: string, opts: { pages?: boolean } = {}): Promise<void> {
  await cacheDelete(jobKey(docId));
  if (opts.pages) await cacheDeletePrefix(pagePrefix(docId));
}

export function remainingPages(cp: Pick<ScanCheckpoint, "pages" | "done">): number[] {
  const done = new Set(cp.done);
  return cp.pages.filter((p) => !done.has(p));
}

export function scanProgressLabel(cp: Pick<ScanCheckpoint, "pages" | "done" | "updatedAt">, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - cp.updatedAt) / 60000));
  const ago = mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} d ago`;
  return `${new Set(cp.done).size} of ${cp.pages.length} pages done · last activity ${ago}`;
}

function pageSize(d: ScannedPage): number {
  let n = 0;
  for (const im of [...d.rasters, ...d.vectors, ...(d.ai ?? [])]) n += im.dataUrl?.length ?? 0;
  return n;
}

export function pageCacheFor(docId: string, includeVectors: boolean): PageScanCache {
  return {
    get: (page) => cacheGet<ScannedPage>(pageKey(docId, includeVectors, page), PAGE_CACHE_MS),
    put: async (page, data) => {
      if (pageSize(data) > MAX_PAGE_CHARS) return;
      await cacheSet(pageKey(docId, includeVectors, page), data);
    },
  };
}

/**
 * Tracks finished pages in memory and writes the checkpoint at most every `everyMs` (and on flush), so a
 * thousand-page scan doesn't do a thousand checkpoint writes.
 */
export function checkpointWriter(cp: ScanCheckpoint, everyMs = 1500) {
  const done = new Set(cp.done);
  let last = 0;
  let pending: Promise<void> | null = null;
  const write = (finished = false) => {
    cp = { ...cp, done: [...done], finished };
    last = Date.now();
    pending = saveScanCheckpoint(cp);
    return pending;
  };
  return {
    pageDone(page: number) {
      done.add(page);
      if (Date.now() - last >= everyMs) void write();
    },
    flush: (finished = false) => write(finished),
    get doneCount() {
      return done.size;
    },
  };
}
