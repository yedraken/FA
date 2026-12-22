import { expect, test, type Page } from "@playwright/test";
import { waitForAppDb } from "./appDb";

async function put(page: Page, store: string, rows: unknown[]) {
  await page.evaluate(
    async ([store, rows]) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open("fa-step1-qbank");
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const t = db.transaction(store as string, "readwrite");
      for (const row of rows as unknown[]) t.objectStore(store as string).put(row);
      await new Promise((resolve, reject) => {
        t.oncomplete = resolve;
        t.onerror = () => reject(t.error);
      });
      db.close();
    },
    [store, rows] as const,
  );
}

const flashcards = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `f${i}`, front: `Front ${i}`, back: "Back", createdAt: 1, updatedAt: 1, system: "Renal", topic: `Topic ${i}`, exam: "step1" }));
const cards = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `card_fc_f${i}`, questionId: "", flashcardId: `f${i}`, createdAt: 1, due: 1000 + i, stability: 5, difficulty: 5, state: "review", step: 0, reps: 3, lapses: 0, origin: "flashcard", suspended: false, lastReview: 1 }));

test("incomplete records don't take a page down", async ({ page }) => {
  await page.goto("/notes/");
  await waitForAppDb(page);
  await put(page, "notes", [{ id: "bad" }, { id: "ok", title: "Good note", text: "see [guide](https://example.org/x)", source: "user", starred: false, flashcardIds: [], createdAt: 1, updatedAt: 1 }]);
  await put(page, "questions", [{ id: "bad", blockId: "bad" }]);
  await put(page, "blocks", [{ id: "bad" }]);
  await put(page, "sessions", [{ blockId: "bad", items: { bad: null } }]);
  await put(page, "flashcards", [{ id: "bad" }]);
  await put(page, "cards", [{ id: "bad", flashcardId: "bad" }]);
  await put(page, "reviewLogs", [{ id: "bad" }]);
  for (const route of ["/", "/notes/", "/review/", "/quick/", "/recall/", "/library/", "/blocks/", "/stats/", "/pdf/", "/ward/", "/create/"]) {
    await page.goto(route, { waitUntil: "networkidle" });
    await page.waitForTimeout(300);
    await expect(page.getByText("Something went wrong"), route).toHaveCount(0);
  }
  // Outside links in notes open outside the app
  await page.goto("/notes/");
  const link = page.locator(".md a").first();
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /noopener/);
});

test("review is one menu entry with three tabs, and a big deck loads in steps", async ({ page }) => {
  await page.goto("/review/");
  await waitForAppDb(page);
  await expect(page.getByText("Filters and daily limits")).toHaveCount(0); // nothing to filter yet
  await put(page, "flashcards", flashcards(120));
  await put(page, "cards", cards(120));
  await page.reload();
  await expect(page.locator("tbody tr")).toHaveCount(50);
  await page.getByRole("button", { name: "Show more cards" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(120);
  await page.getByText("Filters and daily limits").click();
  await page.getByLabel("Remember target").selectOption("0.95");
  expect(await page.evaluate(() => localStorage.getItem("fa:srs:retention"))).toBe("0.95");

  const tabs = page.getByRole("navigation", { name: "Ways to review" });
  await tabs.getByRole("link", { name: "Timed session" }).click();
  await expect(page).toHaveURL(/\/quick\//);
  await page.getByRole("navigation", { name: "Ways to review" }).getByRole("link", { name: "Quick Recall" }).click();
  await expect(page).toHaveURL(/\/recall\//);
  await page.getByRole("button", { name: "Reveal answer" }).click();
  await page.getByRole("button", { name: "Good" }).click();
  await expect(page.getByText("1 this session")).toBeVisible();
});

test("the dashboard asks for a backup once there is something to lose", async ({ page }) => {
  await page.goto("/");
  await waitForAppDb(page);
  const reminder = page.getByRole("complementary", { name: "Backup reminder" });
  await expect(reminder).toHaveCount(0);
  await put(page, "reviewLogs", Array.from({ length: 25 }, (_, i) => ({ id: `l${i}`, cardId: "c", questionId: "", rating: 3, reviewedAt: 1000 + i, elapsedDays: 1, scheduledDays: 3, stateBefore: "review" })));
  await page.reload();
  await expect(reminder).toBeVisible();
  await reminder.getByRole("button", { name: "Remind me next week" }).click();
  await expect(reminder).toHaveCount(0);

  await page.goto("/sync/");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Export|Download/ }).first().click();
  await download;
  await expect.poll(() => page.evaluate(() => Number(localStorage.getItem("fa-qbank:last-backup")))).toBeGreaterThan(0);
  await page.goto("/settings/");
  await expect(page.getByText(/Last backup: today/)).toBeVisible();
  await expect(page.getByText(/^Version \d+\.\d+\.\d+ · built /)).toBeVisible();
});

test("films saved for offline use open without internet", async ({ page }) => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  let online = true;
  const cors = { "access-control-allow-origin": "*" };
  await page.route("https://commons.wikimedia.org/w/api.php**", (r) =>
    online ? r.fulfill({ json: { query: { pages: [{ imageinfo: [{ thumburl: "https://upload.wikimedia.org/film.png" }] }] } }, headers: cors }) : r.abort(),
  );
  await page.route("https://upload.wikimedia.org/**", (r) => (online ? r.fulfill({ body: png, contentType: "image/png", headers: cors }) : r.abort()));
  await page.goto("/ward/");
  await page.getByRole("button", { name: "Practice Radiology" }).click();
  await page.getByRole("button", { name: "Save all for offline" }).click();
  await expect(page.getByText(/All \d+ films are saved/)).toBeVisible();
  online = false;
  await page.reload();
  await page.getByRole("button", { name: "Practice Radiology" }).click();
  await page.getByRole("button", { name: /CT head/ }).first().click();
  await expect(page.getByAltText(/to interpret/)).toBeVisible();
});
