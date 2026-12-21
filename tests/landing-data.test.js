import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { changeText, dayDigits, dayWords, newsDay, sectorLeaders, sessionShares, summaryMarket } from '../frontend/src/features/landing/landingData.js';
import { LANDING_COPY } from '../frontend/src/features/landing/landingCopy.js';

const board = JSON.parse(readFileSync(new URL('./fixtures/landing-session.json', import.meta.url)));
const market = {
  marketRows: board.stocks, marketTradeStats: board.stats, companies: [], marketMeta: { trade_date: board.session },
  securitiesMap: {
    UZNF: { sector: 'finance' }, UZMK: { sector: 'manufacturing' }, URTS: { sector: 'finance' }, HMKB: { sector: 'finance' },
    UZTL: { sector: 'telecom' }, UZINP: { sector: 'finance' },
  },
};

test('the page ranks the session as the public summary does', () => {
  // tests/test_landing_summary.py holds the server to the same `top`.
  assert.deepEqual(sessionShares(market).slice(0, 6).map(share => share.ticker), board.top);
});

test('a bond, an older session and a deal agreed outside the auction are not ranked', () => {
  const tickers = sessionShares(market).map(share => share.ticker);
  for (const ticker of ['BNDX', 'OLDD', 'NEGO']) assert.equal(tickers.includes(ticker), false, ticker);
});

test('each sector is led by its largest turnover of the same session', () => {
  assert.deepEqual(sectorLeaders(sessionShares(market)).map(share => [share.sector, share.ticker]),
    [['finance', 'UZNF'], ['manufacturing', 'UZMK'], ['telecom', 'UZTL']]);
  assert.deepEqual(sectorLeaders([]), []);
});

test('a session newer than every row has no leaders rather than old ones', () => {
  assert.deepEqual(sessionShares({ ...market, marketMeta: { trade_date: '20261216' } }), []);
  assert.deepEqual(sessionShares(null), []);
  assert.equal(summaryMarket(null), null);
});

test('during the next session the page keeps the last closed one, at its own prices', () => {
  // 21.12.2026, 15:35: uzse.uz's ticker strip overlaid a live price on every
  // share that traded, keeping the official quote. Today has no turnover yet, so
  // the page goes on summarising the session that has one — the reader's own
  // board takes this path too, not only the public summary.
  const keep = ['last_price', 'last_trade_date', 'close_price', 'close_date', 'volume', 'quantity', 'trade_count'];
  const live = board.stocks.map(row => (row.last_trade_date === '2026-12-15' ? {
    ...row, last_price: row.last_price * 1.01, last_trade_date: '2026-12-16', last_trade_only: true,
    close_price: row.last_price, close_date: row.last_trade_date, volume: null, quantity: null, trade_count: null,
    session_quote: Object.fromEntries(keep.map(key => [key, row[key] ?? null])),
  } : row));
  const before = sessionShares(market);
  const during = sessionShares({ ...market, marketRows: live });
  assert.deepEqual(during.map(share => share.ticker), before.map(share => share.ticker));
  assert.deepEqual(during.map(share => share.row.last_price), before.map(share => share.row.last_price));
  assert.equal(during.some(share => share.row.last_trade_only), false);
});

test('figures and dates read as each language writes them', () => {
  assert.equal(changeText(-0.1553, 'ru'), '−0,16%');
  assert.equal(changeText(1.2, 'uz'), '+1,20%');
  assert.equal(changeText(-0.001, 'ru'), '0,00%'); // no minus before a zero
  assert.equal(changeText(-2.69, 'en'), '−2.69%');
  assert.equal(changeText(null, 'ru'), '—');
  assert.equal(dayDigits('20261215'), '15.12.2026');
  assert.equal(dayWords('20261215', 'ru', true), '15 декабря 2026 года');
  assert.equal(dayWords('20261215', 'ru'), '15 декабря');
  assert.equal(dayWords('20261215', 'uz', true), '2026-yil 15-dekabr');
  // 20:30 UTC is already the next day in Tashkent.
  assert.equal(newsDay('2026-12-04T20:30:00Z', 'ru'), '5 декабря 2026');
  assert.equal(newsDay('', 'ru'), '');
});

test('the number of issuers agrees with its noun', () => {
  const ru = LANDING_COPY.ru.issuers;
  assert.deepEqual([81, 84, 85, 111, 112].map(n => ru(n)), ['На платформе 81 эмитент.', 'На платформе 84 эмитента.',
    'На платформе 85 эмитентов.', 'На платформе 111 эмитентов.', 'На платформе 112 эмитентов.']);
});

test('every language has every text', () => {
  const keys = Object.keys(LANDING_COPY.ru).sort();
  for (const lang of ['en', 'uz']) assert.deepEqual(Object.keys(LANDING_COPY[lang]).sort(), keys);
});
