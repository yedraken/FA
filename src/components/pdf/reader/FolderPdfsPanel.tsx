/** PDFs in your Sync Folder: open the local copy, or import it to this device. */
import { btn, card } from "@/components/ui/buttons";
import type { PdfReader } from "./usePdfReader";

export function FolderPdfsPanel({ r }: { r: PdfReader }) {
  const {
    docs,
    findLocalDocForFolderPdf,
    folderImportErr,
    folderImportStatus,
    folderImporting,
    folderPdfs,
    handleImportFolderPdf,
    refreshFolderPdfs,
  } = r;
  return (
    <details className={`${card} px-4 py-3 text-sm`} open={!docs.length && folderPdfs.length > 0}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2.5">
        <span className="font-semibold">Import from Sync Folder</span>
        <span className="rounded-full bg-app-bg px-2.5 py-0.5 text-xs text-app-muted">
          {folderPdfs.length > 0 ? `${folderPdfs.length} PDF${folderPdfs.length === 1 ? "" : "s"} found` : "Click Scan Folder"}
        </span>
        <span className="ml-auto text-xs font-medium text-app-accent">Browse folder ▾</span>
      </summary>

      <div className="mt-3 space-y-2.5 border-t border-app-border pt-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-app-muted">
            Pick any PDF inside your linked Sync Folder (or its <code className="rounded bg-app-bg px-1 py-0.5">pdfs/</code> subfolder).
            Importing computes a content fingerprint so your page notes, highlights, and bookmarks link automatically across devices.
          </p>
          <button
            type="button"
            className={`${btn.secondary} py-1 text-xs`}
            disabled={!!folderImporting}
            onClick={() => void refreshFolderPdfs(true)}
          >
            Scan Sync Folder
          </button>
        </div>

        {folderImportStatus && (
          <p className="rounded-lg border border-app-accent/30 bg-app-accent-soft px-3 py-2 text-xs text-app-accent">
            {folderImportStatus}
          </p>
        )}
        {folderImportErr && (
          <p className="rounded-lg border border-app-bad/30 bg-red-500/10 px-3 py-2 text-xs text-app-bad">
            {folderImportErr}
          </p>
        )}

        {folderPdfs.length === 0 ? (
          <p className="rounded-lg border border-dashed border-app-border px-3 py-2.5 text-app-muted">
            No PDFs detected yet. Place any textbook or QBank PDF in your Sync Folder (or <code className="rounded bg-app-bg px-1">pdfs/</code>) and click{" "}
            <strong>Scan Sync Folder</strong>.
          </p>
        ) : (
          <ul className="divide-y divide-app-border rounded-lg border border-app-border bg-app-bg/50">
            {folderPdfs.map((item) => {
              const localMatch = findLocalDocForFolderPdf(item);
              const busy = folderImporting === item.fileName;
              return (
                <li key={`${item.relativeDir ?? "pdfs"}:${item.fileName}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-app-text" title={item.name}>
                      {item.name}
                    </div>
                    <div className="text-[11px] text-app-muted">
                      {(item.size / 1024 / 1024).toFixed(1)} MB
                      {item.pageCount > 0 ? ` · ${item.pageCount} pages` : ""}
                      {" · "}
                      {item.relativeDir === "root" ? "Sync Folder root" : "pdfs/"}
                      {localMatch ? " · Linked on this device" : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!!folderImporting}
                    className={localMatch ? `${btn.ghost} py-1 text-xs` : `${btn.primary} py-1 text-xs`}
                    onClick={() => void handleImportFolderPdf(item)}
                  >
                    {busy ? "Importing…" : localMatch ? "Open" : "Import & Link"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </details>
  );
}
