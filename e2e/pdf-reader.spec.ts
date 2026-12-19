import { expect, test } from "@playwright/test";

/** A small text PDF (one line of Helvetica per page), built by hand so the test needs no fixture file. */
function textPdf(pages: string[]): Buffer {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body) && objects.length;
  const catalog = add("<< /Type /Catalog /Pages 2 0 R >>");
  add("PAGES");
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const kids: number[] = [];
  for (const text of pages) {
    const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

// Open a PDF, move between pages, read the page text, search and select, and use the full-screen reader.
test("pdf reader navigation, page text, search, selection and full-screen view", async ({ page }) => {
  await page.goto("/pdf/");
  await page.locator('input[type="file"]').setInputFiles({
    name: "Reader fixture.pdf",
    mimeType: "application/pdf",
    buffer: textPdf(["Cardiology overview of heart failure", "Renal physiology and the nephron", "Pulmonary embolism workup"]),
  });
  await expect(page.getByText(/3 pages ·/).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/PDF p\. 1 \/ 3/)).toBeVisible();

  // Page navigation.
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText(/PDF p\. 2 \/ 3/)).toBeVisible();

  // Page text follows the current page.
  await page.getByRole("button", { name: "Show text" }).click();
  await expect(page.locator("pre", { hasText: "Renal physiology and the nephron" })).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.locator("pre", { hasText: "Pulmonary embolism workup" })).toBeVisible();
  await page.getByRole("button", { name: "Hide text" }).click();

  // Search finds the nephron page; its hits can be selected and sent on. (No outline, so Search is already open.)
  await page.getByPlaceholder(/avidin/).fill("nephron");
  await page.getByPlaceholder(/avidin/).press("Enter");
  await expect(page.getByRole("button", { name: "Search (1)", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Select all hits" }).click();
  await expect(page.getByText("Selected pages (1)")).toBeVisible();

  // Full-screen reader opens, turns pages with the arrow keys and closes with Escape.
  await page.getByRole("button", { name: "Expand", exact: true }).click();
  const reader = page.getByRole("dialog");
  await expect(reader).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByText(/PDF p\. 2 \/ 3/).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(reader).toHaveCount(0);
});
