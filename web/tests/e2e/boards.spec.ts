/**
 * Browser QA — board health panel and board control, against the simulator's
 * two boards. The workflow starts the sensor with SPECTRE_BOARD_CONTROL=true.
 * Author: gurvinny
 */
import { test, expect, type Page } from "@playwright/test";
import { watchForFaults, isMeaningfulError } from "./helpers";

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

const card = (page: Page, id: string) => page.locator(`[data-testid="board-card"][data-board="${id}"]`);

test("both simulated boards report firmware, plan and health", async ({ page }) => {
  const faults = watchForFaults(page);
  await page.goto("/boards", { waitUntil: "networkidle" });

  for (const [id, band] of [["sim-2.4GHz", "2.4GHz"], ["sim-5GHz", "5GHz"]]) {
    const c = card(page, id);
    await expect(c).toBeVisible();
    await expect(c).toContainText(band);
    await expect(c.getByTestId("board-firmware")).toContainText("UART 921600 baud");
    await expect(c.getByTestId("board-status")).toHaveText("live");
    // The simulator streams over a UART, so its link figure is the line load.
    await expect(c.getByTestId("board-link")).toHaveText(/% load$/);
    // Telemetry arrives every 10 s; a loss figure (or a quiet "none") replaces the dash once it has.
    await expect(c.getByTestId("board-loss")).toHaveText(/^(none|\d+\.\d{2}% · .+)$/, { timeout: 30_000 });
    // Simulated boards send only well-formed lines: a healthy zero reads "none".
    await expect(c.getByTestId("board-malformed")).toHaveText("none");
  }
  await expect(page.getByText("Control on")).toBeVisible();

  expect(faults.pageErrors).toEqual([]);
  expect(faults.consoleErrors.filter(isMeaningfulError)).toEqual([]);
});

test("a set command round-trips to the board and back", async ({ page, context }) => {
  await page.goto("/boards", { waitUntil: "networkidle" });
  const c = card(page, "sim-5GHz");

  await c.getByTestId("board-set-dwell").fill("400");
  await c.getByTestId("board-apply").click();
  await expect(c.getByTestId("board-result")).toHaveText("set ok");
  await expect(c).toContainText("400 ms dwell");

  // The audit row and the ack are both in the store.
  const boards = await (await context.request.get(`${API}/api/boards`)).json();
  const b = boards.boards.find((x: { sensor_id: string }) => x.sensor_id === "sim-5GHz");
  expect(b.plan.dwell_ms).toBe(400);
  expect(b.last_cmd.command.dwell_ms).toBe(400);
  expect(b.last_cmd.user).toBe("admin");
  expect(b.last_ack.id).toBe(b.last_cmd.id);

  // Leave the simulator as the other specs expect it.
  await c.getByRole("button", { name: "Defaults" }).click();
  await expect(c.getByTestId("board-result")).toHaveText("reset_config ok");
  await expect(c).toContainText("200 ms dwell");
});

test("an invalid form is refused before anything is sent", async ({ page }) => {
  await page.goto("/boards", { waitUntil: "networkidle" });
  const c = card(page, "sim-2.4GHz");
  let posted = false;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/api/boards/")) posted = true;
  });

  await c.getByTestId("board-set-dwell").fill("10");
  await c.getByTestId("board-apply").click();
  await expect(c.getByTestId("board-result")).toHaveText("dwell must be 50-5000");
  expect(posted).toBe(false);
});

test("the firmware's refusal is shown as a refusal", async ({ page }) => {
  await page.goto("/boards", { waitUntil: "networkidle" });
  const c = card(page, "sim-2.4GHz");
  // Channel 36 passes the console's checks but is not a 2.4 GHz channel.
  await c.getByTestId("board-set-channels").fill("36");
  await c.getByTestId("board-apply").click();
  await expect(c.getByTestId("board-result")).toHaveText("set refused: bad channel");
  await expect(c).toContainText("1-13");
});

/** Rewrites one board in every /api/boards answer before the page sees it. */
async function rewriteBoards(page: Page, edit: (body: { control_enabled: boolean;
  boards: Record<string, unknown>[] }) => void) {
  await page.route("**/api/boards", async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    edit(body);
    await route.fulfill({ response: res, json: body });
  });
}

const boardIn = (body: { boards: Record<string, unknown>[] }, id: string) =>
  body.boards.find((b) => b.sensor_id === id) as Record<string, unknown>;

test("the rate chart draws on the first poll", async ({ page, context }) => {
  // The sensor keeps the readings: once it has a few, a fresh page needs no warm-up.
  await expect.poll(async () => {
    const body = await (await context.request.get(`${API}/api/boards`)).json();
    const b = body.boards.find((x: { sensor_id: string }) => x.sensor_id === "sim-2.4GHz");
    return b?.rx_history?.length ?? 0;
  }, { timeout: 60_000 }).toBeGreaterThanOrEqual(3);

  // Check on the page's FIRST /api/boards answer, before a second poll (5 s) could help.
  const first = page.waitForResponse((r) => r.url().endsWith("/api/boards") && r.request().method() === "GET");
  await page.goto("/boards");
  await first;
  const c = card(page, "sim-2.4GHz");
  await expect.poll(async () => Number(await c.getByTestId("board-chart").getAttribute("data-points")),
    { timeout: 3_000 }).toBeGreaterThanOrEqual(2);
  await expect(c).not.toContainText("waiting for readings");
});

test("a silent board keeps only Reboot", async ({ page }) => {
  await rewriteBoards(page, (body) => {
    boardIn(body, "sim-5GHz").last_seen = Date.now() / 1000 - 600;
  });
  await page.goto("/boards");
  const c = card(page, "sim-5GHz");
  await expect(c.getByTestId("board-status")).toContainText("silent");
  await expect(c.getByTestId("board-reboot")).toBeEnabled();
  await expect(c.getByTestId("board-apply")).toBeDisabled();
  await expect(c.getByTestId("board-get-config")).toBeDisabled();
  await expect(c.getByTestId("board-set-dwell")).toBeDisabled();
  await expect(c.getByTestId("board-result")).toHaveText("Board not reporting: only Reboot is available");
  await expect(c).toContainText("No data");
});

test("a live board with a frozen counter says not capturing", async ({ page }) => {
  await rewriteBoards(page, (body) => {
    const t = Date.now() / 1000;
    boardIn(body, "sim-2.4GHz").rx_history = [40, 30, 20, 10, 0].map((ago) => ({ t: t - ago, rx: 5000 }));
  });
  await page.goto("/boards");
  const c = card(page, "sim-2.4GHz");
  await expect(c.getByTestId("board-status")).toHaveText("not capturing");
  await expect(c.locator('[data-testid="board-section-level"][data-section="Throughput"]')).toHaveText("check");
});

test("read-only shows one pill and no controls", async ({ page }) => {
  await rewriteBoards(page, (body) => {
    body.control_enabled = false;
  });
  await page.goto("/boards");
  await expect(page.getByText("Read only")).toBeVisible();
  await expect(page.getByTestId("boards-read-only")).toHaveAttribute("tabindex", "0");
  await expect(page.getByText("SPECTRE_BOARD_CONTROL=true on the sensor.")).toHaveCount(0);
  await expect(page.getByTestId("board-apply")).toHaveCount(0);
});

test("a silent board with no readings shows one clear badge", async ({ page }) => {
  await rewriteBoards(page, (body) => {
    const b = boardIn(body, "sim-5GHz");
    b.last_seen = Date.now() / 1000 - 600;
    b.rx_history = [];
  });
  await page.goto("/boards");
  const c = card(page, "sim-5GHz");
  await expect(c).toContainText("No data");
  await expect(c.getByText("waiting for readings")).toHaveCount(0);
  await expect(c.getByText("no rate data from this firmware")).toHaveCount(0);
});

test("a result from before a board went silent gives way to the silent line", async ({ page }) => {
  let silent = false;
  await rewriteBoards(page, (body) => {
    if (silent) boardIn(body, "sim-2.4GHz").last_seen = Date.now() / 1000 - 600;
  });
  await page.goto("/boards");
  const c = card(page, "sim-2.4GHz");
  await c.getByTestId("board-apply").click();
  await expect(c.getByTestId("board-result")).toHaveText("nothing to change");
  silent = true;
  await expect(c.getByTestId("board-status")).toContainText("silent", { timeout: 10_000 });
  await expect(c.getByTestId("board-result")).toHaveText("Board not reporting: only Reboot is available");
  await expect(c.getByTestId("board-apply")).toBeDisabled();
});

test("the read-only hint shows on keyboard focus", async ({ page }) => {
  await rewriteBoards(page, (body) => {
    body.control_enabled = false;
  });
  await page.goto("/boards");
  const pill = page.getByTestId("boards-read-only");
  await expect(pill).toBeVisible();
  const hint = page.getByText("Board commands are off. Set SPECTRE_BOARD_CONTROL=true on the sensor to enable them.");
  await expect(hint).toBeHidden();
  await pill.focus();
  await expect(hint).toBeVisible();
});

test("on a phone the firmware subtitle wraps between parts", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/boards");
  const fw = card(page, "sim-2.4GHz").getByTestId("board-firmware");
  await expect(fw).toContainText("921600 baud");
  const over = await fw.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(over).toBeLessThanOrEqual(0);
});
