// A signed-in reader's site with a full-size board and feed, and controllable API latency.
import {readFileSync} from 'node:fs';

const press = JSON.parse(readFileSync(new URL('../../tests/fixtures/news-search.json', import.meta.url), 'utf8'));
const exchange = JSON.parse(readFileSync(new URL('../../tests/fixtures/news-exchange-identities.json', import.meta.url), 'utf8'));
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#54708c"/></svg>';
export const BOARD_SIZE = 300;
export const FEED_SIZE = 60;

const issuers = Array.from({length: BOARD_SIZE}, (_, i) => `T${String(i).padStart(3, '0')}`);
const stocks = issuers.map((ticker, i) => ({
  ticker, type: 'stock', isin: `UZ${ticker}`, name: `${ticker} issuer`, last_price: 1000 + i, close_price: 1000,
  volume: (BOARD_SIZE - i) * 1e5, quantity: 1000, trade_count: 4, last_trade_date: '2026-12-14', industry: 'finance',
}));

// Real collected stories, repeated with their own ids over several days.
export function feed({size = FEED_SIZE, now = '2026-12-15T12:00:00'} = {}) {
  const source = [press, ...exchange];
  return Array.from({length: size}, (_, i) => {
    const item = source[i % source.length];
    const at = new Date(Date.parse(`${now}Z`) - i * 3 * 3600_000).toISOString().slice(0, 19);
    return {...item, id: 9000 + i, title: `${item.title} №${i + 1}`, title_ru: null, lang: 'ru', published_at: at,
      image_url: i % 3 === 2 ? null : `https://images.example.test/${i}.svg`,
      tone: ['positive', 'neutral', 'negative'][i % 3], impact: i === 4 ? 'high' : 'medium'};
  });
}

/** Presses «Показать ещё» until the whole feed is on the page. */
export async function readAll(page) {
  const more = page.locator('.stream-more');
  await page.locator('.stream-story').first().waitFor();
  while (await more.count()) await more.click();
}

export async function openSite(page, path = '/', {items = feed(), delay = 0} = {}) {
  const site = {requests: [], images: [], errors: [], delay, held: false, items, user: {id: 1, email: 'reader@example.test', full_name: 'Reader', is_admin: true}};
  const waiting = [];
  site.hold = () => { site.held = true; };
  site.release = () => { site.held = false; waiting.splice(0).forEach(resume => resume()); };
  site.count = prefix => site.requests.filter(url => url.startsWith(prefix)).length;
  page.on('pageerror', error => site.errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('uz_track_internal', '1');
    sessionStorage.setItem('uz_sponsor_seen', '1');
    if (!sessionStorage.getItem('site-tabs-token')) {
      sessionStorage.setItem('site-tabs-token', '1');
      localStorage.setItem('uz_stock_analyzer_token', 'site-tabs');
    }
  });
  await page.route('https://images.example.test/**', route => {
    site.images.push(new URL(route.request().url()).pathname);
    return route.fulfill({contentType: 'image/svg+xml', body: svg});
  });
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), p = url.pathname;
    site.requests.push(p + url.search);
    if (site.delay) await new Promise(resolve => setTimeout(resolve, site.delay));
    if (site.held) await new Promise(resolve => waiting.push(resolve));
    const json = body => route.fulfill({json: body}).catch(() => {});
    if (p === '/api/auth/me') return json({user: site.user});
    if (p === '/api/landing') return json({ok: true, issuers: BOARD_SIZE, news: site.items.slice(0, 3), market: {
      trade_date: '20261214', stocks: stocks.slice(0, 6), stats: {}, companies: [], securities: {}}});
    if (p === '/api/companies') return json({companies: issuers.map(ticker => ({ticker, company_name: `${ticker} issuer`, sector: 'finance'}))});
    if (p === '/api/catalog/companies') return json({ok: true, companies: issuers.map(ticker => ({ticker, company_name: `${ticker} issuer`, sector: 'finance', nsbu_count: 3, total_count: 3}))});
    if (p === '/api/securities') return json({ok: true, securities: Object.fromEntries(stocks.map(s => [s.ticker, s]))});
    if (p === '/api/market/stocks') return json({stocks, updated_at: '2026-12-14T10:00:00Z', count: stocks.length});
    if (p === '/api/market/trade-stats') return json({ok: true, stats: {}});
    if (p === '/api/market/changes') return json({ok: true, changes: {}});
    if (p === '/api/market/financials') return json({ok: true, financials: {}});
    if (p === '/api/news/feed') {
      const limit = Number(url.searchParams.get('limit'));
      return json({ok: true, items: site.items.slice(0, limit), publishers: [...new Set(site.items.map(item => item.source))]});
    }
    if (p === '/api/news/corporate-events') return json({ok: true, sources: {}, categories: {}, facts: {}, items: []});
    return json({ok: true, items: [], rows: [], points: [], availability: {}});
  });
  await page.goto(path);
  return site;
}

export const tab = (page, name) => page.locator('.topbar-nav').getByRole('button', {name, exact: true});
// Keep the pointer off the header: an open hover menu would cover the page.
export async function openTab(page, name) {
  await tab(page, name).click();
  await page.mouse.move(700, 700);
}
