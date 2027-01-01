import { textContrast } from "./helpers/contrast.js";
import { expect, test } from "@playwright/test";
import { historyOf, walk, weekdays } from "../tests/backtest-history.js";
import { selectLanguage } from "./language-control.js";
import { backtestApi, openBacktest, openSettings as openSection, openStrategies, pickTemplate, plain, volumePane, withGiants } from "./helpers/backtest-api.js";

const section = (page, id) => page.locator(`[data-section="${id}"]`);
const verdict = async (page) => plain(await page.getByTestId("bt-verdict").innerText());

test("a first visit opens the most liquid security and a link gives the same result again", async ({ page, context }) => {
  await backtestApi(page);
  await openBacktest(page, "");
  await expect(page).toHaveURL(/\/backtest\?t=HMKB&s=sma$/);
  await expect(page.getByTestId("bt-strategy")).toHaveText("Пересечение SMA 20 / 50");
  await pickTemplate(page, "trsi");
  await expect(page.locator(".bt-popover"), "a choice closes the list").toHaveCount(0);
  await openSection(page, "risk");
  await page.getByTestId("bt-stop").fill("8");
  await openSection(page, "account");
  await page.getByTestId("bt-feePct").fill("0,5");
  await page.keyboard.press("Escape");
  await page.locator('[data-testid=bt-periods] [data-value="3y"]').click();
  await page.getByTestId("bt-indicators").click();
  await page.locator('[data-indicator="macd"]').click();
  await expect(page).toHaveURL(/s=trsi.*per=3y.*sl=8.*fee=0\.5.*ind=vol,macd/);
  const said = await verdict(page);
  const other = await context.newPage();
  await backtestApi(other);
  await openBacktest(other, new URL(page.url()).search);
  expect(await verdict(other)).toBe(said);
  await openSection(other, "risk");
  await expect(section(other, "risk").locator("h2 span")).toHaveText("стоп 8%");
  await expect(section(other, "account").locator("h2 span")).toHaveText(/комиссия 0,5%/);
});

test("the specification's own example of an address is understood", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=URTS&s=sma&f=10&sl=8&per=3y");
  await openSection(page, "rules");
  await expect(section(page, "rules").locator("h2 span")).toHaveText("SMA(10) пересекает вверх SMA(50)");
  await expect(page.getByTestId("bt-picked")).toContainText("URTS");
  await expect(page.getByTestId("bt-picked")).toContainText("O‘zRTXB");
  await expect(page.getByTestId("bt-time")).toHaveText("D");
  await expect(page.locator('[data-testid=bt-periods] [aria-pressed="true"]')).toHaveText("3Г");
  await openStrategies(page);
  await expect(page.getByTestId("bt-shared")).toContainText("Сохранить себе");
  await page.reload();
  await page.getByTestId("bt-verdict").waitFor();
  await openStrategies(page);
  await expect(page.getByTestId("bt-shared"), "a reload is not a link from somebody").toHaveCount(0);
});

test("one section is open at a time and its heading says what is set inside", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page);
  for (const id of ["risk", "account", "rules", "account"]) {
    await openSection(page, id);
    await expect(page.locator(".bt-section.is-open")).toHaveCount(1);
  }
  await page.getByTestId("bt-capital").fill("25 000 000");
  await expect(section(page, "account").locator("h2 span")).toHaveText(/25\sмлн · комиссия 0,25%/);
  await openSection(page, "risk");
  await expect(section(page, "risk").locator("h2 span")).toHaveText("не задан");
  await page.getByTestId("bt-take").fill("20");
  await page.getByTestId("bt-maxHold").fill("30");
  await expect(section(page, "risk").locator("h2 span")).toHaveText("тейк 20% · до 30 дн");
});

test("a number half typed is left alone and counts as it is typed", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page);
  await openSection(page, "account");
  const field = page.getByTestId("bt-slippagePct");
  await field.click();
  await field.press("ControlOrMeta+a");
  for (const [key, shown] of [["0", "0"], [",", "0,"], ["5", "0,5"]]) { await field.press(key); await expect(field).toHaveValue(shown); }
  await expect(page).toHaveURL(/slip=0\.5/);
  await field.press("Backspace");
  await field.press("Backspace");
  await field.press("Backspace");
  await expect(field).toHaveValue("");
  await field.blur();
  await expect(field).toHaveValue("0");
});

test("the search finds an industry and a ticker, by the keyboard and from anywhere", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=URTS");
  await page.keyboard.press("/");
  const search = page.getByTestId("bt-search");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await search.fill("банк");
  await expect(page.locator(".bt-option")).toHaveCount(2);
  await expect(page.locator(".bt-option mark").first()).toHaveText("Банк");
  await search.fill("urts");
  await expect(page.locator(".bt-option").first()).toContainText("URTS");
  await search.fill("банк");
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(page).toHaveURL(/t=SQBN/);
  await expect(page.getByTestId("bt-picked")).toContainText("SQBN");
  await expect(search).toHaveValue("");
  await expect(page.locator(".bt-search-list"), "a choice closes the list").toBeHidden();
  await page.keyboard.press("/");
  await expect(page.locator(".bt-options-head").first()).toHaveText("Недавние");
  await expect(page.locator(".bt-option").first()).toContainText("SQBN");
  await search.fill("зззз");
  await expect(page.locator(".bt-search")).toContainText("Ничего не нашлось");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(page.locator('[data-ticker="GONE"]')).toContainText("торги прекращены");
});

test("rules are phrases edited in place, joined by «и» or «или», up to four, and can be cleared and put back", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&s=trsi&per=3y");
  await openSection(page, "rules");
  const buy = page.getByTestId("bt-side-buy");
  await expect(page.getByTestId("bt-rule-buy-1").locator(".bt-rule-line")).toContainText("RSI(14) пересекает вниз 40");
  await buy.getByRole("button", { name: /^и\./ }).click();
  await expect(buy.getByRole("button", { name: /^или\./ })).toBeVisible();
  await expect(page.getByTestId("bt-strategy")).toHaveText("Свои правила");
  await page.getByTestId("bt-rule-buy-1").locator(".bt-rule-line").click();
  await page.getByTestId("bt-rule-sell-0").locator(".bt-rule-line").click();
  await expect(page.locator(".bt-rule.is-open"), "one rule is open at a time").toHaveCount(1);
  for (let i = 0; i < 2; i += 1) await page.getByTestId("bt-add-buy").click();
  await expect(page.getByTestId("bt-add-buy")).toHaveCount(0);
  await page.getByRole("button", { name: "Текстом" }).click();
  await expect(page.getByTestId("bt-rules-text")).toContainText("Покупка, когда");
  await page.getByTestId("bt-clear-rules").click();
  await expect(page.getByTestId("bt-verdict")).toContainText("За этот период не было ни одной сделки. Возьмите период длиннее или смягчите правила в настройках.");
  await expect(page.getByTestId("bt-clear-rules")).toHaveCount(0);
  await page.getByTestId("bt-toast").getByRole("button", { name: "Вернуть" }).click();
  await expect(buy.locator(".bt-rule")).toHaveCount(4);
});

test("an interval offers only its own periods and says which", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&s=bh&per=3y");
  await page.getByTestId("bt-time").click();
  await page.locator('[data-testid=bt-intervals] [data-value="H"]').click();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid=bt-periods] [aria-pressed="true"]')).toHaveText("1М");
  const far = page.locator('[data-testid=bt-periods] [data-value="3y"]');
  await expect(far).toHaveAttribute("aria-disabled", "true");
  await expect(far).toHaveAttribute("title", "Для интервала 1ч доступно: 1Д, 1Н, 1М");
  await far.dispatchEvent("click");
  await expect(page.getByTestId("bt-toast")).toContainText("Для интервала 1ч доступно");
  await expect(page.getByTestId("bt-minutes")).toContainText("минутные данные — с");
  await expect(page.getByTestId("bt-range")).toContainText(/, 1[0-6]:00/);
  await page.getByRole("tab", { name: "Сделки" }).click();
  await expect(page.getByTestId("bt-trades").locator("tbody tr").first()).toContainText(/\d\d:\d\d/);
});

test("the liquidity badge explains itself and says how long the reader's sum would sell", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=UZMK&cap=100000000");
  await page.getByTestId("bt-level").click();
  await expect(page.locator(".bt-liquidity-rows li")).toHaveCount(3);
  await expect(page.getByTestId("bt-sell-days")).toContainText(/Вашу сумму 100\sмлн можно продать примерно за \d+ (день|дня|дней)/);
  await expect(page.getByTestId("bt-trust")).toContainText("Доверие к результату: низкое");
});

test("indicators of the rules stay on, with the levels of the rules", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&s=trsi&per=3y");
  await page.getByTestId("bt-indicators").click();
  const rsi = page.locator('[data-indicator="rsi"]');
  await expect(rsi).toContainText("в правилах");
  await rsi.dispatchEvent("click");
  await expect(rsi).toHaveAttribute("aria-pressed", "true");
  await page.locator('[data-indicator="reports"]').click();
  await expect(page.locator(".bt-event-badge.is-report")).toHaveCount(0);
});

// The first days of the three years shown.
const edge = ["2024-01-04"];

test("badges open cards; close ones are one with a number", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=URTS&per=max");
  await page.locator(".bt-event-badge.is-report").first().hover();
  await expect(page.locator(".bt-event-card")).toContainText("Отчёт НСБУ");
  await page.mouse.move(5, 5);
  await expect(page.locator(".bt-event-card")).toHaveCount(0);
  const many = page.locator(".bt-event-badge.is-many").first();
  await many.click();
  await expect(page.locator(".bt-event-card")).toContainText("Сплит 1 к 5");
  await page.keyboard.press("Escape");
  await expect(page.locator(".bt-event-card")).toHaveCount(0);
});

for (const [name, search] of [["with volume under the price", "?t=HMKB&per=3y"], ["with the price alone", "?t=HMKB&per=3y&ind=reports,dividends"]]) {
  test(`the chart's logo does not stand on a badge (${name})`, async ({ page }) => {
    await backtestApi(page, { histories: { HMKB: { reports: edge.map((date) => ({ date, period: "2024Q1", income: 1, income_kind: "revenue", net_income: 1, income_yoy: 1, net_income_yoy: 1 })) } } });
    await openBacktest(page, search);
    const logo = await page.locator(".bt-chart-card #tv-attr-logo").boundingBox();
    const near = page.locator(".bt-event-badge").first();
    await expect(near).toBeVisible();
    const badge = await near.boundingBox();
    expect(badge.x, "the badge is over the logo's corner").toBeLessThan(logo.x + logo.width);
    expect(badge.y + badge.height <= logo.y || badge.y >= logo.y + logo.height, JSON.stringify({ badge, logo })).toBe(true);
  });
}

test("«Весь тест» works only once the scale is changed", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&per=3y");
  const reset = page.getByTestId("bt-whole");
  await page.waitForTimeout(500);
  await expect(reset).toBeDisabled();
  await page.getByTestId("bt-chart").hover({ position: { x: 300, y: 80 } });
  const over = await page.getByTestId("bt-chart").boundingBox();
  await page.mouse.move(over.x + 500, over.y + 110, { steps: 4 });         // the wheel is the page's until the mouse moves over the chart
  await page.mouse.wheel(0, -500);
  await reset.click();
  await expect(reset).toBeDisabled();
  for (const width of [1000, 1400]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(500);
    await expect(reset, "a window of another size is not a zoom").toBeDisabled();
  }
  await page.getByTestId("bt-draw").click();
  await page.waitForTimeout(400);
  await page.getByTestId("bt-draw").click();
  await page.waitForTimeout(400);
  await expect(reset).toBeDisabled();
  await expect(page.locator(".bt-chart-card #tv-attr-logo")).toBeVisible();
});

const shareMenu = (page) => page.getByRole("dialog", { name: "Поделиться", exact: true });

test("sharing opens a menu with the address, to copy or to send", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&s=rsi&from=chart");
  const button = page.getByTestId("bt-share"), menu = shareMenu(page);
  await button.click();
  await expect(menu).toBeVisible();
  const address = page.url().replace("&from=chart", "");
  const telegram = new URL(await menu.getByRole("link", { name: "Telegram" }).getAttribute("href"));
  expect(telegram.searchParams.get("url")).toBe(address);
  expect(telegram.searchParams.get("text")).toContain("HMKB");
  await menu.getByRole("button", { name: "Копировать ссылку" }).click();
  await expect(menu.getByRole("button", { name: "Ссылка скопирована" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
});

// Browsers inside other apps: the clipboard may never answer, refuse or not be there at all.
for (const clipboard of ["hangs", "refuses", "is missing"]) {
  for (const fallback of [true, false]) {
    test(`sharing when the clipboard ${clipboard} and the old way ${fallback ? "works" : "fails"} says what came of it`, async ({ page }) => {
      await page.addInitScript(([how, works]) => {
        const writeText = how === "hangs" ? () => new Promise(() => {}) : () => Promise.reject(new DOMException("no", "NotAllowedError"));
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: how === "is missing" ? undefined : { writeText } });
        document.execCommand = () => { window.selectedToCopy = document.activeElement.value; return works; };
      }, [clipboard, fallback]);
      await backtestApi(page);
      await openBacktest(page, "?t=HMKB&s=rsi");
      await page.getByTestId("bt-share").click();
      const menu = shareMenu(page);
      await menu.getByRole("button", { name: "Копировать ссылку" }).click();
      if (fallback) {
        await expect(menu.getByRole("button", { name: "Ссылка скопирована" })).toBeVisible();
        await expect(menu.getByRole("textbox")).toHaveCount(0);
      } else {
        await expect(menu.getByRole("status")).toContainText("Не удалось скопировать");
        const field = menu.getByRole("textbox", { name: "Ссылка" });
        await expect(field).toHaveValue(page.url());
        await expect(field).toHaveAttribute("readonly", "");
        await expect(field).toBeFocused();
        expect(await field.evaluate((node) => node.value.slice(node.selectionStart, node.selectionEnd))).toBe(page.url());
      }
      expect(await page.evaluate(() => window.selectedToCopy)).toBe(page.url());
      await expect(page.locator("body > textarea, .share-panel textarea")).toHaveCount(0);
    });
  }
}

for (const [language, title, copy, failed] of [["uz", "Ulashish", "Havolani nusxalash", "Nusxalab bo‘lmadi"], ["en", "Share", "Copy link", "Could not copy"]]) {
  test(`sharing speaks the reader's language: ${language}`, async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
      document.execCommand = () => false;
    });
    await backtestApi(page, { language, theme: "dark" });
    await page.goto(`${language === "uz" ? "/uz" : ""}/backtest?t=HMKB&s=rsi`);   // English has no address of its own
    await expect(page.getByTestId("bt-share")).toHaveText(title);
    await page.getByTestId("bt-share").click();
    const menu = page.getByRole("dialog", { name: title, exact: true });
    await menu.getByRole("button", { name: copy }).click();
    await expect(menu.getByRole("status")).toContainText(failed);
    await expect(menu).not.toContainText(/[А-Яа-яЁё]/);
  });
}

test("«График» goes back to where the chart was", async ({ page }) => {
  await backtestApi(page);
  await page.addInitScript(() => sessionStorage.setItem("uz_chart_return", "/company/HMKB?range=1y"));
  await openBacktest(page, "?t=HMKB&iv=D&per=1y&from=chart");
  await page.getByTestId("bt-back").click();
  await expect(page).toHaveURL(/\/company\/HMKB\?range=1y$/);
});

test.describe("when there is nothing to calculate", () => {
  for (const [ticker, text, more] of [["THIN", "Бумагу почти не торгуют, бэктест будет недостоверным", /Дней с торгами: \d+ из последних 60/], ["NEWS", "Мало истории", /30 дней с торгами/]]) {
    test(`${ticker} says why and offers another security`, async ({ page }) => {
      await backtestApi(page);
      await page.goto(`/backtest?t=${ticker}`);
      const why = page.locator(".bt-report").getByTestId("bt-obstacle");
      await expect(why).toContainText(text);
      await expect(why).toContainText(more);
      await why.getByRole("button", { name: "Выбрать другую бумагу" }).click();
      await expect(page.getByTestId("bt-search")).toBeFocused();
    });
  }

  test("an unknown ticker is said to be unknown", async ({ page }) => {
    await backtestApi(page);
    await page.goto("/backtest?t=NOPE");
    await expect(page.getByTestId("bt-obstacle")).toContainText("Бумаги NOPE нет в списке биржи");
  });

  test("a halted security says so and can be tested on its past", async ({ page }) => {
    await backtestApi(page);
    await openBacktest(page, "?t=GONE&s=bh&per=3y");
    await expect(page.getByTestId("bt-halted")).toContainText("Последний день торгов");
    await expect(page.getByTestId("bt-trust")).toContainText("низкое");
  });

  test("a period without trades is an empty state with a way on", async ({ page }) => {
    await backtestApi(page, { histories: { GONE: { halted: false } } });
    await page.goto("/backtest?t=GONE&per=1m");
    await expect(page.getByTestId("bt-obstacle")).toHaveAttribute("data-code", "empty");
    await page.getByRole("button", { name: "Показать всю историю" }).click();
    await expect(page).toHaveURL(/per=max/);
    await expect(page.getByTestId("bt-range")).toBeVisible();
  });

  test("a history that does not load is asked for again; what was read stays with its date", async ({ page }) => {
    const { fail } = await backtestApi(page);
    fail.add("/api/backtest/history/");
    await page.goto("/backtest?t=HMKB");
    await expect(page.getByTestId("bt-obstacle")).toContainText("Не удалось загрузить историю");
    fail.clear();
    await page.getByRole("button", { name: "Повторить" }).click();
    await expect(page.getByTestId("bt-verdict")).toBeVisible();
  });

  test("stale data carries its date, unverified data a warning", async ({ page }) => {
    await backtestApi(page, { histories: { HMKB: { stale: true, as_of: "2026-12-24", unverified_days: ["2025-03-03"] } } });
    await openBacktest(page);
    await expect(page.getByTestId("bt-stale")).toContainText("Данные на 24.12.2026");
    await expect(page.getByTestId("bt-unverified")).toContainText("Проверяем данные по этой бумаге");
    await expect(page.getByTestId("bt-stale").getByRole("button", { name: "Повторить" })).toBeVisible();
  });
});

test("an indicator without enough history says so by its rule", async ({ page }) => {
  await backtestApi(page);
  await page.route("**/api/backtest/history/HMKB*", async (route) => {
    const days = weekdays(400, "2025-06-18").filter((day) => day <= "2026-12-29").slice(-120);
    return route.fulfill({ json: historyOf(walk(days.length), { days, ticker: "HMKB", quantity: 1e6 }) });
  });
  await openBacktest(page, "?t=HMKB&s=golden");
  await openSection(page, "rules");
  await expect(page.getByTestId("bt-rule-history").first()).toContainText("Нужно 200 дней истории, есть 120");
});

test("few traded days in the period leave the figures grey", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&s=bh&per=1m");
  await expect(page.getByTestId("bt-tiles")).toHaveClass(/is-muted/);
  await expect(page.getByTestId("bt-trust")).toContainText("Доверие к результату: низкое");
});

test("the site's tax setting is used until the reader sets one, and the note goes with it", async ({ page }) => {
  await backtestApi(page, { settings: { dividend_tax_pct: 5 } });
  await openBacktest(page, "?t=HMKB&s=bh&per=3y");
  await expect(page.getByTestId("bt-tax-note")).toHaveCount(0);
  await openSection(page, "account");
  await expect(page.getByTestId("bt-dividendTaxPct")).toHaveValue("5");
  await page.getByTestId("bt-dividendTaxPct").fill("");
  await expect(page.getByTestId("bt-tax-note")).toBeVisible();
  await expect(page).toHaveURL(/tax=(&|$)/);
});

test("the simulation has its own mode in the address", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=URTS");
  await page.getByRole("button", { name: "Симуляция" }).click();
  await expect(page).toHaveURL(/mode=sim/);
  await expect(page.getByTestId("bt-sim")).toBeAttached();
  await page.locator('.bt-page [data-value="backtest"]').click();
  await expect(page.getByTestId("bt-verdict")).toBeVisible();
});

test("names come in the reader's language and change with it, the settings staying", async ({ page }) => {
  const { calls } = await backtestApi(page, { language: "ru" });
  await openBacktest(page, "?t=HMKB&s=rsi");
  await expect(page.getByTestId("bt-picked")).toContainText("Hamkorbank · Банки");
  await selectLanguage(page, "uz");
  await expect(page).toHaveURL(/\/uz\/backtest\?t=HMKB&s=rsi/);
  await expect(page.getByTestId("bt-picked")).toContainText("Hamkorbank · Banklar");
  expect(calls).toContain("GET /api/backtest/history/HMKB?lang=uz");
  await page.getByTestId("bt-search").fill("banklar");
  await expect(page.locator(".bt-option")).toHaveCount(2);
  await page.getByRole("tab").nth(4).click();
  await page.locator(".bt-report [data-value=sectors]").click();
  await expect(page.getByTestId("bt-compare-table")).toContainText("Banklar");
  await expect(page.locator(".bt-page")).not.toContainText(/[А-Яа-яЁё]/);
});

test("without counts of deals the badge says there is no data, not nought", async ({ page }) => {
  await backtestApi(page);
  await page.route("**/api/backtest/history/HMKB*", (route) => {
    const days = weekdays(400, "2025-06-18").filter((day) => day <= "2026-12-29");
    const history = historyOf(walk(days.length), { days, ticker: "HMKB", quantity: 1e6 });
    return route.fulfill({ json: { ...history, candles: history.candles.map((candle) => [...candle.slice(0, 7), null]) } });
  });
  await openBacktest(page);
  await page.getByTestId("bt-level").click();
  await expect(page.locator(".bt-liquidity-rows li").last()).toHaveText("Сделок в деньнет данных");
});

test("an answer without what was asked for is a failure, not a broken page", async ({ page }) => {
  await backtestApi(page);
  for (const path of ["settings", "securities*", "history/*"]) await page.route(`**/api/backtest/${path}`, (route) => route.fulfill({ json: {} }));
  await page.goto("/backtest?t=HMKB");
  await expect(page.locator(".bt-page").getByRole("button", { name: "Повторить" }).first()).toBeVisible();
});

test("the letters of the badges are readable and the badges tall enough to press", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&per=1y");
  for (const kind of ["report", "dividend"]) {
    const badge = page.locator(`.bt-event-badge.is-${kind}`).first();
    expect(await textContrast(badge), kind).toBeGreaterThanOrEqual(4.5);
    expect(await badge.evaluate((one) => parseFloat(getComputedStyle(one, "::after").height))).toBeGreaterThanOrEqual(44);
  }
});

test("a link that cannot be read says so until the strategy is changed", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB&s=nosuch");
  await expect(page.getByTestId("bt-misread")).toContainText("Не всё в ссылке удалось прочитать");
  await openSection(page, "rules");
  await expect(section(page, "rules").locator("h2 span")).toHaveText("SMA(20) пересекает вверх SMA(50)");
  await pickTemplate(page, "macd");
  await expect(page.getByTestId("bt-misread")).toHaveCount(0);
  await openBacktest(page, "?t=HMKB&s=macd");
  await expect(page.getByTestId("bt-misread")).toHaveCount(0);
});

test("the line under the screen is about the mode that is open", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page, "?t=HMKB");
  const lead = page.locator(".bt-lead");
  await expect(lead).toContainText("Проверьте стратегию");
  await page.locator(".bt-security-nav").getByText("Симуляция", { exact: true }).click();
  await expect(lead).toHaveText("Торгуйте на прошлых днях бумаги: будущее закрыто, день открывается за днём.");
});

test("what cannot be used is marked with what can, and the last good number goes on counting", async ({ page }) => {
  await backtestApi(page);
  await openBacktest(page);
  await openSection(page, "risk");
  const stop = page.getByTestId("bt-stop"), said = page.getByTestId("bt-wrong");
  await stop.fill("8");
  await expect(page).toHaveURL(/sl=8/);
  for (const wrong of ["-5", "500", "abc"]) {
    await stop.fill(wrong);
    await stop.blur();
    await expect(stop).toHaveValue(wrong);
    await expect(stop).toHaveAttribute("aria-invalid", "true");
    await expect(said).toHaveText("Число от 0 до 99 или пусто. В расчёте остаётся 8.");
    await expect(page).toHaveURL(/sl=8/);
  }
  await stop.fill("7,5");
  await expect(said).toHaveCount(0);
  await expect(page).toHaveURL(/sl=7\.5/);
  await stop.fill("");
  await expect(said).toHaveCount(0);
  await openSection(page, "account");
  const capital = page.getByTestId("bt-capital");
  await capital.fill("");
  await capital.pressSequentially("25");
  await expect(said, "half typed is not wrong yet").toHaveCount(0);
  await capital.fill("0");
  await expect(said).toContainText("Целое число от 1\u00a0000");
  await capital.fill("25000000");
  await expect(said).toHaveCount(0);
});

test("a security is found by its Russian name, and its official one is written short", async ({ page }) => {
  await backtestApi(page, { never: true });
  await openBacktest(page);
  await page.getByTestId("bt-search").fill("хамкор");
  await expect(page.locator(".bt-option").first()).toHaveAttribute("data-ticker", "HMKB");
  await page.getByTestId("bt-search").fill("nevr");
  await expect(page.locator(".bt-option small").first()).toContainText("Toshkent GAZ Ballon");
  await expect(page.locator(".bt-option").first(), "the backtest itself says what is missing").not.toHaveAttribute("aria-disabled");
});

for (const theme of ["light", "dark"]) {
  test(`two giant days leave the other columns of volume their height (${theme})`, async ({ page }) => {
    await backtestApi(page, { theme, histories: withGiants() });
    await openBacktest(page, "?t=HMKB&s=bh&per=1y");
    await page.waitForTimeout(700);
    const pane = await volumePane(page), sorted = [...pane.columns].sort((a, b) => a - b);
    expect(sorted[sorted.length >> 1], "a usual day").toBeGreaterThanOrEqual(20);
    expect(pane.height).toBeGreaterThanOrEqual(95);
    expect(pane.arrows, "the two that were cut are marked").toHaveLength(2);
    expect(pane.top, "nothing runs into the name of the pane").toBeGreaterThanOrEqual(15);
    // A higher window gives the volume more.
    const size = page.viewportSize();
    await page.setViewportSize({ width: size.width, height: 1100 });
    await expect.poll(async () => (await volumePane(page)).height).toBeGreaterThanOrEqual(125);
    await page.setViewportSize(size);
    await expect.poll(async () => (await volumePane(page)).height).toBe(pane.height);
    await page.mouse.move(pane.left + pane.arrows[0], pane.y + 80, { steps: 3 });
    await expect(page.getByTestId("bt-values"), "the figure is the true one").toContainText(/40\sмлн/);
    // Without the giants in view there is nothing to cut.
    for (let i = 0; i < 6; i += 1) { await page.mouse.move(pane.left + pane.columns.length - 200 - i, pane.y - 100); await page.mouse.wheel(0, -400); await page.waitForTimeout(120); }
    await expect.poll(async () => (await volumePane(page)).arrows.length).toBe(0);
  });
}

/** How many pixels of the chart are of exactly this colour: the chart itself is clear, so only the frames of the results are filled with it. */
const filled = (page, colour) => page.getByTestId("bt-chart").evaluate((stage, name) => {
  const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  probe.fillStyle = name;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
  let count = 0;
  for (const canvas of stage.querySelectorAll(".lw-canvas-surface canvas")) {
    if (!canvas.width || !canvas.height) continue;
    const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] === 255 && data[i] === r && data[i + 1] === g && data[i + 2] === b) count += 1;
  }
  return count;
}, colour);
const panelColour = (page) => page.evaluate(() => getComputedStyle(document.body).getPropertyValue("--panel").trim());

for (const first of ["dark", "light"]) {
  test(`the results on the chart change their background with the theme, from ${first}, and the view stays`, async ({ page }) => {
    await backtestApi(page, { theme: first });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openBacktest(page, "?t=HMKB&per=3y&s=trsi");
    // A view of the reader's own.
    await page.getByTestId("bt-chart").locator(".lw-canvas").focus();
    await page.keyboard.press("+");
    await page.keyboard.press("+");
    await page.waitForTimeout(400);
    const places = () => page.locator(".bt-event-badge").evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().x)));
    const before = await panelColour(page), view = await places();
    expect(view.length).toBeGreaterThan(0);
    await expect.poll(() => filled(page, before)).toBeGreaterThan(100);
    await page.locator(".theme-switch").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", first === "dark" ? "light" : "dark");
    await expect.poll(() => panelColour(page)).not.toBe(before);
    // White is also in a letter or two of the dark chart; a frame has hundreds.
    await expect.poll(() => filled(page, before)).toBeLessThan(20);
    expect(await filled(page, await panelColour(page))).toBeGreaterThan(100);
    expect(await places()).toEqual(view);
  });
}
