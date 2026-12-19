/** Sidebar, Chapters tab: filter, index tools (AI fix, local rebuild, expand/collapse), AI suggestion review, and the chapter/subtopic tree. */
import { btn, input } from "@/components/ui/buttons";
import { printedPage } from "@/lib/pdf/pdfLibrary";
import { summarizeOutlineDiff } from "@/lib/pdf/pdfOutline";
import { type PdfOutlineNode } from "@/lib/types";
import type { DocMeta, PdfReader } from "./usePdfReader";

export function SidebarOutlineTab({ r, doc }: { r: PdfReader; doc: DocMeta }) {
  const {
    activeSection,
    aiKeyed,
    aiSuggestion,
    chapterGroups,
    countNotesInRange,
    expandedChapters,
    filteredOutline,
    goto,
    handleAiEnrichChapter,
    handleAiFixBookOutline,
    handleApplyAiSuggestion,
    handleRebuildLocalOutline,
    offset,
    outline,
    outlineBusy,
    outlineErr,
    outlineFilter,
    pages,
    pdf,
    selectRange,
    setAiSuggestion,
    setExpandedChapters,
    setOutlineErr,
    setOutlineFilter,
    setQuery,
    setSideTab,
    setSubmitted,
    toggleChapter,
  } = r;
  return (
    <div className="space-y-2">
      <input
        className={`${input} text-xs`}
        value={outlineFilter}
        onChange={(e) => setOutlineFilter(e.target.value)}
        placeholder="Filter chapters, subchapters & topics…"
      />

      {/* Index tools bar: AI Fix Index + Local Rebuild + Expand/Collapse */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <button
          type="button"
          disabled={!!outlineBusy || !pages.length}
          onClick={() => void handleAiFixBookOutline()}
          title={
            aiKeyed
              ? "Ask AI to clean OCR typos, fix broken chapter nesting, remove over-indexed topics, and suggest missing subchapters"
              : "Add an AI API key in Settings to use AI Index Fix"
          }
          className="inline-flex items-center gap-1 rounded-lg border border-app-accent/40 bg-app-accent-soft px-2 py-1 font-semibold text-app-accent transition hover:bg-app-accent hover:text-white disabled:opacity-50"
        >
          AI Fix Index
        </button>
        <button
          type="button"
          disabled={!!outlineBusy || !pdf}
          onClick={() => void handleRebuildLocalOutline()}
          title="Re-scan PDF bookmarks + chapter mini-TOCs + page headings locally ($0)"
          className="rounded-lg border border-app-border bg-app-bg px-2 py-1 font-medium text-app-muted transition hover:text-app-text disabled:opacity-50"
        >
          ↺ Rebuild
        </button>
        {!outlineFilter.trim() && chapterGroups.some((g) => g.children.length > 0) && (
          <button
            type="button"
            onClick={() => {
              const expandableIds = chapterGroups
                .filter((g) => g.parent && g.children.length > 0)
                .map((g) => g.parent!.id);
              const allExpanded = expandableIds.every((id) => expandedChapters.has(id));
              setExpandedChapters(allExpanded ? new Set() : new Set(expandableIds));
            }}
            className="ml-auto text-app-muted hover:text-app-text"
          >
            {chapterGroups.filter((g) => g.parent && g.children.length > 0).every((g) => expandedChapters.has(g.parent!.id))
              ? "Collapse all"
              : "Expand all"}
          </button>
        )}
      </div>

      {outlineBusy && (
        <div className="rounded-lg border border-app-accent/30 bg-app-accent-soft/60 px-2.5 py-2 text-xs text-app-accent animate-pulse">
          {outlineBusy}
        </div>
      )}

      {outlineErr && (
        <div className="flex items-start justify-between gap-2 rounded-lg bg-red-500/10 px-2.5 py-2 text-xs text-app-bad">
          <span>{outlineErr}</span>
          <button type="button" onClick={() => setOutlineErr(null)} aria-label="Dismiss error">
            ✕
          </button>
        </div>
      )}

      {/* Suggested AI Index Fix Review Banner */}
      {aiSuggestion && (() => {
        const diff = summarizeOutlineDiff(outline, aiSuggestion.nodes);
        return (
          <div className="space-y-2 rounded-xl border border-app-accent/40 bg-app-accent-soft/40 p-3 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-semibold text-app-accent">
                  Suggested AI Index Fix ({aiSuggestion.scopeLabel})
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-app-text">{aiSuggestion.summary}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[10px] font-medium text-app-muted">
              <span className="rounded bg-app-surface px-1.5 py-0.5 text-app-text">
                {diff.beforeCount} → {diff.afterCount} items
              </span>
              <span className="rounded bg-app-surface px-1.5 py-0.5">{diff.chapters} chapters</span>
              <span className="rounded bg-app-surface px-1.5 py-0.5">{diff.subchapters} subchapters</span>
              <span className="rounded bg-app-surface px-1.5 py-0.5">{diff.topics} topics</span>
            </div>
            <ul className="thin-scroll max-h-32 space-y-0.5 overflow-y-auto rounded-lg bg-app-surface/80 p-2 text-[11px]">
              {aiSuggestion.nodes.slice(0, 24).map((n) => (
                <li
                  key={n.id}
                  className={`truncate ${n.level === 1 ? "font-semibold text-app-text" : n.level === 2 ? "pl-2.5 text-app-text" : "pl-5 text-app-muted"}`}
                >
                  {n.title}{" "}
                  <span className="text-[10px] text-app-muted">
                    ({n.startPage === n.endPage ? `p.${printedPage(n.startPage, offset)}` : `pp.${printedPage(n.startPage, offset)}–${printedPage(n.endPage, offset)}`})
                  </span>
                </li>
              ))}
              {aiSuggestion.nodes.length > 24 && (
                <li className="text-[10px] italic text-app-muted">…and {aiSuggestion.nodes.length - 24} more sections</li>
              )}
            </ul>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={`${btn.primary} py-1 text-xs`} onClick={() => void handleApplyAiSuggestion()}>
                ✓ Apply AI Index
              </button>
              <button type="button" className={`${btn.ghost} py-1 text-xs`} onClick={() => setAiSuggestion(null)}>
                Discard
              </button>
            </div>
          </div>
        );
      })()}

      {outline.length === 0 ? (
        <p className="mt-2 text-xs leading-relaxed text-app-muted">
          No chapter bookmarks or headings detected yet.
          {doc.indexedPages < doc.pageCount
            ? " Click “Finish indexing” above to auto-detect chapters & subtopics, or use AI Fix Index."
            : " Click AI Fix Index above to build a structured chapter & topic index, or use Search."}
        </p>
      ) : outlineFilter.trim() ? (
        filteredOutline.length === 0 ? (
          <div className="mt-2 space-y-2 text-xs text-app-muted">
            <p>No chapter or topic titles matched &ldquo;{outlineFilter}&rdquo;.</p>
            <button
              type="button"
              className={`${btn.secondary} py-1 text-xs`}
              onClick={() => {
                setQuery(outlineFilter);
                setSubmitted(outlineFilter);
                setSideTab("search");
              }}
            >
              Search full text for &ldquo;{outlineFilter}&rdquo; →
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between text-[11px] text-app-muted">
              <span>{filteredOutline.length} matching topic{filteredOutline.length === 1 ? "" : "s"}</span>
              <button type="button" className="text-app-accent hover:underline" onClick={() => setOutlineFilter("")}>
                Clear filter
              </button>
            </div>
            <ul className="thin-scroll max-h-[46vh] space-y-0.5 overflow-y-auto pr-0.5">
              {filteredOutline.map((node) => {
                const isActive =
                  activeSection.topic?.id === node.id ||
                  activeSection.subchapter?.id === node.id ||
                  (!activeSection.subchapter && !activeSection.topic && activeSection.chapter?.id === node.id);
                const spanPages = node.endPage - node.startPage + 1;
                const sectionNotes = countNotesInRange(node.startPage, node.endPage);
                const startPrinted = printedPage(node.startPage, offset);
                const endPrinted = printedPage(node.endPage, offset);
                const pageRangeLabel = node.startPage === node.endPage ? `p.${startPrinted}` : `pp.${startPrinted}–${endPrinted}`;
                return (
                  <li
                    key={node.id}
                    className={`group flex items-center gap-1 rounded-lg px-2 py-1 text-xs transition ${
                      isActive ? "bg-app-accent-soft text-app-accent" : "hover:bg-app-bg"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => goto(node.startPage)}
                      className="min-w-0 flex-1 text-left"
                      title={`${node.title} (PDF pp. ${node.startPage}–${node.endPage})`}
                    >
                      <div className={`truncate ${node.level === 1 ? "font-semibold" : node.level === 2 ? "font-medium" : "text-app-text"}`}>
                        {node.title}
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] text-app-muted">
                        <span>{pageRangeLabel}</span>
                        <span className="uppercase opacity-70">{node.level === 1 ? "ch" : node.level === 2 ? "sub" : "topic"}</span>
                        {sectionNotes > 0 && (
                          <span className="rounded bg-app-bg px-1 font-medium text-app-text">{sectionNotes}</span>
                        )}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => selectRange(node.startPage, node.endPage)}
                      className="shrink-0 rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[10px] font-medium text-app-muted hover:border-app-accent hover:text-app-accent"
                    >
                      + {Math.min(spanPages, 25)}p
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )
      ) : (
        <>
          <div className="flex items-center justify-between text-[11px] text-app-muted">
            <span>
              {chapterGroups.filter((g) => g.parent).length || outline.length} chapters · {outline.length} indexed items
              {outline.some((n) => n.source === "ai") ? " · AI" : outline.some((n) => n.source === "inferred") ? " · hybrid" : " · TOC"}
            </span>
          </div>
          <ul className="thin-scroll max-h-[48vh] space-y-1 overflow-y-auto pr-0.5">
            {chapterGroups.map((group, gIdx) => {
              const parent = group.parent;
              const isExpanded = parent ? expandedChapters.has(parent.id) : true;
              const renderChildRow = (child: PdfOutlineNode) => {
                const isActiveChild =
                  activeSection.topic?.id === child.id ||
                  (!activeSection.topic && activeSection.subchapter?.id === child.id);
                const spanPages = child.endPage - child.startPage + 1;
                const sectionNotes = countNotesInRange(child.startPage, child.endPage);
                const startP = printedPage(child.startPage, offset);
                const endP = printedPage(child.endPage, offset);
                const label = child.startPage === child.endPage ? `p.${startP}` : `pp.${startP}–${endP}`;
                return (
                  <li
                    key={child.id}
                    className={`group flex items-center gap-1 rounded-lg py-1 pr-1.5 text-xs transition ${
                      child.level === 3 ? "pl-6" : "pl-3"
                    } ${isActiveChild ? "bg-app-accent-soft text-app-accent" : "hover:bg-app-bg"}`}
                  >
                    <button
                      type="button"
                      onClick={() => goto(child.startPage)}
                      className="min-w-0 flex-1 text-left"
                      title={`${child.title} (PDF ${child.startPage === child.endPage ? `p.${child.startPage}` : `pp.${child.startPage}–${child.endPage}`})`}
                    >
                      <div className={`truncate ${child.level === 2 ? "font-medium text-app-text" : "text-app-muted"}`}>
                        {child.level === 3 ? "• " : ""}{child.title}
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] text-app-muted">
                        <span>{label}</span>
                        {sectionNotes > 0 && (
                          <span className="rounded bg-app-bg px-1 font-medium text-app-text">{sectionNotes}</span>
                        )}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => selectRange(child.startPage, child.endPage)}
                      title={`Select ${Math.min(spanPages, 25)} page(s) of "${child.title}" for Create`}
                      className="shrink-0 rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[10px] font-medium text-app-muted opacity-80 transition hover:border-app-accent hover:text-app-accent group-hover:opacity-100"
                    >
                      + {Math.min(spanPages, 25)}p
                    </button>
                  </li>
                );
              };

              if (!parent) {
                return (
                  <li key={`orphan_${gIdx}`}>
                    <ul className="space-y-0.5">{group.children.map(renderChildRow)}</ul>
                  </li>
                );
              }

              const isActiveChapter = activeSection.chapter?.id === parent.id;
              const spanPages = parent.endPage - parent.startPage + 1;
              const sectionNotes = countNotesInRange(parent.startPage, parent.endPage);
              const startP = printedPage(parent.startPage, offset);
              const endP = printedPage(parent.endPage, offset);
              const rangeLabel = parent.startPage === parent.endPage ? `p.${startP}` : `pp.${startP}–${endP}`;

              return (
                <li key={parent.id} className="rounded-lg">
                  <div
                    className={`group flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-xs transition ${
                      isActiveChapter && !activeSection.subchapter && !activeSection.topic
                        ? "bg-app-accent-soft text-app-accent"
                        : isActiveChapter
                          ? "bg-app-bg/80 text-app-text"
                          : "hover:bg-app-bg"
                    }`}
                  >
                    {group.children.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => toggleChapter(parent.id)}
                        aria-label={isExpanded ? `Collapse ${parent.title}` : `Expand ${parent.title}`}
                        className="flex h-5 w-4 shrink-0 items-center justify-center rounded text-[10px] text-app-muted hover:bg-app-surface hover:text-app-text"
                      >
                        {isExpanded ? "▾" : "▸"}
                      </button>
                    ) : (
                      <span className="inline-block w-4 shrink-0 text-center text-[10px] text-app-muted/50">·</span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        goto(parent.startPage);
                        if (group.children.length > 0 && !isExpanded) toggleChapter(parent.id);
                      }}
                      className="min-w-0 flex-1 text-left"
                      title={`${parent.title} (PDF pp. ${parent.startPage}–${parent.endPage})`}
                    >
                      <div className="truncate font-semibold">{parent.title}</div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-app-muted">
                        <span>{rangeLabel}</span>
                        {group.children.length > 0 && (
                          <span className="rounded bg-app-surface px-1 text-[10px] text-app-muted">
                            {group.children.length} sub
                          </span>
                        )}
                        {sectionNotes > 0 && (
                          <span className="rounded bg-app-bg px-1 font-medium text-app-text">{sectionNotes}</span>
                        )}
                      </div>
                    </button>
                    {spanPages >= 3 && pages.length > 0 && (
                      <button
                        type="button"
                        disabled={!!outlineBusy}
                        onClick={() => void handleAiEnrichChapter(parent)}
                        title={`AI-enrich subchapters & subtopics inside "${parent.title}" (pp. ${parent.startPage}–${parent.endPage})`}
                        className="shrink-0 rounded border border-transparent px-1.5 py-0.5 text-[10px] font-semibold text-app-muted opacity-80 transition hover:border-app-accent/40 hover:bg-app-accent-soft hover:text-app-accent group-hover:opacity-100 disabled:opacity-40"
                      >
                        AI
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => selectRange(parent.startPage, parent.endPage)}
                      title={
                        spanPages > 25
                          ? `Select first 25 pages of "${parent.title}" (pp. ${parent.startPage}–${parent.startPage + 24}) for Create`
                          : `Select all ${spanPages} page(s) of "${parent.title}" for Create`
                      }
                      className="shrink-0 rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[10px] font-medium text-app-muted opacity-80 transition hover:border-app-accent hover:text-app-accent group-hover:opacity-100"
                    >
                      + {Math.min(spanPages, 25)}p
                    </button>
                  </div>
                  {isExpanded && group.children.length > 0 && (
                    <ul className="ml-3 mt-0.5 space-y-0.5 border-l border-app-border/70 pl-1">
                      {group.children.map(renderChildRow)}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
