import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

import { historyRules, truthSheetPrompt, turnPrompt, wardGradePrompt, TRUTH_SHEET_SYSTEM } from "../src/lib/ai/prompts/wardPrompts";
import { annotateTurnSignals, auditHistoryAndExamCoverage } from "../src/lib/ward/engine";
import { admissionMind, bedsidePrompt, bedsideState, cannotSpeak, informantFor, informantLabel, mannerFor, needsCollateral, readDelivery, readInformant, readPresentation } from "../src/lib/ward/presentation";
import { castVoice, seeded } from "../src/lib/ward/speech/casting";
import { spokenText, splitReply } from "../src/lib/ward/speech/cues";
import { RATE, shapeSpeech, stretch } from "../src/lib/ward/speech/dsp";
import manifest from "../src/lib/ward/speech/model-files.json";
import { breaths, numberWords, perform, sayable, type Say } from "../src/lib/ward/speech/performance";
import { findCuts, groupPhrases, unitText } from "../src/lib/ward/speech/phrasing";
import sounds from "../src/lib/ward/speech/sounds.json";
import type { WardEncounter, WardTruthSheet, WardTurn } from "../src/lib/ward/types";

function sheet(o: Partial<WardTruthSheet> = {}): WardTruthSheet {
  return {
    title: "Case",
    setting: "Emergency Department",
    handoff: "Brought in unwell.",
    chiefComplaint: "Unwell",
    age: 60,
    sex: "F",
    vitals: { hr: 90, bp: "120/80", rr: 16, spo2: 97, temp: 37, gcs: 15 },
    history: [{ topic: "Onset", answer: "Started two days ago with a headache.", highYield: true }],
    pmh: [],
    meds: [],
    allergies: [],
    social: "",
    exam: [],
    results: [],
    diagnosis: "Community-acquired pneumonia",
    ddx: { likely: [], mustNotMiss: [], mimics: [] },
    keyActions: [],
    dangerousActions: [],
    clock: [],
    modifier: "clean",
    teachingPoints: [],
    ...o,
  };
}
const vit = (o: Partial<WardTruthSheet["vitals"]>) => ({ ...sheet().vitals, ...o });
const ask = (o: Partial<WardTurn>): WardTurn => ({ id: "t", atMin: 1, kind: "ask", input: "", reply: "", ...o });

test("older cases: the mental state is read from the diagnosis, background and GCS", () => {
  const mind = (o: Partial<WardTruthSheet>) => admissionMind(sheet(o));
  assert.equal(mind({}), "clear");
  assert.equal(mind({ diagnosis: "Herpes simplex encephalitis", vitals: vit({ gcs: 13 }) }), "encephalitis");
  assert.equal(mind({ diagnosis: "Hip fracture", pmh: ["Alzheimer's dementia"] }), "dementia");
  assert.equal(mind({ diagnosis: "Urinary sepsis", pmh: ["Vascular dementia"], handoff: "More confused than usual since last night." }), "delirium_on_dementia");
  assert.equal(mind({ diagnosis: "Hepatic encephalopathy", vitals: vit({ gcs: 14 }) }), "delirium");
  assert.equal(mind({ diagnosis: "Wernicke's encephalopathy", handoff: "Confused and unsteady." }), "delirium");
  assert.equal(mind({ diagnosis: "Left MCA stroke", handoff: "Right-sided weakness and expressive dysphasia." }), "expressive_aphasia");
  assert.equal(mind({ diagnosis: "Left temporal infarct", handoff: "Fluent aphasia, no weakness." }), "receptive_aphasia");
  assert.equal(mind({ diagnosis: "Left MCA stroke", handoff: "Non-fluent aphasia." }), "expressive_aphasia");
  assert.equal(mind({ vitals: vit({ gcs: 6 }) }), "unresponsive");
  assert.equal(mind({ age: 1 }), "preverbal");
  // Ruling something out isn't having it.
  assert.equal(mind({ handoff: "Alert, no confusion, not drowsy." }), "clear");
  // The case's own answer wins.
  assert.equal(mind({ diagnosis: "Viral encephalitis", presentation: { mind: "clear" } }), "clear");
});

test("the state follows the live observations, both ways", () => {
  const clear = sheet();
  assert.equal(bedsideState(clear, vit({ gcs: 13 })).mind, "delirium");
  assert.equal(bedsideState(clear, vit({ gcs: 10 })).mind, "drowsy");
  assert.equal(bedsideState(clear, vit({ gcs: 5 })).mind, "unresponsive");
  const hypo = sheet({ diagnosis: "Severe hypoglycaemia", vitals: vit({ gcs: 9 }), presentation: { mind: "drowsy" } });
  assert.deepEqual([bedsideState(hypo).mind, bedsideState(hypo, vit({ gcs: 15 })).mind, bedsideState(hypo, vit({ gcs: 15 })).clearing], ["drowsy", "clear", true]);
  // Treating the infection clears the delirium, not the dementia.
  const both = sheet({ presentation: { mind: "delirium_on_dementia" }, vitals: vit({ gcs: 13 }) });
  assert.equal(bedsideState(both, vit({ gcs: 15 })).mind, "dementia");
  assert.equal(bedsideState(sheet(), vit({ rr: 34, spo2: 85 })).breathless, 3);
  // Kussmaul breathing graded as mild by the case stays mild until the numbers move.
  const dka = sheet({ presentation: { mind: "clear", breathless: 1 }, vitals: vit({ rr: 28 }) });
  assert.equal(bedsideState(dka).breathless, 1);
  assert.equal(bedsideState(dka, vit({ rr: 34 })).breathless, 2);
  assert.equal(bedsideState(sheet({ chiefComplaint: "Chest pain", history: [{ topic: "Severity", answer: "It's 9/10." }] })).pain, 3);
  assert.equal(bedsideState(sheet({ history: [{ topic: "Date", answer: "On 9/10/2026 I fell." }] })).pain, 0);
});

test("encephalitis, dementia and delirium are played differently", () => {
  const say = (mind: NonNullable<WardTruthSheet["presentation"]>["mind"]) => bedsidePrompt(sheet({ presentation: { mind } }), sheet().vitals, undefined);
  assert.match(say("encephalitis"), /Mostly gibberish/);
  assert.match(say("dementia"), /NOT acutely confused[\s\S]*quite reasonable[\s\S]*NOT gibberish/);
  assert.match(say("delirium_on_dementia"), /Much worse than their usual self/);
  assert.match(say("clear"), /Thinking clearly/);
  assert.ok(needsCollateral("dementia") && needsCollateral("encephalitis") && !needsCollateral("clear"));
  assert.ok(cannotSpeak("unresponsive") && !cannotSpeak("delirium"));
  // A random "confused" personality never reaches a clear-headed patient.
  assert.doesNotMatch(mannerFor("confused if clinically consistent", "clear"), /^confused/);
  assert.equal(mannerFor("anxious", "clear"), "anxious");
  assert.match(mannerFor("talkative", "delirium"), /current state/);
});

test("a history question carries the right rules, and nothing else does", () => {
  const t = sheet({ presentation: { mind: "dementia" }, informant: { relation: "daughter", name: "Ann", sex: "F", by: "phone", knows: "visits daily" }, collateral: [{ topic: "Usual self", answer: "She does the crossword." }] });
  const patient = turnPrompt(t, [], { kind: "ask", input: "When did it start?" }, 5);
  assert.match(patient, /LONG-STANDING DEMENTIA/);
  assert.doesNotMatch(patient, /crossword|INFORMANT/);
  const relative = turnPrompt(t, [], { kind: "ask", input: "What is she like?", source: "collateral" }, 5);
  assert.match(relative, /patient's daughter, Ann, on the phone/);
  assert.match(relative, /crossword/);
  assert.match(relative, /\[ask → daughter\]/);
  assert.doesNotMatch(turnPrompt(t, [], { kind: "treat", input: "Oxygen" }, 5), /CURRENT STATE/);
  assert.match(historyRules("collateral"), /COLLATERAL HISTORY/);
  assert.doesNotMatch(historyRules(), /COLLATERAL HISTORY/);
  assert.match(TRUTH_SHEET_SYSTEM, /"presentation"[\s\S]*"informant"[\s\S]*"collateral"/);
  assert.ok(truthSheetPrompt({ mode: "disclosure", modifier: "clean", topic: "x", exam: "step2ck", orderNames: [] }));
  const graded = wardGradePrompt(t, [ask({ input: "When?", answered: "none" }), ask({ input: "Usual self?", source: "collateral" })], [], { problemRepresentation: "", likely: [], mustNotMiss: [], mimics: [], plan: "" });
  assert.match(graded, /\[ask, no usable answer\] When\?[\s\S]*\[ask → daughter\] Usual self\?/);
});

test("the relative: from the case, or a believable one for older cases", () => {
  assert.deepEqual(readInformant({ relation: "Wife", name: "Jo", by: "phone" }), { relation: "wife", name: "Jo", sex: "F", by: "phone" });
  assert.equal(readInformant({ name: "Jo" }), undefined);
  assert.equal(informantFor(sheet({ age: 6 })).relation, "mother");
  assert.equal(informantFor(sheet({ social: "Lives in a nursing home" })).relation, "care home nurse");
  assert.equal(informantFor(sheet({ social: "Lives with husband" })).relation, "husband");
  assert.equal(informantFor(sheet({ social: "Lives alone, retired" })).relation, "neighbour");
  assert.equal(informantLabel({ relation: "son", name: "Raj", by: "phone" }), "Son (Raj) · by phone");
});

test("what the AI returns is checked before it is used", () => {
  assert.equal(readPresentation({ mind: "bananas" }), undefined);
  assert.deepEqual(readPresentation({ mind: "Delirium", breathless: 9, pain: "2", voice: "opera" }), { mind: "delirium", breathless: 3, pain: 2 });
  const bad = bedsideState(sheet(), vit({ rr: 36, spo2: 84 }));
  assert.equal(readDelivery({ breathless: 0 }, bad, undefined).breathless, 2, "a patient with SpO2 84% can't sound comfortable");
  assert.deepEqual(readDelivery({ breathless: 3, pain: 3, emotion: "tearful" }, bad, "collateral"), { breathless: 0, pain: 0, emotion: "tearful" });
  assert.equal(readDelivery(undefined, bedsideState(sheet({ presentation: { mind: "intoxicated" } })), undefined).voice, "slurred");
});

test("gibberish doesn't count as history taken; asking the relative does", () => {
  const t = sheet({ presentation: { mind: "encephalitis" }, collateral: [{ topic: "Usual behaviour", answer: "Works as a teacher, never confused before.", highYield: true }] });
  const lost = [ask({ input: "Onset: when did the headache start?", reply: "River, river.", answered: "none" })];
  assert.equal(auditHistoryAndExamCoverage(t, lost).history.asked.length, 0);
  const got = [...lost, ask({ id: "u", source: "collateral", input: "When did the headache start? What is his usual behaviour?", reply: "Two days ago. He works as a teacher.", answered: "full" })];
  assert.equal(auditHistoryAndExamCoverage(t, got).history.asked.length, 2);
  assert.equal(auditHistoryAndExamCoverage({ ...t, presentation: { mind: "clear" } }, got).history.asked.length, 1);
  assert.match(annotateTurnSignals({ truth: t, turns: lost, orders: [] } as unknown as WardEncounter).t.reason ?? "", /relative/);
});

test("sounds are pulled out of a reply; other brackets are shown, never spoken", () => {
  assert.deepEqual(splitReply("It's [gasp] my chest. [groans]"), [{ text: "It's " }, { cue: "gasp" }, { text: " my chest. " }, { cue: "groan" }]);
  assert.deepEqual(splitReply("[The eyes stay shut and there is a groan to a squeeze.]"), [{ note: "The eyes stay shut and there is a groan to a squeeze." }]);
  assert.equal(spokenText("[breath] Can't… [gasp] breathe. [He looks away from you]"), "Can't… breathe.");
});

test("numbers and shorthand are read as a person would say them", () => {
  assert.equal(numberWords(1999), "one thousand nine hundred and ninety nine");
  assert.equal(sayable("Pain's 8/10, BP was 150/90"), "Pain's eight out of ten, BP was one hundred and fifty over ninety");
  assert.equal(sayable("5 mg at 8:30 pm since 2019"), "five milligrams at eight thirty p m since twenty nineteen");
  assert.equal(sayable("temp 38.5 for 2-3 days"), "temp thirty eight point five for two to three days");
});

test("breathless patients speak in shorter and shorter runs", () => {
  const line = "I have been getting more and more short of breath since Tuesday and now I cannot walk to the bathroom";
  const longest = [0, 1, 2, 3].map((b) => Math.max(...breaths(line, b).map((x) => x.split(" ").length)));
  assert.ok(longest[0] === 20 && longest[1] <= 16 && longest[2] <= 7 && longest[3] <= 4, longest.join());
  for (const b of [0, 1, 2, 3]) assert.equal(breaths(line, b).join(" "), line, "no words lost");
  const count = (d: Parameters<typeof perform>[1]) => perform(line, d, { age: 60 }, "k").filter((i) => i.kind === "sound" && (i.name === "breath" || i.name === "gasp")).length;
  assert.equal(count({ breathless: 0, pain: 0 }), 0);
  assert.ok(count({ breathless: 2, pain: 0 }) >= 2);
  assert.ok(count({ breathless: 3, pain: 0 }) > count({ breathless: 2, pain: 0 }));
});

test("the performance fits the patient, and replays identically", () => {
  const run = (d: Parameters<typeof perform>[1], age = 50) => perform("It started yesterday. I can't bear it.", d, { age }, "turn1");
  const say = (d: Parameters<typeof perform>[1], age = 50) => run(d, age).find((i): i is Say => i.kind === "say")!;
  assert.deepEqual(run({ breathless: 2, pain: 3 }), run({ breathless: 2, pain: 3 }));
  assert.ok(say({ breathless: 0, pain: 0, mind: "drowsy" }).speed < say({ breathless: 0, pain: 0 }).speed);
  assert.ok(say({ breathless: 0, pain: 0, voice: "slurred" }).muffle > 0);
  assert.ok(say({ breathless: 0, pain: 0, emotion: "tearful" }).tremor > say({ breathless: 0, pain: 0 }).tremor);
  assert.ok(say({ breathless: 0, pain: 0 }, 90).speed < say({ breathless: 0, pain: 0 }, 30).speed);
  // An unresponsive patient: the description is never read out.
  assert.equal(perform("[No reply. The eyes stay shut.]", { breathless: 0, pain: 0, mind: "unresponsive" }, { age: 50 }, "x").length, 0);
});

test("everyone gets a steady voice of their own", () => {
  const a = castVoice("case1", "F", 82);
  assert.deepEqual(a, castVoice("case1", "F", 82));
  assert.ok(a.blend[0] < 5 && a.blend[1] < 5);
  assert.ok(castVoice("case1", "M", 40).blend[0] >= 5);
  assert.ok(castVoice("kid", "M", 6).pitch > 1.1);
  assert.equal(castVoice("case1", "F", 82, { speaker: "ai:7" }).sex, "M");
  for (let i = 0; i < 40; i++) assert.notEqual(castVoice(`r${i}`, "F", 50, { avoid: a }).blend[0], a.blend[0], "the daughter doesn't sound like her mother");
  assert.ok(new Set(Array.from({ length: 30 }, (_, i) => castVoice(`p${i}`, "M", 55).blend[0])).size >= 3);
});

test("phrases are spoken together and cut at the silences", () => {
  const items = perform("Can't… get my breath. Woke up… about three.", { breathless: 3, pain: 0 }, { age: 60 }, "k");
  const [unit, ...more] = groupPhrases(items, 80, 150);
  assert.equal(more.length, 0);
  assert.equal(unitText(unit), "Can't, get my breath. Woke up, about three.");
  // Two bursts of sound with a clear gap, then two that run together
  const tone = (sec: number, g: number) => Float32Array.from({ length: Math.round(sec * RATE) }, (_, i) => g * Math.sin(i / 20));
  const join = (...p: Float32Array[]) => Float32Array.from(p.flatMap((x) => [...x]));
  const w = join(tone(1, 0.5), tone(0.2, 0), tone(1, 0.5));
  const [cut] = findCuts(w, ["one two three four", "five six seven eigh"]);
  assert.ok(cut != null && cut > RATE && cut < 1.2 * RATE);
  assert.deepEqual(findCuts(tone(2, 0.5), ["one two three", "four five six"]), [null]);
});

test("slowing speech lengthens it and keeps its pitch", () => {
  const hz = 150;
  const w = Float32Array.from({ length: RATE }, (_, i) => 0.4 * Math.sin((2 * Math.PI * hz * i) / RATE));
  const s = stretch(w, 1.3);
  assert.ok(Math.abs(s.length / w.length - 1.3) < 0.06, String(s.length / w.length));
  let ups = 0;
  for (let i = 1; i < s.length; i++) if (s[i - 1] < 0 && s[i] >= 0) ups++;
  assert.ok(Math.abs(ups / (s.length / RATE) - hz) < 6, String(ups / (s.length / RATE)));
  const say: Say = { kind: "say", text: "", speed: 1, gain: 1, lift: 1, tremor: 1, muffle: 1, airy: 1, fade: 1 };
  const out = shapeSpeech(w, say, castVoice("x", "M", 85, { phone: true }), 1.2);
  assert.ok(out.length > 0 && out.every((x) => Number.isFinite(x) && Math.abs(x) <= 1));
  assert.equal(shapeSpeech(new Float32Array(1000), say, castVoice("x", "M", 40)).length, 0, "silence stays silence");
});

test("the sound pack and the model list are intact", () => {
  assert.equal(statSync("public/voice/sounds.bin").size, sounds.reduce((n, s) => n + s.len, 0) * 2);
  for (const n of ["breath", "gasp", "sigh", "groan", "cough", "sob"]) assert.ok(sounds.some((s) => s.n === n), n);
  for (const n of ["breath", "gasp", "sigh", "groan", "cough"]) for (const sex of ["M", "F"]) assert.ok(sounds.some((s) => s.n === n && s.sex === sex), `${n} ${sex}`);
  assert.equal(manifest.files.length, 6);
  assert.match(manifest.sha256, /^[0-9a-f]{64}$/);
  assert.match(readFileSync("package.json", "utf8"), /"prebuild": "[^"]*fetch-ward-voice\.mjs/);
  const r = seeded("a");
  assert.ok(Array.from({ length: 100 }, r).every((x) => x >= 0 && x < 1));
});
