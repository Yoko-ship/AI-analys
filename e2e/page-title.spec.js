import { expect, test } from "@playwright/test";
import { refuseGuests } from "./helpers/guest-site.js";

// The server names a page after the sign-in screen where a visitor meets that screen.
const GATE = "Войдите в аккаунт | UZStock", APP = "UZStock — фондовый рынок Узбекистана", STORY = "Банк выплатит дивиденды";

async function open(page, path, { signedIn, title = GATE, marked = true }) {
  await page.addInitScript(signed => {
    localStorage.setItem("uz_track_internal", "1");
    sessionStorage.setItem("uz_sponsor_seen", "1");
    if (signed) localStorage.setItem("uz_stock_analyzer_token", "test-token");
  }, signedIn);
  await page.route("**/api/**", route => new URL(route.request().url()).pathname === "/api/auth/me"
    ? route.fulfill(signedIn === true ? { json: { user: { id: 1, email: "reader@example.test", full_name: "Reader" } } } : { status: 401, json: { detail: "expired" } })
    : route.fulfill({ json: { ok: true, items: [], rows: [], stocks: [], companies: [], securities: {}, sources: {}, categories: {} } }));
  if (marked) await refuseGuests(page);
  await page.route(url => url.pathname === path, async route => {
    const response = await route.fetch(), html = await response.text();
    await route.fulfill({ response, body: html.replace(/<title>.*?<\/title>/s, `<title>${title}</title>${marked ? '<meta name="uz-title" content="sign-in" />' : ""}`) });
  });
  await page.goto(path);
}

for (const path of ["/news", "/market", "/catalog"]) test(`a signed-in reader's tab does not ask them to sign in on ${path}`, async ({ page }) => {
  await open(page, path, { signedIn: true });
  await expect(page).toHaveTitle(APP);
});

test("a visitor's tab names the sign-in screen they see", async ({ page }) => {
  await open(page, "/news", { signedIn: false });
  await expect(page.locator("input[type=password]").first()).toBeVisible();
  await expect(page).toHaveTitle(GATE);
});

test("a session that has run out gives the sign-in title back", async ({ page }) => {
  await open(page, "/news", { signedIn: "expired" });
  await expect(page.locator("input[type=password]").first()).toBeVisible();
  await expect(page).toHaveTitle(GATE);
});

test("a page open to everyone keeps its own title for a visitor", async ({ page }) => {
  await open(page, "/market", { signedIn: false, title: "Рынок UZSE | UZStock", marked: false });
  await expect(page.locator(".view-market")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveTitle("Рынок UZSE | UZStock");
});

test("a page's own title stays for a signed-in reader", async ({ page }) => {
  await open(page, "/news/10738", { signedIn: true, title: STORY, marked: false });
  await page.waitForTimeout(800);
  await expect(page).toHaveTitle(STORY);
});
