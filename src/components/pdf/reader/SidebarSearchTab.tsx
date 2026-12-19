/** Sidebar, Search tab: full-text search with matching chapters and page hits you can open or select. */
import { btn, input } from "@/components/ui/buttons";
import { printedPage } from "@/lib/pdf/pdfLibrary";
import { findSectionForPage } from "@/lib/pdf/pdfOutline";
import type { PdfReader } from "./usePdfReader";

export function SidebarSearchTab({ r }: { r: PdfReader }) {
  const {
    goto,
    hits,
    offset,
    outline,
    outlineSearchHits,
    page,
    query,
    selectRange,
    selected,
    setQuery,
    setSelected,
    setSubmitted,
    submitted,
    terms,
  } = r;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setSubmitted(query);
      }}
    >
      <label className="mb-1 block text-xs font-medium text-app-muted">Search chapters &amp; every page</label>
      <div className="flex gap-2">
        <input className={input} value={query} onChange={(e) => setQuery(e.target.value)} placeholder='e.g. avidin   or   "nephrotic"' />
        <button className={btn.primary} type="submit">
          Search
        </button>
      </div>
      {submitted && (
        <p className="mt-2 text-xs text-app-muted">
          {outlineSearchHits.length > 0 && `${outlineSearchHits.length} topic(s) · `}
          {hits.length} page(s) contain {terms.map((t) => `“${t}”`).join(" + ")}
        </p>
      )}

      {/* Matching Chapters / Topics strip */}
      {outlineSearchHits.length > 0 && (
        <div className="mt-2 space-y-1 rounded-lg border border-app-border bg-app-bg/50 p-2">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-app-muted">
            Matching chapters &amp; topics
          </div>
          <div className="space-y-1">
            {outlineSearchHits.slice(0, 6).map((node) => {
              const span = Math.min(25, node.endPage - node.startPage + 1);
              return (
                <div key={node.id} className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => goto(node.startPage)}
                    className="min-w-0 flex-1 truncate text-left font-medium text-app-accent hover:underline"
                  >
                    {node.title}{" "}
                    <span className="font-normal text-app-muted">
                      (p.{printedPage(node.startPage, offset)})
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => selectRange(node.startPage, node.endPage)}
                    className="shrink-0 rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[10px] font-medium text-app-muted hover:border-app-accent hover:text-app-accent"
                  >
                    + {span}p
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {hits.length > 0 && (
        <div className="mt-2 flex gap-2">
          <button type="button" className={btn.ghost} onClick={() => setSelected((s) => [...new Set([...s, ...hits.map((h) => h.page)])].sort((a, b) => a - b))}>
            Select all hits
          </button>
        </div>
      )}
      <ul className="thin-scroll mt-2 max-h-[42vh] space-y-1 overflow-y-auto">
        {hits.map((h) => {
          const sec = findSectionForPage(outline, h.page);
          return (
            <li key={h.page}>
              <button
                type="button"
                onClick={() => goto(h.page)}
                className={`w-full rounded-lg px-2.5 py-2 text-left text-sm hover:bg-app-bg ${h.page === page ? "bg-app-accent-soft" : ""}`}
              >
                <div className="mb-0.5 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-app-muted">
                  <span>
                    PDF p. {h.page}
                    {offset ? ` · FA p. ${printedPage(h.page, offset)}` : ""}
                  </span>
                  <span className="font-normal">· {h.score} match(es)</span>
                  {selected.includes(h.page) && <span className="text-app-accent">✓ selected</span>}
                </div>
                {sec.breadcrumb && (
                  <div className="mb-0.5 truncate text-[11px] font-medium text-app-accent">
                    {sec.breadcrumb}
                  </div>
                )}
                <div className="line-clamp-3 text-[13px] leading-snug">
                  {h.snippet.before}
                  <mark className="rounded bg-yellow-200 px-0.5">{h.snippet.match}</mark>
                  {h.snippet.after}
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </form>
  );
}
