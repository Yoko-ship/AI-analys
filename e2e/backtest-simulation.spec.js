import { expect, test } from "@playwright/test";
import { dayNow, flat, flatDays, nextDay, openSimulation, simulationApi } from "./helpers/simulation-api.js";
import { plain } from "./helpers/backtest-api.js";

const FREE = "?mode=sim&cap=1000000&fee=0&slip=0&liq=0";
/** The tab of the lower part a thing stands on. */
const TAB = { "sim-orders": "orders", "sim-history": "trades", "sim-capital": "account", "sim-cash": "account", "sim-fixed": "account", "sim-hold": "account", "sim-position": "account", "sim-end-mine": "account", "sim-end-hold": "account" };
const on = async (page, tab) => { const button = page.locator(`#sim-tab-${tab}`); if (await button.getAttribute("aria-selected") !== "true") await button.click(); };
const text = async (page, id) => { if (TAB[id]) await on(page, TAB[id]); return plain(await page.getByTestId(id).innerText()); };
const chart = (page) => page.getByTestId("sim-chart");
const send = (page) => page.getByTestId("sim-send").click();
const type = (page, key) => page.locator(`.sim-types [data-value=${key}]`).click();
const side = (page, key) => page.locator(`.sim-sides [data-value=${key}]`).click();
const orders = (page) => page.getByTestId("sim-orders").locator("tbody tr");
const trades = (page) => page.getByTestId("sim-history").locator("tbody tr");
const option = (page, ticker) => page.locator(`.sim .bt-option[data-ticker="${ticker}"]`);
const lead = (page) => page.locator(".sim .bt-option[data-lead]");
/** A press on a row of the search, which is open while it has the focus. */
const search = async (page) => { const field = page.getByTestId("bt-search"); await field.blur(); await field.click(); };
const choose = async (page, row) => { await search(page); await row.click(); };
const conditions = async (page) => { if (await page.getByTestId("sim-open-setup").getAttribute("aria-expanded") === "false") await page.getByTestId("sim-open-setup").click(); await page.getByTestId("sim-set-capital").waitFor(); };
const report = (rest) => ({ kind: "report", period: "2026Q2", income: 4.2e11, income_kind: "total_income", net_income: 9.1e10, income_yoy: 14.2, net_income_yoy: -7.4, ...rest });
const dividend = (rest) => ({ kind: "dividend", id: "d1", amount: 5, yield: 5, recordDay: 1, record_estimated: true, pay_estimated: false, ...rest });
const sums = (words) => Number(words.replace(/[^\d,-]/g, "").replace(",", "."));

test("a day is asked for only when it is due, and nothing later is on the page", async ({ page }) => {
  const api = await simulationApi(page, { days: { 1: flat(77777), 2: flat(88888) } });
  await openSimulation(page);
  await page.waitForTimeout(700);
  expect(api.asked).toEqual([]);
  expect(api.starts).toHaveLength(1);
  expect(api.starts[0].ticker, "a first visit gets a share by lot").toBeUndefined();
  expect(await chart(page).getAttribute("data-candles")).toBe("60");
  // But the list to choose from, where every share is, this one no different from the others.
  const everything = () => page.evaluate(() => { const copy = document.documentElement.cloneNode(true); copy.querySelectorAll(".bt-options").forEach((list) => list.remove()); return copy.outerHTML + JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + location.href + JSON.stringify(history.state); });
  await nextDay(page);
  await page.waitForTimeout(700);
  expect(api.asked).toEqual([1]);
  const seen = await everything();
  expect(seen).toContain("77777");
  expect(seen).not.toContain("88888");
  expect(await chart(page).getAttribute("data-candles")).toBe("61");
  expect(seen).not.toMatch(/HMKB|Hamkorbank/);
  expect(api.calls.filter((call) => /history|intraday/.test(call)), "the share's own history is not read").toEqual([]);
  await expect(page.getByTestId("sim-today")).toContainText("День 2");
});

test("an order at the market is filled at the next day's opening", async ({ page }) => {
  await simulationApi(page, { days: { ...flatDays(20), 1: { open: 110, high: 130, low: 90, close: 125, volume: 1e6, turnover: 1e8 } } });
  await openSimulation(page, FREE);
  await expect(page.getByTestId("sim-send")).toHaveText("Купить на 100% денег");
  expect(await text(page, "sim-figures")).toBe("Спишется 1 000 000 сум, около 10 000 шт по 100. Комиссия 0 сум. Исполнится на следующий день.");
  await send(page);
  await expect(page.getByTestId("bt-toast")).toHaveText("Заявка принята: купить на 100% денег — исполнится по открытию следующего дня");
  await on(page, "trades");
  await expect(trades(page)).toHaveCount(0);
  await nextDay(page);
  await on(page, "trades");
  await expect(trades(page)).toHaveCount(1);
  await on(page, "trades");
  expect(plain(await trades(page).first().innerText())).toMatch(/День 2.*Покупка.*9 090.*110/s);
  expect(await chart(page).getAttribute("data-lines")).toBe("Средняя цена");
});

/** With the limit of a tenth of a day's turnover a million fills in this many days. */
const slow = (count, days) => Object.fromEntries(Object.entries(flatDays(count)).map(([n, one]) => [n, { ...one, typical: 1e7 / days }]));
const LIMITED = "?mode=sim&cap=1000000&fee=0&slip=0";

for (const [days, said] of [[6, "Исполнится примерно за 6 дней."], [400, "Исполнение займёт дольше года."]]) {
  test(`an order that takes ${days} days says so once, and promises no next day`, async ({ page }) => {
    await simulationApi(page, { days: slow(20, days) });
    await openSimulation(page, LIMITED);
    expect(await text(page, "sim-figures")).toBe(`Спишется 1 000 000 сум, около 10 000 шт по 100. Комиссия 0 сум. ${said}`);
    // A level already passed, and RSI already met (without a loss it is 100).
    await type(page, "limit");
    await page.getByTestId("sim-price").fill("110");
    expect(await text(page, "sim-figures")).toContain("+10% к текущей цене · цена уже достигла этого уровня. ");
    await expect(page.getByTestId("sim-figures")).toContainText(said);
    await expect(page.getByTestId("sim-figures")).not.toContainText("следующ");
    await type(page, "rsi");
    await expect(page.getByTestId("sim-figures")).not.toContainText("следующ");
    await type(page, "market");
    await send(page);
    await expect(page.getByTestId("bt-toast")).toHaveText("Заявка принята: купить на 100% денег — начнёт исполняться со следующего дня");
  });
}

test("an order that cannot be sent has no time to be filled at", async ({ page }) => {
  await simulationApi(page, { days: slow(20, 6) });
  await openSimulation(page, LIMITED);
  const silent = async (why) => {
    await expect(page.getByTestId("sim-why")).toHaveText(why);
    await expect(page.getByTestId("sim-figures")).not.toContainText(/исполн/i);
    await expect(page.getByTestId("sim-days")).toHaveCount(0);
  };
  await page.getByTestId("sim-amount").fill("0");
  await silent("Укажите количество больше нуля");
  await side(page, "sell");
  await silent("Нет бумаг для продажи");
  await side(page, "buy");
  await type(page, "limit");
  await page.locator(".sim-amount [data-value=shares]").click();
  await page.getByTestId("sim-amount").fill("999999");
  await silent("Не хватает денег");
  await expect(page.getByTestId("sim-price-note"), "how far the price is stays").toHaveText("-3% к текущей цене");
});

for (const [language, path, zero, most, whole] of [["ru", "", "Укажите количество больше нуля", "Не больше 100%", "Исправьте выделенное поле"], ["uz", "/uz", "Noldan katta miqdor kiriting", "100% dan oshmasin", "Belgilangan maydonni tuzating"], ["en", "", "Enter an amount above zero", "No more than 100%", "Correct the marked field"]]) {
  test(`an amount that is no amount: said in words, once, with nothing counted from the number before (${language})`, async ({ page }) => {
    await simulationApi(page, { days: flatDays(20), language });
    await page.goto(`${path}/backtest${FREE}`);
    await chart(page).waitFor();
    const amount = page.getByTestId("sim-amount"), counted = plain(await page.getByTestId("sim-figures").innerText()), label = await page.getByTestId("sim-send").innerText();
    for (const [typed, said] of [["-5", zero], ["abc", zero], ["150", most]]) {
      await amount.fill(typed);
      await expect(page.getByTestId("sim-why")).toHaveText(said);
      await expect(page.getByTestId("bt-wrong"), "not said twice").toHaveCount(0);
      await expect(amount).toHaveAttribute("aria-invalid", "true");
      await expect(amount).toHaveAccessibleDescription(said);
      await expect(page.locator(".sim-ticket .sim-quick [aria-pressed=true]"), "no share is chosen").toHaveCount(0);
      await expect(page.getByTestId("sim-figures")).not.toContainText(/\d/);
      await expect(page.getByTestId("sim-send")).toBeDisabled();
      await expect(page.getByTestId("sim-send")).not.toContainText("100");
    }
    for (const typed of ["0,", "0,5"]) {
      await amount.fill(typed);
      await expect(page.getByTestId("bt-wrong")).toHaveCount(0);
    }
    await amount.fill("100");
    expect(plain(await page.getByTestId("sim-figures").innerText())).toBe(counted);
    await expect(page.getByTestId("sim-send")).toHaveText(label);
    // Part of a share is another mistake, said by the field itself.
    await page.locator(".sim-amount [data-value=shares]").click();
    await amount.fill("5,5");
    await expect(page.getByTestId("sim-why")).toHaveText(whole);
    await expect(page.getByTestId("bt-wrong")).toHaveCount(1);
  });
}

test("half is sold: the average stays, the result is fixed and the goal says the same", async ({ page }) => {
  await simulationApi(page, { days: { ...flatDays(20), 2: flat(120), 3: flat(120), 4: flat(130), 5: flat(130) } });
  await openSimulation(page, FREE);
  await send(page);
  await nextDay(page, 2);
  await side(page, "sell");
  await page.locator(".sim-ticket .sim-quick button", { hasText: "50%" }).click();
  expect(await text(page, "sim-figures")).toContain("Получите 600 000 сум за 5 000 шт по 120. Прибыль 100 000 сум (+20%).");
  await send(page);
  await nextDay(page);
  expect(await text(page, "sim-position")).toMatch(/Бумаг 5 000 шт\s+Средняя цена 100/);
  await on(page, "trades");
  await expect(trades(page).first()).toContainText("Частичная продажа");
  expect(await text(page, "sim-fixed")).toContain("+100 000 сум");
  await on(page, "account");
  await expect(page.getByTestId("sim-goal")).toHaveAttribute("data-value", "100000");
  await on(page, "account");
  await expect(page.getByTestId("sim-goal")).toContainText("40%");
  await on(page, "account");
  await page.locator(".sim-position button", { hasText: "Всё" }).click();
  await nextDay(page);
  expect(await text(page, "sim-fixed")).toContain("+250 000 сум");
  await expect(page.getByTestId("bt-toast")).toContainText("Цель достигнута");
  await on(page, "trades");
  const results = await trades(page).locator("td:last-child").allInnerTexts();
  expect(results.map((cell) => plain(cell).split("сум")[0]).filter((cell) => /\d/.test(cell)).reduce((sum, cell) => sum + sums(cell), 0)).toBe(250000);
  expect(await text(page, "sim-capital")).toContain("1 250 000 сум");
});

test("a stop and a take come with the purchase; one filled takes the other away, and so does withdrawing", async ({ page }) => {
  await simulationApi(page, { days: { ...flatDays(20), 3: { open: 100, high: 100, low: 85, close: 90, volume: 1e6, turnover: 1e8 } } });
  await openSimulation(page, FREE);
  await page.getByTestId("sim-bracket").check();
  await page.getByTestId("sim-stop").fill("10");
  await page.getByTestId("sim-take").fill("25");
  await send(page);
  await on(page, "orders");
  await expect(orders(page)).toContainText(["+ стоп и тейк"]);
  await nextDay(page);
  await on(page, "orders");
  await expect(orders(page)).toHaveCount(2);
  expect((await chart(page).getAttribute("data-lines")).split(",").sort()).toEqual(["Средняя цена", "стоп-лосс", "тейк-профит"]);
  await nextDay(page, 2);
  await on(page, "orders");
  await expect(orders(page)).toHaveCount(0);
  await on(page, "trades");
  await expect(trades(page).first()).toContainText("стоп");
  await on(page, "trades");
  expect(plain(await trades(page).first().innerText())).toMatch(/10 000\s+90\s+-100 000 сум\s+-10%/);
  await side(page, "buy");
  await send(page);
  await nextDay(page);
  await on(page, "orders");
  await expect(orders(page)).toHaveCount(2);
  await on(page, "orders");
  await orders(page).first().getByRole("button").click();
  await on(page, "orders");
  await expect(orders(page)).toHaveCount(0);
  await expect(page.getByTestId("bt-toast")).toHaveText("Стоп и тейк отменены");
});

test("limit and stop wait for their price; what cannot be sent says why", async ({ page }) => {
  await simulationApi(page, { days: { ...flatDays(20), 2: { open: 99, high: 100, low: 94, close: 98, volume: 1e6, turnover: 1e8 } } });
  await openSimulation(page, FREE);
  await side(page, "sell");
  await expect(page.getByTestId("sim-send")).toBeDisabled();
  await expect(page.getByTestId("sim-why")).toHaveText("Нет бумаг для продажи");
  await side(page, "buy");
  await type(page, "limit");
  await expect(page.getByTestId("sim-price")).toHaveValue("97");
  expect(await text(page, "sim-price-note")).toBe("-3% к текущей цене · ждёт снижения.");
  await page.getByTestId("sim-price").fill("");
  await expect(page.getByTestId("sim-why")).toHaveText("Укажите цену больше нуля");
  await page.getByTestId("sim-price").pressSequentially("95,5");
  await expect(page.getByTestId("sim-price")).toHaveValue("95,5");
  await page.locator(".sim-amount [data-value=shares]").click();
  await page.getByTestId("sim-amount").fill("999999");
  await expect(page.getByTestId("sim-why")).toHaveText("Не хватает денег");
  await page.getByTestId("sim-amount").fill("100");
  await page.getByTestId("sim-amount").press("Enter");
  await on(page, "orders");
  await expect(orders(page)).toHaveCount(1);
  await nextDay(page);
  await on(page, "orders");
  await expect(orders(page)).toHaveCount(1);
  await nextDay(page);
  await on(page, "orders");
  await expect(orders(page)).toHaveCount(0);
  await on(page, "trades");
  expect(plain(await trades(page).first().innerText())).toMatch(/лимит\s+100\s+95,5/);
});

test("sell when RSI is above 75: nothing on the day it gets there, the sale at the next opening", async ({ page }) => {
  // Flat until day 1, then up: RSI goes from nothing to 100 on day 3.
  const down = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [i - 59, flat(200 - i)]));
  await simulationApi(page, { days: { ...down, 1: flat(140), 2: flat(140), 3: flat(190), 4: flat(170), 5: flat(175) } });
  await openSimulation(page, FREE);
  await send(page);
  await nextDay(page);
  await side(page, "sell");
  await type(page, "rsi");
  await expect(page.getByTestId("sim-rsi")).toHaveValue("75");
  await expect(page.getByTestId("sim-scale")).toBeVisible();
  await send(page);
  await on(page, "orders");
  await expect(orders(page)).toContainText(["RSI выше 75"]);
  await nextDay(page, 2);
  await on(page, "orders");
  await expect(orders(page)).toHaveCount(1);
  await on(page, "trades");
  await expect(trades(page)).toHaveCount(1);
  await nextDay(page);
  await on(page, "trades");
  await expect(trades(page)).toHaveCount(2);
  await on(page, "trades");
  expect(plain(await trades(page).first().innerText())).toMatch(/День 5.*Продажа.*по RSI · с тех пор цена 0%.*170/s);
  await expect(page.getByTestId("bt-toast")).toContainText("сработала");
  await nextDay(page);
  await on(page, "trades");
  await expect(trades(page).first()).toContainText("с тех пор цена +2,9%");
});

test("the card of a report comes on its day and holds the time; a dividend goes to who held the share", async ({ page }) => {
  const api = await simulationApi(page, { days: { ...flatDays(20), 3: { ...flat(100), events: [report()] }, 5: { ...flat(100), events: [dividend()] }, 7: { ...flat(100), events: [{ kind: "payment", id: "d1" }] }, 9: { ...flat(100), events: [dividend({ id: "d2", recordDay: 9 })] } } });
  await openSimulation(page, FREE);
  await send(page);
  await nextDay(page, 2);
  await expect(page.getByTestId("sim-card")).toHaveCount(0);
  await expect(page.locator(".bt-event-badge")).toHaveCount(0);
  await page.getByTestId("sim-play").click();
  await expect(page.getByTestId("sim-card")).toContainText("Вышел отчёт НСБУ");
  expect(await dayNow(page)).toBe(3);
  await expect(page.getByTestId("sim-play")).toHaveAttribute("data-playing", "false");
  const card = await text(page, "sim-card");
  expect(card).toMatch(/Опубликован\s+День 4/);
  expect(card).toMatch(/Период\s+6 мес\./);
  expect(card).not.toMatch(/202\d/);
  expect(card).toContain("У вас 10 000 шт. Решите, держать или продавать");
  expect(await page.evaluate(() => localStorage.uz_backtest_sim)).not.toMatch(/2026Q2/);
  await page.waitForTimeout(500);
  expect(api.asked.at(-1), "the play stands").toBe(3);
  await page.getByTestId("sim-go").click();
  await expect(page.getByTestId("sim-card")).toContainText("поступят в день выплаты");
  expect(await dayNow(page)).toBe(5);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("sim-card")).toHaveCount(0);
  await nextDay(page, 2);
  await expect(page.getByTestId("sim-card")).toContainText("Зачислено +50 000 сум за 10 000 шт.");
  expect(await text(page, "sim-fixed")).toContain("+50 000 сум");
  await on(page, "trades");
  await expect(trades(page).first()).toContainText("Дивиденды");
  await page.locator(".bt-event-badge").first().click();
  await expect(page.getByTestId("sim-card")).toBeVisible();
});

test("money in an order is not free, and cannot be ordered twice", async ({ page }) => {
  await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, FREE);
  await page.locator(".sim-ticket .sim-quick button", { hasText: "100%" }).click();
  await send(page);
  await expect(page.getByTestId("sim-why")).toHaveText("Все деньги уже в заявках");
  await expect(page.getByTestId("sim-send")).toBeDisabled();
  expect(await text(page, "sim-cash")).toMatch(/Свободные деньги\s+0 сум\s+в бумагах 0 сум · в заявках 1 000 000 сум/);
  await nextDay(page);
  await side(page, "sell");
  await type(page, "limit");
  await send(page);
  await expect(page.getByTestId("sim-why")).toHaveText("Все бумаги уже в заявках");
  await page.getByRole("button", { name: "Продать всю позицию" }).click();
  await expect(page.getByTestId("bt-toast")).toHaveText("Все бумаги уже в заявках");
  await on(page, "orders");
  await expect(orders(page)).toHaveCount(1);
  await on(page, "orders");
  await orders(page).first().getByRole("button").click();
  await expect(page.getByTestId("sim-why")).toBeHidden();
  expect(await text(page, "sim-figures")).toContain("за 10 000 шт");
});

test("fast play asks for one day at a time and stops at once; leaving the mode stops it too", async ({ page }) => {
  const api = await simulationApi(page, { length: 300, sim: { delay: 120 } });
  await openSimulation(page, FREE);
  await page.getByTestId("sim-speed").click();
  await expect(page.getByTestId("sim-speed")).toHaveText("5×");
  await page.keyboard.press("Space");
  await expect.poll(() => dayNow(page)).toBeGreaterThan(4);
  await page.getByTestId("sim-play").click();
  const stopped = await dayNow(page), asked = api.asked.length;
  await page.waitForTimeout(600);
  expect(await dayNow(page)).toBe(stopped);
  expect(api.asked.length).toBe(asked);
  expect(api.seen.most).toBe(1);
  expect(new Set(api.asked).size, "no day is skipped").toBe(Math.max(...api.asked));
  await page.getByTestId("sim-play").click();
  await page.waitForTimeout(300);
  await page.locator('.bt-security-nav [data-value="backtest"]').click();
  await page.getByTestId("bt-verdict").waitFor();
  const left = api.asked.length;
  await page.waitForTimeout(500);
  expect(api.asked.length).toBe(left);
  await page.locator('.bt-security-nav [data-value="sim"]').click();
  await chart(page).waitFor();
  expect(await dayNow(page), "it goes on from where it was left").toBeGreaterThanOrEqual(stopped);
  expect(api.starts).toHaveLength(1);
});

test("at 5× with a trade every few days the goal ends as «Зафиксировано» says", async ({ page }) => {
  await simulationApi(page, { length: 60 });
  await openSimulation(page, "?mode=sim&liq=0");
  await page.getByTestId("sim-speed").click();
  for (let i = 0; i < 6; i += 1) {
    await side(page, i % 2 ? "sell" : "buy");
    await send(page);
    await page.getByTestId("sim-play").click();
    await page.waitForTimeout(260);
    await page.getByTestId("sim-play").click();
  }
  await page.waitForTimeout(2200);
  const shown = await page.locator(".sim-goal small").innerText();
  expect(sums((shown).split("·")[0])).toBe(sums((await text(page, "sim-fixed")).split("сум")[0].replace("Зафиксировано", "")));
  await expect(page.locator(".bt-fly")).toHaveCount(0);
});

test("the money flies to the goal, and with less motion the number is there at once", async ({ page }) => {
  // Tall enough for the position to be in sight: a plaque flies only between things that are seen.
  await page.setViewportSize({ width: 1280, height: 950 });
  await simulationApi(page, { days: { ...flatDays(20), 2: flat(120), 3: flat(120), 4: flat(120) } });
  await openSimulation(page, FREE);
  await send(page);
  await page.getByTestId("sim-next").click();
  await expect(page.locator(".bt-fly")).toHaveText(/\+10.000 шт/);
  await nextDay(page);
  await on(page, "account");
  await page.locator(".sim-position button", { hasText: "50%" }).click();
  await page.getByTestId("sim-next").click();
  await expect(page.locator(".bt-fly.is-up")).toContainText("+100");
  await on(page, "account");
  await expect(page.getByTestId("sim-goal")).toHaveAttribute("data-value", "100000");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await on(page, "account");
  await page.locator(".sim-position button", { hasText: "Всё" }).click();
  await nextDay(page);
  await page.waitForTimeout(60);
  await expect(page.locator(".bt-fly")).toHaveCount(0);
  expect(sums((await page.locator(".sim-goal small").innerText()).split("·")[0])).toBe(200000);
});

test("the goal is changed in the middle and nothing starts anew", async ({ page }) => {
  const api = await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, FREE);
  await send(page);
  await nextDay(page);
  await on(page, "account");
  await page.getByTestId("sim-goal").click();
  await expect(page.getByTestId("sim-goal-pct")).toBeFocused();
  await page.getByTestId("sim-goal-pct").fill("50");
  await expect(page.getByTestId("sim-goal"), "nothing is set before the button").toContainText("цель 250 тыс сум");
  await expect(page.getByTestId("sim-apply")).toHaveText("Применить");
  await page.getByTestId("sim-apply").click();
  await on(page, "account");
  await expect(page.getByTestId("sim-goal")).toContainText("цель 500 тыс сум");
  expect(await dayNow(page)).toBe(1);
  expect(api.starts).toHaveLength(1);
});

test("the ticket says what will really happen: a level already passed, more than the money, a guard not set", async ({ page }) => {
  await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, FREE);
  await page.locator(".sim-amount [data-value=shares]").click();
  await page.getByTestId("sim-amount").fill("5000000");
  await expect(page.getByTestId("sim-why")).toHaveText("Денег хватит на 10\u00a0000 шт");
  await expect(page.getByTestId("sim-send")).toBeEnabled();
  await page.getByTestId("sim-amount").fill("100");
  await expect(page.getByTestId("sim-why")).toBeEmpty();
  await page.getByTestId("sim-bracket").check();
  await page.getByTestId("sim-stop").fill("");
  await expect(page.locator(".sim-bracket")).toContainText("выставится тейк-профит");
  await page.getByTestId("sim-take").fill("");
  await expect(page.getByTestId("sim-why")).toHaveText("Укажите стоп-лосс или тейк-профит");
  await expect(page.getByTestId("sim-send")).toBeDisabled();
  await page.getByTestId("sim-bracket").uncheck();
  await page.getByTestId("sim-send").dblclick();
  await on(page, "orders");
  await expect(orders(page)).toHaveCount(1);
  await nextDay(page);
  await side(page, "sell");
  await type(page, "stop");
  await page.getByTestId("sim-price").fill("130");
  await expect(page.getByTestId("sim-price-note")).toContainText("цена уже достигла этого уровня");
  expect(await text(page, "sim-figures")).toContain("за 100 шт по 100.");
  await send(page);
  await expect(page.getByTestId("bt-toast")).toContainText("уровень уже достигнут");
  await nextDay(page);
  await on(page, "trades");
  await expect(trades(page).first()).toContainText("Продажа");
});

test("«Начать заново» in the middle can be taken back", async ({ page }) => {
  await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, FREE);
  await send(page);
  await nextDay(page, 2);
  const before = await text(page, "sim-history");
  await conditions(page);
  await page.getByTestId("sim-restart").click();
  await expect.poll(() => dayNow(page)).toBe(0);
  await page.getByTestId("bt-toast").getByRole("button", { name: "Вернуть" }).click();
  await expect.poll(() => dayNow(page)).toBe(2);
  expect(await text(page, "sim-history")).toBe(before);
  await nextDay(page);
});

test("the keys: space, the arrow, B and S; not while typing", async ({ page }) => {
  const api = await simulationApi(page, { length: 200, days: flatDays(5) });
  await openSimulation(page, FREE);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => dayNow(page)).toBe(1);
  await page.keyboard.press("KeyS");
  await expect(page.locator(".sim-sides [data-value=sell]")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("sim-amount")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await page.waitForTimeout(300);
  expect(api.asked).toEqual([1]);
  await page.getByTestId("sim-amount").blur();
  await page.keyboard.press("KeyB");
  await expect(page.getByTestId("sim-amount")).toBeFocused();
  await page.keyboard.press("Enter");
  await on(page, "orders");
  await expect(orders(page)).toHaveCount(1);
  await page.getByTestId("sim-amount").blur();
  await page.getByTestId("sim-play").focus();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("sim-play")).toHaveAttribute("data-playing", "true");
  await page.keyboard.press("Space");
  await expect(page.getByTestId("sim-play")).toHaveAttribute("data-playing", "false");
});

test("a reload in the middle goes on from the same day, with its orders, card and money", async ({ page }) => {
  const api = await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, FREE);
  await send(page);
  await nextDay(page, 3);
  await side(page, "sell");
  await type(page, "stop");
  await send(page);
  const before = [await text(page, "sim-capital"), await text(page, "sim-position"), await text(page, "sim-history"), await text(page, "sim-orders")];
  await page.reload();
  await chart(page).waitFor();
  expect(await dayNow(page)).toBe(3);
  expect([await text(page, "sim-capital"), await text(page, "sim-position"), await text(page, "sim-history"), await text(page, "sim-orders")]).toEqual(before);
  expect(api.starts).toHaveLength(1);
  await nextDay(page);
  expect(api.asked).toEqual([1, 2, 3, 4]);
});

test("conditions: nothing before the button; at once without a trade, a new game with one, and «Вернуть» brings the old back", async ({ page }) => {
  const api = await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, FREE);
  await conditions(page);
  await page.getByTestId("sim-set-capital").fill("2000000");
  expect(await text(page, "sim-figures")).toContain("Спишется 1 000 000 сум");
  await page.getByTestId("sim-renew").click();
  await expect(page.getByTestId("sim-figures")).toContainText(/Спишется\s2\s000\s000\sсум/);
  await conditions(page);
  await page.locator('[data-testid=sim-start] [data-value="1y"]').click();
  await page.getByTestId("sim-renew").click();
  await expect.poll(() => api.starts.length).toBe(2);
  expect(api.starts[1].start).toBe("1y");
  await expect(page.getByTestId("bt-sim")).toHaveAttribute("data-day", "0");
  await send(page);
  await nextDay(page);
  await conditions(page);
  await page.locator('[data-testid=sim-start] [data-value="2y"]').click();
  await page.keyboard.press("Escape");
  await conditions(page);
  await expect(page.locator('[data-testid=sim-start] [aria-pressed=true]'), "closed without the button it changes nothing").toHaveText("1 год");
  await page.locator('[data-testid=sim-start] [data-value="2y"]').click();
  await page.getByTestId("sim-set-feePct").fill("11");
  await expect(page.locator(".is-conditions").getByTestId("bt-wrong")).toHaveText("Комиссия: от 0 до 10");
  await expect(page.getByTestId("sim-renew")).toBeDisabled();
  await page.getByTestId("sim-set-feePct").fill("1");
  await expect(page.getByTestId("sim-renew")).toHaveText("Начать заново с этими условиями");
  expect(api.starts).toHaveLength(2);
  await page.getByTestId("sim-renew").click();
  await expect.poll(() => api.starts.length).toBe(3);
  expect(api.starts[2].start).toBe("2y");
  await expect.poll(() => dayNow(page)).toBe(0);
  await expect(page).toHaveURL(/fee=1(&|$)/);
  await page.getByTestId("bt-toast").getByRole("button", { name: "Вернуть" }).click();
  await expect.poll(() => dayNow(page)).toBe(1);
  await conditions(page);
  await expect(page.getByTestId("sim-set-feePct")).toHaveValue("0");
  await expect(page.locator('[data-testid=sim-start] [aria-pressed=true]')).toHaveText("1 год");
  await page.keyboard.press("Escape");
  await choose(page, option(page, "HMKB"));
  await page.getByTestId("sim-question-begin").click();
  await expect.poll(() => api.starts.length).toBe(4);
  expect(api.starts[3]).toMatchObject({ hidden: "false", ticker: "HMKB", start: "1y" });
  await expect(page.getByTestId("sim-today")).not.toContainText("День");
  await expect(page.locator(".bt-current h2")).toHaveText("HMKB");
  await expect(page).toHaveURL(/mode=sim/);
  expect(api.calls.filter((call) => /\/history\//.test(call)), "an open share's own history is not read before the end").toEqual([]);
});

test("the end opens the share and compares three results; only then is the history read", async ({ page }) => {
  const api = await simulationApi(page, { length: 6, days: { ...flatDays(5), 6: flat(120) } });
  await openSimulation(page, FREE);
  await send(page);
  await nextDay(page, 5);
  expect(api.calls.filter((call) => /\/history\//.test(call))).toEqual([]);
  await page.getByTestId("sim-next").click();
  await expect(page.getByTestId("sim-end")).toBeInViewport();
  await expect(page.getByTestId("sim-end-share")).toContainText("HMKB");
  expect(await text(page, "sim-end-mine")).toContain("+20%");
  expect(await text(page, "sim-end-hold")).toContain("+20%");
  await expect(page.getByTestId("sim-end-strategy")).toContainText("%");
  await expect(page.getByTestId("sim-end")).toContainText("Продажа: 1, в плюс — 1");
  await on(page, "orders");
  await expect(orders(page)).toHaveCount(0);
  await expect(page.getByTestId("sim-play")).toHaveCount(0);
  await expect(page.getByTestId("sim-again")).toHaveText("Начать заново");
  await on(page, "trades");
  expect(await trades(page).first().innerText()).not.toContain("День");
  await page.reload();
  await expect(page.getByTestId("sim-end-share")).toContainText("HMKB");
  await page.getByTestId("sim-again").click();
  await expect(page.getByTestId("bt-sim")).toHaveAttribute("data-phase", "ready");
  await expect(page.locator(".bt-current h2")).toHaveText("Случайная бумага");
  expect(await dayNow(page)).toBe(0);
});

for (const [name, no, said] of [["offline", "offline", "Нет связи"], ["refused for speed", { status: 429 }, "Слишком много запросов"], ["broken", { status: 503 }, "Сервер не ответил"]]) {
  test(`the next day does not come (${name}): the play stops, «Повторить» goes on from the same day`, async ({ page }) => {
    const api = await simulationApi(page, { days: flatDays(20) });
    await openSimulation(page, FREE);
    await nextDay(page, 2);
    api.sim.refuse.next = no;
    await page.getByTestId("sim-play").click();
    await expect(page.getByTestId("sim-trouble")).toContainText(said);
    await page.waitForTimeout(400);
    expect(api.asked.filter((day) => day === 3)).toHaveLength(1);
    delete api.sim.refuse.next;
    await page.getByTestId("sim-trouble-retry").click();
    await expect.poll(() => dayNow(page)).toBeGreaterThan(3);
    await expect(page.getByTestId("sim-trouble")).toHaveCount(0);
  });
}

for (const [code, status, said] of [["restart", 400, "больше нельзя продолжить"], ["restated", 409, "пересчитаны"]]) {
  test(`${code}: the game stays to be looked at and a new one is offered`, async ({ page }) => {
    const api = await simulationApi(page, { days: flatDays(20) });
    await openSimulation(page, FREE);
    await send(page);
    await nextDay(page);
    api.sim.refuse.next = { status, code };
    await page.getByTestId("sim-next").click();
    await expect(page.getByTestId("sim-trouble")).toContainText(said);
    await on(page, "trades");
    await expect(trades(page)).toHaveCount(1);
    delete api.sim.refuse.next;
    await page.getByTestId("sim-trouble-restart").click();
    await expect(page.getByTestId("bt-sim")).toHaveAttribute("data-day", "0");
    await expect(page.getByTestId("sim-trouble")).toHaveCount(0);
  });
}

for (const code of ["short", "thin"]) {
  test(`${code}: a share that cannot be played leads to another one or to the lot`, async ({ page }) => {
    const api = await simulationApi(page);
    api.sim.refuse.start = { status: 422, code };
    await page.goto("/backtest?mode=sim&t=THIN");
    await expect(page.getByTestId("sim-trouble")).toHaveAttribute("data-code", code);
    await page.waitForTimeout(300);
    expect(api.starts).toHaveLength(1);
    await page.getByTestId("sim-trouble-choose").click();
    await expect(page.getByTestId("bt-search")).toBeFocused();
    await page.keyboard.press("Escape");
    delete api.sim.refuse.start;
    await page.getByTestId("sim-trouble-lot").click();
    await chart(page).waitFor();
    expect(api.starts.at(-1).ticker).toBeUndefined();
  });
}

test("no start and no settings: said so, and tried again by a press", async ({ page }) => {
  const api = await simulationApi(page, { fail: new Set(["/api/backtest/settings"]) });
  api.sim.refuse.start = "offline";
  await page.goto("/backtest?mode=sim");
  await expect(page.getByTestId("sim-trouble")).toHaveAttribute("data-code", "settings");
  api.fail.clear();
  await page.getByTestId("sim-trouble").getByRole("button").click();
  await expect(page.getByTestId("sim-trouble")).toHaveAttribute("data-code", "offline");
  delete api.sim.refuse.start;
  await page.getByTestId("sim-trouble-retry").click();
  await chart(page).waitFor();
});

test("drawings of the simulation stay on their candles, know no dates, and go with a new game", async ({ page }) => {
  await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, FREE);
  await page.evaluate(() => localStorage.setItem("mine", "1"));
  await page.getByTestId("sim-draw").click();
  const box = await chart(page).boundingBox();
  const press = (x, y) => page.mouse.click(box.x + box.width * x, box.y + box.height * y);
  await page.keyboard.press("KeyM");
  await page.locator(".cdt-btn").first().focus();
  await page.keyboard.press("KeyM");
  await press(0.35, 0.4);
  await press(0.6, 0.5);
  const frame = page.locator(".sim-stage .cdt-frame");
  await expect(frame).toHaveAttribute("data-drawings", "1");
  await expect(page.getByTestId("drawing-status")).toContainText("до старта");
  await expect(page.getByTestId("drawing-status")).not.toContainText(/20\d\d|г\./);
  await nextDay(page, 2);
  await expect(frame).toHaveAttribute("data-drawings", "1");
  await page.reload();
  await chart(page).waitFor();
  await expect(frame).toHaveAttribute("data-drawings", "1");
  await send(page);
  await conditions(page);
  await page.getByTestId("sim-restart").click();
  await expect(page.getByTestId("bt-sim")).toHaveAttribute("data-day", "0");
  await expect(frame).toHaveAttribute("data-drawings", "0");
});

for (const width of [320, 360, 390, 768, 1280]) {
  test(`${width}px: nothing sticks out to the side, and TradingView's name is by the chart`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await simulationApi(page, { length: 4, days: { 2: { events: [report()] } } });
    await openSimulation(page);
    const sideways = async (what) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), what).toBeLessThanOrEqual(0);
      const sheet = page.locator(".bt-sheet-body");
      if (await sheet.count()) expect(await sheet.evaluate((node) => node.scrollWidth - node.clientWidth), `${what}, in the sheet`).toBeLessThanOrEqual(0);
    };
    await sideways("start");
    await expect(page.locator("#tv-attr-logo, a[href*='tradingview']").first()).toBeVisible();
    for (const key of ["limit", "stop", "rsi", "market"]) {
      await type(page, key);
      await sideways(key);
    }
    await page.getByTestId("sim-bracket").check();
    await sideways("bracket");
    await send(page);
    for (const tab of ["orders", "trades", "account"]) { await on(page, tab); await sideways(tab); }
    await nextDay(page, 2);
    await sideways("card");
    await conditions(page);
    await page.waitForTimeout(450);
    await sideways("setup");
    const knob = await page.getByTestId("sim-liquidity").boundingBox();
    expect([knob.width, knob.height], "the switch keeps its size on a phone").toEqual([42, 24]);
    await page.keyboard.press("Escape");
    await expect(page.locator(".bt-sheet, .bt-popover")).toHaveCount(0);
    await nextDay(page);
    await page.getByTestId("sim-next").click();
    await expect(page.getByTestId("sim-end")).toBeVisible();
    await sideways("end");
  });
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });

  test("a card that stops the time is in sight on a short phone", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await simulationApi(page, { days: { ...flatDays(30), 2: { ...flat(100), events: [report()] } }, length: 200 });
    await openSimulation(page, FREE);
    await page.getByTestId("sim-play").tap();
    const go = page.getByTestId("sim-go");
    await expect(go).toBeVisible();
    await expect.poll(async () => (await go.boundingBox()).y + (await go.boundingBox()).height).toBeLessThanOrEqual(568);
    expect((await page.getByTestId("sim-card").boundingBox()).y).toBeGreaterThanOrEqual((await page.locator(".topbar, header").first().boundingBox()).height);
  });

  test("the result, the buttons, the order field under field, and nothing pinned to the bottom", async ({ page }) => {
    await simulationApi(page, { days: flatDays(30), length: 200 });
    await openSimulation(page, FREE);
    await expect(page.locator(".bt-phone-bar, [data-testid=bt-divider]")).toHaveCount(0);
    const tops = (list) => page.evaluate((all) => all.map((one) => document.querySelector(one).getBoundingClientRect().top), list);
    const order = await tops([".bt-security-search", "[data-testid=sim-now]", "[data-testid=sim-play]", "[data-testid=sim-chart]", ".sim-sides", ".sim-types", "[data-testid=sim-amount]", ".sim-quick", "[data-testid=sim-send]", ".bt-tabs"]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
    const small = await page.evaluate(() => [...document.querySelectorAll(".sim button, .sim input:not([type=checkbox])")].filter((one) => one.checkVisibility({ visibilityProperty: true }) && one.getBoundingClientRect().height < 43.5).map((one) => `${one.className} ${one.innerText}: ${one.getBoundingClientRect().height}`));
    expect(small).toEqual([]);
    await page.getByTestId("sim-send").tap();
    await nextDay(page);
    await page.getByTestId("sim-goal").tap();
    await expect(page.getByTestId("sim-goal-pct")).toBeFocused();
  });
});

for (const [language, words] of [["uz", ["Simulyatsiya", "Sotib olish"]], ["en", ["Simulation", "Buy"]]]) {
  test(`${language}: the simulation speaks it`, async ({ page }) => {
    await simulationApi(page, { language, length: 3, days: { 1: { events: [report()] } } });
    await openSimulation(page);
    for (const word of words) await expect(page.locator(".bt-page")).toContainText(word);
    await send(page);
    await nextDay(page, 2);
    await conditions(page);
    expect((await page.locator(".bt-page").innerText()).match(/[А-Яа-яЁё]+/g)).toBeNull();
    await page.keyboard.press("Escape");
    for (const tab of ["orders", "trades", "account"]) { await on(page, tab); expect((await page.locator(".bt-page").innerText()).match(/[А-Яа-яЁё]+/g)).toBeNull(); }
    await page.getByTestId("sim-next").click();
    await expect(page.getByTestId("sim-end")).toBeVisible();
    expect((await page.locator(".bt-page").innerText()).match(/[А-Яа-яЁё]+/g)).toBeNull();
  });
}

for (const [width, height] of [[1280, 800], [360, 740]]) {
  test(`the tour of the simulation at ${width}px: six steps, each with its block in sight`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height });
    const api = await simulationApi(page, { length: 100 });
    await openSimulation(page);
    await page.getByTestId("sim-play").click();
    await page.getByTestId("bt-tour-start").click();
    const tour = page.getByTestId("bt-tour"), asked = api.asked.length;
    for (const [i, id] of ["ticket", "type", "amount", "chart", "time", "account"].entries()) {
      await expect(tour).toHaveAttribute("data-step", id);
      await expect(tour).toHaveClass(/is-ready/);
      await expect(tour.locator("small")).toContainText(`${i + 1} из 6`);
      await page.waitForTimeout(1200);
      const [tip, hole] = [await page.locator(".bt-tour-tip").boundingBox(), await page.locator(".bt-tour-hole").boundingBox()];
      expect(tip.x, id).toBeGreaterThanOrEqual(0);
      expect(tip.y, id).toBeGreaterThanOrEqual(0);
      expect(tip.x + tip.width, id).toBeLessThanOrEqual(width);
      expect(tip.y + tip.height, id).toBeLessThanOrEqual(height);
      const over = Math.max(0, Math.min(tip.x + tip.width, hole.x + hole.width) - Math.max(tip.x, hole.x)) * Math.max(0, Math.min(tip.y + tip.height, hole.y + hole.height) - Math.max(tip.y, hole.y));
      expect(over, `${id}: the tip lies over its block`).toBeLessThanOrEqual(1);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/simtour-${width}-${i + 1}.png` });
      await page.keyboard.press("ArrowRight");
    }
    await expect(tour).toHaveCount(0);
    await expect(page.locator(".bt-sheet")).toHaveCount(0);
    expect(api.asked.length, "time stands still during the tour").toBeLessThanOrEqual(asked + 1);
  });
}

// ---- one choice of the share

const OPEN = `${FREE}&t=HMKB`;
/** An open game on HMKB with a trade in it. */
async function playing(page, options = {}, search = OPEN) {
  const api = await simulationApi(page, { days: flatDays(20), ...options });
  await openSimulation(page, search);
  await page.locator(".sim-quick button", { hasText: "50%" }).first().click();
  await send(page);
  await nextDay(page);
  return api;
}

test("another share in the middle of a game is asked about, and until then nothing changes", async ({ page }) => {
  const api = await playing(page);
  const same = async () => {
    await expect(page.locator(".bt-current h2")).toHaveText("HMKB");
    await expect(page.getByTestId("bt-picked")).toContainText("HMKB");
    await expect(page).toHaveURL(/t=HMKB/);
    await on(page, "trades");
    await expect(trades(page)).toHaveCount(1);
    expect(await dayNow(page)).toBe(1);
  };
  await choose(page, option(page, "SQBN"));
  await expect(page.getByTestId("sim-question")).toContainText("Начать заново с SQBN?");
  await expect(page.getByTestId("sim-question")).toContainText("HMKB: день 2, счёт 0%");
  await expect(page.getByTestId("sim-question")).toBeInViewport();
  await same();
  expect(api.starts).toHaveLength(1);
  await page.getByTestId("sim-question-stay").click();
  await expect(page.getByTestId("sim-question")).toHaveCount(0);
  await same();
  await nextDay(page);
  // The one being played is no question.
  await choose(page, option(page, "SQBN"));
  await choose(page, option(page, "HMKB"));
  await expect(page.getByTestId("sim-question")).toHaveCount(0);
  await choose(page, option(page, "SQBN"));
  await page.getByTestId("sim-question-begin").click();
  await expect(page.locator(".bt-current h2")).toHaveText("SQBN");
  await expect(page.getByTestId("bt-picked")).toContainText("SQBN");
  await expect(page).toHaveURL(/t=SQBN/);
  expect(api.starts.at(-1)).toMatchObject({ ticker: "SQBN", hidden: "false" });
  await page.getByTestId("bt-toast").getByRole("button", { name: "Вернуть" }).click();
  await expect(page.locator(".bt-current h2")).toHaveText("HMKB");
  await expect(page.getByTestId("bt-picked")).toContainText("HMKB");
  await expect(page).toHaveURL(/t=HMKB/);
  await expect.poll(() => dayNow(page)).toBe(2);
});

test("before the first order another share is taken at once; a start that fails leaves everything", async ({ page }) => {
  const api = await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, OPEN);
  await choose(page, option(page, "SQBN"));
  await expect(page.locator(".bt-current h2")).toHaveText("SQBN");
  await expect(page.getByTestId("sim-question")).toHaveCount(0);
  await page.locator(".sim-quick button", { hasText: "50%" }).first().click();
  await send(page);
  await nextDay(page);
  api.sim.refuse.start = "offline";
  await choose(page, option(page, "URTS"));
  await page.getByTestId("sim-question-begin").click();
  await expect(page.getByTestId("sim-trouble")).toHaveAttribute("data-code", "offline");
  await expect(page.locator(".bt-current h2")).toHaveText("SQBN");
  await expect(page.getByTestId("bt-picked")).toContainText("SQBN");
  await expect(page).toHaveURL(/t=SQBN/);
  await on(page, "trades");
  await expect(trades(page)).toHaveCount(1);
});

test("the random share is the first row, and it alone is kept secret", async ({ page }) => {
  const api = await playing(page);
  await expect(page.getByTestId("sim-hidden")).toHaveCount(0);
  await search(page);
  await expect(page.locator(".sim .bt-options > li").first()).toContainText("Случайная бумага");
  await choose(page, lead(page));
  await expect(page.getByTestId("sim-question")).toContainText("Начать заново со случайной бумагой?");
  await page.getByTestId("sim-question-begin").click();
  await expect(page.locator(".bt-current h2")).toHaveText("Случайная бумага");
  expect(api.starts.at(-1)).toMatchObject({ hidden: "true" });
  expect(api.starts.at(-1).ticker).toBeUndefined();
  await search(page);
  await expect(lead(page)).toHaveAttribute("aria-selected", "true");
  await expect(page).not.toHaveURL(/[?&]t=/);
  await expect(page.getByTestId("sim-today")).toContainText("День 1");
  await page.reload();
  await chart(page).waitFor();
  await expect(page.locator(".bt-current h2")).toHaveText("Случайная бумага");
  await expect(page.getByTestId("sim-question")).toHaveCount(0);
});

test("a share without a history cannot be chosen, by mouse or by keys, and says why", async ({ page }) => {
  const api = await playing(page);
  const never = option(page, "NEVR");
  await search(page);
  await expect(never).toContainText("Нет дней с торгами, нужно 60");
  await expect(never).toHaveAttribute("aria-disabled", "true");
  await expect(option(page, "NEWS")).toContainText("Дней с торгами: 30, нужно 60");
  await expect(option(page, "THIN")).toContainText("Дней с торгами: 7 из последних 60, нужно 20");
  await never.click({ force: true });
  await page.getByTestId("bt-search").fill("nevr");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("sim-question")).toHaveCount(0);
  await expect(page.locator(".bt-current h2")).toHaveText("HMKB");
  expect(api.starts).toHaveLength(1);
});

test("a link to another share asks before the saved game, and «Продолжить» goes on with it", async ({ page }) => {
  const api = await playing(page);
  await page.goto("/backtest?mode=sim&t=SQBN");
  await expect(page.getByTestId("sim-question")).toContainText("У вас идёт игра по HMKB. Продолжить её или начать с SQBN?");
  await expect(page.locator(".bt-current h2")).toHaveText("HMKB");
  await page.getByTestId("sim-question-stay").click();
  await expect(page).toHaveURL(/t=HMKB/);
  expect(await dayNow(page)).toBe(1);
  await page.reload();
  await chart(page).waitFor();
  await expect(page.getByTestId("sim-question")).toHaveCount(0);
  await page.goto("/backtest?mode=sim&t=SQBN");
  await page.getByTestId("sim-question-begin").click();
  await expect(page.locator(".bt-current h2")).toHaveText("SQBN");
  expect(api.starts).toHaveLength(2);
});

test("a game with a secret share is asked about without naming it; one brought from the backtest is asked about too", async ({ page }) => {
  await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, FREE);
  await send(page);
  await nextDay(page);
  await page.goto("/backtest?mode=sim&t=SQBN");
  await expect(page.getByTestId("sim-question")).toContainText("У вас идёт игра со случайной бумагой. Продолжить её или начать с SQBN?");
  expect(await page.evaluate(() => { const copy = document.querySelector("[data-testid=bt-sim]").cloneNode(true); copy.querySelector(".bt-search-list").remove(); return copy.innerHTML; })).not.toMatch(/HMKB|Hamkorbank/);
  await page.getByTestId("sim-question-stay").click();
  await expect(page).not.toHaveURL(/[?&]t=/);
  await page.locator('.bt-security-nav [data-value="backtest"]').click();
  await page.getByTestId("bt-verdict").waitFor();
  await page.locator('.bt-security-nav [data-value="sim"]').click();
  await chart(page).waitFor();
  await expect(page.getByTestId("sim-question"), "nothing new was chosen").toHaveCount(0);
  await page.locator('.bt-security-nav [data-value="backtest"]').click();
  await page.getByTestId("bt-search").click();
  await page.locator('.bt-option[data-ticker="URTS"]').click();
  await page.locator('.bt-security-nav [data-value="sim"]').click();
  await expect(page.getByTestId("sim-question")).toContainText("начать с URTS?");
});

test("a new game begins with a purchase, and so does the old one taken back", async ({ page }) => {
  await playing(page);
  await side(page, "sell");
  await type(page, "stop");
  await conditions(page);
  await page.getByTestId("sim-restart").click();
  await expect.poll(() => dayNow(page)).toBe(0);
  await expect(page.locator(".sim-sides [data-value=buy]")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".sim-types [data-value=market]")).toHaveAttribute("aria-pressed", "true");
  await side(page, "sell");
  await page.getByTestId("bt-toast").getByRole("button", { name: "Вернуть" }).click();
  await expect.poll(() => dayNow(page)).toBe(1);
  await expect(page.locator(".sim-sides [data-value=buy]")).toHaveAttribute("aria-pressed", "true");
});

test("an open share that is unusual says so as the backtest does; a secret one does not", async ({ page }) => {
  const api = await simulationApi(page, { days: flatDays(20), sim: { about: { halted: true, unverified: true, start: { why: "halted" } } } });
  await openSimulation(page, OPEN.replace("HMKB", "GONE"));
  await expect(page.getByTestId("sim-halted")).toHaveText("Торги прекращены, берём последние 3 года торгов.");
  await expect(page.getByTestId("sim-unverified")).toContainText("Проверяем данные по этой бумаге");
  await page.reload();
  await expect(page.getByTestId("sim-unverified")).toBeVisible();
  api.sim.about = { halted: false, unverified: false, start: { why: "history", from: "2026-08-12" } };
  await conditions(page);
  await page.locator('[data-testid=sim-start] [data-value="1y"]').click();
  await page.getByTestId("sim-renew").click();
  await expect(page.getByTestId("sim-late")).toContainText("История с 12.08.2026");
  await expect(page.getByTestId("sim-halted")).toHaveCount(0);
  await choose(page, lead(page));
  await expect(page.locator(".bt-current h2")).toHaveText("Случайная бумага");
  await expect(page.locator(".bt-notes")).toHaveCount(0);
});

test("no random share suits: another start or a share from the list", async ({ page }) => {
  const api = await simulationApi(page);
  api.sim.refuse.start = { status: 503, code: "nothing" };
  await page.goto("/backtest?mode=sim");
  await expect(page.getByTestId("sim-trouble")).toContainText("Сейчас нет подходящей случайной бумаги");
  await expect(page.getByTestId("sim-trouble-lot")).toHaveCount(0);
  delete api.sim.refuse.start;
  await conditions(page);
  await page.locator('[data-testid=sim-start] [data-value="1y"]').click();
  await page.getByTestId("sim-apply").click();
  await chart(page).waitFor();
});

// ---- orders

test("money of one order is not offered to the next, and withdrawing gives it back", async ({ page }) => {
  await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, FREE);
  await page.locator(".sim-quick button", { hasText: "75%" }).first().click();
  await send(page);
  expect(await text(page, "sim-cash")).toMatch(/250 000 сум.*в заявках 750 000 сум/s);
  await page.locator(".sim-quick button", { hasText: "100%" }).first().click();
  expect(await text(page, "sim-figures")).toContain("около 2 500 шт");
  await page.waitForTimeout(550);
  await send(page);
  await on(page, "orders");
  await expect(orders(page)).toHaveCount(2);
  await expect(page.getByTestId("sim-why")).toHaveText("Все деньги уже в заявках");
  await expect(page.getByTestId("sim-send")).toBeDisabled();
  await nextDay(page);
  await on(page, "trades");
  await expect(trades(page)).toHaveCount(2);
  expect(await text(page, "sim-position")).toMatch(/Бумаг 10 000 шт/);
});

test("less than one share costs is said with its cost; what cannot be typed is marked and holds the order", async ({ page }) => {
  await simulationApi(page, { days: flatDays(20, 2027) });
  await openSimulation(page, FREE);
  await page.locator(".sim-amount [data-value=sum]").click();
  await page.getByTestId("sim-amount").fill("1000");
  await expect(page.getByTestId("sim-why")).toHaveText("Меньше цены одной акции: 2 027 сум");
  await page.getByTestId("sim-amount").fill("abc");
  await expect(page.getByTestId("sim-amount")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByTestId("sim-send")).toBeDisabled();
  await expect(page.getByTestId("sim-why")).toHaveText("Укажите количество больше нуля");
  await page.locator(".sim-amount [data-value=pct]").click();
  await expect(page.getByTestId("sim-send")).toBeEnabled();
});

test("«Случайная бумага» tells the server what was played before, after a reload too", async ({ page }) => {
  const api = await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, FREE);
  await choose(page, lead(page));
  await expect.poll(() => api.starts.length).toBe(2);
  await page.reload();
  await chart(page).waitFor();
  await choose(page, lead(page));
  await expect.poll(() => api.starts.length).toBe(3);
  expect(api.starts.map(({ drawn }) => drawn)).toEqual([undefined, "memo-1", "memo-2"]);
});

test("a purchase of many days is one row of the history", async ({ page }) => {
  const thin = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, { ...flat(100), volume: 8000 }]));
  await simulationApi(page, { days: { ...flatDays(20), ...thin } });
  await openSimulation(page, FREE.replace("liq=0", "liq=1"));
  await page.locator(".sim-amount [data-value=shares]").click();
  await page.getByTestId("sim-amount").fill("9500");
  await send(page);
  await nextDay(page, 12);
  await on(page, "trades");
  await expect(trades(page)).toHaveCount(1);
  await on(page, "trades");
  expect(plain(await trades(page).first().innerText())).toMatch(/за 12 дн\..*9 500\s+100/s);
});

test("the first badge stands clear of the library's logo and is pressed", async ({ page }) => {
  await simulationApi(page, { days: { ...flatDays(20), [-58]: { ...flat(100), events: [report()] } } });
  await openSimulation(page, FREE);
  const badge = page.locator(".bt-event-badge").first();
  const [a, b] = [await badge.boundingBox(), await page.locator("#tv-attr-logo").boundingBox()];
  expect(a.x < b.x + b.width && b.x < a.x + a.width, "over it across").toBe(true);
  expect(a.y + a.height, "and above it").toBeLessThanOrEqual(b.y);
  await badge.click();
  await expect(page.getByTestId("sim-card")).toContainText("Вышел отчёт");
});

// ---- the screen

test("1360×960: the rows, the chart, the order in one row and the account are seen without scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 960 });
  await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, OPEN);
  const boxes = await page.evaluate(() => [".bt-security-row", ".bt-topbar", "[data-testid=sim-chart]", ".sim-ticket", "[data-testid=bt-divider]", ".bt-tabs", ".bt-tiles", "[data-testid=sim-position]"].map((one) => { const { top, bottom } = document.querySelector(one).getBoundingClientRect(); return [top, bottom]; }));
  for (let i = 1; i < boxes.length; i += 1) expect(boxes[i][0]).toBeGreaterThanOrEqual(boxes[i - 1][1] - 1);
  expect(boxes.at(-1)[1]).toBeLessThanOrEqual(960);
  const row = await page.evaluate(() => [...document.querySelector(".sim-order").children].map((one) => Math.round(one.getBoundingClientRect().bottom)));
  expect(new Set(row).size, "the order is one row").toBe(1);
  expect(await text(page, "sim-now")).toMatch(/^0% на счёте, .+, осталось 40 дн\.$/);
  const plot = await page.evaluate(() => { const stage = document.querySelector("[data-testid=sim-chart] .lw-canvas-surface").getBoundingClientRect(), today = document.querySelector("[data-testid=sim-mark-today]").getBoundingClientRect(); return (today.left - stage.left) / stage.width; });
  expect(plot, "an empty field after today").toBeGreaterThan(0.7);
  expect(plot).toBeLessThan(0.86);
  const divider = page.getByTestId("bt-divider");
  await divider.focus();
  await page.keyboard.press("ArrowUp");
  await expect(divider).toHaveAttribute("aria-valuenow", "330");
  await page.reload();
  await expect(divider).toHaveAttribute("aria-valuenow", "330");
});

test("an order filled in part shows how much is done and why not all; a row of the trades shows its days", async ({ page }) => {
  await simulationApi(page, { length: 60, days: { ...flatDays(40), 1: { ...flat(100), volume: 8000 }, 2: { ...flat(100), volume: 8000 } } });
  await openSimulation(page, FREE.replace("liq=0", "liq=1"));
  await page.locator(".sim-amount [data-value=shares]").click();
  await page.getByTestId("sim-amount").fill("9500");
  await send(page);
  await on(page, "orders");
  await expect(orders(page).first()).toContainText("ждёт открытия следующего дня");
  await expect(page.locator("#sim-tab-orders .bt-count")).toHaveText("1");
  await nextDay(page);
  await expect(orders(page).first()).toContainText(/800 из 9\s500 шт/);
  await expect(orders(page).first()).toContainText("не больше 10% объёма в день");
  await nextDay(page, 6);
  await on(page, "trades");
  await expect(page.locator("#sim-tab-trades .bt-count")).toHaveText("1");
  await expect(page.getByTestId("sim-reset")).toHaveCount(0);
  await trades(page).first().click();
  await expect(trades(page).first()).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("sim-reset")).toBeVisible();
  await on(page, "account");
  await expect(page.getByTestId("sim-course")).toBeVisible();
  expect(await text(page, "sim-hold")).toContain("столько же, сколько у вас");
});

test("«Случайная бумага» over the chart asks in the middle of a game, a secret one too", async ({ page }) => {
  const api = await playing(page, {}, FREE);
  await page.getByTestId("sim-play").click();
  await page.getByTestId("sim-lot").click();
  await expect(page.getByTestId("sim-play"), "time stands still").toHaveAttribute("data-playing", "false");
  await expect(page.getByTestId("sim-question")).toContainText("Начать заново со случайной бумагой?");
  await expect(page.getByTestId("sim-question")).toContainText("Случайная бумага: день");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("sim-question")).toHaveCount(0);
  await page.getByTestId("sim-lot").click();
  await page.getByTestId("sim-question-begin").click();
  await expect.poll(() => api.starts.length).toBe(2);
});
