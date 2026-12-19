"use client";

/**
 * PDF library and reader. All state lives in usePdfReader (components/pdf/reader), split by concern into hooks
 * next to it; this page lays out the sections:
 *   XbergEnginePanel / FolderPdfsPanel — PDF engine and Sync Folder PDFs
 *   PdfDocToolbar — the open document, its index and text quality
 *   PdfSidebar — chapters or search, and the page selection to send to Create/Import
 *   PdfViewer — the page with zoom, highlighter and study drawer (plus ExpandedPdfReader and PageTextPanel)
 */
import { FolderPdfsPanel } from "@/components/pdf/reader/FolderPdfsPanel";
import { PdfDocToolbar } from "@/components/pdf/reader/PdfDocToolbar";
import { PdfSidebar } from "@/components/pdf/reader/PdfSidebar";
import { PdfViewer } from "@/components/pdf/reader/PdfViewer";
import { usePdfReader } from "@/components/pdf/reader/usePdfReader";
import { XbergEnginePanel } from "@/components/pdf/reader/XbergEnginePanel";
import { PageQuiz } from "@/components/FirstAid";
import { Suggestion } from "@/components/Plan";
import { PdfDocChooser } from "@/components/pdf/PdfDocChooser";
import { PdfDropzone } from "@/components/pdf/PdfDropzone";
import { Modal } from "@/components/ui/Modal";
import { btn } from "@/components/ui/buttons";
import { deletePdfDoc } from "@/lib/db/qbankDb";
import { closePdf } from "@/lib/pdf/pdfProcessor";
import { useIsMobile } from "@/lib/util/useIsMobile";

export default function PdfLibraryPage() {
  const r = usePdfReader();
  const mobile = useIsMobile();
  const {
    confirmDel,
    currentExam,
    doc,
    docId,
    docs,
    folderPdfReady,
    hideSidebar,
    loaded,
    page,
    progress,
    refresh,
    setConfirmDel,
    setDocId,
    setOriginHint,
    setPage,
    xbergNotice,
  } = r;
  return (
    // On phones the page comes before the document details (and the sidebar, see PdfSidebar/PdfViewer)
    <div className="flex flex-col gap-5">
      <Suggestion place="pdf"/>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">PDF study workspace</h1>
          <p className="mt-1 hidden text-sm text-app-muted sm:block">Browse chapters &amp; topics, understand pages with the Socratic Tutor, take page-linked notes &amp; flashcards, and send sections straight to the question generator.</p>
        </div>
        {docs.length > 0 && (
          <PdfDocChooser
            docs={docs}
            value={docId}
            align="left"
            className="w-full max-w-md sm:w-80"
            onDocsChanged={() => void refresh()}
            onChange={(nextId) => {
              setDocId(nextId);
              setPage(1);
              setOriginHint(null);
            }}
          />
        )}
      </div>

      {doc && currentExam === "step1" && (
        <PageQuiz key={doc.id} doc={doc} page={page} suggestedStart={progress.suggestedQuiz.start} readSinceQuiz={progress.readSinceQuiz.length} />
      )}
      {/* Xberg Fast PDF Engine status & configuration (PC / Local Server only) */}
      {!mobile && (
        <div className="order-3 lg:order-none">
          <XbergEnginePanel r={r} />
        </div>
      )}

      {folderPdfReady && (
        <div className="order-3 lg:order-none">
          <FolderPdfsPanel r={r} />
        </div>
      )}

      {xbergNotice && <p className="rounded-xl border border-app-good/30 bg-app-good-soft px-4 py-2 text-sm text-app-good">✓ {xbergNotice}</p>}

      {loaded && !docs.length && (
        <PdfDropzone
          onImported={async (d) => {
            await refresh();
            setDocId(d.id);
          }}
        />
      )}

      {doc && (
        <>
          <div className="order-2 lg:order-none">
            <PdfDocToolbar r={r} doc={doc} />
          </div>

          <div className={`order-1 grid gap-5 lg:order-none ${hideSidebar ? "grid-cols-1" : "lg:grid-cols-[360px_1fr]"}`}>
            {/* Chapters/Topics + Search + Selection */}
            <PdfSidebar r={r} doc={doc} />

            {/* Viewer */}
            <PdfViewer r={r} doc={doc} />
          </div>
        </>
      )}

      <Modal open={!!confirmDel} onClose={() => setConfirmDel(null)} title="Remove PDF?" width="max-w-md">
        <p className="text-sm">“{confirmDel?.name}” and its search index will be removed from this browser. Questions already generated from it stay in your library.</p>
        <div className="mt-4 flex justify-end gap-2">
          <button className={btn.secondary} onClick={() => setConfirmDel(null)}>
            Cancel
          </button>
          <button
            className={btn.danger}
            onClick={async () => {
              if (!confirmDel) return;
              closePdf(confirmDel.id);
              await deletePdfDoc(confirmDel.id);
              setConfirmDel(null);
              const d = await refresh();
              setDocId(d[0]?.id ?? null);
            }}
          >
            Remove
          </button>
        </div>
      </Modal>
    </div>
  );
}
