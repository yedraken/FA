/**
 * PDFs in the Sync Folder (when folder sync is set up): list them, and open one — the local copy if this device
 * already has it, otherwise import it from the folder first.
 */
import { useCallback, useEffect, useState } from "react";
import type { PdfDoc } from "@/lib/types";
import { normalizePdfName } from "@/lib/pdf/pdfIdentity";
import { loadSyncPrefs } from "@/lib/sync/backup";
import { canSyncPdfsToFolder, downloadFolderPdfToDevice, listFolderSyncedPdfs, type FolderPdfItem } from "@/lib/sync/fileSyncAdapter";

type DocMeta = Omit<PdfDoc, "blob">;

export function useFolderPdfs({
  docs,
  onOpen,
  onImported,
}: {
  docs: DocMeta[];
  /** Show this document at this page. */
  onOpen: (docId: string, page: number) => void;
  /** Reload the library after a PDF was imported. */
  onImported: () => Promise<unknown>;
}) {
  const [folderPdfs, setFolderPdfs] = useState<FolderPdfItem[]>([]);
  const [folderPdfReady, setFolderPdfReady] = useState(false);
  const [folderImporting, setFolderImporting] = useState<string | null>(null);
  const [folderImportStatus, setFolderImportStatus] = useState<string | null>(null);
  const [folderImportErr, setFolderImportErr] = useState<string | null>(null);

  const refreshFolderPdfs = useCallback(async (interactive = false) => {
    const ready = canSyncPdfsToFolder(loadSyncPrefs().fileSync);
    setFolderPdfReady(ready);
    if (!ready) {
      setFolderPdfs([]);
      return;
    }
    const list = await listFolderSyncedPdfs(interactive).catch(() => [] as FolderPdfItem[]);
    setFolderPdfs(list);
  }, []);

  const findLocalDocForFolderPdf = useCallback(
    (item: FolderPdfItem) =>
      docs.find(
        (d) =>
          d.id === item.docId ||
          (item.fingerprint && d.fingerprint && item.fingerprint === d.fingerprint) ||
          (d.size === item.size && normalizePdfName(d.name) === normalizePdfName(item.name)),
      ),
    [docs],
  );

  const handleImportFolderPdf = useCallback(
    async (item: FolderPdfItem) => {
      const existing = findLocalDocForFolderPdf(item);
      if (existing) {
      onOpen(existing.id, existing.lastPage && existing.lastPage > 1 ? existing.lastPage : 1);
      return;
    }
      setFolderImporting(item.fileName);
      setFolderImportErr(null);
      setFolderImportStatus(`Importing ${item.name} from Sync Folder…`);
      try {
        const imported = await downloadFolderPdfToDevice(item, (m) => setFolderImportStatus(m));
        await onImported();
      onOpen(imported.id, imported.lastPage && imported.lastPage > 1 ? imported.lastPage : 1);
        setFolderImportStatus(null);
      } catch (e) {
        setFolderImportErr(e instanceof Error ? e.message : "Could not import PDF from Sync Folder.");
        setFolderImportStatus(null);
      } finally {
        setFolderImporting(null);
      }
    },
    [findLocalDocForFolderPdf, onOpen, onImported],
  );

  useEffect(() => {
    void refreshFolderPdfs(false);
  }, [refreshFolderPdfs]);

  return { folderPdfs, folderPdfReady, folderImporting, folderImportStatus, folderImportErr, refreshFolderPdfs, findLocalDocForFolderPdf, handleImportFolderPdf };
}

export type FolderPdfs = ReturnType<typeof useFolderPdfs>;
