import { expect, test, type Page } from "@playwright/test";

// A saved DKA case (same shape as the unit-test fixture), so the workspace can be driven without an AI key.
const truth = {
  title: "DKA with Hypokalemia Risk",
  setting: "Emergency Department",
  handoff: "26F with T1DM brought in with vomiting, polyuria, and abdominal pain.",
  chiefComplaint: "Vomiting and abdominal pain",
  age: 26,
  sex: "F",
  vitals: { hr: 122, bp: "94/60", rr: 26, spo2: 98, temp: 37.2, gcs: 15 },
  history: [{ topic: "Meds", answer: "I missed my Lantus yesterday because I was vomiting." }],
  pmh: ["Type 1 diabetes mellitus"],
  meds: ["Insulin glargine (Lantus) 22 units SC nightly", "Ramipril 5 mg PO daily", "Metformin 500 mg PO BID"],
  allergies: ["NKDA"],
  social: "Non-smoker",
  exam: [{ system: "Abdomen", finding: "Diffuse mild tenderness, no guarding." }],
  results: [{ order: "VBG / ABG", result: "pH 7.12, HCO3 9 mEq/L, Glucose 520 mg/dL, K+ 3.6 mEq/L", abnormal: true }],
  diagnosis: "Diabetic ketoacidosis",
  ddx: { likely: ["Diabetic ketoacidosis"], mustNotMiss: ["Acute pancreatitis"], mimics: ["Gastroenteritis"] },
  keyActions: ["IV crystalloid bolus", "Start insulin infusion"],
  dangerousActions: ["Start insulin without potassium replacement"],
  clock: [],
};

async function openCase(page: Page) {
  await page.goto("/ward/");
  // Wait until the app has created its database (its first open runs the upgrade that adds the stores).
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const req = indexedDB.open("fa-step1-qbank");
            req.onsuccess = () => {
              const ok = req.result.objectStoreNames.contains("wardEncounters");
              req.result.close();
              resolve(ok);
            };
            req.onerror = () => resolve(false);
          }),
      ),
    )
    .toBe(true);
  await page.evaluate(async (t) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("fa-step1-qbank");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const now = Date.now();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("wardEncounters", "readwrite");
      tx.objectStore("wardEncounters").put({
        id: "ward_e2e_1",
        mode: "disclosure",
        topic: "Diabetic ketoacidosis",
        system: "Endocrine",
        exam: "step1",
        status: "active",
        truth: t,
        clockMin: 0,
        turns: [{ id: "t0", atMin: 0, kind: "system", input: "Page", reply: t.handoff }],
        orders: [],
        revealedVitals: t.vitals,
        vitalsLog: [],
        medRec: [],
        createdAt: now,
        updatedAt: now,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, truth);
  await page.goto("/ward/?id=ward_e2e_1");
  await expect(page.getByRole("navigation", { name: "Encounter workflow steps" })).toBeVisible();
}

// The parts of a Ward case that need no AI: warm-up, examining, the pre-test gate, ordering, med reconciliation, time.
test("ward encounter without AI: warm-up, exam, gated orders, med rec and clock", async ({ page }) => {
  await openCase(page);

  // Triage warm-up: lock one opening question.
  await page.getByRole("button", { name: "Start 30s timer" }).click();
  await page.getByPlaceholder(/Opening question #1/).fill("When did the vomiting start?");
  await page.getByRole("button", { name: "Lock my top 3 (compare at debrief)" }).click();
  await expect(page.getByRole("button", { name: "Start 30s timer" })).toHaveCount(0);

  // Examining uses the case's own findings.
  await page.getByRole("button", { name: /^2\. Examine/ }).click();
  await page.getByRole("button", { name: "Abdomen", exact: true }).click();
  await expect(page.getByText("Diffuse mild tenderness, no guarding.").first()).toBeVisible();

  // Orders unlock after the pre-test differential; a VBG is then pending.
  await page.getByRole("button", { name: /^3\. Order Tests/ }).click();
  await page.getByPlaceholder("#1 Leading diagnosis").fill("DKA");
  await page.getByPlaceholder("⚑ Top must-not-miss").fill("Pancreatitis");
  await page.getByPlaceholder("Closest mimic").fill("Gastroenteritis");
  await page.getByRole("button", { name: "Lock Pre-Test DDx & Unlock Orders" }).click();
  await page.getByPlaceholder("Search orders, or type any test and press Enter").fill("VBG / ABG");
  await page.getByPlaceholder("Search orders, or type any test and press Enter").press("Enter");
  await expect(page.getByText(/1 pending/)).toBeVisible();

  // Home medication reconciliation: hold metformin.
  await page.getByRole("button", { name: /^4\. Treat & Meds/ }).click();
  const metformin = page.locator("li, div").filter({ hasText: /^Metformin 500 mg PO BID/ }).last();
  await metformin.getByRole("button", { name: "Hold", exact: true }).click();
  await expect(metformin.getByRole("button", { name: "Hold", exact: true })).toHaveAttribute("aria-pressed", "true");

  // Time passes on the clock bar.
  await page.getByRole("button", { name: "+15m" }).click();
  await expect(page.getByText(/\+1[5-9] min ·|\+[2-9]\d min ·/)).toBeVisible();
});
