"use client";

import { useEffect, useRef, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { Markdown } from "@/components/ui/Markdown";
import { hasKey, useAiSettings } from "@/lib/ai/client";
import { TUTOR_KICKOFF, type TutorPhase } from "@/lib/ai/prompts/tutor";
import { extractInsights, tutorReply } from "@/lib/ai/service";
import { getOne, putOne } from "@/lib/db/qbankDb";
import { createNote } from "@/lib/notes";
import type { Question, TutorMessage, TutorThread } from "@/lib/types";
import { uid } from "@/lib/util/id";

interface Props {
  q: Question;
  phase: TutorPhase;
  selected?: string;
  struck: string[];
  /** e.g. timed block still running */
  locked?: string;
  onClose: () => void;
}

function chips(q: Question, phase: TutorPhase, selected?: string): string[] {
  if (phase === "pre") {
    return [
      "Give me a hint",
      "Which clue in the vignette matters most?",
      "What is the question actually asking?",
      ...(selected ? [`I'm leaning toward ${selected} — test my reasoning`] : []),
    ];
  }
  const wrong = selected && selected !== q.correctChoiceId;
  return [
    ...(wrong ? [`Why is ${selected} wrong here?`] : ["How would they test this concept next?"]),
    "Explain the mechanism step by step",
    "Compare the answer with the closest distractor",
    "Quiz me on this concept",
  ];
}

export function TutorPanel({ q, phase, selected, struck, locked, onClose }: Props) {
  const settings = useAiSettings();
  const [messages, setMessages] = useState<TutorMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    setMessages([]);
    setError(null);
    getOne("tutorThreads", q.id).then((t) => alive && setMessages(t?.messages ?? []));
    return () => {
      alive = false;
    };
  }, [q.id]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  const persist = async (msgs: TutorMessage[]) => {
    const thread: TutorThread = { questionId: q.id, messages: msgs, updatedAt: Date.now() };
    await putOne("tutorThreads", thread);
  };

  const send = async (text: string, hidden = false) => {
    const content = text.trim();
    if (!content || busy) return;
    if (!hasKey(settings)) {
      openSettings();
      return;
    }
    setError(null);
    const userMsg: TutorMessage = { id: uid("tm"), role: "user", content, createdAt: Date.now(), phase, hidden };
    const next = [...messages, userMsg];
    setMessages(next);
    setInput("");
    setBusy(true);
    try {
      const reply = await tutorReply(
        q,
        { phase, selected, struck },
        next.map((m) => ({ role: m.role, content: m.content })),
      );
      const done = [...next, { id: uid("tm"), role: "assistant" as const, content: reply || "…", createdAt: Date.now(), phase }];
      setMessages(done);
      await persist(done);
    } catch (e) {
      setError((e as Error).message);
      setMessages(messages); // roll back the unanswered user turn
      if (!hidden) setInput(content);
    } finally {
      setBusy(false);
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
    setBusy(true);
    setError(null);
    try {
      const list = await extractInsights(
        q,
        visible.map((m) => ({ role: m.role, content: m.content })),
      );
      for (const i of list) await createNote({ title: i.title, text: i.text, source: "insight", q });
      setToast(list.length ? `Saved ${list.length} insight${list.length > 1 ? "s" : ""} to Notes` : "No clear insights yet — keep going");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    setMessages([]);
    await persist([]);
  };

  const visible = messages.filter((m) => !m.hidden);
  const phaseStarted = messages.some((m) => m.phase === phase);

  return (
    <aside className="fixed inset-0 z-40 flex flex-col bg-ex-bg text-ex-text lg:static lg:inset-auto lg:z-auto lg:w-[420px] lg:shrink-0 lg:border-l lg:border-ex-border" aria-label="Socratic tutor">
      <div className="flex items-center gap-2 bg-ex-bar px-3 py-2 text-ex-bar-text">
        <span className="text-sm font-semibold">Socratic Tutor</span>
        <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] uppercase tracking-wide">{phase === "pre" ? "Answer hidden" : "Debrief"}</span>
        <span className="flex-1" />
        {visible.length > 1 && (
          <button onClick={() => void insights()} disabled={busy} className="rounded px-2 py-0.5 text-xs hover:bg-white/10" title="Turn this conversation into saved insights">
            ★ Save insights
          </button>
        )}
        {visible.length > 0 && (
          <button onClick={() => void clear()} disabled={busy} className="rounded px-2 py-0.5 text-xs hover:bg-white/10">
            Clear
          </button>
        )}
        <button onClick={onClose} className="rounded px-2 text-sm hover:bg-white/10" aria-label="Close tutor">
          ✕
        </button>
      </div>

      {locked ? (
        <div className="p-5 text-sm text-ex-muted">{locked}</div>
      ) : (
        <>
          <div ref={scrollRef} className="thin-scroll flex-1 space-y-3 overflow-y-auto p-3 text-[14px]">
            {!phaseStarted && (
              <div className="rounded-lg border border-ex-border bg-ex-panel p-3 text-sm">
                <p className="mb-2">
                  {phase === "pre"
                    ? "I'll ask you questions that walk you to the answer without giving it away. You can also ask me anything."
                    : "Let's debrief: I'll probe your reasoning, then nail down the discriminator. Ask follow-ups anytime."}
                </p>
                <button
                  onClick={() => void send(TUTOR_KICKOFF[phase], true)}
                  disabled={busy}
                  className="rounded-md bg-ex-nav-active px-3 py-1.5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-60"
                >
                  {phase === "pre" ? "Start guided reasoning" : "Start debrief"}
                </button>
                {!hasKey(settings) && (
                  <p className="mt-2 text-xs text-ex-muted">
                    Needs an AI provider —{" "}
                    <button className="underline" onClick={openSettings}>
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
                    <div className="mt-1 flex justify-end">
                      <button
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
              {chips(q, phase, selected).map((c) => (
                <button key={c} onClick={() => void send(c)} disabled={busy} className="rounded-full border border-ex-border px-2.5 py-1 text-xs hover:bg-ex-panel disabled:opacity-50">
                  {c}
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
              <button type="submit" disabled={busy || !input.trim()} className="rounded-md bg-ex-nav-active px-3 text-sm font-semibold text-white disabled:opacity-50">
                Send
              </button>
            </form>
            {toast && <p className="mt-2 text-xs text-amber-600">{toast}</p>}
          </div>
        </>
      )}
    </aside>
  );
}
