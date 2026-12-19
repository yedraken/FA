/**
 * Reading progress for the open PDF. You mark pages read yourself (dense books take far longer than any timer could
 * guess), and page quizzes mark their pages read and quizzed. Both are stored on the document and sync across
 * devices. Also works out the pages to revisit (questions you last got wrong that cite this PDF) and the quiz range
 * to suggest.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { getAll } from "@/lib/db/qbankDb";
import { markPdfPagesRead } from "@/lib/pdf/pdfLibrary";
import { suggestQuizRange, unionPages, weakPagesFor } from "@/lib/pdf/readingProgress";
import type { PdfDoc } from "@/lib/types";

export function useReadingProgress({ doc, page }: { doc: Omit<PdfDoc, "blob"> | null; page: number }) {
  const docId = doc?.id ?? null;
  // Pages marked read in this visit, shown at once (the saved list catches up on the next library refresh)
  const [justRead, setJustRead] = useState<{ docId: string | null; pages: number[] }>({ docId: null, pages: [] });
  const [weak, setWeak] = useState<{ docId: string | null; pages: Map<number, number> }>({ docId: null, pages: new Map() });

  const readPages = useMemo(
    () => unionPages(doc?.readPages, justRead.docId === docId ? justRead.pages : []),
    [doc?.readPages, justRead, docId],
  );
  const readSet = useMemo(() => new Set(readPages), [readPages]);
  const quizzedSet = useMemo(() => new Set(doc?.quizzedPages ?? []), [doc?.quizzedPages]);
  const weakPages = useMemo(() => (weak.docId === docId ? weak.pages : new Map<number, number>()), [weak, docId]);

  /** Mark a page as read. */
  const markPageRead = useCallback(
    (p: number) => {
      if (!docId) return;
      setJustRead((prev) => ({ docId, pages: unionPages(prev.docId === docId ? prev.pages : [], [p]) }));
      void markPdfPagesRead(docId, [p]);
    },
    [docId],
  );

  // Pages to revisit: questions whose latest answer was wrong and that cite this PDF
  const docKey = doc ? `${doc.id}|${doc.fingerprint ?? ""}|${doc.name}` : "";
  useEffect(() => {
    if (!doc) return;
    let alive = true;
    const target = { id: doc.id, fingerprint: doc.fingerprint, name: doc.name };
    void Promise.all([getAll("questions"), getAll("sessions")])
      .then(([questions, sessions]) => {
        if (alive) setWeak({ docId: target.id, pages: weakPagesFor(target, questions, sessions) });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // Recompute when another document is opened (docKey covers id, fingerprint and name)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey]);

  const suggestedQuiz = useMemo(() => suggestQuizRange(page, readSet, quizzedSet), [page, readSet, quizzedSet]);
  const readSinceQuiz = useMemo(() => readPages.filter((p) => !quizzedSet.has(p)), [readPages, quizzedSet]);

  return {
    readPages,
    readSet,
    quizzedSet,
    weakPages,
    suggestedQuiz,
    readSinceQuiz,
    pageIsRead: readSet.has(page),
    markPageRead,
  };
}

export type ReadingProgress = ReturnType<typeof useReadingProgress>;
