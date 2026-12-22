import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  atlasEntryToMediaItem,
  BUILTIN_ATLAS,
  getBuiltInAtlasMedia,
  isBuiltInAtlasId,
  matchBestAtlasDiagram,
} from "../src/lib/media/atlasDiagrams";
import { CUSTOM_SVG_PRESETS, CUSTOM_SVG_SYSTEM_PROMPT, sanitizeMedicalSvg } from "../src/lib/media/customSvgAi";
import { explanationWriterSystem } from "../src/lib/ai/prompts/coreWriter";
import { GRAPH_SPEC_GUIDE } from "../src/lib/ai/prompts/itemWriter";
import { renderGraphSvg } from "../src/lib/media/graphEngine";

describe("Built-In High-Yield Medical Visual Atlas (28 Textbook SVGs)", () => {
  it("renders all 28 canonical diagrams cleanly with valid SVG markup, zero NaN/undefined, and unique IDs", () => {
    assert.equal(BUILTIN_ATLAS.length, 28, "Expected 28 built-in high-yield medical diagrams");
    const ids = new Set<string>();

    for (const entry of BUILTIN_ATLAS) {
      assert.ok(entry.id.startsWith("atlas_"), `${entry.id} must start with atlas_`);
      assert.ok(!ids.has(entry.id), `Duplicate atlas id: ${entry.id}`);
      ids.add(entry.id);
      assert.ok(isBuiltInAtlasId(entry.id));

      const media = atlasEntryToMediaItem(entry);
      assert.ok(media.dataUrl.startsWith("data:image/svg+xml;base64,"), `${entry.id} should produce base64 SVG dataUrl`);
      const decoded = Buffer.from(media.dataUrl.replace("data:image/svg+xml;base64,", ""), "base64").toString("utf8");
      assert.ok(decoded.startsWith("<svg ") && decoded.endsWith("</svg>"), `${entry.id} must be valid standalone <svg>`);
      assert.ok(decoded.includes("viewBox="), `${entry.id} must declare viewBox`);
      assert.ok(!decoded.includes("NaN") && !decoded.includes("undefined"), `${entry.id} must never emit NaN or undefined coordinates`);
      assert.ok(getBuiltInAtlasMedia(entry.id)?.id === entry.id);
    }

    // Best of three, so a busy CI machine can't fail it but a real slowdown still does
    let elapsedMs = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      for (const entry of BUILTIN_ATLAS) assert.ok(entry.graphSpec ? renderGraphSvg(entry.graphSpec) : entry.renderSvg!());
      elapsedMs = Math.min(elapsedMs, performance.now() - t0);
    }
    assert.ok(elapsedMs < 500, `Rendering all 28 SVGs should be fast (<500ms), took ${elapsedMs.toFixed(1)}ms`);
  });

  it("accurately matches high-yield Step 1 topics to the right Atlas diagram for explanations", () => {
    const cases: [string, string, string][] = [
      ["Ornithine transcarbamylase deficiency", "X-linked hyperammonemia with elevated orotic acid in urine", "atlas_urea_cycle"],
      ["5-Fluorouracil mechanism", "5-FU inhibits thymidylate synthase blocking dTMP synthesis", "atlas_purine_pyrimidine"],
      ["Tay-Sachs disease", "Hexosaminidase A deficiency causes GM2 ganglioside accumulation", "atlas_storage_diseases"],
      ["Cyanide toxicity", "Inhibits cytochrome c oxidase in electron transport chain", "atlas_etc_oxphos"],
      ["Loop diuretic pharmacology", "Furosemide inhibits NKCC2 in the thick ascending limb", "atlas_nephron_diuretics"],
      ["ACE inhibitor mechanism", "Lisinopril blocks angiotensin II formation and increases bradykinin", "atlas_raas"],
      ["Coagulation cascade & warfarin", "Warfarin inhibits vitamin K epoxide reductase affecting II, VII, IX, X", "atlas_coagulation"],
      ["Congenital adrenal hyperplasia", "21-hydroxylase deficiency causes salt wasting and virilization", "atlas_adrenal_steroids"],
      ["Arachidonic acid pathway", "Aspirin irreversibly inhibits COX-1 and TXA2 synthesis; Montelukast blocks leukotrienes", "atlas_arachidonic_acid"],
      ["Brachial plexus injury", "Erb-Duchenne upper trunk C5-C6 waiter's tip palsy", "atlas_brachial_plexus"],
      ["Pharyngeal pouch embryology", "DiGeorge syndrome 22q11.2 deletion fails 3rd and 4th pharyngeal pouch", "atlas_pharyngeal_arches"],
      ["HIV antiretroviral therapy", "Dolutegravir integrase inhibitor blocks viral DNA integration", "atlas_hiv_replication"],
      ["Type III hypersensitivity", "Serum sickness immune complex deposition with low C3 complement", "atlas_hypersensitivity"],
      ["Terminal complement deficiency", "C5-C9 membrane attack complex defect predisposes to recurrent Neisseria", "atlas_complement"],
      ["T-cell costimulation", "CD28-B7 two-signal activation and CTLA-4 checkpoint inhibition", "atlas_tcell_bcell"],
      ["V/Q mismatch physiology", "Physiologic shunt with airway obstruction fails to correct with 100% O2", "atlas_vq_mismatch"],
      ["Oxygen-hemoglobin dissociation", "Right shift from elevated 2,3-BPG and Bohr effect", "atlas_o2_hb_curve"],
      ["Autonomic baroreceptor reflex", "Carotid sinus CN IX drop in BP increases sympathetic outflow", "atlas_baroreceptor"],
      ["Cardiac action potential", "Class III antiarrhythmic blocks phase 3 K+ channels prolonging QT", "atlas_cardiac_ap"],
      ["GPCR second messengers", "Gq receptor activates phospholipase C producing IP3 and DAG", "atlas_autonomic_gpcr"],
    ];

    for (const [title, fact, expectedId] of cases) {
      const hit = matchBestAtlasDiagram({ title, fact, purpose: "explanation" });
      assert.equal(hit?.id, expectedId, `Expected "${title}" to match ${expectedId}, got ${hit?.id ?? "null"}`);
    }
  });

  it("never leaks labelled teaching diagrams into exam stems and rejects unrelated ethics/biostats items", () => {
    // Urea cycle is usage: "teaching" — MUST NOT be matched as an exam stem exhibit!
    const stemHit = matchBestAtlasDiagram({
      title: "OTC deficiency",
      fact: "Urea cycle ornithine transcarbamylase defect",
      purpose: "exhibit",
    });
    assert.equal(stemHit, null, "Labelled teaching pathway must never be auto-attached as a stem exhibit");

    // Blinded quantitative graph (PV loop) IS allowed as a stem exhibit
    const pvStem = matchBestAtlasDiagram({
      title: "Aortic stenosis pressure-volume loop",
      fact: "Increased afterload shifts ESPVR and widens pressure-volume loop",
      purpose: "exhibit",
    });
    assert.equal(pvStem?.id, "atlas_pv_loops");

    // Unrelated ethics question gets null (zero false positives)
    const ethicsHit = matchBestAtlasDiagram({
      title: "Informed consent and surrogate decision-making",
      fact: "Assess decision-making capacity before consulting healthcare proxy",
      purpose: "explanation",
    });
    assert.equal(ethicsHit, null);
  });
});

describe("AI Custom SVG Creator Sanitizer & Prompt Wiring", () => {
  it("strips scripts, foreignObject, inline event handlers, and external links while preserving clean 1000x800 SVG", () => {
    const hostile = [
      "```svg",
      '<svg width="1000" height="800" onload="alert(1)">',
      '<rect x="0" y="0" width="1000" height="800" fill="#fff" onclick="evil()"/>',
      "<script>alert('xss')</script>",
      "<foreignObject><body>bad</body></foreignObject>",
      '<image href="https://evil.example/tracker.png"/>',
      '<a href="javascript:alert(2)"><text x="500" y="400">Heme Synthesis</text></a>',
      "</svg>",
      "```",
    ].join("");

    const safe = sanitizeMedicalSvg(hostile);
    assert.ok(safe.startsWith("<svg ") && safe.endsWith("</svg>"));
    assert.ok(safe.includes('xmlns="http://www.w3.org/2000/svg"'));
    assert.ok(safe.includes('viewBox="0 0 1000 800"'));
    assert.ok(safe.includes("Heme Synthesis"));
    assert.ok(!/script|foreignObject|onload|onclick|javascript:|tracker\.png/i.test(safe));

    assert.throws(() => sanitizeMedicalSvg("Sorry, I cannot draw that."), /did not contain a complete <svg>/);
    assert.ok(CUSTOM_SVG_SYSTEM_PROMPT.includes('viewBox="0 0 1000 800"'));
    assert.ok(CUSTOM_SVG_PRESETS.length >= 5);
  });

  it("wires diagram instructions into explanationWriterSystem and active figureSpec guidance into GRAPH_SPEC_GUIDE", () => {
    const expSys = explanationWriterSystem("step1");
    assert.ok(expSys.includes("```diagram"), "explanationWriterSystem must guide 2D diagram blocks");
    assert.ok(expSys.includes("@compartment"));
    assert.ok(GRAPH_SPEC_GUIDE.includes("ACTIVELY include"));
  });
});
