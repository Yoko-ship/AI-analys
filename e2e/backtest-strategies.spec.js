import { expect, test } from "@playwright/test";
import { backtestApi, openBacktest, plain } from "./helpers/backtest-api.js";

const mine = (page) => page.getByTestId("bt-mine");
const row = (page, name) => mine(page).locator("li", { hasText: name });
const verdict = async (page) => plain(await page.getByTestId("bt-verdict").innerText());
async function save(page, name) {
  await page.getByTestId("bt-save").click();
  await page.getByLabel("Название стратегии").fill(name);
  await page.keyboard.press("Enter");
  await expect(row(page, name)).toBeVisible();
}

for (const member of [false, true]) {
  test(`${member ? "a member's strategies live in the profile" : "a guest's strategies live in this browser, with an offer to sign in"}`, async ({ page }) => {
    const { kept } = await backtestApi(page, { member });
    await openBacktest(page, "?t=HMKB&s=trsi&per=3y&sl=8");
    const said = await verdict(page);
    await save(page, "Тренд по банкам");
    await expect(page.getByTestId("bt-toast")).toContainText("Стратегия «Тренд по банкам» сохранена");
    await expect(row(page, "Тренд по банкам").locator("[title^='Результат при сохранении: HMKB, D · 3Г']")).toHaveText(/%$/);
    await expect(page.locator('[data-section="strategy"] h2 span')).toHaveText("Тренд по банкам");
    await expect(page.getByTestId("bt-guest-offer")).toHaveCount(member ? 0 : 1);
    if (member) {
      expect(Object.keys(kept[0]).sort()).toEqual(["id", "name", "result", "strategy"]);
      expect(Object.keys(kept[0].result).sort()).toEqual(["net_pct", "where"]);
      expect(await page.evaluate(() => localStorage.getItem("uz_backtest_strategies"))).toBeNull();
    }
    await page.locator('[data-template="macd"]').click();
    await save(page, "Вторая");

    await page.reload();
    await expect(mine(page).locator("li")).toHaveCount(2);
    await row(page, "Тренд по банкам").locator(".bt-mine-open").click();
    await expect.poll(() => verdict(page)).toBe(said);

    await row(page, "Вторая").getByRole("button", { name: /Переименовать/ }).click();
    await page.getByTestId("bt-rename").fill("Тренд по банкам");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bt-toast")).toContainText("Такое имя уже есть");
    await page.getByTestId("bt-rename").fill("Другая");
    await page.keyboard.press("Enter");
    await expect(row(page, "Другая")).toBeVisible();

    await row(page, "Другая").getByRole("button", { name: /Удалить/ }).click();
    await expect(mine(page).locator("li")).toHaveCount(1);
    await page.getByTestId("bt-toast").getByRole("button", { name: "Вернуть" }).click();
    await expect(mine(page).locator("li").first()).toContainText("Другая");
    await mine(page).getByRole("button", { name: "Удалить все" }).click();
    await expect(mine(page).locator("li")).toHaveCount(0);
    await page.getByTestId("bt-toast").getByRole("button", { name: "Вернуть" }).click();
    await expect(mine(page).locator("li")).toHaveCount(2);
    await expect(mine(page).locator("li").first()).toContainText("Другая");
    await page.reload();
    await expect(mine(page).locator("li")).toHaveCount(2);
  });
}

test("the same name replaces, after saying so", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page);
  await save(page, "Моя");
  await page.locator('[data-template="macd"]').click();
  await page.getByTestId("bt-save").click();
  await page.getByLabel("Название стратегии").fill("моя");
  await expect(page.getByTestId("bt-save-form")).toContainText("она будет заменена");
  await page.keyboard.press("Enter");
  await expect(mine(page).locator("li")).toHaveCount(1);
  await expect(mine(page)).toContainText("MACD");
});

test("fifty is the limit, and nothing without a condition to buy is saved", async ({ page }) => {
  await backtestApi(page);
  await page.addInitScript(() => {
    if (localStorage.getItem("uz_backtest_strategies")) return;
    const side = (id, params) => ({ id, params }), rule = { left: side("sma", { n: 10 }), op: "xa", right: side("sma", { n: 30 }) };
    localStorage.setItem("uz_backtest_strategies", JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ id: `s${i}`, name: `Номер ${i}`, strategy: { buy: [rule], sell: [] } }))));
  });
  await openBacktest(page);
  await expect(mine(page).locator("li")).toHaveCount(50);
  await page.getByTestId("bt-save").click();
  await page.getByLabel("Название стратегии").fill("Лишняя");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("bt-toast")).toContainText("до 50 стратегий");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("bt-save-form")).toHaveCount(0);
  await page.locator('[data-section="rules"] h2 button').click();
  await page.getByTestId("bt-clear-rules").click();
  await page.getByTestId("bt-save").click();
  await expect(page.getByTestId("bt-toast")).toContainText("Нечего сохранять");
});

test("a strategy that came by a link can be kept", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&s=sma&f=10&sl=8&per=3y");
  await page.getByTestId("bt-shared").getByRole("button", { name: "Сохранить себе" }).click();
  await page.getByLabel("Название стратегии").fill("От друга");
  await page.keyboard.press("Enter");
  await expect(row(page, "От друга")).toBeVisible();
  await expect(page.getByTestId("bt-shared")).toHaveCount(0);
});

test("a change the profile refuses is taken back and said", async ({ page }) => {
  const { fail } = await backtestApi(page, { member: true });
  await openBacktest(page);
  await save(page, "Моя");
  fail.add("/api/backtest/strategies/");
  await row(page, "Моя").getByRole("button", { name: /Удалить/ }).click();
  await expect(page.getByTestId("bt-toast")).toContainText("Не удалось сохранить изменения");
  await expect(row(page, "Моя")).toBeVisible();
});

test("signing in moves what was kept in the browser into the profile", async ({ page }) => {
  const { kept } = await backtestApi(page, { member: true });
  await page.addInitScript(() => {
    const side = (id, params) => ({ id, params });
    if (!sessionStorage.getItem("put")) localStorage.setItem("uz_backtest_strategies", JSON.stringify([{ id: "b1", name: "Гостевая", strategy: { buy: [{ left: side("sma", { n: 10 }), op: "xa", right: side("sma", { n: 30 }) }], sell: [] } }]));
    sessionStorage.setItem("put", "1");
  });
  await openBacktest(page);
  await expect(row(page, "Гостевая")).toBeVisible();
  await expect.poll(() => kept.map((one) => one.name)).toEqual(["Гостевая"]);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("uz_backtest_strategies"))).toBeNull();
});
