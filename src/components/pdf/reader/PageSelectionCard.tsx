/** Pages selected in the sidebar: send them to Create or Import, or clear them. */
import { btn, card } from "@/components/ui/buttons";
import { formatPageList } from "@/lib/pdf/pdfProcessor";
import type { PdfReader } from "./usePdfReader";

export function PageSelectionCard({ r }: { r: PdfReader }) {
  const {
    goto,
    selected,
    sendToCreate,
    sendToImport,
    setSelected,
    toggleSel,
  } = r;
  return (
    <div className={`${card} p-4`}>
      <div className="mb-2 text-sm font-medium">Selected pages ({selected.length})</div>
      {selected.length === 0 ? (
        <p className="text-xs text-app-muted">Click <strong>+ Select</strong> on any chapter/topic, tick “Select this page” in the viewer, or select search hits to send to Create.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {selected.map((p) => (
              <span key={p} className="inline-flex items-center gap-1 rounded-full bg-app-accent-soft px-2 py-0.5 text-xs text-app-accent">
                <button onClick={() => goto(p)}>p. {p}</button>
                <button onClick={() => toggleSel(p)} aria-label={`Remove page ${p}`}>
                  ✕
                </button>
              </span>
            ))}
          </div>
          <p className="mt-2 text-xs text-app-muted">PDF {formatPageList(selected)}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className={btn.primary} onClick={() => sendToCreate(selected)}>
              Generate from {selected.length} page(s) →
            </button>
            <button className={btn.secondary} onClick={() => sendToImport(selected)}>
              Import Qs ({selected.length}) →
            </button>
            <button className={btn.ghost} onClick={() => setSelected([])}>
              Clear
            </button>
          </div>
        </>
      )}
    </div>
  );
}
