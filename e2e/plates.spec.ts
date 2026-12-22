import { expect, test, type Page } from "@playwright/test";
import { waitForAppDb } from "./appDb";

// Organ plates and normal references: the mechanism viewer from the Media atlas and from an answered question,
// and open-licence normals found online for "Compare with normal" (the image services are stubbed here).

const PNG_1PX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function seedQuestion(page: Page, title: string) {
  await waitForAppDb(page);
  await page.evaluate(async (factTitle) => {
    const c = document.createElement("canvas");
    c.width = 320;
    c.height = 240;
    const g = c.getContext("2d")!;
    g.fillStyle = "#222";
    g.fillRect(0, 0, 320, 240);
    g.fillStyle = "#bbb";
    g.beginPath();
    g.ellipse(160, 130, 100, 74, 0, 0, 7);
    g.fill();
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open("fa-step1-qbank");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const m = {
      id: "e2e_dcm",
      title: "Dilated cardiomyopathy chest radiograph",
      caption: "Chest radiograph",
      description: "Cardiomegaly",
      kind: "radiology",
      system: "Cardiovascular",
      tags: ["cardiomegaly"],
      origin: "upload",
      width: 320,
      height: 240,
      createdAt: Date.now(),
      dataUrl: c.toDataURL("image/png"),
    };
    await new Promise<void>((res, rej) => {
      const t = db.transaction(["media", "mediaMeta", "questions"], "readwrite");
      t.objectStore("media").put(m);
      t.objectStore("mediaMeta").put({ ...m, dataUrl: "" });
      const qs = t.objectStore("questions");
      const get = qs.get("demo_q1");
      get.onsuccess = () => {
        const q = get.result;
        q.images = [{ id: "fig_e2e_1", mediaId: "e2e_dcm", caption: "Chest radiograph", placement: "explanation" }];
        q.sourceFact = { ...q.sourceFact, title: factTitle };
        qs.put(q);
      };
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    });
    db.close();
  }, title);
}

test("the mechanism viewer steps through a disease and wipes to normal", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/media/", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /High-Yield Atlas/ }).click();
  const gallery = page.getByTestId("organ-plates");
  await expect(gallery).toBeVisible();
  await expect(gallery.getByRole("img")).toHaveCount(9);
  await gallery.getByRole("button", { name: "Dilated cardiomyopathy" }).click();

  const viewer = page.getByRole("dialog", { name: "Heart mechanism viewer" });
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole("radio", { name: "Dilated cardiomyopathy" })).toHaveAttribute("aria-checked", "true");
  await expect(viewer.getByRole("img", { name: /Dilated cardiomyopathy/ })).toBeVisible();
  const step = viewer.getByRole("button", { name: /Sarcomeres are added in series/ });
  await step.click();
  await expect(step).toHaveAttribute("aria-pressed", "true");

  await viewer.getByRole("radio", { name: "Hypertrophic cardiomyopathy" }).click();
  await expect(viewer.getByRole("heading", { name: /hypertrophic cardiomyopathy develops/i })).toBeVisible();
  await viewer.getByRole("button", { name: "Wipe" }).click();
  await expect(viewer.getByRole("slider", { name: /Wipe position/ })).toBeVisible();
  await viewer.getByRole("button", { name: "Normal", exact: true }).click();
  await expect(viewer.getByRole("heading", { name: "Normal heart" })).toBeVisible();

  await viewer.getByRole("button", { name: "Save this plate to Reservoir" }).click();
  await expect(viewer.getByRole("status")).toContainText("Saved");
  await viewer.getByRole("button", { name: "Close ✕" }).click();
  await expect(viewer).toBeHidden();
  expect(errors).toEqual([]);
});

test("an answered question about a plate disease offers the mechanism", async ({ page }) => {
  await page.goto("/exam/?id=demo_cardio_renal&mode=tutor", { waitUntil: "networkidle" });
  await seedQuestion(page, "Dilated cardiomyopathy");
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByTestId("mechanism-prompt")).toHaveCount(0);
  await page.locator('input[aria-label="Choice A"]').first().check();
  await page.getByRole("button", { name: "Submit" }).click();
  const prompt = page.getByTestId("mechanism-prompt");
  await expect(prompt).toContainText("Dilated cardiomyopathy");
  await prompt.getByRole("button", { name: "Normal vs disease" }).click();
  const viewer = page.getByRole("dialog", { name: "Heart mechanism viewer" });
  await expect(viewer.getByRole("radio", { name: "Dilated cardiomyopathy" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
});

test("open-licence normals found online become normal references", async ({ page }) => {
  const cors = { "access-control-allow-origin": "*" };
  await page.route("https://commons.wikimedia.org/**", (route) =>
    route.fulfill({
      headers: cors,
      contentType: "application/json",
      body: JSON.stringify({
        query: {
          pages: {
            "1": {
              pageid: 1,
              title: "File:Normal chest X-ray PA view.png",
              imageinfo: [
                {
                  url: "https://upload.wikimedia.org/e2e/normal-cxr.png",
                  thumburl: "https://upload.wikimedia.org/e2e/normal-cxr.png",
                  descriptionurl: "https://commons.wikimedia.org/wiki/File:Normal_chest_X-ray_PA_view.png",
                  width: 800,
                  height: 600,
                  mime: "image/png",
                  extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, Artist: { value: "E2E author" }, ImageDescription: { value: "Normal posteroanterior chest radiograph" } },
                },
              ],
            },
          },
        },
      }),
    }),
  );
  await page.route("https://en.wikipedia.org/**", (route) => route.fulfill({ headers: cors, contentType: "application/json", body: JSON.stringify({ query: { search: [] } }) }));
  await page.route("https://api.wellcomecollection.org/**", (route) => route.fulfill({ headers: cors, contentType: "application/json", body: JSON.stringify({ results: [] }) }));
  await page.route("https://openi.nlm.nih.gov/**", (route) => route.fulfill({ headers: cors, contentType: "application/json", body: JSON.stringify({ list: [] }) }));
  await page.route("https://upload.wikimedia.org/**", (route) => route.fulfill({ headers: cors, contentType: "image/png", body: PNG_1PX }));

  await page.goto("/exam/?id=demo_cardio_renal&mode=tutor", { waitUntil: "networkidle" });
  await seedQuestion(page, "Spironolactone: aldosterone antagonist, gynecomastia");
  await page.reload({ waitUntil: "networkidle" });
  await page.locator('input[aria-label="Choice A"]').first().check();
  await page.getByRole("button", { name: "Submit" }).click();
  await page.getByRole("group", { name: "Chest radiograph" }).getByRole("button", { name: "◫ Compare normal" }).click();
  const dialog = page.getByRole("dialog", { name: "Compare with normal" });
  await expect(dialog).toBeVisible();
  // With no normal film saved yet, the heart plate (this disease's organ) is the best built-in reference.
  await expect(dialog.locator("select").first().locator("option:checked")).toHaveText(/Normal heart/);
  await dialog.getByRole("button", { name: "Find open-licence normals online" }).click();
  const results = dialog.getByLabel("Online normal references");
  await expect(results).toContainText("normal chest radiograph");
  await results.getByRole("button", { name: /Normal chest X.ray PA view/ }).click();
  await expect(results).toBeHidden();
  const select = dialog.locator("select").first();
  await expect(select.locator("option:checked")).toHaveText(/Normal chest X.ray PA view/);
  await expect(dialog.getByRole("region", { name: "Normal" }).getByRole("img")).toBeVisible();
});
