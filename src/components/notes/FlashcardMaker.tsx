"use client";

import { useEffect, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { Modal } from "@/components/ui/Modal";
import { btn, input } from "@/components/ui/buttons";
import { hasKey } from "@/lib/ai/client";
import { makeFlashcards } from "@/lib/ai/service";
import { addFlashcards } from "@/lib/notes";
import type { Note, Question } from "@/lib/types";

/** Turn a note (or a blank slate) into reviewable flashcards — AI-drafted or hand-written. */
export function FlashcardMaker({ open, onClose, note, q, onDone }: { open: boolean; onClose: () => void; note?: Note; q?: Question; onDone?: (n: number) => void }) {
  const [cards, setCards] = useState<{ front: string; back: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCards(note ? [] : [{ front: "", back: "" }]);
      setError(null);
    }
  }, [open, note]);

  const draft = async () => {
    if (!note) return;
    if (!hasKey()) {
      openSettings();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const out = await makeFlashcards(note.title, note.text, q);
      setCards((c) => [...c.filter((x) => x.front || x.back), ...out]);
      if (!out.length) setError("The model returned no cards — try writing one by hand.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const valid = cards.filter((c) => c.front.trim() && c.back.trim());
  const save = async () => {
    await addFlashcards(valid, { note, questionId: q?.id, topic: q?.sourceFact.title ?? note?.topic });
    onDone?.(valid.length);
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title={note ? `Flashcards from “${note.title}”` : "New flashcard"} width="max-w-2xl">
      <div className="space-y-3 text-sm">
        {note && (
          <div className="rounded-lg bg-app-bg p-3 text-app-muted">
            <div className="line-clamp-4 whitespace-pre-wrap">{note.text}</div>
          </div>
        )}
        {note && (
          <button className={btn.secondary} onClick={() => void draft()} disabled={busy}>
            {busy ? "Drafting…" : cards.length ? "Draft more with AI" : "Draft flashcards with AI"}
          </button>
        )}
        {error && <p className="text-app-bad">{error}</p>}
        {cards.map((c, i) => (
          <div key={i} className="grid gap-2 rounded-lg border border-app-border p-3 sm:grid-cols-2">
            <label>
              <span className="mb-1 block text-xs font-medium text-app-muted">Front (question)</span>
              <textarea className={`${input} min-h-20`} value={c.front} onChange={(e) => setCards(cards.map((x, j) => (j === i ? { ...x, front: e.target.value } : x)))} />
            </label>
            <label>
              <span className="mb-1 flex justify-between text-xs font-medium text-app-muted">
                Back (answer)
                <button className="text-app-bad" onClick={() => setCards(cards.filter((_, j) => j !== i))}>
                  Remove
                </button>
              </span>
              <textarea className={`${input} min-h-20`} value={c.back} onChange={(e) => setCards(cards.map((x, j) => (j === i ? { ...x, back: e.target.value } : x)))} />
            </label>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2 border-t border-app-border pt-3">
          <button className={btn.ghost} onClick={() => setCards([...cards, { front: "", back: "" }])}>
            + Write a card
          </button>
          <span className="flex-1" />
          <button className={btn.secondary} onClick={onClose}>
            Cancel
          </button>
          <button className={btn.primary} disabled={!valid.length} onClick={() => void save()}>
            Add {valid.length || ""} to review deck
          </button>
        </div>
      </div>
    </Modal>
  );
}
