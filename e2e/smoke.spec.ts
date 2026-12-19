import { expect, test } from "@playwright/test";

// Every exported route must load without errors, never scroll sideways, and (on phones) keep every control
// at least 24 px, the WCAG 2.2 minimum target size.
const ROUTES = ["/", "/blocks/", "/create/", "/exam/", "/focus/", "/import/", "/library/", "/media/", "/notes/", "/pdf/", "/quick/", "/recall/", "/report/", "/review/", "/settings/", "/stats/", "/sync/", "/ward/"];

for (const route of ROUTES) {
  test(`${route} loads cleanly`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`console: ${m.text()}`);
    });
    await page.goto(route, { waitUntil: "networkidle" });
    await page.waitForTimeout(400);
    expect(errors, errors.join("\n")).toEqual([]);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, "horizontal overflow in px").toBeLessThanOrEqual(1);

    if (info.project.name === "android-phone") {
      const small = await page.evaluate(() => {
        const ok = (r: DOMRect) => r.width >= 23.5 && r.height >= 23.5;
        return [...document.querySelectorAll<HTMLElement>("button, select, input[type=checkbox], input[type=radio], [role=button]")]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height || getComputedStyle(el).visibility === "hidden" || ok(r)) return false;
            // A small box inside a larger clickable row (label or button) is fine: the row is the target.
            const host = el.parentElement?.closest("label, button, [role=button]");
            return !(host && ok(host.getBoundingClientRect()));
          })
          .map((el) => {
            const r = el.getBoundingClientRect();
            return `${(el.textContent || el.getAttribute("aria-label") || el.tagName).trim().slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`;
          });
      });
      expect(small, `touch targets under 24 px:\n${small.join("\n")}`).toEqual([]);
    }
  });
}
