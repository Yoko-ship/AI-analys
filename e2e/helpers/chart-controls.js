// The buttons of the price chart (shared/PriceChart.jsx), pressed the way a reader does.
import { expect } from "@playwright/test";

const INTERVAL_NAMES = { m1: "1 мин", m3: "3 мин", m5: "5 мин", m10: "10 мин", m15: "15 мин", m30: "30 мин", H: "1 час", D: "День", W: "Неделя", M: "Месяц" };
const PERIOD_KEYS = { "1Д": "1d", "1Н": "1w", "1М": "1m", "3М": "3m", "6М": "6m", YTD: "ytd", "1Г": "1y", "3Г": "3y", "5Л": "5y", Макс: "max" };

/** Opens a menu, does something in it and closes it if it is still there. */
export async function inMenu(page, id, act = async () => {}) {
  const panel = page.getByTestId(`chart-menu-${id}`);
  if (!await panel.count()) await page.getByTestId(`chart-${id}`).click();
  await expect(panel).toBeVisible();
  const result = await act(panel);
  if (await panel.count()) await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  return result;
}
export const pickInterval = (page, key) => inMenu(page, "interval", (panel) => panel.locator(`[data-interval="${key}"]`).click());
export const showsInterval = (page, key) => expect(page.getByTestId("chart-interval")).toContainText(INTERVAL_NAMES[key]);
/** On a phone the types are in «Ещё»; the rarer ones are there on every screen. */
export async function pickType(page, key) {
  const id = await page.getByTestId("chart-type").count() ? "type" : "more";
  await inMenu(page, id, async (panel) => {
    if (await panel.locator(`[data-type="${key}"]`).count()) await panel.locator(`[data-type="${key}"]`).click();
  });
}
export const pickRareType = (page, key) => inMenu(page, "more", async (panel) => {
  await page.getByTestId("chart-more-types").click();
  await panel.locator(`[data-type="${key}"]`).click();
});
export const toggleIndicator = (page, key) => inMenu(page, "indicators", (panel) => panel.locator(`[data-indicator="${key}"]`).click());
export const togglePeer = (page, ticker) => inMenu(page, "compare", (panel) => panel.locator(`[data-peer="${ticker}"]`).click());
export const pickTool = (page, tool) => inMenu(page, "draw", async () => {
  if (!await page.getByTestId(`draw-tool-${tool}`).count()) await page.getByTestId("draw-more").click();
  await page.getByTestId(`draw-tool-${tool}`).click();
});
export const periodButton = (page, name) => page.locator(`[data-period="${PERIOD_KEYS[name] || name}"]`);
