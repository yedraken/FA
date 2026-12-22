"use client";
// Reads history replies aloud in the voice of whoever is answering, using the offline voice that ships with the app
// (Windows, Android and browser). If that can't run, the device's own speech is used instead.
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { BookPicker } from "@/components/media/BookPicker";
import { patientSpeech, voiceFor, type PatientVoice } from "@/lib/ward/patientVoice";
import { informantFor, relationSex } from "@/lib/ward/presentation";
import { castVoice, SPEAKERS, type Persona } from "@/lib/ward/speech/casting";
import { cueLabel, splitReply, spokenText } from "@/lib/ward/speech/cues";
import { perform } from "@/lib/ward/speech/performance";
import { loadVoice, silence, speakItems, unlockAudio, voiceStatus, voiceStatusOnServer, watchVoice } from "@/lib/ward/speech/voiceEngine";
import type { WardEncounter, WardTurn } from "@/lib/ward/types";

const native = registerPlugin<{
  voices(): Promise<{ voices: PatientVoice[] }>;
  say(o: { text: string; voice: string; rate: number }): Promise<void>;
  stop(): Promise<void>;
}>("PatientSpeech");
const onAndroid = () => Capacitor.getPlatform() === "android";

function stopDevice() {
  if (onAndroid()) void native.stop().catch(() => {});
  else window.speechSynthesis?.cancel();
}
export function stopVoice() {
  silence();
  stopDevice();
}

/** The device's own speech: the fallback, and a choice in the voice settings. */
async function speakOnDevice(text: string, voiceId: string, rate: number): Promise<void> {
  if (onAndroid()) return native.say({ text, voice: voiceId, rate });
  const synth = window.speechSynthesis;
  const voice = synth?.getVoices().find((v) => v.localService && (voiceId ? v.voiceURI === voiceId : v.lang.startsWith("en")));
  if (!voice) throw new Error("no device voice");
  await new Promise<void>((resolve, reject) => {
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.rate = rate;
    u.onend = () => resolve();
    u.onerror = (e) => (["interrupted", "canceled"].includes(e.error) ? resolve() : reject(new Error(e.error)));
    synth.speak(u);
  });
}

/** Colleagues and one-off lines ("Speak replies" in the team tab). Falls back to the device's default voice. */
export async function speakAs(role: string, key: string, text: string): Promise<void> {
  const who = castVoice(`${key}:${role}`, role === "Nurse" ? "F" : relationSex(role, key.length + role.length), role === "Consultant" ? 56 : 36);
  const line = text.replace(/\s*·\s*/g, ", ").replace(/\n+/g, ". ");
  try {
    await speakItems(perform(line, undefined, who, `${key}:${line.length}`), who, key);
  } catch {
    await speakOnDevice(spokenText(line), "", 1).catch(() => {});
  }
}

const read = (k: string) => {
  try {
    return localStorage.getItem(k) ?? "";
  } catch {
    return "";
  }
};
const keep = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode: the choice lasts until the page closes */
  }
};

const MODES = ["Text only", "Voice + text", "Audio only"];

export function useBedsideVoice(enc: WardEncounter) {
  const [mode, setMode] = useState(MODES[0]);
  const [warning, warn] = useState("");
  const [deviceVoices, setDeviceVoices] = useState<PatientVoice[]>([]);
  /** "" = cast by age and sex, "ai:n" = one speaker, "device" or a device voice id = the device's own speech */
  const [preferred, choose] = useState("");
  const [rate, setRate] = useState(1);
  const status = useSyncExternalStore(watchVoice, voiceStatus, voiceStatusOnServer);
  const truth = enc.truth!;

  useEffect(() => {
    choose(read("wardVoiceChoice"));
    const saved = Number(read("wardRate"));
    if (saved >= 0.7 && saved <= 1.3) setRate(saved);
    let live = true;
    const refresh = async () => {
      const list = onAndroid()
        ? (await native.voices().catch(() => ({ voices: [] }))).voices
        : (window.speechSynthesis?.getVoices() || []).filter((v) => v.localService && /^en\b/i.test(v.lang)).map((v) => ({ id: v.voiceURI, label: v.name + " · " + v.lang }));
      if (live) setDeviceVoices(list.sort((a, b) => a.label.localeCompare(b.label)));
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

  const useDevice = preferred !== "" && !preferred.startsWith("ai:");
  const patient = castVoice(enc.id, truth.sex, truth.age, { speaker: preferred });
  const cast = (source: WardTurn["source"]): Persona => {
    if (source !== "collateral") return patient;
    const i = informantFor(truth);
    const age = /mother|father|mum|dad|parent/.test(i.relation) ? truth.age + 28 : /son|daughter/.test(i.relation) ? Math.max(20, truth.age - 29) : /husband|wife|partner|sister|brother|friend/.test(i.relation) ? truth.age : 40;
    return castVoice(`${enc.id}:${i.relation}`, i.sex ?? relationSex(i.relation), age, { phone: i.by === "phone", avoid: patient });
  };

  const asked = useRef(0);
  async function play(reply: string, turn?: Pick<WardTurn, "id" | "source" | "delivery">) {
    const mine = ++asked.current;
    const text = spokenText(reply);
    stopVoice();
    warn("");
    if (!useDevice && voiceStatus().state !== "failed") {
      try {
        const who = cast(turn?.source);
        await speakItems(perform(reply, turn?.delivery, who, turn?.id ?? "preview", rate), who, turn?.id ?? "preview");
        return;
      } catch {
        if (mine !== asked.current) return;
        warn("The built-in voice couldn't start on this device, so the device's own voice is reading.");
      }
    }
    if (mine !== asked.current || !text) return;
    const id = voiceFor(deviceVoices, preferred === "device" ? "" : preferred, enc.id + (turn?.source ?? ""));
    await speakOnDevice(patientSpeech(text), id, rate * (turn?.delivery?.breathless === 3 ? 0.9 : 1)).catch(() => {
      if (mine !== asked.current) return;
      warn("Voice unavailable. Use Replay or read the transcript.");
      setMode(MODES[0]);
    });
  }

  useEffect(() => {
    window.speechSynthesis?.getVoices();
    const hide = () => {
      if (document.hidden) stopVoice();
    };
    document.addEventListener("visibilitychange", hide);
    const latest = asked;
    return () => {
      latest.current++;
      stopVoice();
      document.removeEventListener("visibilitychange", hide);
    };
  }, [enc.id]);

  // Speak each new reply once, with the voice and speed chosen at that moment.
  const last = enc.turns.filter((t) => t.kind === "ask").at(-1);
  const prior = useRef(last?.id);
  const speakNew = useEffectEvent(() => {
    if (last) void play(last.reply, last);
  });
  const lastId = last?.id;
  useEffect(() => {
    const fresh = lastId !== prior.current;
    prior.current = lastId;
    if (fresh && lastId && mode !== MODES[0] && !document.hidden) speakNew();
  }, [lastId, mode]);

  const label = useDevice ? deviceVoices.find((v) => v.id === preferred)?.label || "Device voice" : SPEAKERS.find((s) => s.id === preferred)?.label || "Matched to each person";
  return {
    controls: (
      <div className="flex flex-wrap items-center gap-2 py-2 text-sm">
        <label>
          Replies{" "}
          <select
            className="min-h-11 rounded border bg-app-surface"
            aria-label="Patient replies"
            value={mode}
            onChange={(e) => {
              asked.current++;
              stopVoice();
              warn("");
              setMode(e.target.value);
              if (e.target.value === MODES[0]) return;
              unlockAudio();
              if (!useDevice) void loadVoice().catch(() => {});
              if (last) void play(last.reply, last);
            }}
          >
            {MODES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        {mode !== MODES[0] && (
          <button
            type="button"
            className="min-h-10"
            onClick={() => {
              asked.current++;
              stopVoice();
            }}
          >
            Stop voice
          </button>
        )}
        {status.state === "loading" && <span className="text-xs text-app-muted">Loading voice… {status.percent}%</span>}
        <details className="basis-full">
          <summary className="cursor-pointer">Voice · {label}</summary>
          <div className="flex flex-wrap items-center gap-3 py-2">
            <select
              aria-label="Patient voice"
              className="min-h-11 max-w-full rounded border bg-app-surface"
              value={preferred}
              onChange={(e) => {
                asked.current++;
                stopVoice();
                choose(e.target.value);
                keep("wardVoiceChoice", e.target.value);
              }}
            >
              <option value="">Match each person&apos;s age and sex</option>
              <optgroup label="Always use for the patient">
                {SPEAKERS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Basic device voices">
                <option value="device">Device voice, varied by patient</option>
                {deviceVoices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </optgroup>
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
                  keep("wardRate", e.target.value);
                }}
              />
            </label>
            <button
              type="button"
              className="min-h-10"
              onClick={() => {
                unlockAudio();
                void play("It started yesterday, and it's been getting worse. The pain's about 8/10 now.");
              }}
            >
              Preview voice
            </button>
          </div>
          <p className="text-xs text-app-muted">
            These are computer-made voices. They run on this device, so replies are never sent anywhere to be read out.
            {status.state === "failed" && !useDevice ? ` The built-in voice isn't running here (${status.message}).` : ""}
          </p>
          {status.state === "failed" && !useDevice && (
            <button
              type="button"
              className="min-h-10 text-xs text-app-accent"
              onClick={() => {
                warn("");
                unlockAudio();
                void loadVoice().catch(() => {});
              }}
            >
              Try the built-in voice again
            </button>
          )}
        </details>
        <span role="status">{warning}</span>
        <BookPicker />
      </div>
    ),
    reply: (turn: WardTurn) => {
      const words = (
        <>
          {splitReply(turn.reply).map((p, i) =>
            "text" in p ? (
              <span key={i}>{p.text}</span>
            ) : (
              <em key={i} className="text-app-muted">
                {"cue" in p ? `(${cueLabel(p.cue)})` : p.note}
              </em>
            ),
          )}
        </>
      );
      return (
        <div className="whitespace-pre-line">
          {mode === "Audio only" ? (
            <details>
              <summary>Show transcript</summary>
              {words}
            </details>
          ) : (
            words
          )}
          <button
            type="button"
            className="ml-2 min-h-10 text-xs text-app-accent"
            onClick={() => {
              unlockAudio();
              void play(turn.reply, turn);
            }}
          >
            ▶ Replay
          </button>
        </div>
      );
    },
  };
}
