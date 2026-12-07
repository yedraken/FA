"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { btn, input } from "@/components/ui/buttons";
import { listPdfDocs } from "@/lib/db/qbankDb";
import { searchAllPdfs, type MultiPdfSearchGroup, type MultiPdfSelectionItem } from "@/lib/pdf/pdfLibrary";
import type { PdfDoc } from "@/lib/types";

type DocMeta = Omit<PdfDoc, "blob">;

/**
 * Compact, zero-clutter Multi-PDF Topic Gatherer:
 * Type one medical topic -> searches ALL indexed PDFs in parallel -> shows a clean per-book
 * checklist of top matching pages with automatic Vision hints for tabular/complex pages.
 */
export function MultiPdfTopicGatherer({
  selection,
  onChange,
  autoVisionTables,
  onAutoVisionTablesChange,
  onTopicPicked,
}: {
  selection: MultiPdfSelectionItem[];
  onChange: (next: MultiPdfSelectionItem[]) => void;
  autoVisionTables: boolean;
  onAutoVisionTablesChange: (v: boolean) => void;
  onTopicPicked?: (topic: string) => void;
}) {
  const [docs, setDocs] = useState<DocMeta[]>([]);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [groups, setGroups] = useState<MultiPdfSearchGroup[]>([]);
  const [searchedQuery, setSearchedQuery] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void listPdfDocs()
      .then(setDocs)
      .catch(() => setDocs([]));
  }, []);

  const indexedDocs = useMemo(() => docs.filter((d) => d.indexedPages > 0), [docs]);

  const totalSelectedPages = useMemo(
    () => selection.reduce((sum, item) => sum + item.pages.length, 0),
    [selection],
  );
  const totalVisionPages = useMemo(
    () => selection.reduce((sum, item) => sum + (item.visionPages?.length ?? 0), 0),
    [selection],
  );

  const isSelected = (docId: string, page: number) =>
    selection.some((s) => s.docId === docId && s.pages.includes(page));

  const togglePage = (group: MultiPdfSearchGroup, page: number, quality: "good" | "check" | "poor") => {
    const existing = selection.find((s) => s.docId === group.docId);
    let next: MultiPdfSelectionItem[];
    if (existing) {
      const has = existing.pages.includes(page);
      const pages = has ? existing.pages.filter((p) => p !== page) : [...existing.pages, page].sort((a, b) => a - b);
      const visionSet = new Set(existing.visionPages ?? []);
      if (has) visionSet.delete(page);
      else if (quality !== "good") visionSet.add(page);
      next = pages.length
        ? selection.map((s) => (s.docId === group.docId ? { ...s, pages, visionPages: [...visionSet].sort((a, b) => a - b) } : s))
        : selection.filter((s) => s.docId !== group.docId);
    } else {
      next = [
        ...selection,
        {
          docId: group.docId,
          docName: group.docName,
          pages: [page],
          visionPages: quality !== "good" ? [page] : [],
        },
      ];
    }
    onChange(next);
  };

  const runSearch = async () => {
    const q = query.trim();
    if (!q || searching) return;
    setSearching(true);
    setErr(null);
    try {
      const found = await searchAllPdfs(q, { maxPerDoc: 4 });
      setGroups(found);
      setSearchedQuery(q);
      onTopicPicked?.(q);
      // Auto-select top 2 matching pages per book (up to 8 total pages across books)
      const autoSel: MultiPdfSelectionItem[] = [];
      let budget = 8;
      for (const g of found) {
        if (budget <= 0) break;
        const take = g.hits.slice(0, Math.min(2, budget));
        if (!take.length) continue;
        budget -= take.length;
        autoSel.push({
          docId: g.docId,
          docName: g.docName,
          pages: take.map((h) => h.page).sort((a, b) => a - b),
          visionPages: take.filter((h) => h.quality !== "good").map((h) => h.page).sort((a, b) => a - b),
        });
      }
      onChange(autoSel);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSearching(false);
    }
  };

  if (docs.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-app-border bg-app-bg/40 p-4 text-center text-xs text-app-muted">
        No PDFs in your library yet.{" "}
        <Link href="/pdf/" prefetch={false} className="font-medium text-app-accent underline">
          Import your books &amp; notes in PDF Library →
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          className={`${input} min-w-0 flex-1 text-sm`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void runSearch();
            }
          }}
          placeholder={`Search across all ${indexedDocs.length} indexed PDF${indexedDocs.length === 1 ? "" : "s"} (e.g. nephrotic syndrome, atrial fibrillation, lithium)…`}
        />
        <button
          type="button"
          className={btn.primary}
          disabled={!query.trim() || searching || indexedDocs.length === 0}
          onClick={() => void runSearch()}
        >
          {searching ? "Searching…" : "Gather Pages"}
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-app-muted">
        <span>
          Searching across <strong>{indexedDocs.length}</strong> indexed PDF{indexedDocs.length === 1 ? "" : "s"}
          {docs.length > indexedDocs.length ? ` (${docs.length - indexedDocs.length} still indexing)` : ""}
        </span>
        {totalSelectedPages > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-app-accent-soft px-2.5 py-0.5 font-semibold text-app-accent">
              {totalSelectedPages} page{totalSelectedPages === 1 ? "" : "s"} across {selection.length} book{selection.length === 1 ? "" : "s"}
            </span>
            <button type="button" className="text-app-muted hover:text-app-bad" onClick={() => onChange([])}>
              Clear
            </button>
          </div>
        )}
      </div>

      {err && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-app-bad">{err}</p>}

      {searchedQuery && groups.length === 0 && !searching && (
        <p className="rounded-lg border border-app-border bg-app-bg/40 px-3 py-2.5 text-xs text-app-muted">
          No indexed pages matched <strong>&ldquo;{searchedQuery}&rdquo;</strong>. Try a shorter keyword (e.g. &ldquo;nephrotic&rdquo; or &ldquo;warfarin&rdquo;).
        </p>
      )}

      {groups.length > 0 && (
        <div className="space-y-2 rounded-xl border border-app-border bg-app-bg/30 p-3">
          {groups.map((g) => (
            <div key={g.docId} className="space-y-1.5 border-b border-app-border/60 pb-2.5 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-app-text">
                  📄 {g.docName.replace(/\.pdf$/i, "")}
                </span>
                <span className="text-[11px] text-app-muted">{g.hits.length} top match{g.hits.length === 1 ? "" : "es"}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {g.hits.map((h) => {
                  const active = isSelected(g.docId, h.page);
                  const needsVision = h.quality !== "good";
                  const tooltip = `${h.sectionTitle ? `[${h.sectionTitle}] ` : ""}${h.snippet.before}${h.snippet.match}${h.snippet.after}`;
                  return (
                    <button
                      key={`${g.docId}:${h.page}`}
                      type="button"
                      onClick={() => togglePage(g, h.page, h.quality)}
                      title={tooltip}
                      className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition ${
                        active
                          ? "border-app-accent bg-app-accent-soft font-semibold text-app-accent"
                          : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                      }`}
                    >
                      <span>{active ? "☑" : "☐"}</span>
                      <span className="shrink-0">p.{h.printedPage}</span>
                      {h.sectionTitle && (
                        <span className="max-w-[160px] truncate text-[11px] font-normal opacity-80">
                          · {h.sectionTitle}
                        </span>
                      )}
                      {needsVision && (
                        <span className="shrink-0 rounded bg-amber-500/15 px-1 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                          table/fig
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {totalSelectedPages > 0 && (
            <label className="flex items-start gap-2 pt-1 text-xs text-app-muted">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={autoVisionTables}
                onChange={(e) => onAutoVisionTablesChange(e.target.checked)}
              />
              <span>
                <strong className="text-app-text">Auto-read tabular/diagram pages with Vision</strong>{" "}
                {totalVisionPages > 0
                  ? `(${totalVisionPages} selected page${totalVisionPages === 1 ? "" : "s"} flagged as dense table/diagram — sends page snapshots only for those)`
                  : "(all selected pages extracted cleanly as text — Vision only activates if a selected page has dense tables)"}
              </span>
            </label>
          )}
        </div>
      )}
    </div>
  );
}
