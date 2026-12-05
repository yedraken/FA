"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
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

export function PdfRangePicker({ value, onChange, what }: { value: PdfPick; onChange: (v: PdfPick) => void; /** e.g. "a question PDF" */ what?: string }) {
  const [docs, setDocs] = useState<DocMeta[]>([]);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [rangeText, setRangeText] = useState(() => formatPageList(value.pages));
  const [usePrinted, setUsePrinted] = useState(false);

  const refreshDocs = useCallback(() => listPdfDocs().then(setDocs).catch(() => setDocs([])), []);
  useEffect(() => {
    void refreshDocs();
  }, [refreshDocs]);

  const doc = docs.find((d) => d.id === value.docId) ?? null;
  const offset = doc?.pageOffset ?? 0;

  useEffect(() => {
    setRangeText(formatPageList(usePrinted ? value.pages.map((p) => printedPage(p, offset)) : value.pages));
    // only when the selection is replaced from outside (e.g. "send pages from the PDF library")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.docId, value.pages.join(",")]);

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

  const applyRange = (text: string, printed = usePrinted) => {
    setRangeText(text);
    if (!doc) return;
    const max = printed ? doc.pageCount + offset : doc.pageCount;
    let pages = parsePageRange(text, Math.max(1, max));
    if (printed) pages = pages.map((p) => p - offset).filter((p) => p >= 1 && p <= doc.pageCount);
    onChange({ ...value, pages });
  };

  const thumbs = useMemo(() => value.pages.slice(0, THUMB_LIMIT), [value.pages]);

  if (!docs.length) {
    return (
      <div className="space-y-3">
        <PdfDropzone what={what}
          onImported={(d) => {
            void refreshDocs();
            onChange({ docId: d.id, pages: [], vision: value.vision });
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
            onChange={(e) => onChange({ docId: e.target.value || null, pages: [], vision: value.vision })}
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
              <span className="mb-1 block font-medium">Pages</span>
              <input
                className={input}
                placeholder={usePrinted ? "e.g. 312–318 (printed First Aid page numbers)" : "e.g. 1–6, 9"}
                value={rangeText}
                onChange={(e) => applyRange(e.target.value)}
              />
            </label>
            <label className="flex items-center gap-2 pb-2 text-sm">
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
            <label className="flex items-center gap-2 pb-2 text-sm" title="Rasterise the selected pages and send them to the vision model so tables, pathways and two-column layouts are read correctly.">
              <input type="checkbox" checked={value.vision} onChange={(e) => onChange({ ...value, vision: e.target.checked })} />
              Vision mode (tables & diagrams)
            </label>
          </div>
          <p className="text-xs text-app-muted">
            {value.pages.length ? `${value.pages.length} page(s) selected: PDF ${formatPageList(value.pages)}` : "No pages selected."}
            {value.pages.length > 40 && " — large selections are split into several extraction requests."}
          </p>
          {pdf && thumbs.length > 0 && (
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
              {thumbs.map((p) => (
                <figure key={p} className="overflow-hidden rounded-md border border-app-border">
                  <PdfPageCanvas pdf={pdf} page={p} width={150} />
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
          <PdfDropzone what={what}
            compact
            onImported={(d) => {
              void refreshDocs();
              onChange({ docId: d.id, pages: [], vision: value.vision });
            }}
          />
        </div>
      </details>
    </div>
  );
}
