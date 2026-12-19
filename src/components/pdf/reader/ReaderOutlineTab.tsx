/** Full-screen reader drawer, Chapters tab: filter, AI index review, and the chapter/subtopic tree with note counts. */
import { btn, input } from "@/components/ui/buttons";
import { printedPage } from "@/lib/pdf/pdfLibrary";
import { summarizeOutlineDiff } from "@/lib/pdf/pdfOutline";
import { type PdfOutlineNode } from "@/lib/types";
import type { PdfReader } from "./usePdfReader";

export function ReaderOutlineTab({ r }: { r: PdfReader }) {
  const {
    activeSection,
    aiSuggestion,
    chapterGroups,
    countNotesInRange,
    expandedChapters,
    filteredOutline,
    handleAiFixBookOutline,
    handleApplyAiSuggestion,
    offset,
    outline,
    outlineBusy,
    outlineErr,
    outlineFilter,
    pages,
    setAiSuggestion,
    setExpandedChapters,
    setExpandedNavOpen,
    setOutlineErr,
    setOutlineFilter,
    setPage,
    toggleChapter,
    total,
  } = r;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <input
        className={`${input} py-1.5 text-xs`}
        value={outlineFilter}
        onChange={(e) => setOutlineFilter(e.target.value)}
        placeholder="Filter chapters, subchapters & topics…"
      />
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <button
          type="button"
          disabled={!!outlineBusy || !pages.length}
          onClick={() => void handleAiFixBookOutline()}
          className="inline-flex items-center gap-1 rounded-lg border border-app-accent/40 bg-app-accent-soft px-2 py-1 font-semibold text-app-accent transition hover:bg-app-accent hover:text-white disabled:opacity-50"
        >
          AI Fix Index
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
        <div className="rounded-lg border border-app-accent/30 bg-app-accent-soft/60 px-2.5 py-1.5 text-xs text-app-accent animate-pulse">
          {outlineBusy}
        </div>
      )}
      {outlineErr && (
        <div className="flex items-start justify-between gap-2 rounded-lg bg-red-500/10 px-2.5 py-1.5 text-xs text-app-bad">
          <span>{outlineErr}</span>
          <button type="button" onClick={() => setOutlineErr(null)} aria-label="Dismiss error">
            ✕
          </button>
        </div>
      )}
      {aiSuggestion && (() => {
        const diff = summarizeOutlineDiff(outline, aiSuggestion.nodes);
        return (
          <div className="space-y-1.5 rounded-xl border border-app-accent/40 bg-app-accent-soft/40 p-2.5 text-xs">
            <div className="font-semibold text-app-accent">AI Fix Ready ({diff.afterCount} items)</div>
            <p className="text-[11px] text-app-text">{aiSuggestion.summary}</p>
            <div className="flex gap-1.5">
              <button type="button" className={`${btn.primary} flex-1 py-1 text-xs`} onClick={() => void handleApplyAiSuggestion()}>
                Apply
              </button>
              <button type="button" className={`${btn.ghost} py-1 text-xs`} onClick={() => setAiSuggestion(null)}>
                Discard
              </button>
            </div>
          </div>
        );
      })()}

      {outline.length === 0 ? (
        <p className="py-4 text-center text-xs text-app-muted">
          No chapters indexed yet. Click <strong>AI Fix Index</strong> or use the Search tab.
        </p>
      ) : outlineFilter.trim() ? (
        filteredOutline.length === 0 ? (
          <p className="py-4 text-center text-xs text-app-muted">No chapters match “{outlineFilter}”.</p>
        ) : (
          <ul className="thin-scroll min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
            {filteredOutline.map((node) => {
              const isActive =
                activeSection.topic?.id === node.id ||
                activeSection.subchapter?.id === node.id ||
                activeSection.chapter?.id === node.id;
              const startP = printedPage(node.startPage, offset);
              const endP = printedPage(node.endPage, offset);
              const rangeLabel = node.startPage === node.endPage ? `p.${startP}` : `pp.${startP}–${endP}`;
              return (
                <li
                  key={node.id}
                  className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs transition ${
                    isActive ? "bg-app-accent-soft text-app-accent" : "hover:bg-app-bg"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setPage(Math.max(1, Math.min(total, node.startPage)));
                      if (window.innerWidth < 1024) setExpandedNavOpen(false);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className={`truncate ${node.level === 1 ? "font-semibold" : node.level === 2 ? "font-medium" : ""}`}>
                      {node.title}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] text-app-muted">
                      <span>{rangeLabel}</span>
                      <span className="uppercase opacity-70">{node.level === 1 ? "ch" : node.level === 2 ? "sub" : "topic"}</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )
      ) : (
        <>
          <div className="text-[11px] text-app-muted">
            {chapterGroups.filter((g) => g.parent).length || outline.length} chapters · {outline.length} sections
            {outline.some((n) => n.source === "ai") ? " · AI-fixed" : outline.some((n) => n.source === "inferred") ? " · hybrid" : " · TOC"}
          </div>
          <ul className="thin-scroll min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
            {chapterGroups.map((group, gIdx) => {
              const parent = group.parent;
              const isExpanded = parent ? expandedChapters.has(parent.id) : true;
              const jumpInExpanded = (targetPage: number) => {
                setPage(Math.max(1, Math.min(total, targetPage)));
                if (window.innerWidth < 1024) setExpandedNavOpen(false);
              };
              const renderExpChild = (child: PdfOutlineNode) => {
                const isActiveChild =
                  activeSection.topic?.id === child.id ||
                  (!activeSection.topic && activeSection.subchapter?.id === child.id);
                const startP = printedPage(child.startPage, offset);
                const endP = printedPage(child.endPage, offset);
                const label = child.startPage === child.endPage ? `p.${startP}` : `pp.${startP}–${endP}`;
                const sectionNotes = countNotesInRange(child.startPage, child.endPage);
                return (
                  <li
                    key={child.id}
                    className={`flex items-center gap-1 rounded-lg py-1 pr-1.5 text-xs transition ${
                      child.level === 3 ? "pl-6" : "pl-3"
                    } ${isActiveChild ? "bg-app-accent-soft text-app-accent" : "hover:bg-app-bg"}`}
                  >
                    <button
                      type="button"
                      onClick={() => jumpInExpanded(child.startPage)}
                      className="min-w-0 flex-1 text-left"
                      title={`${child.title} (PDF pp. ${child.startPage}–${child.endPage})`}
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
                  </li>
                );
              };

              if (!parent) {
                return (
                  <li key={`exp_orphan_${gIdx}`}>
                    <ul className="space-y-0.5">{group.children.map(renderExpChild)}</ul>
                  </li>
                );
              }

              const isActiveChapter = activeSection.chapter?.id === parent.id;
              const startP = printedPage(parent.startPage, offset);
              const endP = printedPage(parent.endPage, offset);
              const rangeLabel = parent.startPage === parent.endPage ? `p.${startP}` : `pp.${startP}–${endP}`;
              const sectionNotes = countNotesInRange(parent.startPage, parent.endPage);

              return (
                <li key={parent.id} className="rounded-lg">
                  <div
                    className={`flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-xs transition ${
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
                        jumpInExpanded(parent.startPage);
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
                  </div>
                  {isExpanded && group.children.length > 0 && (
                    <ul className="ml-3 mt-0.5 space-y-0.5 border-l border-app-border/70 pl-1">
                      {group.children.map(renderExpChild)}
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
