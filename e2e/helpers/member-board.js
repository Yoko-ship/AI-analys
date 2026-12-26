// The market board of a signed-in reader with favourites the test's «server» keeps.
import {openBoard, row} from './market-board.js';

export const day = '2026-12-25';
export const share = (ticker, price, prev, volume, extra = {}) => ({...row(ticker, price, prev, volume), last_trade_date:day, close_date:'2026-12-24', ...extra});
export const shares = [
  share('UZTL', 20502.1, 20795, 95299985, {name:"O'zbektelekom", industry:'telecom'}),
  share('HMKB', 109.3, 108.9, 8e8, {name:'Hamkorbank'}),
  share('UZMK', 7800, 7750, 3e8, {name:"O'zmetkombinat", industry:'metallurgy'}),
  share('GRBK', 3142, 3300, 2e6, {name:'Garant bank'}),
  share('URTS', 14700, 14500, 5e7, {name:'O‘zRTXB', industry:'exchange'}),
];
// As /api/quotes/series sends them: day, close, turnover.
export const closes = Array.from({length:270}, (_, i) => {
  const date = new Date(Date.UTC(2026, 11, 25) - (269 - i) * 864e5).toISOString().slice(0, 10);
  return [date.replaceAll('-', ''), 100 + Math.sin(i / 14) * 9 + i / 20, 1e6];
});
const favourite = (ticker, extra = {}) => ({ticker, company_name:`${ticker} issuer`, price_alert_enabled:false, price_alert_above:null, price_alert_below:null, news_alert_enabled:true, report_alert_enabled:true, pattern_alert_enabled:false, ...extra});

export async function openMemberBoard(page, {favorites = ['HMKB', 'UZMK', 'UZTL'], board = shares, pro = true, admin = false, path = '/market', notifications = [], language = 'ru', extra} = {}) {
  const server = {favorites: favorites.map(item => typeof item === 'string' ? favourite(item) : favourite(item.ticker, item)), calls:[]};
  const errors = await openBoard(page, ['change', 'volume', 'date', 'mktCap'], null, '2026-12-25T11:12:00Z', board);
  await page.evaluate(value => localStorage.setItem('uz_stock_analyzer_language', value), language);
  const user = {id:1, email:'market@example.test', full_name:'QA', pro_access:pro, is_admin:admin};
  await page.route('**/api/auth/me', route => route.fulfill({json:{user}}));
  await page.route('**/api/profile', route => route.fulfill({json:{ok:true, user, favorites:server.favorites, preferences:{saved_screeners:[]}}}));
  await page.route('**/api/notifications', route => route.fulfill({json:{ok:true, count:notifications.length, items:notifications}}));
  await page.route('**/api/quotes/series**', route => {
    const wanted = new URL(route.request().url()).searchParams.get('tickers').split(',');
    return route.fulfill({json:{ok:true, series:Object.fromEntries(wanted.map(ticker => [ticker, closes]))}});
  });
  await page.route('**/api/favorites/**', route => {
    const request = route.request(), body = request.postDataJSON(), name = decodeURIComponent(new URL(request.url()).pathname.split('/').pop());
    server.calls.push({method:request.method(), name, body});
    const at = ticker => server.favorites.findIndex(item => item.ticker === ticker);
    if (name === 'toggle') {
      const index = at(body.ticker);
      if (index >= 0) server.favorites.splice(index, 1); else server.favorites.unshift(favourite(body.ticker));
      return route.fulfill({json:{ok:true, favorited:index < 0}});
    }
    if (name === 'order') server.favorites.sort((a, b) => body.tickers.indexOf(a.ticker) - body.tickers.indexOf(b.ticker));
    else {
      const {order, company_name, ...settings} = body;
      if (at(name) < 0) server.favorites.unshift(favourite(name, {company_name}));
      Object.assign(server.favorites[at(name)], settings);
      if (order) server.favorites.sort((a, b) => order.indexOf(a.ticker) - order.indexOf(b.ticker));
    }
    return route.fulfill({json:{ok:true, count:server.favorites.length, favorites:server.favorites, favorite:server.favorites[at(name)]}});
  });
  const holding = (ticker, allocation_pct) => ({ticker, company_name:ticker, quantity:'10', average_cost:'100', cost_value:'1000', last_price:'100', price_date:day, days_since_trade:1,
    market_value:String(allocation_pct * 10000), unrealized_pnl:'0', unrealized_pnl_pct:'0', allocation_pct:String(allocation_pct), valuation_status:'AVAILABLE'});
  const items = [holding('HMKB', 50), holding('UZTL', 30), holding('URTS', 20)];
  await page.route('**/api/portfolio', route => route.fulfill({json:{ok:true, items, transactions:[], instruments:shares.map(({ticker, name}) => ({ticker, name})), count:3, priced_count:3,
    valuation_complete:true, market_value:'1000000', cost_value:'900000', unrealized_pnl:'100000', realized_pnl:'0', dividend_income:'0', total_pnl:'100000', checked_at:'2026-12-25T11:12:00Z', refresh_interval_seconds:30}}));
  await page.route('**/api/portfolio/transactions**', route => {
    server.calls.push({method:route.request().method(), name:'transaction', body:route.request().postDataJSON()});
    return route.fulfill({json:{ok:true, transaction:{id:'new'}}});
  });
  if (extra) await extra(page);
  await page.goto(path);
  return {server, errors};
}
