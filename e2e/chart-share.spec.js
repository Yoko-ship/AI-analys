// «Поделиться» on the advanced chart: the link is the chart as the reader has
// it set up, and the menu works on a phone and in full screen.
import { test, expect } from "@playwright/test";
import { inMenu, periodButton, pickType } from "./helpers/chart-controls.js";

const SECURITY = { name: "Universal Bank", company_name: "Universal Bank", security_type: "stock",
  last_price: 8200, close_price: 8200, industry: "Banks" };
const points = Array.from({ length: 400 }, (_, i) => {
  const date = new Date(Date.now() - (400 - i) * 864e5).toISOString().slice(0, 10);
  return { date, open: 8000, high: 8200, low: 7900, close: 8000 + (i % 9) * 20, value: 1e7 };
});

async function open(page, path) {
  await page.addInitScript(() => {
    localStorage.setItem("uz_stock_analyzer_token", "e2e-token");
    sessionStorage.setItem("uz_sponsor_seen", "1");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (value) => { window.copiedLink = value; },
    } });
  });
  await page.route("**/api/**", (route) => {
    const at = new URL(route.request().url()).pathname;
    const json = (body) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    if (at === "/api/securities") return json({ ok: true, securities: { UNVB: SECURITY } });
    if (at === "/api/securities/UNVB/info") return json({ ok: true, security: SECURITY });
    if (at === "/api/price-history/UNVB") return json({ ok: true, points, adjustments: [] });
    if (at === "/api/company/UNVB/metrics") return json({ ok: true, quality: { candles_enabled: true } });
    if (at === "/api/auth/me") return json({ user: { id: 1, email: "reader@example.com", full_name: "Reader" } });
    return json({});
  });
  await page.goto(path);
  await expect(page.locator(".ac-canvas")).toBeVisible();
}

test("the shared link reopens the same chart", async ({ page }) => {
  await open(page, "/chart/UNVB");
  await periodButton(page, "3М").click();
  await pickType(page, "line");
  let telegram;
  await inMenu(page, "more", async (menu) => {
    await page.getByTestId("chart-share").click();
    await menu.getByRole("button", { name: "Копировать ссылку" }).click();
    await expect(menu.getByRole("button", { name: "Ссылка скопирована" })).toBeVisible();
    telegram = new URL(await menu.getByRole("link", { name: "Telegram" }).getAttribute("href"));
  });
  const link = await page.evaluate(() => window.copiedLink);
  expect(link).toContain("/chart/UNVB?range=3m&type=");
  expect(telegram.searchParams.get("url")).toBe(link);

  const type = await page.locator(".ac-canvas").getAttribute("data-chart-type");
  await page.goto(link);
  await expect(page.locator(".ac-canvas")).toHaveAttribute("data-chart-type", type);
  await expect(periodButton(page, "3М")).toHaveAttribute("aria-pressed", "true");
});

for (const [name, size] of [["small phone", { width: 360, height: 740 }], ["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }], ["sideways phone", { width: 844, height: 390 }]]) {
  test(`the menu fits the screen and Escape closes only the menu (${name})`, async ({ page }, info) => {
    await page.setViewportSize(size);
    await open(page, "/chart/UNVB");
    const more = page.getByTestId("chart-more"), menu = page.getByTestId("chart-menu-more"), full = page.locator(".price-chart.is-full");
    for (const fullscreen of [false, true]) {
      if (fullscreen) await page.getByTestId("chart-full").click();
      await more.click();
      await page.getByTestId("chart-share").click();
      await expect(menu.getByRole("link", { name: "Telegram" })).toBeInViewport();
      await expect.poll(() => menu.evaluate((node) => {
        const box = node.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
      })).toBe(true);
      await page.screenshot({ path: info.outputPath(`share-${fullscreen ? "full" : "page"}.png`) });
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await expect(full).toHaveCount(fullscreen ? 1 : 0);
    }
    await page.getByTestId("chart-full").click();
    await expect(full).toHaveCount(0);
    if (size.width < 620) {
      // On a phone the menus share one row, nothing cut off.
      const tops = await page.locator(".pc-toolbar .pc-btn").evaluateAll((nodes) => nodes.map((node) => {
        if (node.scrollWidth > node.clientWidth + 1) throw new Error(`${node.textContent} is cut off`);
        return Math.round(node.getBoundingClientRect().top);
      }));
      expect(new Set(tops).size).toBe(1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
