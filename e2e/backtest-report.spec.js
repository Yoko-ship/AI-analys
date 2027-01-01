import { expect, test } from "@playwright/test";
import { readDownload } from "./helpers/download.js";
import { backtestApi, openBacktest, openSettings, openStrategies, pickTemplate, plain } from "./helpers/backtest-api.js";

const tab = (page, name) => page.getByRole("tab", { name });
/** The retries' waits go by at once; each is waited for by the request it ends in. */
const afterRetries = async (page, calls) => {
  for (const ms of [500, 1500, 4000]) {
    const before = calls.filter((call) => call.includes("/backtest/histories")).length;
    await page.waitForTimeout(150);
    await page.clock.fastForward(ms);
    await expect.poll(() => calls.filter((call) => call.includes("/backtest/histories")).length).toBeGreaterThan(before);
  }
};
const says = async (locator) => plain(await locator.innerText());

test("the overview: a phrase, trust, six tiles, and every figure on a tab of its own beside buying and holding", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&per=3y");
  await expect(page.getByTestId("bt-verdict")).toContainText(/Стратегия (заработала|потеряла)/);
  await expect(page.getByTestId("bt-tiles").locator("> *")).toHaveCount(6);
  await expect(page.getByTestId("bt-equity")).toBeVisible();
  await expect(page.getByTestId("bt-reaction")).toContainText("торговых дней после публикации");
  await expect(page.getByRole("tab")).toHaveText(["Обзор", "Показатели", /^Сделки\d+$/, "Надёжность", "Сравнение"]);
  await tab(page, "Показатели").click();
  await expect(page.getByTestId("bt-figures").locator("caption")).toHaveText(["Доходность", "Риск", "Сделки"]);
  await expect(page.getByTestId("bt-figures").locator("thead").first()).toHaveText("СтратегияКупить и держать");
  for (const name of ["Начальный капитал", "Конечный капитал", "В год (CAGR)", "Фактор прибыли", "Фактор восстановления", "Коэффициент Шарпа", "Коэффициент Сортино", "Убыточных подряд", "Средняя длительность", "Время в рынке", "Уплачено комиссии"]) {
    await expect(page.getByTestId("bt-figures")).toContainText(name);
  }
});

test("a changed setting changes the result at once, on the chart and in the report", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&per=3y");
  const before = await says(page.getByTestId("bt-verdict"));
  await pickTemplate(page, "rsi");
  await expect(page.getByTestId("bt-verdict")).not.toHaveText(before);
  await openStrategies(page);
  await expect(page.locator('[data-template="rsi"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("bt-about")).toContainText("RSI(14)");
});

test("the liquidity switch: off, everything fills at once; on again, the same result as before", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=UZMK&per=3y&s=trsi");
  const partly = await says(page.getByTestId("bt-verdict"));
  await expect(page.getByTestId("bt-trust")).toContainText("купить удавалось на");
  await openSettings(page, "account");
  const liquidity = page.getByTestId("bt-liquidity");
  await liquidity.click();
  await expect(page).toHaveURL(/liq=0/);
  await expect(page.getByTestId("bt-participationPct")).toHaveCount(0);
  await expect(page.getByTestId("bt-trust")).not.toContainText("купить удавалось на");
  await expect.poll(() => says(page.getByTestId("bt-verdict"))).not.toBe(partly);
  await liquidity.click();
  await expect.poll(() => says(page.getByTestId("bt-verdict"))).toBe(partly);
});

test("the trades: newest first, a partial sale apart, and the file has the same rows", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=UZMK&s=trsi&sl=8&tp=20&pp=50&pg=5&per=5y");
  await tab(page, "Сделки").click();
  const rows = page.getByTestId("bt-trades").locator("tbody tr");
  const count = await rows.count();
  expect(count).toBeGreaterThan(3);
  await expect(rows.first().locator("td").first()).toHaveText(String(count));
  await expect(rows.last().locator("td").first()).toHaveText("1");
  await expect(page.getByTestId("bt-trades").locator(".bt-tag").first()).toHaveText("часть");
  const download = page.waitForEvent("download");
  await page.getByTestId("bt-csv").click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^backtest-UZMK-D-5y.*\.csv$/);
  const text = await readDownload(file);
  expect(text.trim().split(/\r?\n/)).toHaveLength(count + 1);
});

test("Monte Carlo gives a link the same figures and other ones only when asked", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&per=3y");
  await tab(page, "Надёжность").click();
  await expect(page.getByTestId("bt-fan")).toBeVisible();
  const first = await says(page.getByTestId("bt-mc"));
  expect(first).toMatch(/Реальный результат .* лучше, чем \d+% альтернативных историй/);
  await page.reload();
  await tab(page, "Надёжность").click();
  await expect(page.getByTestId("bt-fan")).toBeVisible();
  expect(await says(page.getByTestId("bt-mc"))).toBe(first);
  await page.getByTestId("bt-mc-again").click();
  await expect.poll(() => says(page.getByTestId("bt-mc"))).not.toBe(first);
});

test("a cell of the grid applies its settings", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&per=3y");
  await tab(page, "Надёжность").click();
  await page.getByRole("button", { name: "Оптимизация" }).click();
  const cells = page.getByTestId("bt-grid").getByRole("button");
  await expect(cells.first()).toBeVisible();
  expect(await cells.count()).toBeLessThanOrEqual(64);
  await expect(page.locator('[data-testid="bt-grid"] .is-current')).toHaveCount(1);
  await expect(page.getByTestId("bt-opt")).toContainText("ищите широкую зелёную зону");
  await cells.first().click();
  await expect(page.getByTestId("bt-toast")).toContainText("Параметры применены");
  await expect(page).toHaveURL(/[?&](b|f)=/);
  await expect(cells.first()).toHaveClass(/is-current/);
});

test("MACD has three lengths to search, and a cell changes both its conditions", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&per=3y&s=macd");
  await tab(page, "Надёжность").click();
  await page.locator('.bt-report [data-value="opt"]').click();
  const options = (await page.getByTestId("bt-opt-x").locator("option").allInnerTexts()).map(plain);
  expect(options.slice(0, 3)).toEqual(["MACD — быстрая", "MACD — медленная", "MACD — сигнальная"]);
  expect(options).toHaveLength(8);
  await page.getByTestId("bt-grid").getByRole("button").first().click();
  await expect(page.getByTestId("bt-grid").getByRole("button").first()).toHaveClass(/is-current/);
  const query = new URL(page.url()).searchParams, lengths = [query.get("b"), query.get("x")].flatMap((rule) => [...rule.matchAll(/macds?_(\d+)_(\d+)/g)].map(([, f, s]) => `${f}/${s}`));
  expect(lengths).toHaveLength(4);
  expect(new Set(lengths).size).toBe(1);
  expect(lengths[0]).not.toBe("12/26");
});

test("comparison: strategies against buy and hold, securities, industries", async ({ page }) => {
  const { calls } = await backtestApi(page);
  await openBacktest(page, "?t=HMKB&per=3y");
  await tab(page, "Сравнение").click();
  const table = page.getByTestId("bt-compare-table");
  const hold = table.locator("tbody tr", { hasText: "Купить и держать" }).first();
  await expect(hold).toBeVisible();
  const cells = (await hold.locator("td").allInnerTexts()).map(plain);
  expect(cells[1] === cells[2] || cells[0] === cells[1], `its own column says the same: ${cells}`).toBe(true);

  await page.getByRole("button", { name: "Бумаги", exact: true }).click();
  await expect(page.getByTestId("bt-compare")).toHaveAttribute("data-mode", "securities");
  await expect(table.locator("tbody tr")).toHaveCount(7);
  await expect(table.locator("tbody tr", { hasText: "GONE" })).toContainText("торги прекращены");
  await expect(table.locator("tbody tr", { hasText: "THIN" })).toContainText("Бумагу почти не торгуют");
  expect(calls.filter((call) => call.includes("/api/backtest/histories")).length).toBeGreaterThan(0);
  const alone = (await table.locator("tbody tr", { hasText: "URTS" }).locator("td").allInnerTexts()).map(plain).slice(0, 2);

  await expect(table.locator("tbody tr", { hasText: "URTS" }).locator("td").nth(2), "a difference of two percentages").toHaveText(/^[-+]?[\d\s]+(,\d)?\sп\.п\.$/);

  await page.getByRole("button", { name: "Отрасли" }).click();
  await expect(page.getByTestId("bt-compare")).toHaveAttribute("data-mode", "sectors");
  const sector = table.locator("tbody tr", { hasText: "Биржа" }).first();
  expect((await sector.locator("td").allInnerTexts()).map(plain).slice(0, 2)).toEqual(alone);
  for (const row of await table.locator("tbody tr").all()) {
    const said = Number(/(\d+) бумаг/.exec(plain(await row.locator("th small").innerText()))[1]);
    await row.getByRole("button").first().click();
    const members = table.locator("tr.is-member");
    // Shares without a result are listed too, but take no part in the industry's own.
    const tested = await members.filter({ hasNot: page.locator("td.is-text") }).count();
    expect(said).toBe(tested || await members.count());
    await row.getByRole("button").first().click();
    await expect(members).toHaveCount(0);
  }

  await page.getByRole("button", { name: "Бумаги", exact: true }).click();
  await table.locator("tbody tr", { hasText: "URTS" }).getByRole("button").first().click();
  await expect(page).toHaveURL(/t=URTS/);
});

test("what did not load for the comparison is said, with a way to ask again", async ({ page }) => {
  await page.clock.install();
  const { fail, calls } = await backtestApi(page);
  await openBacktest(page);
  fail.add("/api/backtest/histories");
  await tab(page, "Сравнение").click();
  await page.getByRole("button", { name: "Бумаги", exact: true }).click();
  await afterRetries(page, calls);
  await expect(page.locator(".bt-report").getByRole("button", { name: "Повторить" })).toBeVisible();
  fail.clear();
  await page.locator(".bt-report").getByRole("button", { name: "Повторить" }).click();
  await expect(page.getByTestId("bt-compare-table").locator("tbody tr")).toHaveCount(7);
});

test("a batch that fails once is asked for again without a press", async ({ page }) => {
  const { calls } = await backtestApi(page);
  let refused = 0;
  await page.route("**/api/backtest/histories?**", (route) => ((refused += 1) === 1 ? route.fulfill({ status: 503, json: { ok: false } }) : route.fallback()));
  await openBacktest(page);
  await tab(page, "Сравнение").click();
  await page.getByRole("button", { name: "Отрасли" }).click();
  await expect(page.getByTestId("bt-compare")).toHaveAttribute("data-mode", "sectors");
  await expect(page.getByTestId("bt-compare")).toContainText("Лучший результат");
  await expect(page.locator(".bt-report").getByRole("button", { name: "Повторить" })).toHaveCount(0);
  expect(refused).toBeGreaterThan(1);
  expect(calls.some((call) => call.includes("/histories"))).toBe(true);
});

for (const [language, path, said] of [["ru", "/backtest", /Загружено бумаг: 2 из 7.*когда загрузятся все/s], ["uz", "/uz/backtest", /7 tadan 2 tasi.*hammasi yuklangach/s], ["en", "/backtest", /2 of 7.*once all/s]]) {
  test(`industries are not judged by a part of the shares; securities are listed without a best one (${language})`, async ({ page }) => {
    await page.clock.install();
    const { calls } = await backtestApi(page, { language });
    let broken = true;
    // The first five never come; the other two do once the batches are small enough.
    await page.route("**/api/backtest/histories?**", (route) => {
      const url = new URL(route.request().url());
      if (!broken || !url.searchParams.get("tickers").split(",").includes("THIN")) return route.fallback();
      calls.push(`GET ${url.pathname}`);
      return route.fulfill({ status: 503, json: { ok: false } });
    });
    await openBacktest(page, "?t=HMKB&per=3y", path);
    await page.locator("#bt-tab-compare").click();
    await page.locator('.bt-report [data-value="sectors"]').click();
    await afterRetries(page, calls);
    const partly = page.getByTestId("bt-compare-partly");
    await expect(partly).toContainText(said);
    await expect(page.getByTestId("bt-compare-table")).toHaveCount(0);
    await expect(page.getByTestId("bt-curves")).toHaveCount(0);
    await page.locator('.bt-report [data-value="securities"]').click();
    await expect(page.getByTestId("bt-compare-table").locator("tbody tr")).toHaveCount(2);
    await expect(page.locator(".bt-compare-head")).not.toContainText(/Лучший|Eng yaxshi|Best/);
    await page.locator('.bt-report [data-value="sectors"]').click();
    broken = false;
    await partly.getByRole("button").click();
    await expect(page.getByTestId("bt-compare")).toHaveAttribute("data-mode", "sectors");
    await expect(page.locator(".bt-compare-head")).toContainText(/Лучший|Eng yaxshi|Best/);
  });
}

test("one row is current: a saved strategy with changed rules is not", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&per=3y&s=trsi");
  await openSettings(page, "rules");
  await page.getByTestId("bt-save").click();
  await page.getByLabel("Название стратегии").fill("Моя");
  await page.keyboard.press("Enter");
  await tab(page, "Сравнение").click();
  const current = page.getByTestId("bt-compare").locator("tr.is-current");
  await expect(current).toHaveCount(1);
  await expect(current).toHaveAttribute("data-row", /^my:/);
  await openSettings(page, "risk");
  await page.getByTestId("bt-stop").fill("7");
  await expect(current, "the ready strategy with this stop").toHaveAttribute("data-row", "trsi");
  await openSettings(page, "rules");
  await page.getByTestId("bt-rule-buy-1").locator(".bt-rule-line").click();
  await page.getByTestId("bt-rule-buy-1").getByRole("button", { name: "Удалить" }).click();
  await expect(current).toHaveAttribute("data-row", "current");
  await expect(current).toHaveCount(1);
});

for (const [language, path, lost] of [["ru", "/backtest", /Стратегия потеряла \d/], ["uz", "/uz/backtest", /Strategiya zarari \d/], ["en", "/backtest", /The strategy lost \d/]]) {
  test(`a loss is said once, without a minus (${language})`, async ({ page }) => {
    await backtestApi(page, { language });
    await openBacktest(page, "?t=UZMK&per=3y&s=trsi&sl=8", path);
    await expect(page.getByTestId("bt-verdict")).toContainText(lost);
    await expect(page.locator("[data-tile=net] b")).toHaveText(/^[-−]/);
  });
}

test("the star is on a cell with trades, and a grid without any says so", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=UZMK&per=3y&s=trsi&sl=8");
  await tab(page, "Надёжность").click();
  await page.locator('.bt-report [data-value="opt"]').click();
  const star = page.locator('[data-testid="bt-grid"] button', { has: page.locator("sup") });
  await expect(star).toHaveCount(1);
  await expect(star).toHaveAttribute("title", /сделок [1-9]/);
  await expect(page.getByTestId("bt-opt-best")).toContainText("★ лучшая клетка");
  // A capital too small for one share buys nothing anywhere.
  await openSettings(page, "account");
  await page.getByTestId("bt-capital").fill("1000");
  await expect(page.getByTestId("bt-opt-best")).toHaveText("Ни в одной клетке нет сделок — лучшей нет.");
  await expect(star).toHaveCount(0);
});
