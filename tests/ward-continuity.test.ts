import test from "node:test";
import assert from "node:assert/strict";
import {
  checkpoint,
  record,
  replay,
  profile,
  looping,
  duplicate,
} from "../src/lib/ward/continuity";
import { advanceClock, minutesToNextEvent } from "../src/lib/ward/engine";
import type { WardEncounter } from "../src/lib/ward/types";
import {
  mergeStudySnapshots,
  type StudySnapshot,
} from "../src/lib/sync/backup";
import {
  CASCADE_ECG_CATALOG,
  renderCascade12LeadSvg,
  renderCascadeRhythmStripSvg,
} from "../src/lib/media/cascadeEcg";
const vitals = { hr: 80, rr: 18, spo2: 98, temp: 37, bp: "115/70" };
const e = {
  id: "a",
  status: "active",
  clockMin: 0,
  truth: {
    diagnosis: "secret",
    chiefComplaint: "pain",
    setting: "ED",
    vitals,
    clock: [],
    results: [],
    keyActions: [],
    teachingPoints: [],
  },
  revealedVitals: vitals,
  orders: [
    {
      id: "test",
      label: "CT",
      readyAtMin: 30,
      orderedAtMin: 0,
      result: "secret",
      exhibitDataUrl: "image",
    },
  ],
  turns: [{ kind: "system", input: "Page", reply: "hello", id: "a", atMin: 0 }],
  tasks: [{ due: 5, label: "Nurse" }],
} as unknown as WardEncounter;
test("Shared context omits unreleased results, hidden diagnosis and media", () => {
  assert.doesNotMatch(JSON.stringify(record(e)), /secret|image/);
  assert.equal(record({ ...e, clockMin: 30 }).orders[0].result, "secret");
});
test("Delegated review fires once and is replayable without copying images", () => {
  assert.equal(minutesToNextEvent(e), 5);
  const next = checkpoint(e, advanceClock(e, 5));
  assert.equal(next.turns.filter((t) => t.input === "Nurse").length, 1);
  assert.equal(minutesToNextEvent(next), 25);
  assert.equal(
    advanceClock(next, 10).turns.filter((t) => t.input === "Nurse").length,
    1,
  );
  assert.doesNotMatch(JSON.stringify(next.checkpoints), /image/);
  const branch = replay(
    { ...next, orders: [{ ...next.orders[0], studentRead: "later" }] },
    1,
  );
  assert.notEqual(branch.id, e.id);
  assert.equal(branch.orders[0].studentRead, undefined);
  assert.equal(branch.clockMin, 0);
  assert.equal(replay(next).orders.length, 0);
});
test("Novelty ignores age changes, loops recognise repeated questions", () => {
  assert.ok(duplicate(e.truth!, { ...e.truth!, age: 88 }));
  assert.ok(
    looping(
      ["Do you have any pain", "Any pain?"].map((input) => ({
        ...e.turns[0],
        kind: "ask",
        input,
      })),
    ),
  );
});
test("Cross-device merge keeps distinct practice attempts and newest replay checkpoint", () => {
  const sample = (id: string, n: number) => ({
    ...e,
    id,
    updatedAt: n,
    evaluation: { skills: { ECG: n } },
    practice: {
      skill: "ECG",
      answer: "read",
      source: "simulation",
      reference: "reference",
    },
  });
  const snap = (...wardEncounters: unknown[]) =>
    ({
      wardEncounters,
      blocks: [],
      questions: [],
      sessions: [],
      sources: [],
      cards: [],
      reviewLogs: [],
      notes: [],
      flashcards: [],
      tutorThreads: [],
      assets: [],
      media: [],
      pdfManifest: [],
    }) as unknown as StudySnapshot;
  const local = snap(sample("p", 50), { ...e, updatedAt: 1 });
  const remote = snap(sample("q", 80), {
    ...checkpoint(e, advanceClock(e, 5)),
    updatedAt: 2,
  });
  for (const [a, b] of [
    [local, remote],
    [remote, local],
  ]) {
    const { merged } = mergeStudySnapshots(a, b);
    const synced = JSON.parse(
      JSON.stringify(merged.wardEncounters),
    ) as WardEncounter[];
    assert.equal(synced.length, 3);
    assert.equal(profile(synced)[0].n, 2);
    assert.ok(synced.find((x) => x.id === "a")?.checkpoints?.[1]);
  }
});
test("All ECG patterns have complete finite independent cells with exact endpoints", () => {
  for (const { id } of CASCADE_ECG_CATALOG) {
    const svg = renderCascade12LeadSvg(id);
    assert.ok(
      !/NaN|Infinity|undefined/.test(svg + renderCascadeRhythmStripSvg(id)),
      id,
    );
    const paths = [
      ...svg.matchAll(/<path [^>]*?d="(M[^"]+)" fill="none" stroke="#111827"/g),
    ].filter((m) => m[1].includes(" L"));
    assert.equal(paths.length, 13, id);
    paths.slice(0, 12).forEach(([_, path], i) => {
      const pts = path
        .slice(1)
        .split(" L")
        .map((p) => Number(p.split(" ")[0]));
      assert.equal(pts[0], 34 + (i % 4) * 231.5);
      assert.equal(pts.at(-1), pts[0] + 231.5);
      assert.ok(
        pts.every((x, j) => !j || (x > pts[j - 1] && x - pts[j - 1] < 0.5)),
      );
    });
  }
});
