/** Full-viewport reader: fit and zoom, highlighter, chapters/search panel, the page and the study drawer. */
import { useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { PdfPageCanvas } from "@/components/pdf/PdfPageCanvas";
import { PdfStudyDrawer } from "@/components/pdf/PdfStudyDrawer";
import { btn, inputBase } from "@/components/ui/buttons";
import { pageQualityOf } from "@/lib/pdf/pageQuality";
import { printedPage } from "@/lib/pdf/pdfLibrary";
import { PDF_HIGHLIGHT_COLORS } from "@/lib/types";
import { ContinuousPages } from "./ContinuousPages";
import { PdfOutlinePanel } from "./PdfOutlinePanel";
import { PdfSearchPanel } from "./PdfSearchPanel";
import type { DocMeta, PdfReader } from "./usePdfReader";

/** Phones: zoom pages to their printed area (on unless you turn it off) */
const TRIM_KEY = "fa-qbank:pdf-trim-margins";

export function ExpandedPdfReader({ r, doc, pdf }: { r: PdfReader; doc: DocMeta; pdf: PDFDocumentProxy }) {
  const {
    activeSection,
    currentPageNoteCount,
    docId,
    expandedFitMode,
    expandedH,
    expandedNavOpen,
    expandedNavTab,
    expandedW,
    handleCreateHighlight,
    highlightColor,
    hits,
    jump,
    jumpPrinted,
    offset,
    outline,
    page,
    pageAspect,
    pageHighlights,
    pageRec,
    pageText,
    pdfZoom,
    selected,
    selectedHighlightId,
    sendHighlightsToCreate,
    setExpandedFitMode,
    setExpandedNavOpen,
    setExpandedNavTab,
    setExpandedReader,
    setHighlightColor,
    setJump,
    setPage,
    setPdfZoom,
    setSelectedHighlightId,
    setStudyDrawer,
    studyDrawer,
    submitted,
    terms,
    toggleSel,
    total,
    askTutorAbout,
    searchForText,
    tutorRequest,
    progress,
    pinchZoom,
  } = r;
  const [toolsOpen, setToolsOpen] = useState(false);
  // Narrow screens (phones) scroll through stacked pages instead of showing one small page
  const continuous = expandedW < 700;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [trimMargins, setTrimMargins] = useState(() => {
    try {
      return localStorage.getItem(TRIM_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const toggleTrim = () => {
    setTrimMargins((v) => {
      try {
        localStorage.setItem(TRIM_KEY, v ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !v;
    });
  };
  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-app-bg"
      role="dialog"
      aria-modal="true"
      aria-label={`Expanded PDF reader: ${doc.name}`}
    >
      <div className="flex flex-wrap items-center gap-1.5 border-b border-app-border bg-app-surface px-2 py-1.5 text-sm shadow-sm sm:gap-2 sm:px-4 sm:py-2.5">
        <button
          type="button"
          className={`${expandedNavOpen ? btn.primary : btn.secondary} max-sm:px-2.5`}
          onClick={() => setExpandedNavOpen((v) => !v)}
          aria-expanded={expandedNavOpen}
          aria-label="Chapters"
          title="Browse chapters, subchapters & search inside this PDF (shortcut: C)"
        >
          <span className="sm:hidden" aria-hidden="true">
            ☰{outline.length > 0 ? ` ${outline.length}` : ""}
          </span>
          <span className="hidden sm:inline">Chapters{outline.length > 0 ? ` (${outline.length})` : ""}</span>
        </button>
        <strong className="hidden max-w-xs truncate sm:block" title={doc.name}>
          {doc.name}
        </strong>
        {activeSection.breadcrumb && (
          <button
            type="button"
            onClick={() => {
              setExpandedNavTab("outline");
              setExpandedNavOpen(true);
            }}
            className="hidden max-w-xs truncate rounded-md border border-app-border bg-app-bg px-2 py-0.5 text-xs text-app-muted transition hover:border-app-accent hover:text-app-text xl:inline"
            title={`Current section: ${activeSection.breadcrumb} — click to browse chapters`}
          >
            {activeSection.breadcrumb}
          </button>
        )}
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={`${btn.ghost} max-sm:px-1.5 ${continuous ? "max-sm:hidden" : ""}`}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1}
            aria-label="Previous page"
          >
            ◀
          </button>
          <span className="tabular-nums text-xs sm:text-sm">
            p. <strong>{page}</strong> / {total}
            {offset ? <span className="hidden text-app-muted sm:inline"> (FA {printedPage(page, offset)})</span> : null}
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
          <button
            type="button"
            className={`${btn.ghost} max-sm:px-1.5 ${continuous ? "max-sm:hidden" : ""}`}
            onClick={() => setPage((p) => Math.min(total, p + 1))}
            disabled={page >= total}
            aria-label="Next page"
          >
            ▶
          </button>
        </div>
        {/* Phones: one compact row; zoom, highlighter and study tools open from "Tools" */}
        <span className="flex-1 sm:hidden" />
        <button
          type="button"
          className={`${toolsOpen ? btn.primary : btn.secondary} px-2.5 sm:hidden`}
          onClick={() => setToolsOpen((v) => !v)}
          aria-expanded={toolsOpen}
        >
          Tools
        </button>
        <button
          type="button"
          className={`${btn.primary} max-sm:px-2.5 sm:order-last`}
          onClick={() => setExpandedReader(false)}
          title="Exit expanded reader (Esc)"
          aria-label="Exit expanded reader"
        >
          ✕<span className="hidden sm:inline"> Exit</span>
        </button>
        <div className={`${toolsOpen ? "flex" : "hidden"} w-full flex-wrap items-center gap-2 sm:contents`}>
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              const n = Number(jump);
              if (n > 0) setPage(Math.max(1, Math.min(total, jumpPrinted && offset ? n - offset : n)));
              setJump("");
            }}
          >
            <input
              className={`${inputBase} w-16 py-1 text-xs`}
              inputMode="numeric"
              placeholder="Go to"
              value={jump}
              onChange={(e) => setJump(e.target.value)}
            />
          </form>

          {/* Expanded Fit Mode Toggle (Fit Page vs Fit Width) */}
          {continuous ? (
            <button
              type="button"
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                trimMargins ? "border-app-accent bg-app-accent text-white" : "border-app-border bg-app-bg text-app-muted"
              }`}
              onClick={toggleTrim}
              aria-pressed={trimMargins}
              title="Zoom pages to the printed area so text is larger"
            >
              Trim margins
            </button>
          ) : (
          <div className="inline-flex items-center overflow-hidden rounded-lg border border-app-border bg-app-bg text-xs" role="group" aria-label="Page fit mode">
            <button
              type="button"
              className={`px-2.5 py-1 font-medium transition ${
                expandedFitMode === "page"
                  ? "bg-app-accent text-white"
                  : "text-app-muted hover:bg-app-surface hover:text-app-text"
              }`}
              onClick={() => {
                setExpandedFitMode("page");
                setPdfZoom(1);
              }}
              aria-pressed={expandedFitMode === "page"}
              title="Fit the entire page inside the screen height"
            >
              Fit Page
            </button>
            <button
              type="button"
              className={`border-l border-app-border px-2.5 py-1 font-medium transition ${
                expandedFitMode === "width"
                  ? "bg-app-accent text-white"
                  : "text-app-muted hover:bg-app-surface hover:text-app-text"
              }`}
              onClick={() => {
                setExpandedFitMode("width");
                setPdfZoom(1);
              }}
              aria-pressed={expandedFitMode === "width"}
              title="Fill the full screen width"
            >
              Fit Width
            </button>
          </div>
          )}

          {/* Expanded Zoom Controls (25% - 250%) */}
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
              title={`Reset zoom to 100% (${expandedFitMode === "page" ? "Fit Page" : "Fit Width"})`}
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

          {/* Expanded Highlighter Swatches */}
          <div className="inline-flex items-center gap-1 rounded-lg border border-app-border bg-app-bg px-2 py-1 text-xs">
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
                  title={`Highlight ${c.label}`}
                  aria-label={`Highlight ${c.label}`}
                />
              );
            })}
          </div>

          <span className="flex-1" />

          <button
            type="button"
            className={studyDrawer === "notes" ? btn.primary : btn.secondary}
            onClick={() => setStudyDrawer((cur) => (cur === "notes" ? null : "notes"))}
          >
            Notes{currentPageNoteCount > 0 ? ` (${currentPageNoteCount})` : ""}
          </button>
          <button
            type="button"
            className={studyDrawer === "highlights" ? btn.primary : btn.secondary}
            onClick={() => setStudyDrawer((cur) => (cur === "highlights" ? null : "highlights"))}
          >
            Highlights{pageHighlights.length > 0 ? ` (${pageHighlights.length})` : ""}
          </button>
          <button
            type="button"
            className={studyDrawer === "tutor" ? btn.primary : btn.secondary}
            onClick={() => setStudyDrawer((cur) => (cur === "tutor" ? null : "tutor"))}
          >
            Tutor
          </button>
          <label className="hidden items-center gap-1.5 text-xs sm:flex">
            <input type="checkbox" checked={selected.includes(page)} onChange={() => toggleSel(page)} />
            Select
          </label>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* In-Reader Chapters / Subchapters & Search Drawer */}
        {expandedNavOpen && (
          <>
            <div
              className="absolute inset-0 z-10 bg-black/45 lg:hidden"
              onClick={() => setExpandedNavOpen(false)}
              aria-hidden="true"
            />
            <aside
              aria-label="Expanded reader chapters and search"
              className="absolute inset-y-0 left-0 z-20 flex h-full min-h-0 w-[min(320px,88vw)] shrink-0 flex-col overflow-hidden border-r border-app-border bg-app-surface p-3 shadow-xl lg:static lg:z-auto lg:w-[320px] lg:shadow-none"
            >
              <div className="mb-2.5 flex shrink-0 items-center gap-1.5">
                <div className="grid flex-1 grid-cols-2 gap-1 rounded-lg bg-app-bg p-1 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setExpandedNavTab("outline")}
                    className={`rounded-md px-2 py-1 transition ${
                      expandedNavTab === "outline" ? "bg-app-surface text-app-text shadow-sm" : "text-app-muted hover:text-app-text"
                    }`}
                  >
                    Chapters ({outline.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpandedNavTab("search")}
                    className={`rounded-md px-2 py-1 transition ${
                      expandedNavTab === "search" ? "bg-app-surface text-app-text shadow-sm" : "text-app-muted hover:text-app-text"
                    }`}
                  >
                    Search{submitted ? ` (${hits.length})` : ""}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setExpandedNavOpen(false)}
                  className="rounded-lg px-2 py-1 text-xs text-app-muted hover:bg-app-bg hover:text-app-text"
                  aria-label="Close chapters panel"
                  title="Close chapters panel"
                >
                  ✕
                </button>
              </div>

              {expandedNavTab === "outline" ? (
                <PdfOutlinePanel r={r} doc={doc} variant="reader" />
              ) : (
                <PdfSearchPanel r={r} variant="reader" />
              )}
            </aside>
          </>
        )}

        <div
          ref={scrollRef}
          className={`min-h-0 min-w-0 flex-1 overflow-auto bg-neutral-100/70 dark:bg-neutral-900/60 ${continuous ? "px-1.5 py-2" : "p-3 sm:p-5"}`}
        >
          {continuous ? (
            <ContinuousPages r={r} pdf={pdf} scrollRef={scrollRef} trimMargins={trimMargins} />
          ) : (() => {
            const baseW =
              expandedFitMode === "page"
                ? Math.max(220, Math.min(expandedW, Math.floor((expandedH - 24) * pageAspect)))
                : expandedW;
            const fullW = Math.max(180, Math.min(2600, Math.round(baseW * pdfZoom)));
            return (
              <div className="mx-auto w-fit overflow-hidden rounded-xl border border-app-border bg-white shadow-lg">
                <PdfPageCanvas
                  key={`exp-${docId}`}
                  pdf={pdf}
                  page={page}
                  width={fullW}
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
            );
          })()}
        </div>
        {studyDrawer && (
          <div className="min-h-0 max-h-[45vh] overflow-y-auto border-t border-app-border bg-app-surface p-3 lg:h-full lg:max-h-none lg:w-[420px] lg:shrink-0 lg:border-l lg:border-t-0">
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
              onJumpToPage={(p) => setPage(Math.max(1, Math.min(total, p)))}
              onClose={() => setStudyDrawer(null)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
