"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { WardEncounter } from "@/lib/ward/types";
import { applyVitalsDelta, getVitalsLog } from "@/lib/ward/engine";
import { computeNews2 } from "@/lib/ward/scoring";
import { BookPicker } from "@/components/media/BookPicker";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { voiceFor, patientSpeech, type PatientVoice } from "@/lib/ward/patientVoice";
const native = registerPlugin<{
  voices(): Promise<{ voices: PatientVoice[] }>;
  say(o: { text: string; voice: string; rate: number }): Promise<void>;
  stop(): Promise<void>;
}>("PatientSpeech");
function stop() {
  if (Capacitor.getPlatform() === "android") void native.stop().catch(() => {});
  else window.speechSynthesis?.cancel();
}
export function usePatient(enc: WardEncounter) {
  const [mode, set] = useState("Text only"),
    [warning, warn] = useState("");
  const [voices, setVoices] = useState<PatientVoice[]>([]);
  const [preferred, choose] = useState("");
  const [rate, setRate] = useState(0.96);
  useEffect(() => {
    choose(localStorage.getItem("wardVoice") || "");
    const saved = Number(localStorage.getItem("wardRate"));
    if (saved >= 0.7 && saved <= 1.3) setRate(saved);
    let live = true;
    const refresh = async () => {
      const options =
        Capacitor.getPlatform() === "android"
          ? (await native.voices().catch(() => ({ voices: [] }))).voices
          : (window.speechSynthesis?.getVoices() || [])
              .filter((v) => v.localService && /^en\b/i.test(v.lang))
              .map((v) => ({ id: v.voiceURI, label: v.name + " · " + v.lang }));
      if (live) setVoices(options.sort((a, b) => a.label.localeCompare(b.label)));
    };
    void refresh();
    window.speechSynthesis?.addEventListener("voiceschanged", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      live = false;
      window.removeEventListener("focus", refresh);
      window.speechSynthesis?.removeEventListener("voiceschanged", refresh);
    };
  }, []);
  const chosen = voiceFor(voices, preferred, enc.id);
  const last = enc.turns.filter((t) => t.kind === "ask").at(-1);
  const prior = useRef(last?.id);
  const active = useRef(0);
  function play(text: string) {
    text = patientSpeech(text);
    const current = ++active.current;
    const fail = () => {
      if (current === active.current) {
        warn("Voice unavailable. Use Replay or read the transcript.");
        set("Text only");
      }
    };
    stop();
    if (Capacitor.getPlatform() === "android") {
      void native.say({ text, voice: chosen, rate }).catch(fail);
      return;
    }
    const synth = window.speechSynthesis;
    const voice = synth
      ?.getVoices()
      .find((v) => v.localService && (chosen ? v.voiceURI === chosen : v.lang.startsWith("en")));
    if (!voice) return fail();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.rate = rate;
    u.onerror = (event) => {
      if (!["interrupted", "canceled"].includes(event.error)) fail();
    };
    synth.speak(u);
  }
  useEffect(() => {
    window.speechSynthesis?.getVoices();
    const hide = () => {
      if (document.hidden) stop();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      active.current++;
      stop();
      document.removeEventListener("visibilitychange", hide);
    };
  }, [enc.id]);
  // Speak each new patient reply once, with the voice and rate chosen at that moment.
  const speak = useEffectEvent((text: string) => play(text));
  const lastId = last?.id;
  const lastReply = last?.reply;
  useEffect(() => {
    const fresh = lastId !== prior.current;
    prior.current = lastId;
    if (lastReply !== undefined && fresh && mode !== "Text only" && !document.hidden) speak(lastReply);
  }, [lastId, lastReply, mode]);
  return {
    controls: (
      <div className="flex flex-wrap items-center gap-2 py-2 text-sm">
        <label>
          Patient replies{" "}
          <select
            className="min-h-11 rounded border bg-app-surface"
            value={mode}
            onChange={(e) => {
              active.current++;
              stop();
              warn("");
              set(e.target.value);
              if (last && e.target.value !== "Text only") play(last.reply);
            }}
          >
            {["Text only", "Voice + text", "Audio only"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        {mode !== "Text only" && (
          <button type="button" onClick={stop}>
            Stop voice
          </button>
        )}
        <details className="basis-full">
          <summary className="cursor-pointer">
            Patient voice · {voices.find((v) => v.id === chosen)?.label || "Device voices"}
          </summary>
          <div className="flex flex-wrap items-center gap-3 py-2">
            <select
              aria-label="Patient voice"
              className="max-w-full min-h-11 rounded border bg-app-surface"
              value={preferred}
              onChange={(e) => {
                stop();
                choose(e.target.value);
                localStorage.setItem("wardVoice", e.target.value);
              }}
            >
              <option value="">Vary by patient</option>
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
            <label>
              Speed {rate.toFixed(2)}×{" "}
              <input
                type="range"
                min="0.7"
                max="1.3"
                step="0.02"
                value={rate}
                onChange={(e) => {
                  setRate(Number(e.target.value));
                  localStorage.setItem("wardRate", e.target.value);
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                warn("");
                play("It started yesterday. Now it's 10/10 pain.");
              }}
            >
              Preview voice
            </button>
            <button type="button" onClick={stop}>
              Stop
            </button>
          </div>
          <p className="text-xs">
            Add English voices in your device’s speech settings and reopen the app. Only local voices exposed
            by your speech engine appear here.
          </p>
        </details>
        <span role="status">{warning}</span>
        <BookPicker />
      </div>
    ),
    reply: (text: string) => (
      <div className="whitespace-pre-line">
        {mode === "Audio only" ? (
          <details>
            <summary>Show transcript</summary>
            {text}
          </details>
        ) : (
          text
        )}
        <button type="button" className="ml-2 min-h-10 text-xs text-app-accent" onClick={() => play(text)}>
          ▶ Replay
        </button>
      </div>
    ),
  };
}
export function CourseReview({ enc }: { enc: WardEncounter }) {
  if (!enc.truth || !enc.evaluation) return null;
  const log = getVitalsLog(enc);
  const rescue = enc.turns.filter((t) => t.kind === "escalate");
  const peak = log.reduce((a, b) => (a.news2 >= b.news2 ? a : b));
  const missed =
    enc.truth.clock
      ?.filter((n) => n.ifMissed)
      .slice()
      .sort((a, b) => a.atMin - b.atMin) ?? [];
  let baseline = enc.truth.vitals;
  const high = computeNews2(peak);
  const response =
    high.score >= 7
      ? "Emergency assessment and continuous monitoring"
      : high.score >= 5
        ? "Urgent clinical review"
        : high.singleRed
          ? "A single red parameter warrants medical review"
          : "Review clinical concern even with a low score";
  return (
    <section className="my-3 space-y-3 rounded-xl border border-app-border p-4 text-sm">
      <h3 className="font-semibold">How the patient changed</h3>
      <p>
        Observed peak NEWS2 estimate · {high.score} at {peak.atMin} min · {response}
      </p>
      <ol>
        {log.map((v, i) => (
          <li key={i} className="my-2">
            <div className="flex gap-2">
              <b>{v.atMin} min</b>
              <span>
                NEWS2 {v.news2} · RR {v.rr} · SpO₂ {v.spo2}% · BP {v.bp} · HR {v.hr}
              </span>
            </div>
            <div className="mt-1 h-2 rounded bg-app-border">
              <div
                className={
                  "h-full rounded " +
                  (v.news2 >= 7 ? "bg-red-600" : v.news2 >= 5 ? "bg-amber-500" : "bg-teal-600")
                }
                style={{ width: Math.min(100, v.news2 * 8) + "%" }}
              />
            </div>
          </li>
        ))}
      </ol>
      <p>
        {rescue.length
          ? "Escalation recorded at " + rescue.map((t) => t.atMin + " min").join(", ")
          : "No explicit escalation recorded."}
      </p>
      <h4 className="font-semibold">If key actions were missed · alternative simulation</h4>
      {missed.length ? (
        missed.map((n, i) => {
          const delta = n.ifMissed!.vitalsDelta;
          if (delta) baseline = applyVitalsDelta(baseline, delta);
          return (
            <div key={i} className="rounded border-l-4 border-amber-500 p-2">
              <b>{n.atMin} min</b> · {n.ifMissed!.event}
              {delta && (
                <p>
                  Model NEWS2 ≈ {computeNews2(baseline).score} · BP {baseline.bp} · RR {baseline.rr} · SpO₂{" "}
                  {baseline.spo2}%
                </p>
              )}
              {n.ifMissed!.findings?.join(" · ")}
              {n.ifStabilized && <p>With timely action · {n.ifStabilized.event}</p>}
            </div>
          );
        })
      ) : (
        <p>This case has no missed-action trajectory. A specific deterioration cannot be inferred.</p>
      )}
      <div className="rounded-lg border border-teal-600 p-3">
        <b>Registrar handover rehearsal</b>
        <p>
          “At {peak.atMin} minutes, my concern is the change in observations. NEWS2 is approximately{" "}
          {peak.news2}. I need a senior review.”
        </p>
        <p>
          Registrar priorities in this simulation ·{" "}
          {enc.truth.keyActions?.slice(0, 3).join(" · ") || "Reassess and review the observations."}
        </p>
      </div>
      <small>
        Educational illustration using the simulator’s Scale 1 estimate and GCS proxy. Alternative scores
        start from admission and apply only supplied missed-branch observations. Follow local escalation
        policy.
      </small>
    </section>
  );
}
