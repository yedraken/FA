import { expect, test } from "@playwright/test";

test("a failed multi-block import can be retried without duplicates", async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    let failOnce = true;
    IDBObjectStore.prototype.put = function (value, key) {
      if (failOnce && this.name === "blocks" && value?.title === "Recovery fixture · Block 2") {
        failOnce = false;
        throw new DOMException("Simulated storage full", "QuotaExceededError");
      }
      return put.call(this, value, key);
    };
  });
  await page.goto("/import/");
  await page.getByRole("tab", { name: "Paste text" }).click();
  const items = [
    ["What is the capital city of France?", "Lyon", "Paris", "Marseille", "Nice"],
    ["Which largest planet has the Great Red Spot?", "Mars", "Jupiter", "Venus", "Mercury"],
    ["How many sides does a regular hexagon have?", "Five", "Six", "Seven", "Eight"],
    ["What substance gives leaves their characteristic green colour?", "Starch", "Chlorophyll", "Cellulose", "Glucose"],
    ["Which musical instrument usually has eighty-eight keys?", "Violin", "Piano", "Flute", "Trumpet"],
    ["Which animal is a flightless bird native to New Zealand?", "Swift", "Kiwi", "Eagle", "Heron"],
  ];
  await page.getByPlaceholder(/A 45-year-old man/).fill(items.map(([stem, a, b, c, d], i) => (
    `${i + 1}. ${stem}\nA. ${a}\nB. ${b}\nC. ${c}\nD. ${d}\nAnswer: B`
  )).join("\n\n"));
  await page.getByRole("button", { name: "Find questions" }).click();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Recovery fixture");
  await page.getByRole("spinbutton", { name: "Questions per block" }).fill("5");
  await page.getByRole("checkbox", { name: /One multi-block exam/ }).uncheck();

  const counts = () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("fa-step1-qbank");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      const tx = db.transaction(["blocks", "questions"]);
      return await Promise.all(["blocks", "questions"].map(store => new Promise<number>((resolve, reject) => {
        const request = tx.objectStore(store).count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      })));
    } finally { db.close(); }
  });

  const save = page.getByRole("button", { name: "Save 6 question(s)" });
  await save.click();
  await expect(page.getByRole("main").getByText("Simulated storage full", { exact: true })).toBeVisible();
  expect(await counts()).toEqual([0, 0]);
  await save.click();
  await expect(page.getByRole("button", { name: "Import saved" })).toBeDisabled();
  await expect(page.getByRole("link", { name: "Recovery fixture · Block 1" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Recovery fixture · Block 2" })).toBeVisible();
  expect(await counts()).toEqual([2, 6]);
});
