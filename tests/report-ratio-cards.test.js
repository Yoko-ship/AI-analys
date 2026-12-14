import test from 'node:test';
import assert from 'node:assert/strict';
import { cbuComparison, nplCard, latestQuoteDate, ratioView, RATIO_VIEW_KEY, splitRatioName, peerComparison, ratioSentence, MIN_PEERS } from '../frontend/src/lib/reportRatioCards.js';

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

// RV screener rows for banks, 2026Q3 interim, as /api/terminal/screener?rv=true serves them.
const bankRow = (ticker, extra) => ({ticker, kind:'bank', standard:'NSBU', scope:'separate', period:'2026Q3', ...extra});
const banks = [
  bankRow('BRBN', {pe:10.7, pb:0.71, roe:6.4, roa:0.87, de:null}),
  bankRow('SQBN', {pe:16.5, pb:1.8, roe:14, roa:2.1}),
  bankRow('HMKB', {pe:12, pb:1.2, roe:18, roa:3.2}),
  bankRow('KVTS', {pe:20, pb:2.4, roe:10, roa:1.5}),
  bankRow('UZMT', {pe:-3, pb:0.5, roe:-4, roa:-0.5}),
  // Another period or kind never enters the median.
  {...bankRow('OLDB', {pe:1, pb:0.1, roe:99}), period:'2025'},
  {...bankRow('INSR', {pe:1, pb:0.1, roe:99}), kind:'insurance'},
];

test('peers are the same kind and period; the median excludes the company itself', () => {
  const pb = peerComparison('price_to_book', banks, 'brbn');
  assert.deepEqual({median:pb.median, count:pb.count, company:pb.company, period:pb.period}, {median:1.5, count:4, company:0.71, period:'2026Q3'});
  // Cheaper than peers is the good side for a price multiple, never "bad" when pricier.
  assert.equal(pb.direction, 'below'); assert.equal(pb.better, true); assert.equal(pb.tone, 'good'); assert.equal(pb.cheap, true);
  const pricey = peerComparison('price_to_book', banks.map(r => r.ticker === 'BRBN' ? {...r, pb:9} : r), 'BRBN');
  assert.equal(pricey.better, false); assert.equal(pricey.tone, 'warn');
});

test('loss-making peers do not enter a P/E median, and a loss-making company gets no verdict', () => {
  const pe = peerComparison('issuer_pe_ttm', banks, 'BRBN');
  assert.equal(pe.count, 3); assert.equal(pe.median, 16.5);
  assert.equal(peerComparison('issuer_pe_ttm', banks, 'UZMT'), null);
});

test('return below the median reads weak, under half of it bad, near it reads in line', () => {
  const roe = peerComparison('roe', banks, 'BRBN');
  assert.equal(roe.median, 12); assert.equal(roe.count, 4);
  assert.equal(roe.better, false); assert.equal(roe.tone, 'warn');
  const half = peerComparison('roe', banks.map(r => r.ticker === 'BRBN' ? {...r, roe:5} : r), 'BRBN');
  assert.equal(half.tone, 'bad');
  const near = peerComparison('roe', banks.map(r => r.ticker === 'BRBN' ? {...r, roe:12.4} : r), 'BRBN');
  assert.equal(near.direction, 'equal'); assert.equal(near.tone, 'neutral');
  const better = peerComparison('roe', banks.map(r => r.ticker === 'BRBN' ? {...r, roe:15} : r), 'BRBN');
  assert.equal(better.tone, 'good');
});

test(`no verdict without ${MIN_PEERS} peers, a company value, or a mapped metric`, () => {
  assert.equal(peerComparison('roe', banks.slice(0, 3), 'BRBN'), null);
  assert.equal(peerComparison('de', banks, 'BRBN'), null);
  assert.equal(peerComparison('ebit', banks, 'BRBN'), null);
  assert.equal(peerComparison('roe', banks, 'NONE'), null);
  assert.equal(peerComparison('roe', null, 'BRBN'), null);
});

// Industrial RV rows, 2024 annual, with the filing ratios the screener restates.
const plantRow = (ticker, extra) => ({ticker, kind:'industry', standard:'NSBU', scope:'separate', period:'2024', ...extra});
const plants = [
  plantRow('UZMK', {operating_margin:9.9, gross_margin:18.7, gross_markup:23}),
  plantRow('KVTS', {operating_margin:6, gross_margin:25, gross_markup:33}),
  plantRow('QZSM', {operating_margin:4, gross_margin:30, gross_markup:43}),
  plantRow('URTS', {operating_margin:-2, gross_margin:24, gross_markup:32}),
  plantRow('SAMB', {operating_margin:5, gross_margin:null, gross_markup:null}),
];

test('operating and gross margins compare with peers; a loss-making peer stays in a margin median', () => {
  const op = peerComparison('operating_margin', plants, 'UZMK');
  assert.deepEqual({median:op.median, count:op.count, better:op.better, unit:op.unit}, {median:4.5, count:4, better:true, unit:'percent'});
  const gross = peerComparison('P5', plants, 'UZMK');
  assert.equal(gross.count, 3); assert.equal(gross.median, 25); assert.equal(gross.better, false);
  assert.equal(peerComparison('P6', plants, 'UZMK').median, 33);
  // A company without a cost-of-sales line gets no gross verdict.
  assert.equal(peerComparison('P5', plants, 'SAMB'), null);
});

test('bank balance-sheet and cost ratios read lower-is-better where the risk is', () => {
  const rows = banks.map((r, i) => ({...r, equity_to_assets:[12, 18, 14, 16, 10, 1, 1][i],
    loans_to_deposits:[1.6, 1.1, 1.2, 1.3, 1.0, 9, 9][i], cost_to_income:[60, 40, 45, 50, 55, 1, 1][i]}));
  assert.equal(peerComparison('equity_to_assets', rows, 'BRBN').better, false);
  const ltd = peerComparison('loans_to_deposits', rows, 'BRBN');
  assert.equal(ltd.median, 1.15); assert.equal(ltd.better, false); assert.equal(ltd.unit, 'ratio');
  const cir = peerComparison('cost_to_income', rows, 'BRBN');
  assert.equal(cir.median, 47.5); assert.equal(cir.better, false);
  assert.equal(peerComparison('cir', rows, 'BRBN').median, 47.5);
});

test('the plain sentence restates the figure and nothing more', () => {
  const r = (metric_code, value, extra) => ({metric_code, value, ...extra});
  assert.equal(ratioSentence(r('issuer_pe_ttm', 10.7), 'ru'), 'Если прибыль не изменится, цена акции окупится за 10,7 года.');
  assert.equal(ratioSentence(r('issuer_pe_ttm', 5), 'ru'), 'Если прибыль не изменится, цена акции окупится за 5 лет.');
  assert.equal(ratioSentence(r('issuer_pe_ttm', -2), 'ru'), null);
  assert.equal(ratioSentence(r('price_to_book', 0.7642), 'ru'), 'За 100 сум собственного капитала на бирже платят 76 сум.');
  assert.equal(ratioSentence(r('roe', 6.40311), 'ru'), 'На каждые 100 сум капитала акционеров — 6,4 сум прибыли в год.');
  assert.equal(ratioSentence(r('roa', -1.5), 'en'), 'UZS 1.5 of yearly loss per UZS 100 of assets.');
  assert.equal(ratioSentence(r('cost_to_income', 78.93), 'ru'), 'Из каждых 100 сум дохода 78,93 уходит на операционные расходы.');
  assert.equal(ratioSentence(r('ebit', 8607795), 'ru'), null);
  assert.equal(ratioSentence(r('roe', null), 'ru'), null);
  assert.equal(ratioSentence(r('roe', 6.4, {est:{value:6.4}}), 'ru'), null);
});

test('only the same definition is compared: run-rate P/E and loans-only leverage get no peer verdict', () => {
  assert.ok(peerComparison('issuer_pe_ttm', banks, 'BRBN'));
  assert.equal(peerComparison('pe_annualized', banks, 'BRBN'), null);
  const industry = banks.map(r => ({...r, kind:'industry', de:1.5}));
  assert.equal(peerComparison('interest_debt_to_equity', industry, 'BRBN'), null);
  // D/E counts all liabilities, exactly like the screener's `de`; less is better.
  const rows = industry.map((r, i) => ({...r, de:[4, 1, 1.5, 2, 1, 9, 9][i]}));
  const de = peerComparison('liabilities_to_equity', rows, 'BRBN');
  assert.equal(de.company, 4); assert.equal(de.better, false); assert.equal(de.unit, 'ratio');
});

test('leverage sentences name what is counted, and no loans is said in words', () => {
  const r = (metric_code, value) => ({metric_code, value});
  assert.equal(ratioSentence(r('liabilities_to_equity', 0.2827), 'ru'), 'На 1 сум собственного капитала приходится 0,28 сум обязательств.');
  assert.equal(ratioSentence(r('interest_debt_to_equity', 0.5), 'ru'), 'На 1 сум капитала — 0,5 сум кредитов и займов.');
  assert.equal(ratioSentence(r('interest_debt_to_equity', 0), 'ru'), 'В отчёте нет ни банковских кредитов, ни займов.');
  assert.equal(ratioSentence(r('interest_debt_to_equity', 0.0000246), 'ru'), 'На 1 сум капитала — меньше 0,01 сум кредитов и займов.');
  assert.equal(ratioSentence(r('interest_debt_to_equity', null), 'ru'), null);
});
