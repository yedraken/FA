"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { FlashcardMaker } from "@/components/notes/FlashcardMaker";
import { Markdown } from "@/components/ui/Markdown";
import { hasKey, imageReaderConfig, tutorAiConfig, useAiSettings } from "@/lib/ai/client";
import { modelSupportsVision, type ImagePart } from "@/lib/ai/providers";
import { PERSONA_KICKOFF, tutorKickoff, tutorSimplifyPrompt, type TutorMode, type TutorPhase } from "@/lib/ai/prompts/tutor";
import { PERSONA_LABEL, type WardPersona } from "@/lib/ward/types";
import { extractInsights, makeTutorSessionFlashcards, tutorReply, type DraftFlashcard } from "@/lib/ai/service";
import { getOne, putOne } from "@/lib/db/qbankDb";
import { examFocusForExam } from "@/lib/flashcards/medicalPipeline";
import { useGuidelineStyle } from "@/lib/guidelines";
import { getBuiltInAtlasMedia } from "@/lib/media/atlasDiagrams";
import { allFlashcards, createNote, notesForConcept } from "@/lib/notes";
import type { Question, TutorMessage, TutorThread } from "@/lib/types";
import { uid } from "@/lib/util/id";

function dataUrlToRasterImagePart(dataUrl?: string): ImagePart | null {
  if (!dataUrl) return null;
  const m = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,(.+)$/i);
  if (!m) return null;
  const mimeType = m[1].toLowerCase() === "image/jpg" ? "image/jpeg" : m[1].toLowerCase();
  return { mimeType, base64: m[2] };
}

interface Props {
  q: Question;
  phase: TutorPhase;
  selected?: string;
  struck: string[];
  /** e.g. timed block still running */
  locked?: string;
  /** open straight into a ward role (2 AM nurse page, skeptical consultant, rounds attending) */
  initialPersona?: WardPersona | null;
  onClose: () => void;
}

interface ChipAction {
  label: string;
  prompt: string;
  nextMode?: TutorMode;
  nextSimplify?: boolean;
}

function buildChips(q: Question, phase: TutorPhase, mode: TutorMode, selected?: string): ChipAction[] {
  if (mode === "big_idea") {
    return [
      {
        label: "Got the big idea → quiz the details",
        prompt: "I've got the big picture — now quiz me on the fine testable details and exact discriminators.",
        nextMode: "details",
      },
      {
        label: "Simplify + why it's tested",
        prompt: tutorSimplifyPrompt(phase),
        nextSimplify: true,
      },
      ...(phase === "pre"
        ? [
            { label: "Walk me through the big picture", prompt: "Check my understanding of the big overarching idea here before we look at details." },
            ...(selected ? [{ label: `Test my reasoning on ${selected}`, prompt: `I'm leaning toward ${selected} — test whether my big-picture reasoning holds up.` }] : []),
          ]
        : [
            ...(selected && selected !== q.correctChoiceId
              ? [{ label: `Why is ${selected} wrong here?`, prompt: `Why does ${selected} fail the core logic here?` }]
              : [{ label: "What's the big-picture rule?", prompt: "Summarize the overarching clinical/physiological rule this question is testing." }]),
          ]),
    ];
  }

  if (mode === "details") {
    return [
      {
        label: "Back to the big picture",
        prompt: "Step back and check my grasp of the big overarching idea first.",
        nextMode: "big_idea",
      },
      {
        label: "Simplify + why it's tested",
        prompt: tutorSimplifyPrompt(phase),
        nextSimplify: true,
      },
      ...(phase === "pre"
        ? [
            { label: "Which clue rules out the mimic?", prompt: "Which specific clue in the stem discriminates between the leading mechanism and its closest mimic?" },
            { label: "Drill the exact detail", prompt: "Quiz me on the fine mechanism, enzyme, or cutoff the lead-in hinges on without revealing the answer." },
          ]
        : [
            { label: "Compare vs closest distractor", prompt: "Compare the keyed answer against the closest distractor side by side on the discriminating detail." },
            { label: "Quiz high-yield exceptions", prompt: "Ask me one follow-up detail or classic USMLE exception on this same concept." },
          ]),
    ];
  }

  const wrong = selected && selected !== q.correctChoiceId;
  return [
    { label: "Simplify + why it's tested", prompt: tutorSimplifyPrompt(phase), nextSimplify: true },
    ...(phase === "pre"
      ? [
          { label: "Give me a hint", prompt: "Give me a hint." },
          { label: "Which clue matters most?", prompt: "Which clue in the vignette matters most?" },
          ...(selected ? [{ label: `Test my pick (${selected})`, prompt: `I'm leaning toward ${selected} — test my reasoning.` }] : []),
        ]
      : [
          ...(wrong ? [{ label: `Why is ${selected} wrong here?`, prompt: `Why is ${selected} wrong here?` }] : [{ label: "How is this tested next?", prompt: "How would they test this concept next?" }]),
          { label: "Compare vs distractor", prompt: "Compare the answer with the closest distractor." },
        ]),
  ];
}

export function TutorPanel({ q, phase, selected, struck, locked, initialPersona, onClose }: Props) {
  const settings = useAiSettings();
  const guidelineRegion = useGuidelineStyle();
  const tutorCfg = tutorAiConfig(settings);
  const canVision =
    (hasKey(settings) && modelSupportsVision(tutorCfg.provider, tutorCfg.model)) || !!imageReaderConfig(settings);
  const [messages, setMessages] = useState<TutorMessage[]>([]);
  const [mode, setMode] = useState<TutorMode>("big_idea");
  const [simplify, setSimplify] = useState(false);
  const [persona, setPersona] = useState<WardPersona | null>(initialPersona ?? null);
  const personaRef = useRef<WardPersona | null>(initialPersona ?? null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [cardDraft, setCardDraft] = useState<DraftFlashcard[] | null>(null);
  const [relatedNotes, setRelatedNotes] = useState<string[]>([]);
  const [stemImages, setStemImages] = useState<ImagePart[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeQidRef = useRef(q.id);

  // A new question starts a fresh thread. Resetting during render (rather than in an effect) means the
  // previous question's conversation is never painted against the new one, even for a frame.
  const [threadQid, setThreadQid] = useState(q.id);
  if (threadQid !== q.id) {
    setThreadQid(q.id);
    setMessages([]);
    setMode("big_idea");
    setSimplify(false);
    setError(null);
    setBusy(false);
    setCardDraft(null);
    setRelatedNotes([]);
    setStemImages([]);
  }

  // Runs in the same task as the commit, so a reply that resolves later for the old question fails the
  // activeQidRef check instead of landing in the new thread.
  useLayoutEffect(() => {
    if (activeQidRef.current === q.id) return;
    activeQidRef.current = q.id;
    abortRef.current?.abort();
  }, [q.id]);

  useEffect(() => {
    let alive = true;
    getOne("tutorThreads", q.id).then((t) => {
      if (!alive || !t || activeQidRef.current !== q.id) return;
      setMessages(t.messages ?? []);
      if (t.mode) setMode(t.mode);
      if (typeof t.simplify === "boolean") setSimplify(t.simplify);
      if (!initialPersona) {
        personaRef.current = t.persona ?? null;
        setPersona(t.persona ?? null);
      }
    });
    // Cross-session memory: load learner notes on this question/concept
    void notesForConcept(q)
      .then(({ direct, related }) => {
        if (!alive || activeQidRef.current !== q.id) return;
        const combined = [...direct, ...related]
          .slice(0, 3)
          .map((n) => `${n.title ? `${n.title}: ` : ""}${n.text}`.trim())
          .filter(Boolean);
        setRelatedNotes(combined);
      })
      .catch(() => {
        /* ignore note memory lookup errors */
      });
    // Vision: load up to 2 raster stem figures when a vision model is active
    if (canVision && q.images?.length) {
      const visibleFigures = q.images.filter((im) => !im.graphSpec && (phase === "post" || (im.placement ?? "stem") === "stem")).slice(0, 2);
      void (async () => {
        const parts: ImagePart[] = [];
        for (const im of visibleFigures) {
          let dataUrl: string | undefined;
          if (im.mediaId) {
            const m = (await getOne("media", im.mediaId).catch(() => undefined)) ?? getBuiltInAtlasMedia(im.mediaId);
            dataUrl = m?.dataUrl;
          } else if (im.assetId) {
            const a = await getOne("assets", im.assetId).catch(() => undefined);
            dataUrl = a?.dataUrl;
          }
          const part = dataUrlToRasterImagePart(dataUrl);
          if (part) parts.push(part);
        }
        if (alive && activeQidRef.current === q.id) setStemImages(parts);
      })();
    }
    return () => {
      alive = false;
    };
  }, [q, initialPersona, canVision, phase]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  const persist = async (msgs: TutorMessage[], nextMode: TutorMode = mode, nextSimplify: boolean = simplify, forQid: string = q.id) => {
    const p = personaRef.current;
    const thread: TutorThread = { questionId: forQid, messages: msgs, updatedAt: Date.now(), mode: nextMode, simplify: nextSimplify, ...(p ? { persona: p } : {}) };
    await putOne("tutorThreads", thread);
  };

  const updateMode = (nextMode: TutorMode) => {
    setMode(nextMode);
    if (messages.length > 0) void persist(messages, nextMode, simplify);
  };

  const toggleSimplify = () => {
    const nextSimplify = !simplify;
    setSimplify(nextSimplify);
    if (messages.length > 0) void persist(messages, mode, nextSimplify);
  };

  const send = async (text: string, hidden = false, opts?: { mode?: TutorMode; simplify?: boolean }) => {
    const content = text.trim();
    if (!content || busy) return;
    if (!hasKey(settings)) {
      openSettings();
      return;
    }
    const targetQid = q.id;
    const activeMode = opts?.mode ?? mode;
    const activeSimplify = opts?.simplify ?? simplify;
    if (opts?.mode && opts.mode !== mode) setMode(opts.mode);
    if (opts?.simplify !== undefined && opts.simplify !== simplify) setSimplify(opts.simplify);

    setError(null);
    const userMsg: TutorMessage = { id: uid("tm"), role: "user", content, createdAt: Date.now(), phase, hidden };
    const next = [...messages, userMsg];
    setMessages(next);
    if (!hidden) setInput("");
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const reply = await tutorReply(
        q,
        {
          phase,
          selected,
          struck,
          mode: activeMode,
          simplify: activeSimplify,
          persona: personaRef.current,
          relatedNotes: relatedNotes.length ? relatedNotes : undefined,
          faExcerpt: q.sourceFact.ref?.excerpt,
          attachedFigureCount: stemImages.length,
        },
        next.map((m) => ({ role: m.role, content: m.content })),
        ctrl.signal,
        stemImages.length ? stemImages : undefined,
      );
      if (ctrl.signal.aborted) {
        if (activeQidRef.current === targetQid) setMessages(messages);
        return;
      }
      const done = [...next, { id: uid("tm"), role: "assistant" as const, content: reply || "…", createdAt: Date.now(), phase }];
      await persist(done, activeMode, activeSimplify, targetQid);
      if (activeQidRef.current === targetQid) setMessages(done);
    } catch (e) {
      if (activeQidRef.current !== targetQid) return;
      setMessages(messages); // roll back the unanswered user turn
      if ((e as Error).name !== "AbortError" && !ctrl.signal.aborted) {
        setError((e as Error).message);
      }
      if (!hidden) setInput(content);
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
      if (activeQidRef.current === targetQid) setBusy(false);
    }
  };

  const saveInsight = async (m: TutorMessage) => {
    const note = await createNote({ text: m.content, source: "tutor", q, starred: true });
    const updated = messages.map((x) => (x.id === m.id ? { ...x, savedNoteId: note.id } : x));
    setMessages(updated);
    await persist(updated);
    setToast("Saved to Notes ★");
  };

  const insights = async () => {
    const visible = messages.filter((m) => !m.hidden);
    if (!visible.length) return;
    const targetQid = q.id;
    setBusy(true);
    setError(null);
    try {
      const list = await extractInsights(
        q,
        visible.map((m) => ({ role: m.role, content: m.content })),
      );
      for (const i of list) await createNote({ title: i.title, text: i.text, source: "insight", q });
      if (activeQidRef.current !== targetQid) return;
      setToast(list.length ? `Saved ${list.length} insight${list.length > 1 ? "s" : ""} to Notes` : "No clear insights yet — keep going");
    } catch (e) {
      if (activeQidRef.current !== targetQid) return;
      setError((e as Error).message);
    } finally {
      if (activeQidRef.current === targetQid) setBusy(false);
    }
  };

  const makeCardsFromChat = async () => {
    const visible = messages.filter((m) => !m.hidden);
    if (!visible.length || busy) return;
    if (!hasKey(settings)) {
      openSettings();
      return;
    }
    const targetQid = q.id;
    setBusy(true);
    setError(null);
    try {
      const existingCards = await allFlashcards().catch(() => []);
      const drafted = await makeTutorSessionFlashcards({
        anchorTitle: q.explanation.faFactTag || q.sourceFact.title || q.system,
        messages: visible.map((m) => ({ role: m.role, content: m.content })),
        examFocus: examFocusForExam(q.exam),
        guidelineRegion,
        existingCards,
      });
      if (activeQidRef.current !== targetQid) return;
      if (!drafted.length) {
        setToast("No standalone flashcard pearls found in this chat yet.");
        return;
      }
      setCardDraft(drafted);
    } catch (e) {
      if (activeQidRef.current !== targetQid) return;
      setError((e as Error).message);
    } finally {
      if (activeQidRef.current === targetQid) setBusy(false);
    }
  };

  const clear = async () => {
    abortRef.current?.abort();
    setMessages([]);
    await persist([], mode, simplify);
  };

  const visible = messages.filter((m) => !m.hidden);
  const phaseStarted = messages.some((m) => m.phase === phase);
  const quickChips: ChipAction[] = persona
    ? phaseStarted
      ? [{ label: `Start: ${PERSONA_LABEL[persona]}`, prompt: PERSONA_KICKOFF[persona] }]
      : []
    : buildChips(q, phase, mode, selected);

  return (
    <aside className="pt-safe pb-safe fixed inset-0 z-40 flex flex-col bg-ex-bg text-ex-text lg:static lg:inset-auto lg:z-auto lg:w-[420px] lg:shrink-0 lg:border-l lg:border-ex-border lg:p-0" aria-label="Socratic tutor">
      <div className="flex items-center gap-1.5 bg-ex-bar px-3 py-2 text-ex-bar-text">
        <span className="text-sm font-semibold">Socratic Tutor</span>
        <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] uppercase tracking-wide">{phase === "pre" ? "Answer hidden" : "Debrief"}</span>
        {stemImages.length > 0 && (
          <span className="rounded bg-emerald-400/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-100" title="Attached stem figure(s) sent to vision model">
            Vision
          </span>
        )}
        {relatedNotes.length > 0 && (
          <span className="rounded bg-sky-400/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-100" title={`Using ${relatedNotes.length} saved note(s) on this concept`}>
            {relatedNotes.length} note{relatedNotes.length === 1 ? "" : "s"}
          </span>
        )}
        <span className="flex-1" />
        {visible.length > 1 && (
          <>
            <button type="button" onClick={() => void makeCardsFromChat()} disabled={busy} className="rounded px-2 py-0.5 text-xs hover:bg-white/10" title="Distill this tutor conversation into review-ready flashcards">
              Make cards
            </button>
            <button type="button" onClick={() => void insights()} disabled={busy} className="rounded px-2 py-0.5 text-xs hover:bg-white/10" title="Turn this conversation into saved insights">
              ★ Notes
            </button>
          </>
        )}
        {visible.length > 0 && (
          <button type="button" onClick={() => void clear()} disabled={busy} className="rounded px-2 py-0.5 text-xs hover:bg-white/10">
            Clear
          </button>
        )}
        <button type="button" onClick={onClose} className="rounded px-2 text-sm hover:bg-white/10" aria-label="Close tutor">
          ✕
        </button>
      </div>

      {!locked && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ex-border bg-ex-panel px-3 py-1.5 text-xs">
          <div className="flex items-center gap-0.5 rounded-md border border-ex-border bg-ex-bg p-0.5" role="radiogroup" aria-label="Tutor focus">
            {(
              [
                ["big_idea", "1 · Big ideas"],
                ["details", "2 · Details"],
                ["open", "Open"],
              ] as [TutorMode, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={mode === id}
                onClick={() => updateMode(id)}
                className={`rounded px-2 py-0.5 font-medium transition ${
                  mode === id ? "bg-ex-nav-active text-white" : "text-ex-muted hover:text-ex-text"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <select
            value={persona ?? ""}
            onChange={(e) => {
              const p = (e.target.value || null) as WardPersona | null;
              setPersona(p);
              personaRef.current = p;
              if (messages.length > 0) void persist(messages);
            }}
            className="rounded border border-ex-border bg-ex-bg px-1.5 py-0.5 text-xs text-ex-text"
            aria-label="Tutor role"
            title="Play a ward role instead of the Socratic tutor"
          >
            <option value="">Socratic tutor</option>
            {(Object.keys(PERSONA_LABEL) as WardPersona[]).map((p) => (
              <option key={p} value={p}>
                {PERSONA_LABEL[p]}
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-pressed={simplify}
            onClick={toggleSimplify}
            title="Plain-language biomedical intuition + why USMLE tests this (no childish analogies)"
            className={`rounded-md border px-2.5 py-0.5 font-medium transition ${
              simplify
                ? "border-ex-nav-active bg-ex-nav-active/15 text-ex-text"
                : "border-ex-border bg-ex-bg text-ex-muted hover:text-ex-text"
            }`}
          >
            {simplify ? "✓ Simplify" : "Simplify"}
          </button>
        </div>
      )}

      {locked ? (
        <div className="p-5 text-sm text-ex-muted">{locked}</div>
      ) : (
        <>
          <div ref={scrollRef} className="thin-scroll flex-1 space-y-3 overflow-y-auto p-3 text-[14px]">
            {!phaseStarted && (
              <div className="rounded-lg border border-ex-border bg-ex-panel p-3 text-sm">
                <p className="mb-2.5">
                  Start by checking the <strong>big picture</strong>, then zoom into the exact high-yield <strong>details</strong> — or click <strong>Simplify</strong> for plain biomedical intuition and why the exam tests this.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void send(persona ? PERSONA_KICKOFF[persona] : tutorKickoff(phase, mode, simplify), true)}
                    disabled={busy}
                    className="rounded-md bg-ex-nav-active px-3 py-1.5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-60"
                  >
                    {persona ? `Start: ${PERSONA_LABEL[persona]}` : mode === "big_idea" ? "Check big idea first" : mode === "details" ? "Quiz fine details" : phase === "pre" ? "Start guided reasoning" : "Start debrief"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void send(tutorSimplifyPrompt(phase), false, { simplify: true })}
                    disabled={busy}
                    className="rounded-md border border-ex-border bg-ex-bg px-3 py-1.5 text-sm font-medium text-ex-text hover:bg-white/60 disabled:opacity-60"
                  >
                    Simplify &amp; why it&apos;s tested
                  </button>
                </div>
                {!hasKey(settings) && (
                  <p className="mt-2 text-xs text-ex-muted">
                    Needs an AI provider —{" "}
                    <button type="button" className="underline" onClick={openSettings}>
                      add a key
                    </button>
                    .
                  </p>
                )}
              </div>
            )}
            {visible.map((m) => (
              <div key={m.id} className={m.role === "user" ? "flex justify-end" : ""}>
                <div className={`max-w-[92%] rounded-lg px-3 py-2 ${m.role === "user" ? "bg-ex-nav-active text-white" : "border border-ex-border bg-ex-panel"}`}>
                  {m.role === "assistant" ? <Markdown text={m.content} className="[&_p:last-child]:mb-0" /> : <p className="whitespace-pre-wrap">{m.content}</p>}
                  {m.role === "assistant" && (
                    <div className="mt-1.5 flex items-center justify-end gap-3">
                      <button
                        type="button"
                        onClick={() => void send(tutorSimplifyPrompt(phase, m.content), false, { simplify: true })}
                        disabled={busy}
                        className="text-xs text-ex-muted hover:text-ex-text disabled:opacity-50"
                        title="Re-explain in plain biomedical terms + why USMLE tests this"
                      >
                        Simplify
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveInsight(m)}
                        disabled={!!m.savedNoteId}
                        className="text-xs text-ex-muted hover:text-ex-text disabled:text-amber-600"
                        title="Save this reply to your notes (starred)"
                      >
                        {m.savedNoteId ? "★ Saved" : "☆ Save insight"}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {busy && <div className="w-16 animate-pulse rounded-lg border border-ex-border bg-ex-panel px-3 py-2 text-center">···</div>}
            {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-600">{error}</p>}
          </div>

          <div className="border-t border-ex-border p-3">
            <div className="mb-2 flex flex-wrap gap-1.5">
              {quickChips.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => void send(c.prompt, false, { mode: c.nextMode, simplify: c.nextSimplify })}
                  disabled={busy}
                  className="rounded-full border border-ex-border px-2.5 py-1 text-xs hover:bg-ex-panel disabled:opacity-50"
                >
                  {c.label}
                </button>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send(input);
              }}
              className="flex gap-2"
            >
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
                rows={2}
                placeholder={phase === "pre" ? "Your reasoning or a question… (Enter to send)" : "Ask a follow-up… (Enter to send)"}
                className="min-h-[44px] flex-1 resize-none rounded-md border border-ex-border bg-ex-bg px-2.5 py-2 text-sm text-ex-text focus:outline-none"
              />
              {busy ? (
                <button type="button" onClick={() => abortRef.current?.abort()} className="rounded-md border border-ex-border bg-ex-panel px-3 text-sm font-semibold text-ex-text hover:bg-ex-bg">
                  Stop
                </button>
              ) : (
                <button type="submit" disabled={!input.trim()} className="rounded-md bg-ex-nav-active px-3 text-sm font-semibold text-white disabled:opacity-50">
                  Send
                </button>
              )}
            </form>
            {toast && <p className="mt-2 text-xs text-amber-600">{toast}</p>}
          </div>
        </>
      )}
      <FlashcardMaker
        open={!!cardDraft}
        q={q}
        missedChoiceId={selected && selected !== q.correctChoiceId ? selected : undefined}
        initialDeck="clinical_pearls"
        initialCards={cardDraft ?? undefined}
        sourceMeta={{
          title: `Tutor chat · ${q.sourceFact.title}`,
          topic: q.explanation.faFactTag || q.sourceFact.title,
          system: q.system,
          exam: q.exam,
          sourceRef: q.sourceFact.ref,
          sourceType: "tutor",
          parentSourceId: q.id,
        }}
        onClose={() => setCardDraft(null)}
        onDone={(n) => {
          setToast(`Saved ${n} flashcard${n === 1 ? "" : "s"} to FSRS Review`);
        }}
      />
    </aside>
  );
}
