// The backtest as one screen: the rows, the trades on the chart, own dates, the divider and the tabs.
import { expect, test } from "@playwright/test";
import { backtestApi, openBacktest, openSettings, openStrategies, plain } from "./helpers/backtest-api.js";

const chart = (page) => page.getByTestId("bt-chart");
const step = (page) => page.getByTestId("bt-stepper");
const rows = (page) => page.getByTestId("bt-trades").locator("tbody tr");
const tab = (page, name) => page.getByRole("tab", { name });
const dates = async (page) => [await page.getByTestId("bt-from").inputValue(), await page.getByTestId("bt-to").inputValue()];

test("1360×960: the rows, the chart, the tabs, the main figures and the capital are seen without scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 960 });
  await backtestApi(page);
  await openBacktest(page);
  await expect(page.locator(".bt-panel, .bt-layout")).toHaveCount(0);
  const tops = await page.evaluate(() => [".bt-security-row", ".bt-topbar", "[data-testid=bt-chart]", "[data-testid=bt-period]", "[data-testid=bt-divider]", ".bt-tabs", "[data-testid=bt-tiles]", "[data-testid=bt-equity]"].map((one) => { const { top, bottom } = document.querySelector(one).getBoundingClientRect(); return [top, bottom]; }));
  for (let i = 1; i < tops.length; i += 1) expect(tops[i][0]).toBeGreaterThanOrEqual(tops[i - 1][1] - 1);
  expect(tops.at(-1)[1]).toBeLessThanOrEqual(960);
  expect(plain(await page.getByTestId("bt-against").innerText())).toMatch(/^[+-][\d,]+% против [+-][\d,]+%, если просто держать$/);
  const width = await chart(page).evaluate((node) => node.offsetWidth / document.querySelector(".bt-terminal").offsetWidth);
  expect(width).toBeGreaterThan(0.95);
});

test("the switch of the modes stands in one place, and the share goes with it", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=URTS&s=rsi&per=3y");
  const place = async () => { const { x, y } = await page.locator("[data-tour=mode]").boundingBox(); return [Math.round(x), Math.round(y)]; };
  // The page comes in with a movement of its own: measured once it stands.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((one) => one.effect.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => null))));
  const before = await place();
  await page.locator('[data-tour=mode] [data-value="sim"]').click();
  await expect(page.getByTestId("bt-sim")).toBeAttached();
  expect(await place()).toEqual(before);
  await page.locator('[data-tour=mode] [data-value="backtest"]').click();
  await expect(page).toHaveURL(/t=URTS&s=rsi.*per=3y/);
});

test("one window is open at a time; the settings leave the last result while a value is wrong", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&per=3y");
  await openSettings(page, "risk");
  const shown = await page.getByTestId("bt-against").innerText();
  await page.getByTestId("bt-stop").fill("500");
  await expect(page.getByTestId("bt-wrong")).toContainText("от 0 до 99");
  await expect(page.getByTestId("bt-against")).toHaveText(shown);
  await expect(page.locator(".bt-popover")).toHaveCount(1);
  await openStrategies(page);
  await expect(page.locator(".bt-popover")).toHaveCount(1);
  await expect(page.locator(".bt-popover .bt-group h3")).toHaveText(["По тренду", "На отскоке", "Другие"]);
  await expect(page.locator(".bt-template small")).toHaveCount(11);
  await page.mouse.click(700, 740);
  await expect(page.locator(".bt-popover"), "a press outside closes it").toHaveCount(0);
});

test("a trade picked in the table or on the chart is the same one; Esc and «Весь тест» bring the period back", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 960 });
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&per=3y");
  await tab(page, "Сделки").click();
  const count = await rows(page).count();
  expect(count).toBeGreaterThan(3);
  await expect(chart(page)).toHaveAttribute("data-boxes", String(count));
  await rows(page).nth(1).click();
  await expect(rows(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(chart(page)).toHaveAttribute("data-selected", String(count - 1));
  await expect(step(page)).toContainText(`Сделка ${count - 1} из ${count}`);
  await expect(page.getByTestId("bt-whole")).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(chart(page)).not.toHaveAttribute("data-selected");
  await expect(page.getByTestId("bt-whole")).toBeDisabled();
  // By the keyboard, and the second press takes it off.
  await rows(page).first().focus();
  await page.keyboard.press("Enter");
  await expect(chart(page)).toHaveAttribute("data-selected", String(count));
  await page.keyboard.press("Enter");
  await expect(chart(page)).not.toHaveAttribute("data-selected");
  // The trade fills the middle of the chart: a press there is a press on it.
  await rows(page).first().click();
  await page.keyboard.press("Escape");
  await page.getByTestId("bt-next").click();
  await page.waitForTimeout(300);
  await tab(page, "Обзор").click();
  await page.evaluate(() => window.scrollTo(0, 0));
  const box = await chart(page).boundingBox();
  await page.mouse.click(box.x + box.width * 0.46, box.y + 70);
  await expect(chart(page), "a second press on it takes it off").not.toHaveAttribute("data-selected");
  await page.mouse.click(box.x + box.width * 0.46, box.y + 70);
  await expect(chart(page)).toHaveAttribute("data-selected", "1");
  await expect(tab(page, "Сделки"), "and its row is shown").toHaveAttribute("aria-selected", "true");
  await expect(rows(page).last()).toBeInViewport();
  await openSettings(page, "risk");
  await page.getByTestId("bt-stop").fill("4");
  await expect(chart(page), "another result has other trades").not.toHaveAttribute("data-selected");
});

test("the steps go round the trades, by the arrows of the chart too, and are not there without trades", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&per=3y");
  const count = Number(await tab(page, "Сделки").locator(".bt-count").innerText());
  await expect(step(page)).toContainText(new RegExp(`^${count} сдел`));
  await page.getByTestId("bt-next").click();
  await expect(step(page)).toContainText(`Сделка 1 из ${count}`);
  await page.getByTestId("bt-previous").click();
  await expect(step(page)).toContainText(`Сделка ${count} из ${count}`);
  await page.locator('[data-testid="bt-chart"] .lw-canvas').focus();
  await page.keyboard.press("ArrowRight");
  await expect(step(page)).toContainText(`Сделка 1 из ${count}`);
  await page.keyboard.press("ArrowLeft");
  await expect(step(page)).toContainText(`Сделка ${count} из ${count}`);
  await page.getByTestId("bt-whole").click();
  await page.getByTestId("bt-trades-shown").click();
  await expect(chart(page)).toHaveAttribute("data-markers", "0");
  await expect(chart(page)).toHaveAttribute("data-boxes", "0");
  await openSettings(page, "rules");
  await page.getByTestId("bt-clear-rules").click();
  await expect(step(page)).toHaveCount(0);
});

test("own dates: typed, they count at once, live in the address and give the same result by a link", async ({ page, context }) => {
  await backtestApi(page);
  await openBacktest(page);
  expect(await dates(page), "they are always filled").toEqual(["2025-12-30", "2026-12-29"]);
  // A Saturday: the test starts on the next trading day.
  await page.getByTestId("bt-from").fill("2025-03-01");
  await expect(page).toHaveURL(/from=2025-03-0[13]/);
  expect((await dates(page))[0]).toBe("2025-03-03");
  await page.getByTestId("bt-to").fill("2025-11-30");
  expect(await dates(page)).toEqual(["2025-03-03", "2025-11-28"]);
  await expect(page.locator('[data-testid=bt-periods] [aria-pressed="true"]')).toHaveCount(0);
  await expect(page.getByTestId("bt-range")).toContainText("3 мар. 25 г. — 28 нояб. 25 г.");
  const said = await page.getByTestId("bt-verdict").innerText();
  const other = await context.newPage();
  await backtestApi(other);
  await openBacktest(other, `${new URL(page.url()).search}&per=5y`);
  expect(await other.getByTestId("bt-verdict").innerText(), "with both dates the period says nothing").toBe(said);
  await other.close();
  await page.getByTestId("bt-to").fill("2025-03-05");
  await expect(page.getByTestId("bt-dates-wrong")).toHaveText("Нужно хотя бы 5 торговых дней");
  await expect(page.getByTestId("bt-verdict"), "what was counted stays").toHaveText(said);
  await page.locator('[data-testid=bt-periods] [data-value="1y"]').click();
  await expect(page).not.toHaveURL(/from=/);
  await expect(page.getByTestId("bt-dates-wrong")).toHaveCount(0);
  await openBacktest(page, "?t=HMKB&from=2026-02-31&to=2026-05-01");
  await expect(page.locator('[data-testid=bt-periods] [aria-pressed="true"]'), "dates that are none are a year").toHaveText("1Г");
});

test("the bounds of the test are moved on the chart, by the mouse and by the arrows", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&from=2025-09-01&to=2026-06-30");
  const bound = page.getByTestId("bt-bound-to"), box = await bound.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 260, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await dates(page))[1] < "2026-06-01").toBe(true);
  const [from, to] = await dates(page);
  expect(from).toBe("2025-09-01");
  await expect(page).toHaveURL(new RegExp(`to=${to}`));
  await page.getByTestId("bt-bound-from").focus();
  await page.keyboard.press("ArrowRight");
  expect(await dates(page)).toEqual(["2025-09-02", to]);
});

test("the dates stay with another share; one without them says so and shows its year", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&from=2026-09-01&to=2026-12-01");
  const pick = async (ticker) => { await page.keyboard.press("/"); await page.getByTestId("bt-search").fill(ticker); await page.keyboard.press("Enter"); };
  await pick("URTS");
  await expect(page).toHaveURL(/t=URTS.*from=2026-09-01&to=2026-12-01/);
  await pick("GONE");
  await expect(page.getByTestId("bt-toast")).toContainText("За эти даты у GONE меньше 5 торговых дней");
  await expect(page).not.toHaveURL(/from=2026/);
});

test("the divider moves by the mouse and the arrows, stays after a reload, and the report takes the whole screen", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 960 });
  await backtestApi(page);
  await openBacktest(page);
  const divider = page.getByTestId("bt-divider"), height = async () => Number(await divider.getAttribute("aria-valuenow"));
  await expect(divider).toHaveAttribute("aria-valuenow", "350");
  await divider.focus();
  await page.keyboard.press("ArrowUp");
  expect(await height()).toBe(380);
  await page.keyboard.press("End");
  expect(await height()).toBe(210);
  await page.waitForTimeout(100);
  const box = await divider.boundingBox();
  await page.mouse.move(box.x + 600, box.y + 6);
  await page.mouse.down();
  await page.mouse.move(box.x + 600, box.y - 94, { steps: 5 });
  await page.mouse.up();
  expect(await height()).toBe(310);
  await page.reload();
  await page.getByTestId("bt-verdict").waitFor();
  expect(await height()).toBe(310);
  await page.getByTestId("bt-expand").click();
  await expect(chart(page)).toBeHidden();
  await expect(page.getByTestId("bt-expand")).toHaveText("Вернуть график");
  await page.getByTestId("bt-expand").click();
  await expect(chart(page)).toBeVisible();
});

test("the pointer over one chart shows the same day on the other", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 960 });
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&per=3y");
  await expect(page.getByTestId("bt-at")).toHaveCount(0);
  const last = await page.getByTestId("bt-values").innerText();
  await chart(page).hover({ position: { x: 500, y: 90 } });
  await expect(page.getByTestId("bt-at")).toContainText(/\d\s\d{3}\s\d{3} сум/);
  const day = (await page.getByTestId("bt-at").innerText()).split(/\s{2}/)[0];
  expect(plain(await page.getByTestId("bt-values").innerText())).toContain(plain(day));
  await page.getByTestId("bt-equity").hover({ position: { x: 300, y: 60 } });
  await expect(page.getByTestId("bt-values")).not.toHaveText(last);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(700, 130);
  await expect(page.getByTestId("bt-at")).toHaveCount(0);
  await page.getByTestId("bt-hold-shown").uncheck();
  await expect(page.getByTestId("bt-hold-shown")).not.toBeChecked();
});

test("the search: another keyboard layout, the easy ones, an industry", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page);
  await page.keyboard.press("/");
  const found = page.locator(".bt-option");
  await page.getByTestId("bt-search").fill("рьли");
  await expect(found).toHaveCount(1);
  await expect(found).toHaveAttribute("data-ticker", "HMKB");
  await page.getByTestId("bt-search").fill("");
  await page.locator('[data-filter="easy"]').click();
  await expect(found).toHaveCount(2);
  await page.locator('[data-filter="sector:metals"]').click();
  await expect(found).toHaveCount(2);
  await expect(page.getByTestId("bt-search"), "the keyboard stays with the field").toBeFocused();
});
