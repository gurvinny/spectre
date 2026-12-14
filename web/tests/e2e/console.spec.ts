/**
 * Browser QA — every route mounts against a live sensor.
 * Author: gurvinny
 *
 * The sensor runs in simulator mode, so this exercises the real ingest,
 * detection and API path rather than fixtures.
 */
import { test, expect } from "@playwright/test";
import { watchForFaults, isMeaningfulError } from "./helpers";

const PASSWORD = "ci-browser-qa-password";

/** First run shows the setup wizard; complete it once per worker. */
test.beforeEach(async ({ page, context }) => {
  const api = process.env.NEXT_PUBLIC_API_BASE || "http://127.0.0.1:8100";
  // Drive setup through the API so each spec starts authenticated. 409 means
  // a previous test already completed it, in which case log in instead.
  const res = await context.request.post(`${api}/api/setup`, {
    data: { password: PASSWORD },
    failOnStatusCode: false,
  });
  if (res.status() === 409) {
    await context.request.post(`${api}/api/login`, { data: { password: PASSWORD } });
  }
  await page.goto("/", { waitUntil: "domcontentloaded" });
});

const ROUTES = ["/", "/spectrum", "/live", "/inventory", "/threats", "/boards", "/settings", "/battlespace"];

for (const route of ROUTES) {
  test(`route ${route} mounts without errors`, async ({ page }) => {
    const faults = watchForFaults(page);

    await page.goto(route, { waitUntil: "networkidle" });
    await expect(page.locator("body")).toBeVisible();

    // The auth gate must have resolved to the app shell, not the boot,
    // offline, setup or login screens.
    await expect(page.locator("main, [role='main'], canvas").first()).toBeVisible();

    expect(faults.pageErrors, `uncaught exceptions on ${route}`).toEqual([]);
    expect(
      faults.consoleErrors.filter(isMeaningfulError),
      `console errors on ${route}`,
    ).toEqual([]);
  });
}

// The console errors above include CSP refusals, so a policy too tight for a
// route fails that route. This checks the policy is actually served.
test("every route is served with the CSP and hardening headers", async ({ request }) => {
  for (const route of ROUTES) {
    const res = await request.get(route);
    const h = res.headers();
    const csp = h["content-security-policy"] ?? "";
    expect(csp, route).toContain("frame-ancestors 'none'");
    expect(csp, route).toContain("object-src 'none'");
    expect(csp, route).not.toContain("unsafe-eval");
    const api = new URL(process.env.NEXT_PUBLIC_API_BASE || "http://127.0.0.1:8100");
    expect(csp, route).toContain(`connect-src 'self' ${api.origin} ws://${api.host}`);
    expect(h["x-content-type-options"], route).toBe("nosniff");
    expect(h["x-frame-options"], route).toBe("DENY");
    expect(h["referrer-policy"], route).toBe("no-referrer");
    expect(h["x-powered-by"], route).toBeUndefined();
  }
});

test("a page load shows the threats stored before it", async ({ page, context }) => {
  const api = process.env.NEXT_PUBLIC_API_BASE || "http://127.0.0.1:8100";
  // Wait for the simulator's detections to reach the store.
  let stored = 0;
  await expect.poll(async () => {
    const r = await (await context.request.get(`${api}/api/threats?limit=120`)).json();
    stored = r.threats.length;
    return stored;
  }, { timeout: 90_000 }).toBeGreaterThanOrEqual(3);

  await page.reload({ waitUntil: "domcontentloaded" });
  // Loaded from the store on connect, not only what is pushed after it.
  const pill = page.getByText(/^\d+ recent detections?$/);
  await expect.poll(async () => parseInt((await pill.textContent()) ?? "0", 10),
    { timeout: 5_000 }).toBeGreaterThanOrEqual(stored);
});
