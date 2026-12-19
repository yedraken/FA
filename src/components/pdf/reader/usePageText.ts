/**
 * Page text quality and fixes: which pages read poorly, re-reading pages with AI (one at a time, stoppable),
 * and editing or restoring the current page's text.
 */
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { readPageWithAi } from "@/lib/pdf/aiPageReader";
import { pageQualityOf } from "@/lib/pdf/pageQuality";
import type { PdfPageText } from "@/lib/types";

export function usePageText({
  docId,
  page,
  pages,
  setPages,
}: {
  docId: string | null;
  page: number;
  pages: PdfPageText[];
  setPages: Dispatch<SetStateAction<PdfPageText[]>>;
}) {
  const [aiRun, setAiRun] = useState<{ done: number; total: number; failed: number; msg?: string } | null>(null);
  const aiAbort = useRef<AbortController | null>(null);
  const [editingText, setEditingText] = useState<string | null>(null);
  const [pageBusy, setPageBusy] = useState<string | null>(null);
  const [qualityOpen, setQualityOpen] = useState(false);
  const qualityStats = useMemo(() => {
    const weak: number[] = [];
    const check: number[] = [];
    let ai = 0;
    let user = 0;
    for (const p of pages) {
      if (p.textSource === "ai") ai++;
      if (p.textSource === "user") user++;
      if (p.needsCheck) check.push(p.page);
      else if (pageQualityOf(p).quality !== "good") weak.push(p.page);
    }
    return { weak, check, ai, user };
  }, [pages]);
  useEffect(() => {
    setEditingText(null);
    setPageBusy(null);
  }, [page, docId]);
  const upsertPage = (rec: PdfPageText) => setPages((ps) => (ps.some((p) => p.page === rec.page) ? ps.map((p) => (p.page === rec.page ? rec : p)) : [...ps, rec].sort((a, b) => a.page - b.page)));

  const reReadPages = async (list: number[]) => {
    if (!docId || !list.length) return;
    aiAbort.current?.abort();
    const ctrl = new AbortController();
    aiAbort.current = ctrl;
    let failed = 0;
    setAiRun({ done: 0, total: list.length, failed: 0 });
    for (let i = 0; i < list.length; i++) {
      if (ctrl.signal.aborted) break;
      try {
        upsertPage(await readPageWithAi(docId, list[i], ctrl.signal));
      } catch (e) {
        if (ctrl.signal.aborted) break;
        failed++;
        if (i === 0 && /key|401|403|vision/i.test((e as Error).message)) {
          setAiRun({ done: 0, total: list.length, failed, msg: (e as Error).message });
          return;
        }
      }
      setAiRun({ done: i + 1, total: list.length, failed });
    }
    if (aiAbort.current === ctrl) aiAbort.current = null;
    setAiRun((r) => (r ? { ...r, msg: ctrl.signal.aborted ? "Stopped." : `Done — ${r.done - r.failed} page(s) re-read${r.failed ? `, ${r.failed} failed` : ""}.` } : r));
  };

  return { aiRun, aiAbort, editingText, setEditingText, pageBusy, setPageBusy, qualityOpen, setQualityOpen, qualityStats, upsertPage, reReadPages };
}

export type PageText = ReturnType<typeof usePageText>;
