"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { FactSelector } from "@/components/ingestion/FactSelector";
import { ImageDropzone, type PastedImage } from "@/components/ingestion/ImageDropzone";
import { SourceTray, combineSnippets, newSnippet, type SourceSnippet } from "@/components/ingestion/SourceTray";
import { PdfRangePicker, type PdfPick } from "@/components/ingestion/PdfRangePicker";
import { MediaPickerModal } from "@/components/media/MediaPickerModal";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { hasKey, useAiSettings } from "@/lib/ai/client";
import { blueprint as runBlueprintStage, extract as runExtract, extractionChunkSize, topicPlan, write as writeOne } from "@/lib/ai/service";
import { slotFact } from "@/lib/ai/schemas";
import { STEP2_DISCIPLINES, TASK_MIX_PRESETS, TASK_SHORT } from "@/lib/data/step2Blueprint";
import { useExam } from "@/lib/exam";
import type { ImagePart } from "@/lib/ai/providers";
import type { BlueprintPlan } from "@/lib/ai/schemas";
import { mergeFacts } from "@/lib/ai/schemas";
import { getAll, getQuestions, putOne, saveBlockWithQuestions } from "@/lib/db/qbankDb";
import { getMedia, listMedia, matchReservoirMedia } from "@/lib/media/reservoir";
import { getPageTexts, getPdfDoc, takeSelection } from "@/lib/pdf/pdfLibrary";
import { openPdf, renderPagePng } from "@/lib/pdf/pdfProcessor";
import { buildAttempts, summarize } from "@/lib/stats";
import {
  EXAM_LABELS,
  examOf,
  examOfKind,
  type Block,
  type BlockSettings,
  type Discipline,
  type Exam,
  type ExtractedFact,
  type ItemFormat,
  type MediaItem,
  type Question,
  type Source,
  type TaskMixPreset,
} from "@/lib/types";
import { chunkText, mapLimit } from "@/lib/util/async";
import { uid } from "@/lib/util/id";
import { enrichExtractedFacts, formatSourceRefLabel, type PdfEnrichContext } from "@/lib/util/sourceRef";

type Tab = "text" | "pdf" | "images" | "topic";
const VISION_PAGES_PER_CALL = 2;

const FORMAT_OPTIONS: Record<Exam, { id: ItemFormat; label: string; hint: string }[]> = {
  step1: [
    { id: "vignette", label: "Standard vignette", hint: "Classic NBME clinical stem" },
    { id: "ehr", label: "Free 120 EHR chart tabs", hint: "H&P / Vitals / Labs tabs (Free 120 style items)" },
    { id: "arrow", label: "Arrow physiology tables", hint: "↑ / ↓ / ↔ rows" },
    { id: "experimental", label: "Experimental bench stems", hint: "Knockouts, infusions, cell culture" },
  ],
  step2ck: [
    { id: "vignette", label: "Standard vignette", hint: "Lean CMS / shelf-style clinical stem" },
    { id: "ehr", label: "Multi-tab EHR chart", hint: "ED triage / vital-sign trend / labs & imaging / home meds" },
    { id: "abstract", label: "Drug ad / abstract sets", hint: "Split-screen stimulus + 2 linked biostats/EBM questions" },
  ],
};

const DEFAULT_FORMATS: Record<Exam, ItemFormat[]> = { step1: ["vignette", "ehr", "arrow"], step2ck: ["vignette", "ehr", "abstract"] };

interface SlotStatus {
  plan: BlueprintPlan;
  state: "queued" | "writing" | "done" | "error";
  error?: string;
  questionIds?: string[];
  repaired?: boolean;
}

function dataUrlToPart(dataUrl: string): ImagePart {
  const m = dataUrl.match(/^data:(image\/[a-z+]+);base64,(.*)$/);
  return { mimeType: m?.[1] ?? "image/png", base64: m?.[2] ?? "" };
}

function blendLabel(v: number, step2 = false) {
  if (step2) {
    if (v <= 10) return "100% NBME Free 120 / CMS";
    if (v >= 90) return "100% UWorld learning style";
  }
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
  const exam = useExam();
  const [tab, setTab] = useState<Tab>("text");
  const [snippets, setSnippets] = useState<SourceSnippet[]>(() => [newSnippet("step1")]);
  const text = useMemo(() => combineSnippets(snippets), [snippets]);
  const [topic, setTopic] = useState("");
  const [topicDiscipline, setTopicDiscipline] = useState<Discipline | "">("");
  const [pdfPick, setPdfPick] = useState<PdfPick>({ docId: null, pages: [], vision: false });
  const [images, setImages] = useState<PastedImage[]>([]);

  const [extracting, setExtracting] = useState<{ done: number; total: number } | null>(null);
  const [extractErrors, setExtractErrors] = useState<string[]>([]);
  const [facts, setFacts] = useState<ExtractedFact[]>([]);
  const [sourceTitle, setSourceTitle] = useState("");
  const [sourceId, setSourceId] = useState<string | null>(null);

  const [reservoirPool, setReservoirPool] = useState<MediaItem[]>([]);
  const [pinnedMedia, setPinnedMedia] = useState<MediaItem[]>([]);
  const [mediaModalOpen, setMediaModalOpen] = useState(false);

  const [settings, setSettings] = useState<BlockSettings>({
    count: 10,
    uworldPercent: 50,
    nichePercent: 50,
    formats: DEFAULT_FORMATS.step1,
    mode: "tutor",
    llmReview: true,
    exam: "step1",
    step2: { taskMix: "official", discipline: "all", injectEthicsQI: true },
    useReservoirImages: true,
    generateGraphs: true,
  });

  // Switching exam swaps the extraction schema, categories and formats.
  useEffect(() => {
    setSettings((s) => (s.exam === exam ? s : { ...s, exam, formats: DEFAULT_FORMATS[exam] }));
    setFacts((fs) => fs.filter((f) => examOfKind(f.kind) === exam));
    setSnippets((sn) => sn.map((x) => (x.text.trim() ? x : { ...x, kind: newSnippet(exam).kind })));
  }, [exam]);
  const [blockTitle, setBlockTitle] = useState("");
  const [phase, setPhase] = useState<"idle" | "blueprint" | "writing" | "done">("idle");
  const [genError, setGenError] = useState<string | null>(null);
  const [slots, setSlots] = useState<SlotStatus[]>([]);
  const blockRef = useRef<Block | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const extractAbortRef = useRef<AbortController | null>(null);
  const slotMediaRef = useRef<Map<number, MediaItem>>(new Map());

  // Hand-off from PDF library, Stats ("Drill weak topics"), or Media Reservoir ("Create Q").
  useEffect(() => {
    void listMedia().then(setReservoirPool).catch(() => setReservoirPool([]));
    const sel = takeSelection();
    if (sel) {
      setTab("pdf");
      setPdfPick({ docId: sel.docId, pages: sel.pages, vision: false });
    }
    const params = new URLSearchParams(window.location.search);
    const mediaId = params.get("media");
    if (mediaId) {
      void (async () => {
        const m = await getMedia(mediaId);
        if (!m) return;
        setPinnedMedia((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
        const fact: ExtractedFact = {
          id: uid("fact"),
          kind: exam === "step2ck" ? "mimic" : "big_concept",
          title: m.title.slice(0, 120),
          fact: [m.description || m.title, m.tags.length ? `Keywords: ${m.tags.join(", ")}` : ""].filter(Boolean).join(". "),
          yieldTag: "Pathophys",
          system: m.system,
          selected: true,
          starred: true,
          custom: true,
          sourceLabel: "Media Reservoir",
          ...(m.pdfDocId || m.sourceRef || m.description
            ? {
                sourceRef: {
                  ...(m.pdfDocId ? { docId: m.pdfDocId, docName: m.pdfDocName, pdfPage: m.pdfPage, printedPage: m.pdfPrintedPage } : {}),
                  ...(m.sourceRef ? { label: m.sourceRef } : {}),
                  ...(m.description ? { excerpt: m.description } : {}),
                },
              }
            : {}),
        };
        setFacts((prev) => (prev.length ? prev : [fact]));
        setSourceTitle((t) => t || m.title);
        setBlockTitle((t) => t || m.title);
      })();
    }
    if (params.get("weak") === "1") {
      void (async () => {
        const [sessions, all] = await Promise.all([getAll("sessions"), getAll("questions")]);
        const want = (params.get("exam") as Exam | null) ?? null;
        const qs = want ? all.filter((q) => examOf(q) === want) : all;
        const map = new Map(qs.map((q) => [q.id, q]));
        const sum = summarize(buildAttempts(sessions, map), sessions);
        const byTitle = new Map(qs.map((q) => [q.sourceFact.title, q]));
        const weak: ExtractedFact[] = sum.weakestTopics.slice(0, 15).flatMap((t) => {
          const q = byTitle.get(t.key);
          return q
            ? [
                {
                  id: uid("fact"),
                  kind: q.granularity,
                  title: q.sourceFact.title,
                  fact: q.sourceFact.fact,
                  yieldTag: q.yieldTag,
                  system: q.system,
                  selected: true,
                  starred: true,
                  ...(q.discipline ? { discipline: q.discipline } : {}),
                  ...(q.sourceFact.ref ? { sourceRef: q.sourceFact.ref } : {}),
                },
              ]
            : [];
        });
        if (weak.length) {
          setFacts(weak);
          setSourceTitle("Weak topics drill");
          setBlockTitle("Weak topics drill");
        }
      })();
    }
  }, [exam]);

  const keyed = hasKey(ai);
  const selectedCount = facts.filter((f) => f.selected).length;
  const canExtract = keyed && !extracting && (text.trim().length > 40 || pdfPick.pages.length > 0 || images.length > 0);
  const step2 = exam === "step2ck";
  // Step 2 CK can build a block purely from the blueprint (no notes): every slot is gap-filled.
  const canGenerate = keyed && settings.formats.length > 0 && (selectedCount > 0 || step2);

  // ---------- Topic / blueprint-only mode ----------
  const planTopic = async () => {
    if (!topic.trim()) return;
    extractAbortRef.current?.abort();
    const ctrl = new AbortController();
    extractAbortRef.current = ctrl;
    setExtractErrors([]);
    setExtracting({ done: 0, total: 1 });
    try {
      const r = await topicPlan(topic, exam, topicDiscipline || undefined, ctrl.signal);
      if (ctrl.signal.aborted) return;
      const merged = mergeFacts([facts, r.facts]);
      setFacts(merged);
      const title = sourceTitle || r.sourceTitle || topic.slice(0, 80);
      setSourceTitle(title);
      if (!blockTitle) setBlockTitle(title);
      if (step2 && topicDiscipline) setSettings((s) => ({ ...s, step2: { ...s.step2!, discipline: topicDiscipline } }));
    } catch (e) {
      if (!ctrl.signal.aborted && (e as Error).name !== "AbortError") {
        setExtractErrors([(e as Error).message]);
      }
    } finally {
      if (extractAbortRef.current === ctrl) extractAbortRef.current = null;
      setExtracting(null);
    }
  };

  // ---------- Stage 1 ----------
  const extract = async () => {
    extractAbortRef.current?.abort();
    const ctrl = new AbortController();
    extractAbortRef.current = ctrl;
    setExtractErrors([]);
    const nextSourceId = uid("src");
    const jobs: { text: string; images: ImagePart[]; label: string; pdfMeta?: PdfEnrichContext }[] = [];
    const pastedText = text.trim();
    let pdfText = "";
    const visionTexts: string[] = [];
    let pdfMetaForText: PdfEnrichContext | undefined;

    if (pdfPick.docId && pdfPick.pages.length) {
      const doc = await getPdfDoc(pdfPick.docId);
      if (doc) {
        const pageTexts = await getPageTexts(doc.id, pdfPick.pages);
        const pageTextMap = new Map(pageTexts.map((pt) => [pt.page, pt.text]));
        if (pdfPick.vision) {
          const pdf = await openPdf(doc.id, doc.blob);
          for (let i = 0; i < pdfPick.pages.length; i += VISION_PAGES_PER_CALL) {
            const group = pdfPick.pages.slice(i, i + VISION_PAGES_PER_CALL);
            const imgs = await Promise.all(group.map(async (p) => ({ mimeType: "image/png", base64: await renderPagePng(pdf, p) })));
            const t = pageTexts
              .filter((pt) => group.includes(pt.page))
              .map((pt) => `[PDF page ${pt.page}]\n${pt.text}`)
              .join("\n\n");
            if (t.replace(/\[PDF page \d+\]/g, "").trim()) visionTexts.push(t);
            jobs.push({
              text: t,
              images: imgs,
              label: `PDF pages ${group.join(", ")}`,
              pdfMeta: {
                docId: doc.id,
                docName: doc.name,
                pages: group,
                pageCount: doc.pageCount,
                pageOffset: doc.pageOffset ?? 0,
                pageTextMap,
              },
            });
          }
        } else {
          const t = pageTexts.map((pt) => `[PDF page ${pt.page}]\n${pt.text}`).join("\n\n");
          if (!t.replace(/\[PDF page \d+\]/g, "").trim()) {
            setExtractErrors(["The selected pages have no extractable text (scanned PDF?). Turn on Vision mode to read them as images."]);
            return;
          }
          pdfText = t;
          pdfMetaForText = {
            docId: doc.id,
            docName: doc.name,
            pages: pdfPick.pages,
            pageCount: doc.pageCount,
            pageOffset: doc.pageOffset ?? 0,
            pageTextMap,
          };
        }
        if (!sourceTitle) setSourceTitle(`${doc.name} p. ${pdfPick.pages[0]}${pdfPick.pages.length > 1 ? `–${pdfPick.pages[pdfPick.pages.length - 1]}` : ""}`);
      }
    }
    const pastedChunks = chunkText(pastedText, extractionChunkSize());
    pastedChunks.forEach((c, i) =>
      jobs.push({
        text: c,
        images: [],
        label: pastedChunks.length > 1 ? `notes part ${i + 1} of ${pastedChunks.length}` : "pasted notes",
      }),
    );
    const pdfChunks = chunkText(pdfText, extractionChunkSize());
    pdfChunks.forEach((c, i) =>
      jobs.push({
        text: c,
        images: [],
        label: pdfChunks.length > 1 ? `PDF part ${i + 1} of ${pdfChunks.length}` : "PDF pages",
        ...(pdfMetaForText ? { pdfMeta: pdfMetaForText } : {}),
      }),
    );
    for (let i = 0; i < images.length; i += 2) {
      jobs.push({ text: "", images: images.slice(i, i + 2).map((im) => dataUrlToPart(im.dataUrl)), label: `screenshots ${i + 1}–${Math.min(images.length, i + 2)}` });
    }
    if (!jobs.length) return;

    const savedSourceText = [pastedText, pdfText, ...visionTexts].filter(Boolean).join("\n\n");
    const firstSnippetLabel = snippets.find((x) => x.text.trim())?.label?.trim();
    setExtracting({ done: 0, total: jobs.length });
    const errors: string[] = [];
    const results = await mapLimit(jobs, 2, async (job) => {
      if (ctrl.signal.aborted) return null;
      try {
        const res = await runExtract({ text: job.text, images: job.images, chunkLabel: job.label || undefined }, exam, ctrl.signal);
        const fallbackLabel = sourceTitle || firstSnippetLabel || res.sourceTitle || job.label || "Imported material";
        return {
          ...res,
          facts: enrichExtractedFacts(res.facts, {
            pdf: job.pdfMeta,
            sourceId: savedSourceText ? nextSourceId : undefined,
            label: job.pdfMeta ? formatSourceRefLabel({ docId: job.pdfMeta.docId, docName: job.pdfMeta.docName, pdfPage: job.pdfMeta.pages[0] }) : fallbackLabel,
            rawText: job.text || undefined,
          }),
        };
      } catch (e) {
        if (!ctrl.signal.aborted && (e as Error).name !== "AbortError") {
          errors.push(`${job.label || "Extraction"}: ${(e as Error).message}`);
        }
        return null;
      } finally {
        setExtracting((p) => (p ? { ...p, done: p.done + 1 } : p));
      }
    });
    if (extractAbortRef.current === ctrl) extractAbortRef.current = null;
    setExtracting(null);
    setExtractErrors(errors);
    if (ctrl.signal.aborted) return;
    const ok = results.filter((r): r is NonNullable<typeof r> => !!r);
    if (!ok.length) return;
    const merged = mergeFacts([facts.filter((f) => f.custom || f.sourceLabel === "Topic mode"), ...ok.map((r) => r.facts)]);
    setFacts(merged);
    const title = sourceTitle || ok[0].sourceTitle;
    setSourceTitle(title);
    if (!blockTitle) setBlockTitle(title);
    const src: Source = { id: nextSourceId, title, createdAt: Date.now(), text: savedSourceText.slice(0, 200_000), imageCount: images.length, facts: merged };
    await putOne("sources", src);
    setSourceId(src.id);
  };

  // ---------- Stages 2–4 ----------
  const writeSlot = async (s: SlotStatus, index: number, signal: AbortSignal) => {
    const fact = slotFact(s.plan, facts);
    if (!fact) {
      setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, state: "error", error: "Fact no longer exists" } : x)));
      return;
    }
    setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, state: "writing", error: undefined } : x)));
    try {
      const attachedMedia = slotMediaRef.current.get(index);
      const r = await writeOne(s.plan, fact, settings.llmReview, {
        attachedMedia,
        allowGraphs: settings.generateGraphs !== false,
        signal,
      });
      if (signal.aborted) return;
      const block = blockRef.current!;
      const qs: Question[] = r.questions.map((x) => ({ ...x, blockId: block.id }));
      block.questionIds = [...block.questionIds, ...qs.map((q) => q.id)];
      await saveBlockWithQuestions({ ...block }, qs);
      setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, state: "done", questionIds: qs.map((q) => q.id), repaired: r.repaired } : x)));
    } catch (e) {
      if (signal.aborted || (e as Error).name === "AbortError") return;
      setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, state: "error", error: (e as Error).message } : x)));
    }
  };

  const generate = async () => {
    setGenError(null);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setPhase("blueprint");
    try {
      const plans = await runBlueprintStage(facts.filter((f) => f.selected), { ...settings, exam }, ctrl.signal);
      if (ctrl.signal.aborted) return;

      // Pair pinned and matched Reservoir images across slots (zero API tokens).
      const mediaMap = new Map<number, MediaItem>();
      const usedMedia = new Set<string>();
      pinnedMedia.forEach((m, idx) => {
        if (idx < plans.length) {
          mediaMap.set(idx, m);
          usedMedia.add(m.id);
        }
      });
      if (settings.useReservoirImages !== false && reservoirPool.length > 0) {
        plans.forEach((p, idx) => {
          if (mediaMap.has(idx)) return;
          const fact = slotFact(p, facts);
          const match = matchReservoirMedia(
            {
              title: fact?.title ?? "",
              fact: fact?.fact ?? "",
              hiddenDiagnosis: p.hiddenDiagnosis,
              testedConcept: p.testedConcept,
              system: fact?.system,
            },
            reservoirPool,
            usedMedia,
          );
          if (match) {
            mediaMap.set(idx, match);
            usedMedia.add(match.id);
          }
        });
      }
      slotMediaRef.current = mediaMap;

      const block: Block = {
        id: uid("blk"),
        title: blockTitle.trim() || sourceTitle || "Untitled block",
        createdAt: Date.now(),
        questionIds: [],
        settings: { ...settings, exam },
        sourceId: sourceId ?? undefined,
        kind: "generated",
        exam,
      };
      blockRef.current = block;
      await saveBlockWithQuestions(block, []);
      const initial: SlotStatus[] = plans.map((plan) => ({ plan, state: "queued" }));
      setSlots(initial);
      setPhase("writing");
      await mapLimit(initial, 2, (s, i) => writeSlot(s, i, ctrl.signal));
      setPhase("done");
    } catch (e) {
      if (!ctrl.signal.aborted && (e as Error).name !== "AbortError") setGenError((e as Error).message);
      setPhase(blockRef.current ? "done" : "idle");
    }
  };

  const retry = async (i: number) => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    await writeSlot(slots[i], i, ctrl.signal);
  };

  const retryFailed = async () => {
    const failedIdx = slots.map((s, i) => (s.state === "error" ? i : -1)).filter((i) => i >= 0);
    if (!failedIdx.length) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setPhase("writing");
    await mapLimit(failedIdx, 2, (idx) => writeSlot(slots[idx], idx, ctrl.signal));
    setPhase("done");
  };

  const start = async () => {
    const block = blockRef.current;
    if (!block) return;
    // Re-read questions so the saved block order matches slot order.
    const done = slots.flatMap((s) => s.questionIds ?? []);
    const qs = await getQuestions(done);
    await saveBlockWithQuestions({ ...block, questionIds: qs.map((q) => q.id) }, []);
    router.push(`/exam/?id=${block.id}`);
  };

  const doneCount = slots.reduce((n, s) => n + (s.questionIds?.length ?? 0), 0);
  const failed = slots.filter((s) => s.state === "error").length;
  const busy = phase === "blueprint" || phase === "writing";

  const inputSummary = useMemo(() => {
    const parts: string[] = [];
    const filled = snippets.filter((x) => x.text.trim()).length;
    if (text.trim()) parts.push(`${filled > 1 ? `${filled} sources · ` : ""}${text.trim().split(/\s+/).length.toLocaleString()} words of text`);
    if (pdfPick.pages.length) parts.push(`${pdfPick.pages.length} PDF page(s)${pdfPick.vision ? " (vision)" : ""}`);
    if (images.length) parts.push(`${images.length} screenshot(s)`);
    return parts.join(" · ");
  }, [text, snippets, pdfPick, images]);

  const extractDisabledHint = !keyed
    ? "Add an API key first to extract facts."
    : !canExtract && !extracting
      ? "Paste ≥ 40 characters of notes, pick PDF pages, or drop screenshots to enable extraction."
      : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Create a {EXAM_LABELS[exam]} block</h1>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            {[
              { label: "1 · Sources", done: facts.length > 0 },
              { label: step2 ? "2 · Decision points" : "2 · Facts", done: facts.length > 0 && selectedCount > 0 },
              { label: "3 · Visuals & Config", done: slots.length > 0 },
              { label: "4 · Generate", done: phase === "done" },
            ].map((st, idx) => (
              <span
                key={st.label}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium ${
                  st.done ? "bg-app-good-soft text-app-good" : "bg-app-surface text-app-muted border border-app-border"
                }`}
              >
                {idx > 0 && <span className="sr-only">→</span>}
                {st.label}
              </span>
            ))}
          </div>
        </div>
        {!keyed && (
          <button type="button" className={btn.primary} onClick={openSettings}>
            Add an API key to start
          </button>
        )}
      </div>

      {/* Step 1 */}
      <section className={`${card} p-5`}>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <h2 className="mr-3 text-base font-semibold">1 · {step2 ? "Sources" : "First Aid content"}</h2>
          {(
            [
              ["text", step2 ? "Paste notes" : "Paste text"],
              ["pdf", "PDF pages"],
              ["images", step2 ? "Screenshots / flowcharts" : "Screenshots"],
              ["topic", step2 ? "Topic / blueprint only" : "Topic only"],
            ] as [Tab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-full px-3 py-1 text-sm font-medium transition ${tab === id ? "bg-app-accent text-white" : "bg-app-bg text-app-muted hover:text-app-text"}`}
            >
              {label}
              {id === "pdf" && pdfPick.pages.length > 0 && ` (${pdfPick.pages.length})`}
              {id === "images" && images.length > 0 && ` (${images.length})`}
            </button>
          ))}
        </div>
        {tab === "text" && <SourceTray exam={exam} snippets={snippets} onChange={setSnippets} />}
        {tab === "topic" && (
          <div className="space-y-3">
            <p className="text-sm text-app-muted">
              {step2
                ? "No notes handy? Name a topic or shelf area and the model drafts the decision points from current guidelines. Or skip this entirely: with no facts, Generate builds a pure blueprint block (gap-filled across the physician tasks) for the shelf you pick below."
                : "Name a topic and the model lists the First Aid facts to test from its own knowledge."}
            </p>
            <textarea
              className={`${input} min-h-24`}
              placeholder={step2 ? "e.g. OB/GYN shelf — third-trimester bleeding + prenatal screening" : "e.g. Lysosomal storage diseases"}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
            />
            <div className="flex flex-wrap items-center gap-2">
              {step2 && (
                <select className={`${inputBase} w-auto`} value={topicDiscipline} onChange={(e) => setTopicDiscipline(e.target.value as Discipline | "")} aria-label="Discipline">
                  <option value="">Any discipline</option>
                  {STEP2_DISCIPLINES.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label}
                    </option>
                  ))}
                </select>
              )}
              <button type="button" className={btn.primary} onClick={() => void planTopic()} disabled={!keyed || !topic.trim() || !!extracting}>
                {extracting ? "Planning…" : step2 ? "Draft decision points" : "Draft testable facts"}
              </button>
              {!keyed && <span className="text-xs text-app-amber">Add an API key in Settings to use Topic mode.</span>}
            </div>
          </div>
        )}
        {tab === "pdf" && <PdfRangePicker value={pdfPick} onChange={setPdfPick} />}
        {tab === "images" && <ImageDropzone images={images} onChange={setImages} active={tab === "images"} />}

        <div className={`mt-4 flex flex-wrap items-center gap-3 border-t border-app-border pt-4 ${tab === "topic" ? "hidden" : ""}`}>
          <button type="button" className={btn.primary} onClick={extract} disabled={!canExtract}>
            {extracting ? `Extracting… ${extracting.done}/${extracting.total}` : step2 ? "Extract decision points" : "Extract testable facts"}
          </button>
          {extracting && (
            <button
              type="button"
              className={btn.secondary}
              onClick={() => {
                extractAbortRef.current?.abort();
                setExtracting(null);
              }}
            >
              Stop
            </button>
          )}
          <span className="text-sm text-app-muted">{inputSummary || extractDisabledHint || "Add content from any tab — they are combined."}</span>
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
            <h2 className="text-base font-semibold">2 · {step2 ? "Decision points" : "Testable facts"}</h2>
            <span className="text-sm text-app-muted">
              Click a chip to include/exclude, ★ to force it into the block, ⓘ to edit. {selectedCount} selected.
            </span>
          </div>
          <FactSelector facts={facts} onChange={setFacts} exam={exam} />
        </section>
      )}

      {/* Step 3 */}
      {(facts.length > 0 || step2) && (
        <section className={`${card} p-5`}>
          <h2 className="mb-1 text-base font-semibold">3 · {step2 ? "Blueprint & block configuration" : "Block configuration"}</h2>
          {step2 && facts.length === 0 && (
            <p className="mb-4 text-sm text-app-muted">
              No notes yet — this block will be built purely from the Step 2 CK blueprint for the task mix and discipline you choose (great for shelf practice). Add notes or a topic above to anchor it.
            </p>
          )}
          {!(step2 && facts.length === 0) && <div className="mb-3" />}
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
                  Style blend <span className="text-app-muted">{blendLabel(settings.uworldPercent, step2)}</span>
                </span>
                <input type="range" min={0} max={100} step={10} value={settings.uworldPercent} onChange={(e) => setSettings({ ...settings, uworldPercent: Number(e.target.value) })} className="w-full" />
                <span className="flex justify-between text-xs text-app-muted">
                  <span>{step2 ? "NBME Free 120 / CMS exam sim" : "Free 120 concise"}</span>
                  <span>{step2 ? "UWorld learning style" : "UWorld 3rd-order"}</span>
                </span>
              </label>
              {step2 && (
                <>
                  <label className="block text-sm">
                    <span className="mb-1 block font-medium">Physician task mix</span>
                    <select
                      className={input}
                      value={settings.step2!.taskMix}
                      onChange={(e) => setSettings({ ...settings, step2: { ...settings.step2!, taskMix: e.target.value as TaskMixPreset } })}
                    >
                      {(Object.keys(TASK_MIX_PRESETS) as TaskMixPreset[]).map((k) => (
                        <option key={k} value={k}>
                          {TASK_MIX_PRESETS[k].label}
                        </option>
                      ))}
                    </select>
                    <span className="mt-1 block text-xs text-app-muted">{TASK_MIX_PRESETS[settings.step2!.taskMix].hint}</span>
                  </label>
                  <label className="block text-sm">
                    <span className="mb-1 block font-medium">Shelf discipline</span>
                    <select
                      className={input}
                      value={settings.step2!.discipline}
                      onChange={(e) => setSettings({ ...settings, step2: { ...settings.step2!, discipline: e.target.value as Discipline | "all" } })}
                    >
                      <option value="all">All — full Step 2 CK mixed mode</option>
                      {STEP2_DISCIPLINES.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label} shelf (CMS style) · {d.range[0]}–{d.range[1]}% of Step 2 CK
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={`flex items-start gap-2 text-sm ${settings.step2!.taskMix !== "official" ? "opacity-50" : ""}`}>
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      disabled={settings.step2!.taskMix !== "official"}
                      checked={settings.step2!.injectEthicsQI}
                      onChange={(e) => setSettings({ ...settings, step2: { ...settings.step2!, injectEthicsQI: e.target.checked } })}
                    />
                    <span>
                      <span className="font-medium">Auto-inject blueprint Ethics, Patient Safety/QI & screening (≈20%)</span>
                      <span className="block text-xs text-app-muted">Adds items your notes don&apos;t cover so the block matches real Step 2 CK proportions.</span>
                    </span>
                  </label>
                </>
              )}
              <label className={`block text-sm ${step2 ? "hidden" : ""}`}>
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
                  {FORMAT_OPTIONS[exam].map((f) => (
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

              <div className="space-y-2.5 rounded-xl border border-app-border bg-app-bg/60 p-3.5 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-app-text">Visuals &amp; Exhibits</span>
                  <Link href="/media/" prefetch={false} className="text-xs font-medium text-app-accent hover:underline">
                    Open Media &amp; Graphs →
                  </Link>
                </div>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={settings.useReservoirImages !== false}
                    onChange={(e) => setSettings({ ...settings, useReservoirImages: e.target.checked })}
                  />
                  <span>
                    <span className="font-medium">Match &amp; attach Reservoir images ({reservoirPool.length} saved)</span>
                    <span className="block text-xs text-app-muted">
                      Zero-API-cost local matching attaches matching microscopy, radiology, ECG, or First Aid crops from your Reservoir.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={settings.generateGraphs !== false}
                    onChange={(e) => setSettings({ ...settings, generateGraphs: e.target.checked })}
                  />
                  <span>
                    <span className="font-medium">Auto-generate medical graphs &amp; ECGs (API-cheap SVG)</span>
                    <span className="block text-xs text-app-muted">
                      Model emits a tiny ~100-token graph spec instead of raster images; rendered as crisp vector exhibits.
                    </span>
                  </span>
                </label>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button type="button" className={btn.secondary} onClick={() => setMediaModalOpen(true)}>
                    Pin Reservoir exhibits
                  </button>
                  {pinnedMedia.map((m) => (
                    <span
                      key={m.id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-app-border bg-app-surface px-2.5 py-1 text-xs"
                    >
                      <span className="max-w-[140px] truncate font-medium">{m.title}</span>
                      <button
                        type="button"
                        className="text-app-muted hover:text-app-bad"
                        aria-label={`Unpin ${m.title}`}
                        onClick={() => setPinnedMedia((prev) => prev.filter((x) => x.id !== m.id))}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-app-border pt-4">
            <button className={btn.primary} onClick={generate} disabled={!canGenerate || busy}>
              {phase === "blueprint" ? "Planning blueprint…" : phase === "writing" ? `Writing items… ${doneCount}/${settings.count}` : `Generate ${settings.count} questions`}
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
            <span className="ml-auto flex flex-wrap gap-2">
              {failed > 0 && !busy && (
                <button type="button" className={btn.secondary} onClick={() => void retryFailed()}>
                  Retry failed ({failed})
                </button>
              )}
              {doneCount > 0 && (
                <button className={btn.primary} onClick={start} disabled={busy && doneCount < 1}>
                  {busy ? `Start with ${doneCount} ready` : `Start block (${doneCount})`}
                </button>
              )}
              {phase === "done" && (
                <Link href="/library/" prefetch={false} className={btn.secondary}>
                  Library
                </Link>
              )}
            </span>
          </div>
          <ol className="divide-y divide-app-border rounded-lg border border-app-border">
            {slots.map((s, i) => {
              const fact = slotFact(s.plan, facts);
              return (
                <li key={i} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <span className="w-6 text-right tabular-nums text-app-muted">{i + 1}</span>
                  <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${s.plan.granularity === "niche_pearl" || s.plan.task === "ethics" || s.plan.task === "safety" ? "bg-app-amber-soft text-app-amber" : "bg-app-accent-soft text-app-accent"}`}>
                    {s.plan.task ? TASK_SHORT[s.plan.task] : s.plan.granularity === "niche_pearl" ? "Niche" : "Core"}
                  </span>
                  <span className="rounded bg-app-bg px-1.5 py-0.5 text-[11px] text-app-muted">
                    {s.plan.style === "uworld" ? "UWorld" : step2 ? "Free 120/CMS" : "Free 120"} · {s.plan.format === "abstract" ? "drug ad set (2 Qs)" : s.plan.format}
                    {s.plan.discipline ? ` · ${s.plan.discipline}` : ""}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{fact?.id.startsWith("gap_") ? s.plan.testedConcept || fact.title : fact?.title ?? s.plan.testedConcept}</span>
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

      <MediaPickerModal
        open={mediaModalOpen}
        onClose={() => setMediaModalOpen(false)}
        title="Pin exhibit from Reservoir, Online Search, or Graph Studio"
        onPick={(picked) => {
          const m = picked.mediaItem;
          if (!m) return;
          setPinnedMedia((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
          setReservoirPool((prev) => (prev.some((x) => x.id === m.id) ? prev : [m, ...prev]));
        }}
      />
    </div>
  );
}
