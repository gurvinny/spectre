/**
 * Command Center: the queue layout while detections exist, recent activity and
 * the all-clear card when the window has none, and the swap back.
 * Author: gurvinny
 *
 * The sim sensor produces threats, so the clear state is made by holding
 * threats back at the browser: the stored-threat load is answered empty and
 * threats are stripped from the live WebSocket batches.
 */
import { test, expect, type Page } from "@playwright/test";
import { isMeaningfulError, watchForFaults } from "./helpers";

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

/**
 * Holds every threat back until `release()`; `inject()` pushes one threat to
 * the page as if the sensor sent it. Threats/hour is pinned to 5 so the tile's
 * alert colour is tested against a non-zero count.
 */
async function holdThreats(page: Page) {
  let held = true;
  let toPage: ((msg: string) => void) | null = null;
  await page.route(/\/api\/threats(\?|$)/, (r) => r.fulfill({ json: { threats: [] } }));
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer();
    toPage = (m) => ws.send(m);
    server.onMessage((m) => {
      const d = JSON.parse(String(m));
      if (d.type === "snapshot") d.overview.threats_last_hour = 5;
      if (held && Array.isArray(d.threats)) d.threats = [];
      ws.send(JSON.stringify(d));
    });
  });
  return {
    release: () => { held = false; },
    inject: (title: string, n = 1) => {
      const threats = Array.from({ length: n }, (_, k) => ({
        id: 9000 + k, ts: Date.now() / 1000 - k, rule: "deauth_flood", severity: "high", rank: 2,
        title: k ? `${title} ${k + 1}` : title,
        band: "2.4GHz", bssid: null, ssid: null, src: null, detail: {},
      }));
      toPage?.(JSON.stringify({ type: "batch", frames: [], threats, fps: 0 }));
    },
  };
}

const threatsPerHour = (page: Page) =>
  page.getByRole("region", { name: "Key metrics" }).locator("div").filter({ hasText: "Threats / hour" })
    .locator("span.font-display");

test("threat state shows the queue", async ({ page }) => {
  const faults = watchForFaults(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  // The sim raises its first threats within seconds of a fresh start.
  await expect(page.locator("#cc-queue")).toBeVisible({ timeout: 45_000 });
  await expect(page.locator("#cc-activity")).toHaveCount(0);
  expect(faults.pageErrors, "uncaught exceptions").toEqual([]);
  expect(faults.consoleErrors.filter(isMeaningfulError), "console errors").toEqual([]);
});

test("clear state shows activity and the all-clear card", async ({ page }) => {
  const faults = watchForFaults(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await holdThreats(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });

  await expect(page.locator("#cc-activity")).toBeVisible();
  await expect(page.locator("#cc-airspace")).toBeVisible();
  await expect(page.locator("#cc-queue")).toHaveCount(0);

  // A count from earlier in the hour is shown, but not as an alert.
  await expect(threatsPerHour(page)).toHaveText("5");
  await expect(threatsPerHour(page)).not.toHaveClass(/text-high/);

  // Nothing clips at the smallest desktop: the card ends inside the viewport,
  // its content fits its box, and its action has moved into the head.
  const card = page.locator("section[aria-labelledby='cc-airspace']");
  const box = await card.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y + box!.height).toBeLessThanOrEqual(720);
  const fits = await card.evaluate((el) => el.scrollHeight <= el.clientHeight);
  expect(fits, "all-clear card content overflows its box").toBe(true);
  await expect(card.getByRole("link", { name: "New devices" })).toBeVisible();
  expect(faults.pageErrors, "uncaught exceptions").toEqual([]);
  expect(faults.consoleErrors.filter(isMeaningfulError), "console errors").toEqual([]);
});

test("queue returns when a threat arrives", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const hold = await holdThreats(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#cc-airspace")).toBeVisible();

  hold.release();
  hold.inject("E2E injected detection");

  await expect(page.locator("#cc-queue")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#cc-airspace")).toHaveCount(0);
  await expect(page.locator("section[aria-labelledby='cc-selected']")).toContainText("E2E injected detection");
});

test("queue fills its rows after starting clear", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const hold = await holdThreats(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#cc-airspace")).toBeVisible();

  hold.inject("E2E burst", 6);
  await expect(page.locator("#cc-queue")).toBeVisible({ timeout: 15_000 });
  // The queue measures its own panel once it mounts, so more than one row shows.
  const rows = page.locator("section[aria-labelledby='cc-queue'] tbody tr");
  await expect.poll(() => rows.count(), { timeout: 5_000 }).toBeGreaterThanOrEqual(3);
});

test("severity filter does not hide the queue", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const hold = await holdThreats(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#cc-airspace")).toBeVisible();
  hold.inject("E2E high detection"); // the only detection is high

  await expect(page.locator("#cc-queue")).toBeVisible({ timeout: 15_000 });
  await page.getByLabel("Severity").selectOption("low");

  await expect(page.locator("#cc-queue")).toBeVisible();
  await expect(page.locator("#cc-activity")).toHaveCount(0);
  await expect(page.getByText("No detections match this severity.").first()).toBeVisible();
});
