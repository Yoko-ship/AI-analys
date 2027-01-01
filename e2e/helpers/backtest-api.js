// The backtest's endpoints with made-up, repeatable data (docs/chart-backtest/contract.md):
// a share that trades every day, a thin one, one after a split, a halted one, one with no data.
import { expect } from "@playwright/test";
import { SETTINGS, historyOf, walk, weekdays } from "../../tests/backtest-history.js";
import { every, minuteTrades, page as minutesPage } from "../intraday-feed.js";
import { MEMBER } from "../member.js";

const LAST = "2026-12-29";
const DAYS = weekdays(1300, "2022-01-05").filter((day) => day <= LAST);
const report = (date, period, net) => ({ date, period, income: 4.2e11, income_kind: "revenue", net_income: 9.1e10, income_yoy: 14.2, net_income_yoy: net });
const REPORTS = ["2023", "2024", "2025", "2026"].flatMap((year, i) => [report(`${year}-02-20`, `${year - 1}Q4`, 25 - i * 12), report(`${year}-04-28`, `${year}Q1`, 31 - i * 9), report(`${year}-07-29`, `${year}Q2`, -8 + i * 11), report(`${year}-10-30`, `${year}Q3`, 22)]);
const dividend = (decision, record, pay, amount) => ({ decision, record, record_estimated: true, pay, pay_estimated: false, amount, yield_pct: 6.4 });

const share = (ticker, name, sector, sectorLabel, seed, options = {}, walked = {}) => {
  const days = options.days || DAYS;
  const history = historyOf(walk(days.length, seed, walked), { days, ticker, name, sector, reports: REPORTS, quantity: 2e5, ...options, market_days: DAYS, as_of: LAST });
  // Days are not alike: a third to twice the usual quantity.
  history.candles = history.candles.map(([date, open, high, low, close, quantity, , trades], i) => { const own = Math.trunc(quantity * (1.15 + .8 * Math.sin(i * 1.7) * Math.cos(i * .31))); return [date, open, high, low, close, own, own * close, trades]; });
  return { history, sectorLabel, level: options.level || 3 };
};
const everyNth = (n) => DAYS.filter((_, i) => i % n === 0);
const SHARES = [
  share("HMKB", "Hamkorbank", "banks", "Банки", 11, { dividends: [dividend("2025-06-17", "2025-06-12", "2025-08-15", 42), dividend("2026-06-16", "2026-06-11", "2026-08-14", 51)] }),
  share("SQBN", "Sanoatqurilishbank", "banks", "Банки", 23, { trades: 9, quantity: 3e4, level: 2 }, { price: 12, drift: .0002 }),
  share("URTS", "O‘zRTXB", "exchange", "Биржа", 5, { adjustments: [{ ex_date: "2025-11-25", factor: 0.2, kind: "split", ratio: 5 }] }, { price: 9000, drift: .0008 }),
  share("UZMK", "O‘zmetkombinat", "metals", "Металлургия", 31, { trades: 4, quantity: 900, level: 1 }, { price: 4200 }),
  share("THIN", "Kam savdo", "leasing", "Лизинг", 47, { days: everyNth(9), trades: 1, quantity: 40, level: 1 }),
  share("GONE", "Ketgan zavod", "metals", "Металлургия", 53, { days: DAYS.slice(0, 1100), halted: true, last_trade: DAYS[1099], level: 1 }),
  share("NEWS", "Yangi qog‘oz", "leasing", "Лизинг", 61, { days: DAYS.slice(-30), level: 2 }),
];
const TICKERS = new Map(SHARES.map((one) => [one.history.ticker, one]));

// Why the simulation refuses a share, as the server counts it.
const UNPLAYABLE = { THIN: { code: "thin", has: 7, need: 20, of: 60 }, NEWS: { code: "short", has: 30, need: 60 } };
const NEVER = { ticker: "NEVR", name: "\"TOSHKENT GAZ BALLON\" aksiyadorlik jamiyati", sector: "metals", sector_label: "Металлургия", type: "ordinary", price: null, change_pct: null, change_year_pct: null, level: null, halted: false, last_trade: null,
  unplayable: { code: "short", has: 0, need: 60 } };
const ITEMS = SHARES.map(({ history, sectorLabel, level }) => {
  const [before, last] = history.candles.slice(-2);
  return { ticker: history.ticker, name: history.name, sector: history.sector, sector_label: sectorLabel, type: "ordinary", price: last[4], change_pct: (last[4] / before[4] - 1) * 100,
    change_year_pct: 18.4, level, halted: history.halted, last_trade: history.last_trade, unplayable: UNPLAYABLE[history.ticker] || null };
});
const SECTORS = { uz: { banks: "Banklar", exchange: "Birja", metals: "Metallurgiya", leasing: "Lizing" }, en: { banks: "Banks", exchange: "Exchange", metals: "Metallurgy", leasing: "Leasing" } };
const sectorIn = (lang, item) => ({ ...item, sector_label: SECTORS[lang]?.[item.sector] || TICKERS.get(item.ticker)?.sectorLabel || item.sector_label });
const MINUTES = minuteTrades(DAYS.at(-1), []).concat(...DAYS.slice(-25).map((day, i) => minuteTrades(day, every(4), 1000 + i * 12)));

/**
 * Answers for everything the page asks. `fail`: a set of path prefixes answered with 503,
 * which the test may change as it goes; `admin`: the member is an administrator; `never`: the list has a share that has never traded; `kept`: the member's strategies.
 */
export async function backtestApi(page, { member = false, admin = false, theme = "light", language = "ru", fail = new Set(), never = false, kept = [], histories = {}, settings = {} } = {}) {
  const calls = [];
  let nextId = 100;
  await page.addInitScript(([signedIn, colours, lang]) => {
    if (signedIn) localStorage.setItem("uz_stock_analyzer_token", "member");
    if (!localStorage.getItem("uz_stock_analyzer_theme")) localStorage.setItem("uz_stock_analyzer_theme", colours);
    localStorage.setItem("uz_stock_analyzer_language", lang);
    localStorage.setItem("uz_track_internal", "1");
    sessionStorage.setItem("uz_sponsor_seen", "1");
  }, [member, theme, language]);
  await page.route("**/api/**", async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname, method = request.method();
    calls.push(`${method} ${path}${url.search}`);
    if ([...fail].some((prefix) => path.startsWith(prefix))) return route.fulfill({ status: 503, json: { ok: false } });
    const lang = url.searchParams.get("lang") || "ru";
    const history = (ticker) => (histories[ticker] ? { ...TICKERS.get(ticker)?.history, ...histories[ticker] } : TICKERS.get(ticker)?.history);
    if (path === "/api/backtest/settings") return route.fulfill({ json: { ok: true, ...SETTINGS, ...settings } });
    if (path === "/api/backtest/securities") return route.fulfill({ json: { ok: true, as_of: LAST, items: (never ? [...ITEMS, NEVER] : ITEMS).map((item) => sectorIn(lang, item)) } });
    if (path.startsWith("/api/backtest/history/")) {
      const found = history(decodeURIComponent(path.split("/").at(-1)));
      return found ? route.fulfill({ json: sectorIn(lang, found) }) : route.fulfill({ status: 404, json: { ok: false } });
    }
    if (path === "/api/backtest/histories") return route.fulfill({ json: { ok: true, items: Object.fromEntries(url.searchParams.get("tickers").split(",").map((ticker) => [ticker, sectorIn(lang, history(ticker))])) } });
    if (path.startsWith("/api/backtest/strategies")) {
      const id = Number(path.split("/")[4]), at = kept.findIndex((one) => one.id === id);
      // As the server does: a name that is there already gets the new rules, and the newest is first.
      if (method === "POST") {
        const sent = request.postDataJSON(), same = kept.find((one) => one.name.toLowerCase() === sent.name.toLowerCase());
        const item = same ? Object.assign(same, sent) : { id: (nextId += 1), ...sent };
        if (!same) kept.push(item);
        return route.fulfill({ json: { ok: true, item } });
      }
      if (method === "PATCH") { Object.assign(kept[at], request.postDataJSON()); return route.fulfill({ json: { ok: true, item: kept[at] } }); }
      if (method === "DELETE") { kept.splice(at, 1); return route.fulfill({ json: { ok: true } }); }
      return route.fulfill({ json: { ok: true, items: [...kept].sort((a, b) => b.id - a.id) } });
    }
    if (path.startsWith("/api/intraday/")) return route.fulfill({ json: { ...minutesPage(request.url(), LAST, MINUTES), minutes_from: DAYS.at(-25), market_minutes: LAST } });
    if (path === "/api/auth/me") return member ? route.fulfill({ json: { user: { ...MEMBER, ...(admin && { is_admin: true }) } } }) : route.fulfill({ status: 401, json: {} });
    if (path.startsWith("/api/chart-drawings/")) return route.fulfill({ json: { ok: true, items: [], revision: 0 } });
    return route.fulfill({ json: {} });
  });
  return { calls, kept, fail };
}

export const plain = (text) => text.replace(/[\u00a0\u202f]/g, " ").trim();
/** The settings open at one of their sections. */
export async function openSettings(page, id) {
  const button = page.locator(`[data-section="${id}"] h2 button`);
  // On a phone another sheet stands over the button.
  if (await page.getByTestId("bt-configure").getAttribute("aria-expanded") === "false" && await page.locator(".bt-sheet").count()) { await page.keyboard.press("Escape"); await expect(page.locator(".bt-sheet")).toHaveCount(0); }
  if (await page.getByTestId("bt-configure").getAttribute("aria-expanded") === "false") await page.getByTestId("bt-configure").click();
  await button.waitFor();
  if (await button.getAttribute("aria-expanded") === "false") await button.click();
}
/** The list of strategies under its button. */
export async function openStrategies(page) {
  if (await page.getByTestId("bt-strategy").getAttribute("aria-expanded") === "false") await page.getByTestId("bt-strategy").click();
  await page.locator("[data-tour=strategies]").waitFor();
}
/** A ready strategy taken from the list, which closes by itself. */
export async function pickTemplate(page, id) {
  await openStrategies(page);
  await page.locator(`[data-template="${id}"]`).click();
}
/** The page with its first result on it. */
export async function openBacktest(page, search = "?t=HMKB", path = "/backtest") {
  await page.goto(`${path}${search}`);
  await page.getByTestId("bt-verdict").waitFor();
}

/**
 * The volume pane as it is drawn, in CSS pixels: `height` of the pane, `columns` the heights of its
 * columns from left to right, `arrows` the places of the marks over those that were cut, `top` the
 * highest point of a column or a mark, from the pane's upper edge.
 */
export const volumePane = (page) => page.getByTestId("bt-chart").evaluate((root) => {
  const panes = [...root.querySelectorAll(".lw-canvas-surface tr")].map((row) => [...row.querySelectorAll("canvas")].find((one) => one.clientWidth > root.clientWidth / 2 && one.clientHeight > 40)).filter(Boolean);
  const canvas = panes[1], { width, height } = canvas, ratio = height / canvas.clientHeight, { data } = canvas.getContext("2d").getImageData(0, 0, width, height);
  const columns = [], arrows = [];
  let top = height, marked = false;
  for (let x = 0; x < width; x += 1) {
    let first = null, last = null, mark = false;
    for (let y = 0; y < height; y += 1) {
      const i = (y * width + x) * 4, a = data[i + 3];
      if (a < 30 || ![[47, 197, 132], [238, 106, 96]].some((to) => to.every((v, k) => Math.abs(data[i + k] - v) <= 12))) continue;
      top = Math.min(top, y);
      if (a > 240) mark = true;
      else if (a < 180) { first ??= y; last = y; }
    }
    // The line of the average may cross a mark: its two sides are one.
    if (mark && !marked && !(x / ratio - arrows.at(-1) < 6)) arrows.push(x / ratio + 3);
    marked = mark;
    if (last != null) columns.push((last - first + 1) / ratio);
  }
  return { height: canvas.clientHeight, columns, arrows, top: top / ratio, left: canvas.getBoundingClientRect().left, y: canvas.getBoundingClientRect().top };
});
/** A share whose days are alike but for two block deals of two hundred usual days, by their places in the last year. */
export function withGiants(places = [60, 100]) {
  const first = DAYS.length - 250, days = DAYS, giants = places.map((place) => first + place);
  const { candles } = historyOf(walk(days.length, 11).map((row, i) => [...row, giants.includes(i) ? 4e7 : Math.trunc(2e5 * (1.15 + .8 * Math.sin(i * 1.7) * Math.cos(i * .31)))]), { days });
  return { HMKB: { candles } };
}
