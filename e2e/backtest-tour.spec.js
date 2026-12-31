import { expect, test } from "@playwright/test";
import { backtestApi, openBacktest, openSettings } from "./helpers/backtest-api.js";

const STEPS = ["security", "strategy", "rules", "risk", "save", "chart", "time", "indicators", "draw", "verdict", "tabs", "mode"];
const boxes = (page) => page.evaluate(() => {
  const read = (selector) => { const { left, top, right, bottom } = document.querySelector(selector).getBoundingClientRect(); return { left, top, right, bottom }; };
  return { tip: read(".bt-tour-tip"), hole: read(".bt-tour-hole"), screen: { width: innerWidth, height: innerHeight } };
});
const overlap = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

for (const [width, height] of [[1280, 800], [360, 740]]) {
  test(`${width}px: twelve steps, each opens its block and leaves it in sight`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height });
    await backtestApi(page);
    await openBacktest(page, "?t=HMKB&per=3y");
    await page.getByTestId("bt-tour-start").click();
    const tour = page.getByTestId("bt-tour");
    for (const [i, id] of STEPS.entries()) {
      await expect(tour).toHaveAttribute("data-step", id);
      await expect(tour).toHaveClass(/is-ready/);
      await expect(tour.locator("small")).toContainText(`${i + 1} из 12`);
      await page.waitForTimeout(1200);
      const { tip, hole, screen } = await boxes(page);
      expect(tip.left, id).toBeGreaterThanOrEqual(0);
      expect(tip.top, id).toBeGreaterThanOrEqual(0);
      expect(tip.right, id).toBeLessThanOrEqual(screen.width);
      expect(tip.bottom, id).toBeLessThanOrEqual(screen.height);
      await expect(tour.locator(":focus"), `${id}: the focus is with the tour`).toHaveCount(1);
      expect(await page.evaluate((name) => { const node = document.querySelector(`.bt-sheet [data-section="${name}"]`); return node ? node.getBoundingClientRect().top - node.closest(".bt-sheet-body").getBoundingClientRect().top : 0; }, id), `${id} is shown from its heading`).toBeGreaterThanOrEqual(-1);
      expect(overlap(tip, hole), `${id}: the tip lies over what it is about`).toBeLessThanOrEqual(1);
      expect(overlap(hole, { left: 0, top: 0, right: screen.width, bottom: screen.height }), `${id} is on the screen`).toBeGreaterThan(800);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tour-${width}-${String(i + 1).padStart(2, "0")}.png` });
      await page.keyboard.press("ArrowRight");
    }
    await expect(tour).toHaveCount(0);
    await expect(page.locator(".bt-sheet, .bt-popover, .bt-stage .cdt")).toHaveCount(0);
    await expect(page.getByTestId("bt-toast")).toContainText("Экскурсия пройдена");
    await expect(page.getByTestId("bt-whole"), "the chart is as it was").toBeDisabled();
  });
}

test("the arrows go both ways and Esc ends it", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page);
  await page.getByTestId("bt-tour-start").click();
  const tour = page.getByTestId("bt-tour");
  await expect(tour).toHaveClass(/is-ready/);
  await page.keyboard.press("ArrowRight");
  await expect(tour).toHaveAttribute("data-step", "strategy");
  await page.keyboard.press("ArrowLeft");
  await expect(tour).toHaveAttribute("data-step", "security");
  await page.keyboard.press("Escape");
  await expect(tour).toHaveCount(0);
  await expect(page.getByTestId("bt-tour-start")).toBeFocused();
});

test("after the tour the page is as it was: the open section and the tab of the report", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page);
  await openSettings(page, "account");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Сделки" }).click();
  await page.getByTestId("bt-tour-start").click();
  const tour = page.getByTestId("bt-tour");
  for (let step = 0; step < 9; step += 1) { await expect(tour).toHaveClass(/is-ready/); await page.keyboard.press("ArrowRight"); }
  await expect(tour).toHaveAttribute("data-step", "verdict");
  await page.keyboard.press("Escape");
  await expect(tour).toHaveCount(0);
  await page.getByTestId("bt-configure").click();
  await expect(page.locator('[data-section="account"]')).toHaveClass(/is-open/);
  await expect(page.getByRole("tab", { name: "Сделки" })).toHaveAttribute("aria-selected", "true");
});
