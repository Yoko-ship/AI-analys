import { expect, test } from "@playwright/test";
import { dayNow, flat, flatDays, nextDay, openSimulation, simulationApi } from "./helpers/simulation-api.js";
import { plain } from "./helpers/backtest-api.js";

const FREE = "?mode=sim&cap=1000000&fee=0&slip=0&liq=0";
const text = async (page, id) => plain(await page.getByTestId(id).innerText());
const chart = (page) => page.getByTestId("sim-chart");
const send = (page) => page.getByTestId("sim-send").click();
const type = (page, key) => page.locator(`.sim-types [data-value=${key}]`).click();
const side = (page, key) => page.locator(`.sim-sides [data-value=${key}]`).click();
const orders = (page) => page.getByTestId("sim-orders").locator("tbody tr");
const trades = (page) => page.getByTestId("sim-history").locator("tbody tr");
const option = (page, ticker) => page.locator(`.sim-setup .bt-option[data-ticker="${ticker}"]`);
const lead = (page) => page.locator(".sim-setup .bt-option[data-lead]");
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
  await expect(page.getByTestId("sim-why")).toHaveText("Это около 10\u00a0000 шт. Точное число зависит от цены открытия");
  await send(page);
  await expect(page.getByTestId("bt-toast")).toHaveText("Заявка принята: купить на 100% денег — исполнится по открытию следующего дня");
  await expect(trades(page)).toHaveCount(0);
  await nextDay(page);
  await expect(trades(page)).toHaveCount(1);
  expect(plain(await trades(page).first().innerText())).toMatch(/День 2.*Покупка.*9 090.*110/s);
  expect(await chart(page).getAttribute("data-lines")).toBe("средняя");
});

test("half is sold: the average stays, the result is fixed and the goal says the same", async ({ page }) => {
  await simulationApi(page, { days: { ...flatDays(20), 2: flat(120), 3: flat(120), 4: flat(130), 5: flat(130) } });
  await openSimulation(page, FREE);
  await send(page);
  await nextDay(page, 2);
  await side(page, "sell");
  await page.locator(".sim-ticket .sim-quick button", { hasText: "50%" }).click();
  await expect(page.getByTestId("sim-figures")).toContainText("Останется в позиции");
  expect(await text(page, "sim-figures")).toMatch(/Зафиксируете\s+\+100 000 сум · \+20%/);
  await send(page);
  await nextDay(page);
  expect(await text(page, "sim-position")).toMatch(/Бумаг\s+5 000 шт\s+Средняя цена\s+100/);
  await expect(trades(page).first()).toContainText("Частичная продажа");
  expect(await text(page, "sim-fixed")).toContain("+100 000 сум");
  await expect(page.getByTestId("sim-goal")).toHaveAttribute("data-value", "100000");
  await expect(page.getByTestId("sim-goal")).toContainText("40%");
  await page.locator(".sim-position button", { hasText: "Всё" }).click();
  await nextDay(page);
  expect(await text(page, "sim-fixed")).toContain("+250 000 сум");
  await expect(page.getByTestId("bt-toast")).toContainText("Цель достигнута");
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
  await expect(orders(page)).toContainText(["+ стоп и тейк"]);
  await nextDay(page);
  await expect(orders(page)).toHaveCount(2);
  expect((await chart(page).getAttribute("data-lines")).split(",").sort()).toEqual(["средняя", "стоп-лосс", "тейк-профит"]);
  await nextDay(page, 2);
  await expect(orders(page)).toHaveCount(0);
  await expect(trades(page).first()).toContainText("стоп");
  expect(plain(await trades(page).first().innerText())).toMatch(/10 000\s+90\s+-100 000 сум\s+-10%/);
  await side(page, "buy");
  await send(page);
  await nextDay(page);
  await expect(orders(page)).toHaveCount(2);
  await orders(page).first().getByRole("button").click();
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
  expect(await text(page, "sim-price-note")).toBe("-3% к текущей цене · ждёт снижения");
  await page.getByTestId("sim-price").fill("");
  await expect(page.getByTestId("sim-why")).toHaveText("Укажите цену");
  await page.getByTestId("sim-price").pressSequentially("95,5");
  await expect(page.getByTestId("sim-price")).toHaveValue("95,5");
  await page.locator(".sim-amount [data-value=shares]").click();
  await page.getByTestId("sim-amount").fill("999999");
  await expect(page.getByTestId("sim-why")).toHaveText("Не хватает денег");
  await page.getByTestId("sim-amount").fill("100");
  await page.getByTestId("sim-amount").press("Enter");
  await expect(orders(page)).toHaveCount(1);
  await nextDay(page);
  await expect(orders(page)).toHaveCount(1);
  await nextDay(page);
  await expect(orders(page)).toHaveCount(0);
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
  await expect(orders(page)).toContainText(["RSI выше 75"]);
  await nextDay(page, 2);
  await expect(orders(page)).toHaveCount(1);
  await expect(trades(page)).toHaveCount(1);
  await nextDay(page);
  await expect(trades(page)).toHaveCount(2);
  expect(plain(await trades(page).first().innerText())).toMatch(/День 5.*Продажа.*по RSI · с тех пор цена 0%.*170/s);
  await expect(page.getByTestId("bt-toast")).toContainText("сработала");
  await nextDay(page);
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
  await expect(trades(page).first()).toContainText("Дивиденды");
  await page.locator(".bt-event-badge").first().click();
  await expect(page.getByTestId("sim-card")).toBeVisible();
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
  await page.locator('.bt-head [data-value="backtest"]').click();
  await page.getByTestId("bt-verdict").waitFor();
  const left = api.asked.length;
  await page.waitForTimeout(500);
  expect(api.asked.length).toBe(left);
  await page.locator('.bt-head [data-value="sim"]').click();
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
  const shown = await page.locator(".sim-goal-text b").innerText();
  expect(sums(shown)).toBe(sums((await text(page, "sim-fixed")).split("сум")[0].replace("Зафиксировано", "")));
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
  await page.locator(".sim-position button", { hasText: "50%" }).click();
  await page.getByTestId("sim-next").click();
  await expect(page.locator(".bt-fly.is-up")).toContainText("+100");
  await expect(page.getByTestId("sim-goal")).toHaveAttribute("data-value", "100000");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator(".sim-position button", { hasText: "Всё" }).click();
  await nextDay(page);
  await page.waitForTimeout(60);
  await expect(page.locator(".bt-fly")).toHaveCount(0);
  expect(sums(await page.locator(".sim-goal-text b").innerText())).toBe(200000);
});

test("the goal is changed in the middle and nothing starts anew", async ({ page }) => {
  const api = await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, FREE);
  await send(page);
  await nextDay(page);
  await page.getByTestId("sim-goal").click();
  await expect(page.getByTestId("sim-goal-pct")).toBeFocused();
  await page.getByTestId("sim-goal-pct").fill("50");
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
  await expect(orders(page)).toHaveCount(1);
  await nextDay(page);
  await side(page, "sell");
  await type(page, "stop");
  await page.getByTestId("sim-price").fill("130");
  await expect(page.getByTestId("sim-price-note")).toContainText("цена уже достигла этого уровня");
  expect(await text(page, "sim-figures")).toMatch(/Цена ≈ \(по открытию завтра\)\s+100 сум/);
  await send(page);
  await expect(page.getByTestId("bt-toast")).toContainText("уровень уже достигнут");
  await nextDay(page);
  await expect(trades(page).first()).toContainText("Продажа");
});

test("«Начать заново» in the middle can be taken back", async ({ page }) => {
  await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, FREE);
  await send(page);
  await nextDay(page, 2);
  const before = await text(page, "sim-history");
  await page.getByTestId("sim-setup-open").click();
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

test("new terms wait for a new start once there is a trade, and hold at once before it", async ({ page }) => {
  const api = await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, FREE);
  await page.getByTestId("sim-setup-open").click();
  await page.getByTestId("sim-set-capital").fill("2000000");
  await expect(page.getByTestId("sim-why")).toContainText("20");
  await expect(page.getByTestId("sim-later")).toHaveCount(0);
  await page.locator('[data-testid=sim-start] [data-value="1y"]').click();
  await expect.poll(() => api.starts.length).toBe(2);
  expect(api.starts[1].start).toBe("1y");
  await send(page);
  await nextDay(page);
  await page.locator('[data-testid=sim-start] [data-value="2y"]').click();
  await expect(page.getByTestId("sim-later")).toBeVisible();
  expect(api.starts).toHaveLength(2);
  await option(page, "HMKB").click();
  await page.getByTestId("sim-question-begin").click();
  await expect.poll(() => api.starts.length).toBe(3);
  expect(api.starts[2]).toMatchObject({ hidden: "false", ticker: "HMKB", start: "2y" });
  await expect(page.getByTestId("sim-today")).not.toContainText("День");
  await expect(page.locator(".sim-head h2")).toHaveText("HMKB");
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
  await expect(orders(page)).toHaveCount(0);
  await expect(page.getByTestId("sim-play")).toBeDisabled();
  expect(await trades(page).first().innerText()).not.toContain("День");
  await page.reload();
  await expect(page.getByTestId("sim-end-share")).toContainText("HMKB");
  await page.getByTestId("sim-again").click();
  await expect(page.getByTestId("bt-sim")).toHaveAttribute("data-phase", "ready");
  await expect(page.locator(".sim-head h2")).toHaveText("Бумага скрыта");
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
    await expect(page.locator(".sim-setup .bt-search input")).toBeFocused();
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
  await page.getByTestId("sim-setup-open").click();
  await send(page);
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
    const phone = width <= 900;
    for (const key of ["limit", "stop", "rsi", "market"]) {
      if (phone && !await page.locator(".bt-sheet").count()) { await page.getByTestId("sim-bar-buy").click(); await page.waitForTimeout(450); }
      await type(page, key);
      await sideways(key);
    }
    await page.getByTestId("sim-bracket").check();
    await sideways("bracket");
    await send(page);
    if (phone) await expect(page.locator(".bt-sheet")).toHaveCount(0);
    await nextDay(page, 2);
    await sideways("card");
    await page.getByTestId(phone ? "sim-open-setup" : "sim-setup-open").click();
    await page.waitForTimeout(450);
    await sideways("setup");
    const knob = await page.getByTestId("sim-liquidity").boundingBox();
    expect([knob.width, knob.height], "the switch keeps its size on a phone").toEqual([42, 24]);
    if (phone) { await page.keyboard.press("Escape"); await expect(page.locator(".bt-sheet")).toHaveCount(0); }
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
    const go = page.getByTestId("sim-go"), bar = page.getByTestId("sim-bar");
    await expect(go).toBeVisible();
    await expect.poll(async () => (await go.boundingBox()).y + (await go.boundingBox()).height).toBeLessThanOrEqual((await bar.boundingBox()).y);
    expect((await page.getByTestId("sim-card").boundingBox()).y).toBeGreaterThanOrEqual((await page.locator(".topbar, header").first().boundingBox()).height);
  });

  test("the bar opens the order, sending closes it, the goal stays under the header while the chart is seen", async ({ page }) => {
    const api = await simulationApi(page, { days: flatDays(30), length: 200 });
    await openSimulation(page, FREE);
    const bar = page.getByTestId("sim-bar"), sheet = page.locator(".bt-sheet");
    await expect(bar).toContainText("Нет позиции");
    await expect(page.getByTestId("sim-bar-sell")).toBeDisabled();
    await page.getByTestId("sim-play").tap();
    await page.getByTestId("sim-bar-buy").tap();
    await expect(sheet).toContainText("Заявка");
    const asked = api.asked.length;
    await page.waitForTimeout(500);
    expect(api.asked.length, "no days pass behind the sheet").toBe(asked);
    await page.getByTestId("sim-send").tap();
    await expect(sheet).toHaveCount(0);
    await nextDay(page);
    await expect(bar).toContainText("10");
    await page.getByTestId("sim-bar-sell").tap();
    await expect(page.locator(".sim-sides [data-value=sell]")).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(450);
    await page.locator(".bt-close").tap();
    await expect(sheet).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, document.querySelector(".sim-stage").getBoundingClientRect().top + scrollY - 160));
    await page.waitForTimeout(200);
    const goal = await page.getByTestId("sim-goal").boundingBox(), header = await page.locator(".topbar").boundingBox();
    expect(goal.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
    expect(goal.y).toBeLessThan(header.y + header.height + 24);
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
    await page.getByTestId("sim-setup-open").click();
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
/** An open game on HMKB with a trade in it, its settings unfolded. */
async function playing(page, options = {}, search = OPEN) {
  const api = await simulationApi(page, { days: flatDays(20), ...options });
  await openSimulation(page, search);
  await page.locator(".sim-quick button", { hasText: "50%" }).first().click();
  await send(page);
  await nextDay(page);
  await page.getByTestId("sim-setup-open").click();
  return api;
}

test("another share in the middle of a game is asked about, and until then nothing changes", async ({ page }) => {
  const api = await playing(page);
  const same = async () => {
    await expect(page.locator(".sim-head h2")).toHaveText("HMKB");
    await expect(page.getByTestId("bt-picked")).toContainText("HMKB");
    await expect(page.getByTestId("sim-setup-open")).toContainText("HMKB");
    await expect(page).toHaveURL(/t=HMKB/);
    await expect(trades(page)).toHaveCount(1);
    expect(await dayNow(page)).toBe(1);
  };
  await option(page, "SQBN").click();
  await expect(page.getByTestId("sim-question")).toContainText("Начать заново с SQBN?");
  await expect(page.getByTestId("sim-question")).toBeInViewport();
  await same();
  expect(api.starts).toHaveLength(1);
  await page.getByTestId("sim-question-stay").click();
  await expect(page.getByTestId("sim-question")).toHaveCount(0);
  await same();
  await nextDay(page);
  // The one being played is no question.
  await option(page, "SQBN").click();
  await option(page, "HMKB").click();
  await expect(page.getByTestId("sim-question")).toHaveCount(0);
  await option(page, "SQBN").click();
  await page.getByTestId("sim-question-begin").click();
  await expect(page.locator(".sim-head h2")).toHaveText("SQBN");
  await expect(page.getByTestId("bt-picked")).toContainText("SQBN");
  await expect(page).toHaveURL(/t=SQBN/);
  expect(api.starts.at(-1)).toMatchObject({ ticker: "SQBN", hidden: "false" });
  await page.getByTestId("bt-toast").getByRole("button", { name: "Вернуть" }).click();
  await expect(page.locator(".sim-head h2")).toHaveText("HMKB");
  await expect(page.getByTestId("bt-picked")).toContainText("HMKB");
  await expect(page).toHaveURL(/t=HMKB/);
  await expect.poll(() => dayNow(page)).toBe(2);
});

test("before the first order another share is taken at once; a start that fails leaves everything", async ({ page }) => {
  const api = await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, OPEN);
  await page.getByTestId("sim-setup-open").click();
  await option(page, "SQBN").click();
  await expect(page.locator(".sim-head h2")).toHaveText("SQBN");
  await expect(page.getByTestId("sim-question")).toHaveCount(0);
  await page.locator(".sim-quick button", { hasText: "50%" }).first().click();
  await send(page);
  await nextDay(page);
  api.sim.refuse.start = "offline";
  await option(page, "URTS").click();
  await page.getByTestId("sim-question-begin").click();
  await expect(page.getByTestId("sim-trouble")).toHaveAttribute("data-code", "offline");
  await expect(page.locator(".sim-head h2")).toHaveText("SQBN");
  await expect(page.getByTestId("bt-picked")).toContainText("SQBN");
  await expect(page).toHaveURL(/t=SQBN/);
  await expect(trades(page)).toHaveCount(1);
});

test("the random share is the first row, and it alone is kept secret", async ({ page }) => {
  const api = await playing(page);
  await expect(page.getByTestId("sim-hidden")).toHaveCount(0);
  await expect(page.locator(".sim-setup .bt-options > li").first()).toContainText("Случайная бумага");
  await lead(page).click();
  await expect(page.getByTestId("sim-question")).toContainText("Начать заново со случайной бумагой?");
  await page.getByTestId("sim-question-begin").click();
  await expect(page.locator(".sim-head h2")).toHaveText("Бумага скрыта");
  expect(api.starts.at(-1)).toMatchObject({ hidden: "true" });
  expect(api.starts.at(-1).ticker).toBeUndefined();
  await expect(lead(page)).toHaveAttribute("aria-selected", "true");
  await expect(page).not.toHaveURL(/[?&]t=/);
  await expect(page.getByTestId("sim-today")).toContainText("День 1");
  await page.reload();
  await chart(page).waitFor();
  await expect(page.locator(".sim-head h2")).toHaveText("Бумага скрыта");
  await expect(page.getByTestId("sim-question")).toHaveCount(0);
});

test("a share without a history cannot be chosen, by mouse or by keys, and says why", async ({ page }) => {
  const api = await playing(page);
  const never = option(page, "NEVR");
  await expect(never).toContainText("Нет дней с торгами, нужно 60");
  await expect(never).toHaveAttribute("aria-disabled", "true");
  await expect(option(page, "NEWS")).toContainText("Дней с торгами: 30, нужно 60");
  await expect(option(page, "THIN")).toContainText("Дней с торгами: 7 из последних 60, нужно 20");
  await never.click({ force: true });
  await page.locator(".sim-setup").getByTestId("bt-search").fill("nevr");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("sim-question")).toHaveCount(0);
  await expect(page.locator(".sim-head h2")).toHaveText("HMKB");
  expect(api.starts).toHaveLength(1);
});

test("a link to another share asks before the saved game, and «Продолжить» goes on with it", async ({ page }) => {
  const api = await playing(page);
  await page.goto("/backtest?mode=sim&t=SQBN");
  await expect(page.getByTestId("sim-question")).toContainText("У вас идёт игра по HMKB. Продолжить её или начать с SQBN?");
  await expect(page.locator(".sim-head h2")).toHaveText("HMKB");
  await page.getByTestId("sim-question-stay").click();
  await expect(page).toHaveURL(/t=HMKB/);
  expect(await dayNow(page)).toBe(1);
  await page.reload();
  await chart(page).waitFor();
  await expect(page.getByTestId("sim-question")).toHaveCount(0);
  await page.goto("/backtest?mode=sim&t=SQBN");
  await page.getByTestId("sim-question-begin").click();
  await expect(page.locator(".sim-head h2")).toHaveText("SQBN");
  expect(api.starts).toHaveLength(2);
});

test("a game with a secret share is asked about without naming it; one brought from the backtest is asked about too", async ({ page }) => {
  await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, FREE);
  await send(page);
  await nextDay(page);
  await page.goto("/backtest?mode=sim&t=SQBN");
  await expect(page.getByTestId("sim-question")).toContainText("У вас идёт игра со случайной бумагой. Продолжить её или начать с SQBN?");
  expect(await page.locator("[data-testid=bt-sim] .bt-main").innerHTML()).not.toMatch(/HMKB|Hamkorbank/);
  await page.getByTestId("sim-question-stay").click();
  await expect(page).not.toHaveURL(/[?&]t=/);
  await page.locator('.bt-head [data-value="backtest"]').click();
  await page.getByTestId("bt-verdict").waitFor();
  await page.locator('.bt-head [data-value="sim"]').click();
  await chart(page).waitFor();
  await expect(page.getByTestId("sim-question"), "nothing new was chosen").toHaveCount(0);
  await page.locator('.bt-head [data-value="backtest"]').click();
  await openSecurityList(page);
  await page.locator('.bt-option[data-ticker="URTS"]').click();
  await page.locator('.bt-head [data-value="sim"]').click();
  await expect(page.getByTestId("sim-question")).toContainText("начать с URTS?");
});
const openSecurityList = async (page) => { const head = page.locator('.bt-section h2 button', { hasText: "Бумага" }).first(); if (await head.getAttribute("aria-expanded") !== "true") await head.click(); };

test("a new game begins with a purchase, and so does the old one taken back", async ({ page }) => {
  await playing(page);
  await side(page, "sell");
  await type(page, "stop");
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
  await page.getByTestId("sim-setup-open").click();
  await page.locator('[data-testid=sim-start] [data-value="1y"]').click();
  await expect(page.getByTestId("sim-late")).toContainText("История с 12.08.2026");
  await expect(page.getByTestId("sim-halted")).toHaveCount(0);
  await lead(page).click();
  await expect(page.locator(".sim-head h2")).toHaveText("Бумага скрыта");
  await expect(page.locator(".bt-notes")).toHaveCount(0);
});

test("no random share suits: another start or a share from the list", async ({ page }) => {
  const api = await simulationApi(page);
  api.sim.refuse.start = { status: 503, code: "nothing" };
  await page.goto("/backtest?mode=sim");
  await expect(page.getByTestId("sim-trouble")).toContainText("Сейчас нет подходящей случайной бумаги");
  await expect(page.getByTestId("sim-trouble-lot")).toHaveCount(0);
  delete api.sim.refuse.start;
  await page.locator('[data-testid=sim-start] [data-value="1y"]').click();
  await chart(page).waitFor();
});

// ---- orders

test("money of one order is not offered to the next, and withdrawing gives it back", async ({ page }) => {
  await simulationApi(page, { days: flatDays(20) });
  await openSimulation(page, FREE);
  await page.locator(".sim-quick button", { hasText: "75%" }).first().click();
  await send(page);
  expect(await text(page, "sim-figures")).toMatch(/Уже в заявках\s+750 000 сум/);
  await page.locator(".sim-quick button", { hasText: "100%" }).first().click();
  await expect(page.getByTestId("sim-why")).toContainText("Это около 2\u00a0500 шт");
  await page.waitForTimeout(550);
  await send(page);
  await expect(orders(page)).toHaveCount(2);
  await expect(page.getByTestId("sim-why")).toHaveText("Не хватает денег");
  await expect(page.getByTestId("sim-send")).toBeDisabled();
  await nextDay(page);
  await expect(trades(page)).toHaveCount(2);
  expect(await text(page, "sim-position")).toMatch(/Бумаг\s+10 000 шт/);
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
  await expect(page.getByTestId("sim-why")).toHaveText("Исправьте выделенное поле");
  await page.locator(".sim-amount [data-value=pct]").click();
  await expect(page.getByTestId("sim-send")).toBeEnabled();
});

test("a purchase of many days is one row of the history", async ({ page }) => {
  const thin = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, { ...flat(100), volume: 8000 }]));
  await simulationApi(page, { days: { ...flatDays(20), ...thin } });
  await openSimulation(page, FREE.replace("liq=0", "liq=1"));
  await page.locator(".sim-amount [data-value=shares]").click();
  await page.getByTestId("sim-amount").fill("9500");
  await send(page);
  await nextDay(page, 12);
  await expect(trades(page)).toHaveCount(1);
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
