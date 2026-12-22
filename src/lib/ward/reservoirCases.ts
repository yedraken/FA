// Turns the radiology images in the learner's own Reservoir into practice cases. The images are already labelled, so
// the AI works from the title, description and tags alone: it never sees the pictures unless the learner asks it to
// look at one. Each result is a small record of its own, so it syncs without uploading the image again.

import { activeAiConfig, helperAiConfig, helperProblem, imageAiConfig, hasKey, loadAiSettings } from "../ai/client";
import { adaptiveCeiling, adaptiveStart, callJson, type CallOptions } from "../ai/providers";
import { hashKey } from "../db/cacheDb";
import { getAll, putOne } from "../db/qbankDb";
import type { AiConfig, MediaItem } from "../types";
import { runAdaptivePool } from "../util/adaptivePool";
import type { CaseText } from "./radiologyCases";
import type { TopicClinicalBridge } from "./types";

export const FILM_TOPICS = [
  { id: "lungs", label: "Chest: lungs", about: "Infection, collapse, fluid, air and masses", scope: "lungs, pleura and airways on any chest imaging" },
  { id: "heart", label: "Chest: heart and vessels", about: "Heart, aorta, clots, lines and tubes", scope: "heart, pericardium, aorta, pulmonary vessels, mediastinum, lines and tubes" },
  { id: "head", label: "Brain, head and neck", about: "Bleeds, strokes, tumours and infection", scope: "brain, skull, face, orbits, sinuses, neck and thyroid" },
  { id: "abdomen", label: "Abdomen", about: "Bowel, liver, gallbladder and pancreas", scope: "bowel, oesophagus, stomach, liver, gallbladder, pancreas, spleen, free air" },
  { id: "kidneys", label: "Kidneys and pelvis", about: "Stones, masses, pregnancy and pelvic organs", scope: "kidneys, ureters, bladder, prostate, testes, uterus, ovaries, pregnancy, adrenals" },
  { id: "bones", label: "Bones, joints and spine", about: "Fractures, arthritis, tumours and cord", scope: "bones, joints, soft tissue of the limbs, spine and spinal cord" },
  { id: "other", label: "Other scans", about: "Breast, nuclear medicine and the rest", scope: "anything that fits none of the others, such as mammography or whole-body scans" },
] as const;
export type FilmTopicId = (typeof FILM_TOPICS)[number]["id"];

export interface FilmCase extends CaseText {
  mediaId: string;
  /** Fingerprint of the label it was written from. A changed label makes the film due again. */
  labelKey: string;
  topic: FilmTopicId;
  /** Signs the condition often shows that the label doesn't say are on this film */
  typical: string[];
  /** Why this image is left out of practice (a drawing, a table, or the learner's choice) */
  leftOut?: string;
}

/** Real, labelled imaging a learner could be asked to read */
export const isPractisable = (m: MediaItem) => m.kind === "radiology" && m.usage !== "teaching" && m.origin !== "generated_graph" && !m.feedback?.blocked;

export const labelKey = (m: MediaItem) => hashKey(m.title, m.description, m.tags.join(","));

/** Films whose label says enough and that have no up-to-date case yet */
export const filmsToSort = (films: MediaItem[], cases: Map<string, FilmCase>) =>
  films.filter((m) => !m.needsLabel && (m.title + m.description).trim().length > 3 && cases.get(m.id)?.labelKey !== labelKey(m));

// --- Storage ------------------------------------------------------------------------------------------------------

const PREFIX = "film:";

/** One small row per film in a store that already syncs and backs up. */
function toRow(c: FilmCase, system: MediaItem["system"]): TopicClinicalBridge {
  return { id: PREFIX + c.mediaId, topicTitle: "Radiology practice", examContext: "step2ck", system, downstreamChains: [], upstreamTriggers: [], matchedDdxIds: [], wardPearls: [], updatedAt: Date.now(), film: c };
}

export async function loadFilmCases(): Promise<Map<string, FilmCase>> {
  const rows = await getAll("clinicalChains");
  return new Map(rows.flatMap((r) => (r.id.startsWith(PREFIX) && r.film ? [[r.film.mediaId, r.film] as const] : [])));
}

export const saveFilmCase = (c: FilmCase, m: MediaItem) => putOne("clinicalChains", toRow(c, m.system));

// --- Keeping the answer out of the story --------------------------------------------------------------------------

/** Words that turn up in a diagnosis but are fair to use in a story: anatomy, side, pace and the like */
const FAIR = new Set(
  "right left upper lower middle lobe lobes lateral medial anterior posterior bilateral proximal distal acute chronic severe large small massive simple complete partial primary secondary early advanced suspected possible probable recurrent normal study adult child paediatric pediatric chest lung lungs heart head brain skull neck spine spinal back lumbar cervical thoracic abdomen abdominal bowel colon stomach liver kidney kidneys bladder pelvis pelvic breast shoulder elbow wrist hand finger fingers thumb ankle foot knee femur femoral thigh humerus humeral radius radial tibia tibial fibula clavicle bone bones joint joints muscle artery vein valve disease syndrome disorder injury cancer changes finding findings associated related caused causing cause with from after before without pregnancy pregnant blood pressure".split(" "),
);

const words = (s: string) => s.toLowerCase().normalize("NFKD").match(/[a-z]{4,}/g) ?? [];
/** Matches plurals and word endings: "fractured" for "fracture", "emboli" for "embolism" */
const stem = (w: string) => (w.length > 6 ? w.slice(0, Math.max(5, w.length - 3)) : w);

/** Words from the diagnosis that would give it away */
export function giveaways(diagnosis: string): string[] {
  return [...new Set(words(diagnosis).filter((w) => !FAIR.has(w)).map(stem))];
}

const names = (text: string, stems: string[]) => words(text).some((w) => stems.some((s) => w.startsWith(s)));

const shownFirst = ["story", "obs", "question", "hint"] as const;

/** True when anything shown before the answer names the diagnosis */
export const givesAway = (c: CaseText) => {
  const stems = giveaways(c.diagnosis);
  return shownFirst.some((k) => names(c[k] ?? "", stems)) || names(c.study, stems);
};

/** Last resort: drops each sentence that names the diagnosis. */
export function redact(c: FilmCase): FilmCase {
  const stems = giveaways(c.diagnosis);
  const clean = (text = "") => (text.match(/[^.!?]+[.!?]*\s*/g) ?? []).filter((s) => !names(s, stems)).join("").trim();
  const question = clean(c.question);
  return {
    ...c,
    study: names(c.study, stems) ? "Imaging" : c.study,
    story: clean(c.story),
    obs: names(c.obs ?? "", stems) ? "" : c.obs,
    question: question || "What does this study show, and what would you do next?",
    hint: clean(c.hint) || "Work through it in order, and compare one side with the other.",
  };
}

// --- The AI call --------------------------------------------------------------------------------------------------

export const FILMS_PER_CALL = 6;

const SYSTEM = `You prepare radiology practice for a medical student from their own library of labelled images.
You are given the label of each image. Unless a picture is attached you cannot see it, so the label is everything you know about it.

For every image return one object with:
- "n": the number you were given
- "use": false if the label describes something that isn't a real patient scan (a drawing, diagram, table, chart, histology, specimen or photograph), otherwise true
- "why": if use is false, the reason in a few words
- "topic": one of ${FILM_TOPICS.map((t) => `"${t.id}" (${t.scope})`).join(", ")}
- "study": the neutral name of the test, such as "Chest X-ray", "CT head", "MRI knee", "Abdominal ultrasound"
- "story": 2 or 3 short sentences that come before the film. Start with age and sex, for example "75-year-old woman with 3 days of fever and breathlessness." Give the complaint, one or two useful points of history and one examination finding. Use the age, sex and story in the label if it has them. Otherwise write a typical patient for this condition.
- "obs": observations in one line that fit the story, or ""
- "question": one question that tells the student what to look for
- "hint": where on the film to look, without saying what is there
- "diagnosis": the diagnosis, with the side or site if the label gives it
- "findings": 1 to 4 things the label says are visible. Never add a side, size, number or sign that the label doesn't give.
- "typical": 0 to 3 other signs this condition often shows, which may not be on this film
- "fits": how the story and film fit together, in 1 or 2 sentences
- "next": what to do next, in 1 or 2 sentences
- "trap": one common mistake or look-alike, in 1 or 2 sentences

Rules:
- "study", "story", "obs", "question" and "hint" are shown before the answer. They must never name the diagnosis, a synonym for it, or the sign on the film.
- If the label describes a normal study, the diagnosis is "Normal" with the name of the study. Give it a story where that matters.
- If the label is vague or doesn't say what the image shows, keep to what it does say and don't guess.
- Use plain, short sentences.
Return ONLY JSON: {"films":[...]}`;

const labelText = (m: MediaItem, n: number) =>
  [`#${n}`, `Title: ${m.title}`, m.description && `Description: ${m.description}`, m.tags.length && `Tags: ${m.tags.join(", ")}`, `System: ${m.system}`, m.sourceRef && !/^https?:/.test(m.sourceRef) && `Source: ${m.sourceRef}`].filter(Boolean).join("\n").slice(0, 1200);

const text = (v: unknown, max = 700) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const list = (v: unknown, max: number) => (Array.isArray(v) ? v.map((x) => text(x, 300)).filter(Boolean).slice(0, max) : []);

/** Checks one object from the AI. Null when it is missing something a case can't do without. */
export function readFilmCase(raw: unknown, m: MediaItem): FilmCase | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const topic = FILM_TOPICS.find((t) => t.id === String(r.topic).toLowerCase())?.id ?? "other";
  const c: FilmCase = {
    mediaId: m.id,
    labelKey: labelKey(m),
    topic,
    study: text(r.study, 60) || "Imaging",
    story: text(r.story),
    obs: text(r.obs, 200),
    question: text(r.question, 300) || "What does this study show, and what would you do next?",
    hint: text(r.hint, 400) || "Work through it in order, and compare one side with the other.",
    diagnosis: text(r.diagnosis, 200),
    findings: list(r.findings, 4),
    typical: list(r.typical, 3),
    fits: text(r.fits),
    next: text(r.next),
    trap: text(r.trap),
  };
  if (r.use === false) return { ...c, leftOut: text(r.why, 120) || "Not a patient scan" };
  return c.diagnosis && c.story ? c : null;
}

type Ask = (cfg: AiConfig, o: CallOptions) => Promise<{ films?: unknown }>;
const askAi: Ask = (cfg, o) => callJson<{ films?: unknown }>(cfg, o);

/** Whether an AI model is set up for this */
export const canSortFilms = () => hasKey() || (!!loadAiSettings().helper && !helperProblem());
/** Whether a set-up model can look at the picture itself */
export const canLookAtFilms = () => !!imageAiConfig();
const sorter = () => (loadAiSettings().helper && !helperProblem() ? helperAiConfig() : activeAiConfig());

async function askFor(films: MediaItem[], ask: Ask, cfg: AiConfig, signal?: AbortSignal, note = ""): Promise<Map<string, FilmCase>> {
  const reply = await ask(cfg, {
    system: SYSTEM,
    prompt: `${films.map((m, i) => labelText(m, i + 1)).join("\n\n")}${note}`,
    maxTokens: 900 * films.length + 1000,
    thinkingBudget: 0,
    busyRetries: 0,
    signal,
    label: "ward:sort-films",
  });
  const out = new Map<string, FilmCase>();
  for (const raw of Array.isArray(reply.films) ? reply.films : []) {
    const m = films[Number((raw as { n?: unknown })?.n) - 1];
    const c = m && readFilmCase(raw, m);
    if (c) out.set(m.id, c);
  }
  return out;
}

const NOTE = "\n\nAn earlier attempt named the diagnosis in the story, question or hint. Describe the patient's symptoms and signs only.";

/** One call for a few films, and a second for any whose story gave the answer away. */
export async function writeCases(films: MediaItem[], o: { ask?: Ask; cfg?: AiConfig; signal?: AbortSignal } = {}): Promise<Map<string, FilmCase>> {
  const { ask = askAi, cfg = sorter(), signal } = o;
  const cases = await askFor(films, ask, cfg, signal);
  const leaky = films.filter((m) => cases.has(m.id) && !cases.get(m.id)!.leftOut && givesAway(cases.get(m.id)!));
  if (leaky.length) {
    const again = await askFor(leaky, ask, cfg, signal, NOTE).catch((e) => {
      if (signal?.aborted) throw e;
      return new Map<string, FilmCase>();
    });
    for (const m of leaky) {
      const c = again.get(m.id) ?? cases.get(m.id)!;
      cases.set(m.id, c.leftOut || !givesAway(c) ? c : redact(c));
    }
  }
  return cases;
}

export interface SortResult {
  sorted: number;
  missed: number;
  /** First thing that went wrong, if anything did */
  error?: string;
}

/** Sorts every film, saving as it goes, so stopping part-way keeps what is done. */
export async function sortFilms(films: MediaItem[], o: { signal?: AbortSignal; onCase: (c: FilmCase) => void; onProgress: (done: number) => void; ask?: Ask; save?: (c: FilmCase, m: MediaItem) => Promise<void>; cfg?: AiConfig }): Promise<SortResult> {
  const cfg = o.cfg ?? sorter();
  const save = o.save ?? saveFilmCase;
  const batches = Array.from({ length: Math.ceil(films.length / FILMS_PER_CALL) }, (_, i) => films.slice(i * FILMS_PER_CALL, (i + 1) * FILMS_PER_CALL));
  let sorted = 0;
  let done = 0;
  const { errors } = await runAdaptivePool(
    batches.length,
    Math.min(3, adaptiveStart(cfg.provider)),
    async (i) => {
      const cases = await writeCases(batches[i], { ask: o.ask, cfg, signal: o.signal });
      for (const m of batches[i]) {
        const c = cases.get(m.id);
        if (!c) continue;
        await save(c, m);
        sorted++;
        o.onCase(c);
      }
      done += batches[i].length;
      o.onProgress(done);
    },
    { signal: o.signal, ceiling: Math.min(6, adaptiveCeiling(cfg.provider)) },
  );
  return { sorted, missed: films.length - sorted, error: errors.values().next().value?.message };
}

/** Writes one case again. Lets the AI look at the picture when a model that can is set up. */
export async function rewriteCase(m: MediaItem, previous: FilmCase, o: { ask?: Ask; cfg?: AiConfig; signal?: AbortSignal } = {}): Promise<FilmCase> {
  const image = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(m.dataUrl);
  const reader = o.cfg ?? imageAiConfig();
  const looking = !!image && !!reader;
  const note = `\n\nThe student says this earlier story didn't match the film: "${previous.story}" Write a different one.${looking ? " The picture is attached. Check the label against it. If they disagree, go by what you can clearly see and list only findings that are visible." : ""}`;
  const base = o.ask ?? askAi;
  const ask: Ask = (cfg, call) => base(cfg, looking ? { ...call, images: [{ mimeType: image[1], base64: image[2] }], label: "ward:recheck-film" } : call);
  let c = (await askFor([m], ask, looking ? reader : (o.cfg ?? sorter()), o.signal, note)).get(m.id);
  if (!c) throw new Error("The AI didn't return a usable story. Please try again.");
  if (!c.leftOut && givesAway(c)) c = redact(c);
  return c;
}
