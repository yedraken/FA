import { test } from "node:test";
import assert from "node:assert/strict";
import {
  renderGraphSvg,
  normalizeGraphSpec,
} from "../src/lib/media/graphEngine";
import { mechanisms } from "../src/lib/media/mechanisms";
import { isCycle, lines } from "../src/lib/media/reactionMap";
import { catalog } from "../src/lib/media/figureCatalog";
test("old tyrosine specs stay linear even with references to the TCA cycle", () => {
  const s = normalizeGraphSpec({
    kind: "metabolic_cycle",
    title:
      "Tyrosine degradation pathway (each lettered enzyme acts on the adjacent metabolite)",
    centerLabel: "Tyrosine catabolism",
    steps: [
      { metabolite: "Tyrosine", enzyme: "A" },
      { metabolite: "4-Hydroxyphenylpyruvate", enzyme: "B" },
      { metabolite: "Homogentisate" },
      { metabolite: "Fumarate", exit: "TCA cycle" },
    ],
  });
  assert.ok(s?.kind === "metabolic_cycle");
  assert.equal(isCycle(s), false);
  const svg = renderGraphSvg(s);
  assert.match(svg, /Enzyme A/);
  assert.match(svg, /4-Hydroxyphenylpyruvate/);
  assert.doesNotMatch(svg, /regenerated/);
});
test("new mechanisms keep complete steps, labels, explanations and topology", () => {
  for (const lesson of mechanisms) {
    const s = normalizeGraphSpec(lesson);
    assert.ok(s?.kind === "metabolic_cycle");
    assert.deepEqual(
      s.steps.map((x) => x.metabolite),
      lesson.steps.map((x) => x.metabolite),
    );
    assert.equal(s.topology, lesson.topology);
    const svg = renderGraphSvg(s);
    assert.equal(
      svg.includes("First substrate regenerated"),
      lesson.topology === "cycle",
    );
    assert.ok(catalog.find((t) => t.name === lesson.title)?.build(0).reaction);
  }
});
test("titles and enzyme names wrap, blinded labels hide names and text is escaped", () => {
  const enzyme = "α-Ketoglutarate dehydrogenase";
  const title =
    "Schematic of the mitochondrial matrix pathway under study (enzyme names shown, energy yield omitted)";
  const s = normalizeGraphSpec({
    kind: "metabolic_cycle",
    topology: "cycle",
    title,
    steps: [
      { metabolite: "hidden", blindedLabel: "A", enzyme },
      { metabolite: "Q & R", entry: "A < B" },
      { metabolite: "last" },
    ],
  });
  assert.ok(s?.kind === "metabolic_cycle");
  assert.equal(s.title, title);
  const svg = renderGraphSvg(s);
  assert.ok(svg.includes(enzyme));
  assert.ok(svg.includes("Metabolite A") && !svg.includes("hidden"));
  assert.ok(svg.includes("Q &amp; R") && svg.includes("A &lt; B"));
  assert.equal(lines(title, 915, 29).join(" "), title);
});
test("500 dense 24-step layouts retain each label and stay finite", () => {
  for (let i = 0; i < 500; i++) {
    const svg = renderGraphSvg({
      kind: "metabolic_cycle",
      topology: i % 2 ? "linear" : "cycle",
      steps: Array.from({ length: 24 }, (_, j) => ({
        metabolite: "Metabolite " + j,
        enzyme: "Enzyme " + j,
        entry: "NAD⁺",
        exit: "NADH",
        reason: "Explanation ".repeat(4),
      })),
    });
    assert.ok(
      svg.includes("Metabolite 23") && !/NaN|Infinity|undefined/.test(svg),
    );
  }
});
