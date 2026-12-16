import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {readDownload} from './helpers/download.js';
import {textContrast} from './helpers/contrast.js';
const columns=JSON.parse(readFileSync('e2e/fixtures/financial-columns-template.json','utf8')).annual;
const bankReports=JSON.parse(readFileSync('tests/fixtures/calculation_contracts.json','utf8')).sectors;

async function setup(page,lang='en') {
  await page.addInitScript(lang=>{
    localStorage.setItem('uz_stock_analyzer_language',lang);
    localStorage.setItem('uz_stock_analyzer_token','ratio-help-test');
    // Row checks below use the dense table; the default card view is covered in report-ratio-cards.spec.js.
    localStorage.setItem('uz_stock_analyzer_ratio_view','table');
    sessionStorage.setItem('uz_sponsor_seen','1');
  },lang);
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    let data={ok:true,items:[],rows:[],companies:[],periods:[],series:{},availability:{}};
    if(path==='/api/auth/me')data={user:{id:1,is_admin:true}};
    if(path==='/api/catalog/companies')data={ok:true,companies:[{ticker:'HMKB',company_name:'Hamkorbank',sector:'finance'}]};
    if(path.startsWith('/api/catalog/index/'))data={ok:true,company_name:'Hamkorbank',availability:{NSBU:{annual:[{year:2025}]}}};
    if(path.endsWith('/financials'))data={ok:true,standard:'NSBU',periods:['2025'],series:Object.fromEntries(
      ['roe','roa','current_ratio','quick_ratio','debt_ratio','debt_to_equity','total_asset_turnover','return_to_capital_employed'].map(f=>[f,{money:false,unit:'%',values:{2025:20}}]))};
    if(path.endsWith('/financials/columns'))data=columns;
    if(path.endsWith('/analytics'))data={ok:true,snapshot:{kind:'bank',period:'2025',roe:20},growth:[],quarters:{rows:[]}};
    if(path.endsWith('/ai-report'))data={status:'available',period:'2025',issuer:{organization_type:'bank'},ratios:[
      {metric_code:'nim',name_en:'NIM',name_ru:'Чистая процентная маржа',value:4.2,unit:'percent',meaning_en:'Net interest income relative to average earning assets.',meaning_ru:'Чистый процентный доход относительно средних доходных активов.'},
      {metric_code:'cost_of_risk',name_en:'Cost of risk',value:null,reason_code:'INPUTS_MISSING',meaning_en:'Credit loss expense relative to average loans.'},
    ]};
    return route.fulfill({json:data});
  });
}

test('every company ratio uses ! and opens its description above with keyboard and touch',async({page},testInfo)=>{
  await setup(page);
  await page.goto('/company/HMKB?tab=financials');
  await page.getByRole('button',{name:'Key Ratios',exact:true}).click();
  await page.getByRole('button',{name:'Table',exact:true}).click();
  const markers=page.locator('.company-financials .term-info-btn');
  await expect(markers).toHaveCount(8);
  expect(await markers.allTextContents()).toEqual(Array(8).fill('!'));
  const marker=markers.first(),tip=page.getByRole('tooltip');
  await marker.evaluate(el=>el.scrollIntoView({block:'center'}));
  await marker.focus();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('ROE');
  await expect.poll(async()=>{const a=await marker.boundingBox(),b=await tip.boundingBox();return b.y+b.height<a.y;}).toBe(true);
  await expect(marker).toHaveAttribute('aria-describedby',await tip.getAttribute('id'));
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  await marker.hover();
  await expect(tip).toBeVisible();
  await expect(tip).toHaveCSS('opacity','1');
  await page.screenshot({path:testInfo.outputPath('ratio-help-desktop.png'),animations:'disabled'});
  await marker.click();
  await page.mouse.move(1,1);
  await expect(tip).toBeVisible();
  await expect(tip.getByRole('button',{name:'Copy',exact:true})).toBeVisible();
  await marker.click();
  await expect(tip).toHaveCount(0);
  await page.setViewportSize({width:390,height:844});
  await marker.evaluate(el=>el.scrollIntoView({block:'center'}));
  await marker.click();
  await expect(tip).toBeVisible();
  const box=await tip.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(390);
  await expect(tip).toHaveCSS('opacity','1');
  await page.screenshot({path:testInfo.outputPath('ratio-help-mobile.png'),animations:'disabled'});
  await page.mouse.click(1,1);
  await expect(tip).toHaveCount(0);
});

test('filing ratio meanings sit quietly under labels while ! and missing-data reasons stay',async({page})=>{
  await setup(page);
  await page.goto('/catalog?t=HMKB&f=RAT');
  const sector=page.locator('.terminal-sector-metrics');
  const profit=sector.getByRole('rowgroup',{name:'Profitability',exact:true}), credit=sector.getByRole('rowgroup',{name:'Credit quality',exact:true});
  // Sections live inside the one ratios table, so there is still a single header and CSV.
  await expect(sector.getByRole('table')).toHaveCount(1);
  await expect(sector.getByRole('button',{name:'CSV',exact:true})).toHaveCount(1);
  await expect(profit).toContainText('NIM');
  await expect(profit).toContainText('how much the bank earns');
  await expect(credit).toContainText('Cost of risk');
  await expect(sector.locator('.term-info-btn')).toHaveText(['!','!']);
  // The owner asked for plain explanations without opening ! and without card chrome.
  await expect(profit.getByRole('row').filter({hasText:'NIM'}).locator('.terminal-ratio-meaning')).toHaveText('Net interest income relative to average earning assets.');
  await expect(sector).toContainText('Components are incomplete or invalid');
  await sector.locator('.term-info-btn').first().click();
  await expect(page.getByRole('tooltip')).toContainText('Net interest income relative to average earning assets.');
  await page.keyboard.press('Escape');
  const [download]=await Promise.all([page.waitForEvent('download'),sector.getByRole('button',{name:'CSV',exact:true}).click()]);
  const csv=await readDownload(download);
  expect(csv).toContain('NIM');
  expect(csv).not.toContain('Net interest income relative');
  expect(csv).not.toContain('!');
  await page.goto('/catalog?t=HMKB&f=SUM');
  const terminal=page.getByTestId('financial-columns');
  await terminal.getByRole('tab',{name:'Ratios',exact:true}).click();
  const rows=terminal.locator('.fc-table tbody tr[data-metric]');
  await expect(rows.first()).toBeVisible();
  await expect(terminal.locator('.fc-table .term-info-btn')).toHaveCount(await rows.count());
});

for(const lang of ['ru','uz','en'])for(const theme of ['light','dark'])test(`bank filing ratios keep help beside labels and readable values (${lang}, ${theme})`,async({page},testInfo)=>{
  await setup(page,lang);
  await page.addInitScript(theme=>localStorage.setItem('uz_stock_analyzer_theme',theme),theme);
  const report=bankReports[`bank-valid-${lang}`];
  await page.route('**/api/v1/issuers/*/ai-report**',route=>route.fulfill({json:report}));
  await page.setViewportSize({width:1440,height:1200});
  await page.goto('/catalog?t=HMKB&f=RAT');
  const sector=page.locator('.terminal-sector-metrics');
  await expect(sector.locator('tbody tr')).toHaveCount(10);
  const sectionNames={ru:['Прибыльность','Качество кредитов','Запас прочности'],uz:['Rentabellik','Kreditlar sifati','Mustahkamlik zaxirasi'],en:['Profitability','Credit quality','Resilience']}[lang];
  for(const name of sectionNames)await expect(sector.getByRole('rowgroup',{name,exact:true})).toBeVisible();
  await expect(sector.locator('.terminal-ratio-section-head')).toHaveText(sectionNames.map(name=>new RegExp(`^${name}`,'i')));
  const costName=report.ratios.find(r=>r.metric_code==='cost_of_risk')[`name_${lang}`];
  const costRow=sector.getByRole('row').filter({has:page.getByText(costName,{exact:true})});
  const meaning=sector.locator('.terminal-ratio-meaning').first();
  await expect(meaning).toHaveText(report.ratios[0][`meaning_${lang}`]);
  expect(await textContrast(meaning)).toBeGreaterThanOrEqual(4.5);
  // Quiet styling: no cards, bars or tinted hover rows inside the panel.
  await expect(sector.locator('.c, .bar, .chip, progress, meter')).toHaveCount(0);
  const firstRow=sector.locator('tbody tr').first();
  await firstRow.hover();
  expect(await firstRow.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  expect(await sector.locator('.terminal-ratio-section-head').first().evaluate(el=>{const s=getComputedStyle(el);return [parseFloat(s.borderTopWidth)||0,s.backgroundColor,parseFloat(s.fontSize)];})).toEqual([0,'rgba(0, 0, 0, 0)',11]);
  await sector.screenshot({path:testInfo.outputPath('bank-ratios-desktop.png'),animations:'disabled',style:'.topbar {visibility:hidden}'});
  // A shared space-between rule used to put help halfway across the screen.
  const helpGap=await sector.locator('.terminal-ratio-label').first().evaluate(el=>{
    const label=el.querySelector('span').getBoundingClientRect(),help=el.querySelector('button').getBoundingClientRect();
    return help.left-label.right;
  });
  expect(helpGap).toBeLessThanOrEqual(12);
  await expect(sector.locator('.terminal-report-ratios-head h3')).toBeVisible();
  await expect(sector.locator('thead').first()).toContainText(report.period);
  const valueSize=await sector.locator('tbody td').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
  expect(valueSize).toBeGreaterThanOrEqual(14);
  expect(valueSize).toBeLessThanOrEqual(17);
  expect(await textContrast(sector.locator('tbody td').first())).toBeGreaterThanOrEqual(4.5);
  expect(await textContrast(sector.locator('tbody td .muted').first())).toBeGreaterThanOrEqual(4.5);
  await sector.locator('.term-info-btn').first().focus();
  await expect(page.getByRole('tooltip')).toContainText(report.ratios[0][`meaning_${lang}`]);
  await page.keyboard.press('Escape');
  const [download]=await Promise.all([page.waitForEvent('download'),sector.getByRole('button',{name:'CSV',exact:true}).click()]);
  const csv=await readDownload(download);
  expect(csv).toContain(report.period);
  expect(csv).toContain(report.ratios[0][`name_${lang}`]);
  expect(csv).not.toContain(report.ratios[0][`meaning_${lang}`]);
  expect(csv).not.toContain('!');
  await expect(sector.getByRole('link')).toHaveAttribute('href',report.sources[0].url);
  for(const width of [360,390,768]) {
    await page.setViewportSize({width,height:1000});
    await expect(costRow.locator('td .muted')).toBeVisible();
    const layout=await sector.locator('tbody tr').evaluateAll(rows=>rows.map(row=>({
      height:row.getBoundingClientRect().height,
      cellsFit:[...row.cells].every(cell=>cell.scrollWidth<=cell.clientWidth+1),
      labelWidth:row.querySelector('.terminal-ratio-label > span').getBoundingClientRect().width,
      labelLength:row.querySelector('.terminal-ratio-label > span').textContent.length,
    })));
    for(const row of layout) {
      expect(row.height).toBeLessThanOrEqual(180);
      expect(row.cellsFit).toBe(true);
      if(row.labelLength>16)expect(row.labelWidth).toBeGreaterThanOrEqual(100);
    }
    expect(await sector.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await sector.locator('.term-info-btn').last().click();
    await expect(page.getByRole('tooltip')).toBeVisible();
    const tip=await page.getByRole('tooltip').boundingBox();
    expect(tip.x).toBeGreaterThanOrEqual(0);
    expect(tip.x+tip.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');
    await sector.screenshot({path:testInfo.outputPath(`bank-ratios-${width}.png`),animations:'disabled',style:'.topbar {visibility:hidden}'});
  }
});

test.describe('touch explanations',()=>{
  test.use({hasTouch:true,viewport:{width:390,height:844}});
  test('a tap toggles the explanation and a marker near the top keeps all text on screen',async({page})=>{
    await setup(page,'ru');
    await page.goto('/company/HMKB?tab=financials');
    await page.getByRole('button',{name:'Коэффициенты',exact:true}).click();
    await page.getByRole('button',{name:'Таблица',exact:true}).click();
    const marker=page.locator('.company-financials .term-info-btn').first(), tip=page.getByRole('tooltip');
    await page.mouse.move(1,1);
    await marker.evaluate(el=>{el.scrollIntoView({block:'start'});window.scrollBy(0,-120);});
    await marker.tap();
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('ROE');
    const box=await tip.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);expect(box.y+box.height).toBeLessThanOrEqual(844);
    await marker.tap();
    await expect(tip).toHaveCount(0);
  });
  test('bank filing help toggles by touch without hiding the missing-data reason',async({page})=>{
    await setup(page,'ru');
    await page.route('**/api/v1/issuers/*/ai-report**',route=>route.fulfill({json:bankReports['bank-valid-ru']}));
    await page.goto('/catalog?t=HMKB&f=RAT');
    const row=page.locator('.terminal-sector-metrics tbody tr').filter({hasText:'Стоимость риска'});
    const marker=row.locator('.term-info-btn');
    await marker.tap();
    await expect(page.getByRole('tooltip')).toContainText('Стоимость риска');
    await marker.tap();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await expect(row.locator('td .muted')).toBeVisible();
  });
});

for(const theme of ['light','dark'])test(`investor metrics show units and readable reasons while statutory ratios stay in additional details (${theme})`,async({page},testInfo)=>{
  await setup(page,'ru');
  await page.addInitScript(theme=>localStorage.setItem('uz_stock_analyzer_theme',theme),theme);
  await page.route('**/api/v1/issuers/*/ai-report**',route=>route.fulfill({json:{
    status:'available',period:'2026Q2',scope:'separate',ratios:[
      {metric_code:'operating_margin',name_ru:'Операционная маржа',value:11.65,unit:'percent',meaning_ru:'Операционная прибыль относительно выручки.',formula:'operating_income / revenue × 100'},
      {metric_code:'book_value',name_ru:'Балансовая стоимость капитала',value:500,unit:'UZS_thousand'},
      {metric_code:'liabilities_to_equity',name_ru:'Долг / капитал (D/E)',value:0.5,unit:'ratio'},
      {metric_code:'interest_debt_to_equity',name_ru:'Кредиты / капитал',value:0,unit:'ratio'},
      {metric_code:'book_value_per_share',name_ru:'Балансовая стоимость на акцию, сум',value:5000,unit:'UZS_per_share'},
      {metric_code:'eps_basic',name_ru:'Базовая прибыль на акцию (EPS)',value:null,unit:'UZS_per_share',reason_code:'EPS_INPUTS_MISSING'},
    ],additional_ratios:[
      {metric_code:'P7',name_ru:'Прибыль до налога / выручка',value:12,unit:'percent'},
      {metric_code:'P1',name_ru:'Доходность активов на конец периода (P1)',value:null,unit:'percent',reason_code:'INPUTS_MISSING'},
      {metric_code:'P3',name_ru:'Прибыль до налога / задействованный капитал (P3)',value:null,unit:'percent',reason_code:'INPUTS_MISSING'},
    ],
  }}));
  await page.goto('/catalog?t=HMKB&f=RAT');
  const sector=page.locator('.terminal-sector-metrics');
  await expect(sector.getByRole('row').filter({hasText:'Балансовая стоимость капитала'})).toContainText('500 тыс. UZS');
  await expect(sector.getByRole('row').filter({hasText:'Долг / капитал'})).toContainText('0,5 ×');
  await expect(sector.getByRole('row').filter({hasText:'Кредиты / капитал'}).locator('td')).toHaveText('Кредитов нет');
  await expect(sector.getByRole('row').filter({hasText:'Кредиты / капитал'}).locator('td')).toHaveAttribute('data-export-value','0');
  await expect(sector.getByRole('row').filter({hasText:'Балансовая стоимость на акцию, сум'})).toContainText('5 000 UZS/акция');
  await expect(sector.getByRole('row').filter({hasText:'Базовая прибыль'})).toContainText('Нет подтверждённой EPS или данных для её расчёта');
  await expect(sector.getByText('Прибыль до налога / выручка',{exact:true})).not.toBeVisible();
  await sector.getByText('Дополнительные показатели',{exact:true}).click();
  await expect(sector.getByText('Прибыль до налога / выручка',{exact:true})).toBeVisible();
  await sector.getByRole('row').filter({hasText:'Операционная маржа'}).locator('.term-info-btn').click();
  await expect(page.getByRole('tooltip')).toContainText('operating_income / revenue');
  await page.keyboard.press('Escape');
  // The page can hide horizontal overflow while a nowrap missing-data reason
  // squeezes the metric into a few characters. Check the actual cells as well.
  for(const width of [360,390,1440]) {
    await page.setViewportSize({width,height:900});
    const layout=await sector.locator('tbody tr').evaluateAll(rows=>rows.map(row=>{
      const label=row.querySelector('.terminal-ratio-label > span');
      const cell=row.querySelector('td');
      const bounds=row.closest('.terminal-table-wrap').getBoundingClientRect();
      return {labelText:label.textContent,labelWidth:label.getBoundingClientRect().width,height:row.getBoundingClientRect().height,
        cellFits:cell.scrollWidth<=cell.clientWidth+1,
        rowFits:row.getBoundingClientRect().right<=bounds.right+1};
    }));
    for(const row of layout) {
      if(row.labelText.length>16)expect(row.labelWidth,row.labelText).toBeGreaterThanOrEqual(100);
      expect(row.height).toBeLessThanOrEqual(180);
      expect(row.cellFits).toBe(true);
      expect(row.rowFits).toBe(true);
    }
    expect(await sector.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await sector.screenshot({path:testInfo.outputPath(`ratio-layout-${width}.png`),animations:'disabled'});
  }
});

// The owner wants the filing ratios to sit on the page background: no panel
// frame, compact rows, one quiet line per missing-data reason and a small grey
// link to the other filing. Values, reasons, help and CSV stay as they are.
const quietReport={status:'available',period:'2026Q3',scope:'separate',issuer:{organization_type:'bank'},ratios:[
  {metric_code:'book_value_per_share',name_ru:'Балансовая стоимость на акцию, сум',value:null,unit:'UZS_per_share',reason_code:'INPUTS_MISSING',
    missing_inputs:['common_equity','ordinary_shares'],meaning_ru:'Капитал обычных акционеров материнской компании на одну обычную акцию в обращении.'},
  {metric_code:'eps_basic',name_ru:'Базовая прибыль на акцию (EPS)',value:null,unit:'UZS_per_share',reason_code:'INPUTS_MISSING',
    missing_inputs:['profit_ordinary','weighted_average_shares'],meaning_ru:'Прибыль обычных акционеров за период на одну обычную акцию.',
    other_filing:{standard:'ifrs',scope:'consolidated',period:'2025',value:2215,unit:'UZS_per_share',source_url:'https://openinfo.uz/reports/brbn-2025.pdf'}},
  {metric_code:'pe_annualized',name_ru:'P/E по годовому темпу',value:null,unit:'ratio',reason_code:'INPUTS_MISSING',
    missing_inputs:['eps_basic'],meaning_ru:'Цена акции к прибыли на акцию, приведённой к году.'},
  {metric_code:'roe',name_ru:'Рентабельность капитала (ROE)',value:6.4,unit:'percent',meaning_ru:'Чистая прибыль относительно среднего капитала.'},
  {metric_code:'roa',name_ru:'Рентабельность активов (ROA)',value:0.87,unit:'percent',meaning_ru:'Чистая прибыль относительно средних активов.'},
]};
for(const theme of ['light','dark'])test(`filing ratios blend into the page with compact rows and quiet full reasons (${theme})`,async({page},testInfo)=>{
  await setup(page,'ru');
  await page.addInitScript(theme=>localStorage.setItem('uz_stock_analyzer_theme',theme),theme);
  await page.route('**/api/v1/issuers/*/ai-report**',route=>route.fulfill({json:quietReport}));
  await page.setViewportSize({width:1280,height:1000});
  await page.goto('/catalog?t=HMKB&f=RAT');
  const sector=page.locator('.terminal-report-ratios');
  const row=name=>sector.getByRole('row').filter({has:page.getByText(name,{exact:true})});
  await expect(row('Базовая прибыль на акцию (EPS)')).toBeVisible();
  // No card around the table: it sits on the page background.
  expect(await sector.evaluate(el=>{const s=getComputedStyle(el);
    return [s.borderTopWidth,s.borderLeftWidth,s.backgroundColor,s.paddingLeft,s.paddingRight];}))
    .toEqual(['0px','0px','rgba(0, 0, 0, 0)','0px','0px']);
  // Values are quiet: regular size and weight, aligned digits.
  const value=row('Рентабельность активов (ROA)').locator('td');
  await expect(value).toContainText('0,87');
  const valueStyle=await value.evaluate(el=>{const s=getComputedStyle(el);return {size:parseFloat(s.fontSize),weight:Number(s.fontWeight),nums:s.fontVariantNumeric};});
  expect(valueStyle.size).toBeLessThanOrEqual(14);
  expect(valueStyle.weight).toBeLessThanOrEqual(500);
  expect(valueStyle.nums).toContain('tabular-nums');
  // Every missing-data reason is small and muted, never cut (it names what is
  // missing) and at most two lines on desktop instead of the old narrow three.
  for(const name of ['Балансовая стоимость на акцию, сум','Базовая прибыль на акцию (EPS)','P/E по годовому темпу']) {
    const reason=row(name).locator('td .muted').first();
    await expect(reason).toContainText('Отсутствуют или не подтверждены');
    const full=await reason.textContent();
    await expect(reason).toHaveAttribute('title',full);
    const box=await reason.evaluate(el=>{const s=getComputedStyle(el);return {height:el.getBoundingClientRect().height,line:parseFloat(s.lineHeight),
      size:parseFloat(s.fontSize),clipped:el.scrollHeight>el.clientHeight+1||el.scrollWidth>el.clientWidth+1};});
    expect(box.size,name).toBeLessThanOrEqual(12);
    expect(box.clipped,name).toBe(false);
    expect(box.height,name).toBeLessThanOrEqual(box.line*2.2);
    expect(await textContrast(reason)).toBeGreaterThanOrEqual(4.5);
  }
  await expect(row('Балансовая стоимость на акцию, сум').locator('td .muted').first()).toContainText('число обычных акций на отчётную дату');
  // The other-filing value is a small grey one-line link, not a blue underlined block.
  const link=row('Базовая прибыль на акцию (EPS)').getByRole('link',{name:/МСФО · консолидированная · 2025/});
  await expect(link).toHaveAttribute('href','https://openinfo.uz/reports/brbn-2025.pdf');
  const linkStyle=await link.evaluate(el=>{const s=getComputedStyle(el),box=el.parentElement.closest('div').getBoundingClientRect();
    return {size:parseFloat(s.fontSize),color:s.color,decoration:s.textDecorationLine,height:box.height,line:parseFloat(getComputedStyle(el.parentElement.closest('div')).lineHeight)};});
  const muted=await row('P/E по годовому темпу').locator('td .muted').first().evaluate(el=>getComputedStyle(el).color);
  expect(linkStyle.size).toBeLessThanOrEqual(12);
  expect(linkStyle.color).toBe(muted);
  expect(linkStyle.decoration).toBe('none');
  expect(linkStyle.height).toBeLessThanOrEqual(linkStyle.line*1.2);
  // Meanings stay under each label; "!" keeps the same text.
  await expect(row('P/E по годовому темпу').locator('.terminal-ratio-meaning')).toHaveText('Цена акции к прибыли на акцию, приведённой к году.');
  await row('P/E по годовому темпу').locator('.term-info-btn').focus();
  await expect(page.getByRole('tooltip')).toContainText('Цена акции к прибыли на акцию, приведённой к году.');
  await page.keyboard.press('Escape');
  await sector.screenshot({path:testInfo.outputPath(`quiet-ratios-${theme}.png`),animations:'disabled'});
  // Compact rows. A section's first row also carries the section heading, so it is measured separately.
  const heights=Object.fromEntries(await sector.locator('tbody tr').evaluateAll(rows=>rows.map(r=>[r.querySelector('th .terminal-ratio-label > span').textContent,r.getBoundingClientRect().height])));
  expect(heights['P/E по годовому темпу']).toBeLessThanOrEqual(56);
  expect(heights['Рентабельность активов (ROA)']).toBeLessThanOrEqual(56);
  expect(heights['Базовая прибыль на акцию (EPS)']).toBeLessThanOrEqual(92);
  expect(heights['Балансовая стоимость на акцию, сум']).toBeLessThanOrEqual(100);
  // Phones: nothing spills sideways and the reason is still shown.
  await page.setViewportSize({width:390,height:900});
  await expect(row('Базовая прибыль на акцию (EPS)').locator('td .muted').first()).toBeVisible();
  // The larger phone tap target must not cover the meaning under the label.
  const overlap=await row('P/E по годовому темпу').evaluate(r=>{const b=r.querySelector('.term-info-btn').getBoundingClientRect(),m=r.querySelector('.terminal-ratio-meaning').getBoundingClientRect();return b.bottom-m.top;});
  expect(overlap).toBeLessThanOrEqual(1);
  expect(await sector.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await sector.screenshot({path:testInfo.outputPath(`quiet-ratios-${theme}-390.png`),animations:'disabled'});
});

test('book value shows the reviewed share-count note when the issuer documents disagree',async({page})=>{
  await setup(page,'ru');
  const note='Число обычных акций 47 698 199 248 — по балансу на 30.09.2026, голосованию 03.09.2026 и реестру биржи; устав, зарегистрированный 14.08.2026, указывает 41 744 320 841.';
  await page.route('**/api/v1/issuers/*/ai-report**',route=>route.fulfill({json:{
    status:'available',period:'2026Q3',scope:'separate',issuer:{organization_type:'bank'},ratios:[
      {metric_code:'book_value_per_share',name_ru:'Балансовая стоимость на акцию, сум',value:116.15,unit:'UZS_per_share',
        note_ru:note,note_uz:'uz',note_en:'en',share_disclosure_url:'https://new-api.openinfo.uz/api/v2/reports/bank/quarter/1331/'},
      {metric_code:'eps_basic',name_ru:'Базовая прибыль на акцию (EPS)',value:null,unit:'UZS_per_share',reason_code:'INPUTS_MISSING',
        missing_inputs:['profit_ordinary','weighted_average_shares']},
    ]}}));
  await page.goto('/catalog?t=HMKB&f=RAT');
  const sector=page.locator('.terminal-report-ratios');
  const book=sector.getByRole('row').filter({has:page.getByText('Балансовая стоимость на акцию, сум',{exact:true})});
  await expect(book.locator('td')).toContainText('116,15 UZS/акция');
  await expect(book.locator('td .muted').filter({hasText:'41 744 320 841'})).toHaveText(note);
  expect(await textContrast(book.locator('td .muted').first())).toBeGreaterThanOrEqual(4.5);
  const eps=sector.getByRole('row').filter({has:page.getByText('Базовая прибыль на акцию (EPS)',{exact:true})});
  await expect(eps.locator('td')).toContainText('Отсутствуют или не подтверждены');
  await expect(eps.locator('td')).not.toContainText('41 744 320 841');
});

// Without a confirmed per-share value, an estimate from the period-end or
// exchange share count is shown grey, prefixed ≈ and labelled; confirmed
// values carry no marker and the CSV says which cells are estimates.
for(const theme of ['light','dark'])test(`an estimate fills an empty per-share row, marked and muted (${theme})`,async({page},testInfo)=>{
  await setup(page,'ru');
  await page.addInitScript(theme=>localStorage.setItem('uz_stock_analyzer_theme',theme),theme);
  const note='Оценка: 47 698 199 248 обычных акций на конец периода; по числу акций на конец периода, не среднее за период; дивиденды по привилегированным акциям не вычтены.';
  await page.route('**/api/v1/issuers/*/ai-report**',route=>route.fulfill({json:{
    status:'available',period:'2026Q3',scope:'separate',issuer:{organization_type:'bank'},ratios:[
      {metric_code:'book_value_per_share',name_ru:'Балансовая стоимость на акцию, сум',value:116.15,raw_result:'116.15',unit:'UZS_per_share'},
      {metric_code:'price_to_book',name_ru:'P/BV',value:0.7237,raw_result:'0.7237',unit:'ratio',market_as_of:'2026-12-07'},
      {metric_code:'eps_basic',name_ru:'Базовая прибыль на акцию (EPS)',value:null,unit:'UZS_per_share',reason_code:'EPS_INPUTS_MISSING',
        missing_inputs:['profit_ordinary','weighted_average_shares'],
        other_filing:{standard:'ifrs',scope:'consolidated',period:'2025',value:11,unit:'UZS_per_share',source_url:'https://openinfo.uz/reports/brbn-2025.pdf'},
        estimate:{value:5.442068,raw_result:'5.4420681046379525817',note_ru:note,note_uz:'uz',note_en:'en'}},
      {metric_code:'pe_annualized',name_ru:'P/E по годовому темпу',value:null,unit:'ratio',reason_code:'PE_ANNUALIZED_INPUTS_MISSING',
        missing_inputs:['eps_basic'],estimate:{value:11.58,raw_result:'11.58',note_ru:'Оценка: годовой темп × 12/9.',note_uz:'uz',note_en:'en'}},
    ]}}));
  await page.setViewportSize({width:1280,height:1000});
  await page.goto('/catalog?t=HMKB&f=RAT');
  const sector=page.locator('.terminal-report-ratios');
  const row=name=>sector.getByRole('row').filter({has:page.getByText(name,{exact:true})});
  const book=row('Балансовая стоимость на акцию, сум').locator('td');
  await expect(book).toHaveText('116,15 UZS/акция');
  await expect(book.locator('.terminal-ratio-estimate')).toHaveCount(0);
  // P/BV sits next to book value in this table, confirmed and unmarked.
  const pb=row('P/BV').locator('td');
  await expect(pb).toContainText('0,72 ×');
  await expect(pb.locator('.terminal-ratio-estimate')).toHaveCount(0);
  const eps=row('Базовая прибыль на акцию (EPS)').locator('td');
  const value=eps.locator('.terminal-ratio-estimate');
  await expect(value).toContainText('≈ 5,44 UZS/акция');
  await expect(value).toContainText('оценка');
  await expect(eps.locator('.muted').filter({hasText:'не вычтены'})).toHaveText(note);
  // The other filing's EPS stays beside the estimate.
  await expect(eps.getByRole('link',{name:/МСФО · консолидированная · 2025/})).toHaveAttribute('href','https://openinfo.uz/reports/brbn-2025.pdf');
  // The reason for the missing confirmed value stays reachable as a title.
  await expect(value).toHaveAttribute('title',/Отсутствуют или не подтверждены/);
  await expect(row('P/E по годовому темпу').locator('.terminal-ratio-estimate')).toContainText('≈ 11,58 ×');
  // Grey and quieter than a confirmed value, yet readable.
  const [estimateColor,confirmedColor]=await Promise.all([value.evaluate(el=>getComputedStyle(el).color),book.evaluate(el=>getComputedStyle(el).color)]);
  expect(estimateColor).not.toBe(confirmedColor);
  expect(await textContrast(value)).toBeGreaterThanOrEqual(4.5);
  const [download]=await Promise.all([page.waitForEvent('download'),sector.getByRole('button',{name:'CSV',exact:true}).click()]);
  const csv=await readDownload(download);
  expect(csv).toContain('≈5.44 (оценка)');
  expect(csv).not.toMatch(/≈-?\d+\.\d{5,}/);
  expect(csv).toContain('116.15');
  expect(csv).not.toContain('≈116');
  await page.setViewportSize({width:390,height:900});
  await expect(value).toBeVisible();
  // The label is never cut at the cell edge on a phone.
  expect(await eps.evaluate(td=>{const cell=td.getBoundingClientRect(),label=td.querySelector('.terminal-ratio-estimate-label').getBoundingClientRect();
    return label.right<=cell.right+0.5&&label.left>=cell.left-0.5;})).toBe(true);
  expect(await sector.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await sector.screenshot({path:testInfo.outputPath(`estimate-ratios-${theme}-390.png`),animations:'disabled'});
});

const ebitText={
  ru:{missing:'Нужна подтверждённая строка 100 формы 2',note:'Расходится с 240+180 на 92 %: крупные курсовые или разовые статьи',
      other:'Нужны подтверждённые строки 170 и 180 формы 2',fx:'Курсовые и прочие финансовые расходы'},
  uz:{missing:'2-shaklning 100-satri tasdiqlanishi kerak',note:'240+180 dan 92 % farq qiladi: katta kurs farqlari yoki bir martalik moddalar',
      other:'2-shaklning 170 va 180-satrlari tasdiqlanishi kerak',fx:'Kurs farqi va boshqa moliyaviy xarajatlar'},
  en:{missing:'Verified Form 2 line 100 is required',note:'Differs from 240+180 by 92%: large FX or one-off items',
      other:'Verified Form 2 lines 170 and 180 are required',fx:'FX and other finance costs'},
};
for(const lang of ['ru','uz','en'])test(`NSBU EBIT names line 100 and notes a large gap to 240+180 (${lang})`,async({page})=>{
  await setup(page,lang);
  const text=ebitText[lang];
  const names={name_ru:ebitText.ru.fx,name_uz:ebitText.uz.fx,name_en:ebitText.en.fx};
  let ebit={metric_code:'ebit',name_ru:'EBIT',name_uz:'EBIT',name_en:'EBIT',value:365426685,unit:'UZS_thousand',formula:'F2/100',
    control_value:30166395,control_deviation:0.9174,flags:['EBIT_CONTROL_DIVERGENCE']};
  let fx={metric_code:'fx_and_other_finance_cost',...names,value:384795179,unit:'UZS_thousand'};
  await page.route('**/api/v1/issuers/*/ai-report**',route=>route.fulfill({json:{
    status:'available',period:'2026Q3',scope:'separate',ratios:[ebit,fx]}}));
  await page.goto('/catalog?t=HMKB&f=RAT');
  const sector=page.locator('.terminal-sector-metrics');
  const row=name=>sector.getByRole('row').filter({has:page.getByText(name,{exact:true})});
  await expect(row('EBIT')).toContainText(text.note);
  await expect(row(text.fx)).not.toContainText(text.other);
  ebit={...ebit,value:null,flags:[],control_deviation:null,reason_code:'EBIT_INPUTS_MISSING'};
  fx={...fx,value:null,reason_code:'FX_OTHER_FINANCE_COST_INPUTS_MISSING'};
  await page.reload();
  await expect(row('EBIT')).toContainText(text.missing);
  await expect(row('EBIT')).not.toContainText(text.note);
  await expect(row(text.fx)).toContainText(text.other);
});
