/**
 * Browser QA: the app shell. Theme persistence and legacy-skin migration, the
 * narrow-screen header, tab bar and menu drawer, and focus return from overlays.
 * Author: gurvinny
 */
import { test, expect, type Page } from "@playwright/test";
import { putSettings, wazuhToClosedPort } from "./helpers";

const PASSWORD = "ci-browser-qa-password";

test.beforeEach(async ({ context }) => {
  const api = process.env.NEXT_PUBLIC_API_BASE || "http://127.0.0.1:8100";
  const res = await context.request.post(`${api}/api/setup`, {
    data: { password: PASSWORD },
    failOnStatusCode: false,
  });
  if (res.status() === 409) {
    await context.request.post(`${api}/api/login`, { data: { password: PASSWORD } });
  }
});

const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme);
const stored = (page: Page) => page.evaluate(() => localStorage.getItem("spectre-theme"));

test("the theme choice in Settings persists across a reload", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/settings#appearance");
  const group = page.getByRole("radiogroup", { name: "Theme" });
  await expect(group).toBeVisible();
  const before = await theme(page);
  await group.getByRole("radio", { checked: false }).click();
  const after = await theme(page);
  expect(after).not.toBe(before);
  expect(await stored(page)).toBe(after);
  await page.reload();
  expect(await theme(page)).toBe(after);
});

test("a retired skin id loads as Dark on a pure black canvas", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("spectre-theme", "amber"));
  await page.reload();
  expect(await theme(page)).toBe("dark");
  expect(await stored(page)).toBe("dark");
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).toBe("rgb(0, 0, 0)");
});

test("the narrow header fits at 320px", async ({ page, context }) => {
  // The widest Wazuh state: forwarding to a target that refuses.
  await wazuhToClosedPort(context.request);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/");
  await expect(page.getByTestId("wazuh-pill").filter({ visible: true })).toHaveAccessibleName("Wazuh forwarding: error", { timeout: 30_000 });
  const header = page.locator("header", { has: page.getByRole("button", { name: "Search" }) });
  await expect(header).toBeVisible();
  const overflow = await header.evaluate((h) => {
    const r = h.getBoundingClientRect();
    return [...h.querySelectorAll("a,button,[role=status]")].some(
      (el) => el.getBoundingClientRect().right > r.right + 0.5,
    );
  });
  expect(overflow, "a header control spills past the viewport").toBe(false);
  await expect(header.getByRole("status"), "the link state stays visible").toBeVisible();
  await expect(page.getByTestId("wazuh-pill").filter({ visible: true }), "the Wazuh state stays visible").toBeVisible();
  await putSettings(context.request, { wazuh_enabled: false });
});

test("the narrow header fits at 320px while the link is down or relinking", async ({ page }) => {
  // No stream: the link pill cycles LINK DOWN and LINKING, its widest labels.
  await page.routeWebSocket(/\/ws/, (ws) => ws.close());
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/");
  const header = page.locator("header", { has: page.getByRole("button", { name: "Search" }) });
  const seen = new Set<string>();
  for (let i = 0; i < 20; i += 1) {
    const r = await header.evaluate((h) => {
      const box = h.getBoundingClientRect();
      return {
        label: h.querySelector("[role=status]")?.textContent ?? "",
        spill: [...h.querySelectorAll("a,button,[role=status]")].some(
          (el) => el.getBoundingClientRect().right > box.right + 0.5),
      };
    });
    seen.add(r.label);
    expect(r.spill, `a header control spills past the viewport while "${r.label}"`).toBe(false);
    await page.waitForTimeout(250);
  }
  expect([...seen].some((l) => /DOWN/.test(l)), `saw ${[...seen]}`).toBe(true);
});

test("the menu drawer traps focus, closes on Esc and hands focus back", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const menuTab = page.getByRole("navigation", { name: "Tabs" }).getByRole("button", { name: "Menu" });
  await menuTab.click();
  const drawer = page.getByRole("dialog", { name: "Menu" });
  await expect(drawer).toBeVisible();
  await expect(menuTab).toHaveAttribute("aria-expanded", "true");

  // Tab never leaves the drawer.
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press("Tab");
    expect(await drawer.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  }

  await expect(page.getByRole("navigation", { name: "Tabs" })).toHaveAttribute("inert", "");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(menuTab).toBeFocused();
});

test("choosing a view in the drawer navigates and closes it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("navigation", { name: "Tabs" }).getByRole("button", { name: "Menu" }).click();
  await page.getByRole("dialog", { name: "Menu" }).getByRole("link", { name: "Inventory" }).click();
  await expect(page).toHaveURL(/\/inventory$/);
  await expect(page.getByRole("dialog", { name: "Menu" })).toBeHidden();
});

test("closing search with Esc returns focus to the search button", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const search = page.getByRole("navigation", { name: "Primary" }).locator("..").getByRole("button", { name: /Search/ });
  await search.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(search).toBeFocused();
});

test("the header search box shows its full label when wide and a short one at 1280", async ({ page }) => {
  const full = "Search devices, networks, detections, or paste MACs";
  const header = page.getByRole("navigation", { name: "Primary" }).locator("..");
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/");
  await expect(header.getByText(full)).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(header.getByText(full)).toBeHidden();
  await expect(header.getByText("Search", { exact: true })).toBeVisible();
  await expect(header.getByRole("link", { name: "Settings" })).toBeInViewport({ ratio: 1 });
});
