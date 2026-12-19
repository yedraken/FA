import test from "node:test";
import assert from "node:assert/strict";
import { parseLiving, renderLiving, geometry, exercises, reposition, forms } from "../src/lib/media/living";
import { adapt, estimate, mistakes, nextTask, pack, type Task } from "../src/lib/micro";
import { newCard } from "../src/lib/srs/fsrs";
import type { Question } from "../src/lib/types";
const outline = {
  id: "outer",
  name: "A & B <outer>",
  form: "contour",
  points: [
    [100, 100],
    [900, 100],
    [900, 900],
    [100, 900],
  ],
};
const tube = {
  id: "line",
  name: "duct",
  parent: "outer",
  form: "tube",
  points: [
    [250, 250],
    [750, 750],
  ],
  cue: "Which path carries fluid?",
};
const fork = {
  id: "fork",
  name: "outflow",
  form: "branch",
  target: "line",
  relation: "continues",
  points: [
    [0, 0],
    [950, 850],
  ],
  uncertain: true,
};
const scene = parseLiving({ parts: [outline, tube, fork] });
test("parent coordinates scale and continuity is snapped to the actual end", () => {
  const { map, issues } = geometry(scene);
  assert.deepEqual(reposition(scene, "line", 0, [500, 500]).parts[1].points[0], [500, 500]);
  assert.deepEqual(map.get("line"), [
    [300, 300],
    [700, 700],
  ]);
  assert.deepEqual(map.get("fork")![0], [700, 700]);
  assert.equal(issues.length, 1);
  assert.equal(geometry({ ...scene, aspect: 2 }).map.get("line")![0][0], 600);
});
test("reject invalid landmarks, duplicate IDs and missing containers", () => {
  for (const parts of [
    [tube],
    [outline, outline],
    [
      {
        ...outline,
        points: [
          [NaN, 10],
          [2, 9],
        ],
      },
    ],
    [outline, { ...tube, target: "bad" }],
  ])
    assert.throws(() => parseLiving({ parts }));
});
test("repeated structures follow their target and self-crossing outlines are flagged", () => {
  const row = { ...tube, form: "repeat", id: "row", target: "line", relation: "along" };
  const { map } = geometry(parseLiving({ parts: [outline, tube, row] }));
  assert.deepEqual(map.get("row"), map.get("line"));
  const crossed = {
    ...outline,
    points: [
      [0, 0],
      [100, 100],
      [100, 0],
      [0, 100],
    ],
  };
  assert.match(geometry(parseLiving({ parts: [crossed] })).issues.join(), /Crossed boundary/);
});
test("all primitives produce finite paths, escaped labels and masks", () => {
  for (const form of forms) {
    const s = parseLiving({ parts: [{ ...outline, form }] });
    const svg = renderLiving(s);
    assert.match(svg, /A &amp; B &lt;outer&gt;/);
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
    assert.doesNotMatch(renderLiving(s, { labels: false }), /<text/);
  }
  assert.equal(exercises(scene).length, 5);
  assert.ok(exercises(scene).every((c) => c.back !== "outflow"));
  assert.doesNotMatch(renderLiving(scene, { reference: "https://example.com/a.png" }), /<image/);
});
const q = {
  id: "x",
  sourceFact: { title: "Test", fact: "A+B is the solution." },
  explanation: { choiceBreakdown: [{ choiceId: "b", text: "Other explanation" }] },
  choices: [
    { id: "a", text: "A+B" },
    { id: "b", text: "Z" },
  ],
  correctChoiceId: "a",
  stem: "Short stem.",
  leadIn: "What result?",
} as Question;
test("misses become atomic exercises with preserved choices and stable IDs", () => {
  const cards = mistakes(q, "b", "step1");
  assert.equal(cards.length, 3);
  assert.equal(cards[0].front, "_____ is the solution.");
  assert.equal(cards[0].back, "A+B");
  assert.equal(mistakes(q, "b", "step1", "trap")[0].id, cards[1].id);
  assert.notEqual(mistakes(q, "b", "step2ck")[0].id, cards[0].id);
});
const task = {
  front: "Recall?",
  back: "Yes",
  kind: "Recall",
  group: "x",
  bucket: "Due",
  priority: 0,
} as Task;
test("adaptive time budget, variation and overdue priority", () => {
  assert.equal(nextTask([task], 1, {}, {}, ""), undefined);
  assert.ok(estimate(task, adapt({}, task, 40)) > estimate(task, {}));
  const second = { ...task, group: "y", bucket: "Visual" } as Task;
  assert.equal(nextTask([task, second], 100, {}, {}, "x"), second);
  const due = { ...task, card: newCard("x", "flashcard", 1) };
  assert.equal(nextTask([due, second], 100, {}, {}, "x"), due);
});
test("queue excludes suspended, future and already materialised microcards", () => {
  const draft = mistakes(q, "b", "step1")[0];
  const fc = new Map([[draft.id, draft]]);
  const card = { ...newCard("x", "flashcard", 1), flashcardId: draft.id };
  const plan = {
    questions: [q],
    rows: [],
    fc,
    cards: [card],
    attempts: [{ q, questionId: "x", at: 1, selected: "b" }],
  } as unknown as Parameters<typeof pack>[0];
  assert.equal(pack(plan, "step1", {}, 100).length, 3);
  card.suspended = true;
  assert.equal(pack(plan, "step1", {}, 100).length, 2);
  card.suspended = false;
  card.due = 200;
  assert.equal(pack(plan, "step1", {}, 100).length, 2);
});
