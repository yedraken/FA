import { test } from "node:test";
import assert from "node:assert/strict";
import { casesFor, debriefText, filmCredit, filmPage, filmUrl, licenceUrl, RADIOLOGY_CASES, RADIOLOGY_TOPICS } from "../src/lib/ward/radiologyCases";
import { modality } from "../src/lib/ward/interpretation";

test("every topic has cases, and every case is complete and unique", () => {
  for (const t of RADIOLOGY_TOPICS) assert.ok(casesFor(t.id).length >= 3, t.label);
  assert.equal(casesFor("all").length, RADIOLOGY_CASES.length);
  assert.equal(new Set(RADIOLOGY_CASES.map((c) => c.id)).size, RADIOLOGY_CASES.length);
  assert.equal(new Set(RADIOLOGY_CASES.map((c) => c.file)).size, RADIOLOGY_CASES.length);
  for (const c of RADIOLOGY_CASES) {
    assert.match(c.story, /^\d+-year-old (woman|man|boy|girl)/, `${c.id} says who the patient is`);
    assert.ok(c.question.endsWith("?") && c.findings.length >= 3, c.id);
    for (const text of [c.hint, c.fits, c.next, c.trap, c.author, c.licence]) assert.ok(text.length > 2, c.id);
    assert.ok(debriefText(c, filmCredit(c)).includes(c.author));
    assert.ok(c.licence === "Public domain" || licenceUrl(c.licence), `${c.id} licence link`);
  }
});

test("nothing shown before the answer names the diagnosis or the file", () => {
  const giveaways = /pneumonia|pneumothorax|effusion|oedema|consolidation|tubercul|\bARDS\b|COPD|embol|haematoma|haemorrhage|infarct|hydroceph|perforat|obstruct|volvulus|appendic|gallstone|dislocat|osteoarth|hyperinflat|tension/i;
  for (const c of RADIOLOGY_CASES) {
    const before = [c.story, c.obs ?? "", c.question, c.hint, c.study].join(" ");
    assert.doesNotMatch(before, giveaways, `${c.id}: ${before.match(giveaways)?.[0]}`);
  }
});

test("each study gets the right reading steps", () => {
  assert.equal(modality("Chest X-ray"), "Chest X-ray");
  assert.equal(modality("CT head"), "CT");
  assert.equal(modality("CT pulmonary angiogram"), "CT");
  assert.equal(modality("Ultrasound"), "Ultrasound");
});

test("films are asked for by exact name from Wikimedia Commons", async () => {
  const asked: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify({ query: { pages: [{ imageinfo: [{ url: "https://upload.wikimedia.org/a.jpg", thumburl: "https://upload.wikimedia.org/a-1280.jpg" }] }] } }));
  }) as typeof fetch;
  try {
    assert.equal(await filmUrl("Trauma subdural.jpg"), "https://upload.wikimedia.org/a-1280.jpg");
    assert.equal(new URL(asked[0]).searchParams.get("titles"), "File:Trauma subdural.jpg");
    globalThis.fetch = (async () => new Response("{}", { status: 200 })) as typeof fetch;
    await assert.rejects(filmUrl("Missing.jpg"));
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(filmPage("Trauma subdural.jpg"), "https://commons.wikimedia.org/wiki/File:Trauma_subdural.jpg");
});
