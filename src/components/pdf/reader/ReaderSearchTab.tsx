/** Full-screen reader drawer, Search tab: full-text search of the book and its outline. */
import { btn, input } from "@/components/ui/buttons";
import { printedPage } from "@/lib/pdf/pdfLibrary";
import type { PdfReader } from "./usePdfReader";

export function ReaderSearchTab({ r }: { r: PdfReader }) {
  const {
    hits,
    offset,
    outlineSearchHits,
    page,
    query,
    setExpandedNavOpen,
    setPage,
    setQuery,
    setSubmitted,
    submitted,
    total,
  } = r;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <form
        className="flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(query);
        }}
      >
        <input
          className={`${input} py-1.5 text-xs`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search topic, drug, gene…"
        />
        <button type="submit" className={`${btn.primary} py-1.5 text-xs`}>
          Go
        </button>
      </form>
      <div className="thin-scroll min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
        {submitted && outlineSearchHits.length > 0 && (
          <div>
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-app-muted">
              Matching chapters ({outlineSearchHits.length})
            </div>
            <ul className="space-y-1">
              {outlineSearchHits.slice(0, 12).map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setPage(Math.max(1, Math.min(total, n.startPage)));
                      if (window.innerWidth < 1024) setExpandedNavOpen(false);
                    }}
                    className="w-full rounded-lg border border-app-border bg-app-bg px-2 py-1 text-left text-xs hover:border-app-accent"
                  >
                    <div className="truncate font-medium text-app-text">{n.title}</div>
                    <div className="text-[10px] text-app-muted">
                      p. {printedPage(n.startPage, offset)}
                      {n.endPage > n.startPage ? `–${printedPage(n.endPage, offset)}` : ""}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {submitted ? (
          hits.length === 0 ? (
            <p className="py-3 text-center text-xs text-app-muted">No page matches for “{submitted}”.</p>
          ) : (
            <ul className="space-y-1">
              {hits.slice(0, 80).map((h) => (
                <li key={h.page}>
                  <button
                    type="button"
                    onClick={() => {
                      setPage(Math.max(1, Math.min(total, h.page)));
                      if (window.innerWidth < 1024) setExpandedNavOpen(false);
                    }}
                    className={`w-full rounded-lg px-2 py-1.5 text-left text-xs transition ${
                      h.page === page ? "bg-app-accent-soft text-app-accent" : "hover:bg-app-bg"
                    }`}
                  >
                    <div className="font-semibold">
                      PDF p. {h.page}
                      {offset ? ` (FA ${printedPage(h.page, offset)})` : ""} · {h.score} match{h.score === 1 ? "" : "es"}
                    </div>
                    <div className="line-clamp-2 text-[11px] text-app-muted">
                      {h.snippet.before}
                      <mark className="rounded bg-amber-200/70 px-0.5 text-app-text dark:bg-amber-500/30">{h.snippet.match}</mark>
                      {h.snippet.after}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : (
          <p className="py-4 text-center text-xs text-app-muted">
            Search all indexed pages without leaving full-screen mode.
          </p>
        )}
      </div>
    </div>
  );
}
