"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { PdfPageCanvas } from "@/components/pdf/PdfPageCanvas";
import { PdfDropzone } from "@/components/pdf/PdfDropzone";
import { input } from "@/components/ui/buttons";
import { listPdfDocs } from "@/lib/db/qbankDb";
import { getPdfDoc, printedPage } from "@/lib/pdf/pdfLibrary";
import { formatPageList, openPdf, parsePageRange } from "@/lib/pdf/pdfProcessor";
import type { PdfDoc } from "@/lib/types";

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
  const [rangeText, setRangeText] = useState(() => formatPageList(value.pages));
  const [usePrinted, setUsePrinted] = useState(false);
  const lastEmittedRef = useRef<string | null>(null);
  const inputFocusedRef = useRef(false);

  const refreshDocs = useCallback(() => listPdfDocs().then(setDocs).catch(() => setDocs([])), []);
  useEffect(() => {
    void refreshDocs();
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
    if (!value.docId) return;
    getPdfDoc(value.docId).then((d) => {
      if (!d || !alive) return;
      openPdf(d.id, d.blob).then((p) => alive && setPdf(p)).catch(() => undefined);
    });
    return () => {
      alive = false;
    };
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
        <p className="text-xs text-app-muted">{what ? "The PDF is stored in your PDF library and indexed for search, so you only add it once." : "The PDF is stored in your First Aid library and every page is indexed for search, so you only add it once."}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-64 flex-1 text-sm">
          <span className="mb-1 block font-medium">PDF</span>
          <select
            className={input}
            value={value.docId ?? ""}
            onChange={(e) => {
              const nextId = e.target.value || null;
              const nextDoc = docs.find((d) => d.id === nextId);
              onChange({ docId: nextId, pages: nextDoc ? defaultPagesFor(nextDoc.pageCount) : [], vision: value.vision });
            }}
          >
            <option value="">Choose a PDF from your library…</option>
            {docs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} — {d.pageCount} pages{d.indexedPages < d.pageCount ? ` (indexing ${d.indexedPages}/${d.pageCount})` : ""}
              </option>
            ))}
          </select>
        </label>
        <Link href={value.docId ? `/pdf/?doc=${value.docId}` : "/pdf/"} prefetch={false} className="pb-2 text-sm font-medium text-app-accent hover:underline">
          Search &amp; browse pages →
        </Link>
      </div>

      {doc && (
        <>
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
