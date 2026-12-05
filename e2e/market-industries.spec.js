import {chooseMapArea} from './helpers/map-controls.js';
import {test, expect} from '@playwright/test';
import {selectLanguage, toggleTheme} from './language-control.js';
import {openIndustryChooser, chooseIndustry} from './industry-control.js';

const tickers = ['IPTB', 'IPTBP', 'UZNF', 'DORI', 'CBSK', 'PLST', 'PLSTP', 'UZGF', 'UZGFP', 'ORGS', 'UVGT', 'MIQE', 'BNGP', 'BNGPP', 'NEW'];
const preferred = new Set(['IPTBP', 'PLSTP', 'UZGFP', 'BNGPP']);
async function openMarket(page, url = '/market', user = {id: 2}, changes = {}, listings = tickers, tradeDay = '2026-11-06') {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    sessionStorage.setItem('uz_sponsor_seen', '1');
    localStorage.setItem('uz_stock_analyzer_theme', 'light');
  });
  if (user) await page.addInitScript(() => localStorage.setItem('uz_stock_analyzer_token', 'role-test'));
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    let data = {ok: true};
    if (url.pathname === '/api/companies') data = {companies: listings.map(ticker => ({ticker, company_name: `${ticker} issuer`, sector: 'other'}))};
    if (url.pathname === '/api/securities') data = {ok: true, securities: Object.fromEntries(listings.map(ticker => [ticker, {
      ticker, type: 'stock', isin: `UZ-${ticker}`, sector: ['UZGF', 'UZGFP', 'PLST', 'PLSTP'].includes(ticker) ? 'mining' : ticker === 'DORI' ? 'manufacturing' : 'other',
      is_preferred: preferred.has(ticker),
    }]))};
    if (url.pathname === '/api/market/stocks') data = {stocks: listings.map(ticker => ({ticker, name: `${ticker} issuer`, type: 'stock', isin: `UZ-${ticker}`,
      last_price: 110, close_price: 100, volume: 1e6, quantity: 100, trade_count: 2, last_trade_date: tradeDay}))};
    if (url.pathname === '/api/market/changes') data = {ok: true, changes};
    if (url.pathname === '/api/auth/me') return route.fulfill({status: user ? 200 : 401, json: {user}});
    if (url.pathname.startsWith('/api/price-history/')) data = {ok: true, points: [
      {date: '2026-11-04', close: 100}, {date: '2026-11-05', close: 105}, {date: '2026-11-06', close: 110},
    ]};
    return route.fulfill({json: data});
  });
  await page.goto(url);
  return errors;
}
const tiles = page => page.locator('.heatmap-tree-tile');

for (const width of [1440, 390]) test(`treemap outlines the company and nearest industry at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 900});
  await openMarket(page, '/heatmap');
  await chooseMapArea(page, 'equal');
  const map = page.locator('.heatmap-tree');
  await expect(map).toHaveCSS('border-radius', '0px');
  const highlight = map.locator('.heatmap-group-highlight');
  const activeHeading = map.locator('.heatmap-tree-label.is-highlighted');
  const bank = tiles(page).and(page.locator('[data-ticker="IPTB"]'));
  const preferredBank = tiles(page).and(page.locator('[data-ticker="IPTBP"]'));
  const banks = map.locator('.heatmap-tree-label[data-group="banks"]');
  const dori = tiles(page).and(page.locator('[data-ticker="DORI"]'));
  const pharma = map.locator('.heatmap-tree-label[data-group="pharma-wholesale"]');

  const expectHighlight = async (heading, tile) => {
    await expect(highlight).toHaveCount(1);
    await expect(heading).toHaveClass(/\bis-highlighted\b/);
    await expect(activeHeading).toHaveCount(1);
    await expect(highlight).toHaveCSS('pointer-events', 'none');
    await expect(highlight).toHaveCSS('border-top-width', '2px');
    const outline = await highlight.boundingBox(), label = await heading.boundingBox();
    expect(outline.x).toBeCloseTo(label.x, 0);
    expect(outline.y).toBeCloseTo(label.y, 0);
    expect(outline.width).toBeCloseTo(label.width, 0);
    const purple = await highlight.evaluate(el => getComputedStyle(el).borderTopColor);
    await expect(heading).toHaveCSS('background-color', purple);
    if (tile) {
      await expect(tile).toHaveCSS('outline-style', 'solid');
      await expect(tile).toHaveCSS('outline-width', '2px');
      await expect(tile).toHaveCSS('outline-color', purple);
      await expect(tile).toHaveCSS('outline-offset', '-2px');
    }
  };

  await expect(banks).toHaveText('Банки');
  if (width === 390) {
    await expect(map.locator('.heatmap-tree-label[data-group="electrical-installation"]')).toHaveCount(0);
    const orgs = tiles(page).and(page.locator('[data-ticker="ORGS"]'));
    await orgs.hover();
    await expectHighlight(map.locator('.heatmap-tree-label[data-sector="construction"]'), orgs);
  }
  await bank.hover();
  await expectHighlight(banks, bank);
  const bankOutline = await highlight.getAttribute('style');
  await preferredBank.hover();
  await expectHighlight(banks, preferredBank);
  await expect(bank).toHaveCSS('outline-style', 'none');
  await expect(highlight).toHaveAttribute('style', bankOutline);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => { document.body.dataset.theme = theme; document.documentElement.dataset.theme = theme; }, theme);
    await expectHighlight(banks, preferredBank);
    await page.screenshot({path: testInfo.outputPath(`industry-highlight-${theme}.png`)});
  }
  await page.mouse.move(0, 0);
  await expect(highlight).toHaveCount(0);
  await expect(preferredBank).toHaveCSS('outline-style', 'none');
  await banks.hover();
  await expectHighlight(banks);
  if (width === 1440) {
    const {x} = await map.boundingBox();
    const heading = await banks.boundingBox();
    const y = heading.y + heading.height / 2;
    expect(await map.evaluate((el, {x, y}) => document.elementFromPoint(x, y) === el, {x, y})).toBe(true);
    await page.mouse.move(x, y);
    await expect(highlight).toHaveCount(0);
    await expect(activeHeading).toHaveCount(0);
  }
  await dori.hover();
  await expectHighlight(pharma, dori);
  await expect(preferredBank).toHaveCSS('outline-style', 'none');
  await expect(highlight).not.toHaveAttribute('style', bankOutline);
  await page.mouse.move(0, 0);
  await expect(highlight).toHaveCount(0);
  await expect(activeHeading).toHaveCount(0);
  await expect(dori).toHaveCSS('outline-style', 'none');
  await page.keyboard.press('Tab');
  await bank.focus();
  await expectHighlight(banks, bank);
  await bank.blur();
  await expect(highlight).toHaveCount(0);
  await expect(activeHeading).toHaveCount(0);
  await expect(bank).toHaveCSS('outline-style', 'none');

  if (width === 1440) {
    // Switching input methods should update the same highlight even when
    // the pointer stays on a heading while the keyboard moves focus.
    await banks.hover({position: {x: 12, y: 10}});
    await page.keyboard.press('Tab');
    await dori.focus();
    await expect(dori).toBeFocused();
    await expectHighlight(pharma, dori);
    await banks.hover({position: {x: 14, y: 10}});
    await expectHighlight(banks);
    await expect(dori).not.toHaveClass(/\bis-highlighted\b/);
  }
});

for (const width of [1440, 390]) test(`heatmap hover shows an industry quote card at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 900});
  const errors = await openMarket(page, '/heatmap', {id:1,is_admin:true});
  await chooseMapArea(page, 'equal');
  const tile = page.locator('.heatmap-tree-tile[data-ticker="IPTB"]');
  await tile.hover();
  const card = page.getByRole('dialog', {name: 'Обзор компании IPTB', exact: true});
  await expect(card).toBeVisible();
  await expect(card.locator('.heatmap-preview-industry')).toContainText('Банки');
  await expect(card.locator('.heatmap-preview-name')).toHaveText('IPTB issuer');
  await expect(card.locator('.heatmap-preview-price')).toContainText('110');
  await expect(card.locator('.heatmap-preview-change')).toContainText('+10');
  await expect(card.locator('[data-peer]')).toHaveCount(2);
  await expect(card.locator('[data-peer="IPTBP"]')).toBeVisible();
  await expect(card.locator('[data-peer="UZNF"]')).toHaveCount(0);
  await expect(card.locator('svg')).toHaveCount(2);
  await expect(page.locator('.heatmap-group-highlight')).toHaveAttribute('data-group', 'banks');
  await expect(tile).not.toHaveAttribute('title');
  await card.hover(); // Users can move into the card to read and scroll it.
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => { document.body.dataset.theme = theme; document.documentElement.dataset.theme = theme; }, theme);
    const box = await card.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(8);
    expect(box.x + box.width).toBeLessThanOrEqual(width - 8);
    expect(box.y).toBeGreaterThanOrEqual(8);
    expect(box.y + box.height).toBeLessThanOrEqual(892);
    await page.screenshot({path: testInfo.outputPath(`heatmap-hover-${theme}.png`)});
  }
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await expect(tile).toBeFocused();
  await tile.blur();
  await tile.focus();
  await expect(card).toBeVisible();
  // The virtual popover anchor is also the keyboard trigger. Refocusing it
  // while the card is open must not count as leaving the preview.
  await tile.evaluate(element => { element.blur(); element.focus(); });
  await expect(card).toBeVisible();
  await page.locator('.heatmap-tree-tile[data-ticker="IPTBP"]').focus();
  await expect(page.getByRole('dialog', {name: 'Обзор компании IPTBP', exact: true})).toBeVisible();
  await tile.focus();
  await expect(card).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(card.getByRole('button', {name: 'Закрыть обзор'})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await page.locator('.heatmap-tree-tile[data-ticker="DORI"]').hover();
  const other = page.getByRole('dialog', {name: 'Обзор компании DORI', exact: true});
  await expect(other).toBeVisible();
  await expect(other.locator('[data-peer]')).toHaveCount(1);
  await page.mouse.move(0, 0);
  await expect(other).toHaveCount(0);
  await tile.click();
  await expect(page).toHaveURL(/\/company\/IPTB$/);
  expect(errors).toEqual([]);
});

for (const width of [1440, 390]) test(`market classifications filter table, map and totals at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 1000});
  const errors = await openMarket(page);
  const select = page.locator('.market-industry-trigger');
  const menu = await openIndustryChooser(page);
  await expect(menu.locator('button[data-value="finance"]')).toContainText('Финансы и страхование');
  await expect(menu.locator('button[data-value="group:funds"]')).toContainText('Инвестиционные фонды');
  await chooseIndustry(page, 'group:banks');
  await expect(page.locator('.market-table tbody tr')).toHaveCount(2);
  await expect(page.locator('.market-table tbody')).toContainText('IPTBP');
  await expect(page.locator('.market-table tbody')).not.toContainText('UZNF');
  await page.locator('.market-view-toggle button[title="Карта рынка"]').click();
  await expect(tiles(page)).toHaveCount(2);
  await expect(select).toHaveAttribute('data-value', 'group:banks');
  await expect(page.locator('.market-stats-scope-chip')).toContainText('Банки');
  await expect(page.locator('.market-stat-card.is-turnover > strong')).toHaveText('2M');
  await chooseIndustry(page, 'finance');
  await expect(tiles(page)).toHaveCount(3);
  await expect(page.locator('.heatmap-tree-subgroup[data-group="banks"]')).toContainText('Банки');
  await expect(page.locator('.heatmap-tree-subgroup[data-group="funds"]')).toContainText('Инвестиционные фонды');
  await chooseIndustry(page, 'group:geophysics');
  await expect(tiles(page)).toHaveCount(2);
  await expect(tiles(page).first()).toHaveAttribute('data-sector', 'professional');
  await page.locator('.market-subtype-control').getByRole('button', {name: 'Привилегированные', exact: true}).click();
  await expect(tiles(page)).toHaveCount(1);
  await expect(tiles(page)).toHaveAttribute('data-ticker', 'UZGFP');
  await page.locator('.market-subtype-control').getByRole('button', {name: 'Все', exact: true}).click();
  await chooseIndustry(page, 'group:funds');
  await page.locator('.market-subtype-control').getByRole('button', {name: 'Привилегированные', exact: true}).click();
  await expect(tiles(page)).toHaveCount(0);
  await expect(select).toHaveAttribute('data-value', 'group:funds');
  await expect(page.locator('.heatmap-empty-state')).toContainText('Нет бумаг под выбранные фильтры');
  await page.locator('.heatmap-empty-state').getByRole('button', {name: 'Сбросить фильтры'}).click();
  await expect(tiles(page)).toHaveCount(tickers.length);
  await expect(select).toHaveAttribute('data-value', '');
  await chooseMapArea(page, 'equal');
  for (const [ticker, sector, group] of [['DORI','trade','pharma-wholesale'], ['CBSK','trade','trading-complexes'], ['PLSTP','manufacturing','chemicals'], ['UZGF','professional','geophysics'], ['ORGS','construction','electrical-installation'], ['UVGT','manufacturing','rail-repair'], ['MIQE','mining','well-services'], ['NEW','other','']]) {
    const tile = page.locator(`.heatmap-tree-tile[data-ticker="${ticker}"]`);
    await expect(tile).toHaveAttribute('data-sector', sector);
    await expect(tile).toHaveAttribute('data-group', group);
  }
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await toggleTheme(page);
    await openIndustryChooser(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const bounds = await menu.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(8);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 8);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(1000 - 8);
    await page.screenshot({path: testInfo.outputPath(`industry-menu-${width}-${theme}.png`)});
    await page.keyboard.press('Escape');
    await expect(select).toBeFocused();
  }
  await openIndustryChooser(page);
  const search = menu.getByRole('searchbox');
  await expect(search).toBeFocused();
  await search.fill('гео');
  await expect(menu.locator('button[data-value="group:geophysics"]')).toBeVisible();
  await expect(menu.locator('button[data-value="group:banks"]')).toHaveCount(0);
  await search.fill('no-such-industry');
  await expect(menu.getByRole('status')).toHaveText('Ничего не найдено');
  await menu.getByRole('button', {name: 'Очистить поиск', exact: true}).click();
  await expect(search).toBeFocused();
  await expect(menu.locator('button[data-value="group:banks"]')).toBeVisible();
  await search.fill('Банки');
  await search.press('Tab'); // clear search
  await page.keyboard.press('Tab'); // all industries
  await page.keyboard.press('Tab'); // parent section
  await page.keyboard.press('Tab'); // subgroup
  await expect(menu.locator('button[data-value="group:banks"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(select).toBeFocused();
  await expect(tiles(page)).toHaveCount(2);
  await openIndustryChooser(page);
  await expect(menu.locator('button[data-value="group:banks"]')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await selectLanguage(page, 'en');
  await chooseIndustry(page, 'group:pharma-wholesale');
  await expect(tiles(page)).toHaveCount(1);
  await expect(page.locator('.market-stats-scope-chip')).toContainText('Pharmaceutical wholesale');
  await selectLanguage(page, 'uz');
  await openIndustryChooser(page);
  await expect(menu.locator('button[data-value="group:banks"]')).toContainText('Banklar');
  expect(errors).toEqual([]);
});

for (const [role, user] of [['guest',null], ['member',{id:2}], ['pro',{id:3,pro_access:true}], ['moderator',{id:4,admin_role:'moderator'}]]) {
  test(`heatmap previews and performance filters are admin-only: ${role}`, async ({page}) => {
    const previewRequests=[];
    page.on('request',request=>{if(/\/api\/(price-history|news\/ticker)\//.test(request.url()))previewRequests.push(request.url());});
    await openMarket(page, '/heatmap', user);
    await expect(page.locator('.heatmap-performance-trigger')).toHaveCount(0);
    if (!user) {
      await expect(page.getByRole('heading',{name:'Войти в UZ Stock Analyzer'})).toBeVisible();
      await expect(tiles(page)).toHaveCount(0);
      expect(previewRequests).toEqual([]);
      return;
    }
    await expect(page.getByRole('group',{name:'Период изменения',exact:true})).toBeVisible();
    const tile=tiles(page).first();
    await tile.hover();
    await tile.focus();
    await expect(tile).not.toHaveAttribute('aria-haspopup','dialog');
    await expect(tile).toHaveAttribute('title', /.+/);
    await expect(page.locator('.heatmap-group-highlight')).toHaveCount(1);
    await expect(page.locator('.heatmap-preview')).toHaveCount(0);
    expect(previewRequests).toEqual([]);
    await page.getByRole('group',{name:'Период изменения',exact:true}).getByRole('button',{name:'1М',exact:true}).click();
    await expect(page.locator('.heatmap-performance-trigger')).toHaveCount(0);
  });
}

for (const width of [1440, 390]) test(`Performance Chart opens the sector's issuer charts at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 900});
  const errors = await openMarket(page, '/market', {id: 2}, {
    IPTB: {'1w': {pct: 5}, stats: {'1w': {value: 300}}},
    IPTBP: {'1w': {pct: -3}, stats: {'1w': {value: 100}}},
  }, [...tickers, 'INFB', 'ORFI', 'DRBK']);
  const batches = [];
  await page.route('**/api/quotes/series?**', route => {
    const tickers = new URL(route.request().url()).searchParams.get('tickers').split(',').sort();
    batches.push(tickers);
    return route.fulfill({json: {ok: true, series: {
      INFB: [['20260828', 1000, 100]],
      ORFI: [['20210726', 570, 100], ['20210727', 573.95, 200]],
      DRBK: [],
      IPTB: [['20260603', 98, 30, 97, 99, 96, 3], ['20260902', 101, 80, 104, 105, 100, 7], ['20261106', 110, 90, 100, 115, 99, 8]],
      UZNF: [['20260508', 100, 150, null, null, null, null], ['20261106', 97, 130, null, null, null, null]],
    }}});
  });
  const entry = page.getByRole('button', {name: 'Динамика секторов', exact: true});
  await expect(entry).toBeVisible();
  await entry.click();
  const weekly = page.getByRole('region', {name: 'За неделю', exact: true});
  const finance = weekly.getByRole('button', {name: /Финансы и страхование/});
  await expect(finance).toContainText('+3');
  await expect(finance).toContainText('2/6');
  await page.screenshot({path:testInfo.outputPath('sector-rankings.png')});
  await finance.click();
  const cards = page.locator('.sector-chart-card');
  await expect(cards).toHaveCount(1);
  await expect(cards.filter({hasText:'IPTB issuer'}).getByRole('img', {name: /Свечи/})).toBeVisible();
  await page.getByRole('combobox',{name:'Тип графика'}).selectOption('line');
  await expect(cards.locator('.sector-chart-top strong')).toHaveText(['IPTB','UZNF']);
  await expect(cards.filter({hasText:'UZNF issuer'}).getByRole('img', {name:'Цены закрытия'})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath('issuer-charts.png')});
  expect(batches).toEqual([['DRBK','INFB','IPTB','IPTBP','ORFI','UZNF']]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await cards.filter({hasText:'IPTB issuer'}).click();
  await expect(page).toHaveURL(/\/company\/IPTB/i);
  await page.goBack();
  await expect(cards).toHaveCount(2);
  await page.goBack();
  await expect(finance).toBeVisible();
  await page.goto('/issuers');
  for (const ticker of ['INFB','ORFI','DRBK']) {
    await expect(page.getByRole('button',{name:ticker,exact:true})).toBeVisible();
  }
  expect(errors).toEqual([]);
});


test('remaining sector periods appear below the week and open their own returns and turnover', async ({page}) => {
  const periods = [
    ['1m','За месяц'], ['3m','За 3 месяца'], ['6m','За 6 месяцев'],
    ['1y','За год'], ['ytd','С начала года'],
  ];
  const changes = {IPTB: {stats:{}}, IPTBP: {stats:{}}};
  periods.forEach(([code], i) => {
    changes.IPTB[code] = {pct: 4 * (i + 1)};
    changes.IPTB.stats[code] = {value: 30 * (i + 1)};
    changes.IPTBP[code] = {pct: 0};
    changes.IPTBP.stats[code] = {value: 10 * (i + 1)};
  });
  await openMarket(page, '/market?view=performance', {id:2}, changes, ['IPTB','IPTBP']);
  await page.route('**/api/quotes/series?**', route => route.fulfill({json:{
    ok:true, series:{IPTB:[['20261105',100,30,99,101,98,1],['20261106',110,90,100,111,99,2]]},
  }}));
  await expect(page.locator('.sector-rankings h2')).toHaveText(['За сессию','За неделю',...periods.map(([,title]) => title)]);
  const weekly = await page.getByRole('region', {name:'За неделю'}).boundingBox();
  const monthly = await page.getByRole('region', {name:'За месяц'}).boundingBox();
  expect(monthly.y).toBeGreaterThanOrEqual(weekly.y + weekly.height);
  for (const [i, [code, title]] of periods.entries()) {
    const finance = page.getByRole('region', {name:title, exact:true}).getByRole('button', {name:/Финансы и страхование/});
    await expect(finance.locator('b')).toHaveText('+' + 3 * (i + 1) + '%');
    await finance.click();
    await expect(page).toHaveURL(new RegExp('period=' + code + '(?:&|$)'));
    await expect(page.getByRole('heading', {name:'Финансы и страхование · ' + title})).toBeVisible();
    const card = page.locator('.sector-chart-card').filter({hasText:'IPTB issuer'});
    await expect(card.locator('.sector-chart-top b')).toHaveText('+' + 4 * (i + 1) + '%');
    await expect(card.getByText('Оборот · ' + 30 * (i + 1) + ' UZS', {exact:true})).toBeVisible();
    await page.goBack();
  }
});

test('Performance Chart batches a paginated sector and retries unavailable history', async ({page}) => {
  const listings = Array.from({length:15}, (_, i) => 'TEST'+String(i+1).padStart(2,'0'));
  await openMarket(page, '/heatmap', {id:2}, {}, listings);
  const requests = [];
  await page.route('**/api/quotes/series?**', route => {
    const params = new URL(route.request().url()).searchParams;
    const batch = params.get('tickers').split(',');
    requests.push(batch);
    if (requests.length === 1) return route.fulfill({status:503, json:{ok:false}});
    const series = Object.fromEntries(batch.filter(ticker => !['TEST01','TEST03'].includes(ticker)).map(
      ticker => [ticker,[['20261105',100,10],['20261106',101,12]]]));
    return route.fulfill({json:{ok:true,series:params.get('interval') === 'hour' ? {} : series}});
  });
  await page.getByRole('button', {name:'Динамика секторов',exact:true}).click();
  await page.getByRole('region',{name:'За сессию'}).getByRole('button',{name:/Прочее/}).click();
  const cards = page.locator('.sector-chart-card');
  const retry = page.getByRole('button',{name:'Повторить',exact:true});
  await expect(retry).toBeVisible();
  await expect(cards).toHaveCount(0);
  await page.getByRole('combobox',{name:'Тип графика'}).selectOption('line');
  await retry.click();
  await expect(cards).toHaveCount(12);
  for (const [width, columns] of [[2530,4], [1050,3], [390,1]]) {
    await page.setViewportSize({width,height:900});
    await expect.poll(() => cards.evaluateAll(nodes => {
      const firstTop = nodes[0].getBoundingClientRect().top;
      return nodes.filter(node => node.getBoundingClientRect().top === firstTop).length;
    })).toBe(columns);
  }
  await expect(cards.last()).toContainText('TEST14');
  await page.getByRole('button',{name:'Далее',exact:true}).click();
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('TEST15');
  const loadedRequests = requests.length;
  await page.getByRole('button',{name:'Назад',exact:true}).click();
  await expect(cards).toHaveCount(12);
  expect(requests.length).toBe(loadedRequests);
  await page.getByRole('button',{name:'Далее',exact:true}).click();
  await page.reload();
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('TEST15');
  // Two daily closes in one week produce a single weekly point, too few for a line.
  await page.getByRole('button',{name:'Неделя',exact:true}).click();
  await expect(page.getByText('За выбранный период нет графиков.')).toBeVisible();
  await expect(cards).toHaveCount(0);
  await page.getByRole('button',{name:'День',exact:true}).click();
  await expect(cards).toContainText('TEST15');
  await page.getByRole('button',{name:'Внутри дня',exact:true}).click();
  await expect(page.getByText('За выбранный период нет графиков.')).toBeVisible();
  await expect(cards).toHaveCount(0);
  await expect(page.locator('.sector-pages')).toHaveCount(0);
});

test('UPOS volume stays readable beside the September block trade', async ({page}) => {
  await openMarket(page, '/market?view=performance', {id:2}, {}, ['UPOS'], '2026-12-03');
  // Openinfo daily history for ordinary shares UZ7005280001.
  const series = [
    ['20260910',14500,37536612,14500,14500,14250,2589],
    ['20260916',18132,3909686279,18132,18132,14500,269296],
    ['20261202',31005.01,1388090,30200,34099,30200,44],
  ];
  await page.route('**/api/quotes/series?**', route => route.fulfill({json:{ok:true,series:{UPOS:series}}}));
  await page.getByRole('region',{name:'За сессию'}).getByRole('button').click();
  const card = page.locator('.sector-chart-card');
  await expect(card.getByText('Объём, шт.',{exact:true})).toBeVisible();
  await expect(card.getByText('лог.',{exact:true})).toBeVisible();
  const bars = card.locator('.plot-volume');
  await expect(bars).toHaveCount(3);
  const heights = await bars.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().height));
  expect(heights[2]).toBeGreaterThan(5);
  expect(heights[2]).toBeLessThan(heights[0]);
  expect(heights[0]).toBeLessThan(heights[1]);
  await expect(bars.last().locator('title')).toContainText(/44 шт/);
  await page.getByRole('button',{name:'Месяц',exact:true}).click();
  await expect(bars).toHaveCount(2);
  await expect(bars.first().locator('title')).toContainText(/271\s?885 шт/);
});

test('IPTB and HMKB draw the selected candle style across rounded and incomplete sessions', async ({page}) => {
  await openMarket(page, '/market?view=performance', {id:2}, {
    IPTB: {'1w': {pct: 11.62}}, HMKB: {'1w': {pct: -0.01}},
  }, ['IPTB','HMKB'], '2026-12-02');
  await page.route('**/api/quotes/series?**', route => route.fulfill({json:{ok:true,series:{
    IPTB: [
      ['20261120',6.05,70044073,6.52,6.6,6.050000190734863,11237998],
      ['20261201',7.69,80740307,7.6,7.7,7.489999771118164,10578045],
      ['20261202',7.8,4000749533,7.69,7.95,7.559999942779541,510048520],
    ],
    HMKB: [
      ['20261020',103.8,373233057,99.3,110,99.30000305175781,3652281],
      ['20261130',110,100,null,null,null,1],
      ['20261201',111,140502207,111.99,111.99,109,1270851],
      ['20261202',111.18,636528858,111.5,111.99,105,5879934],
    ],
  }}}));
  await page.getByRole('region',{name:'За неделю'}).getByRole('button',{name:/Финансы и страхование/}).click();
  const style = page.getByRole('combobox',{name:'Тип графика'});
  const chart = ticker => page.locator('.sector-chart-card').filter({hasText:ticker+' issuer'}).getByRole('img');
  for (const ticker of ['IPTB','HMKB']) await expect(chart(ticker).locator('rect')).toHaveCount(3);
  const card = ticker => page.locator('.sector-chart-card').filter({hasText:ticker+' issuer'});
  for (const theme of ['dark','light']) {
    await page.evaluate(theme => { document.body.dataset.theme = document.documentElement.dataset.theme = theme; }, theme);
    const up = await chart('IPTB').locator('.plot-up rect').first().evaluate(el => getComputedStyle(el).fill);
    const down = await chart('IPTB').locator('.plot-down rect').first().evaluate(el => getComputedStyle(el).fill);
    expect(up).not.toBe(down);
    await expect(card('IPTB').locator('.sector-chart-top b')).toHaveCSS('color', up);
    await expect(card('HMKB').locator('.sector-chart-top b')).toHaveCSS('color', down);
    const volume = card('HMKB').locator('.plot-volume');
    await expect(volume.nth(0)).toHaveCSS('fill', up);
    await expect(volume.nth(1)).not.toHaveCSS('fill', up);
    await expect(volume.nth(1)).not.toHaveCSS('fill', down);
    await expect(volume.nth(2)).toHaveCSS('fill', down);
  }
  const dailyBodies = await chart('IPTB').locator('rect').evaluateAll(nodes => nodes.map(node => node.getAttribute('y')));
  await style.selectOption('hollow');
  await expect(chart('IPTB').locator('rect[fill]')).toHaveCount(2);
  await style.selectOption('ohlc');
  await expect(chart('HMKB').locator('path')).toHaveCount(3);
  await style.selectOption('heikin');
  await expect(chart('IPTB').locator('rect')).toHaveCount(3);
  expect(await chart('IPTB').locator('rect').evaluateAll(nodes => nodes.map(node => node.getAttribute('y')))).not.toEqual(dailyBodies);
  await style.selectOption('line');
  await expect(chart('HMKB').locator('polyline.plot-close')).toBeVisible();
  expect((await chart('HMKB').locator('polyline.plot-close').getAttribute('points')).split(' ')).toHaveLength(4);
});

for (const width of [1440,390]) test(`issuer chart toolbar applies styles, technical analysis, intervals and date at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width,height:900});
  await openMarket(page, '/market', {id:2});
  const bars = Array.from({length:240}, (_, i) => {
    const date = new Date(Date.UTC(2026,10,6) - (239-i)*86400000).toISOString().slice(0,10);
    const open = 100+i%23, close = open+(i%2 ? 2 : -1);
    return [date,close,240,open,open+4,open-3,12];
  });
  const queries = [];
  await page.route('**/api/quotes/series?**', route => {
    const q = new URL(route.request().url()).searchParams;
    queries.push(q);
    const day = q.get('as_of') || '2026-11-06';
    const points = q.get('interval') === 'hour' ? [[day+'T10:00',105,210,100,108,98,2],[day+'T11:00',106,212,105,109,99,2]] : bars.filter(p => p[0]<=day);
    return route.fulfill({json:{ok:true,series:{IPTB:points,UZNF:points}}});
  });
  await page.getByRole('button',{name:'Динамика секторов',exact:true}).click();
  await page.getByRole('region',{name:'За сессию'}).getByRole('button',{name:/Финансы и страхование/}).click();
  const style = page.getByRole('combobox',{name:'Тип графика'});
  await expect(style).toBeVisible();
  const chart = page.locator('.sector-chart-card').filter({hasText:'IPTB issuer'}).getByRole('img');
  if (width === 1440) await page.setViewportSize({width:2523,height:900});
  const wick = chart.locator('.plot-up line').first();
  await expect(wick).toHaveCSS('vector-effect','non-scaling-stroke');
  await expect(wick).toHaveCSS('shape-rendering',/^crispedges$/i);
  const axis = page.locator('.sector-chart-plot small').first();
  expect(await axis.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(13);
  expect((await chart.boundingBox()).height).toBeGreaterThanOrEqual(width === 1440 ? 180 : 145);
  await page.setViewportSize({width,height:900});
  for (const [value,label] of [['line','Цены закрытия'],['ohlc','OHLC'],['hollow','Полые свечи'],['heikin','Heikin Ashi'],['candle','Свечи']]) {
    await style.selectOption(value);
    await expect(chart).toHaveAttribute('aria-label',label);
    await expect(page.locator('.sector-chart-card').filter({hasText:'UZNF issuer'}).getByRole('img')).toHaveAttribute('aria-label',label);
  }
  const analysis = page.getByRole('checkbox',{name:'Теханализ'});
  await analysis.check();
  await expect(chart.locator('[data-sma]')).toHaveCount(3);
  await expect(chart.locator('[data-trend]')).toBeVisible();
  await analysis.uncheck();
  await expect(chart.locator('[data-sma]')).toHaveCount(0);
  // The mock has one bar per calendar day from May 6 through November 6.
  await expect(chart.locator('.plot-up,.plot-down')).toHaveCount(185);
  await page.getByRole('button',{name:'Неделя',exact:true}).click();
  await expect(chart.locator('.plot-up,.plot-down')).toHaveCount(27);
  await page.getByRole('button',{name:'Месяц',exact:true}).click();
  await expect(chart.locator('.plot-up,.plot-down')).toHaveCount(7);
  await page.getByLabel('По дату').fill('2026-10-15');
  await page.getByRole('button',{name:'Внутри дня',exact:true}).click();
  await expect(chart.locator('.plot-up,.plot-down')).toHaveCount(2);
  expect(queries.at(-1).get('as_of')).toBe('2026-10-15');
  expect(queries.at(-1).get('interval')).toBe('hour');
  await style.selectOption('hollow');
  await page.getByRole('button',{name:'День',exact:true}).click();
  await analysis.check();
  await expect(chart.locator('[data-sma="20"]')).toBeVisible();
  await page.screenshot({path:testInfo.outputPath('issuer-chart-controls.png')});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
