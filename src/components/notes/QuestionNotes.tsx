"use client";

import { useCallback, useEffect, useState } from "react";
import { FlashcardMaker } from "@/components/notes/FlashcardMaker";
import { Markdown } from "@/components/ui/Markdown";
import { NOTES_CHANGED_EVENT, createNote, deleteNote, notesForQuestion, updateNote } from "@/lib/notes";
import type { Note, Question } from "@/lib/types";

const SOURCE_LABEL: Record<Note["source"], string> = { user: "My note", tutor: "Tutor", insight: "Insight", ward: "Ward", pdf: "PDF note" };

/** Per-question notes: write your own, see saved tutor insights, star, and make flashcards. */
export function QuestionNotes({ q }: { q: Question }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [draft, setDraft] = useState("");
  const [star, setStar] = useState(false);
  const [maker, setMaker] = useState<Note | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(() => notesForQuestion(q.id).then(setNotes), [q.id]);
  useEffect(() => {
    void load();
    window.addEventListener(NOTES_CHANGED_EVENT, load);
    return () => window.removeEventListener(NOTES_CHANGED_EVENT, load);
  }, [load]);

  const save = async () => {
    if (!draft.trim()) return;
    await createNote({ text: draft, source: "user", q, starred: star });
    setDraft("");
    setStar(false);
  };

  return (
    <div className="rounded-md border border-ex-border">
      <div className="flex items-center justify-between border-b border-ex-border px-4 py-2">
        <span className="text-sm font-semibold">My notes & insights {notes.length ? `(${notes.length})` : ""}</span>
        {msg && <span className="text-xs text-amber-600">{msg}</span>}
      </div>
      <div className="space-y-3 p-4">
        {notes.map((n) => (
          <div key={n.id} className="rounded-md bg-ex-panel px-3 py-2 text-sm">
            <div className="mb-1 flex items-center gap-2 text-xs text-ex-muted">
              <button onClick={() => void updateNote(n, { starred: !n.starred })} className={n.starred ? "text-amber-500" : "hover:text-ex-text"} aria-label={n.starred ? "Unstar" : "Star"}>
                {n.starred ? "★" : "☆"}
              </button>
              <span className="font-semibold uppercase tracking-wide">{SOURCE_LABEL[n.source]}</span>
              {n.flashcardIds.length > 0 && <span>· {n.flashcardIds.length} flashcard(s)</span>}
              <span className="flex-1" />
              <button className="hover:text-ex-text" onClick={() => setMaker(n)}>
                Make flashcards
              </button>
              <button className="hover:text-red-600" onClick={() => void deleteNote(n.id)}>
                Delete
              </button>
            </div>
            {n.source === "insight" && n.title && <div className="font-semibold">{n.title}</div>}
            <Markdown text={n.text} className="[&_p:last-child]:mb-0" />
          </div>
        ))}
        <div>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            placeholder="Add your own note — a mnemonic, the clue you missed, how to tell X from Y…"
            className="min-h-[70px] w-full rounded-md border border-ex-border bg-ex-bg px-3 py-2 text-sm text-ex-text focus:outline-none"
          />
          <div className="mt-2 flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-ex-muted">
              <input type="checkbox" checked={star} onChange={(e) => setStar(e.target.checked)} /> ★ Star it
            </label>
            <span className="flex-1" />
            <button onClick={() => void save()} disabled={!draft.trim()} className="rounded-md bg-ex-nav-active px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
              Save note
            </button>
          </div>
        </div>
      </div>
      <FlashcardMaker
        open={!!maker}
        note={maker ?? undefined}
        q={q}
        onClose={() => setMaker(null)}
        onDone={(n) => {
          setMsg(`Added ${n} flashcard${n === 1 ? "" : "s"} to your review deck`);
          setTimeout(() => setMsg(null), 3000);
        }}
      />
    </div>
  );
}
