/** The open document: rename, delete, page count and index status, text-quality report with AI re-reading, and where you came from. */
import { PdfDropzone } from "@/components/pdf/PdfDropzone";
import { btn, card, inputBase } from "@/components/ui/buttons";
import { canReadPagesWithAi } from "@/lib/pdf/aiPageReader";
import { renamePdfDoc } from "@/lib/pdf/pdfLibrary";
import type { DocMeta, PdfReader } from "./usePdfReader";

export function PdfDocToolbar({ r, doc }: { r: PdfReader; doc: DocMeta }) {
  const {
    aiAbort,
    aiRun,
    goto,
    indexing,
    originHint,
    pages,
    qualityOpen,
    qualityStats,
    reReadPages,
    refresh,
    renameDocDraft,
    renamingDoc,
    resumeIndex,
    runXbergReindex,
    selected,
    setConfirmDel,
    setDocId,
    setOriginHint,
    setQualityOpen,
    setQuery,
    setRenameDocDraft,
    setRenamingDoc,
    setShowText,
    setSideTab,
    setSubmitted,
    xbergCfg,
    xbergStatus,
  } = r;
  return (
    <>
    <div className={`${card} flex flex-wrap items-center gap-3 px-5 py-3 text-sm`}>
      {renamingDoc ? (
        <form
          className="flex min-w-[220px] flex-1 flex-wrap items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const updated = await renamePdfDoc(doc.id, renameDocDraft);
            if (updated) await refresh();
            setRenamingDoc(false);
          }}
        >
          <input
            autoFocus
            className={`${inputBase} min-w-[180px] flex-1 py-1 text-sm`}
            value={renameDocDraft}
            onChange={(e) => setRenameDocDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setRenamingDoc(false);
            }}
            aria-label="New PDF name"
          />
          <button type="submit" className={`${btn.primary} py-1 text-xs`}>
            Save
          </button>
          <button type="button" className={`${btn.ghost} py-1 text-xs`} onClick={() => setRenamingDoc(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <>
          <strong className="truncate">{doc.name}</strong>
          <button
            type="button"
            className={btn.ghost}
            onClick={() => {
              setRenameDocDraft(doc.name);
              setRenamingDoc(true);
            }}
            title="Rename this PDF"
          >
            Rename
          </button>
        </>
      )}
      <span className="text-app-muted">
        {doc.pageCount} pages · {(doc.size / 1024 / 1024).toFixed(1)} MB · {doc.indexedPages < doc.pageCount ? `indexed ${doc.indexedPages}/${doc.pageCount}` : "fully indexed"}
      </span>
      {doc.indexedPages < doc.pageCount && !indexing && (
        <button className={btn.secondary} onClick={() => void resumeIndex()}>
          Finish indexing
        </button>
      )}
      {xbergCfg.enabled && xbergStatus?.available && !indexing && (
        <button type="button" className={btn.ghost} onClick={() => void runXbergReindex()} title="Re-extract all pages with Xberg">
          Re-index with Xberg
        </button>
      )}
      {indexing && (
        <span className="text-app-accent">
          Indexing {indexing.done}/{indexing.total}…
        </span>
      )}
      <span className="flex-1" />
      <details className="relative">
        <summary className={`${btn.ghost} cursor-pointer list-none`}>Add another PDF</summary>
        <div className="absolute right-0 z-20 mt-2 w-[min(24rem,calc(100vw-2rem))] rounded-xl border border-app-border bg-app-surface p-3 shadow-xl">
          <PdfDropzone
            compact
            listenPaste={false}
            onImported={async (d) => {
              await refresh();
              setDocId(d.id);
            }}
          />
        </div>
      </details>
      <button className={btn.ghost} onClick={() => setConfirmDel(doc)}>
        Remove
      </button>
    </div>

    {pages.length > 0 && (qualityStats.weak.length > 0 || qualityStats.check.length > 0 || qualityStats.ai > 0 || qualityStats.user > 0) && (
      <section className={`${card} px-5 py-3 text-sm`}>
        <div className="flex flex-wrap items-center gap-3">
          <strong>Text quality</strong>
          <span className="text-app-muted">
            {qualityStats.weak.length} page(s) with jumbled or missing text · {qualityStats.ai} re-read by AI · {qualityStats.user} edited by you
          </span>
          {qualityStats.check.length > 0 && (
            <span className="rounded bg-app-amber-soft px-1.5 py-0.5 text-xs font-semibold text-app-amber">⚠ {qualityStats.check.length} need your check</span>
          )}
          <span className="flex-1" />
          {aiRun && aiRun.done < aiRun.total && !aiRun.msg ? (
            <>
              <span className="text-app-accent">
                Re-reading {aiRun.done}/{aiRun.total}…
              </span>
              <button type="button" className={btn.ghost} onClick={() => aiAbort.current?.abort()}>
                Stop
              </button>
            </>
          ) : (
            <>
              {selected.length > 0 && canReadPagesWithAi() && (
                <button type="button" className={btn.secondary} onClick={() => void reReadPages(selected)}>
                  Re-read {selected.length} selected with AI
                </button>
              )}
              {qualityStats.weak.length > 0 && (
                <button
                  type="button"
                  className={btn.primary}
                  disabled={!canReadPagesWithAi()}
                  title={canReadPagesWithAi() ? "Send only these pages' images to your vision model" : "Add a vision-capable AI key in Settings"}
                  onClick={() => void reReadPages(qualityStats.weak)}
                >
                  Fix {qualityStats.weak.length} weak page(s) with AI
                </button>
              )}
            </>
          )}
          <button type="button" className={btn.ghost} onClick={() => setQualityOpen((v) => !v)} aria-expanded={qualityOpen}>
            {qualityOpen ? "Hide pages" : "Show pages"}
          </button>
        </div>
        {aiRun?.msg && <p className="mt-1 text-xs text-app-muted">{aiRun.msg}</p>}
        {qualityOpen && (
          <div className="mt-3 space-y-2">
            {qualityStats.check.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="mr-1 text-xs font-semibold text-app-amber">Needs your check:</span>
                {qualityStats.check.map((p) => (
                  <button key={p} type="button" className="rounded bg-app-amber-soft px-1.5 py-0.5 text-xs text-app-amber hover:underline" onClick={() => { goto(p); setShowText(true); }}>
                    p. {p}
                  </button>
                ))}
              </div>
            )}
            {qualityStats.weak.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="mr-1 text-xs font-semibold text-app-muted">Weak text:</span>
                {qualityStats.weak.slice(0, 300).map((p) => (
                  <button key={p} type="button" className="rounded bg-app-bg px-1.5 py-0.5 text-xs text-app-muted hover:text-app-text hover:underline" onClick={() => { goto(p); setShowText(true); }}>
                    p. {p}
                  </button>
                ))}
                {qualityStats.weak.length > 300 && <span className="text-xs text-app-muted">…and {qualityStats.weak.length - 300} more</span>}
              </div>
            )}
            <p className="text-xs text-app-muted">
              Weak pages are found locally for free (almost no text, garbled symbols, letters spaced apart, words run together, table or diagram fragments). “Fix with AI” sends
              only those page images to your vision model; good pages stay as they are. The original extraction is kept, so you can always restore it.
            </p>
          </div>
        )}
      </section>
    )}

    {originHint && (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-app-border bg-app-accent-soft px-4 py-2 text-sm text-app-accent">
        <span className="min-w-0 flex-1 truncate">
          Opened from question · <strong>{originHint}</strong>
        </span>
        <button
          type="button"
          className={`${btn.primary} py-1 text-xs`}
          onClick={() => {
            setQuery(originHint);
            setSubmitted(originHint);
            setSideTab("search");
          }}
        >
          Search in PDF
        </button>
        <button type="button" className="px-1.5 text-app-muted hover:text-app-text" aria-label="Dismiss hint" onClick={() => setOriginHint(null)}>
          ×
        </button>
      </div>
    )}
    </>
  );
}
