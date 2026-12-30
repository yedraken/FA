import { test } from "node:test";
import assert from "node:assert/strict";
import { breaths, perform, sayable } from "../src/lib/ward/speech/performance";
import { castVoice, createPatientProfile, UK_ACCENTS, US_ACCENTS } from "../src/lib/ward/speech/casting";
import { SoundAntiRepetitionPool } from "../src/lib/ward/speech/soundPool";
import { synthesizeWardAmbience } from "../src/lib/ward/speech/dsp";
import { analyzeClinicianUtterance, evolveEmotionalState, maybeSpontaneousInterjection } from "../src/lib/ward/presentation";
import type { WardTruthSheet, WardTurn } from "../src/lib/ward/types";

test("Ward breathing expands doses before splitting and keeps medication doses & cohesive phrases intact", () => {
  const who = castVoice("case-breath", "F", 74);

  // Audit example 1: "I only took 5 mg this morning." must NEVER split "five" from "milligrams"
  const dosePlan = perform("I only took 5 mg this morning.", { breathless: 3, pain: 0, emotion: "anxious", voice: "normal", mind: "clear" }, who, "dose-1");
  const spokenChunks = dosePlan.filter((x) => x.kind === "say").map((x) => x.text);
  assert.ok(
    spokenChunks.some((c) => c.includes("five milligrams")),
    `Expected "five milligrams" to stay intact in one breath chunk, got: ${JSON.stringify(spokenChunks)}`,
  );

  // Audit example 2: "I can't get my breath. It's worse when I lie down." keeps "lie down" and "my breath" intact
  const breathPlan = perform("I can't get my breath. It's worse when I lie down.", { breathless: 3, pain: 0, emotion: "frightened", voice: "normal", mind: "clear" }, who, "breath-2");
  const breathChunks = breathPlan.filter((x) => x.kind === "say").map((x) => x.text);
  assert.ok(
    breathChunks.some((c) => /my breath/i.test(c)),
    `Expected "my breath" to stay together, got: ${JSON.stringify(breathChunks)}`,
  );
  assert.ok(
    breathChunks.some((c) => /lie down/i.test(c)),
    `Expected "lie down" to stay together, got: ${JSON.stringify(breathChunks)}`,
  );

  // Breath cues carry varied depth and subtle speech overlap
  const soundItems = breathPlan.filter((x) => x.kind === "sound");
  assert.ok(soundItems.length >= 2);
  assert.ok(soundItems.some((s) => (s.overlapSec ?? 0) > 0 && (s.depth ?? 0) > 0));

  // Medical abbreviations expand cleanly while preserving existing contract
  assert.match(sayable("Got an ECG and IV fluids in ICU"), /E C G.*I V.*I C U/);
  const line = "I only took five milligrams this morning";
  assert.equal(breaths(line, 3).join(" "), line);
});

test("Ward performance models distinct human patient states and expression/non-verbal toggles", () => {
  const who = castVoice("case-states", "M", 68);
  const reply = "I have had this tight pain in my chest since breakfast and it feels harder to catch my breath.";

  const exhausted = perform(reply, { breathless: 0, pain: 0, emotion: "flat", voice: "weak", mind: "drowsy" }, who, "s1", 1, { humanState: "exhausted" });
  const angry = perform(reply, { breathless: 0, pain: 1, emotion: "irritable", voice: "normal", mind: "clear" }, who, "s1", 1, { humanState: "angry" });
  const noSounds = perform("[gasp] Can't breathe [cough]", { breathless: 3, pain: 0, emotion: "frightened", voice: "normal", mind: "clear" }, who, "s2", 1, { nonVerbalSounds: false });

  const exSay = exhausted.find((i) => i.kind === "say")!;
  const angSay = angry.find((i) => i.kind === "say")!;
  assert.ok(exSay.speed < angSay.speed, "exhausted patient speaks slower than angry patient");
  assert.ok(exSay.gain < angSay.gain, "exhausted patient speaks quieter than angry patient");
  assert.equal(exhausted[0].kind, "pause", "exhausted patient has realistic response thinking latency");
  assert.equal(noSounds.filter((i) => i.kind === "sound").length, 0, "nonVerbalSounds: false suppresses sound cues");
});

test("Persistent patient voice profiles assign UK accents for MSRA and US accents for USMLE", () => {
  const truth = {
    age: 76,
    sex: "F" as const,
    vitals: { hr: 108, bp: "130/78", rr: 28, spo2: 90, temp: 37.2, gcs: 15 },
    chiefComplaint: "Shortness of breath climbing stairs",
  };
  const uk = createPatientProfile("case-uk-1", truth, "msra_cps");
  const ukAgain = createPatientProfile("case-uk-1", truth, "msra_cps");
  assert.deepEqual(uk, ukAgain, "profile is deterministic per case");
  assert.equal(uk.region, "UK");
  assert.ok((UK_ACCENTS as readonly string[]).includes(uk.accent));
  assert.ok(uk.breathlessness >= 50);

  const us = createPatientProfile("case-us-1", truth, "step2ck");
  assert.equal(us.region, "US");
  assert.ok((US_ACCENTS as readonly string[]).includes(us.accent));
});

test("SoundAntiRepetitionPool maintains per-patient consistency and prevents immediate repeats", () => {
  const pool = new SoundAntiRepetitionPool(3);
  const who = castVoice("patient-pool-1", "F", 72);
  const picks = [0.1, 0.1, 0.1, 0.1].map((p) => pool.select("breath", who, p, "deep_breath", 1));
  assert.ok(picks.every((x) => x !== null));
  // Consecutive calls with identical pick must NOT choose the exact same clipIndex back-to-back
  assert.notEqual(picks[0]!.clipIndex, picks[1]!.clipIndex);
  assert.ok(SoundAntiRepetitionPool.effectiveCatalogSize() >= 150);
});

test("Patient emotional state evolves across arrival -> treatment -> reassessment and reacts to empathy/jargon", () => {
  const truth = {
    title: "Acute asthma",
    diagnosis: "Acute severe asthma",
    age: 34,
    sex: "F",
    setting: "ED",
    chiefComplaint: "Severe shortness of breath",
    handoff: "34F acute wheeze",
    vitals: { hr: 118, bp: "128/80", rr: 30, spo2: 89, temp: 36.8, gcs: 15 },
    history: [],
    exam: [],
    orders: [],
    clock: [],
    mustNotMiss: [],
    keyActions: [],
  } as unknown as WardTruthSheet;

  const arrival = evolveEmotionalState(truth, truth.vitals, [], { anxiety: 75, trust: 45, fatigue: 60 });
  assert.equal(arrival.phase, "arrival");
  assert.equal(arrival.statusLabel, "Distressed");

  const empathetic = analyzeClinicianUtterance("I understand this feels scary, you're safe here and we're going to help your breathing.");
  assert.equal(empathetic.empathetic, true);
  assert.equal(empathetic.reassuring, true);
  assert.ok(empathetic.trustDelta > 0 && empathetic.anxietyDelta < 0);

  const jargon = analyzeClinicianUtterance("Have you experienced paroxysmal nocturnal dyspnoea, orthopnoea, or haemoptysis with diaphoresis?");
  assert.equal(jargon.shouldPatientInterrupt, true);

  const turns: WardTurn[] = [
    { id: "t1", atMin: 2, kind: "ask", input: "I understand this is frightening, you're safe and we'll help you right now.", reply: "Thank you… [breath] doctor…" },
    { id: "t2", atMin: 5, kind: "treat", input: "Give oxygen and nebulised salbutamol", reply: "Nebuliser started." },
    { id: "t3", atMin: 15, kind: "treat", input: "Give IV hydrocortisone", reply: "Steroid given." },
  ];
  const settledVitals = { hr: 88, bp: "122/76", rr: 18, spo2: 97, temp: 36.8, gcs: 15 };
  const reassessment = evolveEmotionalState(truth, settledVitals, turns, { anxiety: 75, trust: 45, fatigue: 60 });
  assert.equal(reassessment.phase, "reassessment");
  assert.equal(reassessment.statusLabel, "Settled");
  assert.ok(reassessment.trust > arrival.trust);
  assert.ok(reassessment.anxiety < arrival.anxiety);
  assert.ok(reassessment.recovery > 0.7);

  // Patient spontaneously interrupts overly jargon-heavy question
  const interjection = maybeSpontaneousInterjection({
    truth,
    live: settledVitals,
    emotional: reassessment,
    lastClinicianInput: "Have you had orthopnoea or paroxysmal nocturnal dyspnoea with haemoptysis?",
    turnCount: 3,
  });
  assert.equal(interjection?.speaker, "patient");

  // Synthesized hospital ambience is finite and subtle
  const amb = synthesizeWardAmbience(2);
  assert.ok(amb.length > 44100);
  let peak = 0;
  for (let i = 0; i < amb.length; i++) {
    assert.ok(Number.isFinite(amb[i]));
    peak = Math.max(peak, Math.abs(amb[i]));
  }
  assert.ok(peak > 0 && peak < 0.1, `Expected subtle room tone peak < 0.1, got ${peak}`);
});
