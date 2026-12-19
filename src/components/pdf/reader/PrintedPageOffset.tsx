/** Printed page numbers: set the offset between PDF pages and the numbers printed in the book. */
import { btn, card, input } from "@/components/ui/buttons";
import { setPageOffset } from "@/lib/pdf/pdfLibrary";
import type { DocMeta, PdfReader } from "./usePdfReader";

export function PrintedPageOffset({ r, doc }: { r: PdfReader; doc: DocMeta }) {
  const {
    offset,
    offsetDraft,
    page,
    refresh,
    setOffsetDraft,
  } = r;
  return (
    <div className={`${card} p-4 text-sm`}>
      <div className="mb-1 font-medium">Printed page numbers</div>
      <p className="mb-2 text-xs text-app-muted">
        First Aid&apos;s printed page numbers differ from PDF page numbers. Enter the number printed on the page you&apos;re viewing (PDF p. {page}) to align them.
      </p>
      <div className="flex gap-2">
        <input className={input} inputMode="numeric" placeholder={`Printed number on PDF p. ${page}`} value={offsetDraft} onChange={(e) => setOffsetDraft(e.target.value)} />
        <button
          className={btn.secondary}
          disabled={!/^\d+$/.test(offsetDraft)}
          onClick={async () => {
            await setPageOffset(doc.id, Number(offsetDraft) - page);
            setOffsetDraft("");
            await refresh();
          }}
        >
          Set
        </button>
      </div>
      {offset !== 0 && <p className="mt-1 text-xs text-app-muted">Current offset: {offset > 0 ? "+" : ""}{offset} (FA page = PDF page {offset > 0 ? "+" : "−"} {Math.abs(offset)})</p>}
    </div>
  );
}
