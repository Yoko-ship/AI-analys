import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
// Real filings: openinfo.uz/reports/microfinance/quarter/66 and /57.
const reports=JSON.parse(readFileSync(new URL('../tests/fixtures/microfinance_reports.json',import.meta.url),'utf8'));

for(const [ticker,name,interest,profit] of [['ACMT1B2','Agat Credit','88,92','5,54'],['CTFB3','Contact Finance','6,37','0,38']])
  test(`${ticker} overview and income screens follow the microfinance form`,async({page},testInfo)=>{
    await page.addInitScript(()=>localStorage.setItem('uz_stock_analyzer_token','admin-token'));
    const report=reports[ticker];
    const fact=code=>report.verified_facts.find(f=>f.metric_code===code).current*1000;
    const series=period=>({
      net_revenue:{money:true,basis:'interest_income',label_ru:'Процентные доходы',values:{[period]:fact('interest_income')}},
      net_profit:{money:true,values:{[period]:fact('net_income')}},
      total_equity:{money:true,values:{[period]:fact('total_equity')}},total_liabilities:{money:true,values:{[period]:fact('total_liabilities')}}});
    await page.route('**/api/**',route=>{
      const url=new URL(route.request().url()),path=url.pathname;
      const json=body=>route.fulfill({json:body});
      if(path==='/api/auth/me')return json({user:{id:1,is_admin:true,email:'admin@example.test'}});
      if(path.endsWith('/ai-report'))return json(report);
      if(path.endsWith('/financials')){
        const quarterly=url.searchParams.get('freq')==='quarterly',period=quarterly?'2026Q3':'2025';
        return json({ok:true,standard:'NSBU',organization_type:'financial',period_basis:quarterly?'cumulative_ytd':undefined,periods:[period],series:series(period)});
      }
      if(path==='/api/catalog/companies')return json({ok:true,companies:[{ticker,company_name:name,sector:'finance'}]});
      if(path.startsWith('/api/catalog/index/'))return json({ok:true,company_name:name,availability:{NSBU:{annual:[{year:2025,quarter:0}],quarter:[{year:2026,quarter:3}]}}});
      if(path.endsWith('/analytics'))return json({ok:true,snapshot:{kind:'financial',period:'2025'},growth:[],quarters:{rows:[]}});
      return json({ok:true,rows:[],items:[],periods:[],series:{}});
    });
    await page.goto(`/catalog?t=${ticker}&f=SUM&std=NSBU`);
    const cards=page.locator('.terminal-summary-kpis > div');
    await expect(cards).toHaveCount(6);
    await expect(cards.filter({hasText:'Процентные доходы'}).locator('dd')).toHaveText(interest);
    await expect(cards.filter({hasText:'Операционные расходы / чистый доход'})).toHaveCount(1);
    await expect(cards.filter({hasText:'Чистая прибыль'}).locator('dd')).toHaveText(profit);
    for(const value of await cards.locator('dd').allTextContents())expect(value).not.toBe('—');
    const chart=page.getByRole('img',{name:'Процентные доходы и прибыль по годам'});
    await expect(chart).toContainText(`9 мес. 2026 · Процентные доходы: ${interest}`);
    await expect(page.locator('.terminal-summary')).not.toContainText(/Выручка|маржа/);
    await page.screenshot({path:testInfo.outputPath(`${ticker}-sum.png`),fullPage:true,animations:'disabled'});
    await page.setViewportSize({width:390,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await page.screenshot({path:testInfo.outputPath(`${ticker}-sum-mobile.png`),fullPage:true,animations:'disabled'});
    await page.setViewportSize({width:1440,height:1000});
    await page.goto(`/catalog?t=${ticker}&f=PL&std=NSBU`);
    await page.getByText('Ранее опубликованные показатели',{exact:true}).click();
    const bridge=page.locator('.terminal-statement-overview').getByRole('img',{name:'Мост: от доходов к чистой прибыли'});
    await expect(bridge).toContainText('Процентные доходы');
    await expect(bridge).not.toContainText('—');
    await expect(page.locator('.terminal-statement-overview')).toContainText('Чистая прибыль / процентные доходы');
    await page.locator('.terminal-statement-overview').screenshot({path:testInfo.outputPath(`${ticker}-pl.png`),animations:'disabled'});
  });
