import { fileURLToPath } from 'node:url';

// The session of 15 December 2026 as GET /api/landing answers it: the rows and
// day statistics are the board's own shape (tests/test_landing_summary.py).
const shares = [
  ['UZNF', 'O‘zbekiston Milliy investitsiya jamg‘armasi', 'Национальный инвестиционный фонд Узбекистана', 'finance', 6.44, 6.45, 359590000],
  ['UZMK', 'O‘zmetkombinat', 'O‘zmetkombinat', 'manufacturing', 8395, 8410, 328720000],
  ['URTS', 'UzEx', 'Биржа UZEX (O‘zRTXB)', 'finance', 13000, 13060, 210210000],
  ['HMKB', 'Hamkorbank', 'Hamkorbank', 'finance', 108, 108, 200190000],
  ['UZTL', 'O‘zbektelekom', 'O‘zbektelekom', 'telecom', 20795, 20800, 97760000],
  ['UZINP', 'O‘zbekinvest', 'O‘zbekinvest, экспортно-импортная страховая компания', 'finance', 3655, 3756, 51900000],
  ['ALKB', 'Aloqabank', 'Aloqabank', 'finance', 95, 92.5, 41200000],
  ['IPTB', 'Ipoteka-bank', 'Ипотека-банк', 'finance', 1.32, 1.35, 38700000],
];
// The adjusted closes behind the cards' lines, the oldest first, the last one the session's.
const closesOf = (price, before, i) => Array.from({ length: 30 }, (_, day) => day === 29 ? price : +(before * (1 + Math.sin(day / 4 + i) * .04)).toFixed(4));
const isin = i => `UZ70000000${String(i).padStart(2, '0')}`;

export const landingSummary = {
  ok: true, issuers: 84,
  market: {
    trade_date: '20261215',
    stocks: shares.map(([ticker, name, , , last_price, close_price, volume], i) => ({
      ticker, isin: isin(i), name, type: 'stock', last_price, close_price, volume,
      close_date: '2026-12-14', last_trade_date: '2026-12-15', quantity: 100, trade_count: 50 - i })),
    stats: Object.fromEntries(shares.map(([, , , , close_price, , total_value], i) => [isin(i), {
      trade_date: '20261215', total_value, total_qty: 100, trade_count: 50 - i, close_price }])),
    securities: Object.fromEntries(shares.map(([ticker, , name, sector]) => [ticker, { ticker, name, sector, type: 'stock' }])),
    closes: Object.fromEntries(shares.map(([ticker, , , , price, before], i) => [ticker, closesOf(price, before, i)])),
    companies: shares.map(([ticker, , company_name, sector]) => ({ ticker, company_name, sector })),
  },
  news: [
    { id: 7001, lang: 'ru', source_name: 'УзА', published_at: '2026-12-04T08:00:00Z', title: 'Внешнеторговый оборот Узбекистана за январь–октябрь достиг $73,2 млрд, увеличившись на 7,3% год к году.', title_en: 'Uzbekistan’s foreign trade reached $73.2 billion in January–October, up 7.3% year on year.', title_uz: 'O‘zbekistonning yanvar–oktabrdagi tashqi savdo aylanmasi 73,2 mlrd dollarga yetdi.' },
    { id: 7002, lang: 'ru', source_name: 'Spot.uz', published_at: '2026-12-05T08:00:00Z', title: '«Узбекнефтегаз» и казахстанская AZIMUT готовят пилотный проект по добыче газа в Бухарской области.' },
    { id: 7003, lang: 'ru', source_name: 'Fitch Ratings', published_at: '2026-12-04T08:00:00Z', title: 'Fitch подтвердило рейтинг Ташкента на уровне BB и повысило прогноз до позитивного.' },
  ],
};

/** A reader without an account on the built app: only the public summary answers. */
export async function setupGuestLanding(page, { width = 1440, height = 900, theme = 'dark', language = 'ru', motion = 'no-preference', summary = landingSummary } = {}) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: motion });
  await page.addInitScript(({ theme, language }) => {
    if (!localStorage.getItem('uz_stock_analyzer_theme')) localStorage.setItem('uz_stock_analyzer_theme', theme);
    if (!localStorage.getItem('uz_stock_analyzer_language')) localStorage.setItem('uz_stock_analyzer_language', language);
    localStorage.setItem('uz_track_internal', '1');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  }, { theme, language });
  await page.route('**/logos/**', route => route.fulfill({
    path: fileURLToPath(new URL(`..${new URL(route.request().url()).pathname}`, import.meta.url)),
  }));
  const asked = [];
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    asked.push(path);
    if (path === '/api/landing') return typeof summary === 'function' ? summary(route) : route.fulfill({ json: summary });
    if (['/api/config', '/api/track'].includes(path)) return route.fulfill({ json: {} });
    return route.fulfill({ status: 401, json: { detail: 'Sign in' } });
  });
  return asked;
}
