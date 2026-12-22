import { expect, test } from "@playwright/test";

// The heart behind the ECG: plays, steps and scrubs in the Reference Lab, and stays hidden until a quiz is answered.

test("the heart view follows the trace and explains each part of the beat", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/ward/");
  await page.getByRole("tab", { name: "Quick drills" }).click();
  await page.getByRole("button", { name: /12-Lead Reference Lab/ }).click();
  const pattern = page.getByLabel(/Pick any Cascade ECG pattern/);

  await pattern.selectOption("lbbb");
  await page.getByRole("button", { name: "See this in the heart" }).click();
  const heart = page.getByRole("region", { name: "Electrical activity in the heart" });
  await expect(heart).toContainText("The left bundle is blocked");

  // It plays by itself, and Pause holds it still.
  const slider = heart.getByRole("slider", { name: "Move through the heartbeat" });
  const first = Number(await slider.inputValue());
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(first);
  await heart.getByRole("button", { name: "Pause" }).click();
  const held = await slider.inputValue();
  await page.waitForTimeout(250);
  expect(await slider.inputValue()).toBe(held);

  await heart.getByRole("button", { name: "T wave", exact: true }).click();
  await expect(heart.getByRole("heading", { name: "T wave" })).toBeVisible();
  await expect(heart).toContainText("the T wave points the opposite way to the QRS");
  await expect(heart).toContainText("Lead I: the arrow points away from it");
  // The muscle is really painted, not just the outline.
  const painted = await heart.locator("canvas").evaluate((c: HTMLCanvasElement) => {
    const { data } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 100) n++;
    return n / (data.length / 4);
  });
  expect(painted).toBeGreaterThan(0.05);
  await heart.getByRole("button", { name: "V1", exact: true }).click();
  await expect(heart).toContainText("Lead V1: the arrow points towards it");

  // The trace and slider line up, so tapping the middle of the trace lands in the middle of the slider.
  const trace = heart.getByRole("img", { name: "Lead V1 trace in step with the heart" });
  const box = (await trace.boundingBox())!;
  await trace.click({ position: { x: box.width / 2, y: box.height / 2 } });
  const max = Number(await slider.getAttribute("max"));
  expect(Math.abs(Number(await slider.inputValue()) / max - 0.5)).toBeLessThan(0.02);

  // A posterior infarct adds a lead on the back, and a dropped beat explains where it stopped.
  await pattern.selectOption("posterior_stemi");
  await page.getByRole("button", { name: "See this in the heart" }).click();
  await heart.getByRole("button", { name: "ST segment", exact: true }).click();
  await expect(heart).toContainText("Lead V2: the arrow points away from it");
  await heart.getByRole("button", { name: "V8", exact: true }).click();
  await expect(heart).toContainText("Lead V8: the arrow points towards it");
  await pattern.selectOption("mobitz_2");
  await page.getByRole("button", { name: "See this in the heart" }).click();
  await heart.getByRole("button", { name: "Blocked P", exact: true }).click();
  await expect(heart).toContainText("stopped below it because the last working bundle failed");

  // Rhythms with no ordinary beat to follow: circling waves, then nothing at all.
  await pattern.selectOption("vfib");
  await page.getByRole("button", { name: "See this in the heart" }).click();
  await expect(heart).toContainText("no QRS and no pulse");
  await expect(heart.getByRole("heading", { name: "Ventricles fibrillating" })).toBeVisible();
  await pattern.selectOption("aflutter_4_1");
  await page.getByRole("button", { name: "See this in the heart" }).click();
  await heart.getByRole("button", { name: "Flutter waves", exact: true }).click();
  await expect(heart).toContainText(/septum|side wall/);
  await pattern.selectOption("asystole");
  await page.getByRole("button", { name: "See this in the heart" }).click();
  await expect(heart).toContainText("Nothing is firing");

  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("a quiz ECG keeps the heart hidden until the answer is checked", async ({ page }) => {
  await page.goto("/ward/");
  await page.getByRole("tab", { name: "Quick drills" }).click();
  // Case 2 is the arm lead swap, which has a heart view.
  await page.getByRole("button", { name: "2", exact: true }).click();
  await expect(page.getByText("uncomplicated gallstone colic")).toBeVisible();
  const open = page.getByRole("button", { name: "See this in the heart" });
  await expect(open).toHaveCount(0);
  await page.getByRole("button", { name: /Technical Trap \(Repeat ECG\)/ }).click();
  await page.getByRole("button", { name: "LA / RA Arm Lead Reversal" }).click();
  await page.getByRole("button", { name: "Check my read" }).click();
  await open.click();
  await expect(page.getByRole("region", { name: "Electrical activity in the heart" })).toContainText("The heart is normal");
});

test("every ECG in the lab opens a heart view that draws without errors", async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/ward/");
  await page.getByRole("tab", { name: "Quick drills" }).click();
  await page.getByRole("button", { name: /12-Lead Reference Lab/ }).click();
  const pattern = page.getByLabel(/Pick any Cascade ECG pattern/);
  const ids = await pattern.locator("option").evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value));
  expect(ids.length).toBeGreaterThan(80);
  const heart = page.getByRole("region", { name: "Electrical activity in the heart" });
  for (const id of ids) {
    await pattern.selectOption(id);
    await page.getByRole("button", { name: "See this in the heart" }).click();
    await expect(heart.getByRole("heading"), id).toBeVisible();
    await heart.getByRole("button", { name: "Next step" }).click();
    await expect(heart, id).not.toContainText(/NaN|undefined/);
    expect(errors, id).toEqual([]);
  }
});
