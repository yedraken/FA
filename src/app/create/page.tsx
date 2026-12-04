"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { FactSelector } from "@/components/ingestion/FactSelector";
import { ImageDropzone, type PastedImage } from "@/components/ingestion/ImageDropzone";
import { PdfRangePicker, type PdfPick } from "@/components/ingestion/PdfRangePicker";
import { btn, card, input } from "@/components/ui/buttons";
import { hasKey, useAiSettings } from "@/lib/ai/client";
import { blueprint as runBlueprintStage, extract as runExtract, extractionChunkSize, write as writeOne } from "@/lib/ai/service";
import type { ImagePart } from "@/lib/ai/providers";
import type { BlueprintPlan } from "@/lib/ai/schemas";
import { mergeFacts } from "@/lib/ai/schemas";
import { getAll, getQuestions, putOne, saveBlockWithQuestions } from "@/lib/db/qbankDb";
import { getPageTexts, getPdfDoc, takeSelection } from "@/lib/pdf/pdfLibrary";
import { openPdf, renderPagePng } from "@/lib/pdf/pdfProcessor";
import { buildAttempts, summarize } from "@/lib/stats";
import type { Block, BlockSettings, ExtractedFact, ItemFormat, Question, Source } from "@/lib/types";
import { chunkText, mapLimit } from "@/lib/util/async";
import { uid } from "@/lib/util/id";

type Tab = "text" | "pdf" | "images";
const VISION_PAGES_PER_CALL = 3;

const FORMAT_OPTIONS: { id: ItemFormat; label: string; hint: string }[] = [
  { id: "vignette", label: "Standard vignette", hint: "Classic NBME clinical stem" },
  { id: "ehr", label: "Free 120 EHR chart tabs", hint: "H&P / Vitals / Labs tabs (Free 120 style items)" },
  { id: "arrow", label: "Arrow physiology tables", hint: "↑ / ↓ / ↔ rows" },
  { id: "experimental", label: "Experimental bench stems", hint: "Knockouts, infusions, cell culture" },
];

interface SlotStatus {
  plan: BlueprintPlan;
  state: "queued" | "writing" | "done" | "error";
  error?: string;
  questionId?: string;
  repaired?: boolean;
}

function dataUrlToPart(dataUrl: string): ImagePart {
  const m = dataUrl.match(/^data:(image\/[a-z+]+);base64,(.*)$/);
  return { mimeType: m?.[1] ?? "image/png", base64: m?.[2] ?? "" };
}

function blendLabel(v: number) {
  if (v <= 10) return "100% Free 120 concise";
  if (v >= 90) return "100% UWorld 3rd-order";
  if (v >= 40 && v <= 60) return "Balanced hybrid";
  return v < 50 ? `${100 - v}% Free 120 / ${v}% UWorld` : `${v}% UWorld / ${100 - v}% Free 120`;
}
function granLabel(v: number) {
  if (v <= 10) return "Big mechanisms";
  if (v >= 90) return "Heavy niche FA traps";
  if (v >= 40 && v <= 60) return "Balanced";
  return `${100 - v}% big / ${v}% niche`;
}

export default function CreatePage() {
  const router = useRouter();
  const ai = useAiSettings();
  const [tab, setTab] = useState<Tab>("text");
  const [text, setText] = useState("");
  const [pdfPick, setPdfPick] = useState<PdfPick>({ docId: null, pages: [], vision: false });
  const [images, setImages] = useState<PastedImage[]>([]);

  const [extracting, setExtracting] = useState<{ done: number; total: number } | null>(null);
  const [extractErrors, setExtractErrors] = useState<string[]>([]);
  const [facts, setFacts] = useState<ExtractedFact[]>([]);
  const [sourceTitle, setSourceTitle] = useState("");
  const [sourceId, setSourceId] = useState<string | null>(null);

  const [settings, setSettings] = useState<BlockSettings>({
    count: 10,
    uworldPercent: 50,
    nichePercent: 50,
    formats: ["vignette", "ehr", "arrow"],
    mode: "tutor",
    llmReview: true,
  });
  const [blockTitle, setBlockTitle] = useState("");
  const [phase, setPhase] = useState<"idle" | "blueprint" | "writing" | "done">("idle");
  const [genError, setGenError] = useState<string | null>(null);
  const [slots, setSlots] = useState<SlotStatus[]>([]);
  const blockRef = useRef<Block | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Hand-off from the PDF library ("Use these pages") or the Stats page ("Drill weak topics").
  useEffect(() => {
    const sel = takeSelection();
    if (sel) {
      setTab("pdf");
      setPdfPick({ docId: sel.docId, pages: sel.pages, vision: false });
    }
    const params = new URLSearchParams(window.location.search);
    if (params.get("weak") === "1") {
      void (async () => {
        const [sessions, qs] = await Promise.all([getAll("sessions"), getAll("questions")]);
        const map = new Map(qs.map((q) => [q.id, q]));
        const sum = summarize(buildAttempts(sessions, map), sessions);
        const byTitle = new Map(qs.map((q) => [q.sourceFact.title, q]));
        const weak: ExtractedFact[] = sum.weakestTopics.slice(0, 15).flatMap((t) => {
          const q = byTitle.get(t.key);
          return q
            ? [{ id: uid("fact"), kind: q.granularity, title: q.sourceFact.title, fact: q.sourceFact.fact, yieldTag: q.yieldTag, system: q.system, selected: true, starred: true }]
            : [];
        });
        if (weak.length) {
          setFacts(weak);
          setSourceTitle("Weak topics drill");
          setBlockTitle("Weak topics drill");
        }
      })();
    }
  }, []);

  const keyed = hasKey(ai);
  const selectedCount = facts.filter((f) => f.selected).length;
  const canExtract = keyed && !extracting && (text.trim().length > 40 || pdfPick.pages.length > 0 || images.length > 0);

  // ---------- Stage 1 ----------
  const extract = async () => {
    setExtractErrors([]);
    const jobs: { text: string; images: ImagePart[]; label: string }[] = [];
    let combinedText = text.trim();

    if (pdfPick.docId && pdfPick.pages.length) {
      const doc = await getPdfDoc(pdfPick.docId);
      if (doc) {
        const pageTexts = await getPageTexts(doc.id, pdfPick.pages);
        if (pdfPick.vision) {
          const pdf = await openPdf(doc.id, doc.blob);
          for (let i = 0; i < pdfPick.pages.length; i += VISION_PAGES_PER_CALL) {
            const group = pdfPick.pages.slice(i, i + VISION_PAGES_PER_CALL);
            const imgs = await Promise.all(group.map(async (p) => ({ mimeType: "image/png", base64: await renderPagePng(pdf, p) })));
            const t = pageTexts
              .filter((pt) => group.includes(pt.page))
              .map((pt) => `[PDF page ${pt.page}]\n${pt.text}`)
              .join("\n\n");
            jobs.push({ text: t, images: imgs, label: `PDF pages ${group.join(", ")}` });
          }
        } else {
          const t = pageTexts.map((pt) => `[PDF page ${pt.page}]\n${pt.text}`).join("\n\n");
          if (!t.replace(/\[PDF page \d+\]/g, "").trim()) {
            setExtractErrors(["The selected pages have no extractable text (scanned PDF?). Turn on Vision mode to read them as images."]);
            return;
          }
          combinedText = [combinedText, t].filter(Boolean).join("\n\n");
        }
        if (!sourceTitle) setSourceTitle(`${doc.name} p. ${pdfPick.pages[0]}${pdfPick.pages.length > 1 ? `–${pdfPick.pages[pdfPick.pages.length - 1]}` : ""}`);
      }
    }
    const chunks = chunkText(combinedText, extractionChunkSize());
    chunks.forEach((c, i) => jobs.push({ text: c, images: [], label: chunks.length > 1 ? `part ${i + 1} of ${chunks.length}` : "" }));
    for (let i = 0; i < images.length; i += 4) {
      jobs.push({ text: "", images: images.slice(i, i + 4).map((im) => dataUrlToPart(im.dataUrl)), label: `screenshots ${i + 1}–${Math.min(images.length, i + 4)}` });
    }
    if (!jobs.length) return;

    setExtracting({ done: 0, total: jobs.length });
    const errors: string[] = [];
    const results = await mapLimit(jobs, 3, async (job) => {
      try {
        return await runExtract({ text: job.text, images: job.images, chunkLabel: job.label || undefined });
      } catch (e) {
        errors.push(`${job.label || "Extraction"}: ${(e as Error).message}`);
        return null;
      } finally {
        setExtracting((p) => (p ? { ...p, done: p.done + 1 } : p));
      }
    });
    setExtracting(null);
    setExtractErrors(errors);
    const ok = results.filter((r): r is NonNullable<typeof r> => !!r);
    if (!ok.length) return;
    const merged = mergeFacts([facts.filter((f) => f.custom), ...ok.map((r) => r.facts)]);
    setFacts(merged);
    const title = sourceTitle || ok[0].sourceTitle;
    setSourceTitle(title);
    if (!blockTitle) setBlockTitle(title);
    const src: Source = { id: uid("src"), title, createdAt: Date.now(), text: combinedText.slice(0, 200_000), imageCount: images.length, facts: merged };
    await putOne("sources", src);
    setSourceId(src.id);
  };

  // ---------- Stages 2–4 ----------
  const writeSlot = async (s: SlotStatus, index: number, signal: AbortSignal) => {
    const fact = facts.find((f) => f.id === s.plan.factId);
    if (!fact) {
      setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, state: "error", error: "Fact no longer exists" } : x)));
      return;
    }
    setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, state: "writing", error: undefined } : x)));
    try {
      const r = await writeOne(s.plan, fact, settings.llmReview);
      if (signal.aborted) return;
      const block = blockRef.current!;
      const q: Question = { ...r.question, blockId: block.id };
      block.questionIds = [...block.questionIds, q.id];
      await saveBlockWithQuestions({ ...block }, [q]);
      setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, state: "done", questionId: q.id, repaired: r.repaired } : x)));
    } catch (e) {
      if (signal.aborted) return;
      setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, state: "error", error: (e as Error).message } : x)));
    }
  };

  const generate = async () => {
    setGenError(null);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setPhase("blueprint");
    try {
      const plans = await runBlueprintStage(facts.filter((f) => f.selected), settings);
      if (ctrl.signal.aborted) return;
      const block: Block = {
        id: uid("blk"),
        title: blockTitle.trim() || sourceTitle || "Untitled block",
        createdAt: Date.now(),
        questionIds: [],
        settings,
        sourceId: sourceId ?? undefined,
        kind: "generated",
      };
      blockRef.current = block;
      await saveBlockWithQuestions(block, []);
      const initial: SlotStatus[] = plans.map((plan) => ({ plan, state: "queued" }));
      setSlots(initial);
      setPhase("writing");
      await mapLimit(initial, 3, (s, i) => writeSlot(s, i, ctrl.signal));
      setPhase("done");
    } catch (e) {
      if (!ctrl.signal.aborted) setGenError((e as Error).message);
      setPhase(blockRef.current ? "done" : "idle");
    }
  };

  const retry = async (i: number) => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    await writeSlot(slots[i], i, ctrl.signal);
  };

  const start = async () => {
    const block = blockRef.current;
    if (!block) return;
    // Re-read questions so the saved block order matches slot order.
    const done = slots.filter((s) => s.questionId).map((s) => s.questionId!);
    const qs = await getQuestions(done);
    await saveBlockWithQuestions({ ...block, questionIds: qs.map((q) => q.id) }, []);
    router.push(`/exam?id=${block.id}`);
  };

  const doneCount = slots.filter((s) => s.state === "done").length;
  const failed = slots.filter((s) => s.state === "error").length;
  const busy = phase === "blueprint" || phase === "writing";

  const inputSummary = useMemo(() => {
    const parts: string[] = [];
    if (text.trim()) parts.push(`${text.trim().split(/\s+/).length.toLocaleString()} words of text`);
    if (pdfPick.pages.length) parts.push(`${pdfPick.pages.length} PDF page(s)${pdfPick.vision ? " (vision)" : ""}`);
    if (images.length) parts.push(`${images.length} screenshot(s)`);
    return parts.join(" · ");
  }, [text, pdfPick, images]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Create a block from First Aid</h1>
          <p className="mt-1 text-sm text-app-muted">1 · Add First Aid content → 2 · Extract testable facts → 3 · Configure → 4 · Generate</p>
        </div>
        {!keyed && (
          <button className={btn.primary} onClick={openSettings}>
            Add an API key to start
          </button>
        )}
      </div>

      {/* Step 1 */}
      <section className={`${card} p-5`}>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <h2 className="mr-3 text-base font-semibold">1 · First Aid content</h2>
          {(
            [
              ["text", "Paste text"],
              ["pdf", "PDF pages"],
              ["images", "Screenshots"],
            ] as [Tab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`rounded-full px-3 py-1 text-sm ${tab === id ? "bg-app-accent text-white" : "bg-app-bg text-app-muted hover:text-app-text"}`}
            >
              {label}
              {id === "pdf" && pdfPick.pages.length > 0 && ` (${pdfPick.pages.length})`}
              {id === "images" && images.length > 0 && ` (${images.length})`}
            </button>
          ))}
        </div>
        {tab === "text" && (
          <textarea
            className={`${input} min-h-56 font-mono text-[13px] leading-relaxed`}
            placeholder={"Paste First Aid sections, bullet lists or your weak-area notes…\n\ne.g. RENAL — Diuretics: site of action…"}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        )}
        {tab === "pdf" && <PdfRangePicker value={pdfPick} onChange={setPdfPick} />}
        {tab === "images" && <ImageDropzone images={images} onChange={setImages} active={tab === "images"} />}

        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-app-border pt-4">
          <button className={btn.primary} onClick={extract} disabled={!canExtract}>
            {extracting ? `Extracting… ${extracting.done}/${extracting.total}` : "Extract testable facts"}
          </button>
          <span className="text-sm text-app-muted">{inputSummary || "Add content from any tab — they are combined."}</span>
        </div>
        {extractErrors.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm text-app-bad">
            {extractErrors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        )}
      </section>

      {/* Step 2 */}
      {facts.length > 0 && (
        <section className={`${card} p-5`}>
          <div className="mb-4 flex flex-wrap items-baseline gap-3">
            <h2 className="text-base font-semibold">2 · Testable facts</h2>
            <span className="text-sm text-app-muted">
              Click a chip to include/exclude, ★ to force it into the block, ⓘ to edit. {selectedCount} selected.
            </span>
          </div>
          <FactSelector facts={facts} onChange={setFacts} />
        </section>
      )}

      {/* Step 3 */}
      {facts.length > 0 && (
        <section className={`${card} p-5`}>
          <h2 className="mb-4 text-base font-semibold">3 · Block configuration</h2>
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-5">
              <label className="block text-sm">
                <span className="mb-1 block font-medium">Block title</span>
                <input className={input} value={blockTitle} onChange={(e) => setBlockTitle(e.target.value)} placeholder={sourceTitle} />
              </label>
              <label className="block text-sm">
                <span className="mb-1 flex justify-between font-medium">
                  Questions <span className="text-app-muted">{settings.count}</span>
                </span>
                <input type="range" min={1} max={40} value={settings.count} onChange={(e) => setSettings({ ...settings, count: Number(e.target.value) })} className="w-full" />
              </label>
              <label className="block text-sm">
                <span className="mb-1 flex justify-between font-medium">
                  Style blend <span className="text-app-muted">{blendLabel(settings.uworldPercent)}</span>
                </span>
                <input type="range" min={0} max={100} step={10} value={settings.uworldPercent} onChange={(e) => setSettings({ ...settings, uworldPercent: Number(e.target.value) })} className="w-full" />
                <span className="flex justify-between text-xs text-app-muted">
                  <span>Free 120 concise</span>
                  <span>UWorld 3rd-order</span>
                </span>
              </label>
              <label className="block text-sm">
                <span className="mb-1 flex justify-between font-medium">
                  Fact granularity <span className="text-app-muted">{granLabel(settings.nichePercent)}</span>
                </span>
                <input type="range" min={0} max={100} step={10} value={settings.nichePercent} onChange={(e) => setSettings({ ...settings, nichePercent: Number(e.target.value) })} className="w-full" />
                <span className="flex justify-between text-xs text-app-muted">
                  <span>Big mechanisms</span>
                  <span>Heavy niche FA traps</span>
                </span>
              </label>
            </div>
            <div className="space-y-5">
              <fieldset className="text-sm">
                <legend className="mb-2 font-medium">Format mix</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {FORMAT_OPTIONS.map((f) => (
                    <label key={f.id} className="flex cursor-pointer items-start gap-2 rounded-lg border border-app-border p-2.5 hover:bg-app-bg">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={settings.formats.includes(f.id)}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            formats: e.target.checked ? [...settings.formats, f.id] : settings.formats.filter((x) => x !== f.id),
                          })
                        }
                      />
                      <span>
                        <span className="block font-medium">{f.label}</span>
                        <span className="text-xs text-app-muted">{f.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="text-sm">
                <legend className="mb-2 font-medium">Exam mode</legend>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ["tutor", "Tutor", "Explanation right after each answer"],
                      ["timed", "Timed exam", "90 s per item, explanations at the end"],
                    ] as const
                  ).map(([id, label, hint]) => (
                    <label key={id} className={`cursor-pointer rounded-lg border p-2.5 ${settings.mode === id ? "border-app-accent bg-app-accent-soft" : "border-app-border hover:bg-app-bg"}`}>
                      <input type="radio" name="mode" className="sr-only" checked={settings.mode === id} onChange={() => setSettings({ ...settings, mode: id })} />
                      <span className="block font-medium">{label}</span>
                      <span className="text-xs text-app-muted">{hint}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" checked={settings.llmReview} onChange={(e) => setSettings({ ...settings, llmReview: e.target.checked })} />
                <span>
                  <span className="font-medium">NBME critic review on every item</span>
                  <span className="block text-xs text-app-muted">
                    A second model pass checks medical accuracy and single-best-answer. Items that fail the automated checks are always repaired; this adds the review for all of them (≈2× tokens).
                  </span>
                </span>
              </label>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-app-border pt-4">
            <button className={btn.primary} onClick={generate} disabled={!keyed || busy || selectedCount === 0 || settings.formats.length === 0}>
              {phase === "blueprint" ? "Planning blueprint…" : phase === "writing" ? `Writing items… ${doneCount}/${slots.length}` : `Generate ${settings.count} questions`}
            </button>
            {busy && (
              <button
                className={btn.secondary}
                onClick={() => {
                  abortRef.current?.abort();
                  setPhase(blockRef.current ? "done" : "idle");
                }}
              >
                Stop
              </button>
            )}
            {genError && <span className="text-sm text-app-bad">{genError}</span>}
          </div>
        </section>
      )}

      {/* Step 4 */}
      {slots.length > 0 && (
        <section className={`${card} p-5`}>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h2 className="text-base font-semibold">4 · Generation</h2>
            <span className="text-sm text-app-muted">
              {doneCount} ready{failed ? ` · ${failed} failed` : ""} · Blueprint → Item writer → NBME critic → option sorter
            </span>
            <span className="ml-auto flex gap-2">
              {doneCount > 0 && (
                <button className={btn.primary} onClick={start} disabled={busy && doneCount < 1}>
                  {busy ? `Start with ${doneCount} ready` : `Start block (${doneCount})`}
                </button>
              )}
              {phase === "done" && (
                <Link href="/library" className={btn.secondary}>
                  Library
                </Link>
              )}
            </span>
          </div>
          <ol className="divide-y divide-app-border rounded-lg border border-app-border">
            {slots.map((s, i) => {
              const fact = facts.find((f) => f.id === s.plan.factId);
              return (
                <li key={i} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <span className="w-6 text-right tabular-nums text-app-muted">{i + 1}</span>
                  <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${s.plan.granularity === "niche_pearl" ? "bg-app-amber-soft text-app-amber" : "bg-app-accent-soft text-app-accent"}`}>
                    {s.plan.granularity === "niche_pearl" ? "Niche" : "Core"}
                  </span>
                  <span className="rounded bg-app-bg px-1.5 py-0.5 text-[11px] text-app-muted">
                    {s.plan.style === "uworld" ? "UWorld" : "Free 120"} · {s.plan.format}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{fact?.title ?? s.plan.testedConcept}</span>
                  {s.state === "queued" && <span className="text-app-muted">Queued</span>}
                  {s.state === "writing" && <span className="animate-pulse text-app-accent">Writing…</span>}
                  {s.state === "done" && <span className="text-app-good">✓ Ready{s.repaired ? " (critic-repaired)" : ""}</span>}
                  {s.state === "error" && (
                    <span className="flex items-center gap-2 text-app-bad">
                      <span className="max-w-md truncate" title={s.error}>
                        {s.error}
                      </span>
                      <button className={btn.ghost} onClick={() => retry(i)} disabled={busy}>
                        Retry
                      </button>
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
}
