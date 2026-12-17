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
  await page.getByRole("button", { name: "Szczegóły: " + name, exact: true }).click();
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
  await page.screenshot({ path: test.info().outputPath(name + ".png"), animations: "disabled" });
};

test.beforeAll(async ({ request }) => {
  const rows = [
    ["Atlas-szlakow", "mapy.example.org", 518400],
    ["Bilans-roczny", "docs.example.org", 10800],
    ["Brandbook", "design.example.org", 259200],
    ["Dane-API", "code.example.org", 1209600],
    ["Fotografie", "foto.example.org", 57600],
    ["Konferencja", "slides.example.org", 345600],
    ["Materialy", "kurs.example.org", 172800],
    ["Mapa", "mapy.example.org", 144000],
    ["Notatki", "notes.example.org", 2592000],
    ["Plan", "plan.example.org", 604800],
  ] as const;
  // Playwright starts a new worker after a failed test, but the same
  // isolated preview is still running. Seed only missing fixtures.
  for (const [alias, host, ttl] of rows) {
    if ((await request.get(endpoint + "/" + alias)).status() === 404) await create(request, alias, host, ttl);
  }
  expect((await request.delete(endpoint + "/Materialy", { headers })).ok()).toBe(true);
});

test("A09 A13 A14: the approved layout reflows and uses only local resources", async ({ page }) => {
  const external: string[] = [];
  const problems: string[] = [];
  page.on("pageerror", e => problems.push(e.name));
  page.on("console", msg => { if (msg.type() === "error") problems.push(msg.type()); });
  page.on("request", r => { if (new URL(r.url()).origin !== origin) external.push(r.resourceType()); });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Moje linki" })).toBeVisible();
  await page.getByRole("combobox", { name: "Sortowanie" }).selectOption("alias");
  await selectRow(page, "Atlas-szlakow");
  await expect(page.getByText("Przywróć dane")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Wyloguj" })).toHaveAttribute("href", "/cdn-cgi/access/logout");
  for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await expect(button(page, "Nowy link")).toBeVisible();
    await fits(page);
    if (width > 850) {
      await expect(button(page, "Pokaż pełny adres")).toBeVisible();
      await screen(page, "panel-" + width);
    } else {
      await expect(button(page, "Pokaż pełny adres")).not.toBeVisible();
      await screen(page, "panel-390");
      await selectRow(page, "Atlas-szlakow");
      await expect(page.getByRole("dialog")).toBeVisible();
      await fits(page);
      await screen(page, "details-390");
      await button(page, "Zamknij szczegóły").click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  }
  expect(external).toEqual([]);
  expect(problems).toEqual([]);
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
});

test("A10: shortcuts select and copy, dialogs restore focus and text entry wins", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("combobox", { name: "Sortowanie" }).selectOption("alias");
  await expect(page.getByRole("heading", { name: "Atlas-szlakow" })).toBeVisible();
  for (const key of ["Meta+k", "Control+k"]) {
    await page.keyboard.press(key);
    await expect(search(page)).toBeFocused();
    await search(page).fill("cn?");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await search(page).fill("");
    await page.keyboard.press("Escape");
    await expect(search(page)).not.toBeFocused();
  }
  await expect(page.getByRole("heading", { name: "Atlas-szlakow" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("heading", { name: "Bilans-roczny" })).toBeVisible();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page.locator("#detail")).toBeFocused();
  await page.keyboard.press("c");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("https://s.example.com/Atlas-szlakow");
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Skróty klawiaturowe" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#detail")).toBeFocused();
  await page.keyboard.press("n");
  const field = page.getByLabel("Adres docelowy");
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
  await button(page, "Nowy link").click();
  await page.getByLabel("Adres docelowy").fill(url);
  await page.getByLabel("Alias", { exact: true }).fill(alias);
  await expect(page.getByLabel("Ważność od teraz")).toHaveValue("2592000");
  await button(page, "Utwórz link").click();
  await expect(page.getByRole("heading", { name: alias })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("part=1");
  await page.locator("#detail").getByRole("button", { name: "Kopiuj link", exact: true }).click();
  const short = "https://s.example.com/" + alias;
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(short);
  const event = page.waitForEvent("download");
  await button(page, "Pobierz kod QR").click();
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
  await button(page, "Pokaż pełny adres").click();
  await expect(page.locator("#full")).toHaveText(url);
  expect(page.url()).toBe(origin + "/");
  await button(page, "Ukryj").click();
  await expect(page.locator("#full")).toBeEmpty();
  await button(page, "Zmień ważność").click();
  await page.getByLabel("Ważność od teraz").selectOption("3600");
  await button(page, "Zapisz ważność").click();
  await expect(page.locator("#detail")).toContainText(/1 godz\.|60 min/);
  await button(page, "Cofnij dostęp").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(alias);
  await expect(dialog).toContainText("zarezerwowana");
  await dialog.getByRole("button", { name: "Cofnij dostęp" }).click();
  await expect(page.locator("#detail")).toContainText("Cofnięty");
  await expect(button(page, "Pokaż pełny adres")).toHaveCount(0);
});

test("A05 A12: delayed disclosure, no results, conflict refresh and session loss", async ({ page, request }) => {
  await page.goto("/");
  await selectRow(page, "Bilans-roczny");
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/Bilans-roczny/reveal", async route => {
    await blocked;
    await route.fulfill({ json: { url: "https://example.net/private-stale" } });
  });
  const pending = page.waitForRequest("**/Bilans-roczny/reveal");
  await button(page, "Pokaż pełny adres").click();
  await pending;
  await selectRow(page, "Brandbook");
  release();
  await expect(page.locator("#full")).toBeEmpty();
  await button(page, "Pokaż pełny adres").click();
  await expect(page.locator("#full")).toContainText("/private");
  await selectRow(page, "Dane-API");
  await expect(page.locator("#full")).toBeEmpty();
  await search(page).fill("no-such-record");
  await expect(page.getByText("Brak wyników", { exact: true })).toBeVisible();
  await search(page).fill("");
  await selectRow(page, "Dane-API");
  await button(page, "Zmień ważność").click();
  await request.delete(endpoint + "/Dane-API", { headers });
  await page.getByLabel("Ważność od teraz").selectOption("3600");
  await button(page, "Zapisz ważność").click();
  await expect(page.locator("#detail")).toContainText("Cofnięty");
  await selectRow(page, "Brandbook");
  await button(page, "Pokaż pełny adres").click();
  await expect(page.locator("#full")).toContainText("/private");
  await page.route("**/api/links**", route => route.fulfill({ status: 401 }));
  await search(page).fill("a");
  await expect(page.getByText("Sesja wygasła", { exact: true })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("/private");
  await expect(page.locator("body")).not.toContainText("Brandbook");
});

test("A12: storage errors can be retried", async ({ page }) => {
  await page.route("**/api/links**", route => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto("/");
  await button(page, "Spróbuj ponownie").click();
  await expect(page.getByRole("button", { name: "Szczegóły: Brandbook" })).toBeVisible();
});

test("A05 A10 A13: mobile detail closes cleanly and long aliases keep all actions accessible", async ({ page, request }) => {
  const name = "LongAlias_" + "X".repeat(54);
  await create(request, name, "d".repeat(60) + ".example.org", 259195);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await selectRow(page, name);
  await fits(page);
  await button(page, "Pokaż pełny adres").click();
  await expect(page.locator("#full")).toContainText("/private");
  await page.keyboard.press("Escape");
  await expect(page.locator("#full")).toBeEmpty();
  await expect(page.getByRole("button", { name: "Szczegóły: " + name })).toBeFocused();
  await selectRow(page, name);
  await expect(page.locator("#detail")).toContainText("Za 3 dni");
});

test("A05 A12: an open address disappears on expiry and the former domain stops matching", async ({ page, request }) => {
  await page.goto("/");
  await create(request, "ShortTTL", "temporary.example.org", 4);
  await search(page).fill("temporary");
  await selectRow(page, "ShortTTL");
  await button(page, "Pokaż pełny adres").click();
  await expect(page.locator("#full")).toContainText("/private");
  await expect(page.getByText("Brak wyników", { exact: true })).toBeVisible({ timeout: 7500 });
  await expect(page.locator("#full")).toBeEmpty();
  await search(page).fill("ShortTTL");
  await expect(page.locator("#detail")).toContainText("Wygasł");
  await expect(page.locator("body")).not.toContainText("temporary.example.org");
});

test("A11: automatic alias, custom local time, permanent deadline, duplicate and validation", async ({ page }) => {
  await page.goto("/");
  await button(page, "Nowy link").click();
  await page.getByLabel("Adres docelowy").fill("https://docs.example.org/example");
  await page.getByLabel("Alias", { exact: true }).fill("Brandbook");
  await button(page, "Utwórz link").click();
  await expect(page.getByRole("alert")).toContainText("zarezerwowany");
  await page.getByLabel("Alias", { exact: true }).fill("api");
  await button(page, "Utwórz link").click();
  await expect(page.getByRole("alert")).toContainText("Sprawdź");
  await page.getByLabel("Alias", { exact: true }).fill("");
  await page.getByLabel("Ważność od teraz").selectOption("custom");
  await page.getByLabel("Data i godzina lokalna").fill("2035-01-15T12:15:00");
  await button(page, "Utwórz link").click();
  await expect(page.locator("#selected")).toHaveText(/^[A-Za-z0-9_-]{16}$/);
  await expect(page.locator("#expires")).toContainText("12:15");
  await button(page, "Zmień ważność").click();
  await page.getByLabel("Ważność od teraz").selectOption("permanent");
  await button(page, "Zapisz ważność").click();
  await expect(page.locator("#expires")).toHaveText("Bezterminowo");
});

test("A04 A11: loading a second page keeps the edited alias selected", async ({ page, request }) => {
  for (let i = 0; i < 53; i++) await create(request, "paged-" + String(i).padStart(2, "0"), "page.example.net");
  await page.goto("/");
  await search(page).fill("paged-");
  await page.getByRole("combobox", { name: "Sortowanie" }).selectOption("alias");
  await expect(page.locator(".row")).toHaveCount(50);
  await button(page, "Wczytaj kolejne").click();
  await expect(page.locator(".row")).toHaveCount(53);
  await selectRow(page, "paged-52");
  await button(page, "Zmień ważność").click();
  await page.getByLabel("Ważność od teraz").selectOption("604800");
  await button(page, "Zapisz ważność").click();
  await expect(page.locator("#notice")).toContainText("Zapisano");
  await expect(page.locator("#selected")).toHaveText("paged-52");
  await expect(page.locator(".row")).toHaveCount(53);
});
