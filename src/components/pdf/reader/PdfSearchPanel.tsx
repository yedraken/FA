/**
 * Full-text search of the book and its outline, shared by the sidebar and the full-screen reader's drawer.
 * Matching tolerates line-break hyphenation and singular/plural; pages in chapters whose title matches rank higher.
 *
 * variant "sidebar" adds the "+Np" select-for-Create buttons, "Select all hits" and chapter breadcrumbs;
 * variant "reader" is compact and closes the drawer on small screens after a jump.
 */
import { btn, input } from "@/components/ui/buttons";
import { printedPage } from "@/lib/pdf/pdfLibrary";
import { findSectionForPage } from "@/lib/pdf/pdfOutline";
import { panelJump, ProgressChips, type PanelVariant } from "./PdfOutlinePanel";
import type { PdfReader } from "./usePdfReader";

export function PdfSearchPanel({ r, variant }: { r: PdfReader; variant: PanelVariant }) {
  const { hits, offset, outline, outlineSearchHits, page, query, selectRange, selected, setQuery, setSelected, setSubmitted, submitted, terms } = r;
  const sidebar = variant === "sidebar";
  const jump = panelJump(r, variant);
  const shownChapters = outlineSearchHits.slice(0, sidebar ? 6 : 12);
  const shownHits = sidebar ? hits : hits.slice(0, 80);

  return (
    <div className={sidebar ? "" : "flex min-h-0 flex-1 flex-col gap-2"}>
      <form
        className={sidebar ? "" : "flex gap-1.5"}
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(query);
        }}
      >
        {sidebar && <label className="mb-1 block text-xs font-medium text-app-muted">Search chapters &amp; every page</label>}
        <div className="flex flex-1 gap-2">
          <input
            className={`${input} ${sidebar ? "" : "py-1.5 text-xs"}`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={sidebar ? 'e.g. avidin   or   "nephrotic"' : "Search topic, drug, gene…"}
            aria-label="Search this PDF"
          />
          <button className={`${btn.primary} ${sidebar ? "" : "py-1.5 text-xs"}`} type="submit">
            {sidebar ? "Search" : "Go"}
          </button>
        </div>
      </form>

      <div className={sidebar ? "" : "thin-scroll min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5"}>
        {submitted && sidebar && (
          <p className="mt-2 text-xs text-app-muted">
            {outlineSearchHits.length > 0 && `${outlineSearchHits.length} topic(s) · `}
            {hits.length} page(s) contain {terms.map((t) => `“${t}”`).join(" + ")}
          </p>
        )}

        {submitted && shownChapters.length > 0 && (
          <div className={sidebar ? "mt-2 space-y-1 rounded-lg border border-app-border bg-app-bg/50 p-2" : ""}>
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-app-muted">
              Matching chapters &amp; topics ({outlineSearchHits.length})
            </div>
            <ul className="space-y-1">
              {shownChapters.map((node) => (
                <li key={node.id} className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => jump(node.startPage)}
                    className="min-w-0 flex-1 rounded-lg border border-app-border bg-app-bg px-2 py-1 text-left hover:border-app-accent"
                  >
                    <div className="truncate font-medium text-app-text">{node.title}</div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-app-muted">
                      <span>
                        p. {printedPage(node.startPage, offset)}
                        {node.endPage > node.startPage ? `–${printedPage(node.endPage, offset)}` : ""}
                      </span>
                      <ProgressChips r={r} start={node.startPage} end={node.endPage} />
                    </div>
                  </button>
                  {sidebar && (
                    <button
                      type="button"
                      onClick={() => selectRange(node.startPage, node.endPage)}
                      className="shrink-0 rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[10px] font-medium text-app-muted hover:border-app-accent hover:text-app-accent"
                    >
                      + {Math.min(25, node.endPage - node.startPage + 1)}p
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {sidebar && hits.length > 0 && (
          <div className="mt-2 flex gap-2">
            <button type="button" className={btn.ghost} onClick={() => setSelected((s) => [...new Set([...s, ...hits.map((h) => h.page)])].sort((a, b) => a - b))}>
              Select all hits
            </button>
          </div>
        )}

        {submitted ? (
          hits.length === 0 ? (
            <p className="py-3 text-center text-xs text-app-muted">No page matches for “{submitted}”.</p>
          ) : (
            <ul className={sidebar ? "thin-scroll mt-2 max-h-[42vh] space-y-1 overflow-y-auto" : "space-y-1"}>
              {shownHits.map((h) => {
                const breadcrumb = sidebar ? findSectionForPage(outline, h.page).breadcrumb : null;
                return (
                  <li key={h.page}>
                    <button
                      type="button"
                      onClick={() => jump(h.page)}
                      className={`w-full rounded-lg text-left transition ${sidebar ? "px-2.5 py-2 text-sm" : "px-2 py-1.5 text-xs"} ${
                        h.page === page ? "bg-app-accent-soft" : "hover:bg-app-bg"
                      }`}
                    >
                      <div className="mb-0.5 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-app-muted">
                        <span>
                          PDF p. {h.page}
                          {offset ? ` · FA p. ${printedPage(h.page, offset)}` : ""}
                        </span>
                        {sidebar && selected.includes(h.page) && <span className="text-app-accent">✓ selected</span>}
                        <span className="font-normal">
                          <ProgressChips r={r} start={h.page} end={h.page} />
                        </span>
                      </div>
                      {breadcrumb && <div className="mb-0.5 truncate text-[11px] font-medium text-app-accent">{breadcrumb}</div>}
                      <div className={sidebar ? "line-clamp-3 text-[13px] leading-snug" : "line-clamp-2 text-[11px] text-app-muted"}>
                        {h.snippet.before}
                        <mark className="rounded bg-amber-200/70 px-0.5 text-app-text dark:bg-amber-500/30">{h.snippet.match}</mark>
                        {h.snippet.after}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )
        ) : (
          !sidebar && <p className="py-4 text-center text-xs text-app-muted">Search all indexed pages without leaving full-screen mode.</p>
        )}
      </div>
    </div>
  );
}
