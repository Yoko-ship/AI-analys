import { expect, test } from "@playwright/test";
import { backtestApi, openBacktest, openSettings, openStrategies, pickTemplate, plain } from "./helpers/backtest-api.js";

const mine = (page) => page.getByTestId("bt-mine");
const row = (page, name) => mine(page).locator("li", { hasText: name });
const verdict = async (page) => plain(await page.getByTestId("bt-verdict").innerText());
/** Saves from the settings; the list then opens with the new row in it. */
async function save(page, name) {
  await openSettings(page, "rules");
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
    await expect(page.getByTestId("bt-strategy")).toHaveText("Тренд по банкам");
    await expect(page.getByTestId("bt-guest-offer")).toHaveCount(member ? 0 : 1);
    if (member) {
      expect(Object.keys(kept[0]).sort()).toEqual(["id", "name", "result", "strategy"]);
      expect(Object.keys(kept[0].result).sort()).toEqual(["net_pct", "where"]);
      expect(await page.evaluate(() => localStorage.getItem("uz_backtest_strategies"))).toBeNull();
    }
    await pickTemplate(page, "macd");
    await save(page, "Вторая");

    await page.reload();
    await openStrategies(page);
    await expect(mine(page).locator("li")).toHaveCount(2);
    await row(page, "Тренд по банкам").locator(".bt-mine-open").click();
    await expect.poll(() => verdict(page)).toBe(said);
    await openStrategies(page);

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
    await openStrategies(page);
    await expect(mine(page).locator("li")).toHaveCount(2);
  });
}

test("the same name replaces, after saying so", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page);
  await save(page, "Моя");
  await pickTemplate(page, "macd");
  await openSettings(page, "rules");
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
  await openStrategies(page);
  await expect(mine(page).locator("li")).toHaveCount(50);
  await openSettings(page, "rules");
  await page.getByTestId("bt-save").click();
  await page.getByLabel("Название стратегии").fill("Лишняя");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("bt-toast")).toContainText("до 50 стратегий");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("bt-save-form")).toHaveCount(0);
  await openSettings(page, "rules");
  await page.getByTestId("bt-clear-rules").click();
  await openSettings(page, "rules");
  await page.getByTestId("bt-save").click();
  await expect(page.getByTestId("bt-toast")).toContainText("Нечего сохранять");
});

test("a strategy that came by a link can be kept", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&s=sma&f=10&sl=8&per=3y");
  await openStrategies(page);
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
  await openStrategies(page);
  await expect(row(page, "Гостевая")).toBeVisible();
  await expect.poll(() => kept.map((one) => one.name)).toEqual(["Гостевая"]);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("uz_backtest_strategies"))).toBeNull();
});

const names = (page) => mine(page).locator("li b").allInnerTexts();
const RULE = (n) => ({ buy: [{ left: { id: "sma", params: { n } }, op: "xa", right: { id: "sma", params: { n: n * 3 } } }], sell: [] });
/** What a guest had saved in this browser, once. */
const guestHad = (page, list) => page.addInitScript((entries) => {
  if (!sessionStorage.getItem("put")) localStorage.setItem("uz_backtest_strategies", JSON.stringify(entries));
  sessionStorage.setItem("put", "1");
}, list);

test("signing in loses nothing: another strategy of the same name comes under a name of its own", async ({ page }) => {
  const { kept } = await backtestApi(page, { member: true, kept: [{ id: 1, name: "Моя", strategy: RULE(5) }, { id: 2, name: "Та же", strategy: RULE(7) }] });
  await guestHad(page, [{ id: "b1", name: "моя", strategy: RULE(10) }, { id: "b2", name: "Та же", strategy: RULE(7) }]);
  await openBacktest(page);
  await openStrategies(page);
  await expect.poll(() => names(page)).toEqual(["моя (2)", "Та же", "Моя"]);
  expect(kept.map((one) => one.strategy.buy[0].left.params.n)).toEqual([5, 7, 10]);
  expect(await page.evaluate(() => localStorage.getItem("uz_backtest_strategies"))).toBeNull();
});

test("what does not fit into the profile stays in the browser, and that is said", async ({ page }) => {
  await backtestApi(page, { member: true, kept: Array.from({ length: 49 }, (_, i) => ({ id: i + 1, name: `Номер ${i}`, strategy: RULE(5) })) });
  await guestHad(page, [{ id: "b1", name: "Первая", strategy: RULE(10) }, { id: "b2", name: "Вторая", strategy: RULE(11) }]);
  await openBacktest(page);
  await openStrategies(page);
  await expect(mine(page).locator("li")).toHaveCount(50);
  await expect(mine(page)).toContainText("1 стратегия осталась в этом браузере");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("uz_backtest_strategies")).length)).toBe(1);
});

test("nothing is replaced unseen while the profile's list has not loaded", async ({ page }) => {
  const { kept, fail } = await backtestApi(page, { member: true, kept: [{ id: 1, name: "Моя", strategy: RULE(5) }], fail: new Set(["/api/backtest/strategies"]) });
  await openBacktest(page);
  await openSettings(page, "rules");
  await page.getByTestId("bt-save").click();
  await page.getByLabel("Название стратегии").fill("Моя");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("bt-toast")).toContainText("Не удалось сохранить изменения");
  fail.clear();
  await page.getByLabel("Название стратегии").press("Enter");
  await expect(page.getByTestId("bt-save-form")).toContainText("она будет заменена");
  expect(kept[0].strategy).toEqual(RULE(5));
  await page.getByLabel("Название стратегии").press("Enter");
  await expect(page.getByTestId("bt-save-form")).toHaveCount(0);
  expect(kept).toHaveLength(1);
  expect(kept[0].strategy).not.toEqual(RULE(5));
});

test("while a name is asked for there is one «Сохранить», and the other button only cancels", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page);
  await openSettings(page, "rules");
  await page.getByTestId("bt-save").click();
  await expect(page.locator(".bt-foot").getByRole("button", { name: "Сохранить", exact: true })).toHaveCount(1);
  await expect(page.locator(".bt-foot .bt-button.is-main")).toHaveCount(1);
  await page.locator(".bt-foot").getByRole("button", { name: "Отмена" }).click();
  await expect(page.getByTestId("bt-save-form")).toHaveCount(0);
});

test("«Удалить все» keeps what the profile did not delete, and «Вернуть» keeps the order", async ({ page }) => {
  const { kept, fail } = await backtestApi(page, { member: true, kept: ["А", "Б", "В"].map((name, i) => ({ id: i + 1, name, strategy: RULE(5 + i) })) });
  await openBacktest(page);
  await openStrategies(page);
  await expect.poll(() => names(page)).toEqual(["В", "Б", "А"]);
  fail.add("/api/backtest/strategies/2");
  await mine(page).getByRole("button", { name: "Удалить все" }).click();
  await expect(page.getByTestId("bt-toast")).toContainText("Не удалось сохранить изменения");
  await expect.poll(() => names(page)).toEqual(["Б"]);
  expect(kept.map((one) => one.name)).toEqual(["Б"]);
  fail.clear();
  await save(page, "Г");
  await mine(page).getByRole("button", { name: "Удалить все" }).click();
  await expect(mine(page).locator("li")).toHaveCount(0);
  await page.getByTestId("bt-toast").getByRole("button", { name: "Вернуть" }).click();
  await expect.poll(() => names(page)).toEqual(["Г", "Б"]);
  await page.reload();
  await openStrategies(page);
  await expect.poll(() => names(page)).toEqual(["Г", "Б"]);
});

test.describe("in the sheet", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test("Esc puts away the field first and the sheet next", async ({ page }) => {
    await backtestApi(page);
    await openBacktest(page);
    await page.getByTestId("bt-configure").click();
    const sheet = page.getByRole("dialog");
    await openSettings(page, "rules");
    await page.getByTestId("bt-save").click();
    await expect(page.getByLabel("Название стратегии")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("bt-save-form")).toHaveCount(0);
    await expect(sheet).toBeVisible();
    await save(page, "Моя");
    await row(page, "Моя").getByRole("button", { name: /Переименовать/ }).click();
    await page.getByTestId("bt-rename").press("Escape");
    await expect(page.getByTestId("bt-rename")).toHaveCount(0);
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    const search = page.getByTestId("bt-search");
    await search.fill("банк");
    await search.press("Escape");
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
    await search.press("Escape");
    await expect(page.locator(".bt-search-list")).toBeHidden();
  });

  test("«Вернуть» is in reach of the keyboard and of a screen reader over the open sheet", async ({ page }) => {
    await backtestApi(page);
    await openBacktest(page);
    await page.getByTestId("bt-configure").click();
    await save(page, "А");
    await save(page, "Б");
    const undo = page.getByRole("button", { name: "Вернуть" });
    await row(page, "Б").getByRole("button", { name: /Удалить/ }).focus();
    await page.keyboard.press("Enter");
    // The row took the focus with it: the notification has it, and stays while it does.
    await expect(undo).toBeFocused();
    await expect(page.locator("[aria-modal=true] [role=status]").getByRole("button", { name: "Вернуть" })).toBeVisible();
    await page.waitForTimeout(6500);
    await expect(undo).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(undo).not.toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(undo).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(row(page, "Б")).toBeVisible();
    // And the focus is still in the sheet, whose Tab goes round inside it.
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => Boolean(document.activeElement.closest("[aria-modal=true]")))).toBe(true);
    }
  });
});
