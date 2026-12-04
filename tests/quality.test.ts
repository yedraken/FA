import { test } from "node:test";
import assert from "node:assert/strict";
import { checkItem, remapChoiceRefs, sortAndRelabel, type DraftItem } from "../src/lib/ai/quality";

const base: DraftItem = {
  stem: "A 6-year-old boy is brought to the physician because of swelling around his eyes for 5 days.",
  leadIn: "Electron microscopy of a renal biopsy specimen is most likely to show which of the following?",
  choices: [
    { id: "A", text: "Subepithelial immune complex deposits" },
    { id: "B", text: "Effacement of podocyte foot processes" },
    { id: "C", text: "Splitting of the glomerular basement membrane" },
    { id: "D", text: "Mesangial IgA deposits" },
    { id: "E", text: "Subendothelial immune complex deposits" },
  ],
  correctChoiceId: "B",
  explanation: {
    walkthrough: "The answer is **(Choice B)**. Choices A and E describe immune-complex disease; Option D is IgA.",
    comparisonTable: "| Choice | Finding |\n|---|---|\n| (Choice B) | effacement |",
    choiceBreakdown: ["A", "B", "C", "D", "E"].map((id) => ({ choiceId: id, text: `(Choice ${id}) text` })),
    educationalObjective: "Minimal change disease shows foot process effacement (Choice B).",
    faFactTag: "MCD",
  },
};

test("sortAndRelabel orders options alphabetically and remaps every reference", () => {
  const out = sortAndRelabel(base, "vignette");
  assert.deepEqual(
    out.choices.map((c) => c.text),
    [
      "Effacement of podocyte foot processes",
      "Mesangial IgA deposits",
      "Splitting of the glomerular basement membrane",
      "Subendothelial immune complex deposits",
      "Subepithelial immune complex deposits",
    ],
  );
  assert.deepEqual(out.choices.map((c) => c.id), ["A", "B", "C", "D", "E"]);
  assert.equal(out.correctChoiceId, "A");
  // old A (subepithelial) -> E, old E (subendothelial) -> D, old D (IgA) -> B
  assert.match(out.explanation.walkthrough, /\(Choice A\)/);
  assert.match(out.explanation.walkthrough, /Choices E and D/);
  assert.match(out.explanation.walkthrough, /Option B is IgA/);
  assert.match(out.explanation.educationalObjective, /\(Choice A\)/);
  assert.deepEqual(out.explanation.choiceBreakdown.map((b) => b.choiceId), ["A", "B", "C", "D", "E"]);
  assert.equal(out.explanation.choiceBreakdown[0].text, "(Choice A) text");
});

test("arrow rows sort ↑ < ↓ < ↔ column by column", () => {
  const item: DraftItem = {
    ...base,
    arrowHeaders: ["Renin", "Angiotensin II", "Aldosterone"],
    choices: [
      { id: "A", text: "", cells: ["↓", "↓", "↓"] },
      { id: "B", text: "", cells: ["↑", "↓", "↓"] },
      { id: "C", text: "", cells: ["↑", "↑", "↓"] },
    ],
    correctChoiceId: "C",
    explanation: { ...base.explanation, choiceBreakdown: [] },
  };
  const out = sortAndRelabel(item, "arrow");
  assert.deepEqual(out.choices.map((c) => c.cells!.join("")), ["↑↑↓", "↑↓↓", "↓↓↓"]);
  assert.equal(out.correctChoiceId, "A");
});

test("checkItem flags negative lead-ins, buzzwords and long correct answers", () => {
  const bad: DraftItem = {
    ...base,
    stem: base.stem + " Biopsy shows a spike and dome pattern.",
    leadIn: "Which of the following is NOT a feature of this condition?",
    choices: base.choices.map((c) =>
      c.id === "B" ? { ...c, text: "Diffuse effacement of the visceral epithelial podocyte foot processes on electron microscopy" } : c,
    ),
  };
  const r = checkItem(bad, { format: "vignette", style: "free120", forbidden: ["minimal change disease"] });
  assert.ok(r.hard.some((h) => h.includes("negatively phrased")));
  assert.ok(r.hard.some((h) => h.includes("spike and dome")));
  assert.ok(r.hard.some((h) => h.includes("longer than the average distractor")));
});

test("clean item passes hard checks", () => {
  const r = checkItem(base, { format: "vignette", style: "free120", forbidden: ["minimal change disease"] });
  assert.deepEqual(r.hard, []);
});

test("remapChoiceRefs leaves unrelated capital letters alone", () => {
  assert.equal(remapChoiceRefs("Vitamin A and (Choice A)", { A: "C" }), "Vitamin A and (Choice C)");
});
