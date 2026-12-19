import { expect, test } from "@playwright/test";

// Review step of the import: issue filter, choosing the key, merging a split question, deleting, starting fresh.
test("import review edits drafts in place", async ({ page }) => {
  await page.goto("/import/");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.getByPlaceholder(/A 45-year-old man/).fill(
    [
      "1. A patient asks about insulin secretion.\nWhich organ produces insulin?\nA. Liver\nB. Pancreas\nC. Spleen\nD. Kidney\nAnswer: B",
      "2. A sailor develops bleeding gums typical of scurvy.\nWhich vitamin deficiency causes scurvy?\nA. Vitamin A\nB. Vitamin B12\nC. Vitamin C\nD. Vitamin D",
      "3. A student revises blood flow into the aorta.\nWhich chamber of the heart pumps blood to the aorta?\nA. Right atrium\nB. Right ventricle\nC. Left atrium\nD. Left ventricle\nAnswer: D",
    ].join("\n\n"),
  );
  await page.getByRole("button", { name: "Find questions" }).click();
  await expect(page.getByRole("heading", { name: "Review 3 question(s)" })).toBeVisible();
  await expect(page.getByText("3 included · 1 need attention · 1 without key")).toBeVisible();

  // Only the question without a key is flagged.
  await page.getByRole("checkbox", { name: "Show only questions with issues" }).check();
  await expect(page.getByRole("textbox", { name: "Stem" })).toHaveCount(1);
  await expect(page.getByRole("textbox", { name: "Stem" })).toHaveValue(/scurvy/);
  await page.getByRole("radio", { name: "C", exact: true }).click(); // fixed → it leaves the "issues only" view
  await expect(page.getByText("3 included · 0 need attention · 0 without key")).toBeVisible();
  await page.getByRole("checkbox", { name: "Show only questions with issues" }).uncheck();
  await expect(page.getByRole("textbox", { name: "Stem" })).toHaveCount(3);

  // Edit an option, merge question 2 into 1, then delete what's left of the merge.
  await page.getByRole("textbox", { name: "Option A" }).first().fill("Liver (hepatocytes)");
  await expect(page.getByRole("textbox", { name: "Option A" }).first()).toHaveValue("Liver (hepatocytes)");
  await page.getByRole("button", { name: "Merge ↑" }).first().click();
  await expect(page.getByRole("heading", { name: "Review 2 question(s)" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Stem" }).first()).toHaveValue(/insulin[\s\S]*scurvy/);
  await page.getByRole("button", { name: "Delete" }).first().click();
  await expect(page.getByRole("heading", { name: "Review 1 question(s)" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Stem" })).toHaveValue(/aorta/);
  await expect(page.getByRole("button", { name: "Save 1 question(s)" })).toBeEnabled();

  await page.getByRole("button", { name: "Start fresh" }).click();
  await expect(page.getByRole("heading", { name: /Review \d+ question/ })).toHaveCount(0);
});
