/** Viewer column: page navigation, zoom, highlighter, the page canvas with the study drawer, the full-screen reader and the page text. */
import { useState } from "react";
import { ExpandedPdfReader } from "./ExpandedPdfReader";
import { PageTextPanel } from "./PageTextPanel";
import { PdfPageCanvas } from "@/components/pdf/PdfPageCanvas";
import { PdfStudyDrawer } from "@/components/pdf/PdfStudyDrawer";
import { btn, card, inputBase } from "@/components/ui/buttons";
import { pageQualityOf } from "@/lib/pdf/pageQuality";
import { printedPage } from "@/lib/pdf/pdfLibrary";
import { PDF_HIGHLIGHT_COLORS } from "@/lib/types";
import type { DocMeta, PdfReader } from "./usePdfReader";

export function PdfViewer({ r, doc }: { r: PdfReader; doc: DocMeta }) {
  const {
    activeSection,
    askTutorAbout,
    currentPageNoteCount,
    docHighlights,
    docId,
    expandedReader,
    goto,
    handleCreateHighlight,
    hideSidebar,
    highlightColor,
    jump,
    jumpPrinted,
    offset,
    page,
    pageHighlights,
    pageRec,
    pageText,
    pdf,
    pdfZoom,
    router,
    selectRange,
    selected,
    selectedHighlightId,
    sendHighlightsToCreate,
    sendToCreate,
    setExpandedReader,
    setHideSidebar,
    setHighlightColor,
    setJump,
    setJumpPrinted,
    setPdfZoom,
    setSelectedHighlightId,
    setShowText,
    setStudyDrawer,
    showText,
    studyDrawer,
    terms,
    toggleSel,
    total,
    totalDocNotes,
    viewerRef,
    viewerW,
    searchForText,
    tutorRequest,
    progress,
    pinchZoom,
  } = r;
  const [toolsOpen, setToolsOpen] = useState(false);
  return (
    <div ref={viewerRef} className="order-1 min-w-0 space-y-3 lg:order-none">
      <div className={`${card} flex flex-wrap items-center gap-2 px-3 py-2 text-sm`}>
        <button
          type="button"
          className={`${btn.ghost} max-lg:hidden`}
          onClick={() => setHideSidebar((v) => !v)}
          title={hideSidebar ? "Show chapters & search sidebar" : "Hide sidebar for wider reading"}
        >
          {hideSidebar ? "◧ Chapters" : "◧ Wide"}
        </button>
        <button className={btn.ghost} onClick={() => goto(page - 1)} disabled={page <= 1} aria-label="Previous page">
          ◀
        </button>
        <span className="tabular-nums">
          PDF p. <strong>{page}</strong> / {total}
          {offset ? <span className="text-app-muted"> · FA p. {printedPage(page, offset)}</span> : null}
        </span>
        {progress.pageIsRead ? (
          <span className="rounded bg-app-good-soft px-1.5 py-0.5 text-[11px] font-semibold text-app-good" title="You've marked this page read">
            ✓ Read
          </span>
        ) : (
          <button
            type="button"
            onClick={() => progress.markPageRead(page)}
            className="rounded border border-app-border px-1.5 py-0.5 text-[11px] font-medium text-app-muted hover:border-app-accent hover:text-app-accent"
            title="Count this page as read"
          >
            Mark read
          </button>
        )}
        <button className={btn.ghost} onClick={() => goto(page + 1)} disabled={page >= total} aria-label="Next page">
          ▶
        </button>

        {/* Zoom Controls */}
        <div className="inline-flex items-center overflow-hidden rounded-lg border border-app-border bg-app-bg text-xs">
          <button
            type="button"
            className="px-2 py-1 font-semibold text-app-muted hover:bg-app-surface hover:text-app-text disabled:opacity-40"
            disabled={pdfZoom <= 0.25}
            onClick={() => setPdfZoom((z) => Math.max(0.25, Math.round((z - 0.15) * 100) / 100))}
            title="Zoom out (down to 25%)"
            aria-label="Zoom out"
          >
            −
          </button>
          <button
            type="button"
            className="border-x border-app-border px-2 py-1 font-medium tabular-nums text-app-text hover:bg-app-surface"
            onClick={() => setPdfZoom(1)}
            title="Reset zoom to 100%"
          >
            {Math.round(pdfZoom * 100)}%
          </button>
          <button
            type="button"
            className="px-2 py-1 font-semibold text-app-muted hover:bg-app-surface hover:text-app-text disabled:opacity-40"
            disabled={pdfZoom >= 2.5}
            onClick={() => setPdfZoom((z) => Math.min(2.5, Math.round((z + 0.15) * 100) / 100))}
            title="Zoom in (up to 250%)"
            aria-label="Zoom in"
          >
            +
          </button>
        </div>

        <button
          type="button"
          className={btn.secondary}
          onClick={() => setExpandedReader(true)}
          title="Expand PDF into full-screen reader (Esc to exit, ← → to turn pages)"
        >
          Expand
        </button>
        {/* Phones: navigation, zoom and Expand stay in view; the rest opens from "Tools" */}
        <button
          type="button"
          className={`${toolsOpen ? btn.primary : btn.secondary} sm:hidden`}
          onClick={() => setToolsOpen((v) => !v)}
          aria-expanded={toolsOpen}
        >
          Tools
        </button>
        <div className={`${toolsOpen ? "flex" : "hidden"} w-full flex-wrap items-center gap-2 sm:contents`}>
          <form
            className="flex items-center gap-1 sm:ml-1"
            onSubmit={(e) => {
              e.preventDefault();
              const n = Number(jump);
              if (n > 0) goto(jumpPrinted && offset ? n - offset : n);
              setJump("");
            }}
          >
            <input className={`${inputBase} w-16 py-1 sm:w-20`} inputMode="numeric" placeholder="Go to" value={jump} onChange={(e) => setJump(e.target.value)} />
            {offset !== 0 && (
              <select className={`${inputBase} w-auto py-1`} value={jumpPrinted ? "fa" : "pdf"} onChange={(e) => setJumpPrinted(e.target.value === "fa")}>
                <option value="fa">FA page</option>
                <option value="pdf">PDF page</option>
              </select>
            )}
          </form>

          {/* Highlighter Color Bar */}
          <div className="inline-flex items-center gap-1 rounded-lg border border-app-border bg-app-bg px-2 py-1 text-xs" title="Select a color, then drag across any passage on the page to highlight">
            <span className="text-[11px] font-medium text-app-muted">Highlight:</span>
            {PDF_HIGHLIGHT_COLORS.map((c) => {
              const active = highlightColor === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setHighlightColor((cur) => (cur === c.id ? null : c.id))}
                  className={`h-4 w-4 min-h-0 rounded-full border transition pointer-coarse:h-6 pointer-coarse:w-6 ${
                    active ? "scale-110 ring-2 ring-app-accent ring-offset-1" : "border-black/20 opacity-75 hover:opacity-100"
                  }`}
                  style={{ backgroundColor: c.swatch }}
                  title={`${c.label}${active ? " (active — click to turn off)" : ""}`}
                  aria-label={`Highlight ${c.label}`}
                  aria-pressed={active}
                />
              );
            })}
            {highlightColor && (
              <button
                type="button"
                onClick={() => setHighlightColor(null)}
                className="ml-0.5 text-[11px] text-app-muted hover:text-app-text"
                title="Turn off highlighter"
              >
                Off
              </button>
            )}
          </div>

          <span className="flex-1" />
          <button
            type="button"
            className={studyDrawer === "notes" ? btn.primary : btn.secondary}
            onClick={() => setStudyDrawer((cur) => (cur === "notes" ? null : "notes"))}
          >
            Notes{currentPageNoteCount > 0 ? ` (${currentPageNoteCount})` : totalDocNotes > 0 ? ` · ${totalDocNotes}` : ""}
          </button>
          <button
            type="button"
            className={studyDrawer === "highlights" ? btn.primary : btn.secondary}
            onClick={() => setStudyDrawer((cur) => (cur === "highlights" ? null : "highlights"))}
          >
            Highlights{pageHighlights.length > 0 ? ` (${pageHighlights.length})` : docHighlights.length > 0 ? ` · ${docHighlights.length}` : ""}
          </button>
          <button
            type="button"
            className={studyDrawer === "tutor" ? btn.primary : btn.secondary}
            onClick={() => setStudyDrawer((cur) => (cur === "tutor" ? null : "tutor"))}
          >
            Socratic Tutor
          </button>
          <label className="flex items-center gap-1.5 text-xs sm:text-sm">
            <input type="checkbox" checked={selected.includes(page)} onChange={() => toggleSel(page)} />
            Select
          </label>
          <button type="button" className={btn.secondary} onClick={() => sendToCreate([page])}>
            Generate Qs
          </button>
          {docHighlights.length > 0 && (
            <button
              type="button"
              className={btn.secondary}
              onClick={() => sendHighlightsToCreate("all")}
              title="Build a question block strictly from your highlighted passages in this PDF"
            >
              Qs from Highlights ({docHighlights.length})
            </button>
          )}
          {docId && (
            <button
              type="button"
              className={btn.ghost}
              onClick={() => router.push(`/media/?tab=crop&doc=${encodeURIComponent(docId)}&page=${page}`)}
            >
              Crop figure
            </button>
          )}
          <button type="button" className={btn.ghost} onClick={() => setShowText((v) => !v)}>
            {showText ? "Hide text" : "Show text"}
            {pageRec && (pageRec.needsCheck || pageQualityOf(pageRec).quality !== "good") && <span className="ml-1 text-app-amber" title="This page's text needs attention">!</span>}
          </button>
        </div>
      </div>

      {highlightColor && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-app-accent/30 bg-app-accent-soft/50 px-3 py-1.5 text-xs text-app-text">
          <span>
            <strong>Highlighter active ({PDF_HIGHLIGHT_COLORS.find((c) => c.id === highlightColor)?.label}):</strong> drag across any passage on the page to save a synced highlight.
          </span>
          <button type="button" className="font-medium text-app-accent hover:underline" onClick={() => setHighlightColor(null)}>
            Done highlighting
          </button>
        </div>
      )}

      {/* Active Chapter / Subchapter Breadcrumb Bar */}
      {activeSection.breadcrumb && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-app-border bg-app-surface px-3.5 py-2 text-xs">
          <div className="min-w-0 flex-1 truncate font-medium text-app-text">
            {activeSection.breadcrumb}
          </div>
          {(activeSection.subchapter ?? activeSection.chapter) && (() => {
            const sec = (activeSection.subchapter ?? activeSection.chapter)!;
            const span = Math.min(25, sec.endPage - sec.startPage + 1);
            return (
              <button
                type="button"
                onClick={() => selectRange(sec.startPage, sec.endPage)}
                className="shrink-0 rounded-lg border border-app-border bg-app-bg px-2 py-0.5 text-[11px] font-medium text-app-accent hover:border-app-accent"
              >
                + Select section ({span}p)
              </button>
            );
          })()}
        </div>
      )}

      {/* Integrated Page Notes, Highlights & Socratic Page Tutor Drawer */}
      {studyDrawer && !expandedReader && (
        <PdfStudyDrawer
          doc={doc}
          pdf={pdf}
          page={page}
          printedPageNum={printedPage(page, offset)}
          chapterTitle={activeSection.breadcrumb}
          pageText={pageText}
          pageQualityPoor={!pageRec || pageRec.needsCheck === true || pageQualityOf(pageRec).quality !== "good"}
          initialTab={studyDrawer}
          tutorRequest={tutorRequest}
          selectedHighlightId={selectedHighlightId}
          onSelectHighlightId={setSelectedHighlightId}
          onGenerateFromHighlights={(c) => sendHighlightsToCreate(c)}
          onJumpToPage={goto}
          onClose={() => setStudyDrawer(null)}
        />
      )}

      {pdf ? (
        !expandedReader && (() => {
          const renderW = Math.max(180, Math.min(2600, Math.round(viewerW * pdfZoom)));
          return (
            <div className="overflow-x-auto rounded-xl border border-app-border bg-white shadow-sm">
              <div className={pdfZoom <= 1 ? "mx-auto w-fit" : "w-fit"}>
                <PdfPageCanvas
                  key={docId ?? "pdf"}
                  pdf={pdf}
                  page={page}
                  width={renderW}
                  highlight={terms}
                  savedHighlights={pageHighlights}
                  activeHighlightColor={highlightColor}
                  selectedHighlightId={selectedHighlightId}
                  onCreateHighlight={(rects, txt, color) => void handleCreateHighlight(rects, txt, color)}
                  onSearchText={searchForText}
                  onAskTutor={askTutorAbout}
                  textLayer
                  prefetch={[page + 1, page - 1]}
                  onPinchZoom={pinchZoom}
                  onSelectHighlight={(hl) => {
                    setSelectedHighlightId(hl.id);
                    setStudyDrawer("highlights");
                  }}
                  lazy={false}
                />
              </div>
            </div>
          );
        })()
      ) : (
        <div className={`${card} grid h-96 place-items-center text-sm text-app-muted`}>Opening PDF…</div>
      )}

      {/* Full-Viewport Expanded PDF Reader */}
      {expandedReader && pdf && <ExpandedPdfReader r={r} pdf={pdf} doc={doc} />}
      {showText && <PageTextPanel r={r} />}
    </div>
  );
}
