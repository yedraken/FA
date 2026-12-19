import test from "node:test";
import assert from "node:assert/strict";
import { difficultyPlan } from "../src/lib/ai/difficulty";
import { imagePlacement } from "../src/lib/media/relevance";
import { parseDiagram2d, renderDiagram2dSvg, isRich2dDiagram } from "../src/lib/util/diagram2d";

test("difficulty is independent of knowledge depth and totals are exact", () => {
  assert.deepEqual(difficultyPlan(40, { nichePercent: 90 }).counts, [12, 22, 6]);
  assert.deepEqual(difficultyPlan(40, { reasoningMode: "challenge", nichePercent: 0 }).counts, [0, 0, 40]);
  for (let n = 1; n <= 40; n++) {
    const plan = difficultyPlan(n, { foundationShare: 37, challengeShare: 24 });
    assert.equal(plan.sequence.length, n);
  }
});

test("visual grading fails closed, including wrong mechanisms and answer labels", () => {
  const match = { placement: "stem", exactMatch: true, misleading: false, clinicalFinding: true,
    answerLabels: false, scores: [35, 25, 15, 10, 10, 5] };
  assert.equal(imagePlacement(match), "stem");
  for (const patch of [{exactMatch:false}, {misleading:true}, {answerLabels:true}, {clinicalFinding:false},
    {scores:undefined}, {scores:[35, 25, 15, 10, 10, 6]}, {scores:[35, 15, 10, 10, 10, 5]}]) {
    assert.equal(imagePlacement({ ...match, ...patch }), "reject");
  }
  assert.equal(imagePlacement({ ...match, placement:"explanation", answerLabels:true, scores:[35,15,10,8,5,2] }), "explanation");
  assert.equal(imagePlacement({ ...match, placement:"explanation", scores:[35,15,10,8,5,1] }), "reject");
});

test("pathway shorthand, compartments, long tokens, escaped text and inhibition", () => {
  const raw = "@cytosol\nPyruvate_c -->|carrier| Pyruvate_m\n@mitochondria\nPyruvate_m -> AcetylCoA_m\nAcetylCoA_m -| ATP_and_Ammonia_clearance";
  assert.ok(isRich2dDiagram(raw));
  const graph = parseDiagram2d(raw);
  assert.equal(graph.nodes.length, 4);
  assert.equal(graph.nodes[1].compartment, "mitochondria");
  assert.equal(graph.nodes[2].label, "Acetyl-CoA");
  assert.equal(graph.nodes[3].label, "ATP and ammonia clearance");
  const svg = renderDiagram2dSvg(raw + "\nATP_and_Ammonia_clearance -->|<unsafe>&| " + "W".repeat(95));
  assert.doesNotMatch(svg, /@cytosol|@mitochondria|AcetylCoA_m|<unsafe>/);
  assert.match(svg, /&lt;unsafe&gt;&amp;/);
  assert.equal(svg.match(/W/g)?.length, 95);
  assert.match(svg, /<line /);
});

test("shaped identifiers reconnect, distinct Greek symbols survive and cycles terminate", () => {
  const g = parseDiagram2d("@zone matrix\nA[α] <-> B[β]\nB -> A");
  assert.equal(g.nodes.length, 2);
  assert.equal(g.edges.length, 2);
  assert.equal(parseDiagram2d("α -> β").nodes.length, 2);
  assert.ok(renderDiagram2dSvg("graph TD\nA{Decision?} -->|Yes| B").includes("Decision?"));
});

test("organ-level compartments keep compartment boxes; subcellular ones use pathway lanes", async () => {
  const { usesPathwayLanes } = await import("../src/lib/util/diagram2d");
  const organ = parseDiagram2d("@compartment Muscle\nProtein --> Alanine\n@end\n@compartment Liver\nAlanine --> Pyruvate\n@end");
  assert.equal(usesPathwayLanes(organ), false);
  assert.match(renderDiagram2dSvg("@compartment Muscle\nProtein --> Alanine\n@end\n@compartment Liver\nAlanine --> Pyruvate\n@end"), /MUSCLE/);
  assert.equal(usesPathwayLanes(parseDiagram2d("@cytosol\nPyruvate_c --> Pyruvate_m\n@mitochondria\nPyruvate_m --> AcetylCoA_m")), true);
  assert.equal(usesPathwayLanes(parseDiagram2d("A{Decision?} --> B[Glucose]")), false);
});

test("readable labels keep eponyms, formulas and capital-letter suffixes intact", () => {
  const g = parseDiagram2d("McArdle --> NaCl\nNaCl --> Protein_C\nProtein_C --> DiGeorge\nDiGeorge --> PyruvateCarboxylase");
  const labels = g.nodes.map((n) => n.label);
  assert.deepEqual(labels, ["McArdle", "NaCl", "Protein C", "DiGeorge", "Pyruvate Carboxylase"]);
});

test("very long single tokens wrap instead of overflowing compartment boxes", () => {
  const svg = renderDiagram2dSvg("@compartment Liver\nA[" + "X".repeat(60) + "] --> B[Urea]\n@end");
  assert.equal(svg.match(/X/g)?.length, 60);
});

test("difficulty tiers are dealt per knowledge-depth group, so niche pearls aren't always Challenge", async () => {
  const { assignDifficultyTiers } = await import("../src/lib/ai/difficulty");
  // Big Ideas First: every niche pearl comes last.
  const plans = [...Array(9).fill({ granularity: "big_concept" }), { granularity: "niche_pearl" }];
  const out = assignDifficultyTiers(plans, {});
  assert.notEqual(out[9].difficultyTier, "challenge");
  const counts = (xs: { difficultyTier: string }[]) => ["foundation", "clinical", "challenge"].map((t) => xs.filter((x) => x.difficultyTier === t).length);
  assert.deepEqual(counts(out), difficultyPlan(10, {}).counts, "totals match the preview");
  const big = Array.from({ length: 10 }, () => ({ granularity: "big_concept" }));
  const niche = Array.from({ length: 10 }, () => ({ granularity: "niche_pearl" }));
  const mixed = assignDifficultyTiers([...big, ...niche], { foundationShare: 30, challengeShare: 30 });
  const nicheTiers = counts(mixed.slice(10));
  assert.ok(nicheTiers.every((n) => n >= 2), `niche group gets every tier: ${nicheTiers}`);
  // Within a group difficulty still ramps from easier to harder.
  const rank = { foundation: 0, clinical: 1, challenge: 2 } as const;
  const g = mixed.slice(0, 10).map((x) => rank[x.difficultyTier as keyof typeof rank]);
  assert.deepEqual(g, [...g].sort((a, b) => a - b));
  assert.deepEqual(assignDifficultyTiers(plans, { reasoningMode: "challenge" }).map((x) => x.difficultyTier), Array(10).fill("challenge"));
});
