/**
 * Inventory tables: the sticky column header sits flush with the top of the
 * scrolling body, so rows never show above it while scrolling.
 * Author: gurvinny
 */
import { test, expect } from "@playwright/test";

const PASSWORD = "ci-browser-qa-password";
const API = process.env.NEXT_PUBLIC_API_BASE || "http://127.0.0.1:8100";

test.beforeEach(async ({ context }) => {
  const res = await context.request.post(`${API}/api/setup`, {
    data: { password: PASSWORD },
    failOnStatusCode: false,
  });
  if (res.status() === 409) {
    await context.request.post(`${API}/api/login`, { data: { password: PASSWORD } });
  }
});

for (const size of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }]) {
  test(`table header is flush with its scroll box at ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/inventory", { waitUntil: "domcontentloaded" });
    const th = page.locator("table.data-table:visible thead th").first();
    await expect(th).toBeVisible();
    const gap = await th.evaluate((el) => {
      let box: HTMLElement | null = el.parentElement;
      while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
      if (!box) return Number.NaN;
      return el.getBoundingClientRect().top - box.getBoundingClientRect().top;
    });
    expect(gap, "space above the sticky header where rows would show").toBeLessThanOrEqual(1);
  });
}
