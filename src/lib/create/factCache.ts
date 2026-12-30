// Reusable structured fact extraction cache keyed by (document/source key, page, exam)
// so re-opening or re-generating from previously extracted First Aid / PDF pages avoids redundant AI calls.

import type { Exam, ExtractedFact } from "../types";

const CACHE_KEY = "fa-qbank:fact-cache:v1";
const MAX_ENTRIES = 160;
const TTL_MS = 14 * 86_400_000;

interface CachedPageFacts {
  key: string;
  docKey: string;
  page: number;
  exam: Exam;
  savedAt: number;
  textHash: string;
  facts: ExtractedFact[];
}

type CacheStore = Record<string, CachedPageFacts>;

function hashText(s: string): string {
  let h = 2166136261;
  const trimmed = s.trim();
  for (let i = 0; i < trimmed.length; i++) {
    h ^= trimmed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${trimmed.length}:${(h >>> 0).toString(36)}`;
}

function readStore(): CacheStore {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as CacheStore;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(store: CacheStore): void {
  if (typeof window === "undefined") return;
  try {
    const now = Date.now();
    const entries = Object.values(store)
      .filter((e) => now - e.savedAt <= TTL_MS)
      .sort((a, b) => b.savedAt - a.savedAt)
      .slice(0, MAX_ENTRIES);
    const pruned: CacheStore = {};
    for (const e of entries) pruned[e.key] = e;
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(pruned));
  } catch {
    /* ignore quota errors */
  }
}

function entryKey(docKey: string, page: number, exam: Exam): string {
  return `${docKey}|${exam}|${page}`;
}

export function getCachedFactsForPages(
  docKey: string,
  pages: readonly { page: number; text: string }[],
  exam: Exam,
): { cachedFacts: ExtractedFact[]; cachedPages: number[]; missingPages: number[] } {
  const store = readStore();
  const now = Date.now();
  const cachedFacts: ExtractedFact[] = [];
  const cachedPages: number[] = [];
  const missingPages: number[] = [];

  for (const p of pages) {
    const k = entryKey(docKey, p.page, exam);
    const hit = store[k];
    if (hit && now - hit.savedAt <= TTL_MS && hit.textHash === hashText(p.text) && hit.facts.length > 0) {
      cachedPages.push(p.page);
      cachedFacts.push(...hit.facts.map((f) => ({ ...f, selected: true })));
    } else {
      missingPages.push(p.page);
    }
  }
  return { cachedFacts, cachedPages, missingPages };
}

export function putCachedFactsForPages(
  docKey: string,
  pageTexts: Map<number, string>,
  facts: readonly ExtractedFact[],
  exam: Exam,
): void {
  if (!docKey || !facts.length) return;
  const byPage = new Map<number, ExtractedFact[]>();
  for (const f of facts) {
    const pg = f.sourceRef?.pdfPage;
    if (!pg) continue;
    const list = byPage.get(pg) ?? [];
    list.push(f);
    byPage.set(pg, list);
  }
  if (!byPage.size) return;
  const store = readStore();
  const now = Date.now();
  for (const [page, list] of byPage.entries()) {
    const text = pageTexts.get(page);
    if (!text) continue;
    const key = entryKey(docKey, page, exam);
    store[key] = {
      key,
      docKey,
      page,
      exam,
      savedAt: now,
      textHash: hashText(text),
      facts: list,
    };
  }
  writeStore(store);
}

export function cachedFactStats(): { pages: number; facts: number } {
  const store = readStore();
  const now = Date.now();
  const live = Object.values(store).filter((e) => now - e.savedAt <= TTL_MS);
  return {
    pages: live.length,
    facts: live.reduce((s, e) => s + e.facts.length, 0),
  };
}

export function clearFactCache(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(CACHE_KEY);
  } catch {
    /* ignore */
  }
}
