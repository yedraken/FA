"use client";

import { useEffect, useRef, useState } from "react";
import { importPdf } from "@/lib/pdf/pdfLibrary";
import type { PdfDoc } from "@/lib/types";

/** Drop, paste (Ctrl+V a copied PDF file) or pick a whole PDF; imports it and indexes every page. */
export function PdfDropzone({ onImported, compact = false, listenPaste = true, what }: { onImported: (d: PdfDoc) => void; compact?: boolean; listenPaste?: boolean; what?: string }) {
  const [drag, setDrag] = useState(false);
  const [progress, setProgress] = useState<{ name: string; done: number; total: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const busy = useRef(false);

  const handle = async (files: File[]) => {
    const file = files.find((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
    if (!file) {
      setErr("Choose a .pdf file.");
      return;
    }
    if (busy.current) return;
    busy.current = true;
    setErr(null);
    setProgress({ name: file.name, done: 0, total: 0 });
    try {
      const doc = await importPdf(file, file.name.replace(/\.pdf$/i, ""), (done, total) => setProgress({ name: file.name, done, total }));
      onImported(doc);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      busy.current = false;
      setProgress(null);
    }
  };

  useEffect(() => {
    if (!listenPaste) return;
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.some((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"))) {
        e.preventDefault();
        void handle(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listenPaste]);

  if (progress) {
    const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
    return (
      <div className="rounded-xl border border-app-border bg-app-surface p-5">
        <div className="text-sm font-semibold">Importing {progress.name}</div>
        <div className="mt-1 text-xs text-app-muted">
          {progress.total ? `Reading & indexing page ${progress.done} of ${progress.total}` : "Opening PDF…"} — you can keep this tab open while it works.
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-app-bg">
          <div className="h-full bg-app-accent transition-all" style={{ width: `${pct}%` }} />
        </div>
      </div>
    );
  }

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void handle(Array.from(e.dataTransfer.files));
        }}
        onClick={() => ref.current?.click()}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed text-center transition ${compact ? "px-4 py-5" : "min-h-44 px-6 py-10"} ${drag ? "border-app-accent bg-app-accent-soft" : "border-app-border bg-app-bg/50 hover:border-app-accent/60"}`}
      >
        <div className="text-sm font-semibold">Add PDF</div>
        <div className="mt-1 text-xs text-app-muted">
          {what ? `${what[0].toUpperCase()}${what.slice(1)} — d` : "D"}rop it here, paste it (Ctrl+V) or click to choose. Stored on this device; every page is indexed so you can search it and pick
          pages.
        </div>
        <input
          ref={ref}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={(e) => {
            void handle(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </div>
      {err && <p className="mt-2 text-sm text-app-bad">{err}</p>}
    </div>
  );
}
