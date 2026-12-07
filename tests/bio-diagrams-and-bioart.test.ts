import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { parseDiagram2d, renderDiagram2dSvg, isRich2dDiagram } from "../src/lib/util/diagram2d";
import { renderFlowchartHtml, renderMarkdown } from "../src/lib/util/markdown";
import { findExhibitBoxFromPixels } from "../src/lib/import/figures";
import { fixQuestionPrompt } from "../src/lib/import/fixQuestion";
import { normalizeGraphSpec, renderGraphSvg } from "../src/lib/media/graphEngine";
import { parseWikimediaResponse, rankOnlineHits } from "../src/lib/media/onlineSearch";

describe("Biological Diagram Upgrade (#1 + #2 + #3) & NIH BioArt", () => {
  it("renders multi-compartment 2D biological pathways with cycles, enzyme labels, and inhibition T-bars", () => {
    const raw = `
Title: Glucose-Alanine & Urea Cycle
Direction: LR
@compartment Muscle
Protein --> Alanine
Alanine --> Alanine
@end
@compartment Liver
Alanine -->|ALT (Vit B6)| Pyruvate
Pyruvate <-> Glucose
Glutamate -->|Urea cycle| Urea
Urea -.->|Feedback| Pyruvate
Drug -| Glutamate [Inhibits]
@end
@compartment Kidney
Urea -->|Excretion| Urine
@end
`;
    assert.equal(isRich2dDiagram(raw), true);
    const parsed = parseDiagram2d(raw);
    assert.equal(parsed.compartments.length, 3);
    // Accidental self-loop Alanine --> Alanine is dropped
    assert.ok(parsed.edges.every((e) => e.from !== e.to));
    assert.ok(parsed.edges.some((e) => e.label === "ALT (Vit B6)"));
    assert.ok(parsed.edges.some((e) => e.kind === "reversible"));
    assert.ok(parsed.edges.some((e) => e.kind === "inhibit"));

    const svg = renderDiagram2dSvg(raw);
    assert.ok(svg.startsWith("<svg "));
    assert.ok(svg.includes("MUSCLE"));
    assert.ok(svg.includes("LIVER"));
    assert.ok(svg.includes("KIDNEY"));
    assert.ok(svg.includes("ALT (Vit B6)"));
    assert.ok(svg.includes("GLUCOSE-ALANINE"));
    // Verify the 3 dashed compartment boxes are strictly disjoint along the x-axis (zero overlap!)
    const compRects = [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="10" fill="[^"]+" stroke="[^"]+" stroke-width="1\.4" stroke-dasharray="5 3"/g)].map((m) => ({
      x: Number(m[1]),
      w: Number(m[3]),
    }));
    assert.equal(compRects.length, 3);
    assert.ok(compRects[0].x + compRects[0].w < compRects[1].x, "MUSCLE box must not overlap LIVER box");
    assert.ok(compRects[1].x + compRects[1].w < compRects[2].x, "LIVER box must not overlap KIDNEY box");
  });

  it("supports standard Mermaid subgraph syntax and deduplicates accidental linear flowchart duplicates", () => {
    const mermaid = `
graph TD
subgraph Hepatocyte [Liver Hepatocyte]
  A[Alanine] -->|ALT| B[Pyruvate]
  B --> C[Glucose]
end
`;
    const html = renderMarkdown("```mermaid\n" + mermaid + "\n```");
    assert.ok(html.includes("<svg"));
    assert.ok(html.includes("LIVER HEPATOCYTE"));
    assert.ok(html.includes("ALT"));

    const linear = renderFlowchartHtml("Protein\nAlanine\nAlanine\nPyruvate");
    const alanineMatches = linear.match(/>Alanine</g) ?? [];
    assert.equal(alanineMatches.length, 1);
  });

  it("findExhibitBoxFromPixels isolates an Exhibit Display white modal inside blue UWorld chrome", () => {
    const w = 100;
    const h = 100;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const setPx = (x: number, y: number, r: number, g: number, b: number) => {
      const i = (y * w + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    };
    // Fill white background
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) setPx(x, y, 255, 255, 255);
    // Blue UWorld top bar (y=0..8), Exhibit modal title bar (y=10..15), bottom bar (y=88..99), side borders
    for (let x = 0; x < w; x++) {
      for (let y = 0; y <= 15; y++) setPx(x, y, 30, 75, 165);
      for (let y = 88; y < h; y++) setPx(x, y, 30, 75, 165);
    }
    for (let y = 16; y <= 87; y++) {
      for (let x = 0; x <= 9; x++) setPx(x, y, 30, 75, 165);
      for (let x = 90; x < w; x++) setPx(x, y, 30, 75, 165);
    }
    // Biological diagram artwork drawn in the central region (x=30..70, y=25..72)
    for (let y = 25; y <= 72; y++) {
      for (let x = 30; x <= 70; x++) {
        if ((x + y) % 5 === 0) setPx(x, y, 80, 80, 90);
      }
    }

    const box = findExhibitBoxFromPixels(rgba, w, h);
    assert.ok(box, "Should detect modal exhibit box");
    const [x0, y0, x1, y1] = box!;
    assert.ok(x0 >= 0.1 && x0 <= 0.32, `x0=${x0} should trim blue left bar & margin`);
    assert.ok(y0 >= 0.16 && y0 <= 0.27, `y0=${y0} should trim blue top bar`);
    assert.ok(x1 >= 0.68 && x1 <= 0.9, `x1=${x1} should trim blue right bar`);
    assert.ok(y1 >= 0.7 && y1 <= 0.88, `y1=${y1} should trim blue bottom bar`);
  });

  it("normalizes and renders membrane_transport, metabolic_cycle, and feedback_axis parametric biology SVGs", () => {
    const mt = normalizeGraphSpec({
      kind: "membrane_transport",
      caption: "Thick ascending limb transport",
      lumenLabel: "Tubular Lumen",
      cellLabel: "TAL Cell",
      bloodLabel: "Interstitium",
      transporters: [
        { side: "apical", name: "NKCC2", blindedLabel: "A", solutes: [{ label: "Na+", dir: "in" }, { label: "K+", dir: "in" }, { label: "2Cl-", dir: "in" }], inhibitedBy: "Furosemide" },
        { side: "basolateral", name: "Na+/K+-ATPase", atp: true, solutes: [{ label: "3Na+", dir: "out" }, { label: "2K+", dir: "in" }] },
      ],
    });
    assert.ok(mt && mt.kind === "membrane_transport");
    const mtSvg = renderGraphSvg(mt!);
    assert.ok(mtSvg.includes("<svg") && mtSvg.includes("Furosemide") && mtSvg.includes("Transporter A") && mtSvg.includes("ATP"));

    const mc = normalizeGraphSpec({
      kind: "metabolic_cycle",
      centerLabel: "Urea Cycle",
      steps: [
        { metabolite: "Ornithine", enzyme: "OTC", entry: "Carbamoyl-P", defect: "OTC deficiency" },
        { metabolite: "Citrulline", entry: "Aspartate" },
        { metabolite: "Argininosuccinate", exit: "Fumarate" },
        { metabolite: "Arginine", enzyme: "Arginase", exit: "Urea" },
      ],
    });
    assert.ok(mc && mc.kind === "metabolic_cycle");
    const mcSvg = renderGraphSvg(mc!);
    assert.ok(mcSvg.includes("<svg") && mcSvg.includes("Urea Cycle") && mcSvg.includes("OTC deficiency"));

    const fa = normalizeGraphSpec({
      kind: "feedback_axis",
      tiers: [
        { organ: "Hypothalamus", hormone: "TRH", status: "high" },
        { organ: "Anterior Pituitary", hormone: "TSH", status: "high" },
        { organ: "Thyroid", hormone: "Free T4", status: "low" },
      ],
      defectNote: "Primary hypothyroidism",
    });
    assert.ok(fa && fa.kind === "feedback_axis");
    const faSvg = renderGraphSvg(fa!);
    assert.ok(faSvg.includes("<svg") && faSvg.includes("Hypothalamus") && faSvg.includes("Primary hypothyroidism"));
  });

  it("parses Wikimedia SVG→PNG medical diagrams (OpenStax) and CDC PHIL photos while rejecting PDB ribbons", () => {
    const fakeWikimedia = {
      query: {
        pages: {
          "1": {
            pageid: 1,
            title: "File:2611_Blood_Flow_in_the_Nephron.svg",
            imageinfo: [
              {
                url: "https://upload.wikimedia.org/wikipedia/commons/nephron.svg",
                thumburl: "https://upload.wikimedia.org/wikipedia/commons/thumb/960px-nephron.svg.png",
                width: 1200,
                height: 900,
                mime: "image/svg+xml",
                extmetadata: {
                  ImageDescription: { value: "OpenStax Anatomy & Physiology diagram of renal nephron blood flow" },
                  Artist: { value: "OpenStax College" },
                  LicenseShortName: { value: "CC BY 3.0" },
                },
              },
            ],
          },
          "2": {
            pageid: 2,
            title: "File:Protein_ATP1A1_PDB_3b8e.png",
            imageinfo: [
              {
                url: "https://example.org/pdb.png",
                width: 1200,
                height: 900,
                mime: "image/png",
                extmetadata: { ImageDescription: { value: "Crystal structure ribbon diagram PDB 3b8e" } },
              },
            ],
          },
          "3": {
            pageid: 3,
            title: "File:Streptococcus_pneumoniae_PHIL_2896.jpg",
            imageinfo: [
              {
                url: "https://example.org/strep.jpg",
                thumburl: "https://example.org/strep_t.jpg",
                width: 1000,
                height: 750,
                mime: "image/jpeg",
                extmetadata: {
                  ImageDescription: { value: "Gram stain of diplococci from CDC Public Health Image Library" },
                  Artist: { value: "CDC" },
                  LicenseShortName: { value: "Public domain" },
                },
              },
            ],
          },
        },
      },
    };
    const hits = parseWikimediaResponse(fakeWikimedia, "diagrams");
    assert.equal(hits.length, 2);
    const nephron = hits.find((h) => h.id === "wm_1");
    assert.ok(nephron, "SVG medical diagram with PNG thumburl should be accepted");
    assert.equal(nephron!.fullUrl, "https://upload.wikimedia.org/wikipedia/commons/thumb/960px-nephron.svg.png");
    assert.equal(nephron!.suggestedKind, "diagram");
    assert.ok(nephron!.attribution.includes("OpenStax"));

    const cdc = hits.find((h) => h.id === "wm_3");
    assert.ok(cdc && cdc.attribution.includes("CDC PHIL"));

    const ranked = rankOnlineHits(hits, "nephron renal", new Set(), "explanation");
    assert.equal(ranked[0].id, "wm_1");
  });

  it("fixQuestionPrompt warns AI not to recreate attached visual exhibits as text boxes", () => {
    const prompt = fixQuestionPrompt(
      { stem: "Test stem", leadIn: "What?", choices: [{ id: "A", text: "X" }], hasVisualExhibit: true },
      [],
      ["p. 28 (explanation)"],
      "tables_flowcharts",
    );
    assert.ok(prompt.includes("ALREADY has a cropped visual exhibit"));
    assert.ok(prompt.includes('"hasVisualExhibit": true'));
  });
});
