import { expect, test } from "@playwright/test";
import { backtestApi, openBacktest, openSettings, openStrategies, pickTemplate, volumePane, withGiants } from "./helpers/backtest-api.js";

const sheet = (page) => page.locator(".bt-sheet");
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

for (const width of [320, 360, 390, 768, 1280]) {
  test(`${width}px: the page never scrolls sideways, whatever is open`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await backtestApi(page);
    await openBacktest(page, "?t=UZMK&s=trsi&sl=8&tp=20&pp=50&pg=10&per=3y");
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    for (const name of ["Показатели", "Сделки", "Надёжность", "Сравнение"]) {
      await page.getByRole("tab", { name }).click();
      await page.waitForTimeout(250);
      expect(await sideways(page), name).toBeLessThanOrEqual(0);
    }
    await page.getByTestId("bt-time").click();
    await page.waitForTimeout(450);
    expect(await sideways(page), "свечи и период").toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
    await openStrategies(page);
    await page.waitForTimeout(450);
    expect(await sideways(page), "strategies").toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
    await page.getByTestId("bt-search").click();
    expect(await sideways(page), "search").toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
    for (const id of ["rules", "risk", "account"]) {
      await openSettings(page, id);
      await page.waitForTimeout(380);
      expect(await sideways(page), id).toBeLessThanOrEqual(0);
      expect(await page.locator(`[data-section="${id}"]`).evaluate((node) => [...node.querySelectorAll("*")].filter((one) => one.getClientRects().length && !one.closest(".bt-sr") && one.getBoundingClientRect().right > node.getBoundingClientRect().right + 1).map((one) => one.className))).toEqual([]);
    }
  });
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });

  test("two buttons over the chart open the strategies and the settings, with the result as it changes", async ({ page }) => {
    await backtestApi(page);
    await openBacktest(page, "?t=HMKB&per=3y");
    await expect(page.locator(".bt-phone-bar"), "nothing is pinned to the bottom").toHaveCount(0);
    const order = await page.evaluate(() => [".bt-security-search", "[data-testid=bt-against]", "[data-testid=bt-strategy]", "[data-testid=bt-chart]", "[data-testid=bt-period]", ".bt-tabs"].map((selector) => document.querySelector(selector).getBoundingClientRect().top));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    await expect(page.getByTestId("bt-divider")).toHaveCount(0);
    await expect(page.getByTestId("bt-expand")).toHaveCount(0);
    await pickTemplate(page, "rsi");
    await expect(sheet(page), "a choice closes the list").toHaveCount(0);
    await openSettings(page, "risk");
    const result = page.getByTestId("bt-show-result");
    await expect(result).toContainText("Результат");
    const before = await result.innerText();
    await page.getByTestId("bt-stop").fill("3");
    await expect(result).not.toHaveText(before);
    await result.click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.locator(".bt-report")).toBeInViewport();
  });

  test("a sheet closes by the cross, the shade, Esc and a pull; the page under it stands still", async ({ page }) => {
    await backtestApi(page);
    await openBacktest(page);
    const open = async () => { await page.getByTestId("bt-configure").click(); await expect(sheet(page)).toBeVisible(); await page.waitForTimeout(480); };
    await open();
    const at = await page.evaluate(() => scrollY);
    await page.mouse.move(200, 500);
    await page.mouse.wheel(0, 3000);
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => scrollY)).toBe(at);
    await sheet(page).getByRole("button", { name: "Закрыть" }).click();
    await expect(sheet(page)).toHaveCount(0);
    await open();
    await page.getByTestId("bt-shade").click({ position: { x: 100, y: 20 } });
    await expect(sheet(page)).toHaveCount(0);
    await open();
    await page.keyboard.press("Escape");
    await expect(sheet(page)).toHaveCount(0);
    await open();
    const head = await page.locator(".bt-grab").boundingBox();
    await page.mouse.move(head.x + 120, head.y + 12);
    await page.mouse.down();
    await page.mouse.move(head.x + 120, head.y + 60, { steps: 4 });
    expect(await sheet(page).evaluate((node) => new DOMMatrix(getComputedStyle(node).transform).m42)).toBeCloseTo(48, 0);
    await page.mouse.move(head.x + 120, head.y + 200, { steps: 6 });
    await page.mouse.up();
    await expect(sheet(page)).toHaveCount(0);
    await open();
    await page.mouse.move(head.x + 120, head.y + 12);
    await page.mouse.down();
    await page.mouse.move(head.x + 120, head.y + 50, { steps: 10 });
    await page.waitForTimeout(200);
    await page.mouse.up();
    await page.waitForTimeout(450);
    await expect(sheet(page), "a short pull lets go").toBeVisible();
  });

  test("targets are big enough for a finger", async ({ page }) => {
    await backtestApi(page);
    await openBacktest(page, "?t=HMKB&s=trsi");
    const small = (root) => page.locator(root).evaluate((node) => [...node.querySelectorAll("button, select, input:not([type=checkbox])")].filter((one) => one.checkVisibility({ visibilityProperty: true }) && !one.closest(".bt-events, .cdt"))
      .map((one) => ({ box: one.getBoundingClientRect(), name: `${one.className} ${one.innerText || one.getAttribute("aria-label")}` }))
      .filter(({ box }) => box.height < 43.5).map(({ name, box }) => `${name}: ${box.height}`));
    expect(await small(".bt-page")).toEqual([]);
    await openStrategies(page);
    await page.waitForTimeout(450);
    expect(await small(".bt-sheet"), "strategies").toEqual([]);
    await page.keyboard.press("Escape");
    await expect(sheet(page)).toHaveCount(0);
    for (const id of ["rules", "risk", "account"]) {
      await openSettings(page, id);
      await page.waitForTimeout(350);
      expect(await small(".bt-sheet"), id).toEqual([]);
    }
  });

  for (const width of [320, 390]) {
    test(`${width}px: «Поделиться» opens a menu that fits the screen, with the link by hand if it is not copied`, async ({ page }) => {
      await page.setViewportSize({ width, height: 780 });
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
        document.execCommand = () => false;
      });
      await backtestApi(page);
      await openBacktest(page, "?t=HMKB&s=trsi&per=3y");
      const button = page.getByTestId("bt-share");
      expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(43.5);
      await button.tap();
      const menu = page.getByRole("dialog", { name: "Поделиться", exact: true });
      const fits = () => menu.evaluate((node) => { const box = node.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight && node.scrollWidth <= node.clientWidth; });
      await expect(menu.getByRole("link", { name: "Telegram" })).toBeInViewport();
      await expect.poll(fits).toBe(true);
      await menu.getByRole("button", { name: "Копировать ссылку" }).tap();
      await expect(menu.getByRole("textbox", { name: "Ссылка" })).toBeInViewport();
      await expect.poll(fits).toBe(true);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });
  }

  test("the columns of volume are tall enough to read, and the price keeps its room", async ({ page }) => {
    await backtestApi(page, { histories: withGiants() });
    await openBacktest(page, "?t=HMKB&s=bh&per=1y");
    await page.waitForTimeout(500);
    const pane = await volumePane(page), sorted = [...pane.columns].sort((a, b) => a - b);
    expect(sorted[sorted.length >> 1], "a usual day").toBeGreaterThanOrEqual(20);
    expect(pane.height).toBeGreaterThanOrEqual(120);
    expect(pane.arrows).toHaveLength(2);
    const chart = await page.getByTestId("bt-chart").boundingBox();
    expect(pane.y - chart.y, "the price").toBeGreaterThanOrEqual(260);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });

  test("a finger moves the page over the chart up and down", async ({ page }) => {
    await backtestApi(page);
    await openBacktest(page);
    expect(await page.locator('[data-testid="bt-chart"] .lw-canvas').evaluate((node) => getComputedStyle(node).touchAction)).toMatch(/pan-y|auto|manipulation/);
  });
});
