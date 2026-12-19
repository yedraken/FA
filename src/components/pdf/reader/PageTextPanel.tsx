/** The current page's extracted text: quality, where it came from, and AI re-read / edit / restore. */
import { btn, card, input } from "@/components/ui/buttons";
import { markSearchMatches } from "@/lib/pdf/pdfLibrary";
import { canReadPagesWithAi, confirmPageText, readPageWithAi, restoreOriginalPageText, savePageTextEdit } from "@/lib/pdf/aiPageReader";
import { pageQualityOf } from "@/lib/pdf/pageQuality";
import type { PdfReader } from "./usePdfReader";

export function PageTextPanel({ r }: { r: PdfReader }) {
  const {
    docId,
    editingText,
    page,
    pageBusy,
    pageRec,
    pageText,
    setEditingText,
    setPageBusy,
    terms,
    upsertPage,
  } = r;
  const parts = terms.length && pageText ? markSearchMatches(pageText, terms) : null;
  const matchCount = parts ? parts.filter((x) => x.match).length : 0;
  const q = pageRec ? pageQualityOf(pageRec) : { quality: "poor" as const, issues: ["Not indexed yet."] };
  const sourceLabel =
    pageRec?.textSource === "ai"
      ? `AI re-read${pageRec.aiConfidence != null ? ` · ${Math.round(pageRec.aiConfidence * 100)}% sure` : ""}`
      : pageRec?.textSource === "user"
        ? "Edited by you"
        : "Extracted";
  return (
    <div className={`${card} space-y-2 p-4`}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded bg-app-bg px-1.5 py-0.5 font-semibold text-app-muted">{sourceLabel}</span>
        {pageRec?.needsCheck ? (
          <span className="rounded bg-app-amber-soft px-1.5 py-0.5 font-semibold text-app-amber">⚠ Needs your check</span>
        ) : q.quality !== "good" ? (
          <span className="rounded bg-app-amber-soft px-1.5 py-0.5 font-semibold text-app-amber" title={q.issues.join(" ")}>
            {q.quality === "poor" ? "Poor text" : "Text may be jumbled"}
          </span>
        ) : (
          <span className="rounded bg-app-good-soft px-1.5 py-0.5 font-semibold text-app-good">Text looks fine</span>
        )}
        <span className="flex-1" />
        {pageBusy && <span className="text-app-accent">{pageBusy}</span>}
        {pageRec?.needsCheck && editingText === null && (
          <button
            type="button"
            className={btn.secondary}
            onClick={async () => docId && upsertPage(await confirmPageText(docId, page))}
          >
            Looks right
          </button>
        )}
        {canReadPagesWithAi() && editingText === null && (
          <button
            type="button"
            className={btn.ghost}
            disabled={!!pageBusy}
            onClick={async () => {
              if (!docId) return;
              setPageBusy("Reading page with AI…");
              try {
                upsertPage(await readPageWithAi(docId, page));
              } catch (e) {
                setPageBusy((e as Error).message);
                return;
              }
              setPageBusy(null);
            }}
          >
            {pageRec?.textSource === "ai" ? "Re-read again" : "Re-read with AI"}
          </button>
        )}
        {editingText === null ? (
          <button type="button" className={btn.ghost} onClick={() => setEditingText(pageText)}>
            Edit text
          </button>
        ) : (
          <>
            <button type="button" className={btn.ghost} onClick={() => setEditingText(null)}>
              Cancel
            </button>
            <button
              type="button"
              className={btn.primary}
              onClick={async () => {
                if (!docId || editingText === null) return;
                upsertPage(await savePageTextEdit(docId, page, editingText));
                setEditingText(null);
              }}
            >
              Save text
            </button>
          </>
        )}
        {pageRec?.originalText != null && pageRec.textSource !== "extracted" && editingText === null && (
          <button type="button" className={btn.ghost} onClick={async () => docId && upsertPage(await restoreOriginalPageText(docId, page))}>
            Restore original
          </button>
        )}
      </div>
      {matchCount > 0 && editingText === null && (
        <p className="text-xs text-app-muted">
          {matchCount} match{matchCount === 1 ? "" : "es"} for your search on this page
        </p>
      )}
      {pageRec?.aiNotes && <p className="text-xs text-app-amber">AI wasn&apos;t sure about: {pageRec.aiNotes}</p>}
      {pageRec?.textSource !== "ai" && pageRec?.textSource !== "user" && q.issues.length > 0 && <p className="text-xs text-app-muted">{q.issues.join(" ")}</p>}
      {editingText !== null ? (
        <textarea className={`${input} h-96 font-mono text-[12px]`} value={editingText} onChange={(e) => setEditingText(e.target.value)} aria-label="Page text" />
      ) : (
        <pre className="thin-scroll max-h-96 overflow-auto whitespace-pre-wrap font-sans text-[13px] leading-relaxed">
          {parts
            ? parts.map((x, i) =>
                x.match ? (
                  <mark key={i} className="rounded-sm bg-amber-200/70 px-0.5 text-app-text dark:bg-amber-500/30">
                    {x.text}
                  </mark>
                ) : (
                  x.text
                ),
              )
            : pageText || "No extractable text on this page (scanned image or all figures). Re-read it with AI, or use Vision mode when generating."}
        </pre>
      )}
    </div>
  );
}
