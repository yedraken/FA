"use client";
import { useState } from "react";
import { help, record, teaching, type Coaching } from "@/lib/ward/continuity";
import type { WardEncounter as Case } from "@/lib/ward/types";
import { uid } from "@/lib/util/id";
import { btn, input } from "@/components/ui/buttons";

function coach(e: Case, c: Coaching) {
  const r = record(e),
    v = r.current || e.truth!.vitals;
  const last = r.timeline.filter((t) => t.coach?.role === c.role).at(-1);
  const obs =
    "HR " +
    v.hr +
    " · BP " +
    v.bp +
    " · RR " +
    v.rr +
    " · SpO₂ " +
    v.spo2 +
    "%";
  const read = r.orders.filter((x) => x.read || x.result).at(-1);
  const pending = r.orders
    .filter((x) => x.status === "pending")
    .map((x) => x.test);
  const summary = [
    obs,
    r.ddx?.leading && "Working diagnosis: " + r.ddx.leading,
    read && [read.test, read.read, read.result].filter(Boolean).join(" · "),
    pending.length ? "Pending: " + pending.join(", ") : "",
    r.timeline.filter((x) => x.kind === "treat" || x.kind === "escalate").at(-1)
      ?.reply,
  ]
    .filter(Boolean)
    .join("\n");
  if (c.role === "Nurse")
    return c.delegate
      ? "I’ll repeat observations in five minutes."
      : summary +
          "\n" +
          (r.medications?.length
            ? "Medication decisions recorded: " +
              r.medications.map((m) => m.med + " " + m.decision).join(", ")
            : "Any medication concerns to flag?");
  const statement = c.message.split(" · ").slice(1).join(" · ").trim();
  const earlier = e.turns
    .filter((t) => t.coach?.role === c.role)
    .map((t) => t.coach!.message)
    .join(" ");
  const already = (rx: RegExp) => rx.test(earlier + " " + statement);
  const questions = [
    /ecg|st elevation|st depression/i.test(statement) &&
      !already(/V[1-6]|aV[FLR]|lead (I|II|III)/i) &&
      "Which leads support your interpretation?",
    /differential/i.test(c.message) &&
      !already(/against|less likely|exclude/i) &&
      "Which finding argues against your closest alternative?",
    /already|contacted|escalated/i.test(statement) &&
      "What change would prompt a further call?",
    !r.timeline.some((t) => t.kind === "ask") &&
      "Which history finding would change the urgency?",
    !r.timeline.some((t) => t.kind === "examine") &&
      "Which examination finding would change your plan?",
    !r.ddx && "What alternative must you exclude?",
    r.orders.find((x) => x.status === "image available" && !x.read) &&
      "What do you see on the available study?",
    !r.timeline.some((t) => t.kind === "treat") &&
      "What needs doing before the remaining results return?",
    !already(/contacted|escalated|called/i) &&
      !r.timeline.some((t) => t.kind === "escalate") &&
      "Who needs to know and how urgently?",
    "When will you reassess, and what would trigger a change of plan?",
    "What evidence would overturn your leading diagnosis?",
    "Which findings belong in handover?",
  ].filter((x): x is string => !!x);
  const next =
    questions.find((q) => !e.turns.some((t) => t.reply.includes(q))) ||
    "We’ve covered the main decisions. Hand over or commit your plan.";
  const focused =
    /investigation|findings/i.test(c.message) && read
      ? "Your study: " +
        [read.test, read.read, read.result].filter(Boolean).join(" · ")
      : "";
  const check = [
    [/situation|calling|patient/i, "situation"],
    [/history|background|previous/i, "background"],
    [/assessment|think|suspect|concern/i, "assessment"],
    [/recommend|please|review|request/i, "specific request"],
    [/now|urgent|immediate|within/i, "urgency"],
    [/no |denies|without/i, "negative findings"],
    [/because|given|suggests/i, "reasoning"],
  ] as const;
  if (/SBAR|presentation/i.test(c.message))
    return (
      "Presentation checklist · " +
      (c.message.split(/\s+/).length > 110 ? "Try shortening this. " : "") +
      "Check for " +
      (check
        .filter(([rx]) => !rx.test(c.message.replace(/^SBAR[^·]*·/, "")))
        .map(([, l]) => l)
        .join(", ") || "accuracy and brevity") +
      ". Keyword check only."
    );
  if (c.help)
    return [
      summary,
      next,
      "Compare the latest observations with admission. " + next,
      "Use the missing information to decide if waiting is safe. " + next,
      "Demonstration · Start with current stability: " +
        obs +
        ". State the immediate risk and what you need from the team.",
      "I’ll lead this review. " +
        summary +
        "\nPlease hand over using SBAR. You still enter orders and treatments.",
    ][c.help - 1];
  const intro =
    c.style === "Supportive"
      ? "Let’s work through one point together. "
      : c.style === "Strict examiner"
        ? "Justify your choice. "
        : c.style === "Socratic"
          ? "What assumption are you making? "
          : "";
  const follow =
    c.role === "Consultant" || /challenge/i.test(c.message)
      ? [
          "Which investigation changes management?",
          "What are you treating first?",
          "What competing diagnosis fits?",
        ][e.turns.filter((t) => t.coach?.role === c.role).length % 3]
      : next;
  return [
    statement && "You said “" + statement.slice(0, 160) + "”.",
    focused || (/advice/i.test(c.message) ? summary : ""),
    last && !statement
      ? "Following your earlier point (“" + last.input.slice(0, 90) + "”)…"
      : "",
    intro + follow,
  ]
    .filter(Boolean)
    .join("\n");
}
export function Dictate({ set }: { set: (s: string) => void }) {
  const [error, E] = useState("");
  function start() {
    const w = window as typeof window & {
      SpeechRecognition?: new () => Recognition;
      webkitSpeechRecognition?: new () => Recognition;
    };
    type Recognition = {
      lang: string;
      start(): void;
      onresult: (e: { results: { transcript: string }[][] }) => void;
      onerror: () => void;
    };
    const R = w.SpeechRecognition || w.webkitSpeechRecognition;
    try {
      if (!R) throw Error();
      const mic = new R();
      mic.lang = "en-GB";
      mic.onresult = (e) => {
        set(e.results[0][0].transcript);
        E("");
      };
      mic.onerror = () => E("Microphone unavailable. Type instead.");
      mic.start();
      E("Listening…");
    } catch {
      E("Speech unavailable. Type instead.");
    }
  }
  return (
    <>
      <button type="button" className={btn.ghost} onClick={start}>
        Dictate
      </button>{" "}
      <small>{error || "Device speech services may process audio."}</small>
    </>
  );
}
export function Team({
  e,
  save,
  busy,
  escalate,
}: {
  e: Case;
  save: (e: Case) => Promise<void>;
  busy: boolean;
  escalate?: (s: string) => void;
}) {
  const [role, R] = useState("Registrar"),
    [style, S] = useState(e.style || teaching[0]),
    [message, M] = useState(""),
    [action, A] = useState("Discuss findings");
  const turns = e.turns.filter((t) => t.coach?.role === role);
  const [talk, T] = useState(false);
  async function send(level?: number, delegate = false) {
    const c = {
      role,
      style,
      message: delegate
        ? "Repeat observations"
        : level
          ? help[level - 1]
          : action + " · " + message.trim(),
      help: level,
      delegate,
    };
    const reply = coach(e, c);
    await save({
      ...e,
      style,
      tasks: delegate
        ? [
            ...(e.tasks || []),
            { due: e.clockMin + 5, label: "Nurse · repeat observations" },
          ]
        : e.tasks,
      turns: [
        ...e.turns,
        {
          id: uid("t"),
          kind: "note",
          input: role + " · " + c.message,
          reply,
          atMin: e.clockMin,
          coach: c,
        },
      ],
    });
    if (talk && window.speechSynthesis)
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(reply));
    M("");
  }
  return (
    <fieldset
      disabled={busy}
      className="min-w-0 space-y-2 text-sm [&_button]:min-h-11"
    >
      <div className="flex flex-wrap gap-1">
        {["Registrar", "Nurse", "Consultant"].map((r) => (
          <button
            key={r}
            type="button"
            className={role === r ? btn.primary : btn.ghost}
            onClick={() => R(r)}
          >
            {r}
          </button>
        ))}
      </div>
      <p className="text-xs">
        Local coaching · discussion does not escalate care.
      </p>
      {turns.slice(-3).map((t) => (
        <div
          className="whitespace-pre-wrap break-words rounded-lg bg-app-bg p-3"
          key={t.id}
        >
          <strong>
            +{t.atMin} min · {t.coach?.message}
          </strong>
          <p>{t.reply}</p>
        </div>
      ))}
      <select
        className={input}
        aria-label="Teaching style"
        value={style}
        onChange={(e) => S(e.target.value)}
      >
        {teaching.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
      <select
        className={input}
        aria-label="Discussion"
        value={action}
        onChange={(e) => A(e.target.value)}
      >
        {[
          "Discuss findings",
          "Present differential",
          "Ask for advice",
          "Challenge reasoning",
          "Review investigation",
          "SBAR presentation",
        ].map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
      <textarea
        className={input}
        placeholder={"Message " + role}
        value={message}
        onChange={(e) => M(e.target.value)}
      />
      <Dictate set={M} />
      <label>
        <input type="checkbox" checked={talk} onChange={() => T(!talk)} /> Speak
        replies
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={btn.primary}
          onClick={() => void send()}
        >
          Send
        </button>
        {role === "Nurse" && (
          <button
            type="button"
            className={btn.ghost}
            onClick={() => void send(undefined, true)}
          >
            Delegate observations
          </button>
        )}
        {escalate &&
          ["Request senior review", "Escalate urgently"].map((s) => (
            <button
              type="button"
              className={btn.ghost}
              key={s}
              onClick={() => escalate(s + " · " + message)}
            >
              {s}
            </button>
          ))}
      </div>
      {role === "Registrar" && (
        <details>
          <summary className="cursor-pointer py-2">
            I’m stuck · choose assistance
          </summary>
          {help.map((h, i) => (
            <button
              type="button"
              key={h}
              className={btn.ghost}
              onClick={() => void send(i + 1)}
            >
              {i + 1}. {h}
            </button>
          ))}
        </details>
      )}
    </fieldset>
  );
}
