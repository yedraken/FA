/**
 * The chapter/subtopic tree, shared by the sidebar and the full-screen reader's drawer: filter, index tools
 * (AI fix, local rebuild, expand/collapse), AI suggestion review, and one row per chapter/subchapter/topic with
 * its page range, note count and reading progress.
 *
 * variant "sidebar" adds the local rebuild, per-chapter AI enrich and "+Np" select-for-Create buttons;
 * variant "reader" jumps without scrolling and closes the drawer on small screens.
 */
import type { ReactNode } from "react";
import { btn, input } from "@/components/ui/buttons";
import { printedPage } from "@/lib/pdf/pdfLibrary";
import { summarizeOutlineDiff } from "@/lib/pdf/pdfOutline";
import { countInRange } from "@/lib/pdf/readingProgress";
import type { PdfOutlineNode } from "@/lib/types";
import type { DocMeta, PdfReader } from "./usePdfReader";

export type PanelVariant = "sidebar" | "reader";

/** Jump to a page: the sidebar scrolls the viewer into view; the reader closes its drawer on small screens. */
export function panelJump(r: PdfReader, variant: PanelVariant) {
  return (targetPage: number) => {
    if (variant === "sidebar") {
      r.goto(targetPage);
      return;
    }
    r.setPage(Math.max(1, Math.min(r.total, targetPage)));
    if (window.innerWidth < 1024) r.setExpandedNavOpen(false);
  };
}

const rangeLabel = (node: PdfOutlineNode, offset: number) => {
  const a = printedPage(node.startPage, offset);
  const b = printedPage(node.endPage, offset);
  return node.startPage === node.endPage ? `p.${a}` : `pp.${a}–${b}`;
};

/** Read / quizzed / to-revisit chips for a page range. */
export function ProgressChips({ r, start, end }: { r: PdfReader; start: number; end: number }) {
  const { readSet, quizzedSet, weakPages } = r.progress;
  const span = end - start + 1;
  const read = countInRange(readSet, start, end);
  const quizzed = countInRange(quizzedSet, start, end);
  let weak = 0;
  for (const [p, n] of weakPages) if (p >= start && p <= end) weak += n;
  if (!read && !quizzed && !weak) return null;
  return (
    <>
      {quizzed === span ? (
        <span className="rounded bg-app-good-soft px-1 font-medium text-app-good" title="Every page here has been quizzed">
          ✓ quizzed
        </span>
      ) : read > 0 ? (
        <span
          className={`rounded px-1 font-medium ${read === span ? "bg-app-good-soft text-app-good" : "bg-app-bg text-app-text"}`}
          title={`${read} of ${span} page(s) read${quizzed ? `, ${quizzed} quizzed` : ""}`}
        >
          ✓ {read}/{span}
        </span>
      ) : null}
      {weak > 0 && (
        <span className="rounded bg-app-amber-soft px-1 font-medium text-app-amber" title={`${weak} question(s) you last got wrong come from here`}>
          ↺ {weak}
        </span>
      )}
    </>
  );
}

/** One chapter, subchapter or topic: title, page range, counts, and optional actions on the right. */
function OutlineRow({
  r,
  node,
  depth,
  active,
  onJump,
  leading,
  tag,
  extra,
  actions,
  className = "",
}: {
  r: PdfReader;
  node: PdfOutlineNode;
  /** chapter (bold), child (indented by level), or flat (a filtered list) */
  depth: "chapter" | "child" | "flat";
  active: "strong" | "soft" | false;
  onJump: () => void;
  leading?: ReactNode;
  tag?: string;
  extra?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const notes = r.countNotesInRange(node.startPage, node.endPage);
  const titleClass =
    depth === "chapter"
      ? "font-semibold"
      : depth === "flat"
        ? node.level === 1
          ? "font-semibold"
          : node.level === 2
            ? "font-medium"
            : "text-app-text"
        : node.level === 2
          ? "font-medium text-app-text"
          : "text-app-muted";
  const pad = depth === "child" ? `py-1 pr-1.5 ${node.level === 3 ? "pl-6" : "pl-3"}` : depth === "chapter" ? "px-1.5 py-1.5" : "px-2 py-1";
  const tone = active === "strong" ? "bg-app-accent-soft text-app-accent" : active === "soft" ? "bg-app-bg/80 text-app-text" : "hover:bg-app-bg";
  return (
    <div className={`group flex items-center gap-1 rounded-lg text-xs transition ${pad} ${tone} ${className}`}>
      {leading}
      <button
        type="button"
        onClick={onJump}
        className="min-w-0 flex-1 text-left"
        title={`${node.title} (PDF ${node.startPage === node.endPage ? `p.${node.startPage}` : `pp.${node.startPage}–${node.endPage}`})`}
      >
        <div className={`truncate ${titleClass}`}>
          {depth === "child" && node.level === 3 ? "• " : ""}
          {node.title}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-app-muted">
          <span>{rangeLabel(node, r.offset)}</span>
          {tag && <span className="uppercase opacity-70">{tag}</span>}
          {extra}
          {notes > 0 && (
            <span className="rounded bg-app-bg px-1 font-medium text-app-text" title={`${notes} note(s) and highlight(s)`}>
              {notes}
            </span>
          )}
          <ProgressChips r={r} start={node.startPage} end={node.endPage} />
        </div>
      </button>
      {actions}
    </div>
  );
}

/** "+ Np" — add a section's pages (max 25) to the selection for Create/Import. */
function SelectRangeButton({ r, node, title }: { r: PdfReader; node: PdfOutlineNode; title?: string }) {
  const span = node.endPage - node.startPage + 1;
  return (
    <button
      type="button"
      onClick={() => r.selectRange(node.startPage, node.endPage)}
      title={
        title ??
        (span > 25
          ? `Select first 25 pages of "${node.title}" (pp. ${node.startPage}–${node.startPage + 24}) for Create`
          : `Select ${span} page(s) of "${node.title}" for Create`)
      }
      className="shrink-0 rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[10px] font-medium text-app-muted opacity-80 transition hover:border-app-accent hover:text-app-accent group-hover:opacity-100"
    >
      + {Math.min(span, 25)}p
    </button>
  );
}

function AiSuggestionReview({ r, compact }: { r: PdfReader; compact: boolean }) {
  const { aiSuggestion, outline, offset, handleApplyAiSuggestion, setAiSuggestion } = r;
  if (!aiSuggestion) return null;
  const diff = summarizeOutlineDiff(outline, aiSuggestion.nodes);
  const actions = (
    <div className="flex flex-wrap gap-1.5">
      <button type="button" className={`${btn.primary} ${compact ? "flex-1" : ""} py-1 text-xs`} onClick={() => void handleApplyAiSuggestion()}>
        {compact ? "Apply" : "✓ Apply AI Index"}
      </button>
      <button type="button" className={`${btn.ghost} py-1 text-xs`} onClick={() => setAiSuggestion(null)}>
        Discard
      </button>
    </div>
  );
  if (compact) {
    return (
      <div className="space-y-1.5 rounded-xl border border-app-accent/40 bg-app-accent-soft/40 p-2.5 text-xs">
        <div className="font-semibold text-app-accent">AI Fix Ready ({diff.afterCount} items)</div>
        <p className="text-[11px] text-app-text">{aiSuggestion.summary}</p>
        {actions}
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-xl border border-app-accent/40 bg-app-accent-soft/40 p-3 text-xs">
      <div>
        <div className="font-semibold text-app-accent">Suggested AI Index Fix ({aiSuggestion.scopeLabel})</div>
        <p className="mt-0.5 text-[11px] leading-snug text-app-text">{aiSuggestion.summary}</p>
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
          <li key={n.id} className={`truncate ${n.level === 1 ? "font-semibold text-app-text" : n.level === 2 ? "pl-2.5 text-app-text" : "pl-5 text-app-muted"}`}>
            {n.title} <span className="text-[10px] text-app-muted">({rangeLabel(n, offset)})</span>
          </li>
        ))}
        {aiSuggestion.nodes.length > 24 && <li className="text-[10px] italic text-app-muted">…and {aiSuggestion.nodes.length - 24} more sections</li>}
      </ul>
      {actions}
    </div>
  );
}

export function PdfOutlinePanel({ r, doc, variant }: { r: PdfReader; doc: DocMeta; variant: PanelVariant }) {
  const {
    activeSection,
    aiKeyed,
    chapterGroups,
    expandedChapters,
    filteredOutline,
    handleAiEnrichChapter,
    handleAiFixBookOutline,
    handleRebuildLocalOutline,
    outline,
    outlineBusy,
    outlineErr,
    outlineFilter,
    pages,
    pdf,
    setExpandedChapters,
    setOutlineErr,
    setOutlineFilter,
    toggleChapter,
  } = r;
  const sidebar = variant === "sidebar";
  const jump = panelJump(r, variant);
  const expandable = chapterGroups.filter((g) => g.parent && g.children.length > 0).map((g) => g.parent!.id);
  const allExpanded = expandable.every((id) => expandedChapters.has(id));
  const searchFullText = () => {
    r.setQuery(outlineFilter);
    r.setSubmitted(outlineFilter);
    if (sidebar) r.setSideTab("search");
    else r.setExpandedNavTab("search");
  };
  const sourceLabel = outline.some((n) => n.source === "ai") ? " · AI-fixed" : outline.some((n) => n.source === "inferred") ? " · hybrid" : " · TOC";

  const childRow = (child: PdfOutlineNode) => (
    <li key={child.id}>
      <OutlineRow
        r={r}
        node={child}
        depth="child"
        active={activeSection.topic?.id === child.id || (!activeSection.topic && activeSection.subchapter?.id === child.id) ? "strong" : false}
        onJump={() => jump(child.startPage)}
        actions={sidebar ? <SelectRangeButton r={r} node={child} /> : undefined}
      />
    </li>
  );

  return (
    <div className={sidebar ? "space-y-2" : "flex min-h-0 flex-1 flex-col gap-2"}>
      <input
        className={`${input} ${sidebar ? "" : "py-1.5"} text-xs`}
        value={outlineFilter}
        onChange={(e) => setOutlineFilter(e.target.value)}
        placeholder="Filter chapters, subchapters & topics…"
      />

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
        {sidebar && (
          <button
            type="button"
            disabled={!!outlineBusy || !pdf}
            onClick={() => void handleRebuildLocalOutline()}
            title="Re-scan PDF bookmarks + chapter mini-TOCs + page headings locally ($0)"
            className="rounded-lg border border-app-border bg-app-bg px-2 py-1 font-medium text-app-muted transition hover:text-app-text disabled:opacity-50"
          >
            ↺ Rebuild
          </button>
        )}
        {!outlineFilter.trim() && expandable.length > 0 && (
          <button
            type="button"
            onClick={() => setExpandedChapters(allExpanded ? new Set() : new Set(expandable))}
            className="ml-auto text-app-muted hover:text-app-text"
          >
            {allExpanded ? "Collapse all" : "Expand all"}
          </button>
        )}
      </div>

      {outlineBusy && (
        <div className="animate-pulse rounded-lg border border-app-accent/30 bg-app-accent-soft/60 px-2.5 py-2 text-xs text-app-accent">{outlineBusy}</div>
      )}
      {outlineErr && (
        <div className="flex items-start justify-between gap-2 rounded-lg bg-red-500/10 px-2.5 py-2 text-xs text-app-bad">
          <span>{outlineErr}</span>
          <button type="button" onClick={() => setOutlineErr(null)} aria-label="Dismiss error">
            ✕
          </button>
        </div>
      )}

      <AiSuggestionReview r={r} compact={!sidebar} />

      {outline.length === 0 ? (
        <p className="mt-2 text-xs leading-relaxed text-app-muted">
          No chapter bookmarks or headings detected yet.
          {doc.indexedPages < doc.pageCount
            ? " Finish indexing to auto-detect chapters & subtopics, or use AI Fix Index."
            : " Use AI Fix Index to build a structured chapter & topic index, or use Search."}
        </p>
      ) : outlineFilter.trim() ? (
        filteredOutline.length === 0 ? (
          <div className="mt-2 space-y-2 text-xs text-app-muted">
            <p>No chapter or topic titles matched &ldquo;{outlineFilter}&rdquo;.</p>
            <button type="button" className={`${btn.secondary} py-1 text-xs`} onClick={searchFullText}>
              Search full text for &ldquo;{outlineFilter}&rdquo; →
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between text-[11px] text-app-muted">
              <span>
                {filteredOutline.length} matching topic{filteredOutline.length === 1 ? "" : "s"}
              </span>
              <button type="button" className="text-app-accent hover:underline" onClick={() => setOutlineFilter("")}>
                Clear filter
              </button>
            </div>
            <ul className={`thin-scroll space-y-0.5 overflow-y-auto pr-0.5 ${sidebar ? "max-h-[46vh]" : "min-h-0 flex-1"}`}>
              {filteredOutline.map((node) => {
                const active =
                  activeSection.topic?.id === node.id ||
                  activeSection.subchapter?.id === node.id ||
                  (!activeSection.subchapter && !activeSection.topic && activeSection.chapter?.id === node.id);
                return (
                  <li key={node.id}>
                    <OutlineRow
                      r={r}
                      node={node}
                      depth="flat"
                      active={active ? "strong" : false}
                      tag={node.level === 1 ? "ch" : node.level === 2 ? "sub" : "topic"}
                      onJump={() => jump(node.startPage)}
                      actions={sidebar ? <SelectRangeButton r={r} node={node} /> : undefined}
                    />
                  </li>
                );
              })}
            </ul>
          </>
        )
      ) : (
        <>
          <div className="text-[11px] text-app-muted">
            {chapterGroups.filter((g) => g.parent).length || outline.length} chapters · {outline.length} sections
            {sourceLabel}
          </div>
          <ul className={`thin-scroll space-y-1 overflow-y-auto pr-0.5 ${sidebar ? "max-h-[48vh]" : "min-h-0 flex-1"}`}>
            {chapterGroups.map((group, gIdx) => {
              const parent = group.parent;
              if (!parent) {
                return (
                  <li key={`orphan_${gIdx}`}>
                    <ul className="space-y-0.5">{group.children.map(childRow)}</ul>
                  </li>
                );
              }
              const isExpanded = expandedChapters.has(parent.id);
              const isActiveChapter = activeSection.chapter?.id === parent.id;
              const span = parent.endPage - parent.startPage + 1;
              return (
                <li key={parent.id} className="rounded-lg">
                  <OutlineRow
                    r={r}
                    node={parent}
                    depth="chapter"
                    active={isActiveChapter ? (!activeSection.subchapter && !activeSection.topic ? "strong" : "soft") : false}
                    onJump={() => {
                      jump(parent.startPage);
                      if (group.children.length > 0 && !isExpanded) toggleChapter(parent.id);
                    }}
                    leading={
                      group.children.length > 0 ? (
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
                      )
                    }
                    extra={
                      group.children.length > 0 ? (
                        <span className="rounded bg-app-surface px-1 text-[10px] text-app-muted">{group.children.length} sub</span>
                      ) : undefined
                    }
                    actions={
                      sidebar ? (
                        <>
                          {span >= 3 && pages.length > 0 && (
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
                          <SelectRangeButton
                            r={r}
                            node={parent}
                            title={
                              span > 25
                                ? `Select first 25 pages of "${parent.title}" (pp. ${parent.startPage}–${parent.startPage + 24}) for Create`
                                : `Select all ${span} page(s) of "${parent.title}" for Create`
                            }
                          />
                        </>
                      ) : undefined
                    }
                  />
                  {isExpanded && group.children.length > 0 && (
                    <ul className="ml-3 mt-0.5 space-y-0.5 border-l border-app-border/70 pl-1">{group.children.map(childRow)}</ul>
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
