import { test } from "node:test";
import assert from "node:assert/strict";
import { callJson } from "../src/lib/ai/providers";
import type { RequestBody } from "./helpers/requestBody";

type Captured = { url: string; body: RequestBody; headers: Record<string, string> };

function mockFetch(handler: (url: string, body: RequestBody, headers: Record<string, string>) => unknown) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const out = handler(String(url), JSON.parse(String(init.body)), init.headers as Record<string, string>);
    return new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = real;
  };
}

const img = [{ mimeType: "image/png", base64: "AAAA" }];

test("Gemini request shape and thought filtering", async () => {
  let seen!: Captured;
  const restore = mockFetch((url, body, headers) => {
    seen = { url, body, headers };
    return { candidates: [{ content: { parts: [{ text: "thinking…", thought: true }, { text: '{"ok":true}' }] }, finishReason: "STOP" }] };
  });
  try {
    const r = await callJson<{ ok: boolean }>({ provider: "gemini", model: "gemini-3.5-flash", apiKey: "k" }, { system: "S", prompt: "P JSON", images: img });
    assert.equal(r.ok, true);
    assert.match(seen.url, /models\/gemini-3\.5-flash:generateContent$/);
    assert.equal(seen.headers["x-goog-api-key"], "k");
    assert.equal(seen.body.generationConfig?.responseMimeType, "application/json");
    assert.equal(seen.body.contents?.[0].parts[0].inlineData?.mimeType, "image/png");
  } finally {
    restore();
  }
});

test("OpenAI request shape", async () => {
  let seen!: Captured;
  const restore = mockFetch((url, body, headers) => {
    seen = { url, body, headers };
    return { choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }] };
  });
  try {
    await callJson({ provider: "openai", model: "gpt-5.5", apiKey: "k" }, { system: "S", prompt: "P JSON", images: img });
    assert.equal(seen.headers.authorization, "Bearer k");
    assert.equal(seen.body.response_format?.type, "json_object");
    assert.ok((seen.body.max_completion_tokens ?? 0) > 0);
    assert.equal(seen.body.messages?.[1].content[1].image_url?.url, "data:image/png;base64,AAAA");
  } finally {
    restore();
  }
});

test("Anthropic request shape", async () => {
  let seen!: Captured;
  const restore = mockFetch((url, body, headers) => {
    seen = { url, body, headers };
    return { content: [{ type: "text", text: '```json\n{"ok":true}\n```' }], stop_reason: "end_turn" };
  });
  try {
    const r = await callJson<{ ok: boolean }>({ provider: "anthropic", model: "claude-sonnet-5-5", apiKey: "k" }, { system: "S", prompt: "P", images: img });
    assert.equal(r.ok, true);
    assert.equal(seen.headers["x-api-key"], "k");
    assert.equal(seen.headers["anthropic-version"], "2023-06-01");
    assert.equal(seen.body.system, "S");
    assert.equal(seen.body.messages?.[0].content[0].source?.data, "AAAA");
  } finally {
    restore();
  }
});

test("DeepSeek / OpenAI-compatible providers use their base URL, max_tokens and JSON mode", async () => {
  let seen!: Captured;
  const restore = mockFetch((url, body, headers) => {
    seen = { url, body, headers };
    return { choices: [{ message: { content: '<think>hmm</think>{"ok":true}' }, finish_reason: "stop" }] };
  });
  try {
    const r = await callJson<{ ok: boolean }>({ provider: "deepseek", model: "deepseek-flash", apiKey: "k" }, { system: "S", prompt: "P JSON", maxTokens: 16000, images: img });
    assert.equal(r.ok, true);
    assert.equal(seen.url, "https://api.deepseek.com/chat/completions");
    assert.equal(seen.body.max_tokens, 8192); // clamped to the provider limit
    assert.equal(seen.body.max_completion_tokens, undefined);
    assert.equal(seen.body.response_format?.type, "json_object");
    assert.equal(seen.body.messages?.[1].content[1].image_url?.url, "data:image/png;base64,AAAA");
    await callJson({ provider: "custom", model: "m", apiKey: "", baseUrl: "http://192.168.1.5:1234/v1/" }, { system: "S", prompt: "P JSON" });
    assert.equal(seen.url, "http://192.168.1.5:1234/v1/chat/completions");
    assert.equal(seen.headers.authorization, undefined);
  } finally {
    restore();
  }
});

test("text-only providers refuse images with a clear message", async () => {
  await assert.rejects(
    callJson({ provider: "groq", model: "llama-3.3-70b-versatile", apiKey: "k" }, { system: "S", prompt: "P", images: img }),
    /can't read images/,
  );
});

test("multi-turn conversations map roles per provider", async () => {
  let seen!: RequestBody;
  const restore = mockFetch((url, body) => {
    seen = body;
    return { candidates: [{ content: { parts: [{ text: "ok" }] } }] };
  });
  try {
    const { callText } = await import("../src/lib/ai/providers");
    await callText({ provider: "gemini", model: "g", apiKey: "k" }, {
      system: "S",
      prompt: "",
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: "question?" },
        { role: "user", content: "answer" },
      ],
    });
    assert.deepEqual(seen.contents?.map((c) => c.role), ["user", "model", "user"]);
  } finally {
    restore();
  }
});
