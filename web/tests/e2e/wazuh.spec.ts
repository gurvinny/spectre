/**
 * Browser QA: the Wazuh half of the top-bar capsule against the real sensor
 * forwarding to loopback UDP targets: disabled, sending to a listener, and a
 * target that refuses (ICMP port unreachable).
 * Author: gurvinny
 */
import { test, expect } from "@playwright/test";
import { putSettings, udpListener, wazuhToClosedPort, SENSOR_API } from "./helpers";

const PASSWORD = "ci-browser-qa-password";
// The sensor sends a summary every SUMMARY_INTERVAL_SECONDS (5 s in CI); an
// error needs two sends, and the console polls the overview every 4 s.
const SEND_WAIT = { timeout: 30_000 };

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ context }) => {
  const res = await context.request.post(`${SENSOR_API}/api/setup`, {
    data: { password: PASSWORD },
    failOnStatusCode: false,
  });
  if (res.status() === 409) {
    await context.request.post(`${SENSOR_API}/api/login`, { data: { password: PASSWORD } });
  }
});

test.afterEach(async ({ context }) => {
  // A test may have ended the session; sign in again before restoring.
  await context.request.post(`${SENSOR_API}/api/login`, { data: { password: PASSWORD } });
  await putSettings(context.request, { wazuh_enabled: false });
});

test("capsule reads OFF when forwarding is disabled", async ({ page, context }) => {
  await putSettings(context.request, { wazuh_enabled: false });
  await page.goto("/");
  const pill = page.getByTestId("wazuh-pill").filter({ visible: true });
  await expect(pill).toHaveAccessibleName("Wazuh forwarding: off");
  await expect(pill).toHaveText("WAZUH OFF", { useInnerText: true });
});

test("capsule reads WAZUH when a listener receives frames", async ({ page, context }) => {
  const sink = await udpListener();
  try {
    await putSettings(context.request, {
      wazuh_enabled: true, wazuh_host: "127.0.0.1", wazuh_port: sink.port, wazuh_proto: "udp",
    });
    await page.goto("/");
    const pill = page.getByTestId("wazuh-pill").filter({ visible: true });
    await expect(pill).toHaveAccessibleName("Wazuh forwarding: sending", SEND_WAIT);
    await expect.poll(sink.received, SEND_WAIT).toBeGreaterThan(0);
    await expect(pill).toHaveText("WAZUH", { useInnerText: true });
    await pill.hover();
    const tip = page.getByTestId("wazuh-tooltip").filter({ visible: true });
    await expect(tip).toBeVisible();
    await expect(tip).toContainText(`127.0.0.1:${sink.port}/udp`);
    await expect(tip).toContainText("Delivery to Wazuh is not confirmed");
  } finally {
    await sink.close();
  }
});

test("capsule reads ERROR when the target refuses", async ({ page, context }) => {
  await wazuhToClosedPort(context.request);
  await page.goto("/");
  const pill = page.getByTestId("wazuh-pill").filter({ visible: true });
  await expect(pill).toHaveAccessibleName("Wazuh forwarding: error", SEND_WAIT);
  await expect(pill).toHaveText("WAZUH ERROR", { useInnerText: true });
  // It holds: a refusing target must not flap back to "sending" between sends.
  // 13 s spans at least two 5 s sends and three 4 s overview polls.
  const seen = new Set<string | null>();
  for (let i = 0; i < 26; i += 1) {
    seen.add(await pill.getAttribute("aria-label"));
    await page.waitForTimeout(500);
  }
  expect([...seen]).toEqual(["Wazuh forwarding: error"]);
  await pill.hover();
  await expect(page.getByTestId("wazuh-tooltip").filter({ visible: true })).toContainText("Refused: nothing listening on that port");
  await pill.click();
  await expect(page).toHaveURL(/\/settings#wazuh$/);
  await expect(page.getByTestId("wazuh-status")).toContainText("Error");
});

test("capsule reads unknown when the session ends while the page stays open", async ({ page, context }) => {
  await putSettings(context.request, { wazuh_enabled: false });
  await page.goto("/");
  const pill = page.getByTestId("wazuh-pill").filter({ visible: true });
  await expect(pill).toHaveAccessibleName("Wazuh forwarding: off");
  // The socket stays open, but every overview poll now gets 401.
  await context.request.post(`${SENSOR_API}/api/logout`);
  await expect(pill).toHaveAccessibleName("Wazuh forwarding: unknown", SEND_WAIT);
  await pill.hover();
  await expect(page.getByTestId("wazuh-tooltip").filter({ visible: true })).toContainText("Unknown while the link is down");
});

test("the desktop header fits with Wazuh in error: nav whole, gear on screen", async ({ page, context }) => {
  await wazuhToClosedPort(context.request);
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    const pill = page.getByTestId("wazuh-pill").filter({ visible: true });
    await expect(pill).toHaveAccessibleName("Wazuh forwarding: error", SEND_WAIT);
    const clipped = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Primary"]');
      const capsule = document.querySelector('[data-testid="wazuh-pill"]')?.parentElement;
      if (!nav || !capsule) return ["header parts missing"];
      const capLeft = capsule.getBoundingClientRect().left;
      return [...nav.querySelectorAll("a")]
        .filter((a) => a.scrollWidth > a.clientWidth + 0.5 || a.getBoundingClientRect().right > capLeft + 0.5)
        .map((a) => a.textContent);
    });
    expect(clipped, "nav labels cut off or under the capsule").toEqual([]);
    const spill = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      width: window.innerWidth,
      gearRight: document.querySelector('header a[aria-label="Settings"]')?.getBoundingClientRect().right ?? Infinity,
    }));
    expect(spill.scroll, "the page scrolls sideways").toBeLessThanOrEqual(spill.width);
    expect(spill.gearRight, `the Settings gear is past the right edge at ${width}`).toBeLessThanOrEqual(spill.width);
  }
});
