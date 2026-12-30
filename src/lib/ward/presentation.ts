// How the patient comes across at the bedside: how clearly they can think and speak, how breathless and how sore they
// are, and who can give a collateral history when they can't. The case supplies this when it has it; older cases are
// read from their diagnosis, background and observations. Live observations win, so a patient who deteriorates gets
// muddled mid-case and one who is treated clears up.

import type { WardDelivery, WardInformant, WardMind, WardPresentation, WardTruthSheet, WardTurn, WardVitals } from "./types";

export const MINDS: WardMind[] = [
  "clear",
  "delirium",
  "encephalitis",
  "dementia",
  "delirium_on_dementia",
  "receptive_aphasia",
  "expressive_aphasia",
  "intoxicated",
  "psychosis",
  "postictal",
  "drowsy",
  "unresponsive",
  "preverbal",
];

export const EMOTIONS = ["calm", "anxious", "frightened", "tearful", "irritable", "agitated", "flat", "embarrassed", "cheerful"] as const;
export const VOICES = ["normal", "slurred", "hoarse", "weak", "whisper"] as const;

/** For cases saved without observations */
const WELL: WardVitals = { hr: 80, bp: "120/80", rr: 16, spo2: 97, temp: 37, gcs: 15 };

type Level = 0 | 1 | 2 | 3;
export const level = (x: unknown): Level | undefined => {
  if (x === null || x === "" || typeof x === "boolean") return undefined;
  const n = Number(x);
  return Number.isFinite(n) ? (Math.max(0, Math.min(3, Math.round(n))) as Level) : undefined;
};

/** True when `rx` appears and is not simply being ruled out ("no confusion", "not confused", "denies…"). */
function present(text: string, rx: RegExp): boolean {
  for (const m of text.matchAll(new RegExp(rx.source, "gi"))) {
    const before = text.slice(Math.max(0, m.index - 28), m.index);
    if (!/\b(?:no|not|never|without|denies|denied|nor|isn't|wasn't|negative for|risk of)\b[^.;,]*$/i.test(before)) return true;
  }
  return false;
}

/** The mental state on admission, from the case or (older cases) worked out from its text. */
export function admissionMind(truth: WardTruthSheet): WardMind {
  if (truth.age < 3) return "preverbal";
  if (truth.presentation?.mind) return truth.presentation.mind;
  const gcs = truth.vitals?.gcs ?? 15;
  if (gcs <= 8) return "unresponsive";
  const dx = [truth.diagnosis, truth.secondaryDiagnosis].filter(Boolean).join(". ");
  const story = [dx, truth.chiefComplaint, truth.handoff, ...(truth.exam ?? []).map((e) => e.finding)].join(". ");
  const muddled = gcs < 15 || present(story, /\b(?:confus\w*|delirium|delirious|disorient\w*|altered mental|encephalopath\w*|muddled|drowsy|agitated)\b/);
  if (present(dx, /encephalitis/)) return "encephalitis";
  if (present([dx, ...(truth.pmh ?? [])].join(". "), /\b(?:dementia|alzheimer\w*|lewy body)/)) return muddled ? "delirium_on_dementia" : "dementia";
  if (present(story, /\b(?:receptive|fluent|wernicke'?s?) (?:aphasia|dysphasia)/) && !present(story, /non-?fluent (?:aphasia|dysphasia)/)) return "receptive_aphasia";
  if (present(story, /\b(?:aphasi\w*|dysphasi\w*)/)) return "expressive_aphasia";
  if (muddled && present(dx, /\b(?:intoxicat\w*|drunk|inebriat\w*)/)) return "intoxicated";
  if (muddled && present(story, /\b(?:post-?ictal|status epilepticus|seizure)/)) return "postictal";
  if (present(dx, /\b(?:psychosis|psychotic|schizophreni\w*|schizoaffective|mania|manic)\b/)) return "psychosis";
  if (gcs <= 11) return "drowsy";
  return muddled ? "delirium" : "clear";
}

const REVERSIBLE = new Set<WardMind>(["delirium", "delirium_on_dementia", "intoxicated", "postictal", "drowsy", "unresponsive"]);

export interface BedsideState {
  mind: WardMind;
  /** Was muddled earlier in the case and has cleared: oriented again, with gaps for the time they were unwell */
  clearing: boolean;
  /** 0 none, 1 mild, 2 moderate, 3 severe */
  breathless: Level;
  pain: Level;
}

export function breathlessness(v: WardVitals): Level {
  if (v.rr >= 32 || v.spo2 < 86) return 3;
  if (v.rr >= 26 || v.spo2 < 91) return 2;
  if (v.rr >= 21 || v.spo2 < 94) return 1;
  return 0;
}

function painOnAdmission(truth: WardTruthSheet): Level {
  const given = truth.presentation?.pain;
  if (given != null) return given;
  const text = [truth.chiefComplaint, ...(truth.history ?? []).map((h) => h.answer)].join(". ");
  const score = Math.max(-1, ...[...text.matchAll(/(?<![\d/.])(10|\d)\s*(?:\/|out of)\s*10\b(?!\s*\/)/gi)].map((m) => Number(m[1])));
  if (score >= 0) return score >= 8 ? 3 : score >= 5 ? 2 : score >= 1 ? 1 : 0;
  return present(truth.chiefComplaint ?? "", /\b(?:pain|ache|colic|headache|sore)\b/) ? 2 : 0;
}

/** The patient right now. `live` is the latest set of observations. */
export function bedsideState(truth: WardTruthSheet, live: WardVitals = truth.vitals ?? WELL): BedsideState {
  const start = admissionMind(truth);
  const base = truth.vitals ?? WELL;
  const gcs0 = base.gcs ?? 15;
  const gcs = live.gcs ?? gcs0;
  let mind = start;
  let clearing = false;
  if (start !== "preverbal") {
    if (gcs <= 8) mind = "unresponsive";
    else if (gcs <= 11 && gcs < gcs0) mind = "drowsy";
    else if (start === "clear" && gcs <= 11) mind = "drowsy";
    else if (start === "clear" && gcs < 15) mind = "delirium";
    else if (start === "dementia" && gcs < Math.min(gcs0, 14)) mind = "delirium_on_dementia";
    else if (start === "unresponsive") mind = gcs >= 15 ? "clear" : gcs >= 12 ? "delirium" : "drowsy";
    else if (start === "drowsy" && gcs >= 12 && gcs < 15 && gcs > gcs0) mind = "delirium";
    else if (REVERSIBLE.has(start) && gcs >= 15 && gcs0 < 15) mind = start === "delirium_on_dementia" ? "dementia" : "clear";
    clearing = mind === "clear" && start !== "clear";
  }
  const given = truth.presentation?.breathless;
  const measured = breathlessness(live);
  // Fast breathing isn't always breathlessness (Kussmaul breathing, panic), so the case's own grading sets the tone and
  // later changes in the observations move it.
  const breathless = given == null ? measured : (Math.max(0, Math.min(3, given + measured - breathlessness(base))) as Level);
  return { mind, clearing, breathless, pain: mind === "unresponsive" ? 0 : painOnAdmission(truth) };
}

/** Can this patient give a history you could rely on? */
export const needsCollateral = (mind: WardMind): boolean => mind !== "clear" && mind !== "psychosis";
/** Nobody can take a history from this patient at all, so the interview starts with the relative. */
export const cannotSpeak = (mind: WardMind): boolean => mind === "unresponsive" || mind === "preverbal";

// ---------------------------------------------------------------------------------------------
// Who can give the collateral history

/** The case's own informant, or a believable one for cases made before collateral histories existed. */
export function informantFor(truth: WardTruthSheet): WardInformant {
  if (truth.informant?.relation) return truth.informant;
  const seed = [...`${truth.title}${truth.chiefComplaint}`].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 7);
  const text = [truth.social, truth.setting, truth.handoff].filter(Boolean).join(" ");
  if (/\b(?:care|nursing|residential) home\b/i.test(text)) return { relation: "care home nurse", sex: "F", by: "phone", knows: "sees them on most shifts" };
  if (truth.age < 16) return { relation: "mother", sex: "F", by: "bedside", knows: "lives with them" };
  const said = text.match(/\b(wife|husband|partner|daughter|son|mother|father|sister|brother|flatmate|housemate|neighbour|neighbor|carer|friend)\b/i)?.[1]?.toLowerCase();
  if (said) return { relation: said, sex: relationSex(said, seed), by: "bedside", knows: "knows them well" };
  if (/\blives? alone\b/i.test(text)) return { relation: "neighbour", sex: seed % 2 ? "F" : "M", by: "phone", knows: "sees them most days" };
  if (truth.age >= 70) return { relation: seed % 2 ? "daughter" : "son", sex: seed % 2 ? "F" : "M", by: "phone", knows: "visits several times a week" };
  if (truth.age >= 28) return { relation: "partner", sex: truth.sex === "F" ? "M" : "F", by: "bedside", knows: "lives with them" };
  return { relation: "flatmate", sex: seed % 2 ? "F" : "M", by: "phone", knows: "lives with them" };
}

export function relationSex(relation: string, seed = 0): "M" | "F" {
  if (/\b(?:wife|daughter|mother|mum|mom|sister|aunt|niece|girlfriend|grandmother|granddaughter)\b/i.test(relation)) return "F";
  if (/\b(?:husband|son|father|dad|brother|uncle|nephew|boyfriend|grandfather|grandson)\b/i.test(relation)) return "M";
  return seed % 2 ? "F" : "M";
}

export function informantLabel(i: WardInformant): string {
  const who = i.relation.charAt(0).toUpperCase() + i.relation.slice(1);
  return `${who}${i.name ? ` (${i.name})` : ""}${i.by === "phone" ? " · by phone" : ""}`;
}

// ---------------------------------------------------------------------------------------------
// Instructions for the AI playing the patient or the relative

/** How each state sounds. Told to the AI only; the screen never names the state, which would give the case away. */
const MIND_RULES: Record<WardMind, string> = {
  clear: "Thinking clearly and oriented. Gives a normal history in their own words.",
  delirium:
    "DELIRIUM (acute, fluctuating, inattentive). Attention drifts: a reply may start sensibly, then lose the thread, answer an earlier question, or trail off. Wrong about the day or place, may take you for someone else, may see things in the room. Some replies are briefly lucid and give ONE true fact; others are no use. No reliable timeline or medication list. If the note says hypoactive: slow, flat, few words, long gaps. If hyperactive: restless, suspicious, wants to leave.",
  encephalitis:
    "ENCEPHALITIS (inflamed brain, temporal lobe). Mostly gibberish: word salad, wrong or invented words, the same word coming back, sentences that have rhythm but no meaning, sudden fear or irritability, odd smells or déjà vu. Does not follow the question. About one reply in four lets slip a single real fragment (\"my head, my head\"). NEVER gives usable dates, medicines or a sequence of events, however the question is put.",
  dementia:
    "LONG-STANDING DEMENTIA, NOT acutely confused. Calm, polite and often quite reasonable. Good on how they feel right now (sore, breathless, hungry), on who they are and on the distant past. Poor on anything recent: when it started, what they ate, which tablets. Covers the gaps with a plausible guess or a social phrase, repeats a question or story already told, and defers to family (\"you'd have to ask my daughter, she does all that\"). NOT gibberish, no hallucinations, stays on the subject.",
  delirium_on_dementia:
    "DELIRIUM ON TOP OF DEMENTIA. Much worse than their usual self: drowsy or agitated by turns, frightened, calling for someone who died years ago, trying to get up to go to work or fetch the children, picking at the sheets. Short disjointed phrases. Now and then answers a simple question about the present (\"is it sore here?\") truthfully. No history of recent events at all.",
  receptive_aphasia:
    "FLUENT (RECEPTIVE) APHASIA. Speech flows with normal melody and grammar but the content words are wrong or invented (\"I went to the, the spindle, and it was all tabled\"). Does not understand the question and does not realise it; answers something else, cheerfully or crossly. Cannot follow spoken commands. Pain or distress shows only in manner.",
  expressive_aphasia:
    "NON-FLUENT (EXPRESSIVE) APHASIA. Understands you. One to three effortful words at a time, mostly nouns and verbs, long gaps, visible frustration, may swear or say one stock word instead (\"Arm… arm… no… dead. Morning… tea…\"). Yes and no are usually right, so closed questions work and open ones don't.",
  intoxicated:
    "INTOXICATED. Slurred and rambling, over-friendly or argumentative, loses the thread, plays down how much they have had, repeats themselves. Gives bits of the truth if pinned down. Unreliable on times and amounts.",
  psychosis:
    "PSYCHOSIS with a clear head: oriented, grammatical and awake. A fixed false belief or voices colour the answers; guarded or intense. Asked directly about the body they give true answers, though the explanation for them may be delusional. Not gibberish and not muddled about time or place.",
  postictal:
    "POST-ICTAL. Drowsy, slow and sore, one short phrase at a time. Remembers nothing of the event (\"What happened? Where am I?\"). Asks the same thing twice. Slightly clearer with each passing half hour.",
  drowsy: "VERY DROWSY. Needs rousing for each answer. One to four words, often off the point, then drifts off mid-sentence. May only groan.",
  unresponsive:
    "UNRESPONSIVE. Says no words at all. The reply is ONLY a one-sentence bedside observation in the third person, consistent with the current GCS (e.g. \"No reply. The eyes stay shut and there is a groan to a firm squeeze.\"). answered = \"none\".",
  preverbal: "TOO YOUNG TO GIVE A HISTORY. No sentences. The reply is ONLY a one-sentence observation of the child (crying, clinging, floppy, playing), or a single word if they are old enough. answered = \"none\".",
};

const BREATH_RULES = [
  "Breathing: comfortable, normal sentences.",
  "Breathing: slightly short of breath. Full sentences with the odd extra pause.",
  "Breathing: MODERATELY BREATHLESS. Phrases of 5–8 words, then a stop for air. Leaves out small words. Shorter answers.",
  "Breathing: SEVERELY BREATHLESS. No more than 2–4 words between breaths, written with \"…\" (\"Can't… get my… breath\"). 20 words at most in total. Too breathless to explain: a long question gets a nod or one word.",
];
const PAIN_RULES = [
  "Pain: none worth mentioning.",
  "Pain: mild. Mentioned, but doesn't disturb the conversation.",
  "Pain: MODERATE. Winces and breaks off now and then, a little short with you, keeps coming back to it.",
  "Pain: SEVERE. Breaks off mid-sentence, begs for something for it, can't concentrate on long or background questions, short answers.",
];

export const BEDSIDE_VOICE_RULES = `HOW THE REPLY SOUNDS (it is read aloud, so write what is actually said):
- Stay inside the patient's CURRENT STATE given below. It overrides "cooperative, clear and conversational": a muddled or breathless patient is NOT a good historian, and asking again, more slowly or more firmly does not fix it. The truth sheet's history holds the true facts, not what this patient is able to tell you.
- Show breathlessness, pain, fear and confusion in the wording itself: broken phrases, unfinished sentences, repeated words. Don't announce them ("I am breathless and in severe pain") unless asked.
- Sounds go in square brackets at the exact spot, from this list ONLY: [breath] [gasp] [sigh] [groan] [cough] [sob] [pause]. None for a comfortable patient, up to 2 for moderate symptoms, up to 4 for severe. No other stage directions.
- If the state changes (pain relief given, oxygen on, deteriorating), change with it.
- Memory, orientation or attention tests (AMTS, 4AT, months backwards, name three things) are answered at the level the state allows, with the mistakes that state would make.
- Never say the name of the state or the diagnosis.
Add to the JSON for this turn: "answered": "full" | "partial" | "none" (how much usable history the reply gave; gibberish or silence is "none"), and "delivery": { "breathless": 0-3, "pain": 0-3, "emotion": "${EMOTIONS.join('" | "')}", "voice": "${VOICES.join('" | "')}" } (0 none, 3 severe, for the person speaking).
"revealed" lists only facts the clinician could really take from this reply; empty when it was gibberish.`;

export const COLLATERAL_RULES = `COLLATERAL HISTORY: this question is put to the INFORMANT described below, NOT to the patient. "You" in the question means the patient unless it is plainly about the informant.
- Speak as that person, in their own words, about "he", "she" or the patient by relation ("Mum", "my husband"). Lay language.
- They know what someone in their position could have seen or been told: the usual memory and independence, when they were last well, how it came on, what was witnessed (collapse, jerking, colour, tongue, how long), tablets and whether they are taken, drink, drugs, falls, recent illness, travel, contacts, what is out of character. Use the truth sheet's collateral items and history as the facts.
- They do NOT know what the patient felt inside (type of pain, aura) unless it was said to them, nor anything that happened when they weren't there. Then they say so ("I wasn't there", "she never said"). Never invent a new positive finding.
- A carer or professional is brisk and factual; family are worried, may ask you a question back, may feel guilty, may have their own wrong theory.
- They are not short of breath or in pain themselves: their delivery is about their own mood.
- 25–75 words. Usually "answered" is "full" or "partial".`;

const clip = (s: string | undefined, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** The state line sent with each history question. */
export function bedsidePrompt(truth: WardTruthSheet, live: WardVitals | undefined, source: WardTurn["source"]): string {
  const now = bedsideState(truth, live);
  if (source === "collateral") {
    const i = informantFor(truth);
    return [
      `INFORMANT ANSWERING NOW: the patient's ${i.relation}${i.name ? `, ${i.name}` : ""}, ${i.by === "phone" ? "on the phone" : "at the bedside"}.${i.knows ? ` ${clip(i.knows, 160)}.` : ""}`,
      truth.collateral?.length ? `What they can tell you:\n${truth.collateral.map((c) => `- ${c.topic}: ${c.answer}`).join("\n")}` : "The case has no separate collateral notes: tell the true history as this person would have seen it.",
      needsCollateral(now.mind) ? "The patient can't give this history themselves, so this person matters." : "The patient can speak for themselves; this person adds what they saw.",
    ].join("\n");
  }
  return [
    `PATIENT'S CURRENT STATE: ${MIND_RULES[now.mind]}`,
    now.clearing ? "They were muddled earlier and have now come round: oriented and sensible, but with a blank for the time they were unwell." : "",
    truth.presentation?.mindNote && !now.clearing ? `Note for this patient: ${clip(truth.presentation.mindNote, 240)}` : "",
    now.mind === "unresponsive" ? "" : BREATH_RULES[now.breathless],
    now.mind === "unresponsive" ? "" : `${PAIN_RULES[now.pain]}${now.pain ? " (Less if pain relief that would work has been given.)" : ""}`,
    truth.presentation?.voice && truth.presentation.voice !== "normal" ? `Voice: ${truth.presentation.voice}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Personalities are dealt at random, so a clear-headed patient must not be told to act confused. */
export function mannerFor(personality: string | undefined, mind: WardMind): string {
  if (mind !== "clear" && mind !== "psychosis") return "manner that fits the current state above all";
  return /confus|poor historian/i.test(personality ?? "") ? "hesitant and vague, but not confused," : personality || "realistic";
}

// ---------------------------------------------------------------------------------------------
// Reading the AI's answer

const oneOf = <T extends string>(x: unknown, list: readonly T[]): T | undefined => list.find((v) => v === String(x ?? "").toLowerCase().trim());

export function readPresentation(raw: unknown): WardPresentation | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const mind = oneOf(o.mind, MINDS);
  const breathless = level(o.breathless);
  const pain = level(o.pain);
  const voice = oneOf(o.voice, VOICES);
  const mindNote = clip(typeof o.mindNote === "string" ? o.mindNote : "", 240);
  if (!mind && breathless == null && pain == null) return undefined;
  return { ...(mind ? { mind } : {}), ...(mindNote ? { mindNote } : {}), ...(breathless != null ? { breathless } : {}), ...(pain != null ? { pain } : {}), ...(voice ? { voice } : {}) };
}

export function readInformant(raw: unknown): WardInformant | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const s = (x: unknown, n: number) => clip(typeof x === "string" ? x : "", n);
  const relation = s(o.relation, 40).toLowerCase();
  if (!relation) return undefined;
  const name = s(o.name, 30);
  const knows = s(o.knows, 160);
  return { relation, ...(name ? { name } : {}), sex: o.sex === "M" || o.sex === "F" ? o.sex : relationSex(relation, name.length), by: o.by === "phone" ? "phone" : "bedside", ...(knows ? { knows } : {}) };
}

/**
 * How the reply is to be spoken. The AI's own reading is used, but it can't make a patient with terrible observations
 * sound comfortable. A relative is never given the patient's symptoms.
 */
export function readDelivery(raw: unknown, now: BedsideState, source: WardTurn["source"]): WardDelivery {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const emotion = oneOf(o.emotion, EMOTIONS);
  const voice = oneOf(o.voice, VOICES);
  if (source === "collateral") return { breathless: 0, pain: 0, emotion: emotion ?? "anxious", ...(voice === "whisper" ? { voice } : {}) };
  const breathless = Math.max(level(o.breathless) ?? now.breathless, now.breathless - 1) as Level;
  const mindVoice = now.mind === "intoxicated" ? "slurred" : now.mind === "drowsy" || now.mind === "postictal" ? "weak" : undefined;
  return { breathless, pain: level(o.pain) ?? now.pain, emotion: emotion ?? (now.pain >= 2 || breathless >= 2 ? "anxious" : "calm"), voice: voice && voice !== "normal" ? voice : (mindVoice ?? "normal"), mind: now.mind };
}

// ---------------------------------------------------------------------------------------------
// Continuous patient emotional evolution, clinician empathy reaction & interactive interjections

export type EncounterVoicePhase = "arrival" | "treating" | "reassessment";
export type VoiceTrajectory = "distressed" | "worsening" | "steady" | "improving" | "settled";

export interface PatientEmotionalState {
  phase: EncounterVoicePhase;
  trajectory: VoiceTrajectory;
  /** 0–100 persistent anxiety */
  anxiety: number;
  /** 0–100 persistent clinician trust */
  trust: number;
  /** 0–100 persistent fatigue */
  fatigue: number;
  /** 0–100 frustration (rises with jargon/interruptions/unaddressed pain) */
  frustration: number;
  /** 0..1 overall recovery toward baseline voice */
  recovery: number;
  /** Short clinical progression label (e.g. "Distressed", "Improving", "Settled") */
  statusLabel: string;
  /** Human-readable cue for LLM prompts so the patient remembers how the encounter feels */
  promptSummary: string;
}

export interface ClinicianUtteranceAnalysis {
  empathetic: boolean;
  reassuring: boolean;
  clearExplanation: boolean;
  confusingOrLong: boolean;
  medicalJargonCount: number;
  wordCount: number;
  trustDelta: number;
  anxietyDelta: number;
  frustrationDelta: number;
  shouldPatientInterrupt: boolean;
}

const EMPATHY_RE = /\b(i understand|that sounds|must be (?:scary|frightening|hard|painful)|i'?m sorry|take your time|no rush|how are you feeling|i hear you|completely understandable)\b/i;
const REASSURE_RE = /\b(you'?re safe|we'?re going to (?:help|look after|take care)|help is|give you (?:something|oxygen|pain relief)|you'?re in the right place|we'?ll sort this|going to be okay|here with you)\b/i;
const EXPLAIN_RE = /\b(this means|what we'?re going to do|the reason|because your|we'?ll check|step by step|does that make sense)\b/i;
const JARGON_RE = /\b(dyspnoea|dyspnea|orthopnoea|orthopnea|paroxysmal nocturnal|haemoptysis|hemoptysis|diaphoresis|syncope|presyncope|photophobia|meningismus|crepitus|fasciculations|paraesthesia|paresthesia|haematemesis|hematemesis|melaena|melena|tachyarrhythmia|myocardial infarction|hyperkalaemia|hyperkalemia)\b/gi;

/** Inspect a clinician's spoken/typed question for empathy, reassurance, clarity, or confusing jargon. */
export function analyzeClinicianUtterance(text: string, opts: { interruptedPatient?: boolean } = {}): ClinicianUtteranceAnalysis {
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;
  const empathetic = EMPATHY_RE.test(trimmed);
  const reassuring = REASSURE_RE.test(trimmed);
  const clearExplanation = EXPLAIN_RE.test(trimmed);
  const jargonHits = trimmed.match(JARGON_RE) ?? [];
  const medicalJargonCount = jargonHits.length;
  const confusingOrLong = wordCount > 28 || medicalJargonCount >= 2;

  let trustDelta = 0;
  let anxietyDelta = 0;
  let frustrationDelta = 0;

  if (empathetic) {
    trustDelta += 9;
    anxietyDelta -= 8;
    frustrationDelta -= 6;
  }
  if (reassuring) {
    trustDelta += 7;
    anxietyDelta -= 10;
  }
  if (clearExplanation) {
    trustDelta += 5;
    anxietyDelta -= 4;
  }
  if (confusingOrLong) {
    trustDelta -= 4;
    anxietyDelta += 5;
    frustrationDelta += 10;
  }
  if (opts.interruptedPatient) {
    trustDelta -= 6;
    frustrationDelta += 12;
    anxietyDelta += 4;
  }

  return {
    empathetic,
    reassuring,
    clearExplanation,
    confusingOrLong,
    medicalJargonCount,
    wordCount,
    trustDelta,
    anxietyDelta,
    frustrationDelta,
    shouldPatientInterrupt: wordCount > 36 || medicalJargonCount >= 2,
  };
}

/**
 * Compute continuous evolving emotional & vocal state across the entire encounter
 * from arrival vitals, live vitals, treatments given, and clinician communication quality.
 */
export function evolveEmotionalState(
  truth: WardTruthSheet,
  live: WardVitals | undefined,
  turns: readonly WardTurn[],
  baseline: { anxiety?: number; trust?: number; fatigue?: number } = {},
  interruptedCount = 0,
): PatientEmotionalState {
  const baseVitals = truth.vitals ?? WELL;
  const curVitals = live ?? baseVitals;
  const initialState = bedsideState(truth, baseVitals);
  const nowState = bedsideState(truth, curVitals);

  const treatTurns = turns.filter((t) => t.kind === "treat").length;
  const askTurns = turns.filter((t) => t.kind === "ask");

  let anxiety = baseline.anxiety ?? 45;
  let trust = baseline.trust ?? 50;
  let fatigue = baseline.fatigue ?? 35;
  let frustration = 10 + interruptedCount * 10;

  for (const t of askTurns) {
    const a = analyzeClinicianUtterance(t.input);
    anxiety += a.anxietyDelta;
    trust += a.trustDelta;
    frustration += a.frustrationDelta;
    fatigue += nowState.breathless >= 2 ? 4 : 2;
  }

  // Clinical physiological shifts directly move the patient's voice & distress
  const breathDelta = nowState.breathless - initialState.breathless;
  const spo2Delta = (curVitals.spo2 ?? 97) - (baseVitals.spo2 ?? 97);
  const rrDelta = (curVitals.rr ?? 16) - (baseVitals.rr ?? 16);
  const hrDelta = (curVitals.hr ?? 80) - (baseVitals.hr ?? 80);

  if (breathDelta < 0 || spo2Delta >= 3 || rrDelta <= -4) {
    anxiety -= 18;
    trust += 10;
  } else if (breathDelta > 0 || spo2Delta <= -3 || rrDelta >= 4 || hrDelta >= 15) {
    anxiety += 18;
    fatigue += 12;
  }
  if (treatTurns > 0) {
    trust += Math.min(15, treatTurns * 5);
    anxiety -= Math.min(14, treatTurns * 4);
  }

  anxiety = Math.max(5, Math.min(100, Math.round(anxiety)));
  trust = Math.max(5, Math.min(100, Math.round(trust)));
  fatigue = Math.max(5, Math.min(100, Math.round(fatigue)));
  frustration = Math.max(0, Math.min(100, Math.round(frustration)));

  const phase: EncounterVoicePhase =
    treatTurns === 0 ? "arrival" : treatTurns >= 2 && (breathDelta <= 0 || spo2Delta >= 2) ? "reassessment" : "treating";

  let trajectory: VoiceTrajectory = "steady";
  if (breathDelta > 0 || spo2Delta <= -3 || anxiety >= 78) {
    trajectory = treatTurns > 0 ? "worsening" : "distressed";
  } else if (phase === "reassessment" && nowState.breathless <= 1 && anxiety <= 42) {
    trajectory = "settled";
  } else if (breathDelta < 0 || spo2Delta >= 3 || (treatTurns > 0 && anxiety < (baseline.anxiety ?? 45))) {
    trajectory = "improving";
  } else if (nowState.breathless >= 2 || nowState.pain >= 3) {
    trajectory = "distressed";
  }

  const recovery =
    trajectory === "settled"
      ? 0.9
      : trajectory === "improving"
        ? 0.55
        : trajectory === "steady" && treatTurns > 0
          ? 0.3
          : 0;

  const statusLabel =
    trajectory === "settled"
      ? "Settled"
      : trajectory === "improving"
        ? "Improving"
        : trajectory === "worsening"
          ? "Deteriorating"
          : trajectory === "distressed"
            ? "Distressed"
            : "Steady";

  const promptSummary = [
    `Encounter stage: ${phase} (${statusLabel}).`,
    `Trust in clinician: ${trust}/100${trust >= 70 ? " (reassured, more open)" : trust <= 35 ? " (guarded, hesitant)" : ""}.`,
    `Anxiety: ${anxiety}/100. Fatigue: ${fatigue}/100.`,
    frustration >= 45 ? "Feels slightly overwhelmed or rushed; may ask the clinician to slow down or explain plainly." : "",
    trajectory === "improving" ? "Symptoms feel a little easier since treatment started — longer phrases, less vocal tension." : "",
    trajectory === "settled" ? "Much more comfortable now, conversational pace with mild residual fatigue." : "",
  ]
    .filter(Boolean)
    .join(" ");

  return {
    phase,
    trajectory,
    anxiety,
    trust,
    fatigue,
    frustration,
    recovery,
    statusLabel,
    promptSummary,
  };
}

export interface SpontaneousInterjection {
  speaker: "patient" | "relative" | "nurse";
  speakerLabel: string;
  text: string;
  delivery: WardDelivery;
}

/**
 * Generate clinically grounded spontaneous remarks, relative interjections, or nurse updates
 * when the encounter hits a notable shift (distress, jargon overload, deterioration, or recovery).
 */
export function maybeSpontaneousInterjection(opts: {
  truth: WardTruthSheet;
  live: WardVitals | undefined;
  emotional: PatientEmotionalState;
  lastClinicianInput?: string;
  turnCount: number;
}): SpontaneousInterjection | null {
  const now = bedsideState(opts.truth, opts.live);
  const informant = informantFor(opts.truth);

  if (opts.lastClinicianInput) {
    const analysis = analyzeClinicianUtterance(opts.lastClinicianInput);
    if (analysis.shouldPatientInterrupt && now.mind === "clear") {
      return {
        speaker: "patient",
        speakerLabel: "Patient",
        text:
          now.breathless >= 2
            ? "[breath] Sorry doctor… too much at once… [breath] could you ask one thing?"
            : "Sorry doctor, I lost you a bit there — could you put that in plain English?",
        delivery: { breathless: now.breathless, pain: now.pain, emotion: "anxious", voice: "normal", mind: now.mind },
      };
    }
  }

  if (opts.emotional.trajectory === "worsening" && opts.turnCount >= 3) {
    return {
      speaker: "nurse",
      speakerLabel: "Bedside nurse",
      text: `Doctor, repeat observations are concerning — respiratory rate ${opts.live?.rr ?? opts.truth.vitals.rr} and sats ${opts.live?.spo2 ?? opts.truth.vitals.spo2} percent.`,
      delivery: { breathless: 0, pain: 0, emotion: "anxious", voice: "normal", mind: "clear" },
    };
  }

  if (informant.by === "bedside" && (now.breathless >= 2 || now.pain >= 3 || needsCollateral(now.mind)) && opts.turnCount === 2) {
    return {
      speaker: "relative",
      speakerLabel: informantLabel(informant),
      text: `Doctor, sorry to jump in — ${opts.truth.sex === "F" ? "she" : "he"} really isn't able to talk properly like this. I can tell you what happened earlier if that helps.`,
      delivery: { breathless: 0, pain: 0, emotion: "anxious", voice: "normal", mind: "clear" },
    };
  }

  return null;
}
