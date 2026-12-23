import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

const REPORT = JSON.parse(readFileSync(new URL("../tests/fixtures/sector_ui_report.json", import.meta.url), "utf8"));

for (const width of [1440, 390]) test(`published report link preserves IFRS scope language period and version at ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await api(page);
  const requested = [];
  const linked = { ...PUBLIC_REPORT, standard: 'ifrs', scope: 'consolidated', language: 'uz', version: 'published-ifrs-uz', period: '2026Q2' };
  await page.route('**/api/v1/issuers/*/ai-report**', route => {
    const params = new URL(route.request().url()).searchParams;
    requested.push(Object.fromEntries(params));
    return route.fulfill({ json: params.get('summary') === 'true' ? { ...linked, deferred_full_report: true } : linked });
  });
  const query = 'report=ai&report_standard=ifrs&report_scope=consolidated&report_period=2026Q2&report_lang=uz&report_version=published-ifrs-uz';
  await page.goto('/uz/company/UZMK?' + query);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expect(requested).toHaveLength(2);
  for (const item of requested) expect(item).toMatchObject({ standard: 'ifrs', scope: 'consolidated', period: '2026Q2', lang: 'uz', version: 'published-ifrs-uz' });
  await dialog.getByRole('button', { name: 'Hisobotni ulashish' }).click();
  const link = await dialog.getByRole('link', { name: /Telegram/ }).getAttribute('href');
  const shared = new URL(new URL(link).searchParams.get('url'));
  expect(shared.pathname).toBe('/uz/company/UZMK');
  expect(Object.fromEntries(shared.searchParams)).toEqual(Object.fromEntries(new URLSearchParams(query)));
  await page.screenshot({ path: info.outputPath(`pinned-report-${width}.png`) });
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByTestId('company-insight-card').getByRole('button').click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

for (const width of [1440, 390]) test(`a replaced pinned publication shows its failure without opening another report at ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await api(page);
  await page.route('**/api/v1/issuers/*/ai-report**', route => new URL(route.request().url()).searchParams.has('version')
    ? route.fulfill({ status: 409, json: { detail: { code: 'REPORT_VERSION_CHANGED' } } })
    : route.fulfill({ json: PUBLIC_REPORT }));
  await page.goto('/company/UZMK?report=ai&report_standard=nsbu&report_scope=separate&report_period=2026Q2&report_lang=ru&report_version=old');
  await expect(page.getByTestId('company-insight-card')).toContainText('Опубликованный разбор изменился');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath(`report-version-changed-${width}.png`), fullPage: true });
  await page.getByTestId('company-insight-card').getByRole('link', { name: 'Открыть страницу компании' }).click();
  await expect(page).toHaveURL(/\/company\/UZMK$/);
  await page.getByTestId('company-insight-card').getByRole('button', { name: 'Открыть полный анализ' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
const PUBLIC_REPORT = {
  ...REPORT,
  ratios: (REPORT.ratios || []).filter((item) => !["current_ratio", "quick_ratio"].includes(item.metric_code)),
  monitoring_points: [
    { id: "operating-income", metric_code: "operating_income", label: "Прибыль основной деятельности", current_baseline: { value: 373505355, period: "2026Q2" }, improvement_signal: "рост в сопоставимом периоде", risk_signal: "повторное снижение", required_disclosure: "форма 2 и объяснение изменения" },
    { id: "cash", metric_code: "cash", label: "Денежные средства", current_baseline: { value: 1181472863, period: "2026Q2" }, improvement_signal: "рост без опережающего роста обязательств", risk_signal: "снижение при росте обязательств", required_disclosure: "форма 1 и ограничения на денежные средства" },
  ],
  verification_summary: {
    checked: ["исходный документ и период", "формулы и входы применимых коэффициентов"],
    missing: [],
    cannot_assess: ["устойчивость результата без следующего сопоставимого отчёта"],
  },
};
const SEC = { ticker: "UZMK", name: "Узметкомбинат", type: "stock", isin: "QA-UZMK", last_price: 4000, sector: "manufacturing" };

test('full report separates additional ratios and formats book value and EPS as money',async({page})=>{
  await api(page,{...PUBLIC_REPORT,ratios:[
    {metric_code:'book_value',method_id:'investor:book',name_ru:'Балансовая стоимость капитала',value:500,unit:'UZS_thousand',formula:'total_equity'},
    {metric_code:'eps_basic',method_id:'investor:eps',name_ru:'Базовая прибыль на акцию (EPS)',value:42,unit:'UZS_per_share',formula:'profit_ordinary / weighted_average_shares'},
  ],additional_ratios:[{metric_code:'P7',method_id:'additional:P7',value:12,unit:'percent'}]});
  await page.goto('/company/UZMK');
  await page.getByTestId('company-insight-card').getByRole('button',{name:'Открыть полный анализ'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByText('Финансовые коэффициенты',{exact:true}).click();
  await expect(dialog.getByTestId('verified-ratio-book_value')).toContainText('500 тыс. UZS');
  await expect(dialog.getByTestId('verified-ratio-eps_basic')).toContainText('42 UZS/акция');
  await expect(dialog.getByTestId('verified-ratio-P7')).not.toBeVisible();
  await dialog.getByText('Дополнительные показатели',{exact:true}).click();
  await expect(dialog.getByTestId('verified-ratio-P7')).toBeVisible();
});

async function api(page, report = PUBLIC_REPORT, admin = false) {
  await page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_token", "local-qa-token"));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path.endsWith("/ai-report")) return json(report);
    if (path === "/api/securities") return json({ ok: true, securities: { UZMK: SEC } });
    if (path.endsWith("/info")) return json({ ok: true, security: SEC });
    if (path === "/api/companies") return json({ companies: [{ ticker: "UZMK", company_name: SEC.name }] });
    if (path === "/api/market/stocks") return json({ stocks: [SEC] });
    if (path === "/api/market/financials") return json({ ok: true, financials: {} });
    if (path === "/api/market/ratios") return json({ ok: true, ratios: {} });
    if (path === "/api/auth/me") return json({ user: { id: 1, email: "qa@example.org", is_admin: admin, pro_access: true } });
    if (path === "/api/notifications") return json({ count: 0, notifications: [] });
    if (path === "/api/admin/sector-analysis") return json({
      ok: true, role: "administrator", capabilities: ["read", "retry", "activate", "rollback"], counts: { available: 1 }, regression: { status: "passed", checks: [{ code: "P1", status: "passed" }] },
      runs: [{ version: REPORT.version, ticker: "UZMK", language: "ru", standard: "nsbu", period: REPORT.period, status: "available" }],
      jobs: [], audit: [], overrides: [],
    });
    if (path === "/api/admin/sector-analysis/runs/" + REPORT.version) return json(REPORT);
    return json({ ok: true, items: [], points: [], series: {}, reports: [], periods: [], rules: [], findings: [], users: [] });
  });
}

test('a verified issuer P/E TTM replaces the empty EPS card', async ({page})=>{
  await api(page,{...PUBLIC_REPORT,ratios:[
    {metric_code:'eps_basic',method_id:'eps',name_ru:'EPS',value:null,missing_inputs:['profit_ordinary','weighted_average_shares']},
    {metric_code:'issuer_pe_ttm',method_id:'pe',name_ru:'P/E TTM эмитента',value:4.84,unit:'ratio',
      verification_status:'verified',meaning_ru:'Общая капитализация / чистая прибыль за последние 12 месяцев.'},
  ]});
  await page.goto('/company/UZMK?report=ai');
  const dialog=page.getByRole('dialog');
  await dialog.getByText('Финансовые коэффициенты',{exact:true}).click();
  const pe=dialog.getByTestId('verified-ratio-issuer_pe_ttm');
  await expect(pe).toContainText('4,84 ×');
  await expect(pe).toContainText('чистая прибыль за последние 12 месяцев');
  await expect(dialog.getByTestId('verified-ratio-eps_basic')).toHaveCount(0);
});

test('missing separate EPS links the dated consolidated HMKB figure', async ({page})=>{
  const url='https://openinfo.uz/media/msfo/ba173c49-969f-48b2-8657-64d386332c52.pdf';
  await api(page,{...PUBLIC_REPORT,issuer:{...PUBLIC_REPORT.issuer,ticker:'HMKB'},ratios:[
    {metric_code:'eps_basic',method_id:'eps',name_ru:'EPS',value:null,unit:'UZS_per_share',
     other_filing:{standard:'ifrs',scope:'consolidated',period:'2025',value:14.22,unit:'UZS_per_share',source_url:url,page:48}}]});
  await page.goto('/company/HMKB?report=ai');
  const dialog=page.getByRole('dialog');
  await dialog.getByText('Финансовые коэффициенты',{exact:true}).click();
  const row=dialog.getByTestId('verified-ratio-eps_basic');
  await expect(row.locator('.verified-ratio-value')).toHaveText('—');
  const link=row.getByRole('link',{name:/МСФО.*2025.*14,22/});
  await expect(link).toContainText(/консолидирован/i);
  await expect(link).toHaveAttribute('href',url+'#page=48');
});

test("sector report opens from the company card and exposes sourced formulas", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await api(page);
  await page.goto("/company/UZMK");
  const details = page.getByTestId("company-insight-card").getByRole("button", { name: "Открыть полный анализ" });
  // The card is the analysis's own headline and verdict, as the server wrote them.
  const card = page.getByTestId("company-insight-card");
  await expect(card.locator(".company-insight-card-copy p").first()).toHaveText(REPORT.headline);
  await expect(card.locator(".company-insight-verdict")).toHaveText(REPORT.verdict_line);
  await expect(card).toContainText("Вердикт: смешанно — выручка растёт, но маржа снижается.");
  await expect(card).not.toContainText(/тыс\. сум|Картина смешанная/);
  await details.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("verified-report")).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Главное", exact: true })).toBeVisible();
  const points = dialog.locator(".company-insight-report-section.is-list li");
  expect(await points.count()).toBeGreaterThanOrEqual(3);
  expect(await points.count()).toBeLessThanOrEqual(5);
  await expect(dialog.locator(".company-insight-report-section.is-footnote em")).toContainText("Причины изменений можно подтвердить только примечаниями к отчётности.");
  await expect(dialog.locator(".company-insight-report-copy")).not.toContainText(/тыс\. сум|Аналитический профиль|Точную операционную причину/);
  await page.waitForTimeout(300);
  const drawerBox = await dialog.boundingBox();
  const viewport = page.viewportSize();
  expect(drawerBox).not.toBeNull();
  expect(Math.abs(drawerBox.x + drawerBox.width - viewport.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(drawerBox.height - viewport.height)).toBeLessThanOrEqual(1);
  expect(drawerBox.width).toBeLessThan(viewport.width * 0.55);
  await dialog.getByText("Финансовые коэффициенты", { exact: true }).click();
  await expect(dialog.getByText("Доходность активов на конец периода (P1)", { exact: true })).toBeVisible();
  await expect(dialog.getByText("2,14%", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Чистая прибыль на каждые 100 сум активов на конец периода", { exact: true })).toBeVisible();
  const roa = dialog.getByTestId("verified-ratio-P1");
  await expect(roa.getByText(/form2:c270/)).not.toBeVisible();
  await roa.getByText("Как рассчитано", { exact: true }).click();
  await expect(roa.getByText(/form2:c270/)).toBeVisible();
  await expect(dialog.getByText(/quick_ratio:/)).toHaveCount(0);
  // Risks and caveats live in the analysis itself; the panels that repeated
  // them in other words are not shown on the company page.
  await expect(dialog.locator(".verified-issues")).toHaveCount(0);
  await expect(dialog.getByText(/^Проверено:/)).toHaveCount(0);
  await dialog.locator(".verified-block").last().scrollIntoViewIfNeeded();
  await page.screenshot({ path: "audit/sector-v2.3/report-monitoring.png" });
  await dialog.getByText("Финансовый результат", { exact: true }).click();
  await expect(dialog.locator("table").first()).toContainText("315");
  await expect(dialog.getByRole("link", { name: "form2:c270" })).toHaveAttribute("href", REPORT.sources[0].url);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(details).toBeFocused();
  expect(errors).toEqual([]);
});

test("company page defers the full analysis until the reader opens it", async ({ page }) => {
  await api(page);
  let summaryCalls = 0;
  let fullCalls = 0;
  const requested = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) requested.push(`${url.pathname}${url.search}`);
  });
  await page.route("**/api/v1/issuers/*/ai-report**", (route) => {
    const url = new URL(route.request().url());
    const isSummary = url.searchParams.get("summary") === "true";
    if (isSummary) summaryCalls += 1;
    else fullCalls += 1;
    const body = isSummary ? {
      ok: true,
      issuer: PUBLIC_REPORT.issuer,
      standard: "nsbu",
      period: PUBLIC_REPORT.period,
      status: "available",
      content_status: "complete",
      headline: "Компания сохраняет прибыльность, а выручка продолжает расти.",
      headline_tone: "positive",
      card_text: "Компания сохраняет прибыльность, а выручка продолжает расти.",
      short_summary: "Компания сохраняет прибыльность, а выручка продолжает расти.",
      deferred_full_report: true,
    } : PUBLIC_REPORT;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });

  await page.goto("/company/UZMK");
  const card = page.getByTestId("company-insight-card");
  await expect(card).toContainText("Компания сохраняет прибыльность");
  expect(summaryCalls).toBe(1);
  expect(fullCalls).toBe(0);
  expect(requested.filter((path) => path.startsWith("/api/company/UZMK/metrics"))).toHaveLength(1);
  expect(requested.some((path) => path.startsWith("/api/intraday/UZMK"))).toBe(false);
  expect(requested.some((path) => path.startsWith("/api/catalog/company/UZMK/reports"))).toBe(false);
  expect(requested.some((path) => path.startsWith("/api/market/financials"))).toBe(false);

  await card.getByRole("button", { name: "Открыть полный анализ" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(fullCalls).toBe(1);
  await page.keyboard.press("Escape");

  // A period keeps the daily candles; hours are read when their interval is picked.
  await page.getByRole("button", { name: "1Н", exact: true }).click();
  expect(requested.some((path) => path.startsWith("/api/intraday/UZMK"))).toBe(false);
  await page.getByTestId("company-chart-intervals").getByRole("button", { name: /^1ч,/ }).click();
  await expect.poll(() => requested.some((path) => path.startsWith("/api/intraday/UZMK"))).toBe(true);
  await page.getByRole("button", { name: "Отчёты", exact: true }).click();
  await expect.poll(() => requested.some((path) => path.startsWith("/api/catalog/company/UZMK/reports"))).toBe(true);
});

test('bank report keeps bank ratios together and general ratios separate', async ({page}) => {
  await api(page, {...PUBLIC_REPORT,issuer:{...PUBLIC_REPORT.issuer,organization_type:'bank'},ratios:[
    {metric_code:'roe',method_id:'roe',name_ru:'ROE',value:20,unit:'percent'},
    {metric_code:'nim',method_id:'nim',name_ru:'NIM',value:4.2,unit:'percent'},
    {metric_code:'cost_of_risk',method_id:'cor',name_ru:'Стоимость риска',value:null,unit:'percent',reason_code:'INPUTS_MISSING'},
    {metric_code:'cost_to_income',method_id:'cir',name_ru:'Cost/Income',value:40,unit:'percent'},
  ]});
  await page.goto('/company/UZMK');
  await page.getByTestId('company-insight-card').getByRole('button',{name:'Открыть полный анализ'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByText('Финансовые коэффициенты',{exact:true}).click();
  const bank=dialog.getByRole('region',{name:'Банковские показатели',exact:true});
  await expect(bank.getByTestId('verified-ratio-nim')).toContainText('4,2%');
  await expect(bank.getByTestId('verified-ratio-cost_of_risk')).toContainText('Компоненты отсутствуют');
  await expect(bank.getByTestId('verified-ratio-cost_to_income')).toContainText('40%');
  await expect(bank.getByTestId('verified-ratio-roe')).toHaveCount(0);
  await expect(dialog.getByRole('region',{name:'Общие показатели',exact:true}).getByTestId('verified-ratio-roe')).toBeVisible();
});

test('investor indicators retain units, precise missing inputs and additional ratios in the full report', async ({page}) => {
  await api(page, {...PUBLIC_REPORT,ratios:[
    {metric_code:'interest_debt_to_equity',method_id:'loans',name_ru:'Кредиты / капитал',value:36000000/173774432,unit:'ratio'},
    {metric_code:'liabilities_to_equity',method_id:'de',name_ru:'Долг / капитал (D/E)',value:51514234/173774432,unit:'ratio'},
    {metric_code:'book_value',method_id:'bv',name_ru:'Балансовая стоимость капитала',value:173774432,unit:'UZS_thousand'},
    {metric_code:'eps_basic',method_id:'eps',name_ru:'EPS',value:0.25,unit:'UZS_per_share'},
    {metric_code:'book_value_per_share',method_id:'bvps',name_ru:'Book value per share',value:null,unit:'UZS_per_share',missing_inputs:['ordinary_shares']},
  ],additional_ratios:[PUBLIC_REPORT.ratios.find(r=>r.metric_code==='P2')]});
  await page.goto('/company/UZMK');
  await page.getByTestId('company-insight-card').getByRole('button',{name:'Открыть полный анализ'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByText('Финансовые коэффициенты',{exact:true}).click();
  await expect(dialog.getByTestId('verified-ratio-interest_debt_to_equity')).toContainText('0,21 ×');
  await expect(dialog.getByTestId('verified-ratio-liabilities_to_equity')).toContainText('0,3 ×');
  await expect(dialog.getByTestId('verified-ratio-book_value')).toContainText('тыс. UZS');
  await expect(dialog.getByTestId('verified-ratio-eps_basic')).toContainText('0,25 UZS/акция');
  await expect(dialog.getByTestId('verified-ratio-book_value_per_share')).toContainText('число обычных акций на отчётную дату');
  await dialog.getByText('Дополнительные показатели',{exact:true}).click();
  await expect(dialog.getByTestId('verified-ratio-P2')).toBeVisible();
});

test("blocked reports keep a dated prior report and never open empty details", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Instead of «Анализ временно недоступен»: the snapshot on the date from the
  // figures that passed, and one line with the reason.
  await api(page, { ...REPORT, status: "quality_blocked",
    headline: "Срез на 30.06.2026: выручка за период — 3,21 трлн сум, чистая прибыль — 316 млрд сум. Анализ не публикуется: баланс в отчёте не сходится на 1 млрд сум.",
    data_quality: [{ code: "BALANCE_IDENTITY_FAILED", message: "Баланс не прошёл сверку: проверьте компоненты и единицы." }],
    availability: { last_source_period: "2026Q2", reason_text: "баланс в отчёте не сходится на 1 млрд сум",
      snapshot_text: "Срез на 30.06.2026: выручка за период — 3,21 трлн сум, чистая прибыль — 316 млрд сум." },
    last_successful_report: { period: "2026Q1", paragraphs: ["Проверенный отчёт за I квартал 2026 года."] },
  });
  await page.goto("/company/UZMK");
  const card = page.getByTestId("company-insight-card");
  await expect(card).toContainText("Срез на 30.06.2026: выручка за период — 3,21 трлн сум");
  await expect(card).toContainText("Анализ не публикуется: баланс в отчёте не сходится на 1 млрд сум.");
  await expect(card).not.toContainText("проверьте компоненты");
  await expect(card).not.toContainText("временно недоступен");
  await expect(card).toContainText("Доступный период: 2026Q2");
  await expect(card).not.toContainText("BALANCE_IDENTITY_FAILED");
  await expect(card.getByRole("button", { name: "Открыть полный анализ" })).toHaveCount(0);
  await card.getByText(/Последний проверенный анализ/).click();
  await expect(card).toContainText("Проверенный отчёт за I квартал");
  const width = await page.evaluate(() => ({ client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
  expect(width.scroll).toBeLessThanOrEqual(width.client);
});

test("the company card shows dated verified ratios when a filing is missing", async ({ page }) => {
  await api(page, {...PUBLIC_REPORT, status:'no_source', ratios:[{
    metric_code:'book_value_per_share', value:null, unit:'UZS_per_share',
    last_verified:{value:2530.163074, period_end:'2026-06-30'}
  },{
    metric_code:'price_to_book', value:null, unit:'ratio', name_ru:'P/BV',
    last_verified:{value:0.43, period_end:'2025-03-31',market_as_of:'2025-05-20'}
  },{
    metric_code:'eps_basic', value:null, unit:'UZS_per_share', name_ru:'EPS',
    last_verified:{value:13.90, period_start:'2025-01-01', period_end:'2025-12-31'}
  }]});
  await page.goto('/company/UZMK');
  const card = page.getByTestId('company-insight-card');
  await expect(card).toContainText('2 530,16 UZS/акция');
  await expect(card).toContainText('Последнее подтверждённое значение на 2026-06-30');
  await expect(card).not.toContainText('0,43 ×');
  await expect(card).not.toContainText('2025-05-20');
  await expect(card).toContainText('13,9 UZS/акция');
  await expect(card).toContainText('2025-01-01');
});

test("mapping problems are explained without internal parser language", async ({ page }) => {
  await api(page, {
    ...REPORT, status: "mapping_failed", headline: "Не удалось сопоставить строки отчётности.",
    data_quality: [{ code: "SOURCE_MAPPING_FAILED", message: "Не удалось прочитать исходные строки отчёта." }],
    availability: { last_source_period: "2025Q1", next_action: "Автоматический повтор после обновления источника" },
  });
  await page.goto("/company/UZMK");
  const card = page.getByTestId("company-insight-card");
  await expect(card).toContainText("Отчёт пока готовится");
  await expect(card).toContainText("Доступный период: 2025Q1");
  await expect(card).toContainText("Данные найдены, но их пока не удалось подготовить для анализа");
  await expect(card).toContainText("Мы проверим данные снова после обновления источника");
  await expect(card).not.toContainText(/SOURCE_MAPPING_FAILED|сопоставить строки|исходные строки/i);
});

test("a source error can be retried successfully", async ({ page }) => {
  await api(page);
  let attempts = 0;
  await page.route("**/api/v1/issuers/*/ai-report**", (route) => route.fulfill({
    status: ++attempts === 1 ? 503 : 200, contentType: "application/json",
    body: JSON.stringify(attempts === 1 ? { detail: "Temporary source failure" } : REPORT),
  }));
  await page.goto("/company/UZMK");
  const card = page.getByTestId("company-insight-card");
  await card.getByRole("button", { name: "Повторить" }).click();
  await expect(card.getByRole("button", { name: "Открыть полный анализ" })).toBeVisible();
  expect(attempts).toBe(2);
});

test("verified financial tables stay inside the mobile dark report", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_theme", "dark"));
  await api(page);
  await page.goto("/company/UZMK");
  await page.getByTestId("company-insight-card").getByRole("button", { name: "Открыть полный анализ" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Финансовый результат", { exact: true }).click();
  await dialog.getByRole("region", { name: "Финансовый результат", exact: true }).scrollIntoViewIfNeeded();
  const geometry = await dialog.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return { left: box.left, right: box.right, width: innerWidth, page: document.documentElement.scrollWidth };
  });
  expect(geometry.left).toBeGreaterThanOrEqual(0);
  expect(geometry.right).toBeLessThanOrEqual(geometry.width);
  expect(geometry.page).toBeLessThanOrEqual(geometry.width);
  await page.screenshot({ path: "audit/sector-v2.3/report-mobile-dark.png" });
  const close = dialog.getByRole("button", { name: "Закрыть" });
  await expect(close).toBeInViewport();
  await close.click();
  await expect(dialog).toHaveCount(0);
});

test("a bond shows issue assessments without the removed issuer report", async ({ page }) => {
  await api(page);
  await page.route("**/api/bonds/EX1B", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({
    ok: true, ticker: "EX1B", isin: "QA-BOND", issuer: "Узметкомбинат", state: "live",
    reference: { nominal: 1000, currency: "UZS" }, price: 1000, schedule: {}, coupons: [],
    freshness: { status: "very_stale" }, quote_as_of: "2026-05-01", days_since_trade: 121,
    assessments: {
      issuer_financials: { status: "verified", financial_as_of: "2026-06-30" },
      issue_terms_and_execution: { status: "insufficient_data", unconfirmed_due_payments: 1 },
      market_price_and_liquidity: { status: "very_stale", quote_as_of: "2026-05-01" },
    },
    monitoring_points: [
      { metric_code: "next_or_unconfirmed_payment", date: "2026-08-30", current_baseline: "due_unconfirmed", improvement_signal: "payment execution is confirmed by an official source", risk_signal: "the due date passes without verified execution", required_disclosure: "official payment confirmation and any contractual cure period" },
      { metric_code: "market_liquidity", current_baseline: { quote_as_of: "2026-05-01", trades: 0, turnover: 0 }, improvement_signal: "new verified trades broaden the recent price and volume history", risk_signal: "the quote ages or remains unsupported by trades and volume", required_disclosure: "dated 30/90-day trading activity, volume and available bid/ask data" },
    ],
    issuer_report: { ...REPORT, instrument: undefined, market_as_of: null },
    issuer_id: REPORT.issuer.id, issuer_analysis_id: REPORT.financial_snapshot_id,
    financial_as_of: REPORT.financial_as_of, instrument_verdict: "insufficient_data",
  }) }));
  await page.goto("/bond/EX1B");
  await expect(page.getByText(/Цена устарела; текущего рыночного вердикта нет/)).toBeVisible();
  await expect(page.getByText("Три независимые оценки", { exact: true })).toBeVisible();
  await expect(page.getByText(/исполнение выплаты подтверждено официальным источником/)).toBeVisible();
  await expect(page.getByText(/сделки: 0 · оборот: 0/)).toBeVisible();
  await expect(page.getByText(/payment execution is confirmed/)).toHaveCount(0);
  await page.getByText("Три независимые оценки", { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "audit/sector-v2.3/bond-assessments.png" });
  await expect(page.getByText(/Финансовый профиль эмитента/)).toHaveCount(0);
  await expect(page.getByTestId("verified-report")).toHaveCount(0);
  await expect(page.getByText("insufficient_data", { exact: true })).toHaveCount(0);
});
