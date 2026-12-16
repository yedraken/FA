import { test } from "node:test";
import assert from "node:assert/strict";
import { buildQueue } from "../src/lib/quick";
import { mastery, conceptId, wardCards } from "../src/lib/conceptStore";
import { DEMO_QUESTIONS } from "../src/lib/data/demoBlock";
import { newCard } from "../src/lib/srs/fsrs";
import {
  auditScene,
  normalizeScene,
  applySceneOps,
} from "../src/lib/media/svgScene";
import { meter, usage } from "../src/lib/ai/economy";
import type { WardEncounter } from "../src/lib/ward/types";
const q = DEMO_QUESTIONS[0];
const fc = Array.from({ length: 20000 }, (_, i) => ({
  id: String(i),
  front: "Test " + i,
  back: "Answer",
  createdAt: 0,
  diagram: i === 12 ? "data:image/svg+xml,example" : undefined,
}));
const cards = fc.map((f, i) => ({
  ...newCard("", "flashcard", 0),
  flashcardId: f.id,
  id: "fc" + i,
  due: i,
  suspended: i === 0,
}));
test("20k cards: no duplicates, future or suspended reviews, deterministic lengths", () => {
  for (const [minutes, count] of [
    [1, 5],
    [3, 8],
    [5, 10],
    [10, 20],
    [0, 14999],
  ]) {
    const tasks = buildQueue(minutes, [], fc, cards, [], [], [], 14999);
    assert.equal(tasks.length, count);
    assert.equal(new Set(tasks.map((t) => t.id)).size, count);
    assert.ok(
      tasks.every((t) => t.card && !t.card.suspended && t.card.due <= 14999),
    );
    if (minutes === 3) assert.equal(tasks[0].kind, "Diagram");
  }
});
test("Ward links by question, no leakage from ongoing cases", () => {
  const e = {
    id: "e",
    questionId: q.id,
    topic: "alternate",
    truth: { handoff: "Case", diagnosis: "Test" },
  } as WardEncounter;
  assert.equal(wardCards(e).length, 0);
  assert.equal(buildQueue(5, [q], [], [], [], [], [e]).length, 0);
  e.status="done";
  e.evaluation = {
    score: 70,
    debrief: "Learn",
    diagnosisCorrect: false,
    missedMustNotMiss: [],
    safetyIssues: [],
    strengths: [],
    improvements: [],
    efficiency: 1,
  };
  const m = mastery([q], [], [e], [], [], []);
  assert.equal(m.resolve(e), conceptId(q));
  assert.equal(m.get(conceptId(q)).clinical, 70);
  assert.equal(wardCards(e).length, 1);
  assert.equal(
    buildQueue(5, [q], [], [], [], [], [e])[0].kind,
    "Ward decision",
  );
});
test("repeated scene edits stay renderable and out of bounds edits are flagged", () => {
  let { scene } = normalizeScene({
    nodes: [
      {
        id: "a",
        shape: "erythrocyte",
        text: "Cell",
        box: [100, 100, 400, 400],
      },
      { id: "b", shape: "lung_pair", text: "Lungs", box: [550, 200, 850, 500] },
    ],
    edges: [{ from: "a", to: "b", type: "arrow" }],
  });
  for (let i = 0; i < 300; i++) {
    scene = applySceneOps(scene, [
      { id: "a", op: "update", data: { box: [i % 100, 100, 400, 400] } },
    ]).scene;
    assert.equal(scene.nodes.length, 2);
    assert.ok(!auditScene(scene).issues.some((x) => x.kind === "outside"));
  }
  scene.nodes[0].box[0] = -10;
  assert.ok(auditScene(scene).issues.some((x) => x.kind === "outside"));
});
test("usage records retries and cache reads across providers without retaining prompts", () => {
  const data = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => data.get(k),
      setItem: (k: string, v: string) => data.set(k, v),
    },
  });
  try {
    const record = meter(
      { provider: "openai", model: "sample", apiKey: "private" },
      { system: "private", prompt: "private", label: "gen:explain private" },
    );
    record();
    record({ usage: { prompt_tokens: 12, completion_tokens: 5 } });
    record({
      usageMetadata: {
        promptTokenCount: 11,
        candidatesTokenCount: 3,
        thoughtsTokenCount: 1,
      },
    });
    record({
      usage: { input_tokens: 2, output_tokens: 4, cache_read_input_tokens: 7 },
    });
    const row = usage()[0];
    assert.deepEqual(
      [row.input, row.output, row.retries, row.unknown, row.cached],
      [32, 13, 3, 1, 7],
    );
    assert.ok(!JSON.stringify(row).includes("private"));
  } finally {
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});
