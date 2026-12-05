"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { PdfDropzone } from "@/components/pdf/PdfDropzone";
import { PdfPageCanvas } from "@/components/pdf/PdfPageCanvas";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { Modal } from "@/components/ui/Modal";
import { deletePdfDoc, listPdfDocs } from "@/lib/db/qbankDb";
import { getPdfDoc, indexPdf, loadPageTexts, parseQuery, printedPage, reindexPdf, searchPageTexts, setPageOffset, stashSelection, type SearchHit } from "@/lib/pdf/pdfLibrary";
import { closePdf, formatPageList, openPdf } from "@/lib/pdf/pdfProcessor";
import { DEFAULT_XBERG_CONFIG, getXbergStatus, loadXbergConfig, saveXbergConfig, type XbergConfig, type XbergStatus } from "@/lib/pdf/xbergClient";
import type { PdfDoc, PdfPageText } from "@/lib/types";
import { pageQualityOf } from "@/lib/pdf/pageQuality";
import { canReadPagesWithAi, confirmPageText, readPageWithAi, restoreOriginalPageText, savePageTextEdit } from "@/lib/pdf/aiPageReader";

type DocMeta = Omit<PdfDoc, "blob">;

export default function PdfLibraryPage() {
  const router = useRouter();
  const [docs, setDocs] = useState<DocMeta[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [docId, setDocId] = useState<string | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PdfPageText[]>([]);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [selected, setSelected] = useState<number[]>([]);
  const [showText, setShowText] = useState(false);
  const [jump, setJump] = useState("");
  const [jumpPrinted, setJumpPrinted] = useState(true);
  const [indexing, setIndexing] = useState<{ done: number; total: number } | null>(null);
  const [offsetDraft, setOffsetDraft] = useState("");
  const [confirmDel, setConfirmDel] = useState<DocMeta | null>(null);
  const [originHint, setOriginHint] = useState<string | null>(null);
  const [xbergCfg, setXbergCfg] = useState<XbergConfig>(() => ({ ...DEFAULT_XBERG_CONFIG }));
  const [xbergStatus, setXbergStatus] = useState<XbergStatus | null>(null);
  const [xbergTesting, setXbergTesting] = useState(false);
  const [xbergNotice, setXbergNotice] = useState<string | null>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const [viewerW, setViewerW] = useState(760);

  const refreshXberg = useCallback(async (force = false) => {
    setXbergTesting(true);
    try {
      const st = await getXbergStatus(force);
      setXbergStatus(st);
    } finally {
      setXbergTesting(false);
    }
  }, []);

  const updateXberg = (patch: Partial<XbergConfig>) => {
    setXbergCfg((prev) => {
      const next = { ...prev, ...patch };
      saveXbergConfig(next);
      return next;
    });
  };

  const refresh = useCallback(async () => {
    const d = await listPdfDocs();
    setDocs(d);
    setLoaded(true);
    return d;
  }, []);

  useEffect(() => {
    setXbergCfg(loadXbergConfig());
    void refreshXberg(false);
  }, [refreshXberg]);

  useEffect(() => {
    void (async () => {
      const d = await refresh();
      const params = new URLSearchParams(window.location.search);
      const want = params.get("doc");
      const p = Number(params.get("page"));
      const qParam = params.get("q")?.trim();
      if (qParam) setOriginHint(qParam);
      const first = d.find((x) => x.id === want) ?? d[0];
      if (first) {
        setDocId(first.id);
        if (p > 0) setPage(Math.min(first.pageCount, p));
      }
    })();
  }, [refresh]);

  const doc = docs.find((d) => d.id === docId) ?? null;
  const offset = doc?.pageOffset ?? 0;

  useEffect(() => {
    let alive = true;
    setPdf(null);
    setPages([]);
    setSelected([]);
    if (!docId) return;
    void (async () => {
      const full = await getPdfDoc(docId);
      if (!full || !alive) return;
      setPage((p) => Math.max(1, Math.min(full.pageCount, p)));
      const [p, texts] = await Promise.all([openPdf(full.id, full.blob), loadPageTexts(full.id)]);
      if (!alive) return;
      setPdf(p);
      setPages(texts);
    })();
    return () => {
      alive = false;
    };
  }, [docId]);

  useEffect(() => {
    const el = viewerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewerW(Math.max(320, Math.min(980, el.clientWidth - 2))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [pdf]);

  const hits: SearchHit[] = useMemo(() => (submitted ? searchPageTexts(pages, submitted) : []), [pages, submitted]);
  const terms = useMemo(() => parseQuery(submitted), [submitted]);
  const pageRec = pages.find((p) => p.page === page);
  const pageText = pageRec?.text ?? "";

  // ---- Text quality & AI re-reading ----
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
  const total = doc?.pageCount ?? 0;

  const goto = (p: number) => {
    if (!total) return;
    setPage(Math.max(1, Math.min(total, p)));
    viewerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const toggleSel = (p: number) => setSelected((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p].sort((a, b) => a - b)));

  const resumeIndex = async () => {
    if (!docId) return;
    const full = await getPdfDoc(docId);
    if (!full) return;
    setIndexing({ done: full.indexedPages, total: full.pageCount });
    await indexPdf(full, (done, t) => setIndexing({ done, total: t }));
    setIndexing(null);
    await refresh();
    setPages(await loadPageTexts(docId));
  };

  const runXbergReindex = async () => {
    if (!docId) return;
    const full = await getPdfDoc(docId);
    if (!full) return;
    setXbergNotice(null);
    setIndexing({ done: 0, total: full.pageCount });
    let engineUsed = "pdf.js";
    let elapsedMs: number | undefined;
    try {
      await reindexPdf(full, (done, t) => setIndexing({ done, total: t }), {
        ocr: xbergCfg.ocr,
        outputFormat: xbergCfg.outputFormat,
        onEngine: (info) => {
          engineUsed = info.engine === "xberg" ? `Xberg (${info.backend})` : "pdf.js";
          elapsedMs = info.elapsedMs;
        },
      });
      await refresh();
      setPages(await loadPageTexts(docId));
      setXbergNotice(
        `Re-indexed all ${full.pageCount} page(s) using ${engineUsed}${elapsedMs != null ? ` in ${elapsedMs} ms` : ""}.`,
      );
    } finally {
      setIndexing(null);
    }
  };

  const sendToCreate = (ps: number[]) => {
    if (!docId || !ps.length) return;
    stashSelection(docId, ps);
    router.push("/create/");
  };

  const sendToImport = (ps: number[]) => {
    if (!docId || !ps.length) return;
    stashSelection(docId, ps);
    router.push("/import/");
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">PDF library</h1>
          <p className="mt-1 text-sm text-app-muted">Add whole books once (First Aid, White Coat Companion, Mehlman PDFs…). Every page is indexed locally so you can search it, read it, and send pages to the question generator.</p>
        </div>
        {docs.length > 1 && (
          <select
            className={`${inputBase} w-auto`}
            value={docId ?? ""}
            onChange={(e) => {
              setDocId(e.target.value);
              setPage(1);
              setOriginHint(null);
            }}
          >
            {docs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Xberg Fast PDF Engine status & configuration (PC / Local Server) */}
      <details className={`${card} px-4 py-3 text-sm`}>
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2.5">
          <span className="font-semibold">⚡ Fast PDF Engine (Xberg)</span>
          {xbergCfg.enabled && xbergStatus?.available ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-app-good-soft px-2.5 py-0.5 text-xs font-semibold text-app-good">
              ● Active ·{" "}
              {xbergStatus.backend === "node"
                ? `Native Rust${xbergStatus.version ? ` v${xbergStatus.version}` : ""}`
                : xbergStatus.backend === "cli"
                  ? "Local CLI"
                  : "Local Server"}
            </span>
          ) : !xbergCfg.enabled ? (
            <span className="rounded-full bg-app-bg px-2.5 py-0.5 text-xs text-app-muted">Disabled (using pdf.js)</span>
          ) : (
            <span className="rounded-full bg-app-bg px-2.5 py-0.5 text-xs text-app-muted">
              pdf.js fallback · Configure Xberg for PC speed
            </span>
          )}
          <span className="ml-auto text-xs font-medium text-app-accent">Configure ▾</span>
        </summary>

        <div className="mt-3 space-y-3 border-t border-app-border pt-3 text-xs">
          <p className="text-app-muted">
            <strong>Xberg</strong> (Rust) extracts entire 800-page textbooks &amp; UWorld/NBME PDFs in seconds on PC instead of slow page-by-page browser parsing.
            The PC desktop app bundles native <code className="rounded bg-app-bg px-1 py-0.5">@xberg-io/xberg</code> automatically; in a web browser, run{" "}
            <code className="rounded bg-app-bg px-1 py-0.5">xberg serve</code> locally and click <strong>Test Connection</strong>.
          </p>

          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={xbergCfg.enabled}
                onChange={(e) => updateXberg({ enabled: e.target.checked })}
              />
              Enable Xberg fast extraction
            </label>
            <label className="flex cursor-pointer items-center gap-2" title="Runs local Xberg OCR on scanned/image-only PDF pages">
              <input
                type="checkbox"
                checked={xbergCfg.ocr}
                onChange={(e) => updateXberg({ ocr: e.target.checked })}
              />
              Local OCR for scanned PDFs
            </label>
            <label className="flex items-center gap-1.5 text-xs">
              Output:
              <select
                className={`${inputBase} w-auto py-1 text-xs`}
                value={xbergCfg.outputFormat}
                onChange={(e) => updateXberg({ outputFormat: e.target.value === "markdown" ? "markdown" : "plain" })}
              >
                <option value="plain">Plain text (best for tables)</option>
                <option value="markdown">Markdown</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-[220px] flex-1">
              <span className="mb-1 block font-medium text-app-muted">Local `xberg serve` URL (browser / fallback)</span>
              <input
                className={`${input} font-mono text-xs`}
                value={xbergCfg.serverUrl}
                onChange={(e) => updateXberg({ serverUrl: e.target.value })}
                placeholder="http://127.0.0.1:8000"
              />
            </label>
            <button
              type="button"
              className={btn.secondary}
              disabled={xbergTesting}
              onClick={() => void refreshXberg(true)}
            >
              {xbergTesting ? "Checking…" : "Test Connection"}
            </button>
          </div>

          {xbergStatus && (
            <div className="rounded-lg bg-app-bg px-3 py-2 text-xs text-app-muted">
              Status: <strong className="text-app-text">{xbergStatus.detail}</strong>
              {!xbergStatus.available && (
                <div className="mt-1.5 space-y-1 font-mono text-[11px] text-app-text/80">
                  <div>PC Desktop App: bundled automatically via @xberg-io/xberg</div>
                  <div>Windows CLI: scoop bucket add xberg https://github.com/xberg-io/scoop-bucket &amp;&amp; scoop install xberg</div>
                  <div>Browser local server: xberg serve --host 127.0.0.1 --port 8000</div>
                </div>
              )}
            </div>
          )}
        </div>
      </details>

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
          <div className={`${card} flex flex-wrap items-center gap-3 px-5 py-3 text-sm`}>
            <strong className="truncate">{doc.name}</strong>
            <span className="text-app-muted">
              {doc.pageCount} pages · {(doc.size / 1024 / 1024).toFixed(1)} MB · {doc.indexedPages < doc.pageCount ? `indexed ${doc.indexedPages}/${doc.pageCount}` : "fully indexed"}
            </span>
            {doc.indexedPages < doc.pageCount && !indexing && (
              <button className={btn.secondary} onClick={() => void resumeIndex()}>
                Finish indexing
              </button>
            )}
            {xbergCfg.enabled && xbergStatus?.available && !indexing && (
              <button type="button" className={btn.ghost} onClick={() => void runXbergReindex()} title="Re-extract all pages with Xberg">
                ⚡ Re-index with Xberg
              </button>
            )}
            {indexing && (
              <span className="text-app-accent">
                Indexing {indexing.done}/{indexing.total}…
              </span>
            )}
            <span className="flex-1" />
            <details className="relative">
              <summary className={`${btn.ghost} cursor-pointer list-none`}>Add another PDF</summary>
              <div className="absolute right-0 z-20 mt-2 w-96 rounded-xl border border-app-border bg-app-surface p-3 shadow-xl">
                <PdfDropzone
                  compact
                  listenPaste={false}
                  onImported={async (d) => {
                    await refresh();
                    setDocId(d.id);
                  }}
                />
              </div>
            </details>
            <button className={btn.ghost} onClick={() => setConfirmDel(doc)}>
              Remove
            </button>
          </div>

          {pages.length > 0 && (qualityStats.weak.length > 0 || qualityStats.check.length > 0 || qualityStats.ai > 0 || qualityStats.user > 0) && (
            <section className={`${card} px-5 py-3 text-sm`}>
              <div className="flex flex-wrap items-center gap-3">
                <strong>Text quality</strong>
                <span className="text-app-muted">
                  {qualityStats.weak.length} page(s) with jumbled or missing text · {qualityStats.ai} re-read by AI · {qualityStats.user} edited by you
                </span>
                {qualityStats.check.length > 0 && (
                  <span className="rounded bg-app-amber-soft px-1.5 py-0.5 text-xs font-semibold text-app-amber">⚠ {qualityStats.check.length} need your check</span>
                )}
                <span className="flex-1" />
                {aiRun && aiRun.done < aiRun.total && !aiRun.msg ? (
                  <>
                    <span className="text-app-accent">
                      Re-reading {aiRun.done}/{aiRun.total}…
                    </span>
                    <button type="button" className={btn.ghost} onClick={() => aiAbort.current?.abort()}>
                      Stop
                    </button>
                  </>
                ) : (
                  <>
                    {selected.length > 0 && canReadPagesWithAi() && (
                      <button type="button" className={btn.secondary} onClick={() => void reReadPages(selected)}>
                        Re-read {selected.length} selected with AI
                      </button>
                    )}
                    {qualityStats.weak.length > 0 && (
                      <button
                        type="button"
                        className={btn.primary}
                        disabled={!canReadPagesWithAi()}
                        title={canReadPagesWithAi() ? "Send only these pages' images to your vision model" : "Add a vision-capable AI key in Settings"}
                        onClick={() => void reReadPages(qualityStats.weak)}
                      >
                        Fix {qualityStats.weak.length} weak page(s) with AI
                      </button>
                    )}
                  </>
                )}
                <button type="button" className={btn.ghost} onClick={() => setQualityOpen((v) => !v)} aria-expanded={qualityOpen}>
                  {qualityOpen ? "Hide pages" : "Show pages"}
                </button>
              </div>
              {aiRun?.msg && <p className="mt-1 text-xs text-app-muted">{aiRun.msg}</p>}
              {qualityOpen && (
                <div className="mt-3 space-y-2">
                  {qualityStats.check.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="mr-1 text-xs font-semibold text-app-amber">Needs your check:</span>
                      {qualityStats.check.map((p) => (
                        <button key={p} type="button" className="rounded bg-app-amber-soft px-1.5 py-0.5 text-xs text-app-amber hover:underline" onClick={() => { goto(p); setShowText(true); }}>
                          p. {p}
                        </button>
                      ))}
                    </div>
                  )}
                  {qualityStats.weak.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="mr-1 text-xs font-semibold text-app-muted">Weak text:</span>
                      {qualityStats.weak.slice(0, 300).map((p) => (
                        <button key={p} type="button" className="rounded bg-app-bg px-1.5 py-0.5 text-xs text-app-muted hover:text-app-text hover:underline" onClick={() => { goto(p); setShowText(true); }}>
                          p. {p}
                        </button>
                      ))}
                      {qualityStats.weak.length > 300 && <span className="text-xs text-app-muted">…and {qualityStats.weak.length - 300} more</span>}
                    </div>
                  )}
                  <p className="text-xs text-app-muted">
                    Weak pages are found locally for free (almost no text, garbled symbols, letters spaced apart, words run together, table or diagram fragments). “Fix with AI” sends
                    only those page images to your vision model; good pages stay as they are. The original extraction is kept, so you can always restore it.
                  </p>
                </div>
              )}
            </section>
          )}

          {originHint && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-app-border bg-app-accent-soft px-4 py-2 text-sm text-app-accent">
              <span className="min-w-0 flex-1 truncate">
                Opened from question · <strong>{originHint}</strong>
              </span>
              <button
                type="button"
                className={`${btn.primary} py-1 text-xs`}
                onClick={() => {
                  setQuery(originHint);
                  setSubmitted(originHint);
                }}
              >
                Search in PDF
              </button>
              <button type="button" className="px-1.5 text-app-muted hover:text-app-text" aria-label="Dismiss hint" onClick={() => setOriginHint(null)}>
                ×
              </button>
            </div>
          )}

          <div className="grid gap-5 lg:grid-cols-[360px_1fr]">
            {/* Search + selection */}
            <div className="space-y-4">
              <form
                className={`${card} p-4`}
                onSubmit={(e) => {
                  e.preventDefault();
                  setSubmitted(query);
                }}
              >
                <label className="mb-1 block text-sm font-medium">Search all pages</label>
                <div className="flex gap-2">
                  <input className={input} value={query} onChange={(e) => setQuery(e.target.value)} placeholder='e.g. avidin   or   "branchial pouch"' />
                  <button className={btn.primary} type="submit">
                    Search
                  </button>
                </div>
                {submitted && (
                  <p className="mt-2 text-xs text-app-muted">
                    {hits.length} page(s) contain {terms.map((t) => `“${t}”`).join(" + ")}
                  </p>
                )}
                {hits.length > 0 && (
                  <div className="mt-2 flex gap-2">
                    <button type="button" className={btn.ghost} onClick={() => setSelected((s) => [...new Set([...s, ...hits.map((h) => h.page)])].sort((a, b) => a - b))}>
                      Select all hits
                    </button>
                  </div>
                )}
                <ul className="thin-scroll mt-2 max-h-[46vh] space-y-1 overflow-y-auto">
                  {hits.map((h) => (
                    <li key={h.page}>
                      <button
                        type="button"
                        onClick={() => goto(h.page)}
                        className={`w-full rounded-lg px-2.5 py-2 text-left text-sm hover:bg-app-bg ${h.page === page ? "bg-app-accent-soft" : ""}`}
                      >
                        <div className="mb-0.5 flex items-center gap-2 text-xs font-semibold text-app-muted">
                          PDF p. {h.page}
                          {offset ? ` · FA p. ${printedPage(h.page, offset)}` : ""}
                          <span className="font-normal">· {h.score} match(es)</span>
                          {selected.includes(h.page) && <span className="text-app-accent">✓ selected</span>}
                        </div>
                        <div className="line-clamp-3 text-[13px] leading-snug">
                          {h.snippet.before}
                          <mark className="rounded bg-yellow-200 px-0.5">{h.snippet.match}</mark>
                          {h.snippet.after}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              </form>

              <div className={`${card} p-4`}>
                <div className="mb-2 text-sm font-medium">Selected pages ({selected.length})</div>
                {selected.length === 0 ? (
                  <p className="text-xs text-app-muted">Tick “Select this page” in the viewer or select search hits, then send them to the generator.</p>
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
            </div>

            {/* Viewer */}
            <div ref={viewerRef} className="min-w-0 space-y-3">
              <div className={`${card} flex flex-wrap items-center gap-2 px-3 py-2 text-sm`}>
                <button className={btn.ghost} onClick={() => goto(page - 1)} disabled={page <= 1}>
                  ◀
                </button>
                <span className="tabular-nums">
                  PDF p. <strong>{page}</strong> / {total}
                  {offset ? <span className="text-app-muted"> · FA p. {printedPage(page, offset)}</span> : null}
                </span>
                <button className={btn.ghost} onClick={() => goto(page + 1)} disabled={page >= total}>
                  ▶
                </button>
                <form
                  className="ml-2 flex items-center gap-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const n = Number(jump);
                    if (n > 0) goto(jumpPrinted && offset ? n - offset : n);
                    setJump("");
                  }}
                >
                  <input className={`${inputBase} w-20 py-1`} inputMode="numeric" placeholder="Go to" value={jump} onChange={(e) => setJump(e.target.value)} />
                  {offset !== 0 && (
                    <select className={`${inputBase} w-auto py-1`} value={jumpPrinted ? "fa" : "pdf"} onChange={(e) => setJumpPrinted(e.target.value === "fa")}>
                      <option value="fa">FA page</option>
                      <option value="pdf">PDF page</option>
                    </select>
                  )}
                </form>
                <span className="flex-1" />
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={selected.includes(page)} onChange={() => toggleSel(page)} />
                  Select this page
                </label>
                <button type="button" className={btn.secondary} onClick={() => sendToCreate([page])}>
                  Generate from this page
                </button>
                {docId && (
                  <button
                    type="button"
                    className={btn.secondary}
                    onClick={() => router.push(`/media/?tab=crop&doc=${encodeURIComponent(docId)}&page=${page}`)}
                  >
                    Crop figure
                  </button>
                )}
                <button type="button" className={btn.ghost} onClick={() => setShowText((v) => !v)}>
                  {showText ? "Hide text" : "Show text"}
                  {pageRec && (pageRec.needsCheck || pageQualityOf(pageRec).quality !== "good") && <span className="ml-1 text-app-amber" title="This page's text needs attention">⚠</span>}
                </button>
              </div>
              {pdf ? (
                <div className="overflow-x-auto rounded-xl border border-app-border bg-white shadow-sm">
                  <PdfPageCanvas key={`${docId}-${page}-${viewerW}`} pdf={pdf} page={page} width={viewerW} highlight={terms} lazy={false} />
                </div>
              ) : (
                <div className={`${card} grid h-96 place-items-center text-sm text-app-muted`}>Opening PDF…</div>
              )}
              {showText && (() => {
                const q = pageRec ? pageQualityOf(pageRec) : { quality: "poor" as const, issues: ["Not indexed yet."] };
                const sourceLabel =
                  pageRec?.textSource === "ai"
                    ? `AI re-read${pageRec.aiConfidence != null ? ` · ${Math.round(pageRec.aiConfidence * 100)}% sure` : ""}`
                    : pageRec?.textSource === "user"
                      ? "Edited by you"
                      : "Extracted";
                return (
                  <div className={`${card} space-y-2 p-4`}>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded bg-app-bg px-1.5 py-0.5 font-semibold text-app-muted">{sourceLabel}</span>
                      {pageRec?.needsCheck ? (
                        <span className="rounded bg-app-amber-soft px-1.5 py-0.5 font-semibold text-app-amber">⚠ Needs your check</span>
                      ) : q.quality !== "good" ? (
                        <span className="rounded bg-app-amber-soft px-1.5 py-0.5 font-semibold text-app-amber" title={q.issues.join(" ")}>
                          {q.quality === "poor" ? "Poor text" : "Text may be jumbled"}
                        </span>
                      ) : (
                        <span className="rounded bg-app-good-soft px-1.5 py-0.5 font-semibold text-app-good">Text looks fine</span>
                      )}
                      <span className="flex-1" />
                      {pageBusy && <span className="text-app-accent">{pageBusy}</span>}
                      {pageRec?.needsCheck && editingText === null && (
                        <button
                          type="button"
                          className={btn.secondary}
                          onClick={async () => docId && upsertPage(await confirmPageText(docId, page))}
                        >
                          Looks right
                        </button>
                      )}
                      {canReadPagesWithAi() && editingText === null && (
                        <button
                          type="button"
                          className={btn.ghost}
                          disabled={!!pageBusy}
                          onClick={async () => {
                            if (!docId) return;
                            setPageBusy("Reading page with AI…");
                            try {
                              upsertPage(await readPageWithAi(docId, page));
                            } catch (e) {
                              setPageBusy((e as Error).message);
                              return;
                            }
                            setPageBusy(null);
                          }}
                        >
                          {pageRec?.textSource === "ai" ? "Re-read again" : "Re-read with AI"}
                        </button>
                      )}
                      {editingText === null ? (
                        <button type="button" className={btn.ghost} onClick={() => setEditingText(pageText)}>
                          Edit text
                        </button>
                      ) : (
                        <>
                          <button type="button" className={btn.ghost} onClick={() => setEditingText(null)}>
                            Cancel
                          </button>
                          <button
                            type="button"
                            className={btn.primary}
                            onClick={async () => {
                              if (!docId || editingText === null) return;
                              upsertPage(await savePageTextEdit(docId, page, editingText));
                              setEditingText(null);
                            }}
                          >
                            Save text
                          </button>
                        </>
                      )}
                      {pageRec?.originalText != null && pageRec.textSource !== "extracted" && editingText === null && (
                        <button type="button" className={btn.ghost} onClick={async () => docId && upsertPage(await restoreOriginalPageText(docId, page))}>
                          Restore original
                        </button>
                      )}
                    </div>
                    {pageRec?.aiNotes && <p className="text-xs text-app-amber">AI wasn&apos;t sure about: {pageRec.aiNotes}</p>}
                    {pageRec?.textSource !== "ai" && pageRec?.textSource !== "user" && q.issues.length > 0 && <p className="text-xs text-app-muted">{q.issues.join(" ")}</p>}
                    {editingText !== null ? (
                      <textarea className={`${input} h-96 font-mono text-[12px]`} value={editingText} onChange={(e) => setEditingText(e.target.value)} aria-label="Page text" />
                    ) : (
                      <pre className="thin-scroll max-h-96 overflow-auto whitespace-pre-wrap font-sans text-[13px] leading-relaxed">
                        {pageText || "No extractable text on this page (scanned image or all figures). Re-read it with AI, or use Vision mode when generating."}
                      </pre>
                    )}
                  </div>
                );
              })()}
            </div>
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
