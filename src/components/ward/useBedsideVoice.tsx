"use client";
// Reads history replies aloud in the voice of whoever is answering, using the offline voice that ships with the app
// (Windows, Android and browser). Features persistent patient voice profiles, evolving emotional delivery,
// selectable engine quality tiers, expression/ambience controls, smooth barge-in interruptions, and two-way voice mode.
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { BookPicker } from "@/components/media/BookPicker";
import { patientSpeech, voiceFor, type PatientVoice } from "@/lib/ward/patientVoice";
import {
  bedsideState,
  evolveEmotionalState,
  informantFor,
  relationSex,
} from "@/lib/ward/presentation";
import { castVoice, createPatientProfile, SPEAKERS, type Persona } from "@/lib/ward/speech/casting";
import { cueLabel, splitReply, spokenText } from "@/lib/ward/speech/cues";
import { perform } from "@/lib/ward/speech/performance";
import {
  clearVoiceCache,
  DEFAULT_WARD_VOICE_SETTINGS,
  ENGINE_OPTIONS,
  interruptSpeaking,
  isVoicePlaying,
  loadVoice,
  loadWardVoiceSettings,
  qualityTierForEngine,
  saveWardVoiceSettings,
  setHospitalAmbience,
  silence,
  speakItems,
  unlockAudio,
  voiceStatus,
  voiceStatusOnServer,
  watchVoice,
  type VoiceEngineMode,
  type WardVoiceSettings,
} from "@/lib/ward/speech/voiceEngine";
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

type BrowserSpeechRecognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<{ isFinal?: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getSpeechRecognitionCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const MODES = ["Text only", "Voice + text", "Audio only"];

export function useBedsideVoice(
  enc: WardEncounter,
  opts?: { onVoiceQuestion?: (spokenQuestion: string) => void },
) {
  const [mode, setMode] = useState(MODES[0]);
  const [warning, warn] = useState("");
  const [deviceVoices, setDeviceVoices] = useState<PatientVoice[]>([]);
  /** "" = cast by age and sex, "ai:n" = one speaker, "device" or a device voice id = the device's own speech */
  const [preferred, choose] = useState("");
  const [voiceSettings, setVoiceSettings] = useState<WardVoiceSettings>(() => ({ ...DEFAULT_WARD_VOICE_SETTINGS }));
  const [interruptedCount, setInterruptedCount] = useState(0);
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [speakingNow, setSpeakingNow] = useState(false);
  const recRef = useRef<BrowserSpeechRecognition | null>(null);
  const status = useSyncExternalStore(watchVoice, voiceStatus, voiceStatusOnServer);
  const truth = enc.truth!;

  const updateSettings = (patch: Partial<WardVoiceSettings>) => {
    setVoiceSettings((prev) => {
      const next = { ...prev, ...patch };
      saveWardVoiceSettings(next);
      if (patch.speakingSpeed !== undefined) keep("wardRate", String(patch.speakingSpeed));
      if (patch.engine !== undefined || patch.emotionalExpression !== undefined || patch.nonVerbalSounds !== undefined) {
        clearVoiceCache();
      }
      if (patch.hospitalAmbience !== undefined) {
        setHospitalAmbience(patch.hospitalAmbience && mode !== MODES[0]);
      }
      return next;
    });
  };

  useEffect(() => {
    choose(read("wardVoiceChoice"));
    const loaded = loadWardVoiceSettings();
    const legacyRate = Number(read("wardRate"));
    if (legacyRate >= 0.7 && legacyRate <= 1.3 && loaded.speakingSpeed === 1) {
      loaded.speakingSpeed = legacyRate;
    }
    setVoiceSettings(loaded);
    setSpeechSupported(!!getSpeechRecognitionCtor());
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
  const profile = useMemo(
    () => createPatientProfile(enc.id, truth, enc.exam, { speaker: preferred }),
    [enc.id, truth, enc.exam, preferred],
  );
  const patient = profile.persona;
  const emotional = useMemo(
    () =>
      evolveEmotionalState(
        truth,
        enc.revealedVitals ?? truth.vitals,
        enc.turns,
        { anxiety: profile.anxiety, trust: profile.trust, fatigue: profile.fatigue },
        interruptedCount,
      ),
    [truth, enc.revealedVitals, enc.turns, profile.anxiety, profile.trust, profile.fatigue, interruptedCount],
  );
  const liveBedside = useMemo(() => bedsideState(truth, enc.revealedVitals ?? truth.vitals), [truth, enc.revealedVitals]);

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
    if (voiceSettings.hospitalAmbience && mode !== MODES[0]) {
      setHospitalAmbience(true);
    }
    const rate = voiceSettings.speakingSpeed;
    if (!useDevice && voiceStatus().state !== "failed") {
      try {
        const who = cast(turn?.source);
        const items = perform(reply, turn?.delivery, who, turn?.id ?? "preview", rate, {
          expression: voiceSettings.emotionalExpression / 100,
          nonVerbalSounds: voiceSettings.nonVerbalSounds,
          profile: turn?.source === "collateral" ? undefined : profile,
          recovery: turn?.source === "collateral" ? 0 : emotional.recovery,
        });
        setSpeakingNow(true);
        await speakItems(items, who, turn?.id ?? "preview", {
          quality: qualityTierForEngine(voiceSettings.engine),
        });
        if (mine === asked.current) setSpeakingNow(false);
        return;
      } catch {
        if (mine !== asked.current) return;
        setSpeakingNow(false);
        warn("The built-in voice couldn't start on this device, so the device's own voice is reading.");
      }
    }
    if (mine !== asked.current || !text) return;
    const id = voiceFor(deviceVoices, preferred === "device" ? "" : preferred, enc.id + (turn?.source ?? ""));
    setSpeakingNow(true);
    await speakOnDevice(patientSpeech(text), id, rate * (turn?.delivery?.breathless === 3 ? 0.9 : 1))
      .catch(() => {
        if (mine !== asked.current) return;
        warn("Voice unavailable. Use Replay or read the transcript.");
        setMode(MODES[0]);
      })
      .finally(() => {
        if (mine === asked.current) setSpeakingNow(false);
      });
  }

  const handleInterrupt = () => {
    asked.current++;
    if (isVoicePlaying() || speakingNow) {
      setInterruptedCount((c) => c + 1);
    }
    interruptSpeaking();
    stopDevice();
    setSpeakingNow(false);
  };

  const toggleVoiceMic = () => {
    if (listening) {
      try {
        recRef.current?.stop();
      } catch {
        /* ignore */
      }
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      warn("Microphone speech recognition is not available in this browser.");
      return;
    }
    // Barge-in: smoothly interrupt the patient if they are mid-sentence
    if (isVoicePlaying() || speakingNow) {
      handleInterrupt();
    }
    try {
      const rec = new Ctor();
      rec.lang = profile.region === "UK" ? "en-GB" : "en-US";
      rec.interimResults = false;
      rec.continuous = false;
      rec.onresult = (e) => {
        const transcript = e.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          if (mode === MODES[0]) {
            setMode(MODES[1]);
            unlockAudio();
            if (!useDevice) void loadVoice().catch(() => {});
          }
          opts?.onVoiceQuestion?.(transcript);
        }
      };
      rec.onend = () => {
        setListening(false);
        recRef.current = null;
      };
      rec.onerror = () => {
        setListening(false);
        recRef.current = null;
      };
      recRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
    }
  };

  useEffect(() => {
    window.speechSynthesis?.getVoices();
    const hide = () => {
      if (document.hidden) {
        stopVoice();
        setSpeakingNow(false);
      }
    };
    document.addEventListener("visibilitychange", hide);
    const latest = asked;
    return () => {
      latest.current++;
      try {
        recRef.current?.stop();
      } catch {
        /* ignore */
      }
      stopVoice();
      setSpeakingNow(false);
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

  const casePreviewLine = useMemo(() => {
    if (liveBedside.breathless >= 2) {
      return "[breath] Doctor… I can't get my breath properly… it's been worse since this morning.";
    }
    if (liveBedside.pain >= 2) {
      return "[groan] It started earlier today, doctor, and the pain's about 8/10 now.";
    }
    return "Hello doctor, I don't like to make a fuss, it's just been getting harder to manage since yesterday.";
  }, [liveBedside.breathless, liveBedside.pain]);

  const label = useDevice
    ? deviceVoices.find((v) => v.id === preferred)?.label || "Device voice"
    : SPEAKERS.find((s) => s.id === preferred)?.label || `${profile.accent} · ${profile.baselineVoice}`;

  const trajectoryCls =
    emotional.trajectory === "settled"
      ? "bg-app-good-soft text-app-good"
      : emotional.trajectory === "improving"
        ? "bg-app-accent-soft text-app-accent"
        : emotional.trajectory === "distressed" || emotional.trajectory === "worsening"
          ? "bg-app-bad-soft text-app-bad"
          : "bg-app-bg text-app-muted";

  return {
    profile,
    emotional,
    controls: (
      <div className="flex flex-wrap items-center gap-2 py-2 text-sm">
        <label>
          Replies{" "}
          <select
            className="min-h-11 rounded border bg-app-surface px-2"
            aria-label="Patient replies"
            value={mode}
            onChange={(e) => {
              asked.current++;
              stopVoice();
              setSpeakingNow(false);
              warn("");
              setMode(e.target.value);
              if (e.target.value === MODES[0]) {
                setHospitalAmbience(false);
                return;
              }
              unlockAudio();
              if (voiceSettings.hospitalAmbience) setHospitalAmbience(true);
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
            className="min-h-10 rounded border border-app-border px-2.5 text-xs font-medium"
            onClick={() => {
              asked.current++;
              stopVoice();
              setSpeakingNow(false);
            }}
          >
            Stop voice
          </button>
        )}
        {speakingNow && (
          <button
            type="button"
            className="min-h-10 rounded border border-app-amber/50 bg-app-amber-soft px-2.5 text-xs font-semibold text-app-amber"
            onClick={handleInterrupt}
          >
            Interrupt
          </button>
        )}
        {speechSupported && opts?.onVoiceQuestion && (
          <button
            type="button"
            onClick={toggleVoiceMic}
            className={`min-h-10 rounded border px-2.5 text-xs font-semibold ${
              listening
                ? "animate-pulse border-app-bad bg-app-bad-soft text-app-bad"
                : "border-app-accent/40 bg-app-accent-soft text-app-accent"
            }`}
            title="Speak directly to the patient (interrupts smoothly if they are talking)"
          >
            {listening ? (
              "● Listening… (tap to stop)"
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="9" y="2" width="6" height="12" rx="3" />
                  <path d="M5 10a7 7 0 0 0 14 0" />
                  <line x1="12" y1="17" x2="12" y2="22" />
                  <line x1="8" y1="22" x2="16" y2="22" />
                </svg>
                Voice ask
              </span>
            )}
          </button>
        )}
        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${trajectoryCls}`} title="Live vocal & emotional state">
          {emotional.statusLabel}
        </span>
        {status.state === "loading" && <span className="text-xs text-app-muted">Loading voice… {status.percent}%</span>}
        <details className="basis-full rounded-lg border border-app-border/70 bg-app-surface/60 px-3 py-2">
          <summary className="cursor-pointer font-medium">Voice · {label}</summary>
          <div className="mt-3 space-y-3">
            {/* Persistent Patient Voice Profile Summary */}
            <div className="rounded-lg border border-app-border bg-app-bg p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-app-text">Patient voice profile</strong>
                <span className="text-app-muted">{profile.accent} · {profile.baselineVoice}</span>
              </div>
              <p className="mt-1 text-app-muted">{profile.personality}</p>
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  ["Talkativeness", profile.talkativeness],
                  ["Anxiety", emotional.anxiety],
                  ["Fatigue", emotional.fatigue],
                  ["Trust", emotional.trust],
                ].map(([k, v]) => (
                  <div key={String(k)}>
                    <div className="flex justify-between text-[11px] text-app-muted">
                      <span>{k}</span>
                      <span className="font-semibold tabular-nums text-app-text">{v}%</span>
                    </div>
                    <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-app-border">
                      <div className="h-full bg-app-accent" style={{ width: `${Number(v)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Engine & Quality Tier */}
            <div className="grid gap-1.5 sm:grid-cols-2">
              {ENGINE_OPTIONS.map((opt) => {
                const selected = voiceSettings.engine === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateSettings({ engine: opt.id as VoiceEngineMode })}
                    className={`rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                      selected ? "border-app-accent bg-app-accent-soft text-app-accent" : "border-app-border bg-app-bg text-app-text"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 font-semibold">
                      <span>{opt.title}</span>
                      <span className="rounded bg-app-surface px-1.5 py-0.5 text-[10px]">{opt.badge}</span>
                    </div>
                    <div className="mt-0.5 text-[11px] opacity-80">{opt.subtitle}</div>
                  </button>
                );
              })}
            </div>

            {/* Speaker, Speed, Expression & Sound Toggles */}
            <div className="flex flex-wrap items-center gap-3">
              <select
                aria-label="Patient voice"
                className="min-h-11 max-w-full rounded border bg-app-surface px-2"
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
              <label className="text-xs">
                Speed {voiceSettings.speakingSpeed.toFixed(2)}×{" "}
                <input
                  type="range"
                  min="0.7"
                  max="1.3"
                  step="0.02"
                  value={voiceSettings.speakingSpeed}
                  onChange={(e) => updateSettings({ speakingSpeed: Number(e.target.value) })}
                />
              </label>
              <label className="text-xs">
                Emotional expression {voiceSettings.emotionalExpression}%{" "}
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="5"
                  value={voiceSettings.emotionalExpression}
                  onChange={(e) => updateSettings({ emotionalExpression: Number(e.target.value) })}
                />
              </label>
              <button
                type="button"
                className="min-h-10 rounded border border-app-border px-2.5 text-xs font-medium"
                onClick={() => {
                  unlockAudio();
                  void play(casePreviewLine, {
                    id: `${enc.id}:preview`,
                    delivery: {
                      breathless: liveBedside.breathless,
                      pain: liveBedside.pain,
                      emotion: emotional.anxiety >= 60 ? "anxious" : "calm",
                      voice: "normal",
                      mind: liveBedside.mind,
                    },
                  });
                }}
              >
                Preview voice
              </button>
            </div>

            <div className="flex flex-wrap gap-4 text-xs">
              <label className="inline-flex min-h-7 cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={voiceSettings.nonVerbalSounds}
                  onChange={(e) => updateSettings({ nonVerbalSounds: e.target.checked })}
                />
                Breathing, coughing and non-verbal sounds
              </label>
              <label className="inline-flex min-h-7 cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={voiceSettings.hospitalAmbience}
                  onChange={(e) => updateSettings({ hospitalAmbience: e.target.checked })}
                />
                Subtle hospital background sounds
              </label>
            </div>

            <p className="text-xs text-app-muted">
              These are computer-made voices. Offline modes run entirely on this device so replies are never sent anywhere to be read out.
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
          </div>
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
