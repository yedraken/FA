"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { DECK_CHANGED_EVENT, openSettings } from "@/components/AppShell";
import { FlashcardMaker, type FlashcardSourceMeta } from "@/components/notes/FlashcardMaker";
import { btn, card, input } from "@/components/ui/buttons";
import { Markdown } from "@/components/ui/Markdown";
import { hasKey, imageReaderConfig, tutorAiConfig, useAiSettings } from "@/lib/ai/client";
import { modelSupportsVision, type ChatMessage, type ImagePart } from "@/lib/ai/providers";
import { makeFlashcards, makePdfChunkFlashcards, makeTutorSessionFlashcards, pdfPageTutorReply, type DraftFlashcard } from "@/lib/ai/service";
import { useExam } from "@/lib/exam";
import { examFocusForExam } from "@/lib/flashcards/medicalPipeline";
import { useGuidelineStyle } from "@/lib/guidelines";
import {
  NOTES_CHANGED_EVENT,
  allFlashcards,
  createNote,
  deleteNote,
  notesForPdfDoc,
  titleFrom,
  updateNote,
} from "@/lib/notes";
import {
  PDF_HIGHLIGHTS_CHANGED_EVENT,
  deletePdfHighlight,
  listHighlightsForDoc,
  updatePdfHighlight,
} from "@/lib/pdf/pdfHighlights";
import { renderPagePng } from "@/lib/pdf/pdfProcessor";
import { loadPageTutorChat, savePageTutorChat, type PageChatMsg } from "@/lib/pdf/pageTutor";
import { PDF_HIGHLIGHT_COLORS, type FlashcardDeck, type Note, type PdfDoc, type PdfHighlight, type PdfHighlightColor } from "@/lib/types";

export type StudyDrawerTab = "notes" | "highlights" | "tutor";

/** Module-level cache so switching tabs mid-request never discards a Socratic tutor reply (chats are also saved per page). */
const PDF_TUTOR_THREAD_CACHE: Record<string, PageChatMsg[]> = {};

const TUTOR_STARTERS = [
  { label: "Core mechanism & bedside", prompt: "Give me the crisp high-yield mechanism on this page, how it shows up clinically on the wards, and the #1 discriminator tested on exams." },
  { label: "Quiz me Socratic-style", prompt: "Quiz me Socratic-style on the highest-yield concept on this page — ask me one focused question at a time and wait for my reasoning." },
  { label: "Break down table/diagram", prompt: "Break down the table, pathway, or diagram on this page into the key rows/comparisons I actually need to remember for exams." },
  { label: "Exam traps & mimics", prompt: "What are the classic exam traps, look-alike mimics, and second-order twists tested from this exact page?" },
  { label: "Mechanism → clinic", prompt: "Walk me step-by-step from the underlying pathophysiology/pharmacology on this page to how a patient presents and how it is treated." },
];

const COLOR_BY_ID = Object.fromEntries(PDF_HIGHLIGHT_COLORS.map((c) => [c.id, c])) as Record<
  PdfHighlightColor,
  (typeof PDF_HIGHLIGHT_COLORS)[number]
>;

export function PdfStudyDrawer({
  doc,
  pdf,
  page,
  printedPageNum,
  chapterTitle,
  pageText,
  pageQualityPoor,
  initialTab,
  tutorRequest,
  selectedHighlightId,
  onSelectHighlightId,
  onGenerateFromHighlights,
  onJumpToPage,
  onClose,
}: {
  doc: Omit<PdfDoc, "blob">;
  pdf: PDFDocumentProxy | null;
  page: number;
  printedPageNum: number;
  chapterTitle: string;
  pageText: string;
  pageQualityPoor: boolean;
  initialTab: StudyDrawerTab;
  /** Text picked on the page to ask the tutor about: opens the tutor with a question about it ready to send */
  tutorRequest?: { id: number; text: string } | null;
  selectedHighlightId?: string | null;
  onSelectHighlightId?: (id: string | null) => void;
  onGenerateFromHighlights?: (color: PdfHighlightColor | "all") => void;
  onJumpToPage: (p: number) => void;
  onClose: () => void;
}) {
  const ai = useAiSettings();
  const exam = useExam();
  const guidelineRegion = useGuidelineStyle();
  const keyed = hasKey(ai);
  const tutorCfg = tutorAiConfig(ai);
  const canVision = (keyed && modelSupportsVision(tutorCfg.provider, tutorCfg.model)) || !!imageReaderConfig(ai);

  const [tab, setTab] = useState<StudyDrawerTab>(initialTab);
  const [cardsBusy, setCardsBusy] = useState<string | null>(null);
  useEffect(() => setTab(initialTab), [initialTab]);

  // ---------- Page-Linked Notes ----------
  const [docNotes, setDocNotes] = useState<Note[]>([]);
  const [noteScope, setNoteScope] = useState<"page" | "book">("page");
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [noteTags, setNoteTags] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  // ---------- Synced Highlights ----------
  const [docHighlights, setDocHighlights] = useState<PdfHighlight[]>([]);
  const [hlScope, setHlScope] = useState<"page" | "book">("page");
  const [hlColorFilter, setHlColorFilter] = useState<PdfHighlightColor | "all">("all");
  const [editingHlId, setEditingHlId] = useState<string | null>(null);
  const [editHlText, setEditHlText] = useState("");
  const [editHlNote, setEditHlNote] = useState("");

  const loadDocNotes = useCallback(async () => {
    const list = await notesForPdfDoc({ id: doc.id, name: doc.name, fingerprint: doc.fingerprint });
    setDocNotes(list);
  }, [doc.id, doc.name, doc.fingerprint]);

  const loadDocHighlights = useCallback(async () => {
    const list = await listHighlightsForDoc({ id: doc.id, name: doc.name, fingerprint: doc.fingerprint });
    setDocHighlights(list);
  }, [doc.id, doc.name, doc.fingerprint]);

  useEffect(() => {
    void loadDocNotes();
    window.addEventListener(NOTES_CHANGED_EVENT, loadDocNotes);
    return () => window.removeEventListener(NOTES_CHANGED_EVENT, loadDocNotes);
  }, [loadDocNotes]);

  useEffect(() => {
    void loadDocHighlights();
    window.addEventListener(PDF_HIGHLIGHTS_CHANGED_EVENT, loadDocHighlights);
    return () => window.removeEventListener(PDF_HIGHLIGHTS_CHANGED_EVENT, loadDocHighlights);
  }, [loadDocHighlights]);

  const pageNotes = useMemo(
    () => docNotes.filter((n) => n.sourceRef?.pdfPage === page),
    [docNotes, page],
  );
  const visibleNotes = noteScope === "page" ? pageNotes : docNotes;

  const pageHighlights = useMemo(
    () => docHighlights.filter((h) => h.page === page),
    [docHighlights, page],
  );
  const visibleHighlights = useMemo(() => {
    const base = hlScope === "page" ? pageHighlights : docHighlights;
    return hlColorFilter === "all" ? base : base.filter((h) => h.color === hlColorFilter);
  }, [hlScope, hlColorFilter, pageHighlights, docHighlights]);

  const flashToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  };

  const makeSourceRef = (targetPage = page, targetPrinted = printedPageNum) => ({
    docId: doc.id,
    ...(doc.fingerprint ? { docFingerprint: doc.fingerprint } : {}),
    docName: doc.name,
    pdfPage: targetPage,
    printedPage: targetPrinted !== targetPage ? targetPrinted : undefined,
  });

  const handleSaveNote = async () => {
    if (!noteBody.trim() || savingNote) return;
    setSavingNote(true);
    try {
      const tags = noteTags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      await createNote({
        title: noteTitle.trim() || titleFrom(noteBody, chapterTitle || `${doc.name.replace(/\.pdf$/i, "")} p.${printedPageNum}`),
        text: noteBody.trim(),
        source: "pdf",
        topic: chapterTitle || doc.name.replace(/\.pdf$/i, ""),
        chapterTitle: chapterTitle || undefined,
        tags,
        sourceRef: makeSourceRef(),
      });
      setNoteTitle("");
      setNoteBody("");
      setNoteTags("");
      await loadDocNotes();
      flashToast(`Saved note linked to p.${printedPageNum}`);
    } finally {
      setSavingNote(false);
    }
  };

  const [makerDraft, setMakerDraft] = useState<{
    cards: DraftFlashcard[];
    note?: Note;
    deck: FlashcardDeck;
    meta: FlashcardSourceMeta;
    onSavedMsg: string;
  } | null>(null);

  const generateCardsFromCurrentPage = async () => {
    if (!pageText.trim()) {
      flashToast("No indexed text on this page yet.");
      return;
    }
    if (!keyed) {
      openSettings();
      return;
    }
    setCardsBusy("Extracting 3–6 high-yield cards from page…");
    try {
      const existingCards = await allFlashcards().catch(() => []);
      const headingPath = chapterTitle || `${doc.name.replace(/\.pdf$/i, "")} / p.${printedPageNum}`;
      const drafted = await makePdfChunkFlashcards({
        pageText,
        headingPath,
        examFocus: examFocusForExam(exam),
        guidelineRegion,
        existingCards,
        maxCardsPerChunk: 5,
      });
      if (!drafted.length) {
        flashToast("No testable clinical points found on this page.");
        return;
      }
      setMakerDraft({
        cards: drafted,
        deck: "qbank",
        meta: {
          title: `${chapterTitle || doc.name.replace(/\.pdf$/i, "")} · p.${printedPageNum}`,
          topic: chapterTitle || doc.name.replace(/\.pdf$/i, ""),
          exam,
          sourceRef: makeSourceRef(),
          sourceType: "pdf",
          parentSourceId: `${doc.id}:p${page}`,
        },
        onSavedMsg: `Saved card(s) anchored to p.${printedPageNum}`,
      });
    } catch (e) {
      flashToast((e as Error).message || "Could not generate flashcards.");
    } finally {
      setCardsBusy(null);
    }
  };

  const saveNoteAsFlashcard = async (note: Note) => {
    const headingPath = [note.chapterTitle || chapterTitle, note.title].filter(Boolean).join(" / ");
    let drafted: DraftFlashcard[] = [];
    if (keyed) {
      setCardsBusy("Drafting medical card(s) for review…");
      try {
        const existingCards = await allFlashcards().catch(() => []);
        drafted = await makeFlashcards(note.title, note.text, undefined, {
          examFocus: examFocusForExam(exam),
          guidelineRegion,
          existingCards,
          headingPath,
          sourceKind: "pdf",
        });
      } catch {
        drafted = [];
      } finally {
        setCardsBusy(null);
      }
    }
    setMakerDraft({
      cards: drafted.length
        ? drafted
        : [
            {
              action: "create",
              targetCardId: null,
              cardType: "qa",
              front: "",
              back: "",
              mechanismPearl: note.text.slice(0, 360),
              distractorContrast: "",
              cognitiveLevel: "mechanism",
              tags: [note.chapterTitle || chapterTitle].filter(Boolean) as string[],
              tier: "key_fact",
            },
          ],
      note,
      deck: "my_insights",
      meta: {
        title: note.title,
        topic: note.topic || chapterTitle || doc.name.replace(/\.pdf$/i, ""),
        exam,
        sourceRef: note.sourceRef ?? makeSourceRef(),
        sourceType: "pdf",
        parentSourceId: note.id,
      },
      onSavedMsg: "Saved note flashcard(s) to FSRS Review",
    });
  };

  const saveHighlightAsNote = async (hl: PdfHighlight) => {
    await createNote({
      title: titleFrom(hl.note || hl.text, chapterTitle || `Highlight p.${hl.printedPage ?? hl.page}`),
      text: hl.note ? `> ${hl.text}\n\n${hl.note}` : hl.text,
      source: "pdf",
      topic: chapterTitle || doc.name.replace(/\.pdf$/i, ""),
      chapterTitle: chapterTitle || undefined,
      tags: [COLOR_BY_ID[hl.color]?.short.toLowerCase().replace(/\s+/g, "-") || "highlight"],
      sourceRef: makeSourceRef(hl.page, hl.printedPage ?? hl.page),
    });
    await loadDocNotes();
    flashToast(`Saved highlight to Page Notes (p.${hl.printedPage ?? hl.page})`);
  };

  const saveHighlightAsFlashcard = async (hl: PdfHighlight) => {
    const pLabel = hl.printedPage ?? hl.page;
    const headingPath = chapterTitle || `${doc.name.replace(/\.pdf$/i, "")} / p.${pLabel}`;
    let drafted: DraftFlashcard[] = [];
    if (keyed) {
      setCardsBusy("Building clinical card(s) from highlight…");
      try {
        const existingCards = await allFlashcards().catch(() => []);
        drafted = await makePdfChunkFlashcards({
          pageText: `${hl.text}${hl.note ? `\nStudent note: ${hl.note}` : ""}`,
          headingPath,
          examFocus: examFocusForExam(exam),
          guidelineRegion,
          existingCards,
          maxCardsPerChunk: 2,
        });
      } catch {
        drafted = [];
      } finally {
        setCardsBusy(null);
      }
    }
    const cleanText = hl.text.replace(/\s+/g, " ").trim();
    setMakerDraft({
      cards: drafted.length
        ? drafted
        : [
            {
              action: "create",
              targetCardId: null,
              cardType: "qa",
              front: hl.note?.trim() || "",
              back: "",
              mechanismPearl: cleanText.slice(0, 360),
              distractorContrast: "",
              cognitiveLevel: hl.color === "pink" ? "differentiator" : "mechanism",
              tags: [chapterTitle].filter(Boolean),
              tier: hl.color === "pink" ? "discriminator" : "key_fact",
            },
          ],
      deck: hl.color === "pink" ? "clinical_pearls" : "my_insights",
      meta: {
        title: `Highlight · p.${pLabel}`,
        topic: chapterTitle || doc.name.replace(/\.pdf$/i, ""),
        exam,
        sourceRef: makeSourceRef(hl.page, pLabel),
        sourceType: "pdf",
        parentSourceId: `${doc.id}:hl:${hl.id}`,
      },
      onSavedMsg: `Saved highlight card(s) from p.${pLabel}`,
    });
  };

  // ---------- Socratic Page Tutor ----------
  const [threadsByPage, setThreadsByPage] = useState<Record<string, PageChatMsg[]>>(() => ({ ...PDF_TUTOR_THREAD_CACHE }));
  const [draft, setDraft] = useState("");
  const [sendVision, setSendVision] = useState(pageQualityPoor);
  const [tutorBusy, setTutorBusy] = useState(false);
  const [tutorErr, setTutorErr] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const pageKey = `${doc.id}:${page}`;
  const messages = threadsByPage[pageKey] ?? [];

  /** Updates a page's chat in memory and saves it (it syncs with your other tutor threads). */
  const commitThread = useCallback(
    (targetPage: number, next: PageChatMsg[]) => {
      const key = `${doc.id}:${targetPage}`;
      PDF_TUTOR_THREAD_CACHE[key] = next;
      setThreadsByPage((prev) => ({ ...prev, [key]: next }));
      void savePageTutorChat({ id: doc.id, fingerprint: doc.fingerprint }, targetPage, next).catch(() => {});
    },
    [doc.id, doc.fingerprint],
  );

  // Load this page's saved chat the first time it's opened in this session
  useEffect(() => {
    if (pageKey in PDF_TUTOR_THREAD_CACHE) return;
    let alive = true;
    void loadPageTutorChat({ id: doc.id, fingerprint: doc.fingerprint }, page)
      .then((saved) => {
        if (!alive || pageKey in PDF_TUTOR_THREAD_CACHE) return;
        PDF_TUTOR_THREAD_CACHE[pageKey] = saved;
        setThreadsByPage((prev) => ({ ...prev, [pageKey]: saved }));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [pageKey, doc.id, doc.fingerprint, page]);

  // Text picked on the page: open the tutor with a question about it, ready to edit and send
  const [lastTutorRequest, setLastTutorRequest] = useState<number | null>(null);
  if (tutorRequest && tutorRequest.id !== lastTutorRequest) {
    setLastTutorRequest(tutorRequest.id);
    setTab("tutor");
    setDraft(`Explain this passage from p.${printedPageNum} (core mechanism, clinical relevance, and the classic exam trap):\n\n"${tutorRequest.text}"`);
  }

  useEffect(() => {
    setSendVision(pageQualityPoor);
    setTutorErr(null);
  }, [pageKey, pageQualityPoor]);

  const sendTutorMessage = async (textToSend: string) => {
    const clean = textToSend.trim();
    if (!clean || tutorBusy) return;
    if (!keyed) {
      openSettings();
      return;
    }
    setTutorErr(null);
    setDraft("");

    const targetPageKey = pageKey;
    const targetPage = page;
    const sentAt = Date.now();
    const userMsg: PageChatMsg = { id: `u_${sentAt}`, role: "user", content: clean, createdAt: sentAt };
    const nextHistory = [...messages, userMsg];
    commitThread(targetPage, nextHistory);

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setTutorBusy(true);

    try {
      let pageImage: ImagePart | undefined;
      if (sendVision && canVision && pdf) {
        const base64 = await renderPagePng(pdf, page, 1200);
        pageImage = { mimeType: "image/png", base64 };
      }

      const apiMessages: ChatMessage[] = nextHistory.map((m) => ({ role: m.role, content: m.content }));
      const pageNoteContext = pageNotes
        .slice(0, 4)
        .map((n) => `${n.title ? `${n.title}: ` : ""}${n.text.slice(0, 180)}`)
        .filter(Boolean);
      let missedContext: string[] = [];
      try {
        const { getAll } = await import("@/lib/db/qbankDb");
        const { canonicalTopicId } = await import("@/lib/conceptStore");
        const [allQs, allSess] = await Promise.all([getAll("questions"), getAll("sessions")]);
        const qById = new Map(allQs.map((x) => [x.id, x]));
        const missedIds = new Set<string>();
        for (const s of allSess) {
          for (const [qid, item] of Object.entries(s.items ?? {})) {
            const qObj = qById.get(qid);
            if (qObj && item.selected && item.selected !== qObj.correctChoiceId) missedIds.add(qid);
          }
        }
        const chapterConcept = chapterTitle ? canonicalTopicId(chapterTitle) : "";
        missedContext = allQs
          .filter((q) => {
            if (!missedIds.has(q.id)) return false;
            const ref = q.sourceFact.ref;
            if (ref && ref.docId === doc.id && (ref.pdfPage === page || ref.printedPage === printedPageNum)) return true;
            if (chapterConcept && canonicalTopicId(q.sourceFact.title) === chapterConcept) return true;
            return false;
          })
          .slice(0, 4)
          .map((q) => `${q.sourceFact.title}: ${q.explanation.educationalObjective || q.leadIn}`);
      } catch {
        /* ignore QBank lookup failures */
      }

      const reply = await pdfPageTutorReply(
        {
          docName: doc.name,
          page,
          printedPage: printedPageNum,
          chapterTitle,
          pageText,
          pageImage,
          pageNotes: pageNoteContext.length ? pageNoteContext : undefined,
          missedQuestions: missedContext.length ? missedContext : undefined,
        },
        apiMessages,
        ctrl.signal,
      );
      if (ctrl.signal.aborted) return;

      const repliedAt = Date.now();
      const aiMsg: PageChatMsg = { id: `a_${repliedAt}`, role: "assistant", content: reply, createdAt: repliedAt };
      commitThread(targetPage, [...(PDF_TUTOR_THREAD_CACHE[targetPageKey] ?? nextHistory), aiMsg]);
    } catch (e) {
      if (!ctrl.signal.aborted) {
        setTutorErr((e as Error).message);
      }
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
      setTutorBusy(false);
    }
  };

  const askTutorAboutHighlight = (hl: PdfHighlight) => {
    setTab("tutor");
    const prompt = `Explain this highlighted passage from p.${hl.printedPage ?? hl.page} clearly (core mechanism, clinical relevance, and classic exam trap):\n\n"${hl.text}"${hl.note ? `\n\nMy note: ${hl.note}` : ""}`;
    void sendTutorMessage(prompt);
  };

  const saveTutorReplyAsNote = async (msg: PageChatMsg) => {
    await createNote({
      title: titleFrom(msg.content, chapterTitle || `${doc.name.replace(/\.pdf$/i, "")} p.${printedPageNum}`),
      text: msg.content,
      source: "tutor",
      topic: chapterTitle || doc.name.replace(/\.pdf$/i, ""),
      chapterTitle: chapterTitle || undefined,
      tags: ["socratic-tutor"],
      sourceRef: makeSourceRef(),
    });
    commitThread(page, (PDF_TUTOR_THREAD_CACHE[pageKey] ?? messages).map((m) => (m.id === msg.id ? { ...m, savedNote: true } : m)));
    await loadDocNotes();
    flashToast(`Saved tutor reply to Page Notes (p.${printedPageNum})`);
  };

  const distillTutorSessionToCards = async (subset?: PageChatMsg[]) => {
    const srcMsgs = subset?.length ? subset : messages;
    if (!srcMsgs.length) return;
    if (!keyed) {
      openSettings();
      return;
    }
    setCardsBusy("Distilling Tutor Mode insights into 1–3 cards…");
    try {
      const existingCards = await allFlashcards().catch(() => []);
      const anchor = chapterTitle || `${doc.name.replace(/\.pdf$/i, "")} p.${printedPageNum}`;
      const drafted = await makeTutorSessionFlashcards({
        anchorTitle: anchor,
        messages: srcMsgs.map((m) => ({ role: m.role, content: m.content })),
        examFocus: examFocusForExam(exam),
        guidelineRegion,
        existingCards,
      });
      if (!drafted.length) {
        flashToast("No standalone flashcard pearls found in this tutor exchange.");
        return;
      }
      setMakerDraft({
        cards: drafted,
        deck: "clinical_pearls",
        meta: {
          title: `Tutor chat · ${anchor}`,
          topic: anchor,
          exam,
          sourceRef: makeSourceRef(),
          sourceType: "tutor",
          parentSourceId: `${doc.id}:tutor:p${page}`,
        },
        onSavedMsg: `Distilled card(s) from Tutor session`,
      });
    } catch (e) {
      flashToast((e as Error).message || "Could not distill Tutor session.");
    } finally {
      setCardsBusy(null);
    }
  };

  const saveTutorReplyAsCard = async (msg: PageChatMsg) => {
    const idx = messages.findIndex((m) => m.id === msg.id);
    const pair = idx > 0 && messages[idx - 1].role === "user" ? [messages[idx - 1], msg] : [msg];
    await distillTutorSessionToCards(pair);
    commitThread(page, (PDF_TUTOR_THREAD_CACHE[pageKey] ?? messages).map((m) => (m.id === msg.id ? { ...m, savedCard: true } : m)));
  };

  return (
    <section className={`${card} flex flex-col overflow-hidden border-app-accent/35`}>
      {/* Header + Mode Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-app-border bg-app-bg/60 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTab("notes")}
            className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
              tab === "notes" ? "bg-app-accent text-white" : "text-app-muted hover:bg-app-surface hover:text-app-text"
            }`}
          >
            Notes ({pageNotes.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("highlights")}
            className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
              tab === "highlights" ? "bg-app-accent text-white" : "text-app-muted hover:bg-app-surface hover:text-app-text"
            }`}
          >
            Highlights ({pageHighlights.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("tutor")}
            className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
              tab === "tutor" ? "bg-app-accent text-white" : "text-app-muted hover:bg-app-surface hover:text-app-text"
            }`}
          >
            Socratic Tutor
          </button>
        </div>
        <div className="flex items-center gap-2 text-xs text-app-muted">
          <button
            type="button"
            disabled={!!cardsBusy || !pageText.trim()}
            onClick={() => void generateCardsFromCurrentPage()}
            title="Extract 3–6 standalone medical flashcards (Cloze/Q&A + look-alike contrast) from this page with full chapter heading context"
            className="rounded-lg border border-app-accent/40 bg-app-accent-soft px-2.5 py-1 text-[11px] font-semibold text-app-accent transition hover:bg-app-accent hover:text-white disabled:opacity-50"
          >
            {cardsBusy ? "Working…" : "AI Cards (Page)"}
          </button>
          <Link
            href={`/ward/?start=1&topic=${encodeURIComponent((chapterTitle || doc.name).trim())}&mode=speed_hx`}
            title="Launch a 3-minute Bleep Consult on this chapter's topic"
            className="rounded-lg border border-app-border bg-app-surface px-2.5 py-1 text-[11px] font-semibold text-app-text transition hover:border-app-accent hover:text-app-accent"
          >
            3-min Ward
          </Link>
          <span className="max-w-[160px] truncate">
            p.{printedPageNum}
            {chapterTitle ? ` · ${chapterTitle}` : ""}
          </span>
          <button type="button" className="rounded px-1.5 py-0.5 hover:bg-app-surface hover:text-app-text" onClick={onClose} aria-label="Close study panel">
            ✕
          </button>
        </div>
      </div>

      {cardsBusy && (
        <div className="border-b border-app-accent/30 bg-app-accent-soft/60 px-4 py-1.5 text-xs font-medium text-app-accent animate-pulse">
          {cardsBusy}
        </div>
      )}

      {toast && (
        <div className="border-b border-app-good/30 bg-app-good-soft px-4 py-1.5 text-xs font-medium text-app-good">
          ✓ {toast}
        </div>
      )}

      {/* TAB 1: PAGE-LINKED NOTES */}
      {tab === "notes" && (
        <div className="space-y-4 p-4">
          <div className="space-y-2 rounded-xl border border-app-border bg-app-bg/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-app-text">
                New note anchored to p.{printedPageNum}
                {chapterTitle ? ` (${chapterTitle})` : ""}
              </span>
              <span className="text-app-muted">Syncs across devices via PDF fingerprint</span>
            </div>
            <input
              className={`${input} text-xs`}
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Optional title (e.g. Loop vs Thiazide diuretic calcium handling)"
            />
            <textarea
              className={`${input} min-h-20 text-sm`}
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              placeholder="Write your takeaway, mechanism summary, or mnemonic for this page (Markdown supported)…"
            />
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={`${input} min-w-0 flex-1 text-xs`}
                value={noteTags}
                onChange={(e) => setNoteTags(e.target.value)}
                placeholder="Tags (comma-separated, e.g. high-yield, pharm, trap)"
              />
              <button
                type="button"
                className={btn.primary}
                disabled={!noteBody.trim() || savingNote}
                onClick={() => void handleSaveNote()}
              >
                {savingNote ? "Saving…" : "Save Linked Note"}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setNoteScope("page")}
                className={`rounded-full px-2.5 py-0.5 font-medium ${
                  noteScope === "page" ? "bg-app-accent-soft text-app-accent" : "text-app-muted hover:text-app-text"
                }`}
              >
                This page ({pageNotes.length})
              </button>
              <button
                type="button"
                onClick={() => setNoteScope("book")}
                className={`rounded-full px-2.5 py-0.5 font-medium ${
                  noteScope === "book" ? "bg-app-accent-soft text-app-accent" : "text-app-muted hover:text-app-text"
                }`}
              >
                Whole book ({docNotes.length})
              </button>
            </div>
          </div>

          {visibleNotes.length === 0 ? (
            <p className="rounded-lg border border-dashed border-app-border p-4 text-center text-xs text-app-muted">
              {noteScope === "page"
                ? "No notes linked to this page yet. Capture a takeaway above, or ask the Socratic Tutor and save the response."
                : "No notes saved for this PDF yet."}
            </p>
          ) : (
            <ul className="thin-scroll max-h-80 space-y-2.5 overflow-y-auto pr-1">
              {visibleNotes.map((n) => (
                <li key={n.id} className="space-y-1.5 rounded-xl border border-app-border bg-app-surface p-3 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void updateNote(n, { starred: !n.starred })}
                      className={n.starred ? "text-amber-500" : "text-app-muted hover:text-amber-500"}
                      title="Star note"
                    >
                      {n.starred ? "★" : "☆"}
                    </button>
                    <span className="min-w-0 flex-1 truncate font-semibold text-app-text">{n.title}</span>
                    {n.sourceRef?.pdfPage && (
                      <button
                        type="button"
                        onClick={() => onJumpToPage(n.sourceRef!.pdfPage!)}
                        className="rounded bg-app-accent-soft px-1.5 py-0.5 font-medium text-app-accent hover:underline"
                      >
                        p.{n.sourceRef.printedPage ?? n.sourceRef.pdfPage}
                      </button>
                    )}
                  </div>
                  {n.chapterTitle && <div className="text-[11px] text-app-muted">{n.chapterTitle}</div>}
                  {editingId === n.id ? (
                    <div className="space-y-1.5">
                      <textarea className={`${input} min-h-20 text-xs`} value={editText} onChange={(e) => setEditText(e.target.value)} />
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          className={btn.primary}
                          onClick={async () => {
                            await updateNote(n, { text: editText.trim() });
                            setEditingId(null);
                          }}
                        >
                          Save
                        </button>
                        <button type="button" className={btn.ghost} onClick={() => setEditingId(null)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="prose-sm text-app-text">
                      <Markdown text={n.text} />
                    </div>
                  )}
                  {n.tags && n.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {n.tags.map((t) => (
                        <span key={t} className="rounded-full bg-app-bg px-2 py-0.5 text-[10px] text-app-muted">
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                    <button type="button" className="font-medium text-app-accent hover:underline" onClick={() => void saveNoteAsFlashcard(n)}>
                      + Flashcard
                    </button>
                    <button
                      type="button"
                      className="text-app-muted hover:text-app-text"
                      onClick={() => {
                        setEditingId(n.id);
                        setEditText(n.text);
                      }}
                    >
                      Edit
                    </button>
                    <button type="button" className="text-app-muted hover:text-app-bad" onClick={() => void deleteNote(n.id)}>
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* TAB 2: SYNCED HIGHLIGHTS */}
      {tab === "highlights" && (
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setHlScope("page")}
                className={`rounded-full px-2.5 py-0.5 font-medium ${
                  hlScope === "page" ? "bg-app-accent-soft text-app-accent" : "text-app-muted hover:text-app-text"
                }`}
              >
                This page ({pageHighlights.length})
              </button>
              <button
                type="button"
                onClick={() => setHlScope("book")}
                className={`rounded-full px-2.5 py-0.5 font-medium ${
                  hlScope === "book" ? "bg-app-accent-soft text-app-accent" : "text-app-muted hover:text-app-text"
                }`}
              >
                Whole book ({docHighlights.length})
              </button>
            </div>
            {docHighlights.length > 0 && onGenerateFromHighlights && (
              <button
                type="button"
                className="rounded-lg bg-app-accent px-2.5 py-1 text-[11px] font-semibold text-white hover:brightness-110"
                onClick={() => onGenerateFromHighlights(hlColorFilter)}
              >
                Generate Qs from {hlColorFilter === "all" ? `Highlights (${docHighlights.length})` : COLOR_BY_ID[hlColorFilter].short}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => setHlColorFilter("all")}
              className={`rounded-full border px-2 py-0.5 font-medium ${
                hlColorFilter === "all" ? "border-app-accent bg-app-accent-soft text-app-accent" : "border-app-border text-app-muted"
              }`}
            >
              All colors
            </button>
            {PDF_HIGHLIGHT_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setHlColorFilter(c.id)}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium ${
                  hlColorFilter === c.id ? "border-app-accent bg-app-accent-soft text-app-accent" : "border-app-border text-app-muted"
                }`}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: c.swatch }} />
                {c.short}
              </button>
            ))}
          </div>

          {visibleHighlights.length === 0 ? (
            <p className="rounded-lg border border-dashed border-app-border p-4 text-center text-xs text-app-muted">
              {hlScope === "page"
                ? "Pick a highlight color in the PDF toolbar above and drag across any passage on the page to highlight it."
                : "No highlights saved in this PDF yet."}
            </p>
          ) : (
            <ul className="thin-scroll max-h-96 space-y-2.5 overflow-y-auto pr-1">
              {visibleHighlights.map((hl) => {
                const pal = COLOR_BY_ID[hl.color] ?? COLOR_BY_ID.yellow;
                const isSelected = hl.id === selectedHighlightId;
                return (
                  <li
                    key={hl.id}
                    onClick={() => onSelectHighlightId?.(hl.id)}
                    className={`space-y-1.5 rounded-xl border bg-app-surface p-3 text-xs transition ${
                      isSelected ? "border-app-accent ring-1 ring-app-accent/40" : "border-app-border"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: pal.swatch }} />
                      <span className="font-semibold text-app-text">{pal.label}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onJumpToPage(hl.page);
                        }}
                        className="ml-auto rounded bg-app-accent-soft px-1.5 py-0.5 font-medium text-app-accent hover:underline"
                      >
                        p.{hl.printedPage ?? hl.page}
                      </button>
                    </div>

                    {editingHlId === hl.id ? (
                      <div className="space-y-1.5" onClick={(e) => e.stopPropagation()}>
                        <textarea
                          className={`${input} min-h-16 text-xs`}
                          value={editHlText}
                          onChange={(e) => setEditHlText(e.target.value)}
                          placeholder="Highlighted text…"
                        />
                        <input
                          className={`${input} text-xs`}
                          value={editHlNote}
                          onChange={(e) => setEditHlNote(e.target.value)}
                          placeholder="Optional personal note or mnemonic…"
                        />
                        <div className="flex flex-wrap items-center gap-1.5">
                          {PDF_HIGHLIGHT_COLORS.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => void updatePdfHighlight(hl, { color: c.id })}
                              className={`h-4 w-4 rounded-full border ${hl.color === c.id ? "ring-2 ring-app-accent" : "border-black/20"}`}
                              style={{ backgroundColor: c.swatch }}
                              title={c.label}
                              aria-label={`Change color to ${c.label}`}
                            />
                          ))}
                          <span className="flex-1" />
                          <button
                            type="button"
                            className={btn.primary}
                            onClick={async () => {
                              await updatePdfHighlight(hl, {
                                text: editHlText.trim() || hl.text,
                                note: editHlNote.trim() || undefined,
                              });
                              setEditingHlId(null);
                            }}
                          >
                            Save
                          </button>
                          <button type="button" className={btn.ghost} onClick={() => setEditingHlId(null)}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="whitespace-pre-wrap leading-relaxed text-app-text">{hl.text}</p>
                        {hl.note && (
                          <p className="rounded-md bg-app-bg px-2.5 py-1.5 text-[11px] text-app-muted">
                            <strong className="text-app-text">Note:</strong> {hl.note}
                          </p>
                        )}
                      </>
                    )}

                    <div className="flex flex-wrap items-center gap-2.5 pt-1 text-[11px]" onClick={(e) => e.stopPropagation()}>
                      <button type="button" className="font-medium text-app-accent hover:underline" onClick={() => askTutorAboutHighlight(hl)}>
                        Ask Tutor
                      </button>
                      <button type="button" className="font-medium text-app-accent hover:underline" onClick={() => void saveHighlightAsNote(hl)}>
                        + Note
                      </button>
                      <button type="button" className="font-medium text-app-accent hover:underline" onClick={() => void saveHighlightAsFlashcard(hl)}>
                        + Flashcard
                      </button>
                      <button
                        type="button"
                        className="text-app-muted hover:text-app-text"
                        onClick={() => {
                          setEditingHlId(hl.id);
                          setEditHlText(hl.text);
                          setEditHlNote(hl.note ?? "");
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="text-app-muted hover:text-app-bad"
                        onClick={() => {
                          if (selectedHighlightId === hl.id) onSelectHighlightId?.(null);
                          void deletePdfHighlight(hl.id);
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* TAB 3: SOCRATIC PAGE TUTOR */}
      {tab === "tutor" && (
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-app-muted">
            <span>
              Focus on understanding <strong>p.{printedPageNum}</strong> before generating questions.
            </span>
            {canVision && (
              <label className="flex cursor-pointer items-center gap-1.5 text-app-text">
                <input type="checkbox" checked={sendVision} onChange={(e) => setSendVision(e.target.checked)} />
                <span>Send page snapshot (Vision for tables/diagrams)</span>
              </label>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {TUTOR_STARTERS.map((s) => (
              <button
                key={s.label}
                type="button"
                disabled={tutorBusy}
                onClick={() => void sendTutorMessage(s.prompt)}
                className="rounded-full border border-app-border bg-app-bg px-2.5 py-1 text-xs font-medium text-app-text transition hover:border-app-accent hover:text-app-accent disabled:opacity-50"
              >
                {s.label}
              </button>
            ))}
          </div>

          {!keyed && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-app-amber/40 bg-app-amber-soft/50 px-3 py-2 text-xs">
              <span>Add an AI API key in Settings to use the Socratic Page Tutor.</span>
              <button type="button" className={btn.primary} onClick={openSettings}>
                Add API Key
              </button>
            </div>
          )}

          {tutorErr && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-app-bad">{tutorErr}</p>}

          {messages.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-app-border bg-app-bg/50 px-3 py-1.5 text-xs">
              <span className="text-app-muted">Turn resolved misconceptions into standalone flashcards (no raw chat logs):</span>
              <button
                type="button"
                disabled={!!cardsBusy || tutorBusy}
                onClick={() => void distillTutorSessionToCards()}
                className="rounded-md border border-app-accent/40 bg-app-accent-soft px-2.5 py-1 text-[11px] font-semibold text-app-accent transition hover:bg-app-accent hover:text-white disabled:opacity-50"
              >
                Distill Session → 1–3 Cards
              </button>
            </div>
          )}

          {messages.length > 0 && (
            <div className="thin-scroll max-h-96 space-y-2.5 overflow-y-auto pr-1">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-xl px-3.5 py-2.5 text-sm ${
                    m.role === "user"
                      ? "ml-6 bg-app-accent text-white"
                      : "mr-2 border border-app-border bg-app-bg/50 text-app-text"
                  }`}
                >
                  {m.role === "user" ? (
                    <p className="text-xs leading-relaxed">{m.content}</p>
                  ) : (
                    <>
                      <Markdown text={m.content} />
                      <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-app-border/60 pt-2 text-[11px]">
                        <button
                          type="button"
                          disabled={m.savedNote}
                          onClick={() => void saveTutorReplyAsNote(m)}
                          className="font-semibold text-app-accent hover:underline disabled:text-app-good"
                        >
                          {m.savedNote ? "✓ Saved to Page Notes" : "+ Save to Page Notes"}
                        </button>
                        <button
                          type="button"
                          disabled={m.savedCard}
                          onClick={() => void saveTutorReplyAsCard(m)}
                          className="font-semibold text-app-accent hover:underline disabled:text-app-good"
                        >
                          {m.savedCard ? "✓ Saved Pearl Card" : "+ Save Pearl Card"}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
              {tutorBusy && (
                <div className="animate-pulse rounded-xl border border-app-border bg-app-bg/40 px-3.5 py-2 text-xs text-app-muted">
                  Tutor is reading p.{printedPageNum}…
                </div>
              )}
            </div>
          )}

          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void sendTutorMessage(draft);
            }}
          >
            <input
              className={`${input} min-w-0 flex-1 text-sm`}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Ask anything about this page (e.g. 'Why does this cause hypokalaemia?' or 'Compare row 2 vs row 3')…"
            />
            <button type="submit" className={btn.primary} disabled={!draft.trim() || tutorBusy}>
              {tutorBusy ? "Thinking…" : "Ask Tutor"}
            </button>
          </form>
        </div>
      )}
      <FlashcardMaker
        open={!!makerDraft}
        note={makerDraft?.note}
        initialDeck={makerDraft?.deck}
        initialCards={makerDraft?.cards}
        sourceMeta={makerDraft?.meta}
        onClose={() => setMakerDraft(null)}
        onDone={(n) => {
          window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
          flashToast(`${makerDraft?.onSavedMsg ?? "Saved"} (${n})`);
        }}
      />
    </section>
  );
}
