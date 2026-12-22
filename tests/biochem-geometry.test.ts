import test from "node:test";
import assert from "node:assert/strict";
import { type BiochemPathwaySpec, type PathwayLens, parseBiochemPathwaySpec, renderBiochemPathwaySync, renderBiochemPathwayElk } from "../src/lib/media/biochemPathway";
import { CANONICAL_PATHWAYS } from "../src/lib/media/canonicalPathways";
import { arrangements } from "../src/lib/media/pathwayArrange";
import { splitDetail } from "../src/lib/media/pathwayStyle";
import { LIPID_TRANSPORT } from "./helpers/lipidTransport";

type Pt = [number, number];
interface Box {
  id: string;
  kind: string;
  x: number;
  y: number;
  right: number;
  bottom: number;
}

const boxesOf = (svg: string): Box[] =>
  [...svg.matchAll(/data-box="([^"]+)"[^>]*? data-(metabolite|reaction|regulator|compartment)="([^"]+)"/g)].map(([, box, kind, id]) => {
    const [x, y, w, h] = box.split(" ").map(Number);
    return { id, kind, x, y, right: x + w, bottom: y + h };
  });

/** Every line with an arrowhead or a named end, as short straight pieces */
function linesOf(svg: string) {
  return [...svg.matchAll(/<path d="(M[^"]+)" fill="none"([^>]*)\/>/g)]
    .filter(([, , attrs]) => /marker-end|data-from|data-to/.test(attrs) && !/pw-arrow-out/.test(attrs))
    .map(([, d, attrs]) => {
      const pts: Pt[] = [];
      for (const [, cmd, rest] of d.matchAll(/([MLQCHVhv])([^MLQCHVhv]*)/g)) {
        const n = rest.trim().split(/[\s,]+/).map(Number);
        const from = pts[pts.length - 1];
        if (cmd === "M" || cmd === "L") pts.push([n[0], n[1]]);
        else if (cmd === "h") pts.push([from[0] + n[0], from[1]]);
        else
          for (let t = 0.1; t < 1.01; t += 0.1) {
            const u = 1 - t;
            const at = (i: 0 | 1) => (cmd === "Q" ? u * u * from[i] + 2 * u * t * n[i] + t * t * n[2 + i] : u ** 3 * from[i] + 3 * u * u * t * n[i] + 3 * u * t * t * n[2 + i] + t ** 3 * n[4 + i]);
            pts.push([at(0), at(1)]);
          }
      }
      return { d, pts, from: /data-from="([^"]+)"/.exec(attrs)?.[1], to: /data-to="([^"]+)"/.exec(attrs)?.[1] };
    });
}

/** Does the segment pass through the inside of the box? */
function crosses([x, y]: Pt, [u, v]: Pt, b: Box): boolean {
  let lo = 0;
  let hi = 1;
  for (const [p, delta, min, max] of [[x, u - x, b.x + 0.6, b.right - 0.6], [y, v - y, b.y + 0.6, b.bottom - 0.6]]) {
    if (delta === 0) {
      if (p <= min || p >= max) return false;
    } else {
      lo = Math.max(lo, Math.min((min - p) / delta, (max - p) / delta));
      hi = Math.min(hi, Math.max((min - p) / delta, (max - p) / delta));
    }
  }
  return lo < hi;
}
const distance = ([x, y]: Pt, b: Box) => Math.hypot(Math.max(b.x - x, 0, x - b.right), Math.max(b.y - y, 0, y - b.bottom));

function check(spec: BiochemPathwaySpec, svg: string) {
  const boxes = boxesOf(svg);
  const cards = boxes.filter((b) => b.kind !== "compartment");
  const areas = boxes.filter((b) => b.kind === "compartment");
  assert.equal(cards.filter((b) => b.kind === "reaction").length, spec.reactions.length);
  assert.equal(cards.filter((b) => b.kind === "metabolite").length, spec.metabolites.length);
  const apart = (a: Box, b: Box) => a.right <= b.x || a.x >= b.right || a.bottom <= b.y || a.y >= b.bottom;
  const within = (a: Box, b: Box) => a.x >= b.x && a.right <= b.right && a.y >= b.y && a.bottom <= b.bottom;
  cards.forEach((a, i) => cards.slice(i + 1).forEach((b) => assert.ok(apart(a, b), `${a.id} overlaps ${b.id}`)));
  areas.forEach((a, i) => areas.slice(i + 1).forEach((b) => assert.ok(apart(a, b) || within(a, b) || within(b, a), `${a.id} cuts across ${b.id}`)));
  for (const node of [...spec.metabolites, ...spec.reactions]) {
    const area = areas.find((b) => b.id === node.compartment);
    if (area) assert.ok(within(cards.find((b) => b.id === node.id)!, area), `${node.id} is outside ${area.id}`);
  }

  const lines = linesOf(svg);
  for (const { d, pts, from, to } of lines) {
    // The old ELK drawings left arrows floating next to the boxes they belonged to.
    if (from) assert.ok(distance(pts[0], cards.find((b) => b.id === from)!) < 8, `${d} should start at ${from}`);
    if (to) assert.ok(distance(pts[pts.length - 1], cards.find((b) => b.id === to)!) < 8, `${d} should end at ${to}`);
    for (const b of cards) assert.ok(!pts.some((p, i) => i > 0 && crosses(pts[i - 1], p, b)), `${d} runs through ${b.id}`);
  }
  for (const rx of spec.reactions) {
    for (const id of rx.from) assert.ok(lines.some((l) => l.from === id), `nothing leaves ${id}`);
    for (const id of rx.to) assert.ok(lines.some((l) => l.to === id), `nothing reaches ${id}`);
  }
}

for (const { id, spec } of CANONICAL_PATHWAYS) {
  test(`${id}: nothing overlaps and every arrow joins its metabolites`, async () => {
    for (const lens of [{}, { blind: "all" }, { blind: "enzymes" }, { blind: "metabolites" }, { showCofactors: false }, { showRegulators: false, showDeficiencies: false }, { focusTerms: ["ATP", "DH", "ase", "ine"] }] as PathwayLens[]) check(spec, renderBiochemPathwaySync(spec, lens).svg);
    assert.deepEqual(await renderBiochemPathwayElk(spec), renderBiochemPathwaySync(spec), "the same drawing for previews and exports");
  });
}

test("a quiz plate doesn't give the hidden names away", () => {
  for (const { id, spec } of CANONICAL_PATHWAYS) {
    const { svg } = renderBiochemPathwaySync(spec, { blind: "enzymes" });
    assert.doesNotMatch(svg, /HIGH-YIELD POINTS/, id);
    for (const rx of spec.reactions) assert.ok(!rx.enzyme || !svg.includes(`>${rx.enzyme}<`), `${id} shows ${rx.enzyme}`);
  }
});

test("focusing on ApoC-II leaves ApoC-III alone", () => {
  const spec = CANONICAL_PATHWAYS.find((p) => p.id === "lipid_transport")!.spec;
  // A highlighted card or enzyme has an amber outline
  const lit = (term: string) => [...renderBiochemPathwaySync(spec, { focusTerms: [term] }).svg.matchAll(/data-(?:regulator|reaction)="([^"]+)"[^>]*><rect[^>]*stroke="#f59e0b"/g)].map((m) => m[1]);
  assert.deepEqual(lit("apoc-ii").sort(), ["lt2", "lt2_def", "lt4", "lt4_def"]);
  assert.deepEqual(lit("apoc-iii").sort(), ["lt2", "lt2_inh", "lt4", "lt4_inh"]);
});

test("a pathway with rejoining branches falls back to ELK with its arrows attached", async () => {
  const spec: BiochemPathwaySpec = {
    title: "Fructose metabolism",
    compartments: [
      { id: "lens", label: "Lens", kind: "other" },
      { id: "liver", label: "Liver", kind: "liver" },
    ],
    metabolites: [
      { id: "glc", name: "Glucose", compartment: "lens", role: "substrate" },
      { id: "sorb", name: "Sorbitol", compartment: "lens" },
      { id: "f1p", name: "Fructose-1-P", compartment: "liver" },
      { id: "dhap", name: "DHAP", compartment: "liver" },
      { id: "ga", name: "Glyceraldehyde", compartment: "liver" },
      { id: "g3p", name: "Glyceraldehyde-3-P", compartment: "liver", role: "product" },
    ],
    reactions: [
      { id: "r1", from: ["glc"], to: ["sorb"], enzyme: "Aldose reductase", compartment: "lens", cofactorsIn: ["NADPH"] },
      { id: "r2", from: ["sorb"], to: ["f1p"], enzyme: "SDH → Fructokinase", compartment: "liver" },
      { id: "r3", from: ["f1p"], to: ["dhap", "ga"], enzyme: "Aldolase B", compartment: "liver", deficiencies: ["Hereditary fructose intolerance"], feedbackFrom: ["g3p"] },
      { id: "r4", from: ["ga"], to: ["g3p"], enzyme: "Triose kinase", compartment: "liver" },
      { id: "r5", from: ["dhap"], to: ["g3p"], enzyme: "Triose phosphate isomerase", compartment: "liver", reversible: true },
    ],
  };
  const out = await renderBiochemPathwayElk(spec);
  assert.equal(out.engineUsed, "elk");
  check(spec, out.svg);
  assert.throws(() => renderBiochemPathwaySync(spec), /renderBiochemPathwayElk/);
});

test("organs that feed back into one another are joined directly, not round the outside of the page", async () => {
  const where = (svg: string) => new Map(boxesOf(svg).filter((b) => b.kind === "compartment").map((b) => [b.id, b]));
  const order = (svg: string) => [...where(svg).values()].sort((a, b) => a.y - b.y || a.x - b.x).map((b) => b.id);
  const normal = (await renderBiochemPathwayElk(LIPID_TRANSPORT)).svg;
  for (const lens of [{}, { blind: "all" }, { blind: "deficiencies" }, { showCofactors: false }, { showRegulators: false, showDeficiencies: false }, { focusTerms: ["LPL"] }] as PathwayLens[]) {
    const { svg, engineUsed } = await renderBiochemPathwayElk(LIPID_TRANSPORT, lens);
    assert.equal(engineUsed, "elk");
    check(LIPID_TRANSPORT, svg);
    const areas = [...where(svg).values()];
    const [left, right, top, bottom] = [Math.min(...areas.map((b) => b.x)), Math.max(...areas.map((b) => b.right)), Math.min(...areas.map((b) => b.y)), Math.max(...areas.map((b) => b.bottom))];
    for (const { d, pts } of linesOf(svg)) assert.ok(pts.every(([x, y]) => x >= left && x <= right && y >= top && y <= bottom), `${d} goes round the outside`);
    assert.deepEqual(order(svg), order(normal), "the organs stay put when the lens changes");
  }
});

test("a pathway that only runs forwards keeps its plain layout", () => {
  const forwards: BiochemPathwaySpec = {
    title: "Forwards",
    compartments: [
      { id: "a", label: "Gut" },
      { id: "b", label: "Blood" },
    ],
    metabolites: [
      { id: "x", name: "X", compartment: "a" },
      { id: "y", name: "Y", compartment: "b" },
    ],
    reactions: [{ id: "r", from: ["x"], to: ["y"], compartment: "a" }],
  };
  assert.deepEqual(arrangements(forwards), [new Set()]);
  assert.ok(arrangements(LIPID_TRANSPORT).length > 1);
});

test("long clinical details are kept whole, and anything over the limit ends on a word", async () => {
  const parsed = parseBiochemPathwaySpec(LIPID_TRANSPORT)!;
  assert.deepEqual(parsed.reactions.map((r) => r.deficiencies), LIPID_TRANSPORT.reactions.map((r) => r.deficiencies));
  const { svg } = await renderBiochemPathwayElk(parsed);
  for (const word of ["premature", "xanthomas"]) assert.match(svg, new RegExp(word));

  const long = parseBiochemPathwaySpec({ ...LIPID_TRANSPORT, reactions: [{ ...LIPID_TRANSPORT.reactions[0], deficiencies: ["finding ".repeat(60)] }] })!;
  const [cut] = long.reactions[0].deficiencies!;
  assert.ok(cut.length <= 181 && /finding…$/.test(cut), cut);
});

test("a colon inside brackets stays with the detail, closing bracket or not", () => {
  assert.deepEqual(splitDetail("Porphyria (AIP: 5 Ps)"), { head: "Porphyria", detail: "AIP: 5 Ps", colon: false });
  assert.deepEqual(splitDetail("Porphyria (AIP: 5 Ps…"), { head: "Porphyria", detail: "AIP: 5 Ps…", colon: false });
  assert.deepEqual(splitDetail("Von Gierke (GSD I): fasting hypoglycemia"), { head: "Von Gierke (GSD I)", detail: "fasting hypoglycemia", colon: true });
  assert.deepEqual(splitDetail("Lead (Pb²⁺) and iron"), { head: "Lead (Pb²⁺) and iron", detail: "", colon: false });
});
