import {openIndustryChooser, chooseIndustry} from './industry-control.js';
import { selectLanguage, toggleTheme } from './language-control.js';
import { test, expect } from "@playwright/test";

/* Smoke tests for the dashboard app (visual restyle — logic unchanged).
   /api/** is mocked so tests are deterministic and need no backend. */

const COMPANIES = { companies: [
  { ticker: "AGBA", company_name: "AGBA Bank", sector: "Banks" },
  { ticker: "ALKB", company_name: "Aloqabank", sector: "Banks" },
  { ticker: "KVTS", company_name: "Kvarts", sector: "Industry" },
] };
const SECURITIES = { ok: true, securities: {
  AGBA: { name: "AGBA Bank", security_type: "stock", last_price: 1500, close_price: 1440, industry: "Banks",
    logo_url: "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==" },
  ALKB: { name: "Aloqabank", security_type: "stock", last_price: 900, close_price: 930, industry: "Banks" },
  KVTS: { name: "Kvarts", security_type: "stock", last_price: 320, close_price: 300, industry: "Industry" },
} };
const FINANCIALS = { ok: true, financials: {
  AGBA: { net_income: 2e9, revenue: 9e9 }, ALKB: { net_income: 1.2e9, revenue: 6e9 }, KVTS: { net_income: 3e8, revenue: 1.5e9 },
} };
const RATIOS = { ok: true, ratios: {
  AGBA: { roe: 18.2, roa: 6.1, net_profit_margin: 22, debt_to_equity: 1.2, total_equity: 1e10 },
  ALKB: { roe: 12.0, roa: 4.0, net_profit_margin: 15, debt_to_equity: 2.1, total_equity: 6e9 },
  KVTS: { roe: 0.56, roa: 0.24, net_profit_margin: 0.23, debt_to_equity: 76.9, total_equity: 2e9 },
} };
// `updated_at` here is the uzse mirror's own stamp, which the API now hands over
// with an explicit Z — it belongs in the tooltip, not in the headline number.
const STOCKS = { updated_at: "2026-07-31T14:00:00.003527Z", stocks: [
  { ticker: "AGBA", name: "AGBA Bank", isin: "UZ0001", last_price: 1500, close_price: 1440, volume: 5e6, quantity: 3333, trade_count: 40, market_cap: 3e10, nominal: 1000, sector: "Banks" },
  { ticker: "ALKB", name: "Aloqabank", isin: "UZ0002", last_price: 900, close_price: 930, volume: 2e6, quantity: 2222, trade_count: 21, market_cap: 1.2e10, nominal: 1000, sector: "Banks" },
  { ticker: "KVTS", name: "Kvarts", isin: "UZ0003", last_price: 320, close_price: 300, volume: 8e5, quantity: 2500, trade_count: 12, market_cap: 3e9, nominal: 100, sector: "Industry" },
] };

const ANALYZE = {
  company_name: "AGBA Bank", ticker: "AGBA", input: "AGBA", from_cache: false,
  summary: { score: 60, grade: "B" },
  metrics: { total_score: { score: 60, grade: "B" } },
  sections: {},
  ifrs_snapshot: {
    series: { annual: [{ year: 2023, revenue: 8e9, net_income: 1.5e9, equity: 9e9, total_assets: 3e10, net_profit_margin: 18 }, { year: 2024, revenue: 9e9, net_income: 2e9, equity: 1e10, total_assets: 4e10, net_profit_margin: 22 }] },
    income_statement: { revenue: 9e9, net_income: 2e9, ebit: 2.4e9, ebitda: 2.9e9, ebitda_margin_pct: 32.2, debt_to_ebitda: 1.8, net_margin_pct: 22 },
    balance_sheet: { total_assets: 4e10, equity: 1e10, debt_to_equity: 1.5, current_ratio: 1.2 },
    quality: { roe_pct: 20, roa_pct: 5, interest_coverage: 2.2, altman: { zone: "grey" }, piotroski: { score: 5, max: 9 } },
  },
  article_report: { meta: { company: "AGBA Bank", ticker: "AGBA" }, abstract: "Демо.", sections: [] },
  risk_profile: { version: 1, debt_load: { tier: 1, level: "moderate", label: "Умеренная", tone: "warning", debt_to_equity: 1.5, debt_to_ebitda: 1.8 }, axes: [
    { key: "financial", label: "Финансовый риск", level: "medium", level_label: "Средний", drivers: ["Altman в серой зоне", "Повышенный долг/капитал (1.5)"] },
    { key: "market", label: "Рыночный риск", level: "low", level_label: "Низкий", drivers: ["Показатели ликвидности в норме"] },
    { key: "informational", label: "Информационный риск", level: "na", level_label: "Недостаточно данных", drivers: ["Требуется модуль анализа новостей (§3.11)"] },
  ] },
  observations: [
    { type: "anomaly", tone: "warning", text: "Выручка на 2.3σ выше исторической нормы за 4 лет" },
    { type: "joint", tone: "danger", text: "Одновременное ухудшение показателей: прибыль, маржа, долг/капитал" },
  ],
};
const COMPANY_AI_REPORT = {
  ok: true,
  issuer: { id: "AGBA", ticker: "AGBA", name: "AGBA Bank" },
  standard: "nsbu",
  period: "2025",
  scope: "separate",
  language: "ru",
  status: "available",
  headline: "Компания демонстрирует рост финансовых результатов и сохраняет прибыльность.",
  headline_tone: "positive",
  paragraphs: [
    "Отчёт относится только к НСБУ за 2025 год. Он сформирован из одного воспроизводимого снимка публичной отчётности и не смешивает показатели разных периодов.",
    "Выручка и чистая прибыль выросли относительно сопоставимого периода. Рентабельность остаётся положительной, однако вывод следует читать вместе с ограничениями исходных данных.",
  ],
  number_references: [
    { metric: "revenue", value: 9e9, period: "2025", source: { document_id: "catalog:AGBA:NSBU:2025", url: "https://openinfo.uz/report/agba-2025.pdf", provider: "openinfo/catalog" } },
    { metric: "net_income", value: 2e9, period: "2025", source: { document_id: "catalog:AGBA:NSBU:2025", url: "https://openinfo.uz/report/agba-2025.pdf", provider: "openinfo/catalog" } },
  ],
  generated_at: "2026-08-27T19:00:00Z",
};
const PERIODS = { ok: true, periods: { annual_years: [2024, 2023, 2022], quarterly: ["2024Q2", "2024Q1"], latest_annual_year: 2024, latest_quarterly: "2024Q2" } };

// Editorial feed (§3.11). Items carry the classifier's output; the article page at
// /news/{id} reads the same stored fields back — no model call on either path.
const NEWS_DISCLAIMER = "Тональность новостей и оценка влияния — статистический сигнал, а не рекомендация.";
const NEWS_ITEMS = [
  { id: 11, url: "https://spot.uz/story-one", source: "Spot.uz", source_id: "spot", lang: "ru",
    title: "Биржа расширяет листинг банков",
    snippet: "Листинговый комитет допустил к торгам четыре выпуска акций.",
    summary_ru: "Краткое изложение первой новости.",
    image_url: "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==",
    published_at: "2026-07-24 09:00:00", type: "market", tone: "positive", tone_score: 0.42,
    impact: "high", direction: "up", sectors: ["banking"], relevance_score: 0.81, coverage_weight: 0.7,
    tickers: ["AGBA"], rank: 0.71 },
  { id: 12, url: "https://uzdaily.uz/story-two", source: "UzDaily", source_id: "uzdaily", lang: "ru",
    title: "ЦБ уточнил требования к капиталу", snippet: "", summary_ru: "Краткое изложение второй новости.",
    image_url: null, published_at: "2026-07-23 12:00:00", type: "regulatory", tone: "neutral", tone_score: 0.0,
    impact: "medium", direction: "unclear", sectors: [], relevance_score: 0.6, coverage_weight: 0.6,
    tickers: [], rank: 0.5 },
  // An openinfo filing: the portal has no page per material fact, so its link can only
  // reach the issuer's card and the article page must say so instead of promising an article.
  { id: 13, url: "https://openinfo.uz/ru/organizations/422?fact=98584", source: "openinfo.uz",
    source_id: "openinfo_facts", lang: "ru",
    title: "«Hamkorbank» АТБ: Выплаты дивидендов",
    snippet: "Существенный факт №42 на openinfo.uz. Дивиденды: начислено 161 662 245 000 сум, "
      + "выплачено 72.38%, срок выплаты до 05.11.2026. Не выплачено 27.62% (367 500 сум). "
      + "Причина по данным эмитента: недостаточно средств на счёте.",
    summary_ru: "Эмитент отчитался о выплате дивидендов акционерам.",
    image_url: null, published_at: "2026-07-22 10:00:00", collected_at: "2026-07-22 11:00:00",
    type: "corporate_event", tone: "neutral", tone_score: 0, impact: "low", direction: "unclear",
    sectors: [], relevance_score: 0.9, coverage_weight: 0.95, tickers: [], rank: 0.6 },
];

const CALENDAR_MEETINGS = [
  {
    announcement_id: "21349",
    organization: '"Sinov kompaniyasi" AJ',
    ticker: "AGBA",
    title: "Акциядорларнинг навбатдан ташқари умумий йиғилишини ўтказиш тўғрисида",
    meeting_date: "2026-08-26T10:00:00",
    pub_date: "2026-08-20T09:00:00",
  },
  {
    announcement_id: "21350",
    organization: 'АО "Проверка"',
    ticker: null,
    title: "Сообщение о проведении годового общего собрания акционеров",
    meeting_date: "2026-08-27T11:00:00",
    pub_date: "2026-08-21T09:00:00",
  },
];
// The unified calendar's feed (/api/news/calendar/events), dated TODAY in
// Tashkent so every view — month, week, list, «coming up» — shows it.
const CAL_TODAY = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
const CALENDAR_EVENTS = [
  { id: "meeting:21349", type: "meeting", date: CAL_TODAY, time: "10:00", organization: CALENDAR_MEETINGS[0].organization,
    ticker: "AGBA", title: CALENDAR_MEETINGS[0].title, announcement_id: "21349", details: { pub_date: "2026-08-20T09:00:00" } },
  { id: "meeting:21350", type: "meeting", date: CAL_TODAY, time: "11:00", organization: CALENDAR_MEETINGS[1].organization,
    ticker: null, title: CALENDAR_MEETINGS[1].title, announcement_id: "21350", details: { pub_date: "2026-08-21T09:00:00" } },
  { id: "dividend:4236:payment_start", type: "dividend", kind: "payment_start", date: CAL_TODAY, time: null,
    organization: '"Buxoroneftgazparmalash" AJ', ticker: "BNGP", tickers: ["BNGP", "BNGPP"], classes: ["ordinary", "preferred"], title: null,
    details: { decision_date: "2026-09-25", pub_date: "2026-10-05", link: "https://openinfo.uz/facts/32/4236",
      classes: [{ class: "ordinary", amount: 242.47, percent: 4.85, start: "2026-10-01", end: "2026-11-24" },
                { class: "preferred", amount: 242.47, percent: 4.85, start: "2026-10-01", end: "2026-11-24" }] } },
  { id: "report:AGBA:IFRS:2026:2:quarterly", type: "report", date: CAL_TODAY, time: null, organization: "AGBA Bank", ticker: "AGBA", title: "Q2",
    details: { report_form: "IFRS", period_type: "quarterly", year: 2026, quarter: 2, pdf_url: "https://openinfo.uz/r.pdf" } },
];
const CALENDAR_ANNOUNCEMENT = {
  announcement_id: "21349",
  language: "ru",
  title: "Проведение внеочередного общего собрания акционеров",
  organization: '"Sinov kompaniyasi" AJ',
  metadata: [
    { label: "Дата публикации", value: "20.08.2026 09:00" },
    { label: "Дата собрания", value: "26.08.2026 10:00" },
  ],
  content: [
    { kind: "paragraph", text: "Полный текст объявления на странице." },
    { kind: "list_item", text: "Первый вопрос повестки дня." },
  ],
  organization_details: [{ label: "ИНН", value: "200000001" }],
  pdf_url: "https://openinfo.uz/ru/announce/to_pdf/21349/",
  source_url: "https://openinfo.uz/ru/announce/21349",
};

// What the price did around story 11 — two dated closes, as `formulas.price_reaction`
// returns them. Never a claim that the story moved the price.
const REACTION = {
  ticker: "AGBA", isin: "UZ0001", status: "ok", data_tier: "full", quality_note: null,
  before: { date: "2026-07-23", close: 1440 },
  after: { date: "2026-07-24", close: 1500, same_day: true },
  latest: { date: "2026-07-26", close: 1530 },
  sessions_after: 3,
  change: { value: 4.1666, status: "ok", base_date: "2026-07-23", date: "2026-07-24" },
  since: { value: 6.25, status: "ok", base_date: "2026-07-23", date: "2026-07-26" },
  volume: { value: 24000, status: "ok", date: "2026-07-24" },
  volume_vs_normal: { value: 2.4, status: "ok", baseline_sessions: 30, baseline_volume: 10000 },
};

// Market, catalog, news, calendar and company pages open for a signed-in reader only
// (member-access.spec.js checks what a guest sees there), so their tests use memberTest.
const READER_TOKEN = "smoke-reader";
const memberTest = test.extend({
  page: async ({ page }, use) => {
    await page.addInitScript(token => localStorage.setItem("uz_stock_analyzer_token", token), READER_TOKEN);
    await use(page);
  },
});

async function mockApi(page) {
  await page.route("**/api/**", (route) => {
    const p = new URL(route.request().url()).pathname;
    const j = (b, s = 200) => route.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(b) });
    if (p === "/api/companies") return j(COMPANIES);
    if (p === "/api/securities") return j(SECURITIES);
    if (p.startsWith("/api/v1/issuers/") && p.endsWith("/ai-report")) return j(COMPANY_AI_REPORT);
    if (p === "/api/market/financials") return j(FINANCIALS);
    if (p === "/api/market/multiples") return j({ ok: true, items: [] });
    if (p === "/api/market/ratios") return j(RATIOS);
    if (p === "/api/analyze") return j(ANALYZE);
    if (p === "/api/analyze/export/pdf") return route.fulfill({ status: 200, headers: { "content-type": "application/pdf" }, body: "%PDF-1.4\n%%EOF" });
    if (p.startsWith("/api/periods")) return j(PERIODS);
    // Quote collection and trade-statistics collection have separate UTC stamps.
    // Production stores the session as compacted YYYYMMDD, so that is what the
    // badge tooltip has to render.
    if (p === "/api/market/trade-stats") return j({ ok: true, stats: {}, refreshed_at: "2026-07-31T12:00:00Z", quotes_refreshed_at: "2026-07-31T11:10:04Z", trade_date: "20260731" });
    if (p === "/api/market/stocks") return j(STOCKS);
    if (p === "/api/market/trades") return j({ total_volume: 7.8e6, total_trade_count: 73 });
    if (p === "/api/auth/me") return route.request().headers().authorization === `Bearer ${READER_TOKEN}`
      ? j({ user: { id: 97, full_name: "Reader", email: "reader@example.test" } }) : j({ user: null }, 401);
    if (p === "/api/notifications") return j({ count: 0, notifications: [] });
    if (p === "/api/catalog/status") return j({ last_sync: null });
    if (p === "/api/news") return j({ ok: true, count: 3, items: [
      { type: "report", ticker: "AGBA", company: "AGBA Bank", report_form: "NAS", period_type: "annual", year: 2025, quarter: 0, date: "2026-07-10 09:40:00" },
      { type: "listing", ticker: "NSTK", company: "Navoiy Sanoat", share_type: "ORD", date: "2026-07-08" },
      { type: "delisting", ticker: "OLDZ", company: "Eski Zavod", date: "2026-04-30" },
    ] });
    if (p === "/api/news/feed") return j({ ok: true, count: NEWS_ITEMS.length, items: NEWS_ITEMS, disclaimer: NEWS_DISCLAIMER });
    if (p === "/api/news/calendar/meetings") return j({ ok: true, count: CALENDAR_MEETINGS.length, items: CALENDAR_MEETINGS });
    if (p === "/api/news/calendar/announcements") return j({ ok: true, count: CALENDAR_MEETINGS.length, items: CALENDAR_MEETINGS });
    if (p === "/api/news/calendar/announcements/21349") return j({ ok: true, item: CALENDAR_ANNOUNCEMENT });
    if (p === "/api/news/calendar/dividends") return j({ ok: true, count: 0, items: [] });
    if (p === "/api/news/calendar/events") return j({ ok: true, count: CALENDAR_EVENTS.length, items: CALENDAR_EVENTS, today: CAL_TODAY,
      sources: { meeting: { ok: true }, dividend: { ok: true }, report: { ok: true } } });
    if (p.startsWith("/api/news/ticker/")) {
      const tk = p.slice("/api/news/ticker/".length);
      const items = NEWS_ITEMS.filter((n) => (n.tickers || []).includes(tk));
      return j({ ok: true, ticker: tk, count: items.length, items,
                 sentiment: { ticker: tk, count: 4, weighted_tone: 0.31, positive: 3, neutral: 1, negative: 0 } });
    }
    // Before the item route below, which would otherwise swallow it.
    if (p.startsWith("/api/news/item/") && p.endsWith("/reaction")) {
      return j({ ok: true, id: 11, published_at: "2026-07-24 09:00:00", items: [REACTION] });
    }
    if (p.startsWith("/api/news/item/")) {
      const id = Number(p.slice("/api/news/item/".length));
      const item = NEWS_ITEMS.find((n) => n.id === id);
      if (!item) return j({ detail: "news item not found" }, 404);
      return j({ ok: true, item, related: NEWS_ITEMS.filter((n) => n.id !== id), disclaimer: NEWS_DISCLAIMER });
    }
    return j({});
  });
}

test.beforeEach(async ({ page }) => {
  await mockApi(page);
});

for (const remember of [true, false]) {
  test(`session module: login, edit, reload and logout (${remember ? "remembered desktop" : "temporary mobile"})`, async ({ page }, testInfo) => {
    if (!remember) await page.setViewportSize({ width: 390, height: 844 });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    let user = { id: 99, full_name: "Session Investor", email: "session@test.uz", created_at: "2026-09-01T10:00:00Z" };
    const profile = () => ({ ok: true, user, stats: { total_analyses: 0 },
      preferences: { language: "ru", theme: "dark", text_scale: 100 },
      security: {}, notes: [], favorites: [], recent_analyses: [] });
    const authorizedCalls = [];
    await page.route("**/api/auth/login", route => route.fulfill({ json: { token: "session-test-token", user } }));
    await page.route("**/api/auth/me", route => route.fulfill({ json: { user } }));
    await page.route("**/api/profile", route => {
      authorizedCalls.push(route.request().headers().authorization);
      if (route.request().method() === "PATCH") user = { ...user, ...route.request().postDataJSON() };
      return route.fulfill({ json: profile() });
    });
    await page.route("**/api/profile/sessions", route => route.fulfill({ json: { sessions: [] } }));
    await page.route("**/api/auth/logout", route => {
      authorizedCalls.push(route.request().headers().authorization);
      return route.fulfill({ json: { ok: true } });
    });
    await page.goto("/login");
    const login = page.locator(".auth-hub-form");
    await login.locator('input[type="email"]').fill(user.email);
    await login.locator('input[autocomplete="current-password"]').fill("test-password");
    await login.getByRole("checkbox").setChecked(remember);
    await login.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/\/profile$/);
    await expect(page.getByRole("heading", { name: "Session Investor", exact: true })).toBeVisible();
    expect(await page.evaluate(() => ({
      permanent: localStorage.getItem("uz_stock_analyzer_token"),
      temporary: sessionStorage.getItem("uz_stock_analyzer_token"),
    }))).toEqual({ permanent: remember ? "session-test-token" : null, temporary: remember ? null : "session-test-token" });
    await page.getByRole("button", { name: "Настройки", exact: true }).last().click();
    const account = page.locator(".profile-account-center");
    await account.getByRole("button", { name: "Профиль", exact: true }).click();
    await page.getByLabel("Отображаемое имя").fill("Updated Investor");
    await page.screenshot({ path: testInfo.outputPath("account.png") });
    await account.locator('button[type="submit"]').click();
    await expect.poll(() => user.full_name).toBe("Updated Investor");
    await expect(account).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Updated Investor", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Updated Investor", exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("profile.png"), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.getByRole("button", { name: "Выйти", exact: true }).first().click();
    // The profile is private, so signing out of it leads to the market, which is not.
    await expect(page).toHaveURL(/\/market$/);
    await expect(page.locator(".account-signin")).toBeVisible();
    await expect(page.getByText("Updated Investor")).toHaveCount(0);
    expect(await page.evaluate(() => [localStorage.getItem("uz_stock_analyzer_token"), sessionStorage.getItem("uz_stock_analyzer_token")])).toEqual([null, null]);
    expect(authorizedCalls.length).toBeGreaterThan(2);
    expect(authorizedCalls.every(value => value === "Bearer session-test-token")).toBe(true);
    expect(errors).toEqual([]);
  });
}

test("boots to the landing view without uncaught errors", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.locator("header.topbar")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Большая картина\.\s*За каждой\s*компанией\./, level: 1 })).toBeVisible();
  await expect(page.locator(".topbar-nav-btn").first()).toBeVisible();
  expect(errors, errors.join("\n")).toHaveLength(0);
});

memberTest("deferred market code shows a readable loading state and leaves navigation usable", async ({ page }, testInfo) => {
  let release;
  const ready = new Promise(resolve => { release = resolve; });
  await page.route(/\/assets\/MarketView-[^/]+\.m?js$/, async route => {
    await ready;
    await route.continue();
  });
  await page.goto("/market", { waitUntil: "domcontentloaded" });
  try {
    await expect(page.getByRole("status")).toHaveText("Загрузка...");
    await expect(page.locator("header.topbar")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("feature-loading.png") });
  } finally {
    release();
  }
  await expect(page.locator(".market-table-wrap")).toBeVisible();
});

for (const saved of [null, ['change', 'pe', 'pb', 'roe', 'finRevenue', 'currentRatio']])
memberTest(`market data and code start before the main application downloads (${saved ? 'saved financial columns' : 'default columns'})`, async ({page}) => {
  if (saved) await page.addInitScript(cols => localStorage.setItem('uz_market_cols_v3', JSON.stringify(cols)), saved);
  let release;
  const gate = new Promise(resolve => {release = resolve;});
  const paths = [];
  const chunks = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/')) paths.push(url.pathname + url.search);
    if (/\/assets\/MarketView-/.test(url.pathname)) chunks.push(url.pathname);
  });
  await page.route(/\/assets\/index-[^/]+\.mjs$/, async route => {
    await gate;
    await route.continue();
  });
  const essentials = ['/api/market/stocks?type=stock', '/api/companies', '/api/securities',
    '/api/market/trade-stats', '/api/instruments?view=board',
    ...(saved ? ['/api/market/financials', '/api/market/ratios', '/api/market/multiples?view=board'] : ['/api/market/changes'])];
  try {
    await page.goto('/market', {waitUntil:'commit'});
    await expect.poll(() => essentials.every(path => paths.includes(path))).toBe(true);
    await expect.poll(() => chunks.length).toBe(1);
    release();
    await expect(page.locator('.market-table-wrap tbody tr')).toHaveCount(3);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    for (const path of essentials) expect(paths.filter(item => item === path), path).toHaveLength(1);
  } finally {release();}
});

memberTest("a failed feature download offers reload and recovers without losing the shell", async ({ page }, testInfo) => {
  const chunk = /\/assets\/MarketView-[^/]+\.m?js$/;
  await page.route(chunk, route => route.abort("failed"));
  await page.goto("/market");
  const message = page.getByRole("alert");
  await expect(message).toContainText("Не удалось открыть страницу");
  await expect(page.locator("header.topbar")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("feature-error.png") });
  await page.unroute(chunk);
  await message.getByRole("button", { name: "Обновить страницу" }).click();
  await expect(page.locator(".market-table-wrap")).toBeVisible();
});

memberTest("module navigation preserves market filters through browser back and forward", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/market");
  await page.locator(".market-hero-search input").fill("AGBA");
  const ticker = page.locator(".market-table-wrap .market-ticker-btn");
  await expect(ticker).toHaveText(["AGBA"]);
  await ticker.click();
  await page.locator(".security-drawer").getByText("Страница компании").click();
  await expect(page).toHaveURL(/\/company\/AGBA$/);
  await expect(page.locator(".company-page-price-val")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/market$/);
  await expect(page.locator(".market-hero-search input")).toHaveValue("AGBA");
  await expect(ticker).toHaveText(["AGBA"]);
  await page.goForward();
  await expect(page).toHaveURL(/\/company\/AGBA$/);
  await expect(page.locator(".company-page-price-val")).toBeVisible();
  expect(errors).toEqual([]);
});

memberTest("module routing preserves hidden workspace redirects and the bonds alias", async ({ page }) => {
  await page.route("**/api/bonds", (route) => route.fulfill({ json: { ok: true, items: [], count: 0 } }));
  for (const path of ["/analysis"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { name: /Большая картина\.\s*За каждой\s*компанией\./, level: 1 })).toBeVisible();
  }
  await page.goto("/bonds");
  await expect(page).toHaveURL(/\/market\?type=bond$/);
  await expect(page.locator(".bonds-head")).toBeVisible();
});

memberTest("shared market data keeps the board, company and chart aligned", async ({ page }, testInfo) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem("uz_market_cols_v3", JSON.stringify(["change"])));
  await page.route("**/api/market/stocks**", route => route.fulfill({ json: {
    ...STOCKS, stocks: [{ ...STOCKS.stocks[0], last_price: 120, close_price: 100,
      last_trade_date: "2026-09-24", close_date: "2026-09-23", volume: null, quantity: null, trade_count: null }],
  } }));
  await page.route("**/api/market/trade-stats**", route => route.fulfill({ json: {
    ok: true, trade_date: "20260925", stats: { UZ0001: {
      trade_date: "20260925", close_price: 144, total_value: 1440, total_qty: 10, trade_count: 2,
    } },
  } }));
  await page.goto("/market");
  const row = page.locator(".market-table-wrap tbody tr").filter({ hasText: "AGBA" }).first();
  await expect(row).toContainText("144");
  await expect(row.locator(".market-change-badge")).toContainText(/\+20(?:[,.]00)?%/);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /Экспорт CSV/ }).click(),
  ]);
  const csv = Buffer.concat(await (await download.createReadStream()).toArray()).toString("utf8");
  expect(csv.split("\r\n").find(line => line.startsWith("AGBA;"))).toBe("AGBA;AGBA Bank;144;20");
  await page.screenshot({ path: testInfo.outputPath("market.png") });
  await page.goto("/company/AGBA");
  await expect(page.locator(".company-page-price-val")).toHaveText("144 сум");
  await expect(page.locator(".company-page-price-change")).toContainText(/\+20(?:[,.]00)?%/);
  await page.goto("/chart/AGBA");
  await expect(page.locator(".ac-price")).toHaveText("144");
  await expect(page.locator(".ac-change")).toContainText(/\+20(?:[,.]00)?%/);
  expect(errors).toEqual([]);
});

test("theme toggle flips the data-theme attribute", async ({ page }) => {
  await page.goto("/");
  const before = await page.locator("html").getAttribute("data-theme");
  await toggleTheme(page);
  const after = before === "dark" ? "light" : "dark";
  await expect(page.locator("html")).toHaveAttribute("data-theme", after);
});

test("landing and workspace routes inherit one shared application palette", async ({ page }) => {
  for (const expected of [{ theme: "light", accent: "#6257d9" }, { theme: "dark", accent: "#8b7cff" }]) {
    await page.goto("/");
    if (await page.locator("html").getAttribute("data-theme") !== expected.theme) {
      await toggleTheme(page);
    }

    const palettes = [];
    for (const path of ["/", "/market", "/catalog", "/news", "/profile", "/issuers", "/currency", "/backtest", "/company/AGBA", "/login"]) {
      await page.goto(path);
      await expect(page.locator(".app-shell-wrap")).toBeVisible();
      palettes.push(await page.evaluate(() => {
        const tokens = ["--bg", "--panel", "--accent", "--success", "--warning", "--danger",
          "--bg-2", "--surface-2", "--text", "--text-secondary", "--muted", "--border",
          "--accent-hover", "--accent-light", "--warning-light", "--chart-primary", "--chart-tertiary"];
        return [document.documentElement, document.body, document.querySelector(".app-shell-wrap")]
          .map(el => tokens.map(token => getComputedStyle(el).getPropertyValue(token).trim()));
      }));
      // The home page lays the header over its photo in both themes.
      const headerColor = path === "/" ? "rgba(0, 0, 0, 0)" : expected.theme === "light" ? "rgb(255, 255, 255)" : "rgb(14, 16, 22)";
      await expect(page.locator(".topbar")).toHaveCSS("background-color", headerColor);
    }
    expect(palettes.every((palette) => JSON.stringify(palette) === JSON.stringify(palettes[0]))).toBe(true);
    expect(palettes[0].every(palette => JSON.stringify(palette) === JSON.stringify(palettes[0][0]))).toBe(true);
    expect(palettes[0][0][2]).toBe(expected.accent);
  }
});

test("language switch re-renders the hero copy", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".lv-h1")).toContainText(/\S/);
  await selectLanguage(page, 'en');
  await expect(page.locator(".lv-h1")).toHaveText(/The bigger picture\.\s*Behind every company\./);
});

memberTest("calendar meeting headlines follow the selected interface language", async ({ page }) => {
  await page.goto("/news?tab=calendar");
  await page.getByRole("button", { name: "Месяц", exact: true }).click();
  // The line names the company; the meeting's own headline is in its card, the source's words a hover away.
  const expectHeadlines = async (...headlines) => {
    for (const [i, headline] of headlines.entries()) {
      const row = page.locator(".newscal-agenda .newscal-event").nth(i);
      await expect(row).toHaveAttribute("title", new RegExp(CALENDAR_MEETINGS[i].title));
      await row.click();
      await expect(page.locator(".newscal-detail-title")).toHaveText(headline);
      await page.keyboard.press("Escape");
    }
  };
  const meetings = page.locator(".newscal-agenda section.ev-meeting .newscal-event");
  await expect(meetings).toHaveCount(2);
  await page.locator(".newscal-type.ev-dividend").click();

  await expectHeadlines("Внеочередное общее собрание акционеров", CALENDAR_MEETINGS[1].title);
  await selectLanguage(page, 'en');
  await expectHeadlines("Extraordinary general meeting of shareholders", "Annual general meeting of shareholders");
  await selectLanguage(page, 'uz');
  await expectHeadlines(CALENDAR_MEETINGS[0].title, "Aksiyadorlarning yillik umumiy yig‘ilishi");
});

memberTest("clicking a calendar event opens its detail, and the announcement on our site", async ({ page }) => {
  await page.goto("/news?tab=calendar");
  await page.getByRole("button", { name: "Месяц", exact: true }).click();

  await page.locator(".newscal-agenda .ev-meeting .newscal-event").first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".newscal-detail-org")).toHaveText(CALENDAR_MEETINGS[0].organization);
  await expect(dialog.getByRole("button", { name: "AGBA", exact: true })).toBeVisible();
  await expect(dialog).toContainText("10:00");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.locator(".newscal-agenda .ev-meeting .newscal-event").first().click();
  await page.getByRole("dialog").getByRole("link", { name: "Текст объявления" }).click();
  await expect(page).toHaveURL(/\/news\/announcement\/21349$/);
  await expect(page.getByRole("heading", { name: CALENDAR_ANNOUNCEMENT.title })).toBeVisible();
  await expect(page.getByText("Полный текст объявления на странице.")).toBeVisible();
  await expect(page.getByText("Первый вопрос повестки дня.")).toBeVisible();
  await expect(page.getByText("200000001")).toBeVisible();
});

memberTest("a dividend event shows its amounts, and filters narrow the calendar", async ({ page }) => {
  await page.goto("/news?tab=calendar");
  await page.getByRole("button", { name: "Месяц", exact: true }).click();
  const rows = page.locator(".newscal-agenda .newscal-event");
  await expect(rows).toHaveCount(4);

  await page.locator(".newscal-event.ev-dividend").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Начало выплаты");
  await expect(dialog).toContainText("242,47 сум");
  await expect(dialog.locator("tbody tr")).toHaveCount(2);
  await expect(dialog.getByRole("link", { name: /openinfo\.uz/ })).toHaveAttribute("href", "https://openinfo.uz/facts/32/4236");
  await dialog.getByRole("button", { name: "Закрыть" }).click();

  // Each kind switches off on its own; a search narrows what is left.
  await page.locator(".newscal-type.ev-meeting").click();
  await expect(rows).toHaveCount(2);
  await page.locator(".newscal").getByRole("searchbox").fill("bngpp");
  await expect(rows).toHaveCount(1);
  await page.locator(".newscal").getByRole("button", { name: "Сбросить" }).click();
  await expect(rows).toHaveCount(4);

  await page.getByRole("button", { name: "Неделя", exact: true }).click();
  await expect(page.locator(".newscal-wday")).toHaveCount(7);
  await expect(page.locator(".newscal-wday.is-today .newscal-event")).toHaveCount(4);
  await page.getByRole("button", { name: "Список", exact: true }).click();
  await expect(page.locator(".newscal-day.is-today")).toBeVisible();
  await expect(page.getByRole("button", { name: "Скачать CSV" })).toBeVisible();
});

memberTest("an open calendar refetches when the tab regains focus", async ({ page }) => {
  await page.goto("/news?tab=calendar");
  await page.getByRole("button", { name: "Месяц", exact: true }).click();
  await expect(page.locator(".newscal-agenda .newscal-event").first()).toBeVisible();
  const refreshed = page.waitForRequest((request) => (
    new URL(request.url()).pathname === "/api/news/calendar/events"
  ));

  await page.evaluate(() => window.dispatchEvent(new Event("focus")));

  await refreshed;
});

memberTest("calendar rows identify the issuer on a phone without overflowing", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/news?tab=calendar");
  await page.getByRole("button", { name: "Месяц", exact: true }).click();
  const issuers = page.locator(".newscal-agenda .ev-meeting .newscal-event b");
  await expect(issuers.nth(0)).toContainText(CALENDAR_MEETINGS[0].organization);
  await expect(issuers.nth(1)).toContainText(CALENDAR_MEETINGS[1].organization);

  const widths = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(widths.scroll).toBeLessThanOrEqual(widths.client);
});

memberTest("calendar keeps all seven weekdays inside the screenshot-width viewport", async ({ page }) => {
  await page.setViewportSize({ width: 705, height: 1001 });
  await page.goto("/news?tab=calendar");
  await page.getByRole("button", { name: "Месяц", exact: true }).click();

  const grid = page.locator(".newscal-grid");
  const weekdays = page.locator(".newscal-dow");
  await expect(grid).toBeVisible();
  await expect(weekdays).toHaveCount(7);
  await expect(page.locator(".newscal-agenda .newscal-event").first()).toBeVisible();

  const geometry = await page.evaluate(() => {
    const calendar = document.querySelector(".newscal-grid");
    const days = [...document.querySelectorAll(".newscal-dow")];
    const gridRect = calendar.getBoundingClientRect();
    const lastDayRect = days.at(-1).getBoundingClientRect();
    return {
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      gridLeft: gridRect.left,
      gridRight: gridRect.right,
      lastDayLeft: lastDayRect.left,
      lastDayRight: lastDayRect.right,
    };
  });

  expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);
  expect(geometry.gridLeft).toBeGreaterThanOrEqual(0);
  expect(geometry.gridRight).toBeLessThanOrEqual(geometry.clientWidth);
  expect(geometry.lastDayLeft).toBeGreaterThan(geometry.gridLeft);
  expect(geometry.lastDayRight).toBeLessThanOrEqual(geometry.clientWidth);
});

memberTest("navigating to Рынок shows the market board", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Рынок", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Рынок акций/ })).toBeVisible();
  await expect(page.getByText("AGBA Bank").first()).toBeVisible();
});

test("a slow quote refresh keeps the existing market rows visible", async ({ page }) => {
  const supplemental = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (['/api/market/trade-stats', '/api/instruments'].includes(path)) supplemental.push(path);
  });
  let releaseRefresh;
  const refreshGate = new Promise((resolve) => { releaseRefresh = resolve; });

  await page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_token", "e2e-admin-token"));
  await page.route("**/api/auth/me", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ user: { id: 1, email: "admin@example.uz", is_admin: true } }),
  }));

  await page.route("**/api/market/stocks**", async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("refresh") === "true") await refreshGate;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(STOCKS),
    });
  });

  await page.goto("/market");
  const table = page.locator(".market-table-wrap .market-table");
  await expect(table.getByText("AGBA Bank")).toBeVisible();
  await expect.poll(() => supplemental.length).toBe(2);

  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  await expect(page.getByRole("button", { name: /Обновляем|Загружаем котировки/, exact: false })).toBeDisabled();
  await expect(table.getByText("AGBA Bank")).toBeVisible();
  await expect(table.locator(".market-empty-cell")).toHaveCount(0);

  expect(supplemental).toHaveLength(2);
  releaseRefresh();
  await expect(page.getByRole("button", { name: "Обновить", exact: true })).toBeEnabled();
  await expect.poll(() => supplemental.length).toBe(4);
  for (const path of new Set(supplemental)) expect(supplemental.filter(item => item === path)).toHaveLength(2);
});

memberTest("default market loads essential data together and defers optional analytics", async ({ page }) => {
  let releaseStocks;
  const stocksGate = new Promise((resolve) => { releaseStocks = resolve; });
  const secondaryPaths = new Set([
    "/api/market/financials",
    "/api/market/trade-stats",
    "/api/market/ratios",
    "/api/market/changes",
    "/api/market/multiples",
    "/api/market/summary",
    "/api/heatmap",
    "/api/instruments",
  ]);
  const requested = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (secondaryPaths.has(path)) requested.push(path);
  });
  await page.route("**/api/market/stocks**", async (route) => {
    await stocksGate;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(STOCKS),
    });
  });

  await page.goto("/market", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".market-board .market-empty-cell")).toBeVisible();
  await expect.poll(() => requested.length).toBe(3);
  expect(new Set(requested)).toEqual(new Set([
    "/api/market/trade-stats", "/api/instruments", "/api/market/changes",
  ]));

  releaseStocks();
  await expect(page.locator(".market-table-wrap .market-table tbody tr").first()).toBeVisible();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(requested).toHaveLength(3);
  expect(requested.filter(path => path === "/api/market/changes")).toHaveLength(1);
  await page.getByRole("button", {name: "1М", exact: true}).click();
  await expect.poll(() => requested.includes("/api/market/changes")).toBe(true);

  await page.getByRole("button", { name: "Карта", exact: true }).click();
  await expect.poll(() => requested.includes("/api/market/summary")).toBe(true);
  await expect.poll(() => requested.includes("/api/heatmap")).toBe(true);
});

memberTest('UZTL week and month columns fill while Session remains selected', async ({page}) => {
  await page.route('**/api/market/stocks**', route => route.fulfill({json:{stocks:[
    {ticker:'UZTL', name:'Uzbektelecom', isin:'UZ7047110000', last_price:22150, close_price:22499.2, trade_count:5, last_trade_date:'2026-11-05'},
  ]}}));
  // Real UZTL history response captured 2026-11-06.
  await page.route('**/api/market/changes', route => route.fulfill({json:{ok:true,changes:{UZTL:{
    '1w':{pct:-1.55,from:'20261029',base:22499.2}, '1m':{pct:27.95,from:'20261005',base:17311},
  }}}}));
  await page.goto('/market');
  const row = page.locator('.market-table tbody tr').filter({hasText:'UZTL'});
  await expect(row.locator('td[title*="29.10.2026"]')).toContainText(/1[,.]55/);
  await expect(row.locator('td[title*="05.10.2026"]')).toContainText(/27[,.]95/);
});

memberTest("a saved market period starts history while quotes are still loading", async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('uz_market_change_period', '1m'));
  let release;
  const gate = new Promise(resolve => {release = resolve;});
  const requests = [];
  page.on('request', request => {requests.push(new URL(request.url()).pathname);});
  await page.route('**/api/market/stocks**', async route => {
    await gate;
    await route.fulfill({json:STOCKS});
  });
  try {
    await page.goto('/market', {waitUntil:'domcontentloaded'});
    await expect.poll(() => requests.includes('/api/market/changes')).toBe(true);
    await expect(page.locator('.market-table-wrap tbody tr')).toHaveCount(0);
    release();
    await expect(page.locator('.market-table-wrap tbody tr')).toHaveCount(3);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(requests.filter(path => path === '/api/market/changes')).toHaveLength(1);
  } finally {release();}
});

memberTest("saved optional market columns request only their supporting datasets", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("uz_market_cols_v3", JSON.stringify([
      "change", "finRevenue", "currentRatio", "pe",
    ]));
  });
  const optional = new Set([
    "/api/market/financials",
    "/api/market/ratios",
    "/api/market/multiples",
  ]);
  const requested = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (optional.has(path)) requested.push(path);
  });

  await page.goto("/market");
  await expect(page.locator(".market-table-wrap .market-table tbody tr").first()).toBeVisible();
  await expect.poll(() => new Set(requested).size).toBe(3);
  expect(new Set(requested)).toEqual(optional);
});

memberTest("market cells distinguish published, provisional, out-of-range and blocked values", async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 1000 });
  await page.addInitScript(() => {
    localStorage.setItem("uz_market_cols_v3", JSON.stringify([
      "pe", "pb", "ps", "roe", "roa", "netMargin", "eqAssets",
    ]));
  });
  await page.route("**/api/market/multiples**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      ok: true,
      items: [{
        ticker: "AGBA",
        pe: { value: null, computed: 12.34, status: "unverified", reasons: ["statement check"] },
        pb: { value: 73.86, display_value: 73.86, display_warning: true, status: "out_of_range", limitation_reason: "outside range" },
        ps: { value: null, display_value: null, status: "not_applicable", limitation_reason: "bank form" },
        roe: { value: 18.2, status: "ok" },
        roa: { value: null, display_value: 6.1, display_warning: true, status: "stale_period" },
        net_margin: { value: null, display_value: 22, display_warning: true, status: "audit_blocked" },
        equity_assets: { value: 0, status: "ok" },
      }],
    }),
  }));

  await page.goto("/market");
  const row = page.locator(".market-table-wrap tbody tr").filter({ hasText: "AGBA" }).first();
  await expect(row).toContainText("12,34×");
  await expect(row).toContainText("вне диапазона");
  await expect(row).toContainText("18,2%");
  await expect(row).toContainText("нет свежего отчёта");
  await expect(row).toContainText("нет данных");
  await expect(row).not.toContainText("6,1%");
  await expect(row).not.toContainText("22%");
  await expect(row.locator(".metric-warning--out_of_range")).toHaveCount(1);
  await expect(row.locator("td:not(.market-row-actions)").last()).toContainText("0%");
});

memberTest("company details stay fixed to the viewport when opened from a scrolled market row", async ({ page }) => {
  // Short enough that the fixture board's last row sits below the fold.
  await page.setViewportSize({ width: 1280, height: 480 });
  await page.goto("/market");
  const opener = page.locator(".market-info-btn").last();
  await opener.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await opener.click();

  const overlay = page.locator(".company-panel-overlay");
  const close = page.getByRole("button", { name: "Закрыть сведения о компании" });
  await expect(overlay).toBeVisible();
  await expect(close).toBeVisible();
  await expect(close).toBeFocused();
  await expect(page.locator("body")).toHaveCSS("overflow", "hidden");

  const box = await overlay.boundingBox();
  const viewport = page.viewportSize();
  expect(box).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(Math.abs(box.y)).toBeLessThan(1);
  expect(Math.abs(box.height - viewport.height)).toBeLessThan(1);

  await page.keyboard.press("Escape");
  await expect(overlay).toHaveCount(0);
  await expect(opener).toBeFocused();
});

memberTest("company details use a viewport-bound bottom sheet on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/market");
  await page.locator(".market-info-btn").last().click();

  const overlay = page.locator(".company-panel-overlay");
  const panel = page.getByRole("dialog");
  const close = page.getByRole("button", { name: "Закрыть сведения о компании" });
  await expect(close).toBeVisible();
  await page.waitForTimeout(300); // Let the 220 ms drawer entrance animation settle.

  const overlayBox = await overlay.boundingBox();
  const panelBox = await panel.boundingBox();
  expect(overlayBox).not.toBeNull();
  expect(panelBox).not.toBeNull();
  expect(Math.abs(overlayBox.y)).toBeLessThan(1);
  expect(Math.abs(overlayBox.height - 844)).toBeLessThan(1);
  expect(Math.abs(panelBox.x)).toBeLessThan(1);
  expect(Math.abs(panelBox.width - 390)).toBeLessThan(1);
  expect(Math.abs(panelBox.y + panelBox.height - 844)).toBeLessThan(1);
  expect(panelBox.y).toBeGreaterThan(0);
});

async function signInReportReader(page) {
  await page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_token", "report-reader"));
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: { id: 98, full_name: "Report reader", email: "reader@test.uz" } } }));
}

memberTest("company report opens from its card and from a shared link", async ({ page }) => {
  const requests = [];
  page.on("request", request => { if (request.url().includes("/ai-report")) requests.push(request.url()); });
  await page.goto("/company/AGBA");
  await page.getByTestId("company-insight-card").getByRole("button", { name: "Открыть полный анализ" }).click();
  const dialog = page.getByRole("dialog", { name: "AI-финансовый отчёт AGBA" });
  await expect(dialog).toBeVisible();
  // The reader stays on the company page; the address names the open
  // report so it can be shared, and closing the report drops that again.
  await expect(page).toHaveURL(/\/company\/AGBA\?report=ai$/);
  expect(requests.length).toBeGreaterThan(0);
  await dialog.getByRole("button", { name: "Закрыть AI-финансовый отчёт" }).click();
  await expect(page).toHaveURL(/\/company\/AGBA$/);
  // The shared link opens the report itself.
  await page.goto("/company/AGBA?report=ai");
  await expect(page.getByRole("dialog", { name: "AI-финансовый отчёт AGBA" })).toBeVisible();
});

memberTest("the AI report can be shared from its header", async ({ page }) => {
  await page.goto("/company/AGBA?report=ai");
  const dialog = page.getByRole("dialog", { name: "AI-финансовый отчёт AGBA" });
  await dialog.getByRole("button", { name: "Поделиться отчётом" }).click();
  const telegram = dialog.getByRole("link", { name: /Telegram/ });
  await expect(telegram).toHaveAttribute("href", /^https:\/\/t\.me\/share\/url\?url=.*%2Fcompany%2FAGBA%3Freport%3Dai/);
  await expect(dialog.getByRole("button", { name: "Копировать ссылку" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("company overview opens the sourced AI financial report", async ({ page }, testInfo) => {
  await signInReportReader(page);
  await page.goto("/company/AGBA");

  const card = page.getByTestId("company-insight-card");
  const details = card.getByRole("button", { name: "Открыть полный анализ" });
  await expect(card).toContainText(COMPANY_AI_REPORT.headline);
  await expect(details).toBeVisible();
  await details.click();

  const dialog = page.getByRole("dialog", { name: "AI-финансовый отчёт AGBA" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(COMPANY_AI_REPORT.paragraphs[0]);
  await expect(dialog.getByRole("link", { name: /Финансовая отчётность NSBU/ }))
    .toHaveAttribute("href", "https://openinfo.uz/report/agba-2025.pdf");
  await expect(page.locator("body")).toHaveCSS("overflow", "hidden");
  await expect(page.getByRole("button", { name: "Закрыть AI-финансовый отчёт" })).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("report.png"), animations: "disabled" });

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(details).toBeFocused();
});

test("company insight remains available for a company classified as a bond", async ({ page }) => {
  await signInReportReader(page);
  await page.route("**/api/securities", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      ...SECURITIES,
      securities: {
        ...SECURITIES.securities,
        AGBA: { ...SECURITIES.securities.AGBA, security_type: "bond" },
      },
    }),
  }));
  await page.goto("/company/AGBA");

  const card = page.getByTestId("company-insight-card");
  await expect(card).toContainText(COMPANY_AI_REPORT.headline);
  await expect(card.getByRole("button", { name: "Открыть полный анализ" })).toBeVisible();
});

test("company AI insight becomes a readable bottom sheet on mobile", async ({ page }, testInfo) => {
  await signInReportReader(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/company/AGBA");

  const card = page.getByTestId("company-insight-card");
  const details = card.getByRole("button", { name: "Открыть полный анализ" });
  await expect(details).toBeVisible();
  const cardBox = await card.boundingBox();
  const buttonBox = await details.boundingBox();
  expect(cardBox).not.toBeNull();
  expect(buttonBox).not.toBeNull();
  expect(Math.abs(buttonBox.width - (cardBox.width - 28))).toBeLessThanOrEqual(2);

  await details.click();
  const dialog = page.getByRole("dialog", { name: "AI-финансовый отчёт AGBA" });
  // The sheet slides in for 200 ms, and on a busy computer it starts late: wait for its end.
  await dialog.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  const box = await dialog.boundingBox();
  expect(box).not.toBeNull();
  expect(Math.abs(box.x)).toBeLessThan(1);
  expect(Math.abs(box.width - 390)).toBeLessThan(1);
  expect(Math.abs(box.y + box.height - 844)).toBeLessThan(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath("report.png"), animations: "disabled" });
});

test("company AI insight exposes a retry state when its report is unavailable", async ({ page }) => {
  await signInReportReader(page);
  await page.route("**/api/v1/issuers/*/ai-report**", (route) => route.fulfill({
    status: 503,
    contentType: "application/json",
    body: JSON.stringify({ detail: "temporarily unavailable" }),
  }));
  await page.goto("/company/AGBA");

  const card = page.getByTestId("company-insight-card");
  await expect(card).toContainText("Краткий AI-вывод сейчас недоступен.");
  await expect(card.getByRole("button", { name: "Повторить" })).toBeVisible();
});

test("hidden research routes stay out of public navigation", async ({ page }) => {
  for (const route of ["/analysis"]) {
    await page.goto(route);
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator(".topbar-nav").getByRole("button", { name: "Анализ", exact: true })).toHaveCount(0);
    await expect(page.locator(".analysis-form-modern")).toHaveCount(0);
  }
});

test("profile workspace exposes account state, watchlist alerts, and notes without analysis", async ({ page }) => {
  const signedInUser = {
    id: 99,
    full_name: "E2E Investor",
    email: "e2e@test.uz",
    created_at: "2026-07-01T10:00:00Z",
    avatar_data_url: null,
  };
  const profile = {
    ok: true,
    user: signedInUser,
    stats: { total_analyses: 2, avg_score: 61, cached_analyses: 1 },
    preferences: { language: "ru", theme: "dark", text_scale: 100, timezone: "Asia/Tashkent", notify_reports: true, notify_news: true, notify_price: true, notify_analysis: true },
    security: { email_verified: false, two_factor_enabled: false },
    notes: [{ id: 3, title: "AGBA — выводы", body: "Следить за достаточностью капитала", pinned: true, tags: ["banks"] }],
    favorites: [
      { ticker: "AGBA", company_name: "AGBA Bank", created_at: "2026-08-20T10:00:00Z", position: 0, news_alert_enabled: true, report_alert_enabled: true },
    ],
    recent_analyses: [
      { id: 1, company_name: "AGBA Bank", company_input: "AGBA", ticker: "AGBA", created_at: "2026-08-22T10:00:00Z", from_cache: false, archived: false, bookmarked: true, tags: ["banks"] },
      { id: 2, company_name: "Kvarts", company_input: "KVTS", ticker: "KVTS", created_at: "2026-08-21T10:00:00Z", from_cache: true, archived: false },
    ],
  };

  await page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_token", "e2e-token"));
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user: signedInUser }) }));
  await page.route("**/api/profile", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(profile) }));
  await page.goto("/profile");

  await expect(page.getByRole("heading", { name: "E2E Investor", level: 1 })).toBeVisible();
  await expect(page.locator(".topbar")).toBeVisible();
  await expect(page.locator(".topbar-nav-btn.active")).toHaveText("Профиль");
  await expect(page.locator(".profile-command-center")).toBeVisible();
  await expect(page.locator(".pf-watch-item")).toContainText("AGBA");
  // Company analysis is hidden from the product, so the profile offers none of it.
  await expect(page.getByRole("button", { name: "Новый анализ" })).toHaveCount(0);
  await expect(page.locator(".pf-account")).toBeVisible();
  const profileShell = await page.evaluate(() => ({
    contentPaddingLeft: getComputedStyle(document.querySelector(".content")).paddingLeft,
    topbarBottom: document.querySelector(".topbar").getBoundingClientRect().bottom,
    profileTop: document.querySelector(".profile-command-center").getBoundingClientRect().top,
  }));
  expect(profileShell.contentPaddingLeft).toBe("40px");
  expect(profileShell.profileTop).toBeGreaterThanOrEqual(profileShell.topbarBottom);

  await expect(page.getByRole("button", { name: "Выйти", exact: true }).first()).toBeVisible();
  const editButton = page.getByRole("button", { name: "Настройки", exact: true }).last();
  await expect(editButton).toHaveAttribute("aria-expanded", "false");
  await editButton.click();
  const accountCenter = page.locator(".profile-account-center");
  await expect(accountCenter).toBeVisible();
  await expect(accountCenter).toHaveAttribute("aria-labelledby", "profile-center-title");
  await accountCenter.getByRole("button", { name: "Интерфейс", exact: true }).click();
  await expect(accountCenter.getByRole("radiogroup", { name: "Язык", exact: true })).toBeVisible();
  await expect(accountCenter.getByText("Размер текста", { exact: true })).toHaveCount(0);
  await expect(accountCenter.getByRole("button", { name: "Профиль", exact: true })).toBeVisible();
  await accountCenter.getByRole("button", { name: "Профиль", exact: true }).click();
  await expect(page.getByLabel("Отображаемое имя")).toHaveValue("E2E Investor");
  await expect(page.getByText("JPG, PNG или WebP, не более 512 КБ")).toBeVisible();
  await accountCenter.getByRole("button", { name: "Безопасность", exact: true }).click();
  await expect(accountCenter.getByText("Изменить пароль", { exact: true })).toBeVisible();
  await expect(accountCenter.getByText("Двухфакторная защита", { exact: true })).toBeVisible();
  await expect(accountCenter.getByText("Активные сессии", { exact: true })).toBeVisible();
  await accountCenter.getByRole("button", { name: "Помощь", exact: true }).click();
  await accountCenter.getByRole("button", { name: /Написать в поддержку/ }).click();
  await expect(accountCenter.getByText("Новое обращение", { exact: true })).toBeVisible();
  await expect(accountCenter.getByRole("button", { name: "Отправить обращение", exact: true })).toBeVisible();
  await accountCenter.getByRole("button", { name: "Закрыть", exact: true }).click();

  await expect(page.getByText("AGBA — выводы", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Настройки уведомлений", exact: true }).click();
  const watchlistEditor = page.getByRole("dialog", { name: "Настройки избранного" });
  await expect(watchlistEditor.getByText("Ценовое уведомление", { exact: true })).toBeVisible();
  await watchlistEditor.locator("header > button").click();

  await page.getByRole("button", { name: /AGBA — выводы/ }).click();
  const noteEditor = page.getByRole("dialog", { name: "Редактировать заметку" });
  await expect(noteEditor.getByLabel("Текст")).toHaveValue("Следить за достаточностью капитала");
  await noteEditor.locator("header > button").click();

  await page.setViewportSize({ width: 390, height: 844 });
  const signedInWidths = await page.evaluate(() => ({ client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
  expect(signedInWidths.scroll).toBeLessThanOrEqual(signedInWidths.client);
});

test("profile avatar editor previews removal and restores the saved image on cancel", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const savedAvatar = "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==";
  const signedInUser = {
    id: 99,
    full_name: "E2E Investor",
    email: "e2e@test.uz",
    avatar_data_url: savedAvatar,
    created_at: "2026-07-01T10:00:00Z",
  };
  const profile = {
    ok: true,
    user: signedInUser,
    stats: { total_analyses: 0, avg_score: null, cached_analyses: 0 },
    preferences: { language: "ru", theme: "dark", text_scale: 100, timezone: "Asia/Tashkent" },
    security: { email_verified: false, two_factor_enabled: false },
    notes: [],
    favorites: [],
    recent_analyses: [],
  };

  await page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_token", "e2e-token"));
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user: signedInUser }) }));
  await page.route("**/api/profile", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(profile) }));
  await page.goto("/profile");

  await expect(page.locator(".pf-hero img")).toBeVisible();
  await page.getByRole("button", { name: "Настройки", exact: true }).last().click();
  const accountCenter = page.locator(".profile-account-center");
  await accountCenter.getByRole("button", { name: "Профиль", exact: true }).click();
  const avatarPreview = accountCenter.locator(".profile-avatar-editor-preview");
  await expect(avatarPreview.locator("img")).toBeVisible();
  await accountCenter.getByRole("button", { name: "Удалить аватар", exact: true }).click();
  await expect(avatarPreview).toHaveText("EI");
  await expect(accountCenter.getByText("Аватар будет удалён после сохранения", { exact: true })).toBeVisible();

  await accountCenter.getByRole("button", { name: "Закрыть", exact: true }).click();
  await expect(page.locator(".pf-hero img")).toBeVisible();
  await page.getByRole("button", { name: "Настройки", exact: true }).last().click();
  await page.locator(".profile-account-center").getByRole("button", { name: "Профиль", exact: true }).click();
  await expect(page.locator(".profile-account-center .profile-avatar-editor-preview img")).toBeVisible();
  const widths = await page.evaluate(() => ({ client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
  expect(widths.scroll).toBeLessThanOrEqual(widths.client);

  signedInUser.avatar_data_url = "data:image/png;base64,not-a-valid-image";
  await page.reload();
  const fallbackAvatar = page.locator(".pf-hero .profile-cmd-avatar");
  await expect(fallbackAvatar).toHaveText("EI");
  await expect(fallbackAvatar.locator("img")).toHaveCount(0);
});

test("profile and analysis workspaces do not overflow a phone viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/profile", "/analysis"]) {
    await page.goto(path);
    const widths = await page.evaluate(() => ({ client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);
  }
});

memberTest("Новости renders the editorial feed (§3.11)", async ({ page }, testInfo) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Новости", exact: true }).click();
  await expect(page.locator(".newsdesk-head").getByRole("heading", { level: 1 })).toHaveText("Новости");
  await expect(page.locator(".stream-story").first()).toContainText("Биржа расширяет листинг банков");
  await expect(page.locator(".stream-story").nth(1)).toContainText("ЦБ уточнил требования");
  await expect(page.locator(".newsdesk-stream")).toBeVisible();
  await expect(page.locator(".newsdesk-side, .newsdesk-mood")).toHaveCount(0);
  const layoutBox = await page.locator(".newsdesk-head").boundingBox();
  const feedBox = await page.locator(".newsdesk-board > .newsdesk-stream").boundingBox();
  expect(Math.abs(feedBox.x - layoutBox.x)).toBeLessThan(2);
  expect(Math.abs(feedBox.width - layoutBox.width)).toBeLessThan(2);
  await page.screenshot({ path: testInfo.outputPath("news-desktop.png"), fullPage: true });
});

// Source imagery is part of the newsroom when it exists; filings without an image stay
// honest and compact instead of receiving a generated placeholder.
memberTest("the newsroom uses source imagery without inventing placeholders (§3.11)", async ({ page }) => {
  await page.goto("/news");
  await expect(page.locator(".stream-story").first()).toBeVisible();
  await expect(page.locator(".stream-story")).toHaveCount(3);
  await expect(page.locator(".stream-story").first().locator(".story-art img")).toHaveCount(1);
  await expect(page.locator(".stream-story").filter({hasNot:page.locator("[src]")}).locator(".story-art img")).toHaveCount(0);
});

memberTest("a story opens on its own /news/{id} page instead of the source site (§3.11)", async ({ page }, testInfo) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Новости", exact: true }).click();
  // The card is a real link to our own route, not to the outlet.
  await expect(page.locator(".stream-story").first().getByRole("link")).toHaveAttribute("href", "/news/11");
  await page.locator(".stream-story").first().click();
  await expect(page).toHaveURL(/\/news\/11$/);
  await expect(page.locator(".led-art-title")).toContainText("Биржа расширяет листинг банков");
  await expect(page.locator(".led-art-lead")).toContainText("Краткое изложение первой новости");
  // Both stored texts are shown: our summary, then the source's own lead-in.
  await expect(page.locator(".led-art-quote")).toContainText("Листинговый комитет допустил");
  // Only the explicit CTA leaves the site, and the stored signal is shown alongside it.
  await expect(page.locator(".led-art-cta")).toHaveAttribute("href", "https://spot.uz/story-one");
  await expect(page.locator(".led-sig").first()).toContainText("высокое влияние");
  await expect(page.locator(".led-sig--rows")).toContainText("Опубликовано");
  // Issuer context: the quote and coverage tone we hold ourselves, not the outlet's text.
  await expect(page.locator(".led-iss-tk")).toContainText("AGBA");
  await expect(page.locator(".led-iss-name")).toContainText("AGBA Bank");
  await expect(page.locator(".led-iss-stats")).toContainText("1 500");
  await expect(page.locator(".led-iss-stats dd.pos").first()).toContainText("+4.2%");
  await expect(page.locator(".led-iss-basis")).toContainText("4");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/news/11");
  await expect(page.locator(".led-art-title")).toContainText("Биржа расширяет листинг банков");
  if (await page.locator("html").getAttribute("data-theme") !== "light") {
    await toggleTheme(page);
  }
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.screenshot({ path: testInfo.outputPath("news-article-mobile.png"), fullPage: true, animations: "disabled" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Related stories stay in-app; the back link returns to the feed.
  await page.locator(".led-art-related .led-story").first().click();
  await expect(page).toHaveURL(/\/news\/12$/);
  await expect(page.locator(".led-art-title")).toContainText("ЦБ уточнил требования");
  await page.locator(".led-back").click();
  await expect(page).toHaveURL(/\/news$/);
  await expect(page.locator(".stream-story").first()).toBeVisible();
});

memberTest("the story page shows what the price did around it, and hedges it (§3.11)", async ({ page }) => {
  await page.goto("/news/11");
  const rx = page.locator(".led-rx");
  await expect(rx).toBeVisible();
  // Both closes carry their date: the pair means nothing without them.
  await expect(rx.locator(".led-rx-leg").first()).toContainText("1 440");
  await expect(rx.locator(".led-rx-leg").nth(1)).toContainText("1 500");
  await expect(rx.locator(".led-rx-chg")).toHaveText("+4.2%");
  await expect(rx.locator(".led-rx-meta")).toContainText("×2.4");
  await expect(rx.locator(".led-rx-meta")).toContainText("+6.3%");
  // A same-day session cannot be attributed to the story, and the note says so —
  // once, under the block, rather than on every row.
  await expect(rx.locator(".led-art-hint")).toContainText("не доказанная реакция");
  await expect(rx.locator(".led-art-hint")).toContainText("того же дня");
});

memberTest("an issuer that has not traded since publication is not shown as a zero (§3.11)", async ({ page }) => {
  await page.route("**/api/news/item/*/reaction", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ ok: true, id: 11, items: [{
      ticker: "AGBA", status: "no_session_yet", data_tier: "illiquid",
      before: { date: "2026-07-23", close: 1440 }, after: null,
      change: { value: null, status: "no_data" },
    }] }),
  }));
  await page.goto("/news/11");
  await expect(page.locator(".led-rx-none")).toContainText("торгов по бумаге ещё не было");
  await expect(page.locator(".led-rx-chg")).toHaveCount(0);
});

memberTest("an openinfo filing says the link opens the issuer card, not an article (§3.11)", async ({ page }) => {
  await page.goto("/news/13");
  await expect(page.locator(".led-art-title")).toContainText("Выплаты дивидендов");
  // Not "Читать в источнике": openinfo publishes no page for a single material fact.
  await expect(page.locator(".led-art-cta")).toContainText("Карточка эмитента");
  await expect(page.locator(".led-art-note")).toContainText("не публикует отдельную страницу");
  // The filing's own figures are shown, under a label that does not call them a quote.
  await expect(page.locator(".led-art-quote .led-panel-h")).toContainText("Из раскрытия эмитента");
  await expect(page.locator(".led-art-quote")).toContainText("выплачено 72.38%");
  await expect(page.locator(".led-art-quote")).toContainText("Не выплачено 27.62%");
});

memberTest("a /news/{id} deep link renders the story directly (§3.11)", async ({ page }) => {
  await page.goto("/news/12");
  await expect(page.locator(".led-art-title")).toContainText("ЦБ уточнил требования");
  await expect(page.getByRole("button", { name: "Новости", exact: true })).toHaveClass(/active/);
});

memberTest("an unknown /news/{id} shows a not-found notice, not a blank page (§3.11)", async ({ page }) => {
  await page.goto("/news/999");
  await expect(page.locator(".led-empty")).toContainText("не найдена");
});

memberTest("Рынок shows §3.8 multiplier columns and exports CSV", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem("uz_market_cols_v3", JSON.stringify(["change", "mktCap", "pe", "pb", "roe"]))
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Рынок", exact: true }).click();
  await expect(page.locator(".market-table-wrap .market-table thead")).toContainText("P/E");
  await expect(page.locator(".market-table-wrap .market-table thead")).toContainText("P/B");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator(".market-export-btn").click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
});

// The export used to emit a bare exchange-board dump — English headers on a Russian page,
// full-precision floats and a comma delimiter Russian Excel cannot split — which read as
// somebody else's file rather than our report. What makes it ours is the issuer reporting
// beside the quote, so that is what this pins.
memberTest("market CSV waits for hidden financial data and exports issuer reporting (§3.8)", async ({ page }) => {
  await mockApi(page);
  // Registered after mockApi, so these win: the shared fixtures carry no reporting period
  // and no OHLC, and both are columns under test.
  await page.route("**/api/market/stocks**", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ stocks: [{
      ticker: "AGBA", name: "AGBA Bank", isin: "UZ0001", type: "stock", share_type: "ordinary",
      last_price: 1500, close_price: 1440, open: 1450, high: 1520, low: 1430,
      last_trade_date: "29.07.2026", volume: 5e6, quantity: 3333, trade_count: 40,
      market_cap: 3e10,
    }] }),
  }));
  await page.route("**/api/market/financials**", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ ok: true, financials: { AGBA: {
      year: 2026, quarter: 1, is_ytd: true, period_months: 3,
      revenue: 9e9, gross_profit: 4e9, operating_income: 3e9, net_income: 2e9,
      cash: 1e9, total_liabilities: 2e10, field_periods: {},
    } } }),
  }));

  // The export carries the board's columns only, so the reporting columns under
  // test are switched on — and nothing else beyond the defaults.
  await page.addInitScript(() => localStorage.setItem("uz_market_cols_v3", JSON.stringify(
    ["change", "volume", "volShare", "finRevenue", "finNet", "finLiab", "mktCap", "pe"])));
  await page.goto("/");
  await page.getByRole("button", { name: "Рынок", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator(".market-export-btn").click(),
  ]);

  const chunks = [];
  for await (const c of await download.createReadStream()) chunks.push(c);
  const buf = Buffer.concat(chunks);
  expect(buf.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));   // Excel wants the BOM
  const CRLF = String.fromCharCode(13, 10);
  const text = buf.toString("utf8").replace(/^﻿/, "");
  expect(text).toContain(CRLF);
  const lines = text.split(CRLF);

  // It says what it is and where each part came from, instead of starting at row 1 with data.
  expect(lines[0]).toContain("рынок и отчётность эмитентов");
  expect(text).toContain("uzse.uz");
  expect(text).toContain("openinfo.uz");

  const header = lines.find((l) => l.startsWith("Тикер"));
  expect(header).toBeTruthy();
  // Semicolons, because Excel in a ru locale splits on ';' and reads ',' as the decimal mark.
  // Exactly the board's columns, in the board's order — nothing switched off leaks in.
  expect(header.split(";")).toEqual(["Тикер", "Компания", "Последняя", "Изм. (посл. сессия), %", "Объём", "% объёма",
    "Выручка", "Общие обязательства", "Чистая прибыль", "Капитализация", "P/E", "Примечание", "Расчёт"]);
  expect(header).not.toContain("Ticker");        // never English on the Russian UI

  const row = lines[lines.indexOf(header) + 1].split(";");
  expect(row[0]).toBe("AGBA");
  expect(row[header.split(";").indexOf("Выручка")]).toBe("9000000000");
  // Rounded like the screen and with a decimal comma — not "4.166666666666667".
  expect(row[header.split(";").indexOf("Изм. (посл. сессия), %")]).toBe("4,17");
});

memberTest("market CSV fails visibly and retries without downloading incomplete data", async ({ page }, testInfo) => {
  let calls = 0;
  const downloads = [];
  page.on("download", download => downloads.push(download));
  await page.route("**/api/market/financials**", route => {
    calls += 1;
    return route.fulfill({ status: calls === 1 ? 503 : 200, contentType: "application/json",
      body: JSON.stringify(calls === 1 ? { detail: "temporarily unavailable" } : FINANCIALS) });
  });
  await page.goto("/market");
  await expect(page.locator(".market-table tbody tr").first()).toBeVisible();
  expect(calls).toBe(0);
  await page.locator(".market-export-btn").click();
  await expect(page.getByRole("alert").filter({ hasText: "Не удалось подготовить CSV" })).toBeVisible();
  expect(downloads).toHaveLength(0);
  expect(calls).toBe(1);
  await page.screenshot({ path: testInfo.outputPath("export-error.png"), fullPage: true });
  const [download] = await Promise.all([
    page.waitForEvent("download"), page.locator(".market-export-btn").click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  expect(calls).toBe(2);
  await expect(page.getByRole("alert").filter({ hasText: "Не удалось подготовить CSV" })).toHaveCount(0);
});

// The site is served in three languages but every stored summary used to be Russian, so
// the English and Uzbek versions served a Russian feed. The classifier now writes all three
// and the read path ships one headline per language; this pins that each reader gets theirs.
const TRILINGUAL = [
  { id: 91, url: "https://spot.uz/a", source: "Spot.uz", source_id: "spot", lang: "ru",
    title: "ЦБ сохранил ставку на уровне 13,5%", snippet: "Совет ЦБ принял решение.",
    summary_ru: "Центробанк сохранил ставку.", summary_en: "The central bank held its rate.",
    summary_uz: "Markaziy bank stavkani saqlab qoldi.",
    title_ru: null, title_en: "The central bank held its rate.",
    title_uz: "Markaziy bank stavkani saqlab qoldi.",
    translatable: true, image_url: null, published_at: "2026-07-29 09:00:00",
    type: "regulatory", tone: "neutral", tone_score: 0, impact: "high", direction: "unclear",
    sectors: [], relevance_score: 0.8, coverage_weight: 0.9, tickers: [], rank: 0.8 },
];

for (const [lang, expected] of [
  ["ru", "ЦБ сохранил ставку на уровне 13,5%"],
  ["en", "The central bank held its rate."],
  ["uz", "Markaziy bank stavkani saqlab qoldi."],
]) {
  memberTest(`the ${lang} feed reads in ${lang} (§3.11)`, async ({ page }) => {
    await mockApi(page);
    await page.route("**/api/news/feed**", (route) => route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ ok: true, count: 1, items: TRILINGUAL, disclaimer: "d" }),
    }));
    await page.addInitScript((l) => {
      try { localStorage.setItem("uz_stock_analyzer_language", l); } catch { /* ignore */ }
    }, lang);
    await page.goto("/news");
    await expect(page.locator(".stream-story").first().locator("strong")).toHaveText(expected);
    if (lang !== "ru") {
      // The summary is now the headline, so it must not also be printed as the dek…
      await expect(page.locator(".stream-story").first().locator("small:not(.newsdesk-original)")).toHaveCount(0);
      // …and the publisher's own Russian headline stays on the card as attribution,
      // badged with the language it is in.
      await expect(page.locator(".newsdesk-original")).toContainText("ЦБ сохранил ставку");
      await expect(page.locator(".newsdesk-original span")).toHaveText("ru");
    }
  });
}

test("mobile: hamburger opens the nav drawer (§3.12)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/");
  const logo = page.locator(".brand-icon");
  await expect(logo).toBeVisible();
  const logoBox = await logo.boundingBox();
  expect(logoBox.width).toBeGreaterThanOrEqual(32);
  await expect(page.locator(".topbar-burger")).toBeVisible();
  await page.locator(".topbar-burger").click();
  await expect(page.locator(".topbar")).toHaveClass(/is-nav-open/);
  const layers = await page.evaluate(() => ({
    brand: Number.parseInt(getComputedStyle(document.querySelector(".topbar-brand")).zIndex, 10),
    drawer: Number.parseInt(getComputedStyle(document.querySelector(".topbar-nav")).zIndex, 10),
  }));
  expect(layers.brand).toBeGreaterThan(layers.drawer);
  await page.getByRole("button", { name: "Рынок", exact: true }).click();
  await expect(page.locator(".topbar")).not.toHaveClass(/is-nav-open/);
  // The market itself, not a sign-in form over it.
  await expect(page.locator(".view-market").getByRole("heading", { name: /Рынок акций/ })).toBeVisible();
  await expect(page.locator("input[type=password]")).toHaveCount(0);
});

// The filter bar scrolls with the page: it was pinned under the topbar for a
// while and that is deliberately undone. Only the column headers stay.
memberTest("the filter bar scrolls away, the column headers do not (§3.8)", async ({ page }) => {
  await page.route("**/api/market/stocks**", route => route.fulfill({ json: {
    stocks: Array.from({ length: 60 }, (_, i) => ({ ticker: `QA${i}`, name: `Issuer ${i}`,
      isin: `QA${i}`, last_price: 100, close_price: 90, last_trade_date: "2026-09-25" })),
  } }));
  await page.goto("/");
  await page.getByRole("button", { name: "Рынок", exact: true }).click();
  await expect(page.locator(".market-table-wrap .market-table tbody tr").first()).toBeVisible();

  const bar = page.locator(".market-filterbar");
  const topbar = await page.locator("header.topbar").boundingBox();
  await page.mouse.wheel(0, 2000);
  await page.waitForTimeout(400);

  const box = await bar.boundingBox();
  expect(box.y).toBeLessThan(topbar.height - 1);
});

// "Фин. показатели", "Мультипликаторы" and the rest live inside this menu, so a
// menu that scrolls out of reach is a filter that cannot be used.
memberTest("the column picker follows its button while the page scrolls (§3.8)", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Рынок", exact: true }).click();
  await page.locator(".market-cols-btn").click();

  const menu = page.locator(".market-cols-dropdown");
  const button = page.locator(".market-cols-btn");
  await expect(menu).toContainText("Фин. показатели");

  // A short scroll — enough to move the toolbar, not enough to take its button
  // off screen. The menu has to travel with it rather than stay where it opened.
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(400);
  const after = await menu.boundingBox();
  const btn = await button.boundingBox();
  const viewportHeight = await page.evaluate(() => window.innerHeight);
  const expectedTop = Math.max(8, Math.min(btn.y + btn.height + 8, viewportHeight - 200));
  expect(Math.abs(after.y - expectedTop)).toBeLessThan(3);
  expect(after.y).toBeGreaterThan(0);
  expect(after.y).toBeLessThan(await page.evaluate(() => window.innerHeight));
});

// On a phone the picker is a bottom sheet, and the page behind it is frozen:
// the complaint was that scrolling "gets in the way" of filtering.
memberTest("mobile: the column picker is a sheet and the page behind it holds still (§3.12)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/");
  await page.locator(".topbar-burger").click();
  await page.getByRole("button", { name: "Рынок", exact: true }).click();
  await expect(page.locator(".market-table-wrap .market-table tbody tr").first()).toBeVisible();

  await page.mouse.wheel(0, 900);
  await page.waitForTimeout(300);

  await page.getByText('Фильтры и инструменты',{exact:true}).click();
  await page.locator(".market-cols-btn").click();
  const sheet = page.locator(".market-cols-sheet");
  await expect(sheet).toBeVisible();
  const box = await sheet.boundingBox();
  expect(Math.round(box.y + box.height)).toBe(780); // sits on the bottom edge

  // Measured with the sheet already open: freezing the body clamps the scroll
  // offset once, and what matters is that it does not move after that.
  const scrollBefore = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);
  expect(await page.evaluate(() => document.body.style.overflow)).toBe("hidden");

  await sheet.locator(".market-cols-sheet-close").click();
  await expect(sheet).toHaveCount(0);
  expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
});

// The badge used to echo the uzse mirror's own stamp — a naive UTC string the
// browser then read as local time, so a Tashkent reader saw 14:00 for data
// five hours younger, and the number could never report our own schedule.
test.describe("the market timestamp", () => {
  test.use({ timezoneId: "Asia/Tashkent" });

  test("reports our own refresh, in the reader's timezone (§3.8)", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_token", "admin-fixture"));
    await page.route("**/api/auth/me", route => route.fulfill({ contentType: "application/json",
      body: JSON.stringify({ user: { id: 1, email: "admin@example.test", is_admin: true } }) }));
    await page.goto("/");
    await page.getByRole("button", { name: "Рынок", exact: true }).click();
    const badge = page.getByTestId("market-last-update");
    // 11:10:04Z is the 16:10 Tashkent quotes run.
    await expect(badge).toContainText("котировки на");
    await expect(badge.locator("time")).toHaveAttribute("datetime", "2026-07-31T11:10:04Z");
    await expect(badge).toContainText("16:10");
    await expect(badge).not.toContainText("17:00");
    await expect(badge).toContainText("31");
    // The exchange feed's stamp and the session it describes move to the tooltip.
    await expect(badge).toHaveAttribute("title", /Биржевая лента/);
    await expect(badge).toHaveAttribute("title", /Торговая сессия: 31 июл\. 2026/);
  });
});

for (const mobile of [false, true]) {
  test(`public pages do not display or download advertisements (mobile=${mobile})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const promoRequests = [];
    page.on("request", request => {
      if (/\/promo(?:-poster)?[.-]/.test(request.url())) promoRequests.push(request.url());
    });
    await page.clock.install();
    const assertNoAdvertisement = async () => {
      // Advance beyond the former 2.5-second display delay in a fresh session.
      await page.clock.runFor(3000);
      await expect(page.locator(".sponsor-overlay")).toHaveCount(0);
      await expect(page.getByRole("complementary", { name: /Реклама|Reklama|Advertisement/ })).toHaveCount(0);
      expect(promoRequests).toEqual([]);
    };
    await page.goto("/");
    await assertNoAdvertisement();
    if (mobile) await page.getByRole("button", { name: "Открыть меню", exact: true }).click();
    await page.getByRole("button", { name: "Рынок", exact: true }).click();
    await assertNoAdvertisement();
    await page.goto("/company/AGBA");
    await assertNoAdvertisement();
    await page.reload();
    await assertNoAdvertisement();
  });
}

// Two sessions, and volumes that deliberately disagree with the dates: the heaviest
// row of all sits on the OLDER day, so a volume-only sort heads the table with it and
// a date-only sort cannot separate the two rows that tie.
const SORT_STOCKS = { updated_at: "2026-07-31T14:00:00Z", stocks: [
  { ticker: "AAA", name: "Alpha", isin: "UZ00A", last_price: 100, close_price: 100,
    volume: 1e6, quantity: 10, trade_count: 2, last_trade_date: "31.07.2026" },
  { ticker: "BBB", name: "Beta", isin: "UZ00B", last_price: 100, close_price: 100,
    volume: 5e6, quantity: 50, trade_count: 5, last_trade_date: "31.07.2026" },
  { ticker: "CCC", name: "Gamma", isin: "UZ00C", last_price: 100, close_price: 100,
    volume: 9e6, quantity: 90, trade_count: 9, last_trade_date: "30.07.2026" },
] };

async function sortBoard(page) {
  await page.route("**/api/market/stocks**", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify(SORT_STOCKS),
  }));
  await page.goto("/");
  await page.getByRole("button", { name: "Рынок", exact: true }).click();
  const tickers = page.locator(".market-table-wrap .market-table tbody .market-ticker-btn");
  await expect(tickers.first()).toBeVisible();
  return {
    tickers,
    // The label is the sort target. Term-help and column-menu controls inside
    // the same header deliberately consume clicks without sorting.
    dateTh: page.locator('.market-table thead th[data-sort-key="date"] .market-th-label'),
    volTh: page.locator('.market-table thead th[data-sort-key="volume"] .market-th-label'),
    chips: page.locator(".market-sort-chain-chip"),
  };
}

// The board is read with two questions at once — "what traded most recently" and
// "what traded most heavily" — and a single sort key could only ever answer one:
// clicking ОБЪЁМ threw away the date order that put those rows on screen. The chain
// has to hold, and each key may only decide the rows the ones before it tied on.
memberTest("the board sorts on a chain of keys, not just the last one clicked", async ({ page }) => {
  const { tickers, dateTh, volTh, chips } = await sortBoard(page);

  // One key: the newest session leads, and the two rows on it stay in feed order.
  await dateTh.click();
  await expect(tickers).toHaveText(["AAA", "BBB", "CCC"]);
  await expect(chips).toHaveCount(1);

  // Shift-click APPENDS. The date still decides first — CCC's 9 млн does not jump
  // the queue — and volume only breaks the 31.07 tie.
  await volTh.click({ modifiers: ["Shift"] });
  await expect(tickers).toHaveText(["BBB", "AAA", "CCC"]);
  await expect(chips).toHaveCount(2);

  // Second shift-click on the same header flips that key alone.
  await volTh.click({ modifiers: ["Shift"] });
  await expect(tickers).toHaveText(["AAA", "BBB", "CCC"]);
  await expect(chips).toHaveCount(2);

  // Third drops it back out of the chain, leaving the date behind it intact.
  await volTh.click({ modifiers: ["Shift"] });
  await expect(chips).toHaveCount(1);
  await expect(tickers).toHaveText(["AAA", "BBB", "CCC"]);

  // A plain click still collapses to one key — the old behaviour, unbroken.
  await volTh.click({ modifiers: ["Shift"] });
  await expect(chips).toHaveCount(2);
  await volTh.click();
  await expect(chips).toHaveCount(1);
  await expect(chips).toContainText("Объём");
  // CCC's turnover is the largest but belongs to an earlier session, so it stays
  // below the displayed one in both directions (market-board-trust.spec.js).
  await expect(tickers).toHaveText(["BBB", "AAA", "CCC"]);
  await volTh.click();
  await expect(chips).toHaveCount(1);
  await expect(tickers).toHaveText(["AAA", "BBB", "CCC"]);

  // And there is a way back to the board's own order, which a sorted header alone
  // never offered: before this, the default could not be restored at all.
  await page.locator(".market-sort-chain-reset").click();
  await expect(page.locator(".market-sort-chain")).toHaveCount(0);
  await expect(tickers).toHaveText(["AAA", "BBB", "CCC"]);
});

// A modifier nobody is told about is a feature nobody has: shift-click is invisible,
// and the chain row that would demonstrate it only exists once you have already done
// it. So the hint has to arrive on the FIRST sort — and then get out of the way.
memberTest("the board teaches the multi-sort modifier once, then stops", async ({ page }) => {
  const { dateTh, volTh } = await sortBoard(page);
  const teach = page.locator(".market-sort-teach");

  // Not on a cold board — there is nothing to add a second key to yet.
  await expect(teach).toHaveCount(0);

  await dateTh.click();
  await expect(teach).toBeVisible();
  await expect(teach).toContainText("Shift");

  // Using it retires it: a reader who has built a two-key order has been taught.
  await volTh.click({ modifiers: ["Shift"] });
  await expect(teach).toHaveCount(0);

  // And it stays retired across a reload — the lesson is not repeated every visit.
  await page.reload();
  await page.getByRole("button", { name: "Рынок", exact: true }).click();
  await page.locator('.market-table thead th[data-sort-key="date"]').click();
  await expect(page.locator(".market-sort-chain-chip")).toHaveCount(1);
  await expect(teach).toHaveCount(0);
});

// Dismissing is the other way to be done with it, and it must stick just as hard.
memberTest("dismissing the multi-sort hint keeps it dismissed", async ({ page }) => {
  const { dateTh } = await sortBoard(page);
  await dateTh.click();
  await expect(page.locator(".market-sort-teach")).toBeVisible();
  await page.locator(".market-sort-teach-close").click();
  await expect(page.locator(".market-sort-teach")).toHaveCount(0);
  // The chain row itself stays — it is the way back to the default order.
  await expect(page.locator(".market-sort-chain-chip")).toHaveCount(1);

  await page.reload();
  await page.getByRole("button", { name: "Рынок", exact: true }).click();
  await page.locator('.market-table thead th[data-sort-key="date"]').click();
  await expect(page.locator(".market-sort-chain-chip")).toHaveCount(1);
  await expect(page.locator(".market-sort-teach")).toHaveCount(0);
});

// A bond section that printed one issue's April session beside another's this
// morning. The quote feed and the day statistics are two feeds describing two
// days: IQMK5B8 sat at its 3 April price with April turnover — 101,92 млрд —
// while the statistics held its trade of that very morning at 124,53 млрд, and
// «Сделки» was empty for 15 of 17 because the feed carries no trade count for a
// bond at all. The server reconciles them now; this pins what the reader sees.
const ref = (nominal, coupon) => ({
  is_complete: false, missing: ["maturity_date"], has_nominal: !!nominal, has_coupon: !!coupon,
  nominal, coupon_rate: coupon, coupon_freq: 12, maturity_date: null, issue_volume: 400000,
});
const ok = (v) => ({ value: v, status: "ok" });
const no = (note) => ({ value: null, status: "no_bond_reference", note });

const BONDS = {
  ok: true, count: 4, board_day: "2026-08-11", traded_today: 2, stale: 2,
  issue_value_total: 2153364985020, day_count_basis: "ACT/365",
  with_reference: 0, with_nominal: 3, with_coupon: 3, trade_date: "2026-08-11",
  items: [
    { ticker: "ACMT1B3", issuer: "\"AGAT CREDIT\" Aksiyadorlik jamiyati mikromoliya tashkiloti",
      price: 104999.99, change_pct: -1.5, turnover: 4718157.99, trades: 17, issue_value: 42e9,
      last_trade_date: "2026-08-11", is_current: true, status: "ok",
      quality: { data_tier: "full" }, reference: ref(100000, 27),
      price_pct: ok(105), simple_yield: ok(25.71), ytm: no("нет справочных данных по выпуску") },
    { ticker: "IQMK5B8", issuer: "<O'zbekiston ipotekani qayta moliyalashtirish kompaniyasi> AJ",
      price: 1037753.42, change_pct: 1.82, turnover: 124530410400, trades: 1, issue_value: 305.75e9,
      last_trade_date: "2026-08-11", is_current: true, status: "ok",
      quality: { data_tier: "illiquid" }, reference: ref(null, null),
      price_pct: no("нет номинала"), simple_yield: no("нет купона"), ytm: no("нет справочных данных по выпуску") },
    { ticker: "UZUMN2B2", issuer: "<MAKESENSE> mas'uliyati cheklangan jamiyati",
      price: 100460273.98, change_pct: 0.2, turnover: 301380821.94, trades: 1, issue_value: 401.84e9,
      last_trade_date: "2026-08-07", is_current: false, status: "ok",
      quality: { data_tier: "illiquid" }, reference: ref(100000000, 24),
      price_pct: ok(100.46), simple_yield: ok(23.89), ytm: no("нет справочных данных по выпуску") },
    { ticker: "ACMT1B2", issuer: "\"AGAT CREDIT\" Aksiyadorlik jamiyati mikromoliya tashkiloti",
      price: 100000.01, change_pct: -0.5, turnover: 4300000.36, trades: 7, issue_value: null,
      last_trade_date: "2026-07-17", is_current: false, status: "matured", state: "matured",
      reason: "выпуск погашается с 2026-07-23",
      quality: { data_tier: "full" },
      reference: { ...ref(100000, 28), is_complete: true, missing: [], maturity_date: "2026-07-23" },
      price_pct: ok(100), simple_yield: ok(28),
      ytm: { value: null, status: "matured", note: "выпуск погашен 2026-07-23" } },
  ],
};

memberTest("the bonds table says which session each row is from", async ({ page }) => {
  await page.route("**/api/bonds", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify(BONDS),
  }));
  await page.goto("/");
  await page.getByRole("button", { name: "Рынок", exact: true }).click();
  await page.getByRole("button", { name: "Облигации", exact: true }).click();
  await expect(page.locator(".bonds-table tbody tr").first()).toBeVisible();

  // The section names the session it is read against, and how much of it is that session.
  await expect(page.locator(".bonds-head")).toContainText("сессия: 2026-08-11");
  await expect(page.locator(".bonds-head")).toContainText("2 в сессии");

  // Every row carries its own day, and the two that are not today's are marked.
  const session = page.locator(".bonds-table tbody .bond-session");
  await expect(session).toHaveCount(3);
  await expect(page.locator(".bonds-table tbody .bond-stale")).toHaveCount(1);
  for (const item of BONDS.items.filter((r) => r.state !== "matured")) {
    await expect(page.locator(".bonds-table tbody tr", { hasText: item.ticker }).locator(".bond-session")).toHaveText(item.last_trade_date.split("-").reverse().join("."));
  }

  // The redeemed issue blames its redemption, never a missing reference.
  await page.getByRole("combobox", { name: "Полнота данных" }).selectOption("matured");
  const acmt = page.locator(".bonds-table tbody tr", { hasText: "ACMT1B2" });
  await expect(acmt.locator(".cell-status", { hasText: "погашен" })).toBeVisible();
});

// A chip row of «Все» + one sector is not a filter — both buttons select the same
// securities. That is exactly the bonds segment, where the catalog carries no sector
// for an issue and every one of them answers to «Прочее»; the customer had that chip
// off. Under Акции the same «Прочее» holds the issuers the catalog has not classified
// yet, so there it stays and the rows keep a chip to answer to.
const SECTOR_SHARES = { updated_at: "2026-08-11T14:00:00Z", stocks: [
  { ticker: "AGBA", name: "AGBA Bank", isin: "UZ0001", last_price: 1500, close_price: 1250,
    volume: 1.2e9, quantity: 100, trade_count: 40, nominal: 1000, last_trade_date: "11.08.2026" },
  { ticker: "KVTS", name: "Kvarts", isin: "UZ0003", last_price: 320, close_price: 300,
    volume: 4e8, quantity: 100, trade_count: 12, nominal: 100, last_trade_date: "11.08.2026" },
  { ticker: "NOCL", name: "Unclassified", isin: "UZ0009", last_price: 100, close_price: 90,
    volume: 1e7, quantity: 10, trade_count: 2, nominal: 100, last_trade_date: "11.08.2026" },
] };
const SECTOR_BONDS = { updated_at: "2026-08-11T14:00:00Z", stocks: [
  { ticker: "BFMT2B5", name: "Biznes Finans", isin: "UZ00B1", last_price: 1000, close_price: 1000,
    volume: 5e7, quantity: 50, trade_count: 3, nominal: 1000, last_trade_date: "11.08.2026", type: "bond" },
] };
const SECTOR_SECURITIES = { ok: true, securities: {
  AGBA: { name: "AGBA Bank", type: "stock", sector: "finance" },
  KVTS: { name: "Kvarts", type: "stock", sector: "manufacturing" },
  NOCL: { name: "Unclassified", type: "stock" },          // no sector: «Прочее»
  BFMT2B5: { name: "Biznes Finans", type: "bond" },
} };

memberTest("the sector row is drawn only where it can actually choose", async ({ page }) => {
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const j = (b) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
    if (url.pathname === "/api/market/stocks") {
      return j(url.searchParams.get("type") === "bond" ? SECTOR_BONDS : SECTOR_SHARES);
    }
    if (url.pathname === "/api/securities") return j(SECTOR_SECURITIES);
    if (url.pathname === "/api/bonds") return j({ ok: true, count: 1, items: [
      { ticker: "BFMT2B5", name: "Biznes Finans", isin: "UZ00B1", price: 1000, nominal: 1000 },
    ] });
    return route.fallback();
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Рынок", exact: true }).click();

  const menu = await openIndustryChooser(page);
  await expect(menu.locator('button[data-value]')).toHaveCount(6);
  await expect(menu.locator('button[data-value="finance"]')).toContainText('Финансы и страхование');
  await expect(menu.locator('button[data-value="group:banks"]')).toContainText('Банки');

  const tickers = page.locator(".market-table tbody .market-ticker-btn");
  await chooseIndustry(page, 'finance');
  await expect(tickers).toHaveText(["AGBA"]);

  // Bonds: one sector between them, so no row — and the choice made on the shares
  // side must not be left applying invisibly, with no control left to undo it.
  await page.getByRole("button", { name: "Облигации", exact: true }).click();
  await expect(page.locator(".bonds-table tbody tr")).toHaveCount(1);
  await expect(page.locator(".market-sector-select")).toHaveCount(0);

  // It is suspended, not thrown away.
  await page.getByRole("button", { name: "Акции", exact: true }).click();
  await expect(tickers).toHaveText(["AGBA"]);
});

// A phone has no Shift key and the board stays a table there, so the gesture has to
// change and the hint has to name the one that device actually has. Touch emulation
// is what makes `(pointer: coarse)` true — the wording is chosen off that query.
test.describe("mobile multi-sort", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  memberTest("long-press appends a sort key, and the hint says so (§3.12)", async ({ page }) => {
    await page.route("**/api/market/stocks**", (route) => route.fulfill({
      status: 200, contentType: "application/json", body: JSON.stringify(SORT_STOCKS),
    }));
    await page.goto("/");
    await page.locator(".topbar-burger").tap();
    await page.getByRole("button", { name: "Рынок", exact: true }).tap();
    const tickers = page.locator(".market-table-wrap .market-table tbody .market-ticker-btn");
    await expect(tickers.first()).toBeVisible();

    const dateTh = page.locator('.market-table thead th[data-sort-key="date"]');
    await dateTh.scrollIntoViewIfNeeded();
    // The centered definition marker opens its tooltip instead of sorting.
    await dateTh.tap({ position: { x: 6, y: 6 } });
    await expect(tickers).toHaveText(["AAA", "BBB", "CCC"]);
    // The hint must not tell a phone to press a key it does not have.
    await expect(page.locator(".market-sort-teach")).toContainText("удерживайте");

    // Hold past the 500ms threshold, then release: the touch equivalent of Shift.
    const volTh = page.locator('.market-table thead th[data-sort-key="volume"]');
    await volTh.scrollIntoViewIfNeeded();
    await volTh.dispatchEvent("touchstart");
    await page.waitForTimeout(700);
    await volTh.dispatchEvent("touchend");
    await expect(page.locator(".market-sort-chain-chip")).toHaveCount(2);
    await expect(tickers).toHaveText(["BBB", "AAA", "CCC"]);

    // A short tap must still REPLACE, or the chain would grow on every touch.
    // Aimed away from the header's own ℹ marker, which deliberately swallows
    // the tap so that asking what a column means never reorders the board.
    await volTh.tap({ position: { x: 6, y: 6 } });
    await expect(page.locator(".market-sort-chain-chip")).toHaveCount(1);
    await expect(page.locator(".market-sort-chain-chip")).toContainText("Объём");
    await expect(tickers).toHaveText(["BBB", "AAA", "CCC"]);
  });
});

// Every economic label carries its own definition (ТЗ §3.2). The glossary page was
// deleted; these markers are where the terms live now, so they have to actually
// answer — and they must not fire the sort or the drag on the header underneath.
memberTest("a column header explains its own term without sorting the board", async ({ page }) => {
  await page.route("**/api/market/stocks**", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify(SORT_STOCKS),
  }));
  await page.goto("/");
  await page.getByRole("button", { name: "Рынок", exact: true }).click();
  const tickers = page.locator(".market-table-wrap .market-table tbody .market-ticker-btn");
  await expect(tickers.first()).toBeVisible();

  const volTh = page.locator('.market-table thead th[data-sort-key="volume"]');
  const marker = volTh.locator(".term-info-btn");
  await expect(marker).toBeVisible();

  // Hover opens it, and it says what OUR column counts — turnover in soum, not
  // a share count — which is the whole reason the definition is worth carrying.
  await marker.hover();
  const tip = page.locator(".term-tooltip");
  await expect(tip).toBeVisible();
  await expect(tip).toContainText("Оборот");
  await expect(tip).toContainText("не количество бумаг");

  // The header underneath is a sort control and a drag handle. Asking what the
  // column means must do neither: no chip appeared, so nothing sorted.
  await expect(page.locator(".market-sort-chain")).toHaveCount(0);
  await marker.click();
  await expect(page.locator(".market-sort-chain")).toHaveCount(0);

  // Pinned, it can be copied, also where the browser refuses the clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("no")) } });
    document.execCommand = () => { window.copiedTerm = document.activeElement.value; return true; };
  });
  await tip.getByRole("button", { name: "Копировать" }).click();
  await expect(tip.getByRole("button", { name: "Скопировано" })).toBeVisible();
  expect(await page.evaluate(() => window.copiedTerm)).toContain("не количество бумаг");

  // Clicking the header proper still sorts, so the marker stole nothing.
  await volTh.click();
  await expect(page.locator(".market-sort-chain-chip")).toHaveCount(1);
});

// A column that is not an economic term must not sprout a marker promising an
// explanation there is none of.
memberTest("only economic columns carry a term marker", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem("uz_market_cols_v3", JSON.stringify(["volume", "source", "pe"]))
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Рынок", exact: true }).click();
  await expect(page.locator(".market-table-wrap .market-table tbody tr").first()).toBeVisible();
  await expect(page.locator('th[data-sort-key="volume"] .term-info-btn')).toHaveCount(1);
  await expect(page.locator('th[data-sort-key="pe"] .term-info-btn')).toHaveCount(1);
  // «UZSE» is a link to the exchange and «Компания» is a name — neither is a term.
  await expect(page.locator('th[data-sort-key="source"] .term-info-btn')).toHaveCount(0);
  await expect(page.locator('th[data-sort-key="company"] .term-info-btn')).toHaveCount(0);
});

// The definitions follow the site's language — the glossary they replaced was
// Russian only, so an English reader met Russian text on an English page.
memberTest("term definitions follow the interface language", async ({ page }) => {
  await page.goto("/");
  await selectLanguage(page, 'en');
  await page.getByRole("button", { name: "Market", exact: true }).click();
  await expect(page.locator(".market-table-wrap .market-table tbody tr").first()).toBeVisible();
  await page.locator('th[data-sort-key="volume"] .term-info-btn').hover();
  await expect(page.locator(".term-tooltip")).toContainText("turnover in soum");
});

memberTest('calendar puts the month beside its agenda and lets readers select empty dates', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/news?tab=calendar');
  await page.getByRole('button', { name: 'Месяц', exact: true }).click();
  const grid = page.locator('.newscal-grid');
  const agenda = page.locator('.newscal-agenda');
  await expect(agenda).toBeVisible();
  // The click may have scrolled the page to reach a button still sliding in, and the day's
  // panel then sticks under the filters. They are level at the top of the page, in one frame.
  const [g, a] = await page.evaluate(() => {
    window.scrollTo(0, 0);
    return ['.newscal-grid', '.newscal-agenda'].map(name => document.querySelector(name).getBoundingClientRect().toJSON());
  });
  expect(a.x).toBeGreaterThan(g.x + g.width);
  expect(Math.abs(a.y - g.y)).toBeLessThan(2);
  const empty = page.locator('.newscal-cell:not(.is-outside):not(:has(.newscal-mark))').first();
  await empty.click();
  await expect(empty).toHaveAttribute('aria-pressed', 'true');
  await expect(agenda.locator('.newscal-event')).toHaveCount(0);
  await expect(agenda).toContainText(/Событий нет|Данных пока нет/);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.newscal-cell:focus')).toHaveAttribute('aria-pressed', 'true');
  await expect(empty).toHaveAttribute('aria-pressed', 'false');
  for (const width of [705, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const mobileGrid = await grid.boundingBox(), mobileAgenda = await agenda.boundingBox();
    expect(mobileAgenda.y).toBeGreaterThanOrEqual(mobileGrid.y + mobileGrid.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

memberTest('calendar dialog confines keyboard focus and restores the opened event', async ({ page }) => {
  await page.goto('/news?tab=calendar');
  await page.getByRole('button', { name: 'Месяц', exact: true }).click();
  const event = page.locator('.newscal-agenda .newscal-event').first();
  await event.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(event).toBeFocused();
});

memberTest('workspace headings and panels share the same visual system', async ({ page }) => {
  // Enough stories for a front page: its lead is the panel of the general news.
  const stories = Array.from({ length: 7 }, (_, i) => ({ ...NEWS_ITEMS[0], id: 100 + i, url: `https://spot.uz/front-${i}`, title: `Новость ${i}` }));
  await page.route('**/api/news/feed?**', route => route.fulfill({ json: { ok: true, count: stories.length, items: stories } }));
  const routes = [
    ['/market', '.market-board-head h2', '.market-board', '16px'],
    ['/news', '.newsdesk-head h1', '.newsdesk-lead', '20px'],
    ['/news?tab=calendar', '.newscal-month', '.newscal-pulse', '16px'],
    ['/news?tab=corporate', '.newsdesk-head h1', '.ce-empty', '16px'],
  ];
  for (const [route, heading, panel, radius] of routes) {
    await page.goto(route);
    await expect(page.locator(heading).first()).toBeVisible();
    expect(await page.locator(heading).first().evaluate(el => getComputedStyle(el).fontFamily)).toContain('Manrope');
    await expect(page.locator(panel).first()).toBeVisible();
    expect(await page.locator(panel).first().evaluate(el => getComputedStyle(el).borderRadius)).toBe(radius);
  }
});

memberTest('calendar labels a filing date as publication and shows meeting date evidence', async ({ page }) => {
  const fact = {id:'fact:source',type:'fact',date:CAL_TODAY,organization:'BMKB-Agromash',title:'Решения акционеров', details:{link:'https://openinfo.uz/ru/facts/6/14892'}};
  await page.route('**/api/news/calendar/events**', r=>r.fulfill({json:{ok:true,items:[fact],sources:{}}}));
  await page.goto('/news?tab=calendar');
  await page.getByRole('button', { name: 'Месяц', exact: true }).click();
  await page.locator('.newscal-event').first().click();
  await expect(page.getByRole('dialog').locator('dt').first()).toHaveText('Опубликовано');
});
