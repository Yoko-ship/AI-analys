// The catalogue issuer page of the ТЗ «каталог эмитентов UZStock — общее»:
// one «Год / Суммы / Валюта» bar for every tab, peers read once, the auditor's count on «Качество данных», the page in
// Uzbek and English, and on a phone a bottom bar with sheets. The answers are
// what the server sends for real filings (tests/test_catalog_issuer_payloads.py).
import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {readDownload,readDownloadBytes} from './helpers/download.js';
import {readWorkbook} from './helpers/xlsx.js';

const recorded=name=>JSON.parse(readFileSync(new URL(`../tests/fixtures/${name}.json`,import.meta.url),'utf8'));
const payloads={...recorded('catalog_issuer_payloads'),analysis:recorded('catalog_analysis_payloads')};
// The made-up companies of the same test stand beside the real ones.
for(const [what,answers] of Object.entries(recorded('catalog_made_up_payloads')))for(const ccy in answers)Object.assign(payloads[what][ccy],answers[ccy]);
const {DICT}=await import('../frontend/src/features/catalog/issuer/i18n-dict.js');
const {ratioGroups}=await import('../frontend/src/features/catalog/issuer/coefficients.js');
/** The coefficients of the company's table that are better higher or better lower: each has a point in the matrix or a line that says why not. */
const directed=ticker=>{const {coef,kind}=payloads.compare.UZS[ticker];return ratioGroups(kind,coef).flatMap(([,rows])=>rows).filter(([,,,dir])=>dir).map(([k])=>k);};
const companies=[
  {ticker:'ABKZ',company_name:'Акционерное общество «Алмалыкский керамический завод»',sector:'manufacturing',nsbu_count:24,total_count:24},
  {ticker:'CBSK',company_name:'«Чиланзарский строительный комбинат»',sector:'construction',nsbu_count:18,total_count:18},
  {ticker:'AGMKP',company_name:'АГМК',sector:'mining',nsbu_count:20,total_count:20},
  // The legal name as the catalogue lists it; the page shows the issuer's own name.
  {ticker:'HMKB',company_name:'Chet el kapitali ishtirokidagi "Hamkorbank" aksiyadorlik tijorat banki',sector:'finance',nsbu_count:45,msfo_count:3,total_count:48},
  {ticker:'SQBN',company_name:'Узпромстройбанк',sector:'finance',nsbu_count:44,total_count:44},
  // An insurer files its own forms; the page reads them as forms 1 and 2.
  {ticker:'UZAS',company_name:'"O‘zbekinvest" eksport-import sug‘urta kompaniyasi AJ',sector:'finance',nsbu_count:30,total_count:30},
];
// Made-up companies of tests/test_catalog_issuer_payloads.py; the list of the page holds one only where a test opens it.
const madeUp=[{ticker:'TSTA',company_name:'Test Enterprise',sector:'manufacturing',nsbu_count:24,total_count:24},{ticker:'LSTA',company_name:'Test Leasing',sector:'finance',nsbu_count:24,total_count:24},
  {ticker:'TSTD',company_name:'Test Doubted',sector:'manufacturing',nsbu_count:24,total_count:24},{ticker:'EXCH',company_name:'Test Exchange',sector:'finance',nsbu_count:24,total_count:24}];
const sectorOf=t=>[...companies,...madeUp].find(c=>c.ticker===t).sector;

// What a reader is sent of a page: the server's issuer_view.for_reader (tests/test_reader_status.py).
const SHOWN_WHY=new Set(['balance_not_shown','balance_filings_differ','balance_filing_unsound']);
const forReader=({dq,audit,auditIssuer,...view})=>({...view,why:dq.filter(c=>c.row==='have'||c.code==='close_shifted'||c.row==='bal'&&(c.lvl==='block'||SHOWN_WHY.has(c.code))
  ||c.code==='filing_sum'&&c.args.col==='current'&&view.pl?.[c.y]?.withheld?.some(x=>x.form===c.args.form&&x.line===c.args.line)).map(({row,y,code,args})=>({row,y,code,args}))});
async function setup(page,{width=1440,ticker='ABKZ',func='SUM',query='',language='ru',theme='dark',badge={status:'warning',blocking:1,warnings:2},badgeWait=null,told={status:'ok'},admin=true,calls={},rates=true,posts=[],audit=null,auditIssuer=null,view=null,msfo=null,warnings=false,analysis=null}={}){
  await page.setViewportSize({width,height:width<700?844:1000});
  await page.addInitScript(([language,theme])=>{
    localStorage.setItem('uz_stock_analyzer_theme',theme);localStorage.setItem('uz_stock_analyzer_language',language);
    localStorage.setItem('uz_stock_analyzer_token','catalog-fixture');localStorage.setItem('uz_track_internal','1');sessionStorage.setItem('uz_sponsor_seen','1');
  },[language,theme]);
  let laid=!view;
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url()),p=url.pathname,json=body=>route.fulfill({json:body});
    calls[p]=(calls[p]||0)+1;
    if(p==='/api/site/switches')return json({valuation:true,metrics:'new',warnings,catalog:'open'});
    if(p==='/api/auth/me')return json({user:{id:1,is_admin:admin,email:'admin@example.test'}});
    if(p==='/api/catalog/companies')return json({ok:true,companies:[...companies,...madeUp.filter(c=>c.ticker===ticker)]});
    if(p.startsWith('/api/catalog/index/')){const t=p.split('/').at(-1);return json({ok:true,ticker:t,company_name:[...companies,...madeUp].find(c=>c.ticker===t)?.company_name,sector:sectorOf(t),
      availability:{NSBU:{annual:[2025,2024,2023].map(year=>({year,quarter:0,published_at:`${year+1}-04-12`,excel_url:'https://openinfo.uz/reports/fixture.xlsx'})),quarter:[{year:2026,quarter:3,published_at:'2026-10-28',excel_url:'https://openinfo.uz/reports/q3.xlsx'}]},...(msfo&&{MSFO:msfo})}});}
    const issuer=/^\/api\/catalog\/issuer\/([^/]+)\/(view|compare|quarters|dividends|analysis)$/.exec(p);
    if(issuer){
      const [,t,what]=issuer,ccy=url.searchParams.get('ccy')||'UZS';
      if(what==='dividends')return json(payloads.dividends[t]||{...payloads.dividends.ABKZ,rows:[],last:null,total:0,paid:0,years:[]});
      if(ccy==='USD'&&!rates)return route.fulfill({status:503,json:{detail:'CBU dollar rates are unavailable'}});
      if(what==='analysis'&&analysis){const body=await analysis(structuredClone(payloads.analysis[ccy]?.[t]),{ticker:t,ccy});return body?json(body):route.fulfill({status:500,json:{detail:'Issuer analysis is unavailable'}});}
      // An issuer recorded without quarterly filings gets what the server sends for one: no quarters.
      const kept=payloads[what][ccy]?.[t],body=kept||(what==='quarters'&&payloads.view[ccy]?.[t]?{ok:true,supported:true,ccy,unit:'million',kind:'industry',keys:[],lines:{},withdrawn:[],badBal:[]}:null);
      // A case the fixture's filings do not hold, laid on the real answer in the server's own shape.
      if(body&&what==='view'&&view){const laidOn=view(structuredClone(body));laid=true;return json(forReader(laidOn));}
      if(body&&what==='view')return json(forReader(body));
      return body?json(body):route.fulfill({status:404,json:{detail:'No NSBU statements'}});
    }
    if(p==='/api/catalog/analyze'&&route.request().method()==='POST'){posts.push(route.request().postDataJSON());return json({ok:true,analysis_type:'financial',summary:'ok'});}
    if(p==='/api/admin/catalog/issuer-registry')return json(payloads.registry);
    const checked=/^\/api\/admin\/catalog\/issuer\/([^/]+)\/quality$/.exec(p);
    if(checked){
      const {dq=[],audit:own=[],auditIssuer:of=[]}=payloads.view[url.searchParams.get('ccy')||'UZS']?.[checked[1]]||{};
      // The auditor's warnings on the page's own lines, where a test lays a case on the real filing.
      return json({ok:true,supported:true,dq,audit:[...own,...(audit||[])],auditIssuer:auditIssuer||of});
    }
    if(p.startsWith('/api/admin/audit/badge/'))return json({ok:true,last_run_at:'2026-12-18T06:00:00',metrics_withheld:[],reasons:[],...badge});
    if(p.startsWith('/api/audit/badge/')){if(badgeWait)await badgeWait;return json({ok:true,year:null,reasons:[],last_run_at:'2026-12-18T06:00:00+00:00',...told});}
    if(p.endsWith('/ai-report'))return json({ok:true,headline:'Выручка стабильна',verdict_line:'Компания прибыльна',sections:[{id:'key_points',title:'Главное',text:'Рентабельность держится.'}],risks:[{severity:'medium',title:'Долг',consequence:'Растёт'}]});
    if(p.startsWith('/api/news/ticker/'))return json({ok:true,items:[]});
    return json({ok:true,items:[],rows:[],companies:[],total_reports:120,companies_synced:5});
  });
  await page.goto(`/catalog?t=${ticker}&f=${func}${query}`);
  await expect(page.getByTestId('issuer-page')).toBeVisible();
  // The page stands before its figures are asked for: a test reads what its case noted only once it is laid.
  await expect.poll(()=>laid).toBe(true);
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
  // The stored run's blocking finding and two warnings name no period of the table: ABKZ's table
  // marks no balance, so nothing is counted.
  await expect(tabs.getByRole('tab',{name:/Качество данных/}).locator('.dqn')).toHaveCount(0);
  const years=issuer.getByRole('group',{name:'Год'});
  await expect(years.getByRole('button',{name:'9 мес. 2026'})).toHaveAttribute('aria-pressed','true');
  expect(calls['/api/catalog/issuer/ABKZ/compare']||0,'the overview of an industrial issuer asks for no priced comparison; the plain one may be read ahead').toBeLessThanOrEqual(1);
  expect(calls['/api/catalog/issuer/ABKZ/view'],'one read gives every period').toBe(1);

  await years.getByRole('button',{name:'2024',exact:true}).click();
  await expect(page).toHaveURL(/[?&]y=2024/);
  await issuer.getByRole('group',{name:'Суммы'}).getByRole('button',{name:'млн сум'}).click();
  await expect(page).toHaveURL(/[?&]u=mn/);
  await tabs.getByRole('tab',{name:'Баланс',exact:true}).click();
  await expect(years.getByRole('button',{name:'2024',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(issuer.getByRole('group',{name:'Суммы'}).getByRole('button',{name:'млн сум'})).toHaveAttribute('aria-pressed','true');
  await expect(issuer.getByRole('heading',{name:'Из чего состоит баланс'})).toBeVisible();

  await tabs.getByRole('tab',{name:'Коэффициенты',exact:true}).click();
  // Statements-only and priced comparison are read side by side.
  await expect.poll(()=>calls['/api/catalog/issuer/ABKZ/compare']||0).toBe(2);
  await tabs.getByRole('tab',{name:'Аналоги',exact:true}).click();
  await expect(issuer.locator('table').first()).toContainText('Чиланзарский');
  await expect(issuer.locator('table').first(),'an issuer without a 2024 filing is not compared for 2024').not.toContainText('АГМК');
  expect(calls['/api/catalog/issuer/ABKZ/compare'],'peers are read once for the visit').toBe(2);
  expect(calls['/api/catalog/issuer/ABKZ/view'],'changing year, scale and tab asks the server nothing').toBe(1);

  await page.reload();
  await expect(page.getByTestId('issuer-page').getByRole('group',{name:'Год'}).getByRole('button',{name:'2024',exact:true})).toHaveAttribute('aria-pressed','true');
});

test('a legal name reads as the issuer\'s own name in the list, the header and among peers; the full name still finds it',async({page})=>{
  await setup(page,{ticker:'HMKB',func:'RV'});
  const issuer=page.getByTestId('issuer-page');
  await expect(issuer.getByRole('heading',{level:2})).toHaveText('Hamkorbank');
  await expect(page.locator('.cs-list').getByRole('button',{name:/HMKB/})).toContainText('Hamkorbank');
  await expect(page.locator('.cs-list')).not.toContainText('aksiyadorlik');
  const table=issuer.locator('table').first();
  await expect(table).toContainText('Hamkorbank');
  await expect(table).not.toContainText('aksiyadorlik');
  // The reader may type any word of the legal name.
  await page.getByPlaceholder('Название компании или тикер').fill('kapitali');
  await expect(page.locator('.cs-list').getByRole('button')).toHaveCount(1);
  await expect(page.locator('.cs-list').getByRole('button')).toContainText('Hamkorbank');
});

test('an insurer gets the issuer page, not the old screens: its forms read as forms 1 and 2, reserves among the liabilities',async({page})=>{
  await setup(page,{ticker:'UZAS',func:'BS',query:'&y=2025'});
  const issuer=page.getByTestId('issuer-page');
  await expect(issuer).toHaveAttribute('data-kind','industry');
  await expect(issuer.getByRole('heading',{level:2})).toHaveText('O‘zbekinvest');
  // Net insurance reserves are neither long-term nor current liabilities: they keep their place in the funding.
  await expect(issuer).toContainText('Прочие обязательства');
  await issuer.getByRole('tablist',{name:'Разделы эмитента'}).getByRole('tab',{name:'Прибыль и убыток',exact:true}).click();
  const rows=issuer.locator('table[data-own-export] tbody tr');
  // Net insurance revenue is the revenue, the cost of insurance services the cost of sales.
  for(const line of ['Выручка','Себестоимость','Валовая прибыль','Чистая прибыль'])
    await expect(rows.filter({hasText:line}).first()).toContainText(/\d/);
});

test('a year whose balance does not add up falls back to the nearest good one and says so',async({page})=>{
  await setup(page,{ticker:'CBSK',func:'BS',query:'&y=2021'});
  await expect(page.getByTestId('issuer-page').locator('.gnote')).toHaveText('За 2021 баланс не сходится: разница 27,7% — показан 2022.');
});

test('an issuer whose last year is unread is compared over its twelve months',async({page})=>{
  await setup(page,{ticker:'AGMKP',func:'RAT'});
  await expect(page.getByTestId('issuer-page').locator('svg.chord')).toBeVisible();
});

test('an issuer without the reports for the peer comparison says so instead of scoring 0:0',async({page})=>{
  const whole=payloads.compare.UZS.AGMKP,short=structuredClone(whole);
  for(const pool of Object.values(short.sel['6'].pools))pool.chord={members:[],reason:'no_self'};
  payloads.compare.UZS.AGMKP=short;
  try{
    await setup(page,{ticker:'AGMKP',func:'RAT'});
    const issuer=page.getByTestId('issuer-page');
    await expect(issuer.locator('.placeholder').filter({hasText:'Сравнивать не с кем'})).toHaveText('Сравнивать не с кем: у компании не хватает отчётности за 12 мес. до сентября 2026.');
    await expect(issuer.locator('svg.chord')).toHaveCount(0);
  }finally{payloads.compare.UZS.AGMKP=whole;}
});

// ТЗ «единый расчёт» §5–§7: one period for the issuer and its peers, a reason behind every dash.
test('«Коэффициенты» name the twelve months, mark a wrong year as a whole and explain a dash',async({page})=>{
  await setup(page,{ticker:'CBSK',func:'RAT'});
  const issuer=page.getByTestId('issuer-page'),map=issuer.locator('.card.box').filter({has:page.getByRole('heading',{name:'Тепловая карта показателей'})});
  await expect(map.locator('thead')).toContainText('12 мес. до 09.2026');
  await expect(map.locator('.sub').first()).toContainText('12 мес. до сентября 2026');
  await expect(map.locator('thead th.badcol')).toHaveText(/2021\s*не сходится/);
  await expect(map).toContainText('1 период, где отчёт не сходится');
  await expect(map).toContainText('Показателям за этот период пока доверять нельзя');
  expect(await map.locator('td.c').evaluateAll(cells=>cells.filter(c=>c.textContent.trim()==='—'&&!(c.title||c.querySelector('[title]')?.title)).length)).toBe(0);
  await map.locator('tr').filter({hasText:'Покрытие процентов'}).locator('button.cellb').last().click();
  await expect(map).toContainText('покрытие процентов не считается');
  await expect(issuer).not.toContainText(/оценка по|в пересчёте на год/);
});

// December 2026: the last «Рост выручки» was a dash for every enterprise. It is nine months against the same nine months.
for(const [ticker,language,width,row,said,now,before] of [
  ['ABKZ','ru',1440,'Рост выручки','16,1','9 мес. 2026','9 мес. 2025'],['CBSK','ru',390,'Рост выручки','3,6','9 мес. 2026','9 мес. 2025'],
  ['AGMKP','uz',390,DICT['Рост выручки'][0],'35,2','2026','2025'],['ABKZ','en',1440,DICT['Рост выручки'][1],'16.1','2026','2025']])
  test(`revenue growth of the unfinished year stands in «Коэффициенты» with its months (${ticker}, ${language}, ${width}px)`,async({page})=>{
    await setup(page,{ticker,language,width,func:'RAT'});
    const line=page.locator('table.mx tbody tr').filter({hasText:row}).first(),cells=line.locator('td.c'),last=cells.last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toContainText(said);
    await expect(last.locator('small.yr')).toContainText(now);
    await expect(last).toHaveAttribute('title',new RegExp(`${now}.*${before}`));
    // Drawn whole inside its cell, and with no heat: whole years are the measure of the others.
    const box=await last.boundingBox(),label=await last.locator('small.yr').boundingBox();
    expect(label.x).toBeGreaterThanOrEqual(box.x-1);expect(label.x+label.width).toBeLessThanOrEqual(box.x+box.width+1);
    expect(await last.locator('div').getAttribute('style')).toBeNull();
    // Every dash left in the row says why.
    for(const cell of await cells.filter({hasText:'—'}).all())expect((await cell.locator('button').getAttribute('title')).length).toBeGreaterThan(10);
    // The place among other companies is still that of the whole year, and says so.
    await expect(line.locator('td.pp')).toContainText(ticker==='AGMKP'?/./:'2025');
  });

// UZAS: 24,7 for nine months beside a red ▼ «хуже среднего» that was worked out for 2025; CBSK: 3,6 beside a green ▲.
for(const [ticker,said] of [['UZAS','24,7'],['CBSK','3,6']])for(const [width,theme] of [[1440,'dark'],[390,'light']])
  test(`no trend sign of 2025 stands beside the growth of nine months (${ticker}, ${width}px, ${theme})`,async({page})=>{
    await setup(page,{ticker,width,theme,func:'RAT'});
    const line=name=>page.locator('table.mx tbody tr').filter({hasText:name}).first(),growth=line('Рост выручки');
    await expect(growth.locator('td.c').last()).toContainText(said);
    await expect(growth.locator('td.tr')).toHaveText('');
    // A figure of twelve months is still set against its years.
    await expect(line('Чистая маржа').locator('td.tr')).toHaveText(/[▲▼●]/);
  });

test('a revenue growth without last year\'s months says which are lacking when opened',async({page})=>{
  await setup(page,{func:'RAT',width:390,view:v=>{v.hist.at(-1).rg=null;v.twelve.growth={...v.twelve.growth,value:null,reason:'no_prior'};return v;}});
  const cell=page.locator('table.mx tbody tr').filter({hasText:'Рост выручки'}).first().locator('td.c').last();
  await cell.scrollIntoViewIfNeeded();
  await cell.locator('button').click();
  await expect(page.getByTestId('why-card')).toContainText('Рост выручки, 9 мес. 2026');
  await expect(page.getByTestId('why-card')).toContainText('Не с чем сравнить: выручки за 9 мес. 2025 у нас нет');
});

// Opens every sign found and checks its words from edge to edge: on the screen, and nothing over them or cutting them off.
async function readsWhole(page,signs){
  const {width,height}=page.viewportSize(),words=page.locator('.dqpop');
  for(const sign of await signs.all()){
    // Swiped to the middle first, as a person would: left to itself the click parks the sign under a bar
    // or the table's pinned column, and a page still settling can move it back there.
    await expect(async()=>{
      if(await sign.getAttribute('aria-expanded')!=='true'){ // a tap that landed late is not repeated: it would close the words
        await sign.evaluate(el=>el.scrollIntoView({block:'center',inline:'end'}));
        await sign.click({timeout:1000}).catch(()=>{});
      }
      await expect(sign).toHaveAttribute('aria-expanded','true',{timeout:500});
    }).toPass({timeout:15000});
    await expect(words).toHaveCount(1);
    const box=await words.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(box.y).toBeGreaterThanOrEqual(0);expect(box.y+box.height).toBeLessThanOrEqual(height);
    const bars=await page.evaluate(()=>['.topbar','.uzc .bnav'].map(q=>document.querySelector(q)?.getBoundingClientRect()).map(r=>r?.height?[r.top,r.bottom]:null));
    if(bars[0])expect(box.y).toBeGreaterThanOrEqual(bars[0][1]);
    if(bars[1])expect(box.y+box.height).toBeLessThanOrEqual(bars[1][0]);
    expect(box.height).toBeGreaterThan(24);
    expect(await words.evaluate(el=>{const r=el.getBoundingClientRect();return [[.5,.5],[.1,.1],[.9,.1],[.1,.9],[.9,.9]].every(([x,y])=>document.elementFromPoint(r.left+r.width*x,r.top+r.height*y)===el);})).toBe(true);
    await sign.press('Enter');
    await expect(words).toHaveCount(0);
  }
}

// Two income lines missing: dashes in both columns of the phone's tiles; two years without them, so the charts say why.
const withGaps=v=>{for(const code of ['F2010','F2270'])v.lines[code]=v.lines[code].map((x,i)=>i>1&&i<v.lines[code].length-1?x:null);v.hist=v.hist.map(h=>({...h,gm:null,nm:null,roe:null}));if(v.twelve)for(const k of ['gm','nm','roe'])v.twelve.metrics[k]={value:null,status:'no_data',marks:[]};return v;};
for(const language of ['ru','uz','en'])for(const width of [360,390,1440])test(`the reason behind every dash and «почему» of the overview reads whole (${language}, ${width}px)`,async({page})=>{
  test.setTimeout(90_000); // up to ten signs, each opened, measured and closed: too many for 30 s on a busy computer
  await setup(page,{width,language,view:withGaps});
  const tiles=page.locator('.kpis-8 button.why'),charts=page.locator('.charts .miss button.why');
  await expect(tiles.nth(3)).toBeVisible();await expect(charts.first()).toBeAttached();
  await readsWhole(page,tiles);await readsWhole(page,charts);
});

for(const width of [390,1440])test(`every mark of the quality table reads whole, the last row's too (${width}px)`,async({page})=>{
  await setup(page,{width,func:'DQ'});
  const marks=page.locator('button.dqc');
  await expect(marks.first()).toBeVisible();
  await readsWhole(page,marks);
});

// The words belong to their sign: they follow it, and go when it is out of sight or something else is tapped.
for(const [func,signs] of [['SUM','.charts .miss button.why'],['DQ','button.dqc']])for(const width of [390,1440])test(`the words of a sign close with it (${func}, ${width}px)`,async({page})=>{
  await setup(page,{width,func,...(func==='SUM'?{view:withGaps}:{})});
  await page.setViewportSize({width,height:600}); // low enough for the sign to be scrolled off either end
  const sign=page.locator(signs).first(),words=page.locator('.dqpop');
  await expect(sign).toBeVisible();
  const open=async(one=sign)=>expect(async()=>{
    if(await one.getAttribute('aria-expanded')!=='true'){await one.evaluate(el=>el.scrollIntoView({block:'center',inline:'end'}));await one.click({timeout:1000}).catch(()=>{});}
    await expect(one).toHaveAttribute('aria-expanded','true',{timeout:500});
  }).toPass({timeout:15000});
  await open();
  const before=await sign.boundingBox(),from=await words.boundingBox();
  await page.evaluate(()=>window.scrollBy(0,30));
  await expect.poll(async()=>Math.round((await words.boundingBox()).y-(await sign.boundingBox()).y)).toBe(Math.round(from.y-before.y));
  // Under the top bar, then below the screen.
  for(const where of ['top','bottom']){
    await open();
    await sign.evaluate((el,where)=>{const y=el.getBoundingClientRect().top;window.scrollBy(0,where==='top'?y+30:y-innerHeight-30);},where);
    const y=(await sign.boundingBox()).y;
    expect(where==='top'?y<0:y>600).toBe(true);
    await expect(words).toHaveCount(0);
  }
  // Swiped out of the strip of charts or the table it sits in.
  const swiped=await sign.evaluate(el=>{for(let q=el.parentElement;q;q=q.parentElement)if(getComputedStyle(q).overflowX!=='visible'&&q.scrollWidth-q.clientWidth>el.offsetWidth)return true;return false;});
  if(swiped){
    await open();
    await sign.evaluate(el=>{let q=el.parentElement;while(getComputedStyle(q).overflowX==='visible'||q.scrollWidth<=q.clientWidth)q=q.parentElement;q.scrollLeft=q.scrollLeft>0?0:q.scrollWidth;});
    const seen=await sign.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));});
    await expect(words).toHaveCount(seen?1:0);
  }
  await open();await page.keyboard.press('Escape');await expect(words).toHaveCount(0);
  await open();await page.keyboard.press('Tab');await expect(words).toHaveCount(0);
  await open();await words.click();await expect(words).toHaveCount(1);
  await page.locator('.topbar').click({position:{x:width/2+20,y:4}});await expect(words).toHaveCount(0);
  const second=page.locator(signs).nth(1);
  if(await second.count()){await open();await open(second);await expect(words).toHaveCount(1);await expect(sign).toHaveAttribute('aria-expanded','false');}
});

test('statements, conclusion and dividends read as in the prototype',async({page})=>{
  await setup(page,{func:'PL'});
  const issuer=page.getByTestId('issuer-page');
  const freq=issuer.getByRole('group',{name:'Периодичность'});
  await expect(freq.getByRole('button',{name:'Годовые'})).toHaveAttribute('aria-pressed','true');
  await expect(issuer.getByRole('searchbox',{name:'Найти показатель'})).toBeVisible();
  // Every line of the form is listed, also one this filing leaves empty.
  await expect(issuer.locator('table[data-own-export] tbody tr').filter({hasText:'Расходы периода'})).toHaveCount(1);
  const tabs=issuer.getByRole('tablist',{name:'Разделы эмитента'});
  await tabs.getByRole('tab',{name:'Обзор',exact:true}).click();
  await expect(issuer.getByTestId('analysis')).toContainText('Ключевые факторы');
  await tabs.getByRole('tab',{name:'Дивиденды',exact:true}).click();
  await expect(issuer).toContainText('по данным ЦБ за октябрь 2026');
});

for(const language of ['uz','en'])test(`in ${language} the overview keeps the report's conclusion and asks for no Russian text`,async({page})=>{
  const calls={},say=text=>DICT[text][language==='uz'?0:1];
  await setup(page,{language,calls});
  const issuer=page.getByTestId('issuer-page');
  // Without named control points the first risks are what to check in the next report.
  await expect(issuer.getByText(say('Контрольные точки'))).toBeVisible();
  await expect(issuer.getByRole('heading',{name:say('Вывод'),exact:true})).toBeVisible();
  await expect(issuer.getByTestId('analysis')).toHaveCount(0);
  expect(calls['/api/catalog/issuer/ABKZ/analysis']||0).toBe(0);
  await setup(page,{language,ticker:'HMKB',calls});
  await expect(issuer.getByRole('heading',{name:say('Кредиты и депозиты'),exact:true})).toBeVisible();
  await expect(issuer.getByTestId('analysis')).toHaveCount(0);
  expect(calls['/api/catalog/issuer/HMKB/analysis']||0).toBe(0);
});

const textOf=page=>page.getByTestId('issuer-page').getByTestId('analysis');
for(const [ticker,title,liquidity] of [['CBSK','О компании',null],['HMKB','О банке','Фондирование и ликвидность'],['UZAS','О компании',null],['LSTA','О компании','Ликвидность и структура долга']])
test(`«Анализ» of ${ticker} stands in place of «Вывод» and «Риски»`,async({page})=>{
  const calls={},answer=payloads.analysis.UZS[ticker];
  await setup(page,{ticker,calls});
  const text=textOf(page);
  await expect(text.getByRole('heading',{level:3})).toHaveText(answer.headline);
  await expect(text).toContainText('Анализ · отчёт за 9 месяцев 2026 · НСБУ');
  for(const s of answer.sections)await expect(text.locator(`[data-section="${s.id}"] h4`)).toContainText(s.title);
  if(liquidity)await expect(text.getByRole('heading',{name:liquidity})).toBeVisible();
  await expect(text.getByRole('heading',{name:title})).toBeVisible();
  await expect(text).toContainText('Это не кредитный рейтинг и не совет покупать или продавать.');
  await expect(text.getByRole('link',{name:'Источник отчёта ↗'})).toHaveAttribute('href','https://openinfo.uz/reports/q3.xlsx');
  const issuer=page.getByTestId('issuer-page');
  for(const old of ['Вывод','Риски'])await expect(issuer.getByRole('heading',{name:old,exact:true})).toHaveCount(0);
  if(ticker==='HMKB')expect((await text.boundingBox()).y,'between the charts and the place among banks').toBeLessThan((await issuer.getByText('Сравнить с другими банками').boundingBox()).y);
  expect(calls[`/api/catalog/issuer/${ticker}/analysis`]).toBe(1);
  expect(calls[`/api/v1/issuers/${ticker}/ai-report`]||0,'the old conclusion is not asked for').toBe(0);
});

const CARE='Осторожно со строкой «Чистая прибыль»: в отчёте указано 4,7 млрд сум, по его же строкам выходит 6,4 млрд сум. Эта сумма в анализе не используется.';
for(const [width,theme] of [[1440,'dark'],[1440,'light'],[390,'light'],[390,'dark']])test(`«Читать с осторожностью» opens by pointer, key and tap at ${width}px, ${theme}`,async({page})=>{
  await setup(page,{ticker:'CBSK',width,theme,analysis:a=>({...a,caution:CARE})});
  const sign=textOf(page).getByRole('button',{name:/Читать с осторожностью/}),words=page.getByText(CARE,{exact:true});
  await expect(words).toHaveCount(0);
  await expect(sign,'the words under the pointer, as at every sign of the page').toHaveAttribute('title',CARE);
  await sign.focus();await page.keyboard.press('Enter');await expect(words).toBeVisible();await page.keyboard.press('Escape');await expect(words).toHaveCount(0);
  await sign.click();await expect(words).toBeVisible();
  const box=await words.boundingBox();expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(width);
});

for(const ticker of ['CBSK','HMKB','UZAS','LSTA'])test(`the tables of «Анализ» of ${ticker} show every column on a phone`,async({page})=>{
  await setup(page,{ticker,width:390});
  const tables=textOf(page).locator('.an-table');
  await expect(tables.first()).toBeVisible();
  for(const [hidden,title] of await tables.evaluateAll(all=>all.map(x=>[x.scrollWidth-x.clientWidth,x.getAttribute('aria-label')])))expect(hidden,title).toBeLessThanOrEqual(0);
});

for(const width of [1440,390])for(const ticker of ['METQ','ORGS'])test(`interest of ${ticker} that comes to nothing gives no cover at ${width}px`,async({page})=>{
  await setup(page,{ticker:'ABKZ',width,theme:'light',analysis:()=>payloads.analysis.cases[ticker]});
  const text=textOf(page),table=text.locator('[data-section="quarters"] .an-table');
  await expect(text.getByRole('heading',{level:3})).toHaveText(payloads.analysis.cases[ticker].headline);
  await expect(text).not.toContainText(/окрытие процентов|роцентная нагрузка/);
  await expect(text.getByRole('heading',{level:3})).not.toContainText('процент');
  await expect(table.locator('tbody tr').last().locator('td').last()).toHaveText('—');
  for(const cell of await table.locator('tbody td').allTextContents())expect(cell.length,cell).toBeLessThan(12);
  expect(await table.evaluate(x=>x.scrollWidth-x.clientWidth)).toBeLessThanOrEqual(0);
});

test('a report without doubts has no warning',async({page})=>{
  await setup(page,{ticker:'CBSK'});
  await expect(textOf(page).getByRole('heading',{level:3})).toBeVisible();
  await expect(textOf(page).getByText('Читать с осторожностью')).toHaveCount(0);
});

test('another year says its text is not ready and leads back to the latest report',async({page})=>{
  await setup(page,{ticker:'CBSK'});
  await expect(textOf(page)).toContainText('Ключевые факторы');
  const years=page.getByTestId('issuer-page').getByRole('group',{name:'Год'});
  await years.getByRole('button',{name:'2024',exact:true}).click();
  await expect(textOf(page)).toContainText('Текст за 2024 ещё не готов.');
  await expect(textOf(page)).not.toContainText('Ключевые факторы');
  await textOf(page).getByRole('button',{name:'Открыть последний отчёт'}).click();
  await expect(textOf(page)).toContainText('Ключевые факторы');
  await expect(years.getByRole('button',{name:'9 мес. 2026'})).toHaveAttribute('aria-pressed','true');
});

test('a late text of the company before is never shown, and dollars change the amounts',async({page})=>{
  let release;const held=new Promise(done=>{release=done;});
  await setup(page,{ticker:'ABKZ',analysis:async(a,{ticker})=>{if(ticker==='ABKZ')await held;return a;}});
  await expect(textOf(page)).toHaveCount(0);
  await page.evaluate(()=>{history.pushState({},'','/catalog?t=CBSK&f=SUM');dispatchEvent(new PopStateEvent('popstate'));});
  await expect(textOf(page).getByRole('heading',{level:3})).toHaveText(payloads.analysis.UZS.CBSK.headline);
  const answered=page.waitForResponse('**/api/catalog/issuer/ABKZ/analysis**').catch(()=>null);
  release();await answered;
  await expect(textOf(page).getByRole('heading',{level:3})).toHaveText(payloads.analysis.UZS.CBSK.headline);
  await page.evaluate(()=>{history.pushState({},'','/catalog?t=ABKZ&f=SUM');dispatchEvent(new PopStateEvent('popstate'));});
  await expect(textOf(page)).toContainText('сум');
  await page.getByTestId('issuer-page').getByRole('group',{name:'Валюта'}).getByRole('button',{name:'USD'}).click();
  await expect(textOf(page)).toContainText('Темпы роста посчитаны в сумах.');
  await expect(textOf(page).locator('[data-section="about"]')).toContainText('$');
});

test('a text that did not come is one quiet line with another try',async({page})=>{
  let broken=true;
  await setup(page,{ticker:'CBSK',analysis:a=>broken?null:a});
  const issuer=page.getByTestId('issuer-page'),again=issuer.getByText('Анализ сейчас не загрузился.');
  await expect(again).toBeVisible();
  await expect(issuer.locator('table[data-own-export]')).toBeVisible();
  broken=false;await again.getByRole('button',{name:'Повторить'}).click();
  await expect(textOf(page)).toContainText('Ключевые факторы');
});

for(const [width,theme] of [[1440,'dark'],[1440,'light'],[390,'light'],[390,'dark']])test(`«Анализ» reads in ${width>700?'two even columns':'one column'} at ${width}px, ${theme}`,async({page})=>{
  await setup(page,{ticker:'CBSK',width,theme});
  const text=textOf(page);
  await expect(text).toContainText('Ключевые факторы');
  const parts=await text.locator('.an-cols > div').evaluateAll(els=>els.map(el=>{const r=el.getBoundingClientRect(),last=el.lastElementChild.getBoundingClientRect();return {x:r.x,w:r.width,h:last.bottom-r.top,first:el.firstElementChild.dataset.section};}));
  expect(parts).toHaveLength(2);
  expect(parts[1].first,'the quarter opens the second column').toBe('quarter');
  if(width>700){expect(parts[1].x).toBeGreaterThan(parts[0].x+parts[0].w);expect(Math.abs(parts[0].h-parts[1].h)).toBeLessThan(Math.max(parts[0].h,parts[1].h)*.35);}
  else expect(parts[1].x).toBe(parts[0].x);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  // Every text stands out from its card: 4.5 to 1 and better.
  const faint=await text.evaluate(el=>{
    const paint=document.createElement('canvas').getContext('2d',{willReadFrequently:true}),rgb=c=>{paint.clearRect(0,0,1,1);paint.fillStyle=c;paint.fillRect(0,0,1,1);return [...paint.getImageData(0,0,1,1).data];};
    const light=c=>c.slice(0,3).map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4;}).reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0);
    let under=el;while(under&&rgb(getComputedStyle(under).backgroundColor)[3]<250)under=under.parentElement;
    const back=light(rgb(getComputedStyle(under||document.body).backgroundColor));
    return [...el.querySelectorAll('p,li,h3,h4,th,td,b')].map(x=>{const front=light(rgb(getComputedStyle(x).color)),[a,b]=[front,back].sort((m,n)=>n-m);return [(a+.05)/(b+.05),x.textContent.slice(0,40)];}).filter(([ratio])=>ratio<4.5);
  });
  expect(faint).toEqual([]);
});

test('«Кварталы»: three-month columns, read once when asked and kept on every statement tab',async({page})=>{
  const calls={};
  await setup(page,{ticker:'CBSK',func:'PL',calls});
  const issuer=page.getByTestId('issuer-page');
  const freq=()=>issuer.getByRole('group',{name:'Периодичность'});
  const table=issuer.locator('table[data-own-export]');
  await expect(table.locator('thead')).toContainText('2025');
  expect(calls['/api/catalog/issuer/CBSK/quarters']||0,'quarters are read only when asked for').toBe(0);
  await freq().getByRole('button',{name:'Кварталы'}).click();
  await expect(freq().getByRole('button',{name:'Кварталы'})).toHaveAttribute('aria-pressed','true');
  await expect(table.locator('thead')).toContainText('4 кв. 2025');
  await expect(table.locator('thead th').last()).toHaveText('3 кв. 2026');
  // CBSK's third quarter of 2026 alone: 23 425 017 thousand sum of revenue.
  await expect(table.locator('tbody tr').filter({hasText:'Чистая выручка от реализации'}).locator('td').last()).toHaveText('23,4');
  // The chosen year (9 мес. 2026) is lit in its quarters.
  await expect(table.locator('thead th.cur')).toHaveText(['1 кв. 2026','2 кв. 2026','3 кв. 2026']);
  // The download is the table as shown, withdrawn quarters included as blanks.
  const [file]=await Promise.all([page.waitForEvent('download'),(async()=>{await issuer.getByRole('button',{name:'Скачать ▾'}).click();await issuer.getByRole('menuitem',{name:'CSV'}).click();})()]);
  expect(file.suggestedFilename()).toBe('CBSK-income-quarters.csv');
  const csv=await readDownload(file);
  expect(csv).toContain('3 кв. 2026');
  expect(csv).toMatch(/Чистая выручка от реализации.*23,4/);
  const [book]=await Promise.all([page.waitForEvent('download'),(async()=>{await issuer.getByRole('button',{name:'Скачать ▾'}).click();await issuer.getByRole('menuitem',{name:'Excel (XLSX)'}).click();})()]);
  expect(book.suggestedFilename()).toBe('CBSK-income-quarters.xlsx');
  const {values}=readWorkbook(await readDownloadBytes(book));
  expect(values.find(r=>r[0]==='Показатель').at(-1)).toBe('3 кв. 2026');
  expect(values.find(r=>/^Чистая выручка от реализации/.test(r[0])).at(-1)).toBeCloseTo(23.425017,6);
  await issuer.getByRole('tablist',{name:'Разделы эмитента'}).getByRole('tab',{name:'Баланс',exact:true}).click();
  await expect(freq().getByRole('button',{name:'Кварталы'})).toHaveAttribute('aria-pressed','true');
  await expect(table.locator('thead th').last()).toHaveText('3 кв. 2026');
  expect(calls['/api/catalog/issuer/CBSK/quarters'],'every quarter comes in one read').toBe(1);
  await freq().getByRole('button',{name:'Годовые'}).click();
  await expect(table.locator('thead')).not.toContainText('кв.');
  await expect(table.locator('thead')).toContainText('2025');
});

test('«Кварталы»: a quarter whose filings contradict each other says why its income is empty',async({page})=>{
  const q=structuredClone(payloads.quarters.UZS.CBSK),i=q.keys.indexOf('2025-12-31');
  q.withdrawn=['2025-12-31'];
  for(const [code,row] of Object.entries(q.lines))if(code.startsWith('F2'))row[i]=null;
  await setup(page,{ticker:'CBSK',func:'PL'});
  // Registered after setup's catch-all, so it answers first.
  await page.route(url=>url.pathname==='/api/catalog/issuer/CBSK/quarters',route=>route.fulfill({json:q}));
  const issuer=page.getByTestId('issuer-page');
  await issuer.getByRole('group',{name:'Периодичность'}).getByRole('button',{name:'Кварталы'}).click();
  await expect(issuer.getByText('Доходы и расходы за 4 кв. 2025 не показаны: суммы с начала года в отчётах противоречат друг другу, один из отчётов неверен.')).toBeVisible();
});

test('«Кварталы» of an issuer without quarterly reports say so',async({page})=>{
  await setup(page,{func:'PL'});
  const issuer=page.getByTestId('issuer-page');
  await issuer.getByRole('group',{name:'Периодичность'}).getByRole('button',{name:'Кварталы'}).click();
  await expect(issuer.getByText('Квартальных отчётов нет.')).toBeVisible();
});

test('the issuer list is alphabetical by the name itself, a leading quote does not lift an issuer to the top',async({page})=>{
  await setup(page);
  const names=await page.locator('.catalog-company-item b').allTextContents();
  const bare=names.map(n=>n.replace(/^[^\p{L}\p{N}]+/u,''));
  expect(bare).toEqual([...bare].sort((a,b)=>a.localeCompare(b,'ru')));
});

test('a bank table is the filed form: no search, no frequency switch, every filed year kept',async({page})=>{
  await setup(page,{ticker:'SQBN',func:'PL'});
  const issuer=page.getByTestId('issuer-page');
  await expect(issuer.getByRole('searchbox',{name:'Найти показатель'})).toHaveCount(0);
  await expect(issuer.getByRole('group',{name:'Периодичность'})).toHaveCount(0);
  // SQBN filed 2024 in single sums: the year stays on the bar and in the table, the tab falls back with the yellow line.
  await expect(issuer.getByRole('group',{name:'Год'}).getByRole('button',{name:'2024',exact:true})).toBeVisible();
  await expect(issuer.locator('table[data-own-export] thead')).toContainText('2024');
});

test('a bank gets its own overview and the auditor tab lists the findings',async({page})=>{
  // A stale audit run: it still holds a 9-month balance gap the statement table no
  // longer shows (HMKB's table balances), and a 2018 gap, a year the table does not cover.
  const fin01=(period,label,assets,sides,pct)=>({rule_code:'FIN-01',metric:`balance:${period}`,message:`баланс за ${label} не сходится`,
    input:{period,label,assets,sides,gap_pct:pct,withholds:{fields:['bvps','equity_assets','pb','roa','roe']}}});
  let release;
  // Its three stored warnings (FIN-08 on the feed's 2024 report, FIN-13, MUL-11) name no period of the table.
  await setup(page,{ticker:'HMKB',badgeWait:new Promise(r=>{release=r;}),badge:{status:'blocking',blocking:3,warnings:3,
    metrics_withheld:['bvps','equity_assets','pb','roa','roe'],reasons:['баланс за 9 мес. 2026 не сходится','капитализация не сходится с ценой'],
    blocking_findings:[fin01('2026Q3','9 мес. 2026',14620711,13589285,7.05),fin01('2018A','2018',107889,109854,1.8),
      {rule_code:'MUL-03',metric:'market_cap',message:'капитализация не сходится с ценой',input:{}}]}});
  const issuer=page.getByTestId('issuer-page');
  await expect(issuer).toHaveAttribute('data-kind','bank');
  await expect(issuer.locator('.kpis .kpi').first()).toBeVisible();
  await issuer.getByRole('tab',{name:/Качество данных/}).click();
  // §4.5: while the auditor's summary loads the page says so — not «—» and «not run yet».
  const auditor=issuer.locator('.card.box').filter({has:page.getByRole('heading',{name:'Аудитор сайта'})});
  const check=issuer.getByTestId('data-check');
  await expect(check).toContainText('Загрузка…');
  await expect(check).not.toContainText('Расхождений не найдено');
  release();
  await expect(check).toContainText('Расхождений не найдено');
  // 06:00 UTC on Tashkent's clock, in the readers' card and in the administrator's.
  await expect(check).toContainText('последняя проверка 18 дек. 2026, 11:00');
  await expect(auditor).toContainText('последняя проверка 18 дек. 2026, 11:00');
  // §4.2: «Скрыто» names exactly the figures the board withholds; a capitalisation finding hides nothing.
  const hidden=auditor.locator('.card').filter({hasText:'Скрыто до исправления'});
  await expect(hidden).toContainText('P/B');
  await expect(hidden).toContainText('BVPS');
  await expect(hidden).toContainText('капитал / активы');
  await expect(hidden).not.toContainText('капитализация');
  // The summary counts only what it can place in a column of the table, which balances for
  // 9 months: the stale 9-month gap, 2018 (a year the table does not show) and the
  // capitalisation finding (no period at all) are neither counted nor listed.
  await expect(auditor).not.toContainText('Баланс за 9 мес. 2026');
  await expect(auditor).not.toContainText('2018');
  await expect(auditor).not.toContainText('апитализация');
  await expect(auditor.locator('.card').filter({hasText:'Блокирующих ошибок'}).locator('b')).toHaveText('0');
  await expect(auditor.locator('.card').filter({hasText:'Предупреждений'}).locator('b')).toHaveText('0');
  await expect(auditor.locator('.dql li')).toHaveCount(0);
  await expect(issuer.getByRole('tab',{name:/Качество данных/}).locator('.dqn')).toHaveCount(0);
  // §6: the issuer's own report, as filed: HMKB's line 3б is not line 3 less 3а.
  const filing=issuer.locator('.dqfiling');
  await expect(filing.getByRole('heading',{name:'Ошибки в отчётах эмитента'})).toBeVisible();
  await expect(filing).toContainText('Отчёт о прибылях банка, стр. 3б: в отчёте 1');
  await expect(filing).toContainText('а сумма строк 3 − 3а');
  await expect(filing.locator('.dqd > div')).toHaveCount(2);
  // The label stays a word beside the period, not a block of the page's own .err / .note styles.
  const label=filing.locator('.dqd > div').first().locator('span');
  await expect(label).toHaveClass('dq-err');
  await expect(label).toHaveCSS('display','inline');
  const [b,l]=await Promise.all([filing.locator('.dqd > div').first().locator('b').boundingBox(),label.boundingBox()]);
  expect(Math.abs(b.y-l.y)).toBeLessThan(6);
  await expect(issuer.locator('table.dqg tbody tr').filter({hasText:'Отчёт эмитента без ошибок'})).toBeVisible();
  await expect(issuer.getByRole('heading',{name:'Реестр расхождений'})).toBeVisible();
  await expect(issuer.locator('.dqr tbody tr')).toHaveCount(5);
  // The columns say what they count: periods of the issuer's table, not the auditor's warnings.
  await expect(issuer.locator('.dqr thead th')).toHaveText(['Эмитент','Аудитор сайта','Периодов с ✕','Периодов с !','Главная причина']);
  // Each issuer's line reads its own tab: CBSK's auditor counts the 2021 balance its table marks ✕;
  // the table marks ✕ in 2021 alone (the balance, a jump in assets: 2022 is back at its size), and ! in 2020.
  const cbsk=issuer.locator('.dqr tbody tr').filter({hasText:'CBSK'});
  await expect(cbsk.locator('td').nth(1)).toHaveText('1 / 0');
  await expect(cbsk.locator('td').nth(2)).toHaveText('1');
  await expect(cbsk.locator('td').nth(3)).toHaveText('1');
  await expect(cbsk.locator('td').nth(4)).toContainText('2021');
  await expect(issuer.locator('.dqr tbody tr').filter({hasText:'ABKZ'}).locator('td').nth(1)).toHaveText('0 / 0');
});

// UTGA's case laid on ABKZ: the latest report is for three months of 2025,
// 21 months old. That is said of the issuer, on its own line, and counted in
// no column; the stored run's FIN-08 is not counted either.
for(const [language,i] of [['ru',-1],['en',1]])
  test(`a stale report is said of the issuer, outside the counts, in ${language}`,async({page})=>{
    await setup(page,{language,badge:{status:'warning',blocking:0,warnings:1},auditIssuer:[{rule:'FIN-08',args:{period:'2025Q1',age_months:21,limit:18}}]});
    const issuer=page.getByTestId('issuer-page');
    const tr=ru=>i<0?ru:DICT[ru][i];
    const tab=issuer.getByRole('tab',{name:new RegExp('^'+tr('Качество данных'))});
    await tab.click();
    await expect(tab.locator('.dqn')).toHaveCount(0);
    const auditor=issuer.locator('.card.box').filter({has:page.getByRole('heading',{name:tr('Аудитор сайта')})});
    await expect(auditor.locator('.card').filter({hasText:tr('Предупреждений')}).locator('b')).toHaveText('0');
    await expect(auditor.locator('.card').filter({hasText:tr('Блокирующих ошибок')}).locator('b')).toHaveText('0');
    const line=auditor.locator('.dql li');
    await expect(line).toHaveCount(1);
    await expect(line).toContainText(tr('Об эмитенте'));
    await expect(line).toContainText(tr('{m} мес. {y}').replace('{m}','3').replace('{y}','2025'));
    await expect(line).toContainText('21');
    if(i>=0)expect(await line.innerText()).not.toMatch(/[А-Яа-яЁё]/);
  });

// CBSK's 2024 and nine-month net income laid above its gross profit: the
// auditor's rule on the page's own lines, as the server words it.
const CBSK_AUDIT=[{rule:'FIN-05',lvl:'warn',y:4,args:{gross_profit:1200.5,net_income:3601.5}},{rule:'FIN-05',lvl:'warn',y:6,args:{gross_profit:800.25,net_income:950.75}}];
for(const [language,i] of [['ru',-1],['uz',0],['en',1]])
  test(`the auditor lists every warning it counts, with its period, in ${language}`,async({page})=>{
    await setup(page,{ticker:'CBSK',language,audit:CBSK_AUDIT,badge:{status:'warning',blocking:0,warnings:5},told:{status:'warning',reasons:[{kind:'balance',period:'2026Q3'}]}});
    const issuer=page.getByTestId('issuer-page');
    const tr=ru=>i<0?ru:DICT[ru][i];
    await issuer.getByRole('tab',{name:new RegExp('^'+tr('Качество данных'))}).click();
    const auditor=issuer.locator('.card.box').filter({has:page.getByRole('heading',{name:tr('Аудитор сайта')})});
    // Counted from the page's own lines: two, not the stored run's five.
    await expect(auditor.locator('.card').filter({hasText:tr('Предупреждений')}).locator('b')).toHaveText('2');
    // The tab carries the readers' sign and no count.
    await expect(issuer.getByRole('tab',{name:new RegExp('^'+tr('Качество данных'))}).locator('.dqn')).toHaveText('⚠');
    const items=auditor.locator('.dql li').filter({hasText:tr('Предупреждение')});
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText('2024 —');
    await expect(items.nth(0)).toContainText(tr('чистая прибыль {n} {u} больше валовой прибыли {g} {u}').split('{n}')[0].trim());
    await expect(items.nth(1)).toContainText(tr('{m} мес. {y}').replace('{m}','9').replace('{y}','2026')+' —');
    // The one counted error: CBSK's 2021 balance, the table's ✕, with its period.
    const errors=auditor.locator('.dql li').filter({hasText:tr('Причина')});
    await expect(errors).toHaveCount(1);
    await expect(errors.first()).toContainText('2021 —');
    await expect(auditor.locator('.card').filter({hasText:tr('Блокирующих ошибок')}).locator('b')).toHaveText('1');
    if(i>=0)for(const text of await auditor.locator('.dql li').allInnerTexts())expect(text,'no Russian in the list').not.toMatch(/[А-Яа-яЁё]/);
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
  // HMKB's stored findings name no period of its table: nothing to count.
  await expect(more.getByRole('button',{name:/Качество данных/})).not.toContainText(/\d/);
  await page.keyboard.press('Escape');
  await expect(more).toHaveCount(0);
});

// HMKB has filed IFRS reports, so nothing but the pause keeps their view closed.
for(const [language,width] of [['ru',1440],['uz',1440],['en',390],['ru',390]])
  test(`the IFRS view is closed: the standard is a plain word, not a switch (${language}, ${width}px)`,async({page},testInfo)=>{
    const tr=ru=>language==='ru'?ru:DICT[ru][language==='uz'?0:1];
    await setup(page,{ticker:'HMKB',language,width,query:'&std=MSFO&scope=consolidated'});
    const issuer=page.getByTestId('issuer-page');
    await expect(issuer).toHaveAttribute('data-kind','bank');
    await expect(page,'an old IFRS link opens the NSBU page').not.toHaveURL(/std=MSFO|scope=consolidated/);
    let place=issuer.locator('.chead');
    if(width<700){
      await issuer.locator('.mper').click();
      place=page.getByRole('dialog',{name:tr('Период и суммы')});
    }
    await expect(place.getByText(tr('НСБУ'),{exact:true})).toBeVisible();
    await expect(place.getByText(tr('МСФО'))).toHaveCount(0);
    await expect(place.getByRole('button',{name:tr('НСБУ'),exact:true}),'nothing to press where there is nothing to choose').toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
    await page.screenshot({path:testInfo.outputPath(`standard-${language}-${width}.png`)});
    if(width<700){
      await place.getByRole('button',{name:'2025',exact:true}).click();
      await place.getByRole('button',{name:'USD',exact:true}).click();
      await expect(page).toHaveURL(/[?&]y=2025/);
      await expect(page).toHaveURL(/[?&]c=usd/);
    }
  });

test('the IFRS files themselves still open from «Отчёты»',async({page})=>{
  await setup(page,{ticker:'HMKB',func:'CF',msfo:{annual:[{year:2025,published_at:'2026-06-20',pdf_url:'https://openinfo.uz/media/msfo/hmkb-2025.pdf',has_pdf:true}],quarter:[]}});
  const issuer=page.getByTestId('issuer-page');
  await issuer.getByRole('group',{name:'Тип отчёта'}).getByRole('button',{name:/^МСФО/}).click();
  await expect(issuer.locator('table.cfg').getByRole('link')).toHaveAttribute('href','https://openinfo.uz/media/msfo/hmkb-2025.pdf');
});

for(const [ticker,language,width,eps,de] of [
  ['HMKB','ru',1440,'11,45сум','4,42×'],['HMKB','uz',390,"11,45so'm",'4,42×'],['AGMKP','en',1440,'19,101UZS','1.18×'],['AGMKP','ru',390,'19 101сум','1,18×'],['ABKZ','ru',1440,'—','0,44×']])
  test(`the overview shows EPS and D/E: ${ticker} (${language}, ${width}px)`,async({page},testInfo)=>{
    await setup(page,{ticker,language,width});
    const issuer=page.getByTestId('issuer-page'),kpis=issuer.locator('.kpis .kpi');
    await expect(kpis).toHaveCount(8);
    const value=key=>issuer.getByTestId(key).locator('b').innerText().then(s=>s.replace(/\s+/g,' ').replace(/ ?(сум|so'm|UZS)$/,'$1').trim());
    // The figures count up to their values.
    await expect.poll(()=>value('kpi-eps')).toBe(eps);
    await expect.poll(()=>value('kpi-de')).toBe(de);
    // Four in a row on a desktop, two on a phone, nothing cut or pushed out. The tiles rise into
    // place in turn, and a dash counts up to nothing: the row is measured once they stand.
    const inRow=()=>kpis.evaluateAll(cards=>{const tops=cards.map(card=>Math.round(card.getBoundingClientRect().top));return tops.filter(top=>top===tops[0]).length;});
    await expect.poll(inRow).toBe(width<700?2:4);
    expect(await kpis.evaluateAll(cards=>cards.every(card=>card.querySelector('b').scrollWidth<=card.clientWidth))).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
    await page.screenshot({path:testInfo.outputPath(`overview-${ticker}-${language}-${width}.png`)});
  });

test('EPS and D/E follow the chosen year and currency',async({page})=>{
  await setup(page,{query:'&y=2024'});
  const issuer=page.getByTestId('issuer-page'),de=issuer.getByTestId('kpi-de').locator('b');
  await expect(de).toHaveText('0,30×');
  await issuer.getByRole('group',{name:'Год'}).getByRole('button',{name:'2025',exact:true}).click();
  await expect(de).toHaveText('0,38×');
  await issuer.getByRole('group',{name:'Валюта'}).getByRole('button',{name:'USD'}).click();
  await expect(issuer).toHaveAttribute('data-ccy','USD');
  await expect(de,'a ratio is the same in dollars').toHaveText('0,38×');
});

test('dollars: a shared dollar link opens in millions of dollars, not «0,01 млрд $»',async({page})=>{
  await setup(page,{query:'&c=usd'});
  const issuer=page.getByTestId('issuer-page');
  await expect(issuer).toHaveAttribute('data-ccy','USD');
  await expect(issuer.getByRole('group',{name:'Суммы'}).getByRole('button',{name:'млн $'})).toHaveAttribute('aria-pressed','true');
  await expect(issuer.locator('.kpis .kpi').first()).not.toContainText(/^Выручка\s*0[,.]/);
});

test('dollars: the switch reads the dollar figures once, says how they were converted and is kept in the address',async({page})=>{
  const calls={};
  await setup(page,{calls});
  const issuer=page.getByTestId('issuer-page');
  const revenue=issuer.locator('.kpis .kpi').first();
  const sums=await revenue.textContent();
  await issuer.getByRole('group',{name:'Валюта'}).getByRole('button',{name:'USD'}).click();
  await expect(issuer).toHaveAttribute('data-ccy','USD');
  await expect(page).toHaveURL(/[?&]c=usd/);
  // A dollar is ≈12 000 sum, so the scale steps from billions to millions.
  await expect(issuer.getByRole('group',{name:'Суммы'}).getByRole('button',{name:'млн $'})).toHaveAttribute('aria-pressed','true');
  await expect(page,'millions are the dollar default, so the link stays short').not.toHaveURL(/[?&]u=/);
  await expect(issuer.locator('.ccy-note')).toContainText('по курсу ЦБ на дату баланса');
  await expect(revenue).not.toHaveText(sums);
  expect(calls['/api/catalog/issuer/ABKZ/view']).toBe(2);
  await issuer.getByRole('group',{name:'Год'}).getByRole('button',{name:'2024',exact:true}).click();
  expect(calls['/api/catalog/issuer/ABKZ/view'],'the dollar figures hold every period too').toBe(2);
  await page.reload();
  await expect(page.getByTestId('issuer-page')).toHaveAttribute('data-ccy','USD');
});

test('dollars without CBU rates: the page says so and stays in sums',async({page})=>{
  await setup(page,{rates:false});
  const issuer=page.getByTestId('issuer-page');
  await issuer.getByRole('group',{name:'Валюта'}).getByRole('button',{name:'USD'}).click();
  await expect(issuer.getByRole('status')).toContainText('Курсы ЦБ сейчас недоступны');
  await expect(issuer).toHaveAttribute('data-ccy','UZS');
  await expect(issuer.getByRole('group',{name:'Валюта'}).getByRole('button',{name:'UZS'})).toHaveAttribute('aria-pressed','true');
  await expect(issuer.getByRole('group',{name:'Суммы'}).getByRole('button',{name:'млрд сум'}),'the scale comes back with the sums').toHaveAttribute('aria-pressed','true');
  await expect(issuer.locator('.kpis .kpi').first()).toBeVisible();
});

for(const [language,i] of [['uz',0],['en',1]])
  test(`the page speaks ${language}: tabs, period bar, statements and the server's labels`,async({page})=>{
    await setup(page,{language,func:'PL'});
    const issuer=page.getByTestId('issuer-page');
    const tr=ru=>DICT[ru][i];
    const tabs=issuer.getByRole('tablist',{name:tr('Разделы эмитента')});
    for(const ru of ['Обзор','Прибыль и убыток','Баланс','Коэффициенты','Дивиденды'])
      await expect(tabs.getByRole('tab',{name:tr(ru),exact:true})).toBeVisible();
    await expect(issuer.getByRole('group',{name:tr('Год')}).getByRole('button',{name:tr('{m} мес. {y}').replace('{m}','9').replace('{y}','2026')})).toBeVisible();
    await issuer.getByRole('button',{name:tr('Мост'),exact:true}).click();
    await expect(issuer.locator('.wf')).toContainText(tr('Себестоимость'));
    await expect(issuer).not.toContainText('Выручка');
  });

for(const ticker of ['ABKZ','HMKB','UZAS','TSTA','LSTA'])
  test(`no Russian is left on any tab of ${ticker} in English`,async({page})=>{
    await setup(page,{language:'en',ticker});
    const issuer=page.getByTestId('issuer-page');
    const left={};
    for(const ru of ['Обзор','Прибыль и убыток','Баланс','Коэффициенты','Оценка','Аналоги','Дивиденды','Отчёты','Качество данных']){
      await issuer.getByRole('tab',{name:new RegExp('^'+DICT[ru][1])}).click();
      await expect(issuer.locator('.tabc-root .skel')).toHaveCount(0);
      await expect(issuer.locator('[aria-busy="true"]')).toHaveCount(0);
      // Issuer names and AI text are the sources' own words: everything else is translated.
      const lines=await issuer.evaluate(el=>el.innerText.split('\n').map(l=>l.replace(/«[^»]*»|Акционерное общество|Алмалыкский керамический завод|Чиланзарский строительный комбинат|АГМК|Узпромстройбанк|Hamkorbank|\S*[А-Яа-яЁё«][^…\n]*…/g,'')).filter(l=>/[А-Яа-яЁё]/.test(l)));
      const own=lines.filter(l=>!/Выручка стабильна|Компания прибыльна|Рентабельность держится|Долг|Растёт/.test(l));
      if(own.length)left[ru]=own;
    }
    expect(left).toEqual({});
  });

test('«Разобрать отчёт» picks the latest report and starts the chosen analysis at once',async({page})=>{
  const posts=[];
  await setup(page,{func:'CF',posts});
  const issuer=page.getByTestId('issuer-page');
  await issuer.getByRole('button',{name:'Разобрать отчёт'}).click();
  await issuer.getByRole('menuitem',{name:'SWOT-анализ'}).click();
  await expect.poll(()=>posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ticker:'ABKZ',year:2026,quarter:3,form:'NSBU',analysis_type:'swot'});
  // The result shows under the reports; the old controls block is gone.
  await expect(page.locator('#catalog-analysis .catalog-result-panel')).toBeVisible();
  for(const old of ['Выбранный отчёт','Анализировать отчёт','Тип аналитики','Запустить анализ'])
    await expect(page.getByText(old,{exact:true})).toHaveCount(0);
});

// The server's answer in its own shape (server/catalog/analysis.py comparison_rows): ABKZ's nine months of 2026.
const compared=(body,i)=>{
  const pick=(...names)=>names[i],row=(metric,names,group,unit,left,right,annualized=false)=>({metric,label:pick(...names),group,
    group_label:pick(...{result:['Финансовый результат','Moliyaviy natija','Financial result'],balance:['Баланс','Balans','Balance sheet'],
      returns:['Рентабельность и расходы','Rentabellik va xarajatlar','Profitability and costs'],stability:['Устойчивость и риск','Barqarorlik va risk','Stability and risk'],
      growth:['К тому же периоду прошлого года','O‘tgan yilning shu davriga nisbatan','Against the same period a year earlier']}[group]),
    unit,money:unit==='money',annualized,left,right});
  return {ok:true,analysis_type:'multi_company',ticker:'ABKZ',company_name:'Andijon biokimyo zavodi',year:2026,quarter:3,compare_ticker:body.compare_ticker,
    compare_company_name:body.compare_ticker==='CBSK'?'Chilonzor buyum savdo':'AGMK',
    sections:{'СРАВНЕНИЕ':'ROA: 6,2% против 9,1%.','СКОРИНГ':'Andijon biokimyo zavodi — 53/100; второй — 70/100.'},
    comparison:{scores:{ABKZ:{value:53},[body.compare_ticker]:{value:70}},rows:[
      row('revenue',['Выручка','Tushum','Revenue'],'result','money',112957111,58200000),
      row('gross_profit',['Валовая прибыль','Yalpi foyda','Gross profit'],'result','money',17826767,null),
      row('net_income',['Чистая прибыль','Sof foyda','Net income'],'result','money',6317281,-812000),
      row('total_assets',['Активы','Aktivlar','Assets'],'balance','money',136766523,1450000000),
      row('ROE',['ROE','ROE','ROE'],'returns','percent',8.89,-1.5,true),
      row('current_ratio',['Текущая ликвидность','Joriy likvidlik','Current ratio'],'stability','multiple',2.52,1.1),
      row('revenue_growth',['Выручка, г/г','Tushum, yillik o‘zgarish','Revenue, YoY'],'growth','percent',16.09,null)]}};
};

for(const [i,language,width] of [[0,'ru',1440],[0,'ru',390],[1,'uz',390],[2,'en',1440]])
  test(`«Сравнение компаний» lists every indicator beside the closest peer's (${language}, ${width}px)`,async({page},testInfo)=>{
    const posts=[];
    await setup(page,{func:'CF',language,width});
    await page.route('**/api/catalog/peers/ABKZ?**',route=>route.fulfill({json:{ok:true,peers:[{ticker:'CBSK',company_name:'Chilonzor buyum savdo'},{ticker:'AGMKP',company_name:'AGMK'}]}}));
    await page.route('**/api/catalog/analyze',route=>{const body=route.request().postDataJSON();posts.push(body);return route.fulfill({json:compared(body,i)});});
    const issuer=page.getByTestId('issuer-page');
    await issuer.getByRole('button',{name:i?DICT['Разобрать отчёт'][i-1]:'Разобрать отчёт'}).click();
    await issuer.getByRole('menuitem',{name:i?DICT['Сравнение компаний'][i-1]:'Сравнение компаний'}).click();
    await expect.poll(()=>posts.length).toBe(1);
    expect(posts[0]).toMatchObject({ticker:'ABKZ',year:2026,quarter:3,analysis_type:'multi_company',compare_ticker:'CBSK'});

    const result=page.locator('#catalog-analysis'),table=result.getByRole('table');
    await expect(table.getByRole('columnheader',{name:'Andijon biokimyo zavodi'})).toBeVisible();
    await expect(table.getByRole('columnheader',{name:'Chilonzor buyum savdo'})).toBeVisible();
    const cells=await table.locator('tbody tr[data-metric]').evaluateAll(rows=>Object.fromEntries(rows.map(r=>[r.dataset.metric,[...r.cells].map(c=>c.innerText.replace(/\s+/g,' ').trim())])));
    const bn=['млрд сум','mlrd so‘m','bn UZS'][i],mn=['млн сум','mln so‘m','mn UZS'][i],n=s=>i===2?s.replace(/ /g,',').replace(/,(\d{1,2})$/,'.$1'):s;
    expect(cells.revenue).toEqual([`${['Выручка','Tushum','Revenue'][i]}, ${bn}`,n('113'),n('58,2')]);
    expect(cells.gross_profit.slice(1)).toEqual([n('17,8'),'—']);
    // The smaller of the two names the unit, so neither rounds away to nought.
    expect(cells.net_income[0]).toContain(mn);
    expect(cells.net_income.slice(1)).toEqual([i===2?'6,317.3':'6 317,3','−812']);
    expect(cells.total_assets.slice(1)).toEqual([n('136,8'),i===2?'1,450':'1 450']);
    expect(cells.ROE).toEqual([`ROE, ${['в годовом выражении','yillik hisobda','annualised'][i]}`,n('8,89%'.replace('%',''))+'%',n('-1,5'.replace('-','−'))+'%']);
    expect(cells.current_ratio.slice(1)).toEqual([n('2,52')+'×',n('1,1')+'×']);
    expect(cells.revenue_growth.slice(1)).toEqual(['+'+n('16,09')+'%','—']);
    for(const group of [['Финансовый результат','Moliyaviy natija','Financial result'],['Баланс','Balans','Balance sheet'],['Устойчивость и риск','Barqarorlik va risk','Stability and risk']])
      await expect(table.locator('.catalog-peer-group').getByText(group[i],{exact:true})).toBeVisible();
    // Both companies are in view without a sideways scroll, on a phone too.
    expect(await table.evaluate(t=>t.getBoundingClientRect().right<=t.parentElement.getBoundingClientRect().right+1)).toBe(true);
    // The scores stay; the sentence listing the same ratios does not repeat the table.
    await expect(result).toContainText('53/100');
    await expect(result).toContainText('70/100');
    await expect(result).not.toContainText('6,2% против 9,1%');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await result.screenshot({path:testInfo.outputPath(`comparison-${language}-${width}.png`)});

    await result.getByLabel(['Сравнить с:','Bilan solishtiring:','Compare with:'][i]).selectOption('AGMKP');
    await expect(table.getByRole('columnheader',{name:'AGMK'})).toBeVisible();
    expect(posts.map(post=>post.compare_ticker)).toEqual(['CBSK','AGMKP']);
  });

const downloaded=async(page,click)=>{const [file]=await Promise.all([page.waitForEvent('download'),click()]);
  return {name:file.suggestedFilename(),...readWorkbook(await readDownloadBytes(file))};};
const headAt=(values,first)=>values.findIndex(r=>r[0]===first);

test('bank peers download as an Excel workbook: a column per metric, numbers as numbers, the bank itself marked',async({page})=>{
  await setup(page,{ticker:'HMKB',func:'RV',query:'&y=2025'});
  const issuer=page.getByTestId('issuer-page');
  const box=issuer.locator('.card.box').filter({has:page.getByRole('heading',{name:'Сравнение с банками'})});
  await box.getByRole('button',{name:'Риск и фондирование',exact:true}).click();
  const risk=await downloaded(page,()=>box.getByRole('button',{name:'Скачать Excel'}).click());
  expect(risk.name).toBe('HMKB-banks-risk-2025.xlsx');
  expect(risk.values[0][0]).toMatch(/Hamkorbank.* · Сравнение с банками · Риск и фондирование$/);
  expect(risk.values[1][0].replace(/ · скачано с uzstock\.uz \d+ \S+ \d{4}$/,'')).toBe(await box.locator('.sub').innerText());
  const at=headAt(risk.values,'Банк');
  // The reported file: all ten columns had landed in column A as text.
  expect(risk.values[at]).toEqual(['Банк','Тикер','Стоимость риска, %','Резервы к кредитам, %','NPL (ЦБ), %','Кредиты к депозитам, %','Депозиты в фондировании, %','Срочные депозиты, %','Процентные активы, %','Капитал к активам, %','Ликвидные активы, %']);
  // Every figure is the one on the page, as a number.
  const shown=await box.locator('tbody tr').evaluateAll(rows=>rows.map(r=>[...r.cells].slice(1).map(c=>c.innerText==='—'?null:Number(c.innerText.replace(/\s/g,'').replace('−','-').replace(',','.')))));
  const body=risk.values.slice(at+1,at+1+shown.length);
  expect(body.map(r=>r.slice(2))).toEqual(shown);
  expect(body.map(r=>r[1])).toEqual(['HMKB',null,'SQBN']);
  expect(risk.rows[at+1][0].fill).not.toBe(risk.rows[at+3][0].fill);
  expect(risk.values.slice(at+1+shown.length)).toEqual([]);
  // Amounts keep the page's unit, and the sheet names it.
  await box.getByRole('button',{name:'Масштаб',exact:true}).click();
  const scale=await downloaded(page,()=>box.getByRole('button',{name:'Скачать Excel'}).click());
  expect(scale.values[1][0]).toContain('суммы в млрд сум');
  const own=scale.values[headAt(scale.values,'Банк')+1],peer=payloads.compare.UZS.HMKB.years;
  const year=Object.values(peer).find(y=>Math.abs(y.at.HMKB.as/1000-own[2])<1e-6);
  expect(year,'assets in billions, to the filed thousand').toBeTruthy();
});

// UZTL, December 2026: revenue ran to September 2026 and «EBITDA · 2025» stood beside it.
for(const width of [1440,390])test(`EBITDA of peers covers the twelve months of the revenue beside it; a 2025 figure is named under itself (${width}px)`,async({page},testInfo)=>{
  const whole=payloads.compare.UZS.ABKZ,laid=structuredClone(whole),{at}=laid.years[laid.live],year={status:'other_period',year:2025};
  Object.assign(at.ABKZ,{ebitda:20100,em:12.71});
  for(const k of ['ebitda','em'])delete at.ABKZ.marks?.[k];
  Object.assign(at.CBSK,{ebitda:null,em:null,marks:{...at.CBSK.marks,ebitda:{...year,value:64720.286},em:{...year,value:68.03}}});
  payloads.compare.UZS.ABKZ=laid;
  try{
    await setup(page,{ticker:'ABKZ',func:'RV',width});
    const issuer=page.getByTestId('issuer-page'),table=issuer.locator('table.rvt'),heads=table.locator('thead th');
    await expect(heads.filter({hasText:/^EBITDA$/})).toHaveCount(1);
    await expect(heads.filter({hasText:/^EBITDA-маржа, %$/})).toHaveCount(1);
    await expect(heads.filter({hasText:'Рост выручки, % · 2025'}),'growth is still of whole years').toHaveCount(1);
    await expect(heads.filter({hasText:/^EBITDA$/})).toHaveAttribute('title',/за 12 месяцев/);
    const cell=(name,i)=>table.locator('tbody tr').filter({hasText:name}).locator('td').nth(i);
    const own=table.locator('tr.me td');
    await expect(own.nth(2)).toHaveText('20,1');await expect(own.nth(6)).toHaveText('12,71');
    await expect(cell('CBSK',2)).toHaveText('64,7за 2025 год');await expect(cell('CBSK',6)).toHaveText('68,03за 2025 год');
    await expect(cell('CBSK',2)).toHaveAttribute('title',/за 2025 год.*медиан/);
    const note=issuer.locator('.smallnote').filter({hasText:'EBITDA посчитана'});
    await expect(note).toContainText('показана цифра за 2025 год');
    await table.locator('tr',{hasText:'CBSK'}).scrollIntoViewIfNeeded();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await testInfo.attach('peers-ebitda',{body:await page.screenshot(),contentType:'image/png'});
    if(width<700)return;
    const {values}=await downloaded(page,()=>issuer.getByRole('button',{name:'Скачать Excel'}).click());
    const h=headAt(values,'Компания'),row=t=>values.slice(h+1).find(r=>r[1]===t);
    expect([values[h][3],values[h][7]]).toEqual(['EBITDA','EBITDA-маржа, %']);
    expect([row('ABKZ')[3],row('CBSK')[3],row('CBSK')[7]]).toEqual([20.1,'64,7 · за 2025 год','68.03 · за 2025 год']);
    expect(values.at(-1)[0]).toContain('«за 2025 год»');
    // A whole year is compared as before: its own figures, nothing named under them.
    await issuer.getByRole('group',{name:'Год'}).getByRole('button',{name:'2025',exact:true}).click();
    await expect(own.nth(2)).toHaveText('18,4');await expect(cell('CBSK',2)).toHaveText('64,7');
    await expect(heads.filter({hasText:/^Рост выручки, %$/})).toHaveCount(1);
    await expect(note).toContainText('стоит «—»');
  }finally{payloads.compare.UZS.ABKZ=whole;}
});

// The table held two amounts beside their own margins and «E/P» beside P/E; the coefficients took their room.
for(const width of [1440,390])test(`peers show an operating loss and a missing line by the margins alone (${width}px)`,async({page},testInfo)=>{
  const whole=payloads.compare.UZS.ABKZ,laid=structuredClone(whole);
  // The filings of the fixture hold neither case: a form without a gross profit, and an operating loss.
  Object.assign(laid.years[5].at.CBSK,{gm:null,om:-1.58});
  payloads.compare.UZS.ABKZ=laid;
  try{
    await setup(page,{ticker:'ABKZ',func:'RV',width});
    const issuer=page.getByTestId('issuer-page'),table=issuer.locator('table.rvt'),heads=table.locator('thead th'),own=table.locator('tr.me td');
    await expect(heads).toHaveText([/^Компания$/,/^Выручка/,/^EBITDA$/,/^Чистая прибыль$/,/^Валовая маржа, %$/,/^Опер\. маржа, %$/,/^EBITDA-маржа, %$/,/^Чистая маржа, %$/,/^Рост выручки, %/,/^Капитал$/,/^Активы$/]);
    // Nine months of 2026: the sums and margins of the twelve months.
    await expect(own.nth(1)).toHaveText('158');await expect(own.nth(4)).toHaveText('15,62');await expect(own.nth(5)).toHaveText('6,72');
    await table.scrollIntoViewIfNeeded();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'the page itself does not scroll sideways').toBe(true);
    if(width<700){
      expect(await issuer.locator('.tbl').filter({has:page.locator('table.rvt')}).evaluate(box=>{box.scrollLeft=box.scrollWidth;return box.scrollLeft>0;}),'the table scrolls in its own box').toBe(true);
      return;
    }
    const press=(group,name)=>issuer.getByRole('group',{name:group}).getByRole('button',{name,exact:true}).click();
    await press('Год','2025');
    const other=table.locator('tbody tr').filter({hasText:'CBSK'}).locator('td');
    await expect(other.nth(4)).toHaveText('—');await expect(other.nth(4)).toHaveAttribute('title',/нет нужных строк/);
    await expect(other.nth(5)).toHaveText('−1,58');await expect(other.nth(5)).toHaveClass('neg');
    const {values}=await downloaded(page,()=>issuer.getByRole('button',{name:'Скачать Excel'}).click());
    const h=headAt(values,'Компания'),row=t=>values.slice(h+1).find(r=>r[1]===t);
    expect(values[h].slice(2,5)).toEqual(['Выручка','EBITDA','Чистая прибыль']);
    expect(row('CBSK').slice(5,7)).toEqual([null,-1.58]);
    const sort=heads.nth(5).getByRole('button');
    await sort.click();await expect(heads.nth(5)).toHaveAttribute('aria-sort','descending');
    await sort.click();await expect(heads.nth(5)).toHaveAttribute('aria-sort','ascending');
    await testInfo.attach('peers-margins',{body:await page.screenshot(),contentType:'image/png'});
  }finally{payloads.compare.UZS.ABKZ=whole;}
});

test('the nine-month file names its twelve months and what is not over them, and nothing the page already explains',async({page})=>{
  await setup(page,{ticker:'HMKB',func:'RV'});
  const issuer=page.getByTestId('issuer-page');
  const box=issuer.locator('.card.box').filter({has:page.getByRole('heading',{name:'Сравнение с банками'})});
  const NOTES={
    'Масштаб':['Рост кредитов — к 31 декабря 2025, то есть за январь–сентябрь 2026, без пересчёта на год'],
    'Доходность':['Доходность и стоимость риска — 12 мес. до сентября 2026'],
    'Риск и фондирование':['Доходность и стоимость риска — 12 мес. до сентября 2026'],
    'Рынок':['Доходность и стоимость риска — 12 мес. до сентября 2026','P/E, P/B и дивидендная доходность — по сегодняшней цене акции.'],
  };
  for(const [view,notes] of Object.entries(NOTES)){
    await box.getByRole('button',{name:view,exact:true}).click();
    const {name,values}=await downloaded(page,()=>box.getByRole('button',{name:'Скачать Excel'}).click());
    expect(name).toContain('2026-09-30');
    expect(values.slice(headAt(values,'Банк')+1).filter(r=>r.length===1).flat(),view).toEqual(notes);
  }
});

test('the registry file names the group it holds',async({page})=>{
  await setup(page,{ticker:'ABKZ',func:'SUM'});
  const issuer=page.getByTestId('issuer-page');
  await issuer.getByText('Качество данных',{exact:true}).first().click();
  await issuer.getByRole('group',{name:'Тип эмитента'}).getByRole('button',{name:'Банки',exact:true}).click();
  const {values}=await downloaded(page,()=>issuer.getByRole('button',{name:'Скачать Excel'}).click());
  expect(values[1][0]).toMatch(/^Банки · сначала с ошибками · скачано /);
});

test('every table of the issuer page downloads as a workbook with its headings',async({page})=>{
  await setup(page,{ticker:'ABKZ',func:'RV'});
  const issuer=page.getByTestId('issuer-page');
  const excel=()=>downloaded(page,()=>issuer.getByRole('button',{name:'Скачать Excel'}).click());
  const peers=await excel(),at=headAt(peers.values,'Компания');
  expect(peers.name).toMatch(/^ABKZ-peers-fin-2026-09-30\.xlsx$/);
  expect(peers.values[at].slice(0,3)).toEqual(['Компания','Тикер','Выручка']);
  expect(peers.values[at+1][1]).toBe('ABKZ');
  expect(typeof peers.values[at+1][2]).toBe('number');
  await issuer.getByRole('tab',{name:'Дивиденды',exact:true}).click();
  const paid=await excel(),row=headAt(paid.values,'Решение')+1;
  // 20 June, 1 July and 20 August 2026 as Excel's own dates, so the reader's Excel shows and sorts them.
  expect(paid.values[row]).toEqual([46193,120,null,46204,46254]);
  expect(paid.rows[row][0].format).toBe('dd.mm.yyyy');
  expect(paid.values[1][0]).toMatch(/^Скачано с uzstock\.uz \d+ \S+ \d{4}$/);
  expect(paid.values.at(-1).length,'no notes under the table').toBe(5);
});

test('bank peers: growth of the nine months, households and companies from the CBU, market multiples only beside the latest period',async({page})=>{
  await setup(page,{ticker:'HMKB',func:'RV'});
  const issuer=page.getByTestId('issuer-page');
  const box=issuer.locator('.card.box').filter({has:page.getByRole('heading',{name:'Сравнение с банками'})});
  const cell=async(header)=>{
    const heads=await box.locator('thead th').allInnerTexts();
    const at=heads.findIndex(h=>h.replace(/[↓↑]/g,'').trim()===header);
    expect(at,`a «${header}» column`).toBeGreaterThan(0);
    return box.locator('tbody tr.me td').nth(at);
  };
  // Nine months of 2026: loan growth runs from 31 December, not annualised.
  await expect(issuer.locator('.gbar [aria-label="Год"] button[aria-pressed="true"]')).toHaveText('9 мес. 2026');
  await expect(await cell('Рост кредитов, %')).not.toHaveText('—');
  await expect(box).toContainText('Рост кредитов — к 31 декабря 2025, то есть за январь–сентябрь 2026, без пересчёта на год');
  // The CBU table of 1 October is not stored: the page says so, it borrows no other month.
  await box.getByRole('button',{name:'Физлица и юрлица',exact:true}).click();
  await expect(box).toContainText('ЦБ ещё не опубликовал данные на 1 октября 2026');
  await expect(box.locator('table')).toHaveCount(0);
  // 2025 ends where the CBU table «на 1 января 2026» starts.
  await issuer.locator('.gbar [aria-label="Год"]').getByRole('button',{name:'2025',exact:true}).click();
  await expect(box.locator('.sub')).toContainText('ЦБ на 1 января 2026');
  await expect(await cell('Кредиты физлиц')).toHaveText('8 621');
  await expect(await cell('Физлица в кредитах, %')).toHaveText('36,0');
  await expect(box.getByRole('link',{name:'cbu.uz'})).toHaveAttribute('href',/^https:\/\/cbu\.uz\//);
  await box.getByRole('button',{name:'Риск и фондирование',exact:true}).click();
  await expect(await cell('NPL (ЦБ), %')).toHaveText('0,8');
  await expect(box).toContainText('резервы бывают и выше, и ниже NPL');
  // Today's price says nothing of 2025.
  await box.getByRole('button',{name:'Рынок',exact:true}).click();
  await expect(box).toContainText('Рыночные показатели есть только за 9 мес. 2026');
  await expect(box,'its own past years are on another tab').toContainText('на конец прошлых лет — на вкладке «Коэффициенты»');
  await box.getByRole('button',{name:'Показать 9 мес. 2026'}).click();
  await expect(issuer.locator('.gbar [aria-label="Год"] button[aria-pressed="true"]')).toHaveText('9 мес. 2026');
  await expect(issuer.locator('.gbar [aria-label="Год"] button[aria-pressed="true"]'),'focus follows the button that went away').toBeFocused();
  await expect(await cell('P/E')).toHaveText('7,50');
  // «Коэффициенты»: nine months of growth are shown, not coloured against whole years.
  await issuer.getByRole('tab',{name:'Коэффициенты',exact:true}).click();
  const growth=issuer.locator('tbody tr').filter({hasText:'кредитный портфель к концу прошлого года'}).locator('td.c.last div');
  await expect(growth).not.toHaveText('—');
  expect(await growth.getAttribute('style'),'no heat on a part-year growth').toBeNull();
});

test('a bank\'s income flow starts from its total income, made of interest and non-interest income',async({page})=>{
  await setup(page,{ticker:'HMKB',func:'PL',query:'&y=2025'});
  const issuer=page.getByTestId('issuer-page');
  const card=issuer.locator('.card.box').filter({has:page.getByRole('heading',{name:'Доходы и расходы банка'})});
  const flow=card.locator('svg.sk');
  await expect(flow).toBeVisible();
  const label=await flow.getAttribute('aria-label');
  expect(label.startsWith('Поток: Совокупный доход'),label).toBe(true);
  for(const part of ['Процентные доходы','Непроцентные доходы','Совокупный доход','Чистый операционный доход','Процентные расходы','Непроцентные расходы'])
    await expect(flow.getByText(part,{exact:true})).toBeVisible();
  await expect(flow).not.toContainText('103%');
  await expect(card).toContainText('Проценты — доля от узла «Совокупный доход»');
  await card.getByRole('button',{name:'Мост',exact:true}).click();
  await expect(issuer.getByRole('heading',{name:'От совокупного дохода к чистой прибыли'})).toBeVisible();
  await expect(issuer.locator('.card.box').filter({has:page.getByRole('heading',{name:'От совокупного дохода к чистой прибыли'})})).toContainText('справа доля от совокупного дохода');
  await expect(issuer.locator('.wr').first()).toContainText('Совокупный доход');
  await expect(issuer.locator('.wr').first()).toContainText('100%');
});

for(const [language,note] of [
  ['ru','Прибыль по валютным операциям (стр. 4б) входит в него полностью, а убытки по ним (стр. 5б) — в непроцентные расходы; их разница — 167 млрд'],
  ['uz','(4b satr) unga to\'liq kiradi'],['en','Gains on currency operations (line 4b) are part of it in full']])
  test(`under the flow a bank's note says its currency gains are in the total income as filed (${language})`,async({page},testInfo)=>{
    // Ipoteka-bank 9M 2026 (Openinfo 1315): 4б 755.6 bn against 5б 588.1 bn, read as a broken total when 11 767 stood for 12 355.
    const width=language==='ru'?390:1440;
    await setup(page,{ticker:'HMKB',func:'PL',query:'&y=2025',language,width,view:body=>{body.checked[body.grid.keys.indexOf('2025')].FX=167473.44;return body;}});
    const line=page.getByTestId('issuer-page').locator('p.smallnote').filter({hasText:note});
    await expect(line).toBeVisible();
    await line.scrollIntoViewIfNeeded();
    await page.screenshot({path:testInfo.outputPath(`bank-note-${language}.png`)});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  });

test('a bank\'s balance shows reverse repo as its own part, not inside «Прочее»',async({page})=>{
  await setup(page,{ticker:'HMKB',func:'BS',query:'&y=2024'});
  const card=page.getByTestId('issuer-page').locator('.card.box').filter({has:page.getByRole('heading',{name:'Из чего состоит баланс банка'})});
  await expect(card).toBeVisible();
  await expect(card.getByText('РЕПО',{exact:true}).first()).toBeVisible();
});

test('a period whose total income was refuted names the withheld line instead of drawing a bridge that does not add up',async({page})=>{
  // MCBA, 9 мес. 2026: line 4е filed 226 bn against 843 bn of its own lines, so
  // total income is unknown (server: issuer_view._withheld, filing_checks).
  const view=body=>{
    body.pl[6]={bridge:null,flow:{error:'withheld'},withheld:[{code:'NI',form:'BANK_PL',line:'4е',filed:null,reason:'LINE_CHECK_FAILED'}]};
    body.dq.push({lvl:'warn',row:'filing',y:6,code:'filing_sum',src:'issuer',args:{form:'BANK_PL',col:'current',line:'4е',parts:['4а','4б','4в','4г','4д'],filed:226232.737,computed:843196.704,diff:-616963.967,period:'asof:2026-09-30'}});
    return body;
  };
  for(const [width,language] of [[1440,'ru'],[390,'en']]){
    await setup(page,{ticker:'HMKB',func:'PL',width,language,view});
    const issuer=page.getByTestId('issuer-page');
    const card=issuer.getByTestId('pl-withheld');
    await expect(card).toBeVisible();
    if(language==='ru'){
      await expect(card).toContainText('Непроцентные доходы (стр. 4е) не показаны: в отчёте эмитента 226, по его строкам 843 млрд сум');
      await expect(card).toContainText('«Мост» и «Поток» начинаются с этой суммы');
    }else{
      expect(await card.innerText(),'no Russian').not.toMatch(/[А-Яа-яЁё]/);
      await expect(card).toContainText('Non-interest income (line 4e) is not shown');
    }
    await expect(issuer.locator('svg.sk')).toHaveCount(0);
    await expect(issuer.locator('.wr')).toHaveCount(0);
    // Both views say the same.
    await card.getByRole('button',{name:language==='ru'?'Мост':'Bridge',exact:true}).click();
    await expect(issuer.getByTestId('pl-withheld')).toBeVisible();
    await expect(issuer.locator('.wr')).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'nothing scrolls sideways').toBe(true);
  }
});

test('on a phone the yields chart keeps its last period label inside the chart',async({page})=>{
  // HMKB on the site: yields from 2022 only, so the periods are wide enough
  // for «9м 2026», which was cut to «9м 202» at the right edge.
  const view=body=>{for(const j of [0,1])for(const k of ['nim','yl','yiea','cof'])body.hist[j][k]=null;return body;};
  await setup(page,{ticker:'HMKB',func:'PL',width:390,view});
  const chart=page.getByTestId('issuer-page').locator('.card.chart').filter({has:page.getByRole('heading',{name:'Сколько банк зарабатывает на деньгах'})});
  await expect(chart).toBeVisible();
  const fits=await chart.evaluate(card=>{
    // What is visible: the chart's own box, inside the card and the window.
    const svg=card.querySelector('svg').getBoundingClientRect(),c=card.getBoundingClientRect();
    const right=Math.min(svg.right,c.right,window.innerWidth),left=Math.max(svg.left,c.left,0);
    return [...card.querySelectorAll('svg text.ax')].map(t=>{const r=t.getBoundingClientRect();return {text:t.textContent,in:r.left>=left-0.5&&r.right<=right+0.5};});
  });
  expect(fits.filter(x=>!x.in),'labels cut by the chart edge').toEqual([]);
  expect(fits.some(x=>x.text.startsWith('12 мес.')),JSON.stringify(fits)).toBe(true);
});


/** Lines the report's own arithmetic refutes, in the server's shape: out of `lines`, in `asFiled` with the reason. */
function refute(body,i,lines,reason){
  for(const [code,v] of Object.entries(lines)){
    if(body.lines[code])body.lines[code][i]=null;
    (body.asFiled[code]||=body.grid.keys.map(()=>null))[i]={v,reason};
  }
}
const tile=(issuer,name)=>issuer.locator('.kpi').filter({has:issuer.page().getByText(name,{exact:true})});
const line2=(issuer,code)=>issuer.locator('.stm tbody tr').filter({has:issuer.page().locator('td:first-child small').getByText(code,{exact:true})}).first(); // form 2 stands before form 1, which has a line 030 too
const revenueChart=issuer=>issuer.locator('.card.chart').filter({has:issuer.page().getByRole('heading',{name:/Выручка и прибыль по годам|Revenue and profit by year/})});

// One page load a test: three in one ran out of its 30 seconds on a busy machine.
// QZSM 9 мес. 2026: 240 = 6 403 562, 250 = 0, 270 = 4 691 715, all three were «—».
const contradictedProfit=body=>{
  refute(body,6,{F2240:6403.562,F2250:0,F2270:4691.715},'SOURCE_NET_PROFIT_MISMATCH');
  body.hist[6].np=null;
  body.pl[6].flow={error:'missing',lines:['Прибыль до налога','Чистая прибыль'],refuted:true};
  body.pl[6].bridge.segs=body.pl[6].bridge.segs.filter(s=>!['Финансовые доходы и расходы','Прибыль до налога','Налог на прибыль','Чистая прибыль'].includes(s.l));
  if(body.eps?.length)body.eps[6]=null;
  return body;
};
for(const width of [1440,390])test(`a profit the report contradicts itself on is shown as filed, with the reason a tap away (${width}px)`,async({page})=>{
  await setup(page,{query:'&y=2026-09-30&u=mn',width,view:contradictedProfit});
  const issuer=page.getByTestId('issuer-page'),profit=tile(issuer,'Чистая прибыль');
  await expect(profit).toContainText('4 692');
  const why=profit.locator('em.mark').getByRole('button');
  await expect(why).toContainText('как в отчёте · не сходится');
  await why.click();
  await expect(page.getByRole('tooltip')).toContainText('прибыль до налога минус налог не равна чистой прибыли');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  // The table: each amount says it is not sound without relying on colour, by keyboard too.
  for(const [code,amount] of [['240','6 404'],['250','0'],['270','4 692']]){
    const cell=line2(issuer,code).locator('td').last().getByRole('button');
    await expect(cell).toHaveText(new RegExp(`^${amount.replace(' ','\\s')}≠$`));
    await expect(cell).toHaveAttribute('aria-label',/не сходятся/);
  }
  const cell=line2(issuer,'270').locator('td').last().getByRole('button');
  await cell.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tooltip')).toContainText('Сумма как в отчёте за 9 мес. 2026');
  await page.keyboard.press('Escape');
  await expect(issuer.getByTestId('filed-legend')).toContainText('≠');
  // The chart draws both bars, the profit's apart from the sound ones, and says why.
  const last=revenueChart(issuer).locator('g.col').last();
  await expect(last.locator('rect.v')).toHaveCount(2);
  await expect(last.locator('rect.asfiled')).toHaveCount(1);
  await expect(revenueChart(issuer).locator('rect.asfiled')).toHaveCount(1);
  await expect(revenueChart(issuer)).toContainText('Пунктир — сумма как в отчёте');
  // What is calculated from the profit stays without it.
  const eps=issuer.getByTestId('kpi-eps');
  await expect(eps.locator('b')).toHaveText('—');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'nothing scrolls sideways').toBe(true);
});

test('a profit the report contradicts itself on stops the flow and leaves the bridge at the lines before it',async({page})=>{
  await setup(page,{func:'PL',query:'&y=2026-09-30&u=mn',view:contradictedProfit});
  const issuer=page.getByTestId('issuer-page');
  await expect(issuer).toContainText('Поток не строится: в отчёте не сходятся строки «Прибыль до налога», «Чистая прибыль»');
  await expect(issuer).not.toContainText('есть убыток на одном из шагов');
  await issuer.getByRole('button',{name:'Посмотреть «Мост»'}).click();
  await expect(issuer.locator('.wr').last()).toContainText('Операционная прибыль');
  await expect(issuer).toContainText('В «Мост» не вошли строки, которые в отчёте не сходятся: «Прибыль до налога», «Чистая прибыль»');
});

test('a sound report carries no mark, and the marks read in Uzbek and English',async({page})=>{
  await setup(page);
  let issuer=page.getByTestId('issuer-page');
  await expect(revenueChart(issuer).locator('rect.v').first()).toBeAttached();
  await expect(issuer.locator('.asfiled')).toHaveCount(0);
  await expect(issuer.getByTestId('filed-legend')).toHaveCount(0);
  const view=body=>{refute(body,6,{F2240:6403.562,F2250:0,F2270:4691.715},'SOURCE_NET_PROFIT_MISMATCH');return body;};
  for(const language of ['uz','en']){
    await setup(page,{language,query:'&y=2026-09-30',view});
    issuer=page.getByTestId('issuer-page');
    await expect(issuer.getByTestId('filed-legend')).toBeVisible();
    expect(await issuer.getByTestId('filed-legend').innerText()).not.toMatch(/[А-Яа-яЁё]/);
    expect(await issuer.locator('.kpi em.mark').first().innerText()).not.toMatch(/[А-Яа-яЁё]/);
    expect(await line2(issuer,'270').locator('td').last().getByRole('button').getAttribute('aria-label')).not.toMatch(/[А-Яа-яЁё]/);
  }
});

// UZMK 9 мес. 2026 and JASM 2023: form 2 filed, only line 010 refuted. The
// page said «нет отчёта о прибылях — показан 2024»; laid here on ABKZ's
// nine months in the server's own shape (issuer_view._withheld, plFiled).
const withheldRevenue=body=>{
  refute(body,6,{F2010:5430335.106,F2020:-3847324.463,F2030:942389.976},'SOURCE_GROSS_PROFIT_MISMATCH');
  body.pl[6]={bridge:null,flow:{error:'withheld'},withheld:[{code:'F2010',form:'F2',line:'010',filed:5430335.106,reason:'SOURCE_GROSS_PROFIT_MISMATCH'}]};
  body.plFiled[6]=true;
  return body;
};
for(const width of [1440,390])test(`a period whose revenue is withheld keeps its own income statement and names the line, with no fallback year (${width}px)`,async({page})=>{
  await setup(page,{func:'PL',query:'&y=2026-09-30',width,view:withheldRevenue});
  const issuer=page.getByTestId('issuer-page');
  await expect(issuer.getByTestId('pl-withheld')).toBeVisible();
  await expect(issuer.getByTestId('pl-withheld')).toContainText('Выручка (стр. 010) показана как в отчёте: 5 430 млрд сум — выручка минус себестоимость не равна валовой прибыли');
  await expect(issuer.getByTestId('pl-withheld')).toContainText('9 мес. 2026');
  await expect(issuer.getByText(/нет отчёта о прибылях/)).toHaveCount(0);
  await expect(issuer.locator('.gnote')).toHaveCount(0);
});

test('«Обзор» of a period whose revenue is withheld stays on it and draws its amounts as filed',async({page})=>{
  // «Обзор» shows the same period, says which line is missing and falls back to nothing.
  await setup(page,{func:'SUM',query:'&y=2026-09-30',view:withheldRevenue});
  const issuer=page.getByTestId('issuer-page');
  await expect(issuer.locator('.ctx .per')).toContainText('январь–сентябрь 2026');
  await expect(issuer.getByText(/нет отчёта о прибылях/)).toHaveCount(0);
  await expect(issuer.getByTestId('kpi-withheld')).toContainText('Выручка (стр. 010) показана как в отчёте');
  // The amounts the report files are on the page, each marked: tile, table and chart.
  await expect(tile(issuer,'Выручка')).toContainText('5 430');
  await expect(tile(issuer,'Выручка').locator('em.mark')).toContainText('не сходится');
  for(const [line,amount] of [['010','5 430'],['020','−3 847'],['030','942']])
    await expect(line2(issuer,line).locator('td').last().getByRole('button')).toContainText(amount);
  await expect(revenueChart(issuer).locator('g.col')).toHaveCount(7);
  await expect(revenueChart(issuer).locator('g.col').last().locator('rect.asfiled')).toHaveCount(1);
  await expect(issuer.locator('.chead .meta')).toContainText('последний отчёт: 9 мес. 2026');
});

// ── lines a check refused: drawn as filed and marked, not left blank (December 2026) ──
// Laid on the real answers in the server's own shape (issuer_view.lines_as_filed).
const refuse=(body,code,i,reason,hide=false)=>{
  const row=body.lines[code]||=body.grid.keys.map(()=>null),v=row[i];row[i]=null;if(body.checked&&code in body.checked[i])body.checked[i][code]=null;
  (body.asFiled[code]||=body.grid.keys.map(()=>null))[i]={v:hide?null:v,reason};return v;
};
const statement=issuer=>issuer.locator('table[data-own-export]');
const cellOf=(issuer,label,column)=>statement(issuer).locator('tbody tr').filter({hasText:label}).first().locator('td').nth(column);
const noSideways=async page=>expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'nothing scrolls sideways').toBe(true);
/** The mark of a cell opens its words on a tap. */
async function says(page,cell,text){
  const sign=cell.locator('button.why');
  await expect(sign).toHaveCount(1);
  await readsWhole(page,sign);
  await expect(sign).toHaveAttribute('title',text);
}

for(const width of [1440,390])test(`an enterprise's refused lines stand as filed in the tiles, the chart and the table, marked (${width}px)`,async({page})=>{
  // UZMK 9 мес. 2026 (lines 010, 020, 030) and QZSM (240, 250, 270) printed dashes.
  const filed={};
  const view=body=>{
    for(const code of ['F2010','F2020','F2030'])filed[code]=refuse(body,code,6,'SOURCE_GROSS_PROFIT_MISMATCH');
    for(const code of ['F2240','F2270'])filed[code]=refuse(body,code,6,'SOURCE_NET_PROFIT_MISMATCH');
    refuse(body,'F1140',6,'CONFLICTING_SOURCE_VALUES',true);
    body.pl[6]={bridge:null,flow:{error:'withheld'},withheld:[{code:'F2010',form:'F2',line:'010',filed:filed.F2010,reason:'SOURCE_GROSS_PROFIT_MISMATCH'}]};
    body.eps[6]=null;
    return body;
  };
  await setup(page,{func:'SUM',query:'&y=2026-09-30&u=mn',width,view});
  const issuer=page.getByTestId('issuer-page'),printed=v=>Math.round(Math.abs(v)).toLocaleString('ru-RU').replace(/\s/g,'\u00a0');
  for(const [label,code] of [['Выручка','F2010'],['Чистая прибыль','F2270']]){
    await expect(tile(issuer,label).locator('b')).toContainText(printed(filed[code]));
    await expect(tile(issuer,label).locator('em.mark')).toContainText('как в отчёте · не сходится');
  }
  await says(page,tile(issuer,'Выручка'),/выручка минус себестоимость не равна валовой прибыли/);
  // The period stays on the chart, with a line that says its sums are in doubt.
  await expect(revenueChart(issuer)).toContainText('Пунктир — сумма как в отчёте, строки не сходятся');
  await expect(revenueChart(issuer).locator('rect.asfiled')).toHaveCount(2);
  await expect(issuer.getByTestId('kpi-withheld')).toContainText('показана как в отчёте');
  await expect(issuer.getByTestId('kpi-withheld')).not.toContainText('не показана');
  for(const [label,code] of [['Чистая выручка от реализации','F2010'],['Себестоимость реализованной продукции','F2020'],['Валовая прибыль','F2030'],['Прибыль до налогообложения','F2240']]){
    const cell=cellOf(issuer,label,8);
    await expect(cell).toContainText(printed(filed[code]));
    await expect(cell.locator('button.asfiled')).toHaveCount(1);
  }
  await expect(cellOf(issuer,'Себестоимость реализованной продукции',8)).toHaveClass(/neg/);
  await says(page,cellOf(issuer,'Прибыль до налогообложения',8),/прибыль до налога минус налог не равна чистой прибыли/);
  // A dash with its own reason, not «этой строки нет».
  await expect(cellOf(issuer,'Запасы',8)).toHaveText('—');
  await says(page,cellOf(issuer,'Запасы',8),/называют разные суммы/);
  await expect(issuer.getByTestId('filed-legend')).toBeVisible();
  // Nothing that adds up is marked.
  await expect(cellOf(issuer,'Чистая выручка от реализации',7).locator('button')).toHaveCount(0);
  await noSideways(page);
});

// UZMK 9 мес. 2026: line 020 repeated the cost of a year before and is corrected (config/reviewed_line_fixes.json).
for(const [width,language,theme] of [[1440,'ru','dark'],[1440,'en','light'],[390,'uz','dark'],[390,'ru','light']])
  test(`a corrected line is a figure of its own, with what the report says a tap away (${language}, ${theme}, ${width}px)`,async({page})=>{
    const w=ru=>language==='ru'?ru:DICT[ru][language==='uz'?0:1],loc={ru:'ru-RU',uz:'uz-UZ',en:'en-US'}[language],digits=v=>Math.round(Math.abs(v)).toLocaleString(loc).replace(/\s/g,'\u00a0');
    const cost=-4487945.129,filed=-3847324.463,view=body=>{
      body.lines.F2010[6]=5430335.106;body.lines.F2020[6]=cost;body.lines.F2030[6]=942389.976;
      body.corrected={F2020:body.grid.keys.map((_,i)=>i===6?{filed,reason:'PRIOR_YEAR_COST'}:null)};return body;};
    await setup(page,{func:'PL',query:'&y=2026-09-30&u=mn',width,language,theme,view});
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    const issuer=page.getByTestId('issuer-page'),cell=line2(issuer,'020').locator('td').last(),sign=cell.locator('button.why.fixed');
    await expect(cell).toContainText(digits(cost));
    await expect(cell).toHaveClass(/neg/);
    await expect(sign).toHaveCount(1);
    await expect(sign.locator('i')).toHaveText('*');
    await readsWhole(page,sign);
    const words=await sign.getAttribute('title');
    expect(words).toContain(digits(filed));
    if(language==='ru')expect(words).toContain('сумма за прошлый год');else expect(words).not.toMatch(/[А-Яа-яЁё]/);
    // It adds up now: nothing of the period is «as reported, does not add up».
    for(const code of ['010','020','030'])await expect(line2(issuer,code).locator('td').last()).not.toContainText('≠');
    await expect(issuer.getByTestId('filed-legend')).toHaveCount(0);
    await expect(issuer.locator('button.fixed')).toHaveCount(1);
    const legend=issuer.getByTestId('fixed-legend');
    await expect(legend).toContainText(w('сумма исправлена: в отчёте компании указана другая'));
    await noSideways(page);
  });

for(const width of [1440,390])
  test(`words opened while the page is still coming in stand on the screen (${width}px)`,async({page})=>{
    // January 2027: a page that came in with a transform was the frame of the words, and a quick tap put them off the screen.
    await page.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>document.head.append(Object.assign(document.createElement('style'),{textContent:'.content > *{animation-duration:60s!important}'}))));
    await setup(page,{func:'PL',query:'&y=2026-09-30&u=mn',width,view:body=>{refuse(body,'F2010',6,'SOURCE_GROSS_PROFIT_MISMATCH');return body;}});
    const signs=statement(page.getByTestId('issuer-page')).locator('button.asfiled');
    await expect(signs.first()).toBeVisible();
    expect(await page.locator('.catalog-shell').evaluate(el=>el.getAnimations().length),'it is still coming in').toBeGreaterThan(0);
    await readsWhole(page,signs);
  });

test('a quarter struck from a corrected total says so, and the file marks it',async({page})=>{
  const q=structuredClone(payloads.quarters.UZS.CBSK),i=q.keys.length-1;
  q.lines.F2020[i]=-1866854.479;q.corrected={F2020:q.keys.map((_,k)=>k===i?{filed:-1226233.813,reason:'PRIOR_YEAR_COST',calc:true}:null)};
  await setup(page,{ticker:'CBSK',func:'PL',query:'&u=mn'});
  await page.route(url=>url.pathname==='/api/catalog/issuer/CBSK/quarters',route=>route.fulfill({json:q}));
  const issuer=page.getByTestId('issuer-page');
  await issuer.getByRole('group',{name:'Периодичность'}).getByRole('button',{name:'Кварталы'}).click();
  await expect(statement(issuer).locator('thead th').last()).toHaveText('3 кв. 2026');
  await says(page,line2(issuer,'020').locator('td').last(),/по суммам из отчётов вышло бы −1\s226\s234 млн сум/);
  const [file]=await Promise.all([page.waitForEvent('download'),(async()=>{await issuer.getByRole('button',{name:'Скачать ▾'}).click();await issuer.getByRole('menuitem',{name:'Excel (XLSX)'}).click();})()]);
  const {values}=readWorkbook(await readDownloadBytes(file));
  expect(values.find(r=>r[0]==='Себестоимость реализованной продукции').at(-1)).toBeCloseTo(-1866854.479,2);
  expect(values.flat().filter(x=>typeof x==='string').join(' ')).toContain('сумма исправлена');
});

for(const theme of ['light','dark'])for(const [ticker,code,reason] of [['ABKZ','F2010','SOURCE_GROSS_PROFIT_MISMATCH'],['HMKB','NP','LINE_CHECK_FAILED']])
  test(`the header names the newest report on every tab though its own totals are refused (${ticker}, ${theme})`,async({page})=>{
    // The header read the revenue, or a bank's profit, among the sound lines and said «последний отчёт: 2025».
    await setup(page,{ticker,theme,query:'&y=2026-09-30',view:body=>{
      refuse(body,code,6,reason);
      if(code==='F2010')body.pl[6]={bridge:null,flow:{error:'withheld'},withheld:[{code,form:'F2',line:'010',filed:body.asFiled[code][6].v,reason}]};
      return body;
    }});
    const issuer=page.getByTestId('issuer-page'),tabs=issuer.locator('.tabs').getByRole('tab');
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    await expect(tabs.first()).toBeVisible();
    for(let k=0,n=await tabs.count();k<n;k++){
      await tabs.nth(k).click();
      await expect(tabs.nth(k)).toHaveAttribute('aria-selected','true');
      await expect(issuer.locator('.chead .meta')).toContainText('последний отчёт: 9 мес. 2026');
    }
  });

for(const [width,language] of [[1440,'ru'],[390,'en']])test(`a bank's refused lines stand as filed, marked, and its total income stays unstruck (${language}, ${width}px)`,async({page})=>{
  // MCBA 9 мес. 2026, line 4е; AGBA 2021, one amount on lines 19 and 21.
  const view=body=>{
    const filed=refuse(body,'NI',6,'LINE_CHECK_FAILED');body.checked[6].FX=null;
    refuse(body,'DUE',5,'LINES_COPIED');refuse(body,'CASH',5,'UNFILLED_BANK_LINE',true);
    body.pl[6]={bridge:null,flow:{error:'withheld'},withheld:[{code:'NI',form:'BANK_PL',line:'4е',filed:null,reason:'LINE_CHECK_FAILED'}]};
    view.filed=filed;return body;
  };
  await setup(page,{ticker:'HMKB',func:'PL',query:'&u=mn',width,language,view});
  const issuer=page.getByTestId('issuer-page'),w=ru=>language==='ru'?ru:DICT[ru][1],loc=language==='ru'?'ru-RU':'en-US';
  const cell=cellOf(issuer,w('Непроцентные доходы'),8);
  await expect(cell).toContainText(Math.round(view.filed).toLocaleString(loc).replace(/\s/g,'\u00a0'));
  await says(page,cell,language==='ru'?/строка не равна сумме своих строк/:/does not equal the sum of its own lines/);
  await expect(issuer.getByTestId('pl-withheld')).toContainText(language==='ru'?'(стр. 4е) показаны как в отчёте':'is shown as reported');
  await noSideways(page);
  await issuer.getByRole('tab',{name:new RegExp('^'+w('Баланс')+'$')}).first().click();
  await expect(cellOf(issuer,w('Средства других банков'),7).locator('button.asfiled')).toHaveCount(1);
  await expect(cellOf(issuer,w('Касса'),7)).toHaveText('—');
  await says(page,cellOf(issuer,w('Касса'),7),language==='ru'?/ноль вместо суммы/:/zero here instead/);
  if(language==='en')for(const title of await statement(issuer).locator('[title]').evaluateAll(els=>els.map(e=>e.title)))expect(title).not.toMatch(/[А-Яа-яЁё]/);
  await noSideways(page);
});

test('an insurer\'s refused total stands as filed, and its struck liabilities say what stopped them',async({page})=>{
  const view=body=>{refuse(body,'F1400',5,'SOURCE_INSURANCE_BALANCE_MISMATCH');refuse(body,'F1770',5,'PART_REFUSED',true);return body;};
  await setup(page,{ticker:'UZAS',func:'BS',view});
  const issuer=page.getByTestId('issuer-page'),heads=statement(issuer).locator('thead th');
  await expect(heads.filter({hasText:/^2025$/})).toBeVisible(); // the headings are read once, so only when they are there
  const at=(await heads.allTextContents()).indexOf('2025');
  expect(at).toBeGreaterThan(0);
  await says(page,cellOf(issuer,'Всего активов',at),/активы не равны капиталу, страховым резервам и обязательствам/);
  await expect(cellOf(issuer,'Всего обязательств',at)).toHaveText('—');
  await says(page,cellOf(issuer,'Всего обязательств',at),/считается по другим строкам/);
});

test('the words of a mark stay with it when the page above it grows without a scroll',async({page})=>{
  await setup(page,{ticker:'UZAS',func:'BS',view:body=>{refuse(body,'F1400',5,'SOURCE_INSURANCE_BALANCE_MISMATCH');return body;}});
  const sign=statement(page.getByTestId('issuer-page')).locator('button.asfiled').first(),words=page.locator('.dqpop');
  await expect(sign).toBeVisible();
  // Opened well inside the screen: pushed off its edge the words rightly close, and a click that has to
  // retry while the rows still come in scrolls the sign to that edge.
  await expect(async()=>{
    if(await sign.getAttribute('aria-expanded')==='true')await sign.press('Escape');
    await sign.evaluate(el=>el.scrollIntoView({block:'center',inline:'end'}));
    await sign.click({timeout:1000});
    await expect(sign).toHaveAttribute('aria-expanded','true',{timeout:500});
    const {y}=await sign.boundingBox();expect(y).toBeGreaterThan(300);expect(y).toBeLessThan(700);
  }).toPass({timeout:15000});
  const apart=async()=>{const s=await sign.boundingBox(),w=await words.boundingBox();return Math.min(Math.abs(w.y-s.y-s.height),Math.abs(s.y-w.y-w.height));};
  await expect.poll(apart).toBeLessThan(12);
  const before=(await sign.boundingBox()).y;
  // A card that arrives late: no scroll and no resize of the window tells of it.
  await page.evaluate(()=>{document.documentElement.style.overflowAnchor='none';const late=document.createElement('div');late.style.height='60px';document.querySelector('.uzc').prepend(late);});
  await expect.poll(async()=>(await sign.boundingBox()).y-before).toBeGreaterThan(40);
  await expect(words).toHaveCount(1);
  await expect.poll(apart).toBeLessThan(12);
});

for(const width of [1440,390])test(`«Кварталы»: a quarter struck from a refused total is drawn marked, and goes to the file (${width}px)`,async({page})=>{
  const q=structuredClone(payloads.quarters.UZS.CBSK),i=q.keys.length-1,filed=q.lines.F2030[i];
  q.lines.F2030[i]=null;q.asFiled={F2030:q.keys.map((_,k)=>k===i?{v:filed,reason:'SOURCE_GROSS_PROFIT_MISMATCH',calc:true}:null)};
  await setup(page,{ticker:'CBSK',func:'PL',query:'&u=mn',width});
  await page.route(url=>url.pathname==='/api/catalog/issuer/CBSK/quarters',route=>route.fulfill({json:q}));
  const issuer=page.getByTestId('issuer-page');
  await issuer.getByRole('group',{name:'Периодичность'}).getByRole('button',{name:'Кварталы'}).click();
  await expect(statement(issuer).locator('thead th').last()).toHaveText('3 кв. 2026');
  const cell=statement(issuer).locator('tbody tr').filter({hasText:'Валовая прибыль'}).locator('td').last();
  await says(page,cell,/Разница двух отчётов/);
  await noSideways(page);
  if(width<700)return;
  const [book]=await Promise.all([page.waitForEvent('download'),(async()=>{await issuer.getByRole('button',{name:'Скачать ▾'}).click();await issuer.getByRole('menuitem',{name:'Excel (XLSX)'}).click();})()]);
  const {rows,values}=readWorkbook(await readDownloadBytes(book)),row=values.findIndex(r=>r[0]==='Валовая прибыль');
  expect(values[row].at(-1)).toBeCloseTo(filed,5);
  expect(rows[row].at(-1).fill,'highlighted').not.toBe(rows[row].at(-2).fill);
  expect(values.flat().filter(x=>typeof x==='string').join(' ')).toContain('как в отчёте');
});

test('the list of every issuer is read by its own tab only, and that tab waits for no peers',async({page})=>{
  const calls={},list='/api/admin/catalog/issuer-registry',compare='/api/catalog/issuer/ABKZ/compare';
  await setup(page,{calls});
  const issuer=page.getByTestId('issuer-page');
  await issuer.getByRole('tab',{name:/^Качество данных/}).click();
  await expect(issuer.locator('.dqr tbody tr')).toHaveCount(5);
  await expect(issuer.locator('.dqr tbody tr').filter({hasText:'CBSK'})).toContainText('строительство',{ignoreCase:true});
  expect(calls[list]).toBe(1);
  expect(calls[compare]||0,'the data check compares nobody; the plain comparison may be read ahead').toBeLessThanOrEqual(1);
  await issuer.getByRole('tab',{name:'Коэффициенты'}).click();
  await expect.poll(()=>calls[compare]||0).toBe(2);
  expect(calls[list]).toBe(1);
});

test('a quality list that failed says so and is asked for again',async({page})=>{
  await setup(page);
  let failing=true;
  await page.route('**/api/admin/catalog/issuer-registry',route=>failing?route.fulfill({status:500,json:{detail:'x'}}):route.fallback());
  const issuer=page.getByTestId('issuer-page');
  await issuer.getByRole('tab',{name:/^Качество данных/}).click();
  const alert=issuer.getByRole('alert').filter({hasText:'Не удалось загрузить реестр расхождений'});
  await expect(alert).toBeVisible();
  failing=false;
  await alert.getByRole('button',{name:'Повторить'}).click();
  await expect(issuer.locator('.dqr tbody tr')).toHaveCount(5);
});

test('a slow valuation reaches the slow-screen journal, a quick one does not',async({page})=>{
  // From 19 to 22 December «Оценка» took up to a minute and the journal had no line of it.
  await setup(page);
  const events=[];
  await page.route('**/api/terminal/events',route=>{events.push(...route.request().postDataJSON().events);return route.fulfill({status:204,body:''});});
  let wait=6500;
  await page.route('**/api/admin/terminal/valuation/**',async route=>{
    await new Promise(r=>setTimeout(r,wait));
    return route.fulfill({json:{ok:true,summary:{},models:{},current_price:null}});
  });
  const issuer=page.getByTestId('issuer-page');
  await issuer.getByRole('tab',{name:'Оценка',exact:true}).click();
  await expect(issuer.getByText('Считаем оценку…')).toBeVisible();
  await page.waitForTimeout(3000);
  await expect(issuer.getByText('Дольше обычного'),'a late answer is not blamed on the server at once').toHaveCount(0);
  await expect(issuer.getByText('Дольше обычного')).toBeVisible();
  await expect.poll(()=>events.filter(e=>e.event==='screen_slow'&&e.function==='FV').length,{timeout:9000}).toBe(1);
  expect(events.find(e=>e.event==='screen_slow')).toMatchObject({ticker:'ABKZ',standard:'NSBU'});
  wait=0;
  await setup(page,{ticker:'CBSK',func:'FV'});
  await expect(issuer.getByText('Считаем оценку…')).toHaveCount(0);
  await page.waitForTimeout(2300);
  expect(events.filter(e=>e.event==='screen_slow'&&e.function==='FV')).toHaveLength(1);
});

// Acceptance of 25.12.2026, В.1: the pinned card, the counting tiles, growing bars and rows in turn.

/** What `read()` gave on every frame for `ms`, from the moment the page is asked for. */
async function framesOf(page,read,ms){
  await page.addInitScript(([source,ms])=>{
    const read=new Function(`return (${source})()`),seen=window.seen_=[];let from=0;
    const tick=()=>{const now=read();if(now!=null){from||=performance.now();seen.push(now);}if(!from||performance.now()-from<ms)requestAnimationFrame(tick);};
    requestAnimationFrame(tick);
  },[read.toString(),ms]);
}
const allFrames=async(page,ms)=>{await page.waitForTimeout(ms+300);return page.evaluate(()=>window.seen_);};
const near=(a,b,by=2)=>expect(Math.abs(a-b),`${a} is not ${b}`).toBeLessThanOrEqual(by);

test('eight figures count up from zero while their tiles rise in turn, once for a company',async({page})=>{
  await framesOf(page,()=>{const tiles=[...document.querySelectorAll('.kpis-8 .rise-tile')];
    return tiles.length?{texts:tiles.map(x=>x.querySelector('.count-up').textContent),seen:tiles.map(x=>Number(getComputedStyle(x).opacity))}:null;},2000);
  await setup(page,{ticker:'HMKB'});
  const frames=await allFrames(page,2000),last=frames.at(-1);
  expect(last.texts).toHaveLength(8);
  const value=text=>Number(text.replace(/[^\d,−-]/g,'').replace('−','-').replace(',','.'));
  last.texts.forEach((text,i)=>{
    const run=frames.map(f=>Math.abs(value(f.texts[i])));
    expect(run[0],`${text} starts near zero`).toBeLessThan(Math.abs(value(text))*.35);
    expect(run.every((v,k)=>!k||v>=run[k-1])).toBe(true);
    expect(new Set(run).size).toBeGreaterThan(4);
  });
  // The last tile comes after the first.
  const shown=i=>frames.findIndex(f=>f.seen[i]>.5);
  expect(shown(7)).toBeGreaterThan(shown(0));
  expect(last.seen.every(x=>x===1)).toBe(true);
  // Another year prints its own figures at once.
  const tile=page.locator('.kpis-8 .count-up').first();
  await page.getByRole('group',{name:'Год'}).getByRole('button',{name:'2024',exact:true}).click();
  const after=await tile.textContent();
  await page.waitForTimeout(300);
  await expect(tile).toHaveText(after);
});

test('bars grow from the foot by year, and statement rows come in groups with their lines drawn',async({page})=>{
  await framesOf(page,()=>{const bars=[...document.querySelectorAll('.chart')].at(0)?.querySelectorAll('.col .grow-bar');
    return bars?.length?[...bars].map(b=>({h:b.getBoundingClientRect().height,foot:b.getBoundingClientRect().bottom-b.closest('svg').getBoundingClientRect().bottom})):null;},1700);
  await setup(page,{ticker:'HMKB'});
  const frames=await allFrames(page,1700),last=frames.at(-1),n=last.length;
  const grown=i=>frames.findIndex(f=>f[i]?.h>last[i].h*.8);
  expect(frames[0][n-1].h).toBeLessThan(last[n-1].h*.2);
  expect(grown(n-1)).toBeGreaterThan(grown(0));
  frames.forEach(f=>near(f[0].foot,last[0].foot,1));

  await page.getByRole('tab',{name:'Прибыль и убыток',exact:true}).click();
  const table=page.locator('.stm table').last();
  await expect(table.locator('tbody').first()).toBeAttached();
  // Not yet on the screen: whole, waiting for the reader.
  await page.evaluate(()=>{
    const seen=window.rows_=[],from=performance.now();
    const tick=()=>{const body=[...document.querySelectorAll('.stm table')].at(-1).tBodies[0],rows=[...body.querySelectorAll('.rise-row')];
      seen.push(rows.slice(0,3).map(r=>Number(getComputedStyle(r).opacity)).concat(getComputedStyle(rows[0].querySelector('.spk')||rows[0]).clipPath,
        [rows.slice(0,3).map(r=>r.getAnimations()[0]?.effect.getTiming().delay??null)]));
      if(performance.now()-from<2600)requestAnimationFrame(tick);};
    document.querySelectorAll('.stm')[document.querySelectorAll('.stm').length-1].scrollIntoView();requestAnimationFrame(tick);
  });
  await page.waitForTimeout(2800);
  const rows=await page.evaluate(()=>window.rows_),at=i=>rows.findIndex(r=>r[i]<.5);
  expect(at(0)).toBeGreaterThanOrEqual(0);
  // Each row sets off after the one above it and is never ahead of it. Read from the animations and
  // from every frame: a busy computer can draw the whole 140 ms between the first and third in one frame.
  const [first,second,third]=rows.map(r=>r[4]).find(delays=>delays.every(d=>d!==null));
  expect(second).toBeGreaterThan(first);expect(third).toBeGreaterThan(second);
  const moving=rows.slice(at(0));
  expect(moving.filter(r=>r[1]>r[0]+.001||r[2]>r[1]+.001)).toEqual([]);
  expect(new Set(rows.map(r=>r[3])).size).toBeGreaterThan(5);
  expect(rows.at(-1).slice(0,3)).toEqual([1,1,1]);
  await expect(page.locator('.stm [data-arrive]')).toHaveCount(0);
});

for(const theme of ['dark','light'])test(`the company card stays under the header and folds after 120px, ${theme}`,async({page})=>{
  await setup(page,{ticker:'ABKZ'});
  await page.evaluate(theme=>{localStorage.setItem('uz_stock_analyzer_theme',theme);document.documentElement.dataset.theme=theme;},theme);
  const card=page.locator('.chead-card'),name=card.getByRole('heading',{level:2}),size=()=>name.evaluate(x=>parseFloat(getComputedStyle(x).fontSize));
  await expect.poll(async()=>(await card.boundingBox()).height).toBe(76);
  expect(await size()).toBe(20);
  // The page's own entrance moves it by a few pixels; the measure starts from rest.
  await page.locator('main.content').evaluate(el=>Promise.all(el.getAnimations({subtree:true}).filter(run=>run.animationName==='content-fade-in').map(run=>run.finished.catch(()=>{}))));
  const tabsAt=()=>page.locator('.uzc .tabs').evaluate(x=>x.getBoundingClientRect().top+scrollY),before=await tabsAt();
  await page.evaluate(()=>scrollTo(0,120));await page.waitForTimeout(550);
  expect((await card.boundingBox()).height).toBe(76);
  await page.evaluate(()=>scrollTo(0,500));
  await expect.poll(async()=>(await card.boundingBox()).height).toBe(40);
  await expect.poll(size).toBe(14);
  await expect(card.locator('.meta')).toBeHidden();
  await expect.poll(async()=>(await card.boundingBox()).y).toBe(54);
  expect(await tabsAt()).toBe(before);
  for(const button of await card.getByRole('button').all()){const box=await button.boundingBox();expect(box.y).toBeGreaterThanOrEqual(54);expect(box.y+box.height).toBeLessThanOrEqual(94);}
  await page.evaluate(()=>scrollTo(0,0));
  await expect.poll(async()=>(await card.boundingBox()).height).toBe(76);
  await expect(card.locator('.meta')).toBeVisible();
});

test('with less motion the figures, bars and rows are simply there',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await framesOf(page,()=>document.querySelector('.kpis-8 .count-up')?.textContent??null,500);
  await setup(page,{ticker:'HMKB'});
  expect(new Set(await allFrames(page,500)).size).toBe(1);
  await expect(page.locator('[data-arrive]')).toHaveCount(0);
});

// ТЗ §5.3: a reader sees one status with its reasons; the auditor's tables are not even asked for.
for(const [language,i,width] of [['ru',-1,1440],['uz',0,390],['en',1,390]])
  test(`a reader gets one status and none of the auditor's tables, in ${language} at ${width}px`,async({page})=>{
    const calls={},tr=ru=>i<0?ru:DICT[ru][i];
    await setup(page,{ticker:'CBSK',func:'DQ',language,width,admin:false,calls,told:{status:'note',year:2021,reasons:[{kind:'balance',period:'2021A'},{kind:'scale',period:'2021A'}]}});
    const issuer=page.getByTestId('issuer-page'),card=issuer.getByTestId('data-check');
    await expect(card.locator('.dqs')).toHaveText(tr('Есть пометка за {y} год').replace('{y}','2021'));
    await expect(card.locator('.dql li')).toHaveCount(2);
    await expect(card).toContainText('11:00');
    for(const heading of ['Аудитор сайта','Где именно расходится','Ошибки в отчётах эмитента','Реестр расхождений'])await expect(issuer.getByRole('heading',{name:tr(heading)})).toHaveCount(0);
    await expect(issuer.locator('.tabc-root')).not.toContainText(/✕|≠|блокирующ|ошибка эмитента|снято аудитом/i);
    expect(Object.keys(calls).filter(p=>p.startsWith('/api/admin/')&&!p.includes('valuation'))).toEqual([]);
    if(i>=0)expect(await card.innerText()).not.toMatch(/[А-Яа-яЁё]/);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  });

test('until the warnings are on, a company that would get one shows no status, and none is denied',async({page})=>{
  await setup(page,{ticker:'CBSK',func:'DQ',admin:false,told:{status:null}});
  const card=page.getByTestId('data-check');
  await expect(card).toContainText('последняя проверка 18 дек. 2026, 11:00');
  await expect(card.locator('.dqs')).toHaveCount(0);
  await expect(card).not.toContainText(/расхожд|предупрежд/i);
});

// ТЗ §5.2–5.3, the owner's switch on: the last sound year in place of a refused figure, ⚠ in place of ≠.
const lastSoundYear=body=>{
  const i=body.grid.ytd;
  refute(body,i,{E:266000},'SOURCE_BALANCE_MISMATCH');
  body.hist[i].roe=null;
  body.twelve.metrics.roe={value:30,status:'sound_year',marks:['sound_year'],refuted:'balance',about:'equity',instead:body.twelve.end,period:{kind:'last_year',year:2025,end:'2025-12-31'}};
  return body;
};
for(const [language,width,note,why] of [['ru',1440,'⚠ за 2025 год','Это цифра за 2025 год. За 9 месяцев 2026 в отчёте не сходится капитал, поэтому свежую посчитать нельзя'],
  ['uz',390,'⚠ 2025-yil uchun','Bu 2025-yil raqami'],['en',390,'⚠ for 2025','This is the figure for 2025']])
  test(`with the warnings on a refused figure is the last sound year's, named (${language}, ${width}px)`,async({page})=>{
    await setup(page,{ticker:'HMKB',language,width,admin:false,warnings:true,view:lastSoundYear});
    const issuer=page.getByTestId('issuer-page'),roe=issuer.locator('.kpi[data-metric="roe"]');
    await expect(roe.locator('b')).toContainText('30');
    await expect(roe.locator('em')).toHaveText([note]);
    await roe.getByRole('button').click();
    await expect(page.getByRole('tooltip')).toContainText(why);
    await page.keyboard.press('Escape');
    await expect(issuer).not.toContainText('≠');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  });

test('with the warnings on an amount shown as filed carries the warning sign',async({page})=>{
  await setup(page,{query:'&y=2026-09-30&u=mn',warnings:true,view:contradictedProfit});
  const issuer=page.getByTestId('issuer-page');
  await expect(line2(issuer,'270').locator('td').last().getByRole('button')).toHaveText(/^4\s692⚠$/);
  await expect(issuer.getByTestId('filed-legend')).toContainText('⚠');
  await expect(issuer).not.toContainText('≠');
});

test('with the warnings on a corrected line keeps its own sign beside a doubted one',async({page})=>{
  await setup(page,{func:'PL',query:'&y=2026-09-30&u=mn',warnings:true,view:body=>{
    contradictedProfit(body);body.corrected={F2020:body.grid.keys.map((_,i)=>i===6?{filed:-3847324.463,reason:'PRIOR_YEAR_COST'}:null)};return body;}});
  const issuer=page.getByTestId('issuer-page');
  await expect(line2(issuer,'270').locator('td').last().locator('button.asfiled i')).toHaveText('⚠');
  await expect(line2(issuer,'020').locator('td').last().locator('button.fixed i')).toHaveText('*');
  await expect(issuer.getByTestId('filed-legend')).toHaveText(/^⚠ /);
  await expect(issuer.getByTestId('fixed-legend')).toHaveText(/^\* сумма исправлена/);
});

// OCBK: ROE stood «⚠ за 2025 год» and seven ratios of the same balance «—» (server.metrics.checked.day_ratios).
const BALANCE_RATIOS=['er','ldr','dsh','tdsh','liq','iea','res'];
const lastSoundBalance=body=>{
  lastSoundYear(body);
  const i=body.grid.ytd,year=body.grid.keys.indexOf('2025');
  for(const k of [...BALANCE_RATIOS,'de']){
    const value=k==='de'?body.de[year]:body.hist[year][k];
    if(k==='de')body.de[i]=null;else body.hist[i][k]=null;
    body.twelve.metrics[k]={...body.twelve.metrics.roe,value,...(['er','de'].includes(k)?{}:{about:undefined})};
  }
  return body;
};
for(const [width,theme] of [[1440,'dark'],[390,'light']])
  test(`no balance ratio of a refused report is a dash while a sound year has it (${width}px, ${theme})`,async({page})=>{
    await setup(page,{ticker:'HMKB',func:'RAT',width,theme,admin:false,warnings:true,view:lastSoundBalance});
    const table=page.locator('table.mx');
    for(const name of ['Капитал к активам','Кредиты к депозитам','Депозиты в фондировании','Срочные депозиты','Ликвидные активы','Процентные активы','Резервы к кредитам']){
      const cell=table.locator('tbody tr').filter({has:page.locator('td:first-child',{hasText:name})}).first().locator('td.c').last();
      await expect(cell,name).toHaveText(/\d.*⚠ за 2025 год$/);
    }
    await page.goto('/catalog?t=HMKB&f=SUM');
    const debt=page.getByTestId('kpi-de');
    await expect(debt.locator('b')).toHaveText(/\d×$/);
    await expect(debt.locator('em')).toHaveText(['⚠ за 2025 год']);
  });

// Tapped on a phone, a ⚠ figure was explained a thousand pixels lower, under the whole table.
for(const [language,width,theme,why] of [['ru',390,'light','Это цифра за 2025 год. За 9 месяцев 2026 в отчёте не сходится капитал'],['uz',390,'dark','Bu 2025-yil raqami'],['en',1440,'dark','This is the figure for 2025']])
  test(`a tapped figure of the ratios table is explained beside it (${language}, ${width}px)`,async({page})=>{
    await setup(page,{ticker:'HMKB',func:'RAT',language,width,theme,admin:false,warnings:true,view:lastSoundBalance});
    const cell=page.locator('table.mx tbody tr').filter({has:page.locator('td:first-child',{hasText:/^ROE/})}).first().locator('button.cellb').last();
    await readsWhole(page,cell);
    await expect(page.locator('.dqpop')).toHaveCount(0);
    await cell.evaluate(el=>el.scrollIntoView({block:'center',inline:'end'}));
    await cell.click();
    const words=page.getByRole('tooltip'),box=await cell.boundingBox();
    await expect(words).toContainText(why);
    const said=await words.boundingBox();
    expect(Math.min(Math.abs(said.y-box.y-box.height),Math.abs(box.y-said.y-said.height)),'beside the figure').toBeLessThan(24);
    // The tapped row's pinned name covers the figures scrolled under it.
    expect(await cell.evaluate(el=>{const ctx=document.createElement('canvas').getContext('2d');ctx.fillStyle=getComputedStyle(el.closest('tr').cells[0]).backgroundColor;ctx.fillRect(0,0,1,1);return ctx.getImageData(0,0,1,1).data[3];})).toBe(255);
    // The fuller card under the table is still there for whoever scrolls to it.
    await expect(page.getByTestId('why-card')).toContainText(why);
    await cell.click();
    await expect(words).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  });

test('the ratios table shows the last sound year with its note and ranks nothing by it',async({page})=>{
  await setup(page,{ticker:'HMKB',func:'RAT',warnings:true,view:lastSoundYear});
  const row=page.locator('table.mx tbody tr').filter({has:page.locator('td:first-child',{hasText:/^ROE/})}).first();
  await expect(row).toContainText('⚠ за 2025 год');
  await expect(row.getByRole('button',{name:/за 2025 год: 30/})).toBeVisible();
});

// The coefficients of each type of company (server/catalog/coefficients.py).
const ratioRow=(page,name)=>page.locator('table.mx tbody tr').filter({has:page.locator('td:first-child',{hasText:name})}).first();
const tr=(ru,language)=>language==='ru'?ru:DICT[ru][language==='uz'?0:1];
const local=(text,language)=>language==='en'?text.replace(/\s/g,',').replace(/,(\d{1,2})(?!\d)/g,'.$1'):text;
for(const [ticker,language,width,theme,rows,absent] of [
  ['TSTA','ru',1440,'dark',{'Рост прибыли':'17,6','ROIC':'16,3','Текущая ликвидность':'1,25','Быстрая ликвидность':'0,80','Абсолютная ликвидность':'0,20','Кредиты к капиталу':'0,55','Чистый долг к EBITDA':'1,28','Накопленная прибыль в капитале':'60'},['Лизинговый портфель','Комбинированный коэффициент']],
  ['TSTA','uz',390,'light',{'Рост прибыли':'17,6','Быстрая ликвидность':'0,80','Чистый долг к EBITDA':'1,28'},['Лизинговый портфель']],
  ['LSTA','ru',390,'dark',{'Рост портфеля':'18,2','Доходность портфеля':'17,6','Стоимость кредитов':'13,6','Чистая лизинговая маржа':'8,1','Портфель к кредитам':'1,44'},['Валовая маржа','Опер. маржа','Текущая ликвидность']],
  ['LSTA','en',1440,'light',{'Рост портфеля':'18,2','Доходность портфеля':'17,6'},['Валовая маржа']],
])test(`«Коэффициенты» hold the coefficients of the type of company (${ticker}, ${language}, ${width}px)`,async({page},testInfo)=>{
  await setup(page,{ticker,language,width,theme,func:'RAT'});
  const table=page.locator('table.mx');
  await expect(table).toBeVisible();
  for(const [ru,figure] of Object.entries(rows)){
    const cell=ratioRow(page,tr(ru,language)).locator('td.c').last();
    await expect(cell,ru).toContainText(local(figure,language));
    expect(await cell.locator('button').getAttribute('aria-label'),`${ru} names its period`).toMatch(/20(25|26)/);
  }
  for(const ru of absent)await expect(table.locator('td:first-child').getByText(tr(ru,language),{exact:true})).toHaveCount(0);
  // A tap says what the figure is made of, beside it and under the table.
  const first=ratioRow(page,tr(Object.keys(rows).at(-1),language)).locator('td.c button').last();
  await first.evaluate(el=>el.scrollIntoView({block:'center',inline:'end'}));
  await first.click();
  await expect(page.getByRole('tooltip')).toContainText('÷');
  await expect(page.getByTestId('why-card')).toContainText('÷');
  // Every cell with a figure is drawn whole in its own column.
  const spills=await table.locator('td.c').evaluateAll(cells=>cells.filter(c=>{const b=c.getBoundingClientRect();return [...c.querySelectorAll('button,small')].some(x=>{const r=x.getBoundingClientRect();return r.right>b.right+1.5||r.left<b.left-1.5||x.scrollWidth>x.clientWidth+1&&x.tagName==='BUTTON';});}).map(c=>c.innerText));
  expect(spills).toEqual([]);
  await noSideways(page);
  await page.locator('.card.box').filter({has:table}).screenshot({path:testInfo.outputPath(`coefficients-${ticker}-${language}-${width}.png`)});
});

test('a coefficient struck over years names their number, one of today stands beside the latest period only',async({page})=>{
  await setup(page,{ticker:'TSTA',func:'RAT'});
  await expect(ratioRow(page,'Рост доходов за 5 лет').locator('td.c').last()).toHaveText(/18.*за 5 лет/);
  await expect(ratioRow(page,'Рост доходов за 5 лет').locator('td.c').nth(1)).toHaveText('—');
  await expect(ratioRow(page,'P/S').locator('td.pp')).toContainText('0,90×');
  await expect(ratioRow(page,'EV/EBITDA').locator('td.pp')).toContainText('6,97×');
  await expect(ratioRow(page,'Прибыль на акцию').locator('td.pp')).toContainText('68');
  await expect(ratioRow(page,'Капитал на акцию').locator('td.md')).toHaveText('—');
  await expect(ratioRow(page,'Доля прибыли на дивиденды').locator('td.pp')).toContainText('29,4%');
});

// «Почему в большинстве случаев отсутствуют эти данные»: one sentence stood in place of every year.
for(const [ticker,width,theme,language,cells] of [
  ['TSTA',1440,'dark','ru',{'P/E':['—','—','—','—','8,97','12,50'],'P/B':[null,null,null,null,'1,53','2,13'],'Див. доходность':[null,null,null,null,'3,3','2,4'],'P/S':[null,null,null,null,'1,02','1,42'],'EV/EBITDA':[null,null,null,null,'5,62','7,33'],
    'Прибыль на акцию':['—','—','—','68','68','68'],'Капитал на акцию':[null,null,null,'400','400','400'],'Доля прибыли на дивиденды':[null,null,null,'не платила','29,4','29,4']}],
  ['TSTA',390,'light','uz',{'P/E':['—','—','—','—','8,97','12,50'],'Прибыль на акцию':['—','—','—','68','68','68']}],
  ['HMKB',390,'dark','ru',{'P/E':['—','—','—','—','2,15','3,01'],'Прибыль на акцию':['—','—','—','—','11,39','13,61'],'Капитал на акцию':[null,null,null,null,'41,2','53,51']}],
  ['HMKB',1440,'light','en',{'P/E':['—','—','—','—','2.15','3.01'],'P/B':[null,null,null,null,'0.59','0.77']}],
])test(`the past years of «Оценка рынком» and «На акцию» have their own figures or a reason (${ticker}, ${language}, ${width}px)`,async({page},testInfo)=>{
  await setup(page,{ticker,func:'RAT',width,theme,language});
  const table=page.locator('table.mx');
  await expect(table.locator('tbody td.c').first()).toBeVisible(); // its columns are counted once, so it has to be there
  await expect(table.locator('td[rowspan]')).toHaveCount(0);
  for(const [name,years] of Object.entries(cells)){
    const row=ratioRow(page,DICT[name]?tr(name,language):name).locator('td.c');
    await expect(row,`${name}: every column of the table`).toHaveCount(await table.locator('thead tr').nth(1).locator('th').count()-4);
    for(const [i,figure] of years.entries())if(figure)await expect(row.nth(i),`${name}, ${2020+i}`).toHaveText(figure);
  }
  // The last column is today's figure, the very one compared with the others.
  const today=(await ratioRow(page,'P/E').locator('td.pp').innerText()).match(/[\d.,]+/)[0];
  await expect(ratioRow(page,'P/E').locator('td.c').last()).toHaveText(today);
  const tap=async(name,i)=>{const cell=ratioRow(page,DICT[name]?tr(name,language):name).locator('td.c').nth(i).locator('button');await cell.evaluate(el=>el.scrollIntoView({block:'center',inline:'end'}));await cell.click();return page.getByTestId('why-card');};
  const card=await tap('P/E',5),deal=ticker==='TSTA'?/TSTA.*850/:/HMKB.*41/;
  await expect(card).toContainText('2025');await expect(card).toContainText('÷');await expect(card).toContainText(deal);await expect(card).toContainText(/29/);
  await tap('P/E',0);
  await expect(card).toContainText(tr('Не удалось подтвердить, сколько акций было на конец {p} года, поэтому показатель не считается',language).replace('{p}','2020'));
  await expect(page.getByRole('tooltip')).toContainText('2020');
  if(ticker==='TSTA'){await tap('P/E',3);await expect(card).toContainText(tr('Цены на конец {p} года нет: за 90 дней до 31 декабря сделок не было или они у нас не записаны',language).replace('{p}','2023'));}
  const mute=await table.locator('td.c.na button').evaluateAll(all=>all.filter(b=>!(b.title||'').trim().replace(/^[^.]*\.\s*/,'')).length);
  expect(mute,'an empty cell without a reason').toBe(0);
  const spills=await table.locator('td.c').evaluateAll(all=>all.filter(c=>{const b=c.getBoundingClientRect();return [...c.querySelectorAll('button')].some(x=>{const r=x.getBoundingClientRect();return r.right>b.right+1.5||r.left<b.left-1.5||x.scrollWidth>x.clientWidth+1;});}).map(c=>c.innerText));
  expect(spills).toEqual([]);
  await noSideways(page);
  await page.locator('.card.box').filter({has:table}).screenshot({path:testInfo.outputPath(`past-years-${ticker}-${language}-${width}.png`)});
});

test('the past years say that prices are loading or did not load, never that there are none',async({page})=>{
  let open;const gate=new Promise(resolve=>{open=resolve;}),priced=url=>url.pathname.endsWith('/compare')&&url.searchParams.get('market')==='true';
  const plain=structuredClone(payloads.compare.UZS.TSTA);delete plain.coef.priced;for(const y of Object.values(plain.years))for(const r of Object.values(y.at))for(const k of ['pe','pb','dy','ps','eve','eps','bvps','payout']){r[k]=null;if(r.marks)delete r.marks[k];if(r.say)delete r.say[k];}
  await setup(page,{ticker:'TSTA',func:'BS'});
  await page.route(url=>url.pathname.endsWith('/compare'),async route=>{const url=new URL(route.request().url());if(!priced(url))return route.fulfill({json:plain});await gate;return route.fulfill({status:500,json:{detail:'off'}});});
  await page.goto('/catalog?t=TSTA&f=RAT');
  const cell=ratioRow(page,'P/E').locator('td.c').nth(4);
  await expect(cell).toHaveText('…');await expect(cell.locator('button')).toHaveAttribute('title',/цены загружаются/);
  await expect(ratioRow(page,'Прибыль на акцию').locator('td.c').last()).toHaveText('…');
  open();
  await expect(cell.locator('button')).toHaveAttribute('title',/цены не загрузились/);
});

test('an insurer: its combined ratio, and a line the report lacks is named instead of a figure',async({page},testInfo)=>{
  await setup(page,{ticker:'UZAS',func:'RAT',query:'&y=2025'});
  // 54,9 bn of cost and 143,6 bn of expenses on 183,6 bn of net revenue: both are filed with a minus.
  await expect(ratioRow(page,'Комбинированный коэффициент').locator('td.c.last')).toHaveText(/^108/);
  await expect(ratioRow(page,'Себестоимость к выручке').locator('td.c.last')).toHaveText(/^29,9/);
  await expect(page.locator('table.mx td:first-child').getByText('Валовая маржа',{exact:true})).toHaveCount(0);
  const cell=ratioRow(page,'Резервы к капиталу').locator('td.c').nth(5);
  await expect(cell).toHaveText('—');
  await cell.getByRole('button').click();
  await expect(page.getByTestId('why-card')).toContainText('В отчёте за 2025 нет строки «Страховые резервы»');
  await page.locator('.card.box').filter({has:page.locator('table.mx')}).screenshot({path:testInfo.outputPath('coefficients-UZAS.png')});
});

test('a bank: its share of every bank of the country and its place, off the CBU table of the period\'s end',async({page},testInfo)=>{
  await setup(page,{ticker:'HMKB',func:'RAT',query:'&y=2025'});
  await expect(ratioRow(page,'Доля по активам').locator('td.c.last')).toHaveText(/^4,5/);
  await expect(ratioRow(page,'Доля по активам').locator('td.pp')).toContainText('3-е место из 4 банков');
  const now=ratioRow(page,'Доля по активам').locator('td.c').last();
  await expect(now).toHaveText('—');
  await now.getByRole('button').click();
  await expect(page.getByTestId('why-card')).toContainText('В таблице ЦБ на');
  await page.locator('.card.box').filter({has:page.locator('table.mx')}).screenshot({path:testInfo.outputPath('coefficients-HMKB.png')});
  await page.goto('/catalog?t=HMKB&f=RV&y=2025');
  const box=page.locator('.card.box').filter({has:page.getByRole('heading',{name:'Сравнение с банками'})});
  for(const view of ['Рост','Доля рынка']){
    await box.getByRole('button',{name:view,exact:true}).click();
    await expect(box.locator('tbody tr.me td').nth(1)).toHaveText(/\d/);
  }
  await expect(box).toContainText('Доля среди всех банков страны');
  await noSideways(page);
});

for(const [ticker,width,views] of [['TSTA',1440,{'Рост':'Рост прибыли, %','Кредиты и ликвидность':'Кредиты и займы'}],['LSTA',390,{'Рост':'Рост прибыли, %','Лизинг':'Лизинговый портфель'}]])
  test(`«Аналоги» compare the coefficients among companies of the same type (${ticker}, ${width}px)`,async({page},testInfo)=>{
    await setup(page,{ticker,width,func:'RV'});
    const box=page.locator('.card.box').filter({has:page.getByRole('heading',{name:'Сравнение с аналогами'})}),table=box.locator('table.rvt');
    for(const [view,head] of Object.entries(views)){
      await box.getByRole('button',{name:view,exact:true}).click();
      await expect(table.locator('thead th').filter({hasText:head})).toHaveCount(1);
      await expect(table.locator('tr.me td').nth(1)).toHaveText(/\d/);
      await expect(table.locator('tr.med td').nth(1),'a median of three companies and more').toHaveText(/\d/);
      // Only its own type is listed: four enterprises or three leasing companies of the seven.
      await expect(table.locator('tbody tr:not(.med)')).toHaveCount(ticker==='TSTA'?4:3);
    }
    await expect(box.locator('.sub'),'amounts name their unit').toContainText('суммы в млрд сум');
    await noSideways(page);
    await box.screenshot({path:testInfo.outputPath(`peers-${ticker}-${width}.png`)});
    if(ticker!=='TSTA')return;
    // A company without a loan has a word, not a nought that wins every comparison unexplained.
    await expect(table.locator('tbody tr').filter({hasText:'TSTD'})).toContainText('нет кредитов');
    const {values}=await downloaded(page,()=>box.getByRole('button',{name:'Скачать Excel'}).click()),h=headAt(values,'Компания');
    expect(values[h].slice(2)).toEqual(['Кредиты и займы','Чистый долг','Кредиты к капиталу','Чистый долг к EBITDA','Текущая ликвидность','Быстрая ликвидность','Абсолютная ликвидность']);
    expect(values[h+1][2]).toBeCloseTo(payloads.compare.UZS.TSTA.years[6].at.TSTA.debt/1000,3);
    await page.getByRole('group',{name:'Валюта'}).getByRole('button',{name:'USD',exact:true}).click();
    await expect(box.locator('.sub')).toContainText('$');
    await expect(table.locator('tr.me td').nth(3),'a ratio is the same in dollars').toHaveText('0,55');
  });

for(const ticker of ['UZAS','HMKB'])
  test(`beside the peers a missing coefficient gives its reason, not a dash with a unit (${ticker})`,async({page})=>{
    await setup(page,{ticker,func:'RAT',query:'&y=2025'});
    const last=page.locator('table.mx td.pp');
    await expect(ratioRow(page,'Прибыль на акцию').locator('td.pp')).toHaveText('Нет проверенного числа акций по всем видам акций');
    expect((await last.allInnerTexts()).filter(x=>/^\s*—/.test(x))).toEqual([]);
    // The number of years is a plain note there, as in the years' columns: nothing is wrong with the figure.
    await expect(ratioRow(page,'Рост прибыли за 5 лет').locator('td.pp')).toContainText('за 5 лет');
    await expect(ratioRow(page,'Рост прибыли за 5 лет').locator('td.pp small.mk')).toHaveCount(0);
  });

// Each type of company keeps its own sections and sets, and is given none of an enterprise's that mean nothing for it.
const NOT_THEIRS=['Валовая маржа','Опер. маржа','Операционная маржа','EBITDA-маржа','Текущая ликвидность','Быстрая ликвидность','Абсолютная ликвидность'];
for(const [ticker,section,rows,set,column] of [
  ['HMKB','Место среди банков',['NPL','Рост кредитов за 5 лет','Доля по активам','Доля по кредитам','Доля по депозитам'],'Доля рынка','Доля по активам'],
  ['LSTA','Лизинг',['Лизинговый портфель','Доходность портфеля','Стоимость кредитов','Чистая лизинговая маржа','Расходы к доходам','Кредиты к капиталу','Портфель к кредитам'],'Лизинг','Лизинговый портфель'],
  ['UZAS','Страхование',['Комбинированный коэффициент','Себестоимость к выручке','Доходность вложений','Резервы к капиталу'],'Страхование','Комбинированный коэффициент'],
])test(`${ticker} keeps the ratios of its own type and is ranked by no enterprise's margin or liquidity`,async({page})=>{
  await setup(page,{ticker,func:'RAT',query:ticker==='LSTA'?'':'&y=2025'});
  const issuer=page.getByTestId('issuer-page'),table=issuer.locator('table.mx');
  await expect(table.locator('tr.grp').filter({hasText:section})).toHaveCount(1);
  for(const name of rows)await expect(ratioRow(page,name),name).toBeVisible();
  // Rows, places, and the lists of what is stronger and weaker.
  for(const name of NOT_THEIRS){
    await expect(table.locator('tbody td:first-child').filter({hasText:name}),name).toHaveCount(0);
    await expect(issuer.locator('.sw'),name).not.toContainText(name);
  }
  await page.goto(`/catalog?t=${ticker}&f=RV${ticker==='LSTA'?'':'&y=2025'}`);
  await issuer.getByRole('button',{name:set,exact:true}).click();
  await expect(issuer.locator('table.rvt thead th').filter({hasText:column})).toHaveCount(1);
  for(const tab of ['PL','BS']){
    await page.goto(`/catalog?t=${ticker}&f=${tab}`);
    await expect(issuer.locator('.stmt,table').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(issuer.locator('.ratc'),'the cards are an enterprise\'s').toHaveCount(0);
  }
});

const inCard=(card,k)=>card.locator(`[data-ratio="${k}"]`);
for(const [width,theme,language] of [[1440,'dark','ru'],[1440,'light','en'],[390,'dark','uz'],[390,'light','ru']])
test(`«Долг и ликвидность» and «Прибыль на каждом шаге» of an enterprise repeat its coefficients (${width}px, ${theme}, ${language})`,async({page},testInfo)=>{
  const calls={};
  await setup(page,{ticker:'TSTA',func:'BS',width,theme,language,calls});
  const issuer=page.getByTestId('issuer-page'),debt=issuer.getByTestId('debt-ratios');
  await expect(debt.getByRole('heading',{name:tr('Долг и ликвидность',language)})).toBeVisible();
  for(const [k,v] of Object.entries({debt:'570',ndebt:'466',dte:'0,55×',nde:'1,28×',clq:'1,25×',qlq:'0,80×',alq:'0,20×',ret:'60,0%'}))
    await expect(inCard(debt,k).locator('dd'),k).toContainText(local(v,language));
  await inCard(debt,'clq').getByRole('button').click();
  await expect(page.getByRole('tooltip')).toContainText('÷');
  await page.keyboard.press('Escape');
  const whole=async(card,name)=>{
    await card.scrollIntoViewIfNeeded();
    expect(await card.evaluate(x=>[...x.querySelectorAll('dt,dd,small,button')].filter(e=>e.scrollWidth>e.clientWidth+1&&getComputedStyle(e).display!=='inline').map(e=>e.innerText)),'no text is cut').toEqual([]);
    await noSideways(page);
    await card.screenshot({path:testInfo.outputPath(`${name}-${width}-${theme}.png`)});
  };
  await whole(debt,'debt-ratios');
  await page.goto('/catalog?t=TSTA&f=PL');
  const steps=issuer.getByTestId('profit-ratios');
  await expect(steps.getByRole('heading',{name:tr('Прибыль на каждом шаге',language)})).toBeVisible();
  // Nine months of 2026: amounts and margins of the same twelve months, 33,3% and 18,3% of 1 554 bn of revenue.
  for(const [k,list] of Object.entries({gm:['518','33,3%'],om:['285','18,3%'],pfx:['218'],npg:['17,6%']}))
    for(const v of list)await expect(inCard(steps,k).locator('dd'),k).toContainText(local(v,language));
  await inCard(steps,'pfx').getByRole('button').click();
  await expect(page.getByRole('tooltip')).toContainText('240');
  await page.keyboard.press('Escape');
  await whole(steps,'profit-ratios');
  expect(calls['/api/catalog/issuer/TSTA/compare'],'the plain comparison once for each visit, today\'s prices never').toBeLessThanOrEqual(2);
});

test('a figure of the cards that cannot be struck gives its reason and is never a nought',async({page})=>{
  // ABKZ: the recorded filings have no lines of loans or cash of their own.
  await setup(page,{ticker:'ABKZ',func:'BS'});
  const issuer=page.getByTestId('issuer-page'),debt=issuer.getByTestId('debt-ratios');
  for(const k of ['debt','ndebt','dte','nde','clq','qlq','alq','ret'])await expect(inCard(debt,k).locator('dd'),k).toHaveText('—');
  await inCard(debt,'clq').getByRole('button').click();
  await expect(page.getByRole('tooltip')).toContainText('нет строки «Денежные средства»');
  // A full year: its own amounts and margins, and the growth against the year before.
  await issuer.getByRole('tab',{name:'Прибыль и убыток',exact:true}).click();
  await issuer.getByRole('group',{name:'Год'}).getByRole('button',{name:'2025',exact:true}).click();
  const steps=issuer.getByTestId('profit-ratios');
  await expect(inCard(steps,'gm').locator('dd')).toContainText('28,4');
  await expect(inCard(steps,'om').locator('dd')).toContainText('12,6');
  await expect(inCard(steps,'npg').locator('dd')).toContainText('−42,4%');
  await expect(inCard(steps,'pfx').locator('dd')).toHaveText('—');
  // Words stand where a figure would mislead.
  const answer=payloads.compare.UZS.ABKZ,own=answer.coef.own[5];
  payloads.compare.UZS.ABKZ={...answer,coef:{...answer.coef,own:answer.coef.own.map((x,i)=>i===5?{...own,v:{...own.v,debt:0,dte:0,ndebt:-21153},say:{debt:'no_debt',dte:'no_debt',ndebt:'net_cash',nde:'ebitda_neg'}}:x)}};
  try{
    await page.goto('/catalog?t=ABKZ&f=BS&y=2025');
    await expect(inCard(debt,'dte').locator('dd')).toHaveText('нет кредитов');
    await expect(inCard(debt,'ndebt').locator('dd')).toContainText('−21,2');
    await expect(inCard(debt,'ndebt').locator('dd')).toContainText('денег больше долга');
    await expect(inCard(debt,'nde').locator('dd')).toHaveText('EBITDA отрицательная');
  }finally{payloads.compare.UZS.ABKZ=answer;}
});

test('the cards keep their place while the figures come and offer another try when they do not',async({page})=>{
  let fail=true,release;const gate=new Promise(r=>{release=r;});
  await setup(page,{ticker:'TSTA',func:'SUM'});
  await page.route('**/api/catalog/issuer/TSTA/compare*',async route=>{if(fail){await gate;fail=false;return route.fulfill({status:500,json:{detail:'x'}});}return route.fallback();});
  await page.goto('/catalog?t=TSTA&f=BS');
  const issuer=page.getByTestId('issuer-page');
  await expect(issuer.locator('.tabc .skel')).toBeVisible();
  release();
  await issuer.getByRole('alert').filter({hasText:'Не удалось загрузить коэффициенты'}).getByRole('button',{name:'Повторить'}).click();
  await expect(inCard(issuer.getByTestId('debt-ratios'),'clq')).toContainText('1,25×');
});

// Acceptance of the coefficients, December 2026.
const peersBox=page=>page.locator('.card.box').filter({has:page.getByRole('heading',{name:'Сравнение с аналогами'})});
for(const [width,theme] of [[1440,'dark'],[390,'light']])
test(`an exchange has no figure of a plant, and nobody to be set against (${width}px, ${theme})`,async({page},testInfo)=>{
  await setup(page,{ticker:'EXCH',func:'RAT',width,theme});
  const issuer=page.getByTestId('issuer-page'),table=issuer.locator('table.mx');
  for(const name of [...NOT_THEIRS,'Кредиты и займы','Чистый долг','Чистый долг к EBITDA','EV/EBITDA','Покрытие процентов','ROIC'])
    await expect(table.locator('tbody td:first-child').filter({hasText:name}),name).toHaveCount(0);
  for(const name of [/^ROE/,'Рост прибыли','Прибыль на акцию'])await expect(ratioRow(page,name)).toContainText(/\d/);
  await expect(ratioRow(page,/^ROE/).locator('td.pp')).toContainText('Не с кем сравнить');
  await expect(issuer.getByText('Все предприятия')).toHaveCount(0);
  await expect(table.locator('td.pp .pb')).toHaveCount(0);
  await noSideways(page);
  await page.screenshot({path:testInfo.outputPath(`exchange-ratios-${width}.png`),fullPage:true});
  await page.goto('/catalog?t=EXCH&f=RV');
  await expect(peersBox(page)).toBeVisible();
  await expect(issuer.getByText('Все предприятия')).toHaveCount(0);
  await expect(peersBox(page).locator('tbody tr:not(.med)')).toHaveCount(1);
  const views=await peersBox(page).locator('.seg').evaluateAll(all=>all.at(-1)&&all.sort((a,b)=>b.children.length-a.children.length)[0].innerText.split('\n').map(x=>x.trim()).filter(Boolean));
  expect(views.length,views.join()).toBeGreaterThan(2);
  for(const view of views){
    await peersBox(page).getByRole('button',{name:view,exact:true}).click();
    for(const name of ['Валовая','Опер.','EBITDA','ликвидность','Кредиты и займы','Чистый долг','ROIC'])
      await expect(peersBox(page).locator('thead th').filter({hasText:name}),`${view}: ${name}`).toHaveCount(0);
  }
  await noSideways(page);
  await page.screenshot({path:testInfo.outputPath(`exchange-peers-${width}.png`),fullPage:true});
});

for(const [width,language] of [[1440,'ru'],[390,'en']])
test(`an insurer without two more is told so, by no interest cover and no list of plants (${width}px, ${language})`,async({page},testInfo)=>{
  await setup(page,{ticker:'UZAS',func:'RAT',query:'&y=2025',width,language});
  const issuer=page.getByTestId('issuer-page'),nobody=tr('Не с кем сравнить',language);
  await expect(issuer.locator('table.mx')).toBeVisible();
  await expect(issuer.getByText(tr('Покрытие процентов',language),{exact:true})).toHaveCount(0);
  await expect(issuer.locator('.sw').first()).toContainText(nobody);
  await expect(issuer.locator('table.mx td.pp .pb')).toHaveCount(0);
  await page.goto('/catalog?t=UZAS&f=RV&y=2025');
  await expect(issuer.getByRole('button',{name:new RegExp(`^${tr('Страховые компании',language)} · \\d+$`)})).toBeVisible();
  await expect(issuer.getByText(tr('Все предприятия',language))).toHaveCount(0);
  await expect(issuer.locator('.pos .card').first()).toContainText(nobody);
  await noSideways(page);
  await page.screenshot({path:testInfo.outputPath(`insurer-peers-${width}.png`),fullPage:true});
});

test('one median of a figure stands on its card, in the table of peers and in «Коэффициенты»',async({page})=>{
  for(const ticker of ['TSTA','LSTA']){
    await setup(page,{ticker,func:'RV'});
    const roe=page.locator('.pos .card').first();
    const card=/медиана\s*([\d,−]+)/.exec(await roe.innerText())[1];
    await peersBox(page).getByRole('button',{name:'Доходность и долг',exact:true}).click();
    const heads=await peersBox(page).locator('thead th').allInnerTexts(),at=heads.findIndex(x=>/^ROE/.test(x));
    await expect(peersBox(page).locator('tr.med td').nth(at)).toHaveText(new RegExp(`^${card}`));
    const all=await peersBox(page).locator('.seg button.on, .seg button[aria-pressed="true"]').allInnerTexts();
    expect(all.join(' '),'an industry or a type first, every enterprise by choice').not.toContain('Все предприятия');
    await page.goto(`/catalog?t=${ticker}&f=RAT`);
    // The same median, a digit shorter there.
    const number=x=>Number(x.replace(',','.').replace('−','-'));
    await expect.poll(async()=>number((await ratioRow(page,/^ROE/).locator('td.md').innerText()).replace(/[^\d,−]/g,''))).toBeCloseTo(number(card),1);
  }
});

for(const [width,theme,language] of [[1440,'dark','ru'],[390,'light','uz']])
test(`a share count at odds with the charter capital marks P/E, P/B and the figures per share alike (${width}px, ${language})`,async({page},testInfo)=>{
  await setup(page,{ticker:'TSTD',func:'RAT',width,theme,language});
  const mark=language==='ru'?'⚠ Число акций не сходится':'⚠ Aksiyalar soni mos kelmaydi';
  for(const name of ['P/E','P/B',tr('Прибыль на акцию',language),tr('Капитал на акцию',language)]){
    const cell=ratioRow(page,name).locator('td.pp');
    await expect(cell,name).toContainText(/\d/);await expect(cell,name).toContainText(mark);
    await expect(cell.locator('.pb'),`${name} has no place`).toHaveCount(0);
  }
  const pb=ratioRow(page,'P/B').locator('td.pp button');
  await pb.evaluate(el=>el.scrollIntoView({block:'center',inline:'end'}));
  await pb.click();
  await expect(page.getByRole('tooltip')).toContainText(language==='ru'?/уставн/:/ustav/);
  await expect(page.getByTestId('why-card')).toContainText('÷');
  await readsWhole(page,pb);
  await noSideways(page);
  await page.locator('.card.box').filter({has:page.locator('table.mx')}).screenshot({path:testInfo.outputPath(`doubted-${width}.png`)});
  await page.goto('/catalog?t=TSTD&f=RV');
  for(const n of [1,2]){
    const card=page.locator('.pos .card').nth(n);
    await expect(card).toContainText(mark);await expect(card.locator('.pbar')).toHaveCount(0);
  }
  await noSideways(page);
});

for(const [width,theme] of [[1440,'light'],[390,'dark']])
test(`P/E, P/B and the dividend yield open how they are struck, as the other coefficients do (${width}px)`,async({page})=>{
  await setup(page,{ticker:'TSTA',func:'RAT',width,theme});
  for(const [name,how] of [['P/E','чистая прибыль за 12 месяцев'],['P/B','собственный капитал на дату отчёта'],['Див. доходность','сегодняшняя цена акции'],['P/S','÷']]){
    const cell=ratioRow(page,name).locator('td.pp button').first();
    await cell.evaluate(el=>el.scrollIntoView({block:'center',inline:'end'}));
    await cell.click();
    await expect(page.getByRole('tooltip'),name).toContainText(how);
    await expect(page.getByTestId('why-card'),name).toContainText(how);
    await cell.click();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
  }
  await noSideways(page);
});

for(const [width,language] of [[1440,'ru'],[390,'uz']])
test(`a figure of a refused report stands with ⚠ and its reason, not as a dash (${width}px, ${language})`,async({page},testInfo)=>{
  const answer=payloads.compare.UZS.TSTA,filed=value=>({value,status:'as_filed',marks:['as_filed'],why:[{period:'2025-12-31',reason:'SOURCE_NET_PROFIT_MISMATCH'}]}),marks={roe:filed(-37.63),roa:filed(-12.4)};
  const told=structuredClone(answer),me=told.years[6].at.TSTA;Object.assign(me,{roe:null,roa:null,marks:{...me.marks,...marks}});
  // The server ranks no doubted figure and keeps it out of the cards.
  for(const {pools,peers} of Object.values(told.sel)){for(const {rows} of Object.values(pools||{}))for(const k of ['roe','roa'])Object.assign(rows[k],{mv:null,pp:null});for(const {cards} of Object.values(peers||{}))cards.roe=null;}
  payloads.compare.UZS.TSTA=told;
  try{
    await setup(page,{ticker:'TSTA',func:'RAT',width,language,view:v=>{v.hist[6]={...v.hist[6],roe:null,roa:null};Object.assign(v.twelve.metrics,marks);return v;}});
    const mark=language==='ru'?'⚠ Отчёт не сходится':'⚠ Hisobot mos kelmaydi';
    for(const name of [/^ROE/,/^ROA/]){
      const cell=ratioRow(page,name).locator('td.pp');
      await expect(cell).toContainText(/−(37|12)/);await expect(cell).toContainText(mark);
      await expect(cell.locator('.pb')).toHaveCount(0);
      await expect(ratioRow(page,name).locator('td.c').last()).toContainText(mark);
    }
    await page.goto('/catalog?t=TSTA&f=RV');
    const card=page.locator('.pos .card').first();
    await expect(card).toContainText(/−37/);await expect(card).toContainText(mark);await expect(card.locator('.pbar')).toHaveCount(0);
    await noSideways(page);
    await page.screenshot({path:testInfo.outputPath(`as-filed-${width}.png`),fullPage:true});
  }finally{payloads.compare.UZS.TSTA=answer;}
});

// Mikrokreditbank, December 2026: the matrix of 9 months of 2026 had five points, that of 2025 fourteen, and nothing said why.
// Its reports make no twelve months, so its profit is of 2025 and is set against 2025 of the other banks (server: issuer_compare.on_year).
const ofLastYear=(body)=>{
  body.twelve.base={kind:'last_year',year:2025,end:'2025-12-31'};
  for(const [k,m] of Object.entries(body.twelve.metrics))body.twelve.metrics[k]=body.hist[5][k]==null?{value:null,status:'no_data',marks:['no_data']}:{value:body.hist[5][k],status:'ok',marks:[],average:m.average};
  body.twelve.metrics.cor={value:7.2,status:'one_off',marks:['one_off']};
  return body;
};
/** The lists above the matrix as the server makes them: its upper and its lower half (issuer_compare._points). */
const halves=pool=>{
  const side=up=>pool.quad.filter(p=>p.peer>=50===up).map(p=>({k:p.k,n:up?p.peer:100-p.peer,word:up?'better':'worse',...(p.of!=null&&{of:p.of})})).sort((a,b)=>b.n-a.n);
  pool.good=side(true);pool.bad=side(false);
};
const matrixOf=(points)=>{
  const answer=structuredClone(payloads.compare.UZS.HMKB),entry=answer.sel['6'],year=answer.years['6'];
  for(const t of ['BNKA','BNKB','BNKC'])year.at[t]={...year.at.SQBN};
  year.same=year.all=['SQBN','BNKA','BNKB','BNKC'];entry.of=5;
  const flow=new Set(['nim','yiea','spr','nis','cir','roe','roa','cor']),of=k=>flow.has(k)?{of:5}:{};
  for(const pool of Object.values(entry.pools)){
    for(const k of ['lg','dg','nim','yiea','iea','spr','nis','cir','roe','roa','res','ldr','er','liq'])pool.rows[k]={mv:12,pmed:10,pp:{gd:75,word:'better',n:75},...of(k)};
    pool.rows.cor={pmed:2,of:5};pool.rows.spr={mv:4,of:5};
    pool.quad=points.map((k,i)=>({k,self:12+i*9,peer:90-i*9,lv:12,last:6,...of(k)}));
    halves(pool);
  }
  return answer;
};
const withCompare=async(ticker,answer,run)=>{const whole=payloads.compare.UZS[ticker];payloads.compare.UZS[ticker]=answer;try{await run();}finally{payloads.compare.UZS[ticker]=whole;}};
for(const [width,theme,language] of [[1440,'dark','ru'],[390,'light','ru'],[390,'dark','uz'],[1440,'light','en']])
  test(`a matrix of two dates says which points are of the full year and why the rest are not there (${width}px, ${theme}, ${language})`,async({page},testInfo)=>{
    await withCompare('HMKB',matrixOf(['nim','yiea','nis','cir','roe','iea','res','er']),async()=>{
      await setup(page,{ticker:'HMKB',func:'RAT',width,theme,language,view:ofLastYear});
      const issuer=page.getByTestId('issuer-page'),card=issuer.getByTestId('quad-card'),off=card.getByTestId('quad-off');
      await expect(card.locator('.qp')).toHaveCount(8);
      await expect(card.locator('.qp[data-of="2025"]')).toHaveCount(5);
      const w=ru=>language==='ru'?ru:DICT[ru][language==='uz'?0:1];
      // January 2027: the matrix had «Непроц. доходы» and no interest income.
      for(const name of ['Процентные доходы','Непроц. доходы'])await expect(card.locator('.qp text').getByText(w(name),{exact:true})).toBeVisible();
      await expect(card.getByTestId('quad-income')).toHaveText(w('«Процентные доходы» — сколько банк получил с каждых 100 сум процентных активов за год, «Непроц. доходы» — доля остальных доходов в операционном доходе.'));
      await expect(off.locator('li').first()).toBeVisible();
      if(language==='ru'){
        await expect(card.getByTestId('quad-note')).toHaveText('Точки-кольца — за 2025 год: и у компании, и у тех, с кем её сравнивают, потому что за 12 месяцев их не посчитать. Остальные точки — на 30.09.2026.');
        await expect(card.locator('.qsum')).toContainText('NIM (2025)');
        await expect(off).toContainText(`Нет в матрице: ${directed('HMKB').length-8}`);
        await expect(off.locator('li').filter({hasText:/Рост кредитов \(лучше, чем у 75% банков\), Рост депозитов \(/})).toContainText('с начала года, с целыми годами не сравнивается');
        await expect(off.locator('li').filter({hasText:/, Спред, /})).toContainText(': показатель есть меньше чем у трёх компаний группы');
        await expect(off.locator('li').filter({hasText:'Стоимость риска'})).toContainText(/разов/i);
        await expect(off.locator('li').filter({hasText:'ROA'})).toContainText('двух прошлых лет');
        await expect(issuer.locator('.sw')).toContainText('NIM за 2025 год');
        await expect(issuer.locator('.sw')).not.toContainText('Капитал/активы за 2025');
        await expect(issuer).not.toContainText(/за за /);
        const row=issuer.locator('table.mx tr').filter({hasText:'NIM — чистая процентная маржа'});
        await expect(row.locator('td.pp')).toContainText('за 2025 год');
        await expect(issuer.locator('table.mx tr').filter({hasText:'Капитал к активам'}).locator('td.pp')).not.toContainText('2025');
      }else expect(await card.innerText(),'no Russian').not.toMatch(/[А-Яа-яЁё]/);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'nothing scrolls sideways').toBe(true);
      await card.scrollIntoViewIfNeeded();
      await card.screenshot({path:testInfo.outputPath(`matrix-${width}-${theme}-${language}.png`)});
    });
  });

/** What the lists above the matrix, the matrix's own lists and the lines under it say, as a reader sees them. */
const readMatrix=page=>page.getByTestId('issuer-page').evaluate(el=>{
  const all=(css,from=el)=>[...from.querySelectorAll(css)],count=x=>Number(x.textContent.split('·').at(-1)),card=el.querySelector('[data-testid="quad-card"]');
  return {heads:all('.sw h4').map(count),above:all('.sw .card').map(c=>all('p b',c).map(b=>b.textContent)),
    quarters:all('.qsum b',card).map(count),below:all('.qsum span',card).map(x=>x.textContent==='—'?[]:x.textContent.split(', ').map(n=>n.replace(/ \([^)]*\d{4}[^)]*\)$/,''))),
    off:all('[data-testid="quad-off"] li b',card).map(b=>b.textContent),offCount:Number(card.querySelector('[data-testid="quad-off"] > b')?.textContent.split(': ').at(-1)||0),
    whys:all('[data-testid="quad-off"] li',card).map(li=>li.textContent.split(': ').slice(1).join(': ')),told:card.querySelector('[data-testid="quad-count"]')?.textContent||''};
});
const sameAboveAndBelow=async(page,ticker,at)=>{
  const m=await readMatrix(page),[strong,weakens,mends,weak]=m.below.length?m.below:[[],[],[],[]],sorted=x=>[...x].sort();
  expect(sorted(m.above[0]),`${at}: stronger`).toEqual(sorted([...strong,...weakens]));
  expect(sorted(m.above[1]),`${at}: weaker`).toEqual(sorted([...mends,...weak]));
  expect(m.heads,`${at}: the counts of the lists`).toEqual(m.above.map(x=>x.length));
  if(m.below.length)expect(m.quarters,`${at}: the counts of the matrix`).toEqual(m.below.map(x=>x.length));
  const points=m.heads[0]+m.heads[1];
  if(points)expect(m.told.match(/\d+/g).map(Number),`${at}: the line under the title`).toEqual([points,...m.heads]);
  expect(m.offCount,`${at}: the count of what is not there`).toBe(m.off.length);
  expect(points+m.off.length,`${at}: every coefficient is drawn or explained`).toBe(directed(ticker).length);
  expect(new Set([...m.above.flat(),...m.off]).size,`${at}: none of them twice`).toBe(directed(ticker).length);
  for(const why of m.whys)expect(why.length,`${at}: ${why}`).toBeGreaterThan(12);
  return points;
};

// January 2027 (UZMK): «сверху смотри сколько коэффициентов и снизу в матрице сколько» — 4 + 4 above, 8 points below, one of them the same.
// «Барча эмитентларни кўриб чиқ»: of any company, any year and either group, a coefficient has a point or a line that says why not.
for(const [ticker,most] of [['HMKB',0],['SQBN',0],['ABKZ',8],['CBSK',8],['AGMKP',8],['UZAS',0],['TSTA',22],['TSTD',17],['LSTA',14],['EXCH',0]])
  test(`the lists above the matrix hold the very coefficients of its points, whatever the year and the group (${ticker})`,async({page})=>{
    await setup(page,{ticker,func:'RAT'});
    const issuer=page.getByTestId('issuer-page'),card=issuer.getByTestId('quad-card'),years=issuer.getByRole('group',{name:'Год'}).getByRole('button');
    await expect(card).toBeVisible();
    const seen=[];
    for(const button of await years.all()){
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed','true');
      if(!await card.count())continue; // the made-up companies are recorded for the latest period alone
      for(const choice of await issuer.getByRole('group',{name:'Группа сравнения'}).getByRole('button').all()){
        if(await choice.isDisabled())continue;
        await choice.click();
        seen.push(await sameAboveAndBelow(page,ticker,`${ticker}, ${await button.innerText()}, ${await choice.innerText()}`));
      }
    }
    expect(seen.length).toBeGreaterThan(0);
    expect(Math.max(...seen)).toBe(most);
  });

for(const [ticker,width,theme,language] of [['TSTA',1440,'light','ru'],['TSTA',390,'dark','ru'],['TSTA',390,'light','uz'],['LSTA',390,'light','en'],['LSTA',1440,'dark','uz'],['HMKB',390,'dark','ru'],['TSTA',320,'dark','en']])
  test(`the same lists on every screen and in every language (${ticker}, ${width}px, ${theme}, ${language})`,async({page},testInfo)=>{
    await setup(page,{ticker,func:'RAT',width,theme,language});
    const issuer=page.getByTestId('issuer-page'),card=issuer.getByTestId('quad-card'),off=card.getByTestId('quad-off');
    await expect(card).toBeVisible();
    await sameAboveAndBelow(page,ticker,ticker);
    await noSideways(page);
    for(const part of [issuer.locator('.sw'),card])if(language!=='ru')expect(await part.innerText(),'no Russian').not.toMatch(/[А-Яа-яЁё]/);
    if(ticker==='TSTA'&&language==='ru'){
      // A rate over several years keeps its place in the industry beside the reason it has no point.
      await expect(off.locator('li').filter({hasText:'Рост капитала за 5 лет'})).toContainText(/Рост капитала за 5 лет \((лучше|хуже), чем у \d+% аналогов\)/);
      await expect(off.locator('li').filter({hasText:'Рост капитала за 5 лет'})).toContainText('не с чем сравнить в прошлом компании');
      await expect(card).toContainText('по сегодняшней цене');
    }
    // The bank has one other recorded beside it: nobody to compare with is not «no clear advantages».
    if(ticker==='HMKB')await expect(issuer.locator('.sw')).not.toContainText('Явных');
    await page.screenshot({path:testInfo.outputPath(`lists-${ticker}-${width}-${theme}-${language}.png`),fullPage:true});
  });

test('a company with a place among others and no past of its own is not told it has no advantages',async({page})=>{
  await setup(page,{ticker:'ABKZ',func:'RAT',query:'&y=2020'});
  const issuer=page.getByTestId('issuer-page');
  await expect(issuer.getByTestId('quad-card').locator('.qp')).toHaveCount(0);
  for(const side of await issuer.locator('.sw .card').all())await expect(side).toContainText('Пока нет показателей, которые можно сравнить и с другими компаниями, и с прошлыми годами');
  await expect(issuer.locator('.sw')).not.toContainText('Явных');
  // Too few filed for 2025, but today's valuation is ranked among the companies of today: it is not said to have nobody beside it.
  await page.goto('/catalog?t=ABKZ&f=RAT&y=2025');
  const lines=issuer.getByTestId('quad-off').locator('li');
  await expect(lines.filter({hasText:'не с кем'})).toHaveCount(1);
  await expect(lines.filter({hasText:'не с кем'})).not.toContainText('аналогов');
  await expect(lines.filter({hasText:'P/E ('})).toContainText('двух прошлых лет');
});

test('the prices that are on their way are named as such among what the matrix lacks',async({page})=>{
  const answer=structuredClone(payloads.compare.UZS.TSTA);
  for(const entry of Object.values(answer.sel))for(const pool of Object.values(entry.pools)){
    for(const k of ['pe','pb','dy','ps','eve'])pool.rows[k]={};
    pool.quad=pool.quad.filter(p=>!p.today);halves(pool);
  }
  delete answer.coef.priced;for(const k of ['pe','pb','dy','ps','eve'])delete answer.years[answer.live].at.TSTA[k];
  await withCompare('TSTA',answer,async()=>{
    await setup(page,{ticker:'TSTA',func:'RAT'});
    await sameAboveAndBelow(page,'TSTA','no prices');
    await expect(page.getByTestId('quad-card')).not.toContainText('по сегодняшней цене');
    await expect(page.getByTestId('quad-off').locator('li').filter({hasText:'P/E'})).toContainText(/цен/);
  });
});

test('an empty matrix names every ratio it lacks, and a matrix of one date has no note of two',async({page})=>{
  await withCompare('HMKB',matrixOf([]),async()=>{
    await setup(page,{ticker:'HMKB',func:'RAT',view:ofLastYear});
    const card=page.getByTestId('quad-card');
    await expect(card.locator('.qp')).toHaveCount(0);
    await expect(card.getByTestId('quad-off')).toContainText(`Нет в матрице: ${directed('HMKB').length}`);
  });
  await setup(page,{ticker:'AGMKP',func:'RAT'});
  await expect(page.getByTestId('quad-card')).toBeVisible();
  await expect(page.getByTestId('quad-note')).toHaveCount(0);
  await expect(page.getByTestId('quad-card')).toContainText('«К себе»');
});

// January 2027: with interest income in the matrix, its name was printed over «Стоимость риска» (Asia Alliance Bank) and over
// «Непроц. доходы +1» (Universal bank, phone). Ratios stand at the same few shares, so they crowd by the edges.
const BANK_POINTS=['lg','dg','nim','yiea','iea','spr','nis','cir','roe','roa','cor','res','ldr','er','liq'];
const crowded={
  // Mikrokreditbank 2025 as its chart stood, with interest income beside «Непроц. доходы».
  mikrokredit:{er:[60,81],res:[60,63],nis:[100,50],cor:[100,44],spr:[100,37],liq:[100,37],lg:[50,40],dg:[50,33],nim:[0,31],cir:[20,20],iea:[0,19],roe:[80,19],roa:[80,19],ldr:[100,6],yiea:[100,52]},
  // Two ratios on one point right above a third, all by the right edge.
  joined:{yiea:[100,57],nis:[100,57],cor:[100,54],liq:[100,50],spr:[100,46],ldr:[100,42],er:[75,54],res:[75,50],roe:[75,46],roa:[75,46],nim:[50,57],iea:[50,54],cir:[50,50],lg:[25,57],dg:[25,54]},
  phone:{yiea:[62,57],nis:[75,54],iea:[75,54],liq:[62,31],ldr:[75,29],cor:[62,50],res:[50,54],roe:[50,31],roa:[50,31],nim:[75,50],spr:[88,57],cir:[88,31],er:[38,57],lg:[38,31],dg:[88,50]},
  column:Object.fromEntries(BANK_POINTS.map((k,i)=>[k,[100,88-i*5]])),
};
// Shares as ranks give them: among four or five past years, among thirteen banks.
const ranked=seed=>{let n=seed;const next=m=>(n=(n*1103515245+12345)%2147483648)%m;return Object.fromEntries(BANK_POINTS.map(k=>[k,[next(5)*25,Math.round(next(14)/13*100)]]));};
for(let n=1;n<=10;n++)crowded[`ranked ${n}`]=ranked(n*7919);
/** What is printed over what, in the chart as drawn. */
const printedOver=svg=>{
  const box=el=>{const b=el.getBBox();return [b.x,b.y,b.x+b.width,b.y+b.height];},over=(a,b)=>Math.min(a[2],b[2])-Math.max(a[0],b[0])>.5&&Math.min(a[3],b[3])-Math.max(a[1],b[1])>.5;
  const points=[...svg.querySelectorAll('.qp')].map(g=>({name:g.querySelector('text')?.textContent,text:g.querySelector('text'),dot:g.querySelector('circle'),line:g.querySelector('line')})),out=[];
  const frame=box(svg.querySelectorAll('rect')[2]);
  for(const p of points)if(p.text){
    const b=box(p.text);
    if(b[0]<frame[0]||b[2]>frame[2]||b[1]<frame[1]||b[3]>frame[3])out.push(`${p.name} leaves the chart`);
    for(const q of points)if(q!==p){
      if(q.text&&q.name>p.name&&over(b,box(q.text)))out.push(`${p.name} over ${q.name}`);
      if(over(b,box(q.dot)))out.push(`${p.name} over the dot of ${q.name||'another'}`);
      if(q.line)for(let i=0;i<=20;i++){const at=q.line.getPointAtLength(q.line.getTotalLength()*i/20);if(at.x>b[0]&&at.x<b[2]&&at.y>b[1]&&at.y<b[3]){out.push(`the line of ${q.name} through ${p.name}`);break;}}
    }
  }
  return out;
};
const crowds=Object.entries(crowded),PER_PAGE=7; // one for each year of the recorded bank
for(const [theme,language] of [['dark','ru'],['light','uz'],['light','en']])for(let from=0;from<crowds.length;from+=PER_PAGE)
  test(`no name in the matrix is printed over another (${theme}, ${language}, from ${crowds[from][0]})`,async({page},testInfo)=>{
    const answer=structuredClone(payloads.compare.UZS.HMKB),part=crowds.slice(from,from+PER_PAGE),years=Object.keys(answer.sel);
    const w=ru=>language==='ru'?ru:DICT[ru]?.[language==='uz'?0:1]||ru,income=w('Процентные доходы');
    part.forEach(([,at],i)=>{for(const pool of Object.values(answer.sel[years[i]].pools))pool.quad=BANK_POINTS.map(k=>({k,self:at[k][0],peer:at[k][1],lv:12,last:i}));});
    await withCompare('HMKB',answer,async()=>{
      await setup(page,{ticker:'HMKB',func:'RAT',theme,language});
      const card=page.getByTestId('quad-card'),svg=card.locator('svg.quad'),buttons=page.getByTestId('issuer-page').getByRole('group',{name:w('Год')}).getByRole('button');
      await page.evaluate(()=>document.fonts.ready);
      for(const [i,[name]] of part.entries()){
        await page.setViewportSize({width:1440,height:1000});
        await buttons.nth(i).click();
        await expect(buttons.nth(i)).toHaveAttribute('aria-pressed','true');
        for(const width of [1440,390,320]){
          await page.setViewportSize({width,height:width<700?844:1000});
          // The chart takes the width of its card.
          await expect.poll(async()=>await svg.evaluate(el=>Math.abs(el.getBoundingClientRect().width-Number(el.getAttribute('width')))<1&&Number(el.getAttribute('width'))<=innerWidth),`${name}, ${width}px is laid`).toBe(true);
          const at=`${name}, ${width}px`;
          expect.soft(await svg.evaluate(printedOver),at).toEqual([]);
          // A name there is no room for stands in the lists, as every other.
          expect((await card.locator('.qsum span').allTextContents()).join(', ').split(', ').filter(x=>x!=='—')).toHaveLength(BANK_POINTS.length);
          const named=await card.locator('.qp text').allTextContents(),dots=await card.locator('.qp').count();
          testInfo.annotations.push({type:at,description:`${dots} points, ${dots-named.length} without a name`});
          if(['mikrokredit','joined','phone'].includes(name)&&width>=390)expect.soft(named.some(x=>x.includes(income)),`${at}: ${named}`).toBe(true);
          if(name==='mikrokredit'||name==='joined'||name==='phone')await card.screenshot({path:testInfo.outputPath(`names-${name}-${width}.png`)});
        }
      }
    });
  });

// An enterprise has more points than a bank: the whole table but its amounts and its rates over years.
for(const [theme,language] of [['dark','ru'],['light','uz'],['light','en']])
  test(`twenty-odd points of an enterprise stay readable (${theme}, ${language})`,async({page},testInfo)=>{
    const keys=payloads.compare.UZS.TSTA.sel['6'].pools.all.quad.map(p=>p.k);
    expect(keys.length).toBeGreaterThan(20);
    for(let seed=1;seed<=4;seed++){
      let n=seed*7919;const next=m=>(n=(n*1103515245+12345)%2147483648)%m,answer=structuredClone(payloads.compare.UZS.TSTA);
      const at=Object.fromEntries(keys.map(k=>[k,[next(5)*25,Math.round(next(12)/11*100)]]));
      for(const pool of Object.values(answer.sel['6'].pools)){pool.quad.forEach(p=>{[p.self,p.peer]=at[p.k];});halves(pool);}
      await withCompare('TSTA',answer,async()=>{
        await setup(page,{ticker:'TSTA',func:'RAT',theme,language});
        const card=page.getByTestId('quad-card'),svg=card.locator('svg.quad');
        await page.evaluate(()=>document.fonts.ready);
        for(const width of [1440,390,320]){
          await page.setViewportSize({width,height:width<700?844:1000});
          await expect.poll(async()=>await svg.evaluate(el=>Math.abs(el.getBoundingClientRect().width-Number(el.getAttribute('width')))<1&&Number(el.getAttribute('width'))<=innerWidth)).toBe(true);
          expect.soft(await svg.evaluate(printedOver),`${seed}, ${width}px`).toEqual([]);
          await sameAboveAndBelow(page,'TSTA',`${seed}, ${width}px`);
          expect.soft((await card.locator('.qp text').count())/(await card.locator('.qp').count()),`${seed}, ${width}px: named points`).toBeGreaterThan(.5);
          await noSideways(page);
          if(seed===1)await card.screenshot({path:testInfo.outputPath(`crowd-${width}.png`)});
        }
      });
    }
  });

for(const [width,language] of [[1440,'ru'],[390,'uz'],[390,'en']])
  test(`a bank shows its interest and its non-interest income together wherever the chart cannot be drawn (${width}px, ${language})`,async({page},testInfo)=>{
    const w=ru=>language==='ru'?ru:DICT[ru][language==='uz'?0:1];
    // MCBA 9 months of 2026: 4е refused (226 bn filed, 843 bn by its lines), interest income sound and not said.
    await setup(page,{ticker:'HMKB',func:'PL',width,language,view:body=>{refuse(body,'NI',6,'LINE_CHECK_FAILED');body.lines.II[6]=4547866.557;body.asFiled.NI[6].v=226232.737;body.checked[6].NI=null;
      body.pl[6]={bridge:null,flow:{error:'withheld'},withheld:[{code:'NI',form:'BANK_PL',line:'4е',filed:null,reason:'LINE_CHECK_FAILED'}]};return body;}});
    const income=page.getByTestId('bank-income');
    await expect(income.locator('div').filter({hasText:w('Процентные доходы')}).first()).toContainText(/4[\s\u00a0,]548/);
    await expect(income.locator('div').filter({hasText:w('Непроцентные доходы')}).first()).toContainText('226');
    await expect(income).toContainText(w('как в отчёте · не сходится'));
    await expect(page.getByTestId('issuer-page').locator('.wr')).toHaveCount(0);
    await page.getByTestId('pl-withheld').screenshot({path:testInfo.outputPath(`income-${width}-${language}.png`)});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    // A loss stops «Поток» too: the two incomes stay, both sound.
    await setup(page,{ticker:'HMKB',func:'PL',width:1440,language,view:body=>{for(const p of body.pl)if(!p.withheld)p.flow={error:'loss'};return body;}});
    await expect(income.locator('b')).toHaveCount(2);
    await expect(income).not.toContainText('—');
  });
