import {chooseMapArea, chooseMapTicker, openMapFilters} from './helpers/map-controls.js';
import {chooseIndustry} from './industry-control.js';
import { selectLanguage, toggleTheme } from './language-control.js';
import {textContrast} from './helpers/contrast.js';
import { test, expect } from "@playwright/test";
import path from "node:path";
import {readFileSync} from 'node:fs';

const smallTileSnapshot = JSON.parse(readFileSync(new URL('./fixtures/heatmap-small-tiles-20261105.json', import.meta.url)));

const day = "2026-09-25";
const row = (ticker, type, price, prev, volume, quantity, count, industry) => ({
  ticker, type, isin: `UZ${ticker}`, name: `${ticker} issuer`, last_price: price, close_price: prev,
  volume, quantity, trade_count: count, last_trade_date: day, industry,
});
const stocks = [row("AGBA", "stock", 1000, 900, 1e6, 1000, 4, "finance"),
  row("KVTS", "stock", 3000, 3100, 3e6, 1000, 6, "manufacturing"), row("EMPTY", "stock", null, null, null, null, null, "finance")];
const bonds = [row("BOND1", "bond", 100000, 95000, 8e6, 80, 2, "finance"),
  row("BOND2", "bond", 100000, 99000, 12e6, 120, 3, "manufacturing")];
const all = [...stocks, ...bonds];
const tradeStats = Object.fromEntries(all.filter((r) => r.volume).map((r) => [r.isin, {
  trade_date: "20260925", total_value: r.volume, total_qty: r.quantity, trade_count: r.trade_count,
  avg_price: r.volume / r.quantity, largest_value: r.ticker === "AGBA" ? 700000 : r.volume / 2,
  block_value: r.volume * 2, block_qty: r.quantity * 4, block_count: 2,
}]));
const changes = Object.fromEntries(all.filter((r) => r.volume).map((r) => [r.ticker, {
  "1w": { pct: 12, from: "20260918" }, stats: { "1w": {
    value: r.volume * 10, qty: r.quantity * 2, trades: r.trade_count * 2,
    vwap: r.volume * 10 / (r.quantity * 2), largest_value: r.volume * 4,
    sessions: 5, detail_sessions: 3, from: "20260918", to: "20260925",
  } },
}]));

async function openMap(page, type = "stock", path = "/heatmap", selectTicker = true, user = {id: 1, is_admin: false}, snapshot = null) {
  const mapStocks = snapshot?.stocks || stocks;
  const mapBonds = snapshot?.bonds || bonds;
  const mapAll = [...mapStocks, ...mapBonds];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => sessionStorage.setItem("uz_sponsor_seen", "1"));
  if (user) await page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_token", "role-test"));
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname === "/api/companies") return json({ companies: mapAll.map((r) => ({ ticker: r.ticker, company_name: r.name, sector: r.industry })) });
    if (url.pathname === "/api/securities") return json({ ok: true, securities: Object.fromEntries(mapAll.map((r) => [r.ticker, { ...r, security_type: r.type,
      logo_url: r.ticker === "AGBA" ? "/logos/AGBA.png" : r.ticker === "KVTS" ? "/logos/KVTS.png" : null }])) });
    if (url.pathname === "/api/market/stocks") return json({ stocks: url.searchParams.get("type") === "bond" ? mapBonds : mapStocks });
    if (url.pathname === "/api/market/trade-stats") return json({ ok: true, stats: tradeStats });
    if (url.pathname === "/api/market/changes") return json({ ok: true, changes: snapshot?.changes || changes });
    if (url.pathname === "/api/auth/me") return json({ user }, user ? 200 : 401);
    return json({ ok: true });
  });
  await page.goto(path);
  if (path !== "/heatmap") return errors;
  await page.locator('.heatmap-viewport').waitFor({state:'attached'});
  if (type === "bond") {
    await openMapFilters(page);
    await page.locator(".market-type-control").getByRole("button", { name: "Облигации", exact: true }).click();
  }
  if (selectTicker) await chooseMapTicker(page, type === "bond" ? "BOND1" : "AGBA");
  return errors;
}

const metric = (page, key) => page.locator(`.heatmap-metric-details [data-metric="${key}"] strong`);

for (const width of [1440, 390]) test(`market matrix sector colors at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 900});
  const sectors = [
    ['IPTB', 'Финансы и страхование', 'rgb(52, 59, 71)'],
    ['UZIR', 'Добыча полезных ископаемых', 'rgb(35, 76, 118)'],
    ['UZMT', 'Производство', 'rgb(112, 58, 87)'],
    ['UQEQ', 'Строительство', 'rgb(117, 69, 41)'],
    ['CBSK', 'Торговля', 'rgb(37, 83, 63)'],
  ];
  const tickers = [...sectors.map(([ticker]) => ticker), 'BNGP'];
  const snapshot = {stocks: tickers.map(ticker => ({
    ...row(ticker, 'stock', ticker === 'UZIR' ? 90 : 110, 100, 2e6, 100, 6, 'other'),
    market_cap: ticker === 'UZIR' ? 2e12 : 0.5e12,
  })), bonds: []};
  await openMap(page, 'stock', '/heatmap', false, {id: 1, is_admin: true}, snapshot);
  await openMapFilters(page);
  await page.getByRole('button', {name: 'Матрица', exact: true}).click();
  if (width < 980) await page.getByRole('button', {name: 'Показать карту', exact: true}).click();
  const matrix = page.locator('.heatmap-matrix');
  const labels = sectors.map(([, name]) => matrix.getByText(name, {exact: true}));
  const headers = labels.map(label => label.locator('..'));
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => {document.body.dataset.theme = theme; document.documentElement.dataset.theme = theme;}, theme);
    for (const label of labels) await expect(label).toBeVisible();
    const backgrounds = await Promise.all(headers.map(header => header.evaluate(node => getComputedStyle(node).backgroundColor)));
    expect(new Set(backgrounds).size).toBe(sectors.length);
    expect(backgrounds).toEqual(sectors.map(([, , background]) => background));
    for (const header of headers) {
      for (const text of await header.locator(':scope > *').all()) expect(await textContrast(text)).toBeGreaterThanOrEqual(4.5);
    }
    for (const header of headers) {
      const id = await header.getAttribute('data-sector');
      const color = await header.evaluate(node => getComputedStyle(node).backgroundColor);
      const subgroups = matrix.locator(`.heatmap-tree-subgroup[data-sector="${id}"]`);
      const count = id === 'mining' ? 2 : 1;
      await expect(subgroups).toHaveCount(count);
      for (const subgroup of await subgroups.all()) {
        await expect(subgroup).toHaveCSS('background-color', color);
        expect(await textContrast(subgroup.locator('span'))).toBeGreaterThanOrEqual(4.5);
      }
      const cells = matrix.locator(`.heatmap-matrix-cell[data-sector="${id}"]`);
      const shades = await cells.evaluateAll(nodes => nodes.map(node => ({
        fill: getComputedStyle(node).backgroundColor, opacity: Number(getComputedStyle(node).opacity),
      })));
      expect(shades).toHaveLength(5 * count);
      expect(shades.every(shade => shade.fill === color && shade.opacity > 0 && shade.opacity < 1)).toBe(true);
      expect(new Set(shades.map(shade => shade.opacity)).size).toBe(5);
    }
    for (const [ticker, channel, movement] of [['IPTB', 1, /\+10%$/], ['UZIR', 0, /[-−]10%$/]]) {
      const tile = matrix.locator(`.heatmap-tree-tile[data-ticker="${ticker}"]`);
      const rgb = await tile.evaluate(node => getComputedStyle(node).backgroundColor.match(/\d+/g).map(Number));
      expect(rgb[channel]).toBe(Math.max(...rgb));
      expect(rgb[channel]).toBeGreaterThan(rgb[1 - channel]);
      await expect(tile).toHaveAccessibleName(movement);
    }
    await page.locator('.heatmap-viewport').screenshot({path: testInfo.outputPath(`matrix-sector-colors-${theme}.png`)});
  }
  await openMapFilters(page);
  await page.getByRole('group', {name: 'Капитализация, UZS', exact: true}).getByRole('button', {name: '> 1 трлн', exact: true}).click();
  await expect(matrix.locator('.heatmap-tree-tile')).toHaveCount(1);
  await expect(headers[1]).toHaveCSS('background-color', sectors[1][2]);
  await selectLanguage(page, 'en');
  await expect(matrix.getByText('Mining and quarrying', {exact: true}).locator('..')).toHaveCSS('background-color', sectors[1][2]);
});

for (const width of [1440, 390]) test(`market matrix grid and capitalization filters at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 900});
  const caps = [0.5e12, 1e12, 5e12, 10e12, 25e12, 26e12, null];
  const tickers = ['IPTB', 'IPTBP', 'BNGP', 'BNGPP', 'ORGS', 'UVGT', 'EMPTY'];
  const snapshot = {stocks: tickers.map((ticker, index) => ({
    ...row(ticker, 'stock', 110, 100, 2e6, 100, 6, 'other'), market_cap: caps[index],
  })), bonds: []};
  const errors = await openMap(page, 'stock', '/heatmap', false, {id: 1, is_admin: true}, snapshot);
  await openMapFilters(page);
  await page.getByRole('button', {name: 'Матрица', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Сетка', exact: true})).toHaveAttribute('aria-pressed', 'true');
  const matrix = page.locator('.heatmap-matrix');
  await expect(matrix).toBeVisible();
  await expect(matrix.locator('.heatmap-matrix-column')).toHaveCount(6);
  for (const [tier, ticker] of [['under1', 'IPTB'], ['under1', 'IPTBP'], ['1to5', 'BNGP'], ['5to10', 'BNGPP'], ['10to25', 'ORGS'], ['over25', 'UVGT'], ['unknown', 'EMPTY']]) {
    await expect(matrix.locator(`.heatmap-tree-tile[data-ticker="${ticker}"]`)).toHaveAttribute('data-cap-tier', tier);
  }
  const sizes = await matrix.locator('.heatmap-tree-tile').evaluateAll(nodes => nodes.map(node => [node.offsetWidth, node.offsetHeight]));
  expect(new Set(sizes.map(size => size.join('x'))).size).toBe(1);
  await expect(page.locator('.heatmap-area-note')).toHaveAttribute('aria-label', 'Площадь: Равные плитки');
  await expect(matrix.locator('.heatmap-tree-subgroup[data-group="banks"]')).toBeVisible();
  const capFilter = page.getByRole('group', {name: 'Капитализация, UZS', exact: true});
  for (const [n, count] of [[1, 4], [5, 3], [10, 2], [25, 1]]) {
    // Strictly greater than the selected threshold; missing caps stay excluded.
    await capFilter.getByRole('button', {name: `> ${n} трлн`, exact: true}).click();
    await expect(matrix.locator('.heatmap-tree-tile')).toHaveCount(count);
  }
  await page.getByRole('button', {name: 'Сбросить фильтры', exact: true}).click();
  await expect(matrix.locator('.heatmap-tree-tile')).toHaveCount(7);
  await page.getByRole('group', {name: 'Оборот', exact: true}).getByRole('button', {name: '≥ 10 млн', exact: true}).click();
  await expect(matrix.locator('.heatmap-tree-tile')).toHaveCount(0);
  await page.locator('.heatmap-empty-state').getByRole('button', {name: 'Сбросить фильтры', exact: true}).click();
  await expect(matrix.locator('.heatmap-tree-tile')).toHaveCount(7);
  if (width < 980) await page.getByRole('button', {name: 'Показать карту', exact: true}).click();
  await matrix.locator('.heatmap-tree-tile[data-ticker="IPTB"]').focus();
  const preview = page.getByRole('dialog', {name: 'Обзор компании IPTB', exact: true});
  await expect(preview).toBeVisible();
  await expect(preview.locator('[data-peer]')).toHaveCount(2);
  await expect(preview.locator('[data-peer="IPTBP"]')).toBeVisible();
  await expect(preview.locator('.heatmap-preview-cap')).toHaveText(/Капитализация\s*500,00\sмлрд UZS/);
  await expect(page.locator('[data-fact="capitalization"] strong')).toHaveText(/500,00\sмлрд UZS/);
  await page.screenshot({path: testInfo.outputPath('matrix-capitalization.png')});
  await page.keyboard.press('Escape');
  // A company in the «Нет данных» column says so instead of hiding the line.
  await matrix.locator('.heatmap-tree-tile[data-ticker="EMPTY"]').focus();
  await expect(page.locator('.heatmap-preview-cap b')).toHaveText('—');
  await page.keyboard.press('Escape');
  await page.getByRole('button', {name: 'Увеличить карту', exact: true}).click();
  await expect(page.locator('.heatmap-zoom output')).toHaveText('200%');
  await page.getByRole('button', {name: 'На весь экран', exact: true}).click();
  await expect(matrix).toBeVisible();
  await page.getByRole('button', {name: 'Свернуть', exact: true}).click();
  await page.getByRole('button', {name: 'Сбросить масштаб', exact: true}).click();
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => {document.body.dataset.theme = theme; document.documentElement.dataset.theme = theme;}, theme);
    await page.screenshot({path: testInfo.outputPath(`matrix-${theme}.png`)});
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await openMapFilters(page);
  await page.getByRole('button', {name: 'Карта', exact: true}).click();
  await expect(matrix).toHaveCount(0);
  await expect(page.locator('.heatmap-tree-tile')).toHaveCount(7);
  await capFilter.getByRole('button', {name: '> 10 трлн', exact: true}).click();
  await expect(page.locator('.heatmap-tree-tile')).toHaveCount(2);
  await page.getByRole('button', {name: 'Матрица', exact: true}).click();
  await expect(matrix.locator('.heatmap-tree-tile')).toHaveCount(2);
  await expect(capFilter.getByRole('button', {name: '> 10 трлн', exact: true})).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});
test('readers without the hover card see capitalization in the tooltip and below the map', async ({page}) => {
  const stock = {...row('UZIR', 'stock', 110, 100, 2e6, 100, 6, 'other'), market_cap: 5.04e12};
  await openMap(page, 'stock', '/heatmap', false, {id: 2}, {stocks: [stock], bonds: []});
  const tile = page.locator('.heatmap-tree-tile[data-ticker="UZIR"]');
  // Not «5 трлн»: that is the limit between two matrix columns.
  await expect(tile).toHaveAttribute('title', /Капитализация: 5,04\sтрлн UZS/);
  await expect(page.locator('[data-fact="capitalization"] strong')).toHaveText(/5,04\sтрлн UZS/);
  await selectLanguage(page, 'uz');
  await expect(tile).toHaveAttribute('title', /Kapitalizatsiya: 5,04\strln UZS/);
});

for (const width of [1280, 320]) for (const native of [true, false]) test(`market map sharing beside fullscreen and zoom at ${width}px with native API ${native}`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 844});
  if (!native) await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new Error('Unavailable'));
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {
      writeText: async value => { window.copiedMapLink = value; },
    }});
    Object.defineProperty(navigator, 'share', {configurable: true, value: async value => { window.sharedMapLink = value; }});
  });
  const errors = await openMap(page, 'stock', '/heatmap', false);
  const share = page.getByRole('button', {name: 'Поделиться', exact: true});
  await expect(share).toBeVisible();
  const canvas = page.locator('.heatmap-canvas');
  for (const fullscreen of [false, true]) {
    if (fullscreen) await page.getByRole('button', {name: 'На весь экран', exact: true}).click();
    await share.click();
    const dialog = page.getByRole('dialog', {name: 'Поделиться', exact: true});
    await expect(dialog).toBeVisible();
    const url = `${new URL(page.url()).origin}/heatmap`;
    const telegram = new URL(await dialog.getByRole('link', {name: 'Telegram', exact: true}).getAttribute('href'));
    expect(telegram.searchParams.get('url')).toBe(url);
    await dialog.getByRole('button', {name: 'Копировать ссылку', exact: true}).click();
    await expect.poll(() => page.evaluate(() => window.copiedMapLink)).toBe(url);
    await expect(dialog.getByRole('button', {name: 'Ссылка скопирована', exact: true})).toBeVisible();
    await dialog.getByRole('button', {name: 'Другие приложения', exact: true}).click();
    await expect.poll(() => page.evaluate(() => window.sharedMapLink)).toEqual({
      url, title: 'Карта рынка | UZStock', text: 'Карта рынка',
    });
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('link', {name: 'Telegram', exact: true})).toBeFocused();
    await expect.poll(() => dialog.evaluate(node => {
      const box = node.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
    })).toBe(true);
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => { document.body.dataset.theme = theme; document.documentElement.dataset.theme = theme; }, theme);
      await page.screenshot({path: testInfo.outputPath(`share-${fullscreen}-${theme}.png`)});
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(share).toBeFocused();
    if (fullscreen) await expect(canvas).toHaveClass(/is-fullscreen/);
  }
  await page.getByRole('button', {name: 'Свернуть', exact: true}).click();
  for (const [lang, label, copy, suffix] of [['en', 'Share', 'Copy link', '/heatmap'], ['uz', 'Ulashish', 'Havolani nusxalash', '/uz/heatmap']]) {
    await selectLanguage(page, lang);
    if (await page.locator('.account-preferences').isVisible()) await page.locator('.topbar .account-button').click();
    await expect(page.locator('.account-preferences')).not.toBeVisible();
    await page.getByRole('button', {name: label, exact: true}).click();
    const dialog = page.getByRole('dialog', {name: label, exact: true});
    await dialog.getByRole('button', {name: copy, exact: true}).click();
    await expect.poll(() => page.evaluate(() => window.copiedMapLink)).toBe(`${new URL(page.url()).origin}${suffix}`);
    await page.keyboard.press('Escape');
  }
  expect(errors).toEqual([]);
});

for (const width of [1280, 390]) for (const native of [true, false]) {
  test(`market map fullscreen at ${width}px with native API ${native}`, async ({page}, testInfo) => {
    await page.setViewportSize({width, height: 844});
    if (!native) await page.addInitScript(() => {
      Element.prototype.requestFullscreen = () => Promise.reject(new Error('Unavailable'));
    });
    const errors = await openMap(page, 'stock', '/heatmap', false, {id: 1, is_admin: true});
    const canvas = page.locator('.heatmap-canvas');
    const expand = page.getByRole('button', {name: 'На весь экран', exact: true});
    await expand.click();
    const restore = page.getByRole('button', {name: 'Свернуть', exact: true});
    await expect(restore).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => canvas.evaluate(node => {
      const box = node.getBoundingClientRect();
      const viewport = node.querySelector('.heatmap-viewport').getBoundingClientRect();
      return box.x === 0 && box.y === 0 && box.width === innerWidth && box.height === innerHeight
        && viewport.bottom <= innerHeight && viewport.height > innerHeight * .7;
    })).toBe(true);
    if (native) await expect.poll(() => page.evaluate(() => document.fullscreenElement?.classList.contains('heatmap-canvas'))).toBe(true);
    await page.getByRole('button', {name: 'Увеличить карту', exact: true}).click();
    await expect(page.locator('.heatmap-zoom output')).toHaveText('200%');
    await expect(page.locator('.heatmap-tree-tile[data-ticker="AGBA"]')).toBeVisible();
    await page.locator('.heatmap-tree-tile[data-ticker="AGBA"]').hover();
    await expect(canvas.getByRole('dialog', {name: 'Обзор компании AGBA'})).toBeVisible();
    await page.screenshot({path: testInfo.outputPath('map-fullscreen.png')});
    await restore.click();
    await expect(expand).toBeFocused();
    await expect(canvas).not.toHaveClass(/is-fullscreen/);
    if (native) await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
    await expect(page.locator('.heatmap-zoom output')).toHaveText('200%');
    await expand.click();
    if (native) {
      await expect.poll(() => page.evaluate(() => document.fullscreenElement?.classList.contains('heatmap-canvas'))).toBe(true);
      await page.evaluate(() => document.exitFullscreen());
    }
    else await page.keyboard.press('Escape');
    await expect(expand).toBeFocused();
    await expect(canvas).not.toHaveClass(/is-fullscreen/);
    expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
    expect(errors).toEqual([]);
  });
}
async function chooseMapPeriod(page, code) {
  await openMapFilters(page);
  const trigger=page.locator('.heatmap-performance-trigger');
  if(await trigger.count()) {
    await trigger.click();
    await page.locator(`.heatmap-performance-menu button[data-period="${code}"]`).click();
  } else {
    const codes=['1d','1w','1m','3m','6m','1y','ytd'];
    await page.locator('.market-filterbar .market-period-control').getByRole('button').nth(codes.indexOf(code)).click();
  }
}

for (const width of [1280, 390]) test(`searchable heatmap performance periods at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 844});
  const errors = await openMap(page, "stock", "/heatmap", true, {id:1,admin_role:"administrator"});
  await openMapFilters(page);
  const trigger = page.locator('.heatmap-performance-trigger');
  await expect(trigger).toContainText('За сессию');
  await trigger.click();
  const menu = page.getByRole('dialog', {name: 'Период изменения', exact: true});
  const search = menu.getByRole('searchbox', {name: 'Найти период'});
  await expect(search).toBeFocused();
  await expect(menu.locator('[data-period]')).toHaveCount(7);
  await expect(menu.locator('[data-period="1d"]')).toHaveAttribute('aria-pressed', 'true');
  await search.fill('  НЕДЕЛ  ');
  await expect(menu.locator('[data-period]')).toHaveCount(1);
  await search.press('ArrowDown');
  await expect(menu.locator('[data-period="1w"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText('За неделю');
  await expect(page.locator('.heatmap-tree-tile[data-ticker="AGBA"] .htt-pct')).toContainText('+12');
  await expect(metric(page, 'volume')).toHaveText('10 000 000 UZS');
  await page.reload();
  await openMapFilters(page);
  await expect(trigger).toContainText('За неделю');
  await trigger.click();
  await expect(search).toHaveValue('');
  await expect(menu.locator('[data-period="1w"]')).toHaveAttribute('aria-pressed', 'true');
  await search.fill('no such period');
  await expect(menu.getByRole('status')).toHaveText('Ничего не найдено');
  await menu.getByRole('button', {name: 'Очистить поиск'}).click();
  await expect(search).toBeFocused();
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => { document.body.dataset.theme = theme; document.documentElement.dataset.theme = theme; }, theme);
    await expect.poll(async () => {
      const bounds = await menu.boundingBox();
      return bounds.x >= 8 && bounds.x + bounds.width <= width - 8
        && bounds.y >= 8 && bounds.y + bounds.height <= 836;
    }).toBe(true);
    await page.screenshot({path: testInfo.outputPath(`performance-${theme}.png`)});
  }
  // A phone keyboard reduces the space available to the open menu.
  await page.setViewportSize({width, height: 420});
  await expect.poll(async () => { const box = await menu.boundingBox(); return box.y >= 8 && box.y + box.height <= 412; }).toBe(true);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await page.setViewportSize({width, height: 844});
  await selectLanguage(page, 'en');
  await expect(trigger).toContainText('1-Week Performance');
  await trigger.click();
  await page.getByRole('searchbox', {name: 'Find a period'}).fill('month');
  await expect(page.locator('.heatmap-performance-menu [data-period]')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await selectLanguage(page, 'uz');
  await expect(trigger).toContainText('1 haftalik o‘zgarish');
  await chooseMapPeriod(page, '1y');
  await expect(metric(page, 'volume')).toHaveText('—');
  await chooseMapPeriod(page, '1d');
  await expect(metric(page, 'volume')).toHaveText('1,000,000 UZS');
  await page.locator('.market-view-toggle button[data-track-value="table"]').click();
  await expect(page).toHaveURL(/\/market$/);
  await expect(page.locator('.market-period-control')).toBeVisible();
  expect(errors).toEqual([]);
});
test('market map draws its tiles when market data arrives after mounting', async ({page}) => {
  await openMap(page, 'stock', '/heatmap', false);
  const tile = page.locator('.heatmap-tree-tile[data-ticker="AGBA"]');
  await tile.hover();
  await page.mouse.wheel(0, -180);
  await expect(page.locator('.heatmap-zoom output')).not.toHaveText('100%');
});
// The board used to replace the whole filter panel when its data arrived, so
// filters opened on a phone during the load snapped shut under the finger.
for (const failsFirst of [false, true]) test(`filters opened before the market data stay open when it arrives${failsFirst ? ' after a failed load' : ''}`, async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  const errors = await openMap(page, 'stock', '/heatmap', false, {id: 1, admin_role: 'administrator'});
  let release, failing = failsFirst;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/market/stocks**', async route => {
    if (failing) return route.fulfill({status: 503, contentType: 'application/json', body: '{}'});
    await held;
    return route.fallback();
  });
  await page.reload();
  const panel = page.locator('.heatmap-sidebar-panel');
  const retry = page.getByRole('button', {name: 'Повторить', exact: true});
  if (failsFirst) await expect(retry).toBeVisible();
  await expect(page.locator('.heatmap-tree-tile')).toHaveCount(0);
  await expect(panel).not.toHaveAttribute('open', '');
  await openMapFilters(page);
  await expect(panel).toHaveAttribute('open', '');
  failing = false;
  if (failsFirst) await retry.click();
  release();
  await expect(page.locator('.heatmap-tree-tile[data-ticker="AGBA"]')).toBeAttached();
  await expect(panel).toHaveAttribute('open', '');
  await page.locator('.heatmap-performance-trigger').click();
  await expect(page.locator('.heatmap-performance-menu')).toBeVisible();
  // Closing it stays the reader's own action.
  await page.keyboard.press('Escape');
  await page.getByRole('button', {name: 'Показать карту', exact: true}).click();
  await expect(panel).not.toHaveAttribute('open', '');
  expect(errors).toEqual([]);
});
for (const width of [1920, 1280, 1024, 390, 320]) {
  test(`heatmap opens with compact controls and the map before details at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    const errors = await openMap(page, "stock", "/heatmap", false);
    const assertMapFirst = async () => {
      await expect(page.locator('.heatmap-tree-tile[data-ticker="AGBA"]')).toBeVisible();
      const toolbar = page.getByRole('group', {name: 'Управление картой', exact: true});
      await expect(toolbar.getByRole('button', {name: 'Поделиться', exact: true})).toBeVisible();
      await expect(toolbar.getByRole('button', {name: 'На весь экран', exact: true})).toBeVisible();
      await expect(toolbar.getByRole('group', {name: 'Масштаб карты', exact: true})).toBeVisible();
      await expect.poll(() => page.evaluate(() => {
        const tree = document.querySelector('.heatmap-tree').getBoundingClientRect();
        const wrap = document.querySelector('.heatmap-wrap');
        const toolbar = document.querySelector('.heatmap-metrics-toolbar').getBoundingClientRect();
        const expand = document.querySelector('.heatmap-fullscreen-toggle').getBoundingClientRect();
        const share = document.querySelector('.heatmap-share-toggle').getBoundingClientRect();
        const zoomOut = document.querySelector('.heatmap-zoom button[title="Уменьшить карту"]').getBoundingClientRect();
        const focus = document.querySelector('.heatmap-focus-strip').getBoundingClientRect();
        const details = document.querySelector('.heatmap-metric-details').getBoundingClientRect();
        const boardHead = document.querySelector('.market-board-head').getBoundingClientRect();
        return { atTop: scrollY === 0, mapFirst: wrap.firstElementChild.matches('.heatmap-canvas'),
          controlsTogether: Math.abs(share.top - expand.top) <= 1 && expand.left - share.right <= 8
            && Math.abs(expand.top - zoomOut.top) <= 1 && zoomOut.left - expand.right <= 8,
          compactToolbar: toolbar.height <= (innerWidth > 980 ? 48 : 96),
          mapAfterToolbar: tree.top >= toolbar.bottom && tree.top - toolbar.bottom <= 12,
          mapNearHeader: tree.top - boardHead.bottom <= (innerWidth > 980 ? 110 : 200),
          metricsAfterFocus: details.top >= focus.bottom,
          detailsBelowMap: focus.top >= document.querySelector('.heatmap-viewport').getBoundingClientRect().bottom,
          summaryBelowMap: document.querySelector('.market-stats-grid').getBoundingClientRect().top >= tree.bottom,
          noOverflow: document.documentElement.scrollWidth <= innerWidth };
      })).toEqual({ atTop: true, mapFirst: true, controlsTogether: true, compactToolbar: true, mapAfterToolbar: true, mapNearHeader: true,
        metricsAfterFocus: true, detailsBelowMap: true, summaryBelowMap: true, noOverflow: true });
    };
    await assertMapFirst();
    await page.evaluate(() => document.fonts.ready);
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => { document.body.dataset.theme = theme; document.documentElement.dataset.theme = theme; }, theme);
      await page.screenshot({ path: testInfo.outputPath(`map-on-arrival-${theme}.png`), animations: 'disabled' });
    }
    await page.reload();
    await assertMapFirst();
    await openMapFilters(page);
    await page.locator('.market-view-toggle button[title="Таблица"]').click();
    await expect(page).toHaveURL(/\/market$/);
    await expect(page.locator('.market-hero-search')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.locator('.market-view-toggle button[title="Карта рынка"]').click();
    await expect(page).toHaveURL(/\/heatmap$/);
    await assertMapFirst();
    expect(errors).toEqual([]);
  });
}

for (const width of [1280, 390]) {
  test(`round company logos fit heatmap tiles at ${width}px and survive image failures`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/logos/AGBA.png', route => route.fulfill({ path: path.resolve('logos/AGBA.png'), contentType: 'image/png' }));
    await page.route('**/logos/KVTS.png', route => route.fulfill({ status: 404, body: '' }));
    const errors = await openMap(page, 'stock', '/heatmap', false);
    const agba = page.locator('.heatmap-tree-tile[data-ticker="AGBA"]');
    const logo = agba.locator('.htt-logo');
    await expect(logo).toBeVisible();
    await expect(logo).toHaveCSS('border-radius', '50%');
    await expect.poll(() => logo.locator('img').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
    await expect(page.locator('.heatmap-tree-tile[data-ticker="KVTS"] .htt-logo .chip-logo-fallback')).toHaveText('KV');
    await expect(page.locator('.heatmap-tree-tile.is-micro .htt-logo')).toHaveCount(0);
    for (const theme of ['dark', 'light']) {
      await page.evaluate(theme => { document.body.dataset.theme = theme; document.documentElement.dataset.theme = theme; }, theme);
      const bounds = await agba.evaluate(tile => {
        const t = tile.getBoundingClientRect();
        const badge = tile.querySelector('.htt-logo').getBoundingClientRect();
        const ticker = tile.querySelector('.htt-ticker').getBoundingClientRect();
        return { square: Math.abs(badge.width - badge.height) < 1,
          inside: badge.top >= t.top && badge.left >= t.left && badge.right <= t.right,
          aboveTicker: badge.bottom <= ticker.top,
          fits: tile.scrollHeight <= tile.clientHeight && tile.scrollWidth <= tile.clientWidth };
      });
      expect(bounds).toEqual({ square: true, inside: true, aboveTicker: true, fits: true });
      await page.locator('.heatmap-tree').screenshot({ path: testInfo.outputPath(`logos-${theme}.png`) });
    }
    await agba.click();
    await expect(page).toHaveURL(/\/company\/AGBA$/);
    expect(errors).toEqual([]);
  });
}

for (const type of ["stock", "bond"]) {
  for (const width of [1280, 390]) {
    test(`${type} map exposes all six trading metrics at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const errors = await openMap(page, type, "/heatmap", true, {id:1,is_admin:true});
      const ticker = type === "bond" ? "BOND1" : "AGBA";
      const expected = type === "bond"
        ? ["8 000 000 UZS", "80 шт", "100 000 UZS", "4 000 000 UZS", "4 000 000 UZS", "40%"]
        : ["1 000 000 UZS", "1 000 шт", "1 000 UZS", "250 000 UZS", "700 000 UZS", "25%"];
      for (const [i, key] of ["volume", "volQty", "avgShare", "avgTrade", "bigTrade", "volShare"].entries()) {
        await expect(metric(page, key)).toHaveText(expected[i]);
      }
      if (width === 1280) await toggleTheme(page);
      const tile = page.locator(`.heatmap-tree-tile[data-ticker="${ticker}"]`);
      await tile.hover();
      await expect(page.locator('.heatmap-preview-metrics')).toContainText('Крупнейшая сделка');
      await page.keyboard.press('Escape');
      // A tile carries price and turnover only; the six metrics live in the panel.
      if (width === 1280) await expect(tile.locator(".htt-metrics [data-metric]")).toHaveCount(2);
      await page.getByRole("button", { name: /Показатели/ }).click();
      const picker = page.locator(".market-cols-dropdown");
      await expect(picker.getByRole("checkbox")).toHaveCount(7);
      await picker.getByRole("checkbox", { name: type === "bond" ? "Ср. цена облигации" : "Ср. цена акции", exact: true }).uncheck();
      await page.keyboard.press("Escape");
      await expect(metric(page, "avgShare")).toHaveCount(0);
      await page.getByRole("button", { name: /Показатели/ }).click();
      await picker.getByRole("checkbox", { name: "Все", exact: true }).check();
      await page.screenshot({ path: testInfo.outputPath("metric-picker.png"), fullPage: false });
      await page.keyboard.press("Escape");
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: testInfo.outputPath("map-metrics.png"), fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.locator(".heatmap-focus-strip").click();
      await expect(page).toHaveURL(new RegExp(`/${type === "bond" ? "bond" : "company"}/${ticker}`));
      expect(errors).toEqual([]);
    });
  }
}

test("metrics follow the selected period, sector and missing data on the one combined board", async ({ page }) => {
  const errors = await openMap(page);
  await chooseMapPeriod(page, '1w');
  await expect(metric(page, "volume")).toHaveText("10 000 000 UZS");
  await expect(metric(page, "avgShare")).toHaveText("5 000 UZS");
  await expect(metric(page, "avgTrade")).toHaveText("1 250 000 UZS");
  await expect(metric(page, "bigTrade")).toHaveText("4 000 000 UZS");
  await expect(page.locator('.heatmap-metric-details [data-metric="bigTrade"]')).toContainText("Детали по 3 из 5 сессий");
  await chooseIndustry(page, 'finance');
  // Wait for the popover to restore focus before opening another picker.
  await expect(page.locator('.market-industry-trigger')).toBeFocused();
  await expect(metric(page, "volShare")).toHaveText("25%");
  await chooseMapTicker(page, "EMPTY");
  for (const key of ["volume", "volQty", "avgShare", "avgTrade", "bigTrade", "volShare"]) await expect(metric(page, key)).toHaveText("—");
  await chooseMapTicker(page, "AGBA");
  // Main and negotiated boards were merged: no board switch, and the negotiated
  // deal never leaks into the session metrics.
  await expect(page.locator(".market-segment-control")).toHaveCount(0);
  await expect(metric(page, "volume")).toHaveText("10 000 000 UZS");
  expect(errors).toEqual([]);
});

test("the market table flags a negotiated deal beside the turnover without adding it", async ({ page }) => {
  const errors = await openMap(page, "stock", "/market");
  const row = page.locator(".market-table tbody tr").filter({ has: page.getByRole("button", { name: "AGBA", exact: true }) });
  const mark = row.locator(".market-block-mark");
  await expect(mark).toHaveText("†");
  await expect(mark).toHaveAttribute("title", /Сделка вне сессии 25\.09\.2026 \(переговорная или размещение\): 2\s000\s000\sUZS/);
  // The cell's turnover is the auction's 1 000 000, not 3 000 000 with the deal added.
  await expect(mark.locator("xpath=..")).toContainText(/^1\s000\s000†/);
  await mark.locator("xpath=..").scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("nego-mark-row.png") });
  expect(errors).toEqual([]);
});

test("metric choices persist on reload and apply to both instruments and languages", async ({ page }) => {
  const errors = await openMap(page);
  await page.getByRole("button", { name: /Показатели/ }).click();
  await page.getByRole("checkbox", { name: "Все", exact: true }).uncheck();
  await page.getByRole("checkbox", { name: "Объём (шт)", exact: true }).check();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator(".heatmap-metric-details [data-metric]")).toHaveCount(1);
  await expect(metric(page, "volQty")).toHaveText("1 000 шт");
  await chooseMapTicker(page, "AGBA");
  await page.locator(".market-type-control").getByRole("button", { name: "Облигации", exact: true }).click();
  await expect(page.locator(".heatmap-ticker-input input")).toHaveValue("");
  await expect(page.locator(".heatmap-tree-tile")).toHaveCount(2);
  await chooseMapTicker(page, "BOND1");
  await expect(metric(page, "volQty")).toHaveText("80 шт");
  await selectLanguage(page, 'uz');
  await expect(page.locator(".heatmap-metric-details")).toContainText("Hajm (dona)");
  await selectLanguage(page, 'en');
  await expect(page.locator(".heatmap-metric-details")).toContainText("Volume (units)");
  expect(errors).toEqual([]);
});

test("turnover and change filters choose which tiles are drawn, not the market pulse", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const errors = await openMap(page, "stock", "/heatmap", false);
  await openMapFilters(page);
  await expect(page.locator(".fx-bar")).toHaveCount(0);
  const tiles = page.locator(".heatmap-tree-tile");
  await expect(tiles).toHaveCount(3);
  const pulse = await page.locator(".heatmap-pulse-main strong").innerText();
  const filters = page.locator(".heatmap-filters");
  await filters.getByRole("group", { name: "Оборот" }).getByRole("button", { name: "≥ 1 млн" }).click();
  await expect(tiles).toHaveCount(2);
  await filters.getByRole("group", { name: "Изменение" }).getByRole("button", { name: "Рост" }).click();
  await expect(tiles).toHaveCount(1);
  await expect(page.locator('.heatmap-tree-tile[data-ticker="AGBA"]')).toHaveCount(1);
  await expect(filters).toContainText("Показано: 1/3");
  await expect(page.locator(".heatmap-pulse-main strong")).toHaveText(pulse);
  await filters.getByRole("group", { name: "Оборот" }).getByRole("button", { name: "≥ 1 млрд" }).click();
  await expect(tiles).toHaveCount(0);
  await expect(page.locator('.heatmap-empty-state')).toContainText("Нет бумаг под выбранные фильтры");
  await page.getByRole("button", { name: "Сбросить фильтры" }).first().click();
  await expect(tiles).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('area selector and legend describe the same measure',async({page})=>{
 await openMap(page);
 await chooseMapArea(page, 'turnover');
 await expect(page.locator('.heatmap-area-note')).toContainText('Оборот');
 await chooseMapArea(page, 'equal');
 await expect(page.locator('.heatmap-area-note')).toContainText('Равные плитки');
});

for (const width of [320, 390, 768]) test(`mobile map starts with compact filters at ${width}px`, async ({page}, testInfo) => {
  const height = width === 320 ? 740 : 844;
  await page.setViewportSize({width, height});
  const errors = await openMap(page, 'stock', '/heatmap', false, {id: 1, is_admin: true});
  const panel = page.locator('.heatmap-sidebar-panel');
  const trigger = panel.locator(':scope > summary');
  await expect(trigger).toBeVisible();
  await expect(panel).not.toHaveAttribute('open', '');
  expect((await panel.boundingBox()).height).toBeLessThanOrEqual(64);
  await expect(page.locator('.heatmap-viewport')).toBeInViewport({ratio: .1});
  await trigger.press('Enter');
  await expect(panel).toHaveAttribute('open', '');
  await expect(panel.locator('.market-type-control')).toBeVisible();
  await expect(panel.locator('.market-subtype-control')).toBeVisible();
  await expect(panel.locator('.market-secondary > summary')).toBeHidden();
  await chooseMapPeriod(page, '1w');
  await panel.getByRole('group', {name: 'Изменение', exact: true}).getByRole('button', {name: 'Рост', exact: true}).click();
  await expect(page.locator('.heatmap-tree-tile')).toHaveCount(2);
  await panel.getByRole('button', {name: 'Показать карту', exact: true}).click();
  await expect(panel).not.toHaveAttribute('open', '');
  await expect(trigger).toBeFocused();
  await expect(page.locator('.heatmap-viewport')).toBeInViewport({ratio: .1});
  // An open preview must yield when the user starts a new ticker search.
  await page.locator('.heatmap-tree-tile[data-ticker="AGBA"]').focus();
  await expect(page.getByRole('dialog', {name: 'Обзор компании AGBA', exact: true})).toBeVisible();
  await page.locator('.heatmap-ticker-input input').focus();
  await expect(page.getByRole('dialog', {name: 'Обзор компании AGBA', exact: true})).toHaveCount(0);
  await page.clock.install();
  await page.locator('.heatmap-ticker-input input').blur();
  await page.locator('.heatmap-tree-tile[data-ticker="AGBA"]').dispatchEvent('pointerover', {pointerType: 'mouse'});
  await page.locator('.heatmap-ticker-input input').focus();
  await page.clock.runFor(250);
  await expect(page.getByRole('dialog', {name: 'Обзор компании AGBA', exact: true})).toHaveCount(0);
  await chooseMapTicker(page, 'KVTS');
  await expect(panel).not.toHaveAttribute('open', '');
  await expect(page.locator('.heatmap-focus-identity strong')).toHaveText('KVTS');
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => {document.body.dataset.theme = theme; document.documentElement.dataset.theme = theme;}, theme);
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({path: testInfo.outputPath(`compact-mobile-${theme}.png`)});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.setViewportSize({width: 1280, height: 844});
  await expect(panel).toHaveAttribute('open', '');
  await expect(trigger).toBeHidden();
  await expect(panel.getByRole('button', {name: 'Показать карту', exact: true})).toBeHidden();
  await expect(panel.getByRole('group', {name: 'Изменение', exact: true}).getByRole('button', {name: 'Рост', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({width, height});
  await expect(panel).not.toHaveAttribute('open', '');
  expect(errors).toEqual([]);
});

for (const width of [1280, 390]) test(`zoom reveals small-tile changes from the November market at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 900});
  const errors = await openMap(page, 'stock', '/heatmap', false, {id: 1, is_admin: true}, smallTileSnapshot);
  await chooseMapPeriod(page, 'ytd');
  const zoom = page.getByRole('group', {name: 'Масштаб карты', exact: true});
  await expect(zoom).toBeVisible();
  await expect.soft(page.locator('.heatmap-tree-tile:not(.is-micro)').first()).toHaveCSS('border-radius', '0px');
  await expect.soft(page.locator('.heatmap-tree-tile.is-micro').first()).toHaveCSS('border-radius', '0px');
  const viewport = page.locator('.heatmap-viewport');
  await expect(viewport).toHaveCSS('overscroll-behavior-y', 'auto');
  await expect(zoom.getByRole('button', {name: 'Уменьшить карту'})).toBeDisabled();
  const clippedChanges = () => page.locator('.heatmap-tree-tile').evaluateAll(tiles => tiles.flatMap(tile => {
    const label = tile.querySelector('.htt-pct');
    if (!label) return [];
    const l = label.getBoundingClientRect(), t = tile.getBoundingClientRect();
    const fits = l.left >= t.left && l.right <= t.right && l.top >= t.top && l.bottom <= t.bottom && label.scrollWidth <= label.clientWidth + 1;
    return fits && parseFloat(getComputedStyle(label).fontSize) >= 8 ? [] : [tile.dataset.ticker];
  }));
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(clippedChanges).toEqual([]);
  const initial = await page.locator('.heatmap-tree-tile').evaluateAll(tiles => tiles
    .filter(tile => !tile.querySelector('.htt-pct'))
    .map(tile => ({ticker: tile.dataset.ticker, hiddenTicker: !tile.querySelector('.htt-ticker'),
      area: tile.clientWidth * tile.clientHeight}))
    .sort((a, b) => b.area - a.area));
  expect(initial.length).toBeGreaterThan(0);
  const ticker = initial[0].ticker;
  if (width === 1280) {
    await viewport.scrollIntoViewIfNeeded();
    const smallTicker = initial.find(tile => tile.hiddenTicker).ticker;
    const smallTile = page.locator(`.heatmap-tree-tile[data-ticker="${smallTicker}"]`);
    const name = smallTile.locator('.htt-ticker'), change = smallTile.locator('.htt-pct');
    await expect(name).toHaveCount(0);
    await smallTile.hover();
    const tileBox = await smallTile.boundingBox();
    const mapBox = await viewport.boundingBox();
    const point = {x: tileBox.x + tileBox.width / 2 - mapBox.x, y: tileBox.y + tileBox.height / 2 - mapBox.y};
    const pageTop = await page.evaluate(() => scrollY);
    const mapScroll = () => viewport.evaluate(el => [el.scrollLeft, el.scrollTop]);
    await page.mouse.wheel(0, -180);
    await expect(zoom.getByRole('status')).not.toHaveText('100%');
    const scale = await viewport.locator('.heatmap-tree').evaluate(el => parseFloat(el.style.width) / 100);
    expect(scale).toBeGreaterThan(1);
    expect(scale).toBeLessThan(8);
    const [left, top] = await mapScroll();
    expect(Math.abs(left - point.x * (scale - 1))).toBeLessThanOrEqual(1);
    expect(Math.abs(top - point.y * (scale - 1))).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => scrollY)).toBe(pageTop);

    await page.mouse.wheel(0, -2400);
    await expect(zoom.getByRole('status')).toHaveText('800%');
    await smallTile.scrollIntoViewIfNeeded();
    await expect(name).toBeInViewport();
    await expect(name).toContainText(smallTicker);
    await expect(name).toHaveCSS('writing-mode', 'horizontal-tb');
    expect(await name.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(change).toBeInViewport();
    await expect(change).toContainText('%');
    await expect(change).toHaveCSS('writing-mode', 'horizontal-tb');
    await expect.poll(clippedChanges).toEqual([]);

    const enlargedBox = await viewport.boundingBox();
    await page.mouse.move(enlargedBox.x + point.x, enlargedBox.y + point.y);
    const [panLeft, panTop, maxLeft] = await viewport.evaluate(el => [el.scrollLeft, el.scrollTop, el.scrollWidth - el.clientWidth]);
    const pan = panLeft < maxLeft / 2 ? 80 : -80;
    await page.mouse.wheel(pan, 0);
    await expect.poll(mapScroll).toEqual([panLeft + pan, panTop]);
    await expect(zoom.getByRole('status')).toHaveText('800%');
    await page.mouse.wheel(0, 2400);
    await expect(zoom.getByRole('status')).toHaveText('100%');
    await expect.poll(mapScroll).toEqual([0, 0]);
  }
  for (let i = 0; i < 3; i++) await zoom.getByRole('button', {name: 'Увеличить карту'}).click();
  await expect(zoom.getByRole('status')).toHaveText('800%');
  await expect(page.locator('.heatmap-viewport')).toHaveCSS('overscroll-behavior-y', 'contain');
  await expect(zoom.getByRole('button', {name: 'Увеличить карту'})).toBeDisabled();
  await expect.poll(clippedChanges).toEqual([]);
  for (const reported of ['SANE', 'KSCM', 'BECM']) {
    await expect(page.locator(`.heatmap-tree-tile[data-ticker="${reported}"] .htt-pct`)).toBeVisible();
  }
  const tile = page.locator(`.heatmap-tree-tile[data-ticker="${ticker}"]`);
  const pct = tile.locator('.htt-pct');
  await expect(pct).toBeVisible();
  await expect(pct).toContainText('%');
  await tile.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready);
  const fits = await pct.evaluate(label => {
    const l = label.getBoundingClientRect(), t = label.closest('.heatmap-tree-tile').getBoundingClientRect();
    return l.left >= t.left && l.right <= t.right && l.top >= t.top && l.bottom <= t.bottom && label.scrollWidth <= label.clientWidth + 1;
  });
  expect(fits).toBe(true);
  await page.screenshot({path: testInfo.outputPath('enlarged-change.png')});
  await zoom.getByRole('button', {name: 'Сбросить масштаб'}).click();
  await expect(zoom.getByRole('status')).toHaveText('100%');
  await expect.poll(() => page.locator('.heatmap-viewport').evaluate(el => ({left: el.scrollLeft, top: el.scrollTop}))).toEqual({left: 0, top: 0});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

// The card hangs on its tile, so panning the map used to slide it under a still
// pointer, where it took the wheel from the map.
for (const opened of ['is open', 'is about to open']) test(`panning sideways while a preview ${opened} leaves the wheel to the map`, async ({page}) => {
  await page.setViewportSize({width: 1280, height: 900});
  const errors = await openMap(page, 'stock', '/heatmap', false, {id: 1, is_admin: true}, smallTileSnapshot);
  const zoom = page.getByRole('group', {name: 'Масштаб карты', exact: true});
  const viewport = page.locator('.heatmap-viewport'), card = page.locator('.heatmap-preview');
  for (let i = 0; i < 3; i++) await zoom.getByRole('button', {name: 'Увеличить карту'}).click();
  await expect(zoom.getByRole('status')).toHaveText('800%');
  await viewport.scrollIntoViewIfNeeded();
  await page.mouse.move(2, 2);   // the scroll may have put the map under the pointer
  await expect(card).toHaveCount(0);
  const box = await viewport.boundingBox();
  const point = {x: box.x + box.width / 3, y: box.y + box.height / 2};
  if (opened === 'is about to open') {
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 60_000);
  }
  await page.mouse.move(point.x, point.y);
  if (opened === 'is open') await expect(card).toBeVisible();
  const left = await viewport.evaluate(el => el.scrollLeft);
  await page.mouse.wheel(80, 0);
  await expect.poll(() => viewport.evaluate(el => el.scrollLeft)).toBe(left + 80);
  if (opened === 'is about to open') {
    await expect(card).toHaveCount(0);
    await page.clock.runFor(400);
    await expect(card).toBeVisible();
  } else {
    // Late news or a resize makes an open card take its place again.
    await page.evaluate(() => new Promise(resolve => {
      dispatchEvent(new Event('resize'));
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }));
  }
  const onMap = () => page.evaluate(({x, y}) => Boolean(document.elementFromPoint(x, y)?.closest('.heatmap-viewport')), point);
  await expect.poll(onMap).toBe(true);
  await page.mouse.wheel(0, 2400);
  await expect(zoom.getByRole('status')).toHaveText('100%');
  expect(errors).toEqual([]);
});

test.describe('mobile heatmap gestures', () => {
  test.use({hasTouch: true, isMobile: true, viewport: {width: 390, height: 844}});

  test('pinch reveals small-tile percentages and keeps touch scrolling and taps usable', async ({page,context}, testInfo) => {
    const errors = await openMap(page, 'stock', '/heatmap', false, {id: 1, is_admin: true}, smallTileSnapshot);
    await chooseMapPeriod(page, 'ytd');
    const viewport = page.locator('.heatmap-viewport');
    const zoom = page.getByRole('group', {name: 'Масштаб карты', exact: true});
    await viewport.evaluate(el => el.scrollIntoView({block:'start'}));
    const box = await viewport.boundingBox();
    const center = {x: box.x + box.width / 2, y: Math.max(box.y + 60, Math.min(box.y + box.height / 2, 650))};
    const cdp = await context.newCDPSession(page);
    const points = spread => [
      {id: 1, x: center.x - spread / 2, y: center.y},
      {id: 2, x: center.x + spread / 2, y: center.y},
    ];
    await cdp.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:points(24)});
    for (const spread of [48, 72, 96, 120, 144, 168, 192]) {
      await cdp.send('Input.dispatchTouchEvent', {type:'touchMove',touchPoints:points(spread)});
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
    await expect(zoom.getByRole('status')).toHaveText('800%');
    expect(await page.evaluate(() => visualViewport.scale)).toBe(1);
    const anchor = await viewport.evaluate(el => ({left:el.scrollLeft,top:el.scrollTop}));
    expect(Math.abs(anchor.left - (center.x - box.x) * 7)).toBeLessThanOrEqual(1);
    expect(Math.abs(anchor.top - (center.y - box.y) * 7)).toBeLessThanOrEqual(1);
    await expect(page).toHaveURL(/\/heatmap$/);
    for (const ticker of ['SANE','KSCM','BECM']) {
      const label = page.locator(`.heatmap-tree-tile[data-ticker="${ticker}"] .htt-pct`);
      await expect(label).toBeVisible();
      expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
    const left = await viewport.evaluate(el => el.scrollLeft);
    await cdp.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[{id:1,...center}]});
    for (const delta of [20,40,60,80]) {
      await cdp.send('Input.dispatchTouchEvent', {type:'touchMove',touchPoints:[{id:1,x:center.x-delta,y:center.y}]});
    }
    await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
    await expect.poll(() => viewport.evaluate(el => el.scrollLeft)).toBeGreaterThan(left);
    await expect(page).toHaveURL(/\/heatmap$/);
    const reportedChange = page.locator('.heatmap-tree-tile[data-ticker="SANE"] .htt-pct');
    await reportedChange.scrollIntoViewIfNeeded();
    await expect(reportedChange).toBeInViewport();
    await page.screenshot({path:testInfo.outputPath('pinch-zoom-mobile.png')});
    await zoom.getByRole('button', {name:'Сбросить масштаб'}).click();
    await expect(zoom.getByRole('status')).toHaveText('100%');
    await expect.poll(() => viewport.evaluate(el => [el.scrollLeft,el.scrollTop])).toEqual([0,0]);
    await viewport.evaluate(el => el.scrollIntoView({block:'start'}));
    const pageTop = await page.evaluate(() => scrollY);
    const resetBox = await viewport.boundingBox();
    const scrollPoint = {x:resetBox.x+resetBox.width/2,y:Math.max(resetBox.y+60,Math.min(resetBox.y+200,500))};
    await cdp.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[{id:1,...scrollPoint}]});
    for (const delta of [20,40,60,80]) {
      await cdp.send('Input.dispatchTouchEvent', {type:'touchMove',touchPoints:[{id:1,x:scrollPoint.x,y:scrollPoint.y+delta}]});
    }
    await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
    await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(pageTop);
    // A tap while the page still glides only stops it, as on any phone.
    await page.evaluate(() => new Promise(resolve => {
      let last = scrollY, still = 0;
      const check = () => {
        still = scrollY === last ? still + 1 : 0;
        last = scrollY;
        if (still >= 10) resolve(); else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }));
    const tile = page.locator('.heatmap-tree-tile').first();
    const ticker = await tile.getAttribute('data-ticker');
    await tile.tap();
    await expect(page).toHaveURL(new RegExp(`/company/${ticker}$`));
    expect(errors).toEqual([]);
    await cdp.detach();
  });
});

for (const width of [1280, 390, 320]) test(`reference-style sidebar with ticker search at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 900});
  const errors = await openMap(page, 'stock', '/heatmap', false, {id: 1, is_admin: true}, smallTileSnapshot);
  await openMapFilters(page);
  const sidebar = page.getByRole('complementary', {name: 'Фильтры карты'});
  await expect(sidebar.locator('.market-view-toggle')).toBeVisible();
  await expect(sidebar.locator('.heatmap-sidebar-label').first()).toHaveCSS('font-size', '9px');
  const sizes = sidebar.getByRole('group', {name: 'Площадь плитки', exact: true});
  await expect(sizes.getByRole('button')).toHaveCount(4);
  await chooseMapArea(page, 'equal');
  await expect(sizes.locator('[data-area="equal"]')).toHaveAttribute('aria-pressed', 'true');
  const gainers = sidebar.getByRole('group', {name: 'Изменение', exact: true}).getByRole('button', {name: 'Рост', exact: true});
  await gainers.click();
  if (width < 981) await page.getByRole('button', {name: 'Показать карту', exact: true}).click();
  const tiles = page.locator('.heatmap-tree-tile');
  const tickers = () => tiles.evaluateAll(nodes => nodes.map(node => node.dataset.ticker).sort());
  await expect.poll(async () => (await tickers()).length).toBeGreaterThan(2);
  const initialTickers = await tickers();
  const pulse = await page.locator('.heatmap-pulse-main strong').innerText();
  const breadth = await page.locator('.heatmap-breadth').getAttribute('aria-label');
  const toolbar = page.getByRole('group', {name: 'Управление картой'});
  const search = toolbar.getByRole('searchbox', {name: 'Найти тикер'});
  const entries = toolbar.locator('.heatmap-ticker-list button');
  const companyTickers = ['UZIR', 'UZIRP'];
  await search.fill("  O'zbekko'mir  ");
  await expect(entries).toHaveCount(2);
  await expect.poll(tickers).toEqual(companyTickers);
  await expect(page.locator('.heatmap-filters-count b')).toHaveText('2');
  await expect(page.locator('.heatmap-pulse-main strong')).toHaveText(pulse);
  await expect(page.locator('.heatmap-breadth')).toHaveAttribute('aria-label', breadth);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({path: testInfo.outputPath('market-map-company-search.png')});

  for (const query of ['O‘zbekko‘mir', 'Oʻzbekkoʻmir']) {
    await search.fill(query);
    await expect.poll(tickers).toEqual(companyTickers);
    await expect(entries).toHaveCount(2);
  }

  await search.fill('uZiR');
  await expect.poll(tickers).toEqual(companyTickers);
  // An ordinary share's ticker is a prefix of the preferred share's ticker.
  const selected = width >= 981 ? 'UZIR' : 'UZIRP';
  const entry = entries.and(toolbar.locator(`[data-ticker="${selected}"]`));
  if (width >= 981) {
    await entry.focus();
    await page.keyboard.press('Enter');
  } else {
    await entry.click();
  }
  await expect(entries).toHaveCount(0);
  await expect(search).toHaveValue(selected);
  await expect.poll(tickers).toEqual([selected]);
  await expect(page.locator('.heatmap-focus-identity strong')).toHaveText(selected);
  await expect(page.locator('.heatmap-metric-details')).toHaveAttribute('data-ticker', selected);
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect.poll(tickers).toEqual(initialTickers);
  await expect(search).toBeFocused();

  await search.fill('  UZIRP  ');
  await expect.poll(tickers).toEqual(['UZIRP']);
  await search.fill('no-such-issuer');
  await expect(page.locator('.heatmap-empty-state')).toHaveText('Ничего не найдено');
  await expect(tiles).toHaveCount(0);
  await expect(page.locator('.heatmap-focus-strip')).toHaveCount(0);
  await expect(page.locator('.heatmap-metric-details')).toHaveCount(0);
  await expect(search).toBeFocused();
  await page.screenshot({path: testInfo.outputPath('market-map-no-matches.png')});
  await toolbar.getByRole('button', {name: 'Очистить поиск тикера'}).click();
  await expect.poll(tickers).toEqual(initialTickers);

  await openMapFilters(page);
  await expect(gainers).toHaveAttribute('aria-pressed', 'true');
  await sidebar.getByRole('button', {name: 'Матрица', exact: true}).click();
  if (width < 981) await page.getByRole('button', {name: 'Показать карту', exact: true}).click();
  await search.fill("O'zbekko'mir");
  await expect(page.locator('.heatmap-matrix')).toBeVisible();
  await expect.poll(tickers).toEqual(companyTickers);
  await search.press('Escape');
  await expect.poll(tickers).toEqual(initialTickers);
  await openMapFilters(page);
  await sidebar.getByRole('button', {name: 'Карта', exact: true}).click();
  await search.blur();
  await page.mouse.move(0, 0);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => { document.body.dataset.theme = theme; document.documentElement.dataset.theme = theme; }, theme);
    await sidebar.scrollIntoViewIfNeeded();
    await sidebar.screenshot({path: testInfo.outputPath(`reference-sidebar-${theme}.png`),
      style: '.topbar { visibility: hidden !important; }'});
  }
  expect(errors).toEqual([]);
});

for (const width of [1920, 1280, 1024, 390, 320]) test(`map filters sit beside the map at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 900});
  await openMap(page, 'stock', '/heatmap', false, {id: 1, is_admin: true});
  await openMapFilters(page);
  const sidebar = page.getByRole('complementary', {name: 'Фильтры карты'});
  await expect(sidebar).toBeVisible();
  await expect(sidebar.locator('.market-type-control')).toBeVisible();
  await expect(sidebar.locator('.heatmap-performance-trigger')).toBeVisible();
  await expect(sidebar.getByRole('group', {name: 'Площадь плитки', exact: true})).toBeVisible();
  await expect(sidebar.locator('.heatmap-filters')).toBeVisible();
  const {rail, map, panel} = await page.evaluate(() => ({
    rail: document.querySelector('.heatmap-sidebar').getBoundingClientRect().toJSON(),
    map: document.querySelector('.heatmap-wrap').getBoundingClientRect().toJSON(),
    panel: document.querySelector('.heatmap-sidebar-panel').getBoundingClientRect().toJSON(),
  }));
  if (width >= 981) {
    expect(rail.x + rail.width).toBeLessThanOrEqual(map.x);
    expect(Math.abs(rail.y - map.y)).toBeLessThanOrEqual(1);
    expect(rail.width).toBeLessThanOrEqual(240);
  } else {
    expect(panel.bottom - map.top).toBeLessThanOrEqual(.5);
  }
  await chooseMapPeriod(page, '1w');
  await expect(page.locator('.heatmap-tree-tile[data-ticker="AGBA"] .htt-pct')).toContainText('+12');
  await chooseMapArea(page, 'equal');
  await sidebar.getByRole('group', {name: 'Изменение', exact: true}).getByRole('button', {name: 'Рост', exact: true}).click();
  await expect(page.locator('.heatmap-tree-tile')).toHaveCount(2);
  await sidebar.getByRole('button', {name: 'Сбросить фильтры'}).click();
  await expect(page.locator('.heatmap-tree-tile')).toHaveCount(3);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => { document.body.dataset.theme = theme; document.documentElement.dataset.theme = theme; }, theme);
    for (const control of await sidebar.locator('select:visible, .heatmap-performance-trigger:visible, .market-industry-trigger:visible').all()) {
      const box = await control.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(rail.x);
      expect(box.x + box.width).toBeLessThanOrEqual(rail.x + rail.width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({path: testInfo.outputPath(`map-sidebar-${theme}.png`)});
  }
  const secondary = sidebar.locator('.market-secondary');
  if (await secondary.getAttribute('open') === null) await secondary.locator('summary').click();
  await sidebar.locator('.market-subtype-control').getByRole('button', {name: 'Привилегированные', exact: true}).click();
  await expect(page.locator('.heatmap-empty-state')).toBeVisible();
  // Empty results must keep their filters available so the reader can recover.
  await sidebar.locator('.market-subtype-control').getByRole('button', {name: 'Все', exact: true}).click();
  await expect(page.locator('.heatmap-tree-tile')).toHaveCount(3);
  await page.locator('.market-view-toggle button[data-track-value="table"]').click();
  await expect(page).toHaveURL(/\/market$/);
  await expect(sidebar).toHaveCount(0);
  await expect(page.locator('.market-filterbar')).toBeVisible();
});

for (const width of [1920, 1280, 390, 320]) test(`compact map footer at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 900});
  await openMap(page, 'stock', '/heatmap', true, {id: 1, is_admin: true});
  const overview = page.locator('.heatmap-overview');
  const swatches = page.locator('.heatmap-legend-labels > span');
  await page.evaluate(() => document.fonts.ready);
  await expect(swatches).toHaveText(['≤ −5%', '−2%', '0', '+2%', '≥ +5%']);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => { document.body.dataset.theme = theme; document.documentElement.dataset.theme = theme; }, theme);
    // Labels belong inside their coloured cells, like the reference's small key.
    for (const swatch of await swatches.all()) {
      await expect(swatch).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      expect((await swatch.boundingBox()).height).toBeLessThanOrEqual(26);
    }
    const bounds = await overview.boundingBox();
    expect(bounds.height).toBeLessThanOrEqual(width >= 1280 ? 64 : 164);
    for (const card of await page.locator('.market-stats-grid > article').all()) {
      expect((await card.boundingBox()).height).toBeLessThanOrEqual(88);
    }
    for (const item of [overview, page.locator('.heatmap-legend'), page.locator('.heatmap-metrics-toolbar')]) {
      const box = await item.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    await overview.scrollIntoViewIfNeeded();
    await page.screenshot({path: testInfo.outputPath(`compact-footer-${theme}.png`)});
  }
  await chooseMapPeriod(page, '1w');
  await expect(swatches).toHaveText(['≤ −10%', '−4%', '0', '+4%', '≥ +10%']);
});

test('heatmap hover keeps missing quotes empty and follows the selected period', async ({page}) => {
  await openMap(page, 'stock', '/heatmap', false, {id:1,is_admin:true});
  await chooseMapArea(page, 'equal');
  await page.locator('.heatmap-tree-tile[data-ticker="EMPTY"]').hover();
  const card = page.locator('.heatmap-preview');
  await expect(card).toBeVisible();
  await expect(card.locator('.heatmap-preview-price')).toHaveText('— UZS');
  await expect(card.locator('.heatmap-preview-change')).toContainText('—');
  await expect(card.locator('svg')).toHaveCount(0);
  await expect(card.locator('.heatmap-preview-no-history').first()).toHaveText('—');
  await expect(card.locator('.heatmap-preview-metrics dd')).toHaveText(['—', '—', '—', '—', '—', '—']);
  await page.keyboard.press('Escape');
  await chooseMapPeriod(page, '1w');
  await page.locator('.heatmap-tree-tile[data-ticker="AGBA"]').hover();
  await expect(card.locator('.heatmap-preview-change')).toContainText('+12');
  await expect(card.locator('.heatmap-preview-change')).toContainText('нед.');
  await expect(card.locator('.heatmap-preview-metrics')).toContainText('10 000 000 UZS');
  await expect(card.locator('.heatmap-preview-metrics')).toContainText('Детали по 3 из 5 сессий');
});

for (const width of [1440, 390]) test(`heatmap search and metrics are above the map at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 900});
  await openMap(page, 'stock', '/heatmap', false, {id: 1, is_admin: true});
  const toolbar = page.getByRole('group', {name: 'Управление картой'});
  const search = toolbar.getByRole('searchbox', {name: 'Найти тикер'});
  const metrics = toolbar.getByRole('button', {name: /Показатели/});
  await expect(search).toBeVisible();
  await expect(metrics).toBeVisible();
  const viewport = page.locator('.heatmap-viewport');
  expect((await toolbar.boundingBox()).y).toBeLessThan((await viewport.boundingBox()).y);
  if (width < 981) await expect(page.locator('.heatmap-sidebar-panel')).not.toHaveAttribute('open', '');
  await search.fill('KVTS');
  const result = toolbar.locator('.heatmap-ticker-list [data-ticker="KVTS"]');
  await expect(result).toBeVisible();
  await result.click();
  await expect(page.locator('.heatmap-focus-identity strong')).toHaveText('KVTS');
  await expect(result).toHaveCount(0);
  await metrics.click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  await menu.getByRole('checkbox', {name: 'Объём', exact: true}).uncheck();
  await expect(metrics).toContainText('5');
  await page.keyboard.press('Escape');
  await expect(metrics).toBeFocused();
  await toolbar.scrollIntoViewIfNeeded();
  await page.screenshot({path: testInfo.outputPath('heatmap-top-controls.png')});
});
