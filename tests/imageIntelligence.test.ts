import test from "node:test";
import assert from "node:assert/strict";
import { compareConcepts, expandConcepts, isNormalReference } from "../src/lib/media/semantic";
import { conceptKey, feedbackVerdict, recordImageFeedback, clearImageFeedback } from "../src/lib/media/imageFeedback";
import { rankReservoirMedia, rankReservoirMediaScored, triageImageForQuestion } from "../src/lib/media/reservoir";
import { cacheDeletePrefix, cacheGet, cacheKeys, cacheSet, hashKey } from "../src/lib/db/cacheDb";
import type { MediaItem } from "../src/lib/types";

const item = (over: Partial<MediaItem>): MediaItem => ({
  id: Math.random().toString(36).slice(2),
  title: "",
  caption: "Clinical exhibit",
  description: "",
  kind: "other",
  system: "Multisystem",
  tags: [],
  origin: "fa_pdf",
  dataUrl: "data:image/png;base64,AAAA",
  width: 10,
  height: 10,
  createdAt: 0,
  ...over,
});

test("semantic lexicon maps abbreviations and synonyms onto one concept", () => {
  assert.ok(expandConcepts("Acute MI with ST elevation").has("myocardial_infarction"));
  assert.ok(expandConcepts("Heart attack, day 3 histology").has("myocardial_infarction"));
  assert.ok(expandConcepts("Krebs cycle overview").has("tca_cycle"));
  assert.ok(expandConcepts("β-oxidation in the matrix").has("beta_oxidation"));
  // Lower-case "mi" inside words or sentences is not the abbreviation
  assert.equal(expandConcepts("minimal milk intake").has("myocardial_infarction"), false);
  // Ambiguous abbreviations were left out on purpose (PE = physical exam, TCA = tricyclic)
  assert.equal(expandConcepts("PE unremarkable; TCA overdose").size, 0);
});

test("sibling mechanisms conflict, overview figures that include the target do not", () => {
  const target = expandConcepts("fatty acid beta-oxidation (MCAD deficiency)");
  assert.equal(compareConcepts(target, expandConcepts("Electron transport chain complexes I-IV")).conflict, true);
  assert.equal(compareConcepts(target, expandConcepts("Beta-oxidation feeding the electron transport chain")).conflict, false);
  assert.equal(compareConcepts(target, expandConcepts("Kidney coronal section")).conflict, false);
  assert.equal(compareConcepts(expandConcepts("Gaucher disease"), expandConcepts("Tay-Sachs cherry-red spot")).conflict, true);
});

test("ranking: semantic synonym counts as a specific match; sibling mechanism is rejected", () => {
  const mi = item({ title: "Myocardial infarction, coagulative necrosis (H&E)", kind: "histology", system: "Cardiovascular" });
  const etc = item({ title: "Electron transport chain", tags: ["mitochondria", "atp"], kind: "diagram" });
  const ranked = rankReservoirMediaScored(
    { title: "Ischemic heart disease", fact: "Coagulative necrosis 1-3 days", hiddenDiagnosis: "MI", testedConcept: "STEMI histology timeline" },
    [mi, etc],
    new Set(),
  );
  assert.equal(ranked[0]?.item.id, mi.id);
  assert.ok(ranked[0].concepts.includes("myocardial_infarction"));
  const beta = rankReservoirMedia(
    { title: "MCAD deficiency", fact: "Hypoketotic hypoglycemia", hiddenDiagnosis: "MCAD deficiency", testedConcept: "fatty acid beta-oxidation", includeTeaching: true },
    [etc, item({ title: "Electron transport chain inhibitors", tags: ["beta-oxidation"], kind: "diagram" })],
    new Set(),
  );
  // A figure tagged with the target concept counts as an overview (no conflict); the pure ETC figure is dropped.
  assert.ok(beta.every((m) => m.id !== etc.id));
});

test("feedback: wrong concept blocks that concept only; poor quality blocks everywhere; thumbs-up promotes", () => {
  const fig = item({ title: "Gaucher cells, crumpled tissue paper", tags: ["gaucher"], kind: "histology" });
  const key = conceptKey(["Gaucher disease", "glucocerebrosidase deficiency"]);
  const wrong = recordImageFeedback(fig, key, "wrong_concept", 1);
  assert.equal(feedbackVerdict(wrong, key), "blocked");
  assert.equal(feedbackVerdict(wrong, conceptKey(["Gaucher disease"])), "blocked", "subset key is the same concept");
  assert.equal(feedbackVerdict(wrong, conceptKey(["Niemann-Pick sphingomyelinase"])), "neutral");
  const revealing = recordImageFeedback(fig, key, "reveals_answer", 2);
  assert.equal(feedbackVerdict(revealing, key, "stem"), "blocked");
  assert.equal(feedbackVerdict(revealing, key, "explanation"), "neutral");
  assert.equal(revealing.usage, "teaching");
  const poor = recordImageFeedback(fig, "", "poor_quality", 3);
  assert.equal(feedbackVerdict(poor, conceptKey(["anything at all"])), "blocked");
  const good = recordImageFeedback(wrong, key, "good", 4);
  assert.equal(feedbackVerdict(good, key), "preferred", "a later thumbs-up lifts the earlier block");
  assert.equal(clearImageFeedback(good).feedback, undefined);

  const pool = [fig, item({ title: "Gaucher disease bone marrow", tags: ["gaucher"], kind: "histology" })];
  const q = { title: "Gaucher disease", fact: "", hiddenDiagnosis: "Gaucher disease", testedConcept: "glucocerebrosidase deficiency" };
  const before = rankReservoirMedia(q, pool, new Set(), 5).map((m) => m.id);
  assert.ok(before.includes(fig.id));
  const after = rankReservoirMedia(q, [recordImageFeedback(fig, conceptKey([q.hiddenDiagnosis, q.testedConcept, q.title]), "wrong_concept"), pool[1]], new Set(), 5);
  assert.ok(after.every((m) => m.id !== fig.id));
  const promoted = rankReservoirMedia(q, [pool[1], recordImageFeedback(fig, conceptKey([q.hiddenDiagnosis, q.testedConcept, q.title]), "good")], new Set(), 5);
  assert.equal(promoted[0].id, fig.id);
});

test("vision triage rejects a sibling-mechanism title without calling any model", async () => {
  const r = await triageImageForQuestion("data:image/png;base64,AAAA", "Electron transport chain complexes", {
    hiddenDiagnosis: "MCAD deficiency",
    testedConcept: "fatty acid beta-oxidation",
  });
  assert.equal(r.placement, "reject");
  assert.match(r.reason, /different mechanism/);
});

test("cache: memory fallback, prefix listing, deletion and stable hashing", async () => {
  await cacheSet("t:one", { a: 1 });
  await cacheSet("t:two", [1, 2]);
  await cacheSet("u:three", "x");
  assert.deepEqual(await cacheGet("t:one"), { a: 1 });
  assert.deepEqual((await cacheKeys("t:")).sort(), ["t:one", "t:two"]);
  assert.equal(await cacheDeletePrefix("t:"), 2);
  assert.equal(await cacheGet("t:one"), undefined);
  assert.equal(await cacheGet("u:three"), "x");
  assert.equal(await cacheGet("u:three", -1), undefined, "expired entries read as misses");
  assert.equal(hashKey("a", 1), hashKey("a", 1));
  assert.notEqual(hashKey("a", 1), hashKey("a", 2));
});

test("normal references are recognised for side-by-side comparison", () => {
  assert.equal(isNormalReference({ title: "Normal chest radiograph (PA)" }), true);
  assert.equal(isNormalReference({ title: "Healthy kidney cortex", tags: [] }), true);
  assert.equal(isNormalReference({ title: "Abnormal ECG", tags: ["normal sinus"] }), false);
  assert.equal(isNormalReference({ title: "Lobar pneumonia" }), false);
});
