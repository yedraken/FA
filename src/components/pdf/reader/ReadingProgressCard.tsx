/** Sidebar card: how much of the book you've read and quizzed, this page's status, and pages to revisit. */
import { card } from "@/components/ui/buttons";
import { formatPageList } from "@/lib/pdf/pdfProcessor";
import { READ_DWELL_MS } from "@/lib/pdf/readingProgress";
import type { DocMeta, PdfReader } from "./usePdfReader";

export function ReadingProgressCard({ r, doc }: { r: PdfReader; doc: DocMeta }) {
  const { page, goto, progress } = r;
  const { readPages, quizzedSet, weakPages, readSinceQuiz, pageIsRead, markPageRead } = progress;
  const total = doc.pageCount || 1;
  const readPct = Math.round((readPages.length / total) * 100);
  const quizzedPct = Math.round((quizzedSet.size / total) * 100);
  const revisit = [...weakPages.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 8);
  const sinceList = formatPageList(readSinceQuiz.slice(-40));

  return (
    <div className={`${card} space-y-2 p-4 text-xs`} aria-label="Reading progress">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">Reading progress</span>
        {pageIsRead ? (
          <span className="rounded bg-app-good-soft px-1.5 py-0.5 font-semibold text-app-good">✓ This page read</span>
        ) : (
          <button
            type="button"
            onClick={() => markPageRead(page)}
            title={`Pages count as read after ${READ_DWELL_MS / 1000}s on screen`}
            className="rounded border border-app-border bg-app-surface px-1.5 py-0.5 font-medium text-app-muted hover:border-app-accent hover:text-app-accent"
          >
            Mark page read
          </button>
        )}
      </div>
      <div className="relative h-2 overflow-hidden rounded-full bg-app-bg" role="img" aria-label={`${readPct}% read, ${quizzedPct}% quizzed`}>
        <div className="absolute inset-y-0 left-0 bg-app-accent/40" style={{ width: `${readPct}%` }} />
        <div className="absolute inset-y-0 left-0 bg-app-good" style={{ width: `${quizzedPct}%` }} />
      </div>
      <p className="text-app-muted">
        {readPages.length} of {doc.pageCount} pages read · {quizzedSet.size} quizzed
      </p>
      {readSinceQuiz.length > 0 && (
        <p className="text-app-muted">
          Read since your last quiz: <span className="text-app-text">{readSinceQuiz.length > 40 ? "… " : ""}PDF p. {sinceList}</span>
        </p>
      )}
      {revisit.length > 0 && (
        <div className="space-y-1">
          <div className="font-medium text-app-text">Pages to revisit</div>
          <p className="text-[11px] text-app-muted">Questions you last got wrong come from these pages.</p>
          <div className="flex flex-wrap gap-1">
            {revisit.map(([p, n]) => (
              <button
                key={p}
                type="button"
                onClick={() => goto(p)}
                title={`${n} question(s) you last got wrong`}
                className={`rounded border px-1.5 py-0.5 font-medium transition ${
                  p === page ? "border-app-accent bg-app-accent-soft text-app-accent" : "border-app-amber/40 bg-app-amber-soft text-app-amber hover:border-app-amber"
                }`}
              >
                p. {p}
                {n > 1 ? ` ·${n}` : ""}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
