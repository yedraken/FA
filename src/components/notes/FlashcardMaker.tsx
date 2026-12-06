"use client";

import { useEffect, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { Modal } from "@/components/ui/Modal";
import { SourceAnchorLink } from "@/components/ui/SourceAnchorLink";
import { btn, input, inputBase } from "@/components/ui/buttons";
import { hasKey } from "@/lib/ai/client";
import { makeFlashcards, makeQuestionFlashcards, type DraftFlashcard } from "@/lib/ai/service";
import { addFlashcards, quickDraftQuestionFlashcards } from "@/lib/notes";
import { FLASHCARD_DECKS, FLASHCARD_TIERS, type FlashcardDeck, type FlashcardTier, type Note, type Question } from "@/lib/types";

function defaultDeckFor(note?: Note, q?: Question): FlashcardDeck {
  if (note?.source === "ward") return "clinical_pearls";
  if (note) return "my_insights";
  if (q) return "qbank";
  return "my_insights";
}

/** Turn a note, a missed question, or a blank slate into tiered key-fact flashcards. */
export function FlashcardMaker({
  open,
  onClose,
  note,
  q,
  missedChoiceId,
  initialDeck,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  note?: Note;
  q?: Question;
  missedChoiceId?: string;
  initialDeck?: FlashcardDeck;
  onDone?: (n: number) => void;
}) {
  const [cards, setCards] = useState<DraftFlashcard[]>([]);
  const [wantTiers, setWantTiers] = useState<FlashcardTier[]>(["big_picture", "key_fact", "discriminator", "detail"]);
  const [deck, setDeck] = useState<FlashcardDeck>(() => initialDeck ?? defaultDeckFor(note, q));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCards(note || q ? [] : [{ front: "", back: "", tier: "key_fact" }]);
      setWantTiers(["big_picture", "key_fact", "discriminator", "detail"]);
      setDeck(initialDeck ?? defaultDeckFor(note, q));
      setError(null);
    }
  }, [open, note, q, initialDeck]);

  const toggleTier = (id: FlashcardTier) => {
    setWantTiers((prev) => (prev.includes(id) ? (prev.length > 1 ? prev.filter((t) => t !== id) : prev) : [...prev, id]));
  };

  const draftFromNote = async () => {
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

  const draftFromQuestion = async () => {
    if (!q) return;
    if (!hasKey()) {
      openSettings();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const out = await makeQuestionFlashcards(q, { missedChoiceId, tiers: wantTiers });
      setCards((c) => [...c.filter((x) => x.front || x.back), ...out]);
      if (!out.length) setError("The model returned no cards — try Quick-extract ($0) or write by hand.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const quickExtract = () => {
    if (!q) return;
    setError(null);
    const out = quickDraftQuestionFlashcards(q, missedChoiceId, wantTiers);
    if (!out.length) {
      setError("This question has no explanation/objective text to extract yet. Try AI extract or write by hand.");
      return;
    }
    setCards((c) => [...c.filter((x) => x.front || x.back), ...out]);
  };

  const valid = cards.filter((c) => c.front.trim() && c.back.trim());
  const save = async () => {
    await addFlashcards(valid, {
      note,
      questionId: q?.id,
      topic: q?.sourceFact.title ?? note?.topic,
      system: q?.system ?? note?.system,
      sourceRef: q?.sourceFact.ref,
      deck,
    });
    onDone?.(valid.length);
    onClose();
  };

  const wrongChoice =
    q && missedChoiceId && missedChoiceId !== q.correctChoiceId ? q.choices.find((c) => c.id === missedChoiceId) : undefined;
  const correctChoice = q ? q.choices.find((c) => c.id === q.correctChoiceId) : undefined;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={note ? `Flashcards from “${note.title}”` : q ? `Key-fact flashcards · ${q.sourceFact.title}` : "New flashcard"}
      width="max-w-3xl"
    >
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-app-border bg-app-bg/50 px-3 py-2">
          <span className="mr-1 text-xs font-semibold text-app-muted">Deck:</span>
          {FLASHCARD_DECKS.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => setDeck(d.id)}
              title={d.hint}
              className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                deck === d.id ? "border-app-accent bg-app-accent text-white" : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
              }`}
            >
              {d.icon} {d.label}
            </button>
          ))}
        </div>

        {note && (
          <div className="rounded-lg bg-app-bg p-3 text-app-muted">
            <div className="line-clamp-4 whitespace-pre-wrap">{note.text}</div>
          </div>
        )}

        {!note && q && (
          <div className="space-y-2 rounded-lg border border-app-border bg-app-bg p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-app-muted">
              <span>
                <strong>{q.system}</strong>
                {q.explanation.faFactTag ? ` · ${q.explanation.faFactTag}` : ""}
              </span>
              <SourceAnchorLink sourceRef={q.sourceFact.ref} titleHint={q.sourceFact.title} compact />
            </div>
            {wrongChoice && correctChoice && (
              <p className="text-xs text-app-text">
                Missed with <strong>{wrongChoice.id}. {wrongChoice.text}</strong> → Key: <strong>{correctChoice.id}. {correctChoice.text}</strong>
              </p>
            )}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="mr-1 text-xs font-medium text-app-muted">Tiers:</span>
              {FLASHCARD_TIERS.map((t) => {
                const on = wantTiers.includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggleTier(t.id)}
                    title={t.hint}
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                      on ? "border-app-accent bg-app-accent text-white" : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {note && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn.secondary} onClick={() => void draftFromNote()} disabled={busy}>
              {busy ? "Drafting…" : cards.length ? "Draft more with AI" : "Draft flashcards with AI"}
            </button>
          </div>
        )}

        {!note && q && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn.primary} onClick={() => void draftFromQuestion()} disabled={busy}>
              {busy ? "Extracting key facts…" : cards.length ? "Draft more with AI" : "Extract tiered key-fact cards (AI)"}
            </button>
            <button type="button" className={btn.secondary} onClick={quickExtract} disabled={busy}>
              Quick-extract from explanation ($0)
            </button>
          </div>
        )}

        {error && <p className="text-app-bad">{error}</p>}

        <div className="thin-scroll max-h-[48vh] space-y-2.5 overflow-y-auto pr-1">
          {cards.map((c, i) => (
            <div key={i} className="space-y-2 rounded-lg border border-app-border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <select
                  className={`${inputBase} w-auto py-1 text-xs font-medium`}
                  value={c.tier ?? "key_fact"}
                  aria-label="Flashcard tier"
                  onChange={(e) => setCards(cards.map((x, j) => (j === i ? { ...x, tier: e.target.value as FlashcardTier } : x)))}
                >
                  {FLASHCARD_TIERS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <button type="button" className="text-xs text-app-bad hover:underline" onClick={() => setCards(cards.filter((_, j) => j !== i))}>
                  Remove
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <label>
                  <span className="mb-1 block text-xs font-medium text-app-muted">Front (question)</span>
                  <textarea className={`${input} min-h-20`} value={c.front} onChange={(e) => setCards(cards.map((x, j) => (j === i ? { ...x, front: e.target.value } : x)))} />
                </label>
                <label>
                  <span className="mb-1 block text-xs font-medium text-app-muted">Back (answer)</span>
                  <textarea className={`${input} min-h-20`} value={c.back} onChange={(e) => setCards(cards.map((x, j) => (j === i ? { ...x, back: e.target.value } : x)))} />
                </label>
              </div>
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-app-muted">Context / clinical hook (optional)</span>
                <input
                  className={`${input} py-1 text-xs`}
                  value={c.context ?? ""}
                  placeholder="Why it's tested or the trap it prevents…"
                  onChange={(e) => setCards(cards.map((x, j) => (j === i ? { ...x, context: e.target.value || undefined } : x)))}
                />
              </label>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-app-border pt-3">
          <button type="button" className={btn.ghost} onClick={() => setCards([...cards, { front: "", back: "", tier: wantTiers[0] ?? "key_fact" }])}>
            + Write a card
          </button>
          <span className="flex-1" />
          <button type="button" className={btn.secondary} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={btn.primary} disabled={!valid.length} onClick={() => void save()}>
            Add {valid.length || ""} to {FLASHCARD_DECKS.find((d) => d.id === deck)?.short ?? "review deck"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
