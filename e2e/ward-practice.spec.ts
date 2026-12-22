import { expect, test, type Page } from "@playwright/test";
import { deflateSync, crc32 } from "node:zlib";

// Skills practice: radiology by topic with a story before each film, and the ECG basics for beginners.

/** A plain grey picture standing in for a film, so the test never depends on Wikimedia being up. */
function png(w = 80, h = 100): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.alloc((w + 1) * h, 90))), chunk("IEND", Buffer.alloc(0))]);
}

async function mockCommons(page: Page, asked: string[] = []) {
  const cors = { "access-control-allow-origin": "*" };
  await page.route("https://commons.wikimedia.org/w/api.php**", (r) => {
    asked.push(new URL(r.request().url()).searchParams.get("titles") ?? "");
    return r.fulfill({ headers: cors, json: { query: { pages: [{ imageinfo: [{ url: "https://upload.wikimedia.org/film.png", thumburl: "https://upload.wikimedia.org/film.png" }] }] } } });
  });
  await page.route("https://upload.wikimedia.org/**", (r) => r.fulfill({ headers: cors, contentType: "image/png", body: png() }));
}

test("radiology: pick a topic, read the story, commit, then see how it fits", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const asked: string[] = [];
  await mockCommons(page, asked);
  await page.goto("/ward/");
  await page.getByRole("button", { name: "Practice Radiology" }).click();
  const box = page.getByRole("region", { name: "Radiology practice" });
  for (const t of ["Chest X-ray: lungs", "Chest: heart, vessels and tubes", "CT head", "Abdomen", "Bones and joints", "Mixed cases"]) await expect(box.getByRole("button", { name: new RegExp(`^${t}`) })).toBeVisible();

  await box.getByRole("button", { name: /^CT head/ }).click();
  await expect(box).toContainText("1 of 4");
  await expect(box).toContainText(/\d+-year-old (man|woman)/);
  await expect(box.getByRole("img", { name: "CT head to interpret" })).toBeVisible();
  expect(asked).toHaveLength(1);

  // The story comes first, and nothing gives the answer away.
  const before = await box.innerText();
  expect(before).not.toMatch(/haematoma|haemorrhage|infarct|Wikimedia Commons,|\.jpg/i);
  await expect(box.getByRole("region", { name: "Answer" })).toHaveCount(0);
  await expect(box.getByRole("button", { name: "Show the answer" })).toBeDisabled();
  await box.getByRole("button", { name: "Where should I look?" }).click();
  await expect(box).toContainText("Where to look.");

  await box.getByLabel("Your interpretation").fill("White collection, midline shift");
  await box.getByRole("button", { name: "Show the answer" }).click();
  const answer = box.getByRole("region", { name: "Answer" });
  for (const part of ["What the film shows", "How it fits.", "What next.", "Watch out.", "Wikimedia Commons"]) await expect(answer).toContainText(part);
  await box.getByRole("button", { name: "Partial" }).click();
  await expect(box).toContainText("2 of 4");

  // To the end of the topic, then back to the topics.
  for (let i = 0; i < 3; i++) await box.getByRole("button", { name: "Skip", exact: true }).click();
  await expect(box).toContainText("every film in this topic");
  expect(new Set(asked).size).toBe(4);
  await box.getByRole("button", { name: "Pick another topic" }).click();
  await expect(box.getByRole("button", { name: /^Bones and joints/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("radiology: a film that won't load can be retried or skipped", async ({ page }) => {
  await page.route("https://commons.wikimedia.org/**", (r) => r.abort());
  await page.goto("/ward/");
  await page.getByRole("button", { name: "Practice Radiology" }).click();
  const box = page.getByRole("region", { name: "Radiology practice" });
  await box.getByRole("button", { name: /^Bones and joints/ }).click();
  await expect(box).toContainText("couldn't be loaded");
  await page.unrouteAll();
  await mockCommons(page);
  await box.getByRole("button", { name: "Try again" }).click();
  await expect(box.getByRole("img", { name: "X-ray to interpret" })).toBeVisible();
});

test("ECG basics: paper speed, both ways to count the rate, and marked practice", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/ward/");
  await page.getByRole("button", { name: "New to ECGs? Start with the basics" }).click();
  const box = page.getByRole("region", { name: "ECG basics" });
  await expect(box.getByRole("img", { name: /P wave, QRS and T wave/ })).toBeVisible();

  await box.getByRole("button", { name: /^2\./ }).click();
  await expect(box).toContainText("25 mm of paper goes past every second");
  await box.getByRole("button", { name: "50 mm/s" }).click();
  await expect(box).toContainText("stretched to twice the width");

  await box.getByRole("button", { name: /^3\./ }).click();
  await expect(box).toContainText("300 ÷ 4 = 75 beats per minute");
  await box.getByRole("button", { name: "50 mm/s" }).click();
  await expect(box).toContainText("600 ÷ 8 = 75 beats per minute");

  await box.getByRole("button", { name: /^4\./ }).click();
  await expect(box).toContainText("Multiply by 10");
  await box.getByRole("button", { name: "Number the beats" }).click();
  await expect(box).toContainText(/(\d+) beats × 10 = \1(0) beats per minute/);

  await box.getByRole("button", { name: /^5\./ }).click();
  for (let i = 0; i < 4; i++) {
    await box.getByLabel("Heart rate").fill("399");
    await box.getByRole("button", { name: "Check" }).click();
    await expect(box.getByRole("status")).toContainText(/Not quite\. It is about \d+ beats per minute/);
    await box.getByRole("button", { name: "Another strip" }).click();
  }
  await expect(box).toContainText("0 right out of 4");
  expect(errors).toEqual([]);
});
