import { test, expect } from "@playwright/test";
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {expectFullWidth} from './helpers/full-width.js';
import {readDownload} from './helpers/download.js';
import {issuerDisplayName} from '../frontend/src/lib/issuerDisplayName.js';

async function fixture(page, companies = [{ticker:"AGBA",company_name:"Агробанк",sector:"finance",total_count:6}, {ticker:"QZSM",company_name:"Кызылкумцемент",sector:"manufacturing",total_count:5}], user = {id:1,is_admin:true,email:"admin@example.test"}, start = "/catalog?f=CF") {
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'admin-token');
    // These checks cover the dense table; e2e/report-ratio-cards.spec.js covers the default card view.
    localStorage.setItem('uz_stock_analyzer_ratio_view', 'table');
  });
  let preferences = {};
  const rows = companies.map((c,i)=>({...c,name:c.company_name,kind:i?"industry":"bank",standard:"NSBU",scope:"separate",period:"2025",roe:i?8:20,pb:1,pe:8,de:i?2:null,cg5:10,dy:12,issues:[]}));
  await page.route("**/api/**", route => {
    const u = new URL(route.request().url());
    const json = body => route.fulfill({contentType:"application/json",body:JSON.stringify(body)});
    if(u.pathname==="/api/auth/me") return json({user});
    if(u.pathname==="/api/profile") return json({preferences});
    if(u.pathname==="/api/profile/preferences") { preferences = route.request().postDataJSON(); return json({ok:true,preferences}); }
    if(u.pathname==="/api/catalog/companies") return json({ok:true,companies});
    if(u.pathname.startsWith("/api/catalog/index/")) return json({ok:true,company_name:companies.find(c=>u.pathname.endsWith(c.ticker))?.company_name,availability:{NSBU:{annual:[{year:2025,quarter:0}],quarter:[]}}});
    if(u.pathname==="/api/terminal/screener") return json({ok:true,rows,years:[2025,2024],standard:"NSBU",scope:"separate",deposit_rate:null});
    if(u.pathname.endsWith("/reconciliation")) return json({ok:true,rows:[{field:"net_profit",period:"2025",nsbu:20e9,ifrs:25e9,difference:5e9}],same_scope:false,nsbu_scope:"separate",ifrs_scope:"consolidated"});
    if(u.pathname.endsWith("/analytics")) return json({ok:true,snapshot:rows[0],growth:[],quarters:{rows:[]},template:{selected_template:"bank",reason_code:"filing_form"}});
    if(u.pathname.endsWith("/financials")) {
      if(u.searchParams.get('form')==='NSBU'&&u.searchParams.has('scope'))return route.fulfill({status:422,json:{detail:'scope requires MSFO'}});
      return json({ok:true,standard:u.searchParams.get("form")||"NSBU",scope:"separate",periods:["2025","2024"],series:{net_profit:{money:true,unit:"UZS",values:{2025:20e9,2024:18e9}}}});
    }
    return json({ok:true,items:[],rows:[],points:[],companies:[],total_reports:11,companies_synced:2});
  });
  // Tests install their screen-specific responses after this shared setup.
  // Start on filings so SUM cannot cache placeholder analytics/history first.
  await page.goto(start);
  if (start.startsWith("/catalog")) await expect(page.getByRole("heading",{name:issuerDisplayName(companies[0]),exact:true})).toBeVisible();
}
async function run(page, text) {
  await page.locator('.terminal-command').getByRole("combobox").fill(text);
  await page.locator('.terminal-command').getByRole("combobox").press("Enter");
}

for (const failed of [false, true]) test(`RAT loads HMKB ratios while analytics is pending or fails (${failed})`, async ({page}, testInfo) => {
  await fixture(page, [{ticker:'HMKB',company_name:'Hamkorbank',sector:'finance',total_count:6}]);
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route('**/api/terminal/issuer/HMKB/analytics?*', async route => {
    await pending;
    await route.fulfill({status:failed ? 503 : 200,json:failed ? {detail:'unavailable'} :
      {ok:true,snapshot:{period:'2025',kind:'bank',roe:20},growth:[],quarters:{rows:[]}}});
  });
  await page.route('**/api/v1/issuers/HMKB/ai-report?*', route => route.fulfill({json:{
    status:'available',period:'2026Q2',scope:'separate',ratios:[
      {metric_code:'nim',name_ru:'Чистая процентная маржа',value:4.2,unit:'percent'}],sources:[]}}));
  try {
    await run(page, 'HMKB RAT');
    await expect(page.locator('.terminal-sector-metrics')).toContainText('Чистая процентная маржа');
    await page.screenshot({path:testInfo.outputPath('ratios-pending-analytics.png'),fullPage:true});
  } finally { release(); }
  if (failed) await expect(page.locator('.terminal-analytics [role="alert"]')).toBeVisible();
  else await expect(page.locator('.terminal-annual-ratios')).toContainText('20');
  await expect(page.locator('.terminal-sector-metrics')).toContainText('4,2');
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({path:testInfo.outputPath('ratios-independent-mobile.png'),fullPage:true});
});


async function chooseCurrency(page, name) {
  await page.getByRole('combobox', {name: 'Валюта', exact: true}).click();
  await page.getByRole('option', {name, exact: true}).click();
}

for (const [ticker,expected,leverage] of [['CBSK','0,18 ×','0,22 ×'],['QATT','0,09 ×','0,35 ×']])
for (const width of [1440, 390]) test(`${ticker} verified debt remains visible despite an unrelated profit discrepancy (${width}px)`, async ({page},testInfo) => {
  await page.setViewportSize({width,height:1000});
  const python = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python';
  const report = JSON.parse(execFileSync(python, ['-c', `
import json
from pathlib import Path
from financial_columns import nsbu, observations
from financial_analysis.report_investor_metrics import calculate
from financial_analysis.sector_calculations import enterprise_ratios
case = json.loads(Path('tests/fixtures/${ticker.toLowerCase()}_2026q3_investor_inputs.json').read_text(encoding='utf8'))
report = case['report']
if case.get('source_fixture'):
    sources = json.loads((Path('tests/fixtures') / case['source_fixture']).read_text(encoding='utf8'))
    doc = next(d for d in sources['${ticker}']['documents'] if d['period_end'] == report['financial_as_of'])
else:
    doc = dict(issuer_id=report['issuer']['id'], scope='separate', period_end=report['financial_as_of'],
               unit_scale='1000', currency='UZS', quality='valid', source_version=case['source']['source_url'],
               rows=nsbu.rows(case['source'], template='general'))
rows = observations.nsbu([doc])
observations.check(rows)
lines = {
    'form2:c' + row['source_code']: {'raw_current': row['current']['value']}
    for row in doc['rows']
    if row['source_form'] == 'F2' and row['source_code'] in {'010', '020', '030', '040'}
}
statutory = [row for row in enterprise_ratios(lines, 'non_financial', 'nsbu', report['period'])
             if row['metric_code'] == 'P5' and lines]
print(json.dumps({**report, 'ratios': calculate(report, rows) + statutory}))
`], {encoding: 'utf8'}));
  await fixture(page,[{ticker,company_name:report.issuer.name,sector:'trade'}]);
  await page.route(`**/api/v1/issuers/${ticker}/ai-report?**`,r=>r.fulfill({json:report}));
  await run(page,`${ticker} RAT`);
  const table=page.locator('.terminal-sector-metrics');
  await expect(table).toContainText('2026Q3');
  await expect(table.getByRole('row').filter({hasText:'Кредиты / капитал'})).toContainText(expected);
  await expect(table.getByRole('row').filter({hasText:'Долг / капитал'})).toContainText(leverage);
  const pb=table.getByRole('row').filter({hasText:'Балансовая стоимость на акцию, сум'});
  await expect(pb).toContainText('число обычных акций на отчётную дату');
  await expect(pb).not.toContainText('Котировка');
  await expect(pb).not.toContainText('актуальной котировки');
  await expect(table.getByRole('row').filter({hasText:'Базовая прибыль'})).toContainText('средневзвешенное число обычных акций');
  if (ticker === 'CBSK') {
    const gross = table.getByRole('row').filter({hasText:'Валовая маржа'});
    await expect(gross).toContainText('Себестоимость продаж не выделена в отчёте');
    await expect(gross).not.toContainText('100%');
  }
  expect(await table.locator('.terminal-table-wrap').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await table.screenshot({path:testInfo.outputPath(`${ticker.toLowerCase()}-ratios-${width}.png`)});
});

test('JASM issuer ratios show dated market P/B and P/E beside filing ratios',async({page})=>{
  await fixture(page,[{ticker:'JASM',company_name:'Janubsanoatmontaj',sector:'industry'}]);
  await page.route('**/api/terminal/issuer/JASM/analytics?*',r=>r.fulfill({json:{ok:true,
    snapshot:{kind:'industry',period:'2025',market_date:'2026-11-20',pb:1.7087346198895565,pe:19.349964454976302},
    quarters:{rows:[]},growth:[]}}));
  await run(page,'JASM RAT');
  const annual=page.locator('.terminal-annual-ratios');
  for(const [metric,value] of [['P/B','1,71'],['P/E','19,35']]){
    await expect(annual.getByRole('row').filter({has:page.getByRole('button',{name:metric,exact:false})}).getByRole('cell')).toHaveText(value);
  }
  await expect(page.locator('.terminal-annual-card')).toContainText('2026-11-20');
});

for(const [theme,width] of [['light',1440],['dark',390]]) test(`bank annual ratios and missing-value explanations work on EQS and RV (${theme}, ${width}px)`,async({page},testInfo)=>{
  await page.setViewportSize({width,height:1000});
  await page.addInitScript(theme=>localStorage.setItem('uz_stock_analyzer_theme',theme),theme);
  await fixture(page,[{ticker:'HMKB',company_name:'Hamkorbank',sector:'finance'}]);
  const rows=[
    {ticker:'HMKB',name:'Hamkorbank',kind:'bank',period:'2025',standard:'NSBU',scope:'separate',roe:25.43,nim:7.54771480661079,cost_of_risk:2.7957533920595985,de:null,metric_reasons:{de:{code:'NOT_APPLICABLE'}}},
    {ticker:'UTHK',name:'Uz Tong Hong',kind:'industry',period:'2025',standard:'NSBU',scope:'separate',roe:90.18,pe:null,cg5:null,metric_reasons:{pe:{code:'MARKET_CAP_UNAVAILABLE'},cg5:{code:'NON_POSITIVE_ENDPOINT',start:'2020',end:'2025'},nim:{code:'NOT_APPLICABLE'},cost_of_risk:{code:'NOT_APPLICABLE'}}},
  ];
  await page.route('**/api/terminal/screener?**',r=>r.fulfill({json:{ok:true,rows,years:['2025']}}));
  await run(page,'EQS');
  const table=page.locator('.terminal-screener');
  const bank=table.getByRole('row').filter({has:page.getByRole('button',{name:'HMKB',exact:true})});
  await expect(bank).toContainText('7,55');
  await expect(bank).toContainText('2,8');
  const industry=table.getByRole('row').filter({has:page.getByRole('button',{name:'UTHK',exact:true})});
  for(const index of [9,10,11]) await expect(industry.getByRole('cell').nth(index)).toBeEmpty();
  const missing=bank.getByRole('button',{name:/HMKB · D\/E/});
  expect(await missing.evaluate(el=>getComputedStyle(el,'::before').content)).toBe('none');
  await missing.focus();
  await expect(page.getByRole('tooltip')).toContainText('не применяется');
  await missing.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await table.getByRole('button',{name:/UTHK · CAGR/}).click();
  await expect(page.getByRole('tooltip')).toContainText('2020');
  await expect(page.getByRole('tooltip')).toContainText('прибыль');
  await page.screenshot({path:testInfo.outputPath('missing-ratio-explanation.png'),animations:'disabled'});
  await page.keyboard.press('Escape');
  const download=page.waitForEvent('download');
  await table.locator('..').getByRole('button',{name:'CSV',exact:true}).click();
  const csv=await readDownload(download);
  expect(csv).toContain('7,55');
  expect(csv).toContain('—');
  expect(csv).not.toContain('что это значит');
  await run(page,'HMKB RV');
  const peers=page.getByRole('heading',{name:'RV · Аналоги',exact:true}).locator('..').locator('table').first();
  await expect(peers).toContainText('7,55');
  await peers.getByRole('button',{name:/HMKB · D\/E/}).click();
  await expect(page.getByRole('tooltip')).toContainText('не применяется');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

for(const [theme,width] of [['light',1440],['dark',390]]) test(`credit metrics appear only for banks and leasing across EQS, RV and RAT (${theme}, ${width}px)`,async({page},testInfo)=>{
  await page.setViewportSize({width,height:1000});
  await page.addInitScript(theme=>localStorage.setItem('uz_stock_analyzer_theme',theme),theme);
  const companies=[
    {ticker:'UTHK',company_name:'Uz Tong Hong',kind:'industry',credit_metrics_applicable:false},
    {ticker:'URTS',company_name:'Respublika tovar-xom ashyo birjasi',kind:'financial',credit_metrics_applicable:false},
    {ticker:'UZAL',company_name:'O‘zagrolizing',kind:'financial',credit_metrics_applicable:true},
    {ticker:'ALSK',company_name:'Alskom',kind:'insurance',credit_metrics_applicable:false},
    {ticker:'HMKB',company_name:'Hamkorbank',kind:'bank',credit_metrics_applicable:true},
  ];
  const rows=companies.map(c=>({...c,name:c.company_name,period:'2025',standard:'NSBU',scope:'separate',roe:20,npl:null,nim:null,cost_of_risk:null}));
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await fixture(page,companies);
  await page.route('**/api/terminal/screener?**',route=>route.fulfill({json:{ok:true,rows,years:['2025']}}));
  await page.route('**/api/terminal/issuer/*/analytics?**',route=>{
    const ticker=new URL(route.request().url()).pathname.split('/').at(-2);
    return route.fulfill({json:{ok:true,snapshot:rows.find(r=>r.ticker===ticker),growth:[],quarters:{rows:[]}}});
  });
  const creditHeaders=/^(NPL|NIM|CoR), %/;
  await run(page,'EQS');
  const screen=page.locator('.terminal-market-screen');
  const table=screen.locator('.terminal-screener');
  await screen.getByRole('combobox',{name:'Тип',exact:true}).selectOption('industry');
  await expect(table.getByRole('columnheader').filter({hasText:creditHeaders})).toHaveCount(0);
  await expect(screen.getByLabel('NIM ≥', {exact:true})).toHaveCount(0);
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await screen.screenshot({path:testInfo.outputPath('credit-metrics-industry.png')});
  const download=page.waitForEvent('download');
  await screen.getByRole('button',{name:'CSV',exact:true}).click();
  const csv=await readDownload(download);
  expect(csv).not.toMatch(/NPL|NIM|CoR/);
  await screen.getByRole('combobox',{name:'Тип',exact:true}).selectOption('financial');
  await expect(table.getByRole('columnheader').filter({hasText:creditHeaders})).toHaveCount(3);
  for(const [ticker,expected] of [['UZAL','—'],['URTS','']]) {
    const cells=table.getByRole('row').filter({has:page.getByRole('button',{name:ticker,exact:true})}).getByRole('cell');
    for(const index of [9,10,11]) await expect(cells.nth(index)).toHaveText(expected);
  }
  // A hidden credit filter must not empty an unrelated sector after switching types.
  await screen.getByLabel('NIM ≥',{exact:true}).fill('1');
  await screen.getByRole('combobox',{name:'Тип',exact:true}).selectOption('insurance');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table.getByRole('columnheader').filter({hasText:creditHeaders})).toHaveCount(0);
  for(const [ticker,count] of [['UTHK',0],['URTS',0],['UZAL',3],['HMKB',3]]) {
    await run(page,`${ticker} RV`);
    const peers=page.getByRole('heading',{name:'RV · Аналоги',exact:true}).locator('..');
    await expect(peers.locator('table').first().locator('tbody button').first()).toHaveText(ticker);
    await expect(peers.locator('table').first().getByRole('columnheader').filter({hasText:creditHeaders})).toHaveCount(count);
    if(ticker==='URTS'||ticker==='UZAL')await peers.screenshot({path:testInfo.outputPath(`credit-metrics-${ticker}.png`)});
    await run(page,`${ticker} RAT`);
    const annual=page.locator('.terminal-annual-ratios');
    await expect(annual).toBeVisible();
    await expect(annual.getByRole('row').filter({hasText:/^(NIM|CoR), %/})).toHaveCount(count?2:0);
    const bank=annual.getByRole('rowgroup',{name:'Банковские показатели',exact:true});
    await expect(bank).toHaveCount(ticker==='HMKB'?1:0);
    if(ticker==='HMKB') {
      await expect(bank).toContainText('NIM');
      await expect(bank).toContainText('CoR');
      await expect(bank).not.toContainText('ROE');
    }
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  expect(errors).toEqual([]);
});

for(const theme of ['light','dark']) test(`RV comparison stays readable with sticky labels and accessible exports (${theme})`,async({page},testInfo)=>{
  await page.setViewportSize({width:2260,height:1000});
  await page.addInitScript(theme=>localStorage.setItem('uz_stock_analyzer_theme',theme),theme);
  // Reproduce the industrial peer table, including losses, >100 P/E and missing dividends.
  const examples=[
    ['BIOK',13.24,11.31,6.21,16.09,.69,.08,null,10.43],
    ['BTRL',10.99,5.84,39.04,2.56,4.16,.7,1.29,-8.24],
    ['CBSK',25.1,23.18,7.98,12.53,1.8,.09,7.65,15.84],
    ['DORI',-23.38,-8.32,null,-35.66,.66,1.8,null,null],
    ['FRAZP',5.42,4.52,null,null,null,.14,null,-19.04],
    ['JASM',9.52,2.5,15.48,6.46,1.37,2.11,null,7.02],
    ['KVTS',.56,.21,244,.41,1.37,1.35,.21,-50.92],
    ['METQ',48.41,13.54,4.08,24.53,1.6,3.68,null,144.15],
    ['MIQE',7.17,6.36,16.91,5.92,1.18,.08,5.91,20.34],
    ['NGQS',6.59,2.54,42.11,2.37,2.63,1.46,.59,51.05],
    ['OHDN',6.85,1.88,11.64,8.59,.77,2.2,null,-24.99],
    ['ORGS',null,null,6.09,16.42,null,null,null,10.77],
    ['PLST',-145.47,-24.78,null,null,null,2.16,null,null],
    ['QATT',3.64,3.07,23.3,4.29,.86,.19,1.93,4.56],
    ['QZSM',.03,.03,625,.16,.21,.31,null,-72.08],
    ['SANE',3.55,3.41,232,.43,8.2,.04,.8,69.57],
    ['TGPG',9.52,7.33,74.4,1.34,6.82,.25,.55,-25.49],
    ['TKDM',-31.26,-3.98,null,-56.1,.66,7.68,null,null],
    ['UPOS',.54,.2,1000,.1,4.35,1.59,.05,26.66],
    ['UQEQ',41.89,11.29,7.37,13.56,1.99,1.99,.81,28.41],
    ['UTHK',90.18,17.6,null,null,null,2.56,null,null],
  ];
  const rows=examples.map(([ticker,roe,roa,pe,ep,pb,de,dy,cg5])=>({ticker,roe,roa,pe,ep,pb,de,dy,cg5,kind:'industry',standard:'NSBU',scope:'separate',period:'2025',credit_metrics_applicable:false,
    metric_reasons:{...(dy==null?{dy:{code:'NO_RECENT_DIVIDEND'}}:{}),...(pe==null?{pe:{code:'NON_POSITIVE_PROFIT'}}:{})}}));
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await fixture(page,rows.map(row=>({ticker:row.ticker,company_name:row.ticker,sector:'industry'})));
  await page.route('**/api/terminal/screener?**',route=>route.fulfill({json:{ok:true,rows,years:['2025']}}));
  await run(page,'BIOK RV');
  const screen=page.getByRole('heading',{name:'RV · Аналоги',exact:true}).locator('..');
  const table=screen.locator('table').first();
  await expect(table.locator('tbody tr')).toHaveCount(21);
  const card=screen.locator('.terminal-peer-card');
  await expectFullWidth(card,'.terminal-peers-screen');
  const scroll=card.getByRole('region',{name:'Сравнение показателей',exact:true});
  await expect(table.getByRole('columnheader')).toHaveText(['Эмитент','ROE, %','ROA, %','P/E','P/B','D/E','DVD¹, %','CAGR 5Y, %']);
  const selected=table.getByRole('row').filter({has:page.getByRole('rowheader',{name:'BIOK',exact:true})});
  await expect(selected.getByRole('cell')).toHaveText(['13,24','11,31','6,21','0,69','0,08','—','10,43']);
  await expect(table.getByRole('row').filter({has:page.getByRole('rowheader',{name:'KVTS',exact:true})})).toContainText('>100');
  expect(await selected.evaluate(el=>getComputedStyle(el).backgroundColor)).not.toBe(await table.locator('tbody tr').nth(1).evaluate(el=>getComputedStyle(el).backgroundColor));
  for(const width of [2260,390]) {
    await page.setViewportSize({width,height:1000});
    await expectFullWidth(card,'.terminal-peers-screen');
    await scroll.evaluate(el=>{el.scrollTop=0;el.scrollLeft=0;});
    for(const cell of await table.locator('thead th,tbody tr:first-child th,tbody tr:first-child td').all()) {
      expect((await cell.boundingBox()).height).toBeGreaterThanOrEqual(44);
      expect(await cell.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(12);
    }
    expect(await selected.getByRole('cell').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
    const issuer=selected.getByRole('rowheader'),header=table.getByRole('columnheader',{name:'Эмитент',exact:true});
    await scroll.focus();
    await expect(scroll).toBeFocused();
    expect(await scroll.evaluate(el=>getComputedStyle(el).outlineStyle)).not.toBe('none');
    const before=await issuer.boundingBox();
    if(width<600) {
      await scroll.press('ArrowRight');
      await expect.poll(()=>scroll.evaluate(el=>el.scrollLeft)).toBeGreaterThan(0);
      await scroll.evaluate(el=>{el.scrollLeft=el.scrollWidth;});
      expect(Math.abs((await issuer.boundingBox()).x-before.x)).toBeLessThanOrEqual(1);
    }
    const headerY=(await header.boundingBox()).y;
    await scroll.evaluate(el=>{el.scrollTop=300;});
    expect(Math.abs((await header.boundingBox()).y-headerY)).toBeLessThanOrEqual(1);
    await scroll.evaluate(el=>{el.scrollTop=0;el.scrollLeft=0;});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await card.screenshot({path:testInfo.outputPath(`peer-comparison-${width}.png`),animations:'disabled'});
  }
  const missing=selected.getByRole('button',{name:/BIOK · DVD/});
  await missing.focus();
  await expect(page.getByRole('tooltip')).toContainText('366');
  await missing.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  const csv=card.getByRole('button',{name:'CSV',exact:true});
  expect((await csv.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await csv.focus();
  expect(await csv.evaluate(el=>getComputedStyle(el).outlineStyle)).not.toBe('none');
  const download=page.waitForEvent('download');await csv.press('Enter');
  const content=await readDownload(download);
  expect(content).toContain('BIOK;13,24;11,31;6,21;0,69;0,08;—;10,43');
  expect(content).not.toMatch(/NPL|NIM|CoR|что это значит/);
  await table.getByRole('button',{name:'BTRL',exact:true}).click();
  await expect(page).toHaveURL(url=>url.searchParams.get('t')==='BTRL'&&(url.searchParams.get('f')||'SUM')==='SUM');
  expect(errors).toEqual([]);
});

test('RV calculates UZAL market ratios without letting inactive preferred shares block them', async ({page}, testInfo) => {
  await page.setViewportSize({width: 1440, height: 900});
  await page.addInitScript(() => localStorage.setItem('uz_stock_analyzer_theme', 'light'));
  // Feed the browser the actual backend calculations, not precomputed ratios.
  const python = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python';
  const rows = JSON.parse(execFileSync(python, ['-c', `
import json
from datetime import date
from pathlib import Path
from unittest.mock import patch
import public_contract
from server.terminal import analytics, service
data = json.loads(Path('tests/fixtures/terminal_uzal_uzml_20261102.json').read_text())
checked = public_contract.market_class_input
with patch.object(service, 'get_securities_map', return_value=data['securities']), \\
     patch('catalogue.market_store.get_all_listings', return_value=data['listings']), \\
     patch('catalogue.market_store.get_all_quotes', return_value=data['quotes']), \\
     patch.object(public_contract, 'market_class_input', side_effect=lambda row: checked(row, reference_date=date(2026, 11, 2))):
    market = service.market_context()
print(json.dumps([{'ticker': ticker, **analytics.snapshot(annual, kind='financial', market_cap=market[ticker]['market_cap']), **market[ticker]}
                  for ticker, annual in data['annuals'].items()]))
`], {encoding: 'utf8'}));
  await fixture(page, [{ticker: 'UZAL', company_name: 'O‘zagrolizing'}, {ticker: 'UZML', company_name: 'UzMED-lizing'}]);
  await page.route('**/api/terminal/screener?**', route => route.fulfill({json: {ok: true, rows, years: ['2025']}}));
  await run(page, 'UZAL RV');
  const screen = page.getByRole('heading', {name: 'RV · Аналоги', exact: true}).locator('..');
  const table = screen.locator('table').first();
  const uzal = table.getByRole('row').filter({has: page.getByRole('button', {name: 'UZAL', exact: true})}).locator('th,td');
  const uzml = table.getByRole('row').filter({has: page.getByRole('button', {name: 'UZML', exact: true})}).locator('th,td');
  await expect(uzal.nth(3)).toHaveText('65,74');
  await expect(uzal.nth(4)).toHaveText('1,68');
  await expect(uzal.nth(7)).toHaveText('12,91');
  await expect(uzml.nth(3)).toHaveText('—');
  await expect(uzml.nth(4)).toHaveText('28,53');
  await expect(uzml.nth(7)).toHaveText('—');
  // E/P left the list; the Dividends tab still reads it.
  expect(rows.map(r => +r.ep.toFixed(2))).toEqual([1.52, -1.05]);
  await screen.screenshot({path: testInfo.outputPath('rv-uzal-market-ratios-desktop.png')});
  await page.setViewportSize({width: 390, height: 844});
  await page.reload();
  await expect(uzal.nth(4)).toHaveText('1,68');
  await screen.screenshot({path: testInfo.outputPath('rv-uzal-market-ratios-mobile.png')});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

for (const [theme,width] of [['light',1440],['dark',390]]) test(`EQS template controls align, save filters, export CSV and restore (${theme}, ${width}px)`, async ({page},testInfo)=>{
  await page.setViewportSize({width,height:1000});
  await page.addInitScript(theme=>localStorage.setItem('uz_stock_analyzer_theme',theme),theme);
  await fixture(page);
  await run(page,"EQS");
  await expect(page.getByRole("heading",{name:/EQS/})).toBeVisible();
  const screen=page.locator('.terminal-market-screen');
  const template=screen.getByRole('textbox',{name:'Шаблон',exact:true});
  const save=screen.getByRole('button',{name:'Сохранить фильтры',exact:true});
  const saved=screen.getByRole('combobox',{name:'Сохранённые фильтры',exact:true});
  const reset=screen.getByRole('button',{name:'Сбросить',exact:true});
  const controls=[template,save,saved,reset];
  const boxes=await Promise.all(controls.map(control=>control.boundingBox()));
  expect(Math.max(...boxes.map(box=>box.height))-Math.min(...boxes.map(box=>box.height))).toBeLessThanOrEqual(1);
  if(width>600)expect(Math.max(...boxes.map(box=>box.y))-Math.min(...boxes.map(box=>box.y))).toBeLessThanOrEqual(1);
  for(const control of controls) {
    expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(43.99);
    expect(await control.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
    expect(await control.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeLessThanOrEqual(16);
    expect(await control.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  }
  for(const control of [template,saved]) {
    expect(await control.evaluate(el=>el.closest('label')?.textContent)).toBeTruthy();
    expect(await control.evaluate(el=>parseFloat(getComputedStyle(el.closest('label')).fontSize))).toBeGreaterThanOrEqual(12);
  }
  const templateRow=template.locator('..').locator('..');
  await expect(save).toBeDisabled();
  await templateRow.screenshot({path:testInfo.outputPath('template-controls-empty.png')});
  await page.getByLabel("ROE ≥").fill("10");
  await expect(page.locator(".terminal-screener tbody tr")).toHaveCount(1);
  const templateName='Банки с рентабельностью капитала от 10%';
  await template.fill(templateName);
  await template.press('Tab');
  await expect(save).toBeFocused();
  expect(await save.evaluate(el=>getComputedStyle(el).outlineStyle)).not.toBe('none');
  await save.press('Enter');
  await expect(templateRow.getByRole('status')).toHaveText('Сохранено в этом браузере');
  await reset.click();
  await expect(page.locator('.terminal-screener tbody tr')).toHaveCount(2);
  await saved.selectOption(templateName);
  await expect(page.locator('.terminal-screener tbody tr')).toHaveCount(1);
  await expect(page.getByLabel('ROE ≥')).toHaveValue('10');
  await templateRow.screenshot({path:testInfo.outputPath('template-controls-saved.png')});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  const download = page.waitForEvent("download");
  await page.getByRole("button",{name:"CSV",exact:true}).first().click();
  expect((await download).suggestedFilename()).toContain("EQS");
  await page.reload();
  await expect(page.getByRole("heading",{name:/EQS/})).toBeVisible();
  await saved.selectOption(templateName);
  await expect(page.locator('.terminal-screener tbody tr')).toHaveCount(1);
});
test("issuer tabs omit the NSBU/IFRS reconciliation tab", async ({page}) => {
  await fixture(page);
  const tabs = page.locator('.terminal-tabs');
  await expect(tabs.getByRole('button', {name: /SUM/})).toBeVisible();
  await expect(tabs.getByRole('button', {name: /DQ/})).toBeVisible();
  await expect(tabs.getByRole('button', {name: /REC/})).toHaveCount(0);
});

test("REC compares standards and explains different reporting scopes", async({page})=>{
  await fixture(page); await run(page,"AGBA REC");
  await expect(page.locator(".terminal-reconciliation")).toContainText("2025");
  await expect(page.locator(".terminal-reconciliation")).toContainText("Периметры различаются");
});

test("RV compares the selected reporting year and handles missing peers", async({page},testInfo)=>{
  await fixture(page);
  const requests=[];
  let available=true;
  await page.route('**/api/terminal/screener?**', route=>{
    const query=new URL(route.request().url()).searchParams;
    const interim=query.get('rv')==='true'&&!query.has('year');
    const year=query.get('year')||(interim?'2026':'2025');
    requests.push(year);
    const period=interim?'2026Q3':year;
    const base={kind:'bank',standard:'NSBU',scope:'separate',period,years:['2025','2024','2023'],
      cbu:year==='2023'?{}:{main:{date:`${year}-12-01`,source_url:`https://cbu.uz/${year}`}},
      cbu_assets_share_pct:year==='2023'?null:year==='2024'?4.2:5.1};
    return route.fulfill({json:{ok:true,years:['2025','2024','2023'],
      ...(interim?{reporting_year:2026,period:available?period:null}:{}),
      rows:interim&&!available?[]:[
      {...base,ticker:'AGBA',roe:year==='2024'?18:20},
      ...(year==='2023'?[]:[{...base,ticker:'ALKB',roe:year==='2024'?14:27}]),
      {...base,ticker:'WRONG',period:interim?'2026Q2':'2022',roe:99},
    ]}});
  });
  await run(page,'AGBA RV');
  const screen=page.getByRole('heading',{name:'RV · Аналоги',exact:true}).locator('..');
  const year=screen.getByRole('combobox',{name:'Год отчётности',exact:true});
  const peers=screen.locator('table').first();
  await expect(year).toHaveValue('');
  await expect(screen).toContainText('2026 Q3 · 9M YTD');
  await expect(peers.locator('tbody tr')).toHaveCount(2);
  await expect(peers.locator('tbody tr').first()).toContainText('AGBA');
  await expect(peers.locator('tbody tr').first().getByRole('cell').first()).toHaveText('20');
  await expect(peers).toContainText('27');
  const pendingDownload=page.waitForEvent('download');
  await screen.getByRole('button',{name:'CSV',exact:true}).first().click();
  const csv=await readDownload(pendingDownload);
  expect(csv.split(/\r?\n/).filter(line=>/^(AGBA|ALKB|WRONG);/.test(line)).map(line=>line.split(';')[0])).toEqual(['AGBA','ALKB']);
  await year.selectOption('2024');
  await expect(peers).toContainText('14');
  await expect(peers.locator('tbody tr').first().getByRole('cell').first()).toHaveText('18');
  await expect(screen.locator('.terminal-bank-comparison tbody tr')).toHaveCount(2);
  await expect(screen).toContainText('2024 · Банки');
  const bankCells=screen.locator('.terminal-bank-comparison tbody tr').first().getByRole('cell');
  await expect(bankCells.first()).toHaveText('4,2');
  expect(requests).toContain('2024');
  await page.screenshot({path:testInfo.outputPath('rv-year-desktop.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:testInfo.outputPath('rv-year-mobile.png'),fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await year.selectOption('2023');
  await expect(screen.getByText('Сопоставимые эмитенты не найдены',{exact:true})).toBeVisible();
  await expect(peers.locator('tbody tr')).toHaveCount(1);
  await expect(peers.locator('tbody tr').first()).toContainText('AGBA');
  await expect(screen.locator('.terminal-bank-comparison tbody tr')).toHaveCount(1);
  await expect(bankCells.first()).toHaveText('—');
  await year.selectOption('');
  await expect(peers).toContainText('27');
  await expect(bankCells.first()).toHaveText('5,1');
  await expect(screen.locator('.terminal-bank-sector')).toHaveCount(0);
  available=false;
  await page.reload();
  await expect(screen).toContainText('За 2026 год пока нет сопоставимой отчётности');
  await expect(screen).not.toContainText('27');
  await year.selectOption('2025');
  await expect(peers).toContainText('27');
});
for (const [theme, width] of [['light', 1440], ['dark', 390]]) {
  test(`RV includes UZAL before its financial peers and in CSV (${theme}, ${width}px)`, async ({page}, testInfo) => {
    await page.setViewportSize({width, height:900});
    await page.addInitScript(theme => localStorage.setItem('uz_stock_analyzer_theme', theme), theme);
    const errors=[];
    page.on('pageerror', error=>errors.push(error.message));
    await fixture(page, [
      {ticker:'UZAL',company_name:'O‘zagrolizing',sector:'finance',total_count:50},
      {ticker:'URTS',company_name:'Respublika tovar-xom ashyo birjasi',sector:'finance',total_count:10},
      {ticker:'UZML',company_name:'O‘zbeklizing',sector:'finance',total_count:10},
    ]);
    const base={kind:'financial',standard:'NSBU',scope:'separate',period:'2025'};
    await page.route('**/api/terminal/screener?**', route=>route.fulfill({json:{ok:true,years:['2025'],rows:[
      {...base,ticker:'URTS',roe:65.12},
      {...base,ticker:'UZML',roe:-26.05},
      {...base,ticker:'UZAL',roe:0,pe:null},
      {...base,ticker:'WRONG_KIND',kind:'bank'},
      {...base,ticker:'WRONG_STANDARD',standard:'MSFO'},
      {...base,ticker:'WRONG_SCOPE',scope:'consolidated'},
      {...base,ticker:'WRONG_YEAR',period:'2024'},
    ]}}));
    await page.locator('.terminal-tabs').getByRole('button',{name:/RV/}).click();
    const screen=page.getByRole('heading',{name:'RV · Аналоги',exact:true}).locator('..');
    const table=screen.locator('table').first();
    await expect(table.locator('tbody button')).toHaveText(['UZAL','URTS','UZML']);
    await expect(screen).toContainText('Финансовые компании');
    await expect(screen).not.toContainText('financial');
    await expect(table.locator('tbody tr').first().getByRole('cell').first()).toHaveText('0');
    await expect(table.locator('tbody tr').first().getByRole('cell').nth(2)).toHaveText('—');
    const download=page.waitForEvent('download');
    await screen.getByRole('button',{name:'CSV',exact:true}).click();
    const csv=await readDownload(download);
    expect(csv.split(/\r?\n/).filter(line=>/^(UZAL|URTS|UZML);/.test(line)).map(line=>line.split(';')[0])).toEqual(['UZAL','URTS','UZML']);
    await screen.screenshot({path:testInfo.outputPath('rv-selected-issuer.png')});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await table.getByRole('button',{name:'URTS',exact:true}).click();
    await expect(page).toHaveURL(url=>url.searchParams.get('t')==='URTS'&&(url.searchParams.get('f')||'SUM')==='SUM');
    await expect(page.locator('.terminal-tabs').getByRole('button',{name:/SUM/})).toHaveAttribute('aria-current','page');
    await expect(page.getByRole('heading',{name:'Respublika tovar-xom ashyo birjasi',exact:true})).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("PNL saves independent admin panels to the profile and survives reload", async({page})=>{
  await fixture(page);
  // Existing one-screen profiles keep their selections when expanded.
  await page.route('**/api/profile',async route=>{
    await route.fulfill({json:{preferences:{terminal_layout:[{ticker:'AGBA',func:'SUM'}]}}});
  },{times:1});
  await run(page,"PNL");
  await page.getByRole("button",{name:"Добавить панель",exact:true}).click();
  await expect(page.locator(".terminal-work-panel")).toHaveCount(2);
  await page.locator(".terminal-work-panel").nth(1).getByLabel("Эмитент").selectOption("QZSM");
  await page.getByRole('button',{name:'Сохранить раскладку',exact:true}).click();
  await expect(page.getByRole('button',{name:'Сохранить раскладку',exact:true})).toBeDisabled();
  await page.reload();
  await expect(page.locator(".terminal-work-panel")).toHaveCount(2);
  await expect(page.locator(".terminal-work-panel").nth(1).getByLabel("Эмитент")).toHaveValue("QZSM");
  await page.getByRole('button',{name:'4 экрана',exact:true}).click();
  const panels=page.locator('.terminal-work-panel');
  await expect(panels).toHaveCount(4);
  await expect(panels.nth(1).getByLabel('Эмитент')).toHaveValue('QZSM');
  await expect(panels.nth(2).locator('.terminal-monitor-tile')).toHaveCount(2);
  await page.getByRole('button',{name:'Сохранить раскладку'}).click();
  await expect(page.getByRole('button',{name:'Сохранить раскладку'})).toBeDisabled();
  await page.reload();
  await expect(panels.nth(2)).toHaveAttribute('data-terminal-function','MON');
  await expect(panels).toHaveCount(4);
});
test("catalog is a fundamental workspace without price history requests", async({page})=>{
  const prices=[];page.on("request",r=>{if(r.url().includes("/api/price-history")) prices.push(r.url());});
  await fixture(page);
  await run(page, 'AGBA SUM');
  await expect(page.locator('.terminal-summary')).toBeVisible();
  await expect(page.locator(".catalog-price-card")).toHaveCount(0);
  expect(prices).toEqual([]);
});

test("PL converts each year at its own CBU closing rate with a brief summary and no rate links", async({page}, testInfo)=>{
  await fixture(page);
  let missingRate = false;
  await page.route('**/api/currency/rates?as_of=*',route=>{
    const day=new URL(route.request().url()).searchParams.get('as_of');
    return route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,as_of:day,rates:missingRate && day.startsWith('2024') ? [] : [{ccy:'USD',per_unit:day.startsWith('2025')?10000:9000,effective_date:day}]})});
  });
  await run(page,'AGBA PL');
  await page.getByText('Ранее опубликованные показатели', { exact: true }).click();
  const currency = page.getByRole('combobox', {name: 'Валюта', exact: true});
  const badge = currency.locator('img');
  await expect(currency).toHaveText('UZS');
  await expect(badge).toBeVisible();
  await expect.poll(() => badge.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  const emblem = await badge.getAttribute('src');
  await currency.press('Enter');
  const som = page.getByRole('option', {name: 'Узбекский сум', exact: true});
  const dollar = page.getByRole('option', {name: 'Доллар США', exact: true});
  await expect(som).toHaveAttribute('aria-selected', 'true');
  await expect(som.locator('img')).toHaveAttribute('src', emblem);
  await expect(dollar.locator('img')).toBeVisible();
  await expect.poll(() => dollar.locator('img').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  const franklin = await dollar.locator('img').getAttribute('src');
  expect(franklin).not.toBe(emblem);
  await page.keyboard.press('ArrowDown');
  await expect(dollar).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(currency).toBeFocused();
  await expect(currency).toHaveText('USD');
  await expect(badge).toHaveAttribute('src', franklin);
  const summary = page.locator('.terminal-fx-rates');
  await expect(summary).toHaveText('Пересчёт в USD — по курсу ЦБ на конец каждого отчётного периода.');
  await expect(summary.locator('a, ul, li, summary')).toHaveCount(0);
  await expect(page.locator('.fin-note').filter({hasText:'Суммы в млрд USD'})).toBeVisible();
  await page.locator('[data-currency=USD]').getByRole('button',{name:'Таблица',exact:true}).click();
  await expect(page.locator('.fin-table tbody tr').first().locator('td').last()).toHaveText('0,002');
  const pendingDownload=page.waitForEvent('download');
  await page.locator('[data-currency=USD]').getByRole('button',{name:'CSV',exact:true}).click();
  const downloaded=await pendingDownload;
  expect(await readDownload(downloaded)).toContain('Currency;USD');
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:testInfo.outputPath('fx-summary-desktop.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await summary.scrollIntoViewIfNeeded();
  expect((await summary.boundingBox()).height).toBeLessThan(100);
  await page.screenshot({path:testInfo.outputPath('fx-summary-mobile.png')});
  await page.goto('/company/AGBA?tab=financials');
  await chooseCurrency(page, 'Доллар США');
  await expect(summary).toHaveText('Пересчёт в USD — по курсу ЦБ на конец каждого отчётного периода.');
  await expect(summary.locator('a, ul, li, summary')).toHaveCount(0);
  await summary.scrollIntoViewIfNeeded();
  await page.screenshot({path:testInfo.outputPath('company-fx-summary-mobile.png')});
  await chooseCurrency(page, 'Узбекский сум');
  await expect(badge).toHaveAttribute('src', emblem);
  await expect(summary).toHaveCount(0);
  missingRate = true;
  await chooseCurrency(page, 'Доллар США');
  await expect(summary).toContainText('Нет курса для 1 из 2 периодов — суммы за них скрыты.');
});

test("RAT keeps bank figures and quarterly ratios without CBU sector accordions",async({page},testInfo)=>{
  await fixture(page);
  const sectorSeries = Object.fromEntries(['capital','liquidity','profitability','industry'].map(key => [key, {
    date: '2026-09-01', source_url: `https://cbu.uz/${key}`,
    rows: [{name: key, unit: '%', observations: {'2026-09-01': 12}}],
  }]));
  await page.route('**/api/v1/issuers/AGBA/ai-report?*',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({status:'available',period:'2026Q2',scope:'separate',ratios:[{metric_code:'nim',name_ru:'Чистая процентная маржа',value:4.2,unit:'percent'}],verdict_line:'Вердикт: смешанно',sources:[]})}));
  await page.route('**/api/terminal/issuer/AGBA/analytics?*',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,snapshot:{period:'2025',kind:'bank'},growth:[],quarters:{rows:[{period:'2026Q1',value:100,yoy:10}]},cbu:{npl:{date:'2026-09-01',npl_pct:3.4,company_deposits_bn:150,source_url:'https://cbu.uz/npl'}},sector_series:sectorSeries,template:{selected_template:'bank'}})}));
  await run(page,'AGBA RAT');
  await expect(page.getByText('Чистая процентная маржа',{exact:true})).toBeVisible();
  await expect(page.locator('.terminal-cbu')).toContainText('2026-09-01');
  await expect(page.locator('.terminal-cbu')).toContainText('Депозиты юрлиц');
  await expect(page.locator('.terminal-heatmap')).toContainText('2026');
  for (const name of ['Достаточность капитала','Ликвидность','Доходность сектора','Кредиты по отраслям']) {
    await expect(page.getByText(`${name} · CBU · 2026-09-01`, {exact: true})).toHaveCount(0);
  }
  await page.locator('.terminal-analytics').screenshot({path:testInfo.outputPath('catalog-rat-desktop.png')});
  await page.setViewportSize({width:390,height:844});
  await page.locator('.terminal-analytics').screenshot({path:testInfo.outputPath('catalog-rat-mobile.png')});
});

for(const [theme,width] of [['light',2260],['dark',1440],['light',390],['dark',390]]) test(`RAT keeps readable ratio sections without internal method codes (${theme}, ${width}px)`,async({page},testInfo)=>{
  await page.setViewportSize({width,height:900});
  await page.addInitScript(theme=>localStorage.setItem('uz_stock_analyzer_theme',theme),theme);
  const report=JSON.parse(readFileSync(new URL('../tests/fixtures/profitability_display.json',import.meta.url),'utf8'));
  await fixture(page,[{ticker:report.ticker,company_name:'Узметкомбинат',sector:'manufacturing'}]);
  await page.route('**/api/v1/issuers/UZMK/ai-report?*',route=>route.fulfill({json:{...report,status:'available',scope:'separate'}}));
  await page.route('**/api/terminal/issuer/UZMK/analytics?*',route=>route.fulfill({json:{ok:true,
    snapshot:{period:'2025',kind:'industry',roe:13.24,roa:11.31,ep:16.09,de:0.08,cg5:10.43},
    growth:['net_profit','net_revenue','total_assets'].flatMap((field,i)=>[3,5].map(years=>({field,label_ru:field==='net_revenue'?'Чистая выручка':undefined,years,start:String(2025-years),end:'2025',nominal:10.43+i,real:0,usd:null}))),
    quarters:{rows:[]},
  }}));
  await run(page,'UZMK RAT');
  const section=page.locator('.terminal-sector-metrics');
  const table=section.getByRole('table');
  await expect(table.locator('thead th')).toHaveText(['Показатель',report.period]);
  await expect(table.locator('tbody tr')).toHaveCount(report.ratios.length);
  await expect(table).toContainText('Текущая ликвидность');
  await expect(table).toContainText('Абсолютная ликвидность');
  await expect(section).not.toContainText('separate');
  await expect(table).not.toContainText('current_ratio');
  await expect(table).not.toContainText('quick_ratio');
  for(const row of await table.locator('tbody tr').all())await expect(row.locator('th,td')).toHaveCount(2);
  await expect(table.locator('tbody tr').first().getByRole('cell')).toHaveText('2,14%');
  await expect(section).not.toContainText('nsbu-enterprise-profitability');
  await expect(section).not.toContainText('period-returns-1.0');
  await table.locator('tbody tr').first().getByRole('button').click();
  await expect(page.getByRole('tooltip')).toContainText(report.ratios[0].meaning_ru);
  await page.keyboard.press('Escape');
  const download=page.waitForEvent('download');
  await section.getByRole('button',{name:'CSV',exact:true}).click();
  const csv=await readDownload(download);
  expect(csv).toContain('2,14%');
  expect(csv).not.toMatch(/Метод \/ причина пропуска|nsbu-enterprise-|period-returns-/);
  // ROE and ROA of a half-year filing are not scaled to a year: they say why, and only they take a second line.
  await expect(table.locator('tbody td .muted')).toHaveText([/только за 12 месяцев/,/только за 12 месяцев/]);
  expect(await table.locator('tbody td').evaluateAll(cells=>cells.filter(cell=>!cell.querySelector('.muted')).every(cell=>{
    const text=document.createRange();text.selectNodeContents(cell);
    return text.getBoundingClientRect().height<=parseFloat(getComputedStyle(cell).lineHeight)+1;
  }))).toBe(true);
  await section.screenshot({path:testInfo.outputPath('rat-without-method-codes.png')});
  expect(await table.evaluate(el=>el.scrollWidth<=el.closest('.terminal-table-wrap').clientWidth+1)).toBe(true);
  const annual=page.locator('.terminal-annual-ratios');
  await expectFullWidth(page.locator('.terminal-ratio-overview'),'.terminal-analytics');
  const heights=await annual.getByRole('row').evaluateAll(rows=>rows.map(row=>row.getBoundingClientRect().height));
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
  expect(Math.max(...heights)-Math.min(...heights)).toBeLessThanOrEqual(1);
  const topBorders=await annual.getByRole('row').first().locator('th,td').evaluateAll(cells=>cells.map(cell=>getComputedStyle(cell).borderTopWidth));
  expect(new Set(topBorders).size).toBe(1);
  const annualHeading=page.getByRole('heading',{name:'Годовые показатели',exact:true});
  await expect(annualHeading).toBeVisible();
  expect(await annualHeading.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(18);
  const roe=annual.getByRole('row').filter({hasText:'ROE, %'});
  await expect(roe.getByRole('cell')).toHaveText('13,24');
  expect(await roe.getByRole('cell').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  await roe.getByRole('button').focus();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await page.keyboard.press('Escape');
  const annualCard=annual.locator('..').locator('..');
  const growthCard=page.getByRole('heading',{name:'CAGR',exact:true}).locator('..').locator('..');
  const annualBox=await annualCard.boundingBox(), growthBox=await growthCard.boundingBox();
  if(width>=1440){
    expect(Math.abs(annualBox.y-growthBox.y)).toBeLessThanOrEqual(1);
    expect(growthBox.x-annualBox.x-annualBox.width).toBeCloseTo(16,0);
  }else {
    expect(growthBox.y).toBeGreaterThanOrEqual(annualBox.y+annualBox.height);
    await expectFullWidth(annualCard,'.terminal-ratio-overview');
    await expectFullWidth(growthCard,'.terminal-ratio-overview');
  }
  await expect(growthCard).toContainText('2022–2025');
  await expect(growthCard).toContainText('10,43');
  const revenueRows=growthCard.getByRole('row').filter({has:page.getByRole('rowheader',{name:'Чистая выручка',exact:true})});
  await expect(revenueRows).toHaveCount(2);
  await expect(revenueRows.first().getByRole('cell')).toHaveText(['2022–2025','11,43','0','—']);
  await expect(revenueRows.last()).toContainText('2020–2025');
  await expect(growthCard).not.toContainText('Капитал / NAV');
  const growthDownload=page.waitForEvent('download');
  await growthCard.getByRole('button',{name:'CSV',exact:true}).click();
  expect(await readDownload(growthDownload)).toContain('Чистая выручка;2022–2025;11,43');
  const annualDownload=page.waitForEvent('download');
  await annualCard.getByRole('button',{name:'CSV',exact:true}).click();
  expect(await readDownload(annualDownload)).toContain('ROE, %;13,24');
  await page.locator('.terminal-ratio-overview').screenshot({path:testInfo.outputPath('annual-ratios-layout.png'),style:'.topbar {visibility:hidden}'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

for(const theme of ['light','dark']) test(`quarterly profit and LTM stay readable and export billions (${theme})`, async ({page}, testInfo) => {
  await page.setViewportSize({width:2260,height:1050});
  await page.addInitScript(theme=>localStorage.setItem('uz_stock_analyzer_theme',theme),theme);
  await fixture(page);
  await page.route('**/api/terminal/issuer/AGBA/analytics?*', route => route.fulfill({json: {
    ok: true, snapshot: {period: '2025', kind: 'bank'}, growth: [], template: {selected_template: 'bank'},
    quarters: {rows: [
      {period: '2022Q1', value: 0, yoy: -99.92, ltm: 4200000000, seasonality: 0.03, cg3: -86.54},
      {period: '2022Q4', value: 2690000000, yoy: 843.86, ltm: 6940000000, seasonality: 38.78, cg3: 58.52},
      {period: '2023Q1', value: 630000000, yoy: 27233.24, ltm: 7560000000, seasonality: 6.2, cg3: -25.67},
      {period: '2024Q2', value: 3170000000, yoy: 249.91, ltm: 14850000000, seasonality: 21.01, cg3: 11.29},
      {period: '2025Q4', value: 5440000000, yoy: 1.95, ltm: 13240000000, seasonality: 41.11, cg3: 26.48},
      {period: '2026Q1', value: -1500000000, yoy: -5.2, ltm: 0, seasonality: null, cg3: -3.4},
      {period: '2026Q2', value: 0, yoy: 0, ltm: null, seasonality: 0, cg3: null},
      {period: '2026Q3', value: 510460312000, yoy: 10.73, ltm: 1917587479000, seasonality: null, cg3: 10.75},
    ]},
  }}));
  await run(page, 'AGBA RAT');
  const table = page.locator('.terminal-quarter-map');
  await expect(table.locator('thead th')).toHaveText(['Квартал', 'млрд UZS', 'YoY, %', 'LTM, млрд UZS', 'Доля в году, %', 'CAGR 3Y, %']);
  const cells = period => table.getByRole('row').filter({has: page.getByRole('rowheader', {name: period, exact: true})}).getByRole('cell');
  await expect(cells('2026Q1')).toHaveText(['-1,5', '-5,2', '0', '—', '-3,4']);
  await expect(cells('2026Q2')).toHaveText(['0', '0', '—', '0', '—']);
  await expect(cells('2026Q3')).toHaveText(['510,46', '10,73', /1\s917,59/, '—', '10,75']);
  await expectFullWidth(page.locator('.terminal-quarterly-overview'),'.terminal-analytics');
  for(const row of await table.locator('tbody tr').all())expect((await row.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await cells('2026Q3').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
  const wrapper = table.locator('..');
  const card=wrapper.locator('..');
  await expectFullWidth(card,'.terminal-quarterly-overview');
  const heading=card.getByRole('heading',{name:'Кварталы · чистая прибыль',exact:true});
  expect(await heading.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(18);
  expect((await wrapper.getByRole('button',{name:'CSV',exact:true}).boundingBox()).height).toBeGreaterThanOrEqual(44);
  const heatmap=page.locator('.terminal-heatmap');
  await expectFullWidth(page.locator('.terminal-heatmap-card'),'.terminal-quarterly-overview');
  await expect(heatmap.locator('tbody tr')).toHaveCount(5);
  await expect(heatmap.getByRole('row').filter({has:page.getByRole('rowheader',{name:'2023',exact:true})}).getByRole('cell').first()).toHaveText(/27\s233,24/);
  await expect(heatmap.getByRole('row').filter({has:page.getByRole('rowheader',{name:'2026',exact:true})}).getByRole('cell')).toHaveText(['-5,2','0','10,73','—']);
  expect(await heatmap.getByRole('cell').evaluateAll(cells=>cells.every(cell=>getComputedStyle(cell).opacity==='1'&&cell.scrollWidth<=cell.clientWidth+1))).toBe(true);
  const contrast=await page.locator('.terminal-quarterly-overview td.positive, .terminal-quarterly-overview td.negative').evaluateAll(cells=>{
    const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
    const ctx=canvas.getContext('2d');
    const luminance=color=>{
      ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1);
      return Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
    };
    return cells.map(cell=>{
      const style=getComputedStyle(cell);
      const ink=luminance(style.color),paper=luminance(style.backgroundColor==='rgba(0, 0, 0, 0)'?getComputedStyle(cell.closest('.terminal-ratio-card')).backgroundColor:style.backgroundColor);
      return (Math.max(ink,paper)+.05)/(Math.min(ink,paper)+.05);
    });
  });
  expect(Math.min(...contrast)).toBeGreaterThanOrEqual(4.5);
  const pendingDownload = page.waitForEvent('download');
  await wrapper.getByRole('button', {name: 'CSV', exact: true}).click();
  const csv = await readDownload(pendingDownload);
  expect(csv).toContain('Квартал;млрд UZS;YoY, %;LTM, млрд UZS');
  expect(csv).toMatch(/2026Q3;510,46;10,73;1\s917,59;—;10,75/);
  const overview=page.locator('.terminal-quarterly-overview');
  await heatmap.locator('..').locator('..').screenshot({path:testInfo.outputPath('quarterly-heatmap-desktop.png')});
  await card.screenshot({path:testInfo.outputPath('quarterly-table-desktop.png')});
  await overview.screenshot({path:testInfo.outputPath('quarterly-desktop.png'),style:'.topbar, .topbar * {visibility:hidden !important}'});
  await page.setViewportSize({width: 390, height: 844});
  await expectFullWidth(overview,'.terminal-analytics');
  await expectFullWidth(card,'.terminal-quarterly-overview');
  await expectFullWidth(page.locator('.terminal-heatmap-card'),'.terminal-quarterly-overview');
  await wrapper.focus();
  await expect(wrapper).toBeFocused();
  const periodCell=table.locator('tbody th').first(), periodLeft=(await periodCell.boundingBox()).x;
  await wrapper.press('ArrowRight');
  expect(await wrapper.evaluate(el=>getComputedStyle(el).outlineStyle)).not.toBe('none');
  await expect.poll(()=>wrapper.evaluate(el=>el.scrollLeft)).toBeGreaterThan(0);
  expect(Math.abs((await periodCell.boundingBox()).x-periodLeft)).toBeLessThanOrEqual(1);
  await wrapper.evaluate(el=>{el.scrollLeft=0;});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await overview.screenshot({path:testInfo.outputPath('quarterly-mobile.png'),style:'.topbar, .topbar * {visibility:hidden !important}'});
});

test("direct PNL visit opens four independent screens in one viewport",async({page})=>{
  await fixture(page);
  await page.route('**/api/catalog/companies',async r=>{await new Promise(resolve=>setTimeout(resolve,200));return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,companies:[{ticker:'AGBA',company_name:'Агробанк'}]})});});
  await page.goto('/catalog?view=PNL');
  const panels=page.locator('.terminal-work-panel');
  await expect(panels).toHaveCount(4);
  for (const width of [1440,1024,390]) {
    await page.setViewportSize({width,height:820});
    await expect.poll(async()=>{
      const [a,b,c,d]=await Promise.all([0,1,2,3].map(i=>panels.nth(i).boundingBox()));
      return a.x===c.x && b.x===d.x && a.y===b.y && c.y===d.y && b.x>=a.x+a.width &&
        c.y>=a.y+a.height && a.y>=0 && d.y+d.height<=821 && d.x+d.width<=width;
    }).toBe(true);
  }
  await page.setViewportSize({width:1440,height:820});
  const monitor=panels.nth(2);
  await expect(monitor.locator('.terminal-monitor-tile')).toHaveCount(2);
  await monitor.locator('.terminal-monitor-tile').filter({hasText:'AGBA'}).click();
  await expect(monitor).toHaveAttribute('data-terminal-function','SUM');
  await expect(panels).toHaveCount(4);
  const body=panels.first().locator('.terminal-panel-content');
  await body.evaluate(el=>el.scrollTop=el.scrollHeight);
  expect(await body.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  expect(await panels.last().locator('.terminal-panel-content').evaluate(el=>el.scrollTop)).toBe(0);
});

test('DQ loads both NSBU history frequencies with the accepted scope contract', async ({page}) => {
  await fixture(page);
  await run(page, 'AGBA DQ');
  await expect(page.locator('.terminal-dq')).toBeVisible();
});

test("DQ cannot report clean coverage when the statement request fails",async({page})=>{
  await fixture(page);
  await page.route('**/api/company/AGBA/financials?*',r=>r.fulfill({status:503,contentType:'application/json',body:'{"detail":"Unavailable"}'}));
  await run(page,'AGBA DQ');
  await expect(page.locator('.tone-error')).toBeVisible();
});

test("DVD compares recent dividend and annual earnings yield to dated deposits",async({page})=>{
  await fixture(page);
  await page.route('**/api/terminal/issuer/AGBA/analytics?*',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,snapshot:{period:'2025',dy:20,ep:22,price:10},deposit:{period:'2026-08',value:17.2,source_url:'https://cbu.uz/rates'},dividend:{decision:{decision_date:'2026-06-01'}}})}));
  await run(page,'AGBA DVD');
  await expect(page.locator('.terminal-dividend-comparison')).toContainText('2026-08');
  await expect(page.locator('.terminal-dividend-comparison')).toContainText('E/P');
});

for(const [theme,width] of [['light',1440],['dark',390]]) test(`EQS and RV keep bank figures without date/source columns (${theme}, ${width}px)`, async ({page},testInfo)=>{
  await page.setViewportSize({width,height:1000});
  await page.addInitScript(theme=>localStorage.setItem('uz_stock_analyzer_theme',theme),theme);
  await fixture(page);
  const rows=['AGBA','HMKB'].map((ticker,i)=>({ticker,name:ticker,kind:'bank',standard:'NSBU',scope:'separate',period:'2025',roe:20,pb:1,years:['2025'],
    cbu_assets_share_pct:i?4.2:12.5,cbu_loans_share_pct:0,cbu_equity_share_pct:null,cbu_deposits_share_pct:8.91,
    cbu_household_loans_bn:i?100:200,cbu_company_loans_bn:300,cbu_household_deposits_bn:90,cbu_company_deposits_bn:150,
    cbu:{main:{date:'2026-09-01',source_url:'https://cbu.uz/main.xlsx'},structure:{date:'2026-09-01',source_url:'https://cbu.uz/structure.xlsx'}}}));
  const sectorSeries={
    capital:{date:'2026-10-01',source_url:'https://cbu.uz/capital.xlsx',metrics:{capital_adequacy:{value:18.18}}},
    profitability:{date:'2026-10-01',source_url:'https://cbu.uz/profitability.xlsx',metrics:{roe:{value:14.07},nim:{value:4.24}}},
  };
  await page.route('**/api/terminal/screener?**',r=>{
    const historical=new URL(r.request().url()).searchParams.get('year')==='2024';
    return r.fulfill({json:{ok:true,rows:historical?rows.map(row=>({...row,period:'2024'})):rows,years:['2025','2024'],sector_series:historical?{
      capital:{metrics:{capital_adequacy:{value:0}}},profitability:{metrics:{roe:{value:null}}},
    }:sectorSeries,deposit:null}});
  });
  const comparison=page.locator('.terminal-bank-comparison');
  const sector=page.locator('.terminal-bank-sector');
  const headers=['Банк','Доля активов, %','Доля кредитов, %','Доля капитала, %','Доля депозитов, %','Кредиты физлиц','Кредиты юрлиц','Депозиты физлиц','Депозиты юрлиц'];
  async function checkFigures(mode) {
    const link = comparison.getByRole('link', {name:'Сравнить банки по НСБУ'});
    await expect(link).toHaveAttribute('href', /compare\?companies=AGBA%2CHMKB&period=2025/);
    await expect(comparison.getByRole('columnheader')).toHaveText(headers);
    await expect(comparison.locator('table a')).toHaveCount(0);
    const agba=comparison.getByRole('row').filter({has:page.getByRole('rowheader',{name:'AGBA',exact:true})});
    await expect(agba.getByRole('cell')).toHaveText(['12,5','0','—','8,91','200','300','90','150']);
    await expect(comparison).not.toContainText('2026-10-01');
    await expect(sector.getByRole('heading',{name:'Банковский сектор · ЦБ',exact:true})).toBeVisible();
    await expect(sector.locator('dt')).toHaveText(['Достаточность капитала','ROE','NIM']);
    await expect(sector.locator('dd')).toHaveText(['18,18%','14,07%','4,24%']);
    await expect(sector.getByRole('link',{name:'Достаточность капитала',exact:true})).toHaveAttribute('href','https://cbu.uz/capital.xlsx');
    await expect(sector.getByRole('link',{name:'ROE',exact:true})).toHaveAttribute('href','https://cbu.uz/profitability.xlsx');
    await sector.getByRole('link',{name:'ROE',exact:true}).focus();
    expect(await sector.getByRole('link',{name:'ROE',exact:true}).evaluate(el=>getComputedStyle(el).outlineStyle)).not.toBe('none');
    for(const text of await sector.locator('dt, dd').all()) {
      expect(await text.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
      expect(await text.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(12);
    }
    await sector.screenshot({path:testInfo.outputPath(`bank-sector-${mode}.png`)});
    await comparison.screenshot({path:testInfo.outputPath(`bank-comparison-${mode}.png`)});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  }
  await run(page,'EQS');
  await checkFigures('eqs');
  await expect(comparison.locator('.terminal-bank-sector')).toHaveCount(1);
  const pendingDownload=page.waitForEvent('download');
  await comparison.getByRole('button',{name:'CSV',exact:true}).click();
  const csv=await readDownload(pendingDownload);
  expect(csv).not.toMatch(/дата \/ источник|2026-09-01/);
  expect(csv).toContain('AGBA;12,5;0;—;8,91;200;300;90;150');
  await page.getByLabel('Доля активов ЦБ ≥').fill('10');
  await expect(comparison.locator('tbody tr')).toHaveCount(1);
  await run(page,'AGBA RV');
  await expect(comparison).toContainText('HMKB');
  await checkFigures('rv');
  const peerCard=page.locator('.terminal-peer-card');
  expect((await sector.boundingBox()).y).toBeLessThan((await peerCard.boundingBox()).y);
  expect((await peerCard.boundingBox()).y).toBeLessThan((await comparison.boundingBox()).y);
  await expect(sector).toContainText('2026-10-01');
  await page.getByRole('combobox',{name:'Год отчётности',exact:true}).selectOption('2024');
  await expect(sector.locator('dt')).toHaveText(['Достаточность капитала','ROE']);
  await expect(sector.locator('dd')).toHaveText(['0%','—']);
  await expect(sector.getByRole('link')).toHaveCount(0);
});

for (const [role,user,admin] of [['guest',null,false],['member',{id:2},false],['pro',{id:3,pro_access:true},false],['admin',{id:1,is_admin:true},true],['administrator',{id:1,admin_role:'administrator'},true]]) test(`company presentation changes are admin-only: ${role}`,async({page})=>{
  await fixture(page,undefined,user,"/market");
  await page.route("**/api/market/multiples?**",route=>route.fulfill({json:{ok:true,items:[{ticker:"AGBA",pe:{value:8,status:"ok",base_period:"2025"}}]}}));
  await page.route('**/api/currency/rates?as_of=*',route=>{
    const day=new URL(route.request().url()).searchParams.get('as_of');
    return route.fulfill({json:{ok:true,as_of:day,rates:[{ccy:'USD',per_unit:10000,effective_date:day}]}});
  });
  await page.goto('/company/AGBA');
  if(!user){
    // Visitors without a session get the sign-in page (member-access.spec.js), so neither presentation reaches them.
    await expect(page.getByRole('heading',{name:'С возвращением',exact:true})).toBeVisible();
    for(const name of ['Мультипликатор','Оценка'])await expect(page.getByRole('heading',{name,exact:true})).toHaveCount(0);
    await page.goto('/company/AGBA?tab=financials');
    await expect(page.getByRole('heading',{name:'С возвращением',exact:true})).toBeVisible();
    await expect(page.locator('.terminal-fx-rates')).toHaveCount(0);
    return;
  }
  await expect.soft(page.getByRole('heading',{name:admin?'Мультипликатор':'Оценка',exact:true})).toBeVisible();
  await expect.soft(page.getByRole('heading',{name:admin?'Оценка':'Мультипликатор',exact:true})).toHaveCount(0);
  await page.goto('/company/AGBA?tab=financials');
  await chooseCurrency(page, 'Доллар США');
  const rates=page.locator('.terminal-fx-rates');
  if(admin){
    await expect(rates).toContainText('Пересчёт в USD');
    await expect(rates.locator('a')).toHaveCount(0);
  } else {
    await expect(rates.locator('summary')).toHaveText('Курсы ЦБ на конец каждого периода');
    await expect(rates.getByRole('link',{name:'CBU',exact:true})).toHaveCount(2);
    await expect(rates).not.toContainText('Пересчёт в USD');
  }
});

test('BVPS displays the last verified filing date and value when the selected period has no share count', async ({page}) => {
  await fixture(page, [{ticker:'KVTS',company_name:'Kvarts',sector:'manufacturing'}]);
  await page.route('**/api/v1/issuers/KVTS/ai-report?**', route => route.fulfill({json:{
    ok:true, status:'available', period:'2026Q3', standard:'nsbu', scope:'separate',
    ratios:[{metric_code:'book_value_per_share', name_ru:'Балансовая стоимость акции (BVPS)',
      unit:'UZS_per_share', value:null, last_verified:{value:2530.163074, period_end:'2026-06-30',
        share_disclosure_url:'https://docs.kvarts.uz/uz/redirect.php?dlid=298'}}],
  }}));
  await run(page, 'KVTS RAT');
  const row = page.locator('.terminal-sector-metrics').getByRole('row').filter({hasText:'BVPS'});
  await expect(row).toContainText('2 530,16');
  await expect(row).toContainText('2026-06-30');
  await expect(row.getByRole('link')).toHaveAttribute('href', /dlid=298/);
});

test('a current estimate is shown beside an older confirmed value, and a pre-report trade is dated', async ({page}) => {
  await fixture(page, [{ticker:'KVTS',company_name:'Kvarts',sector:'manufacturing'}]);
  await page.route('**/api/v1/issuers/KVTS/ai-report?**', route => route.fulfill({json:{
    ok:true, status:'available', period:'2026Q3', standard:'nsbu', scope:'separate',
    ratios:[
      {metric_code:'book_value_per_share', name_ru:'Балансовая стоимость акции (BVPS)', unit:'UZS_per_share', value:null,
        period_end:'2026-09-30', last_verified:{value:2530.163074, period_end:'2026-06-30'},
        estimate:{value:2650.5, raw_result:'2650.5', note_ru:'Оценка: 105 000 обычных акций на конец периода.'}},
      {metric_code:'eps_basic', name_ru:'Базовая прибыль на акцию (EPS)', unit:'UZS_per_share', value:null,
        period_end:'2026-09-30', last_verified:{value:326.79, period_start:'2015-01-01', period_end:'2015-12-31'},
        estimate:{value:270.6, raw_result:'270.6', note_ru:'Оценка: по числу акций на конец периода.'}},
      {metric_code:'pe_annualized', name_ru:'P/E по годовому темпу', unit:'ratio', value:null, period_end:'2026-09-30',
        estimate:{value:9.01, raw_result:'9.01', market_as_of:'2026-06-03',
          note_ru:'Оценка: годовой темп × 12/9; цена последней сделки 03.06.2026, до отчётной даты.'}},
    ],
  }}));
  await run(page, 'KVTS RAT');
  const table = page.locator('.terminal-sector-metrics');
  const book = table.getByRole('row').filter({hasText:'BVPS'});
  await expect(book).toContainText('≈ 2 650,5');
  await expect(book).toContainText('по текущему числу акций');
  await expect(book).toContainText('Последнее подтверждённое значение на 2026-06-30: 2 530,16');
  await expect(book.getByRole('cell').last()).toHaveAttribute('data-export-value', '≈2650.5 (по текущему числу акций)');
  const eps = table.getByRole('row').filter({hasText:'Базовая прибыль'});
  await expect(eps).toContainText('≈ 270,6');
  await expect(eps).toContainText('2015-01-01 – 2015-12-31: 326,79');
  const pace = table.getByRole('row').filter({hasText:'P/E по годовому темпу'});
  await expect(pace).toContainText('≈ 9,01');
  await expect(pace).toContainText('цена последней сделки 03.06.2026, до отчётной даты');
});

test('a stale trade names both dates, and a blank P/BV or P/E says why no trade prices it', async ({page}) => {
  await fixture(page, [{ticker:'YGSY',company_name:'Yuggazstroy',sector:'construction'},
    {ticker:'DRBK',company_name:'Davr-bank',sector:'bank'}, {ticker:'SANE',company_name:'Sanoat energetika',sector:'energy'},
    {ticker:'TGBK',company_name:'Tenge Bank',sector:'bank'}]);
  const blank = (code, name, skipped) => ({metric_code:code, name_ru:name, unit:'ratio', value:null, period_end:'2026-09-30',
    reason_code:'BOOK_OR_QUOTE_INPUTS_MISSING', missing_inputs:['usable_quote'], prior_trade_skipped:skipped});
  const reports = {
    // YGSY: 11.09.2026 trade against the 30.06.2025 balance sheet.
    YGSY:[{metric_code:'pe_annualized', name_ru:'P/E по годовому темпу', unit:'ratio', value:null, period_end:'2025-06-30',
      missing_inputs:['usable_quote'], estimate:{value:74.157, raw_result:'74.157', market_as_of:'2026-09-11',
        note_ru:'Оценка: годовой темп × 12/6; цена последней сделки 11.09.2026, баланс на 30.06.2025.'}}],
    DRBK:[blank('price_to_book','P/BV',{reason:'CAPITAL_CHANGED_SINCE_TRADE', market_as_of:'2019-10-31',
      capital_then_as_of:'2019-09-30', capital_then_thousand:'100000000', capital_now_thousand:'500000000'})],
    SANE:[blank('price_to_book','P/BV',{reason:'NEGLIGIBLE_TRADE', market_as_of:'2026-09-23', quantity:'1.0', turnover:'21043.0'})],
    TGBK:[blank('pe_annualized','P/E по годовому темпу',{reason:'NO_TRADES'})],
  };
  for (const [ticker, ratios] of Object.entries(reports)) {
    await page.route(`**/api/v1/issuers/${ticker}/ai-report?**`, route => route.fulfill({json:{
      ok:true, status:'available', period:ticker === 'YGSY' ? '2025Q2' : '2026Q3', standard:'nsbu', scope:'separate', ratios}}));
  }
  const row = name => page.locator('.terminal-sector-metrics').getByRole('row').filter({hasText:name});
  await run(page, 'YGSY RAT');
  await expect(row('P/E по годовому темпу')).toContainText('≈ 74,16');
  await expect(row('P/E по годовому темпу')).toContainText('цена последней сделки 11.09.2026, баланс на 30.06.2025');
  await run(page, 'DRBK RAT');
  await expect(row('P/BV')).toContainText(/Последняя сделка 31\.10\.2019: с тех пор уставный капитал изменился \(100\s000\s000 → 500\s000\s000 тыс\. сум\)/);
  await expect(row('P/BV').getByRole('cell').last()).toHaveAttribute('data-export-value', /^Последняя сделка 31\.10\.2019/);
  await run(page, 'SANE RAT');
  await expect(row('P/BV')).toContainText(/Последняя сделка 23\.09\.2026 слишком мала для оценки: 1 акц\. на 21\s043 сум/);
  await run(page, 'TGBK RAT');
  await expect(row('P/E по годовому темпу')).toContainText('Сделок с акциями на бирже не было');
});

test('BIOK book value per share uses Yangiyul’s filed shares and mobile EPS shows the missing basis', async ({page}, testInfo) => {
  await page.setViewportSize({width: 390, height: 844});
  const python = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python';
  const report = JSON.parse(execFileSync(python, ['-c', `
import json
from pathlib import Path
from financial_analysis.report_investor_metrics import calculate
from financial_columns.share_disclosures import form5_basis
source = json.loads(Path('tests/fixtures/openinfo/biok_2026q3_equity.json').read_text(encoding='utf8'))
basis = form5_basis(source, ticker='BIOK', issuer_id=source['issuer_id'], tin=source['tin'], period_end=source['period_end'])
report = {
    'ok': True, 'status': 'available', 'period': '2026Q3', 'standard': 'nsbu', 'scope': 'separate',
    'financial_as_of': source['period_end'], 'issuer': {'id': '396', 'ticker': 'BIOK', 'name': 'Biokimyo', 'organization_type': 'non_financial'},
    'instrument': {'instrument_type': 'ordinary_share', 'last_price': 14301, 'market_as_of': '2026-11-12', 'freshness': {'status': 'fresh'}},
    'verified_facts': [{'metric_code': metric, 'value': value, 'period': '2026Q3', 'unit_normalized': 'thousand UZS',
                        'verification_status': 'verified'} for metric, value in [('total_equity', 130595895), ('net_income', 12628226)]]
}
print(json.dumps({**report, 'ratios': calculate(report, [], {**basis, 'verification_status': 'verified'})}))
`], {encoding:'utf8'}));
  await fixture(page, [{ticker:'BIOK',company_name:'Biokimyo',sector:'manufacturing'}]);
  await page.route('**/api/v1/issuers/BIOK/ai-report?**', route => route.fulfill({json:report}));
  await run(page, 'BIOK RAT');
  const table = page.locator('.terminal-sector-metrics');
  const book = table.getByRole('row').filter({hasText:'Балансовая стоимость на акцию, сум'});
  await expect(book).toContainText('22 858,3 UZS/акция');
  // P/BV is shown next to book value: 14 301 / 22 858,3 at the 2026-11-12 quote.
  const pb = table.getByRole('row').filter({hasText:'P/BV'});
  await expect(pb).toContainText('0,63 ×');
  await expect(pb).toContainText('Котировка: 2026-11-12');
  await expect(book).not.toContainText('Котировка');
  await expect(book.getByRole('link', {name:'Раскрытие об акциях'})).toHaveAttribute('href', /openinfo\.uz\/media\/int_report/);
  const eps = table.getByRole('row').filter({hasText:'Базовая прибыль'});
  await expect(eps).toContainText('средневзвешенное число обычных акций');
  await expect(eps).toContainText('Число акций на отчётную дату подтверждено');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await table.screenshot({path:testInfo.outputPath('biok-share-ratios-mobile.png')});
});

test('quarterly blanks distinguish loss bases from missing reports', async ({page}) => {
  await fixture(page);
  await page.route('**/api/terminal/issuer/AGBA/analytics?*', route => route.fulfill({json:{
    ok:true,snapshot:{period:'2025',kind:'bank'},growth:[],quarters:{rows:[
      {period:'2024Q2',value:99630592000,yoy:null,ltm:null,seasonality:null,cg3:null,
        metric_reasons:{yoy:{code:'NON_POSITIVE_BASE',required_period:'2023Q2'},
          ltm:{code:'MISSING_QUARTERS',periods:['2023Q3']},seasonality:{code:'INCOMPLETE_YEAR'},cg3:{code:'NON_POSITIVE_ENDPOINT'}}},
      {period:'2026Q3',value:483738227000,yoy:null,metric_reasons:{yoy:{code:'MISSING_COMPARATIVE_INPUT',required_period:'2025Q3'}}}
    ]}
  }}));
  await run(page,'AGBA RAT');
  const row=page.locator('.terminal-quarter-map tbody tr').filter({hasText:'2024Q2'});
  await expect(row.getByRole('cell').nth(1)).toHaveAttribute('title',/2023Q2.*убыток|убыток.*2023Q2/);
  await expect(row.getByRole('cell').nth(2)).toHaveAttribute('title',/2023Q3/);
  const missing=page.locator('.terminal-quarter-map tbody tr').filter({hasText:'2026Q3'});
  await expect(missing.getByRole('cell').nth(1)).toHaveAttribute('title',/2025Q3/);
  const heatmap=page.locator('.terminal-heatmap tbody tr').filter({hasText:'2024'});
  await expect(heatmap.getByRole('cell').nth(1)).toHaveAttribute('title',/2023Q2/);
  await expect(page.locator('.terminal-quarterly-overview')).toContainText('Убыток или нулевая база');
  await page.setViewportSize({width:390,height:844});
  await expect(row.getByRole('cell').nth(1)).toHaveAttribute('aria-label',/2023Q2/);
});

test('filing screener exposes verified EBIT and separate estimate columns for CSV', async ({page}) => {
  await fixture(page);
  await page.route('**/api/terminal/filing-metrics?**', route => route.fulfill({json:{rows:[{
    ticker:'ABKZ', period:'2026Q3', metrics:{issuer_pe_ttm:{value:4.75,unit:'ratio',market_as_of:'2026-11-20'},ebit:{value:8714009}, roce:{value:9.194}, eps_basic:{value:null,reason_code:'EPS_INPUTS_MISSING'}}
  }, {ticker:'KSCM', period:'2026Q3', metrics:{issuer_price_to_book:{value:null,last_verified:{
    value:0.1412974055, period_end:'2026-06-30', first_quote_date:'2026-10-06', market_as_of:'2026-11-20'}}}
  }, {ticker:'UZNF', period:'2025', metrics:{eps_basic:{value:null,other_filing:{
    standard:'ifrs',scope:'separate',period:'2025',period_start:'2024-12-24',period_end:'2025-12-31',
    value:0.1021,unit:'UZS_per_share',source_url:'https://openinfo.uz/media/int_report/c0227ba5-b817-4d90-a3b1-2b1f9a9da524.pdf',page:61}},
    price_to_book:{value:null,other_filing:{standard:'ifrs',scope:'separate',period:'2026Q3',period_end:'2026-09-30',
      value:1.0701459,unit:'ratio',audited:false,market_as_of:'2026-11-20',
      source_url:'https://openinfo.uz/media/msfo/5af7c625-ee50-43c4-bb6a-d008089057fb.pdf',page:3}}}
  }, {ticker:'UZMT', period:'2025Q3', metrics:{eps_basic:{value:null,other_filing:{
    standard:'ifrs',scope:'consolidated',period:'2024',value:1.16,unit:'USD_per_share',
    source_url:'https://openinfo.uz/media/msfo/0cf11785-0a35-4351-90ab-75d51a0f0b4a.pdf',page:6}}}
  }, {ticker:'HMKB', period:'2026Q3', metrics:{issuer_price_to_book:{value:1.820788,market_as_of:'2026-11-20'},eps_basic:{value:null, reason_code:'EPS_INPUTS_MISSING',
    other_filing:{standard:'ifrs',scope:'consolidated',period:'2025',value:14.22,unit:'UZS_per_share',
      source_url:'https://openinfo.uz/media/msfo/ba173c49-969f-48b2-8657-64d386332c52.pdf',page:48}}}
  }]}}));
  await run(page,'EQS');
  await page.getByRole('button',{name:'EPS · P/BV · EBIT · ROCE',exact:true}).click();
  const table=page.getByRole('table').filter({has:page.getByRole('columnheader',{name:/EBIT/})});
  await expect(table.getByRole('row').filter({hasText:'ABKZ'})).toContainText('8\u00a0714\u00a0009');
  await expect(table.getByRole('columnheader',{name:/EPS прибл/})).toBeVisible();
  await expect(table.getByRole('columnheader',{name:/ROCE.*%/})).toBeVisible();
  await expect(table.getByRole('row').filter({hasText:'ABKZ'})).toContainText('9,19');
  const download=page.waitForEvent('download');
  await page.locator('.terminal-market-screen').getByRole('button',{name:'CSV',exact:true}).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/csv$/i);
  const chunks = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk);
  const csv = Buffer.concat(chunks).toString('utf8');
  expect(csv).toContain('ROCE');
  expect(csv).toContain('9,194');
  await expect(table.getByRole('columnheader',{name:'P/E TTM эмитента · ×'})).toBeVisible();
  await expect(table.getByRole('row').filter({hasText:'ABKZ'})).toContainText('4,75');
  expect(csv).toMatch(/4,75.*2026-11-20/);
  await expect(table.getByRole('columnheader',{name:'P/B эмитента · ×'})).toBeVisible();
  await expect(table.getByRole('row').filter({hasText:'HMKB'})).toContainText('1,82');
  expect(csv).toMatch(/1,820788.*2026-11-20/);
  const published=table.getByRole('row').filter({hasText:'HMKB'}).getByRole('link',{name:/МСФО.*2025.*14,22/});
  await expect(published).toHaveAttribute('href',/ba173c49.*#page=48$/);
  expect(csv).toMatch(/МСФО.*2025.*14[,.]22/);
  await expect(table.getByRole('columnheader',{name:'EPS',exact:true})).toBeVisible();
  const motorEps = table.getByRole('row').filter({hasText:'UZMT'}).getByRole('link',{name:/МСФО.*2024.*1,16 USD\/акция/});
  await expect(motorEps).toHaveAttribute('href', /#page=6$/);
  expect(csv).toMatch(/UZMT.*2024.*1,16 USD\/акция/);
  const priorBook = table.getByRole('row').filter({hasText:'KSCM'});
  await expect(priorBook).toContainText('2026-06-30');
  await expect(priorBook).toContainText('2026-10-06 – 2026-11-20');
  expect(csv).toMatch(/0,1412974055.*2026-06-30.*2026-10-06.*2026-11-20/);
  const fundRow = table.getByRole('row').filter({hasText:'UZNF'});
  const fund = fundRow.getByRole('link',{name:/МСФО.*0,1021/});
  await expect(fund).toContainText('0,1021');
  await expect(fund).toContainText('2024-12-24');
  expect(csv).toMatch(/2024-12-24.*0,1021/);
  const interim = fundRow.getByRole('link', {name:/без аудита.*2026-09-30.*1,0701459.*2026-11-20/});
  await expect(interim).toHaveAttribute('href', /5af7c625.*#page=3$/);
  expect(csv).toMatch(/без аудита.*2026-09-30.*1,0701459.*2026-11-20/);
});

test('published zero and preferred yields link to the applicable shareholder decision', async ({page}) => {
  const decisions = [
    {ticker:'AGBA', company_name:'Agrobank', dy:0, link:'https://openinfo.uz/ru/facts/6/14376'},
    {ticker:'UZGFP', company_name:'O‘zbekgeofizika', dy:8.88, link:'https://openinfo.uz/facts/32/4245'},
  ];
  await fixture(page, decisions);
  const rows = decisions.map(d => ({...d, name:d.company_name, kind:'industry', period:'2025',
    dividend:{decision:{link:d.link}}}));
  await page.route('**/api/terminal/screener?**', route => route.fulfill({json:{ok:true,rows,years:[2025]}}));
  await run(page,'EQS');
  for (const decision of decisions) {
    const row = page.locator('.terminal-screener').getByRole('row').filter({hasText:decision.ticker});
    await expect(row.locator('a')).toHaveAttribute('href', decision.link);
    await expect(row.locator('a')).toContainText(decision.ticker === 'AGBA' ? '0' : '8,88');
  }
});

test('bank screener labels audited IFRS ratios separately when statutory inputs are held', async ({page}) => {
  await fixture(page);
  const url='https://openinfo.uz/media/int_report/3db4e8ef-1933-4b9a-add1-62ec2dcd1581.pdf';
  const filing={standard:'ifrs',scope:'consolidated',period:'2025',unit:'percent',page:14,source_url:url};
  await page.route('**/api/terminal/screener?**',route=>route.fulfill({json:{rows:[{
    ticker:'SQBN',name:'SQB',kind:'bank',period:'2025',standard:'NSBU',nim:null,cost_of_risk:null,
    other_filing_metrics:{nim:{...filing,value:3996898*200/(84800168+97184401)},
      cost_of_risk:{...filing,value:1116391*200/(66475832+66757912)}},
    metric_reasons:{nim:{code:'UNDER_REVIEW'},cost_of_risk:{code:'UNDER_REVIEW'}}
  }], years:[2025]}}));
  await run(page,'EQS');
  const row=page.locator('.terminal-screener').getByRole('row').filter({hasText:'SQBN'});
  await expect(row.getByRole('link',{name:/МСФО.*консолидированная.*2025.*4,39%/})).toHaveAttribute('href',url+'#page=14');
  await expect(row.getByRole('link',{name:/МСФО.*2025.*1,68%/})).toBeVisible();
  const download=page.waitForEvent('download');
  await page.locator('.terminal-table-wrap').filter({has:page.locator('.terminal-screener')}).getByRole('button',{name:'CSV',exact:true}).click();
  expect(await readDownload(await download)).toContain('4,39%');
});

test('MON shows signed ROE for TGMQ and UTGA with the negative average equity basis', async ({page}) => {
  await fixture(page);
  const rows = [
    {ticker:'TGMQ', period:'2022', signed:79.17362775939532},
    {ticker:'UTGA', period:'2023', signed:-200.17592189997865},
    {ticker:'QZSM', period:'2025', signed:null},
  ].map(({ticker,period,signed}) => ({
    ticker, name:ticker, kind:'industry', standard:'NSBU', period, roe:null, dy:5,
    metric_reasons:{roe:{code:'NON_POSITIVE_EQUITY'}}, return_basis:{roe:{signed_value:signed}},
  }));
  await page.route('**/api/terminal/screener?**', route => route.fulfill({json:{ok:true,rows,years:['2023','2022']}}));
  await run(page,'MON');
  const tiles = page.locator('.terminal-monitor-tile');
  const tgmq = tiles.filter({hasText:'TGMQ'});
  const utga = tiles.filter({hasText:'UTGA'});
  await expect(tgmq.locator('b')).toHaveText('79,17%');
  await expect(utga.locator('b')).toHaveText('-200,18%');
  await expect(tgmq).toContainText('Отрицательный средний капитал');
  await expect(utga).toContainText('Отрицательный средний капитал');
  const neutralColor=await tiles.last().evaluate(tile=>getComputedStyle(tile).backgroundColor);
  await expect(tgmq).toHaveCSS('background-color',neutralColor);
  await expect(utga).toHaveCSS('background-color',neutralColor);
  await expect(tiles.last().locator('b')).toHaveText('—');
  await page.getByRole('button',{name:'По дивидендам',exact:true}).click();
  await expect(tgmq.locator('b')).toHaveText('5%');
  await expect(tgmq).not.toContainText('Отрицательный средний капитал');
});

test('MON heatmap shows distinct bands, fits phones and ranks the selected metric', async ({page}, testInfo) => {
  await page.setViewportSize({width:1440,height:900});
  await fixture(page);
  const rows = [
    ['AGBA','bank',10,0], ['QZSM','industry',0,18], ['PLST','industry',-1,2],
    ['BNGP','industry',null,null], ['HMKB','bank',32,4], ['UZMK','industry',4.7,6],
    ['ORFI','bank',29,4], ['IPKY','bank',23,8], ['BTRI','industry',9.99,4],
  ].map(([ticker,kind,roe,dy],i)=>({ticker,name:ticker,kind,roe,dy,period:'2025',standard:'NSBU',pb:1.2,
    profit_history:{2022:10+i,2023:8+i*2,2024:17-i,2025:25-i}}));
  await page.route('**/api/terminal/screener?**',r=>r.fulfill({json:{ok:true,rows,years:[2025]}}));
  await run(page,'MON');
  const screen=page.locator('.terminal-market-screen');
  const tiles=screen.locator('.terminal-monitor-tile');
  await expect(tiles).toHaveCount(rows.length);
  const tile=ticker=>tiles.filter({hasText:ticker});
  const color=ticker=>tile(ticker).evaluate(el=>getComputedStyle(el).backgroundColor);
  expect(new Set(await Promise.all(['AGBA','QZSM','PLST','BNGP'].map(color))).size).toBe(4);
  expect(await color('BTRI')).toBe(await color('QZSM'));
  const first=await tiles.first().boundingBox(), second=await tiles.nth(1).boundingBox();
  expect(Math.abs(second.x-first.x-first.width)).toBeLessThanOrEqual(2);
  await expect(tile('AGBA')).toContainText('P/B 1,2');
  await expect(tile('AGBA').getByRole('img',{name:/2022–2025/})).toBeVisible();
  await screen.screenshot({path:testInfo.outputPath('monitor-desktop.png')});
  await screen.getByRole('button',{name:'По дивидендам',exact:true}).click();
  await expect(tiles.first()).toContainText('QZSM');
  await screen.getByRole('button',{name:'Банки',exact:true}).click();
  await expect(tiles).toHaveCount(4);
  await expect(tiles.first()).toContainText('IPKY');
  await screen.getByRole('button',{name:'Все',exact:true}).click();
  await screen.getByRole('button',{name:'По ROE',exact:true}).click();
  await page.setViewportSize({width:390,height:844});
  expect(await tiles.evaluateAll(els=>els.filter(el=>el.offsetTop===els[0].offsetTop).length)).toBe(2);
  expect(await screen.evaluate(el=>el.getBoundingClientRect().right)).toBeLessThanOrEqual(390);
  await screen.screenshot({path:testInfo.outputPath('monitor-mobile.png'),
    style:'body * {visibility:hidden !important} .issuer-monitor,.issuer-monitor * {visibility:visible !important}'});
  await tile('AGBA').focus();
  await tile('AGBA').press('Enter');
  await expect(page.getByRole('heading',{name:'Агробанк',exact:true})).toBeVisible();
  await expect(tiles).toHaveCount(0);
});
