"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { input } from "@/components/ui/buttons";
import {
  inferPdfCategory,
  loadImportedQbankPdfIds,
  movePdfDocOrder,
  renamePdfDoc,
  setDefaultPdfDoc,
  setPdfCategory,
} from "@/lib/pdf/pdfLibrary";
import type { PdfCategory, PdfDoc } from "@/lib/types";

type DocMeta = Omit<PdfDoc, "blob">;
type CategoryTab = "all" | PdfCategory;

/**
 * Searchable, categorized PDF chooser that scales cleanly from 2 PDFs to 50+ PDFs
 * and lets users filter directly to Reference Books/Notes vs Imported QBank PDFs,
 * reorder saved PDFs, and choose which PDF loads by default.
 */
export function PdfDocChooser({
  docs,
  value,
  onChange,
  onDocsChanged,
  placeholder = "Choose a PDF from your library…",
  defaultTab = "all",
  align = "left",
  className = "",
}: {
  docs: DocMeta[];
  value: string | null;
  onChange: (docId: string) => void;
  onDocsChanged?: () => void;
  placeholder?: string;
  defaultTab?: CategoryTab;
  align?: "left" | "right";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<CategoryTab>(defaultTab);
  const [qbankIds, setQbankIds] = useState<Set<string>>(() => new Set());
  const [localCatOverrides, setLocalCatOverrides] = useState<Record<string, PdfCategory>>({});
  const [localNameOverrides, setLocalNameOverrides] = useState<Record<string, string>>({});
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [reorderingId, setReorderingId] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void loadImportedQbankPdfIds().then(setQbankIds);
  }, [docs.length]);

  useEffect(() => {
    if (!open) {
      setRenamingId(null);
      return;
    }
    setTimeout(() => searchRef.current?.focus(), 20);
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (renamingId) setRenamingId(null);
        else setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, renamingId]);

  const categoryOf = (d: DocMeta): PdfCategory =>
    localCatOverrides[d.id] ?? inferPdfCategory(d, qbankIds);

  const nameOf = (d: DocMeta): string => localNameOverrides[d.id] ?? d.name;

  const selectedDoc = useMemo(() => docs.find((d) => d.id === value) ?? null, [docs, value]);
  const selectedCat = selectedDoc ? categoryOf(selectedDoc) : null;

  const counts = useMemo(() => {
    let reference = 0;
    let qbank = 0;
    for (const d of docs) {
      if (categoryOf(d) === "qbank") qbank++;
      else reference++;
    }
    return { all: docs.length, reference, qbank };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, qbankIds, localCatOverrides]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return docs.filter((d) => {
      const cat = categoryOf(d);
      if (tab !== "all" && cat !== tab) return false;
      if (q && !nameOf(d).toLowerCase().includes(q)) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, tab, query, qbankIds, localCatOverrides, localNameOverrides]);

  const canReorderList = tab === "all" && !query.trim() && docs.length > 1;

  const toggleCategory = async (d: DocMeta) => {
    const next: PdfCategory = categoryOf(d) === "qbank" ? "reference" : "qbank";
    setLocalCatOverrides((prev) => ({ ...prev, [d.id]: next }));
    await setPdfCategory(d.id, next);
    onDocsChanged?.();
  };

  const toggleDefault = async (d: DocMeta) => {
    setReorderingId(d.id);
    try {
      await setDefaultPdfDoc(d.isDefault ? null : d.id);
      onDocsChanged?.();
    } finally {
      setReorderingId(null);
    }
  };

  const moveDoc = async (docId: string, dir: "up" | "down") => {
    setReorderingId(docId);
    try {
      await movePdfDocOrder(docId, dir);
      onDocsChanged?.();
    } finally {
      setReorderingId(null);
    }
  };

  const commitRename = async (docId: string) => {
    const clean = renameDraft.trim();
    if (!clean) {
      setRenamingId(null);
      return;
    }
    const updated = await renamePdfDoc(docId, clean);
    if (updated) {
      setLocalNameOverrides((prev) => ({ ...prev, [docId]: updated.name }));
      onDocsChanged?.();
    }
    setRenamingId(null);
  };

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="flex w-full max-w-full items-center gap-2 rounded-lg border border-app-border bg-app-surface px-3 py-2 text-left text-sm transition hover:border-app-accent/60 focus:border-app-accent focus:outline-none"
      >
        {selectedDoc ? (
          <>
            <span
              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                selectedCat === "qbank"
                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  : "bg-app-accent-soft text-app-accent"
              }`}
            >
              {selectedCat === "qbank" ? "QBank" : "Book"}
            </span>
            {selectedDoc.isDefault && (
              <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300" title="Default PDF loaded at startup">
                ★ Default
              </span>
            )}
            <span className="min-w-0 flex-1 truncate font-medium text-app-text" title={nameOf(selectedDoc)}>
              {nameOf(selectedDoc).replace(/\.pdf$/i, "")}
            </span>
            <span className="shrink-0 text-xs text-app-muted tabular-nums">{selectedDoc.pageCount}p</span>
          </>
        ) : (
          <span className="min-w-0 flex-1 truncate text-app-muted">{placeholder}</span>
        )}
        <span className="shrink-0 text-xs text-app-muted">{open ? "▴" : "▾"}</span>
      </button>

      {open && (
        <div
          role="listbox"
          className={`absolute z-30 mt-1.5 w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-app-border bg-app-surface p-3 shadow-xl ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {/* Instant title search */}
          <input
            ref={searchRef}
            className={`${input} text-xs`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${docs.length} PDF${docs.length === 1 ? "" : "s"} by title…`}
          />

          {/* Category filter pills */}
          <div className="mt-2 flex flex-wrap gap-1 text-[11px] font-semibold">
            {(
              [
                ["all", `All (${counts.all})`],
                ["reference", `Books & Notes (${counts.reference})`],
                ["qbank", `Imported QBanks (${counts.qbank})`],
              ] as [CategoryTab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`rounded-full px-2.5 py-1 transition ${
                  tab === id
                    ? "bg-app-accent text-white"
                    : "bg-app-bg text-app-muted hover:text-app-text"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Scrollable PDF list */}
          {filtered.length === 0 ? (
            <div className="mt-3 rounded-lg border border-dashed border-app-border px-3 py-4 text-center text-xs text-app-muted">
              {tab === "qbank" && counts.qbank === 0 ? (
                <>
                  No QBank PDFs tagged yet. PDFs imported through <strong>Import</strong> (UWorld, NBME, Amboss, MSRA…) show up here automatically, or click <strong>→ QBank</strong> on any PDF in <strong>All</strong>.
                </>
              ) : (
                <>No PDFs matched &ldquo;{query}&rdquo;.</>
              )}
            </div>
          ) : (
            <ul className="thin-scroll mt-2 max-h-72 space-y-1 overflow-y-auto pr-0.5">
              {filtered.map((d, idx) => {
                const cat = categoryOf(d);
                const active = d.id === value;
                const cleanName = nameOf(d).replace(/\.pdf$/i, "");
                const isRenaming = renamingId === d.id;
                const busyRow = reorderingId === d.id;
                const prevDoc = idx > 0 ? filtered[idx - 1] : null;
                const nextDoc = idx < filtered.length - 1 ? filtered[idx + 1] : null;
                const canMoveUp = canReorderList && !d.isDefault && !!prevDoc && !prevDoc.isDefault;
                const canMoveDown = canReorderList && !d.isDefault && !!nextDoc && !nextDoc.isDefault;
                return (
                  <li
                    key={d.id}
                    className={`group flex items-start gap-1.5 rounded-lg px-2.5 py-2 text-xs transition ${
                      active ? "bg-app-accent-soft" : "hover:bg-app-bg"
                    }`}
                  >
                    {isRenaming ? (
                      <form
                        className="flex min-w-0 flex-1 items-center gap-1.5"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void commitRename(d.id);
                        }}
                      >
                        <input
                          autoFocus
                          className={`${input} min-w-0 flex-1 py-1 text-xs`}
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.stopPropagation();
                              setRenamingId(null);
                            }
                          }}
                          aria-label="New PDF name"
                        />
                        <button
                          type="submit"
                          className="shrink-0 rounded bg-app-accent px-2 py-1 text-[11px] font-semibold text-white"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingId(null)}
                          className="shrink-0 rounded border border-app-border px-1.5 py-1 text-[11px] text-app-muted hover:text-app-text"
                        >
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onChange(d.id);
                            setOpen(false);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-start gap-1.5">
                            <span className="mt-0.5 shrink-0 text-[11px]">{cat === "qbank" ? "QB" : "PDF"}</span>
                            <span className={`line-clamp-2 break-words leading-snug ${active ? "font-semibold text-app-accent" : "font-medium text-app-text"}`}>
                              {cleanName}
                            </span>
                            {d.isDefault && (
                              <span className="mt-0.5 shrink-0 rounded bg-amber-500/15 px-1.5 py-0.2 text-[9px] font-semibold text-amber-700 dark:text-amber-300">
                                Default
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 pl-4 text-[10px] text-app-muted">
                            <span>{d.pageCount} pages</span>
                            <span>· {(d.size / 1024 / 1024).toFixed(1)} MB</span>
                            {d.indexedPages < d.pageCount && (
                              <span className="text-amber-600 dark:text-amber-400">
                                · indexed {d.indexedPages}/{d.pageCount}
                              </span>
                            )}
                            {active && <span className="font-semibold text-app-accent">· ✓ open</span>}
                          </div>
                        </button>
                        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                          <button
                            type="button"
                            disabled={busyRow}
                            onClick={(e) => {
                              e.stopPropagation();
                              void toggleDefault(d);
                            }}
                            title={d.isDefault ? "Unset default startup PDF" : "Set as default PDF (loads first automatically)"}
                            aria-label={d.isDefault ? `Unset ${cleanName} as default PDF` : `Set ${cleanName} as default PDF`}
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition ${
                              d.isDefault
                                ? "border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                : "border-app-border bg-app-surface text-app-muted opacity-75 hover:border-amber-500/60 hover:text-amber-600 group-hover:opacity-100"
                            }`}
                          >
                            {d.isDefault ? "★" : "☆"}
                          </button>
                          {canReorderList && (
                            <>
                              <button
                                type="button"
                                disabled={!canMoveUp || busyRow}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void moveDoc(d.id, "up");
                                }}
                                title={d.isDefault ? "Default PDF stays first (click ★ to unpin)" : "Move up"}
                                aria-label={`Move ${cleanName} up`}
                                className="rounded border border-app-border bg-app-surface px-1 py-0.5 text-[10px] font-medium text-app-muted transition hover:border-app-accent hover:text-app-accent disabled:opacity-30"
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                disabled={!canMoveDown || busyRow}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void moveDoc(d.id, "down");
                                }}
                                title={d.isDefault ? "Default PDF stays first (click ★ to unpin)" : "Move down"}
                                aria-label={`Move ${cleanName} down`}
                                className="rounded border border-app-border bg-app-surface px-1 py-0.5 text-[10px] font-medium text-app-muted transition hover:border-app-accent hover:text-app-accent disabled:opacity-30"
                              >
                                ↓
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRenamingId(d.id);
                              setRenameDraft(cleanName);
                            }}
                            title="Rename PDF"
                            aria-label={`Rename ${cleanName}`}
                            className="rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[10px] font-medium text-app-muted opacity-75 transition hover:border-app-accent hover:text-app-accent group-hover:opacity-100"
                          >
                            Rename
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void toggleCategory(d);
                            }}
                            title={cat === "qbank" ? "Move to Books & Notes" : "Tag as Imported QBank PDF"}
                            className="rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[10px] font-medium text-app-muted opacity-75 transition hover:border-app-accent hover:text-app-accent group-hover:opacity-100"
                          >
                            {cat === "qbank" ? "→ Book" : "→ QBank"}
                          </button>
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
