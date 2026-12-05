"use client";

import Link from "next/link";
import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { btn } from "@/components/ui/buttons";
import { getOne } from "@/lib/db/qbankDb";
import type { Source, SourceRef } from "@/lib/types";
import { formatSourceRefLabel, sourceRefPdfHref } from "@/lib/util/sourceRef";

/** Reusable provenance control linking back to an imported First Aid PDF page or saved source excerpt. */
export function SourceAnchorLink({
  sourceRef,
  titleHint,
  compact = false,
}: {
  sourceRef?: SourceRef;
  titleHint?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [fullSource, setFullSource] = useState<Source | null>(null);
  const [loading, setLoading] = useState(false);

  if (!sourceRef) return null;
  const pdfHref = sourceRefPdfHref(sourceRef, titleHint);
  const label = formatSourceRefLabel(sourceRef);
  const hasExcerpt = !!(sourceRef.excerpt || sourceRef.sourceId);
  const isHttp = !pdfHref && /^https?:\/\//i.test(label);

  if (!pdfHref && !hasExcerpt && !label) return null;

  const openExcerpt = async () => {
    setOpen(true);
    if (sourceRef.sourceId && !fullSource) {
      setLoading(true);
      try {
        const s = await getOne("sources", sourceRef.sourceId);
        if (s) setFullSource(s);
      } finally {
        setLoading(false);
      }
    }
  };

  return (
    <>
      <span className="inline-flex flex-wrap items-center gap-2">
        {pdfHref ? (
          <Link
            href={pdfHref}
            prefetch={false}
            className={
              compact
                ? "inline-flex items-center gap-1 rounded border border-app-border bg-app-surface px-2 py-0.5 text-xs font-medium text-app-accent hover:border-app-accent"
                : `${btn.secondary} py-1 text-xs text-app-accent`
            }
          >
            Open {label || "PDF page"} →
          </Link>
        ) : isHttp ? (
          <a
            href={label}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className={
              compact
                ? "inline-flex items-center gap-1 rounded border border-app-border bg-app-surface px-2 py-0.5 text-xs font-medium text-app-accent hover:border-app-accent"
                : `${btn.secondary} py-1 text-xs text-app-accent`
            }
          >
            Open source ↗
          </a>
        ) : !hasExcerpt && label ? (
          <span
            className={
              compact
                ? "inline-flex items-center gap-1 rounded border border-app-border bg-app-surface px-2 py-0.5 text-xs text-app-muted"
                : "inline-flex items-center gap-1 rounded-lg border border-app-border bg-app-bg px-2.5 py-1 text-xs text-app-muted"
            }
          >
            Source: {label}
          </span>
        ) : null}
        {hasExcerpt && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void openExcerpt();
            }}
            className={
              compact
                ? "inline-flex items-center gap-1 rounded border border-app-border bg-app-surface px-2 py-0.5 text-xs font-medium text-app-muted hover:text-app-text"
                : `${btn.ghost} text-xs`
            }
          >
            {pdfHref || isHttp ? "Excerpt" : `Source: ${label || "View excerpt"}`}
          </button>
        )}
      </span>

      <Modal open={open} onClose={() => setOpen(false)} title={label || "Original study material"} width="max-w-2xl">
        <div className="space-y-3 text-sm">
          {sourceRef.label && <div className="text-xs font-semibold uppercase tracking-wide text-app-muted">{sourceRef.label}</div>}
          {sourceRef.excerpt && (
            <blockquote className="rounded-lg border-l-4 border-app-accent bg-app-bg p-3 text-app-text">
              {sourceRef.excerpt}
            </blockquote>
          )}
          {pdfHref && (
            <div>
              <Link href={pdfHref} prefetch={false} className={btn.primary}>
                Jump to {label || "PDF page"} →
              </Link>
            </div>
          )}
          {isHttp && (
            <div>
              <a href={label} target="_blank" rel="noopener noreferrer" className={btn.primary}>
                Open external source ↗
              </a>
            </div>
          )}
          {loading && <p className="text-xs text-app-muted">Loading full imported excerpt…</p>}
          {fullSource?.text && (
            <details className="rounded-lg border border-app-border bg-app-bg p-3">
              <summary className="cursor-pointer text-xs font-semibold text-app-muted">
                Full imported text ({fullSource.title})
              </summary>
              <pre className="thin-scroll mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-app-text">
                {fullSource.text}
              </pre>
            </details>
          )}
        </div>
      </Modal>
    </>
  );
}
