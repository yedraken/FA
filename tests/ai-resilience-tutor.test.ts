import { test } from "node:test";
import assert from "node:assert/strict";
import { DEMO_QUESTIONS } from "../src/lib/data/demoBlock";
import { runBlueprint, runExtraction } from "../src/lib/ai/pipeline";
import { tutorKickoff, tutorSimplifyPrompt, tutorSystem, type TutorMode } from "../src/lib/ai/prompts/tutor";
import { callJson } from "../src/lib/ai/providers";
import type { BlueprintSlot } from "../src/lib/ai/schemas";
import type { AiConfig, ExtractedFact } from "../src/lib/types";
import type { RequestBody } from "./helpers/requestBody";

function mockFetchSeq(
  handler: (url: string, body: RequestBody, headers: Record<string, string>, callIndex: number) => { status?: number; json: unknown },
) {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const idx = ++calls;
    const out = handler(String(url), JSON.parse(String(init.body)), init.headers as Record<string, string>, idx);
    return new Response(JSON.stringify(out.json), {
      status: out.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return {
    restore: () => {
      globalThis.fetch = real;
    },
    getCalls: () => calls,
  };
}

test("callJson retries output_limit with escalated maxOutputTokens and halved thinkingBudget across Gemini, OpenAI, and Anthropic", async () => {
  const bodies: RequestBody[] = [];
  const gm = mockFetchSeq((_u, body, _h, idx) => {
    bodies.push(body);
    if (idx === 1) {
      return { json: { candidates: [{ content: { parts: [{ text: '{"ok":' }] }, finishReason: "MAX_TOKENS" }] } };
    }
    return { json: { candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: "STOP" }] } };
  });
  try {
    const out = await callJson<{ ok: boolean }>(
      { provider: "gemini", model: "gemini-2.5-pro", apiKey: "k" },
      { system: "S", prompt: "P", maxTokens: 4000, thinkingBudget: 2048 },
    );
    assert.equal(out.ok, true);
    assert.equal(gm.getCalls(), 2);
    assert.equal(bodies[0].generationConfig?.thinkingConfig?.thinkingBudget, 2048);
    assert.ok((bodies[1].generationConfig?.maxOutputTokens ?? 0) > 4000);
    assert.equal(bodies[1].generationConfig?.thinkingConfig?.thinkingBudget, 1024);
  } finally {
    gm.restore();
  }

  const oa = mockFetchSeq((_u, _b, _h, idx) => ({
    json:
      idx === 1
        ? { choices: [{ message: { content: '{"trun":' }, finish_reason: "length" }] }
        : { choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }] },
  }));
  try {
    const out = await callJson<{ ok: boolean }>({ provider: "openai", model: "gpt-5.5", apiKey: "k" }, { system: "S", prompt: "P", maxTokens: 4000 });
    assert.equal(out.ok, true);
    assert.equal(oa.getCalls(), 2);
  } finally {
    oa.restore();
  }

  const an = mockFetchSeq((_u, _b, _h, idx) => ({
    json:
      idx === 1
        ? { content: [{ type: "text", text: '{"half":' }], stop_reason: "max_tokens" }
        : { content: [{ type: "text", text: '{"ok":true}' }], stop_reason: "end_turn" },
  }));
  try {
    const out = await callJson<{ ok: boolean }>({ provider: "anthropic", model: "claude-sonnet-5-5", apiKey: "k" }, { system: "S", prompt: "P", maxTokens: 4000 });
    assert.equal(out.ok, true);
    assert.equal(an.getCalls(), 2);
  } finally {
    an.restore();
  }
});

test("callJson falls back cleanly when HTTP 400 rejects thinkingConfig or reasoning_effort", async () => {
  const seenGemini: RequestBody[] = [];
  const gm = mockFetchSeq((_u, body, _h, idx) => {
    seenGemini.push(body);
    if (idx === 1) {
      return { status: 400, json: { error: { message: 'Unknown name "thinkingBudget" in generation_config' } } };
    }
    return { json: { candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: "STOP" }] } };
  });
  try {
    const res = await callJson<{ ok: boolean }>(
      { provider: "gemini", model: "gemini-2.5-flash", apiKey: "k" },
      { system: "S", prompt: "P", thinkingBudget: 1024 },
    );
    assert.equal(res.ok, true);
    assert.ok(seenGemini[0].generationConfig?.thinkingConfig);
    assert.equal(seenGemini[1].generationConfig?.thinkingConfig, undefined);
  } finally {
    gm.restore();
  }

  const seenOpenAi: RequestBody[] = [];
  const oa = mockFetchSeq((_u, body, _h, idx) => {
    seenOpenAi.push(body);
    if (idx === 1) {
      return { status: 400, json: { error: { message: "Unsupported parameter: 'reasoning_effort'" } } };
    }
    return { json: { choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }] } };
  });
  try {
    const res = await callJson<{ ok: boolean }>(
      { provider: "openai", model: "gpt-5", apiKey: "k" },
      { system: "S", prompt: "P", reasoningEffort: "low" },
    );
    assert.equal(res.ok, true);
    assert.equal(seenOpenAi[0].reasoning_effort, "low");
    assert.equal(seenOpenAi[1].reasoning_effort, undefined);
  } finally {
    oa.restore();
  }
});

test("callJson retries transient 503 errors and immediately aborts when signal is aborted", async () => {
  const m = mockFetchSeq((_u, _b, _h, idx) =>
    idx === 1
      ? { status: 503, json: { error: { message: "Service overloaded" } } }
      : { json: { candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: "STOP" }] } },
  );
  try {
    const res = await callJson<{ ok: boolean }>(
      { provider: "gemini", model: "gemini-3.5-flash", apiKey: "k" },
      { system: "S", prompt: "P", retryDelayMs: 5 },
    );
    assert.equal(res.ok, true);
    assert.equal(m.getCalls(), 2);
  } finally {
    m.restore();
  }

  const ac = new AbortController();
  ac.abort();
  const neverCalled = mockFetchSeq(() => ({ json: { ok: true } }));
  try {
    await assert.rejects(
      callJson({ provider: "gemini", model: "gemini-3.5-flash", apiKey: "k" }, { system: "S", prompt: "P", signal: ac.signal }),
      (e: Error) => e.name === "AbortError",
    );
    assert.equal(neverCalled.getCalls(), 0);
  } finally {
    neverCalled.restore();
  }
});

test("runBlueprint splits a 4-slot batch into 2+2 when MAX_TOKENS persists", async () => {
  const cfg: AiConfig = { provider: "gemini", model: "gemini-2.5-flash", apiKey: "k" };
  const fact: ExtractedFact = {
    id: "f1",
    kind: "big_concept",
    title: "Loop of Henle",
    fact: "NKCC2 creates medullary hypertonicity.",
    yieldTag: "Physiology",
    system: "Renal",
    selected: true,
    starred: false,
  };
  const slots: BlueprintSlot[] = [1, 2, 3, 4].map((slot) => ({
    slot,
    factId: "f1",
    style: "uworld",
    format: "vignette",
    granularity: "big_concept",
    exam: "step1",
  }));

  const m = mockFetchSeq((_u, body) => {
    const prompt: string = body.contents?.[0]?.parts?.[0]?.text ?? "";
    if (prompt.includes("Plan these 4 item(s)")) {
      return { json: { candidates: [{ content: { parts: [{ text: '{"items":[' }] }, finishReason: "MAX_TOKENS" }] } };
    }
    const nums = Array.from(prompt.matchAll(/Slot (\d+):/g)).map((x) => Number(x[1]));
    const items = nums.map((slot) => ({
      slot,
      testedConcept: `Concept ${slot}`,
      hiddenDiagnosis: `Diagnosis ${slot}`,
      clinicalDisguise: "Typical findings",
      forbiddenBuzzwords: [],
      leadIn: "Which of the following?",
      correctAnswer: "Correct",
      answerCategory: "Mechanisms",
      distractors: [{ option: "Wrong 1", trap: "Trap" }],
    }));
    return { json: { candidates: [{ content: { parts: [{ text: JSON.stringify({ items }) }] }, finishReason: "STOP" }] } };
  });

  try {
    const plans = await runBlueprint(cfg, slots, [fact]);
    assert.equal(plans.length, 4);
    assert.deepEqual(plans.map((p) => p.slot), [1, 2, 3, 4]);
  } finally {
    m.restore();
  }
});

test("runExtraction splits oversized text on MAX_TOKENS and merges extracted facts", async () => {
  const cfg: AiConfig = { provider: "gemini", model: "gemini-2.5-flash", apiKey: "k" };
  const bigParaA = "Renal physiology paragraph A. ".repeat(45);
  const bigParaB = "Diuretic pharmacology paragraph B. ".repeat(45);
  const fullText = `${bigParaA}\n\n${bigParaB}`;

  const m = mockFetchSeq((_u, body) => {
    const prompt: string = body.contents?.[0]?.parts?.[0]?.text ?? "";
    if (prompt.includes("paragraph A.") && prompt.includes("paragraph B.")) {
      return { json: { candidates: [{ content: { parts: [{ text: '{"big_concepts":[' }] }, finishReason: "MAX_TOKENS" }] } };
    }
    const isPartA = prompt.includes("paragraph A.");
    return {
      json: {
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    sourceTitle: "Renal Notes",
                    system: "Renal",
                    big_concepts: [
                      {
                        title: isPartA ? "NKCC2 lumen-positive potential" : "Loop diuretic ototoxicity",
                        fact: isPartA ? "ROMK recycling drives paracellular Ca2+/Mg2+ reabsorption." : "Furosemide can cause reversible hearing loss.",
                        yieldTag: isPartA ? "Physiology" : "Pharm",
                        system: "Renal",
                      },
                    ],
                    niche_pearls: [],
                  }),
                },
              ],
            },
            finishReason: "STOP",
          },
        ],
      },
    };
  });

  try {
    const out = await runExtraction(cfg, { text: fullText, images: [] }, "step1");
    assert.equal(out.facts.length, 2);
    assert.ok(out.facts.some((f) => f.title === "NKCC2 lumen-positive potential"));
    assert.ok(out.facts.some((f) => f.title === "Loop diuretic ototoxicity"));
  } finally {
    m.restore();
  }
});

test("tutorSystem assesses big ideas first, transitions to details, simplifies without childish metaphors, and never leaks pre-submit answers", () => {
  const q = DEMO_QUESTIONS[0];
  const modes: TutorMode[] = ["big_idea", "details", "open"];

  for (const mode of modes) {
    for (const simplify of [false, true]) {
      const pre = tutorSystem(q, { phase: "pre", struck: [], selected: "A", mode, simplify });
      assert.match(pre, /Never state, confirm, or deny/, `Missing answer guard in pre (${mode}, simplify=${simplify})`);
      assert.match(pre, /leaning toward A/);
    }
  }

  const big = tutorSystem(q, { phase: "pre", struck: [], mode: "big_idea", simplify: false });
  assert.match(big, /BIG IDEAS FIRST/);
  assert.match(big, /BIG OVERARCHING IDEA first/);

  const det = tutorSystem(q, { phase: "post", struck: [], selected: "B", mode: "details", simplify: false });
  assert.match(det, /FINE TESTABLE DETAILS/);
  assert.match(det, /EXACT testable details/);

  const simp = tutorSystem(q, { phase: "pre", struck: [], mode: "big_idea", simplify: true });
  assert.match(simp, /SIMPLIFY & WHY IT'S TESTED/);
  assert.match(simp, /NO childish, cartoonish, or pop-culture metaphors/);
  assert.match(simp, /Why the USMLE tests this/);
  assert.match(simp, /GRAPH\/CURVE EXHIBITS SHOWN TO STUDENT/);

  assert.match(tutorKickoff("pre", "big_idea", false), /big-picture/);
  assert.match(tutorSimplifyPrompt("pre"), /Do NOT reveal/);
  assert.ok(!tutorSimplifyPrompt("post").includes("Do NOT reveal"));
});

test("callJson lowers reasoningEffort to low when retrying output_limit errors", async () => {
  const bodies: RequestBody[] = [];
  const oa = mockFetchSeq((_u, body, _h, idx) => {
    bodies.push(body);
    return {
      json:
        idx === 1
          ? { choices: [{ message: { content: '{"partial":' }, finish_reason: "length" }] }
          : { choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }] },
    };
  });
  try {
    const out = await callJson<{ ok: boolean }>(
      { provider: "openai", model: "gpt-5", apiKey: "k" },
      { system: "S", prompt: "P", maxTokens: 65536, reasoningEffort: "medium" },
    );
    assert.equal(out.ok, true);
    assert.equal(oa.getCalls(), 2);
    assert.equal(bodies[0].reasoning_effort, "medium");
    assert.equal(bodies[1].reasoning_effort, "low");
  } finally {
    oa.restore();
  }
});
