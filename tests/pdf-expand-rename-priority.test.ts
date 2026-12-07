import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { allocateSlots, mulberry32, sortFactQueue } from "../src/lib/ai/blueprint";
import { moveFactKind, moveFactPriority, orderedFactsForKind, toggleFactPriority } from "../src/lib/ai/factOrder";
import type { ExtractedFact } from "../src/lib/types";

function makeStep1Facts(): ExtractedFact[] {
  return [
    { id: "c1", kind: "big_concept", title: "Loop Diuretics", fact: "Inhibit NKCC2 in TAL", yieldTag: "Pharm", system: "Renal", selected: true, starred: false },
    { id: "c2", kind: "big_concept", title: "Thiazides", fact: "Inhibit NCC in DCT", yieldTag: "Pharm", system: "Renal", selected: true, starred: false },
    { id: "c3", kind: "big_concept", title: "ACE Inhibitors", fact: "Dilate efferent arteriole", yieldTag: "Pharm", system: "Renal", selected: true, starred: false },
    { id: "c4", kind: "big_concept", title: "Aldosterone", fact: "Upregulates ENaC in collecting duct", yieldTag: "Physiology", system: "Renal", selected: true, starred: false },
    { id: "n1", kind: "niche_pearl", title: "Bartter Syndrome Gene", fact: "AR defect in NKCC2 mimicking loop diuretics", yieldTag: "Biochem/Genetics", system: "Renal", selected: true, starred: false },
    { id: "n2", kind: "niche_pearl", title: "Gitelman Hypocalciuria", fact: "NCC defect mimics thiazides", yieldTag: "Biochem/Genetics", system: "Renal", selected: true, starred: false },
  ];
}

describe("Fact Priority Queue & Core ↔ Niche Reclassification", () => {
  it("prioritizes concepts (#1, #2, #3), reorders via ‹ › and Pin #1, and keeps dense numbering on unstar", () => {
    let facts = makeStep1Facts();

    // Star c3 (#1), then c1 (#2), then c4 (#3)
    facts = toggleFactPriority(facts, "c3");
    facts = toggleFactPriority(facts, "c1");
    facts = toggleFactPriority(facts, "c4");

    let ordered = orderedFactsForKind(facts, "big_concept");
    assert.deepEqual(ordered.slice(0, 3).map((f) => `${f.id}:${f.priority}`), ["c3:1", "c1:2", "c4:3"]);
    assert.equal(ordered[3].id, "c2");
    assert.equal(ordered[3].starred, false);

    // Move c4 earlier: c4 moves from #3 -> #2
    facts = moveFactPriority(facts, "c4", -1);
    ordered = orderedFactsForKind(facts, "big_concept");
    assert.deepEqual(ordered.slice(0, 3).map((f) => `${f.id}:${f.priority}`), ["c3:1", "c4:2", "c1:3"]);

    // Pin unstarred c2 straight to #1 ("top")
    facts = moveFactPriority(facts, "c2", "top");
    ordered = orderedFactsForKind(facts, "big_concept");
    assert.deepEqual(ordered.slice(0, 4).map((f) => `${f.id}:${f.priority}`), ["c2:1", "c3:2", "c4:3", "c1:4"]);

    // Unstar #2 (c3) -> remaining priorities close gap cleanly (1, 2, 3)
    facts = toggleFactPriority(facts, "c3");
    ordered = orderedFactsForKind(facts, "big_concept");
    assert.deepEqual(ordered.filter((f) => f.starred).map((f) => `${f.id}:${f.priority}`), ["c2:1", "c4:2", "c1:3"]);
    assert.equal(facts.find((f) => f.id === "c3")?.priority, undefined);
  });

  it("moves Core Concept → Niche Pearl and Niche Pearl → Core Concept cleanly while maintaining priorities", () => {
    let facts = makeStep1Facts();
    facts = toggleFactPriority(facts, "c1"); // Core #1
    facts = toggleFactPriority(facts, "c2"); // Core #2
    facts = toggleFactPriority(facts, "n1"); // Niche #1

    // Move Core #1 (c1) → Niche: Core #2 (c2) becomes Core #1, c1 becomes Niche #2
    facts = moveFactKind(facts, "c1", "niche_pearl");
    assert.deepEqual(
      orderedFactsForKind(facts, "big_concept").filter((f) => f.starred).map((f) => `${f.id}:${f.priority}`),
      ["c2:1"],
    );
    assert.deepEqual(
      orderedFactsForKind(facts, "niche_pearl").filter((f) => f.starred).map((f) => `${f.id}:${f.priority}`),
      ["n1:1", "c1:2"],
    );

    // Move Niche (n2) → Core
    facts = moveFactKind(facts, "n2", "big_concept");
    assert.ok(orderedFactsForKind(facts, "big_concept").some((f) => f.id === "n2"));
    assert.ok(!orderedFactsForKind(facts, "niche_pearl").some((f) => f.id === "n2"));
  });

  it("guarantees prioritized Core Concepts (#1, #2, #3) get Slots 1, 2, 3 in exact order across 20 seeds", () => {
    let facts = makeStep1Facts();
    facts = toggleFactPriority(facts, "c4"); // #1
    facts = toggleFactPriority(facts, "c2"); // #2
    facts = toggleFactPriority(facts, "c1"); // #3
    // Move c3 from Core to Niche so Core has [c4(#1), c2(#2), c1(#3)] and Niche has [n1, n2, c3]
    facts = moveFactKind(facts, "c3", "niche_pearl");

    for (let seed = 1; seed <= 20; seed++) {
      const slots = allocateSlots(
        facts,
        { count: 6, uworldPercent: 50, nichePercent: 50, progression: "big_first", formats: ["vignette"], exam: "step1" },
        seed * 3137,
      );
      assert.deepEqual(
        slots.slice(0, 3).map((s) => s.factId),
        ["c4", "c2", "c1"],
        `seed ${seed}: Slots 1..3 must strictly follow user Core priority #1 -> #2 -> #3`,
      );
      assert.ok(slots.slice(0, 3).every((s) => s.granularity === "big_concept"));
      assert.ok(slots.slice(3).every((s) => s.granularity === "niche_pearl"));
      // Moved c3 should now appear ONLY in the niche half!
      assert.ok(slots.slice(3).some((s) => s.factId === "c3"));
    }
  });

  it("sortFactQueue keeps starred priorities deterministic while shuffling unstarred facts", () => {
    const facts = makeStep1Facts().slice(0, 4);
    const fStarred = toggleFactPriority(toggleFactPriority(facts, "c3"), "c1");
    const q = sortFactQueue(fStarred, mulberry32(42));
    assert.equal(q[0].id, "c3");
    assert.equal(q[1].id, "c1");
    assert.equal(q.length, 4);
  });
});
