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
