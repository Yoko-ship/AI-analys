import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {filedBalance} from '../tests/fixtures/financial_columns/nsbu-balance.js';

const fixture = JSON.parse(readFileSync('e2e/fixtures/financial-columns.json', 'utf8'));
const templateFixture = JSON.parse(readFileSync('e2e/fixtures/financial-columns-template.json', 'utf8'));
const original = JSON.parse(readFileSync('tests/fixtures/openinfo/iptb_2026q3_complete_rows.json', 'utf8'));
const hmkbFixture = JSON.parse(readFileSync('e2e/fixtures/hmkb-overview.json', 'utf8'));
const hmkbLabels = JSON.parse(readFileSync('tests/fixtures/financial_columns/hmkb_overview_labels.json', 'utf8'));
const recentReports = JSON.parse(readFileSync('e2e/fixtures/hmkb-recent-reports.json', 'utf8'));

const publishedRatioCopy = {
  ru: {tab:'Коэффициенты',title:'Коэффициенты из отчётов компании',metric:'Показатель',roe:'Рентабельность капитала (ROE)',roa:'Рентабельность активов (ROA)',liquidity:'Текущая ликвидность',clear:'Сбросить поиск',empty:'Показатели не найдены'},
  uz: {tab:'Koeffitsiyentlar',title:'Kompaniya hisobotlaridagi koeffitsiyentlar',metric:'Ko‘rsatkich',roe:'Kapital rentabelligi (ROE)',roa:'Aktivlar rentabelligi (ROA)',liquidity:'Joriy likvidlik',clear:'Qidiruvni tozalash',empty:'Ko‘rsatkichlar topilmadi'},
  en: {tab:'Ratios',title:'Ratios reported by the company',metric:'Metric',roe:'Return on equity (ROE)',roa:'Return on assets (ROA)',liquidity:'Current Ratio',clear:'Clear search',empty:'No indicators found'},
};

for (const lang of ['ru','uz','en']) test(`published ratios use readable names and comparable year columns (${lang})`, async ({page},testInfo) => {
  const copy=publishedRatioCopy[lang], reports=structuredClone(recentReports);
  // The historical values reproduce the user's screenshot; 2020 adds zero/missing boundaries.
  reports.published_ratios=[
    ['2015',21.06,1.82,1.04],['2016',23.92,1.55,1.02],['2017',23.12,1.38,1.01],['2018',42.19,1.93,1.02],['2020',0,null,2.1],
  ].flatMap(([period,roe,roa,current])=>[
    {field:'roe',period,value:roe,unit:'%',source_url:`https://openinfo.uz/reports/${period}`},
    {field:'roa',period,value:roa,unit:'percent',source_url:`https://openinfo.uz/reports/${period}`},
    {field:'current_ratio',period,value:current,unit:'ratio',source_url:period==='2020'?null:`https://openinfo.uz/reports/${period}`},
  ]);
  const errors=[];
  page.on('pageerror', error=>errors.push(error.message));
  await page.setViewportSize({width:1440,height:1000});
  await setup(page,{ticker:'HMKB',func:'SUM',lang,reports,theme:lang==='en'?'dark':'light'});
  const terminal=page.getByTestId('financial-columns');
  await terminal.getByRole('tab',{name:copy.tab,exact:true}).click();
  const section=terminal.locator('.fc-published'), table=section.getByRole('table');
  await expect(table).toBeVisible();
  await expect(section.getByRole('heading',{name:copy.title,exact:true})).toBeVisible();
  await expect(table.getByRole('columnheader')).toHaveText([copy.metric,'2020','2018','2017','2016','2015']);
  await expect(table.getByRole('rowheader')).toHaveCount(3);
  for (const label of [copy.roe,copy.roa,copy.liquidity]) await expect(table.getByRole('rowheader').filter({hasText:label})).toHaveCount(1);
  await expect(section).not.toContainText('current_ratio');
  await expect(section).not.toContainText('percent');
  const roe=table.getByRole('row').filter({has:page.getByRole('rowheader').filter({hasText:copy.roe})});
  const roa=table.getByRole('row').filter({has:page.getByRole('rowheader').filter({hasText:copy.roa})});
  const liquidity=table.getByRole('row').filter({has:page.getByRole('rowheader').filter({hasText:copy.liquidity})});
  // ICU versions in Node and Chromium can differ for Uzbek decimal separators.
  const formatted=await page.evaluate(lang=>[0,42.19,23.12,23.92,21.06,2.1].map(value=>
    new Intl.NumberFormat(lang==='en'?'en-US':lang==='uz'?'uz-UZ':'ru-RU',{maximumFractionDigits:2}).format(value)),lang);
  await expect(roe.getByRole('cell')).toHaveText(formatted.slice(0,5).map(value=>`${value} %`));
  await expect(roa.getByRole('cell').first()).toHaveText('—');
  await expect(roa.getByRole('cell').first().getByRole('link')).toHaveCount(0);
  await expect(liquidity.getByRole('cell').first()).toHaveText(`${formatted[5]} ×`);
  await expect(liquidity.getByRole('cell').first().getByRole('link')).toHaveCount(0);
  const source=roe.getByRole('cell').nth(1).getByRole('link');
  await expect(source).toHaveAttribute('href','https://openinfo.uz/reports/2018');
  await expect(source).toHaveAccessibleName(new RegExp(`${copy.roe.replace(/[()]/g,'\\$&')}.*2018`));
  await source.focus();
  await expect(source).toBeFocused();
  await page.context().route('https://openinfo.uz/reports/**',route=>route.fulfill({contentType:'text/html',body:'Report fixture'}));
  const popup=page.waitForEvent('popup');
  await source.click();
  const report=await popup;
  await expect(report).toHaveURL('https://openinfo.uz/reports/2018');
  await report.close();
  const marker=roe.getByRole('button');
  await marker.focus();
  await expect(page.getByRole('tooltip')).toContainText(copy.roe);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await marker.blur();
  await page.mouse.move(0,0);
  await section.screenshot({path:testInfo.outputPath('published-ratios-desktop.png')});
  await terminal.getByRole('searchbox').fill(copy.liquidity);
  await expect(table.getByRole('rowheader')).toHaveCount(1);
  await expect(table.getByRole('rowheader')).toContainText(copy.liquidity);
  await terminal.getByRole('searchbox').fill('nothing-matches');
  await expect(section).toContainText(copy.empty);
  await section.getByRole('button',{name:copy.clear,exact:true}).click();
  await expect(terminal.getByRole('searchbox')).toHaveValue('');
  await expect(table.getByRole('rowheader')).toHaveCount(3);
  await page.setViewportSize({width:390,height:844});
  await expect(table.getByRole('rowheader')).toHaveCount(3);
  await section.scrollIntoViewIfNeeded();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await section.screenshot({path:testInfo.outputPath('published-ratios-mobile.png')});
  const scroll=section.getByRole('region');
  await scroll.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(()=>scroll.evaluate(el=>el.scrollLeft)).toBeGreaterThan(0);
  await scroll.evaluate(el=>{el.scrollLeft=el.scrollWidth;});
  await expect(roe.getByRole('cell').last().getByRole('link')).toBeInViewport();
  await expect(roe.getByRole('rowheader')).toBeInViewport();
  await section.screenshot({path:testInfo.outputPath('published-ratios-mobile-history.png')});
  expect(errors).toEqual([]);
});

test('ABKZ annual gross margin uses the filed profit and revenue in the Ratios tab', async ({page}) => {
  const reports = JSON.parse(readFileSync('e2e/fixtures/abkz-income-statement.json', 'utf8'));
  const components = ['gross_profit', 'revenue'].map(metric => {
    const row = reports.rows.find(r => r.metric_id === metric);
    return {...row.cells['2025'], source_code:row.source_code, raw_label:row.label,
      period_start:'2025-01-01', period_end:'2025-12-31'};
  });
  reports.ratios = [{id:'ratio:gross_margin', metric_id:'gross_margin', kind:'ratio',
    source_form:'RAT', label:'Gross margin', unit:'percent', cells:{'2025':{
      value:'19.90758959033495965188690326', quality:'valid', basis:'annual', annualized:false,
      period_start:'2025-01-01', period_end:'2025-12-31', formula:'gross_profit / revenue × 100', components,
    }}}];
  await setup(page, {ticker:'ABKZ', reports});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('tab', {name:'Ratios', exact:true}).click();
  const value = terminal.locator('tr[data-metric="gross_margin"] td').nth(1).getByRole('button');
  await expect(value).toHaveText('19.91');
  await value.click();
  await expect(page.getByRole('dialog')).toContainText('gross_profit / revenue');
});

test('HMKB current ratios show annualization and matching source periods',async({page},testInfo)=>{
  const reports=structuredClone(recentReports),end='2026-09-30';
  const source=(metric,period=end)=>reports.rows.find(r=>r.metric_id===metric).cells[period];
  reports.ratios=[
    ['roe','ROE','26.5133295211',true,'net_income / average(total_equity) × 100 × 12 / 9',
      [source('net_income'),source('total_equity','2025'),source('total_equity')]],
    ['roa','ROA','4.9162481672',true,'net_income / average(total_assets) × 100 × 12 / 9',
      [source('net_income'),source('total_assets','2025'),source('total_assets')]],
    ['cir','CIR',String(1819867178/4249412165*100),false,'operating costs / operating income before credit losses × 100',[]],
    ['nim','NIM',null,false,'net_interest_before_ecl / average(earning_assets) × 100 × 12 / 9',[]],
    ['cost_of_risk','Cost of risk',null,false,'loan credit loss cost / average(gross loans) × 100',[]],
  ].map(([metric_id,label,value,annualized,formula,components])=>({
    id:`ratio:${metric_id}`,metric_id,label,unit:'percent',source_form:'RAT',kind:'ratio',
    cells:Object.fromEntries(reports.columns.map(c=>[c.key,c.key===end?
      {value,quality:value==null?'missing':'valid',annualized,formula,components,
        period_start:'2026-01-01',period_end:end,basis:'ytd',reason:value==null?(metric_id==='nim'?'AVERAGE_EARNING_ASSETS_MISSING':'INPUTS_MISSING'):null}:
      {value:null,quality:'missing'}])),
  }));
  await setup(page,{ticker:'HMKB',func:'SUM',reports});
  const terminal=page.getByTestId('financial-columns');
  await terminal.getByRole('tab',{name:'Ratios',exact:true}).click();
  await expect(terminal.locator('tr[data-metric="roe"] th')).toContainText('· %');
  await expect(terminal.locator('tr[data-metric="roe"] th')).not.toContainText('thous.');
  const last=metric=>terminal.locator(`tr[data-metric="${metric}"] td`).last();
  await expect(last('roe')).toContainText('26.51');
  await expect(last('roe')).toContainText('annualized');
  await expect(last('roa')).toContainText('4.92');
  await expect(last('cir')).toHaveText('42.83');
  await expect(last('nim')).toContainText('A comparable average interest-earning asset base is missing.');
  const bankGroup=terminal.getByRole('button',{name:/Banking ratios/});
  await expect(bankGroup).toHaveAttribute('aria-expanded','true');
  await bankGroup.click();
  for(const metric of ['nim','cir','cost_of_risk']) await expect(terminal.locator(`tr[data-metric="${metric}"]`)).toHaveCount(0);
  await expect(last('roe')).toBeVisible();
  await bankGroup.click();
  // Ratio and owner exports must not inherit the income/balance tab filter.
  for (const name of ['CSV', 'XLSX']) {
    const url = new URL(await terminal.getByRole('link', {name, exact:true}).getAttribute('href'), page.url());
    expect(url.searchParams.get('statement')).toBe('all');
    expect(url.searchParams.get('view')).toBe('template');
  }
  await terminal.getByRole('tab', {name:'Shareholders', exact:true}).click();
  await expect(terminal.getByRole('link', {name:'CSV', exact:true})).toHaveCount(0);
  await terminal.getByRole('tab', {name:'Ratios', exact:true}).click();
  await last('roe').getByRole('button').click();
  const passport=page.getByRole('dialog',{name:'Source passport'});
  await expect(passport).toContainText('2026-01-01 — 2026-09-30');
  await expect(passport).toContainText('2025-12-31');
  await expect(passport).toContainText('× 12 / 9');
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await last('nim').getByRole('button').click();
  await expect(passport).toContainText('A comparable average interest-earning asset base is missing.');
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await terminal.locator('.fc-table').scrollIntoViewIfNeeded();
  await page.screenshot({path:testInfo.outputPath('hmkb-current-ratios.png')});
  await page.setViewportSize({width:390,height:844});
  await terminal.locator('.fc-scroll').evaluate(el=>{el.scrollLeft=el.scrollWidth;});
  await expect(last('roe')).toContainText('26.51');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('CBSK ratios show usable values with warnings and explain unavailable values on mobile', async ({page}, testInfo) => {
  const evidence=JSON.parse(readFileSync('tests/fixtures/financial_columns/reconciliation_reports.json','utf8')).CBSK;
  const doc=evidence.documents.find(d=>d.period_end==='2026-09-30');
  const filed=doc.rows.find(r=>r.metric_id==='net_income');
  const reason='SOURCE_NET_PROFIT_MISMATCH';
  const profit={...filed,...filed.current,quality:'warn',reason,period_start:'2026-01-01',period_end:doc.period_end,
    reconciliation_issues:[{code:reason,severity:'warn',difference:'-31248',unit:'UZS_thousand',reported_total:'33451374',reconciled_total:'33420126'}]};
  const sourceRows=['total_assets','total_equity','net_income'].map(metric=>{
    const row=doc.rows.find(r=>r.metric_id===metric);
    return {...row,id:`${row.source_form}:${row.source_code}`,label:row.raw_label,
      cells:Object.fromEntries(evidence.documents.map(d=>{
        const source=d.rows.find(r=>r.metric_id===metric);
        return [d.period_end.endsWith('12-31')?d.period_end.slice(0,4):d.period_end,{...source,...source.current}];
      }))};
  });
  const reports={...structuredClone(recentReports),ticker:'CBSK',issuer_name:evidence.issuer_name,
    rows:sourceRows,overview_rows:sourceRows,
    ratios:[['roe','ROE','24.12039585222919782581105131'],['roa','ROA','20.87533122811144977968666155'],['roce','ROCE','22.60']].map(([metric_id,label,value])=>({
      id:`ratio:${metric_id}`,metric_id,label,unit:'percent',source_form:'RAT',kind:'ratio',cells:{
        '2024':{value:null,quality:'blocked',reason:'INCOMPATIBLE_OR_BLOCKED_INPUTS',components:[{...profit,quality:'blocked'}]},
        '2025':{value:0,quality:'valid'},
        '2026-09-30':metric_id==='roce' ? {value,quality:'valid',annualized:false,basis:'ytd'}
          : {value,quality:'warn',annualized:true,reason,components:[profit]},
      },
    })),published_ratios:[]};
  await page.setViewportSize({width:390,height:844});
  await setup(page,{ticker:'CBSK',reports});
  const terminal=page.getByTestId('financial-columns');
  await terminal.getByRole('tab',{name:'Ratios',exact:true}).click();
  const roe=terminal.locator('tr[data-metric="roe"]'), current=roe.locator('td').last();
  await expect(current).toContainText('24.12');
  await expect(current.locator('.fc-value-reason')).toContainText('Source totals do not reconcile');
  await expect(roe.locator('td').first()).toContainText('Calculation blocked');
  await expect(roe.locator('td').nth(1)).toHaveText('0');
  const roce = terminal.locator('tr[data-metric="roce"] td');
  await expect(roce.last()).toContainText('22.6');
  await expect(roce.last()).not.toContainText('annualized');
  await expect(roce.first()).toContainText('Calculation blocked');
  await terminal.locator('.fc-scroll').evaluate(el=>{el.scrollLeft=el.scrollWidth;});
  await current.getByRole('button').click();
  const passport=page.getByRole('dialog',{name:'Source passport'});
  await expect(passport).toContainText('33,451,374');
  await expect(passport).toContainText('33,420,126');
  await expect(passport).toContainText('-31,248');
  await expect(passport).toContainText('thousand UZS');
  await passport.getByRole('button',{name:'Close',exact:true}).click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await terminal.screenshot({path:testInfo.outputPath('cbsk-ratio-warnings-mobile.png')});
});

test('balance rows belong to BS while SUM and PL retain income rows',async({page},testInfo)=>{
  await setup(page,{ticker:'HMKB',func:'SUM',reports:recentReports});
  const terminal=page.getByTestId('financial-columns');
  await expect(terminal.locator('tr[data-metric="interest_income"]')).toBeVisible();
  await expect(terminal.locator('tr[data-metric="cash"]')).toHaveCount(0);
  await page.getByRole('button',{name:/BS Balance/}).click();
  await expect(terminal.locator('tr[data-metric="cash"]')).toBeVisible();
  await expect(terminal.locator('tr[data-metric="interest_income"]')).toHaveCount(0);
  await expect(terminal.getByRole('link',{name:'CSV',exact:true})).toHaveAttribute('href',/statement=balance/);
  await terminal.getByRole('button',{name:'Chart',exact:true}).click();
  await expect(terminal.locator('.fc-balance-pies')).toHaveCount(1);
  await expect(terminal.locator('[data-balance-chart="assets"]')).toContainText('Assets');
  await expect(terminal.locator('[data-balance-chart="funding"]')).toContainText('Liabilities and equity');
  await expect(terminal.locator('.fc-chart-metric').filter({hasText:'Итого процентных доходов'})).toHaveCount(0);
  await expect(terminal.locator('.fc-chart')).toHaveCount(0);
  await terminal.getByRole('button',{name:'Table',exact:true}).click();
  await terminal.getByRole('tab',{name:'Original forms',exact:true}).click();
  await expect(terminal.locator('tr[data-metric="interest_income"]')).toHaveCount(0);
  await terminal.locator('.fc-table').scrollIntoViewIfNeeded();
  await page.screenshot({path:testInfo.outputPath('balance-tab.png'),animations:'disabled'});
  await page.getByRole('button',{name:/PL Profit/}).click();
  await expect(terminal.locator('tr[data-metric="cash"]')).toHaveCount(0);
  await expect(terminal.locator('tr[data-metric="interest_income"]')).toBeVisible();
  await expect(terminal.getByRole('link',{name:'XLSX',exact:true})).toHaveAttribute('href',/statement=income/);
});

for (const [width, theme] of [[1440, 'dark'], [390, 'light']]) test(`balance overview uses period-selectable pies at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 950});
  await setup(page, {ticker: 'HMKB', func: 'BS', reports: recentReports, theme});
  const terminal = page.getByTestId('financial-columns');
  const sourceHint = terminal.getByText('Select an amount to inspect its source.', {exact: true});
  await expect(sourceHint).toBeVisible();
  const search = terminal.getByRole('searchbox', {name: 'Search metrics'});
  await search.fill('unmatched metric');
  await expect(terminal.getByRole('link', {name: 'CSV'})).toHaveAttribute('href', /query=unmatched\+metric/);
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();
  const balance = terminal.getByRole('region', {name: 'Balance composition'});
  await expect(search).toHaveCount(0);
  await expect(terminal.getByRole('link', {name: 'CSV'})).not.toHaveAttribute('href', /query=unmatched/);
  await expect(sourceHint).toHaveCount(0);
  const periods = balance.getByRole('group', {name: 'Reporting period'});
  await expect(periods.getByRole('button', {name: '2026 · 9M', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(balance.getByRole('img')).toHaveCount(2);
  await expect(balance.locator('details')).toHaveCount(4);
  await expect(balance.locator('details[open]')).toHaveCount(0);
  await expect(balance.locator('.fc-balance-legend').first()).toBeHidden();
  await expect(balance.getByRole('table', {name: 'All statement rows', includeHidden: true})).toBeHidden();
  const compactBoxes = await balance.locator('[data-balance-chart]').evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect();
    return {top: box.top, bottom: box.bottom, left: box.left, right: box.right};
  }));
  if (width === 1440) {
    expect(Math.max(...compactBoxes.map(box => box.top)) - Math.min(...compactBoxes.map(box => box.top))).toBeLessThan(1);
    expect(compactBoxes[0].right).toBeLessThanOrEqual(compactBoxes[1].left);
    expect(compactBoxes[1].right).toBeLessThanOrEqual(compactBoxes[2].left);
    expect(Math.max(...compactBoxes.map(box => box.bottom)) - compactBoxes[0].top).toBeLessThan(550);
  }
  const assetDetails = balance.locator('[data-balance-chart="assets"] summary');
  await assetDetails.focus();
  await page.keyboard.press('Enter');
  await expect(balance.locator('details[open]')).toHaveCount(1);
  await expect(balance.locator('[data-balance-chart="assets"] .fc-balance-legend')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(balance.locator('details[open]')).toHaveCount(0);
  await balance.screenshot({path: testInfo.outputPath('balance-compact.png')});
  await revealBalanceDetails(balance);
  const detailRows = balance.getByRole('table', {name: 'All statement rows'});
  await expect(detailRows).toBeVisible();
  await expect(detailRows.locator('tbody tr')).toHaveCount(recentReports.rows.filter(row => row.kind === 'stock' && row.source_form !== 'DERIVED').length);
  const grossLoans = detailRows.locator('tr[data-statement-row="BANK_BS:7а"]');
  await expect(grossLoans).toContainText(new Intl.NumberFormat('en-US', {maximumFractionDigits: 2}).format(
    Number(recentReports.rows.find(row => row.metric_id === 'loans_gross').cells['2026-09-30'].value)));
  await expect(terminal.locator('.fc-chart')).toHaveCount(0);
  const assets = balance.locator('[data-balance-chart="assets"]');
  const funding = balance.locator('[data-balance-chart="funding"]');
  const equity = balance.locator('[data-balance-chart="equity"]');
  await expect(equity.getByRole('status')).toContainText('Not enough verified');
  await expect(equity.getByRole('img')).toHaveCount(0);
  const equityCapital = equity.locator('[data-balance-value="share_capital"] strong');
  const capitalReading = key => new Intl.NumberFormat('en-US', {maximumFractionDigits: 2}).format(
    Number(recentReports.rows.find(row => row.metric_id === 'share_capital').cells[key].value));
  await expect(equityCapital).toContainText(capitalReading('2026-09-30'));
  const loan = assets.locator('[data-pie-slice="loans_leases_net"]');
  await expect(loan).toHaveAttribute('aria-label', /30,908,613,408/);
  await expect(assets.locator('[data-pie-slice="loans_gross"]')).toHaveCount(0);
  await expect(funding.locator('[data-pie-slice="total_equity"]')).toHaveAttribute('aria-label', /8,185,132,247/);
  await loan.focus();
  await expect(assets.getByRole('status')).toContainText('30,908,613,408');
  await loan.click();
  await expect(assets.getByRole('status')).toContainText('%');
  await periods.getByRole('button', {name: '2024', exact: true}).click();
  await expect(detailRows.getByRole('columnheader').last()).toHaveText('2024');
  await expect(assets).toContainText('28,708,226,712');
  await expect(assets.getByRole('status')).toContainText('2024');
  await expect(equityCapital).toContainText(capitalReading('2024'));
  const allRowsToggle = balance.locator('.fc-balance-statement-details > summary');
  await allRowsToggle.click();
  await expect(detailRows).toBeHidden();
  await allRowsToggle.click();
  await expect(detailRows).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const boxes = await balance.locator('[data-balance-chart]').evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect();
    return {left: box.left, right: box.right, top: box.top, bottom: box.bottom};
  }));
  expect(boxes.every(box => box.left >= 0 && box.right <= width)).toBe(true);
  if (width === 390) expect(boxes[1].top).toBeGreaterThanOrEqual(boxes[0].bottom);
  await balance.screenshot({path: testInfo.outputPath('balance-pies.png')});
  await terminal.getByRole('button', {name: 'Table', exact: true}).click();
  await expect(balance).toHaveCount(0);
  await expect(search).toHaveValue('unmatched metric');
  await search.clear();
  await expect(terminal.locator('tr[data-metric="cash"]')).toBeVisible();
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();
  await terminal.getByRole('tab', {name: 'Original forms', exact: true}).click();
  await expect(balance).toHaveCount(0);
  await expect(terminal.locator('.fc-chart')).toBeVisible();
  await terminal.getByRole('tab', {name: 'Ratios', exact: true}).click();
  await expect(balance).toHaveCount(0);
});

test('Form 1 shows asset components above every filed row on mobile', async ({page}) => {
  const definitions = [
    ['012', 'ppe', 30], ['022', 'intangibles', 0], ['030', 'long_term_investments', 30],
    ['050', 'investments_subsidiaries', 20], ['130', 'noncurrent_assets', 60],
    ['140', 'inventory', 35], ['320', 'cash', 5], ['381', null, null],
    ['390', 'current_assets', 40], ['400', 'total_assets', 100],
    ['480', 'total_equity', 20], ['770', 'total_liabilities', 80],
  ];
  const chart_rows = definitions.map(([source_code, metric_id, value]) => ({
    id: `F1:${source_code}`, source_form: 'F1', source_code, metric_id, label: metric_id || 'Unmapped filed row',
    kind: 'stock', unit: 'UZS_thousand', cells: {
      '2025': {value, quality: value == null ? 'missing' : 'valid', period_end: '2025-12-31',
        currency: 'UZS', unit_scale: '1000', source_version: 'filed-form-1'},
    },
  }));
  const reports = {ok: true, presentation: 'template', ticker: 'TEST', issuer_id: 'test-issuer',
    scope: 'separate', standard: 'NSBU', chart_rows,
    rows: chart_rows.filter(row => ['total_assets', 'ppe', 'cash'].includes(row.metric_id)),
    columns: [{key: '2025', label: '2025', end: '2025-12-31', basis: 'annual'}]};
  await page.setViewportSize({width: 390, height: 844});
  await setup(page, {ticker: 'TEST', func: 'BS', reports});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();
  const balance = terminal.getByRole('region', {name: 'Balance composition'});
  const assets = balance.locator('[data-balance-chart="assets"]');
  await expect(assets.locator('[data-pie-slice="long_term_investments"]')).toHaveAttribute('aria-label', /30%/);
  await expect(assets.locator('[data-pie-slice="inventory"]')).toHaveAttribute('aria-label', /35%/);
  await expect(assets.locator('[data-pie-slice="noncurrent_assets"], [data-pie-slice="investments_subsidiaries"]')).toHaveCount(0);
  await revealBalanceDetails(balance);
  const table = balance.getByRole('table', {name: 'All statement rows'});
  await expect(table.locator('tbody tr')).toHaveCount(chart_rows.length);
  await expect(table.locator('[data-statement-row="F1:050"] td')).toContainText('20');
  await expect(table.locator('[data-statement-row="F1:022"] td')).toContainText('0');
  await expect(table.locator('[data-statement-row="F1:381"] td')).toContainText('—');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

for (const ticker of ['UZAL', 'UZTL', 'KFSK']) test(`${ticker} shows balance pies and every filed row on mobile`, async ({page}, testInfo) => {
  const reports = filedBalance(ticker);
  await page.setViewportSize({width: 390, height: 844});
  await setup(page, {ticker, func: 'BS', reports});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();
  const balance = terminal.getByRole('region', {name: 'Balance composition'});
  await expect(balance.getByRole('img')).toHaveCount(3);
  await revealBalanceDetails(balance);
  const table = balance.getByRole('table', {name: 'All statement rows'});
  await expect(table.locator('tbody tr')).toHaveCount(reports.chart_rows.length);
  for (const row of reports.chart_rows) {
    await expect(table.locator(`[data-statement-row="${row.id}"] th`)).toContainText(row.label);
  }
  const equity = balance.locator('[data-balance-chart="equity"]');
  await expect(equity.getByRole('heading', {name: 'Sources of equity', exact: true})).toBeVisible();
  await expect(equity.locator('[data-balance-value]')).toHaveCount(7);
  const shareCapital = reports.rows.find(row => row.metric_id === 'share_capital').cells['2025'].value;
  await expect(equity.locator('[data-pie-slice="share_capital"]')).toHaveAttribute('aria-label',
    new RegExp(new Intl.NumberFormat('en-US', {maximumFractionDigits: 2}).format(shareCapital)));
  await expect(equity.locator('[data-pie-slice="total_equity"]')).toHaveCount(0);
  await expect(equity.locator('[data-balance-value="treasury_shares"]')).toContainText('0');
  await equity.locator('[data-pie-slice="share_capital"]').focus();
  await expect(equity.getByRole('status')).toContainText('%');
  await equity.locator('[data-balance-value="reserve_capital"] button').click();
  await expect(equity.getByRole('status')).toContainText('Reserve capital');
  await equity.screenshot({path: testInfo.outputPath('equity-mobile.png')});
  if (ticker === 'KFSK') {
    const funding = balance.locator('[data-balance-chart="funding"]');
    await expect(funding.locator('[data-pie-slice="insurance_reserves_net"]')).toHaveAttribute('aria-label', /259,436,970.5/);
    await expect(funding.locator('[data-pie-slice="nonreserve_liabilities"]')).toHaveAttribute('aria-label', /126,355,416.5/);
    await expect(funding.locator('[data-pie-slice="insurance_reserves_gross"]')).toHaveCount(0);
    await expect(table.locator('[data-statement-row="INSURANCE_BS:580"] td')).toContainText('728,597,206.3');
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await balance.screenshot({path: testInfo.outputPath('issuer-balance.png')});
  if (ticker === 'KFSK') {
    await page.setViewportSize({width: 1440, height: 1000});
    await equity.screenshot({path: testInfo.outputPath('equity-desktop.png')});
    for (const details of await balance.locator('details').all()) await details.locator(':scope > summary').click();
    await expect(balance.locator('details[open]')).toHaveCount(0);
    const tops = await balance.getByRole('img').evaluateAll(images => images.map(image => image.getBoundingClientRect().top));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1);
    await balance.screenshot({path: testInfo.outputPath('balance-desktop-compact.png')});
  }
});

test('balance pies explain blocked totals, preserve negative equity and allow zero equity', async ({page}) => {
  const reports = structuredClone(recentReports);
  const equity = reports.rows.find(row => row.metric_id === 'total_equity');
  equity.cells['2024'] = {...equity.cells['2024'], value: '0', raw_value: '0', quality: 'valid'};
  const liabilities = reports.rows.find(row => row.metric_id === 'total_liabilities').cells['2024'];
  const assets = reports.rows.find(row => row.metric_id === 'total_assets').cells['2024'];
  Object.assign(liabilities, {value: assets.value, raw_value: assets.raw_value});
  equity.cells['2025'] = {...equity.cells['2025'], value: '-6704709904', raw_value: '-6704709904', quality: 'warn'};
  equity.cells['2026-09-30'] = {...equity.cells['2026-09-30'], value: '8185132247', quality: 'blocked'};
  await setup(page, {ticker: 'HMKB', func: 'BS', reports});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();
  const balance = terminal.getByRole('region', {name: 'Balance composition'});
  const funding = balance.locator('[data-balance-chart="funding"]');
  const periods = balance.getByRole('group', {name: 'Reporting period'});
  await revealBalanceDetails(balance);
  await expect(funding.getByRole('img')).toHaveCount(0);
  await expect(funding.getByRole('status')).toContainText('Not enough verified');
  await expect(funding.locator('[data-balance-value="total_equity"]')).toContainText('—');
  await periods.getByRole('button', {name: '2025', exact: true}).click();
  await expect(funding.getByRole('img')).toHaveCount(0);
  await expect(funding.getByRole('status')).toContainText('negative');
  await expect(funding.locator('[data-balance-value="total_equity"]')).toContainText('-6,704,709,904');
  await periods.getByRole('button', {name: '2024', exact: true}).click();
  await expect(funding.getByRole('img')).toBeVisible();
  await expect(funding.locator('[data-pie-slice="total_equity"]')).toHaveCount(0);
  await expect(funding.locator('[data-balance-value="total_equity"]')).toContainText('0');
});

test('balance funding shows no aggregate when units differ', async ({page}) => {
  const reports = structuredClone(recentReports);
  const equity = reports.rows.find(row => row.metric_id === 'total_equity');
  equity.unit = 'UZS';
  equity.cells['2026-09-30'].value = String(Number(equity.cells['2026-09-30'].raw_value) * 1000);
  await setup(page, {ticker: 'HMKB', func: 'BS', reports});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();
  const funding = terminal.locator('[data-balance-chart="funding"]');
  await expect(funding.getByRole('status')).toContainText('units do not match');
  await expect(funding.locator('.fc-balance-total')).toHaveText('—');
  await expect(funding.getByRole('img')).toHaveCount(0);
  await expect(funding.getByRole('status')).toContainText('Equity · BANK_BS 30');
  await expect(funding.getByText('Difference', {exact: true})).toHaveCount(0);
});

for (const width of [1440, 390]) test(`balance tolerance and warnings follow the selected filing at ${width}px`, async ({page}, testInfo) => {
  const reports = filedBalance('UZTL');
  reports.ticker = 'DEMO';
  // The 2025 filing is untouched. The adjacent periods exercise both sides of the cutoff.
  const synthetic = [
    ['2024', '2024', '2024-12-31', 'annual', {
      total_assets: 12700, noncurrent_assets: 10000.25, current_assets: 2720, ppe: 10000.25, inventory: 2720,
      total_liabilities: 5700, total_equity: 6000, share_capital: 6020.01,
    }],
    ['2026-09-30', '2026 · 9M', '2026-09-30', 'ytd', {
      total_assets: 13900000000.25, noncurrent_assets: 10000000000.25, current_assets: 3900001020,
      total_liabilities: 7300000000, total_equity: 6599999000.125,
    }],
  ];
  for (const [key, label, end, basis, amounts] of synthetic) {
    reports.columns.push({key, label, end, basis});
    for (const row of reports.chart_rows) {
      const value = amounts[row.metric_id] ?? 0;
      row.cells[key] = {...row.cells['2025'], period_end: end, quality: 'valid', value, raw_value: value,
        source_url: null, source_version: `fixture-${key}`};
    }
  }
  reports.columns.sort((a, b) => a.end.localeCompare(b.end));
  await page.setViewportSize({width, height: 950});
  await setup(page, {ticker: 'DEMO', func: 'BS', lang: 'ru', reports, theme: 'dark'});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'График', exact: true}).click();
  const balance = terminal.getByRole('region', {name: 'Структура баланса'});
  const periods = balance.getByRole('group', {name: 'Отчётный период'});
  const assets = balance.locator('[data-balance-chart="assets"]');
  const funding = balance.locator('[data-balance-chart="funding"]');
  const equity = balance.locator('[data-balance-chart="equity"]');
  const stats = terminal.locator('.fc-stats');
  const statsAssets = stats.locator('div').filter({hasText: 'Активы'});

  await expect(periods.getByRole('button', {name: '2026 · 9M', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await periods.getByRole('button', {name: '2024', exact: true}).click();
  await expect(statsAssets).toContainText('12 700');
  await expect(statsAssets).toContainText('2024 · тыс. UZS');
  for (const [panel, total] of [[assets, '12 700'], [funding, '12 700'], [equity, '6 000']]) {
    await expect(panel.getByRole('img')).toBeVisible();
    await expect(panel.locator('.fc-balance-total')).toHaveText(`${total} тыс. UZS`);
    await expect(panel.locator('.fc-balance-unavailable')).toHaveCount(0);
  }
  await expect(equity.locator('[data-pie-slice="share_capital"]')).toHaveAttribute('aria-label', /6\s020,01/);
  await expect(funding.locator('[data-pie-slice="total_equity"]')).toHaveAttribute('aria-label', /51,28%/);
  await balance.screenshot({path: testInfo.outputPath('balance-within-tolerance.png')});

  await periods.getByRole('button', {name: '2026 · 9M', exact: true}).click();
  await expect(funding.getByRole('img')).toHaveCount(0);
  const fundingWarning = funding.getByRole('status');
  await expect(fundingWarning).toContainText('Обязательства и капитал не сходятся с итогом активов.');
  await expect(fundingWarning).toContainText('DEMO · 2026 · 9M');
  for (const line of ['Обязательства · F1 770', 'Капитал · F1 480', 'Итог активов · F1 400'])
    await expect(fundingWarning).toContainText(line);
  await expect(fundingWarning).toContainText('7 300 000 000 + 6 599 999 000,125 = 13 899 999 000,125 тыс. UZS');
  await expect(fundingWarning).toContainText('13 899 999 000,125 − 13 900 000 000,25 = −1 000,125 тыс. UZS');
  await funding.screenshot({path: testInfo.outputPath('fixture-funding-warning.png')});

  await expect(assets.getByRole('img')).toHaveCount(0);
  const assetWarning = assets.getByRole('status');
  await expect(assetWarning).toContainText('Разделы активов не сходятся с итогом активов.');
  await expect(assetWarning).toContainText('DEMO · 2026 · 9M');
  for (const line of ['Долгосрочные активы · F1 130', 'Текущие активы · F1 390', 'Итог активов · F1 400'])
    await expect(assetWarning).toContainText(line);
  await expect(assetWarning).toContainText('10 000 000 000,25 + 3 900 001 020 = 13 900 001 020,25 тыс. UZS');
  await expect(assetWarning).toContainText('13 900 001 020,25 − 13 900 000 000,25 = +1 020 тыс. UZS');
  await assets.screenshot({path: testInfo.outputPath('fixture-assets-warning.png')});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

  await periods.getByRole('button', {name: '2025', exact: true}).click();
  await expect(balance.getByRole('img')).toHaveCount(3);
  await expect(balance.locator('.fc-balance-unavailable')).toHaveCount(0);
});

test('balance legends withhold duplicate amounts and readings from another period', async ({page}) => {
  const reports = structuredClone(recentReports);
  const equity = reports.rows.find(row => row.metric_id === 'total_equity');
  const duplicate = structuredClone(equity);
  duplicate.id += '-duplicate';
  duplicate.cells = {'2026-09-30': {...equity.cells['2026-09-30'], value: '999'}};
  equity.cells['2025'].period_end = '2024-12-31';
  const loans = reports.rows.find(row => row.metric_id === 'loans_gross');
  Object.assign(loans.cells['2025'], {quality: 'warn', reason: 'CONFLICTING_SOURCE_VALUES'});
  reports.rows.push(duplicate);
  await setup(page, {ticker: 'HMKB', func: 'BS', reports});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();
  const funding = terminal.locator('[data-balance-chart="funding"]');
  const reading = funding.locator('[data-balance-value="total_equity"] strong');
  await revealBalanceDetails(terminal.locator('.fc-balance-pies'));
  await expect(reading).toHaveText('—');
  const details = terminal.getByRole('table', {name: 'All statement rows'});
  const equityValues = details.locator('[data-statement-row^="BANK_BS:30"] td');
  for (const value of await equityValues.all()) await expect(value).toContainText('\u2014');
  await terminal.getByRole('button', {name: '2025', exact: true}).click();
  await revealBalanceDetails(terminal.locator('.fc-balance-pies'));
  await expect(reading).toHaveText('\u2014');
  await expect(equityValues.first()).toContainText('\u2014');
  const warned = details.locator('[data-statement-row="BANK_BS:7а"] td button');
  await expect(warned).toHaveAttribute('title', 'Review');
  await warned.click();
  const passport = page.getByRole('dialog', {name: 'Source passport'});
  await expect(passport).toContainText('Source amounts disagree and need review.');
});

test('a non-admin cannot open balance charts through the catalog', async ({page}) => {
  const requests = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('/financials/columns')) requests.push(request.url());
  });
  await setup(page, {ticker: 'HMKB', func: 'BS', reports: recentReports, isAdmin: false});
  await expect(page.getByRole('heading', {name: 'Administrators only'})).toBeVisible();
  await expect(page.getByTestId('financial-columns')).toHaveCount(0);
  expect(requests).toEqual([]);
});

for (const theme of ['light', 'dark']) test(`HMKB chart shows all metrics with individual and group toggles (${theme})`, async ({page}, testInfo) => {
  await setup(page, {ticker:'HMKB', func:'BS', reports:{...recentReports, rows: recentReports.overview_rows}, theme});
  const terminal=page.getByTestId('financial-columns');
  await terminal.getByRole('tab',{name:'Original forms',exact:true}).click();
  await terminal.getByRole('button',{name:'Chart',exact:true}).click();
  const chart=terminal.locator('.fc-chart');
  await expect(chart.locator('select')).toHaveCount(0);
  const metrics=chart.locator('.fc-chart-metric');
  await expect(metrics).toHaveCount(16);
  await chart.getByRole('button',{name:'Show all',exact:true}).click();
  await expect(chart.locator('[data-chart-series]')).toHaveCount(16);
  const palette = await terminal.locator('[data-chart-series]').evaluateAll(series => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    return series.map(node => {
      context.fillStyle = getComputedStyle(node).fill;
      context.fillRect(0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
    });
  });
  expect(new Set(palette.map(rgb => rgb.join(','))).size).toBe(8);
  for (const [red, green, blue] of palette) {
    expect(blue).toBeGreaterThanOrEqual(Math.max(red, green));
  }
  const loans=chart.getByRole('button',{name:'Кредиты и лизинговые операции, брутто · 7а',exact:true});
  const leases=chart.getByRole('button',{name:'Кредиты и лизинговые операции, брутто · 7б',exact:true});
  const loanSeries=chart.locator('[data-chart-series]').filter({hasText:'Кредиты и лизинговые операции, брутто · 7а'});
  const leaseSeries=chart.locator('[data-chart-series]').filter({hasText:'Кредиты и лизинговые операции, брутто · 7б'});
  await expect(loanSeries.locator('rect')).toHaveCount(3);
  await expect(loanSeries).toContainText('30,361,825,389');
  await expect(leaseSeries).toContainText('1,056,352,067');
  await expect(chart).not.toContainText('31,418,177,456');
  await leaseSeries.locator('rect').last().click();
  await expect(chart.locator('.fc-chart-reading')).toContainText('1,056,352,067');
  const color=await leaseSeries.getAttribute('fill');
  await loans.click();
  await expect(loans).toHaveAttribute('aria-pressed','false');
  await expect(loanSeries).toHaveCount(0);
  await expect(leaseSeries).toHaveAttribute('fill',color);
  await expect(chart.locator('[data-chart-series]')).toHaveCount(15);
  const assets=chart.getByRole('button',{name:'Баланс банка · активы',exact:true});
  await expect(assets).toHaveAttribute('aria-pressed','mixed');
  await assets.click();
  await expect(chart.locator('[data-chart-series]')).toHaveCount(16);
  await assets.click();
  await expect(chart.locator('[data-chart-series]')).toHaveCount(7);
  await expect(loans).toHaveAttribute('aria-pressed','false');
  await expect(leases).toHaveAttribute('aria-pressed','false');
  await chart.getByRole('button',{name:'Hide all',exact:true}).click();
  await expect(chart.getByRole('status')).toContainText('Select metrics above');
  await expect(chart.locator('[data-chart-series]')).toHaveCount(0);
  await loans.focus();
  await page.keyboard.press('Space');
  await expect(loanSeries.locator('rect')).toHaveCount(3);
  await expect(chart.getByRole('status')).toHaveCount(0);
  await chart.getByRole('button',{name:'Show all',exact:true}).click();
  await chart.getByRole('button',{name:'Ungrouped',exact:true}).click();
  await expect(chart.locator('.fc-chart-group-toggle')).toHaveCount(0);
  await expect(metrics).toHaveCount(16);
  await chart.getByRole('button',{name:'By section',exact:true}).click();
  await expect(chart.locator('.fc-chart-group-toggle')).toHaveCount(2);
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:testInfo.outputPath(`hmkb-grouped-chart-${theme}.png`), fullPage:true, animations:'disabled'});
  await page.setViewportSize({width:390,height:844});
  await expect(metrics).toHaveCount(16);
  const bounds=await metrics.evaluateAll(nodes=>nodes.map(n=>({left:n.getBoundingClientRect().left,right:n.getBoundingClientRect().right})));
  expect(bounds.every(b=>b.left>=0&&b.right<=390)).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:testInfo.outputPath(`hmkb-grouped-chart-${theme}-mobile.png`), fullPage:true, animations:'disabled'});
});

test('chart keeps units separate and never draws missing or blocked values as zero', async ({page}) => {
  const reports=structuredClone(recentReports);
  const cells=(values,quality='valid')=>Object.fromEntries(reports.columns.map((c,i)=>[c.key,{value:values[i],quality}]));
  reports.ratios=[
    {id:'roe',metric_id:'roe',label:'ROE',unit:'percent',source_form:'RAT',cells:cells([0,-5,null])},
    {id:'leverage',metric_id:'debt_to_equity',label:'Leverage',unit:'ratio',source_form:'RAT',cells:cells([1.7,null,2])},
    {id:'blocked',metric_id:'roa',label:'Blocked',unit:'percent',source_form:'RAT',cells:cells([99,99,99],'blocked')},
  ];
  await setup(page,{ticker:'HMKB',func:'BS',reports});
  const terminal=page.getByTestId('financial-columns');
  await terminal.getByRole('tab',{name:'Ratios',exact:true}).click();
  await terminal.getByRole('button',{name:'Chart',exact:true}).click();
  const chart=terminal.locator('.fc-chart');
  await expect(chart.locator('.fc-chart-metric')).toHaveCount(2);
  await expect(chart.getByRole('img')).toHaveCount(2);
  const roe=chart.locator('[data-chart-series="roe"]');
  await expect(roe.locator('rect')).toHaveCount(2);
  await expect(roe).toContainText('0');
  await expect(roe).toContainText('-5');
  await expect(chart.locator('[data-chart-series="leverage"] rect')).toHaveCount(2);
  await expect(chart).not.toContainText('99');
  const retained=await roe.getAttribute('fill');
  await terminal.getByRole('searchbox').fill('ROE');
  await expect(chart.locator('.fc-chart-metric')).toHaveCount(1);
  await expect(roe).toHaveAttribute('fill',retained);
});

test('annual income gaps explain why a comparative balance can still be populated', async ({page},testInfo) => {
  const reports=structuredClone(recentReports);
  reports.columns=[{key:'2023',label:'2023',end:'2023-12-31',basis:'annual'},
    {key:'2025',label:'2025',end:'2025-12-31',basis:'annual',notice:'ANNUAL_INCOME_NOT_IMPORTED',balance_source:'comparative'},
    {key:'2026-06-30',label:'2026 · 6M',end:'2026-06-30',basis:'ytd'}];
  const observations=JSON.parse(readFileSync('tests/fixtures/financial_columns/agmkp_comparative_balance.json','utf8'));
  reports.rows=['revenue','ppe'].map(metric=>{
    const cells=observations.filter(c=>c.metric_id===metric), sample=cells[0];
    return {id:metric,metric_id:metric,label:sample.raw_label,kind:sample.kind,source_form:sample.source_form,source_code:sample.source_code,
      cells:Object.fromEntries(reports.columns.map(c=>[c.key,cells.find(v=>v.period_end===c.end)||{value:null,quality:'missing'}]))};
  });
  reports.overview_rows=reports.rows;
  await setup(page,{ticker:'AGMKP',func:'SUM',reports});
  const terminal=page.getByTestId('financial-columns');
  await expect(terminal.locator('.fc-period-notice')).toContainText('2025');
  await expect(terminal.locator('.fc-period-notice')).toContainText('Annual income statement is not available');
  await expect(terminal.locator('.fc-period-notice')).toContainText('comparative');
  await expect(terminal.locator('tr[data-metric="revenue"] td').nth(1)).toHaveText('—');
  await expect(terminal.locator('tr[data-metric="ppe"]')).toHaveCount(0);
  await terminal.locator('.fc-period-notice').scrollIntoViewIfNeeded();
  await page.screenshot({path:testInfo.outputPath('agmkp-annual-income-notice.png')});
  await page.getByRole('button',{name:/BS Balance/}).click();
  await expect(terminal.locator('tr[data-metric="ppe"] td').nth(1)).toHaveText('13,358,866,945');
  await expect(terminal.locator('.fc-period-notice')).toHaveCount(0);
});

async function revealBalanceDetails(balance) {
  for (const details of await balance.locator('details').all()) {
    if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  }
}

async function setup(page, { fail = false, theme = 'light', lang = 'en', func = 'PL', ticker = 'IPTB', reports, isAdmin = true } = {}) {
  await page.addInitScript(theme => localStorage.setItem('uz_stock_analyzer_theme', theme), theme);
  await page.addInitScript(lang => {
    sessionStorage.setItem('uz_sponsor_seen', '1');
    localStorage.setItem('uz_stock_analyzer_language', lang);
    localStorage.setItem('uz_stock_analyzer_token', 'columns-admin');
  }, lang);
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    const json = value => route.fulfill({ json: value });
    if (path === '/api/auth/me') return json({ user: { id: 1, is_admin: isAdmin } });
    if (path === '/api/catalog/companies') return json({ ok: true, total: 1, companies: [{ ticker, company_name: ticker === 'HMKB' ? 'Hamkorbank' : 'Ipoteka bank', sector: 'finance' }] });
    if (path === `/api/catalog/index/${ticker}`) return json({ ok: true, company_name: ticker === 'HMKB' ? 'Hamkorbank' : 'Ipoteka bank', availability: { NSBU: { annual: [{ year: 2025 }], quarter: [{ year: 2026, quarter: 3 }] } } });
    if (path.endsWith('/financials/columns')) {
      if (fail) return route.fulfill({ status: 503, json: { detail: 'Source temporarily unavailable' } });
      const data = (typeof reports === 'function' ? reports(url) : reports) || (ticker === 'HMKB' ? hmkbFixture : (url.searchParams.get('view') === 'template' ? templateFixture : fixture)[url.searchParams.get('freq') || 'annual']);
      if (url.searchParams.get('form') === 'MSFO') return json({ ...data, presentation:'investor',statements:{pl:[],bs:[],cf:[],equity:[]},standard: 'MSFO', rows: [], overview_rows: [], ratios: [], source_forms: [], coverage: { complete: false, notes: 'missing', issues: ['NOTES_MISSING'] } });
      return route.fulfill({ headers: {'Cache-Control':'public, max-age=300'}, json: { ...data,
        source_forms: url.searchParams.get('include_sources') === 'false' ? [] : [{ period_end: '2026-09-30', documents: [original] }],
        ratios: url.searchParams.get('include_ratios') === 'false' ? [] : data.ratios,
        published_ratios: url.searchParams.get('include_ratios') === 'false' ? [] : data.published_ratios,
      } });
    }
    return json({ ok: true, companies_synced: 1, total_reports: 2, companies: [], rows: [], items: [], series: {}, periods: [], rates: [], availability: {} });
  });
  await page.goto(`/catalog?t=${ticker}&f=${func}`);
}

test('existing Shareholders view uses issuer disclosures even when financial statements fail', async ({page}) => {
  await setup(page, {fail: true});
  await page.route('**/api/company/IPTB/shareholders', route => {
    expect(route.request().headers().authorization).toBe('Bearer columns-admin');
    return route.fulfill({json: {
    ok: true, ownership: {status: 'unavailable', items: []}, management: {
      status: 'disclosed', as_of: '2026-10-28', source: {url: 'https://openinfo.uz/ru/facts/8/15218'},
      items: [{name: 'Сентпетери Адам', position: 'Председатель Правления'}],
    },
    }});
  });
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('tab', {name: 'Shareholders', exact: true}).click();
  await expect(terminal.getByTestId('company-shareholders')).toContainText('Сентпетери Адам');
  await expect(terminal.getByRole('alert')).toHaveCount(0);
  const reports = terminal.getByRole('link', {name: 'View reports'});
  await expect(reports).toHaveAttribute('href', '/company/IPTB?tab=reports');
  await reports.click();
  await expect(page.locator('[data-track-control="company_tab"][data-track-value="reports"]')).toHaveAttribute('aria-pressed', 'true');
});

test('BIOK period switching reuses loaded tables and loads ratios only when opened', async ({page}) => {
  const requests = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/company/BIOK/financials/columns') requests.push(new URL(request.url()));
  });
  await setup(page, {ticker:'BIOK'});
  const terminal = page.getByTestId('financial-columns');
  await expect(terminal).toHaveAttribute('aria-busy','false');
  for (const name of ['Quarters','6M / 9M','Annual','Quarters']) {
    await terminal.getByRole('button',{name,exact:true}).click();
    await expect(terminal).toHaveAttribute('aria-busy','false');
  }
  expect(requests.map(url=>url.searchParams.get('freq'))).toEqual(['annual','quarter','interim']);
  expect(requests.every(url=>url.searchParams.get('include_sources') === 'false')).toBe(true);
  expect(requests.every(url=>url.searchParams.get('include_ratios') === 'false')).toBe(true);
  await terminal.getByRole('tab',{name:'Ratios',exact:true}).click();
  await expect(terminal).toHaveAttribute('aria-busy','false');
  expect(requests).toHaveLength(4);
  expect(requests.at(-1).searchParams.get('include_ratios')).toBe('true');
  await terminal.getByRole('tab',{name:'Overview',exact:true}).click();
  await expect(terminal).toHaveAttribute('aria-busy','false');
  expect(requests).toHaveLength(4);
});

for (const theme of ['light', 'dark']) test(`two annual reports and the current report appear together (${theme})`, async ({ page }, testInfo) => {
  await setup(page, { ticker: 'HMKB', func: 'SUM', theme, reports: recentReports });
  const terminal = page.getByTestId('financial-columns');
  const tabs=terminal.getByRole('tablist').getByRole('tab');
  const expectedTabs=['Overview','Original forms','Ratios','Shareholders'];
  await expect(tabs).toHaveText(expectedTabs);
  await terminal.locator('.fc-subnav').screenshot({path:testInfo.outputPath(`financial-tabs-${theme}.png`),animations:'disabled'});
  await expect(terminal.locator('.fc-table thead th')).toHaveText(['Metric', '2024', '2025', '2026 · 9MYTD']);
  await expect(terminal.locator('.fc-table tbody tr[data-metric]')).toHaveCount(8);
  await expect(terminal.locator('.fc-stats > div').filter({ hasText: 'Net profit' })).toContainText('1,480,422,343');
  const income = terminal.locator('.fc-table tr[data-metric="interest_income"]');
  await expect(income.locator('td')).toHaveCount(3);
  await expect(income.locator('td').last()).not.toHaveText('—');
  await income.locator('td').last().getByRole('button').click();
  await expect(page.getByRole('dialog')).toContainText('2026-01-01 — 2026-09-30');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await terminal.locator('.fc-table').evaluate(el => el.scrollIntoView({ block: 'start' }));
  await page.evaluate(() => window.scrollBy(0, -130));
  await page.screenshot({ path: testInfo.outputPath(`recent-reports-${theme}.png`), animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(tabs).toHaveText(expectedTabs);
  await terminal.locator('.fc-subnav').screenshot({path:testInfo.outputPath(`financial-tabs-${theme}-mobile.png`),animations:'disabled'});
  await terminal.locator('.fc-scroll').evaluate(el => { el.scrollLeft = el.scrollWidth; });
  await expect(terminal.getByRole('columnheader', { name: /2026 · 9M/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`recent-reports-${theme}-mobile.png`), animations: 'disabled' });
});

for (const theme of ['light', 'dark']) test(`HMKB reference fields are split between income and balance (${theme})`, async ({ page }, testInfo) => {
  await setup(page, { ticker: 'HMKB', func: 'SUM', theme });
  const terminal = page.getByTestId('financial-columns');
  const rows = terminal.locator('.fc-table tbody tr[data-metric]');
  await expect(rows).toHaveCount(8);
  expect(await rows.locator('th').evaluateAll(nodes => nodes.map(n => n.firstChild.textContent))).toEqual(hmkbLabels.slice(0,8));
  await page.getByRole('button',{name:/BS Balance/}).click();
  await expect(rows).toHaveCount(16);
  expect(await rows.locator('th').evaluateAll(nodes => nodes.map(n => n.firstChild.textContent))).toEqual(hmkbLabels.slice(8));
  await expect(terminal.getByRole('link', { name: 'CSV', exact: true })).toHaveAttribute('href', /view=overview/);
  const loans = rows.filter({ hasText: 'Кредиты и лизинговые операции, брутто' });
  await expect(loans).toHaveCount(1);
  await expect(loans.getByRole('button')).toHaveCount(2);
  await loans.getByRole('button').first().click();
  await expect(page.getByRole('dialog', { name: 'Source passport' })).toContainText('7а');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await terminal.locator('.fc-subnav').scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath(`hmkb-overview-${theme}.png`), animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rows).toHaveCount(16);
  await terminal.locator('.fc-table').evaluate(el => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: testInfo.outputPath(`hmkb-overview-${theme}-mobile.png`), animations: 'disabled' });
  await terminal.getByRole('tab', { name: 'Original forms', exact: true }).click();
  await expect(rows).toHaveCount(hmkbFixture.rows.filter(r=>r.kind==='stock').length);
  await expect(terminal.getByRole('link', { name: 'CSV', exact: true })).toHaveAttribute('href', /view=template/);
  await terminal.getByRole('tab', { name: 'Overview', exact: true }).click();
  await expect(rows).toHaveCount(16);
});

test('the terminal displays and exports only the reference field list', async ({ page }) => {
  await setup(page, { func: 'SUM' });
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', { name: '6M / 9M', exact: true }).click();
  await expect(terminal.locator('tr[data-metric="interest_income"]')).toHaveCount(1);
  await expect(terminal.getByRole('button', { name: '▾ Баланс банка · активы', exact: true })).toHaveCount(0);
  await expect(terminal.locator('tr[data-metric="staff_expense"]')).toHaveCount(0);
  await expect(terminal.locator('tr[data-metric="travel_expense"]')).toHaveCount(0);
  await expect(terminal.getByRole('link', { name: 'CSV', exact: true })).toHaveAttribute('href', /view=overview/);
  await expect(terminal.getByRole('link', { name: 'XLSX', exact: true })).toHaveAttribute('href', /view=overview/);
  await terminal.getByRole('tab', { name: 'Original forms', exact: true }).click();
  await expect(terminal.locator('tr[data-metric="staff_expense"]')).toHaveCount(0);
  await expect(terminal.locator('.fc-documents')).toHaveCount(0);
  await terminal.getByRole('searchbox').fill('7а');
  await expect(terminal.locator('tr[data-metric="staff_expense"]')).toHaveCount(0);
});

test('BIOK downloads the displayed table with periods, language and active filters', async ({page}) => {
  const biok = JSON.parse(readFileSync('tests/fixtures/financial_columns/biok_export_matrix.json', 'utf8'));
  await setup(page, {ticker:'BIOK', lang:'ru', reports:biok});
  const terminal = page.getByTestId('financial-columns');
  const excel = terminal.getByRole('link', {name:'XLSX', exact:true});
  await expect(excel).toHaveAttribute('href', /[?&]v=[^&]+/);
  await expect(excel).toHaveAttribute('href', /layout=table/);
  await expect(excel).toHaveAttribute('href', /lang=ru/);
  await expect(excel).toHaveAttribute('href', /tab=summary/);
  await expect(excel).toHaveAttribute('href', /statement=income/);
  await terminal.getByRole('tab', {name:'Исходные строки форм', exact:true}).click();
  await terminal.getByRole('searchbox').fill('Расходы периода');
  await expect(terminal.locator('tr[data-metric="operating_expenses"]')).toHaveCount(1);
  const params = new URL(await excel.getAttribute('href'), 'http://localhost').searchParams;
  expect(params.get('query')).toBe('Расходы периода');
  expect(params.get('tab')).toBe('original');
  expect(params.get('from_year')).toBe('2020');
  let exportAuthorization;
  await page.route('**/api/company/BIOK/financials/columns.csv?**', route => {
    exportAuthorization = route.request().headers().authorization;
    return route.fulfill({
    contentType:'text/csv; charset=utf-8', headers:{'Content-Disposition':'attachment; filename="BIOK-NSBU-annual.csv"'},
    body:'\ufeffПоказатель;Код;Единица;2024;2025;2026 · 9M\r\nРасходы периода;040;тыс. UZS;-20714060;-18645393;-11675525\r\n',
  }); });

  const csv = terminal.getByRole('link', {name:'CSV', exact:true});
  await expect(csv).toHaveAttribute('download', '');
  const downloading = page.waitForEvent('download');
  await csv.click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('BIOK-NSBU-annual.csv');
  expect(exportAuthorization).toMatch(/^Bearer /);
  expect(await download.failure()).toBeNull();
});

for (const theme of ['light','dark']) test(`financial statements share the catalog theme and controls (${theme})`, async ({page},testInfo) => {
  await setup(page,{theme,func:'BS'});
  const terminal=page.getByTestId('financial-columns');
  await expect(terminal.locator('tr[data-metric="cash"]')).toBeVisible();
  const styles=await terminal.evaluate(el=>{
    const own=getComputedStyle(el), catalog=getComputedStyle(el.closest('.catalog-terminal-ui'));
    return {ownColor:own.color,catalogColor:catalog.color,ownFont:own.fontFamily,catalogFont:catalog.fontFamily};
  });
  expect(styles.ownColor).toBe(styles.catalogColor);
  expect(styles.ownFont).toBe(styles.catalogFont);
  await expect(page.getByRole('button',{name:'NSBU',exact:true})).toHaveCount(1);
  await expect(terminal.locator('.fc-toolbar').getByRole('button',{name:'IFRS',exact:true})).toHaveCount(0);
  await page.screenshot({path:testInfo.outputPath(`financial-integrated-${theme}.png`),fullPage:true,animations:'disabled'});
  await page.setViewportSize({width:390,height:844});
  await terminal.getByRole('button',{name:'Chart',exact:true}).click();
  const balance = terminal.getByRole('region', {name: 'Balance composition'});
  await expect(balance.locator('[data-balance-chart="funding"]').getByRole('img')).toBeVisible();
  await expect(balance.locator('[data-balance-chart="assets"]').getByText('Not enough verified data for a pie chart.')).toBeVisible();
  await expect(balance.getByRole('button', {name: '2026-09-30', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(balance.getByRole('button', {name: /TTM/})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.screenshot({path:testInfo.outputPath(`financial-integrated-${theme}-mobile.png`),fullPage:true,animations:'disabled'});
});

for (const theme of ['light', 'dark']) test(`SUM shows financial year columns directly in the overview (${theme})`, async ({ page }, testInfo) => {
  await setup(page, { func: 'SUM', theme });
  const terminal = page.getByTestId('financial-columns');
  await expect(terminal).toHaveCount(1);
  await expect(terminal.locator('.fc-table thead')).toContainText('2025');
  await expect(terminal.locator('tr[data-metric="interest_income"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'NSBU', exact: true })).toHaveCount(1);
  const summary = page.locator('.terminal-summary');
  await expect(summary).toBeVisible();
  const summaryBox = await summary.boundingBox();
  expect(summaryBox.y + summaryBox.height).toBeLessThanOrEqual((await terminal.boundingBox()).y);
  await terminal.locator(".fc-stats").evaluate(el => el.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: testInfo.outputPath(`sum-columns-${theme}.png`), animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileSummaryBox = await summary.boundingBox();
  expect(mobileSummaryBox.y + mobileSummaryBox.height).toBeLessThanOrEqual((await terminal.boundingBox()).y);
  await terminal.getByRole('button', { name: '6M / 9M', exact: true }).click();
  const income = terminal.locator('tr[data-metric="interest_income"]').filter({ hasText: 'Итого' });
  await expect(income).toContainText('9,447,836,814');
  await terminal.locator('.fc-scroll').evaluate(el=>{el.scrollLeft=el.scrollWidth;});
  await income.evaluate(el=>el.scrollIntoView({block:'center'}));
  await income.getByRole('button').last().click();
  const passport = page.getByRole('dialog', { name: 'Source passport' });
  await expect(passport.getByRole('link', { name: 'Open source' })).toHaveAttribute('href', /openinfo/);
  await passport.getByRole('button', { name: 'Close', exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await terminal.locator(".fc-stats").evaluate(el => el.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: testInfo.outputPath(`sum-columns-${theme}-mobile.png`), animations: "disabled" });
  await expect(page.getByRole('group', { name: 'Accounting standard' }).getByRole('button')).toHaveText(['NSBU']);
  await expect(page.getByTestId('ifrs-investor')).toHaveCount(0);
});

test('SUM workspace panels include the same year columns', async ({ page }) => {
  await setup(page, { func: 'SUM' });
  await page.getByRole('button', { name: 'PNL · Panels', exact: true }).click();
  const panel = page.locator('.terminal-work-panel').first();
  await expect(panel).toHaveAttribute('data-terminal-function', 'SUM');
  await expect(panel.getByTestId('financial-columns').locator('.fc-table thead')).toContainText('2025');
  await expect(panel.locator('tr[data-metric="interest_income"]')).toBeVisible();
  await expect(panel.locator('.terminal-summary')).toBeVisible();
  await expect(panel.locator('tr[data-metric="cash"]')).toHaveCount(0);
  await panel.getByLabel(/^Function/).selectOption('BS');
  await expect(panel.locator('tr[data-metric="cash"]')).toBeVisible();
  await expect(panel.locator('tr[data-metric="interest_income"]')).toHaveCount(0);
});

for (const fallback of [false, true]) test(`report panels expand and restore without losing state (fallback=${fallback})`, async ({ page }, testInfo) => {
  if (fallback) await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new Error('Fullscreen unavailable'));
  });
  await setup(page, { ticker: 'HMKB', func: 'SUM', theme: fallback ? 'light' : 'dark', reports: recentReports });
  await page.route('**/api/profile',route=>route.fulfill({json:{preferences:{terminal_layout:[{ticker:'HMKB',func:'SUM'}]}}}));
  await page.getByRole('button', { name: 'PNL · Panels', exact: true }).click();
  const panels = page.locator('.terminal-work-panel'), first = panels.first();
  await expect(panels).toHaveCount(1);
  const grid = await page.locator('.terminal-panel-grid').boundingBox();
  expect((await first.boundingBox()).width).toBeGreaterThan(grid.width - 2);
  await page.getByRole('button', { name: 'Add panel', exact: true }).click();
  await expect(panels).toHaveCount(2);
  const second = panels.nth(1);
  const search = second.getByRole('searchbox');
  await search.fill('процентных доходов');
  const assertExpanded = async () => {
    await expect(second).toHaveClass(/is-expanded/);
    const box = await second.boundingBox(), viewport = page.viewportSize();
    expect(Math.abs(box.width - viewport.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.height - viewport.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.x) + Math.abs(box.y)).toBeLessThanOrEqual(1);
    await expect(second.getByRole('button', { name: 'Restore', exact: true })).toBeInViewport();
    await expect(second.locator('.fc-table thead')).toContainText('2026 · 9M');
  };
  await second.getByRole('button', { name: 'Full screen', exact: true }).click();
  await assertExpanded();
  if (fallback) {
    await page.evaluate(() => {
      const overlay = document.createElement('aside');
      overlay.className = 'sponsor-overlay'; overlay.dataset.fullscreenTest = 'true';
      overlay.style.height = '390px'; overlay.textContent = 'Advertisement';
      document.body.append(overlay);
    });
    await expect(page.locator('[data-fullscreen-test]')).toBeHidden();
  }
  if (!fallback) await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await second.locator('.fc-table tbody td').last().getByRole('button').click();
  await expect(page.getByRole('dialog', { name: 'Source passport' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Source passport' })).toHaveCount(0);
  await assertExpanded();
  await page.screenshot({ path: testInfo.outputPath(`panel-fullscreen-${fallback}.png`), animations: 'disabled' });
  await second.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(second).not.toHaveClass(/is-expanded/);
  if (fallback) await page.locator('[data-fullscreen-test]').evaluate(el => el.remove());
  await expect(search).toHaveValue('процентных доходов');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  expect((await second.boundingBox()).width).toBeLessThan(grid.width * .6);
  if (!fallback) {
    await second.getByRole('button', { name: 'Full screen', exact: true }).click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await page.evaluate(() => document.exitFullscreen());
    await expect(second).not.toHaveClass(/is-expanded/);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await second.getByRole('button', { name: 'Full screen', exact: true }).click();
  await assertExpanded();
  await page.screenshot({ path: testInfo.outputPath(`panel-fullscreen-${fallback}-mobile.png`), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(second).not.toHaveClass(/is-expanded/);
  await expect(search).toHaveValue('процентных доходов');
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
  await first.getByRole('button', { name: 'Full screen', exact: true }).click();
  await first.getByRole('button', { name: 'Remove panel', exact: true }).click();
  await expect(panels).toHaveCount(1);
  await expect(panels.first()).not.toHaveClass(/is-expanded/);
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
});

test('source columns preserve units, periods and passports at desktop and mobile sizes', async ({ page }, testInfo) => {
  await setup(page);
  const terminal = page.getByTestId('financial-columns');
  await expect(terminal).toBeVisible();
  await terminal.getByRole('button', { name: '6M / 9M', exact: true }).click();
  // PL leads with its dashboard, not with balance totals.
  await expect(terminal.locator('.fc-stats')).toHaveCount(0);
  await expect(terminal.locator('.fc-table thead')).toContainText('2026-09-30');
  const income = terminal.locator('tr[data-metric="interest_income"]').filter({ hasText: 'Итого' });
  await expect(income).toContainText('9,447,836,814');
  await expect(income.locator('th')).toHaveText('Итого процентных доходовОтчёт о финансовых результатах: 1.л · thous.');
  await expect(terminal.locator('.fc-source-line')).toHaveCount(0);
  await expect(terminal.locator(':scope > footer')).toHaveText('Select an amount to inspect its source.');
  await income.getByRole('button').last().click();
  const passport = page.getByRole('dialog', { name: 'Source passport' });
  await expect(passport.locator('h4').first()).toHaveText('Итого процентных доходов');
  await expect(passport).toContainText('л. Итого процентных доходов');
  await expect(passport).toContainText('1л');
  await expect(passport).toContainText('separate');
  await expect(passport.getByRole('link', { name: 'Open source' })).toHaveAttribute('href', /openinfo/);
  await passport.getByRole('button', { name: 'Close', exact: true }).click();
  await terminal.getByRole('tab', { name: 'Original forms', exact: true }).click();
  await expect(terminal.locator('tr[data-metric="staff_expense"]')).toHaveCount(0);
  await terminal.getByRole('searchbox').fill('1л');
  await expect(terminal.locator('tbody tr[data-metric]')).toHaveCount(1);
  await terminal.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath('financial-columns-desktop.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(terminal.getByRole('button', { name: '6M / 9M', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy();
  await page.screenshot({ path: testInfo.outputPath('financial-columns-mobile.png'), fullPage: true, animations: 'disabled' });
});

for (const [lang,unit] of [['ru','тыс.'],['uz','ming']]) test(`table shows compact localized amount units (${lang})`, async ({page},testInfo) => {
  await setup(page,{lang,ticker:'HMKB',func:'SUM',reports:recentReports});
  const terminal=page.getByTestId('financial-columns');
  await expect(terminal.locator('tr[data-metric="interest_income"] th')).toContainText(`· ${unit}`);
  await expect(terminal.locator('.fc-source-line')).toHaveCount(0);
  await expect(terminal.locator(':scope > footer')).not.toContainText(/TTM|UZS/);
  await terminal.locator('.fc-table').screenshot({path:testInfo.outputPath(`table-units-${lang}.png`),animations:'disabled'});
  await page.setViewportSize({width:390,height:844});
  await expect(terminal.locator('tr[data-metric="interest_income"] th')).toContainText(`· ${unit}`);
  await terminal.locator('tr[data-metric="interest_income"] th').screenshot({path:testInfo.outputPath(`table-units-${lang}-mobile.png`),animations:'disabled'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('a failed financial source request can be retried without showing stale amounts', async ({ page }) => {
  await setup(page, { fail: true });
  const terminal = page.getByTestId('financial-columns');
  await expect(terminal.getByRole('alert')).toContainText('Could not load financial statements');
  await expect(terminal.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await expect(terminal.locator('tr[data-metric]')).toHaveCount(0);
});

for (const [width,theme] of [[1440,'dark'],[390,'light']]) test(`HMKB quarterly chart has readable recent periods and inspectable values at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:1000});
  const reports=JSON.parse(readFileSync('e2e/fixtures/hmkb-quarterly-chart.json','utf8'));
  await setup(page,{ticker:'HMKB',func:'PL',reports,theme});
  const terminal=page.getByTestId('financial-columns');
  await terminal.getByRole('button',{name:'Quarters',exact:true}).click();
  await terminal.getByRole('tab',{name:'Original forms',exact:true}).click();
  await terminal.getByRole('button',{name:'Chart',exact:true}).click();
  const chart=terminal.locator('.fc-chart'),plot=chart.locator('.fc-chart-plot');
  await expect(chart.locator('[data-chart-series]')).toHaveCount(3);
  await expect(plot.locator('.fc-chart-range')).toContainText('2026 Q3');
  await expect(plot.locator('svg')).toHaveAttribute('data-period-count',width===390?'3':'8');
  const svg=await plot.locator('svg').boundingBox();
  expect(svg.width).toBeLessThan(width);expect(svg.height).toBeGreaterThanOrEqual(280);
  await expect(plot.getByRole('button',{name:'Next periods',exact:true})).toBeDisabled();
  await plot.getByRole('button',{name:'Previous periods',exact:true}).click();
  await expect(plot.locator('.fc-chart-range')).not.toContainText('2026 Q3');
  await plot.getByRole('button',{name:'Latest periods',exact:true}).click();
  await expect(plot.locator('.fc-chart-range')).toContainText('2026 Q3');
  await plot.locator('[data-period-hit]').first().click({position:{x:10,y:20}});
  await expect(plot.locator('.fc-chart-reading')).toContainText(width===390?'2026 Q1':'2024 Q4');
  const period=plot.locator('[data-period-hit]').first();
  await period.focus();await page.keyboard.press('ArrowRight');
  await expect(plot.locator('.fc-chart-reading')).toContainText(width===390?'2026 Q2':'2025 Q1');
  if(width===390) {
    const client=await page.context().newCDPSession(page);
    const bounds=await plot.locator('svg').boundingBox(),y=bounds.y+100;
    await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:bounds.x+80,y}]});
    await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:bounds.x+160,y}]});
    await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await expect(plot.locator('.fc-chart-range')).toContainText('2025 Q4');
    await client.detach();
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await chart.screenshot({path:info.outputPath('quarterly-chart.png')});
});

test('Form 2 detail rows verify reporting intervals, currency and numeric amounts', async ({page}) => {
  const reports = JSON.parse(readFileSync('e2e/fixtures/abkz-income-statement.json', 'utf8'));
  const end = '2026-09-30';
  const base = {quality: 'valid', period_start: '2026-01-01', period_end: end, currency: 'UZS', unit_scale: 1000};
  const fx = {currency: 'USD', as_of: end, effective_date: end, basis: 'period_end_presentation',
    source_url: 'https://cbu.uz/ru/arkhiv-kursov-valyut/json/all/2026-09-30/', rate: 12000};
  const cases = {
    unconverted: {...base, value: 11, raw_value: 11, currency: 'USD', unit_scale: 1},
    converted: {...base, value: 24, raw_value: 2, currency: 'USD', unit_scale: 1, fx},
    'wrong-scale': {...base, value: 52, raw_value: 52, unit_scale: 1},
    'filed-income-pair': {...base, value: '112957111', raw_value: [112957111, 0], source_form: 'F2', standard: 'NSBU'},
    'invalid-income-pair': {...base, value: 6, raw_value: [6, false], source_form: 'F2', standard: 'NSBU'},
    boolean: {...base, value: true}, array: {...base, value: []},
    blank: {...base, value: '  '}, zero: {...base, value: '0', raw_value: '0'},
    'missing-start': {...base, value: 15, period_start: undefined},
    'same-end-ytd': {...base, value: 120, raw_value: 120},
    'reported-quarter': {...base, value: 40, raw_value: 40, period_start: '2026-07-01', basis: 'reported_quarter'},
    'derived-quarter': {...base, value: 40, raw_value: 120, period_start: '2026-07-01', basis: 'quarter',
      components: [{...base, value: 120, raw_value: 120, coefficient: 1},
        {...base, value: 80, raw_value: 80, period_end: '2026-06-30', coefficient: -1}]},
  };
  reports.columns = [reports.columns.at(-1), {key: 'standalone', label: '2026 Q3', basis: 'quarter', end}];
  reports.chart_rows = Object.entries(cases).map(([id, cell]) => ({id, label: id, kind: 'flow', source_form: 'F2',
    unit: 'UZS_thousand', cells: {[end]: cell, standalone: cell}}));
  await setup(page, {ticker: 'ABKZ', reports});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();
  const table = terminal.getByRole('table', {name: 'All statement rows'});
  const amount = id => table.locator('[data-statement-row="' + id + '"]').getByRole('button');
  for (const id of ['unconverted','wrong-scale','invalid-income-pair','boolean','array','blank','missing-start',
    'reported-quarter','derived-quarter']) {
    await expect(amount(id)).toContainText('—');
  }
  await expect(amount('converted')).toHaveText('24');
  await expect(amount('zero')).toHaveText('0');
  await expect(amount('same-end-ytd')).toHaveText('120');
  await expect(amount('filed-income-pair')).toHaveText('112,957,111');
  await terminal.getByRole('button', {name: '2026 Q3', exact: true}).click();
  await expect(amount('same-end-ytd')).toContainText('—');
  await expect(amount('reported-quarter')).toHaveText('40');
  await expect(amount('derived-quarter')).toHaveText('40');
});

for (const [width, theme] of [[1440, 'dark'], [390, 'light']]) test(`UZMK shows filed income discrepancies and accessible history at ${width}px`, async ({page}, testInfo) => {
  const filings = JSON.parse(readFileSync('tests/fixtures/financial_columns/uzmk_income_history.json', 'utf8'));
  const requests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({width, height: 1000});
  await setup(page, {ticker: 'UZMK', theme, reports: url => {
    requests.push(url);
    const data = filings[url.searchParams.get('freq') || 'annual'];
    return {...data, overview_rows: data.rows};
  }});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();
  const breakdown = terminal.getByRole('region', {name: 'Revenue & expenses breakdown'});
  const period = breakdown.getByRole('group', {name: 'Reporting period'});
  const diagram = breakdown.getByRole('img');
  await expect(period.getByRole('button', {name: '2026 · 9M', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(diagram).toContainText('Gross profit');
  await expect(diagram).toContainText('942.39');
  await expect(diagram).toContainText('Unreconciled difference');
  const warning = breakdown.getByRole('status').filter({hasText: 'The filing contains conflicting figures'});
  await expect(warning).toContainText('640,620,667');
  await expect(warning.getByRole('link').first()).toHaveAttribute('href', /report_id=19077/);
  const gross = diagram.locator('.fc-sankey-node').filter({has: page.getByText('Gross profit', {exact: true})});
  await gross.focus();
  await expect(breakdown.getByRole('tooltip')).not.toContainText('%');
  await page.keyboard.press('Escape');
  await period.getByRole('button', {name: '2025', exact: true}).click();
  await expect(diagram).toContainText('284.06');
  await expect(warning).toContainText('17,962,052');
  await expect(warning.getByRole('link').first()).toHaveAttribute('href', /report_id=6187/);
  await breakdown.screenshot({path: testInfo.outputPath('uzmk-2025-source-discrepancy.png')});
  await period.getByRole('button', {name: '2020', exact: true}).click();
  await expect(diagram).toContainText('5,299.31');
  await expect(warning).toHaveCount(0);
  expect(requests[0].searchParams.get('from_year')).toBe('2020');
  await page.getByRole('button', {name: 'From 2015', exact: true}).click();
  await expect.poll(() => requests.at(-1).searchParams.get('from_year')).toBe('2015');
  await expect(period.getByRole('button', {name: '2015', exact: true})).toHaveCount(1);
  await expect(terminal.getByRole('link', {name: 'CSV', exact: true})).toHaveAttribute('href', /from_year=2015/);
  await page.getByRole('button', {name: 'From 2020', exact: true}).click();
  await expect(period.getByRole('button', {name: '2015', exact: true})).toHaveCount(0);
  await terminal.getByRole('button', {name: 'Quarters', exact: true}).click();
  await period.scrollIntoViewIfNeeded();
  await expect(period.getByRole('button', {name: '2026 Q2', exact: true})).toBeInViewport();
  await period.getByRole('button', {name: '2026 Q2', exact: true}).click();
  await expect(diagram).toContainText('1,849.86');
  await period.getByRole('button', {name: '2026 Q3', exact: true}).click();
  await expect(diagram).toHaveCount(0);
  await expect(breakdown).toContainText('This standalone quarter cannot be calculated');
  await expect(warning).toContainText('640,620,667');
  await expect(breakdown).not.toContainText('Not enough reported figures');
  await terminal.getByRole('button', {name: '6M / 9M', exact: true}).click();
  await period.getByRole('button', {name: '2026-09-30', exact: true}).click();
  await expect(diagram).toContainText('942.39');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await breakdown.screenshot({path: testInfo.outputPath('uzmk-2026-9m-source-discrepancy.png')});
  expect(errors).toEqual([]);
});

test('ABKZ overview shows only the income breakdown in chart mode', async ({page}, testInfo) => {
  const reports = JSON.parse(readFileSync('e2e/fixtures/abkz-income-statement.json', 'utf8'));
  reports.chart_rows = structuredClone([...reports.rows, ...reports.income_flow_rows]);
  // The table's reference projection omits filed finance details.
  await page.setViewportSize({width: 1440, height: 1050});
  await setup(page, {ticker: 'ABKZ', func: 'BS', reports, theme: 'dark'});
  await page.getByRole('button', {name: /PL Profit/}).click();
  const terminal = page.getByTestId('financial-columns');
  const breakdown = terminal.getByRole('region', {name: 'Revenue & expenses breakdown'});
  await expect(breakdown).toHaveCount(0);
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();

  const period = breakdown.getByRole('group', {name: 'Reporting period'});
  const diagram = breakdown.getByRole('img');
  await expect(period.getByRole('button', {name: '2026 · 9M', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(diagram).toContainText('Net income');
  await expect(diagram).toContainText('6.32');
  const statementRows = terminal.getByRole('table', {name: 'All statement rows'});
  await expect(statementRows).toBeVisible();
  await expect(statementRows.locator('tbody tr')).toHaveCount(reports.chart_rows.filter(row => row.kind === 'flow' && row.source_form !== 'DERIVED').length);
  await expect(statementRows.locator('[data-statement-row="F2:200"]')).toBeVisible();
  await expect(statementRows.getByRole('columnheader').last()).toHaveText('2026 · 9M');
  const search = terminal.getByRole('searchbox', {name: 'Search metrics'});
  await search.fill('QA_NO_MATCH_9472');
  await expect(statementRows.locator('[data-statement-row]')).toHaveCount(0);
  await expect(statementRows).toContainText('No matching rows');
  await expect(diagram).toBeVisible();
  await search.fill('валютных курсовых');
  await expect(statementRows.locator('[data-statement-row="F2:200"]')).toBeVisible();
  await expect(statementRows.locator('[data-statement-row]')).not.toHaveCount(reports.chart_rows.length);
  await period.getByRole('button', {name: '2024', exact: true}).click();
  await statementRows.locator('[data-statement-row="F2:200"] td button').click();
  await expect(page.getByRole('dialog', {name: 'Source passport'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', {name: 'Source passport'})).toHaveCount(0);
  await expect(search).toHaveValue('валютных курсовых');
  await expect(statementRows.getByRole('columnheader').last()).toHaveText('2024');
  await period.getByRole('button', {name: '2026 · 9M', exact: true}).click();
  await search.clear();
  const grossProfit = diagram.locator('.fc-sankey-node').filter({has: page.getByText('Gross profit', {exact: true})});
  await grossProfit.locator('rect').hover();
  const tooltip = breakdown.getByRole('tooltip');
  await expect(tooltip).toContainText('2026 · 9M');
  await expect(tooltip).toContainText('17,826,767');
  await expect(tooltip).toContainText('15.78%');
  await diagram.locator('.fc-sankey-ribbon.is-inspected').first().hover();
  await expect(tooltip).toContainText('Gross profit');
  await period.getByRole('button', {name: '2025', exact: true}).click();
  await expect(statementRows.getByRole('columnheader').last()).toHaveText('2025');
  await expect(tooltip).toHaveCount(0);
  await expect(diagram).toContainText('142.43');
  await grossProfit.focus();
  await expect(tooltip).toContainText('2025');
  await expect(tooltip).toContainText('28,355,210');
  await expect(tooltip).toContainText('19.91%');
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);
  await expect(diagram).toContainText('Cost of sales');
  await expect(diagram).toContainText('114.08');
  await expect(diagram).toContainText('Income tax');
  await expect(diagram).toContainText('8.70');
  await expect(diagram).toContainText('Foreign exchange expenses');
  await expect(diagram).not.toContainText('Unreconciled difference');
  const barHeight = async label => Number(await diagram.locator('g')
    .filter({has: page.getByText(label, {exact: true})}).locator('rect').getAttribute('height'));
  expect(await barHeight('Cost of sales') / await barHeight('Revenue')).toBeCloseTo(114078960 / 142434170, 6);
  await expect(terminal.locator('.fc-chart')).toHaveCount(0);
  await breakdown.screenshot({path: testInfo.outputPath('abkz-income-breakdown-desktop.png')});

  await page.setViewportSize({width: 390, height: 844});
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const scroll = breakdown.getByRole('region', {name: 'Income flow diagram'});
  await scroll.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => scroll.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  await breakdown.locator('summary').click();
  await expect(breakdown.locator('.fc-sankey-amounts').getByText('8,704,704', {exact: true})).toBeVisible();
  await breakdown.screenshot({path: testInfo.outputPath('abkz-income-breakdown-mobile.png')});

  // The tabs below the diagram replace its rows, not the diagram.
  await terminal.getByRole('tab', {name: 'Ratios', exact: true}).click();
  await expect(statementRows).toHaveCount(0);
  await expect(breakdown).toBeVisible();

  await page.setViewportSize({width: 1440, height: 1050});
  await page.getByRole('button', {name: 'PNL · Panels', exact: true}).click();
  const panel = page.locator('.terminal-work-panel').first();
  await panel.getByLabel(/^Function/).selectOption('PL');
  await panel.getByText('Report settings',{exact:true}).click();
  await panel.getByRole('button', {name: 'Chart', exact: true}).click();
  await expect(panel.getByRole('region', {name: 'Revenue & expenses breakdown'}).getByRole('img')).toBeVisible();
  await expect(panel.locator('.fc-chart')).toHaveCount(0);
});

for (const width of [1440, 390]) test(`AGMKP chart labels stay readable and missing annual data keeps the layout stable at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 844});
  // OpenInfo filing 19164 contains the 2026 nine-month results. The annual
  // columns in the reported case have balance data but no income statement.
  const reports = {
    ok: true, presentation: 'template',
    columns: [
      {key: '2024', label: '2024', end: '2024-12-31', basis: 'annual'},
      {key: '2025', label: '2025', end: '2025-12-31', basis: 'annual'},
      {key: '2026-09-30', label: '2026 · 9M', end: '2026-09-30', basis: 'ytd'},
    ],
    rows: [
      ['010', 'revenue', '47110374792'], ['020', 'cost_of_sales', '-14967467124'],
      ['030', 'gross_profit', '32142907668'], ['050', 'selling_expense', '-88256073'],
      ['060', 'admin_expense', '-448680613'], ['070', 'other_operating_expense', '-7467730773'],
      ['090', 'other_operating_income', '159658840'], ['100', 'operating_income', '24297899049'],
      ['110', 'finance_income', '3643895287'], ['170', 'finance_cost', '-4118496303'],
      ['180', 'interest_expense', '-914007329'], ['200', 'fx_expense', '-2892131781'],
      ['210', 'other_finance_cost', '-312357193'], ['240', 'profit_before_tax', '23823298033'],
      ['250', 'income_tax', '-10116235222'], ['270', 'net_income', '13707062811.24'],
    ].map(([source_code, metric_id, value]) => ({
      id: `F2:${source_code}`, source_form: 'F2', source_code, metric_id,
      label: metric_id, kind: 'flow', unit: 'UZS_thousand',
      cells: {'2026-09-30': {value, quality: 'valid'}},
    })),
  };
  await setup(page, {ticker: 'AGMKP', reports, lang: 'ru'});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'График', exact: true}).click();
  const breakdown = terminal.getByRole('region', {name: 'Выручка и расходы'});
  const period = breakdown.getByRole('group', {name: 'Отчётный период'});
  const diagram = breakdown.getByRole('img');
  const recent = period.getByRole('button', {name: '2026 · 9M', exact: true});
  await expect(recent).toHaveAttribute('aria-pressed', 'true');
  await expect(diagram).toContainText(/13\s707,06/);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const collisions = await diagram.evaluate(svg => {
    const bounds = svg.getBoundingClientRect();
    const labels = [...svg.querySelectorAll('.fc-sankey-node text, .fc-sankey-label')].map(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const container = el.closest('foreignObject')?.getBoundingClientRect() || bounds;
      return {name: el.textContent, box: range.getBoundingClientRect(), container};
    });
    const problems = [];
    for (const [i, {name, box, container}] of labels.entries()) {
      if (box.left < container.left - 1 || box.right > container.right + 1 ||
          box.top < container.top - 1 || box.bottom > container.bottom + 1) {
        problems.push(`Clipped label: ${name}`);
      }
      for (const other of labels.slice(i + 1)) {
        const horizontalGap = Math.max(box.left, other.box.left) - Math.min(box.right, other.box.right);
        const verticalGap = Math.max(box.top, other.box.top) - Math.min(box.bottom, other.box.bottom);
        if (horizontalGap < 8 && verticalGap < 4) problems.push(`${name} / ${other.name}`);
      }
    }
    return problems;
  });
  expect(collisions).toEqual([]);
  const coveredLabels = await diagram.evaluate(svg => {
    const toSvg = svg.getScreenCTM().inverse();
    const ribbons = [...svg.querySelectorAll('.fc-sankey-ribbon')];
    return [...svg.querySelectorAll('.fc-sankey-label')].filter(label => {
      const range = document.createRange();
      range.selectNodeContents(label);
      return [...range.getClientRects()].some(rect => {
        for (let x = rect.left + 1; x < rect.right; x += 2) {
          for (let y = rect.top + 1; y < rect.bottom; y += 2) {
            const point = new DOMPoint(x, y).matrixTransform(toSvg);
            if (ribbons.some(ribbon => ribbon.isPointInFill(point))) return true;
          }
        }
        return false;
      });
    }).map(label => label.innerText);
  });
  expect(coveredLabels).toEqual([]);
  await breakdown.screenshot({path: testInfo.outputPath('agmkp-chart-labels.png')});
  await expect(terminal.locator('.fc-chart')).toHaveCount(0);
  const height = () => breakdown.evaluate(el => el.getBoundingClientRect().height);
  const initialHeight = await height();
  const annual = period.getByRole('button', {name: '2025', exact: true});
  await annual.click();
  await expect(annual).toBeFocused();
  await expect(breakdown.getByRole('status')).toContainText('не хватает отчётных данных');
  await expect(diagram).toHaveCount(0);
  expect(Math.abs(await height() - initialHeight)).toBeLessThanOrEqual(1);
  await expect(terminal.locator('.fc-chart')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await breakdown.screenshot({path: testInfo.outputPath('agmkp-missing-annual.png')});
  await recent.click();
  await expect(diagram).toContainText(/13\s707,06/);
  expect(Math.abs(await height() - initialHeight)).toBeLessThanOrEqual(1);
});

test('income breakdown preserves a reported loss and shows unreconciled amounts to admins', async ({page}) => {
  const reports = JSON.parse(readFileSync('e2e/fixtures/abkz-income-statement.json', 'utf8'));
  const net = reports.rows.find(row => row.metric_id === 'net_income');
  net.cells['2025'] = {value: '-3000000', quality: 'warn'};
  net.cells['2026-09-30'] = {value: null, quality: 'blocked'};
  await setup(page, {ticker: 'ABKZ', reports});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();
  const breakdown = terminal.getByRole('region', {name: 'Revenue & expenses breakdown'});
  const period = breakdown.getByRole('group', {name: 'Reporting period'});
  await expect(period.getByRole('button', {name: '2025', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(breakdown.getByRole('img')).toContainText('Net loss');
  await expect(breakdown.getByRole('img')).toContainText('Unreconciled difference');
  await expect(breakdown.locator('.fc-sankey-note')).toContainText('An unreconciled difference');
  await breakdown.locator('summary').click();
  await expect(breakdown.locator('dt').filter({hasText: 'Unreconciled difference'}).first()).toBeVisible();
  await period.getByRole('button', {name: '2026 · 9M', exact: true}).click();
  await expect(breakdown.getByRole('status')).toContainText('Not enough reported figures');
  await expect(breakdown.getByRole('img')).toHaveCount(0);
});

test('bank income breakdown shows filed expense magnitudes as deductions', async ({page}, testInfo) => {
  await page.setViewportSize({width: 1440, height: 1050});
  await setup(page, {ticker: 'HMKB', reports: recentReports});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();
  const breakdown = terminal.getByRole('region', {name: 'Revenue & expenses breakdown'});
  await breakdown.getByRole('group', {name: 'Reporting period'}).getByRole('button', {name: '2025', exact: true}).click();
  const diagram = breakdown.getByRole('img');
  await expect(diagram).toContainText('Net interest income');
  await expect(diagram).toContainText('Credit losses');
  await expect(diagram).toContainText('1,704.97');
  await breakdown.locator('summary').click();
  await expect(breakdown.getByText('-2,735,582,868', {exact: true})).toBeVisible();
  await expect(breakdown.getByText('-360,981,331', {exact: true})).toBeVisible();
  await breakdown.screenshot({path: testInfo.outputPath('hmkb-income-breakdown-light.png')});
  await page.getByRole('button', {name: /BS Balance/}).click();
  await expect(breakdown).toHaveCount(0);
});
