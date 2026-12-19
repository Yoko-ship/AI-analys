// The catalogue issuer page of the ТЗ «каталог эмитентов UZStock — общее»:
// one «Год / Суммы» bar for every tab, peers read once and only when a
// comparing tab opens, the auditor's count on «Качество данных», and on a
// phone a bottom bar with sheets. Statement lines are real filings.
import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';

const issuers=JSON.parse(readFileSync(new URL('../tests/fixtures/catalog_issuers.json',import.meta.url),'utf8'));
delete issuers._source;
const companies=[
  {ticker:'ABKZ',company_name:'Акционерное общество «Алмалыкский керамический завод»',sector:'manufacturing',nsbu_count:24,total_count:24},
  {ticker:'CBSK',company_name:'«Чиланзарский строительный комбинат»',sector:'construction',nsbu_count:18,total_count:18},
  {ticker:'AGMKP',company_name:'АГМК',sector:'mining',nsbu_count:20,total_count:20},
  {ticker:'HMKB',company_name:'Hamkorbank',sector:'finance',nsbu_count:45,msfo_count:3,total_count:48},
  {ticker:'SQBN',company_name:'Узпромстройбанк',sector:'finance',nsbu_count:44,total_count:44},
];
const sectorOf=t=>companies.find(c=>c.ticker===t).sector;
const table=(t,view)=>{
  const iss=issuers[t],template=view==='template'?iss.kind:'full';
  const rows=Object.entries(iss.lines).map(([id,values])=>({id,label:id,cells:Object.fromEntries(iss.columns.map((k,i)=>[k,{value:values[i]}]))}));
  return {ok:true,template:iss.kind,view,columns:iss.columns.map(key=>({key})),rows};
};

async function setup(page,{width=1440,ticker='ABKZ',func='SUM',query='',badge={status:'warning',blocking:1,warnings:2},calls={}}={}){
  await page.setViewportSize({width,height:width<700?844:1000});
  await page.addInitScript(()=>{
    localStorage.setItem('uz_stock_analyzer_theme','dark');localStorage.setItem('uz_stock_analyzer_language','ru');
    localStorage.setItem('uz_stock_analyzer_token','catalog-fixture');localStorage.setItem('uz_track_internal','1');sessionStorage.setItem('uz_sponsor_seen','1');
  });
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url()),p=url.pathname,json=body=>route.fulfill({json:body});
    calls[p]=(calls[p]||0)+1;
    if(p==='/api/auth/me')return json({user:{id:1,is_admin:true,email:'admin@example.test'}});
    if(p==='/api/catalog/companies')return json({ok:true,companies});
    if(p.startsWith('/api/catalog/index/')){const t=p.split('/').at(-1);return json({ok:true,ticker:t,company_name:companies.find(c=>c.ticker===t)?.company_name,sector:sectorOf(t),
      availability:{NSBU:{annual:[2025,2024,2023].map(year=>({year,quarter:0,published_at:`${year+1}-04-12`,excel_url:'https://openinfo.uz/reports/fixture.xlsx'})),quarter:[{year:2026,quarter:3,published_at:'2026-10-28',excel_url:'https://openinfo.uz/reports/q3.xlsx'}]}}});}
    if(p.endsWith('/financials/columns')){const t=p.split('/')[3];return json(table(t,url.searchParams.get('view')));}
    if(p==='/api/catalog/peer-pack')return json({ok:true,unit:'thousand',from_year:2020,issuers:Object.fromEntries(Object.entries(issuers).map(([t,i])=>[t,{...i,name:companies.find(c=>c.ticker===t).company_name,sector:sectorOf(t),tickers:[t],audit:null}]))});
    if(p==='/api/terminal/screener')return json({ok:true,rows:companies.map(c=>({ticker:c.ticker,kind:issuers[c.ticker].kind,sector:c.sector,pe:7.5,pb:0.9,ep:13.3,dy:4,roe:12,price:1000,market_date:'2026-12-18'})),deposit_rate:17.13});
    if(p.startsWith('/api/audit/badge/'))return json({ok:true,last_run_at:'2026-12-18T06:00:00',metrics_withheld:[],reasons:[],...badge});
    if(p.endsWith('/ai-report'))return json({ok:true,headline:'Выручка стабильна',verdict_line:'Компания прибыльна',sections:[{id:'key_points',title:'Главное',text:'Рентабельность держится.'}],risks:[{severity:'medium',title:'Долг',consequence:'Растёт'}]});
    if(p.startsWith('/api/dividends/'))return json({ok:true,items:[{decision_date:'2026-06-20',ordinary_amount:120,ordinary_start:'2026-07-01',ordinary_end:'2026-08-20'}]});
    if(p.startsWith('/api/news/ticker/'))return json({ok:true,items:[]});
    return json({ok:true,items:[],rows:[],companies:[],total_reports:120,companies_synced:5});
  });
  await page.goto(`/catalog?t=${ticker}&f=${func}${query}`);
  await expect(page.getByTestId('issuer-page')).toBeVisible();
}

test('an industrial issuer: one period bar for every tab, kept in the address and on reload',async({page})=>{
  const calls={};
  await setup(page,{calls});
  const issuer=page.getByTestId('issuer-page');
  await expect(issuer).toHaveAttribute('data-kind','industry');
  await expect(issuer.getByRole('heading',{level:2})).toContainText('Алмалыкский керамический завод');
  const tabs=issuer.getByRole('tablist',{name:'Разделы эмитента'});
  for(const name of ['Обзор','Прибыль и убыток','Баланс','Коэффициенты','Оценка','Аналоги','Дивиденды','Отчёты','Новости'])
    await expect(tabs.getByRole('tab',{name,exact:true})).toBeVisible();
  await expect(tabs.getByRole('tab',{name:/Качество данных/})).toContainText('3');
  const years=issuer.getByRole('group',{name:'Год'});
  await expect(years.getByRole('button',{name:'9 мес. 2026'})).toHaveAttribute('aria-pressed','true');
  expect(calls['/api/catalog/peer-pack']||0,'peers are not read for the overview of an industrial issuer').toBe(0);

  await years.getByRole('button',{name:'2024',exact:true}).click();
  await expect(page).toHaveURL(/[?&]y=2024/);
  await issuer.getByRole('group',{name:'Суммы'}).getByRole('button',{name:'млн сум'}).click();
  await expect(page).toHaveURL(/[?&]u=mn/);
  await tabs.getByRole('tab',{name:'Баланс',exact:true}).click();
  await expect(years.getByRole('button',{name:'2024',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(issuer.getByRole('group',{name:'Суммы'}).getByRole('button',{name:'млн сум'})).toHaveAttribute('aria-pressed','true');
  await expect(issuer.getByRole('heading',{name:'Из чего состоит баланс'})).toBeVisible();

  await tabs.getByRole('tab',{name:'Коэффициенты',exact:true}).click();
  await expect.poll(()=>calls['/api/catalog/peer-pack']||0).toBe(1);
  await tabs.getByRole('tab',{name:'Аналоги',exact:true}).click();
  await expect(issuer.locator('table').first()).toContainText('Чиланзарский');
  await expect(issuer.locator('table').first(),'an issuer without a 2024 filing is not compared for 2024').not.toContainText('АГМК');
  expect(calls['/api/catalog/peer-pack'],'peers are read once for the visit').toBe(1);

  await page.reload();
  await expect(page.getByTestId('issuer-page').getByRole('group',{name:'Год'}).getByRole('button',{name:'2024',exact:true})).toHaveAttribute('aria-pressed','true');
});

test('a year whose balance does not add up falls back to the nearest good one and says so',async({page})=>{
  await setup(page,{ticker:'CBSK',func:'BS',query:'&y=2021'});
  await expect(page.getByTestId('issuer-page').locator('.gnote')).toHaveText('За 2021 баланса нет или он не сходится — показан 2022.');
});

test('an issuer without a full year for the peer comparison says so instead of scoring 0:0',async({page})=>{
  await setup(page,{ticker:'AGMKP',func:'RAT'});
  const issuer=page.getByTestId('issuer-page');
  await expect(issuer.locator('.placeholder').filter({hasText:'Сравнивать не с кем'})).toHaveText('Сравнивать не с кем: у компании нет полной годовой отчётности за 2025.');
  await expect(issuer.locator('svg.chord')).toHaveCount(0);
});

test('a bank gets its own overview and the auditor tab lists the findings',async({page})=>{
  await setup(page,{ticker:'HMKB',badge:{status:'blocking',blocking:2,warnings:0,metrics_withheld:['market_cap'],reasons:['капитализация не сходится с ценой']}});
  const issuer=page.getByTestId('issuer-page');
  await expect(issuer).toHaveAttribute('data-kind','bank');
  await expect(issuer.locator('.kpis .kpi').first()).toBeVisible();
  await issuer.getByRole('tab',{name:/Качество данных/}).click();
  await expect(issuer.getByRole('heading',{name:'Аудитор сайта'})).toBeVisible();
  await expect(issuer).toContainText('капитализация');
  await expect(issuer.getByRole('heading',{name:'Реестр расхождений'})).toBeVisible();
  await expect(issuer.locator('.dqr tbody tr')).toHaveCount(5);
});

test('on a phone: bottom bar, period sheet and issuer sheet',async({page})=>{
  await setup(page,{width:390});
  const issuer=page.getByTestId('issuer-page');
  const nav=issuer.getByRole('navigation',{name:'Разделы'});
  await expect(nav).toBeVisible();
  await expect(nav.getByRole('button',{name:'Обзор'})).toHaveAttribute('aria-current','page');
  await expect(issuer.getByRole('tablist',{name:'Разделы эмитента'})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'nothing scrolls sideways').toBe(true);

  await issuer.getByRole('button',{name:/9 мес\. 2026 · млрд сум/}).click();
  const sheet=page.getByRole('dialog',{name:'Период и суммы'});
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button',{name:'2025',exact:true}).click();
  await sheet.getByRole('button',{name:'Готово'}).click();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/[?&]y=2025/);

  await nav.getByRole('button',{name:'Финансы'}).click();
  await expect(issuer.getByRole('tab',{name:'Прибыль и убыток'})).toHaveAttribute('aria-selected','true');
  await issuer.getByRole('tab',{name:'Баланс'}).click();
  await nav.getByRole('button',{name:'Обзор'}).click();
  await nav.getByRole('button',{name:'Финансы'}).click();
  await expect(issuer.getByRole('tab',{name:'Баланс'}),'a section remembers its tab').toHaveAttribute('aria-selected','true');

  await issuer.locator('.mhead').click();
  const list=page.getByRole('dialog',{name:'Эмитенты'});
  await list.getByRole('searchbox',{name:'Поиск эмитента'}).fill('hamkor');
  await list.getByRole('button',{name:/Hamkorbank/}).click();
  await expect(page).toHaveURL(/[?&]t=HMKB/);
  await expect(issuer).toHaveAttribute('data-kind','bank');

  await nav.getByRole('button',{name:'Ещё'}).click();
  const more=page.getByRole('dialog',{name:'Ещё'});
  await expect(more.getByRole('button',{name:/Качество данных/})).toContainText('3');
  await page.keyboard.press('Escape');
  await expect(more).toHaveCount(0);
});
