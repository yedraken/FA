"use client";

import {Suggestion} from "@/components/Plan";
import {economy} from "@/lib/ai/economy";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { assignDifficultyTiers, difficultyPlan, tiers, tierNames } from "@/lib/ai/difficulty";
import { IMAGE_PRESETS, applyImagePreset, detectImagePreset } from "@/lib/media/imagePresets";
import {depthMix} from "@/lib/readiness";
import { BigIdeasBrief,applyBigIdeasToFacts } from "@/components/ingestion/BigIdeasBrief";
import { FactSelector } from "@/components/ingestion/FactSelector";
import { ImageDropzone, type PastedImage } from "@/components/ingestion/ImageDropzone";
import { MultiPdfTopicGatherer } from "@/components/ingestion/MultiPdfTopicGatherer";
import { SourceTray, combineSnippets, newSnippet, type SourceSnippet } from "@/components/ingestion/SourceTray";
import { PdfRangePicker, type PdfPick } from "@/components/ingestion/PdfRangePicker";
import { MediaPickerModal } from "@/components/media/MediaPickerModal";
import { MsraCreateStudio } from "@/components/msra/MsraCreateStudio";
import { QuestionFigures } from "@/components/simulator/QuestionFigures";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { activeAiConfig, activeVision, hasKey, helperAiConfig, imageAiConfig, useAiSettings } from "@/lib/ai/client";
import { loadAntiRepetitionBlock } from "@/lib/ai/antiRepetition";
import { detachExplanationLog, enqueueExplanations, explanationQueueStats, explanationsDrained, EXPLANATION_READY_EVENT, setExplanationCap } from "@/lib/ai/explanationQueue";
import { writeCoreItem } from "@/lib/ai/pipeline";
import { ImportLogPanel } from "@/components/import/ImportLogPanel";
import { startImportLog, type RunLogger } from "@/lib/import/importLog";
import { directBlueprint, extract as runExtract, extractionChunkSize, topicPlan, write as writeOne } from "@/lib/ai/service";
import { slotFact } from "@/lib/ai/schemas";
import { STEP2_DISCIPLINES, TASK_MIX_PRESETS, TASK_SHORT } from "@/lib/data/step2Blueprint";
import { useExam } from "@/lib/exam";
import { addBusyObserver, aiParallelism, getParallelOverride, PROVIDERS, type ImagePart } from "@/lib/ai/providers";
import type { BlueprintPlan } from "@/lib/ai/schemas";
import { mergeFacts } from "@/lib/ai/schemas";
import { getAll, getQuestions, putOne, saveBlockWithQuestions, updateOne } from "@/lib/db/qbankDb";
import { findVerifiedOnlineImageForQuestion } from "@/lib/media/onlineSearch";
import { getBuiltInAtlasMedia, listAllMediaWithAtlas } from "@/lib/media/atlasDiagrams";
import { renderGraphSvg } from "@/lib/media/graphEngine";
import {BookPicker} from "@/components/media/BookPicker"
import {allowed,preferred} from "@/lib/media/clinicalImages"
import { getMedia, newMediaId, normalizeTags, rankReservoirMedia, saveMedia, triageImageForQuestion, defaultBlindedCaption } from "@/lib/media/reservoir";
import { svgToDataUrl } from "@/lib/media/svgPrimitives";

import { buildSourceTextFromHighlights, listHighlightsForDoc } from "@/lib/pdf/pdfHighlights";
import { getPageTexts, getPdfDoc, loadPageTexts, takeSelection, type MultiPdfSelectionItem } from "@/lib/pdf/pdfLibrary";
import { openPdf, renderPagePng } from "@/lib/pdf/pdfProcessor";
import { pageQualityOf } from "@/lib/pdf/pageQuality";
import { extractPdfWithXberg } from "@/lib/pdf/xbergClient";
import {loadStudy,planStudy} from "@/lib/planner";
import {
  CONCEPT_PROGRESSION_OPTIONS,
  EXAM_LABELS,
  examOf,
  examOfKind,
  type BigIdeasBriefData,
  type Block,
  type BlockSettings,
  type ConceptProgression,
  type Discipline,
  type Exam,
  type ExtractedFact,
  type ItemFormat,
  type MediaItem,
  type PdfHighlightColor,
  type Question,
  type QuestionImage,
  type Source,
  type TaskMixPreset,
} from "@/lib/types";
import {
  getCreateRuntime,
  getCreateState,
  resetCreateSession,
  updateCreateState,
  upsertBackgroundJob,
  useCreateSession,
  type CreateSlotStatus,
} from "@/lib/jobs/jobStore";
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
  msra_cps: [
    { id: "msra_sba", label: "MSRA SBA (5–8 options)", hint: "Single Best Answer, 25–75 words, UK FY2 / NICE / BNF" },
    { id: "msra_emq", label: "MSRA EMQ (7–10 options)", hint: "Extended Matching Question set (2–3 linked stems per theme)" },
  ],
};

const DEFAULT_FORMATS: Record<Exam, ItemFormat[]> = {
  step1: ["vignette", "ehr", "arrow"],
  step2ck: ["vignette", "ehr", "abstract"],
  msra_cps: ["msra_sba", "msra_emq"],
};

type SlotStatus = CreateSlotStatus;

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

/** The current generation run's log (module-level: generation keeps running if you leave the page). */
const genLogRef: { current: RunLogger | null } = { current: null };

export default function CreatePage() {
  const router = useRouter();
  const ai = useAiSettings();
  const exam = useExam();
  const cs = useCreateSession();
  const {
    tab,
    snippets,
    topic,
    topicDiscipline,
    pdfPick,
    images,
    extracting,
    extractErrors,
    facts,
    sourceTitle,
    sourceId,
    pinnedMedia,
    settings,
    blockTitle,
    phase,
    genError,
    genStatus,
    genLog,
    genStartedAt,
    bpProgress,
    slots,
    generatedMap,
    openSlots: openSlotsArr,
    revealGenAnswers,
  } = cs;

  const text = useMemo(() => combineSnippets(snippets), [snippets]);
  const openSlots = useMemo(() => new Set(openSlotsArr), [openSlotsArr]);
  const [reservoirPool, setReservoirPool] = useState<MediaItem[]>([]);
  const [mediaModalOpen, setMediaModalOpen] = useState(false);
  const [pdfMode, setPdfMode] = useState<"multi" | "single">("multi");
  const [multiPdfSelection, setMultiPdfSelection] = useState<MultiPdfSelectionItem[]>([]);
  const [autoVisionTables, setAutoVisionTables] = useState(true);
  const [pdfTopicQuery, setPdfTopicQuery] = useState("");
  const [pdfSearchMsg, setPdfSearchMsg] = useState<string | null>(null);
  const [searchingPdf, setSearchingPdf] = useState(false);
  const [genElapsedSec, setGenElapsedSec] = useState(() =>
    genStartedAt && (phase === "blueprint" || phase === "writing") ? Math.max(0, Math.floor((Date.now() - genStartedAt) / 1000)) : 0,
  );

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

  // Persistent session setters (survive tab switches and route unmounts)
  const setTab = (v: Tab) => updateCreateState({ tab: v });
  const setSnippets = (v: SourceSnippet[] | ((p: SourceSnippet[]) => SourceSnippet[])) =>
    updateCreateState((p) => ({ ...p, snippets: typeof v === "function" ? v(p.snippets) : v }));
  const setTopic = (v: string) => updateCreateState({ topic: v });
  const setTopicDiscipline = (v: Discipline | "") => updateCreateState({ topicDiscipline: v });
  const setPdfPick = (v: PdfPick) => updateCreateState({ pdfPick: v });
  const setImages = (v: PastedImage[]) => updateCreateState({ images: v });
  const setExtracting = (v: { done: number; total: number } | null | ((p: { done: number; total: number } | null) => { done: number; total: number } | null)) =>
    updateCreateState((p) => ({ ...p, extracting: typeof v === "function" ? v(p.extracting) : v }));
  const setExtractErrors = (v: string[]) => updateCreateState({ extractErrors: v });
  const setFacts = (v: ExtractedFact[] | ((p: ExtractedFact[]) => ExtractedFact[])) =>
    updateCreateState((p) => ({ ...p, facts: typeof v === "function" ? v(p.facts) : v }));
  const setSourceTitle = (v: string | ((p: string) => string)) =>
    updateCreateState((p) => ({ ...p, sourceTitle: typeof v === "function" ? v(p.sourceTitle) : v }));
  const setSourceId = (v: string | null) => updateCreateState({ sourceId: v });
  const setPinnedMedia = (v: MediaItem[] | ((p: MediaItem[]) => MediaItem[])) =>
    updateCreateState((p) => ({ ...p, pinnedMedia: typeof v === "function" ? v(p.pinnedMedia) : v }));
  const setSettings = (v: BlockSettings | ((p: BlockSettings) => BlockSettings)) =>
    updateCreateState((p) => ({ ...p, settings: typeof v === "function" ? v(p.settings) : v }));
  const setBlockTitle = (v: string | ((p: string) => string)) =>
    updateCreateState((p) => ({ ...p, blockTitle: typeof v === "function" ? v(p.blockTitle) : v }));
  const setPhase = (v: "idle" | "blueprint" | "writing" | "done") => updateCreateState({ phase: v });
  const setGenError = (v: string | null) => updateCreateState({ genError: v });
  const setGenStatus = (v: string) => updateCreateState({ genStatus: v });
  const setGenLog = (v: { t: string; msg: string }[] | ((p: { t: string; msg: string }[]) => { t: string; msg: string }[])) =>
    updateCreateState((p) => ({ ...p, genLog: typeof v === "function" ? v(p.genLog) : v }));
  const setGenStartedAt = (v: number | null) => updateCreateState({ genStartedAt: v });
  const setBpProgress = (v: { done: number; total: number } | null) => updateCreateState({ bpProgress: v });
  const setSlots = (v: SlotStatus[] | ((p: SlotStatus[]) => SlotStatus[])) =>
    updateCreateState((p) => ({ ...p, slots: typeof v === "function" ? v(p.slots) : v }));
  const setGeneratedMap = (v: Record<string, Question> | ((p: Record<string, Question>) => Record<string, Question>)) =>
    updateCreateState((p) => ({ ...p, generatedMap: typeof v === "function" ? v(p.generatedMap) : v }));
  const setOpenSlots = (v: Set<number> | ((p: Set<number>) => Set<number>)) =>
    updateCreateState((p) => {
      const next = typeof v === "function" ? v(new Set(p.openSlots)) : v;
      return { ...p, openSlots: [...next] };
    });
  const setRevealGenAnswers = (v: boolean) => updateCreateState({ revealGenAnswers: v });

  // Switching exam swaps the extraction schema, categories and formats.
  useEffect(() => {
    const cur = getCreateState();
    if (cur.phase === "blueprint" || cur.phase === "writing" || cur.extracting) return;
    if (cur.settings.exam !== exam) {
      setSettings((s) => (s.exam === exam ? s : { ...s, exam, formats: DEFAULT_FORMATS[exam] }));
      setFacts((fs) => fs.filter((f) => examOfKind(f.kind) === exam));
      setSnippets((sn) => sn.map((x) => (x.text.trim() ? x : { ...x, kind: newSnippet(exam).kind })));
    }
  }, [exam]);

  // Hand-off from PDF library, Stats ("Drill weak topics"), or Media Reservoir ("Create Q").
  useEffect(() => {
    void listAllMediaWithAtlas(true).then(setReservoirPool).catch(() => setReservoirPool([]));
    const sel = takeSelection();
    if (sel) {
      setTab("pdf");
      setPdfPick({ docId: sel.docId, pages: sel.pages, vision: true });
    }
    const params = new URLSearchParams(window.location.search);
    const reqTab = params.get("tab");
    if (reqTab === "pdf" || reqTab === "text" || reqTab === "images" || reqTab === "topic") {
      setTab(reqTab);
    }
    if (params.get("uworld") === "1") {
      setSettings((s) => ({ ...s, uworldPercent: 100 }));
    }
    const reqTopic = params.get("topic")?.trim();
    if (reqTopic) {
      setPdfTopicQuery(reqTopic);
      setTopic(reqTopic);
      setBlockTitle((t) => t || `${reqTopic} — UWorld drill`);
    }
    const mediaId = params.get("media");
    if (mediaId) {
      void (async () => {
        const m = (await getMedia(mediaId)) ?? getBuiltInAtlasMedia(mediaId);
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
    const highlightsDocId = params.get("highlights");
    if (highlightsDocId) {
      const hlColor = (params.get("hlColor") as PdfHighlightColor | null) ?? "all";
      void (async () => {
        const pdfDoc = await getPdfDoc(highlightsDocId);
        const hls = await listHighlightsForDoc(
          pdfDoc
            ? { id: pdfDoc.id, name: pdfDoc.name, fingerprint: pdfDoc.fingerprint }
            : { id: highlightsDocId, name: "" },
        );
        const filtered = hlColor !== "all" ? hls.filter((h) => h.color === hlColor) : hls;
        if (!filtered.length) return;
        const docName = pdfDoc?.name || filtered[0].docName || "PDF";
        const formatted = buildSourceTextFromHighlights(docName, filtered, hlColor);
        const label = `${docName.replace(/\.pdf$/i, "")} — Highlights (${filtered.length})`;
        setTab("text");
        setSnippets([{ ...newSnippet(exam), label, text: formatted }]);
        setSourceTitle(label);
        setBlockTitle(label);
      })();
    }
    if (params.get("weak") === "1") {
      void (async () => {
        const plan=planStudy(await loadStudy(),exam);
        const weak: ExtractedFact[] = plan.rows.filter(t=>t.failed.length||t.fading||t.cases.some(e=>e.evaluation!.score<65)).slice(0,15).flatMap((t)=>{
          const q=t.failed.at(-1)?.q??t.qs[0]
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

  const [lesson,setLesson]=useState<{scope:string;data:BigIdeasBriefData|null}|null>(null)
  const [reviewFirst,setReviewFirst]=useState(false)
  const scope=useMemo(()=>JSON.stringify([exam,sourceId,facts.filter(f=>f.selected).map(f=>[f.id,f.title,f.fact,f.kind,f.sourceRef])]),[exam,sourceId,facts])
  const bigIdeasBrief=lesson?.scope===scope?lesson.data:null
  const plannedFacts=useMemo(()=>bigIdeasBrief?applyBigIdeasToFacts(facts,bigIdeasBrief):facts,[facts,bigIdeasBrief])
  const difficulty = difficultyPlan(settings.count, settings);
  const mix=depthMix(plannedFacts,settings)
  const broaderMix=useMemo(()=>{
    if(exam!=="step1" || !mix.repeats || !mix.core || !mix.niche || settings.progression==="foundations_only")return null
    return Array.from({length:21},(_,i)=>i*5).filter(n=>settings.progression!=="niche_drill"||n>=75)
      .map(n=>({n,...depthMix(plannedFacts,{...settings,nichePercent:n})})).filter(m=>m.repeats<mix.repeats)
      .sort((a,b)=>a.repeats-b.repeats||Math.abs(a.n-settings.nichePercent)-Math.abs(b.n-settings.nichePercent))[0]
  },[exam,settings,plannedFacts])
  const missingCore=exam==="step1" && settings.progression==="foundations_only" && !mix.core


  const keyed = hasKey(ai);
  const selectedCount = facts.filter((f) => f.selected).length;
  const multiPdfPageCount = multiPdfSelection.reduce((sum, s) => sum + s.pages.length, 0);
  const canExtract = keyed && !extracting && (text.trim().length > 40 || pdfPick.pages.length > 0 || multiPdfPageCount > 0 || images.length > 0);
  const step2 = exam === "step2ck";
  // Step 2 CK can build a block purely from the blueprint (no notes): every slot is gap-filled.
  const canGenerate = !missingCore && keyed && settings.formats.length > 0 && (selectedCount > 0 || step2);

  // ---------- Topic / blueprint-only mode ----------
  const planTopic = async () => {
    if (!topic.trim()) return;
    const rt = getCreateRuntime();
    rt.extractAbortCtrl?.abort();
    const ctrl = new AbortController();
    rt.extractAbortCtrl = ctrl;
    setExtractErrors([]);
    setExtracting({ done: 0, total: 1 });
    upsertBackgroundJob({
      id: "create",
      kind: "create",
      title: "Drafting testable facts",
      detail: topic.slice(0, 48),
      status: "running",
      href: "/create/",
    });
    try {
      const r = await topicPlan(topic, exam, topicDiscipline || undefined, ctrl.signal);
      if (ctrl.signal.aborted) return;
      const merged = mergeFacts([getCreateState().facts, r.facts]);
      setFacts(merged);
      const title = getCreateState().sourceTitle || r.sourceTitle || topic.slice(0, 80);
      setSourceTitle(title);
      if (!getCreateState().blockTitle) setBlockTitle(title);
      if (step2 && topicDiscipline) setSettings((s) => ({ ...s, step2: { ...s.step2!, discipline: topicDiscipline } }));
      upsertBackgroundJob({
        id: "create",
        kind: "create",
        title: "Facts ready",
        detail: `${merged.length} testable fact(s) drafted`,
        status: "done",
        href: "/create/",
      });
    } catch (e) {
      if (!ctrl.signal.aborted && (e as Error).name !== "AbortError") {
        setExtractErrors([(e as Error).message]);
        upsertBackgroundJob({ id: "create", kind: "create", title: "Extraction failed", detail: (e as Error).message, status: "error", href: "/create/" });
      }
    } finally {
      if (rt.extractAbortCtrl === ctrl) rt.extractAbortCtrl = null;
      setExtracting(null);
    }
  };

  // ---------- Stage 1 ----------
  const extract = async () => {
    const rt = getCreateRuntime();
    rt.extractAbortCtrl?.abort();
    const ctrl = new AbortController();
    rt.extractAbortCtrl = ctrl;
    setExtractErrors([]);
    const nextSourceId = uid("src");
    const jobs: { text: string; images: ImagePart[]; label: string; pdfMeta?: PdfEnrichContext }[] = [];
    const pastedText = text.trim();
    let pdfText = "";
    const visionTexts: string[] = [];
    let pdfMetaForText: PdfEnrichContext | undefined;
    const pdfNotes: string[] = [];

    // Multi-PDF topic synthesis: combine selected pages across multiple indexed PDFs
    if (pdfMode === "multi" && multiPdfSelection.length > 0) {
      const providerSupportsVision = activeVision();
      const multiTextParts: string[] = [];
      for (const item of multiPdfSelection) {
        if (!item.pages.length) continue;
        const doc = await getPdfDoc(item.docId);
        if (!doc) continue;
        const pageTexts = await getPageTexts(doc.id, item.pages);
        const pageTextMap = new Map(pageTexts.map((pt) => [pt.page, pt.text]));
        const shortName = doc.name.replace(/\.pdf$/i, "");
        const visionPages =
          autoVisionTables && providerSupportsVision
            ? item.pages.filter((p) => {
                const rec = pageTexts.find((pt) => pt.page === p);
                return !rec || (rec.textSource !== "ai" && rec.textSource !== "user" && pageQualityOf(rec).quality !== "good");
              })
            : [];
        const textPages = item.pages.filter((p) => !visionPages.includes(p));
        pdfNotes.push(
          `Multi-PDF "${doc.name}": ${textPages.length} text page(s), ${visionPages.length} Vision table/diagram page(s)`,
        );
        if (visionPages.length) {
          const pdf = await openPdf(doc.id, doc.blob);
          for (let i = 0; i < visionPages.length; i += VISION_PAGES_PER_CALL) {
            const group = visionPages.slice(i, i + VISION_PAGES_PER_CALL);
            const imgs = await Promise.all(group.map(async (p) => ({ mimeType: "image/png", base64: await renderPagePng(pdf, p) })));
            const t = pageTexts
              .filter((pt) => group.includes(pt.page))
              .map((pt) => `[${shortName} · p.${pt.page}]\n${pt.text}`)
              .join("\n\n");
            if (t.trim()) visionTexts.push(t);
            jobs.push({
              text: t,
              images: imgs,
              label: `${shortName} pp. ${group.join(", ")} (Vision table/diagram read)`,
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
        }
        if (textPages.length) {
          const joined = pageTexts
            .filter((pt) => textPages.includes(pt.page))
            .map((pt) => `[${shortName} · p.${pt.page}]\n${pt.text}`)
            .join("\n\n");
          if (joined.trim()) {
            multiTextParts.push(joined);
            if (!pdfMetaForText) {
              pdfMetaForText = {
                docId: doc.id,
                docName: doc.name,
                pages: textPages,
                pageCount: doc.pageCount,
                pageOffset: doc.pageOffset ?? 0,
                pageTextMap,
              };
            }
          }
        }
      }
      if (multiTextParts.length) {
        pdfText = multiTextParts.join("\n\n");
      }
      if (!sourceTitle && multiPdfSelection.length) {
        setSourceTitle(
          multiPdfSelection.length === 1
            ? `${multiPdfSelection[0].docName.replace(/\.pdf$/i, "")} (${multiPdfPageCount}p)`
            : `${multiPdfSelection.length} PDFs synthesized (${multiPdfPageCount} pages)`,
        );
      }
    } else if (pdfPick.docId && pdfPick.pages.length) {
      const doc = await getPdfDoc(pdfPick.docId);
      if (doc) {
        let pageTexts = await getPageTexts(doc.id, pdfPick.pages);
        const pageTextMap = new Map(pageTexts.map((pt) => [pt.page, pt.text]));
        if (pdfPick.pages.some((p) => !(pageTextMap.get(p) ?? "").trim())) {
          const xb = await extractPdfWithXberg(doc.blob, doc.name);
          if (xb && xb.pages.length > 0) {
            for (const xp of xb.pages) {
              if (xp.text.trim() && !(pageTextMap.get(xp.page) ?? "").trim()) {
                pageTextMap.set(xp.page, xp.text);
              }
            }
            pageTexts = pdfPick.pages.map((p) => ({
              id: `${doc.id}:${p}`,
              docId: doc.id,
              page: p,
              text: pageTextMap.get(p) ?? "",
            }));
          }
        }
        const rawPdfText = pageTexts.map((pt) => `[PDF page ${pt.page}]\n${pt.text}`).join("\n\n");
        const hasSelectableText = rawPdfText.replace(/\[PDF page \d+\]/g, "").trim().length > 0;
        // Model-aware: e.g. DeepSeek only reads images on deepseek-flash. A text-only model falls back to page text
        // instead of failing every call.
        const providerSupportsVision = activeVision();
        const useVision = providerSupportsVision && (pdfPick.vision || !hasSelectableText);
        // Smart mix: pages whose extracted text is jumbled or missing (and not already fixed by AI or by you)
        // are read from their image; clean pages stay as cheap text.
        const weakPages =
          providerSupportsVision && !useVision
            ? pdfPick.pages.filter((p) => {
                const rec = pageTexts.find((pt) => pt.page === p);
                return !rec || (rec.textSource !== "ai" && rec.textSource !== "user" && pageQualityOf(rec).quality !== "good");
              })
            : [];
        const visionPages = useVision ? pdfPick.pages : weakPages;
        const textPages = pdfPick.pages.filter((p) => !visionPages.includes(p));
        pdfNotes.push(
          `PDF "${doc.name}": page text from ${doc.textEngine === "xberg" ? "Xberg" : doc.textEngine === "pdfjs" ? "pdf.js (Xberg wasn't available when this PDF was indexed — re-index it in the PDF library to use Xberg)" : "the PDF library"}`,
          ...pdfPick.pages.map((p) => {
            const rec = pageTexts.find((pt) => pt.page === p);
            const qual = rec ? pageQualityOf(rec) : null;
            return `  p.${p}: ${rec ? `${rec.text.length} chars, quality ${qual?.quality}${rec.textSource && rec.textSource !== "extracted" ? ` (fixed by ${rec.textSource})` : ""}` : "no text"} → ${visionPages.includes(p) ? `sent as an IMAGE${useVision ? (pdfPick.vision ? " (Vision mode on)" : " (no text)") : " (text quality not good)"}` : "sent as text"}`;
          }),
        );

        if (visionPages.length) {
          const pdf = await openPdf(doc.id, doc.blob);
          for (let i = 0; i < visionPages.length; i += VISION_PAGES_PER_CALL) {
            const group = visionPages.slice(i, i + VISION_PAGES_PER_CALL);
            const imgs = await Promise.all(group.map(async (p) => ({ mimeType: "image/png", base64: await renderPagePng(pdf, p) })));
            const t = pageTexts
              .filter((pt) => group.includes(pt.page))
              .map((pt) => `[PDF page ${pt.page}]\n${pt.text}`)
              .join("\n\n");
            if (t.replace(/\[PDF page \d+\]/g, "").trim()) visionTexts.push(t);
            jobs.push({
              text: t,
              images: imgs,
              label: `PDF pages ${group.join(", ")}${useVision ? "" : " (read from image — extracted text was jumbled)"}`,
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
        }
        if (textPages.length) {
          if (!hasSelectableText) {
            setExtractErrors(["The selected pages have no extractable text (scanned PDF) and the current provider is text-only. Switch to a vision provider (Gemini, OpenAI, Anthropic, DeepSeek…) in Settings."]);
            return;
          }
          pdfText = pageTexts
            .filter((pt) => textPages.includes(pt.page))
            .map((pt) => `[PDF page ${pt.page}]\n${pt.text}`)
            .join("\n\n");
          pdfMetaForText = {
            docId: doc.id,
            docName: doc.name,
            pages: textPages,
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
    const helperCfg = helperAiConfig();
    const xlog = startImportLog(`Extract facts — ${jobs.length} chunk(s)${pdfPick.pages.length ? `, PDF pages ${pdfPick.pages.length}` : ""}`, "extract");
    {
      const reader = imageAiConfig();
      const imgJobs = jobs.filter((j) => j.images.length).length;
      xlog.info(
        `Facts by ${helperCfg.provider}/${helperCfg.model}${imgJobs ? ` · page images read by ${reader ? `${reader.provider}/${reader.model}` : "nothing"}` : ""} · ${Math.max(1, Math.min(4, aiParallelism(helperCfg.provider)))} at a time`,
        [...pdfNotes, ...jobs.map((j) => `${j.label}: ${j.text.length} chars${j.images.length ? ` + ${j.images.length} image(s)` : ""}`)].join("\n"),
      );
    }

    const savedSourceText = [pastedText, pdfText, ...visionTexts].filter(Boolean).join("\n\n");
    const firstSnippetLabel = snippets.find((x) => x.text.trim())?.label?.trim();
    setExtracting({ done: 0, total: jobs.length });
    upsertBackgroundJob({
      id: "create",
      kind: "create",
      title: "Extracting testable facts",
      detail: `0/${jobs.length} source chunks…`,
      status: "running",
      href: "/create/",
      done: 0,
      total: jobs.length,
    });
    const errors: string[] = [];
    let completed = 0;
    const results = await mapLimit(jobs, Math.max(1, Math.min(4, aiParallelism(helperCfg.provider))), async (job) => {
      if (ctrl.signal.aborted) return null;
      try {
        const res = await runExtract({ text: job.text, images: job.images, chunkLabel: job.label || undefined }, exam, ctrl.signal);
        xlog.info(`${job.label}: ${res.facts.length} fact(s)`, res.facts.map((f) => `[${f.kind}] ${f.title}`).join("\n"));
        const fallbackLabel = getCreateState().sourceTitle || firstSnippetLabel || res.sourceTitle || job.label || "Imported material";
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
          xlog.error(`${job.label || "Extraction"} failed: ${(e as Error).message}`);
        }
        return null;
      } finally {
        completed++;
        setExtracting((p) => (p ? { ...p, done: p.done + 1 } : p));
        upsertBackgroundJob({
          id: "create",
          kind: "create",
          title: "Extracting testable facts",
          detail: `${completed}/${jobs.length} source chunks…`,
          status: "running",
          href: "/create/",
          done: completed,
          total: jobs.length,
        });
      }
    });
    if (rt.extractAbortCtrl === ctrl) rt.extractAbortCtrl = null;
    setExtracting(null);
    setExtractErrors(errors);
    if (ctrl.signal.aborted) {
      xlog.end("cancelled");
      return;
    }
    {
      const okN = results.filter(Boolean).length;
      const factN = results.reduce((n, r) => n + (r?.facts.length ?? 0), 0);
      xlog.end(okN ? "done" : "error", `${factN} fact(s) from ${okN}/${jobs.length} chunk(s)${errors.length ? `, ${errors.length} failed` : ""}`);
    }
    const ok = results.filter((r): r is NonNullable<typeof r> => !!r);
    if (!ok.length) {
      upsertBackgroundJob({
        id: "create",
        kind: "create",
        title: "Extraction finished with errors",
        detail: errors[0] || "No facts extracted",
        status: "error",
        href: "/create/",
      });
      return;
    }
    const merged = mergeFacts([getCreateState().facts.filter((f) => f.custom || f.sourceLabel === "Topic mode"), ...ok.map((r) => r.facts)]);
    setFacts(merged);
    const title = getCreateState().sourceTitle || ok[0].sourceTitle;
    setSourceTitle(title);
    if (!getCreateState().blockTitle) setBlockTitle(title);
    const src: Source = { id: nextSourceId, title, createdAt: Date.now(), text: savedSourceText.slice(0, 200_000), imageCount: images.length, facts: merged };
    await putOne("sources", src);
    setSourceId(src.id);
    upsertBackgroundJob({
      id: "create",
      kind: "create",
      title: "Facts extracted",
      detail: `${merged.length} testable fact(s) ready in Create`,
      status: "done",
      href: "/create/",
    });
  };

  const pushLog = (msg: string) => {
    setGenStatus(msg);
    const now = new Date();
    const t = now.toTimeString().slice(0, 8);
    setGenLog((prev) => [...prev.slice(-30), { t, msg }]);
  };

  useEffect(() => {
    if (phase !== "blueprint" && phase !== "writing") return;
    const t0 = genStartedAt ?? Date.now();
    const id = window.setInterval(() => setGenElapsedSec(Math.max(0, Math.floor((Date.now() - t0) / 1000))), 1000);
    return () => window.clearInterval(id);
  }, [phase, genStartedAt]);

  // ---------- Stages 2–4 ----------

  type MediaContext = { pool: MediaItem[]; usedIds: Set<string>; usedRefs: Set<string> };
  type PickFigure = (plan: BlueprintPlan, question?: Question) => Promise<MediaItem | undefined>;

  // Without a completed question only explicit image-interpretation practice is eligible.
  const pickMedia = async (
    plan: BlueprintPlan, index: number, signal: AbortSignal, ctx: MediaContext, question?: Question,
  ): Promise<MediaItem | undefined> => {
    const { facts, settings } = getCreateState();
    const fact = slotFact(plan, facts);
    if (!fact || signal.aborted || !imageAiConfig()) return;
    const target = {
      title: fact.title, fact: fact.fact, system: fact.system,
      hiddenDiagnosis: plan.hiddenDiagnosis, testedConcept: plan.testedConcept || fact.title,
      stem: question?.stem, leadIn: question?.leadIn,
      correctText: question?.choices.find(c => c.id === question.correctChoiceId)?.text,
    };
    const eligible = (m: MediaItem) => !ctx.usedIds.has(m.id) && (!m.sourceRef || !ctx.usedRefs.has(m.sourceRef));
    const clinical = (m: MediaItem) => ["histology", "radiology", "ecg", "pathology", "dermatology", "microbiology"].includes(m.kind);
    const accept = (m: MediaItem, caption?: string) => {
      ctx.usedIds.add(m.id);
      if (m.sourceRef) ctx.usedRefs.add(m.sourceRef);
      const title = question ? "Explanation: " + m.title : m.title;
      setSlots(prev => prev.map((x, i) => i === index ? { ...x, mediaTitle: title } : x));
      return { ...m, caption: question ? caption || m.title : defaultBlindedCaption(m.kind) };
    };
    if (settings.useReservoirImages !== false) {
      const books = preferred();
      const candidates = rankReservoirMedia({ ...target, includeTeaching: !!question },
        ctx.pool.filter(m => eligible(m) && allowed(m, books) && (!!question || clinical(m))), ctx.usedIds, 3);
      for (const meta of candidates) {
        if (signal.aborted) return;
        const m = meta.dataUrl ? meta : await getMedia(meta.id);
        if (!m?.dataUrl || !eligible(m)) continue;
        const v = await triageImageForQuestion(m.dataUrl, m.title, target, signal).catch(() => null);
        if (signal.aborted) return;
        if (v && eligible(m) && (question ? v.placement !== "reject" : v.placement === "stem")) {
          return accept(m, v.blindedCaption);
        }
        pushLog(`Slot ${index + 1}: skipped ${m.title} — ${v?.reason || "verification unavailable"}`);
      }
    }
    if (settings.autoSearchOnlineImages && question && !signal.aborted) {
      const found = await findVerifiedOnlineImageForQuestion({ ...target, imageQuery: plan.imageQuery }, {
        existingPool: ctx.pool, usedMediaIds: ctx.usedIds, usedRefs: ctx.usedRefs,
        preferStem: false, verifyWithVision: true, signal,
      });
      if (found?.visionChecked && !signal.aborted && !ctx.usedIds.has(found.media.id)) {
        if (!ctx.pool.some(m => m.id === found.media.id)) {
          ctx.pool.unshift(found.media);
          setReservoirPool(prev => prev.some(m => m.id === found.media.id) ? prev : [found.media, ...prev]);
        }
        return accept(found.media, found.media.caption);
      }
    }
  };

  /**
   * Finds a Vision-verified explanation figure for a saved question in the background and merges it into the stored
   * question atomically (so an explanation landing at the same moment is never overwritten). Progress is kept in
   * the create session, so it survives switching tabs, and mirrored in the app-wide background jobs list.
   */
  const attachFigureInBackground = (plan: BlueprintPlan, index: number, q: Question, pickFigure: PickFigure, signal: AbortSignal) => {
    const bump = (d: { total?: number; done?: number; attached?: number }) => {
      updateCreateState((p) => {
        const cur = p.figureProgress ?? { total: 0, done: 0, attached: 0 };
        return { ...p, figureProgress: { total: cur.total + (d.total ?? 0), done: cur.done + (d.done ?? 0), attached: cur.attached + (d.attached ?? 0) } };
      });
      const fp = getCreateState().figureProgress;
      if (fp)
        upsertBackgroundJob({
          id: "create:figures",
          kind: "create",
          title: "Verified explanation figures",
          detail: fp.done < fp.total ? `Checking ${fp.done}/${fp.total} · ${fp.attached} attached` : `${fp.attached} of ${fp.total} questions got a verified figure`,
          status: fp.done < fp.total ? "running" : "done",
          href: "/create/",
          done: fp.done,
          total: fp.total,
        });
    };
    bump({ total: 1 });
    setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, figure: "searching" } : x)));
    void (async () => {
      let attached = false;
      try {
        const m = await pickFigure(plan, q);
        if (!m || signal.aborted) return;
        const figure: QuestionImage = {
          id: uid("fig"),
          mediaId: m.id,
          ...(m.graphSpec ? { graphSpec: m.graphSpec } : {}),
          caption: m.caption || m.title,
          attribution: m.attribution,
          sourceRef: m.sourceRef,
          placement: "explanation",
        };
        const next = await updateOne("questions", q.id, (cur) =>
          !cur || cur.images?.some((im) => im.mediaId === m.id) ? undefined : { ...cur, images: [...(cur.images ?? []), figure] },
        );
        if (next) {
          attached = true;
          setGeneratedMap((prev) => ({ ...prev, [next.id]: next }));
          // Open exam screens merge question updates from this event (same path as background explanations).
          window.dispatchEvent(new CustomEvent(EXPLANATION_READY_EVENT, { detail: next }));
          genLogRef.current?.info(`Slot ${index + 1}: verified explanation figure “${m.title}” attached in the background`);
        }
      } catch (e) {
        if (!signal.aborted) genLogRef.current?.warn(`Slot ${index + 1}: figure lookup failed (${(e as Error).message}); the question stays text-only`);
      } finally {
        if (signal.aborted) {
          // A cancelled or restarted run must not count towards the next run's progress.
          upsertBackgroundJob({ id: "create:figures", kind: "create", title: "Verified explanation figures", detail: "Stopped", status: "done", href: "/create/" });
        } else {
          bump({ done: 1, attached: attached ? 1 : 0 });
          setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, figure: attached ? "attached" : "none" } : x)));
        }
      }
    })();
  };

  /**
   * Question first: the writer plans inline and writes only the playable item, the gate checks it (the critic
   * answers with a small patch), it's saved right away, and its explanation is queued for the background writer.
   * Linked sets (drug ads / abstracts) are still written whole.
   */
  const writeSlot = async (
    plan: BlueprintPlan,
    index: number,
    signal: AbortSignal,
    pickFigure?: PickFigure,
    avoidBlock?: string,
  ) => {
    const rt = getCreateRuntime();
    const curState = getCreateState();
    const log = genLogRef.current;
    const fact = slotFact(plan, curState.facts);
    if (!fact) {
      setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, plan, state: "error", error: "Fact no longer exists" } : x)));
      return;
    }
    let attachedMedia = rt.slotMedia.get(index);
    // Explanation figures are found after the question is saved (never holding a writer slot).
    let figurePlan: BlueprintPlan | undefined;
    if (!attachedMedia && pickFigure && curState.settings.imagePractice && plan.format === "vignette") {
      setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, plan, state: "media" } : x)));
      attachedMedia = await pickFigure(plan);
      if (attachedMedia) rt.slotMedia.set(index, attachedMedia);
      if (signal.aborted) return;
    }

    setSlots((prev) =>
      prev.map((x, i) =>
        i === index
          ? {
              ...x,
              plan,
              state: "writing",
              error: undefined,
              mediaTitle: attachedMedia?.title ?? x.mediaTitle,
              statusNote: undefined,
            }
          : x,
      ),
    );
    const t0 = Date.now();
    try {
      const onStatus = (m: string) => {
        pushLog(`Slot ${index + 1}: ${m}`);
        setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, statusNote: m } : x)));
      };
      let qs: Question[];
      let repaired = false;
      if (plan.format === "abstract") {
        const r = await writeOne(plan, fact, curState.settings.llmReview, { attachedMedia, allowGraphs: curState.settings.generateGraphs !== false, avoidBlock, signal, onStatus });
        qs = r.questions.map((x) => ({ ...x, blockId: getCreateState().block!.id }));
        repaired = r.repaired;
        log?.info(`Slot ${index + 1}: linked set of ${qs.length} question(s) written (with explanations)`);
      } else {
        const c = await writeCoreItem(activeAiConfig(), plan, fact, {
          llmReview: curState.settings.llmReview,
          attachedMedia,
          allowGraphs: curState.settings.generateGraphs !== false,
          avoidBlock,
          signal,
          onStatus,
        });
        qs = [{ ...c.question, blockId: getCreateState().block!.id }];
        repaired = c.gate.repaired;
        const q = qs[0];
        figurePlan = c.plan;
        log?.info(
          `Slot ${index + 1}: question ready in ${((Date.now() - t0) / 1000).toFixed(1)}s — tests “${c.plan.testedConcept}” (hidden: ${c.plan.hiddenDiagnosis || "—"}), ${q.choices.length} options, key ${q.correctChoiceId}${attachedMedia ? `, exhibit “${attachedMedia.title}”` : q.images?.length ? ", generated graph" : ""}`,
          [
            `style ${plan.style} · format ${plan.format}${plan.angle ? ` · angle: ${plan.angle}` : ""}${plan.patientHint ? ` · patient hint: ${plan.patientHint}` : ""}`,
            `forbidden words: ${c.plan.forbiddenBuzzwords.join(", ") || "—"}`,
            c.gate.criticRan ? `critic: ${c.gate.repaired ? "fixed it" : "passed it"}${c.gate.criticProblems.length ? ` — ${c.gate.criticProblems.join("; ")}` : ""}` : "critic: not needed",
            q.qualityFlags.length ? `flags: ${q.qualityFlags.join(" | ")}` : "flags: none",
          ].join("\n"),
        );
        if (q.qualityFlags.some((f) => f.startsWith("⚠"))) log?.warn(`Slot ${index + 1}: still has problems after the critic — ${q.qualityFlags.filter((f) => f.startsWith("⚠")).join(" ")}`);
      }
      // Auto-save any AI-generated parametric SVG graph into the Media Reservoir (deduplicated) for future reuse
      if (!attachedMedia && qs.length > 0 && curState.settings.generateGraphs !== false) {
        const genFig = qs[0].images?.find((im) => im.graphSpec && !im.mediaId);
        if (genFig?.graphSpec) {
          const gSpec = genFig.graphSpec;
          const gTitle = (gSpec.title || gSpec.caption || `${fact.title} (${gSpec.kind})`).slice(0, 110);
          const dup = reservoirPool.find((m) => m.graphSpec?.kind === gSpec.kind && m.title.toLowerCase() === gTitle.toLowerCase());
          if (!dup) {
            try {
              const savedGraph = await saveMedia({
                id: newMediaId(),
                title: gTitle,
                caption: gSpec.caption || gSpec.title || "Quantitative exhibit",
                description: `${fact.title} — auto-generated ${gSpec.kind} vector exhibit`,
                kind: gSpec.kind === "ecg" ? "ecg" : gSpec.kind === "membrane_transport" || gSpec.kind === "metabolic_cycle" || gSpec.kind === "feedback_axis" ? "diagram" : "graph",
                system: qs[0].system,
                tags: normalizeTags([gSpec.kind, ...fact.title.split(/\s+/), qs[0].system]),
                origin: "generated_graph",
                sourceRef: "Auto-generated during block creation",
                dataUrl: svgToDataUrl(renderGraphSvg(gSpec)),
                width: 640,
                height: 420,
                graphSpec: gSpec,
                createdAt: Date.now(),
              });
              setReservoirPool((prev) => [savedGraph, ...prev]);
              genFig.mediaId = savedGraph.id;
              log?.info(`Slot ${index + 1}: auto-saved generated SVG (${gSpec.kind}) to Media Reservoir`);
            } catch {
              /* non-fatal */
            }
          }
        }
      }

      if (signal.aborted) return;
      const block = getCreateState().block!;
      const nextBlock: Block = { ...block, questionIds: [...block.questionIds, ...qs.map((q) => q.id)] };
      updateCreateState({ block: nextBlock });
      await saveBlockWithQuestions(nextBlock, qs);
      const pending = qs.filter((q) => q.explanationStatus === "pending").map((q) => q.id);
      if (pending.length && !economy())
        enqueueExplanations(pending, log, {
          firstAid: curState.settings.faExplanationFigures !== false,
          online: !!curState.settings.onlineExplanationImages,
        });
      if (pickFigure && figurePlan && !attachedMedia && qs.length === 1 && !qs[0].images?.length && imageAiConfig() && !signal.aborted)
        attachFigureInBackground(figurePlan, index, qs[0], pickFigure, signal);
      setGeneratedMap((prev) => {
        const next = { ...prev };
        for (const q of qs) next[q.id] = q;
        return next;
      });
      setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, plan, state: "done", questionIds: qs.map((q) => q.id), repaired, statusNote: undefined } : x)));
      const after = getCreateState();
      const readyNow = after.slots.reduce((n, s) => n + (s.questionIds?.length ?? 0), 0);
      upsertBackgroundJob({
        id: "create",
        kind: "create",
        title: `Generating ${nextBlock.title}`,
        detail: `${readyNow}/${after.slots.length} Qs ready…`,
        status: "running",
        href: "/create/",
        done: readyNow,
        total: after.slots.length,
      });
      pushLog(`Slot ${index + 1}: ready (${fact.title.slice(0, 48)})`);
    } catch (e) {
      if (signal.aborted || (e as Error).name === "AbortError") return;
      const msg = (e as Error).message;
      pushLog(`Slot ${index + 1} failed: ${msg}`);
      log?.error(`Slot ${index + 1} failed: ${msg}`);
      setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, plan, state: "error", error: msg, statusNote: undefined } : x)));
    }
  };

  const generate = async () => {
    const rt = getCreateRuntime();
    rt.abortCtrl?.abort();
    updateCreateState({ figureProgress: null });
    setGenError(null);
    setGenLog([]);
    setGeneratedMap({});
    setOpenSlots(new Set());
    const now = Date.now();
    setGenStartedAt(now);
    setGenElapsedSec(0);
    setBpProgress(null);

    const ctrl = new AbortController();
    rt.abortCtrl = ctrl;

    const selectedFacts = plannedFacts.filter((f) => f.selected);
    const runSettings: BlockSettings = { ...settings, exam };

    // Slots (fact, style, format, patient hint, angle) are assigned by the app — no planning call. The writer plans
    // each item inline as the first part of its reply.
    // Tiers are dealt per knowledge-depth group, so niche pearls aren't automatically the Challenge questions.
    const plans = assignDifficultyTiers(directBlueprint(selectedFacts, runSettings), runSettings);
    const block: Block = {
      id: uid("blk"),
      title: blockTitle.trim() || sourceTitle || "Untitled block",
      createdAt: now,
      questionIds: [],
      settings: runSettings,
      readiness:bigIdeasBrief??undefined,
      reviewFirst:reviewFirst && runSettings.mode==="tutor",
      sourceId: sourceId ?? undefined,
      kind: "generated",
      exam,
    };
    updateCreateState({ block });
    await saveBlockWithQuestions(block, []);

    const main = activeAiConfig();
    const helper = helperAiConfig();
    const reader = imageAiConfig();
    // Writers: your Settings override if you set one; otherwise start at 3 (even for providers whose safe default is
    // 1, like DeepSeek) and drop to 1 at a time the moment the provider says it's busy.
    const parallelOverride = getParallelOverride();
    const MAX_WRITERS = parallelOverride ?? Math.max(1, Math.min(4, Math.max(3, aiParallelism(main.provider))));
    const log = startImportLog(`${plans.length} question(s) — ${block.title}`, "generate");
    genLogRef.current = log;
    log.info(
      `Models: writer & critic ${main.provider}/${main.model} · explanations ${helper.provider}/${helper.model} · images ${reader ? `${reader.provider}/${reader.model}` : "none"}`,
      {
        exam,
        count: plans.length,
        uworldPercent: runSettings.uworldPercent,
        nichePercent: runSettings.nichePercent,
        progression: runSettings.progression ?? "big_first",
        formats: runSettings.formats,
        criticOnEveryItem: runSettings.llmReview,
        reservoirImages: runSettings.useReservoirImages !== false,
        onlineImages: !!runSettings.autoSearchOnlineImages,
        graphs: runSettings.generateGraphs !== false,
        writersAtOnce: MAX_WRITERS,
      },
    );
    log.info(
      `Slots assigned (no AI): ${plans.length} from ${selectedFacts.length} fact(s)`,
      plans.map((p) => `#${p.slot} ${p.style}/${p.format}/${p.granularity}${p.difficultyTier ? `/${p.difficultyTier}` : ""}${p.task ? `/${p.task}` : ""} · ${slotFact(p, selectedFacts)?.title.slice(0, 60) ?? "?"}${p.angle ? ` · angle: ${p.angle}` : ""}`).join("\n"),
    );

    upsertBackgroundJob({
      id: "create",
      kind: "create",
      title: `Generating ${block.title}`,
      detail: `0/${plans.length} Qs…`,
      status: "running",
      href: "/create/",
      done: 0,
      total: plans.length,
    });

    const mediaMap = new Map<number, MediaItem>();
    const usedIds = new Set<string>();
    const usedRefs = new Set<string>();
    pinnedMedia.forEach((m, idx) => {
      if (idx < plans.length) {
        mediaMap.set(idx, m);
        usedIds.add(m.id);
        if (m.sourceRef) usedRefs.add(m.sourceRef);
      }
    });
    rt.slotMedia = mediaMap;
    const mediaCtx = { pool: [...reservoirPool], usedIds, usedRefs };

    setSlots(plans.map((plan, idx) => ({ plan, state: "queued", mediaTitle: mediaMap.get(idx)?.title })));

    // Small semaphore helper whose limit can be lowered while running
    const limiter = (initial: number) => {
      const state = { max: initial };
      let active = 0;
      const q: (() => void)[] = [];
      const next = () => {
        while (active < state.max && q.length) q.shift()!();
      };
      const run = <T,>(fn: () => Promise<T>): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          q.push(() => {
            active++;
            fn()
              .then(resolve, reject)
              .finally(() => {
                active--;
                next();
              });
          });
          next();
        });
      return Object.assign(run, { state });
    };
    const runWriter = limiter(MAX_WRITERS);
    const offBusy = addBusyObserver((e) => {
      if (!e.label.startsWith("gen:") || runWriter.state.max <= 1) return;
      runWriter.state.max = 1;
      log.warn(`${e.provider} says it's busy — writing 1 question at a time from now on`);
      pushLog(`${e.provider} is busy — dropping to 1 question at a time`);
    });
    const failedExplBefore = explanationQueueStats().failed;
    setExplanationCap(1);
    const runMedia = limiter(2);
    const figurePicker = (index: number): PickFigure | undefined =>
      runSettings.useReservoirImages !== false || runSettings.autoSearchOnlineImages
        ? (plan, question) => runMedia(() => pickMedia(plan, index, ctrl.signal, mediaCtx, question))
            .catch(() => { log.warn("Image lookup failed. Keeping the question text-only."); return undefined; })
        : undefined;

    try {
      setPhase("writing");
      const avoidBlock = await loadAntiRepetitionBlock({
        exam,
        systems: Array.from(new Set(selectedFacts.map((f) => f.system))),
        topicKeywords: selectedFacts.slice(0, 8).map((f) => f.title),
      });
      if (avoidBlock) log.info("Anti-repetition memory loaded from existing QBank to keep vignettes fresh.");
      pushLog(`Writing ${plans.length} question(s), ${MAX_WRITERS} at a time — explanations follow in the background…`);
      await Promise.all(
        plans.map((plan, idx) =>
          runWriter(() => (ctrl.signal.aborted ? Promise.resolve() : writeSlot(plan, idx, ctrl.signal, figurePicker(idx), avoidBlock))),
        ),
      );
      const finalReady = getCreateState().slots.reduce((n, s) => n + (s.questionIds?.length ?? 0), 0);
      const failedN = getCreateState().slots.filter((s) => s.state === "error").length;
      if (!ctrl.signal.aborted) {
        pushLog("All questions written — you can start the block. Explanations are still being written in the background.");
        log.step(`Questions ready: ${finalReady}${failedN ? `, ${failedN} slot(s) failed` : ""} in ${((Date.now() - now) / 1000).toFixed(1)}s — explanations continue in the background`);
        upsertBackgroundJob({
          id: "create",
          kind: "create",
          title: `Ready: ${block.title}`,
          detail: `${finalReady} question(s) ready — explanations being written`,
          status: "done",
          href: "/create/",
          done: finalReady,
          total: plans.length,
        });
      }
      setPhase("done");
      offBusy();
      setExplanationCap(null);
      if (!ctrl.signal.aborted) {
        await explanationsDrained();
        const st = explanationQueueStats();
        const runFailed = Math.max(0, st.failed - failedExplBefore);
        detachExplanationLog(log);
        log.end("done", `${finalReady} question(s) in ${((Date.now() - now) / 1000).toFixed(1)}s including explanations${runFailed ? ` · ${runFailed} explanation(s) failed (they retry when you open the question)` : ""}`);
      } else log.end("cancelled");
    } catch (e) {
      offBusy();
      setExplanationCap(null);
      if (!ctrl.signal.aborted && (e as Error).name !== "AbortError") {
        const msg = (e as Error).message;
        setGenError(msg);
        pushLog(`Error: ${msg}`);
        log.error(msg);
        log.end("error", msg);
        upsertBackgroundJob({ id: "create", kind: "create", title: "Generation error", detail: msg, status: "error", href: "/create/" });
      }
      setPhase(getCreateState().block ? "done" : "idle");
    }
  };

  const retry = async (i: number) => {
    const ctrl = new AbortController();
    getCreateRuntime().abortCtrl = ctrl;
    await writeSlot(getCreateState().slots[i].plan, i, ctrl.signal);
  };

  const retryFailed = async () => {
    const curSlots = getCreateState().slots;
    const failedIdx = curSlots.map((s, i) => (s.state === "error" ? i : -1)).filter((i) => i >= 0);
    if (!failedIdx.length) return;
    const ctrl = new AbortController();
    getCreateRuntime().abortCtrl = ctrl;
    setPhase("writing");
    await mapLimit(failedIdx, Math.max(1, Math.min(3, aiParallelism(activeAiConfig().provider))), (idx) => writeSlot(getCreateState().slots[idx].plan, idx, ctrl.signal));
    setPhase("done");
  };

  const start = async () => {
    const block = getCreateState().block;
    if (!block) return;
    // Re-read questions so the saved block order matches slot order.
    const done = getCreateState().slots.flatMap((s) => s.questionIds ?? []);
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

  if (exam === "msra_cps") {
    return <MsraCreateStudio />;
  }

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
        <div className="flex flex-wrap items-center gap-2">
          {(facts.length > 0 ||
            slots.length > 0 ||
            !!topic.trim() ||
            snippets.some((s) => s.text.trim().length > 0) ||
            images.length > 0 ||
            pdfPick.pages.length > 0 ||
            !!genError ||
            extractErrors.length > 0) &&
            !busy &&
            !extracting && (
              <button type="button" className={btn.ghost} onClick={resetCreateSession} title="Clear all sources, facts, and progress to start a fresh block">
                Start fresh
              </button>
            )}
          {!keyed && (
            <button type="button" className={btn.primary} onClick={openSettings}>
              Add an API key to start
            </button>
          )}
        </div>
      </div>

      {/* Step 1 */}
      <section className={`${card} p-5`}>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <h2 className="mr-3 text-base font-semibold">1 · {step2 ? "Sources (any PDF or notes)" : "Reference content (First Aid or any PDF)"}</h2>
          {(
            [
              ["text", step2 ? "Paste notes" : "Paste text"],
              ["pdf", "Reference PDF"],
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
                : "Name a topic and the model lists the high-yield facts to test from its own knowledge."}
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
        {tab === "pdf" && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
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
                  Search across all PDFs (Multi-PDF)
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
                  Pick pages in 1 PDF
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {([
                  { pct: 100, label: "UWorld" },
                  { pct: 50, label: "Hybrid" },
                  { pct: 0, label: "Free 120" },
                ] as const).map((preset) => (
                  <button
                    key={preset.pct}
                    type="button"
                    onClick={() => setSettings((s) => ({ ...s, uworldPercent: preset.pct }))}
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      Math.abs(settings.uworldPercent - preset.pct) <= 10
                        ? "border-app-accent bg-app-accent text-white"
                        : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {pdfMode === "multi" ? (
              <MultiPdfTopicGatherer
                selection={multiPdfSelection}
                onChange={setMultiPdfSelection}
                autoVisionTables={autoVisionTables}
                onAutoVisionTablesChange={setAutoVisionTables}
                onTopicPicked={(q) => {
                  setBlockTitle((t) => t || `${q} — Multi-PDF`);
                }}
              />
            ) : (
              <div className="space-y-3">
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
                <PdfRangePicker value={pdfPick} onChange={setPdfPick} what="First Aid or any reference PDF" />
              </div>
            )}
          </div>
        )}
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
                getCreateRuntime().extractAbortCtrl?.abort();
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
        <div className="mt-3">
          <ImportLogPanel running={!!extracting || phase === "writing"} kinds={["generate", "extract"]} title="Generation log" />
        </div>
      </section>

      {/* Step 2 */}
      {facts.length > 0 && (
        <section className={`${card} space-y-4 p-5`}>
          <div className="flex flex-wrap items-baseline gap-3">
            <h2 className="text-base font-semibold">2 · {step2 ? "Decision points" : "Testable facts"}</h2>
            <span className="text-sm text-app-muted">
              Click a chip to include/exclude, ★ to prioritise it within the block, ⓘ to edit. {selectedCount} selected.
            </span>
          </div>
          <BigIdeasBrief
            sourceText={text}
            facts={facts}
            exam={exam}
            brief={bigIdeasBrief}
            key={scope}
            onChangeBrief={data=>setLesson({scope,data})}
          />
          <FactSelector facts={facts} onChange={setFacts} exam={exam} />
        </section>
      )}

      {/* Step 3 */}
      {(facts.length > 0 || step2) && (
        <section className={`${card} p-5`}>
      <Suggestion place="create" apply={n=>setSettings(s=>({...s,nichePercent:n,progression:n>=75?"niche_drill":"big_first"}))}/>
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
              <div className="block text-sm space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                  <span>Style blend</span>
                  <span className="text-app-muted">{blendLabel(settings.uworldPercent, step2)}</span>
                </div>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {(
                    [
                      [100, "100% UWorld style"],
                      [50, "Balanced hybrid"],
                      [0, step2 ? "NBME / CMS style" : "Free 120 concise"],
                    ] as [number, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSettings({ ...settings, uworldPercent: val })}
                      className={`rounded-full border px-2.5 py-0.5 font-medium transition ${
                        settings.uworldPercent === val
                          ? "border-app-accent bg-app-accent text-white"
                          : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <input type="range" min={0} max={100} step={10} value={settings.uworldPercent} onChange={(e) => setSettings({ ...settings, uworldPercent: Number(e.target.value) })} className="w-full" />
                <span className="flex justify-between text-xs text-app-muted">
                  <span>{step2 ? "NBME Free 120 / CMS exam sim" : "Free 120 concise"}</span>
                  <span>{step2 ? "UWorld learning style" : "UWorld 3rd-order"}</span>
                </span>
              </div>
              <fieldset className="space-y-2 text-sm">
                <legend className="font-medium">Question difficulty</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {([...tiers, "mixed"] as const).map((mode, i) => {
                    const selected = (settings.reasoningMode ?? "mixed") === mode;
                    return <button key={mode} type="button" aria-pressed={selected}
                      onClick={() => setSettings({ ...settings, reasoningMode: mode })}
                      className={selected ? btn.primary : btn.secondary}>{tierNames[i] ?? "Mixed"}</button>;
                  })}
                </div>
                <p className="text-xs text-app-muted">Foundation uses clear clues. Standard tests clinical reasoning. Challenge adds close alternatives and multiple steps.</p>
                {(settings.reasoningMode ?? "mixed") === "mixed" && (
                  <details>
                    <summary className="cursor-pointer">Adjust mix · {difficulty.weights.join(" / ")}%</summary>
                    {[0, 2].map(i => <label key={i} className="block">
                      {tierNames[i]} · {difficulty.weights[i]}%
                      <input type="range" className="w-full" min={0} max={100 - difficulty.weights[2 - i]}
                        value={difficulty.weights[i]} onChange={e => setSettings({ ...settings,
                          [i === 0 ? "foundationShare" : "challengeShare"]: Number(e.target.value) })} />
                    </label>)}
                    Standard · {difficulty.weights[1]}%
                  </details>
                )}
                <p>{difficulty.counts.map((n, i) => n + " " + tierNames[i]).join(" · ")}</p>
                {settings.formats.includes("abstract") && <p className="text-xs text-app-muted">Linked questions share one difficulty target. Final counts may vary.</p>}
              </fieldset>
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
              <fieldset className="text-sm">
                <legend className="mb-1.5 flex w-full items-center justify-between gap-2 font-medium">
                  <span>Concept progression &amp; depth</span>
                  <span className="text-xs font-normal text-app-muted">
                    {CONCEPT_PROGRESSION_OPTIONS.find((o) => o.id === (settings.progression ?? "big_first"))?.short}
                  </span>
                </legend>
                <div className="grid grid-cols-2 gap-2">
                  {CONCEPT_PROGRESSION_OPTIONS.map((opt) => {
                    const active = (settings.progression ?? "big_first") === opt.id;
                    return (
                      <label
                        key={opt.id}
                        className={`cursor-pointer rounded-lg border p-2.5 transition ${
                          active ? "border-app-accent bg-app-accent-soft" : "border-app-border hover:bg-app-bg"
                        }`}
                      >
                        <input
                          type="radio"
                          name="progression"
                          className="sr-only"
                          checked={active}
                          onChange={() => {
                            const nextProg: ConceptProgression = opt.id;
                            let nextNiche = settings.nichePercent;
                            if (nextProg === "foundations_only") nextNiche = 0;
                            else if (nextProg === "niche_drill" && nextNiche < 75) nextNiche = 80;
                            else if (nextProg === "big_first" && (nextNiche === 0 || nextNiche === 100)) nextNiche = 10;
                            setSettings({ ...settings, progression: nextProg, nichePercent: nextNiche });
                          }}
                        />
                        <span className="block text-xs font-semibold leading-tight">{opt.label}</span>
                        <span className="mt-0.5 block text-[11px] leading-snug text-app-muted">{opt.hint}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              <label className={`block text-sm ${step2 ? "hidden" : ""} ${(settings.progression ?? "big_first") === "foundations_only" ? "opacity-55" : ""}`}>
                <span className="mb-1 flex justify-between font-medium">
                  Niche share{" "}
                  <span className="text-app-muted">
                    {(settings.progression ?? "big_first") === "foundations_only" ? "0% (Core Big Ideas only)" : granLabel(Math.max(settings.progression==="niche_drill"?75:0,settings.nichePercent))}
                  </span>
                </span>
                <input
                  type="range"
                  min={settings.progression==="niche_drill"?75:0}
                  max={100}
                  step={5}
                  disabled={(settings.progression ?? "big_first") === "foundations_only"}
                  value={(settings.progression ?? "big_first") === "foundations_only" ? 0 : Math.max(settings.progression==="niche_drill"?75:0,settings.nichePercent)}
                  onChange={(e) => setSettings({ ...settings, nichePercent: Number(e.target.value) })}
                  className="w-full"
                />
                <span className="flex justify-between text-xs text-app-muted">
                  <span>{settings.progression==="niche_drill"?"75% niche":"Big mechanisms"}</span>
                  <span>100% niche</span>
                </span>
              </label>
              {exam==="step1" && !!selectedCount && <div className="space-y-1 rounded-lg bg-app-bg p-3 text-sm" aria-live="polite">
               {missingCore?<p>Select a core fact or switch to mixed practice.</p>:<>
               <strong>Planned block · {mix.bigCount} core · {mix.nicheCount} niche</strong>
               <p>{mix.core} core and {mix.niche} niche facts available. Stars take priority within the mix.</p>
               {!!mix.repeats && <p>{mix.repeats} slots revisit a fact. Select more facts or change the mix for broader coverage.</p>}
               {broaderMix && <button type="button" className={btn.secondary} onClick={()=>setSettings({...settings,nichePercent:broaderMix.n})}>Cover more facts · {broaderMix.bigCount} core / {broaderMix.nicheCount} niche</button>}
               {mix.conflict && <p>Some stars cannot fit. Increase the block size or adjust the progression.</p>}
               </>}
              </div>}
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
              <details className="rounded-xl border border-app-border bg-app-bg/40 p-3 text-sm">
                <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 font-semibold text-app-text">
                  <span>Advanced quality &amp; visual options</span>
                  <span className="text-xs font-normal text-app-muted">
                    {[
                      settings.llmReview ? "Critic ON" : "Fast checks",
                      settings.useReservoirImages !== false ? `Reservoir (${reservoirPool.length})` : null,
                      settings.generateGraphs !== false ? "SVG Graphs" : null,
                      settings.autoSearchOnlineImages ? "Online Visuals" : null,
                      pinnedMedia.length ? `${pinnedMedia.length} pinned` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </summary>
                <div className="mt-3 space-y-3 border-t border-app-border/70 pt-3">
                  <fieldset className="space-y-1.5">
                    <legend className="mb-1 font-medium">Image inclusion</legend>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                      {IMAGE_PRESETS.map((p) => {
                        const on = detectImagePreset(settings) === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            aria-pressed={on}
                            onClick={() => setSettings(applyImagePreset(settings, p.id))}
                            className={`min-h-11 rounded-lg border px-3 py-2 text-left transition ${on ? "border-app-accent bg-app-accent/10" : "border-app-border hover:border-app-accent/60"}`}
                          >
                            <span className="flex items-center justify-between gap-2 font-medium">
                              {p.label}
                              <span className="text-[10px] font-normal uppercase tracking-wide text-app-muted">
                                {p.cost === "none" ? "no API" : `${p.cost} API`}
                              </span>
                            </span>
                            <span className="block text-xs text-app-muted">{p.hint}</span>
                          </button>
                        );
                      })}
                    </div>
                    {!detectImagePreset(settings) && <p className="text-xs text-app-muted">Custom mix: set with the switches below.</p>}
                    {!imageAiConfig(ai) && (settings.useReservoirImages !== false || settings.autoSearchOnlineImages) && (
                      <p className="text-xs text-amber-700 dark:text-amber-300">No Vision-capable model is set up, so Reservoir and online figures will be skipped. Graphs still work.</p>
                    )}
                  </fieldset>
                  <label className="flex items-start gap-2">
                    <input type="checkbox" className="mt-0.5" checked={settings.llmReview} onChange={(e) => setSettings({ ...settings, llmReview: e.target.checked })} />
                    <span>
                      <span className="font-medium">AI critic reviews every item (recommended)</span>
                      <span className="block text-xs text-app-muted">
                        Checks medical accuracy and returns compact patches; automated NBME checks + anti-repetition memory always run.
                      </span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={settings.useReservoirImages !== false}
                      onChange={(e) => setSettings({ ...settings, useReservoirImages: e.target.checked })}
                    />
                    <span>
                      <span className="font-medium">Verify Reservoir images ({reservoirPool.length} saved)</span>
                      <span className="block text-xs text-app-muted">Vision checks may incur API costs. Verified matches appear after answering. Without vision, automatic matching is skipped.</span>
                    </span>
                  </label>
                  {settings.useReservoirImages !== false && (
                    <label className="flex items-start gap-2">
                      <input type="checkbox" checked={!!settings.imagePractice}
                        onChange={e => setSettings({ ...settings, imagePractice: e.target.checked })} />
                      Image interpretation practice · allow verified clinical exhibits before writing vignettes
                    </label>
                  )}
                  <BookPicker/>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={settings.generateGraphs !== false}
                      onChange={(e) => setSettings({ ...settings, generateGraphs: e.target.checked })}
                    />
                    <span>
                      <span className="font-medium">Auto-generate medical graphs &amp; ECGs (22 SVG engines)</span>
                      <span className="block text-xs text-app-muted">P-V loops, ECGs, action potentials, JVP, lung compliance, spirograms, pathways &amp; more.</span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={settings.faExplanationFigures !== false}
                      onChange={(e) => setSettings({ ...settings, faExplanationFigures: e.target.checked })}
                    />
                    <span>
                      <span className="font-medium">Add source PDF figures to explanations</span>
                      <span className="block text-xs text-app-muted">Shows the figure from each fact&apos;s source page inside the explanation after answering.</span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={!!settings.autoSearchOnlineImages}
                      onChange={(e) => setSettings({ ...settings, autoSearchOnlineImages: e.target.checked })}
                    />
                    <span>
                      <span className="font-medium">Online explanation search + Vision AI check (Wikimedia, Wellcome &amp; Open-i)</span>
                      <span className="block text-xs text-app-muted">Searches open medical images, checks fit with Vision AI, and skips poor matches.</span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={!!settings.onlineExplanationImages}
                      onChange={(e) => setSettings({ ...settings, onlineExplanationImages: e.target.checked })}
                    />
                    <span>
                      <span className="font-medium">Search online for an explanation diagram</span>
                      <span className="block text-xs text-app-muted">Saves matching Wikimedia SVG→PNG anatomy diagrams &amp; Wellcome figures to your Reservoir as teaching figures.</span>
                    </span>
                  </label>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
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
                    <Link href="/media/" prefetch={false} className="text-xs font-medium text-app-accent hover:underline">
                      Open Media &amp; Graphs →
                    </Link>
                  </div>
                </div>
              </details>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-app-border pt-4">
            {settings.mode==="tutor" && <label className="w-full text-sm"><input type="checkbox" checked={reviewFirst} onChange={e=>setReviewFirst(e.target.checked)}/> Review Big Ideas before question 1 · {bigIdeasBrief?"saved lesson and readiness checks":"local review, no extra AI"}</label>}
            <button className={btn.primary} onClick={generate} disabled={!canGenerate || busy}>
              {phase === "blueprint"
                ? `Planning blueprint${bpProgress ? ` (${bpProgress.done}/${bpProgress.total})` : ""}…`
                : phase === "writing"
                  ? `Writing items… ${doneCount}/${slots.length || settings.count}`
                  : `Generate ${settings.count} questions`}
            </button>
            {busy && (
              <button
                className={btn.secondary}
                onClick={() => {
                  getCreateRuntime().abortCtrl?.abort();
                  setPhase(getCreateState().block ? "done" : "idle");
                }}
              >
                Stop
              </button>
            )}
            {busy && (
              <span className="text-xs font-medium tabular-nums text-app-muted">
                {Math.floor(genElapsedSec / 60)}:{String(genElapsedSec % 60).padStart(2, "0")} elapsed
                {genStatus ? ` · ${genStatus}` : ""}
              </span>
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
              {doneCount}/{slots.length} ready{failed ? ` · ${failed} failed` : ""}
              {busy ? ` · ${Math.floor(genElapsedSec / 60)}:${String(genElapsedSec % 60).padStart(2, "0")}` : ""}
            </span>
            <span className="ml-auto flex flex-wrap items-center gap-2">
              {doneCount > 0 && (
                <>
                  <button
                    type="button"
                    className={btn.secondary}
                    onClick={() => {
                      const readyIdx = slots.map((s, i) => (s.state === "done" && (s.questionIds?.length ?? 0) > 0 ? i : -1)).filter((i) => i >= 0);
                      const allOpen = readyIdx.length > 0 && readyIdx.every((i) => openSlots.has(i));
                      setOpenSlots(allOpen ? new Set() : new Set(readyIdx));
                    }}
                  >
                    {slots.some((s, i) => s.state === "done" && (s.questionIds?.length ?? 0) > 0 && !openSlots.has(i))
                      ? `View all generated (${doneCount})`
                      : "Collapse all"}
                  </button>
                  {openSlots.size > 0 && (
                    <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-app-border bg-app-bg px-2.5 py-1.5 text-xs font-medium">
                      <input
                        type="checkbox"
                        checked={revealGenAnswers}
                        onChange={(e) => setRevealGenAnswers(e.target.checked)}
                      />
                      Show answers
                    </label>
                  )}
                </>
              )}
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

          {/* Live progress bar & status strip */}
          {(() => {
            const total = Math.max(1, slots.length);
            const completedUnits = slots.reduce((acc, s) => {
              if (s.state === "done" || s.state === "error") return acc + 1;
              if (s.state === "writing") return acc + 0.55;
              if (s.state === "media") return acc + 0.35;
              if (s.state === "queued") return acc + 0.25;
              return acc + 0.05;
            }, 0);
            const pct = Math.min(100, Math.round((completedUnits / total) * 100));
            return (
              <div className="mb-4 space-y-2 rounded-lg border border-app-border bg-app-bg/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-app-text">
                    {genStatus || (phase === "done" ? "Generation complete." : "Working…")}
                  </span>
                  <span className="tabular-nums text-app-muted">{pct}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-app-border/70">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${phase === "done" && !failed ? "bg-app-good" : "bg-app-accent"}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                {cs.figureProgress && cs.figureProgress.total > 0 && (
                  <div className="space-y-1" role="status" aria-live="polite">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-app-muted">
                      <span>
                        {cs.figureProgress.done < cs.figureProgress.total
                          ? `Finding verified explanation figures in the background: ${cs.figureProgress.done}/${cs.figureProgress.total} checked`
                          : `Figures: ${cs.figureProgress.attached} of ${cs.figureProgress.total} questions got a verified figure`}
                      </span>
                      <span className="tabular-nums">{cs.figureProgress.attached} attached</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-app-border/70">
                      <div
                        className="h-full rounded-full bg-violet-500 transition-all duration-300"
                        style={{ width: `${Math.round((cs.figureProgress.done / cs.figureProgress.total) * 100)}%` }}
                      />
                    </div>
                  </div>
                )}
                {genLog.length > 0 && (
                  <details className="text-xs text-app-muted">
                    <summary className="cursor-pointer select-none font-medium hover:text-app-text">
                      Live activity log ({genLog.length} events)
                    </summary>
                    <ul className="thin-scroll mt-1.5 max-h-32 space-y-0.5 overflow-y-auto font-mono text-[11px]">
                      {genLog.map((e, idx) => (
                        <li key={idx}>
                          <span className="opacity-60">{e.t}</span> {e.msg}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            );
          })()}

          <ol className="divide-y divide-app-border rounded-lg border border-app-border">
            {slots.map((s, i) => {
              const fact = slotFact(s.plan, facts);
              const slotQs = (s.questionIds ?? []).map((id) => generatedMap[id]).filter((q): q is Question => !!q);
              const canExpand = s.state === "done" && slotQs.length > 0;
              const isOpen = openSlots.has(i);
              const toggleSlot = () => {
                if (!canExpand) return;
                setOpenSlots((prev) => {
                  const next = new Set(prev);
                  if (next.has(i)) next.delete(i);
                  else next.add(i);
                  return next;
                });
              };
              return (
                <li key={i} className="px-3 py-2 text-sm">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="w-6 text-right tabular-nums text-app-muted">{i + 1}</span>
                    <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${s.plan.granularity === "niche_pearl" || s.plan.task === "ethics" || s.plan.task === "safety" ? "bg-app-amber-soft text-app-amber" : "bg-app-accent-soft text-app-accent"}`}>
                      {s.plan.task ? TASK_SHORT[s.plan.task] : s.plan.granularity === "niche_pearl" ? "Niche" : "Core"}
                    </span>
                    <span className="rounded bg-app-bg px-1.5 py-0.5 text-[11px] text-app-muted">
                      {s.plan.style === "uworld" ? "UWorld" : step2 ? "Free 120/CMS" : "Free 120"} · {s.plan.format === "abstract" ? "drug ad set (2 Qs)" : s.plan.format}
                      {s.plan.discipline ? ` · ${s.plan.discipline}` : ""}
                    </span>
                    <button
                      type="button"
                      disabled={!canExpand}
                      onClick={toggleSlot}
                      className={`min-w-0 flex-1 truncate text-left ${canExpand ? "font-medium hover:text-app-accent" : ""}`}
                    >
                      {fact?.id.startsWith("gap_") ? s.plan.testedConcept || fact.title : fact?.title ?? s.plan.testedConcept}
                    </button>
                    {s.mediaTitle && (
                      <span className="max-w-36 truncate rounded bg-app-bg px-1.5 py-0.5 text-[11px] text-app-muted" title={`Exhibit: ${s.mediaTitle}`}>
                        {s.mediaTitle}
                      </span>
                    )}
                    {s.figure === "searching" && (
                      <span className="animate-pulse rounded bg-violet-500/10 px-1.5 py-0.5 text-[11px] text-violet-700 dark:text-violet-300" title="Finding a Vision-verified explanation figure">
                        Checking figure…
                      </span>
                    )}
                    {s.state === "planning" && <span className="animate-pulse text-xs text-app-muted">Planning…</span>}
                    {s.state === "media" && <span className="animate-pulse text-xs text-app-accent">Finding image…</span>}
                    {s.state === "queued" && <span className="text-xs text-app-muted">Queued</span>}
                    {s.state === "writing" && (
                      <span className="animate-pulse text-xs text-app-accent" title={s.statusNote}>
                        {s.statusNote ? s.statusNote.slice(0, 42) : "Writing…"}
                      </span>
                    )}
                    {s.state === "done" && (
                      <button
                        type="button"
                        onClick={toggleSlot}
                        className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium text-app-good hover:bg-app-good-soft"
                      >
                        ✓ Ready{s.repaired ? " (repaired)" : ""} {canExpand ? (isOpen ? "▾" : "▸ Preview") : ""}
                      </button>
                    )}
                    {s.state === "error" && (
                      <span className="flex items-center gap-2 text-app-bad">
                        <span className="max-w-md truncate text-xs" title={s.error}>
                          {s.error}
                        </span>
                        <button className={btn.ghost} onClick={() => retry(i)} disabled={busy}>
                          Retry
                        </button>
                      </span>
                    )}
                  </div>
                  {isOpen && slotQs.length > 0 && (
                    <div className="mt-2.5 space-y-3 rounded-lg border border-app-border/70 bg-app-bg p-3.5 text-sm">
                      {slotQs.map((q, qi) => (
                        <div key={q.id} className={qi > 0 ? "border-t border-app-border pt-3" : ""}>
                          {q.stem && <p className="whitespace-pre-line leading-relaxed text-app-text">{q.stem}</p>}
                          {q.images && q.images.length > 0 && (
                            <div className="my-2">
                              <QuestionFigures images={q.images} />
                            </div>
                          )}
                          <p className="mt-2 font-medium text-app-text">{q.leadIn}</p>
                          <ul className="mt-2 space-y-1 text-[13px]">
                            {q.choices.map((c) => {
                              const correct = revealGenAnswers && c.id === q.correctChoiceId;
                              return (
                                <li
                                  key={c.id}
                                  className={`rounded px-2 py-1 ${correct ? "bg-app-good-soft font-medium text-app-good" : "text-app-text/90"}`}
                                >
                                  <span className="mr-1.5 font-semibold">{c.id}.</span>
                                  {q.format === "arrow" && c.cells?.length ? c.cells.join(" | ") : c.text}
                                  {correct && <span className="ml-2 text-xs">✓ Correct</span>}
                                </li>
                              );
                            })}
                          </ul>
                          {revealGenAnswers && q.explanation.educationalObjective && (
                            <p className="mt-2 rounded-md border border-app-border bg-app-surface px-2.5 py-2 text-xs text-app-muted">
                              <strong className="text-app-text">Educational Objective: </strong>
                              {q.explanation.educationalObjective}
                            </p>
                          )}
                          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                            <Link
                              href={`/exam/?id=${q.blockId}&q=${q.id}`}
                              prefetch={false}
                              className="font-medium text-app-accent hover:underline"
                            >
                              Open in Exam →
                            </Link>
                            <span className="text-app-muted">{q.system}</span>
                          </div>
                        </div>
                      ))}
                    </div>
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
