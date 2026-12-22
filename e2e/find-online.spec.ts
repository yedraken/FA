import { expect, test } from "@playwright/test";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const cors = { "access-control-allow-origin": "*" };

// Find Online: best match first, one tap per category, more on request, and a saved picture stays saved.
test("find online: search, narrow to radiology, show more and save", async ({ page }) => {
  const film = (id: number, index: number, title: string, topics: string) => ({
    pageid: id,
    index,
    title: `File:${title}.jpg`,
    imageinfo: [{ url: `https://upload.wikimedia.org/${id}.jpg`, thumburl: `https://upload.wikimedia.org/${id}.jpg`, descriptionurl: `https://commons.wikimedia.org/wiki/File:${id}`, width: 900, height: 700, mime: "image/jpeg", extmetadata: { Categories: { value: topics }, LicenseShortName: { value: "CC BY 4.0" } } }],
  });
  const letters = "abcdefghijklmnopqrstuvwxyz";
  const files = [film(9000, 1, "Pneumothorax CT", "CT images of pneumothorax"), film(2, 2, "Pneumothorax drawing", "English-language SVG diagrams"), film(1, 60, "Broken pneumothorax film", "X-rays of pneumothorax"), ...[...letters].map((l, i) => film(100 + i, 3 + i, `Pneumothorax film ${l}`, "X-rays of pneumothorax"))];
  await page.route("https://commons.wikimedia.org/**", (r) => r.fulfill({ headers: cors, json: { query: { pages: Object.fromEntries(files.map((f) => [f.pageid, f])) } } }));
  await page.route("https://en.wikipedia.org/**", (r) => r.fulfill({ headers: cors, json: { query: { search: [] } } }));
  await page.route("https://api.wellcomecollection.org/**", (r) => r.fulfill({ headers: cors, json: { results: [] } }));
  await page.route("https://openi.nlm.nih.gov/**", (r) => r.abort());
  await page.route("https://upload.wikimedia.org/**", (r) => (r.request().url().endsWith("/1.jpg") ? r.abort() : r.fulfill({ headers: cors, contentType: "image/png", body: PNG })));

  await page.goto("/media/?tab=online");
  await page.getByPlaceholder(/Search e\.g\. 'nephron'/).fill("pneumothorax");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const results = page.getByLabel("Online images");
  await expect(results.getByRole("article").first()).toContainText("Pneumothorax CT");
  await expect(results.getByRole("article")).toHaveCount(24);
  await expect(results).toContainText("Pneumothorax drawing");

  await page.getByRole("button", { name: "Radiology", exact: true }).click();
  await expect(results).not.toContainText("Pneumothorax drawing");
  await page.getByRole("button", { name: /^Show more/ }).click();
  // The last one doesn't load, so it goes instead of leaving a gap.
  await expect(results.getByRole("article")).toHaveCount(27);

  const first = results.getByRole("article").first();
  await first.getByRole("button", { name: "Save to Reservoir" }).click();
  await expect(first.getByRole("button", { name: "✓ In Reservoir" })).toBeDisabled();
});
