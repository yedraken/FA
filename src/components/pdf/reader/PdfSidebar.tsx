/** Sidebar: chapters and subtopics (with AI index fixes) or full-text search, page selection to send to Create or Import, and the printed-page offset. */
import { card } from "@/components/ui/buttons";
import { PrintedPageOffset } from "./PrintedPageOffset";
import { PageSelectionCard } from "./PageSelectionCard";
import { PdfOutlinePanel } from "./PdfOutlinePanel";
import { PdfSearchPanel } from "./PdfSearchPanel";
import { ReadingProgressCard } from "./ReadingProgressCard";
import type { DocMeta, PdfReader } from "./usePdfReader";

export function PdfSidebar({ r, doc }: { r: PdfReader; doc: DocMeta }) {
  const {
    hideSidebar,
    hits,
    outline,
    setSideTab,
    sideTab,
    submitted,
  } = r;
  return (
    <div className={`order-2 min-w-0 space-y-4 lg:order-none ${hideSidebar ? "hidden" : ""}`}>
      <div className={`${card} p-4`}>
        {/* 2-tab sidebar switcher */}
        <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-app-bg p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setSideTab("outline")}
            className={`rounded-md px-2.5 py-1.5 transition ${
              sideTab === "outline" ? "bg-app-surface text-app-text shadow-sm" : "text-app-muted hover:text-app-text"
            }`}
          >
            Chapters ({outline.length})
          </button>
          <button
            type="button"
            onClick={() => setSideTab("search")}
            className={`rounded-md px-2.5 py-1.5 transition ${
              sideTab === "search" ? "bg-app-surface text-app-text shadow-sm" : "text-app-muted hover:text-app-text"
            }`}
          >
            Search{submitted ? ` (${hits.length})` : ""}
          </button>
        </div>

        {sideTab === "outline" ? (
          <PdfOutlinePanel r={r} doc={doc} variant="sidebar" />
        ) : (
          <PdfSearchPanel r={r} variant="sidebar" />
        )}
      </div>

      <ReadingProgressCard r={r} doc={doc} />

      <PageSelectionCard r={r} />

      <PrintedPageOffset r={r} doc={doc} />
    </div>
  );
}
