/**
 * Inventory tables: the sticky column header sits flush with the top of the
 * scrolling body; sort, band and trusted/muted filters run on the sensor and live
 * in the URL; a pasted MAC list returns one row per MAC with coverage; the phone
 * sort sheet sits above the tab bar; global search opens a MAC list in Inventory.
 * Author: gurvinny
 */
import { test, expect, type Page } from "@playwright/test";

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

/* ── sort, filters, MAC lists (#197, #204) ── */

const ABSENT = "0A:0B:0C:0D:0E:0F";

/** One render's worth of a column, read in a single pass. */
async function column(page: Page, index: number): Promise<string[]> {
  return page.locator("table.data-table:visible tbody tr").evaluateAll(
    (rows, i) => rows.map((r) => (r.children[i] as HTMLElement | undefined)?.innerText.trim() ?? ""),
    index,
  );
}

/** The MAC at the start of a cell; badges such as RND follow it with no space. */
const macOf = (cell: string) => cell.match(/^[0-9A-F]{2}(?::[0-9A-F]{2}){5}/)?.[0] ?? cell;

const rssi = (cells: string[]) => cells.map((c) => parseInt(c, 10));

async function openPanel(page: Page) {
  await page.getByRole("button", { name: /^Sort & filter/ }).click();
  return page.getByRole("dialog", { name: "Sort and filter" });
}

async function apiRows(page: Page, path: string): Promise<Record<string, unknown>[]> {
  const res = await page.request.get(`${API}${path}`);
  const body = await res.json();
  return body.devices ?? body.access_points;
}

async function paste(page: Page, label: RegExp, text: string) {
  const input = page.getByRole("textbox", { name: label });
  await input.click();
  await input.evaluate((el, t) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", t);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
}

test("sort strongest then weakest reorders rows and writes ?sort=", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/inventory?scope=all");
  await expect(page.locator("table.data-table:visible tbody tr").first()).toBeVisible();
  const panel = await openPanel(page);
  await panel.getByRole("radio", { name: "Strongest signal" }).check();
  await expect(page).toHaveURL(/[?&]sort=rssi_desc/);
  await expect.poll(async () => {
    const v = rssi(await column(page, 4));
    return v.length > 1 && v.every((x, i) => i === 0 || v[i - 1] >= x);
  }).toBe(true);
  await panel.getByRole("radio", { name: "Weakest signal" }).check();
  await expect(page).toHaveURL(/[?&]sort=rssi_asc/);
  await expect.poll(async () => {
    const v = rssi(await column(page, 4));
    return v.length > 1 && v.every((x, i) => i === 0 || v[i - 1] <= x);
  }).toBe(true);
});

test("band 5 GHz filter writes ?band=5 and shows only 5G rows", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/inventory?scope=all");
  await expect(page.locator("table.data-table:visible tbody tr").first()).toBeVisible();
  const panel = await openPanel(page);
  await panel.getByRole("radio", { name: "5 GHz" }).click();
  await expect(page).toHaveURL(/[?&]band=5/);
  const expected = (await apiRows(page, "/api/access-points?scope=all&band=5")).length;
  expect(expected).toBeGreaterThan(0);
  await expect.poll(async () => column(page, 2)).toEqual(Array(expected).fill("5G"));
});

test("trusted only on APs", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const [first] = await apiRows(page, "/api/access-points?scope=all");
  const bssid = String(first.bssid);
  await page.request.post(`${API}/api/known-networks`, { data: { ssid: first.ssid || bssid, bssid } });
  try {
    await page.goto("/inventory?scope=all");
    const panel = await openPanel(page);
    await panel.getByRole("checkbox", { name: "Trusted only" }).check();
    await expect(page).toHaveURL(/[?&]trusted=1/);
    const expected = (await apiRows(page, "/api/access-points?scope=all&trusted=1")).map((a) => a.bssid);
    expect(expected).toContain(bssid);
    await expect.poll(async () => (await column(page, 1)).sort()).toEqual([...expected].sort());
  } finally {
    await page.request.delete(`${API}/api/known-networks/by-bssid/${encodeURIComponent(bssid)}`);
  }
});

test("muted only on Devices", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const [first] = await apiRows(page, "/api/devices?scope=all");
  const mac = String(first.mac);
  await page.request.post(`${API}/api/muted-devices`, { data: { mac } });
  try {
    await page.goto("/inventory?tab=devices&scope=all");
    const panel = await openPanel(page);
    await panel.getByRole("checkbox", { name: "Muted only" }).check();
    await expect(page).toHaveURL(/[?&]muted=1/);
    await expect.poll(async () => (await column(page, 0)).map(macOf)).toEqual([mac]);
  } finally {
    await page.request.delete(`${API}/api/muted-devices/${encodeURIComponent(mac)}`);
  }
});

test("chip remove and Reset return to defaults and clear the URL", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/inventory?sort=rssi_desc&band=5&trusted=1");
  await expect(page.getByRole("button", { name: "Sort & filter 3 active", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Remove 5 GHz" }).click();
  await expect(page).not.toHaveURL(/band=/);
  await expect(page.getByRole("button", { name: "Sort & filter 2 active", exact: true })).toBeVisible();
  const panel = await openPanel(page);
  await panel.getByRole("button", { name: "Reset" }).click();
  await expect(page).toHaveURL(/\/inventory$/);
  await expect(page.getByRole("button", { name: "Sort & filter", exact: true })).toBeVisible();
});

test("pasting MACs one per line gives one row each and coverage", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const devs = await apiRows(page, "/api/devices?scope=all");
  const [a, b] = [String(devs[0].mac), String(devs[1].mac).toLowerCase().replace(/:/g, "-")];
  await page.goto("/inventory?tab=devices&scope=all");
  await paste(page, /Filter by MAC or SSID/, `${a}\r\n${b}\n${ABSENT}\n`);
  await expect(page).toHaveURL(/[?&]q=/);
  await expect.poll(async () => (await column(page, 0)).length).toBe(2);
  await expect(page.getByTestId("inventory-coverage")).toContainText(`2 of 3 matched · not found: ${ABSENT}`);
});

test("reload keeps tab, scope, q, sort and band", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const url = "/inventory?tab=devices&scope=all&q=00%3A00%3A5e&sort=rssi_asc&band=2.4";
  await page.goto(url);
  await page.reload();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("textbox", { name: /Filter by MAC or SSID/ })).toHaveValue("00:00:5e");
  await expect(page.getByRole("button", { name: /^Devices/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "All", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Sort & filter 2 active", exact: true })).toBeVisible();
});

test("a slow reply for an earlier search never replaces the latest one", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const devs = await apiRows(page, "/api/devices?scope=all");
  const [first, second] = [String(devs[0].mac), String(devs[1].mac)];
  // Hold the first search's reply until well after the second has landed.
  await page.route(/\/api\/devices\?/, async (route) => {
    if (decodeURIComponent(route.request().url()).includes(first)) {
      await new Promise((r) => setTimeout(r, 1500));
    }
    await route.continue();
  });
  await page.goto("/inventory?tab=devices&scope=all");
  const box = page.getByRole("textbox", { name: /Filter by MAC or SSID/ });
  await box.fill(first);
  await page.waitForURL((u) => u.search.includes(encodeURIComponent(first)));
  await box.fill(second);
  await page.waitForURL((u) => u.search.includes(encodeURIComponent(second)));
  // After the held reply arrives, and before the next 5 s poll could repair it.
  await page.waitForTimeout(2500);
  expect((await column(page, 0)).map(macOf)).toEqual([second]);
});

test("phone sort sheet sits above the tab bar and Done returns focus", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/inventory");
  const trigger = page.getByRole("button", { name: /^Sort & filter/ });
  await trigger.click();
  const sheet = page.getByRole("dialog", { name: "Sort and filter" });
  const box = await sheet.boundingBox();
  expect(box).not.toBeNull();
  expect(Math.abs(box!.y + box!.height - 844)).toBeLessThanOrEqual(1);
  const done = sheet.getByRole("button", { name: "Done" });
  await expect(done).toBeInViewport({ ratio: 1 });
  // On top of the tab bar: the topmost element at Done's centre is Done.
  const onTop = await done.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
  expect(onTop).toBe(true);
  await done.click();
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("global search with two MACs offers Open all and lands on Inventory with the list", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const devs = await apiRows(page, "/api/devices?scope=all");
  const [a, b] = [String(devs[0].mac), String(devs[1].mac)];
  await page.goto("/");
  await page.getByRole("navigation", { name: "Primary" }).locator("..").getByRole("button", { name: /Search/ }).click();
  await paste(page, /Search devices, APs, SSIDs, threats, or paste MACs/, `${a}\n${b}`);
  const all = page.getByTestId("search-open-all");
  await expect(all).toHaveText(/Open all 2 in Inventory/);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/inventory\?tab=devices&scope=all&q=/);
  await expect(page.getByRole("textbox", { name: /Filter by MAC or SSID/ })).toHaveValue(`${a} ${b}`);
  await expect.poll(async () => (await column(page, 0)).length).toBe(2);
});

test("phone tap targets are at least 44 px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const devs = await apiRows(page, "/api/devices?scope=all");
  const aps = new Set((await apiRows(page, "/api/access-points?scope=all")).map((a) => String(a.bssid)));
  const deviceOnly = devs.map((d) => String(d.mac)).filter((m) => !aps.has(m)).slice(0, 2);
  expect(deviceOnly.length).toBe(2);
  await page.goto(`/inventory?scope=all&sort=rssi_desc&band=5&q=${encodeURIComponent(deviceOnly.join(" "))}`);
  const targets = [
    page.getByRole("button", { name: "Remove 5 GHz" }),
    page.getByRole("button", { name: "Remove Strongest signal" }),
    page.getByRole("button", { name: /^Sort & filter/ }),
    page.getByRole("button", { name: /are devices →/ }),
  ];
  for (const t of targets) {
    const box = await t.boundingBox();
    expect(box, String(t)).not.toBeNull();
    expect(Math.min(box!.width, box!.height), String(t)).toBeGreaterThanOrEqual(44);
  }
  await page.getByRole("button", { name: /^Sort & filter/ }).click();
  const sheet = page.getByRole("dialog", { name: "Sort and filter" });
  for (const name of ["Reset", "Done"]) {
    const box = await sheet.getByRole("button", { name }).boundingBox();
    expect(Math.min(box!.width, box!.height), name).toBeGreaterThanOrEqual(44);
  }
});

test("two filter changes in the same instant both stick", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/inventory?scope=all");
  const panel = await openPanel(page);
  const five = await panel.getByRole("radio", { name: "5 GHz" }).elementHandle();
  const trusted = await panel.getByRole("checkbox", { name: "Trusted only" }).elementHandle();
  await page.evaluate(([a, b]) => {
    (a as HTMLElement).click();
    (b as HTMLElement).click();
  }, [five, trusted]);
  await expect(page).toHaveURL(/[?&]band=5/);
  await expect(page).toHaveURL(/[?&]trusted=1/);
  await expect(panel.getByRole("radio", { name: "5 GHz" })).toBeChecked();
});

test("a mute click holds while the muted list is still loading", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // The muted list never answers during the test, so the table only has its own click to go on.
  let held = 0;
  await page.route("**/api/muted-devices", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    held++;
    await new Promise((r) => setTimeout(r, 120_000));
    await route.continue().catch(() => {});
  });
  await page.goto("/inventory?tab=devices&scope=all");
  const first = page.locator("table.data-table:visible tbody tr").first();
  const mac = macOf(await first.locator("td").first().innerText());
  // Pinned by MAC: the poll may reorder rows.
  const row = page.locator("table.data-table:visible tbody tr", { hasText: mac });
  const button = row.getByRole("button", { name: /^Mute/ });
  try {
    await button.click();
    // Every sample across a device poll (5 s) reads Muted: no flip back, not even for a beat.
    const seen: string[] = [];
    for (let i = 0; i < 14; i++) {
      seen.push(await button.innerText());
      await page.waitForTimeout(500);
    }
    expect(held, "the muted list was held back").toBeGreaterThan(0);
    expect(seen).toEqual(Array(14).fill("Muted"));
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.request.delete(`${API}/api/muted-devices/${encodeURIComponent(mac)}`);
  }
});

test("phone sort sheet takes focus and keeps it inside", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/inventory?scope=all");
  await page.getByRole("button", { name: /^Sort & filter/ }).click();
  const sheet = page.getByRole("dialog", { name: "Sort and filter" });
  const inside = () => sheet.evaluate((el) => el.contains(document.activeElement));
  await expect.poll(inside).toBe(true);
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    expect(await inside(), `after Tab ${i + 1}`).toBe(true);
  }
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Shift+Tab");
    expect(await inside(), `after Shift+Tab ${i + 1}`).toBe(true);
  }
});

/* ── device roles (#205) ── */

test.describe("device roles (#205)", () => {
  test("APs are not listed as devices", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    // Pure APs only: a MAC that beacons AND sends client data (role both) belongs in the list.
    const pureAps = new Set((await apiRows(page, "/api/devices?scope=all&role=ap")).map((d) => String(d.mac)));
    expect(pureAps.size).toBeGreaterThan(0);
    await page.goto("/inventory?tab=devices&scope=all");
    await expect(page.locator("table.data-table:visible tbody tr").first()).toBeVisible();
    const macs = (await column(page, 0)).map(macOf);
    expect(macs.length).toBeGreaterThan(0);
    expect(macs.filter((m) => pureAps.has(m))).toEqual([]);
  });

  test("APs only shows access points", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/inventory?tab=devices&scope=all&role=ap");
    await expect(page.locator("table.data-table:visible tbody tr").first()).toBeVisible();
    const macs = (await column(page, 0)).map(macOf);
    expect(macs.length).toBeGreaterThan(0);
    // Read the AP set after the page: an inferred AP (#207) can appear mid-test,
    // and APs are only ever added while it runs.
    const bssids = new Set((await apiRows(page, "/api/access-points?scope=all")).map((a) => String(a.bssid)));
    expect(macs.filter((m) => !bssids.has(m))).toEqual([]);
  });

  test("role filter round-trips the URL", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/inventory?tab=devices&scope=all");
    const panel = await openPanel(page);
    await panel.getByRole("radio", { name: "APs only" }).check();
    await expect(page).toHaveURL(/[?&]role=ap(&|$)/);
    await page.reload();
    await expect(page).toHaveURL(/[?&]role=ap(&|$)/);
    await expect(page.getByRole("button", { name: "Sort & filter 1 active", exact: true })).toBeVisible();
    const again = await openPanel(page);
    await expect(again.getByRole("radio", { name: "APs only" })).toBeChecked();
  });
});

test.describe("device roles layout (#205)", () => {
  test("every Retention unit fits inside its box", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/settings#retention");
    const row = page.getByText("AP client evidence", { exact: true });
    await expect(row).toBeVisible();
    const units = page.locator("span.font-mono.text-xs.text-muted");
    // AP client evidence (#205) and Inferred AP minimum (#207).
    await expect(units.filter({ hasText: /^frames$/ })).toHaveCount(2);
    const clipped = await units.evaluateAll((spans) => spans
      .filter((s) => {
        const box = s.parentElement!.getBoundingClientRect();
        const r = s.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(s);
        const text = range.getBoundingClientRect();
        return s.scrollWidth > s.clientWidth || text.right > box.right - 4 || r.right > box.right;
      })
      .map((s) => s.textContent));
    expect(clipped).toEqual([]);
  });

  test("desktop popover fits a 720px screen without a page scroll", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/inventory?tab=devices&scope=all");
    await expect(page.locator("table.data-table:visible tbody tr").first()).toBeVisible();
    const panel = await openPanel(page);
    const box = (await panel.boundingBox())!;
    expect(box.y + box.height, "popover bottom is on screen").toBeLessThanOrEqual(720);
    const done = panel.getByRole("button", { name: "Done" });
    await done.scrollIntoViewIfNeeded();
    await expect(done).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY), "no page scroll").toBe(0);
  });

  test("phone sort sheet fits a short screen and scrolls", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 560 });
    await page.goto("/inventory?tab=devices&scope=all");
    await page.getByRole("button", { name: /^Sort & filter/ }).click();
    const sheet = page.getByRole("dialog", { name: "Sort and filter" });
    await expect(sheet).toBeVisible();
    const box = (await sheet.boundingBox())!;
    expect(box.y, "sheet top is on screen").toBeGreaterThanOrEqual(0);
    const first = sheet.getByRole("radio", { name: "Last seen" });
    await first.scrollIntoViewIfNeeded();
    await expect(first).toBeInViewport();
    const done = sheet.getByRole("button", { name: "Done" });
    await done.scrollIntoViewIfNeeded();
    await expect(done).toBeInViewport();
  });
});

test.describe("device association (#206)", () => {
  test("device shows Connected to and Probing for", async ({ page }) => {
    // A fresh sim needs a few seconds to hear beacons, data and probes.
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    let aps = new Set<string>();
    let devs: Record<string, unknown>[] = [];
    await expect.poll(async () => {
      aps = new Set((await apiRows(page, "/api/access-points?scope=all")).map((a) => String(a.bssid)));
      devs = await apiRows(page, "/api/devices?scope=all&limit=2000");
      return devs.some((d) => aps.has(String(d.assoc_bssid))) && devs.some((d) => (d.probed_ssids as string[]).length > 1);
    }, { timeout: 60_000 }).toBe(true);
    const linked = devs.find((d) => aps.has(String(d.assoc_bssid)))!;
    const bssid = String(linked.assoc_bssid);
    const prober = devs.find((d) => (d.probed_ssids as string[]).length > 1)!;
    const mac = String(prober.mac);
    // The sim keeps probing, so compare against the list as the page rendered it.
    const probesNow = async () =>
      ((await apiRows(page, `/api/devices?scope=all&q=${encodeURIComponent(mac)}`))[0].probed_ssids as string[]);

    await page.goto(`/inventory?tab=devices&scope=all&q=${encodeURIComponent(mac)}`);
    const probeCell = page.locator("table.data-table:visible tbody tr").first().locator("td").nth(3);
    // Keyboard: the "+N" disclosure is a tab stop and opens the full list.
    const more = probeCell.getByRole("group").locator("summary");
    await expect(more).toContainText(/\+\d/);
    const n = Number((await more.innerText()).match(/\+(\d+)/)![1]);
    const items = probeCell.getByRole("listitem");
    await expect(items.first()).toBeHidden();
    await more.focus();
    await page.keyboard.press("Enter");
    await expect(items.first()).toBeVisible();
    const shown = await items.allInnerTexts();
    // The opened list adds the other SSIDs; the newest stays in the summary only.
    expect(shown.length).toBe(n);
    const first = (await more.innerText()).replace(/\s*\+\d+\s*$/, "").trim();
    expect(shown).not.toContain(first);
    await expect.poll(async () => (await probesNow()).slice(0, shown.length + 1).join("|")).toContain(shown[0]);

    // Phone: the card lists every probed SSID, no hover needed.
    await page.setViewportSize({ width: 390, height: 844 });
    const card = page.getByRole("list", { name: "Client devices" }).getByRole("listitem").first();
    await expect(card).toContainText("Probing for");
    for (const ssid of [first, ...shown]) await expect(card).toContainText(ssid);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto(`/inventory?tab=devices&scope=all&q=${encodeURIComponent(String(linked.mac))}`);
    const link = page.locator("table.data-table:visible tbody tr").first().locator("td").nth(2).getByRole("link");
    await expect(link).toContainText(bssid);
    await link.click();
    await expect(page).toHaveURL(/\/inventory\?scope=all&q=/);
    expect(new URL(page.url()).searchParams.get("q")).toBe(bssid);
    expect(new URL(page.url()).searchParams.get("tab")).toBeNull();
    await expect.poll(async () => column(page, 1)).toContain(bssid);
  });

  test("no Last SSID column", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/inventory?tab=devices&scope=all");
    const head = page.locator("table.data-table:visible thead");
    await expect(head).toContainText("Connected to");
    await expect(head).toContainText("Probing for");
    await expect(head).not.toContainText("Last SSID");
  });
});

test.describe("inferred APs (#207)", () => {
  // The CI sim's AP heard only through its clients' data (sensor/spectre/sim/generate.py).
  const UNHEARD = "00:00:5E:00:53:0F";
  const BEACONED = "00:00:5E:00:53:01";
  const inferredSeen = (page: Page) => async () =>
    (await apiRows(page, "/api/access-points?scope=all")).some((a) => a.bssid === UNHEARD && a.observed_via === "data");

  test("inferred AP shows its marker and no Trust", async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(inferredSeen(page), { timeout: 90_000 }).toBe(true);
    await page.goto(`/inventory?scope=all&q=${encodeURIComponent(`${UNHEARD} ${BEACONED}`)}`);
    const rows = page.locator("table.data-table:visible tbody tr");
    const inferred = rows.filter({ hasText: UNHEARD });
    const beaconed = rows.filter({ hasText: BEACONED });
    await expect(inferred.locator("td").first()).toHaveText("Inferred, no beacon heard");
    // The same locator finds Trust on a beaconed row, so its absence below means something.
    await beaconed.hover();
    await expect(beaconed.getByRole("button", { name: /evil-twin allowlist/ })).toHaveCount(1);
    await inferred.hover();
    await expect(inferred.getByRole("button", { name: /evil-twin allowlist/ })).toHaveCount(0);
    // Phone cards: Trust is always shown there, except on the inferred AP.
    await page.setViewportSize({ width: 390, height: 844 });
    const cards = page.getByRole("list", { name: "Access points" }).getByRole("listitem");
    const card = cards.filter({ hasText: UNHEARD });
    await expect(card).toContainText("Inferred, no beacon heard");
    await expect(card.getByRole("button", { name: /evil-twin allowlist/ })).toHaveCount(0);
    await expect(cards.filter({ hasText: BEACONED }).getByRole("button", { name: /evil-twin allowlist/ })).toHaveCount(1);
  });

  test("the two filter checkboxes sit together like the role options", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/inventory?scope=all");
    const panel = await openPanel(page);
    const row = (name: string) => panel.locator("label", { has: page.getByRole("checkbox", { name }) });
    const trusted = (await row("Trusted only").boundingBox())!;
    const hide = (await row("Hide inferred").boundingBox())!;
    expect(Math.abs(hide.y - (trusted.y + trusted.height))).toBeLessThan(1);
  });

  test("Hide inferred removes it", async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(inferredSeen(page), { timeout: 90_000 }).toBe(true);
    await page.goto("/inventory?scope=all");
    await expect.poll(async () => (await column(page, 1)).includes(UNHEARD)).toBe(true);
    const panel = await openPanel(page);
    await panel.getByRole("checkbox", { name: "Hide inferred" }).check();
    await expect(page).toHaveURL(/[?&]inferred=hide(&|$)/);
    await expect.poll(async () => (await column(page, 1)).includes(UNHEARD)).toBe(false);
    expect((await column(page, 1)).length).toBeGreaterThan(0);
    await page.reload();
    await expect(page).toHaveURL(/[?&]inferred=hide(&|$)/);
    await expect(page.locator("table.data-table:visible tbody tr").first()).toBeVisible();
    expect(await column(page, 1)).not.toContain(UNHEARD);
    await expect(page.getByRole("button", { name: "Sort & filter 1 active", exact: true })).toBeVisible();
    const again = await openPanel(page);
    await expect(again.getByRole("checkbox", { name: "Hide inferred" })).toBeChecked();
  });
});
