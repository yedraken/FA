import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { callJson, parseJsonLoose } from "../src/lib/ai/providers";
import { cleanOcrOptionText, toDraft, validateDraft } from "../src/lib/import/build";
import { isNonClinicalJunkImage, parseWikimediaResponse, rankOnlineHits } from "../src/lib/media/onlineSearch";
import type { AiConfig } from "../src/lib/types";

describe("MQB regressions: JSON parsing, DeepSeek truncation recovery, image filtering & OCR cleanup", () => {
  it("parseJsonLoose does NOT slice JSON in half when an explanation contains an inner ```flowchart block", () => {
    const raw = [
      "```json",
      JSON.stringify({
        stem: "A 45-year-old woman presents with acute dyspnea.",
        leadIn: "What is the next step?",
        choices: [
          { id: "A", text: "CTPA" },
          { id: "B", text: "Discharge" },
        ],
        correct: "A",
        keyFrom: "explanation",
        explanation: "Workup:\n```flowchart\nDyspnea -> Check Wells score?\n├─ High: CTPA\n└─ Low: D-dimer\n```",
        notes: "Formatted pathway.",
      }),
      "```",
    ].join("\n");

    const parsed = parseJsonLoose<{ stem: string; explanation: string; correct: string }>(raw);
    assert.equal(parsed.correct, "A");
    assert.ok(parsed.explanation.includes("```flowchart"));
    assert.ok(parsed.explanation.includes("High: CTPA"));
  });

  it("callJson recovers automatically from truncated JSON and reasoning-only empty content on DeepSeek", async () => {
    const origFetch = globalThis.fetch;
    let calls = 0;
    const seenBodies: Record<string, unknown>[] = [];
    try {
      globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
        calls++;
        seenBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        // Attempt 1: truncated JSON (missing closing brace)
        if (calls === 1) {
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: '{"title":"DKA case","diagnosis":"Diabetic ketoacidosis"' }, finish_reason: "stop" }],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        // Attempt 2: valid compact JSON
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"title":"DKA case","diagnosis":"Diabetic ketoacidosis"}' }, finish_reason: "stop" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch;

      const cfg: AiConfig = { provider: "deepseek", model: "deepseek-chat", apiKey: "test-key" };
      const out = await callJson<{ title: string; diagnosis: string }>(cfg, {
        system: "Return JSON.",
        prompt: "Compile ward case.",
        maxTokens: 12000, // exceeds DeepSeek 8192 cap — old code refused to retry!
        thinkingBudget: 0,
      });
      assert.equal(calls, 2);
      assert.equal(out.diagnosis, "Diabetic ketoacidosis");
      // DeepSeek thinking stays disabled on both attempts
      assert.deepEqual(seenBodies[0].thinking, { type: "disabled" });
      assert.deepEqual(seenBodies[1].thinking, { type: "disabled" });

      // Now test empty content + reasoning_content recovery
      calls = 0;
      globalThis.fetch = (async () => {
        calls++;
        if (calls === 1) {
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: "", reasoning_content: "Thinking too long..." }, finish_reason: "stop" }],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch;

      const out2 = await callJson<{ ok: boolean }>(cfg, {
        system: "Return JSON.",
        prompt: "Fix question.",
        maxTokens: 5000,
        thinkingBudget: 0,
      });
      assert.equal(calls, 2);
      assert.equal(out2.ok, true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("blocks PDB protein ribbon diagrams, crystal structures, and chemical formulas from online image search", () => {
    assert.equal(isNonClinicalJunkImage("Protein structure ribbon diagram with bound glucose"), true);
    assert.equal(isNonClinicalJunkImage("Protein GLUT1 PDB 4PYP"), true);
    assert.equal(isNonClinicalJunkImage("D-glucose skeletal formula 2D"), true);
    assert.equal(isNonClinicalJunkImage("Crystal structure of hexokinase PyMOL"), true);

    assert.equal(isNonClinicalJunkImage("Anterior STEMI 12-lead ECG"), false);
    assert.equal(isNonClinicalJunkImage("Right tension pneumothorax chest radiograph"), false);
    assert.equal(isNonClinicalJunkImage("Reed-Sternberg cell Hodgkin lymphoma H&E histopathology"), false);

    const fakeWiki = {
      query: {
        pages: {
          "1": {
            pageid: 1,
            title: "File:Protein_GLUT4_PDB_ribbon_diagram.png",
            imageinfo: [
              {
                url: "https://example.org/pdb.png",
                thumburl: "https://example.org/pdb_t.png",
                descriptionurl: "https://example.org/pdb",
                width: 800,
                height: 600,
                mime: "image/png",
                extmetadata: { ImageDescription: { value: "3D protein crystal structure ribbon diagram" } },
              },
            ],
          },
          "2": {
            pageid: 2,
            title: "File:Pneumothorax_chest_radiograph.jpg",
            imageinfo: [
              {
                url: "https://example.org/cxr.jpg",
                thumburl: "https://example.org/cxr_t.jpg",
                descriptionurl: "https://example.org/cxr",
                width: 900,
                height: 700,
                mime: "image/jpeg",
                extmetadata: { ImageDescription: { value: "Chest radiograph showing right pneumothorax" } },
              },
            ],
          },
        },
      },
    };
    const hits = parseWikimediaResponse(fakeWiki, "radiology");
    assert.equal(hits.length, 1);
    assert.ok(hits[0].title.includes("Pneumothorax"));
    assert.equal(rankOnlineHits(hits, "pneumothorax chest radiograph", new Set(), "exhibit").length, 1);
  });

  it("strips OCR radio-circle prefixes from options and flags '0- glucose' typos in validateDraft", () => {
    assert.equal(cleanOcrOptionText("0 A. Simple diffusion"), "Simple diffusion");
    assert.equal(cleanOcrOptionText("O B. Receptor-mediated endocytosis"), "Receptor-mediated endocytosis");
    assert.equal(cleanOcrOptionText("○ C. Carrier-mediated transport"), "Carrier-mediated transport");
    assert.equal(cleanOcrOptionText("Primary active transport"), "Primary active transport");

    const draft = toDraft({
      number: 7,
      stem: "In the presence of insulin, 0- glucose transport across adipocytes is much faster than L-glucose transport.",
      leadIn: "Which of the following transport processes best describes the mechanism?",
      choices: [
        { id: "A", text: "0 A. Simple diffusion" },
        { id: "B", text: "O B. Receptor-mediated endocytosis" },
        { id: "C", text: "O C. Carrier-mediated transport" },
      ],
      correct: "C",
      warnings: [],
    });
    // Options are auto-cleaned on import!
    assert.equal(draft.choices[0].text, "Simple diffusion");
    assert.equal(draft.choices[1].text, "Receptor-mediated endocytosis");
    assert.equal(draft.choices[2].text, "Carrier-mediated transport");
    // And stem OCR typo ("0- glucose") is flagged instead of showing false green "Looks good"!
    const issues = validateDraft(draft);
    assert.ok(issues.some((w) => w.includes("0-glucose")));
  });

  it("parseDocument parses questions whose options have Tesseract OCR radio-circle prefixes (0 A., O B., () C.)", async () => {
    const { parseDocument } = await import("../src/lib/import/parseText");
    const raw = [
      "1. A 40-year-old man is evaluated for progressive fatigue. Laboratory studies show impaired 0- glucose transport across epithelial membranes. Which of the following mechanisms is most likely involved?",
      "0 A. Simple diffusion",
      "O B. Receptor-mediated endocytosis",
      "() C. Primary active transport",
      "0 D. Secondary active transport",
      "Answer: D",
      "Explanation: Sodium-glucose cotransporters use secondary active transport.",
    ].join("\n");
    const { questions } = parseDocument(raw);
    assert.equal(questions.length, 1);
    assert.equal(questions[0].choices.length, 4);
    assert.equal(questions[0].choices[0].id, "A");
    assert.equal(questions[0].choices[0].text, "Simple diffusion");
    assert.equal(questions[0].choices[1].id, "B");
    assert.equal(questions[0].choices[1].text, "Receptor-mediated endocytosis");
    assert.equal(questions[0].choices[2].id, "C");
    assert.equal(questions[0].choices[2].text, "Primary active transport");
    assert.equal(questions[0].choices[3].id, "D");
    assert.equal(questions[0].choices[3].text, "Secondary active transport");
    assert.equal(questions[0].correct, "D");

    const draft = toDraft(questions[0]);
    const issues = validateDraft(draft);
    assert.ok(issues.some((w) => w.includes("0-glucose")));
  });

  it("pdf.js WASM decoders (openjpeg.wasm & jbig2.wasm) are copied into public/pdf-wasm/", () => {
    assert.equal(existsSync(join(process.cwd(), "public", "pdf-wasm", "openjpeg.wasm")), true);
    assert.equal(existsSync(join(process.cwd(), "public", "pdf-wasm", "jbig2.wasm")), true);
  });
});
