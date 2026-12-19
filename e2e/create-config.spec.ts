import { expect, test } from "@playwright/test";

// The parts of Create that work without an AI key: link hand-off, Step 2 CK blueprint configuration, the exhibit picker.
test("create page hand-off and block configuration", async ({ page }) => {
  // Step 2 CK can build a block from the blueprint alone, so configuration shows without any facts.
  await page.addInitScript(() => window.localStorage.setItem("fa-qbank:exam", "step2ck"));
  await page.goto("/create/?tab=topic&topic=Heart%20failure&uworld=1");
  await expect(page.getByPlaceholder(/OB\/GYN shelf/)).toHaveValue("Heart failure");
  await expect(page.getByRole("button", { name: "Draft decision points" })).toBeDisabled();
  await expect(page.getByRole("heading", { name: "3 · Blueprint & block configuration" })).toBeVisible();
  await expect(page.getByText("100% UWorld learning style", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Balanced hybrid" }).click();
  await expect(page.getByText("Balanced hybrid", { exact: true }).first()).toBeVisible();
  await page.getByLabel("Block title").fill("Heart failure drill");
  await expect(page.getByLabel("Block title")).toHaveValue("Heart failure drill");
  await expect(page.getByRole("button", { name: /^Generate \d+ questions$/ })).toBeDisabled();

  await page.getByText("Advanced quality & visual options").click();
  await page.getByRole("button", { name: "Pin Reservoir exhibits" }).click();
  await expect(page.getByText("Pin exhibit from Reservoir, Online Search, or Graph Studio")).toBeVisible();
});
