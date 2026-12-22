import test from "node:test";
import assert from "node:assert/strict";
import {
  parseBiochemPathwaySpec,
  renderBiochemPathwayElk,
  renderBiochemPathwaySync,
} from "../src/lib/media/biochemPathway";
import {
  CANONICAL_PATHWAYS,
  isBiochemPathwayPrompt,
  matchCanonicalPathway,
} from "../src/lib/media/canonicalPathways";
import { CUSTOM_SVG_PRESETS } from "../src/lib/media/customSvgAi";
import { brief, defaults, graphFlags } from "../src/lib/media/diagramQuality";
import { GOLDEN_EXAMPLES } from "../src/lib/media/svgGoldenExamples";
import { layoutMedicalSpec } from "../src/lib/media/svgAutoLayout";
import { renderGraphSvg, normalizeGraphSpec } from "../src/lib/media/graphEngine";
import type { DiagramScene } from "../src/lib/media/svgScene";

test("all 17 canonical First Aid pathways render via ELK / specialized cycle engines with finite SVG and zero NaN", async () => {
  assert.equal(CANONICAL_PATHWAYS.length, 17);
  for (const entry of CANONICAL_PATHWAYS) {
    const res = await renderBiochemPathwayElk(entry.spec);
    assert.ok(res.svg.startsWith("<svg "), `${entry.id} must produce SVG`);
    assert.ok(res.width >= 760 && res.height >= 400, `${entry.id} finite dimensions`);
    assert.doesNotMatch(res.svg, /\b(NaN|Infinity|undefined)\b/, `${entry.id} must have no NaN/Infinity/undefined`);
    assert.ok(res.svg.includes(entry.spec.title.split(" ")[0]), `${entry.id} includes title`);

    // Verify sync fallback also stays valid
    const syncRes = renderBiochemPathwaySync(entry.spec);
    assert.ok(syncRes.svg.startsWith("<svg "));
    assert.doesNotMatch(syncRes.svg, /\b(NaN|Infinity|undefined)\b/);
  }
});

test("matchCanonicalPathway routes prompts accurately and extracts focus terms for lens highlighting", async () => {
  const m1 = matchCanonicalPathway("Show me the urea cycle highlighting OTC deficiency");
  assert.ok(m1);
  assert.equal(m1.entry.id, "urea_cycle");
  assert.ok(m1.focusTerms.some((t) => t.includes("otc")));

  const m2 = matchCanonicalPathway("Heme synthesis with lead poisoning");
  assert.ok(m2);
  assert.equal(m2.entry.id, "heme_synthesis");
  assert.ok(m2.focusTerms.includes("lead"));

  const m3 = matchCanonicalPathway("Folate B12 homocysteine methyl trap");
  assert.ok(m3);
  assert.equal(m3.entry.id, "folate_b12_homocysteine");

  // Must not hijack anatomy or ECG prompts
  assert.equal(matchCanonicalPathway("coronal cross-section of kidney anatomy"), null);
  assert.equal(matchCanonicalPathway("12-lead ECG STEMI"), null);
  assert.equal(isBiochemPathwayPrompt("polyol pathway sorbitol aldose reductase", "Biochemistry"), true);

  // Focus & blind lenses work cleanly
  const focused = await renderBiochemPathwayElk(m2.entry.spec, { focusTerms: ["lead"] });
  assert.match(focused.svg, /FOCUS:/);
  assert.match(focused.svg, /opacity="0\.32"/);

  const blinded = await renderBiochemPathwayElk(m2.entry.spec, { blind: "enzymes" });
  assert.match(blinded.svg, /BLIND MODE: ENZYMES/);
  assert.match(blinded.svg, /Enzyme 1/);
  assert.doesNotMatch(blinded.svg, />ALA Synthase</);
});

test("lipid transport prompts open their own plate, and a prompt listing everything fades nothing", () => {
  for (const prompt of ["lipoprotein metabolism", "Reverse cholesterol transport with Tangier disease", "familial hypercholesterolemia", "chylomicrons and VLDL"]) assert.equal(matchCanonicalPathway(prompt)?.entry.id, "lipid_transport", prompt);
  assert.equal(matchCanonicalPathway("statins and cholesterol synthesis")?.entry.id, "cholesterol_synthesis");
  assert.deepEqual(matchCanonicalPathway("lipid transport highlighting ApoC-II deficiency")?.focusTerms, ["apoc-ii"]);

  const preset = (label: string) => matchCanonicalPathway(CUSTOM_SVG_PRESETS.find((p) => p.label.startsWith(label))!.prompt);
  assert.deepEqual([preset("Cholesterol & Lipoprotein")?.entry.id, preset("Cholesterol & Lipoprotein")?.focusTerms], ["lipid_transport", []]);
  assert.deepEqual(preset("Heme Synthesis")?.focusTerms, []);
  // Typing a plate's title asks for all of it.
  for (const { id, spec } of CANONICAL_PATHWAYS) {
    const match = matchCanonicalPathway(spec.title);
    if (match?.entry.id === id) assert.deepEqual(match.focusTerms, [], spec.title);
  }
});

test("a curated plate opens only when the prompt is about it, not when one word turns up in passing", () => {
  const opens = (prompt: string) => matchCanonicalPathway(prompt)?.entry.id;
  const presets = Object.fromEntries(CUSTOM_SVG_PRESETS.map((p) => [p.label, opens(p.prompt)]).filter(([, id]) => id));
  assert.deepEqual(presets, {
    "Heme Synthesis & Porphyrias": "heme_synthesis",
    "Cholesterol & Lipoprotein Transport": "lipid_transport",
    "Catecholamine Synthesis & Metabolism": "catecholamine_synthesis",
    "Folate, B12 & Homocysteine Methylation": "folate_b12_homocysteine",
  });
  // Every name, enzyme, drug and disease still opens its own plate, however the request is phrased.
  for (const { id, aliases, parts, spec } of CANONICAL_PATHWAYS)
    for (const name of [...aliases, ...parts, spec.title]) for (const prompt of [name, `Draw the ${name} pathway for my exam`, `${name} with key enzymes and drugs, First Aid step 1`]) assert.equal(opens(prompt), id, prompt);
  for (const prompt of [
    "glucose-stimulated insulin secretion from beta cells via glucokinase",
    "neutrophil respiratory burst NADPH oxidase chronic granulomatous disease",
    "insulin receptor tyrosine kinase signaling PI3K MAPK",
    "Parkinson disease drugs levodopa carbidopa MAO-B COMT inhibitors",
    "DKA pathophysiology: insulin deficiency, ketone bodies, anion gap acidosis",
    "RAAS renin angiotensin aldosterone synthesis ACE inhibitors",
    "NSAID gastric ulcer prostaglandin mucus parietal cell",
    "thyroid hormone synthesis tyrosine iodination MIT DIT",
    "systolic anterior motion SAM in HOCM",
    "skeletal muscle contraction using ATP from glycolysis, creatine phosphate and calcium release",
  ]) assert.equal(opens(prompt), undefined, prompt);
  // The exam panel wraps the topic in drawing instructions.
  assert.equal(opens("Clear textbook mechanism diagram for G6PD deficiency (Hematology/Oncology). Show biological compartments, key substrates/enzymes/receptors, and relevant pathology or drug inhibition sites. Source fact: X-linked recessive, bite cells."), "hmp_shunt");
});

test("the lipid transport plate gives IDL and LDL their routes to the liver and treats both LPL steps alike", () => {
  const { reactions, metabolites } = CANONICAL_PATHWAYS.find((p) => p.id === "lipid_transport")!.spec;
  const liver = new Set(metabolites.filter((m) => m.compartment === "liver2").map((m) => m.id));
  const reaches = (from: string) => reactions.some((r) => r.from.includes(from) && r.to.some((t) => liver.has(t)));
  for (const id of ["cmr", "idl", "ldl", "mhdl"]) assert.ok(reaches(id), `${id} never reaches the liver`);
  const [a, b] = reactions.filter((r) => r.enzyme?.includes("LPL"));
  assert.deepEqual([a.cofactorsIn, a.activators, a.inhibitors, a.deficiencies?.length], [b.cofactorsIn, b.activators, b.inhibitors, b.deficiencies?.length]);
});

test("parseBiochemPathwaySpec normalizes AI reaction JSON and rejects broken inputs", () => {
  const parsed = parseBiochemPathwaySpec({
    title: "Ethanol Metabolism",
    compartments: [
      { id: "c1", label: "Cytosol" },
      { id: "c2", label: "Mitochondria" },
    ],
    metabolites: [
      { id: "m1", name: "Ethanol", compartment: "c1", role: "substrate" },
      { id: "m2", name: "Acetaldehyde", compartment: "c2", role: "intermediate" },
      { id: "m3", name: "Acetate", compartment: "c2", role: "product" },
    ],
    reactions: [
      { id: "r1", from: ["m1"], to: ["m2"], enzyme: "Alcohol DH", rateLimiting: true, inhibitors: ["Fomepizole"] },
      { id: "r2", from: ["m2"], to: ["m3"], enzyme: "Acetaldehyde DH", inhibitors: ["Disulfiram"] },
    ],
  });
  assert.ok(parsed);
  assert.equal(parsed.compartments?.[1].kind, "mitochondria");
  assert.equal(parsed.reactions.length, 2);
  assert.equal(parseBiochemPathwaySpec({ metabolites: [{ id: "m1", name: "Only one" }], reactions: [] }), null);
});

test("diagramQuality allows biochemical allosteric feedback without false flags and tailors pathway brief()", () => {
  const biochemScene = {
    nodes: [
      { id: "n1", text: "Heme", role: "product", shape: "rounded", box: [0, 0, 100, 40] },
      { id: "n2", text: "ALA Synthase", role: "ratelimiting", shape: "rounded", box: [0, 100, 120, 140] },
    ],
    edges: [{ id: "e1", from: "n1", to: "n2", type: "inhibit", sign: "-" }],
    compartments: [],
    shapes: [],
    grid: { w: 1000, h: 800 },
    canvas: { w: 1000, h: 800 },
  } as unknown as DiagramScene;
  assert.equal(graphFlags(biochemScene, "Heme synthesis").length, 0);

  const pathwayBrief = brief(defaults, "pathway");
  assert.doesNotMatch(pathwayBrief, /Choose an informative view/);
  assert.doesNotMatch(pathwayBrief, /Omit extra clinical correlations/);
  assert.match(pathwayBrief, /rate-limiting enzymes/);
});

test("svgAutoLayout docks edge-targeting rate-limiting enzyme instead of leaving it at Rank 0 and deduplicates edge label", () => {
  const laid = layoutMedicalSpec(GOLDEN_EXAMPLES.pathway);
  const gly = laid.scene.nodes.find((n) => n.id === "n1")!;
  const ala = laid.scene.nodes.find((n) => n.id === "n2")!;
  const rls = laid.scene.nodes.find((n) => n.id === "n7")!;
  // Docked vertically between n1 and n2 (midpoint), not stuck on n1's top rank
  const glyCy = (gly.box[1] + gly.box[3]) / 2;
  const alaCy = (ala.box[1] + ala.box[3]) / 2;
  const rlsCy = (rls.box[1] + rls.box[3]) / 2;
  assert.ok(rlsCy > glyCy && rlsCy < alaCy, `Expected ALA Synthase (${rlsCy}) docked between n1 (${glyCy}) and n2 (${alaCy})`);
  // Duplicate label removed from e1
  const e1 = laid.scene.edges.find((e) => e.id === "e1")!;
  assert.equal(e1.label, undefined);
});

test("reactionMap renders compartment headers and branch badges when supplied", () => {
  const spec = normalizeGraphSpec({
    kind: "metabolic_cycle",
    topology: "linear",
    title: "Heme Synthesis Steps",
    steps: [
      { metabolite: "Glycine + Succinyl-CoA", enzyme: "ALA Synthase", compartment: "Mitochondria" },
      { metabolite: "Porphobilinogen", enzyme: "PBG Deaminase", compartment: "Cytosol", branch: "Heme feedback" },
    ],
  });
  assert.ok(spec && spec.kind === "metabolic_cycle");
  const svg = renderGraphSvg(spec);
  assert.match(svg, /MITOCHONDRIA/);
  assert.match(svg, /CYTOSOL/);
  assert.match(svg, /Branch · Heme feedback/);
});
