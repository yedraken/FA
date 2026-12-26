import { expect, test, type Page } from "@playwright/test";

// The desktop app's file bridge, kept in the page: one linked sync file whose text the test can read and replace.
async function linkedApp(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { syncText: string; faNative: unknown };
    w.syncText = "";
    let mtimeMs = 1;
    const stat = () => ({ exists: !!w.syncText, size: w.syncText.length, mtimeMs, conflictFiles: [] });
    w.faNative = {
      fileSyncPick: async () => null,
      fileSyncStat: async () => stat(),
      fileSyncRead: async () => ({ ...stat(), text: w.syncText, conflicts: [] }),
      fileSyncWrite: async (req: { text: string }) => {
        w.syncText = req.text;
        mtimeMs++;
        return stat();
      },
    };
  });
}

const T = Date.now() - 86_400_000;
const backup = JSON.stringify({
  app: "fa-step1-qbank",
  version: 7,
  exportedAt: T,
  includesMedia: true,
  blocks: [],
  questions: [],
  notes: Array.from({ length: 25 }, (_, i) => ({ id: `n${i}`, title: `Note ${i}`, text: "body", source: "user", starred: false, createdAt: T, updatedAt: T, flashcardIds: [] })),
});
const notesIn = (page: Page) =>
  page.evaluate(() => (JSON.parse((window as unknown as { syncText: string }).syncText).snapshot.notes as unknown[]).length);

test("sync asks before deleting everything, and keeping the items restores the sync file", async ({ page }) => {
  await linkedApp(page);
  await page.goto("/sync/");
  await page.evaluate((key) => {
    localStorage.setItem(key, JSON.stringify({ googleClientId: "", includeMediaInCore: true, syncedPdfIds: [], fileSync: { mode: "folder", targetPath: "C:/Drive", targetName: "Drive", autoSync: false, pollSeconds: 0, syncOnFocus: false } }));
  }, "fa-qbank:sync-prefs");
  await page.reload();
  await page.locator('input[type="file"]').last().setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(backup) });
  await expect(page.getByText(/\+25 note\(s\)/)).toBeVisible();
  await page.getByRole("button", { name: /Sync Now/ }).click();
  await expect.poll(() => notesIn(page).catch(() => 0)).toBe(25);

  // Another device, on an older version, was reset and synced
  await page.evaluate(() => {
    const w = window as unknown as { syncText: string };
    const env = JSON.parse(w.syncText);
    env.tombstones = { notes: Object.fromEntries(env.snapshot.notes.map((n: { id: string }) => [n.id, Date.now()])) };
    env.snapshot.notes = [];
    env.checksum = "0123456789abcdef";
    w.syncText = JSON.stringify(env);
  });
  await page.getByRole("button", { name: /Sync Now/ }).click();
  const question = page.getByRole("alert").filter({ hasText: "Sync would delete 25 items from this device" });
  await expect(question).toBeVisible();
  await question.scrollIntoViewIfNeeded();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${test.info().project.name}.png` });
  await question.getByRole("button", { name: "Keep my items" }).click();
  await expect(question).toBeHidden();
  await expect.poll(() => notesIn(page)).toBe(25);
});
