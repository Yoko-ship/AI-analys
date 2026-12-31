import { test, expect } from '@playwright/test';
import { openAccountMenu } from './language-control.js';

let dataRequests;
const COMPANIES = [
  {ticker:'HMKB',name:'Hamkorbank',family:'bank'}, {ticker:'IPKY',name:'Ipak Yo‘li Bank',family:'bank'},
  {ticker:'SQBN',name:'SQB',family:'bank'}, {ticker:'TRSB',name:'Trastbank',family:'bank'},
  {ticker:'UZTL',name:'O‘zbektelekom',family:'corporate',industry_comparison:true,sector:'telecom'}, {ticker:'UZMK',name:'O‘zmetkombinat',family:'corporate',industry_comparison:true,sector:'manufacturing'},
];
function responseFor(url) {
  const period=url.searchParams.get('period')==='latest' ? '2026Q3' : url.searchParams.get('period')||'2026Q3';
  const standard=url.searchParams.get('standard')||'NSBU', scope=url.searchParams.get('scope')||'separate';
  const available=standard==='NSBU'&&scope==='separate';
  const source={url:'https://openinfo.uz/ru/reports/to_pdf31438/',period,scope,publication_date:'2026-10-19'};
  return {ok:true,period,standard,scope,companies:(url.searchParams.get('tickers')||'').split(',').filter(Boolean).map(ticker=>{
    const c=COMPANIES.find(c=>c.ticker===ticker)||{ticker,name:ticker,family:'corporate'};
    const profit=period==='2025'?1704969118000:period==='2024'?1426604717000:1480422343000;
    return {...c,status:available?'available':'unavailable',source,market_as_of:'2026-10-22',metrics:{
      net_profit:{value:available?profit:null,status:available?'reported':'unavailable',period,change:null,source},
      interest_income:{value:available&&c.family==='bank'?4645444343000:null,status:available?'reported':'unavailable',period,source},
      assets:{value:available?44389278550000:null,status:available?'reported':'unavailable',period,source},
    }};
  })};
}

test.beforeEach(async ({ page }) => {
  dataRequests = [];
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    localStorage.setItem('uz_stock_analyzer_token', 'comparison-member');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (/\/api\/(compare|analyze)|ai-report/.test(path)) dataRequests.push(path);
    if (path==='/api/company-comparison/options') return route.fulfill({json:{ok:true,companies:COMPANIES,periods:['2026Q3','2026Q2','2025','2024','2023']}});
    if (path==='/api/company-comparison') return route.fulfill({json:responseFor(url)});
    if (path.endsWith('/export.xlsx')) return route.fulfill({body:'excel',headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="uzstock-comparison.xlsx"'}});
    return route.fulfill({ json: { ok: true, user: { id: 7, email: 'reader@example.test' }, comparisons: [], companies: [], securities: {}, stocks: [], items: [], stats: {} } });
  });
});

for (const { role, language, label } of [
  { role: 'guest', language: 'ru', label: 'Сравнить компании' },
  { role: 'member', language: 'uz', label: 'Kompaniyalarni solishtirish' },
  { role: 'admin', language: 'en', label: 'Compare companies' },
]) {
  test(`homepage comparison button is hidden for ${role}`, async ({ page }, testInfo) => {
    await page.addInitScript(({ role, language }) => {
      localStorage.setItem('uz_stock_analyzer_language', language);
      if (role !== 'guest') localStorage.setItem('uz_stock_analyzer_token', 'homepage-session');
      else localStorage.removeItem('uz_stock_analyzer_token');
    }, { role, language });
    await page.route('**/api/auth/me', route => route.fulfill({ json: {
      user: { id: 1, email: 'homepage@example.test', is_admin: role === 'admin' },
    } }));
    await page.goto(language === 'uz' ? '/uz' : '/');
    await expect(page.locator('.lv-h1')).toBeVisible();
    if (role !== 'guest') await expect(page.locator('.account-button')).toBeVisible();
    await expect(page.locator('.landing-view').getByRole('button', { name: label, exact: true })).toHaveCount(0);
    const mainAction = page.locator('.landing-hero-secondary');
    await expect(mainAction).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('homepage-desktop.png'), animations: 'disabled' });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('.landing-view').getByRole('button', { name: label, exact: true })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('homepage-mobile.png'), animations: 'disabled' });
    await mainAction.click();
    await expect(page).toHaveURL(/#landing-market$/);
    await expect(page.locator('#landing-market-title')).toBeInViewport();
  });
}

test('comparison displays backend figures without requesting analysis', async ({ page }) => {
  await page.goto('/compare');
  await expect(page).toHaveURL(/\/compare/);
  const screen = page.getByTestId('company-comparison');
  await expect(screen.getByRole('heading', { name: 'Compare companies', level: 1 })).toBeVisible();
  await expect(screen.getByText('Reported financials', { exact: true })).toBeVisible();
  await expect(screen.getByRole('table')).toBeVisible();
  await expect(screen).not.toContainText(/\bAI\b|winner|recommendation/i);
  await expect(screen).toContainText('1,480.422');
  await expect(screen).not.toContainText('Sample data');
  expect(dataRequests).toEqual([]);
});

for (const ended of [false, true]) test(`a saved session being checked keeps the comparison open, ${ended ? 'and an ended one goes on as a guest' : 'then it is the account’s'}`, async ({page}) => {
  let release;
  const checked = new Promise(resolve => { release = resolve; });
  await page.route('**/api/auth/me', async route => {
    await checked;
    await route.fulfill(ended ? {status: 401, json: {detail: 'Session is invalid'}} : {json: {user: {id: 7, email: 'reader@example.test'}}});
  });
  await page.goto('/compare?companies=UZTL,UZMK');
  const figure = page.getByRole('row').filter({has: page.getByRole('rowheader', {name: 'Net profit', exact: true})});
  await expect(figure).toContainText('1,480');
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  release();
  await expect(page.locator(ended ? '.account-signin' : '.account-button')).toBeVisible();
  await expect(figure).toContainText('1,480');
  await expect(page).toHaveURL(/\/compare\?.*companies=UZTL(,|%2C)UZMK/);
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  if (ended) expect(await page.evaluate(() => localStorage.getItem('uz_stock_analyzer_token'))).toBeNull();
});

test('audit: phone comparison puts figures before secondary controls',async({page},info)=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/compare');
  const figure=page.locator('.cc-value').first();
  await expect(figure).toBeVisible();
  await expect(figure).toBeInViewport({ ratio: 1 });
  await page.getByText('Reporting settings',{exact:true}).click();
  await page.getByLabel('Reporting period',{exact:true}).selectOption('2024');
  await expect(page.locator('.cc-preview-note')).toContainText('2024');
  await page.screenshot({path:info.outputPath('comparison-phone-fixed.png'),fullPage:true});
});

for (const locale of [
  {language: 'ru', path: '/compare', market: 'Рынок', profit: 'Чистая прибыль', removed: ['Цена акции', 'Капитализация', 'Оборот за сессию']},
  {language: 'uz', path: '/uz/compare', market: 'Bozor', profit: 'Sof foyda', removed: ['Aksiya narxi', 'Kapitallashuv', 'Sessiya aylanmasi']},
  {language: 'en', path: '/compare', market: 'Market', profit: 'Net profit', removed: ['Share price', 'Market capitalization', 'Session turnover']},
]) {
  test(`comparison omits the market section with populated quotes (${locale.language})`, async ({page}, testInfo) => {
    await page.addInitScript(language => localStorage.setItem('uz_stock_analyzer_language', language), locale.language);
    await page.route('**/api/company-comparison?**', route => {
      const response = responseFor(new URL(route.request().url()));
      for (const company of response.companies) Object.assign(company.metrics, {
        price: {value: 107.01, status: 'reported'},
        market_cap: {value: 13880391000000, status: 'reported'},
        turnover: {value: 48000000, status: 'reported'},
        pe: {value: 8.14, status: 'calculated'},
        pb: {value: 1.2, status: 'calculated'},
      });
      return route.fulfill({json: response});
    });
    await page.goto(locale.path + '?companies=UZTL,UZMK');
    const screen = page.getByTestId('company-comparison');
    const table = screen.getByRole('table');
    await expect(table.getByRole('rowheader', {name: locale.profit, exact: true})).toBeVisible();
    await expect(table.getByRole('row').filter({has: page.getByRole('rowheader', {name: /P\/E/})})).toContainText(locale.language === 'en' ? '8.14' : '8,14');
    for (const name of locale.removed) await expect(table.getByRole('rowheader', {name, exact: true})).toHaveCount(0);
    await expect(screen.locator('.cc-categories').getByRole('button', {name: locale.market, exact: true})).toHaveCount(0);
    await expect(table.locator('.cc-section')).toHaveCount(5);
    await expect(table.getByRole('rowheader', {name: /P\/E/})).toBeVisible();
    await expect(table.getByRole('rowheader', {name: /P\/B/})).toBeVisible();
    await page.evaluate(() => {document.body.dataset.theme = document.documentElement.dataset.theme = 'dark';});
    await screen.locator('.cc-table-wrap').evaluate(element => {element.scrollTop = element.scrollHeight;});
    await page.screenshot({path: testInfo.outputPath(`comparison-financials-${locale.language}.png`), fullPage: true});
  });
}

test('industry comparison shows filing lines, multiples, ratios and technicals', async ({page}) => {
  await page.route('**/api/company-comparison?**', route => {
    const data = responseFor(new URL(route.request().url()));
    Object.assign(data.companies[0].metrics, {
      other_borrowings_short:{value:38983124800}, bank_borrowings_short:{value:0},
      ps:{value:1.25,estimate:true}, current_ratio:{value:1.69}, bvps:{value:475.42}, rsi14:{value:57,as_of:'2026-09-30'},
    });
    return route.fulfill({json:data});
  });
  await page.goto('/compare?companies=UZTL,UZMK&period=2026Q3');
  const row = name => page.getByRole('row').filter({has:page.getByRole('rowheader',{name,exact:true})});
  await expect(row('Short-term loans')).toContainText('38.983');
  const headers = await page.getByRole('rowheader').evaluateAll(rows => rows.map(row => row.getAttribute('aria-label')));
  expect(headers.slice(0, 12)).toEqual([
    'Total assets', 'Long-term investments', 'Receivables', 'Cash', 'Total equity', 'Share capital',
    'Retained earnings', 'Total liabilities', 'Long-term bank loans', 'Long-term loans',
    'Short-term bank loans', 'Short-term loans',
  ]);
  expect(headers.slice(12, 22)).toEqual([
    'Net revenue', 'Cost of sales', 'Gross profit', 'Period expenses', 'Finance income', 'Interest revenue',
    'Finance costs', 'Interest costs', 'Profit before tax', 'Net profit',
  ]);
  await expect(row('Short-term bank loans').locator('.cc-value')).toHaveText('0');
  await expect(row('Short-term loans').locator('.cc-missing')).toHaveText('—');
  await page.getByRole('button',{name:'Multiples',exact:true}).click();
  await expect(row('Price / sales · P/S')).toContainText('1.25×');
  await expect(row('Price / sales · P/S')).toContainText('Estimate');
  await page.getByRole('button',{name:'Ratios',exact:true}).click();
  await expect(row('Current ratio')).toContainText('1.69×');
  await expect(row('Book value per share')).toContainText('475.42');
  await page.getByRole('button',{name:'Technicals',exact:true}).click();
  await expect(row('RSI (14)')).toContainText('2026-09-30');
  await expect(row('Price vs SMA 200')).toBeVisible();
  await expect(row('Deposits · CBU')).toHaveCount(0);
});

const TTM = {kind:'ttm',year:2026,end:'2026-09-30'};
const coefficientCells = {
  roic:{coef:'roic',value:16.3,twelve:TTM}, quick_ratio:{coef:'qlq',value:0.8}, current_ratio:{coef:'clq',value:0.74},
  borrowings:{coef:'debt',value:8457829000000}, net_debt:{coef:'ndebt',value:8425000000000}, net_debt_to_ebitda:{coef:'nde',value:2.43,twelve:TTM},
  ev_ebitda:{coef:'eve',value:null,say:'ebitda'}, profit_growth:{coef:'npg',value:329.7}, income_cagr:{coef:'cgi',value:14.2,years:5},
};
const enterprise = {family:'enterprise',keys:Object.keys(coefficientCells)};
const withPeriod = cells => Object.fromEntries(Object.entries(cells).map(([key,cell])=>[key,{period:'2026Q3',...cell}]));
async function serveCoefficients(page, own) {
  await page.route('**/api/company-comparison?**', route => {
    const data = responseFor(new URL(route.request().url()));
    data.companies.forEach(company => { const [coefficients,cells]=own[company.ticker]||[null,{}]; Object.assign(company,{coefficients}); Object.assign(company.metrics,withPeriod(cells)); });
    return route.fulfill({json:data});
  });
}
const metricRow = (page,name) => page.getByRole('row').filter({has:page.getByRole('rowheader',{name,exact:true})});

test('enterprises are compared by the coefficients of the Catalogue, with a reason for a gap', async ({page}) => {
  await serveCoefficients(page, {UZTL:[enterprise,coefficientCells], UZMK:[enterprise,{...coefficientCells,
    borrowings:{coef:'debt',value:0,say:'no_debt'}, net_debt:{coef:'ndebt',value:-55.4e9,say:'net_cash'}, roic:{coef:'roic',value:null,say:'twelve'}, ev_ebitda:{coef:'eve',value:null,mark:'no_price',marks:['no_price']},
    quick_ratio:{coef:'qlq',value:0.8,mark:'as_filed',marks:['as_filed'],why:[{period:'2026-09-30',reason:'SOURCE_NET_PROFIT_MISMATCH'}]}}]});
  await page.goto('/compare?companies=UZTL,UZMK&period=2026Q3');
  const cell = (name,n) => metricRow(page,name).getByRole('cell').nth(n);
  await expect(cell('Net debt',0)).toContainText('8,425');
  await expect(cell('Net debt',1)).toContainText('more cash than debt');
  await expect(cell('Borrowings',1)).toContainText('no borrowings');
  await expect(cell('Quick ratio',1)).toContainText('0.8×⚠ Report does not add up');
  await expect(cell('Quick ratio',1).locator('.cc-value')).toHaveAttribute('title',/Calculated from the amount in the report/);
  await expect(cell('ROIC',0)).toContainText('16.3%');
  await expect(cell('ROIC',0)).toContainText('2026Q3');
  await expect(cell('ROIC',1)).toContainText('no 12 months');
  await expect(cell('Current ratio',0)).toContainText('0.74×');
  await expect(cell('Profit growth',0)).toContainText('×4.3');
  await expect(cell('Income growth over 5 years',0)).toContainText('over 5 years');
  await expect(cell('EV/EBITDA',1)).toContainText('No recent price');
  await expect(page.getByRole('rowheader',{name:'Leasing portfolio',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Borrowings',exact:true}).click();
  await expect(metricRow(page,'Net debt to EBITDA')).toContainText('2.43×');
  await expect(metricRow(page,'ROIC')).toHaveCount(0);
  await page.getByRole('button',{name:'Growth',exact:true}).click();
  await expect(metricRow(page,'Profit growth')).toBeVisible();
  await page.getByRole('button',{name:'All metrics',exact:true}).click();
  await page.getByLabel('Find a metric').fill('quick');
  await expect(metricRow(page,'Quick ratio')).toContainText('0.8×');
});

test('a bank beside an enterprise and an insurer beside a leasing company keep to their own rows', async ({page}) => {
  await serveCoefficients(page, {UZTL:[enterprise,coefficientCells],
    HMKB:[{family:'bank',keys:['assets_share','profit_growth']},{assets_share:{coef:'msa',value:4.2,as_of:'2026-10-01'},profit_growth:{coef:'npg',value:12}}],
    INSR:[{family:'insurance',keys:['combined_ratio']},{combined_ratio:{coef:'comb',value:99.3}}],
    LEAS:[{family:'leasing',keys:['lease_portfolio','portfolio_yield']},{lease_portfolio:{coef:'port',value:2958e9},portfolio_yield:{coef:'pyld',value:null,say:'small_portfolio'}}]});
  await page.goto('/compare?companies=HMKB,UZTL&period=2026Q3');
  await expect(metricRow(page,'Share of assets').getByRole('cell').nth(0)).toContainText('4.2%');
  await expect(metricRow(page,'Share of assets')).toContainText('2026-10-01');
  await expect(metricRow(page,'Share of assets').getByRole('cell').nth(1).getByTitle('Not applicable')).toBeVisible();
  await expect(metricRow(page,'Net debt').getByRole('cell').nth(0).getByTitle('Not applicable')).toBeVisible();
  await expect(metricRow(page,'Profit growth').getByRole('cell').nth(0)).toContainText('12%');
  await page.goto('/compare?companies=INSR,LEAS&period=2026Q3');
  await expect(metricRow(page,'Combined ratio').getByRole('cell').nth(0)).toContainText('99.3%');
  await expect(metricRow(page,'Leasing portfolio').getByRole('cell').nth(1)).toContainText('2,958');
  await expect(metricRow(page,'Portfolio yield')).toContainText('portfolio too small');
  await page.getByRole('button',{name:'Leasing',exact:true}).click();
  await expect(metricRow(page,'Combined ratio')).toHaveCount(0);
  await expect(metricRow(page,'Leasing portfolio')).toBeVisible();
});

for (const {width,theme,language,label,search,twelve,quarter} of [
  {width:1440,theme:'light',language:'ru',label:'Прибыль до налога без курсовых разниц',search:'Найти показатель',twelve:'12 мес. до 09.2026',quarter:'2026Q3'},
  {width:390,theme:'dark',language:'ru',label:'Прибыль до налога без курсовых разниц',search:'Найти показатель',twelve:'12 мес. до 09.2026',quarter:'2026Q3'},
  {width:390,theme:'light',language:'en',label:'Pre-tax profit without currency differences',search:'Find a metric',twelve:'12 mo. to 09.2026',quarter:'2026Q3'},
]) test(`a profit of twelve months says so beside the nine-month one (${language}, ${theme}, ${width}px)`, async ({page}, testInfo) => {
  await page.addInitScript(value => localStorage.setItem('uz_stock_analyzer_language',value),language);
  const cells = {...coefficientCells, profit_before_tax:{value:1582390000000}, profit_before_fx:{coef:'pfx',value:1740629000000,twelve:TTM}};
  const own = {...enterprise,keys:[...enterprise.keys,'profit_before_fx']};
  await serveCoefficients(page, {UZTL:[own,cells],UZMK:[own,cells]});
  await page.setViewportSize({width,height:width===390?844:1000});
  await page.goto('/compare?companies=UZTL,UZMK&period=2026Q3');
  await page.evaluate(value => { document.body.dataset.theme = document.documentElement.dataset.theme = value; }, theme);
  await page.getByPlaceholder(search).fill(language==='ru'?'прибыль до налог':'pre-tax');
  const figure = metricRow(page,label).getByRole('cell').first();
  await expect(figure.getByText(twelve,{exact:true})).toBeVisible();
  await expect(figure).not.toContainText(quarter);
  await expect(page.getByRole('rowheader',{name:label,exact:true})).toHaveAttribute('title',language==='ru'?/за 12 месяцев/:/over 12 months/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await page.locator('.cc-table td').evaluateAll(all => all.filter(c => c.scrollWidth > c.clientWidth + 1).length)).toBe(0);
  await page.screenshot({path:testInfo.outputPath(`twelve-months-${language}-${theme}-${width}.png`),fullPage:true,animations:'disabled'});
});

test('IFRS says why the coefficients are not there', async ({page}) => {
  await serveCoefficients(page, {});
  await page.goto('/compare?companies=UZTL,UZMK&period=2026Q3&standard=IFRS');
  await expect(page.getByTestId('company-comparison')).toContainText('Growth, borrowings and other added ratios are counted on separate NSBU reports only.');
  await expect(metricRow(page,'Net debt')).toHaveCount(0);
});

for (const theme of ['light','dark']) for (const width of [1440,390]) {
  test(`coefficients fit the page in Russian (${theme}, ${width}px)`, async ({page}, testInfo) => {
    await page.addInitScript(() => localStorage.setItem('uz_stock_analyzer_language','ru'));
    await serveCoefficients(page, {UZTL:[enterprise,coefficientCells], UZMK:[enterprise,{...coefficientCells,net_debt:{coef:'ndebt',value:-55.4e9,say:'net_cash'},borrowings:{coef:'debt',value:0,say:'no_debt'}}]});
    await page.setViewportSize({width,height:width===390?844:1000});
    await page.goto('/compare?companies=UZTL,UZMK&period=2026Q3');
    await page.evaluate(value => { document.body.dataset.theme = document.documentElement.dataset.theme = value; }, theme);
    await page.getByRole('button',{name:'Кредиты и займы',exact:true}).click();
    await expect(metricRow(page,'Чистый долг')).toContainText('денег больше долга');
    await expect(metricRow(page,'Кредиты к капиталу')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Nothing is cut off inside a cell: a word is longer than a figure.
    expect(await page.locator('.cc-table td').evaluateAll(cells => cells.filter(c => c.scrollWidth > c.clientWidth + 1).length)).toBe(0);
    await page.screenshot({path:testInfo.outputPath(`coefficients-${theme}-${width}.png`),fullPage:true,animations:'disabled'});
    await page.getByRole('button',{name:'Все показатели',exact:true}).click();
    await page.screenshot({path:testInfo.outputPath(`coefficients-all-${theme}-${width}.png`),fullPage:true,animations:'disabled'});
  });
}

test('company picker finds comparison issuers by industry', async ({page}) => {
  await page.goto('/compare?companies=UZTL');
  await page.getByRole('button',{name:'Add company',exact:true}).click();
  const picker = page.getByRole('dialog');
  await picker.getByRole('searchbox').fill('Manufacturing');
  await expect(picker.getByRole('heading',{name:'Manufacturing'})).toBeVisible();
  await picker.getByRole('button',{name:/UZMK/}).click();
  await expect(page.getByRole('table')).toContainText('Manufacturing');
  await expect(page.getByRole('table')).toContainText('Information and communication');
});

test('bank comparison expands CBU deposits and loans and compares market, technical and dividend figures', async ({page}) => {
  await page.route('**/api/company-comparison?**', route => {
    const data = responseFor(new URL(route.request().url()));
    Object.assign(data.companies[0].metrics, {
      cbu_deposits:{value:37651e9,as_of:'2026-10-01'}, company_deposits:{value:25068e9},
      npl:{value:3}, rsi14:{value:57}, dividend_dps:{value:0}, bvps:{value:53.7},
    });
    return route.fulfill({json:data});
  });
  await page.goto('/compare?companies=SQBN,HMKB&period=2026Q3');
  const row = name => page.getByRole('row').filter({has:page.getByRole('rowheader',{name,exact:true})});
  await expect(row('Deposits · CBU')).toContainText('37,651');
  await expect(row('Deposits · CBU')).toContainText('2026-10-01');
  const details = page.getByRole('button',{name:'Details',exact:true});
  await expect(row('Corporate deposits')).toHaveCount(0);
  await details.click();
  await expect(row('Corporate deposits')).toContainText('25,068');
  await expect(row('Household loans')).toBeVisible();
  await details.click();
  await expect(row('Household loans')).toHaveCount(0);
  await expect(row('Non-performing loans · NPL')).toContainText('3%');
  await expect(row('Book value per share')).toContainText('53.7');
  await expect(row('Market capitalization')).toBeVisible();
  await expect(row('RSI (14)')).toContainText('57');
  await expect(row('Declared dividends per share')).toContainText('0');
});

for (const locale of [
  {language:'ru', path:'/compare', cells:['Обязательства всего','Кредитный портфель','Процентные активы','Инвестиции, нетто'], eps:'Прибыль на акцию · EPS', de:'Долг / капитал · D/E', shown:['91 220,069','4,95','6,99×']},
  {language:'uz', path:'/uz/compare', cells:['Jami majburiyatlar','Kredit portfeli','Foiz keltiruvchi aktivlar','Sof investitsiyalar'], eps:'Aksiyaga foyda · EPS', de:'Qarz / kapital · D/E', shown:['91 220,069','4,95','6,99×']},
  {language:'en', path:'/compare', cells:['Total liabilities','Loan portfolio','Interest-earning assets','Net investments'], eps:'Earnings per share · EPS', de:'Debt / equity · D/E', shown:['91,220.069','4.95','6.99×']},
]) {
  test(`SQB's balance lines are filled and EPS and D/E stand beside them (${locale.language})`, async ({page}, testInfo) => {
    await page.addInitScript(language => localStorage.setItem('uz_stock_analyzer_language', language), locale.language);
    // SQB 9M 2026, Openinfo report 1303, as the server reads it.
    await page.route('**/api/company-comparison?**', route => {
      const data = responseFor(new URL(route.request().url()));
      const sqb = data.companies.find(company => company.ticker === 'SQBN') || data.companies[0];
      Object.assign(sqb.metrics, {
        total_liabilities:{value:91220068501000}, loan_book:{value:56606599872000,status:'derived'},
        earning_assets:{value:88523884562000,status:'derived'}, investments_net:{value:1545016990000},
        eps:{value:4.9545,status:'derived',estimate:true}, debt_to_equity:{value:6.9887,status:'derived'},
      });
      return route.fulfill({json:data});
    });
    await page.goto(locale.path + '?companies=SQBN,UZTL&period=2026Q3');
    const row = name => page.getByRole('row').filter({has:page.getByRole('rowheader',{name,exact:true})});
    for (const name of locale.cells) await expect(row(name).getByRole('cell').first().locator('.cc-value')).toBeVisible();
    const text = async name => (await row(name).getByRole('cell').first().locator('.cc-value').innerText()).replace(/\s/g, ' ');
    expect(await text(locale.cells[0])).toBe(locale.shown[0]);
    expect(await text(locale.eps)).toBe(locale.shown[1]);
    expect(await text(locale.de)).toBe(locale.shown[2]);
    // An issuer without the inputs keeps a dash, in a row that is there for industry too.
    for (const name of [locale.eps, locale.de]) {
      await expect(row(name).getByRole('cell').nth(1).locator('.cc-missing')).toHaveText('—');
      await expect(page.getByRole('rowheader',{name,exact:true})).toHaveAttribute('title', /./);
    }
    await row(locale.eps).scrollIntoViewIfNeeded();
    await page.screenshot({path:testInfo.outputPath(`comparison-eps-${locale.language}.png`)});
  });
}

test('backend failure shows retry and never falls back to sample figures', async ({ page }) => {
  const requests = [];
  page.on('request', request => { if (request.url().includes('/api/')) requests.push(new URL(request.url()).pathname); });
  await page.route('**/api/company-comparison**', route => route.abort('connectionrefused'));
  await page.goto('/compare');
  await expect(page.getByRole('alert')).toContainText('Could not load the comparison');
  await expect(page.getByRole('button',{name:'Export CSV',exact:true})).toBeDisabled();
  await expect(page.getByTestId('company-comparison')).not.toContainText('Sample data');
  expect(requests.filter(path => ['/api/companies', '/api/securities', '/api/catalog/status'].includes(path))).toEqual([]);
  await expect(page.locator('.toast')).toHaveCount(0);
});

test('company picker searches, excludes duplicates, and caps the selection at four', async ({ page }) => {
  await page.goto('/compare');
  await page.getByRole('button', { name: 'Add company', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Choose a company' });
  await expect(dialog.getByRole('button', { name: /HMKB/ })).toBeDisabled();
  await dialog.getByRole('searchbox').fill('Trast');
  await dialog.getByRole('button', { name: /TRSB/ }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Add company', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Remove TRSB' }).click();
  await expect(page.getByRole('button', { name: 'Add company', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add company', exact: true }).click();
  await page.getByRole('dialog').getByRole('searchbox').fill('no such issuer');
  await expect(page.getByRole('dialog')).toContainText('No companies found');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Add company', exact: true })).toBeFocused();
});

test('period controls change figures and unavailable standards clear them', async ({ page }) => {
  await page.goto('/compare');
  const row = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Net profit', exact: true }) });
  await expect(row).toContainText('1,480.422');
  const before = await row.innerText();
  await page.getByLabel('Reporting period', { exact: true }).selectOption('2025');
  await expect(row).not.toHaveText(before);
  await expect(row).toContainText('1,704.969');
  await expect(page).toHaveURL(/period=2025/);
  await page.getByLabel('Accounting standard', { exact: true }).selectOption('IFRS');
  await expect(page.getByRole('status')).toContainText('Some statements are unavailable');
  for (const cell of await row.getByRole('cell').all()) await expect(cell).not.toContainText(/\d/);
  await page.reload();
  await expect(page.getByLabel('Reporting period', { exact: true })).toHaveValue('2025');
  await expect(page.getByLabel('Accounting standard', { exact: true })).toHaveValue('IFRS');
});

test('members save comparisons and export an honestly labelled CSV', async ({ page }) => {
  await accountSaves(page, {user: reader, entries: []});
  await page.goto('/compare');
  await page.getByRole('button', { name: 'Save comparison', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Save comparison' });
  await dialog.getByLabel('Comparison name').fill('My bank coverage');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await page.getByText('Saved comparisons', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'My bank coverage', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export CSV', exact: true })).toBeEnabled();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV', exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/^uzstock-comparison-.*\.csv$/);
  expect(dataRequests).toEqual([]);
});

async function accountSaves(page, account) {
  await page.addInitScript(() => localStorage.setItem('uz_stock_analyzer_token', 'comparison-test'));
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({json: body, status});
    if (path === '/api/auth/me') return json({user: account.user});
    if (path === '/api/profile') return json({ok: true, user: account.user, favorites: [], preferences: {language: 'en'}, stats: {}, security: {}});
    if (path.startsWith('/api/saved-comparisons')) {
      expect(route.request().headers().authorization).toBe('Bearer comparison-test');
      const method = route.request().method();
      if (path.endsWith('/updates')) {
        account.inspections = (account.inspections || 0) + 1;
        const entry = account.entries.find(e => e.id === path.split('/').at(-2));
        const url = new URL('http://example.test/?' + new URLSearchParams({...entry.selection, tickers:entry.selection.tickers.join(',')}));
        return json({ok:true,comparison_id:entry.id,comparison:responseFor(url),changes:account.changes||[],updated:Boolean(account.changes?.length),
          tracking_started:!entry.has_baseline,last_seen_at:entry.has_baseline?'2026-10-21T12:00:00Z':null,
          snapshot_key:'1'.repeat(64),baseline_key:'0'.repeat(64)});
      }
      if (path.endsWith('/seen')) {
        account.seenCalls = (account.seenCalls || 0) + 1;
        if (account.failSeen) return json({detail:'Data changed'},409);
        account.changes=[];return json({ok:true,last_seen_at:'2026-10-23T12:00:00Z'});
      }
      if (method === 'GET') return account.failRead ? json({detail: 'Unavailable'}, 503) : json({ok: true, comparisons: account.entries});
      if (account.failWrite) return json({detail: 'Unavailable'}, 503);
      if (method === 'POST') {
        const {name, ...selection} = route.request().postDataJSON();
        const comparison = {id: String(account.entries.length + 1), name, selection};
        account.entries.unshift(comparison);return json({ok: true, comparison});
      }
      account.entries = account.entries.filter(entry => entry.id !== path.split('/').pop());
      return json({ok: true});
    }
    return route.fallback();
  });
}

const reader = {id: 17, full_name: 'Research analyst', email: 'analyst@example.test', tier: 'free', pro_access: false};

test('update badges remain unread until the saved comparison is opened', async ({page}, testInfo) => {
  const account={user:reader,entries:[{id:'7',name:'Bank updates',has_baseline:true,selection:{tickers:['HMKB','IPKY'],period:'2025',standard:'NSBU',scope:'separate',unit:'billion'}}],
    changes:[{ticker:'HMKB',kind:'market_change',metric:'price',before:100,after:110,percent_change:10,before_date:'2026-10-21',after_date:'2026-10-22',source:{url:'https://uzse.uz'}}]};
  await accountSaves(page,account);await page.goto('/compare');
  await page.getByText('Saved comparisons',{exact:true}).click();
  await expect(page.locator('.cc-update-badge')).toContainText('Updated');
  expect(account.seenCalls||0).toBe(0);
  await page.getByRole('button',{name:'Bank updates',exact:true}).click();
  const panel=page.getByRole('region',{name:'What changed since your last visit'});
  await expect(panel).toContainText('100');await expect(panel).toContainText('110');
  await expect(panel).toContainText('+10%');
  await page.screenshot({path:testInfo.outputPath('uzstock-updates-desktop.png'),fullPage:true});
  await expect.poll(()=>account.seenCalls||0).toBe(1);
  await page.getByText('Saved comparisons',{exact:true}).click();
  await expect(page.locator('.cc-update-badge')).toHaveCount(0);
});

test('legacy saves establish tracking without inventing past activity', async ({page}) => {
  const account={user:reader,entries:[{id:'7',name:'Old coverage',selection:{tickers:['HMKB','IPKY'],period:'2025',standard:'NSBU',scope:'separate',unit:'billion'}}]};
  await accountSaves(page,account);await page.goto('/compare');
  await page.getByText('Saved comparisons',{exact:true}).click();
  await page.getByRole('button',{name:'Old coverage',exact:true}).click();
  const panel=page.getByRole('region',{name:'What changed since your last visit'});
  await expect(panel).toContainText('Tracking starts with this visit');
  await expect(panel).not.toContainText('No changes since');
});

test('new reporting periods have no misleading profit growth and update cards fit a phone', async ({page}, testInfo) => {
  await page.setViewportSize({width:360,height:780});
  const account={user:reader,entries:[{id:'7',name:'New filing',has_baseline:true,selection:{tickers:['HMKB','IPKY'],period:'2025',standard:'NSBU',scope:'separate',unit:'billion'}}],
    failSeen:true,changes:[{ticker:'HMKB',kind:'new_period',before_period:'2025',after_period:'2026Q3',source:{url:'https://openinfo.uz/filing.pdf'}}]};
  await accountSaves(page,account);await page.goto('/compare');
  await page.getByText('Actions',{exact:true}).click();
  await page.getByText('Saved comparisons',{exact:true}).click();
  await page.getByRole('button',{name:'New filing',exact:true}).click();
  const panel=page.getByRole('region',{name:'What changed since your last visit'});await panel.scrollIntoViewIfNeeded();
  await expect(panel).toContainText('New reporting period');await expect(panel).toContainText('9M 2026');
  await expect(panel).not.toContainText('%');
  await expect(panel.getByRole('alert')).toContainText('Refresh');
  const box=await panel.boundingBox();expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(360);
  await page.screenshot({path:testInfo.outputPath('uzstock-updates-mobile.png'),fullPage:true});
});
test('account import actions fit the saved menu on narrow Uzbek screens', async ({page}) => {
  await page.setViewportSize({width: 360, height: 780});
  await page.addInitScript(() => localStorage.setItem('uzstock_comparisons_v1', JSON.stringify([
    {id: 'local-1', name: 'Banklar', query: '?companies=HMKB,IPKY&period=latest'},
  ])));
  await accountSaves(page, {user: reader, entries: []});
  await page.goto('/uz/compare');
  await page.locator('.cc-actions-disclosure > summary').click();
  await page.locator('.cc-saved summary').click();
  const action = page.getByRole('button', {name: /Brauzerdagi solishtirishlarni import qilish/});
  await expect(action).toBeVisible();
  const box = await action.boundingBox();
  const menu = await page.locator('.cc-saved-menu').boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(menu.x + menu.width);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
});

test('account saves survive cleared browser storage and can be deleted on another session', async ({page}) => {
  const account = {user: reader, entries: []};
  await accountSaves(page, account);
  await page.goto('/compare');
  await expect(page.getByTestId('company-comparison')).toContainText('Saved to your account');
  await page.getByLabel('Reporting period', {exact: true}).selectOption('2025');
  await page.getByRole('button', {name: 'Save comparison', exact: true}).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Comparison name').fill('Account bank coverage');
  await dialog.getByRole('button', {name: 'Save', exact: true}).click();
  await expect(dialog).not.toBeVisible();
  expect(account.entries[0].selection.period).toBe('2025');
  expect(await page.evaluate(() => localStorage.getItem('uzstock_comparisons_v1'))).toBeNull();
  await page.evaluate(() => {localStorage.clear();sessionStorage.clear();});
  await page.goto('/compare');
  await page.getByText('Saved comparisons', {exact: true}).click();
  await page.getByRole('button', {name: 'Account bank coverage', exact: true}).click();
  await expect(page.getByLabel('Reporting period', {exact: true})).toHaveValue('2025');
  await page.getByText('Saved comparisons', {exact: true}).click();
  await page.getByRole('button', {name: 'Delete Account bank coverage', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Account bank coverage', exact: true})).toHaveCount(0);
  expect(account.entries).toEqual([]);
});

test('failed account save keeps the dialog open and never claims success', async ({page}) => {
  const account = {user: reader, entries: [], failWrite: true};
  await accountSaves(page, account);await page.goto('/compare');
  await expect(page.getByTestId('company-comparison')).toContainText('Saved to your account');
  await page.getByRole('button', {name: 'Save comparison', exact: true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByLabel('Comparison name').fill('Retry me');
  await dialog.getByRole('button', {name: 'Save', exact: true}).click();
  await expect(dialog.getByRole('alert')).toContainText('Could not save');
  await expect(dialog).toBeVisible();expect(account.entries).toEqual([]);
  account.failWrite=false;
  await dialog.getByRole('button', {name: 'Save', exact: true}).click();
  await expect(dialog).not.toBeVisible();expect(account.entries).toHaveLength(1);
});

test('browser saves are imported only when the signed-in user explicitly asks', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('uzstock_comparisons_v1', JSON.stringify([
    {id: 'local-1', name: 'Old browser coverage', query: '?companies=HMKB,IPKY&period=2024&standard=NSBU&scope=separate&unit=million'},
  ])));
  const account = {user: reader, entries: []};await accountSaves(page, account);
  await page.goto('/compare');
  await page.getByText('Saved comparisons', {exact: true}).click();
  await expect(page.getByRole('button', {name: 'Old browser coverage', exact: true})).toHaveCount(0);
  expect(account.entries).toEqual([]);
  await page.getByRole('button', {name: /Import browser comparisons/}).click();
  await expect(page.getByRole('button', {name: 'Old browser coverage', exact: true})).toBeVisible();
  expect(account.entries[0].selection.period).toBe('2024');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('uzstock_comparisons_v1')))).toEqual([]);
});

test('failed account list shows retry without substituting browser saves', async ({page}) => {
  const account = {user: reader, entries: [], failRead: true};await accountSaves(page, account);
  await page.goto('/compare');
  await expect(page.getByTestId('company-comparison').getByRole('alert')).toContainText('Could not load saved comparisons');
  account.failRead=false;
  await page.getByRole('button', {name: 'Retry saved comparisons', exact: true}).click();
  await expect(page.getByTestId('company-comparison').getByRole('alert')).toHaveCount(0);
});

test('failed account deletion keeps the comparison available for retry', async ({page}) => {
  const account = {user: reader, failWrite: true, entries: [{id: '8', name: 'Protected coverage', selection: {
    tickers: ['HMKB', 'IPKY'], period: 'latest', standard: 'NSBU', scope: 'separate', unit: 'billion',
  }}]};
  await accountSaves(page, account);await page.goto('/compare');
  await page.getByText('Saved comparisons', {exact: true}).click();
  await page.getByRole('button', {name: 'Delete Protected coverage', exact: true}).click();
  await expect(page.getByRole('alert')).toContainText('Could not delete');
  await expect(page.getByRole('button', {name: 'Protected coverage', exact: true})).toBeVisible();
  account.failWrite=false;
  await page.getByRole('button', {name: 'Delete Protected coverage', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Protected coverage', exact: true})).toHaveCount(0);
});

test('sign-out clears account saves even if a delayed account request completes', async ({page}) => {
  const account = {user: reader, entries: [{id: '3', name: 'Private coverage', selection: {
    tickers: ['HMKB', 'IPKY'], period: 'latest', standard: 'NSBU', scope: 'separate', unit: 'billion',
  }}]};
  await accountSaves(page, account);
  let release;
  const pending = new Promise(resolve => {release = resolve;});
  await page.route('**/api/saved-comparisons', async route => {
    await pending;
    await route.fulfill({json: {ok: true, comparisons: account.entries}}).catch(() => {});
  });
  await page.goto('/compare');
  await expect(page.getByTestId('company-comparison')).toContainText('Saved to your account');
  await openAccountMenu(page);
  await page.getByRole('button', {name: 'Log out', exact: true}).click();
  release();
  // The comparison itself stays open to a guest; nothing the account saved does.
  await expect(page.locator('.account-signin')).toBeVisible();
  await expect(page).toHaveURL(/\/compare/);
  await expect(page.getByTestId('company-comparison')).toBeVisible();
  await expect(page.getByTestId('company-comparison')).not.toContainText('Saved to your account');
  await expect(page.getByText('Private coverage')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('uzstock_comparisons_v1'))).toBeNull();
});

test('an empty selection offers a clear way to start', async ({ page }) => {
  await page.goto('/compare?companies=');
  await expect(page.getByRole('heading', { name: 'Start with two companies' })).toBeVisible();
  await page.getByRole('button', { name: 'Add company', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /HMKB/ }).click();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.getByTestId('company-comparison')).toContainText('Add another company');
});

test('the narrow Uzbek layout fits its search and a complete company column', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 844 });
  await page.goto('/uz/compare');
  await expect(page.getByRole('heading', { name: 'Kompaniyalarni solishtirish', level: 1 })).toBeVisible();
  for (const selector of ['.cc-table-options', '.cc-table-options .cc-search', '.cc-company-column']) {
    const box = await page.locator(selector).first().boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
  }
});

for (const theme of ['light', 'dark']) {
  test(`phone comparison keeps metrics readable with contained scrolling (${theme})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/compare');
    await page.evaluate(value => { document.body.dataset.theme = document.documentElement.dataset.theme = value; }, theme);
    await expect(page.getByRole('heading', { name: 'Compare companies', level: 1 })).toBeVisible();
    await page.getByText('Reporting settings',{exact:true}).click();
    await page.getByText('Actions',{exact:true}).click();
    await expect(page.getByLabel('Reporting period', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Clipping the shell can hide an oversized child without changing scrollWidth.
    // Check the actual controls, not only the document's overflow.
    for (const control of [
      page.getByLabel('Accounting standard', { exact: true }),
      page.getByLabel('Display units', { exact: true }),
      page.getByRole('button', { name: 'Save comparison', exact: true }),
    ]) {
      const box = await control.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
    const region = page.getByRole('region', { name: 'Company comparison table' });
    const label = page.getByRole('rowheader', { name: 'Net profit', exact: true });
    const firstX = (await label.boundingBox()).x;
    await region.evaluate(node => { node.scrollLeft = 240; });
    expect(Math.abs((await label.boundingBox()).x - firstX)).toBeLessThan(2);
    await page.screenshot({ path: testInfo.outputPath(`comparison-phone-${theme}.png`), fullPage: true });
  });
}

test('source links and Excel export use the selected backend context', async ({page})=>{
  await page.addInitScript(() => localStorage.setItem('uz_stock_analyzer_token', 'export-member'));
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: { id: 7, email: 'reader@example.test' } } }));
  await page.goto('/compare?companies=HMKB,IPKY&period=2025');
  await expect(page.getByRole('button',{name:'Export Excel',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'About the sources',exact:true}).first().click();
  await expect(page.getByRole('dialog').getByRole('link').first()).toHaveAttribute('href',/openinfo\.uz/);
  await page.keyboard.press('Escape');
  const exportRequest = page.waitForRequest(r => r.url().includes('/export.xlsx'));
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export Excel',exact:true}).click();
  expect((await download).suggestedFilename()).toBe('uzstock-comparison.xlsx');
  expect((await exportRequest).headers().authorization).toMatch(/^Bearer /);
});

test('a late response for a previous period cannot overwrite the new selection',async({page})=>{
  await page.route('**/api/company-comparison?**',async route=>{
    const url=new URL(route.request().url());
    if(url.searchParams.get('period')==='2025')await new Promise(resolve=>setTimeout(resolve,500));
    try{await route.fulfill({json:responseFor(url)});}catch{/* browser cancelled the old request */}
  });
  await page.goto('/compare');
  const row=page.getByRole('row').filter({has:page.getByRole('rowheader',{name:'Net profit',exact:true})});
  await expect(row).toContainText('1,480.422');
  await page.getByLabel('Reporting period',{exact:true}).selectOption('2025');
  await page.getByLabel('Reporting period',{exact:true}).selectOption('2024');
  await expect(row).toContainText('1,426.605');
  await page.waitForTimeout(600);
  await expect(row).toContainText('1,426.605');
  await expect(row).not.toContainText('1,704.969');
});
