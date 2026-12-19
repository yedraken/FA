/** "Find pages" for one PDF: scores indexed page text against the topic and selects the best pages. */
import { useState } from "react";
import { btn, input } from "@/components/ui/buttons";
import { setBlockTitle, setPdfPick, setSettings } from "@/lib/create/session";
import { useCreateSession } from "@/lib/jobs/jobStore";
import { getPdfDoc, loadPageTexts } from "@/lib/pdf/pdfLibrary";

export function PdfTopicSearch({ pdfTopicQuery, setPdfTopicQuery }: { pdfTopicQuery: string; setPdfTopicQuery: (q: string) => void }) {
  const { pdfPick } = useCreateSession();
  const [pdfSearchMsg, setPdfSearchMsg] = useState<string | null>(null);
  const [searchingPdf, setSearchingPdf] = useState(false);

  const findTopicPagesInPdf = async () => {
    const q = pdfTopicQuery.trim();
    if (!q || !pdfPick.docId || searchingPdf) return;
    setSearchingPdf(true);
    setPdfSearchMsg(null);
    try {
      const [doc, texts] = await Promise.all([getPdfDoc(pdfPick.docId), loadPageTexts(pdfPick.docId)]);
      const terms = q
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 3);
      const phrase = q.toLowerCase();
      const scored: { page: number; score: number }[] = [];
      for (const row of texts) {
        const hay = row.text.toLowerCase();
        if (!hay) continue;
        let score = hay.includes(phrase) ? 10 : 0;
        for (const t of terms) {
          const hits = hay.split(t).length - 1;
          if (hits > 0) score += Math.min(4, hits);
        }
        if (score >= 3) scored.push({ page: row.page, score });
      }
      scored.sort((a, b) => b.score - a.score || a.page - b.page);
      const topPages = scored.slice(0, 6).map((x) => x.page).sort((a, b) => a - b);
      if (!topPages.length) {
        setPdfSearchMsg(
          texts.length === 0
            ? `No indexed text yet in ${doc?.name ?? "this PDF"} — enter page numbers manually or enable Vision.`
            : `No matching pages found for “${q}” in ${doc?.name ?? "this PDF"} — try shorter keywords or enter pages manually.`,
        );
        return;
      }
      setPdfPick({ ...pdfPick, pages: topPages });
      setSettings((s) => ({ ...s, uworldPercent: 100 }));
      setBlockTitle((t) => t || `${q} — UWorld (${doc?.name.replace(/\.pdf$/i, "") ?? "Reference PDF"})`);
      setPdfSearchMsg(`Selected ${topPages.length} matching page(s) in ${doc?.name ?? "PDF"}: pp. ${topPages.join(", ")} (style set to 100% UWorld).`);
    } catch (e) {
      setPdfSearchMsg(`Could not search PDF: ${(e as Error).message}`);
    } finally {
      setSearchingPdf(false);
    }
  };

  return (
    <>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void findTopicPagesInPdf();
        }}
      >
        <input
          className={`${input} min-w-0 flex-1 text-xs`}
          placeholder="Find topic pages in the selected PDF (e.g. DKA, nephrotic syndrome)…"
          value={pdfTopicQuery}
          onChange={(e) => setPdfTopicQuery(e.target.value)}
        />
        <button
          type="submit"
          className={btn.secondary}
          disabled={!pdfPick.docId || !pdfTopicQuery.trim() || searchingPdf}
        >
          {searchingPdf ? "Searching…" : "Find pages"}
        </button>
      </form>
      {pdfSearchMsg && <p className="text-xs text-app-accent">{pdfSearchMsg}</p>}
    </>
  );
}
