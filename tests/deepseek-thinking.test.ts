import { test } from "node:test";
import assert from "node:assert/strict";
import { callModel, deepseekThinking } from "../src/lib/ai/providers";
import { normalizeDraftItem } from "../src/lib/ai/schemas";
import type { AiConfig } from "../src/lib/types";

test("DeepSeek thinking: off for copy/format jobs, low for reasoning jobs", () => {
  assert.deepEqual(deepseekThinking("deepseek-flash", { literal: true }), { enabled: false });
  assert.deepEqual(deepseekThinking("deepseek-flash", { thinkingBudget: 0 }), { enabled: false });
  assert.deepEqual(deepseekThinking("deepseek-flash", {}), { enabled: false });
  assert.deepEqual(deepseekThinking("deepseek-flash", { reasoningEffort: "medium", thinkingBudget: 1024 }), { enabled: true, effort: "low" });
  assert.deepEqual(deepseekThinking("deepseek-reasoner", { literal: true }), { enabled: true, effort: "low" });
});

async function captureBody(o: Parameters<typeof callModel>[1]): Promise<Record<string, unknown>> {
  const real = globalThis.fetch;
  let body: Record<string, unknown> = {};
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    body = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: "{}" }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const cfg: AiConfig = { provider: "deepseek", model: "deepseek-flash", apiKey: "k" };
    await callModel(cfg, o);
  } finally {
    globalThis.fetch = real;
  }
  return body;
}

test("the request to DeepSeek switches thinking off, or on at low effort with room for it", async () => {
  const off = await captureBody({ system: "s", prompt: "p", maxTokens: 8000, thinkingBudget: 0 });
  assert.deepEqual(off.thinking, { type: "disabled" });
  assert.equal(off.max_tokens, 8000);
  const on = await captureBody({ system: "s", prompt: "p", maxTokens: 8000, reasoningEffort: "medium", thinkingBudget: 1024 });
  assert.deepEqual(on.thinking, { type: "enabled" });
  assert.equal(on.reasoning_effort, "low");
  assert.equal(on.max_tokens, 24000);
});

test("a lead-in left at the end of the stem is recovered", () => {
  const d = normalizeDraftItem(
    { stem: "A 30-year-old man has chest pain. His ECG shows ST elevation in II, III and aVF.\nWhich artery is most likely occluded?", choices: [{ id: "A", text: "RCA" }, { id: "B", text: "LAD" }], correctChoiceId: "A" },
    "vignette",
  );
  assert.equal(d.leadIn, "Which artery is most likely occluded?");
  assert.equal(d.stem, "A 30-year-old man has chest pain. His ECG shows ST elevation in II, III and aVF.");
});
