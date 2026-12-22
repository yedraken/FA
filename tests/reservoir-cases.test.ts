import { test } from "node:test";
import assert from "node:assert/strict";
import { FILM_TOPICS, filmsToSort, giveaways, givesAway, isPractisable, labelKey, readFilmCase, redact, rewriteCase, sortFilms, writeCases, type FilmCase } from "../src/lib/ward/reservoirCases";
import type { CallOptions } from "../src/lib/ai/providers";
import type { AiConfig, MediaItem } from "../src/lib/types";

const cfg: AiConfig = { provider: "gemini", model: "test", apiKey: "k" };
const film = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem => ({ id, title, description: `${title} on imaging`, kind: "radiology", system: "Respiratory", tags: ["cxr"], origin: "fa_pdf", dataUrl: "", width: 1, height: 1, createdAt: 1, ...extra }) as MediaItem;
const answer = (n: number, extra: Record<string, unknown> = {}) => ({
  n,
  use: true,
  topic: "lungs",
  study: "Chest X-ray",
  story: "75-year-old woman with 3 days of fever and breathlessness. There are crackles on the right.",
  obs: "Temp 38.5 °C",
  question: "Which zone looks different from the other side?",
  hint: "Compare the lower zones.",
  diagnosis: "Right lower lobe pneumonia",
  findings: ["White patch in the right lower zone"],
  typical: ["Air bronchograms"],
  fits: "Fever and crackles match.",
  next: "Give antibiotics.",
  trap: "Repeat the film at 6 weeks.",
  ...extra,
});
const asCase = (x: Record<string, unknown>, m = film("a", "Pneumonia")) => readFilmCase(x, m)!;

test("only real, labelled radiology is offered, and only what is new or relabelled is due", () => {
  assert.ok(isPractisable(film("a", "x")));
  assert.ok(!isPractisable(film("a", "x", { usage: "teaching" })));
  assert.ok(!isPractisable(film("a", "x", { kind: "histology" })));
  assert.ok(!isPractisable(film("a", "x", { feedback: { up: 0, down: 1, blocked: true, updatedAt: 1 } })));
  const a = film("a", "Lobar pneumonia");
  const done = new Map([["a", asCase(answer(1), a)]]);
  assert.deepEqual(filmsToSort([a, film("b", "Sarcoidosis"), film("c", "?", { needsLabel: true })], done).map((m) => m.id), ["b"]);
  assert.deepEqual(filmsToSort([{ ...a, title: "Lung abscess" }], done).map((m) => m.id), ["a"], "a changed label is due again");
});

test("the AI gets labels, never pictures, and results land on the right film", async () => {
  const calls: CallOptions[] = [];
  const films = [film("a", "Lobar pneumonia", { dataUrl: "data:image/png;base64,AAAA" }), film("b", "Sarcoidosis")];
  const cases = await writeCases(films, {
    cfg,
    ask: async (_, o) => {
      calls.push(o);
      return { films: [answer(2, { diagnosis: "Sarcoidosis", topic: "heart" }), answer(1), answer(9), null, "junk"] };
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].images, undefined);
  assert.match(calls[0].prompt, /#1\nTitle: Lobar pneumonia[\s\S]*#2\nTitle: Sarcoidosis/);
  assert.doesNotMatch(calls[0].prompt, /base64/);
  assert.equal(cases.get("a")!.diagnosis, "Right lower lobe pneumonia");
  assert.equal(cases.get("b")!.topic, "heart");
  assert.equal(cases.size, 2);
});

test("giveaway words: the diagnosis itself, but not ordinary anatomy", () => {
  assert.deepEqual(giveaways("Osteoarthritis of the right knee"), ["osteoarthri"]);
  const c = (extra: Record<string, unknown>) => asCase(answer(1, extra));
  assert.ok(!givesAway(c({})));
  assert.ok(givesAway(c({ story: "60-year-old man with pneumonia." })));
  assert.ok(givesAway(c({ hint: "Look for the pneumonic patch." })));
  assert.ok(givesAway(c({ diagnosis: "Colles fracture", question: "Where is the bone fractured?" })));
  assert.ok(givesAway(c({ diagnosis: "Pulmonary embolism", story: "40-year-old woman. Could this be an embolus?" })));
  assert.ok(!givesAway(c({ diagnosis: "Pulmonary embolism", story: "40-year-old woman with calf swelling." })));
  assert.ok(!givesAway(c({ diagnosis: "Osteoarthritis of the knee", story: "70-year-old man with knee pain on stairs." })));
});

test("a story that names the answer is written again, then cut if it still does", async () => {
  const leak = "75-year-old woman with fever. She has pneumonia. She is confused.";
  let n = 0;
  const fixed = await writeCases([film("a", "Pneumonia")], { cfg, ask: async () => ({ films: [answer(1, n++ ? {} : { story: leak })] }) });
  assert.equal(n, 2);
  assert.ok(!givesAway(fixed.get("a")!));
  const cut = await writeCases([film("a", "Pneumonia")], { cfg, ask: async () => ({ films: [answer(1, { story: leak, question: "Is this pneumonia?" })] }) });
  assert.equal(cut.get("a")!.story, "75-year-old woman with fever. She is confused.");
  assert.match(cut.get("a")!.question, /What does this study show/);
  // A failed second try keeps the first, cut
  let calls = 0;
  const kept = await writeCases([film("a", "Pneumonia")], {
    cfg,
    ask: async () => {
      if (calls++) throw new Error("offline");
      return { films: [answer(1, { story: leak })] };
    },
  });
  assert.ok(!givesAway(kept.get("a")!));
  assert.equal(redact(asCase(answer(1, { study: "Pneumonia film" }))).study, "Imaging");
});

test("messy replies: unknown topics, drawings and missing parts", () => {
  assert.equal(asCase(answer(1, { topic: "zebra" })).topic, "other");
  assert.equal(asCase(answer(1, { topic: "Bones" })).topic, "bones");
  assert.equal(readFilmCase(answer(1, { story: "" }), film("a", "x")), null);
  assert.equal(readFilmCase(answer(1, { diagnosis: 7 }), film("a", "x")), null);
  assert.equal(readFilmCase({ n: 1, use: false, why: "Diagram of lung lobes" }, film("a", "x"))!.leftOut, "Diagram of lung lobes");
  assert.equal(asCase(answer(1, { findings: "one", typical: [1, "two"] })).typical.length, 1);
  assert.equal(new Set(FILM_TOPICS.map((t) => t.id)).size, FILM_TOPICS.length);
});

test("sorting saves as it goes, and one failed call doesn't lose the rest", async () => {
  const films = Array.from({ length: 14 }, (_, i) => film(`f${i}`, `Film ${i}`));
  const saved: FilmCase[] = [];
  const progress: number[] = [];
  const r = await sortFilms(films, {
    cfg,
    ask: async (_, o) => {
      if (o.prompt.includes("Title: Film 7\n")) throw new Error("Model did not return JSON.");
      return { films: [...o.prompt.matchAll(/#(\d+)/g)].map((m) => answer(Number(m[1]))) };
    },
    save: async (c) => void saved.push(c),
    onCase: () => {},
    onProgress: (n) => progress.push(n),
  });
  assert.deepEqual([r.sorted, r.missed, saved.length], [8, 6, 8]);
  assert.match(r.error!, /JSON/);
  assert.equal(progress.at(-1), 8);
  assert.ok(saved.every((c) => c.labelKey === labelKey(films.find((f) => f.id === c.mediaId)!)));
});

test("stopping part-way keeps what was done and makes no more calls", async () => {
  const films = Array.from({ length: 60 }, (_, i) => film(`f${i}`, `Film ${i}`));
  const stop = new AbortController();
  let calls = 0;
  const r = await sortFilms(films, {
    cfg,
    signal: stop.signal,
    ask: async (_, o) => {
      calls++;
      await new Promise((ok) => setTimeout(ok, 5));
      return { films: [...o.prompt.matchAll(/#(\d+)/g)].map((m) => answer(Number(m[1]))) };
    },
    save: async () => {},
    onCase: () => {},
    onProgress: () => stop.abort(),
  });
  assert.ok(r.sorted >= 6 && r.sorted < 60 && calls < 10, `${r.sorted} sorted, ${calls} calls`);
});

test("rewriting sends the one picture, and says what was wrong", async () => {
  const m = film("a", "Pneumonia", { dataUrl: "data:image/jpeg;base64,QUJD" });
  let seen: CallOptions | undefined;
  const c = await rewriteCase(m, asCase(answer(1)), {
    cfg,
    ask: async (_, o) => {
      seen = o;
      return { films: [answer(1, { story: "50-year-old man with a cough." })] };
    },
  });
  assert.equal(c.story, "50-year-old man with a cough.");
  assert.deepEqual(seen!.images, [{ mimeType: "image/jpeg", base64: "QUJD" }]);
  assert.match(seen!.prompt, /didn't match the film/);
  await assert.rejects(rewriteCase(m, asCase(answer(1)), { cfg, ask: async () => ({}) }), /try again/);
});
