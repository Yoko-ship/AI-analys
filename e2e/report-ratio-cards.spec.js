import {test,expect} from '@playwright/test';
import {splitRatioName} from '../frontend/src/lib/reportRatioCards.js';

// BRBN 2026Q3 NSBU ratios and the CBU data of 01.11.2026, as the API serves them.
const CBU_MAIN='https://cbu.uz/upload/main.xlsx', CBU_NPL='https://cbu.uz/upload/npl.xlsx';
const ratio=(metric_code,name_ru,name_en,value,unit,extra={})=>({metric_code,name_ru,name_en,value,raw_result:value==null?null:String(value),unit,
  verification_status:value==null?'unavailable':'verified',period_end:'2026-09-30',...extra});
const report={ok:true,status:'available',period:'2026Q3',standard:'nsbu',scope:'separate',issuer:{ticker:'BRBN',name:'Biznesni rivojlantirish banki',organization_type:'bank'},sources:[],ratios:[
  ratio('book_value_per_share','Балансовая стоимость на акцию, сум','Book value per share, UZS',116.14847,'UZS_per_share'),
  ratio('price_to_book','P/BV','P/BV',0.70642,'ratio',{market_as_of:'2026-12-10'}),
  ratio('eps_basic','Базовая прибыль на акцию (EPS)','Basic EPS',null,'UZS_per_share',{reason_code:'EPS_INPUTS_MISSING',missing_inputs:['profit_ordinary','weighted_average_shares'],
    estimate:{value:5.44213,raw_result:'5.44213',note_ru:'Оценка: 47 698 199 248 обычных акций на конец периода.',note_en:'Estimate: 47 698 199 248 ordinary shares at the period end.'}}),
  ratio('issuer_pe_ttm','P/E TTM эмитента','Issuer P/E TTM',10.44551,'ratio',{market_as_of:'2026-12-10'}),
  ratio('roe','Рентабельность капитала (ROE)','Return on equity (ROE)',6.40311,'percent',
    {meaning_ru:'Сколько банк заработал на деньги акционеров.',meaning_en:'How much the bank earned on shareholders’ money.'}),
  ratio('roa','Рентабельность активов (ROA)','Return on assets (ROA)',0.87457,'percent'),
  ratio('nim','Чистая процентная маржа / средние активы','Net interest margin',2.70517,'percent'),
  ratio('cost_to_income','Операционные расходы к доходу','Cost to income',78.92828,'percent'),
  ratio('loan_reserve_coverage','Резервы к кредитному портфелю','Loan reserves to loans',0.54272,'percent'),
  ratio('provisions_to_net_interest_income','Отчисления в резервы к процентному доходу','Provisions to net interest income',76.84352,'percent'),
  ratio('cost_of_risk','Стоимость риска','Cost of risk',3.25317,'percent'),
  ratio('equity_to_assets','Капитал к активам','Equity to assets',13.52124,'percent'),
  ratio('loans_to_deposits','Кредиты к средствам клиентов','Loans to customer deposits',1.5787,'ratio'),
  ratio('liquid_to_deposits','Ликвидные средства к средствам клиентов','Liquid assets to customer deposits',29.94233,'percent'),
  ratio('forward_pe_fy1','Forward P/E (FY1)','Forward P/E (FY1)',null,'ratio',{missing_inputs:['forecast']}),
]};
const analytics={ok:true,snapshot:{period:'2025',kind:'bank'},growth:[],quarters:{rows:[]},
  cbu:{npl:{ticker:'BRBN',date:'2026-11-01',source_url:CBU_NPL,loans_bn:27054.80,npl_bn:1570.19416,npl_pct:5.80375,npl_flag:true,npl_rank:28,rank_population:35},
    main:{ticker:'BRBN',date:'2026-11-01',source_url:CBU_MAIN,assets_bn:41960.60075,loans_bn:27054.80178,equity_bn:5608.34134,deposits_bn:16285.66746}},
  sector:{npl:{date:'2026-11-01',source_url:CBU_NPL,npl_pct:3.92970},
    main:{date:'2026-11-01',source_url:CBU_MAIN,assets_bn:1070631.04295,loans_bn:672058.84238,equity_bn:154743.51669,deposits_bn:513801.66451}}};

async function setup(page,{lang='ru',theme='dark',analyticsFails=false,ratios=report.ratios,peers=[]}={}) {
  await page.addInitScript(([lang,theme])=>{
    localStorage.setItem('uz_stock_analyzer_language',lang);
    localStorage.setItem('uz_stock_analyzer_theme',theme);
    localStorage.setItem('uz_stock_analyzer_token','ratio-cards-test');
    sessionStorage.setItem('uz_sponsor_seen','1');
  },[lang,theme]);
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    let data={ok:true,items:[],rows:[],companies:[],periods:[],series:{},availability:{}};
    if(path==='/api/auth/me')data={user:{id:1,is_admin:true}};
    if(path==='/api/catalog/companies')data={ok:true,companies:[{ticker:'BRBN',company_name:'Biznesni rivojlantirish banki',sector:'finance'}]};
    if(path.startsWith('/api/catalog/index/'))data={ok:true,company_name:'Biznesni rivojlantirish banki',availability:{NSBU:{annual:[{year:2025}]}}};
    if(path.endsWith('/analytics')){
      if(analyticsFails)return route.fulfill({status:500,json:{detail:'down'}});
      data=analytics;
    }
    if(path.endsWith('/ai-report'))data={...report,ratios};
    if(path==='/api/terminal/screener')data={ok:true,rows:peers};
    return route.fulfill({json:data});
  });
}
const cards=page=>page.locator('.terminal-report-ratios .report-ratio-card');
// Cards show the title and its code (ROE) on two lines; tests name the ratio as the API does.
const card=(page,name)=>cards(page).filter({has:page.locator('.report-ratio-card-name',{hasText:splitRatioName(name).title})});

for(const theme of ['light','dark'])test(`filing ratios open as plain-language cards with CBU comparisons only where sourced (${theme})`,async({page},testInfo)=>{
  await setup(page,{theme});
  await page.setViewportSize({width:1280,height:1000});
  await page.goto('/catalog?t=BRBN&f=RAT');
  const panel=page.locator('.terminal-report-ratios');
  const view=panel.getByRole('group',{name:'Вид'});
  await expect(view.getByRole('button',{name:'Понятный вид'})).toHaveAttribute('aria-pressed','true');
  await expect(view.getByRole('button',{name:'Таблица'})).toHaveAttribute('aria-pressed','false');
  await expect(panel.getByRole('table')).toHaveCount(0);

  // Sections keep the table's order and plain-language headings.
  await expect(panel.locator('.report-ratio-group h4')).toHaveText(['Оценка','Прибыльность','Качество кредитов','Запас прочности','Прогнозные']);
  await expect(panel.locator('.report-ratio-group').first()).toContainText('дорого или дёшево стоит акция');

  // Values come from the report; nothing is benchmarked without a source.
  await expect(card(page,'Рентабельность капитала (ROE)')).toContainText('6,4');
  // One plain sentence restates the figure; the filing's own explanation waits in the «!».
  await expect(card(page,'Рентабельность капитала (ROE)').locator('.report-ratio-card-meaning')).toHaveText('На каждые 100 сум капитала акционеров — 6,4 сум прибыли в год.');
  for(const name of ['Рентабельность капитала (ROE)','P/BV','P/E TTM эмитента','Чистая процентная маржа / средние активы','Операционные расходы к доходу'])
    await expect(card(page,name).locator('.report-ratio-chip')).toHaveCount(0);
  await expect(card(page,'P/BV')).toContainText('0,71');
  await expect(card(page,'Балансовая стоимость на акцию, сум')).toContainText('116,15');
  // An estimate keeps its marker on the card; its note moves into the «!».
  await expect(card(page,'Базовая прибыль на акцию (EPS)')).toContainText('≈ 5,44');
  await expect(card(page,'Базовая прибыль на акцию (EPS)')).toContainText('по текущему числу акций');
  await expect(card(page,'Базовая прибыль на акцию (EPS)')).not.toContainText('47 698 199 248 обычных акций');
  await card(page,'Базовая прибыль на акцию (EPS)').locator('.term-info-btn').click();
  await expect(page.getByRole('tooltip')).toContainText('47 698 199 248 обычных акций');
  await page.keyboard.press('Escape');

  // NPL comes from the CBU, with the sector, date, rank and a source link.
  const npl=card(page,'Проблемные кредиты (NPL)');
  await expect(npl).toContainText('5,8');
  await expect(npl.locator('.report-ratio-chip')).toHaveText('выше сектора');
  await expect(npl.locator('.report-ratio-chip')).toHaveClass(/is-bad/);
  await expect(npl).toContainText('ЦБ на 01.11.2026');
  await expect(npl).toContainText(/сектор 3,93/);
  await expect(npl).toContainText('28-е место из 35');
  await expect(npl.getByRole('link')).toHaveAttribute('href',CBU_NPL);
  await expect(panel.locator('.report-ratio-group').nth(2).locator('.report-ratio-card').first()).toContainText('Проблемные кредиты');

  // Capital to assets shows the filing value; the comparison is CBU to CBU.
  const capital=card(page,'Капитал к активам');
  await expect(capital.locator('.report-ratio-card-value')).toContainText('13,52');
  await expect(capital.locator('.report-ratio-chip')).toHaveText('ниже сектора');
  await expect(capital).toContainText(/ЦБ на 01\.11\.2026: банк 13,37% · сектор 14,45%/);
  await expect(capital.getByRole('link')).toHaveAttribute('href',CBU_MAIN);
  await expect(card(page,'Кредиты к средствам клиентов').locator('.report-ratio-chip')).toHaveText('выше сектора');
  await expect(card(page,'Ликвидные средства к средствам клиентов').locator('.report-ratio-chip')).toHaveCount(0);

  // A missing forecast is a quiet card with its reason, not a blank.
  await expect(card(page,'Forward P/E (FY1)')).toHaveClass(/is-missing/);
  await expect(card(page,'Forward P/E (FY1)')).toContainText('—');
  await expect(panel).not.toContainText(/покрытие NPL резервами/i);
  await expect(panel.locator('.report-ratio-footer')).toContainText('Данные ЦБ на 01.11.2026');
  await expect(panel.locator('.report-ratio-footer')).toContainText('котировка 10.12.2026');
  await expect(panel.locator('.report-ratio-footer')).toContainText('не является инвестиционной рекомендацией');
  // Three cards a row on a desktop panel.
  const tops=await panel.locator('.report-ratio-group').nth(1).locator('.report-ratio-card').evaluateAll(els=>els.map(e=>Math.round(e.getBoundingClientRect().top)));
  expect(tops.filter(t=>t===tops[0]).length).toBeGreaterThanOrEqual(3);
  // The mockup's header: issuer, ticker and filing under the title, the view switch on the right.
  await expect(panel.locator('.terminal-report-ratios-head .terminal-context')).toHaveText('Biznesni rivojlantirish banki · BRBN · последний разобранный отчёт 2026Q3 · Отчётность компании');
  const [titleBox,viewBox]=await Promise.all([panel.locator('.terminal-report-ratios-head h3').boundingBox(),view.boundingBox()]);
  expect(viewBox.x).toBeGreaterThan(titleBox.x+titleBox.width);
  expect(Math.abs(viewBox.y-titleBox.y)).toBeLessThan(24);
  // The short code sits on its own line under the title, and a worded unit is smaller than the figure.
  await expect(card(page,'Рентабельность капитала (ROE)').locator('.report-ratio-card-code')).toHaveText('ROE');
  await expect(card(page,'Капитал к активам').locator('.report-ratio-card-code')).toHaveCount(0);
  const unitSize=await card(page,'Балансовая стоимость на акцию, сум').locator('.terminal-ratio-unit').evaluate(el=>[parseFloat(getComputedStyle(el).fontSize),parseFloat(getComputedStyle(el.closest('.report-ratio-card-value')).fontSize)]);
  expect(unitSize[0]).toBeLessThan(unitSize[1]);
  await panel.screenshot({path:testInfo.outputPath(`ratio-cards-${theme}.png`)});
  await panel.locator('.terminal-report-ratios-head').scrollIntoViewIfNeeded();
  await page.evaluate(()=>window.scrollBy(0,-160));
  await page.screenshot({path:testInfo.outputPath(`ratio-cards-head-${theme}.png`)});

  // The table is one click away, and the choice survives a reload.
  await view.getByRole('button',{name:'Таблица'}).click();
  await expect(view.getByRole('button',{name:'Таблица'})).toHaveAttribute('aria-pressed','true');
  await expect(cards(page)).toHaveCount(0);
  await expect(panel.getByRole('row').filter({hasText:'Рентабельность капитала (ROE)'})).toContainText('6,4');
  await page.reload();
  await expect(page.locator('.terminal-report-ratios').getByRole('row').filter({hasText:'Капитал к активам'})).toContainText('13,52');
  await page.locator('.terminal-report-ratios').getByRole('button',{name:'Понятный вид'}).click();
  await expect(card(page,'Капитал к активам')).toBeVisible();
});

test('a blank card states why no trade prices the share',async({page})=>{
  await setup(page,{ratios:[ratio('price_to_book','P/BV','P/BV',null,'ratio',{reason_code:'BOOK_OR_QUOTE_INPUTS_MISSING',
    missing_inputs:['usable_quote'],prior_trade_skipped:{reason:'NO_TRADES'}})]});
  await page.goto('/catalog?t=BRBN&f=RAT');
  await expect(card(page,'P/BV')).toHaveClass(/is-missing/);
  await expect(card(page,'P/BV')).toContainText('Сделок с акциями на бирже не было');
});

test('cards render without CBU data, in English, and fit a phone in one column',async({page})=>{
  await setup(page,{lang:'en',analyticsFails:true});
  await page.setViewportSize({width:390,height:900});
  await page.goto('/catalog?t=BRBN&f=RAT');
  const panel=page.locator('.terminal-report-ratios');
  await expect(panel.getByRole('button',{name:'Plain view'})).toHaveAttribute('aria-pressed','true');
  await expect(card(page,'Return on equity (ROE)')).toContainText('6.4');
  await expect(panel.locator('.report-ratio-chip')).toHaveCount(0);
  await expect(panel).not.toContainText('NPL');
  await expect(panel.locator('.report-ratio-footer')).toContainText('not investment advice');
  await expect(panel.locator('.report-ratio-footer')).not.toContainText('CBU');
  const boxes=await cards(page).evaluateAll(els=>els.slice(0,4).map(e=>{const r=e.getBoundingClientRect();return [Math.round(r.left),Math.round(r.right)];}));
  expect(new Set(boxes.map(b=>b[0])).size).toBe(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
});

test('the ! help opens from a card, as it does in the table',async({page})=>{
  await setup(page);
  await page.goto('/catalog?t=BRBN&f=RAT');
  const marker=card(page,'Рентабельность капитала (ROE)').locator('.term-info-btn');
  await expect(marker).toHaveText('!');
  await marker.click();
  await expect(page.getByRole('tooltip')).toContainText('Сколько банк заработал на деньги акционеров.');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
});

// A wide monitor or a zoomed-out page once spread the grid into nine narrow
// tiles a row; the panel keeps at most three cards a row and those three
// stretch across the full width instead of leaving half the screen empty.
for(const width of [1920,2560])test(`a ${width}px screen keeps three full-width cards a row`,async({page},testInfo)=>{
  await setup(page);
  await page.setViewportSize({width,height:1200});
  await page.goto('/catalog?t=BRBN&f=RAT');
  const panel=page.locator('.terminal-report-ratios');
  await expect(card(page,'Рентабельность капитала (ROE)')).toBeVisible();
  const [panelBox,parentWidth]=await panel.evaluate(el=>{const p=el.parentElement,s=getComputedStyle(p);return [el.getBoundingClientRect().toJSON(),p.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight)];});
  expect(panelBox.width).toBeGreaterThanOrEqual(parentWidth-2);
  const firstRow=await panel.locator('.report-ratio-grid').first().evaluate(g=>{const r=g.getBoundingClientRect(),c=[...g.children].slice(0,3).map(e=>e.getBoundingClientRect());return {gridRight:r.right,lastRight:c[2].right,sameTop:c.every(b=>Math.round(b.top)===Math.round(c[0].top))};});
  expect(firstRow.sameTop).toBe(true);
  expect(Math.abs(firstRow.gridRight-firstRow.lastRight)).toBeLessThanOrEqual(1);
  for(const group of await panel.locator('.report-ratio-grid').all()){
    const boxes=await group.locator('.report-ratio-card').evaluateAll(els=>els.map(e=>{const r=e.getBoundingClientRect();return {top:Math.round(r.top),width:r.width};}));
    const perRow=Math.max(...Object.values(boxes.reduce((rows,b)=>({...rows,[b.top]:(rows[b.top]||0)+1}),{})));
    expect(perRow).toBeLessThanOrEqual(3);
    for(const b of boxes)expect(b.width).toBeGreaterThanOrEqual(240);
  }
  await panel.screenshot({path:testInfo.outputPath(`ratio-cards-${width}.png`)});
});

// RV peers of the same kind and period: the cards gain a verdict, a bar and the median.
const peerRow=(ticker,extra)=>({ticker,kind:'bank',standard:'NSBU',scope:'separate',period:'2026Q3',...extra});
const bankPeers=[
  peerRow('BRBN',{pe:10.45,pb:0.71,roe:6.4,roa:0.87,nim:2.71,cost_to_income:78.9}),
  peerRow('SQBN',{pe:16.5,pb:1.8,roe:14,roa:2.1,nim:4.3,cost_to_income:45}),
  peerRow('HMKB',{pe:12,pb:1.2,roe:18,roa:3.2,nim:5,cost_to_income:42}),
  peerRow('KVTS',{pe:20,pb:2.4,roe:10,roa:1.5,nim:3.9,cost_to_income:55}),
  peerRow('UZMT',{pe:-3,pb:0.5,roe:-4,roa:-0.5,nim:1,cost_to_income:70}),
];
for(const theme of ['light','dark'])test(`peer medians give the cards a status, colour and bar (${theme})`,async({page},testInfo)=>{
  await setup(page,{theme,peers:bankPeers});
  await page.setViewportSize({width:1440,height:1000});
  await page.goto('/catalog?t=BRBN&f=RAT');
  const pb=card(page,'P/BV');
  await expect(pb.locator('.report-ratio-chip')).toHaveText('дешевле аналогов');
  await expect(pb.locator('.report-ratio-chip')).toHaveClass(/is-good/);
  await expect(pb.locator('.report-ratio-bar i')).toHaveClass(/is-good/);
  await expect(pb.locator('.report-ratio-ref')).toHaveText('Медиана 4 аналогов · 2026Q3 — 1,5 ×');
  await expect(pb.locator('.report-ratio-card-meaning')).toHaveText('За 100 сум собственного капитала на бирже платят 71 сум.');
  // Loss-makers leave the P/E median: three peers remain.
  await expect(card(page,'P/E TTM эмитента').locator('.report-ratio-ref')).toContainText('Медиана 3 аналогов');
  await expect(card(page,'P/E TTM эмитента').locator('.report-ratio-chip')).toHaveText('дешевле аналогов');
  const roe=card(page,'Рентабельность капитала (ROE)');
  await expect(roe.locator('.report-ratio-chip')).toHaveText('хуже аналогов');
  await expect(roe.locator('.report-ratio-chip')).toHaveClass(/is-warn/);
  // ROA 0.87 is under half the 1.8 median: a red card.
  const roa=card(page,'Рентабельность активов (ROA)');
  await expect(roa.locator('.report-ratio-chip')).toHaveClass(/is-bad/);
  await expect(roa).toHaveClass(/is-alert/);
  // A ratio the peers do not report stays a plain card.
  await expect(card(page,'Резервы к кредитному портфелю').locator('.report-ratio-chip, .report-ratio-bar')).toHaveCount(0);
  // Cost to income: lower is better, so above the 50% median reads worse.
  const cir=card(page,'Операционные расходы к доходу');
  await expect(cir.locator('.report-ratio-chip')).toHaveText('хуже аналогов');
  await expect(cir.locator('.report-ratio-ref')).toContainText('Медиана 4 аналогов · 2026Q3 — 50%');
  // CBU figures keep their own source rather than the peer median.
  await expect(card(page,'Капитал к активам').locator('.report-ratio-ref')).toContainText('ЦБ на 01.11.2026');
  // A card face is short: no card grows past a few lines of text.
  const heights=await cards(page).evaluateAll(els=>els.map(e=>e.getBoundingClientRect().height));
  expect(Math.max(...heights)).toBeLessThanOrEqual(220);
  await page.locator('.terminal-report-ratios').screenshot({path:testInfo.outputPath(`ratio-cards-peers-${theme}.png`)});
});

// Latest NSBU filings, 30.09.2026: D/E is all liabilities over equity (F1 770 / 480), as in the screener.
const DE={BIOK:0.28272,BNGP:0.34389,URTS:16.75798,UZTL:3.12095,UZMK:1.10235,QATT:0.35116,OTNGK:1.81469};
const leverage=(ticker,loans,extra={})=>[
  ratio('liabilities_to_equity','Долг / капитал (D/E)','Debt / equity (D/E)',DE[ticker],'ratio',{meaning_ru:'Все обязательства / собственный капитал.',...extra}),
  ratio('interest_debt_to_equity','Кредиты / капитал','Loans / equity',loans,'ratio',{meaning_ru:'Только кредиты, займы и аренда.'}),
];
const payables={flags:['OTHER_PAYABLES_DOMINATE'],note_ru:'99 % обязательств — не кредиты, а прочие долги (стр. 760).'};
for(const width of [1280,390])for(const [ticker,loans,figure,chip,extra] of [
  ['BIOK',0,'Кредитов нет','лучше аналогов'],
  ['BNGP',0.0000246,'< 0,01 ×','лучше аналогов'],
  ['UZTL',2.13428,'2,13 ×','хуже аналогов'],
  ['URTS',0,'Кредитов нет',null,payables],
])test(`${ticker}: D/E counts all liabilities and loans stand apart (${width}px)`,async({page},testInfo)=>{
  const peers=Object.entries(DE).map(([t,de])=>({ticker:t,kind:'industry',standard:'NSBU',scope:'separate',period:'2026Q3',de}));
  await setup(page,{ratios:leverage(ticker,loans,extra),peers,analyticsFails:true});
  await page.route('**/api/catalog/companies**',r=>r.fulfill({json:{ok:true,companies:[{ticker,company_name:ticker,sector:'industry'}]}}));
  await page.route('**/ai-report**',r=>r.fulfill({json:{...report,issuer:{ticker,name:ticker,organization_type:'non_financial'},ratios:leverage(ticker,loans,extra)}}));
  await page.setViewportSize({width,height:900});
  await page.goto(`/catalog?t=${ticker}&f=RAT`);
  const de=cards(page).and(page.locator('[data-metric="liabilities_to_equity"]'));
  const loanCard=cards(page).and(page.locator('[data-metric="interest_debt_to_equity"]'));
  await expect(de.locator('.report-ratio-card-value')).toHaveText(`${DE[ticker].toLocaleString('ru-RU',{maximumFractionDigits:2})} ×`);
  await expect(loanCard.locator('.report-ratio-card-value')).toHaveText(figure);
  await expect(loanCard.locator('.report-ratio-chip')).toHaveCount(0);
  if(chip)await expect(de.locator('.report-ratio-chip')).toHaveText(chip);
  else{
    // Participants' money on an exchange is not ranked against producers' debt.
    await expect(de).toContainText('не кредиты, а прочие долги');
    await expect(de).not.toHaveClass(/is-alert/);
    await expect(de.locator('.report-ratio-chip')).toHaveCount(0);
  }
  // The sentence fits its two lines; nothing is cut off.
  for(const c of [de,loanCard])expect(await c.locator('.report-ratio-card-meaning').evaluate(e=>e.scrollHeight-e.clientHeight)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.locator('.report-ratio-cards').screenshot({path:testInfo.outputPath('leverage.png')});
});
