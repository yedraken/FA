import { expect, test, type Page } from "@playwright/test";
import { waitForAppDb } from "./appDb";

// The post-answer figure controls on a real question: feedback teaches the matcher, removal happens at once,
// replacement falls back to Visual Lookup without a Vision model, and the normal-vs-disease view opens with
// an automatically chosen normal reference.

async function seed(page: Page) {
  await waitForAppDb(page);
  await page.evaluate(async () => {
    const draw = (label: string, color: string) => {
      const c = document.createElement("canvas");
      c.width = 320;
      c.height = 240;
      const g = c.getContext("2d")!;
      g.fillStyle = "#111";
      g.fillRect(0, 0, 320, 240);
      g.fillStyle = color;
      g.beginPath();
      g.ellipse(160, 130, 90, 70, 0, 0, 7);
      g.fill();
      g.fillStyle = "#fff";
      g.font = "16px sans-serif";
      g.fillText(label, 12, 24);
      return c.toDataURL("image/png");
    };
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open("fa-step1-qbank");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const now = Date.now();
    const base = { caption: "Chest radiograph", kind: "radiology", system: "Cardiovascular", origin: "upload", width: 320, height: 240, createdAt: now };
    const media = [
      { ...base, id: "e2e_dcm", title: "Dilated cardiomyopathy chest radiograph", description: "Cardiomegaly", tags: ["cardiomegaly", "heart failure"], dataUrl: draw("DCM CXR", "#bbb") },
      { ...base, id: "e2e_normal", title: "Normal chest radiograph (PA)", description: "Normal heart size", tags: ["normal", "chest radiograph"], dataUrl: draw("NORMAL CXR", "#777") },
      { ...base, id: "e2e_pv", title: "Pressure-volume loop in systolic heart failure", kind: "graph", caption: "PV loop", description: "", tags: ["heart failure"], dataUrl: draw("PV loop", "#4a8") },
    ];
    await new Promise<void>((res, rej) => {
      const t = db.transaction(["media", "mediaMeta", "questions"], "readwrite");
      for (const m of media) {
        t.objectStore("media").put(m);
        t.objectStore("mediaMeta").put({ ...m, dataUrl: "" });
      }
      const qs = t.objectStore("questions");
      const g = qs.get("demo_q1");
      g.onsuccess = () => {
        const q = g.result;
        q.images = [
          { id: "fig_e2e_1", mediaId: "e2e_dcm", caption: "Chest radiograph", placement: "explanation" },
          { id: "fig_e2e_2", mediaId: "e2e_pv", caption: "Pressure-volume loop", placement: "explanation" },
        ];
        qs.put(q);
      };
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    });
    db.close();
  });
}

async function storedFigure(page: Page) {
  await waitForAppDb(page);
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res) => {
      const r = indexedDB.open("fa-step1-qbank");
      r.onsuccess = () => res(r.result);
    });
    const get = <T,>(store: string, key: string) =>
      new Promise<T>((res) => {
        const g = db.transaction(store).objectStore(store).get(key);
        g.onsuccess = () => res(g.result as T);
      });
    const m = await get<{ feedback?: { rejectedFor?: string[]; down: number } }>("media", "e2e_dcm");
    const q = await get<{ images?: { id: string }[] }>("questions", "demo_q1");
    db.close();
    return { feedback: m.feedback, images: (q.images ?? []).map((i) => i.id) };
  });
}

test("figure feedback, removal, replacement fallback and normal comparison", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/exam/?id=demo_cardio_renal&mode=tutor", { waitUntil: "networkidle" });
  await seed(page);
  await page.reload({ waitUntil: "networkidle" });

  await page.locator('input[aria-label="Choice A"]').first().check();
  await page.getByRole("button", { name: "Submit" }).click();
  await expect(page.getByText("Explanation figures").first()).toBeVisible();

  // Normal vs disease on the chest film, with the normal film picked automatically.
  const dcmFigure = page.getByRole("group", { name: "Chest radiograph" });
  await dcmFigure.getByRole("button", { name: "◫ Compare normal" }).click();
  const dialog = page.getByRole("dialog", { name: "Compare with normal" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("select").first()).toHaveValue("e2e_normal");
  await dialog.getByRole("button", { name: "Wipe" }).click();
  await expect(dialog.getByRole("slider", { name: "Wipe position" })).toBeVisible();
  await dialog.getByRole("button", { name: "Close ✕" }).click();
  await expect(dialog).toBeHidden();

  // Report the film as the wrong concept: removed now, remembered for this concept.
  await dcmFigure.getByRole("button", { name: "Figure options…" }).click();
  await dcmFigure.getByRole("button", { name: "Report a problem with this figure" }).click();
  await page.getByRole("button", { name: /Wrong topic or mechanism/ }).first().click();
  await expect(page.getByRole("status").filter({ hasText: "Figure removed" })).toBeVisible();
  const stored = await storedFigure(page);
  expect(stored.images).toEqual(["fig_e2e_2"]);
  expect(stored.feedback?.down).toBe(1);
  expect(stored.feedback?.rejectedFor?.length).toBe(1);

  // No Vision model in the test browser: replacement opens Visual Lookup for a manual pick.
  await page.getByRole("button", { name: "Find a better figure" }).click();
  await expect(page.getByRole("button", { name: "Close visual lookup" })).toBeVisible();
  await page.getByRole("button", { name: "Close visual lookup" }).click();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});
