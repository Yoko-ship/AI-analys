import { test, expect } from "@playwright/test";
import { openBoard, row } from "./helpers/market-board.js";

// The board must not mislead: every control works on what is on screen, a company
// is found however it is spelled, an old turnover does not lead today's session,
// and a failed load is not presented as an empty market.
const share = (ticker, name, volume, last_trade_date) => ({ ...row(ticker, 1000, 900, volume), name, last_trade_date });
const SHARES = [
  share("INFB", `"Invest Finance Bank" Aksiyadorlik jamiyati`, 146e9, "2026-08-28"),
  share("HMKB", `Chet el kapitali ishtirokidagi "Hamkorbank" aksiyadorlik tijorat banki`, 2e9, "2026-11-06"),
  share("UZTL", `"O'zbektelekom" aksiyadorlik kompaniyasi`, 1e9, "2026-11-06"),
];
const bond = (ticker, issuer) => ({ ticker, issuer, name: issuer, isin: `UZ${ticker}`, price: 1000, nominal: 1000,
  last_trade_date: "2026-11-06", state: "active" });
const BONDS = { ok: true, count: 2, last_session: "2026-11-06", items: [
  bond("DMMT2B", `"DELTA MIKROMOLIYA TASHKILOTI" AJ`), bond("IFMT4", `"IMKON FINANS MIKROMOLIYA TASHKILOTI" AJ`)] };
const tickers = (page) => page.locator(".market-table tbody .market-ticker-btn");
const answer = (page, path, reply) => page.route((url) => url.pathname === path, reply);

test("the bonds table has one search and no share controls around it", async ({ page }, testInfo) => {
  const errors = await openBoard(page, ["volume"], null, null, SHARES);
  await answer(page, "/api/bonds", (route) => route.fulfill({ json: BONDS }));
  await page.getByRole("button", { name: "Облигации", exact: true }).click();
  const rows = page.locator(".bonds-table tbody tr");
  await expect(rows).toHaveCount(2);

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Облигации");
  await expect(page.locator(".market-hero-search input")).toHaveCount(0);
  await expect(page.locator(".market-export-btn, .market-cols-btn, .market-period-row, .market-fav-filter")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Избранное|Экспорт CSV|Колонки/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "1М", exact: true })).toHaveCount(0);
  await expect(page.getByText(/Показано/)).toHaveCount(1);

  await page.locator('.bondsec input[type="search"], .bondsec-toolbar input').first().fill("дельта");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("DMMT2B");
  await page.screenshot({ path: testInfo.outputPath("bonds.png"), fullPage: true });

  // The share board gets its own controls back.
  await page.getByRole("button", { name: "Акции", exact: true }).click();
  await expect(tickers(page)).toHaveCount(3);
  await expect(page.locator(".market-hero-search input")).toBeVisible();
  await expect(page.getByRole("button", { name: /Экспорт CSV/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a company is found by its everyday and Cyrillic spelling", async ({ page }) => {
  await openBoard(page, ["volume"], null, null, SHARES);
  const search = page.locator(".market-hero-search input");
  for (const query of ["узбектелеком", "Uzbektelecom", "O‘zbektelekom", "ozbektelekom", "uztl"]) {
    await search.fill(query);
    await expect(tickers(page), query).toHaveText(["UZTL"]);
  }
  for (const query of ["Хамкорбанк", "ХМКБ", "хмкб"]) {
    await search.fill(query);
    await expect(tickers(page), query).toHaveText(["HMKB"]);
  }
});

test("sorting by volume keeps the displayed session above older trades", async ({ page }) => {
  await openBoard(page, ["volume"], null, null, SHARES);
  const volume = page.locator('.market-table thead th[data-sort-key="volume"]');
  await volume.click({ position: { x: 6, y: 6 } });
  await expect(tickers(page)).toHaveText(["HMKB", "UZTL", "INFB"]);
  // The older figure says which day it belongs to.
  await expect(page.locator(".market-table tbody tr", { hasText: "INFB" }).locator(".fin-cell-period", { hasText: "28.08.2026" }).first()).toBeVisible();
  await volume.click({ position: { x: 6, y: 6 } });
  await expect(tickers(page)).toHaveText(["UZTL", "HMKB", "INFB"]);
});

for (const path of ["/market", "/heatmap"]) test(`a failed quotes load says so and can be retried on ${path}`, async ({ page }, testInfo) => {
  await openBoard(page, ["volume"], null, null, SHARES);
  let down = true;
  await answer(page, "/api/market/stocks", (route) => down
    ? route.fulfill({ status: 500, json: { detail: "boom" } })
    : route.fulfill({ json: { stocks: SHARES, updated_at: "2026-11-06T05:00:00Z" } }));
  await page.goto(path);
  const alert = page.locator(".market-load-error");
  await expect(alert).toContainText("Не удалось загрузить котировки");
  // Counted at once: a toast dismisses itself and a waiting assertion would miss it.
  expect(await page.locator(".toast").count()).toBe(0);
  await expect(page.getByText("Нет данных по выбранному фильтру")).toHaveCount(0);
  await expect(page.getByText(/Показано: 0/)).toHaveCount(0);
  await expect(page.getByText(/Подготовка CSV/)).toHaveCount(0);
  // Nor are totals stated for a market that was never read.
  await expect(page.getByText("Движение рынка")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("failed.png"), fullPage: true });

  await alert.getByRole("button", { name: "Повторить" }).click();
  await expect(alert).toContainText("Не удалось загрузить котировки");
  down = false;
  await alert.getByRole("button", { name: "Повторить" }).click();
  await expect(alert).toHaveCount(0);
  await expect(path === "/market" ? tickers(page).first() : page.locator(".heatmap-tree-tile").first()).toBeVisible();
});

test("no counter stands over a board that is still loading", async ({ page }) => {
  await openBoard(page, ["volume"], null, null, SHARES);
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await answer(page, "/api/market/stocks", async (route) => { await held; await route.fulfill({ json: { stocks: SHARES } }); });
  await page.reload();
  await expect(page.locator(".market-type-control")).toBeVisible();
  expect(await page.getByText(/Показано/).count()).toBe(0);
  release();
  await expect(page.getByText("Показано: 3/3")).toBeVisible();
});

test("either share class's name finds both", async ({ page }) => {
  await openBoard(page, ["volume"], null, null, [
    share("SQBN", `"O'zbekiston sanoat - qurilish banki" aksiyadorlik tijorat banki`, 1e9, "2026-11-06"),
    { ...share("SQBNP", "O'zsanoatqurilishbank ATB", 1e8, "2026-11-06"), share_type: "preferred" }, ...SHARES]);
  await page.locator(".market-hero-search input").fill("Узсаноаткурилишбанк");
  await expect(tickers(page)).toHaveCount(2);
  await expect(tickers(page).filter({ hasText: "SQBN" })).toHaveCount(2);
  // The class filter hides the other class, not the name it lends.
  await page.getByRole("button", { name: "Обыкновенные", exact: true }).click();
  await expect(tickers(page)).toHaveText(["SQBN"]);
});

for (const path of ["/market", "/heatmap"]) test(`the usual name finds a class the feed names otherwise on ${path}`, async ({ page }) => {
  await openBoard(page, ["volume"], null, null, [
    share("UZNGP", `"O'zbekiston neftgaz" AJ (привилегированные)`, 1e8, "2026-11-06"), ...SHARES]);
  if (path === "/market") {
    await page.locator(".market-hero-search input").fill("Узбекнефтегаз");
    await expect(tickers(page)).toHaveText(["UZNGP"]);
  } else {
    await page.goto(path);
    await page.getByRole("searchbox").first().fill("Узбекнефтегаз");
    await expect(page.locator(".heatmap-tree-tile")).toHaveCount(1);
    await expect(page.locator('.heatmap-tree-tile[data-ticker="UZNGP"]')).toBeVisible();
  }
});

test("a failed bonds load can be retried", async ({ page }) => {
  await openBoard(page, ["volume"], null, null, SHARES);
  let down = true;
  await answer(page, "/api/bonds", (route) => down ? route.fulfill({ status: 500, json: {} }) : route.fulfill({ json: BONDS }));
  await page.getByRole("button", { name: "Облигации", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Не удалось загрузить облигации" })).toBeVisible();
  down = false;
  await page.getByRole("button", { name: "Повторить" }).click();
  await expect(page.locator(".bonds-table tbody tr")).toHaveCount(2);
});

test("shares are not shown as bonds when the bond quotes fail to load", async ({ page }) => {
  await openBoard(page, ["volume"], null, null, SHARES);
  await page.goto("/heatmap");
  await expect(page.locator(".heatmap-tree-tile").first()).toBeVisible();
  await answer(page, "/api/market/stocks", (route) => route.fulfill({ status: 500, json: { detail: "boom" } }));
  await page.getByRole("button", { name: "Облигации", exact: true }).click();
  await expect(page.locator(".market-load-error")).toBeVisible();
  await expect(page.locator(".heatmap-tree-tile")).toHaveCount(0);
});

test("with a period chosen, securities without a change for it come last", async ({ page }) => {
  await openBoard(page, ["volume"], null, null, SHARES);
  await answer(page, "/api/market/changes", (route) => route.fulfill({ json: { ok: true,
    changes: Object.fromEntries([["UZTL", 2], ["INFB", 40]].map(([ticker, pct]) => [ticker, { "1w": { pct, from: "20261030" } }])) } }));
  await page.reload();
  await page.getByRole("button", { name: "1Н", exact: true }).click();
  // INFB last traded weeks before HMKB, but it has a figure and HMKB does not.
  await expect(tickers(page)).toHaveText(["UZTL", "INFB", "HMKB"]);
});
