"use client";
import {Finish,ReviewIdea} from "@/components/FirstAid";

import {BlockGuide} from "../ingestion/BlockGuide";
import {blockPoints} from "@/lib/readiness";
import {Primer} from "../StudyBridge";
import {economy} from "@/lib/ai/economy";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { DECK_CHANGED_EVENT, openSettings } from "@/components/AppShell";
import { Calculator } from "@/components/simulator/Calculator";
import { EhrChartView } from "@/components/simulator/EhrChartView";
import { ExamTopBar, fmtClock, type ExamTheme } from "@/components/simulator/ExamTopBar";
import { ExplanationPanel } from "@/components/simulator/ExplanationPanel";
import { HighlightArea, HL } from "@/components/simulator/Highlight";
import { LabValuesDrawer } from "@/components/simulator/LabValuesDrawer";
import { OptionList } from "@/components/simulator/OptionList";
import { QuestionFigures } from "@/components/simulator/QuestionFigures";
import { TutorPanel } from "@/components/simulator/TutorPanel";
import { WardDrawer, type WardTab } from "@/components/ward/WardDrawer";
import { UncuedGate, setUncued, uncuedEnabled } from "@/components/ward/UncuedGate";
import type { WardPersona } from "@/lib/ward/types";
import { VisualLookupDrawer } from "@/components/simulator/VisualLookupDrawer";
import { CompareView, type CompareSubject } from "@/components/media/CompareView";
import { MechanismPrompt } from "@/components/simulator/MechanismPrompt";
import { applyImageFeedback, figureConceptKey, findAndAttachReplacement } from "@/lib/media/imageActions";
import { isBlockedByFeedback } from "@/lib/media/imageFeedback";
import { getBuiltInAtlasMedia as atlasMediaById } from "@/lib/media/atlasDiagrams";
import type { ImageFeedbackReason } from "@/lib/media/imageFeedback";
import { Modal } from "@/components/ui/Modal";
import { activeAiConfig, hasKey } from "@/lib/ai/client";
import { regenerateQuestionInPlace } from "@/lib/ai/pipeline";
import { similar } from "@/lib/ai/service";
import { ensureExplanation, EXPLANATION_READY_EVENT } from "@/lib/ai/explanationQueue";
import { matchBestAtlasDiagram } from "@/lib/media/atlasDiagrams";
import { DEMO_BLOCK } from "@/lib/data/demoBlock";
import { DEMO_BLOCKS } from "@/lib/data/demoBlocks";
import { Markdown } from "@/components/ui/Markdown";
import { getAll, getOne, getQuestions, putOne, saveBlockWithQuestions } from "@/lib/db/qbankDb";
import { addCard, syncMistakeCards } from "@/lib/srs/deck";
import { blockSections, initialSectionTimers, remainingFor, sectionOfIndex, sectionRange } from "@/lib/examSections";
import { explainImported } from "@/lib/import/aiImport";
import { emptyItemState, type Block, type Highlight, type ItemState, type Question, type QuestionImage, type Session } from "@/lib/types";
import { uid } from "@/lib/util/id";
import { isRichStemBlock, splitStemBlocks } from "@/lib/util/markdown";
import { normalizeQuestionTags } from "@/lib/util/questionSearch";

const THEME_KEY = "fa-qbank:exam-theme";
const FONT_KEY = "fa-qbank:exam-font";

function readPref<T extends string | number>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    if (v == null) return fallback;
    return (typeof fallback === "number" ? Number(v) : v) as T;
  } catch {
    return fallback;
  }
}

export function ExamView() {
  const search = useSearchParams();
  const blockId = search?.get("id") ?? "";
  const startQuestion = search?.get("q") ?? "";
  const router = useRouter();
  const [guide,setGuide]=useState(false)
  const requestGuide=search?.get("ideas")==="1"


  const [block, setBlock] = useState<Block | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [theme, setTheme] = useState<ExamTheme>("prometric");
  const [fontSize, setFontSize] = useState(16);
  const [panel, setPanel] = useState<"labs" | "tutor" | "visuals" | "ward" | null>(null);
  const [replaceImageId, setReplaceImageId] = useState<string | null>(null);
  const [imageNotice, setImageNotice] = useState<{ text: string; busy?: boolean; replace?: "stem" | "explanation" } | null>(null);
  const [compareSubject, setCompareSubject] = useState<CompareSubject | null>(null);
  const [regenState, setRegenState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const [undoByQid, setUndoByQid] = useState<Record<string, Question>>({});
  const [wardTab, setWardTab] = useState<WardTab>("links");
  const [tutorPersona, setTutorPersona] = useState<WardPersona | null>(null);
  const [uncued, setUncuedState] = useState(false);
  useEffect(() => setUncuedState(uncuedEnabled()), []);
  // questions where the un-cued commitment was made (or skipped) → options shown
  const [uncuedDone, setUncuedDone] = useState<Record<string, { pr: string; dx: string; next: string }>>({});
  const [calcOpen, setCalcOpen] = useState(false);
  const [highlighter, setHighlighter] = useState(true);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [deckIds, setDeckIds] = useState<Set<string>>(new Set());
  const [drill, setDrill] = useState<{ busy: boolean; error?: string; blockId?: string; made?: number; count?: number }>({ busy: false });
  const [explainState, setExplainState] = useState<{ busy: boolean; error?: string }>({ busy: false });

  // ---------- Load ----------
  useEffect(() => {
    // Until you pick an exam theme, it follows the app's light/dark appearance
    setTheme(readPref<ExamTheme>(THEME_KEY, readPref<string>("fa-qbank:studio-theme", "light") === "dark" ? "uworld-dark" : "prometric"));
    setFontSize(readPref<number>(FONT_KEY, 16));
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        let b = await getOne("blocks", blockId);
        const demo = DEMO_BLOCKS[blockId];
        if (!b && demo) {
          await saveBlockWithQuestions(demo.block, demo.questions);
          b = demo.block;
        }
        if (!blockId) throw new Error("No block selected.");
        if (!b) throw new Error("Block not found. It may have been deleted.");
        const qs = await getQuestions(b.questionIds);
        if (!qs.length) throw new Error("This block has no questions yet.");
        let s = await getOne("sessions", blockId);
        if (!s) {
          const urlMode = new URLSearchParams(window.location.search).get("mode");
          // Self-assessments always run like the real thing: timed, no answers until the end.
          const mode = b.format === "self_assessment" ? "timed" : urlMode === "timed" || urlMode === "tutor" ? urlMode : b.settings.mode;
          s = {
            blockId,
            mode,
            status: "in_progress",
            currentIndex: 0,
            startedAt: Date.now(),
            section: 0,
            sectionsDone: 0,
            sectionRemaining: mode === "timed" ? initialSectionTimers(blockSections(b)) : undefined,
            items: {},
          };
          await putOne("sessions", s);
        }
        const cards = await getAll("cards");
        if (startQuestion) {
          const i = b.questionIds.indexOf(startQuestion);
          // While a multi-block exam is running you can only jump inside the current block.
          if (i >= 0 && (s.status === "completed" || sectionOfIndex(blockSections(b), i) === (s.section ?? 0))) s = { ...s, currentIndex: i };
        }
        if (!alive) return;
        setGuide(!b.fa && s.mode==="tutor" && b.format!=="self_assessment" && !startQuestion &&
          (requestGuide || (!!b.reviewFirst && !s.readinessSeen && !Object.keys(s.items).length)) && !!(b.readiness || blockPoints(qs).length))
        setBlock(b);
        setQuestions(qs);
        setSession(s);
        setDeckIds(new Set(cards.map((c) => c.questionId)));
      } catch (e) {
        if (alive) setLoadError((e as Error).message);
      }
    })();
    return () => {
      alive = false;
    };
  }, [blockId, startQuestion]);

  // ---------- Persist (debounced) ----------
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;
  useEffect(() => {
    if (!session) return;
    const t = window.setTimeout(() => void putOne("sessions", session), 500);
    return () => window.clearTimeout(t);
  }, [session]);
  useEffect(() => {
    const flush = () => {
      if (sessionRef.current) void putOne("sessions", sessionRef.current);
    };
    window.addEventListener("beforeunload", flush);
    return () => {
      flush();
      window.removeEventListener("beforeunload", flush);
    };
  }, []);

  const completed = session?.status === "completed";
  const sections = useMemo(() => (block ? blockSections(block) : []), [block]);
  const multi = sections.length > 1;
  const sec = Math.min(session?.section ?? 0, Math.max(0, sections.length - 1));
  const [secStart, secEnd] = useMemo(() => (completed || !sections.length ? [0, questions.length] : sectionRange(sections, sec)), [completed, sections, sec, questions.length]);
  const onBreak = !!session?.onBreak && !completed;
  const idx = Math.min(session?.currentIndex ?? 0, Math.max(0, questions.length - 1));
  const q = questions[idx];
  const item: ItemState = (q && session?.items[q.id]) || emptyItemState();
  const locked = completed || (session?.mode === "tutor" && item.submitted);
  const reveal = completed || (session?.mode === "tutor" && item.submitted);

  const patchItem = useCallback((qid: string, fn: (s: ItemState) => ItemState) => {
    setSession((s) => (s ? { ...s, items: { ...s.items, [qid]: fn(s.items[qid] ?? emptyItemState()) } } : s));
  }, []);

  const go = useCallback(
    (i: number) => {
      setSession((s) => (s ? { ...s, currentIndex: Math.max(secStart, Math.min(secEnd - 1, i)) } : s));
      document.getElementById("exam-main")?.scrollTo({ top: 0 });
    },
    [secStart, secEnd],
  );

  // ---------- End block ----------
  const endBlock = useCallback(async () => {
    const s = sessionRef.current;
    if (!s || s.status === "completed") return;
    const now = Date.now();
    const items = { ...s.items };
    for (const qq of questions) {
      const st = items[qq.id];
      if (st?.selected && !st.answeredAt) {
        items[qq.id] = {
          ...st,
          submitted: true,
          answeredAt: now,
          keySnapshot: st.keySnapshot || qq.correctChoiceId,
          questionVersion: st.questionVersion ?? qq.updatedAt ?? qq.createdAt,
        };
      }
    }
    const done: Session = { ...s, items, status: "completed", completedAt: now, currentIndex: 0 };
    setSession(done);
    await putOne("sessions", done);
    await syncMistakeCards();
    const cards = await getAll("cards");
    setDeckIds(new Set(cards.map((c) => c.questionId)));
    window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
    setConfirmEnd(false);
  }, [questions]);

  /** Multi-block exams: lock this block's answers and go to the break screen (or finish after the last block). */
  const endSection = useCallback(async () => {
    const s = sessionRef.current;
    if (!s || s.status === "completed") return;
    const cur = s.section ?? 0;
    if (cur >= sections.length - 1) return endBlock();
    const [a, b] = sectionRange(sections, cur);
    const now = Date.now();
    const items = { ...s.items };
    for (const qq of questions.slice(a, b)) {
      const st = items[qq.id];
      if (st?.selected && !st.answeredAt) {
        items[qq.id] = {
          ...st,
          submitted: true,
          answeredAt: now,
          keySnapshot: st.keySnapshot || qq.correctChoiceId,
          questionVersion: st.questionVersion ?? qq.updatedAt ?? qq.createdAt,
        };
      }
    }
    const next: Session = {
      ...s,
      items,
      section: cur + 1,
      sectionsDone: cur + 1,
      currentIndex: b,
      onBreak: true,
      breakStartedAt: now,
    };
    setSession(next);
    await putOne("sessions", next);
    setConfirmEnd(false);
    setPanel(null);
  }, [sections, questions, endBlock]);

  const resumeFromBreak = () => {
    setSession((s) => {
      if (!s) return s;
      const used = s.breakStartedAt ? Math.round((Date.now() - s.breakStartedAt) / 1000) : 0;
      return { ...s, onBreak: false, breakStartedAt: undefined, breakSecondsUsed: (s.breakSecondsUsed ?? 0) + used };
    });
  };

  // ---------- Timer ----------
  const hasSession = !!session && !guide;
  const [, forceTick] = useState(0);
  useEffect(() => {
    if (!hasSession || completed) return;
    const t = window.setInterval(() => {
      setSession((s) => {
        if (!s || s.status === "completed") return s;
        if (s.onBreak) return s; // the break clock is derived from breakStartedAt
        const cur = questions[Math.min(s.currentIndex, questions.length - 1)];
        const st = cur ? s.items[cur.id] ?? emptyItemState() : null;
        const items = cur && st && !(s.mode === "tutor" && st.submitted) ? { ...s.items, [cur.id]: { ...st, timeSpentMs: st.timeSpentMs + 1000 } } : s.items;
        if (s.mode !== "timed") return { ...s, items };
        if (s.sectionRemaining) {
          const r = [...s.sectionRemaining];
          const k = s.section ?? 0;
          r[k] = Math.max(0, (r[k] ?? 0) - 1);
          return { ...s, items, sectionRemaining: r };
        }
        return { ...s, items, remainingSeconds: Math.max(0, (s.remainingSeconds ?? 0) - 1) };
      });
      forceTick((n) => n + 1);
    }, 1000);
    return () => window.clearInterval(t);
  }, [hasSession, completed, questions]);

  const timeLeft = session && sections.length ? remainingFor(session, sections) : 0;
  useEffect(() => {
    if (session?.mode === "timed" && session.status === "in_progress" && !session.onBreak && timeLeft === 0) void (multi ? endSection() : endBlock());
  }, [session?.mode, session?.status, session?.onBreak, timeLeft, multi, endSection, endBlock]);

  // ---------- Actions ----------
  const select = (id: string) => {
    if (!q || locked) return;
    patchItem(q.id, (s) => ({ ...s, confidence:s.selected===id?s.confidence:undefined, selected: id, struck: s.struck.filter((x) => x !== id) }));
  };
  const toggleStrike = (id: string) => {
    if (!q || locked) return;
    patchItem(q.id, (s) => ({
      ...s,
      struck: s.struck.includes(id) ? s.struck.filter((x) => x !== id) : [...s.struck, id],
      selected: s.selected === id ? undefined : s.selected,
    }));
  };
  const toggleFlag = () => q && patchItem(q.id, (s) => ({ ...s, flagged: !s.flagged }));
  const setHighlights = (h: Record<string, Highlight[]>) => q && patchItem(q.id, (s) => ({ ...s, highlights: h }));

  const submitTutor = async () => {
    if (!q || !item.selected || item.submitted || session?.mode !== "tutor") return;
    patchItem(q.id, (s) => ({
      ...s,
      submitted: true,
      answeredAt: Date.now(),
      keySnapshot: s.keySnapshot || q.correctChoiceId,
      questionVersion: s.questionVersion ?? q.updatedAt ?? q.createdAt,
    }));
    if (item.selected !== q.correctChoiceId) {
      await addCard(q.id, "incorrect", item.selected);
      setDeckIds((d) => new Set(d).add(q.id));
      window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
    }
  };

  const addToDeck = async () => {
    if (!q) return;
    await addCard(q.id, item.selected && item.selected !== q.correctChoiceId ? "incorrect" : item.flagged ? "flagged" : "manual", item.selected);
    setDeckIds((d) => new Set(d).add(q.id));
    window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
  };

  const runSimilar = async (count: number, pivot?: string) => {
    if (!q) return;
    if (!hasKey()) {
      openSettings();
      return;
    }
    setDrill({ busy: true, count });
    try {
      const { items, errors } = await similar(q, { missedChoiceId: item.selected, llmReview: block?.settings.llmReview ?? true, count, pivot });
      const id = uid("blk");
      const qs: Question[] = items.flatMap((w) => w.questions.map((x) => ({ ...x, blockId: id })));
      const b: Block = {
        id,
        exam: q.exam ?? "step1",
        title: `${pivot ? "Pivot flip" : count > 1 ? "Similar" : "Drill"}: ${q.sourceFact.title}`,
        createdAt: Date.now(),
        questionIds: qs.map((x) => x.id),
        settings: { ...(block?.settings ?? DEMO_BLOCK.settings), count: qs.length, mode: "tutor" },
        kind: "drill",
      };
      await saveBlockWithQuestions(b, qs);
      setDrill({ busy: false, blockId: id, made: qs.length, error: errors.length ? `${errors.length} item(s) failed` : undefined });
    } catch (e) {
      setDrill({ busy: false, error: (e as Error).message });
    }
  };
  useEffect(() => {
    setDrill({ busy: false });
    setExplainState({ busy: false });
    setTutorPersona(null);
  }, [idx]);

  const writeExplanation = async () => {
    if (!q) return;
    if (!hasKey()) {
      openSettings();
      return;
    }
    if (q.explanationStatus === "pending") {
      // generated question whose background explanation failed: run it again now
      setExplainState({ busy: true });
      const cleared: Question = { ...q, explanationError: undefined };
      await putOne("questions", cleared);
      setQuestions((qs) => qs.map((x) => (x.id === q.id ? cleared : x)));
      const updated = await ensureExplanation(q.id);
      if (updated) setQuestions((qs) => qs.map((x) => (x.id === updated.id ? updated : x)));
      setExplainState({ busy: false, ...(updated?.explanationError ? { error: updated.explanationError } : {}) });
      return;
    }
    setExplainState({ busy: true });
    try {
      const { explanation, keyNote } = await explainImported(q);
      const updated: Question = { ...q, explanation: { ...explanation, educationalObjective: explanation.educationalObjective || q.explanation.educationalObjective }, explanationStatus: "generated", keyNote };
      await putOne("questions", updated);
      setQuestions((qs) => qs.map((x) => (x.id === q.id ? updated : x)));
      setExplainState({ busy: false });
    } catch (e) {
      setExplainState({ busy: false, error: (e as Error).message });
    }
  };

  // Question-first blocks: explanations arrive in the background. Pick them up as they're saved, and move the
  // question on screen to the front of the queue (or start it, if the app was closed while it was pending).
  useEffect(() => {
    const onReady = (e: Event) => {
      const updated = (e as CustomEvent<Question>).detail;
      if (updated?.id) setQuestions((qs) => (qs.some((x) => x.id === updated.id) ? qs.map((x) => (x.id === updated.id ? { ...x, ...updated } : x)) : qs));
    };
    window.addEventListener(EXPLANATION_READY_EVENT, onReady);
    return () => window.removeEventListener(EXPLANATION_READY_EVENT, onReady);
  }, []);
  useEffect(() => {
    if (!guide && q?.explanationStatus === "pending" && !q.explanationError && (!economy() || (reveal && item.selected && item.selected!==q.correctChoiceId))) void ensureExplanation(q.id);
  }, [guide,q?.id, q?.explanationStatus, q?.explanationError, reveal, item.selected,q?.correctChoiceId]);

  const attachFigureToQuestion = async (img: QuestionImage, replaceId?: string | null) => {
    if (!q) return;
    const existing = q.images ?? [];
    let nextImages: QuestionImage[];
    if (replaceId && existing.some((im) => im.id === replaceId)) {
      nextImages = existing.map((im) => (im.id === replaceId ? { ...img, id: replaceId } : im));
      setReplaceImageId(null);
    } else {
      if (img.mediaId && existing.some((im) => im.mediaId === img.mediaId)) return;
      nextImages = [...existing, img];
    }
    const updated: Question = { ...q, images: nextImages };
    await putOne("questions", updated);
    setQuestions((qs) => qs.map((x) => (x.id === q.id ? updated : x)));
  };

  const toggleFigurePlacement = async (imageId: string) => {
    if (!q) return;
    const nextImages = (q.images ?? []).map((im) =>
      im.id === imageId ? { ...im, placement: (im.placement ?? "stem") === "explanation" ? ("stem" as const) : ("explanation" as const) } : im,
    );
    const updated: Question = { ...q, images: nextImages };
    await putOne("questions", updated);
    setQuestions((qs) => qs.map((x) => (x.id === q.id ? updated : x)));
  };

  const removeFigureFromQuestion = async (imageId: string) => {
    if (!q) return;
    const nextImages = (q.images ?? []).filter((im) => im.id !== imageId);
    const updated: Question = { ...q, images: nextImages.length ? nextImages : undefined };
    await putOne("questions", updated);
    setQuestions((qs) => qs.map((x) => (x.id === q.id ? updated : x)));
    if (replaceImageId === imageId) setReplaceImageId(null);
  };

  const openSwapFigure = (imageId: string) => {
    setReplaceImageId(imageId);
    setPanel("visuals");
  };

  // Feedback teaches the matcher (Reservoir figures remember the verdict per concept) and fixes this question now.
  const onImageFeedback = async (imageId: string, reason: ImageFeedbackReason) => {
    if (!q) return;
    try {
      const out = await applyImageFeedback(q, imageId, reason);
      setQuestions((qs) => qs.map((x) => (x.id === out.question.id ? out.question : x)));
      if (out.action === "removed" && replaceImageId === imageId) setReplaceImageId(null);
      if (reason === "good") setImageNotice({ text: out.learned ? "Thanks. This figure will be preferred for this concept." : "Thanks for the feedback." });
      else if (out.action === "moved_to_explanation")
        setImageNotice({
          text: out.learned
            ? "Moved to the explanation. It won't be used in a question stem for this concept again."
            : "Moved to the explanation for this question.",
        });
      else
        setImageNotice({
          text: out.learned ? "Figure removed. It won't be offered for this concept again." : "Figure removed from this question.",
          replace: out.placement,
        });
    } catch (e) {
      setImageNotice({ text: `Couldn't save that: ${(e as Error).message}` });
    }
  };

  const replaceFigure = async (placement: "stem" | "explanation") => {
    if (!q) return;
    setImageNotice({ text: "Looking for a verified replacement…", busy: true });
    try {
      const r = await findAndAttachReplacement(q, placement, { onStatus: (m) => setImageNotice({ text: m, busy: true }) });
      if (r.attached) {
        const updated = r.attached.question;
        setQuestions((qs) => qs.map((x) => (x.id === updated.id ? updated : x)));
        setImageNotice({ text: `Added “${r.attached.media.title.slice(0, 70)}” (checked by Vision AI).` });
        return;
      }
      setImageNotice({ text: `${r.reason ?? "No verified replacement found."} Opening Visual Lookup so you can choose one.` });
      setReplaceImageId(null);
      setPanel("visuals");
    } catch (e) {
      setImageNotice({ text: `Replacement search failed: ${(e as Error).message}` });
    }
  };

  const openCompare = async (imageId: string) => {
    const im = q?.images?.find((x) => x.id === imageId);
    if (!im) return;
    if (im.mediaId) {
      const m = (await getOne("media", im.mediaId).catch(() => undefined)) ?? atlasMediaById(im.mediaId);
      if (m?.dataUrl) setCompareSubject({ title: im.caption || m.title, matchText: [m.title, m.description].filter(Boolean).join(" "), dataUrl: m.dataUrl, kind: m.kind, system: m.system, tags: m.tags, mediaId: m.id });
    } else if (im.assetId) {
      const a = await getOne("assets", im.assetId).catch(() => undefined);
      if (a?.dataUrl) setCompareSubject({ title: im.caption || "Exhibit", dataUrl: a.dataUrl, system: q?.system });
    }
  };

  useEffect(() => {
    if (!imageNotice || imageNotice.busy || imageNotice.replace) return;
    const t = setTimeout(() => setImageNotice(null), 7000);
    return () => clearTimeout(t);
  }, [imageNotice]);

  const regenerateCurrentQuestion = async (issueNote?: string) => {
    if (!q || regenState.busy) return;
    if (!hasKey()) {
      openSettings();
      return;
    }
    setRegenState({ busy: true });
    try {
      const prev = q;
      const rewritten = await regenerateQuestionInPlace(activeAiConfig(), q, { issueNote });
      // Ensure high-confidence Built-In Atlas explanation diagram attaches if none present
      const hasExplFig = (rewritten.images ?? []).some((im) => im.placement === "explanation");
      let finalQ = rewritten;
      if (!hasExplFig) {
        const atlasHit = matchBestAtlasDiagram({
          title: rewritten.explanation.faFactTag || rewritten.sourceFact.title,
          fact: [rewritten.sourceFact.fact, rewritten.explanation.educationalObjective].filter(Boolean).join(" "),
          system: rewritten.system,
          purpose: "explanation",
        });
        // Respect learner feedback: an atlas figure rejected for this concept is not re-attached.
        const savedAtlas = atlasHit ? await getOne("media", atlasHit.id).catch(() => undefined) : undefined;
        if (atlasHit && !(savedAtlas && isBlockedByFeedback(savedAtlas, figureConceptKey(rewritten), "explanation"))) {
          finalQ = {
            ...rewritten,
            images: [
              ...(rewritten.images ?? []),
              {
                id: uid("fig"),
                mediaId: atlasHit.id,
                ...(atlasHit.graphSpec ? { graphSpec: atlasHit.graphSpec } : {}),
                caption: atlasHit.title,
                sourceRef: "Built-In High-Yield Visual Atlas",
                placement: "explanation",
              },
            ],
          };
        }
      }
      const finalStamped: Question = {
        ...finalQ,
        updatedAt: Date.now(),
        version: (prev.version ?? 1) + 1,
      };
      setUndoByQid((u) => ({ ...u, [q.id]: prev }));
      await putOne("questions", finalStamped);
      setQuestions((qs) => qs.map((x) => (x.id === q.id ? finalStamped : x)));
      // Preserve historical answer key on any completed session item; in active tutor mode reset so user can retry the fixed item
      if (session && session.mode === "tutor" && session.status !== "completed") {
        patchItem(q.id, () => emptyItemState());
      } else if (session?.items[q.id]?.selected && !session.items[q.id]?.keySnapshot) {
        patchItem(q.id, (st) => ({
          ...st,
          keySnapshot: prev.correctChoiceId,
          questionVersion: st.questionVersion ?? prev.updatedAt ?? prev.createdAt,
        }));
      }
      setRegenState({ busy: false });
    } catch (e) {
      setRegenState({ busy: false, error: (e as Error).message });
    }
  };

  const quickEditCurrentQuestion = async (updated: Question) => {
    if (!q) return;
    const prev = q;
    const stamped: Question = {
      ...updated,
      updatedAt: Date.now(),
      version: (prev.version ?? 1) + 1,
    };
    setUndoByQid((u) => ({ ...u, [q.id]: prev }));
    // Freeze original answer key on any already-recorded attempt before saving the edited key
    if (session?.items[q.id]?.selected && !session.items[q.id]?.keySnapshot) {
      patchItem(q.id, (st) => ({
        ...st,
        keySnapshot: prev.correctChoiceId,
        questionVersion: st.questionVersion ?? prev.updatedAt ?? prev.createdAt,
      }));
    }
    await putOne("questions", stamped);
    setQuestions((qs) => qs.map((x) => (x.id === q.id ? stamped : x)));
  };

  const undoCurrentQuestion = async () => {
    if (!q) return;
    const prev = undoByQid[q.id];
    if (!prev) return;
    const restored: Question = { ...prev, updatedAt: Date.now() };
    await putOne("questions", restored);
    setQuestions((qs) => qs.map((x) => (x.id === q.id ? restored : x)));
    setUndoByQid((u) => {
      const next = { ...u };
      delete next[q.id];
      return next;
    });
  };

  const removeCurrentQuestionFromBlock = async () => {
    if (!q || !block || !session) return;
    const remainingIds = block.questionIds.filter((id) => id !== q.id);
    const updatedSections = block.sections
      ?.map((sec) => ({ ...sec, questionIds: sec.questionIds.filter((id) => id !== q.id) }))
      .filter((sec) => sec.questionIds.length > 0);
    const nextBlock: Block = {
      ...block,
      questionIds: remainingIds,
      updatedAt: Date.now(),
      ...(updatedSections ? { sections: updatedSections } : {}),
    };
    await putOne("blocks", nextBlock);
    setBlock(nextBlock);
    const nextQs = questions.filter((x) => x.id !== q.id);
    setQuestions(nextQs);
    if (nextQs.length === 0) {
      router.push("/library/");
      return;
    }
    const nextIdx = Math.min(session.currentIndex, nextQs.length - 1);
    const nextItems = { ...session.items };
    delete nextItems[q.id];
    const nextSession: Session = { ...session, currentIndex: nextIdx, items: nextItems };
    setSession(nextSession);
    await putOne("sessions", nextSession);
  };

  const updateQuestionTags = async (tags: string[]) => {
    if (!q) return;
    const norm = normalizeQuestionTags(tags);
    const updated: Question = { ...q, tags: norm.length ? norm : undefined };
    await putOne("questions", updated);
    setQuestions((qs) => qs.map((x) => (x.id === q.id ? updated : x)));
  };

  const uncuedActive = !!(q && uncued && session?.mode === "tutor" && !completed && !item.submitted && !uncuedDone[q.id]);

  // ---------- Keyboard ----------
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyHandlerRef.current = (e: KeyboardEvent) => {
    if(guide)return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    if (e.metaKey || e.ctrlKey || e.altKey || !q) return;
    const k = e.key.toUpperCase();
    if (onBreak) return;
    if (!uncuedActive && /^[A-J]$/.test(k) && q.choices.some((c) => c.id === k)) {
      select(k);
      e.preventDefault();
    } else if (e.key === "ArrowRight" || k === "N") go(idx + 1);
    else if (e.key === "ArrowLeft" || k === "P") go(idx - 1);
    else if (!uncuedActive && e.key === "Enter" && session?.mode === "tutor") void submitTutor();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {if (!document.querySelector('[aria-label="Bedside history"]')) keyHandlerRef.current(e)};
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const score = useMemo(() => {
    if (!session) return { answered: 0, correct: 0 };
    let answered = 0;
    let correct = 0;
    for (const qq of questions) {
      const st = session.items[qq.id];
      if (!st?.answeredAt) continue;
      answered++;
      if (st.selected === qq.correctChoiceId) correct++;
    }
    return { answered, correct };
  }, [session, questions]);

  if (loadError) {
    return (
      <div className="grid min-h-screen place-items-center p-6 text-center">
        <div>
          <p className="text-lg font-semibold">{loadError}</p>
          <Link href="/library/" prefetch={false} className="mt-3 inline-block text-app-accent underline">
            Back to library
          </Link>
        </div>
      </div>
    );
  }
  if (!session || !block || !q) return <div className="grid min-h-screen place-items-center text-app-muted">Loading block…</div>;

  if(guide && session.mode==="tutor" && block.format!=="self_assessment"){
    const ready=session.readyIds??block.readiness?.readinessChecks.filter(c=>c.checked).map(c=>c.id)??[]
    return <BlockGuide key={blockId} block={block} questions={questions} ready={ready}
      saveLesson={async readiness=>{
        const latest=await getOne("blocks",block.id)
        if(!latest)throw Error("Block no longer exists")
        const updated={...latest,readiness,updatedAt:Date.now()}
        await putOne("blocks",updated)
        setBlock(updated)
        setSession(s=>s?{...s,readyIds:[]}:s)
      }}
      toggle={id=>setSession({...session,readyIds:ready.includes(id)?ready.filter(x=>x!==id):[...ready,id]})}
      start={()=>{
        const next={...session,readinessSeen:true,startedAt:!session.readinessSeen && !Object.keys(session.items).length?Date.now():session.startedAt}
        setSession(next)
        setGuide(false)
        if(requestGuide){
          const url=new URL(window.location.href)
          url.searchParams.delete("ideas")
          window.history.replaceState(null,"",url)
        }
        void putOne("sessions",next)
      }}/>
  }

  const elapsed = Math.floor((Date.now() - session.startedAt) / 1000);
  const totalTimeSec = Math.round(Object.values(session.items).reduce((s, it) => s + it.timeSpentMs, 0) / 1000);
  const clock =
    completed ? fmtClock(totalTimeSec) : session.mode === "timed" ? fmtClock(timeLeft) : fmtClock(Math.round((item.timeSpentMs ?? 0) / 1000));
  const clockLabel = completed
    ? "Total time"
    : session.mode === "timed"
      ? multi ? `Block ${sec + 1} of ${sections.length} time remaining` : "Block time remaining"
      : `Item time · block ${fmtClock(elapsed)}`;
  const unanswered = questions.slice(secStart, secEnd).filter((qq) => !session.items[qq.id]?.selected).length;
  const lastSection = sec >= sections.length - 1;
  const breakUsed = session.breakStartedAt ? Math.round((Date.now() - session.breakStartedAt) / 1000) : 0;

  return (
    <div
      data-exam-theme={theme}
      className="flex h-[100dvh] flex-col bg-ex-bg text-ex-text"
      style={{ "--ex-size": `${fontSize}px` } as CSSProperties}
    >
      <ExamTopBar
        index={idx - secStart}
        total={secEnd - secStart}
        flagged={item.flagged}
        onFlag={toggleFlag}
        clock={clock}
        clockLabel={clockLabel}
        clockWarn={session.mode === "timed" && !completed && timeLeft < 60}
        theme={theme}
        onTheme={(t) => {
          setTheme(t);
          try {
            localStorage.setItem(THEME_KEY, t);
          } catch {
            /* ignore */
          }
        }}
        onLabs={() => setPanel((p) => (p === "labs" ? null : "labs"))}
        labsOpen={panel === "labs"}
        onTutor={() => {
          setTutorPersona(null);
          setPanel((p) => (p === "tutor" ? null : "tutor"));
        }}
        tutorOpen={panel === "tutor"}
        onWard={() => setPanel((p) => (p === "ward" ? null : "ward"))}
        wardOpen={panel === "ward"}
        uncued={uncued}
        onUncued={
          session.mode === "tutor" && !completed
            ? () => {
                setUncued(!uncued);
                setUncuedState(!uncued);
              }
            : undefined
        }
        onVisuals={() => setPanel((p) => (p === "visuals" ? null : "visuals"))}
        visualsOpen={panel === "visuals"}
        onCalc={() => setCalcOpen((v) => !v)}
        fontSize={fontSize}
        onFont={(n) => {
          setFontSize(n);
          try {
            localStorage.setItem(FONT_KEY, String(n));
          } catch {
            /* ignore */
          }
        }}
        highlighter={highlighter}
        onHighlighter={() => setHighlighter((v) => !v)}
        modeLabel={`${block.title} · ${completed ? "Review" : block.format === "self_assessment" ? "Self-assessment" : session.mode === "tutor" ? "Tutor" : "Timed"}`}
      />

      <div className="relative flex min-h-0 flex-1">
        {/* Question navigator */}
        <nav className="thin-scroll w-12 shrink-0 overflow-y-auto sm:w-[76px] border-r border-ex-border bg-ex-nav py-1 text-ex-nav-text" aria-label="Questions">
          {questions.map((qq, i) => {
            if (i < secStart || i >= secEnd) return null;
            const st = session.items[qq.id];
            const header = completed && multi && sections.some((_, k) => sectionRange(sections, k)[0] === i) ? (
              <div key={`h${i}`} className="mt-1 px-2 pt-1 text-[10px] font-bold uppercase tracking-wide opacity-70">B{sectionOfIndex(sections, i) + 1}</div>
            ) : null;
            const isCur = i === idx;
            const showResult = completed || (session.mode === "tutor" && st?.submitted);
            const right = st?.selected === qq.correctChoiceId;
            return [
              header,
              <button
                key={qq.id}
                onClick={() => go(i)}
                className={`flex w-full items-center justify-between px-2.5 py-1.5 text-sm tabular-nums ${isCur ? "bg-ex-nav-active font-bold text-white" : "hover:bg-black/5"}`}
                aria-current={isCur ? "true" : undefined}
                title={st?.selected ? "Answered" : "Unanswered"}
              >
                <span className="flex items-center gap-1">
                  {!st?.selected && !isCur && <span className="h-1.5 w-1.5 rounded-full bg-sky-500" aria-hidden />}
                  {completed ? i + 1 : i - secStart + 1}
                </span>
                <span className="flex items-center gap-0.5 text-xs">
                  {st?.flagged && <span className="text-red-500">⚑</span>}
                  {showResult && st?.selected && <span className={right ? "text-green-500" : "text-red-500"}>{right ? "✓" : "✗"}</span>}
                  {showResult && !st?.selected && completed && <span className="text-ex-muted">–</span>}
                </span>
              </button>,
            ];
          })}
        </nav>

        {/* Question */}
        <main id="exam-main" className="thin-scroll min-w-0 flex-1 overflow-y-auto">

            {block.focus?.mode==="read" && !reveal && <p className="m-3 border-l-2 px-3 text-sm">Read the lead-in first. Highlight the qualifier that changes your answer before choosing.</p>}
            {completed && block.focus && <Link className="m-3 inline-block rounded bg-ex-bar px-3 py-2 text-ex-bar-text" href={"/focus/?after="+encodeURIComponent(block.id)}>Continue to case, recall & reassessment →</Link>}
            {(!block.fa||completed) && session.mode==="tutor" && (block.readiness || questions.some(x=>x.sourceFact.fact || x.explanation.educationalObjective)) && <button className="mx-3 mt-3 rounded border border-ex-border px-3 py-2 text-sm font-semibold" onClick={()=>setGuide(true)}>Block Big Ideas · Review concepts</button>}
            {session.mode==="tutor" && !reveal && <Primer key={q.id} q={q}/>}
          {completed && block.fa && <Finish block={block} session={session} questions={questions}/>}
          {completed && idx === 0 && (
            <div className="mx-auto mt-4 max-w-4xl rounded-md border border-ex-border bg-ex-panel px-5 py-3 text-sm">
              <strong>{multi ? "Exam complete." : "Block complete."}</strong> Score {score.correct}/{questions.length} ({Math.round((score.correct / questions.length) * 100)}%) · {questions.length - score.answered} omitted · total time {fmtClock(totalTimeSec)}. Missed questions were added to your review deck.{" "}
              <Link href={`/report/?id=${encodeURIComponent(block.id)}`} prefetch={false} className="font-semibold underline">
                Open score report →
              </Link>
            </div>
          )}
          <div className={q.stimulus ? "lg:grid lg:grid-cols-2" : ""}>
          {q.stimulus && (
            <section className="thin-scroll border-b border-ex-border bg-ex-panel px-4 py-4 sm:px-6 lg:sticky lg:top-0 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:border-b-0 lg:border-r" aria-label="Linked item set stimulus">
              <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-ex-muted">
                <span className="rounded bg-ex-bar px-1.5 py-0.5 text-ex-bar-text">{q.stimulus.kind === "drug_ad" ? "Drug advertisement" : "Research abstract"}</span>
                {q.setIndex && q.setSize ? <span>Item {q.setIndex} of {q.setSize} in this set</span> : null}
              </div>
              <h2 className="mb-3 text-lg font-bold">{q.stimulus.title}</h2>
              <Markdown text={q.stimulus.markdown} className="text-[14px]" />
            </section>
          )}
          <div className={`exam-stem mx-auto px-3 py-4 sm:px-6 sm:py-6 ${q.stimulus ? "max-w-3xl" : "max-w-4xl"}`}>
            {q.msra && (
              <div className="mb-4 rounded-md border border-ex-border bg-ex-panel px-3.5 py-2.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded bg-ex-bar px-1.5 py-0.5 font-bold text-ex-bar-text">
                    {q.msra.format === "EMQ" ? "MSRA CPS · EMQ" : "MSRA CPS · SBA"}
                  </span>
                  <span className="font-bold text-sm text-ex-text">{q.msra.header}</span>
                  {q.msra.format === "EMQ" && q.setSize && q.setIndex != null && (
                    <span className="rounded bg-sky-500/15 px-2 py-0.5 font-semibold text-sky-700 dark:text-sky-300">
                      Case {q.setIndex + 1} of {q.setSize}
                    </span>
                  )}
                  <span className="ml-auto text-[11px] text-ex-muted">
                    {q.msra.topicArea} · {q.msra.domain}
                  </span>
                </div>
                {q.msra.format === "EMQ" && q.msra.instruction && (
                  <p className="mt-1.5 text-xs italic text-ex-muted">{q.msra.instruction}</p>
                )}
              </div>
            )}
            <HighlightArea highlights={item.highlights} onChange={setHighlights} enabled={highlighter}>
              {q.stem &&
                splitStemBlocks(q.stem).map((p, i) =>
                  isRichStemBlock(p) ? (
                    <div key={`${q.id}-${i}`} className="mb-4">
                      <Markdown text={p} />
                    </div>
                  ) : (
                    <p key={`${q.id}-${i}`} className="mb-4">
                      <HL unit={`stem:${i}`} text={p} />
                    </p>
                  ),
                )}
              {q.images && q.images.length > 0 && (
                <QuestionFigures
                  images={q.images}
                  editable={reveal}
                  onSwap={openSwapFigure}
                  onTogglePlacement={(id) => void toggleFigurePlacement(id)}
                  onRemove={(id) => void removeFigureFromQuestion(id)}
                  onFeedback={(id, reason) => void onImageFeedback(id, reason)}
                  onCompare={(id) => void openCompare(id)}
                />
              )}
              {q.ehrTabs && q.ehrTabs.length > 0 && (
                <div className="mb-4">
                  <EhrChartView tabs={q.ehrTabs} qid={q.id} />
                </div>
              )}
              <p className="mb-4 font-semibold">
                <HL unit="leadin" text={q.leadIn} />
              </p>
            </HighlightArea>
            {uncuedActive ? (
              <UncuedGate key={q.id} q={q} onReveal={(c) => setUncuedDone((m) => ({ ...m, [q.id]: c }))} />
            ) : (
              <>
                {uncuedDone[q.id]?.dx && (
                  <div className="mb-3 rounded-md border border-ex-border bg-ex-panel px-3 py-2 text-xs">
                    <strong>Your un-cued call:</strong> {uncuedDone[q.id].pr} → <strong>{uncuedDone[q.id].dx}</strong>
                    {uncuedDone[q.id].next ? ` · next: ${uncuedDone[q.id].next}` : ""}
                  </div>
                )}
                <OptionList q={q} selected={item.selected} struck={item.struck} locked={locked} reveal={reveal} onSelect={select} onToggleStrike={toggleStrike} />
            {!locked && item.selected && <div className="mx-3 mt-3 flex flex-wrap items-center gap-2 text-sm"><span>Confidence (optional)</span>{(["low","medium","high"] as const).map(c=><button key={c} className={"rounded border border-ex-border px-3 py-2 capitalize "+(item.confidence===c?"bg-ex-bar text-ex-bar-text":"")} aria-pressed={item.confidence===c} onClick={()=>patchItem(q.id,s=>({...s,confidence:s.confidence===c?undefined:c}))}>{c}</button>)}</div>}
              </>
            )}

            {reveal && block.fa && <ReviewIdea key={q.id} q={q} item={item} update={patch=>patchItem(q.id,s=>({...s,...patch,feedbackAt:Date.now()}))}/>}
            {reveal && <MechanismPrompt key={`mech-${q.id}`} q={q} />}
            {reveal && (
              <ExplanationPanel
                key={q.id}
                blockId={blockId}
                q={q}
                selected={item.selected}
                missReason={item.missReason}
                onSetMissReason={(r) => patchItem(q.id, (s) => ({ ...s, missReason: s.missReason === r ? undefined : r }))}
                inDeck={deckIds.has(q.id)}
                onAddToDeck={addToDeck}
                onSimilar={(n, pivot) => void runSimilar(n, pivot)}
                similarState={drill}
                onOpenTutor={() => {
                  setTutorPersona(null);
                  setPanel("tutor");
                }}
                onOpenWard={(t) => {
                  setWardTab(t);
                  setPanel("ward");
                }}
                onOpenPersona={(p) => {
                  setTutorPersona(p);
                  setPanel("tutor");
                }}
                onOpenVisuals={() => {
                  setReplaceImageId(null);
                  setPanel("visuals");
                }}
                onSwapImage={openSwapFigure}
                onToggleImagePlacement={(id) => void toggleFigurePlacement(id)}
                onRemoveImage={(id) => void removeFigureFromQuestion(id)}
                onImageFeedback={(id, reason) => void onImageFeedback(id, reason)}
                onCompareImage={(id) => void openCompare(id)}
                onRegenerate={(issue) => void regenerateCurrentQuestion(issue)}
                regenState={regenState}
                canUndoEdit={!!undoByQid[q.id]}
                onUndoEdit={() => void undoCurrentQuestion()}
                onQuickEdit={quickEditCurrentQuestion}
                onRemoveQuestion={block.kind !== "demo" ? () => void removeCurrentQuestionFromBlock() : undefined}
                onUpdateTags={(tags) => void updateQuestionTags(tags)}
                onExplain={() => void writeExplanation()}
                explainState={explainState}
              />
            )}
          </div>
          </div>
        </main>

        <LabValuesDrawer open={panel === "labs"} onClose={() => setPanel(null)} />
        {panel === "tutor" && (
          <TutorPanel
            key={tutorPersona ?? "tutor"}
            initialPersona={tutorPersona}
            q={q}
            phase={reveal ? "post" : "pre"}
            selected={item.selected}
            struck={item.struck}
            locked={session.mode === "timed" && !completed ? "The tutor is off during a timed block, like the real exam. It unlocks for every question once you end the block — or use Tutor mode to get guided reasoning while you answer." : undefined}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === "ward" && (
          <WardDrawer
            key={q.id}
            q={q}
            tab={wardTab}
            onTab={setWardTab}
            locked={
              session.mode === "timed" && !completed
                ? "Ward drills unlock when you end the block (or use Tutor mode) — the real exam has no ward."
                : !reveal
                  ? "Ward drills open once you've answered this question — they'd give the answer away. (Try Un-cued mode in the top bar to commit a problem representation first.)"
                  : undefined
            }
            onClose={() => setPanel(null)}
          />
        )}
        {panel === "visuals" && (
          <VisualLookupDrawer
            q={q}
            reveal={reveal}
            replaceImageId={replaceImageId}
            onClearReplace={() => setReplaceImageId(null)}
            locked={
              session.mode === "timed" && !completed
                ? "Visual lookup is locked during an active timed block, just like the real exam. End the block to browse your Media Reservoir and online medical figures — or use Tutor mode."
                : undefined
            }
            onAttach={attachFigureToQuestion}
            onClose={() => {
              setReplaceImageId(null);
              setPanel(null);
            }}
          />
        )}
        {imageNotice && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-[65] flex justify-center px-3">
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-auto flex w-full max-w-xl flex-wrap items-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-sm text-white shadow-xl"
            >
              {imageNotice.busy && <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden />}
              <span className="min-w-[12rem] flex-1">{imageNotice.text}</span>
              {imageNotice.replace && (
                <button
                  type="button"
                  className="min-h-9 rounded bg-white px-3 py-1 font-semibold text-slate-900"
                  onClick={() => void replaceFigure(imageNotice.replace!)}
                >
                  Find a better figure
                </button>
              )}
              {!imageNotice.busy && (
                <button type="button" className="min-h-9 rounded px-2 hover:bg-white/15" onClick={() => setImageNotice(null)} aria-label="Dismiss">
                  ✕
                </button>
              )}
            </div>
          </div>
        )}
        {compareSubject && <CompareView subject={compareSubject} onClose={() => setCompareSubject(null)} />}
      </div>

      {/* Bottom bar */}
      <footer className="pb-safe flex min-h-14 shrink-0 items-center gap-1 overflow-x-auto bg-ex-bar px-2 py-1.5 text-ex-bar-text sm:gap-2 sm:px-4">
        <button className="rounded px-4 py-1.5 text-sm font-semibold hover:bg-white/10 disabled:opacity-40" onClick={() => go(idx - 1)} disabled={idx <= secStart}>
          ◀<span className="hidden sm:inline"> Previous</span>
        </button>
        <button className="rounded px-4 py-1.5 text-sm font-semibold hover:bg-white/10 disabled:opacity-40" onClick={() => go(idx + 1)} disabled={idx >= secEnd - 1}>
          <span className="hidden sm:inline">Next </span>▶
        </button>
        {session.mode === "tutor" && !completed && !item.submitted && (
          <button className="ml-2 rounded bg-white px-5 py-1.5 text-sm font-bold text-ex-bar disabled:opacity-40" onClick={() => void submitTutor()} disabled={!item.selected}>
            Submit
          </button>
        )}
        <div className="flex-1" />
        {completed ? (
          <>
            <span className="text-sm opacity-80">
              {score.correct}/{questions.length} correct
            </span>
            <button className="rounded px-4 py-1.5 text-sm font-semibold hover:bg-white/10" onClick={() => router.push(`/report/?id=${encodeURIComponent(block.id)}`)}>
              Score report
            </button>
            <button className="hidden rounded px-4 py-1.5 text-sm font-semibold hover:bg-white/10 sm:block" onClick={() => router.push("/library/")}>
              Library
            </button>
            <button className="rounded px-4 py-1.5 text-sm font-semibold hover:bg-white/10" onClick={() => router.push("/review/")}>
              Review deck
            </button>
          </>
        ) : (
          <>
            <button className="hidden rounded px-4 py-1.5 text-sm font-semibold hover:bg-white/10 sm:block" onClick={() => router.push("/library/")} title="Progress is saved; resume from the Library">
              Suspend
            </button>
            <button className="whitespace-nowrap rounded border border-white/40 px-3 py-1.5 text-sm font-semibold hover:bg-white/10 sm:px-4" onClick={() => setConfirmEnd(true)}>
              {multi && !lastSection ? `End Block ${sec + 1}` : multi ? "End Exam" : "End Block"}
            </button>
          </>
        )}
      </footer>

      <Calculator open={calcOpen} onClose={() => setCalcOpen(false)} />
      {onBreak && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-ex-bg p-6 text-ex-text" role="dialog" aria-label="Break">
          <div className="w-full max-w-lg rounded-lg border border-ex-border bg-ex-panel p-6 text-center shadow-lg">
            <div className="text-xs font-bold uppercase tracking-wide text-ex-muted">
              Block {sec} of {sections.length} complete
            </div>
            <h2 className="mt-2 text-2xl font-bold">Break</h2>
            <p className="mt-3 text-5xl font-bold tabular-nums">{fmtClock(breakUsed)}</p>
            <p className="mt-2 text-sm text-ex-muted">
              {block.breakMinutes ? (
                <>
                  Break pool remaining:{" "}
                  <strong>{fmtClock(Math.max(0, block.breakMinutes * 60 - ((session.breakSecondsUsed ?? 0) + breakUsed)))}</strong> of{" "}
                  {block.breakMinutes} min ·{" "}
                </>
              ) : null}
              Total break used: {fmtClock((session.breakSecondsUsed ?? 0) + breakUsed)}. The next block&apos;s clock starts when you continue.
            </p>
            <p className="mt-1 text-sm text-ex-muted">
              Next: {sections[sec]?.title ?? `Block ${sec + 1}`} · {sections[sec]?.questionIds.length ?? 0} questions · {sections[sec]?.minutes ?? 0} min
            </p>
            <div className="mt-5 flex justify-center gap-2">
              <button className="rounded border border-ex-border px-4 py-2 text-sm font-semibold" onClick={() => router.push("/library/")}>
                Suspend
              </button>
              <button className="rounded bg-ex-bar px-5 py-2 text-sm font-bold text-ex-bar-text" onClick={resumeFromBreak}>
                Start block {sec + 1}
              </button>
            </div>
          </div>
        </div>
      )}
      <Modal open={confirmEnd} onClose={() => setConfirmEnd(false)} title={multi && !lastSection ? `End block ${sec + 1}?` : multi ? "End exam?" : "End block?"} width="max-w-md">
        <p className="text-sm">
          {unanswered > 0 ? `${unanswered} question(s) in this block are unanswered. ` : ""}
          {multi && !lastSection
            ? "Ending this block locks its answers — you can't come back to it. You'll get a break screen, then the next block. Answers stay hidden until the whole exam is done."
            : "Ending locks your answers and opens review with all explanations and the score report. Missed questions go to your FSRS review deck."}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="rounded-lg border border-app-border px-4 py-2 text-sm" onClick={() => setConfirmEnd(false)}>
            Keep working
          </button>
          <button className="rounded-lg bg-app-accent px-4 py-2 text-sm font-semibold text-white" onClick={() => void (multi ? endSection() : endBlock())}>
            {multi && !lastSection ? `End block ${sec + 1}` : multi ? "End exam" : "End block"}
          </button>
        </div>
      </Modal>
    </div>
  );
}
