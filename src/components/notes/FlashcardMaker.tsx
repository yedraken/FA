"use client";

import { useEffect, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { Modal } from "@/components/ui/Modal";
import { SourceAnchorLink } from "@/components/ui/SourceAnchorLink";
import { btn, input, inputBase } from "@/components/ui/buttons";
import { hasKey } from "@/lib/ai/client";
import { makeFlashcards, makeQuestionFlashcards, type DraftFlashcard } from "@/lib/ai/service";
import { useExam } from "@/lib/exam";
import {
  detectContextLeaks,
  examFocusForExam,
  hasClozeSyntax,
  maskClozeFront,
  wordCount,
} from "@/lib/flashcards/medicalPipeline";
import { useGuidelineStyle } from "@/lib/guidelines";
import { addFlashcards, allFlashcards, quickDraftQuestionFlashcards } from "@/lib/notes";
import {
  COGNITIVE_LEVEL_META,
  FLASHCARD_DECKS,
  type FlashcardCognitiveLevel,
  type FlashcardDeck,
  type FlashcardExamFocus,
  type FlashcardType,
  type Note,
  type Question,
} from "@/lib/types";

function defaultDeckFor(note?: Note, q?: Question): FlashcardDeck {
  if (note?.source === "ward") return "clinical_pearls";
  if (note) return "my_insights";
  if (q) return "qbank";
  return "my_insights";
}

const COGNITIVE_LEVELS = Object.keys(COGNITIVE_LEVEL_META) as FlashcardCognitiveLevel[];

export interface FlashcardSourceMeta {
  title?: string;
  topic?: string;
  system?: import("@/lib/types").OrganSystem;
  exam?: import("@/lib/types").Exam;
  sourceRef?: import("@/lib/types").SourceRef;
  sourceType?: import("@/lib/types").FlashcardSourceType;
  parentSourceId?: string;
}

/** Turn a note, a practice question, pre-drafted AI cards, or a blank slate into high-retention medical flashcards (Cloze / Q&A + pearl + look-alike contrast). */
export function FlashcardMaker({
  open,
  onClose,
  note,
  q,
  missedChoiceId,
  initialDeck,
  initialCards,
  sourceMeta,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  note?: Note;
  q?: Question;
  missedChoiceId?: string;
  initialDeck?: FlashcardDeck;
  initialCards?: DraftFlashcard[];
  sourceMeta?: FlashcardSourceMeta;
  onDone?: (n: number) => void;
}) {
  const exam = useExam();
  const guidelineRegion = useGuidelineStyle();
  const [cards, setCards] = useState<DraftFlashcard[]>([]);
  const [examFocus, setExamFocus] = useState<FlashcardExamFocus>(() => examFocusForExam(q?.exam ?? sourceMeta?.exam ?? exam));
  const [deck, setDeck] = useState<FlashcardDeck>(() => initialDeck ?? defaultDeckFor(note, q));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCards(
        initialCards?.length
          ? initialCards
          : note || q
            ? []
            : [
                {
                  action: "create",
                  targetCardId: null,
                  cardType: "qa",
                  front: "",
                  back: "",
                  mechanismPearl: "",
                  distractorContrast: "",
                  cognitiveLevel: "diagnosis",
                  tags: [],
                  tier: "key_fact",
                },
              ],
      );
      setExamFocus(examFocusForExam(q?.exam ?? sourceMeta?.exam ?? exam));
      setDeck(initialDeck ?? defaultDeckFor(note, q));
      setError(null);
    }
  }, [open, note, q, initialDeck, initialCards, sourceMeta?.exam, exam]);

  const draftFromNote = async () => {
    if (!note) return;
    if (!hasKey()) {
      openSettings();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const existingCards = await allFlashcards().catch(() => []);
      const headingPath = [note.system, note.chapterTitle, note.title].filter(Boolean).join(" / ");
      const out = await makeFlashcards(note.title, note.text, q, {
        examFocus,
        guidelineRegion,
        existingCards,
        headingPath,
        sourceKind: note.source === "pdf" ? "pdf" : note.source === "tutor" ? "tutor" : "note",
      });
      setCards((c) => [...c.filter((x) => x.front.trim() || x.back.trim()), ...out]);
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
      const existingCards = await allFlashcards().catch(() => []);
      const out = await makeQuestionFlashcards(q, {
        missedChoiceId,
        examFocus,
        guidelineRegion,
        existingCards,
      });
      setCards((c) => [...c.filter((x) => x.front.trim() || x.back.trim()), ...out]);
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
    const out = quickDraftQuestionFlashcards(q, missedChoiceId);
    if (!out.length) {
      setError("No complete fact could be isolated offline. Try drafting with AI.");
      return;
    }
    setCards((c) => [...c.filter((x) => x.front.trim() || x.back.trim()), ...out]);
  };

  const isCardValid = (c: DraftFlashcard) => {
    const f = c.front.trim();
    if (!f) return false;
    const isCloze = c.cardType === "cloze" || hasClozeSyntax(f);
    return isCloze ? hasClozeSyntax(f) : !!c.back.trim();
  };
  const valid = cards.filter(isCardValid);
  const enrichCount = valid.filter((c) => c.action === "enrich_existing" && c.targetCardId).length;
  const createCount = valid.length - enrichCount;

  const save = async () => {
    await addFlashcards(valid, {
      note,
      questionId: q?.id,
      topic: sourceMeta?.topic ?? q?.sourceFact.title ?? note?.topic,
      system: sourceMeta?.system ?? q?.system ?? note?.system,
      exam: q?.exam ?? sourceMeta?.exam ?? exam,
      sourceRef: sourceMeta?.sourceRef ?? q?.sourceFact.ref ?? note?.sourceRef,
      sourceType:
        sourceMeta?.sourceType ??
        (note
          ? note.source === "pdf"
            ? "pdf"
            : note.source === "tutor"
              ? "tutor"
              : note.source === "ward"
                ? "ward"
                : "note"
          : q
            ? "question"
            : "note"),
      parentSourceId: sourceMeta?.parentSourceId ?? q?.id ?? note?.id ?? note?.sourceRef?.docId,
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
      title={
        sourceMeta?.title
          ? `Review & save flashcards · ${sourceMeta.title}`
          : note
            ? `Medical flashcards · “${note.title}”`
            : q
              ? `Medical flashcards · ${q.sourceFact.title}`
              : "New medical flashcard"
      }
      width="max-w-3xl"
    >
      <div className="space-y-3 text-sm">
        {/* Deck + Exam Focus bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-app-border bg-app-bg/50 px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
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
                {d.label}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center overflow-hidden rounded-lg border border-app-border bg-app-surface text-xs" role="group" aria-label="Exam focus">
            <button
              type="button"
              onClick={() => setExamFocus("preclinical")}
              className={`px-2.5 py-1 font-medium transition ${
                examFocus === "preclinical" ? "bg-app-accent text-white" : "text-app-muted hover:text-app-text"
              }`}
              title="Emphasize pathophysiology, biochemistry, microbiology, histopathology, and drug mechanisms"
            >
              Preclinical
            </button>
            <button
              type="button"
              onClick={() => setExamFocus("clinical")}
              className={`border-l border-app-border px-2.5 py-1 font-medium transition ${
                examFocus === "clinical" ? "bg-app-accent text-white" : "text-app-muted hover:text-app-text"
              }`}
              title="Emphasize initial vs gold-standard investigations, first-line management, red flags, and stabilization"
            >
              Clinical
            </button>
          </div>
        </div>

        {note && (
          <div className="rounded-lg bg-app-bg p-3 text-xs text-app-muted">
            {note.chapterTitle && <div className="mb-1 font-semibold text-app-text">{note.chapterTitle}</div>}
            <div className="line-clamp-3 whitespace-pre-wrap">{note.text}</div>
          </div>
        )}

        {!note && q && (
          <div className="space-y-1.5 rounded-lg border border-app-border bg-app-bg p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 text-app-muted">
              <span>
                <strong>{q.system}</strong>
                {q.explanation.faFactTag ? ` · ${q.explanation.faFactTag}` : ""}
              </span>
              <SourceAnchorLink sourceRef={q.sourceFact.ref} titleHint={q.sourceFact.title} compact />
            </div>
            {wrongChoice && correctChoice && (
              <p className="text-app-text">
                Pivot contrast: missed with <strong>{wrongChoice.id}. {wrongChoice.text}</strong> → key <strong>{correctChoice.id}. {correctChoice.text}</strong>
              </p>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {note && (
            <button type="button" className={btn.primary} onClick={() => void draftFromNote()} disabled={busy}>
              {busy ? "Distilling cards…" : cards.length ? "Draft more with AI" : "Generate high-yield cards (AI)"}
            </button>
          )}
          {!note && q && (
            <>
              <button type="button" className={btn.primary} onClick={() => void draftFromQuestion()} disabled={busy}>
                {busy ? "Extracting pivot cards…" : cards.length ? "Draft more with AI" : "Generate 1–3 pivot cards (AI)"}
              </button>
              <button type="button" className={btn.secondary} onClick={quickExtract} disabled={busy}>
                Quick-extract ($0)
              </button>
            </>
          )}
          <span className="text-[11px] text-app-muted">
            Single decision · Front &lt;30w · Back 1–8w or Cloze · Look-alike contrast
          </span>
        </div>

        {error && <p className="text-xs text-app-bad">{error}</p>}

        <div className="thin-scroll max-h-[50vh] space-y-3 overflow-y-auto pr-1">
          {cards.map((c, i) => {
            const isCloze = c.cardType === "cloze" || hasClozeSyntax(c.front);
            const fWords = wordCount(c.front);
            const bWords = wordCount(c.back);
            const leaks = detectContextLeaks(c.front);
            const isEnrich = c.action === "enrich_existing" && !!c.targetCardId;
            return (
              <div key={i} className="space-y-2 rounded-xl border border-app-border bg-app-surface p-3">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      isEnrich ? "bg-app-good-soft text-app-good" : "bg-app-accent-soft text-app-accent"
                    }`}
                  >
                    {isEnrich ? "Enrich existing card" : "New card"}
                  </span>
                  {isEnrich && (
                    <button
                      type="button"
                      className="text-[11px] text-app-muted underline hover:text-app-text"
                      onClick={() =>
                        setCards(cards.map((x, j) => (j === i ? { ...x, action: "create", targetCardId: null } : x)))
                      }
                    >
                      Save as new instead
                    </button>
                  )}
                  <select
                    className={`${inputBase} w-auto py-0.5 text-xs font-medium`}
                    value={isCloze ? "cloze" : "qa"}
                    aria-label="Card format"
                    onChange={(e) => {
                      const nextType = e.target.value as FlashcardType;
                      setCards(
                        cards.map((x, j) =>
                          j === i ? { ...x, cardType: nextType, back: nextType === "cloze" ? "" : x.back } : x,
                        ),
                      );
                    }}
                  >
                    <option value="qa">Q&amp;A</option>
                    <option value="cloze">Cloze ({"{{c1::...}}"})</option>
                  </select>
                  <select
                    className={`${inputBase} w-auto py-0.5 text-xs font-medium`}
                    value={c.cognitiveLevel ?? "diagnosis"}
                    aria-label="Cognitive level"
                    onChange={(e) =>
                      setCards(
                        cards.map((x, j) => (j === i ? { ...x, cognitiveLevel: e.target.value as FlashcardCognitiveLevel } : x)),
                      )
                    }
                  >
                    {COGNITIVE_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {COGNITIVE_LEVEL_META[lvl].label}
                      </option>
                    ))}
                  </select>
                  <span className="flex-1" />
                  <span className={`text-[11px] tabular-nums ${fWords > 30 ? "font-semibold text-app-amber" : "text-app-muted"}`}>
                    Front: {fWords}/30w
                  </span>
                  <button
                    type="button"
                    className="ml-1 text-xs text-app-bad hover:underline"
                    onClick={() => setCards(cards.filter((_, j) => j !== i))}
                  >
                    Remove
                  </button>
                </div>

                {leaks.length > 0 && (
                  <p className="rounded-md bg-app-amber-soft px-2.5 py-1 text-[11px] font-medium text-app-amber">
                    Context leak detected ({leaks.join(", ")}) — rewrite front so it stands alone without the source.
                  </p>
                )}

                <div className={isCloze ? "space-y-1.5" : "grid gap-2 sm:grid-cols-[1.5fr_1fr]"}>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-app-muted">
                      {isCloze ? "Cloze sentence (use {{c1::answer}})" : "Front (decisive clinical prompt, <30 words)"}
                    </span>
                    <textarea
                      className={`${input} min-h-16 text-xs`}
                      value={c.front}
                      onChange={(e) => setCards(cards.map((x, j) => (j === i ? { ...x, front: e.target.value } : x)))}
                    />
                    {isCloze && hasClozeSyntax(c.front) && (
                      <div className="mt-1 rounded bg-app-bg px-2 py-1 text-[11px] text-app-muted">
                        Preview: <span className="text-app-text">{maskClozeFront(c.front)}</span>
                      </div>
                    )}
                  </label>
                  {!isCloze && (
                    <label className="block">
                      <span className="mb-1 flex items-center justify-between text-xs font-medium text-app-muted">
                        <span>Back (1–8 words)</span>
                        <span className={bWords > 8 ? "font-semibold text-app-amber" : ""}>{bWords}/8w</span>
                      </span>
                      <textarea
                        className={`${input} min-h-16 text-xs font-medium`}
                        value={c.back}
                        placeholder="Short, unambiguous answer…"
                        onChange={(e) => setCards(cards.map((x, j) => (j === i ? { ...x, back: e.target.value } : x)))}
                      />
                    </label>
                  )}
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-app-muted">Mechanism pearl (1–2 sentences)</span>
                    <textarea
                      className={`${input} min-h-14 text-xs`}
                      value={c.mechanismPearl ?? c.context ?? ""}
                      placeholder="Pathophysiology, rationale, or Tutor Mode hook…"
                      onChange={(e) =>
                        setCards(
                          cards.map((x, j) =>
                            j === i ? { ...x, mechanismPearl: e.target.value, context: e.target.value || undefined } : x,
                          ),
                        )
                      }
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-app-muted">Look-alike contrast (vs closest mimic)</span>
                    <textarea
                      className={`${input} min-h-14 text-xs`}
                      value={c.distractorContrast ?? ""}
                      placeholder="Separates this answer from its closest mimic or missed choice…"
                      onChange={(e) =>
                        setCards(cards.map((x, j) => (j === i ? { ...x, distractorContrast: e.target.value } : x)))
                      }
                    />
                  </label>
                </div>

                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-app-muted">Tags (comma-separated)</span>
                  <input
                    className={`${input} py-1 text-xs`}
                    value={(c.tags ?? []).join(", ")}
                    placeholder="e.g. Cardiology, Pharmacology"
                    onChange={(e) =>
                      setCards(
                        cards.map((x, j) =>
                          j === i
                            ? {
                                ...x,
                                tags: e.target.value
                                  .split(",")
                                  .map((t) => t.trim())
                                  .filter(Boolean),
                              }
                            : x,
                        ),
                      )
                    }
                  />
                </label>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-app-border pt-3">
          <button
            type="button"
            className={btn.ghost}
            onClick={() =>
              setCards([
                ...cards,
                {
                  action: "create",
                  targetCardId: null,
                  cardType: "qa",
                  front: "",
                  back: "",
                  mechanismPearl: "",
                  distractorContrast: "",
                  cognitiveLevel: "diagnosis",
                  tags: q?.system ? [q.system] : [],
                  tier: "key_fact",
                },
              ])
            }
          >
            + Write Q&amp;A card
          </button>
          <button
            type="button"
            className={btn.ghost}
            onClick={() =>
              setCards([
                ...cards,
                {
                  action: "create",
                  targetCardId: null,
                  cardType: "cloze",
                  front: "",
                  back: "",
                  mechanismPearl: "",
                  distractorContrast: "",
                  cognitiveLevel: "mechanism",
                  tags: q?.system ? [q.system] : [],
                  tier: "big_picture",
                },
              ])
            }
          >
            + Write Cloze card
          </button>
          <span className="flex-1" />
          <button type="button" className={btn.secondary} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={btn.primary} disabled={!valid.length} onClick={() => void save()}>
            {enrichCount > 0 && createCount > 0
              ? `Create ${createCount} & Enrich ${enrichCount}`
              : enrichCount > 0
                ? `Enrich ${enrichCount} existing card${enrichCount === 1 ? "" : "s"}`
                : `Add ${valid.length || ""} to ${FLASHCARD_DECKS.find((d) => d.id === deck)?.short ?? "review deck"}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}
