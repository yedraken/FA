"use client";
// Dedicated MSRA Clinical Problem Solving (CPS) authoring studio rendered on /create/ when exam === "msra_cps".
// Uses the Master MSRA CPS Prompt + Deterministic Alphabetiser + 3-Rule Critic Guard.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { openSettings } from "@/components/AppShell";
import { MultiPdfTopicGatherer } from "@/components/ingestion/MultiPdfTopicGatherer";
import { PdfRangePicker, type PdfPick } from "@/components/ingestion/PdfRangePicker";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { activeVision, hasKey, useAiSettings } from "@/lib/ai/client";
import { generateMsraCpsSet } from "@/lib/ai/msraService";
import type { ImagePart } from "@/lib/ai/providers";
import { MSRA_DEMO_BLOCK_ID, MSRA_DOMAIN_META, MSRA_SECONDS_PER_ITEM } from "@/lib/data/msraBlueprint";
import { saveBlockWithQuestions } from "@/lib/db/qbankDb";
import { getPageTexts, getPdfDoc, type MultiPdfSelectionItem } from "@/lib/pdf/pdfLibrary";
import { openPdf, renderPagePng } from "@/lib/pdf/pdfProcessor";
import {
  MSRA_DOMAINS,
  MSRA_TOPIC_AREAS,
  type Block,
  type ExamMode,
  type MsraDomain,
  type MsraTopicArea,
  type Question,
} from "@/lib/types";
import { uid } from "@/lib/util/id";

type SourceTab = "blueprint" | "notes" | "pdf";

export function MsraCreateStudio() {
  const router = useRouter();
  const ai = useAiSettings();
  const keyed = hasKey(ai);

  const [sourceTab, setSourceTab] = useState<SourceTab>("blueprint");
  const [notes, setNotes] = useState("");
  const [pdfMode, setPdfMode] = useState<"multi" | "single">("multi");
  const [multiPdf, setMultiPdf] = useState<MultiPdfSelectionItem[]>([]);
  const [autoVisionTables, setAutoVisionTables] = useState(true);
  const [pdfPick, setPdfPick] = useState<PdfPick>({ docId: "", pages: [], vision: false });

  const [sbaCount, setSbaCount] = useState(3);
  const [emqSetCount, setEmqSetCount] = useState(1);
  const [emqCasesPerSet, setEmqCasesPerSet] = useState<2 | 3>(3);
  const [selectedTopics, setSelectedTopics] = useState<MsraTopicArea[]>([]);
  const [selectedDomains, setSelectedDomains] = useState<MsraDomain[]>([]);
  const [difficulty, setDifficulty] = useState<"band3" | "band4">("band3");
  const [criticPass, setCriticPass] = useState(true);
  const [mode, setMode] = useState<ExamMode>("tutor");
  const [blockTitle, setBlockTitle] = useState("");

  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [preview, setPreview] = useState<Question[]>([]);
  const [savedBlockId, setSavedBlockId] = useState<string | null>(null);

  const totalEstimated = sbaCount + emqSetCount * emqCasesPerSet;
  const timedMin = Math.max(1, Math.round((totalEstimated * MSRA_SECONDS_PER_ITEM) / 60));

  const toggleTopic = (t: MsraTopicArea) =>
    setSelectedTopics((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));

  const toggleDomain = (d: MsraDomain) =>
    setSelectedDomains((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]));

  const generate = async () => {
    if (!keyed) {
      openSettings();
      return;
    }
    if (totalEstimated <= 0 || busy) return;
    setBusy(true);
    setErr(null);
    setPreview([]);
    setSavedBlockId(null);
    try {
      let sourceNotes = notes.trim();
      let sourceRef: { docId?: string; docName?: string; pdfPage?: number } | undefined;
      const visionImages: ImagePart[] = [];

      if (sourceTab === "pdf" && pdfMode === "multi" && multiPdf.length > 0) {
        const totalPages = multiPdf.reduce((s, item) => s + item.pages.length, 0);
        setStatus(`Synthesizing ${totalPages} page(s) across ${multiPdf.length} PDF(s)…`);
        const sections: string[] = [];
        const canVision = autoVisionTables && activeVision();
        for (const item of multiPdf) {
          if (!item.pages.length) continue;
          const [doc, pageRows] = await Promise.all([getPdfDoc(item.docId), getPageTexts(item.docId, item.pages)]);
          const shortName = (doc?.name || item.docName).replace(/\.pdf$/i, "");
          const joined = pageRows.map((p) => `[${shortName} · p.${p.page}]\n${p.text}`).join("\n\n").trim();
          if (joined) sections.push(joined);
          if (!sourceRef && doc) sourceRef = { docId: doc.id, docName: doc.name, pdfPage: item.pages[0] };
          if (canVision && doc && item.visionPages?.length && visionImages.length < 4) {
            const pdf = await openPdf(doc.id, doc.blob);
            for (const vp of item.visionPages) {
              if (visionImages.length >= 4) break;
              const base64 = await renderPagePng(pdf, vp, 1200);
              visionImages.push({ mimeType: "image/png", base64 });
            }
          }
        }
        if (sections.length) sourceNotes = [sourceNotes, ...sections].filter(Boolean).join("\n\n");
      } else if (sourceTab === "pdf" && pdfPick.docId && pdfPick.pages.length) {
        setStatus(`Reading ${pdfPick.pages.length} page(s) from reference PDF…`);
        const [doc, pageRows] = await Promise.all([getPdfDoc(pdfPick.docId), getPageTexts(pdfPick.docId, pdfPick.pages)]);
        const joined = pageRows.map((p) => `[p. ${p.page}]\n${p.text}`).join("\n\n").trim();
        if (joined) sourceNotes = [sourceNotes, joined].filter(Boolean).join("\n\n");
        if (doc) sourceRef = { docId: doc.id, docName: doc.name, pdfPage: pdfPick.pages[0] };
      }

      const blockId = uid("blk");
      const items = await generateMsraCpsSet(
        {
          sbaCount,
          emqSetCount,
          emqCasesPerSet,
          topicAreas: selectedTopics,
          domains: selectedDomains,
          difficulty,
          sourceNotes: sourceNotes || undefined,
        },
        {
          blockId,
          criticPass,
          images: visionImages.length ? visionImages : undefined,
          sourceRef,
          onProgress: (msg, soFar) => {
            setStatus(msg);
            if (soFar.length) setPreview([...soFar]);
          },
        },
      );

      if (!items.length) {
        throw new Error("The model returned no valid MSRA CPS questions. Try reducing the batch size or switching models.");
      }

      const defaultTitle =
        selectedTopics.length === 1
          ? `MSRA CPS · ${selectedTopics[0]} (${items.length}Q)`
          : `MSRA CPS · ${difficulty === "band4" ? "Band 4 Stretch" : "FY2 Mixed"} (${items.length}Q)`;

      const block: Block = {
        id: blockId,
        title: blockTitle.trim() || defaultTitle,
        createdAt: Date.now(),
        questionIds: items.map((q) => q.id),
        exam: "msra_cps",
        kind: "generated",
        settings: {
          count: items.length,
          uworldPercent: 0,
          nichePercent: difficulty === "band4" ? 80 : 35,
          formats: [
            ...(sbaCount > 0 ? (["msra_sba"] as const) : []),
            ...(emqSetCount > 0 ? (["msra_emq"] as const) : []),
          ],
          mode,
          llmReview: criticPass,
          exam: "msra_cps",
        },
      };

      await saveBlockWithQuestions(block, items);
      setPreview(items);
      setSavedBlockId(blockId);
      setStatus(`✓ Created ${items.length} operational MSRA CPS items (${items.filter((q) => q.format === "msra_sba").length} SBAs + ${items.filter((q) => q.format === "msra_emq").length} EMQ cases).`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-app-accent-soft px-2.5 py-0.5 text-xs font-semibold text-app-accent">
            🇬🇧 NHS England FY2 Blueprint · NICE / CKS / BNF / FSRH UKMEC
          </div>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight">Create an MSRA CPS Block</h1>
          <p className="mt-1 text-sm text-app-muted">
            Official pacing: <strong>86 items in 75 min (~52 s/Q)</strong> · 50/50 split of <strong>SBAs (5–8 options)</strong> &amp; <strong>linked EMQs (7–10 options)</strong>, strictly alphabetised in code with UK SI reference ranges.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/exam/?id=${MSRA_DEMO_BLOCK_ID}`} prefetch={false} className={btn.secondary}>
            Try 5Q MSRA Demo →
          </Link>
          {!keyed && (
            <button type="button" className={btn.primary} onClick={openSettings}>
              Add AI key to generate
            </button>
          )}
        </div>
      </header>

      {/* Step 1: Source */}
      <section className={`${card} space-y-3 p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">1 · Source material (optional)</h2>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["blueprint", "🇬🇧 Blueprint / Topic only"],
                ["notes", "📝 Paste NICE / Revision Notes"],
                ["pdf", "📚 Reference PDF"],
              ] as [SourceTab, string][]
            ).map(([id, lbl]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSourceTab(id)}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                  sourceTab === id
                    ? "border-app-accent bg-app-accent text-white"
                    : "border-app-border bg-app-bg text-app-muted hover:text-app-text"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {sourceTab === "blueprint" && (
          <textarea
            className={`${input} min-h-20 text-sm`}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional — list specific conditions or traps you want tested (e.g. NICE NG12 2WW cancer thresholds, UKMEC migraine with aura, otitis externa drops, antibiotic ADRs, lithium monitoring)…"
          />
        )}
        {sourceTab === "notes" && (
          <textarea
            className={`${input} min-h-36 text-sm`}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Paste NICE CKS excerpts, Passmedicine / Quesmed / Oxford Handbook notes, or UK guideline tables here…"
          />
        )}
        {sourceTab === "pdf" && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setPdfMode("multi")}
                className={`rounded-lg border px-2.5 py-1 font-medium transition ${
                  pdfMode === "multi"
                    ? "border-app-accent bg-app-accent-soft text-app-accent"
                    : "border-app-border bg-app-bg text-app-muted hover:text-app-text"
                }`}
              >
                🔍 Search across all PDFs (Multi-PDF)
              </button>
              <button
                type="button"
                onClick={() => setPdfMode("single")}
                className={`rounded-lg border px-2.5 py-1 font-medium transition ${
                  pdfMode === "single"
                    ? "border-app-accent bg-app-accent-soft text-app-accent"
                    : "border-app-border bg-app-bg text-app-muted hover:text-app-text"
                }`}
              >
                📄 Pick pages in 1 PDF
              </button>
            </div>
            {pdfMode === "multi" ? (
              <MultiPdfTopicGatherer
                selection={multiPdf}
                onChange={setMultiPdf}
                autoVisionTables={autoVisionTables}
                onAutoVisionTablesChange={setAutoVisionTables}
                onTopicPicked={(t) => {
                  if (!blockTitle.trim()) setBlockTitle(`MSRA CPS · ${t}`);
                }}
              />
            ) : (
              <PdfRangePicker value={pdfPick} onChange={setPdfPick} what="NICE CKS / Oxford Handbook / First Aid / any reference PDF" />
            )}
          </div>
        )}
      </section>

      {/* Step 2: Format Split, Topics & Competency Domains */}
      <section className={`${card} space-y-4 p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">2 · Format mix (SBA + EMQ) &amp; Blueprint</h2>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              className={btn.secondary}
              onClick={() => {
                setSbaCount(3);
                setEmqSetCount(1);
                setEmqCasesPerSet(3);
              }}
            >
              ⚖️ 50/50 Quick (6Q)
            </button>
            <button
              type="button"
              className={btn.secondary}
              onClick={() => {
                setSbaCount(6);
                setEmqSetCount(2);
                setEmqCasesPerSet(3);
              }}
            >
              🚀 50/50 Session (12Q)
            </button>
            <button
              type="button"
              className={btn.secondary}
              onClick={() => {
                setSbaCount(8);
                setEmqSetCount(0);
              }}
            >
              📋 SBAs only (8Q)
            </button>
            <button
              type="button"
              className={btn.secondary}
              onClick={() => {
                setSbaCount(0);
                setEmqSetCount(3);
                setEmqCasesPerSet(3);
              }}
            >
              🔗 EMQ sets only (9Q)
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <label className="text-xs font-medium">
            <span className="mb-1 block text-app-muted">SBAs (5–8 options)</span>
            <input
              type="number"
              min={0}
              max={20}
              className={input}
              value={sbaCount}
              onChange={(e) => setSbaCount(Math.max(0, Math.min(20, Number(e.target.value) || 0)))}
            />
          </label>
          <label className="text-xs font-medium">
            <span className="mb-1 block text-app-muted">EMQ theme sets (7–10 options)</span>
            <input
              type="number"
              min={0}
              max={8}
              className={input}
              value={emqSetCount}
              onChange={(e) => setEmqSetCount(Math.max(0, Math.min(8, Number(e.target.value) || 0)))}
            />
          </label>
          <label className="text-xs font-medium">
            <span className="mb-1 block text-app-muted">Cases per EMQ set</span>
            <select
              className={input}
              value={emqCasesPerSet}
              onChange={(e) => setEmqCasesPerSet(Number(e.target.value) === 2 ? 2 : 3)}
            >
              <option value={3}>3 cases per theme (standard)</option>
              <option value={2}>2 cases per theme</option>
            </select>
          </label>
          <label className="text-xs font-medium">
            <span className="mb-1 block text-app-muted">Difficulty target</span>
            <select
              className={input}
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value === "band4" ? "band4" : "band3")}
            >
              <option value="band3">Band 3 · Standard FY2 Core</option>
              <option value="band4">Band 4 · Stretch Discriminator</option>
            </select>
          </label>
        </div>

        {/* 12 Official Clinical Topic Areas */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-app-text">
              Clinical Topic Areas ({selectedTopics.length ? `${selectedTopics.length} selected` : "All 12 balanced"})
            </span>
            {selectedTopics.length > 0 && (
              <button type="button" className="text-app-accent hover:underline" onClick={() => setSelectedTopics([])}>
                Reset to all 12
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {MSRA_TOPIC_AREAS.map((t) => {
              const active = selectedTopics.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => toggleTopic(t)}
                  className={`rounded-full border px-2.5 py-1 text-xs transition ${
                    active
                      ? "border-app-accent bg-app-accent text-white font-semibold"
                      : "border-app-border bg-app-bg text-app-text hover:border-app-accent"
                  }`}
                >
                  {t}
                </button>
              );
            })}
          </div>
        </div>

        {/* 5 Official Competency Domains */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-app-text">
              Competency Domains ({selectedDomains.length ? `${selectedDomains.length} selected` : "All 5 balanced"})
            </span>
            {selectedDomains.length > 0 && (
              <button type="button" className="text-app-accent hover:underline" onClick={() => setSelectedDomains([])}>
                Reset to all 5
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {MSRA_DOMAINS.map((d) => {
              const active = selectedDomains.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  title={MSRA_DOMAIN_META[d].hint}
                  onClick={() => toggleDomain(d)}
                  className={`rounded-full border px-2.5 py-1 text-xs transition ${
                    active
                      ? "border-app-accent bg-app-accent text-white font-semibold"
                      : "border-app-border bg-app-bg text-app-text hover:border-app-accent"
                  }`}
                >
                  {d}
                </button>
              );
            })}
          </div>
        </div>

        {/* Block Title, Mode & Critic Guard */}
        <div className="grid gap-3 border-t border-app-border pt-3 sm:grid-cols-2">
          <label className="text-xs font-medium">
            <span className="mb-1 block text-app-muted">Block title (optional)</span>
            <input
              className={input}
              value={blockTitle}
              onChange={(e) => setBlockTitle(e.target.value)}
              placeholder={`MSRA CPS · ${totalEstimated}Q (${timedMin} min @ 52s/Q)`}
            />
          </label>
          <div className="flex flex-wrap items-end gap-3 text-xs">
            <label className="flex items-center gap-1.5">
              <span>Mode:</span>
              <select className={`${inputBase} w-auto py-1.5`} value={mode} onChange={(e) => setMode(e.target.value as ExamMode)}>
                <option value="tutor">Tutor (explain each Q)</option>
                <option value="timed">Timed ({timedMin} min · 52s/Q)</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={criticPass} onChange={(e) => setCriticPass(e.target.checked)} />
              <span>2-Pass Critic Guard (UK purity, 52s pacing &amp; alphabetisation)</span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button type="button" className={btn.primary} disabled={busy || totalEstimated <= 0} onClick={() => void generate()}>
            {busy ? "Generating MSRA CPS items…" : `Generate ${totalEstimated} MSRA CPS item${totalEstimated === 1 ? "" : "s"}`}
          </button>
          <span className="text-xs text-app-muted">
            {sbaCount} SBA{sbaCount === 1 ? "" : "s"} + {emqSetCount} EMQ set{emqSetCount === 1 ? "" : "s"} ({emqSetCount * emqCasesPerSet} cases) ≈ <strong>{totalEstimated} questions</strong> (~{timedMin} min at official 52s pacing)
          </span>
        </div>

        {status && <p className="text-xs font-medium text-app-accent">{status}</p>}
        {err && <p className="rounded-md bg-app-bad-soft px-3 py-2 text-xs text-app-bad">{err}</p>}
      </section>

      {/* Live Preview & Launch */}
      {preview.length > 0 && (
        <section className={`${card} space-y-3 p-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">Generated MSRA CPS Items ({preview.length})</h2>
            {savedBlockId && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={btn.primary}
                  onClick={() => router.push(`/exam/?id=${encodeURIComponent(savedBlockId)}`)}
                >
                  Start MSRA CPS Block →
                </button>
                <button
                  type="button"
                  className={btn.secondary}
                  onClick={() => router.push(`/exam/?id=${encodeURIComponent(savedBlockId)}&mode=timed`)}
                >
                  Start Timed ({timedMin}m)
                </button>
              </div>
            )}
          </div>
          <div className="space-y-2">
            {preview.map((q, idx) => (
              <div key={q.id} className="rounded-lg border border-app-border bg-app-bg/50 p-3 text-xs space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold">#{idx + 1}</span>
                  <span className="rounded bg-app-accent-soft px-1.5 py-0.5 font-semibold text-app-accent">
                    {q.msra?.format ?? "SBA"}
                  </span>
                  <span className="font-semibold text-app-text">{q.msra?.header}</span>
                  {q.msra?.format === "EMQ" && q.setSize && q.setIndex != null && (
                    <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-sky-700 dark:text-sky-300">
                      Case {q.setIndex + 1}/{q.setSize}
                    </span>
                  )}
                  <span className="text-app-muted">· {q.choices.length} options</span>
                  {q.msra?.ukGuidelineRef && <span className="ml-auto text-emerald-700 dark:text-emerald-300">{q.msra.ukGuidelineRef}</span>}
                </div>
                <p className="line-clamp-2 text-app-muted">{q.stem}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
