"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { DECK_CHANGED_EVENT, openSettings } from "@/components/AppShell";
import { btn, card, input } from "@/components/ui/buttons";
import { Markdown } from "@/components/ui/Markdown";
import { activeVision, hasKey, useAiSettings } from "@/lib/ai/client";
import type { ChatMessage, ImagePart } from "@/lib/ai/providers";
import { pdfPageTutorReply } from "@/lib/ai/service";
import {
  NOTES_CHANGED_EVENT,
  addFlashcards,
  createNote,
  deleteNote,
  notesForPdfDoc,
  titleFrom,
  updateNote,
} from "@/lib/notes";
import { renderPagePng } from "@/lib/pdf/pdfProcessor";
import type { Note, PdfDoc } from "@/lib/types";

type StudyTab = "notes" | "tutor";

interface PageChatMsg {
  id: string;
  role: "user" | "assistant";
  content: string;
  savedNote?: boolean;
  savedCard?: boolean;
}

const TUTOR_STARTERS = [
  { label: "💡 Explain simply", prompt: "Explain the core mechanism and big picture on this page simply using the Feynman method (clear analogies, no fluff)." },
  { label: "🧠 Quiz me Socratic-style", prompt: "Quiz me Socratic-style on the highest-yield concept on this page — ask me one focused question at a time and wait for my reasoning." },
  { label: "📊 Break down table/diagram", prompt: "Break down the table, pathway, or diagram on this page into the key rows/comparisons I actually need to remember for exams." },
  { label: "⚠️ Exam traps & mimics", prompt: "What are the classic exam traps, look-alike mimics, and second-order twists tested from this exact page?" },
  { label: "🔗 Mechanism → clinic", prompt: "Walk me step-by-step from the underlying pathophysiology/pharmacology on this page to how a patient presents and how it is treated." },
];

export function PdfStudyDrawer({
  doc,
  pdf,
  page,
  printedPageNum,
  chapterTitle,
  pageText,
  pageQualityPoor,
  initialTab,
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
  initialTab: StudyTab;
  onJumpToPage: (p: number) => void;
  onClose: () => void;
}) {
  const ai = useAiSettings();
  const keyed = hasKey(ai);
  const canVision = activeVision();

  const [tab, setTab] = useState<StudyTab>(initialTab);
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

  const loadDocNotes = useCallback(async () => {
    const list = await notesForPdfDoc(doc.id);
    setDocNotes(list);
  }, [doc.id]);

  useEffect(() => {
    void loadDocNotes();
    window.addEventListener(NOTES_CHANGED_EVENT, loadDocNotes);
    return () => window.removeEventListener(NOTES_CHANGED_EVENT, loadDocNotes);
  }, [loadDocNotes]);

  const pageNotes = useMemo(
    () => docNotes.filter((n) => n.sourceRef?.pdfPage === page),
    [docNotes, page],
  );
  const visibleNotes = noteScope === "page" ? pageNotes : docNotes;

  const flashToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  };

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
        sourceRef: {
          docId: doc.id,
          docName: doc.name,
          pdfPage: page,
          printedPage: printedPageNum !== page ? printedPageNum : undefined,
        },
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

  const saveNoteAsFlashcard = async (note: Note) => {
    await addFlashcards(
      [
        {
          front: `${note.title}${note.chapterTitle ? ` (${note.chapterTitle})` : ""}`,
          back: note.text,
          tier: "key_fact",
          context: `${doc.name.replace(/\.pdf$/i, "")} · p.${note.sourceRef?.printedPage ?? note.sourceRef?.pdfPage ?? page}`,
        },
      ],
      {
        note,
        topic: note.topic || chapterTitle || doc.name.replace(/\.pdf$/i, ""),
        sourceRef: note.sourceRef,
        deck: "my_insights",
      },
    );
    window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
    flashToast("Saved to FSRS Review (My Insights deck)");
  };

  // ---------- Socratic Page Tutor ----------
  const [threadsByPage, setThreadsByPage] = useState<Record<string, PageChatMsg[]>>({});
  const [draft, setDraft] = useState("");
  const [sendVision, setSendVision] = useState(pageQualityPoor);
  const [tutorBusy, setTutorBusy] = useState(false);
  const [tutorErr, setTutorErr] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const pageKey = `${doc.id}:${page}`;
  const messages = threadsByPage[pageKey] ?? [];

  useEffect(() => {
    setSendVision(pageQualityPoor);
    setTutorErr(null);
  }, [pageKey, pageQualityPoor]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const sendTutorMessage = async (textToSend: string) => {
    const clean = textToSend.trim();
    if (!clean || tutorBusy) return;
    if (!keyed) {
      openSettings();
      return;
    }
    setTutorErr(null);
    setDraft("");

    const userMsg: PageChatMsg = { id: `u_${Date.now()}`, role: "user", content: clean };
    const nextHistory = [...messages, userMsg];
    setThreadsByPage((prev) => ({ ...prev, [pageKey]: nextHistory }));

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
      const reply = await pdfPageTutorReply(
        {
          docName: doc.name,
          page,
          printedPage: printedPageNum,
          chapterTitle,
          pageText,
          pageImage,
        },
        apiMessages,
        ctrl.signal,
      );
      if (ctrl.signal.aborted) return;

      const aiMsg: PageChatMsg = { id: `a_${Date.now()}`, role: "assistant", content: reply };
      setThreadsByPage((prev) => ({ ...prev, [pageKey]: [...(prev[pageKey] ?? nextHistory), aiMsg] }));
    } catch (e) {
      if (!ctrl.signal.aborted) {
        setTutorErr((e as Error).message);
      }
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
      setTutorBusy(false);
    }
  };

  const saveTutorReplyAsNote = async (msg: PageChatMsg) => {
    await createNote({
      title: titleFrom(msg.content, chapterTitle || `${doc.name.replace(/\.pdf$/i, "")} p.${printedPageNum}`),
      text: msg.content,
      source: "pdf",
      topic: chapterTitle || doc.name.replace(/\.pdf$/i, ""),
      chapterTitle: chapterTitle || undefined,
      tags: ["socratic-tutor"],
      sourceRef: {
        docId: doc.id,
        docName: doc.name,
        pdfPage: page,
        printedPage: printedPageNum !== page ? printedPageNum : undefined,
      },
    });
    setThreadsByPage((prev) => ({
      ...prev,
      [pageKey]: (prev[pageKey] ?? []).map((m) => (m.id === msg.id ? { ...m, savedNote: true } : m)),
    }));
    await loadDocNotes();
    flashToast(`Saved tutor reply to Page Notes (p.${printedPageNum})`);
  };

  const saveTutorReplyAsCard = async (msg: PageChatMsg) => {
    const title = titleFrom(msg.content, chapterTitle || `p.${printedPageNum}`);
    await addFlashcards(
      [
        {
          front: `${chapterTitle || doc.name.replace(/\.pdf$/i, "")} (p.${printedPageNum}): ${title}`,
          back: msg.content.slice(0, 900),
          tier: "key_fact",
          context: `PDF Socratic Tutor · ${doc.name.replace(/\.pdf$/i, "")} p.${printedPageNum}`,
        },
      ],
      {
        topic: chapterTitle || doc.name.replace(/\.pdf$/i, ""),
        sourceRef: {
          docId: doc.id,
          docName: doc.name,
          pdfPage: page,
          printedPage: printedPageNum !== page ? printedPageNum : undefined,
        },
        deck: "clinical_pearls",
      },
    );
    setThreadsByPage((prev) => ({
      ...prev,
      [pageKey]: (prev[pageKey] ?? []).map((m) => (m.id === msg.id ? { ...m, savedCard: true } : m)),
    }));
    window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
    flashToast("Saved tutor pearl to FSRS Review");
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
            📝 Page Notes ({pageNotes.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("tutor")}
            className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
              tab === "tutor" ? "bg-app-accent text-white" : "text-app-muted hover:bg-app-surface hover:text-app-text"
            }`}
          >
            🎓 Socratic Page Tutor
          </button>
        </div>
        <div className="flex items-center gap-2 text-xs text-app-muted">
          <span className="max-w-[200px] truncate">
            p.{printedPageNum}
            {chapterTitle ? ` · ${chapterTitle}` : ""}
          </span>
          <button type="button" className="rounded px-1.5 py-0.5 hover:bg-app-surface hover:text-app-text" onClick={onClose} aria-label="Close study panel">
            ✕
          </button>
        </div>
      </div>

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
              <span className="text-app-muted">Syncs to Notes &amp; links back to this page</span>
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
                ? "No notes linked to this page yet. Capture a quick understanding note above, or ask the Socratic Page Tutor and pin the answer."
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
                      ⚡ 1-Click Flashcard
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

      {/* TAB 2: SOCRATIC PAGE TUTOR */}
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
                          {m.savedNote ? "✓ Saved to Page Notes" : "📌 Save to Page Notes"}
                        </button>
                        <button
                          type="button"
                          disabled={m.savedCard}
                          onClick={() => void saveTutorReplyAsCard(m)}
                          className="font-semibold text-app-accent hover:underline disabled:text-app-good"
                        >
                          {m.savedCard ? "✓ Saved Pearl Card" : "⚡ Save Pearl Card"}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
              {tutorBusy && (
                <div className="rounded-xl border border-app-border bg-app-bg/40 px-3.5 py-2 text-xs text-app-muted animate-pulse">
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
    </section>
  );
}
