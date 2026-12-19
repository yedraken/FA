import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeByRules, mergeSameQuestions, textContainment } from "../src/lib/import/sameQuestion";
import type { ParsedQuestion } from "../src/lib/import/parseText";

const opts = (xs: string[]) => xs.map((text, i) => ({ id: "ABCDEFG"[i], text }));
const carnitine = ["Acetoacetate", "Arachidonic acid", "Glutathione", "Homocysteine", "Lactate", "Palmitate"];

test("same Question Id from two paths is merged; the complete copy leads, the other fills gaps", async () => {
  const full: ParsedQuestion = {
    externalId: "1886", number: 7, sourcePage: 41, endPage: 42,
    stem: "A 5-year-old girl is brought to the clinic due to several months of fatigue and difficulty walking.",
    leadIn: "This patient most likely has deficient synthesis of which of the following substances?",
    choices: opts(carnitine), correct: "A", explanation: "This patient's myopathy … primary carnitine deficiency.", warnings: [],
  };
  const piece: ParsedQuestion = {
    externalId: "1886", number: 7, sourcePage: 43, stem: "Muscle biopsy shows a very low carnitine content.",
    leadIn: full.leadIn, choices: opts(["SY A-Acetoacetate", ...carnitine.slice(1)]), figures: [{ imageIndex: 3, bbox: [0, 0, 1, 1] }], warnings: ["No answer — add an answer key or pick it in review."],
  };
  const out = await mergeSameQuestions([full, piece]);
  assert.equal(out.length, 1);
  assert.equal(out[0].choices[0].text, "Acetoacetate");
  assert.equal(out[0].correct, "A");
  assert.equal(out[0].endPage, 43);
  assert.equal(out[0].figures?.length, 1);
  assert.deepEqual(out[0].warnings, []);
});

test("different Question Ids are never merged, even with the same options", () => {
  const a: ParsedQuestion = { externalId: "1069", stem: "A 6-month-old boy … jaundice.", leadIn: "Which enzyme is deficient?", choices: opts(["Aldolase B", "Fructokinase"]), warnings: [] };
  const b: ParsedQuestion = { ...a, externalId: "1073" };
  assert.equal(judgeByRules(a, b).verdict, "different");
});

test("no Ids: same options + same stem is merged; same options + different patient is only flagged", async () => {
  const stem = "A 44-year-old man comes to the physician for a follow-up examination. Eight months ago, he was diagnosed with HIV infection.";
  const o = opts(["Entry inhibitor", "Integrase inhibitor", "NRTI", "NNRTI", "Protease inhibitor"]);
  const a: ParsedQuestion = { stem, leadIn: "Which class of drugs?", choices: o, sourcePage: 1, warnings: [] };
  const b: ParsedQuestion = { stem: stem.slice(20), leadIn: "Which class of drugs?", choices: o, correct: "C", sourcePage: 2, warnings: [] };
  const merged = await mergeSameQuestions([a, b]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].correct, "C");
  const c: ParsedQuestion = { stem: "A 30-year-old woman with HIV starts a new regimen and develops a rash.", leadIn: "Which class of drugs?", choices: o, sourcePage: 3, warnings: [] };
  const flagged = await mergeSameQuestions([a, c]);
  assert.equal(flagged.length, 2);
  assert.ok(flagged[0].warnings.some((w) => /May be the same question/.test(w)));
  assert.ok(textContainment(stem, stem.slice(20)) > 0.85);
});

import { rankOnlineHits } from "../src/lib/media/onlineSearch";
test("explanation images welcome labelled diagrams that exhibits penalise", () => {
  const hits = [
    { title: "Nephron diagram labeled", description: "", pageUrl: "a", fullUrl: "a", thumbUrl: "a", source: "wikimedia" },
    { title: "Nephron histology", description: "", pageUrl: "b", fullUrl: "b", thumbUrl: "b", source: "wikimedia" },
  ] as Parameters<typeof rankOnlineHits>[0];
  assert.equal(rankOnlineHits(hits, "nephron", new Set(), "exhibit")[0].pageUrl, "b");
  assert.equal(rankOnlineHits(hits, "nephron", new Set(), "explanation")[0].pageUrl, "a");
});
