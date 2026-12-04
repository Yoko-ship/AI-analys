import { test, expect } from "@playwright/test";

async function mockAdmin(page) {
  await page.addInitScript(() => {
    localStorage.setItem("uz_stock_analyzer_token", "admin-token");
    localStorage.setItem("uz_stock_analyzer_language", "en");
  });
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const send = (body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/auth/me") return send({ user: { id: 1, email: "admin@example.com", full_name: "Admin", is_admin: true } });
    if (path === "/api/admin/overview") return send({ ok: true, catalog: {}, audit: { open: {}, history: [], queue: [], latest: null }, news: {}, streams: [] });
    return send({ ok: true, items: [] });
  });
}

for (const partial of [true, false]) test(`collectors show a trade-statistics warning only for partial data (${partial})`, async ({ page }) => {
  await mockAdmin(page);
  await page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_language", "ru"));
  let requested = false;
  await page.route("**/api/market/trade-stats", route => {
    requested = true;
    return route.fulfill({ json: { ok: true, validation: { partial, withheld: partial ? [{ ticker: "UZMK", isin: "UZ7021720006" }] : [] } } });
  });
  await page.goto("/admin/streams");
  await expect.poll(() => requested).toBe(true);
  await expect(page.getByRole("heading", { name: "Свежесть данных" })).toBeVisible();
  const notice = page.getByText(/Статистика сделок неполная.*UZMK/);
  if (partial) {
    await expect(notice).toBeVisible();
    await expect(page.getByText(/Официальные дневные котировки обновляются независимо/)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(notice).toBeVisible();
  } else {
    await expect(notice).toHaveCount(0);
  }
});

for (const width of [1440, 390]) test(`admin tabs never scroll vertically at ${width}px`, async ({ page }, info) => {
  await mockAdmin(page);
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem("uz_stock_analyzer_language", "ru");
    localStorage.setItem("uz_stock_analyzer_theme", "light");
  });
  await page.goto("/admin/streams");
  const tabs = page.locator(".admin-tabs");
  await expect(tabs.getByRole("button", { name: "Система", exact: true })).toBeVisible();
  const dimensions = await tabs.evaluate(element => ({ height: element.clientHeight, scrollHeight: element.scrollHeight }));
  expect(dimensions.scrollHeight).toBe(dimensions.height);
  await tabs.evaluate(element => { element.scrollTop = 100; });
  expect(await tabs.evaluate(element => element.scrollTop)).toBe(0);
  const buttons = tabs.getByRole("button");
  await buttons.first().focus();
  for (let i = 1; i < await buttons.count(); i += 1) await page.keyboard.press("Tab");
  const last = buttons.last();
  await expect(last).toBeFocused();
  expect(await tabs.evaluate(element => element.scrollTop)).toBe(0);
  if (width === 390) expect(await tabs.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/admin\/companies$/);
  await tabs.screenshot({ path: info.outputPath(`admin-tabs-${width}.png`) });
});

test("admin opens straight on the product tabs, with no second navigation", async ({ page }, testInfo) => {
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await mockAdmin(page);
  await page.goto("/admin");
  const tabs = page.locator(".admin-tabs");
  await expect(tabs.getByRole("button", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".control-sidebar")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("admin-desktop.png"), fullPage: true });
  await tabs.getByRole("button", { name: "Audience" }).click();
  await expect(page).toHaveURL(/\/admin\/audience$/);
  await tabs.getByRole("button", { name: "AI analysis" }).click();
  await expect(page).toHaveURL(/[/]admin[/]analysis$/);
  await expect(page.getByText("Sector analysis monitoring")).toHaveCount(0);
  await tabs.getByRole("button", { name: "System" }).click();
  await expect(page).toHaveURL(/\/admin\/companies$/);
  const subtabs = page.locator(".admin-subtabs");
  for (const gone of ["Data quality", "Data", "Audit", "Statements", "Rules", "Source"]) await expect(subtabs.getByRole("button", { name: gone, exact: true })).toHaveCount(0);
  await subtabs.getByRole("button", { name: "Collectors" }).click();
  await expect(page).toHaveURL(/\/admin\/streams$/);
  expect(failures).toEqual([]);
});

test("links to removed admin screens land on the overview", async ({ page }) => {
  await mockAdmin(page);
  for (const old of ["/admin/documents", "/admin/audit", "/admin/access", "/admin/product-overview", "/admin/findings", "/admin/quality", "/admin/intake", "/admin/rules", "/admin/source", "/admin/sector-analysis"]) {
    await page.goto(old);
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.locator(".admin-tabs").getByRole("button", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  }
});

test("the panel fits a phone without sideways scrolling", async ({ page }, testInfo) => {
  await mockAdmin(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/system");
  await expect(page).toHaveURL(/\/admin\/companies$/);
  await expect(page.locator(".admin-subtabs")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("admin-phone.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

const AUDIENCE = {
  ok: true, days: 30,
  daily: [
    { day: "2026-10-08", visitors: 41, sessions: 52, pageviews: 140, new_visitors: 30, bounce_rate: 0.5, avg_seconds: 40, top_channel: { name: "direct", sessions: 30 }, top_site: null },
    { day: "2026-10-09", visitors: 73, sessions: 90, pageviews: 260, new_visitors: 40, bounce_rate: 0.42, avg_seconds: 80, top_channel: { name: "telegram", sessions: 35 }, top_site: { name: "org.telegram.messenger", sessions: 20 } },
  ],
  totals: { visitors: 96, sessions: 142, pageviews: 400, new_visitors: 70, returning_visitors: 26, pages_per_session: 2.8, avg_session_seconds: 95, bounce_rate: 0.46, engaged_session_seconds: 74 },
  referrers: [{ host: "(direct)", sessions: 60, kind: "direct" }, { host: "google.com", sessions: 30, kind: "search" }],
  channels: [{ channel: "direct", sessions: 60, bounce_rate: 0.5, avg_seconds: 50 }, { channel: "telegram", sessions: 45, bounce_rate: 0.31, avg_seconds: 112 }, { channel: "search", sessions: 30, bounce_rate: 0.62, avg_seconds: 21 }],
  sites: [
    { host: "finactive.uz", channel: "referral", sessions: 14, bounce_rate: 0.29, avg_seconds: 88, pages: [{ path: "/news/2026/10/09/uztl", sessions: 6 }] },
    { host: "google.com", channel: "search", sessions: 30, bounce_rate: 0.62, avg_seconds: 21, pages: [] },
    { host: "org.telegram.messenger", channel: "telegram", sessions: 5, bounce_rate: 0.4, avg_seconds: 60, pages: [] },
  ],
  campaigns: [{ source: "telegram", medium: null, campaign: "launch-oct", sessions: 40, bounce_rate: 0.3, avg_seconds: 120 }],
  landings: [{ path: "/market", view: "market", sessions: 80, bounce_rate: 0.4, avg_seconds: 60 }, { path: "/company/UZTL", view: "company", sessions: 20, bounce_rate: 0.2, avg_seconds: 150 }],
  countries: [{ name: "UZ", visitors: 80 }, { name: "RU", visitors: 9 }, { name: "(unknown)", visitors: 7 }],
  cities: [{ name: "Tashkent", country: "UZ", visitors: 60 }, { name: "Samarkand", country: "UZ", visitors: 12 }],
  devices: [{ name: "mobile", visitors: 70 }], screens: [{ name: "380–419", visitors: 50 }], languages: [{ name: "ru", visitors: 80 }], browsers: [{ name: "Chrome", visitors: 60 }], os: [],
  journey: [{ key: "visited", count: 96 }, { key: "security", count: 40 }, { key: "signed_in", count: 9 }, { key: "analysed", count: 4 }],
  quality: { visitors: 96, networks: 81, team_excluded: 3, crowded_networks: [{ network: "a1b2c3", visitors: 6, clients: 2, city: "Tashkent", country: "UZ" }] },
};
const ENGAGEMENT = {
  ok: true, days: 30, views: [{ view: "market", pageviews: 200, visitors: 80 }], tickers: [], news: [], events: [],
  reading: [{ view: "company", measured: 40, avg_seconds: 96, avg_scroll: 71, quick_share: 0.18 }, { view: "market", measured: 150, avg_seconds: 34, avg_scroll: 40, quick_share: 0.44 }],
  exits: [{ path: "/market", view: "market", exits: 70, exit_rate: 0.35 }],
};

for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]]) {
  test(`audience and engagement show sources, places, journey and reading on ${label}`, async ({ page }, testInfo) => {
    await mockAdmin(page);
    await page.route("**/api/admin/metrics/audience*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(AUDIENCE) }));
    await page.route("**/api/admin/metrics/engagement*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(ENGAGEMENT) }));
    await page.setViewportSize(size);
    await page.goto("/admin/audience");
    await expect(page.locator(".admin-hbar-name", { hasText: "Telegram" }).first()).toBeVisible();
    await expect(page.getByText("telegram · launch-oct")).toBeVisible();
    await expect(page.getByText("Tashkent, Uzbekistan", { exact: true })).toBeVisible();
    await expect(page.getByText("Ran an AI analysis")).toBeVisible();
    await expect(page.getByText("network a1b2c3 · Tashkent, Uzbekistan")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`audience-${label}.png`), fullPage: true });

    const sites = page.locator("#admin-referring-sites");
    await expect(sites.getByText("/news/2026/10/09/uztl · 6")).toBeVisible();
    await expect(sites.getByText("Telegram app (Android)")).toBeVisible();
    await expect(sites.getByRole("link")).toHaveCount(0);
    await sites.getByRole("button", { name: "Other sites" }).click();
    await expect(sites.getByText("google.com")).toHaveCount(0);
    await expect(sites.getByText("finactive.uz", { exact: true })).toBeVisible();
    // a channel in «Каналы» opens its own sites; one without sites is not a link
    await page.locator(".admin-hbars").first().getByRole("button", { name: "Search engines" }).click();
    await expect(sites.getByText("google.com")).toBeVisible();
    await expect(sites.getByText("finactive.uz", { exact: true })).toHaveCount(0);
    await expect(page.locator(".admin-hbars").first().getByRole("button", { name: "Direct" })).toHaveCount(0);
    await sites.screenshot({ path: testInfo.outputPath(`sites-${label}.png`) });

    await page.getByRole("button", { name: "Don't count this browser" }).click();
    expect(await page.evaluate(() => localStorage.getItem("uz_track_internal"))).toBe("1");
    await expect(page.getByRole("button", { name: /not counted/ })).toBeVisible();

    await page.goto("/admin/engagement");
    await expect(page.getByText("How long they read, and where they give up")).toBeVisible();
    await expect(page.getByRole("cell", { name: "1m 36s" })).toBeVisible();
    await expect(page.getByText("Exit pages")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`engagement-${label}.png`), fullPage: true });
  });
}

test("a day opens its own report, from the table or the chart, and the range comes back", async ({ page }, testInfo) => {
  const asked = [];
  await mockAdmin(page);
  await page.route("**/api/admin/metrics/audience*", (route) => {
    const url = new URL(route.request().url());
    asked.push(url.searchParams.get("day"));
    const day = url.searchParams.get("day");
    const body = day
      ? { ...AUDIENCE, day, daily: [AUDIENCE.daily[1]], hourly: Array.from({ length: 24 }, (_, hour) => ({ hour, visitors: hour === 21 ? 9 : hour % 5, pageviews: hour })) }
      : { ...AUDIENCE, day: null, hourly: [] };
    return route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/admin/audience");
  await expect(page.getByRole("heading", { name: "Day by day" })).toBeVisible();
  await expect(page.getByRole("row", { name: /09\.10.*73.*40.*Telegram · Telegram app \(Android\)/ })).toBeVisible();
  await page.getByRole("button", { name: "09.10", exact: true }).click();
  await expect(page.getByText("Report for 09.10.2026")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Visitors by hour" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Day by day" })).toHaveCount(0);
  expect(asked.at(-1)).toBe("2026-10-09");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("day-report.png"), fullPage: true });

  await page.getByRole("button", { name: /back to 30 days/ }).click();
  await expect(page.getByRole("heading", { name: "Visitors by day" })).toBeVisible();
  expect(asked.at(-1)).toBeNull();
  // a bar in the chart is a door to its day too
  await page.locator(".admin-bars .bar.pickable").first().click();
  await expect(page.getByText("Report for 08.10.2026")).toBeVisible();
  // and the date field picks any day
  await page.getByLabel("Pick a day").fill("2026-10-01");
  await expect(page.getByText("Report for 01.10.2026")).toBeVisible();
  expect(asked.at(-1)).toBe("2026-10-01");
});

test("terminal admin exposes versioned templates and private valuation scenarios", async({page})=>{
  await mockAdmin(page);
  await page.route('**/api/admin/terminal/templates',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,version:'nsbu-core-2.5',assignments:[{ticker:'AGBA',selected_template:'bank',reason_code:'filing_form'}],formulas:[{code:'P1',name_ru:'Рентабельность капитала',numerators:['form2:c270'],denominators:['form1:c480']}],valuation:{values:{key_rate:14,default_spread:3.06,equity_premium:8.89,growth:9.8},as_of:'2026-10-15',version:'reference'}})}));
  await page.goto('/admin/terminal');
  await page.getByRole('button',{name:'Templates',exact:true}).click();
  await expect(page.getByText('AGBA',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Create draft',exact:true})).toBeVisible();
  await expect(page.getByLabel('Verification code, if required')).toHaveCount(0);
  await page.getByRole('button',{name:'FV',exact:true}).click();
  await expect(page.getByLabel('Policy rate, %')).toHaveValue('14');
});

const PRODUCT = {
  ok: true, days: 7, period: { start: '2026-10-23', end: '2026-10-29', previous_start: '2026-10-16', previous_end: '2026-10-22' },
  totals: { visitors: 51, sessions: 55, engaged_sessions: 38, registrations: 3 },
  coverage: { history_since: '2026-10-01', previous_complete: true, measured_sessions: 20, total_sessions: 55, interaction_since: '2026-10-28' },
  sources: [{ source: 'telegram', channel: 'telegram', campaign: 'uztl-october', medium: 'social', sessions: 25, visitors: 23, engaged_sessions: 18, registrations: 2, registration_rate: 0.08 }],
  companies: [{ ticker: 'UZTL', visitors: 37, previous_visitors: 20, change_pct: 85, returning_visitors: 8, pageviews: 53 }],
  features: [{ feature: 'financials', measurement: 'interaction', users: 12, sessions: 14, actions: 19, repeat_users: 2, adoption_rate: 0.7 }, { feature: 'chart', measurement: 'interaction', users: 0, sessions: 0, actions: 0, repeat_users: 0, adoption_rate: 0 }, { feature: 'news', measurement: 'pageview', users: 8, sessions: 9, actions: 14, repeat_users: 1, adoption_rate: 9 / 55 }],
};

for (const width of [1440, 390]) {
  test(`product analytics connects sources, company trends and measured feature usage at ${width}px`, async ({ page }, testInfo) => {
    await mockAdmin(page);
    if (width === 390) await page.addInitScript(() => localStorage.setItem('uz_stock_analyzer_theme', 'light'));
    const asked = [];
    await page.route('**/api/admin/metrics/product*', route => {
      const days = new URL(route.request().url()).searchParams.get('days');
      asked.push(days);
      return route.fulfill({ json: { ...PRODUCT, days: Number(days) } });
    });
    await page.setViewportSize({ width, height: 960 });
    await page.goto('/admin');
    await page.locator('.admin-tabs').getByRole('button', { name: 'Product analytics', exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/product$/);
    await expect(page.getByRole('heading', { name: 'Source performance' })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'uztl-october' })).toContainText('25');
    await expect(page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'UZTL', exact: true }) })).toContainText('+85%');
    await expect(page.getByText('20 of 55 sessions', { exact: false })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'Financial statements' })).toContainText('70%');
    await expect(page.getByText('Complete days · Tashkent', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: '30 days', exact: true }).click();
    await expect.poll(() => asked.at(-1)).toBe('30');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`product-${width}.png`), fullPage: true });
  });
}

test('product analytics distinguishes unavailable tracking and handles failed reloads', async ({ page }) => {
  await mockAdmin(page);
  let fail = false;
  await page.route('**/api/admin/metrics/product*', route => fail
    ? route.fulfill({ status: 503, json: { detail: 'Unavailable' } })
    : route.fulfill({ json: { ...PRODUCT, coverage: { ...PRODUCT.coverage, measured_sessions: 0, previous_complete: false, interaction_since: null }, features: [{ feature: 'financials', measurement: 'interaction', users: null, sessions: null, actions: null, repeat_users: null, adoption_rate: null }] } }));
  await page.goto('/admin/product');
  await expect(page.getByText('No interaction measurements in this period.', { exact: true })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Financial statements' })).toContainText('—');
  await expect(page.getByText('Previous period has incomplete history.', { exact: true })).toBeVisible();
  fail = true;
  await page.getByRole('button', { name: '30 days', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Could not load product analytics');
  await expect(page.getByText('uztl-october')).toHaveCount(0);
  fail = false;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByText('uztl-october')).toBeVisible();
});

const JOURNEYS = {
  ok: true, days: 7, through: 300, next_before: null,
  totals: { sessions: 2, clicks: 5, pageviews: 3 }, coverage: { click_sessions: 1 },
  controls: [{ control_id: 'company_tab', control_value: 'financials', clicks: 3, sessions: 1, visitors: 1, repeated_sessions: 1 }],
  last_actions: [{ kind: 'click', control_id: 'company_tab', control_value: 'financials', path: '/company/UZTL', sessions: 1 }],
  sessions: [
    { id: 101, started: '2026-10-30T06:00:00Z', last_seen: '2026-10-30T06:02:00Z', source: 'telegram', pageviews: 2, clicks: 5, measured: true, last_path: '/company/UZTL' },
    { id: 90, started: '2026-10-29T06:00:00Z', last_seen: '2026-10-29T06:01:00Z', source: 'direct', pageviews: 1, clicks: 0, measured: false, last_path: '/market' },
  ],
};
const JOURNEY = { ok: true, through: 300, session: JOURNEYS.sessions[0], next_after: null, events: [
  { id: 101, at: '2026-10-30T06:00:00Z', kind: 'pageview', path: '/market', ticker: null },
  { id: 102, at: '2026-10-30T06:00:30Z', kind: 'pageview', path: '/company/UZTL', ticker: 'UZTL' },
  { id: 103, at: '2026-10-30T06:01:00Z', kind: 'click', path: '/company/UZTL', ticker: 'UZTL', control_id: 'company_tab', control_value: 'financials' },
] };
for (const width of [1440, 390]) {
  test(`click reports and anonymous session timelines work at ${width}px`, async ({ page }, testInfo) => {
    await mockAdmin(page);
    if (width === 390) await page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_theme", "light"));
    await page.route('**/api/admin/metrics/product*', r => r.fulfill({ json: PRODUCT }));
    await page.route('**/api/admin/metrics/journeys*', r => r.fulfill({ json: JOURNEYS }));
    await page.route('**/api/admin/metrics/journeys/*', r => r.fulfill({ json: JOURNEY }));
    await page.setViewportSize({ width, height: 960 });
    await page.goto('/admin/product');
    await page.getByRole('button', { name: 'Clicks and journeys', exact: true }).click();
    const selectedColor = await page.getByRole('button', { name: 'Clicks and journeys', exact: true }).evaluate(el => getComputedStyle(el).backgroundColor);
    expect(selectedColor).not.toBe(await page.getByRole('button', { name: 'Performance', exact: true }).evaluate(el => getComputedStyle(el).backgroundColor));
    await expect(page.getByRole('heading', { name: 'Control usage' })).toBeVisible();
    await expect(page.getByText('Including today · Tashkent')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Visit 101', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Visit 101', exact: true }).click();
    const timeline = page.getByRole('region', { name: 'Visit timeline' });
    await expect(timeline).toContainText('/market');
    await expect(timeline).toContainText('UZTL');
    await expect(timeline).toContainText('Financials');
    await expect(page.getByText('Click tracking unavailable', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`journeys-${width}.png`), fullPage: true });
  });
}

test('session details clear on failure and retry without showing the previous visitor', async ({ page }) => {
  await mockAdmin(page);
  await page.route('**/api/admin/metrics/product*', r => r.fulfill({ json: PRODUCT }));
  await page.route('**/api/admin/metrics/journeys*', r => r.fulfill({ json: JOURNEYS }));
  let fail = false;
  await page.route('**/api/admin/metrics/journeys/*', r => fail ? r.fulfill({ status: 503, json: {} }) : r.fulfill({ json: JOURNEY }));
  await page.goto('/admin/product');
  await page.getByRole('button', { name: 'Clicks and journeys', exact: true }).click();
  await page.getByRole('button', { name: 'Visit 101', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Visit timeline' })).toContainText('Financials');
  fail = true;
  await page.getByRole('button', { name: 'Visit 90', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Visit timeline' })).not.toContainText('Financials');
  await expect(page.getByRole('alert')).toContainText('Could not load this visit');
  fail = false;
  await page.getByRole('button', { name: 'Retry visit' }).click();
  await expect(page.getByRole('region', { name: 'Visit timeline' })).toContainText('Financials');
});

const RETENTION = {
  cohort_period: { start: '2026-10-18', end: '2026-10-24' }, observed_through: '2026-10-31',
  eligible_visitors: 4, returned_visitors: 2, return_rate: .5, pending_visitors: 3,
  next_ready_date: '2026-11-02', history_since: '2026-10-01', history_complete: true,
  cohorts: [
    { day: '2026-10-24', visitors: 3, returned: 2, return_rate: .6667 },
    { day: '2026-10-23', visitors: 0, returned: 0, return_rate: null },
    { day: '2026-10-22', visitors: 1, returned: 0, return_rate: 0 },
  ],
};
for (const width of [1440, 390]) {
  test(`seven-day return shows mature cohorts and counts at ${width}px`, async ({ page }, testInfo) => {
    await mockAdmin(page);
    if (width === 390) await page.addInitScript(() => localStorage.setItem('uz_stock_analyzer_theme', 'light'));
    await page.setViewportSize({ width, height: 960 });
    const asked = [];
    await page.route('**/api/admin/metrics/product*', route => {
      const days = new URL(route.request().url()).searchParams.get('days');
      asked.push(days);
      return route.fulfill({ json: { ...PRODUCT, retention: { ...RETENTION,
        cohort_period: { ...RETENTION.cohort_period, start: days === '30' ? '2026-09-25' : '2026-10-18' },
      } } });
    });
    await page.goto('/admin/product');
    const report = page.getByRole('region', { name: '7-day return rate', exact: true });
    await expect(report.getByText('50%', { exact: true })).toBeVisible();
    await expect(report).toContainText('2 of 4 activated visitors returned');
    await expect(report).toContainText('3 visitors still in their return window');
    await expect(report).toContainText('2026-10-18 — 2026-10-24');
    await expect(report).toContainText('Days 1–7');
    const cohorts = page.getByRole('region', { name: 'Activation cohorts' });
    await expect(cohorts.getByRole('row').filter({ hasText: '2026-10-24' })).toContainText('66,7%');
    await expect(cohorts.getByRole('row').filter({ hasText: '2026-10-23' })).toContainText('—');
    await expect(cohorts.getByRole('row').filter({ hasText: '2026-10-22' })).toContainText('0%');
    await page.getByRole('button', { name: '30 days', exact: true }).click();
    await expect.poll(() => asked.at(-1)).toBe('30');
    await expect(report).toContainText('2026-09-25 — 2026-10-24');
    await expect(report.getByText('50%', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await report.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`retention-${width}.png`), fullPage: true });
  });
}

test('return rate shows waiting instead of zero and clears stale data on failure', async ({ page }) => {
  await mockAdmin(page);
  let fail = false;
  await page.route('**/api/admin/metrics/product*', route => fail ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: {
    ...PRODUCT, retention: { ...RETENTION, eligible_visitors: 0, returned_visitors: 0, return_rate: null, history_complete: false, cohorts: [] },
  } }));
  await page.goto('/admin/product');
  const report = page.getByRole('region', { name: '7-day return rate', exact: true });
  await expect(report).toContainText('Waiting for complete return windows');
  await expect(report).toContainText('2026-11-02');
  await expect(report.getByText('0%', { exact: true })).toHaveCount(0);
  fail = true;
  await page.getByRole('button', { name: '30 days', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Could not load product analytics');
  await expect(report).toHaveCount(0);
  fail = false;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(report).toContainText('Waiting for complete return windows');
});

for (const width of [1440, 390]) test(`editor copies a complete edited Telegram post at ${width}px`, async ({ page, context }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await mockAdmin(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const link = "https://uzstock.uz/uz/news/42?utm_source=telegram&utm_campaign=news-42";
  const text = "Dividend taklif qilindi\n\nKengash qarori.\n\nUZStock’da o‘qing\n" + link;
  await page.route("**/api/admin/marketing", route => route.fulfill({ json: { items: [{
    id: 42, source: "OpenInfo", url: "https://openinfo.uz/fact/42", excerpt: "Предложено 100 сумов.",
    ru: { text: "Предложение совета", reason: "Для акционеров" }, uz: { text, reason: "Aksiyadorlar uchun" }
  }] } }));
  await page.goto("/admin");
  await page.getByRole("button", { name: "AI marketer" }).click();
  await expect(page).toHaveURL(/\/admin\/marketing$/);
  await page.getByRole("button", { name: "O‘zbekcha" }).click();
  const draft = page.getByRole("textbox", { name: "Telegram post" });
  await expect(draft).toHaveValue(text);
  await expect(page.getByRole("link", { name: "OpenInfo" })).toHaveAttribute("href", "https://openinfo.uz/fact/42");
  await expect(page.getByText("Предложено 100 сумов.")).toBeVisible();
  await draft.fill(text.replace("Kengash qarori.", "Kengash taklifi."));
  await page.getByRole("button", { name: "Русский" }).click();
  await expect(draft).toHaveValue("Предложение совета");
  await page.getByRole("button", { name: "O‘zbekcha" }).click();
  await page.getByRole("button", { name: "Copy for Telegram" }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.replace(/\r\n/g, "\n")).toBe(text.replace("Kengash qarori.", "Kengash taklifi."));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.locator(".marketing-desk").screenshot({ path: info.outputPath(`marketing-${width}.png`), animations: "disabled" });
});

test("marketer shows session movers and approves an evidence-based weekly promotion", async ({ page }) => {
  await mockAdmin(page);
  let state="suggested";
  const idea={status:state,week:"2026-11-16",until:"2026-11-16",since:"2026-11-09",language:"en",
    goal:"Help quote readers compare sectors",evidence:{source:"/market",target:"/heatmap",visits:21,reached:3},
    plan:{channel:"Telegram",audience:"Quote readers",destination:"/heatmap",schedule:["Monday: compare sectors."]}};
  await page.route("**/api/admin/marketing/weekly-idea",route=>route.fulfill({json:{...idea,status:state}}));
  await page.route("**/api/admin/marketing/weekly-idea/*/approve",route=>{state="approved";return route.fulfill({json:{...idea,status:state}});});
  const edition={text:"NGQS +20% · 2026-11-17",reason:"Previous close"};
  await page.route("**/api/admin/marketing",route=>route.fulfill({json:{items:[{id:-2,title:"UZINP −17,24%",ru:{...edition,text:"UZINP −17,24%"},uz:edition}, {id:-1,title:"NGQS +20%",ticker:"NGQS",published_at:"2026-11-17",ru:edition,uz:edition,source:"UZStock",url:"https://uzstock.uz/market"}]}}));
  await page.goto("/admin/marketing");
  await expect(page.getByRole("heading",{name:"Stock movers"})).toBeVisible();
  await page.getByRole("button",{name:"NGQS +20%"}).click();
  const editor=page.getByLabel("Telegram post");
  await expect(editor).toHaveValue(/NGQS \+20%/);
  await editor.fill("My working copy of NGQS");
  await page.getByRole("button",{name:"UZINP −17,24%"}).click();
  await expect(editor).toHaveValue(/UZINP/);
  await page.getByRole("button",{name:"NGQS +20%"}).click();
  await expect(editor).toHaveValue("My working copy of NGQS");
  const panel=page.getByRole("region",{name:"What to promote this week"});
  await expect(panel).toContainText("3 of 21");
  await expect(panel).toContainText("/heatmap");
  await panel.getByRole("button",{name:"Approve suggestion"}).click();
  await expect(panel).toContainText("Approved");
  await page.reload();
  await expect(panel).toContainText("Approved");
});
