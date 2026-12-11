import test from 'node:test';
import assert from 'node:assert/strict';
import { cbuComparison, nplCard, latestQuoteDate, ratioView, RATIO_VIEW_KEY, splitRatioName } from '../frontend/src/lib/reportRatioCards.js';

// CBU data for BRBN and the banking sector on 01.11.2026, as served by
// /api/terminal/issuer/BRBN/analytics (cbu and sector).
const SRC = 'https://cbu.uz/main.xlsx', NPL_SRC = 'https://cbu.uz/npl.xlsx';
const cbu = {
  main: {date:'2026-11-01', source_url:SRC, assets_bn:41960.6007527896, equity_bn:5608.341344203291,
    loans_bn:27054.801775198634, deposits_bn:16285.667457580561},
  npl: {date:'2026-11-01', source_url:NPL_SRC, npl_pct:5.8037540731102695, npl_bn:1570.19416, npl_rank:28, rank_population:35},
};
const sector = {
  main: {date:'2026-11-01', source_url:SRC, assets_bn:1070631.0429529347, equity_bn:154743.51669374097,
    loans_bn:672058.8423778391, deposits_bn:513801.6645052854},
  npl: {date:'2026-11-01', source_url:NPL_SRC, npl_pct:3.9296957951714706},
};
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.01, `${actual} ≈ ${expected}`);

test('capital to assets is compared CBU to CBU on the same date', () => {
  const c = cbuComparison('equity_to_assets', cbu, sector);
  near(c.bank, 13.37); near(c.sector, 14.45);
  assert.equal(c.direction, 'below');
  assert.equal(c.tone, 'warn');
  assert.equal(c.date, '2026-11-01');
  assert.equal(c.sourceUrl, SRC);
  assert.equal(c.unit, 'percent');
});

test('loans to deposits above the sector is flagged, below it is not', () => {
  const c = cbuComparison('loans_to_deposits', cbu, sector);
  near(c.bank, 1.66); near(c.sector, 1.31);
  assert.equal(c.direction, 'above');
  assert.equal(c.tone, 'warn');
  assert.equal(c.unit, 'ratio');
  const low = cbuComparison('loans_to_deposits', {main:{...cbu.main, loans_bn:10000}}, sector);
  assert.equal(low.direction, 'below');
  assert.equal(low.tone, 'good');
});

test('no benchmark is invented for metrics without a sourced sector figure', () => {
  for (const code of ['roe', 'roa', 'nim', 'cost_to_income', 'price_to_book', 'issuer_pe_ttm', 'eps_basic',
    'liquid_to_deposits', 'loan_reserve_coverage', 'provisions_to_net_interest_income', 'cost_of_risk']) {
    assert.equal(cbuComparison(code, cbu, sector), null, code);
  }
});

test('a comparison needs both sides and a date', () => {
  assert.equal(cbuComparison('equity_to_assets', cbu, {}), null);
  assert.equal(cbuComparison('equity_to_assets', {}, sector), null);
  assert.equal(cbuComparison('equity_to_assets', undefined, undefined), null);
  assert.equal(cbuComparison('equity_to_assets', {main:{...cbu.main, date:null}}, sector), null);
  assert.equal(cbuComparison('equity_to_assets', {main:{...cbu.main, assets_bn:0}}, sector), null);
  // Bank and sector observed on different dates are not compared.
  assert.equal(cbuComparison('equity_to_assets', cbu, {main:{...sector.main, date:'2026-10-01'}}), null);
});

test('the NPL card comes from CBU with the sector, rank, date and source', () => {
  const n = nplCard(cbu, sector);
  near(n.value, 5.80); near(n.sector, 3.93);
  assert.equal(n.direction, 'above');
  assert.equal(n.tone, 'bad');
  assert.equal(n.date, '2026-11-01');
  assert.equal(n.sourceUrl, NPL_SRC);
  near(n.amountBn, 1570.19);
  assert.deepEqual([n.rank, n.population], [28, 35]);
  assert.equal(nplCard({npl:{...cbu.npl, npl_pct:null}}, sector), null);
  assert.equal(nplCard(undefined, sector), null);
  // Without a sector figure the card still shows the bank's NPL, with no chip.
  const alone = nplCard(cbu, {});
  near(alone.value, 5.80);
  assert.equal(alone.sector, null);
  assert.equal(alone.direction, null);
});

test('the footer quote date is the newest quote among the rows', () => {
  assert.equal(latestQuoteDate([{market_as_of:'2026-12-07'}, {market_as_of:'2026-12-10'}, {}]), '2026-12-10');
  assert.equal(latestQuoteDate([{estimate:{market_as_of:'2026-09-11'}}]), '2026-09-11');
  assert.equal(latestQuoteDate([{value:1}]), null);
});

test('cards are the default view and a saved table choice is kept', () => {
  const store = data => ({getItem: key => data[key] ?? null});
  assert.equal(ratioView(store({})), 'cards');
  assert.equal(ratioView(store({[RATIO_VIEW_KEY]:'table'})), 'table');
  assert.equal(ratioView(store({[RATIO_VIEW_KEY]:'bogus'})), 'cards');
  assert.equal(ratioView({getItem(){ throw new Error('blocked'); }}), 'cards');
});

test('a short code in brackets moves under the card title; a bracketed phrase stays', () => {
  for (const [name, title, code] of [
    ['Рентабельность капитала (ROE)', 'Рентабельность капитала', 'ROE'],
    ['Базовая прибыль на акцию (EPS)', 'Базовая прибыль на акцию', 'EPS'],
    ['Долг / капитал (D/E)', 'Долг / капитал', 'D/E'],
    ['Доходность активов на конец периода (P1)', 'Доходность активов на конец периода', 'P1'],
    ['Forward P/E (FY1)', 'Forward P/E', 'FY1'],
    ['P/BV', 'P/BV', null],
    ['Балансовая стоимость на акцию, сум', 'Балансовая стоимость на акцию, сум', null],
    ['Прибыль (на конец периода)', 'Прибыль (на конец периода)', null],
    ['Выручка (млн)', 'Выручка (млн)', null],
    ['', '', null],
  ]) assert.deepEqual(splitRatioName(name), {title, code}, name);
  assert.deepEqual(splitRatioName(null), {title: '', code: null});
});
