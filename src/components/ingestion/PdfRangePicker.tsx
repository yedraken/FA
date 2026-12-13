"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { PdfDocChooser } from "@/components/pdf/PdfDocChooser";
import { PdfPageCanvas } from "@/components/pdf/PdfPageCanvas";
import { PdfDropzone } from "@/components/pdf/PdfDropzone";
import { input } from "@/components/ui/buttons";
import { listPdfDocs } from "@/lib/db/qbankDb";
import { getPdfDoc, loadPageTexts, PDF_DOCS_CHANGED_EVENT, printedPage } from "@/lib/pdf/pdfLibrary";
import {
  ensurePdfOutline,
  groupOutlineByChapter,
  mergePageRangeSelection,
  searchPdfOutline,
  sectionSelectionState,
} from "@/lib/pdf/pdfOutline";
import { formatPageList, openPdf, parsePageRange } from "@/lib/pdf/pdfProcessor";
import type { PdfDoc, PdfOutlineNode } from "@/lib/types";

export interface PdfPick {
  docId: string | null;
  pages: number[];
  vision: boolean;
}

type DocMeta = Omit<PdfDoc, "blob">;
const THUMB_LIMIT = 24;

export function PdfRangePicker({
  value,
  onChange,
  what,
  autoSelectAllMax,
}: {
  value: PdfPick;
  onChange: (v: PdfPick) => void;
  /** e.g. "a question PDF" */
  what?: string;
  /** If set, automatically selects all pages (1..N) when picking/dropping a PDF with <= N pages */
  autoSelectAllMax?: number;
}) {
  const [docs, setDocs] = useState<DocMeta[]>([]);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [outline, setOutline] = useState<PdfOutlineNode[]>([]);
  const [outlineLoading, setOutlineLoading] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(true);
  const [outlineFilter, setOutlineFilter] = useState("");
  const [expandedChapters, setExpandedChapters] = useState<Set<string>>(new Set());
  const [rangeText, setRangeText] = useState(() => formatPageList(value.pages));
  const [usePrinted, setUsePrinted] = useState(false);
  const lastEmittedRef = useRef<string | null>(null);
  const inputFocusedRef = useRef(false);

  const refreshDocs = useCallback(() => listPdfDocs().then(setDocs).catch(() => setDocs([])), []);
  useEffect(() => {
    void refreshDocs();
    const onChanged = () => void refreshDocs();
    window.addEventListener(PDF_DOCS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(PDF_DOCS_CHANGED_EVENT, onChanged);
  }, [refreshDocs]);

  // Nothing chosen yet (or the chosen PDF was deleted) → pick the most recently added PDF so there's no
  // silent "Choose a PDF…" step before anything works.
  useEffect(() => {
    if (!docs.length) return;
    if (!value.docId || !docs.some((d) => d.id === value.docId)) onChange({ ...value, docId: docs[0].id, pages: [] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, value.docId]);

  const doc = docs.find((d) => d.id === value.docId) ?? null;
  const offset = doc?.pageOffset ?? 0;
  const pagesKey = `${value.docId ?? ""}|${value.pages.join(",")}`;

  useEffect(() => {
    // Never clobber text the user is actively typing (e.g. "1-" on the way to "1-11").
    // Only resync when the selection changed from outside (switched PDF, library hand-off, etc.).
    if (lastEmittedRef.current === pagesKey || inputFocusedRef.current) return;
    lastEmittedRef.current = pagesKey;
    setRangeText(formatPageList(usePrinted ? value.pages.map((p) => printedPage(p, offset)) : value.pages));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pagesKey]);

  useEffect(() => {
    let alive = true;
    setPdf(null);
    setOutlineFilter("");
    setExpandedChapters(new Set());
    if (!value.docId) {
      setOutline([]);
      setOutlineLoading(false);
      return;
    }
    const cachedMeta = docs.find((x) => x.id === value.docId);
    if (cachedMeta?.outline?.length) {
      setOutline(cachedMeta.outline);
    } else {
      setOutline([]);
    }
    setOutlineLoading(true);
    void (async () => {
      try {
        const d = await getPdfDoc(value.docId!);
        if (!d || !alive) return;
        if (d.outline?.length) setOutline(d.outline);
        const [p, texts] = await Promise.all([openPdf(d.id, d.blob), loadPageTexts(d.id).catch(() => [])]);
        if (!alive) return;
        setPdf(p);
        const nodes = await ensurePdfOutline(d, p, texts).catch(() => d.outline ?? []);
        if (!alive) return;
        setOutline(nodes);
      } catch {
        /* ignore pdf open errors */
      } finally {
        if (alive) setOutlineLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.docId]);

  const defaultPagesFor = (pageCount: number): number[] =>
    autoSelectAllMax && pageCount > 0 && pageCount <= autoSelectAllMax
      ? Array.from({ length: pageCount }, (_, i) => i + 1)
      : [];

  const applyRange = (text: string, printed = usePrinted) => {
    setRangeText(text);
    if (!doc) return;
    const max = printed ? doc.pageCount + offset : doc.pageCount;
    let pages = parsePageRange(text, Math.max(1, max));
    if (printed) pages = pages.map((p) => p - offset).filter((p) => p >= 1 && p <= doc.pageCount);
    lastEmittedRef.current = `${value.docId ?? ""}|${pages.join(",")}`;
    onChange({ ...value, pages });
  };

  const setPages = (pages: number[]) => {
    lastEmittedRef.current = `${value.docId ?? ""}|${pages.join(",")}`;
    onChange({ ...value, pages });
    setRangeText(formatPageList(usePrinted ? pages.map((p) => printedPage(p, offset)) : pages));
  };

  const selectedSet = useMemo(() => new Set(value.pages), [value.pages]);
  const chapterGroups = useMemo(() => groupOutlineByChapter(outline), [outline]);
  const filteredOutline = useMemo(
    () => (outlineFilter.trim() ? searchPdfOutline(outline, outlineFilter) : outline),
    [outline, outlineFilter],
  );
  const expandableIds = useMemo(
    () => chapterGroups.filter((g) => g.parent && g.children.length > 0).map((g) => g.parent!.id),
    [chapterGroups],
  );
  const hasAiOutline = useMemo(() => outline.some((n) => n.source === "ai"), [outline]);

  const toggleChapter = (id: string) => {
    setExpandedChapters((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const pickSection = (node: PdfOutlineNode, mode: "replace" | "toggle") => {
    if (!doc) return;
    const next = mergePageRangeSelection(value.pages, node.startPage, node.endPage, doc.pageCount, mode);
    setPages(next);
  };

  const formatNodeRange = (node: PdfOutlineNode) => {
    const lo = usePrinted && offset ? printedPage(node.startPage, offset) : node.startPage;
    const hi = usePrinted && offset ? printedPage(node.endPage, offset) : node.endPage;
    const prefix = usePrinted && offset ? "FA " : "p.";
    return node.startPage === node.endPage ? `${prefix}${lo}` : `${prefix}${lo}–${hi}`;
  };

  const thumbs = useMemo(() => value.pages.slice(0, THUMB_LIMIT), [value.pages]);

  if (!docs.length) {
    return (
      <div className="space-y-3">
        <PdfDropzone
          what={what}
          onImported={(d) => {
            void refreshDocs();
            onChange({ docId: d.id, pages: defaultPagesFor(d.pageCount), vision: value.vision });
          }}
        />
        <p className="text-xs text-app-muted">{what ? "The PDF is stored in your PDF library and indexed for search, so you only add it once." : "The PDF is stored in your PDF library and every page is indexed for search, so you only add it once."}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 text-sm sm:min-w-64">
          <span className="mb-1 block font-medium">PDF</span>
          <PdfDocChooser
            docs={docs}
            value={value.docId}
            onDocsChanged={() => void refreshDocs()}
            onChange={(nextId) => {
              const nextDoc = docs.find((d) => d.id === nextId);
              onChange({ docId: nextId, pages: nextDoc ? defaultPagesFor(nextDoc.pageCount) : [], vision: value.vision });
            }}
          />
        </div>
        <Link href={value.docId ? `/pdf/?doc=${value.docId}` : "/pdf/"} prefetch={false} className="pb-2 text-sm font-medium text-app-accent hover:underline">
          Open full PDF workspace →
        </Link>
      </div>

      {doc && (
        <>
          {/* Built-in Chapters & Subchapters picker (includes AI-fixed outlines) */}
          {(outline.length > 0 || outlineLoading) && (
            <div className="rounded-xl border border-app-border bg-app-bg/40 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOutlineOpen((v) => !v)}
                  aria-expanded={outlineOpen}
                  className="flex items-center gap-1.5 text-left text-xs font-semibold text-app-text hover:text-app-accent"
                >
                  <span>{outlineOpen ? "▾" : "▸"}</span>
                  <span>Pick by Chapter &amp; Subchapter</span>
                </button>
                {outline.length > 0 && (
                  <span className="rounded-full bg-app-surface px-2 py-0.5 text-[11px] text-app-muted border border-app-border">
                    {chapterGroups.filter((g) => g.parent).length || outline.length} chapters · {outline.length} sections
                    {hasAiOutline ? " · AI-fixed" : ""}
                  </span>
                )}
                {outlineLoading && outline.length === 0 && (
                  <span className="text-[11px] text-app-muted">Loading chapters…</span>
                )}
                <span className="flex-1" />
                {outlineOpen && !outlineFilter.trim() && expandableIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const allExp = expandableIds.every((id) => expandedChapters.has(id));
                      setExpandedChapters(allExp ? new Set() : new Set(expandableIds));
                    }}
                    className="text-[11px] text-app-muted hover:text-app-text"
                  >
                    {expandableIds.every((id) => expandedChapters.has(id)) ? "Collapse all" : "Expand all"}
                  </button>
                )}
              </div>

              {outlineOpen && outline.length > 0 && (
                <div className="mt-2.5 space-y-2">
                  <input
                    className={`${input} py-1.5 text-xs`}
                    value={outlineFilter}
                    onChange={(e) => setOutlineFilter(e.target.value)}
                    placeholder="Filter chapters, subchapters & topics…"
                    aria-label="Filter PDF chapters and subchapters"
                  />

                  {outlineFilter.trim() ? (
                    filteredOutline.length === 0 ? (
                      <p className="py-2 text-center text-xs text-app-muted">No chapters or subchapters match “{outlineFilter}”.</p>
                    ) : (
                      <ul className="thin-scroll max-h-60 space-y-1 overflow-y-auto pr-1">
                        {filteredOutline.map((node) => {
                          const state = sectionSelectionState(selectedSet, node.startPage, node.endPage, doc.pageCount);
                          const span = Math.max(1, node.endPage - node.startPage + 1);
                          return (
                            <li
                              key={node.id}
                              className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs transition ${
                                state === "full"
                                  ? "bg-app-accent-soft text-app-accent"
                                  : state === "partial"
                                    ? "bg-app-accent-soft/40 text-app-text"
                                    : "hover:bg-app-surface"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => pickSection(node, "replace")}
                                className="min-w-0 flex-1 text-left"
                                title={`Select "${node.title}" (${formatNodeRange(node)}, ${span}p)`}
                              >
                                <div className={`truncate ${node.level === 1 ? "font-semibold" : node.level === 2 ? "font-medium" : ""}`}>
                                  {node.title}
                                </div>
                                <div className="flex items-center gap-1.5 text-[10px] text-app-muted">
                                  <span>{formatNodeRange(node)}</span>
                                  <span>· {span}p</span>
                                  <span className="uppercase opacity-70">{node.level === 1 ? "ch" : node.level === 2 ? "sub" : "topic"}</span>
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => pickSection(node, "toggle")}
                                className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium transition ${
                                  state === "full"
                                    ? "border-app-accent bg-app-accent text-white"
                                    : "border-app-border bg-app-surface text-app-muted hover:border-app-accent hover:text-app-accent"
                                }`}
                                title={state === "full" ? "Remove these pages from selection" : "Add these pages to selection"}
                              >
                                {state === "full" ? "✓ Added" : "+ Add"}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )
                  ) : (
                    <ul className="thin-scroll max-h-64 space-y-1 overflow-y-auto pr-1">
                      {chapterGroups.map((group, gIdx) => {
                        const parent = group.parent;
                        const isExpanded = parent ? expandedChapters.has(parent.id) : true;
                        const renderChild = (child: PdfOutlineNode) => {
                          const state = sectionSelectionState(selectedSet, child.startPage, child.endPage, doc.pageCount);
                          const span = Math.max(1, child.endPage - child.startPage + 1);
                          return (
                            <li
                              key={child.id}
                              className={`flex items-center gap-1.5 rounded-lg py-1 pr-1.5 text-xs transition ${
                                child.level === 3 ? "pl-6" : "pl-3"
                              } ${
                                state === "full"
                                  ? "bg-app-accent-soft text-app-accent"
                                  : state === "partial"
                                    ? "bg-app-accent-soft/40 text-app-text"
                                    : "hover:bg-app-surface"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => pickSection(child, "replace")}
                                className="min-w-0 flex-1 text-left"
                                title={`Select "${child.title}" (${formatNodeRange(child)}, ${span}p)`}
                              >
                                <div className={`truncate ${child.level === 2 ? "font-medium text-app-text" : "text-app-muted"}`}>
                                  {child.level === 3 ? "• " : ""}{child.title}
                                </div>
                                <div className="text-[10px] text-app-muted">
                                  {formatNodeRange(child)} · {span}p
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => pickSection(child, "toggle")}
                                className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium transition ${
                                  state === "full"
                                    ? "border-app-accent bg-app-accent text-white"
                                    : "border-app-border bg-app-surface text-app-muted hover:border-app-accent hover:text-app-accent"
                                }`}
                                title={state === "full" ? "Remove these pages from selection" : "Add these pages to selection"}
                              >
                                {state === "full" ? "✓ Added" : "+ Add"}
                              </button>
                            </li>
                          );
                        };

                        if (!parent) {
                          return (
                            <li key={`orphan_${gIdx}`}>
                              <ul className="space-y-0.5">{group.children.map(renderChild)}</ul>
                            </li>
                          );
                        }

                        const state = sectionSelectionState(selectedSet, parent.startPage, parent.endPage, doc.pageCount);
                        const span = Math.max(1, parent.endPage - parent.startPage + 1);
                        return (
                          <li key={parent.id} className="rounded-lg">
                            <div
                              className={`flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-xs transition ${
                                state === "full"
                                  ? "bg-app-accent-soft text-app-accent"
                                  : state === "partial"
                                    ? "bg-app-accent-soft/40 text-app-text"
                                    : "hover:bg-app-surface"
                              }`}
                            >
                              {group.children.length > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => toggleChapter(parent.id)}
                                  aria-label={isExpanded ? `Collapse ${parent.title}` : `Expand ${parent.title}`}
                                  className="flex h-5 w-4 shrink-0 items-center justify-center rounded text-[10px] text-app-muted hover:bg-app-bg hover:text-app-text"
                                >
                                  {isExpanded ? "▾" : "▸"}
                                </button>
                              ) : (
                                <span className="inline-block w-4 shrink-0 text-center text-[10px] text-app-muted/50">·</span>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  pickSection(parent, "replace");
                                  if (group.children.length > 0 && !isExpanded) toggleChapter(parent.id);
                                }}
                                className="min-w-0 flex-1 text-left"
                                title={`Select "${parent.title}" (${formatNodeRange(parent)}, ${span}p)`}
                              >
                                <div className="truncate font-semibold">{parent.title}</div>
                                <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-app-muted">
                                  <span>{formatNodeRange(parent)}</span>
                                  <span>· {span}p</span>
                                  {group.children.length > 0 && (
                                    <span className="rounded bg-app-surface px-1 text-[10px] text-app-muted">
                                      {group.children.length} sub
                                    </span>
                                  )}
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => pickSection(parent, "toggle")}
                                className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium transition ${
                                  state === "full"
                                    ? "border-app-accent bg-app-accent text-white"
                                    : "border-app-border bg-app-surface text-app-muted hover:border-app-accent hover:text-app-accent"
                                }`}
                                title={state === "full" ? "Remove chapter pages from selection" : "Add chapter pages to selection"}
                              >
                                {state === "full" ? "✓ Added" : "+ Add"}
                              </button>
                            </div>
                            {isExpanded && group.children.length > 0 && (
                              <ul className="ml-3 mt-0.5 space-y-0.5 border-l border-app-border/70 pl-1">
                                {group.children.map(renderChild)}
                              </ul>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <p className="text-[11px] text-app-muted">
                    Click any chapter or subchapter to select its pages, or use <strong>+ Add</strong> to combine multiple sections.
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <label className="min-w-64 flex-1 text-sm">
              <span className="mb-1 block font-medium">Pages (single, ranges, or comma-separated)</span>
              <input
                className={input}
                placeholder={usePrinted ? "e.g. 312–318 (printed First Aid page numbers)" : "e.g. 1-11, 14, 18-20"}
                value={rangeText}
                onFocus={() => {
                  inputFocusedRef.current = true;
                }}
                onBlur={() => {
                  inputFocusedRef.current = false;
                }}
                onChange={(e) => applyRange(e.target.value)}
              />
            </label>
            <div className="flex flex-wrap items-center gap-1.5 pb-1 text-xs">
              <button
                type="button"
                className="rounded-md border border-app-border bg-app-surface px-2.5 py-1.5 font-medium hover:bg-app-bg"
                onClick={() => setPages(Array.from({ length: doc.pageCount }, (_, i) => i + 1))}
              >
                All pages (1–{doc.pageCount})
              </button>
              {doc.pageCount > 10 && (
                <button
                  type="button"
                  className="rounded-md border border-app-border bg-app-surface px-2.5 py-1.5 font-medium hover:bg-app-bg"
                  onClick={() => setPages(Array.from({ length: 10 }, (_, i) => i + 1))}
                >
                  First 10
                </button>
              )}
              {value.pages.length > 0 && (
                <button
                  type="button"
                  className="rounded-md px-2 py-1.5 text-app-muted hover:bg-app-bg hover:text-app-text"
                  onClick={() => setPages([])}
                >
                  Clear
                </button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={usePrinted}
                onChange={(e) => {
                  setUsePrinted(e.target.checked);
                  applyRange(rangeText, e.target.checked);
                }}
              />
              Printed FA page numbers{offset ? ` (offset ${offset > 0 ? "+" : ""}${offset})` : " (set offset in PDF library)"}
            </label>
            <label className="flex items-center gap-2" title="Rasterise the selected pages and send them to the vision model so tables, pathways and two-column layouts are read correctly.">
              <input type="checkbox" checked={value.vision} onChange={(e) => onChange({ ...value, vision: e.target.checked })} />
              Vision mode (tables &amp; diagrams)
            </label>
          </div>
          <p className="text-xs text-app-muted">
            {value.pages.length ? `${value.pages.length} page(s) selected: PDF ${formatPageList(value.pages)}` : "No pages selected."}
            {value.pages.length > 40 && " — large selections are processed in batches automatically."}
          </p>
          {pdf && thumbs.length > 0 && (
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
              {thumbs.map((p) => (
                <figure key={p} className="group relative overflow-hidden rounded-md border border-app-border">
                  <PdfPageCanvas pdf={pdf} page={p} width={150} />
                  <button
                    type="button"
                    aria-label={`Remove page ${p}`}
                    title={`Remove page ${p}`}
                    onClick={() => setPages(value.pages.filter((x) => x !== p))}
                    className="absolute right-1 top-1 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-bold text-white opacity-80 hover:bg-red-600 hover:opacity-100"
                  >
                    ✕
                  </button>
                  <figcaption className="border-t border-app-border px-2 py-1 text-center text-[11px] text-app-muted">
                    PDF {p}
                    {offset ? ` · FA ${printedPage(p, offset)}` : ""}
                  </figcaption>
                </figure>
              ))}
              {value.pages.length > THUMB_LIMIT && (
                <div className="grid place-items-center rounded-md border border-dashed border-app-border text-xs text-app-muted">+{value.pages.length - THUMB_LIMIT} more</div>
              )}
            </div>
          )}
        </>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer text-app-muted">Add another PDF</summary>
        <div className="mt-2">
          <PdfDropzone
            what={what}
            compact
            onImported={(d) => {
              void refreshDocs();
              onChange({ docId: d.id, pages: defaultPagesFor(d.pageCount), vision: value.vision });
            }}
          />
        </div>
      </details>
    </div>
  );
}
