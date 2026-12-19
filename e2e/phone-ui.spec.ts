import { expect, test, type Page } from "@playwright/test";

/** A small text PDF with a title and several lines per page. */
function textPdf(pages: string[][]): Buffer {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body) && objects.length;
  const catalog = add("<< /Type /Catalog /Pages 2 0 R >>");
  add("PAGES");
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const kids: number[] = [];
  for (const lines of pages) {
    const stream = lines.map((l, i) => `BT /F1 ${i ? 11 : 20} Tf 60 ${730 - i * 18} Td (${l}) Tj ET`).join(" ");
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

const lines = [
  "Renal - The nephron",
  "Avidin in raw egg whites binds biotin and causes biotin deficiency.",
  "Renal artery stenosis activates renin release and secondary hyperaldosteronism.",
  "Causes include diuretics, vomiting, diarrhea, hyperaldosteronism, and insulin therapy.",
  "Hypokalemia presents with muscle weakness, cramps, and flattened T waves.",
];

async function openDemoExam(page: Page) {
  await page.goto("/", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Try demo" }).first().click();
  const group = page.getByRole("radiogroup", { name: "Answer choices" }).first();
  await expect(group).toBeVisible({ timeout: 15_000 });
  return group;
}

test("exam answers: tap selects on phones, click crosses out with a mouse", async ({ page }, info) => {
  const group = await openDemoExam(page);
  const text = group.getByRole("button").nth(1);
  const radio = group.getByRole("radio").nth(1);
  if (info.project.name === "android-phone") {
    await text.tap();
    await expect(radio).toBeChecked();
    await expect(text).not.toHaveClass(/struck/);
    await expect(page.getByText("Tap an answer to choose it · long-press to cross it out")).toBeVisible();
    // Long press crosses out
    const box = (await group.getByRole("button").nth(2).boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const pt = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt] });
    await page.waitForTimeout(700);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(group.getByRole("button").nth(2)).toHaveClass(/struck/);
    await expect(group.getByRole("radio").nth(2)).not.toBeChecked();
    // The radio itself is a comfortable size
    const r = (await radio.boundingBox())!;
    expect(r.width).toBeGreaterThanOrEqual(23);
  } else {
    await text.click();
    await expect(text).toHaveClass(/struck/);
    await expect(radio).not.toBeChecked();
  }
});

test("exam tools are all reachable on the screen", async ({ page }, info) => {
  await openDemoExam(page);
  const vw = page.viewportSize()!.width;
  for (const name of ["Lab Values", "Calculator"]) {
    const box = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
    expect(box.x + box.width, `${name} is on screen`).toBeLessThanOrEqual(vw);
  }
  if (info.project.name === "android-phone") {
    // "More" sits fully beside the clock, not under it
    const moreBox = (await page.getByRole("button", { name: "More tools" }).boundingBox())!;
    const clockBox = (await page.locator("header .font-mono").first().boundingBox())!;
    expect(moreBox.x + moreBox.width).toBeLessThanOrEqual(clockBox.x + 1);
    await page.getByRole("button", { name: "More tools" }).click();
    const menu = page.getByRole("menu", { name: "More tools" });
    await expect(menu.getByRole("button", { name: "Larger text" })).toBeVisible();
    await expect(menu.getByRole("combobox")).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: /Visuals/ })).toBeVisible();
    await page.getByRole("button", { name: "Close menu" }).click();
    await expect(menu).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Lab Values", exact: true }).click();
  await expect(page.getByRole("button", { name: "Close lab values" })).toBeVisible();
});

test("pdf on a phone: page first, one-line highlights, pinch to zoom", async ({ page }, info) => {
  test.skip(info.project.name !== "android-phone", "phone layout");
  await page.goto("/pdf/");
  await page.locator('input[type="file"]').setInputFiles({ name: "Phone fixture.pdf", mimeType: "application/pdf", buffer: textPdf([lines, lines]) });
  const pageBox = page.locator("[data-page='1']");
  await expect(pageBox).toBeVisible({ timeout: 20_000 });

  // The page comes before the chapters/search sidebar and the PC-only engine panel is hidden
  const pageTop = (await pageBox.boundingBox())!.y;
  const sidebarTop = (await page.getByLabel("Reading progress").boundingBox())!.y;
  expect(pageTop).toBeLessThan(sidebarTop);
  await expect(page.getByText("Fast PDF Engine (Xberg)")).toHaveCount(0);

  // A one-line selection makes a one-line highlight (touch min-height doesn't stretch it)
  const span = page.locator(".textLayer span", { hasText: "Renal artery stenosis" }).first();
  await expect(span).toBeAttached();
  const lineH = (await span.boundingBox())!.height;
  await span.evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    const s = document.getSelection()!;
    s.removeAllRanges();
    s.addRange(r);
  });
  // The action bubble stays inside the page
  const bubble = (await page.getByRole("toolbar", { name: "Selected text" }).boundingBox())!;
  const pb = (await pageBox.boundingBox())!;
  expect(bubble.x).toBeGreaterThanOrEqual(pb.x);
  expect(bubble.x + bubble.width).toBeLessThanOrEqual(pb.x + pb.width + 1);
  await page.getByRole("toolbar", { name: "Selected text" }).getByRole("button", { name: "Highlight" }).click();
  const hl = page.getByRole("button", { name: /^Highlight: Renal artery stenosis/ }).first();
  await expect(hl).toBeVisible();
  expect((await hl.boundingBox())!.height).toBeLessThan(lineH * 1.8);

  // Pinch out with two fingers: the zoom goes up
  const box = (await pageBox.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + Math.min(box.height / 2, 200);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove", d: number) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }] });
  await touch("touchStart", 30);
  for (let d = 40; d <= 90; d += 10) await touch("touchMove", d);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect.poll(async () => Number((await page.getByRole("button", { name: /^\d+%$/ }).first().textContent())?.replace("%", ""))).toBeGreaterThan(200);
  await expect(page.getByText("Could not render page")).toHaveCount(0);

  // The zoom is remembered on this device
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.getByRole("button", { name: /^\d+%$/ }).first()).not.toHaveText("100%", { timeout: 20_000 });
});

test("focus page without a topic explains what to do", async ({ page }) => {
  await page.goto("/focus/", { waitUntil: "networkidle" });
  await expect(page.getByRole("alert").filter({ hasText: "Choose a topic to practise" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to Stats" })).toBeVisible();
});

test("full-screen reader on a phone: continuous scroll, trimmed margins, one-row header", async ({ page }, info) => {
  test.skip(info.project.name !== "android-phone", "phone layout");
  const book = Array.from({ length: 8 }, (_, i) => [`Chapter ${i + 1} - Topic`, ...lines.slice(1)]);
  await page.goto("/pdf/");
  await page.locator('input[type="file"]').setInputFiles({ name: "Phone book.pdf", mimeType: "application/pdf", buffer: textPdf(book) });
  await expect(page.locator("[data-page='1']")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Expand", exact: true }).click();
  const reader = page.getByRole("dialog");
  await expect(reader.locator("[data-slot='1'] [data-page='1']")).toBeVisible({ timeout: 15_000 });

  // Header fits on one row: Chapters and Exit sit on the same line
  const chapters = (await reader.getByRole("button", { name: "Chapters" }).boundingBox())!;
  const exit = (await reader.getByRole("button", { name: "Exit expanded reader" }).boundingBox())!;
  expect(Math.abs(chapters.y - exit.y)).toBeLessThan(8);

  // More than one page is on screen, stacked
  await expect(reader.locator("[data-slot='2']")).toBeAttached();

  // Margins trimmed: the drawn page is wider than its slot (zoomed to the printed area)
  const slot = reader.locator("[data-slot='1']");
  const slotW = (await slot.boundingBox())!.width;
  await expect.poll(async () => (await slot.locator("[data-page='1']").boundingBox())!.width).toBeGreaterThan(slotW * 1.05);

  // Scrolling moves the current page along
  const slotH = (await slot.boundingBox())!.height;
  await reader.locator("[data-slot='1']").evaluate((el, h) => {
    const scroller = el.closest(".overflow-auto") as HTMLElement;
    scroller.scrollTop = h * 2.6;
  }, slotH);
  await expect(reader.getByText(/p\. 3 \/ 8/)).toBeVisible();

  // Jumping (arrow key) scrolls to the page
  await page.keyboard.press("ArrowRight");
  await expect(reader.getByText(/p\. 4 \/ 8/)).toBeVisible();
  await expect(reader.locator("[data-slot='4'] [data-page='4']")).toBeInViewport();

  // Highlighting text on a page in the stack saves it on that page
  const span = reader.locator("[data-slot='4'] .textLayer span", { hasText: "Renal artery stenosis" }).first();
  await expect(span).toBeAttached();
  await span.evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    const s = document.getSelection()!;
    s.removeAllRanges();
    s.addRange(r);
  });
  await reader.getByRole("toolbar", { name: "Selected text" }).getByRole("button", { name: "Highlight" }).click();
  await expect(reader.locator("[data-slot='4']").getByRole("button", { name: /^Highlight: Renal artery/ })).toBeVisible();

  // Trim margins can be turned off: the page then fits its slot exactly
  await reader.getByRole("button", { name: "Tools", exact: true }).click();
  await reader.getByRole("button", { name: "Trim margins" }).click();
  const slot4 = reader.locator("[data-slot='4']");
  await expect.poll(async () => Math.abs((await slot4.locator("[data-page='4']").boundingBox())!.width - (await slot4.boundingBox())!.width)).toBeLessThan(4);
});
