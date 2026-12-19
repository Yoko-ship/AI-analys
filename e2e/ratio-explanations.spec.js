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
// Without a confirmed per-share value, an estimate from the period-end or
// exchange share count is shown grey, prefixed ≈ and labelled; confirmed
// values carry no marker and the CSV says which cells are estimates.
const ebitText={
  ru:{missing:'Нужна подтверждённая строка 100 формы 2',note:'Расходится с 240+180 на 92 %: крупные курсовые или разовые статьи',
      other:'Нужны подтверждённые строки 170 и 180 формы 2',fx:'Курсовые и прочие финансовые расходы'},
  uz:{missing:'2-shaklning 100-satri tasdiqlanishi kerak',note:'240+180 dan 92 % farq qiladi: katta kurs farqlari yoki bir martalik moddalar',
      other:'2-shaklning 170 va 180-satrlari tasdiqlanishi kerak',fx:'Kurs farqi va boshqa moliyaviy xarajatlar'},
  en:{missing:'Verified Form 2 line 100 is required',note:'Differs from 240+180 by 92%: large FX or one-off items',
      other:'Verified Form 2 lines 170 and 180 are required',fx:'FX and other finance costs'},
};
