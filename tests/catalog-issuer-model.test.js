// The issuer page only formats and words what the server computed
// (server/catalog/issuer_*.py, tested in tests/test_catalog_issuer_*.py).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DQROWS, availYears, company, dqText, kpiSize, labelGrid, money, nearIdx, nf, scaleForCurrency, selYear, signed, unitText } from '../frontend/src/features/catalog/issuer/model.js';
import { setLang, t, tn } from '../frontend/src/features/catalog/issuer/i18n.js';
import { DICT } from '../frontend/src/features/catalog/issuer/i18n-dict.js';

const DIR = 'frontend/src/features/catalog/issuer/';
const GRID = { keys: ['2020', '2021', '2022', '2023', '2024', '2025', 'asof:2026-09-30'], ytd: 6, months: 9, ytdDate: '2026-09-30' };

test('amounts: ≥100 whole, ≥10 one decimal, <10 two decimals, NBSP thousands, «−» minus', () => {
  setLang('ru');
  assert.equal(money(142434.17, 'bn'), '142');
  assert.equal(money(12615.4, 'bn'), '12,6');
  assert.equal(money(8704.7, 'bn'), '8,7');
  assert.equal(money(-1878.5, 'bn'), '−1,88');
  assert.equal(money(142434.17, 'th'), '142\u00a0434\u00a0170');
  assert.equal(money(null), '—');
  assert.equal(money(-0.004, 'mn'), '0', 'an amount that rounds to zero has no minus');
  assert.equal(money(-0.4, 'bn'), '0');
  assert.equal(nf(-3.551, 2), '−3,55');
  assert.equal(kpiSize('142\u00a0434\u00a0170'), 'lng');
  assert.equal(kpiSize('1\u00a0142\u00a0434\u00a0170'), 'xl');
  assert.equal(kpiSize('142\u00a0434'), '');
});

test('English numbers use the English separators; the unit names the currency', () => {
  setLang('en');
  try {
    assert.equal(money(12615.4, 'bn'), '12.6');
    assert.equal(money(142434.17, 'th'), '142,434,170');
    assert.equal(unitText('bn', 'USD'), 'bn $');
    assert.equal(unitText('mn', 'UZS'), 'mn UZS');
  } finally { setLang('ru'); }
  assert.equal(unitText('bn', 'UZS'), 'млрд сум');
  assert.equal(unitText('mn', 'USD'), 'млн $');
});

test('the server grid gets labels in the page language; the 9-month column is named by its months', () => {
  setLang('ru');
  assert.deepEqual(labelGrid(GRID).short.slice(-2), ['2025', '9 мес. 2026']);
  setLang('uz');
  try { assert.match(labelGrid(GRID).short[6], /9 .*2026/); } finally { setLang('ru'); }
});

test('selected year persists only when the issuer has it; else the nearest period with data, the later on a tie', () => {
  const co = company('X', { kind: 'industry', grid: GRID, lines: {}, avail: [0, 1, 3, 6], auto: 6 });
  assert.deepEqual(availYears(co), [0, 1, 3, 6]);
  assert.equal(selYear(co, 3), 3);
  assert.equal(selYear(co, 2), 6, 'a year the issuer lacks falls back to the server\'s default');
  assert.equal(selYear(co, null), 6);
  assert.equal(nearIdx(co, 2, i => [1, 3].includes(i)), 3);
});

test('every check the server can raise has words, with its amounts in the chosen unit', () => {
  setLang('ru');
  const py = readFileSync('server/catalog/issuer_model.py', 'utf8');
  const codes = new Set([...py.matchAll(/add\('\w+', '(\w+)', i, '(\w+)'/g)].map(m => m[2]));
  codes.add('assets_zero');
  for (const m of py.matchAll(/add\('\w+', '(\w+)', i,/g)) assert.ok(DQROWS.some(r => r[0] === m[1]), `row ${m[1]} is a table row`);
  assert.ok(codes.size >= 20, `the scan found the server's checks (${codes.size})`);
  const short = labelGrid(GRID).short;
  for (const code of codes) {
    const text = dqText({ code, y: 5, args: { assets: 1000, sides: 990, pct: 1.01, times: 12, parts: 5, total: 7, noncurrent: 1200, sections: 900, computed: 10, filed: 12 } }, short, 'bn', 'млрд сум');
    assert.notEqual(text, code, `${code} has a sentence`);
    assert.doesNotMatch(text, /\{\w+\}|undefined|NaN/, `${code}: ${text}`);
  }
  assert.equal(dqText({ code: 'balance_gap', y: 5, args: { assets: 142434.17, sides: 12615.4, pct: 1.5 } }, short, 'bn', 'млрд сум'),
    'Активы 142, капитал + обязательства 12,6 млрд сум — разница 1,5%');
  assert.equal(dqText({ code: 'bank_balance_gap', y: 5, args: { assets: 0, sides: 12615.4, pct: null } }, short, 'bn', 'млрд сум'),
    'Активы 0, обязательства + капитал 12,6 млрд сум', 'zero assets: no made-up percentage');
});

/** Every Russian text the page passes through t(). */
function pageTexts() {
  const keys = new Set(), plurals = new Set();
  for (const f of readdirSync(DIR).filter(n => /\.jsx?$/.test(n) && !n.startsWith('i18n'))) {
    const src = readFileSync(DIR + f, 'utf8');
    for (const m of src.matchAll(/\btn\([^,]+,\s*'([^']*)',\s*'([^']*)',\s*'([^']*)'\)/g)) plurals.add(`${m[1]}|${m[2]}|${m[3]}`);
    for (const m of src.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)) keys.add(m[1]);
  }
  return { keys, plurals };
}

test('every text of the page has an Uzbek and an English form with the same placeholders', () => {
  const { keys, plurals } = pageTexts();
  const holes = s => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
  const missing = [];
  for (const k of keys) {
    const e = DICT[k];
    if (!e || !e[0] || !e[1]) { missing.push(k); continue; }
    assert.equal(holes(e[0]), holes(k), `uz placeholders of «${k}»`);
    assert.equal(holes(e[1]), holes(k), `en placeholders of «${k}»`);
  }
  for (const p of plurals) if (!DICT[p]) missing.push(p);
  assert.deepEqual(missing, [], 'texts without a translation');
  assert.ok(keys.size > 300, `the scan found the page texts (${keys.size})`);
});

test('texts the tables and the server hand to t() are translated too', () => {
  const view = readFileSync('server/catalog/issuer_view.py', 'utf8');
  const server = [...view.matchAll(/'([^'\n]*[А-Яа-яЁё][^'\n]*)'/g)].map(m => m[1]);
  const model = readFileSync(DIR + 'model.js', 'utf8');
  const tables = [...model.matchAll(/'([^'\n]*[А-Яа-яЁё][^'\n]*)'/g)].map(m => m[1]);
  const missing = [...new Set([...server, ...tables])].filter(k => !DICT[k]);
  assert.deepEqual(missing, []);
});

test('t fills values; unknown text and Russian stay Russian; counted nouns agree with the number', () => {
  setLang('ru');
  assert.equal(t('Нет отчёта за {y}', { y: '2024' }), 'Нет отчёта за 2024');
  assert.equal(tn(1, 'отчёт', 'отчёта', 'отчётов'), 'отчёт');
  assert.equal(tn(3, 'отчёт', 'отчёта', 'отчётов'), 'отчёта');
  assert.equal(tn(11, 'отчёт', 'отчёта', 'отчётов'), 'отчётов');
  setLang('en');
  try {
    assert.equal(t('не такой текст на странице'), 'не такой текст на странице');
    assert.equal(t('Нет отчёта за {y}', { y: '2024' }), DICT['Нет отчёта за {y}'][1].replace('{y}', '2024'));
    const [sg, pl] = DICT['отчёт|отчёта|отчётов'][1].split('|');
    assert.equal(tn(1, 'отчёт', 'отчёта', 'отчётов'), sg);
    assert.equal(tn(5, 'отчёт', 'отчёта', 'отчётов'), pl);
  } finally { setLang('ru'); }
});

test('switching to dollars moves the scale one step so ABKZ revenue stays readable', () => {
  setLang('ru');
  // ABKZ 9-month revenue: 113 bn sum ≈ 9.4 mn $ at 12 023 sum per dollar.
  const usd = 113000 / 12023;
  assert.equal(money(usd, 'bn'), '0,01', 'in billions of dollars the figure is lost');
  assert.equal(scaleForCurrency('bn', 'UZS', 'USD'), 'mn');
  assert.equal(money(usd, scaleForCurrency('bn', 'UZS', 'USD')), '9,4');
  assert.equal(scaleForCurrency('mn', 'USD', 'UZS'), 'bn');
  assert.equal(scaleForCurrency('th', 'UZS', 'USD'), 'th');
  assert.equal(scaleForCurrency('bn', 'USD', 'USD'), 'bn');
});

test('a change that rounds to zero prints no sign (HMKB cash share moved −0.3 p.p.)', () => {
  assert.equal(signed(-0.3, '0'), '0');
  assert.equal(signed(0.004, '0,00'), '0,00');
  assert.equal(signed(2.4, '2'), '+2');
  assert.equal(signed(-5.2, '5'), '−5');
  assert.equal(signed(-5.2, '−5,2'), '−5,2', 'an already signed amount is not doubled');
  assert.equal(signed(0, '0'), '0');
});
