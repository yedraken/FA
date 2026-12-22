import { expect, test, type Page } from "@playwright/test";
import { waitForAppDb } from "./appDb";

// A muddled patient, the collateral history that fills the gap, and the offline voice that speaks both. The AI is
// mocked; the voice is the real model from public/voice, running in the page.

const truth = {
  title: "Confusion for investigation",
  setting: "Emergency Department",
  handoff: "34M brought in by his flatmate. Febrile and not making sense.",
  chiefComplaint: "Confusion and fever",
  age: 34,
  sex: "M",
  vitals: { hr: 108, bp: "128/76", rr: 27, spo2: 95, temp: 38.9, gcs: 13 },
  history: [
    { topic: "Headache", answer: "Three days of headache before he got muddled.", highYield: true },
    { topic: "Behaviour", answer: "Smelling burning that wasn't there.", highYield: true },
  ],
  presentation: { mind: "encephalitis", mindNote: "keeps coming back to the river", breathless: 2, pain: 1 },
  informant: { relation: "flatmate", name: "Priya", sex: "F", by: "phone", knows: "shares a flat with him, called the ambulance" },
  collateral: [{ topic: "Usual self", answer: "He's a teacher, sharp as anything, never been like this.", highYield: true }],
  pmh: [],
  meds: [],
  allergies: ["NKDA"],
  social: "Shares a flat",
  exam: [{ system: "Neurological", finding: "Disoriented, no focal weakness." }],
  results: [],
  diagnosis: "Herpes simplex encephalitis",
  ddx: { likely: ["Herpes simplex encephalitis"], mustNotMiss: ["Bacterial meningitis"], mimics: ["Delirium tremens"] },
  keyActions: ["IV aciclovir"],
  dangerousActions: [],
  clock: [],
};

const GIBBERISH = "[breath] The river was all tabled… my head, my head… no, Thursday won't fit in there!";
const FLATMATE = "He's a teacher, he's normally sharp as anything. He had a headache for three days, and yesterday he kept saying he could smell burning.";

async function openCase(page: Page, sent: string[]) {
  await page.addInitScript(() => {
    localStorage.setItem("fa-qbank:ai-settings", JSON.stringify({ provider: "gemini", keys: { gemini: "test-key" } }));
    // Notes what is really handed to the speakers.
    const w = window as unknown as { heard: { sec: number; peak: number }[] };
    w.heard = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...a: Parameters<typeof start>) {
      const d = this.buffer?.getChannelData(0) ?? new Float32Array();
      w.heard.push({ sec: d.length / 44100, peak: d.reduce((m, x) => Math.max(m, Math.abs(x)), 0) });
      return start.apply(this, a);
    };
  });
  await page.route("https://generativelanguage.googleapis.com/**", (r) => {
    const body = r.request().postData() ?? "";
    sent.push(body);
    const relative = body.includes("INFORMANT ANSWERING NOW");
    const json = relative
      ? { reply: FLATMATE, revealed: ["Usually well, works as a teacher", "3 days of headache"], answered: "full", delivery: { breathless: 0, pain: 0, emotion: "anxious" } }
      : { reply: GIBBERISH, revealed: ["should be ignored"], answered: "none", delivery: { breathless: 2, pain: 1, emotion: "frightened" } };
    return r.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { candidates: [{ content: { parts: [{ text: JSON.stringify(json) }] }, finishReason: "STOP" }] } });
  });
  await page.goto("/ward/");
  await waitForAppDb(page);
  await page.evaluate(async (t) => {
    const db = await new Promise<IDBDatabase>((ok, no) => {
      const r = indexedDB.open("fa-step1-qbank");
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
    const now = Date.now();
    await new Promise<void>((ok, no) => {
      const tx = db.transaction("wardEncounters", "readwrite");
      tx.objectStore("wardEncounters").put({ id: "ward_voice", mode: "disclosure", topic: "Confusion", system: "Neurology", exam: "step2ck", modifier: "clean", blindedTopic: true, status: "active", truth: t, clockMin: 0, turns: [{ id: "t0", atMin: 0, kind: "system", input: "Page", reply: t.handoff }], orders: [], revealedVitals: t.vitals, vitalsLog: [], medRec: [], createdAt: now, updatedAt: now });
      tx.oncomplete = () => ok();
      tx.onerror = () => no(tx.error);
    });
    db.close();
  }, truth);
  await page.goto("/ward/?id=ward_voice");
  await expect(page.getByRole("navigation", { name: "Encounter workflow steps" })).toBeVisible();
}

const heard = (page: Page) => page.evaluate(() => (window as unknown as { heard: { sec: number; peak: number }[] }).heard);

test("a muddled patient, then a collateral history from the flatmate", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const sent: string[] = [];
  await openCase(page, sent);
  const box = page.getByRole("region", { name: "Encounter" });

  await box.getByPlaceholder(/Ask the patient anything|Type your own history question/).fill("When did this start?");
  await box.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(box).toContainText("my head, my head");
  // Sounds read as stage directions, not raw brackets; the state is never named on screen.
  await expect(box).toContainText("(takes a breath)");
  await expect(box).not.toContainText("[breath]");
  expect(await page.locator("body").innerText()).not.toMatch(/encephalitis/i);
  expect(sent[0]).toContain("ENCEPHALITIS (inflamed brain");
  expect(sent[0]).toContain("MODERATELY BREATHLESS");
  expect(sent[0]).not.toContain("INFORMANT ANSWERING NOW");
  await expect(box).toContainText("Someone who knows the patient might.");

  await box.getByRole("button", { name: "Collateral: Flatmate (Priya) · by phone" }).click();
  await box.getByPlaceholder(/Ask the flatmate anything|Type your own history question/).fill("What is he normally like?");
  await box.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(box).toContainText("You ask the flatmate");
  await expect(box).toContainText("sharp as anything");
  expect(sent[1]).toContain("the patient's flatmate, Priya, on the phone");
  await expect(box).not.toContainText("Someone who knows the patient might.");

  const saved = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok) => {
      const r = indexedDB.open("fa-step1-qbank");
      r.onsuccess = () => ok(r.result);
    });
    return new Promise<{ turns: { kind: string; source?: string; answered?: string; revealed?: string[] }[] }>((ok) => {
      const r = db.transaction("wardEncounters").objectStore("wardEncounters").get("ward_voice");
      r.onsuccess = () => (db.close(), ok(r.result));
    });
  });
  const asks = saved.turns.filter((t) => t.kind === "ask");
  expect(asks.map((t) => [t.source ?? "patient", t.answered])).toEqual([["patient", "none"], ["collateral", "full"]]);
  expect(asks[0].revealed).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("the offline voice speaks replies on the device", async ({ page }) => {
  test.setTimeout(120_000);
  const outside: string[] = [];
  page.on("request", (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith("http://127.0.0.1") && !r.url().includes("generativelanguage")) outside.push(r.url());
  });
  await openCase(page, []);
  const box = page.getByRole("region", { name: "Encounter" });
  await box.getByLabel("Patient replies").selectOption("Voice + text");
  await expect(box.getByText(/Loading voice/)).toHaveCount(0, { timeout: 60_000 });
  await box.getByPlaceholder(/Ask the patient anything|Type your own history question/).fill("When did this start?");
  await box.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(box).toContainText("my head, my head");
  // Breaths between separate phrases, all audible, none clipped.
  await expect.poll(async () => (await heard(page)).length, { timeout: 60_000 }).toBeGreaterThanOrEqual(4);
  const parts = await heard(page);
  expect(parts.reduce((n, p) => n + p.sec, 0)).toBeGreaterThan(2.5);
  for (const p of parts) {
    expect(p.peak).toBeGreaterThan(0.01);
    expect(p.peak).toBeLessThanOrEqual(1);
  }
  await expect(box.getByRole("status")).toHaveText("");
  await box.getByRole("button", { name: "Stop voice" }).click();
  const n = (await heard(page)).length;
  await box.getByRole("button", { name: /Replay/ }).click();
  await expect.poll(async () => (await heard(page)).length, { timeout: 60_000 }).toBeGreaterThan(n + 2);
  // Nothing is sent away to be read out.
  expect(outside).toEqual([]);
});
