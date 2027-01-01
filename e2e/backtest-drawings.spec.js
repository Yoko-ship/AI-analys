import { expect, test } from "@playwright/test";
import { backtestApi, openBacktest } from "./helpers/backtest-api.js";

const stored = (page, ticker) => page.evaluate((key) => JSON.parse(localStorage.getItem(`uz_chart_drawings:${key}`))?.items || [], ticker);

test("a drawing stays on its candles after a zoom, another period and a reload; each security has its own", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&per=1y");
  await page.getByTestId("bt-draw").click();
  await expect(page.locator('.bt-stage [data-testid="drawing-tools"]')).toBeVisible();
  const box = await page.getByTestId("bt-chart").boundingBox();
  await page.keyboard.press("t");
  await expect(page.locator(".bt-stage .cdt-btn.has-list.is-on")).toHaveCount(1);
  await page.mouse.click(box.x + 150, box.y + 60);
  await page.mouse.click(box.x + 420, box.y + 110);
  await expect.poll(() => stored(page, "HMKB").then((items) => items.length)).toBe(1);
  const before = await stored(page, "HMKB");
  expect(before[0].tool).toBe("trend");
  await expect(page.locator(".bt-stage").getByTestId("draw-cursor"), "the tool is put away once drawn").toHaveAttribute("aria-pressed", "true");
  // The magnet has taken the first end down to its candle: the middle of the line is lower than between the presses.
  await page.mouse.click(box.x + 285, box.y + 92);
  await expect(page.locator(".bt-stage .cdt-color")).toHaveCount(8);
  await page.locator(".bt-stage .cdt-color").nth(3).click();
  await expect.poll(() => stored(page, "HMKB").then(([item]) => item.color)).toBe("#e5605a");
  await page.mouse.move(box.x + 300, box.y + 60, { steps: 3 });
  await page.mouse.wheel(0, -400);
  await page.locator('[data-testid=bt-periods] [data-value="3y"]').click();
  expect((await stored(page, "HMKB"))[0].points).toEqual(before[0].points);
  await page.reload();
  await page.getByTestId("bt-verdict").waitFor();
  expect((await stored(page, "HMKB"))[0].points).toEqual(before[0].points);
  await page.keyboard.press("/");
  await page.getByTestId("bt-search").fill("urts");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/t=URTS/);
  expect(await stored(page, "URTS")).toEqual([]);
});

test("typing in a field never picks a tool, and Esc closes one thing at a time", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page);
  await page.getByTestId("bt-draw").click();
  await page.getByTestId("bt-search").click();
  await page.keyboard.type("t");
  await expect(page.getByTestId("bt-search")).toHaveValue("t");
  await expect(page.locator(".bt-stage").getByTestId("draw-cursor")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("bt-search")).toHaveValue("");
  await expect(page.getByTestId("bt-search")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".bt-search-list")).toBeHidden();
  await page.getByTestId("bt-indicators").click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".bt-popover")).toHaveCount(0);
  await expect(page.locator('.bt-stage [data-testid="drawing-tools"]')).toBeVisible();
});
