// A website visitor without an account, and a server that keeps its own rules: data goes
// only to a live session or a guest pass, and account routes only to a session.
import {readFileSync} from 'node:fs';
import {feed} from './site-tabs.js';

const ACCOUNT_GUARD = /^(_require_(user|pro|admin|admin_user)|_admin_\w*gate|_control_gate|_sector_analysis_gate|owner_gate|require_export_key)$/;
const routes = JSON.parse(readFileSync(new URL('../../tests/fixtures/http_routes.json', import.meta.url), 'utf8'));
const pattern = path => new RegExp(`^${path.replace(/\{[^}]+\}/g, '[^/]+')}$`);
// What each GET route asks for, from the server's own list of routes. A path written out
// in full is matched before one with a parameter in the same place.
const reads = routes.filter(route => route.methods.includes('GET') && route.path !== '/{full_path:path}')
  .map(route => ({match: pattern(route.path), plain: !route.path.includes('{'), guards: route.dependencies}))
  .sort((a, b) => b.plain - a.plain);
const guardsOf = path => reads.find(route => route.match.test(path))?.guards || [];
export const needsAccount = path => guardsOf(path).some(guard => ACCOUNT_GUARD.test(guard));
export const needsReader = path => guardsOf(path).includes('_require_reader');

export const stocks = ['KVTS', 'HMKB', 'UZTL'].map((ticker, i) => ({
  ticker, type: 'stock', isin: `UZ${ticker}`, name: `${ticker} issuer`, last_price: 1000 + i * 100, close_price: 1000,
  volume: (9 - i) * 1e6, quantity: 1000, trade_count: 4, last_trade_date: '2026-12-15', industry: 'finance',
}));
export const reader = {id: 7, email: 'reader@example.test', full_name: 'Reader'};

/**
 * `pass`: 'open' gives a guest pass, 'closed' is the server with guest access turned off,
 * 'busy' cannot answer now. `site` records every request with the credential it carried.
 */
export async function openGuestSite(page, path, {pass = 'open', language, theme, width = 1440, token = '', expired = false} = {}) {
  const site = {pass, asked: [], refused: [], errors: [], console: [], favorites: [], live: Boolean(token) && !expired};
  site.passes = () => site.asked.filter(item => item.path === '/api/app/guest').length;
  page.on('pageerror', error => site.errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') site.console.push(message.text()); });
  await page.setViewportSize({width, height: 900});
  await page.addInitScript(({language, theme, token}) => {
    localStorage.setItem('uz_track_internal', '1');
    sessionStorage.setItem('uz_sponsor_seen', '1');
    if (language && !localStorage.getItem('uz_stock_analyzer_language')) localStorage.setItem('uz_stock_analyzer_language', language);
    if (theme) localStorage.setItem('uz_stock_analyzer_theme', theme);
    if (token && !sessionStorage.getItem('guest-site')) localStorage.setItem('uz_stock_analyzer_token', token);
    sessionStorage.setItem('guest-site', '1');
  }, {language, theme, token});
  await page.route('**/api/**', route => {
    const request = route.request(), url = new URL(request.url()), p = url.pathname, headers = request.headers();
    const json = (body, status = 200) => route.fulfill({status, json: body});
    site.asked.push({path: p, query: url.search, method: request.method(), pass: headers['x-app-guest'] || null, session: headers.authorization || null});
    if (p === '/api/app/guest') {
      if (site.pass === 'open') return json({ok: true, pass: 'guest-pass', expires_at: Date.now() / 1000 + 30 * 86400});
      return site.pass === 'busy' ? json({detail: 'Too many requests'}, 429) : json({detail: 'Guest access is turned off'}, 404);
    }
    if (p === '/api/auth/login') { site.live = true; return json({ok: true, token: 'member-test', user: reader}); }
    if (p === '/api/auth/logout') { site.live = false; return json({ok: true}); }
    if (p === '/api/auth/options') return json({ok: true, email_codes: true});
    if (p === '/api/auth/local-session') return json({}, 404);
    const member = Boolean(headers.authorization) && site.live;
    const allowed = member || (!headers.authorization && !needsAccount(p) && (!needsReader(p) || headers['x-app-guest'] === 'guest-pass'));
    if (request.method() === 'GET' && !allowed) {
      site.refused.push(p);
      return json({detail: headers.authorization ? 'Invalid or expired token' : 'Authorization header is required'}, 401);
    }
    if (p === '/api/auth/me') return json({user: reader});
    if (p === '/api/favorites') return json({ok: true, favorites: site.favorites});
    if (p === '/api/favorites/toggle') {
      const {ticker} = request.postDataJSON();
      site.favorites = [{ticker}];
      return json({ok: true, favorited: true});
    }
    if (p === '/api/profile') return json({ok: true, user: reader, favorites: site.favorites, notes: [], preferences: {}});
    if (p === '/api/landing') return json({ok: true, issuers: 3, news: feed({size: 3}), market: {trade_date: '20261215', stocks, stats: {}, companies: [], securities: {}}});
    if (p === '/api/companies') return json({companies: stocks.map(s => ({ticker: s.ticker, company_name: s.name, sector: 'finance'}))});
    if (p === '/api/securities') return json({ok: true, securities: Object.fromEntries(stocks.map(s => [s.ticker, {...s, security_type: 'stock'}]))});
    if (p === '/api/market/stocks') return json({stocks, count: stocks.length, updated_at: '2026-12-15T10:00:00Z'});
    if (p === '/api/market/trade-stats') return json({ok: true, stats: {}});
    if (p === '/api/market/changes') return json({ok: true, changes: {}});
    if (p === '/api/market/financials') return json({ok: true, financials: {}});
    if (p === '/api/news/feed') return json({ok: true, items: feed({size: 12}), publishers: ['Spot.uz']});
    if (p.startsWith('/api/news/item/')) return json({ok: true, item: {...feed({size: 1})[0], id: Number(p.split('/')[4])}, related: []});
    if (p === '/api/site/switches') return json({valuation: false, metrics: 'new', catalog: 'open'});
    if (p === '/api/news/corporate-events') return json({ok: true, sources: {}, categories: {}, facts: {}, items: []});
    return json({ok: true, items: [], rows: [], points: [], availability: {}});
  });
  await page.goto(path);
  return site;
}

export async function signIn(page) {
  const form = page.locator('form').filter({has: page.locator('input[autocomplete="current-password"]')});
  await form.locator('input[type=email]').fill(reader.email);
  await form.locator('input[type=password]').fill('example-password');
  await form.locator('button[type=submit]').click();
}

/** The server with guest access turned off: every members' page asks to sign in. Call after the page's other routes. */
export const refuseGuests = page => page.route('**/api/app/guest', route => route.fulfill({status: 404, json: {detail: 'Guest access is turned off'}}));
