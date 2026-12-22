import { expect, type Page } from "@playwright/test";

/**
 * Waits until the app has created its database. Opening it from a test any earlier creates an empty one first, which
 * has none of the stores and blocks the app's own upgrade. `databases()` only looks, so it can't cause that.
 */
export async function waitForAppDb(page: Page) {
  await expect
    .poll(() => page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === "fa-step1-qbank" && (d.version ?? 0) > 1)))
    .toBe(true);
}
