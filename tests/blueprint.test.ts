import { test } from "node:test";
import assert from "node:assert/strict";
import { allocateSlots } from "../src/lib/ai/blueprint";
import type { ExtractedFact } from "../src/lib/types";

const fact = (id: string, kind: ExtractedFact["kind"], starred = false): ExtractedFact => ({
  id, kind, title: id, fact: id, yieldTag: "Pharm", system: "Renal", selected: true, starred,
});

test("allocation honours niche %, style % and EHR/UWorld incompatibility", () => {
  const facts = [fact("b1", "big_concept"), fact("b2", "big_concept"), fact("n1", "niche_pearl", true), fact("n2", "niche_pearl")];
  const slots = allocateSlots(facts, { count: 10, uworldPercent: 40, nichePercent: 50, formats: ["vignette", "ehr", "arrow"] }, 42);
  assert.equal(slots.length, 10);
  assert.equal(slots.filter((s) => s.granularity === "niche_pearl").length, 5);
  assert.equal(slots.filter((s) => s.style === "uworld").length, 4);
  assert.ok(slots.every((s) => !(s.format === "ehr" && s.style === "uworld")));
  assert.equal(slots.find((s) => s.granularity === "niche_pearl")!.factId, "n1"); // starred first
});

test("falls back when a pool is empty", () => {
  const slots = allocateSlots([fact("b1", "big_concept")], { count: 3, uworldPercent: 50, nichePercent: 100, formats: [] }, 1);
  assert.ok(slots.every((s) => s.granularity === "big_concept" && s.format === "vignette"));
});
