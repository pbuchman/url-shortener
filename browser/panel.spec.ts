import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import jsQR from "jsqr";

const origin = "http://127.0.0.1:8791";
const headers = { Origin: origin, "X-Links-Admin": "1" };
const endpoint = "/api/links";
const create = async (request: APIRequestContext, alias: string, host: string, ttlSeconds?: number) => {
  const r = await request.post(endpoint, { headers, data: { alias, url: "https://" + host + "/private", ttlSeconds } });
  expect(r.status()).toBe(201);
};
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const search = (page: Page) => page.getByRole("searchbox");
const selectRow = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "Details for " + name, exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
};
const fits = async (page: Page) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const element of await page.locator("button:visible,select:visible,input:visible,a:visible").all()) {
    const rect = await element.boundingBox();
    if (rect) {
      expect(rect.x).toBeGreaterThanOrEqual(-1);
      expect(rect.x + rect.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
    }
  }
};
const screen = async (page: Page, name: string) => {
  await page.evaluate(() => document.fonts.ready);
  // Only local synthetic aliases. Never capture an open destination.
  expect(await page.locator("#full").textContent()).toBe("");
  const target = await page.locator("#editor").isVisible() ? page.locator("#editor") : page;
  await target.screenshot({ path: test.info().outputPath(name + ".png"), animations: "disabled" });
};

test.beforeAll(async ({ request }) => {
  const rows = [
    ["annual-report", "docs.example.org", 518400],
    ["api-docs", "code.example.org", 10800],
    ["brand-guidelines", "design.example.org", 259200],
    ["developer-guide", "cloud.example.org", 1209600],
    ["event-photos", "photos.example.org", 57600],
    ["keynote", "slides.example.org", 345600],
    ["press-kit", "media.example.org", 172800],
    ["route-map", "maps.example.org", 144000],
    ["team-notes", "notes.example.org", 2592000],
    ["workshop", "events.example.org", 604800],
  ] as const;
  // Playwright starts a new worker after a failed test, but the same
  // isolated preview is still running. Seed only missing fixtures.
  for (const [alias, host, ttl] of rows) {
    if ((await request.get(endpoint + "/" + alias)).status() === 404) await create(request, alias, host, ttl);
  }
  expect((await request.delete(endpoint + "/press-kit", { headers })).ok()).toBe(true);
});

test("A09 A13 A14: the approved layout reflows and uses only local resources", async ({ page }) => {
  const external: string[] = [];
  const problems: string[] = [];
  page.on("pageerror", e => problems.push(e.name));
  page.on("console", msg => { if (msg.type() === "error") problems.push(msg.type()); });
  page.on("request", r => { if (new URL(r.url()).origin !== origin) external.push(r.resourceType()); });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveAttribute("href", "/favicon.svg");
  const mark = page.locator(".brand img");
  await expect(mark).toHaveAttribute("src", "/favicon.svg");
  await mark.evaluate((img: HTMLImageElement) => img.decode());
  await expect(page.getByRole("heading", { name: "My links" })).toBeVisible();
  await page.getByRole("combobox", { name: "Sort by" }).selectOption("alias");
  await selectRow(page, "annual-report");
  await expect(page.getByText("Reset data")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Sign out" })).toHaveAttribute("href", "/cdn-cgi/access/logout");
  for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await expect(button(page, "New link")).toBeVisible();
    await fits(page);
    if (width > 850) {
      await expect(button(page, "Show full URL")).toBeVisible();
      if (width === 1440) {
        await screen(page, "dashboard");
        await button(page, "New link").click();
        await page.getByLabel("Destination URL").fill("https://docs.example.org/releases/spring");
        await page.getByLabel("Alias", { exact: true }).fill("product-launch");
        await screen(page, "create-link");
        await button(page, "Cancel").click();
        await button(page, "Change expiry").click();
        await screen(page, "expiration");
        await button(page, "Cancel").click();
      } else {
        await screen(page, "panel-1024");
      }
    } else {
      await expect(button(page, "Show full URL")).not.toBeVisible();
      await screen(page, "panel-390");
      await selectRow(page, "annual-report");
      await expect(page.getByRole("dialog")).toBeVisible();
      await fits(page);
      await screen(page, "mobile");
      await button(page, "Close details").click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  }
  expect(external).toEqual([]);
  expect(problems).toEqual([]);
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
});

test("A10: shortcuts select and copy, dialogs restore focus and text entry wins", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("combobox", { name: "Sort by" }).selectOption("alias");
  await expect(page.getByRole("heading", { name: "annual-report" })).toBeVisible();
  for (const key of ["Meta+k", "Control+k"]) {
    await page.keyboard.press(key);
    await expect(search(page)).toBeFocused();
    await search(page).fill("cn?");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await search(page).fill("");
    await page.keyboard.press("Escape");
    await expect(search(page)).not.toBeFocused();
  }
  await expect(page.getByRole("heading", { name: "annual-report" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("heading", { name: "api-docs" })).toBeVisible();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page.locator("#detail")).toBeFocused();
  await page.keyboard.press("c");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("https://s.example.com/annual-report");
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#detail")).toBeFocused();
  await page.keyboard.press("n");
  const field = page.getByLabel("Destination URL");
  await expect(field).toBeFocused();
  await page.keyboard.type("cn?");
  await expect(field).toHaveValue("cn?");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("A05 A11: create, copy, decode downloaded SVG, reveal, hide, change expiry, revoke", async ({ page }) => {
  await page.goto("/");
  const alias = "Report_42";
  const url = "https://docs.example.com/a%2Fb?part=1+2&part=%20#fragment";
  await button(page, "New link").click();
  await page.getByLabel("Destination URL").fill(url);
  await page.getByLabel("Alias", { exact: true }).fill(alias);
  await expect(page.getByLabel("Expiration")).toHaveValue("2592000");
  await button(page, "Create link").click();
  await expect(page.getByRole("heading", { name: alias })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("part=1");
  await page.locator("#detail").getByRole("button", { name: "Copy link", exact: true }).click();
  const short = "https://s.example.com/" + alias;
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(short);
  const event = page.waitForEvent("download");
  await button(page, "Download QR code").click();
  const download = await event;
  expect(download.suggestedFilename()).toBe(alias + ".svg");
  const svg = await readFile(await download.path(), "utf8");
  const blank = await page.context().newPage();
  const pixels = await blank.evaluate(async raw => {
    const img = new Image();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(raw);
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const c = canvas.getContext("2d")!;
    c.drawImage(img, 0, 0, 512, 512);
    return Array.from(c.getImageData(0, 0, 512, 512).data);
  }, svg);
  await blank.close();
  expect(jsQR(new Uint8ClampedArray(pixels), 512, 512)?.data).toBe(short);
  await button(page, "Show full URL").click();
  await expect(page.locator("#full")).toHaveText(url);
  expect(page.url()).toBe(origin + "/");
  await button(page, "Hide").click();
  await expect(page.locator("#full")).toBeEmpty();
  await button(page, "Change expiry").click();
  await page.getByLabel("Expiration").selectOption("3600");
  await button(page, "Save expiry").click();
  await expect(page.locator("#detail")).toContainText(/1 hr|60 min/);
  await button(page, "Revoke link").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(alias);
  await expect(dialog).toContainText("reserved");
  await dialog.getByRole("button", { name: "Revoke link" }).click();
  await expect(page.locator("#detail")).toContainText("Revoked");
  await expect(button(page, "Show full URL")).toHaveCount(0);
});

test("A05 A12: delayed disclosure cannot follow a new selection", async ({ page }) => {
  await page.goto("/");
  await selectRow(page, "api-docs");
  // Hold the parsed response, not the network route. Changing selection
  // aborts fetch, but an already read body can still reach the UI.
  const gate = await page.evaluateHandle(() => {
    let release!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const state = { ready: false, release };
    const json = Response.prototype.json;
    Response.prototype.json = async function () {
      const body = await json.call(this);
      if (this.url.endsWith("/api-docs/reveal")) {
        state.ready = true;
        await blocked;
      }
      return body;
    };
    return state;
  });
  await button(page, "Show full URL").click();
  await expect.poll(() => gate.evaluate(state => state.ready)).toBe(true);
  await selectRow(page, "brand-guidelines");
  await gate.evaluate(state => state.release());
  await expect(page.locator("#full")).toBeEmpty();
  await button(page, "Show full URL").click();
  await expect(page.locator("#full")).toHaveText("https://design.example.org/private");
  await selectRow(page, "developer-guide");
  await expect(page.locator("#full")).toBeEmpty();
});

test("A05 A12: no results and conflict refresh after revocation", async ({ page, request }, testInfo) => {
  const alias = "conflict-" + testInfo.repeatEachIndex;
  await create(request, alias, "conflict.example.org");
  await page.goto("/");
  await selectRow(page, alias);
  await search(page).fill("no-such-record");
  await expect(page.getByText("No results", { exact: true })).toBeVisible();
  await search(page).fill("");
  await selectRow(page, alias);
  await button(page, "Change expiry").click();
  expect((await request.delete(endpoint + "/" + alias, { headers })).ok()).toBe(true);
  await page.getByLabel("Expiration").selectOption("3600");
  await button(page, "Save expiry").click();
  await expect(page.locator("#detail")).toContainText("Revoked");
});

test("A05 A12: session loss clears the open address and list", async ({ page }) => {
  await page.goto("/");
  await selectRow(page, "brand-guidelines");
  await button(page, "Show full URL").click();
  await expect(page.locator("#full")).toContainText("/private");
  await page.route("**/api/links**", route => route.fulfill({ status: 401 }));
  await search(page).fill("a");
  await expect(page.getByText("Session expired", { exact: true })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("/private");
  await expect(page.locator("body")).not.toContainText("brand-guidelines");
});

test("A12: storage errors can be retried", async ({ page }) => {
  await page.route("**/api/links**", route => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto("/");
  await button(page, "Try again").click();
  await expect(page.getByRole("button", { name: "Details for brand-guidelines" })).toBeVisible();
});

test("A05 A10 A13: mobile detail closes cleanly and long aliases keep all actions accessible", async ({ page, request }) => {
  const name = "LongAlias_" + "X".repeat(54);
  await create(request, name, "d".repeat(60) + ".example.org", 259195);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await selectRow(page, name);
  await fits(page);
  await button(page, "Show full URL").click();
  await expect(page.locator("#full")).toContainText("/private");
  await page.keyboard.press("Escape");
  await expect(page.locator("#full")).toBeEmpty();
  await expect(page.getByRole("button", { name: "Details for " + name })).toBeFocused();
  await selectRow(page, name);
  await expect(page.locator("#detail")).toContainText("in 3 days");
});

test("A05 A12: an open address disappears on expiry and the former domain stops matching", async ({ page, request }) => {
  await page.goto("/");
  await create(request, "ShortTTL", "temporary.example.org", 4);
  await search(page).fill("temporary");
  await selectRow(page, "ShortTTL");
  await button(page, "Show full URL").click();
  await expect(page.locator("#full")).toContainText("/private");
  await expect(page.getByText("No results", { exact: true })).toBeVisible({ timeout: 7500 });
  await expect(page.locator("#full")).toBeEmpty();
  await search(page).fill("ShortTTL");
  await expect(page.locator("#detail")).toContainText("Expired");
  await expect(page.locator("body")).not.toContainText("temporary.example.org");
});

test("A11: automatic alias, custom local time, permanent deadline, duplicate and validation", async ({ page }) => {
  await page.goto("/");
  await button(page, "New link").click();
  await page.getByLabel("Destination URL").fill("https://docs.example.org/example");
  await page.getByLabel("Alias", { exact: true }).fill("brand-guidelines");
  await button(page, "Create link").click();
  await expect(page.getByRole("alert")).toContainText("reserved");
  await page.getByLabel("Alias", { exact: true }).fill("api");
  await button(page, "Create link").click();
  await expect(page.getByRole("alert")).toContainText("Check");
  await page.getByLabel("Alias", { exact: true }).fill("");
  await page.getByLabel("Expiration").selectOption("custom");
  await page.getByLabel("Local date and time").fill("2035-01-15T12:15:00");
  await button(page, "Create link").click();
  await expect(page.locator("#selected")).toHaveText(/^[A-Za-z0-9_-]{16}$/);
  await expect(page.locator("#expires")).toContainText("12:15");
  await button(page, "Change expiry").click();
  await page.getByLabel("Expiration").selectOption("permanent");
  await button(page, "Save expiry").click();
  await expect(page.locator("#expires")).toHaveText("Never");
});

test("A04 A11: loading a second page keeps the edited alias selected", async ({ page, request }) => {
  for (let i = 0; i < 53; i++) await create(request, "paged-" + String(i).padStart(2, "0"), "page.example.net");
  await page.goto("/");
  await search(page).fill("paged-");
  await page.getByRole("combobox", { name: "Sort by" }).selectOption("alias");
  await expect(page.locator(".row")).toHaveCount(50);
  await button(page, "Load more").click();
  await expect(page.locator(".row")).toHaveCount(53);
  await selectRow(page, "paged-52");
  await button(page, "Change expiry").click();
  await page.getByLabel("Expiration").selectOption("604800");
  await button(page, "Save expiry").click();
  await expect(page.locator("#notice")).toContainText("Expiry updated");
  await expect(page.locator("#selected")).toHaveText("paged-52");
  await expect(page.locator(".row")).toHaveCount(53);
});

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
};
const sampleLink = (alias: string, expiresAt: string | null = null) => ({
  alias, shortUrl: "https://s.example.com/" + alias, status: "active",
  createdAt: "2030-01-01T00:00:00Z", expiresAt, revokedAt: null,
  targetHost: "docs.example.org", canExtend: true, maxExpiresAt: null,
});

for (const mode of ["pointer", "keyboard", "mobile"] as const) {
  test(`a delayed page preserves a newer ${mode} selection`, async ({ page }) => {
    const started = deferred();
    const release = deferred();
    await page.route("**/api/links?*", async route => {
      if (new URL(route.request().url()).searchParams.get("offset") === "2") {
        started.resolve();
        await release.promise;
        await route.fulfill({ json: { links: [sampleLink("page-third")], nextOffset: null } });
      } else {
        await route.fulfill({ json: { links: [sampleLink("page-first"), sampleLink("page-second")], nextOffset: 2 } });
      }
    });
    if (mode === "mobile") await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await selectRow(page, "page-first");
    if (mode === "mobile") await button(page, "Close details").click();
    await button(page, "Load more").click();
    try {
      await started.promise;
      if (mode === "keyboard") {
        await page.keyboard.press("ArrowDown");
        await expect(page.getByRole("button", { name: "Details for page-second" })).toBeFocused();
      } else {
        await selectRow(page, "page-second");
      }
      await expect(page.locator("#selected")).toHaveText("page-second");
    } finally {
      release.resolve();
    }
    await expect(page.locator(".row")).toHaveCount(3);
    await expect(page.getByRole("heading", { name: "page-second", exact: true })).toBeVisible();
    await expect(page.locator('.row .name[aria-current="true"]')).toHaveAttribute("aria-label", "Details for page-second");
    await expect(page.locator("#full")).toBeEmpty();
    if (mode === "keyboard") {
      await expect(page.getByRole("button", { name: "Details for page-second" })).toBeFocused();
    }
    if (mode === "mobile") {
      await expect(page.locator("#drawer")).toBeVisible();
      await button(page, "Close details").click();
      await expect(page.locator("#drawer")).not.toBeVisible();
      await expect(page.getByRole("button", { name: "Details for page-second" })).toBeFocused();
    }
  });
}

const clockStart = Date.parse("2030-01-02T00:00:00Z");
const at = (ms: number) => new Date(clockStart + ms).toISOString();
const browserClock = async (page: Page) => {
  await page.clock.install({ time: clockStart });
  await page.clock.pauseAt(clockStart + 100);
};
const idleList = (page: Page) => expect(page.locator("#rows")).toHaveAttribute("aria-busy", "false");
const copyFor = (page: Page, alias: string) => button(page, "Copy link: " + alias);
const deadlineRow = (page: Page, alias: string) => page.locator(`.row[data-alias="${alias}"]`);

test("local expiry removes active details and row actions before a held list response", async ({ page }) => {
  const started = deferred();
  const release = deferred();
  const urls = ["cutoff-first", "cutoff-second"];
  const mocked = [sampleLink(urls[0]!, at(2000)), sampleLink(urls[1]!, at(5000))];
  const mutations: string[] = [];
  let reads = 0;
  await browserClock(page);
  page.on("request", r => {
    if (r.method() !== "GET" && !r.url().endsWith("/reveal")) mutations.push(r.method());
  });
  await page.route("**/api/links?*", async route => {
    if (++reads === 2) {
      started.resolve();
      await release.promise;
    }
    await route.fulfill({ json: { links: mocked, nextOffset: null } });
  });
  await page.route("**/cutoff-first/reveal", route => route.fulfill({ json: { url: "https://docs.example.org/cutoff" } }));
  await page.goto("/");
  await selectRow(page, "cutoff-first");
  await expect(page.locator("#qr svg")).toHaveCount(1);
  await expect(copyFor(page, "cutoff-first")).toBeVisible();
  await button(page, "Show full URL").click();
  await expect(page.locator("#full")).toHaveText("https://docs.example.org/cutoff");
  await expect(copyFor(page, "cutoff-second")).toBeVisible();

  try {
    await page.clock.runFor(2000);
    await started.promise;
    await expect(page.locator("#rows")).toHaveAttribute("aria-busy", "true");
    await expect(page.locator("#full")).toBeEmpty();
    await expect(page.locator("#disclosure")).toBeHidden();
    await expect(page.locator("#qr svg")).toHaveCount(0);
    await expect(page.locator("#detail #state")).toHaveText("Expired");
    await expect(page.locator("#host")).toHaveText("Unavailable");
    for (const name of ["Copy link", "Show full URL", "Download QR code", "Change expiry", "Revoke link"]) {
      await expect(button(page, name)).toHaveCount(0);
    }
    await expect(copyFor(page, "cutoff-first")).toHaveCount(0);
    await expect(deadlineRow(page, "cutoff-first")).not.toContainText("docs.example.org");
    await page.clock.runFor(3000);
    await expect(copyFor(page, "cutoff-second")).toHaveCount(0);
    await expect(deadlineRow(page, "cutoff-second").locator(".state")).toHaveText("Expired");
    expect(reads).toBe(2);
    expect(mutations).toEqual([]);
  } finally {
    release.resolve();
  }
  await idleList(page);
  await expect(page.locator("#qr svg")).toHaveCount(0);
  await expect(page.locator("#full")).toBeEmpty();
});

test("local expiry verifies an unchanged server deadline at most once in five seconds", async ({ page }) => {
  const active = sampleLink("clock-skew", at(2000));
  let reads = 0;
  await browserClock(page);
  await page.route("**/api/links?*", route => {
    const link = ++reads >= 3 ? { ...active, status: "expired", targetHost: null } : active;
    return route.fulfill({ json: { links: [link], nextOffset: null } });
  });
  await page.goto("/");
  await selectRow(page, "clock-skew");
  await page.clock.runFor(2000);
  await expect.poll(() => reads).toBe(2);
  await idleList(page);
  // Advance in two intervals so an unwanted read has time to reach the route.
  for (const ms of [100, 4900]) {
    await page.clock.runFor(ms);
    await idleList(page);
    expect(reads).toBe(2);
  }
  await expect(page.locator("#qr svg")).toHaveCount(0);
  await expect(page.locator("#full")).toBeEmpty();
  await expect(copyFor(page, "clock-skew")).toHaveCount(0);
  await page.clock.runFor(25_000);
  await expect.poll(() => reads).toBe(3);
  await idleList(page);
  await page.clock.runFor(60_000);
  expect(reads).toBe(3);
});

test("local expiry follows earlier and later deadlines from a newer list", async ({ page }) => {
  const old = [sampleLink("moves-later", at(2000)), sampleLink("moves-earlier", at(20_000))];
  const revised = [sampleLink("moves-later", at(8000)), sampleLink("moves-earlier", at(3000))];
  let reads = 0;
  await browserClock(page);
  await page.route("**/api/links?*", route => route.fulfill({
    json: { links: ++reads === 1 ? old : revised, nextOffset: null },
  }));
  await page.goto("/");
  await selectRow(page, "moves-later");
  await page.getByRole("combobox", { name: "Sort by" }).selectOption("alias");
  await expect.poll(() => reads).toBe(2);
  await idleList(page);
  await page.clock.runFor(2000);
  await expect(copyFor(page, "moves-later")).toBeVisible();
  expect(reads).toBe(2);
  await page.clock.runFor(1000);
  await expect.poll(() => reads).toBe(3);
  await idleList(page);
  await expect(copyFor(page, "moves-earlier")).toHaveCount(0);
  await expect(copyFor(page, "moves-later")).toBeVisible();
  await page.clock.runFor(5000);
  await expect.poll(() => reads).toBe(4);
  await idleList(page);
  await expect(copyFor(page, "moves-later")).toHaveCount(0);
});
