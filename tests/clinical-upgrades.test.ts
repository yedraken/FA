import { test } from "node:test";
import assert from "node:assert/strict";
import { convertLabValue, LAB_CONVERSIONS, unitSystemPromptHint } from "../src/lib/units";
import { hasRichMarkdown, isRichStemBlock, renderFlowchartHtml, splitStemBlocks } from "../src/lib/util/markdown";
import { parseDocument, tidy } from "../src/lib/import/parseText";
import { FIX_QUESTION_SYSTEM, fixQuestionPrompt } from "../src/lib/import/fixQuestion";
import { deckOfFlashcard } from "../src/lib/types";
import { buildAnkiTsv } from "../src/lib/export/anki";
import { TURN_RESOLVER_SYSTEM, TRUTH_SHEET_SYSTEM, truthSheetPrompt, turnPrompt } from "../src/lib/ai/prompts/wardPrompts";
import { fetchImageAsDataUrl, getText, postJson } from "../src/lib/ai/transport";

test("UK (SI) <-> US (Conventional) lab conversions are accurate in both directions", () => {
  // Glucose: 180 mg/dL <-> 10 mmol/L
  assert.ok(Math.abs(convertLabValue("glucose", 180, "us")!.result - 10) < 0.05);
  assert.ok(Math.abs(convertLabValue("glucose", 10, "uk")!.result - 180) < 0.5);

  // Hemoglobin: 14.0 g/dL <-> 140 g/L
  assert.equal(convertLabValue("hb", 14.0, "us")!.result, 140);
  assert.equal(convertLabValue("hb", 140, "uk")!.result, 14);

  // Creatinine: 1.0 mg/dL <-> 88.4 µmol/L
  assert.ok(Math.abs(convertLabValue("creatinine", 1.0, "us")!.result - 88.42) < 0.1);
  assert.ok(Math.abs(convertLabValue("creatinine", 88.42, "uk")!.result - 1.0) < 0.02);

  // PaO2/PaCO2: 75 mmHg <-> 10 kPa
  assert.ok(Math.abs(convertLabValue("pco2", 75, "us")!.result - 10) < 0.05);
  assert.ok(Math.abs(convertLabValue("pco2", 10, "uk")!.result - 75) < 0.5);

  // HbA1c NGSP (%) <-> IFCC (mmol/mol): 6.5% <-> 48 mmol/mol
  assert.ok(Math.abs(convertLabValue("hba1c", 6.5, "us")!.result - 47.5) < 1);
  assert.ok(Math.abs(convertLabValue("hba1c", 48, "uk")!.result - 6.5) < 0.1);

  // Temperature: 98.6 °F <-> 37.0 °C
  assert.ok(Math.abs(convertLabValue("temp", 98.6, "us")!.result - 37.0) < 0.05);
  assert.ok(Math.abs(convertLabValue("temp", 37.0, "uk")!.result - 98.6) < 0.05);

  assert.ok(LAB_CONVERSIONS.length >= 12);
  assert.match(unitSystemPromptHint("uk"), /mmol\/L/);
  assert.match(unitSystemPromptHint("us"), /mg\/dL/);
});

test("Flowchart renderer formats sequential steps, decisions, branches, and escapes HTML", () => {
  const html = renderFlowchartHtml(`
    Title: Hyponatremia Workup
    Measure serum osmolality -> Assess volume status
    Hypovolemic?
    ├─ Urine Na < 20: Extrarenal loss (GI, burns)
    └─ Urine Na > 20: Renal loss (diuretics, adrenal)
    Dx: Confirm with <script>alert(1)</script> **ADH level**
  `);
  assert.match(html, /class="fc-flow"/);
  assert.match(html, /class="fc-title">Hyponatremia Workup</);
  assert.match(html, /class="fc-node fc-node-decision">Hypovolemic\?</);
  assert.match(html, /class="fc-branches"/);
  assert.match(html, /class="fc-branch-label">Urine Na &lt; 20</);
  assert.match(html, /class="fc-node fc-node-terminal"/);
  assert.match(html, /<strong>ADH level<\/strong>/);
  assert.ok(!html.includes("<script>"), "raw script tag must be escaped");
});

test("splitStemBlocks and isRichStemBlock isolate Markdown tables and fenced flowcharts", () => {
  const stem = [
    "A 54-year-old woman presents with fatigue.",
    "",
    "| Test | Patient | Reference |",
    "| --- | --- | --- |",
    "| Hb | 9.2 g/dL | 12-16 g/dL |",
    "| MCV | 72 fL | 80-100 fL |",
    "",
    "```flowchart",
    "Microcytic anemia -> Check ferritin",
    "",
    "├─ Low ferritin: Iron deficiency",
    "└─ Normal/high ferritin: Thalassemia / ACD",
    "```",
  ].join("\n");

  const blocks = splitStemBlocks(stem);
  assert.equal(blocks.length, 3);
  assert.equal(isRichStemBlock(blocks[0]), false);
  assert.equal(isRichStemBlock(blocks[1]), true);
  assert.equal(isRichStemBlock(blocks[2]), true);
  assert.equal(hasRichMarkdown(stem), true);
  assert.equal(hasRichMarkdown("Plain vignette with no tables."), false);
});

test("Local text parser preserves Markdown tables and fenced flowchart blocks without mangling choices", () => {
  const doc = `1. A 60-year-old man has dyspnea.

| Finding | Value |
| --- | --- |
| pH | 7.28 |
| PaCO2 | 60 mmHg |

\`\`\`flowchart
Hypercapnia -> Check A-a gradient
├─ Normal A-a: Hypoventilation
└─ Elevated A-a: V/Q mismatch
\`\`\`

Which of the following is the primary acid-base disorder?
A. Respiratory acidosis
B. Respiratory alkalosis
C. Metabolic acidosis
D. Metabolic alkalosis

Answer: A`;

  const parsed = parseDocument(doc);
  assert.equal(parsed.questions.length, 1);
  const q = parsed.questions[0];
  assert.equal(q.choices.length, 4);
  assert.equal(q.correct, "A");
  assert.ok(q.stem.includes("| pH | 7.28 |"), "Markdown table rows preserved");
  assert.ok(q.stem.includes("```flowchart"), "Flowchart fence preserved");
  assert.ok(q.stem.includes("├─ Normal A-a: Hypoventilation"), "Branch preserved");

  const tidied = tidy("Line one\n| A | B |\n| --- | --- |\n| 1 | 2 |\n```flowchart\nX -> Y\n```");
  assert.ok(tidied.includes("| A | B |\n| --- | --- |\n| 1 | 2 |"));
  assert.ok(tidied.includes("```flowchart\nX -> Y\n```"));
});

test("Fix with AI supports tables_flowcharts focus mode", () => {
  assert.match(FIX_QUESTION_SYSTEM, /GitHub-flavored Markdown table/);
  assert.match(FIX_QUESTION_SYSTEM, /```flowchart/);
  const p = fixQuestionPrompt(
    { stem: "Hb 9.1 MCV 72", leadIn: "Next step?", choices: [{ id: "A", text: "Iron" }, { id: "B", text: "B12" }] },
    [],
    [],
    "tables_flowcharts",
  );
  assert.match(p, /PRIORITY FOCUS/);
  assert.match(p, /```flowchart/);
});

test("Flashcard decks default cleanly and export deck:: tags in Anki TSV", () => {
  assert.equal(deckOfFlashcard({ deck: "clinical_pearls" }), "clinical_pearls");
  assert.equal(deckOfFlashcard({ deck: "my_insights" }), "my_insights");
  assert.equal(deckOfFlashcard({ tier: "causal_chain" }), "ward_dominoes");
  assert.equal(deckOfFlashcard({ context: "Ward case · DKA" }), "clinical_pearls");
  assert.equal(deckOfFlashcard({ noteId: "note_1" }), "my_insights");
  assert.equal(deckOfFlashcard({}), "qbank");

  const tsv = buildAnkiTsv(
    [],
    { deck: "USMLE::Study", includeDiscriminatorCards: false },
    [
      { id: "fc1", front: "Pearl front", back: "Pearl back", deck: "clinical_pearls", tier: "key_fact", createdAt: 1 },
      { id: "fc2", front: "Insight front", back: "Insight back", deck: "my_insights", tier: "big_picture", createdAt: 2 },
    ],
  );
  assert.match(tsv, /deck::clinical_pearls/);
  assert.match(tsv, /deck::my_insights/);
});

test("Ward prompts inject UK/US lab unit hints and cooperative Systems Review rules", () => {
  assert.match(TRUTH_SHEET_SYSTEM, /Systems Review/);
  assert.match(TURN_RESOLVER_SYSTEM, /REALISTIC BEDSIDE PATIENT DISCLOSURE/);
  assert.match(TURN_RESOLVER_SYSTEM, /Granular \/ focused ROS questions/);

  const tsUk = truthSheetPrompt({
    mode: "disclosure",
    modifier: "clean",
    topic: "DKA",
    exam: "step2ck",
    orderNames: ["CBC", "BMP"],
    units: "uk",
  });
  assert.match(tsUk, /UK \/ SI/);

  const tpUk = turnPrompt(
    {
      title: "DKA",
      setting: "ED",
      handoff: "22M vomiting",
      chiefComplaint: "Vomiting",
      age: 22,
      sex: "M",
      vitals: { hr: 118, bp: "102/64", rr: 26, spo2: 99, temp: 37.1 },
      history: [],
      pmh: [],
      meds: [],
      allergies: [],
      social: "",
      exam: [],
      results: [],
      diagnosis: "DKA",
      ddx: { likely: [], mustNotMiss: [], mimics: [] },
      keyActions: [],
      dangerousActions: [],
      clock: [],
      modifier: "clean",
      teachingPoints: [],
    },
    [],
    { kind: "ask", input: "Systems review — GI" },
    5,
    "uk",
  );
  assert.match(tpUk, /UK \(SI/);
});

test("Android CapacitorHttp transport strips multiline base64 whitespace, adds User-Agent, and normalizes timeouts", async () => {
  const g = globalThis as Record<string, unknown>;
  const prevCap = g.Capacitor;
  const calls: { url: string; method: string; headers?: Record<string, string>; readTimeout?: number }[] = [];
  let mode: "ok-text" | "ok-blob" | "timeout" = "ok-text";

  g.Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      CapacitorHttp: {
        request: async (opts: { url: string; method: string; headers?: Record<string, string>; readTimeout?: number }) => {
          calls.push(opts);
          if (mode === "timeout") throw new Error("java.net.SocketTimeoutException: timeout");
          if (mode === "ok-blob") {
            return {
              status: 200,
              headers: { "Content-Type": "image/jpeg; charset=binary" },
              data: " /9j/4AAQ\r\nSkZJRg== \n",
            };
          }
          return { status: 200, data: '{"ok":true}' };
        },
      },
    },
  };

  try {
    mode = "ok-text";
    const t = await getText("https://commons.wikimedia.org/w/api.php?action=query");
    assert.equal(t.status, 200);
    assert.ok(calls[0].headers?.["User-Agent"]?.includes("USMLEQBankStudio"));

    mode = "ok-blob";
    const imgUrl = await fetchImageAsDataUrl("https://upload.wikimedia.org/foo.jpg");
    assert.equal(imgUrl, "data:image/jpeg;base64,/9j/4AAQSkZJRg==");

    mode = "timeout";
    await assert.rejects(
      () => postJson("https://api.openai.com/v1/chat/completions", {}, { test: 1 }, undefined, 45_000),
      (err: Error) => err.name === "TimeoutError" && /45s/.test(err.message),
    );
    assert.equal(calls[2].readTimeout, 45_000);
  } finally {
    if (prevCap === undefined) delete g.Capacitor;
    else g.Capacitor = prevCap;
  }
});
