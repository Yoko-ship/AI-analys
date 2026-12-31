// A company page and /chart with prices to look at: a share whose year grew twelve
// times, one that seldom trades, one with two weeks of history, one without any.
import { minuteTrades, page as feedPage, every, weekdays } from "../intraday-feed.js";

import { HIGH, LOW, MEDIUM } from "../../frontend/src/lib/liquidityLevels.js";

export const DAY = "2026-12-25";
const wave = (i, step) => (((i * step) % 17) - 8) / 8;

/** `growth` over the last 250 sessions, what was before them almost still. */
export function sessions({ count = 900, last = 20895, growth = 12, trades = () => true, end = DAY } = {}) {
  return weekdays(end, count).filter((_, i) => i === count - 1 || trades(i)).map((date) => date).map((date, i, days) => {
    const left = days.length - 1 - i, year = Math.max(0, 1 - left / 250);
    const close = Math.round((last / growth) * growth ** year * (left ? 1 + wave(i, 7) * 0.025 : 1));
    const open = Math.round(close * (1 + wave(i, 5) * 0.012));
    const volume = 900 + ((i * 131) % 23) * 260;
    return { date, open, high: Math.round(Math.max(open, close) * 1.011), low: Math.round(Math.min(open, close) * 0.989), close, volume, value: volume * close, trades: 20 + (i % 90) };
  });
}

const LONG = sessions();
export const HISTORY = {
  UZTL: LONG,
  HMKB: sessions({ last: 109, growth: 1.4 }), UZMK: sessions({ last: 7800, growth: 1.7 }), KSCM: sessions({ last: 111000, growth: 0.6 }), URTS: sessions({ last: 14700, growth: 2 }),
  ...Object.fromEntries(["SQBN", "IPTB", "TNBN", "AGMK", "KVTS", "URTI"].map((ticker, i) => [ticker, sessions({ last: 120 + i * 40, growth: 1 + i / 5 })])),
  RARE: sessions({ last: 2401, growth: 1.3, trades: (i) => i % 11 === 0 }),
  YOUNG: sessions({ count: 10, last: 530, growth: 1.2 }),
  EMPTY: [],
  BROKEN: null,
  KSCMP: sessions({ last: 2345678, growth: 1.1 }),
};
const NAMES = { UZTL: "O‘zbektelekom", HMKB: "Hamkorbank", UZMK: "O‘zmetkombinat", KSCM: "Qizilqumsement", URTS: "O‘zRTXB", RARE: "Kam savdo", YOUNG: "Yangi bank", EMPTY: "Savdosiz", BROKEN: "Xato" };
const LEVELS = { RARE: LOW, YOUNG: MEDIUM };
const MINUTES = weekdays(DAY, 30).flatMap((day, i) => minuteTrades(day, every(4), LONG.at(i - 30).close));
export const EVENTS = [
  { type: "dividend", date: LONG.at(-120).date, date_basis: "decision", amount: 372.57, share: "ordinary", pay_from: "2026-06-30", pay_to: "2026-08-27", before_split: false },
  ...[-20, -83, -148, -210, -400, -650].map((at, i) => ({ type: "report", date: LONG.at(at).date, period: `2026Q${3 - (i % 3)}`, period_end: "2026-09-30", income: { kind: "revenue", value: 4.6e12 }, net_income: 9.1e11, before_split: false })),
];
export const SPLIT = { ex_date: LONG.at(-90).date, ratio: 3, kind: "bonus", factor: 1 / 3, source: "", points: 500 };

const BANKS = new Set(["HMKB", "SQBN", "IPTB", "TNBN", "KVTS", "URTI", "YOUNG"]);
const row = (ticker) => {
  const points = HISTORY[ticker] || [], last = points.at(-1), before = points.at(-2), name = NAMES[ticker] || `${ticker} issuer`;
  return { ticker, isin: `UZ70${ticker}0001`, name, type: "stock", display_sector: BANKS.has(ticker) ? "finance" : "telecom", last_price: last?.close ?? null, close_price: before?.close ?? null, open: last?.open, high: last?.high, low: last?.low,
    last_trade_date: last?.date, close_date: before?.date, volume: last?.value, quantity: last?.volume, trade_count: last?.trades, nominal: 1154, market_cap: last ? last.close * 8.183e8 : null, shares_outstanding: 8.183e8 };
};
const TTM = { kind: "ttm", year: 2026, end: "2026-09-30" };
const ok = (value, more = {}) => ({ value, status: "ok", mark: "ok", marks: [], period: TTM, base_period: "2025A + 9M2026 − 9M2025", ...more });
const MULTIPLES = { pe: ok(10.57), pb: ok(4.02), ps: ok(1.52), bvps: ok(5197), roe: ok(38.05), roa: ok(14.2), net_margin: ok(14.4), equity_assets: ok(41.1), base_period: "2025A + 9M2026 − 9M2025" };

/**
 * `profile` = { drawings: {}, indicators: [], calls: [] }, the server's copy of what a
 * member keeps; null for a visitor of the site.
 */
export async function mockPriceChart(page, { theme = "light", language = "ru", profile = { drawings: {}, indicators: [], calls: [] }, favorites = [], events = true, asOf = DAY, minutes = MINUTES, clock = `${DAY}T14:00:00Z` } = {}) {
  if (clock) await page.clock.setFixedTime(new Date(clock));
  await page.addInitScript(([look, lang]) => {
    localStorage.setItem("uz_stock_analyzer_token", "member");
    localStorage.setItem("uz_stock_analyzer_theme", look);
    localStorage.setItem("uz_stock_analyzer_language", lang);
    sessionStorage.setItem("uz_sponsor_seen", "1");
  }, [theme, language]);
  await page.route("**/api/**", (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const [, name] = /\/(?:price-history|intraday|company|securities|chart-drawings|dividends)\/([A-Z]+)/.exec(path) || [];
    const points = HISTORY[name];
    if (path === "/api/auth/me") return json({ user: { id: 1, email: "member@example.test", full_name: "Reader" } });
    if (path === "/api/profile") return json({ ok: true, user: { id: 1, email: "member@example.test" }, favorites: favorites.map((ticker) => ({ ticker, company_name: NAMES[ticker] || ticker })), preferences: { saved_screeners: [] } });
    if (path === "/api/securities") return json({ ok: true, securities: Object.fromEntries(Object.keys(HISTORY).map((one) => [one, { ...row(one), company_name: row(one).name }])) });
    if (path === "/api/market/stocks") return json({ stocks: Object.keys(HISTORY).filter((one) => HISTORY[one]?.length).map(row) });
    if (path.endsWith("/info")) return json({ ok: true, security: { ...row(name), company_name: row(name).name, company_description: "Национальный оператор связи." } });
    if (path.startsWith("/api/price-history/")) return points ? json({ ok: true, points, as_of: asOf, adjustments: name === "UZTL" && events ? [SPLIT] : [] }) : json({ ok: false }, 500);
    if (path.startsWith("/api/intraday/")) return json({ ...feedPage(url.href, DAY, points?.length ? minutes : []), minutes_from: minutes[0]?.day });
    if (path.endsWith("/metrics")) {
      const year = (points || []).slice(-250), closes = year.map((p) => p.close).sort((a, b) => a - b);
      return json({ ok: true, quality: { candles_enabled: name !== "RARE", reason: name === "RARE" ? "сделки были в 82 днях из 900" : undefined },
        window: { points: year.length, min_close: { value: closes[0] }, max_close: { value: closes.at(-1) }, turnover: { value: year.reduce((sum, p) => sum + p.value, 0) }, vwap: { value: 10931 } } });
    }
    if (path.endsWith("/chart-events")) return json({ ok: true, items: name === "UZTL" && events ? EVENTS : [] });
    if (path === "/api/market/multiples") return json({ ok: true, items: [{ ticker: url.searchParams.get("ticker"), ...MULTIPLES }] });
    if (path.startsWith("/api/dividends/")) return json({ ok: true, items: [{ decision_date: "2026-06-30", ordinary_amount: 372.57 }, { decision_date: "2025-06-28", ordinary_amount: 210 }] });
    if (path === "/api/backtest/securities") return json({ ok: true, as_of: DAY, items: Object.keys(HISTORY).map((ticker) => ({ ticker, name: NAMES[ticker], level: LEVELS[ticker] ?? HIGH })) });
    if (path === "/api/quotes/series") return json({ ok: true, series: Object.fromEntries(url.searchParams.get("tickers").split(",").map((one) => [one, (HISTORY[one] || []).slice(-Number(url.searchParams.get("days"))).map((p) => [p.date.replaceAll("-", ""), p.close, p.value])])) });
    if (profile && path === "/api/chart-settings") {
      if (request.method() === "PUT") { profile.indicators = request.postDataJSON().indicators ?? request.postDataJSON().settings?.indicators; profile.calls.push(["settings", profile.indicators]); }
      return json({ ok: true, settings: { indicators: profile.indicators } });
    }
    if (profile && path.startsWith("/api/chart-drawings/")) {
      const kept = (profile.drawings[name] ||= { items: [], revision: 0 });
      if (request.method() === "PUT") { kept.items = request.postDataJSON().items; kept.revision += 1; profile.calls.push(["drawings", kept.items.length]); }
      return json({ ok: true, ...kept });
    }
    return json({ ok: true, items: [], points: [], rows: [] });
  });
}
