// The issuer page only formats and words what the server computed
// (server/catalog/issuer_*.py, tested in tests/test_catalog_issuer_*.py).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { BANK_RVSETS, MONEY_KEYS, RVSETS, perShare, auditText, availYears, issuerText, balanceWhy, BANK_ROWS, bankValue, company, DQROWS, dqText, kpiSize, labelGrid, money, nearIdx, nf, qualitySummary, scaleForCurrency, selYear, signed, unitText, plIdx, withheldNote, withheldText, reportsText, stampText } from '../frontend/src/features/catalog/issuer/model.js';
import { whyMissing, whyNoLine } from '../frontend/src/features/catalog/issuer/reasons.js';
import { coefCell, yearCell } from '../frontend/src/features/catalog/issuer/coefficients.js';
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

test('a per-share amount below a tenth keeps its first digits instead of printing nought', () => {
  assert.equal(perShare(11.44688), '11,45');
  assert.equal(perShare(0.00095391), '0,00095');
  assert.equal(perShare(-0.0123), '−0,012');
  assert.equal(perShare(0), '0');
  assert.equal(perShare(null), '—');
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
  const codes = new Set([...py.matchAll(/add\('\w+', '(\w+)', \w+, '(\w+)'/g)].map(m => m[2]));
  codes.add('assets_zero');
  for (const m of py.matchAll(/add\('\w+', '(\w+)', \w+,/g)) assert.ok(DQROWS.some(r => r[0] === m[1]), `row ${m[1]} is a table row`);
  // The issuer's own report errors (server/catalog/filing_checks.py), row «filing».
  const filing = readFileSync('server/catalog/filing_checks.py', 'utf8');
  for (const m of filing.matchAll(/_finding\('(\w+)'/g)) codes.add(m[1]);
  assert.ok(DQROWS.some(r => r[0] === 'filing') && codes.has('filing_sum') && codes.has('line_zero_gap'), 'new checks are scanned');
  assert.ok(codes.size >= 20, `the scan found the server's checks (${codes.size})`);
  const short = labelGrid(GRID).short;
  for (const code of codes) {
    const text = dqText({ code, y: 5, args: { assets: 1000, sides: 990, pct: 1.01, times: 12, parts: code.startsWith('filing') ? ['1', '-2'] : 5, total: 7, noncurrent: 1200, sections: 900, computed: 10, filed: 12, diff: 2, form: 'F1', col: 'current', line: code === 'line_zero_gap' ? 'TS' : '400', header: '7', header_value: 9, reserve: 1, reserve_line: '7в', gross_lines: ['7а'], before: 3, after: 4 } }, short, 'bn', 'млрд сум');
    assert.notEqual(text, code, `${code} has a sentence`);
    assert.doesNotMatch(text, /\{\w+\}|undefined|NaN/, `${code}: ${text}`);
  }
  assert.equal(dqText({ code: 'balance_gap', y: 5, args: { assets: 142434.17, sides: 12615.4, pct: 1.5 } }, short, 'bn', 'млрд сум'),
    'Активы 142, капитал + обязательства 12,6 млрд сум — разница 1,5%');
  assert.equal(dqText({ code: 'bank_balance_gap', y: 5, args: { assets: 0, sides: 12615.4, pct: null } }, short, 'bn', 'млрд сум'),
    'Активы 0, обязательства + капитал 12,6 млрд сум', 'zero assets: no made-up percentage');
});

test('an error in the issuer\'s own report names the form, the line and both amounts', () => {
  setLang('ru');
  const short = labelGrid(GRID).short;
  // Trastbank, 9 months 2026 (problem report §6).
  const sum = { code: 'filing_sum', y: 5, args: { form: 'BANK_BS', col: 'current', line: '14', parts: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13'], filed: 22965179.655, computed: 23126945.341, diff: -161765.686 } };
  assert.equal(dqText(sum, short, 'bn', 'млрд сум'),
    'Баланс банка, стр. 14: в отчёте 22\u00a0965, а сумма строк 1 + 2 + 3 + 4 + 5 + 6 + 7 + 8 + 9 + 10 + 11 + 12 + 13 — 23\u00a0127 млрд сум (разница −162)');
  assert.equal(dqText({ code: 'filing_sum', y: 5, args: { form: 'F2', col: 'previous', line: '030', parts: ['010', '-020'], filed: -12.05, computed: 12.05, diff: -24.1 } }, short, 'mn', 'млн сум'),
    'Форма 2 (финансовые результаты), стр. 030: в отчёте −12,1, а сумма строк 010 − 020 — 12,1 млн сум (разница −24,1) (графа «на начало периода»)');
  assert.equal(dqText({ code: 'filing_reserve_added', y: 5, args: { form: 'BANK_BS', col: 'current', line: '5в', reserve: 663.408, filed: 619088.408, computed: 617761.592 } }, short, 'bn', 'млрд сум'),
    'Баланс банка, стр. 5в: резерв 0,66 прибавлен к брутто, а не вычтен — в отчёте 619, должно быть 618 млрд сум');
  assert.equal(dqText({ code: 'line_zero_gap', y: 5, args: { line: 'TS', before: 1159794, after: 1610148 } }, short, 'bn', 'млрд сум'),
    'Ценные бумаги (стр. 4а): 0 между 1\u00a0160 и 1\u00a0610 млрд сум в соседних периодах — сумма, похоже, записана в другую строку');
  assert.equal(dqText({ code: 'line_zero_gap', y: 5, args: { line: 'NL', before: 6418511, after: null } }, short, 'bn', 'млрд сум'),
    'Кредиты, чистые: 0, а в соседнем отчёте 6\u00a0419 млрд сум — сумма, похоже, записана в другую строку');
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
  const hints = /const HINT = .*/.exec(readFileSync(DIR + 'CompareTabs.jsx', 'utf8'))[0];
  const model = [...['model.js', 'reasons.js', 'coefficients.js'].map(f => readFileSync(DIR + f, 'utf8')), hints].join('\n');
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

test('the Quality summary counts only what it can place in a column of the table, so a stale audit run cannot contradict it', () => {
  setLang('ru');
  const grid = labelGrid(GRID);
  // OCBK as the review found it: the stored run still says 2025 is 90% apart
  // (since restated and balanced) and 9 months 7.1%; the table reads the
  // nine-month totals as refuted, line 30 holding the period's profit. GRBK's
  // stored SRC-03 («у показателей за 6 мес. 2022 …») and BIOK's FIN-07 name no
  // column of the table: they are neither counted nor listed.
  const refuted = { lvl: 'block', row: 'bal', y: 6, code: 'balance_refuted', args: { assets: 14620710.9, liabilities: 13322924.7, equity: 266359.7, sides: 13589284.5, pct: 7.05, lines: ['14', '25', '30'], refuted: ['14', '25', '30'], equity_is_profit: true } };
  const co = { grid, dq: [0, 1, 2, 3].map(y => ({ lvl: 'info', row: 'have', y, code: 'no_report', args: {} })).concat([refuted]),
    audit: [{ rule: 'FIN-01', lvl: 'block', y: 6, args: {} }],
    bs: { periods: [null, null, null, null, { a: 1 }, { a: 1 }, null] }, g: () => null };
  const fin01 = (period, label, pct) => ({ rule_code: 'FIN-01', metric: `balance:${period}`, message: '', input: { period, label, gap_pct: pct } });
  const badge = { blocking: 5, warnings: 1, metrics_withheld: ['pb', 'bvps'], reasons: ['у показателей за 6 мес. 2022 (выручка) нет ссылки на исходный отчёт'],
    blocking_findings: [fin01('2025A', '2025', 90.2), fin01('2026Q3', '9 мес. 2026', 7.1), fin01('2018A', '2018', 1.8),
      { rule_code: 'SRC-03', metric: 'report_id', message: 'у показателей за 6 мес. 2022 (выручка) нет ссылки на исходный отчёт', input: {} },
      { rule_code: 'FIN-07', metric: 'revenue', message: 'накопительный период больше годового', input: { months: 9 } }] };
  const s = qualitySummary(badge, co, grid);
  assert.equal(s.blocking, 1);
  assert.equal(s.blockList.length, s.blocking, 'every counted error is listed');
  assert.deepEqual(s.blockList.map(b => [b.rule, b.p, b.text]), [['FIN-01', '9 мес. 2026', 'баланс не сходится: разница 7,1%, в строке капитала — прибыль периода']]);
  // What the page withholds, by period, and the board's fields.
  assert.deepEqual(s.hiddenBal, ['баланс за 9 мес. 2026 (показан 2025)']);
  assert.deepEqual(s.fields, ['pb', 'bvps']);
  // The tabs' «показан …» line says which case it is.
  assert.equal(balanceWhy(co, 6), 'баланс не сходится: разница 7,1%, в строке капитала — прибыль периода');
  assert.equal(balanceWhy(co, 2), 'отчёта нет');
  assert.equal(dqText(refuted, grid.short, 'bn', 'млрд сум'),
    'Баланс не показан: в отчёте активы 14\u00a0621 (стр. 14), обязательства 13\u00a0323 (стр. 25) + капитал 266 (стр. 30) = 13\u00a0589 млрд сум — разница 7,1%. В строке капитала записана чистая прибыль периода.');
});

test('every rule the summary can count has its period and its words in each language', () => {
  const audit = [{ rule: 'FIN-01', lvl: 'block', y: 5, args: {} },
    { rule: 'FIN-03', lvl: 'block', y: 6, args: { revenue: 1000, months: 9, scaled: 1333.3, annual_revenue: 100, limit: 5 } },
    { rule: 'FIN-04', lvl: 'block', y: 4, args: { revenue: 657.935, gross_profit: 700 } },
    { rule: 'FIN-07', lvl: 'block', y: 6, args: { revenue: 160000, annual_revenue: 147678.236, months: 9 } },
    { rule: 'FIN-20', lvl: 'block', y: 3, args: { revenue: -3 } },
    { rule: 'FIN-05', lvl: 'warn', y: 2, args: { gross_profit: 4.1053, net_income: 12.4585 } }];
  const gap = { lvl: 'block', row: 'bal', y: 5, code: 'balance_gap', args: { assets: 100, sides: 140, pct: 40 } };
  const co = { grid: labelGrid(GRID), dq: [gap], audit, bs: { periods: [] }, g: () => null };
  for (const lang of ['ru', 'uz', 'en']) {
    setLang(lang);
    try {
      const grid = labelGrid(GRID), s = qualitySummary({ blocking: 0, warnings: 0 }, { ...co, grid }, grid);
      assert.deepEqual([s.blocking, s.warnings], [5, 1]);
      assert.deepEqual(s.blockList.map(b => b.p), [5, 6, 4, 6, 3].map(y => grid.short[y]));
      for (const w of [...s.blockList, ...s.warnList]) {
        assert.ok(w.text && !w.text.includes('{'), `${lang} ${w.rule}: ${w.text}`);
        if (lang !== 'ru') assert.doesNotMatch(w.p + w.text, /[А-Яа-яЁё]/, `${lang} ${w.rule}: ${w.p} ${w.text}`);
      }
    } finally { setLang('ru'); }
  }
  setLang('ru');
  const s = qualitySummary({}, co, labelGrid(GRID));
  assert.deepEqual(s.blockList.slice(1).map(b => b.text), [
    'выручка за 9 мес. в пересчёте на год 1\u00a0333 млн сум расходится с годовой 100 млн сум больше чем в 5 раз',
    'валовая прибыль 700 млн сум больше выручки 658 млн сум',
    'выручка с начала года 160\u00a0000 млн сум больше годовой 147\u00a0678 млн сум',
    'выручка отрицательна: −3 млн сум']);
});

test('a balance the company page settled from the next opening is shown and said so, not hidden', () => {
  // BIOK 2024: the annual report repeats 2023's assets (94 799 m); the 2025
  // reports open with 137 386 m, which the company page takes.
  const note = { lvl: 'info', row: 'bal', y: 4, code: 'balance_from_next_opening', src: 'site', args: { filed: 94799.303, assets: 137385.868, periods: ['2025Q1', '2025Q3'] } };
  const co = { grid: labelGrid(GRID), dq: [0, 1, 2, 3].map(y => ({ lvl: 'info', row: 'have', y, code: 'no_report', args: {} })).concat([note]),
    audit: [], bs: { periods: [null, null, null, null, { a: 1 }, { a: 1 }, { a: 1 }] }, g: () => null };
  setLang('ru');
  const grid = labelGrid(GRID), s = qualitySummary({}, co, grid);
  assert.deepEqual([s.blocking, s.hiddenBal], [0, []]);
  assert.deepEqual(s.settled, ['баланс за 2024 — по входящему остатку отчётов за 3 мес. 2025, 9 мес. 2025']);
  assert.equal(dqText(note, grid.short, 'mn', 'млн сум'),
    'Итог активов за 2024 взят из входящего остатка отчётов за 3 мес. 2025, 9 мес. 2025: 137\u00a0386 млн сум — столько же, сколько обязательства и капитал; в отчёте за 2024 записано 94\u00a0799 млн сум');
  for (const lang of ['uz', 'en']) {
    setLang(lang);
    try {
      const g = labelGrid(GRID), t2 = qualitySummary({}, { ...co, grid: g }, g);
      assert.doesNotMatch(t2.settled.join(' ') + dqText(note, g.short, 'mn', unitText('mn', 'UZS')), /[А-Яа-яЁё]/, lang);
    } finally { setLang('ru'); }
  }
});

test('the Quality summary counts and lists the warnings of the table\'s own periods, not the stored run\'s', () => {
  // HMKB as the review found it: the stored run counted three warnings (FIN-08
  // on a 2024 report the feed still held, FIN-13, MUL-11) and listed none. The
  // summary now counts what the auditor's rules find on the page's own lines,
  // each with its period as the table names it, in the page's language.
  const grid = labelGrid(GRID);
  const audit = [{ rule: 'FIN-05', lvl: 'warn', y: 2, args: { gross_profit: 4.1053, net_income: 12.4585 } },
    { rule: 'FIN-08', lvl: 'warn', y: 6, args: { age_months: 21, limit: 18 } },
    { rule: 'FIN-09', lvl: 'warn', y: 6, args: { first: '2020' } }];
  const co = { grid, dq: [], audit, bs: { periods: [] }, g: () => null };
  const badge = { blocking: 0, warnings: 3, blocking_findings: [], metrics_withheld: [] };
  for (const lang of ['ru', 'uz', 'en']) {
    setLang(lang);
    try {
      const s = qualitySummary(badge, co, labelGrid(GRID));
      // FIN-08 and FIN-09 judge the issuer, not a column: never counted in one.
      assert.equal(s.warnings, 1);
      assert.equal(s.warnList.length, s.warnings, 'every counted warning is listed');
      assert.deepEqual(s.warnList.map(w => w.p), [labelGrid(GRID).short[2]]);
      for (const w of s.warnList) {
        assert.ok(w.text && !w.text.includes('{'), `${lang}: ${w.text}`);
        if (lang !== 'ru') assert.doesNotMatch(w.p + w.text, /[А-Яа-яЁё]/, `${lang} has no Russian: ${w.p} ${w.text}`);
      }
    } finally { setLang('ru'); }
  }
  assert.equal(auditText(audit[0], 'mn', 'UZS'), 'чистая прибыль 12,5 млн сум больше валовой прибыли 4,11 млн сум');
  // On a page in billions, amounts that would round to 0 there are said in millions.
  assert.equal(auditText(audit[0], 'bn', 'UZS'), 'чистая прибыль 12,5 млн сум больше валовой прибыли 4,11 млн сум');
  assert.equal(auditText({ rule: 'FIN-05', args: { gross_profit: 1200.5, net_income: 3601.5 } }, 'bn', 'UZS'), 'чистая прибыль 3,6 млрд сум больше валовой прибыли 1,2 млрд сум');
  // A rule the page cannot word or place is neither counted nor listed.
  const odd = qualitySummary(badge, { ...co, audit: [...audit, { rule: 'MUL-11', lvl: 'warn', y: 6, args: {} }, { rule: 'FIN-05', lvl: 'warn', y: 9, args: {} }] }, grid);
  assert.equal(odd.warnings, 1);
  // Without the page's statement there is nothing of the table to count.
  assert.equal(qualitySummary(badge, { ...co, audit: undefined }, grid).warnings, 0);
});

test('a stale report or a filing with no annual one is said of the issuer, outside the counts', () => {
  // UTGA: the latest report is for three months of 2025, 21 months old. It was
  // counted as a warning of a column and the registry gave it no reason.
  const auditIssuer = [{ rule: 'FIN-08', args: { period: '2025Q1', age_months: 21, limit: 18 } },
    { rule: 'FIN-09', args: { period: '2026Q3', first: '2026Q1' } }];
  const co = company('UTGA', { kind: 'industry', grid: GRID, audit: [], auditIssuer });
  assert.deepEqual(co.auditIssuer, auditIssuer);
  setLang('ru');
  const grid = labelGrid(GRID), s = qualitySummary({}, co, grid);
  assert.deepEqual([s.blocking, s.warnings, s.warnList], [0, 0, []]);
  assert.deepEqual(s.issuer, [
    'последний отчёт — за 3 мес. 2025: с конца периода прошло 21 мес., допустимо 18; новее отчёта нет',
    'годового отчёта нет ни за один год с 3 мес. 2026 — только промежуточные']);
  assert.deepEqual(auditIssuer.map(issuerText), s.issuer);
  for (const lang of ['uz', 'en']) {
    setLang(lang);
    try {
      const g = labelGrid(GRID), t2 = qualitySummary({}, co, g);
      for (const x of t2.issuer) {
        assert.ok(x && !x.includes('{'), `${lang}: ${x}`);
        assert.doesNotMatch(x, /[А-Яа-яЁё]/, `${lang}: ${x}`);
      }
    } finally { setLang('ru'); }
  }
  // Sent in a column by an older server, they are still not counted there.
  const stray = qualitySummary({}, { ...co, audit: [{ rule: 'FIN-08', lvl: 'warn', y: 6, args: { age_months: 21, limit: 18 } }] }, grid);
  assert.equal(stray.warnings, 0);
});

test('a catch-all line of the issuer\'s report is worded as a disclosure note in every language', () => {
  // Biokimyo, nine months 2026 (server: filing_checks.check_disclosure).
  const c = { lvl: 'info', row: 'filing', y: 6, code: 'filing_catch_all', src: 'issuer', args: { form: 'F2', col: 'current', line: '070', total: '040',
    filed: -7706.093, base: -11938.178, pct: 64.55, metric: 'other_operating_expense', total_metric: 'operating_expenses', period: 'asof:2026-09-30' } };
  setLang('ru');
  const grid = labelGrid(GRID);
  assert.equal(dqText(c, grid.short, 'mn', 'млн сум'),
    'Форма 2 (финансовые результаты), стр. 070 «Прочие операционные расходы»: 7\u00a0706 млн сум — 65% строки 040 «Расходы периода», без расшифровки');
  for (const lang of ['uz', 'en']) {
    setLang(lang);
    try { assert.doesNotMatch(dqText(c, labelGrid(GRID).short, 'mn', unitText('mn', 'UZS')), /[А-Яа-яЁё]/, lang); } finally { setLang('ru'); }
  }
});

test('a bank\'s catch-all line is named as its form names it, in every language', () => {
  // SQBN, nine months 2026: line 4д is 80% of non-interest income (4е).
  const c = { lvl: 'info', row: 'filing', y: 6, code: 'filing_catch_all', src: 'issuer', args: { form: 'BANK_PL', col: 'current', line: '4д', total: '4е',
    filed: 9552876.459, base: 11912927.732, pct: 80.19, metric: 'other_noninterest_income', total_metric: 'noninterest_income', period: 'asof:2026-09-30' } };
  setLang('ru');
  assert.equal(dqText(c, labelGrid(GRID).short, 'bn', 'млрд сум').replace(/\u00a0/g, ' '),
    'Отчёт о прибылях банка, стр. 4д «Другие беспроцентные доходы»: 9 553 млрд сум — 80% строки 4е «Итого беспроцентных доходов», без расшифровки');
  for (const metric of ['other_interest_income', 'other_interest_expense', 'other_noninterest_expense']) {
    assert.doesNotMatch(dqText({ ...c, args: { ...c.args, metric } }, labelGrid(GRID).short, 'bn', 'млрд сум'), /other_/, metric);
  }
  for (const lang of ['uz', 'en']) {
    setLang(lang);
    try { assert.doesNotMatch(dqText(c, labelGrid(GRID).short, 'bn', unitText('bn', 'UZS')), /[А-Яа-яЁё]/, lang); } finally { setLang('ru'); }
  }
});

test('a total refuted on other grounds names the reason the report check gave', () => {
  setLang('ru');
  const grid = labelGrid(GRID);
  const c = { lvl: 'block', row: 'bal', y: 5, code: 'balance_refuted', args: { assets: 7500582.8, liabilities: 4300000, equity: 3200000, sides: 7500000, pct: 0.01, lines: ['400', '770', '480'], refuted: ['400'], reasons: { 400: 'SOURCE_ASSET_SUBTOTAL_MISMATCH' }, equity_is_profit: false } };
  assert.equal(dqText(c, grid.short, 'bn', 'млрд сум'),
    'Баланс не показан: итог стр. 400 снят: итог активов не равен сумме разделов. Активы в отчёте — 7 501 млрд сум (стр. 400)');
  // KVTS 9M 2026: line 780 is filed as nought while assets equal liabilities and equity.
  assert.equal(dqText({ ...c, args: { ...c.args, passive: 0, reasons: { 400: 'SOURCE_PASSIVE_TOTAL_MISMATCH' } } }, grid.short, 'bn', 'млрд сум'),
    'Баланс не показан: итог пассива (стр. 780) в отчёте 0, а активы (стр. 400) — 7 501 млрд сум');
  const co = { grid, dq: [c], bs: { periods: [] } };
  assert.equal(balanceWhy(co, 5), 'итог стр. 400 снят: итог активов не равен сумме разделов');
});

test('the bank P&L table shows non-interest income and expense as filed, the net currency result as its own row', () => {
  // HMKB 2024: 4е 7 587 bn and 5е 5 827 bn filed gross; 4б − 5б = 658 bn.
  const checked = Array.from({ length: 7 }, () => ({}));
  checked[4] = { NI: 7587.296, NE: 5826.949, FX: 658.497 };
  const co = company('HMKB', { kind: 'bank', grid: GRID, lines: { NI: [null, null, null, null, 7587.296], NE: [null, null, null, null, 5826.949] }, checked });
  assert.equal(bankValue(co, 'NI', 4), 7587.296);
  assert.equal(bankValue(co, 'NE', 4), 5826.949);
  assert.equal(bankValue(co, 'FX', 4), 658.497);
  const rows = BANK_ROWS.pl.map(r => r[0]);
  assert.ok(rows.indexOf('FX') > rows.indexOf('NE') && rows.indexOf('FX') < rows.indexOf('OPX'), 'the net currency result is its own row');
});

test('other income measured on revenue is said as a share or a multiple of revenue, not of a total it is part of', () => {
  // MXUS 2022: other operating income (line 090) 97 times revenue; M K Leasing 9 mo. 2026: 11% of revenue.
  const note = (pct, filed) => ({ lvl: 'info', row: 'filing', y: 2, code: 'filing_catch_all', src: 'issuer', args: { form: 'F2', col: 'current', line: '090', total: '010',
    filed, base: filed / pct * 100, pct, metric: 'other_operating_income', total_metric: 'revenue', period: '2022' } });
  setLang('ru');
  const short = labelGrid(GRID).short;
  assert.match(dqText(note(9721, 1000), short, 'mn', 'млн сум'), /стр\. 090 «Прочие доходы от основной деятельности»: 1 000 млн сум — в 97 раз больше выручки \(стр\. 010\), без расшифровки$/);
  assert.match(dqText(note(10.99, 19970.244), short, 'mn', 'млн сум'), /— 11% выручки \(стр\. 010\), без расшифровки$/);
  assert.match(dqText(note(310, 1000), short, 'mn', 'млн сум'), /— в 3 раза больше выручки/);
  for (const lang of ['uz', 'en']) {
    setLang(lang);
    try {
      for (const pct of [9721, 10.99]) assert.doesNotMatch(dqText(note(pct, 1000), labelGrid(GRID).short, 'mn', unitText('mn', 'UZS')), /[А-Яа-яЁё]/, lang);
    } finally { setLang('ru'); }
  }
});

test('a period without the total its bridge starts from names the withheld line, in every language', () => {
  // MCBA, nine months 2026 (server: issuer_view._withheld): line 4е refuted,
  // filed 226 bn against 843 bn of its own lines (filing_checks: filing_sum).
  const sum = { lvl: 'warn', row: 'filing', y: 6, code: 'filing_sum', src: 'issuer', args: { form: 'BANK_PL', col: 'current', line: '4е',
    parts: ['4а', '4б', '4в', '4г', '4д'], filed: 226232.737, computed: 843196.704, diff: -616963.967, period: 'asof:2026-09-30' } };
  const co = { dq: [sum], pl: [] };
  co.pl[6] = { bridge: null, flow: { error: 'withheld' }, withheld: [{ code: 'NI', form: 'BANK_PL', line: '4е', filed: null, reason: 'LINE_CHECK_FAILED' }] };
  setLang('ru');
  assert.deepEqual(withheldText(co, 6, 'bn', 'млрд сум').map(s => s.replace(/\u00a0/g, ' ')),
    ['Непроцентные доходы (стр. 4е) не показаны: в отчёте эмитента 226, по его строкам 843 млрд сум']);
  // Without the issuer's arithmetic: the refuted amount and the reason, or that the line is absent.
  const jasm = { dq: [], pl: [] };
  jasm.pl[3] = { withheld: [{ code: 'F2010', form: 'F2', line: '010', filed: 27742.719, reason: 'SOURCE_GROSS_PROFIT_MISMATCH' }] };
  assert.equal(withheldText(jasm, 3, 'mn', 'млн сум')[0].replace(/\u00a0/g, ' '),
    'Выручка (стр. 010) показана как в отчёте: 27 743 млн сум — выручка минус себестоимость не равна валовой прибыли');
  assert.match(withheldNote(jasm, 3), /пока строки отчёта не сходятся, они не строятся/);
  assert.match(withheldNote(co, 6), /без неё они не сходятся/);
  const blank = { dq: [], pl: [] };
  blank.pl[0] = { withheld: [{ code: 'II', form: 'BANK_PL', line: '1л', filed: null, reason: null }] };
  assert.equal(withheldText(blank, 0, 'bn', 'млрд сум')[0], 'Процентные доходы (стр. 1л) не показаны: в отчёте эмитента строки нет');
  assert.deepEqual(withheldText({ dq: [], pl: [{ bridge: { segs: [] }, flow: {} }] }, 0, 'bn', 'млрд сум'), []);
  for (const lang of ['uz', 'en']) {
    setLang(lang);
    try {
      for (const [c, i] of [[co, 6], [jasm, 3], [blank, 0]]) {
        for (const line of [...withheldText(c, i, 'bn', unitText('bn', 'UZS')), withheldNote(c, i)]) assert.doesNotMatch(line, /[А-Яа-яЁё]/, lang);
      }
    } finally { setLang('ru'); }
  }
});

test('a period whose starting total is withheld is its own income statement, not a reason to show another year', () => {
  // UZMK 9 мес. 2026: form 2 filed, line 010 refuted (server: plFiled, issuer_view._withheld).
  const view = { kind: 'industry', grid: { keys: ['2023', '2024', 'asof:2026-09-30'], ytd: 2, months: 9, ytdDate: '2026-09-30' },
    lines: { F2010: [100, 120, null], F2040: [-10, -12, -353], F2270: [5, 6, 4] }, plFiled: [true, true, true],
    pl: [{}, {}, { bridge: null, flow: { error: 'withheld' }, withheld: [{ code: 'F2010', form: 'F2', line: '010', filed: 5430335.106, reason: 'SOURCE_GROSS_PROFIT_MISMATCH' }] }] };
  const co = company('UZMK', view);
  assert.equal(plIdx(co, 2), 2, 'the period itself, not 2024');
  // A period with no income statement at all falls back to the nearest one that has it.
  const none = company('UZMK', { ...view, plFiled: [true, true, false] });
  assert.equal(plIdx(none, 2), 1);
  // A bank: the same rule, and a P&L the server found unusable (a units slip) is not shown.
  const bank = company('MCBA', { ...view, kind: 'bank', plFiled: [true, true, true], plOk: [true, false, true] });
  assert.equal(plIdx(bank, 2), 2);
  assert.equal(plIdx(bank, 1), 2, 'the later of two equally near periods');
});

test('a line only the report\'s own arithmetic refutes is shown as filed, marked, and stays out of the usable lines', () => {
  // QZSM 9 мес. 2026: 240 = 6 403 562, 250 = 0, 270 = 4 691 715 (server: asFiled).
  const why = 'SOURCE_NET_PROFIT_MISMATCH', at = v => [null, null, { v, reason: why }];
  const co = company('QZSM', { kind: 'industry', grid: { keys: ['2024', '2025', 'asof:2026-09-30'], ytd: 2, months: 9, ytdDate: '2026-09-30' },
    lines: { F2010: [900, 1000, 682158.199], F2270: [527, 1019, null], F2250: [-1, -2, null] }, plFiled: [true, true, true], pl: [{}, {}, {}],
    asFiled: { F2240: at(6403.562), F2250: at(0), F2270: at(4691.715) } });
  setLang('ru');
  assert.equal(co.g('F2270', 2), null, 'no indicator reads it');
  assert.equal(co.shown('F2270', 2), 4691.715);
  assert.equal(co.shown('F2250', 2), 0, 'a filed nought is an amount');
  assert.equal(co.shown('F2270', 1), 1019);
  assert.equal(co.filedMark('F2270', 1), null, 'a sound line carries no mark');
  assert.equal(co.filedMark('F2270', 2), 'Сумма как в отчёте за 9 мес. 2026, но строки отчёта не сходятся: прибыль до налога минус налог не равна чистой прибыли');
  assert.equal(whyNoLine(co, 'F2270', 2), 'Строка «Чистая прибыль» в отчёте за 9 мес. 2026 не сходится с другими, поэтому показатель по ней не считается');
  assert.equal(whyMissing(co, 'nm', 2), 'Строки отчёта за 9 мес. 2026 противоречат друг другу, поэтому показатель не считается');
  for (const lang of ['uz', 'en']) {
    setLang(lang);
    try {
      for (const reason of ['SOURCE_GROSS_PROFIT_MISMATCH', 'SOURCE_OPERATING_PROFIT_MISMATCH', why]) {
        const x = company('X', { kind: 'industry', grid: GRID, asFiled: { F2270: [null, { v: 1, reason }] } });
        assert.doesNotMatch(x.filedMark('F2270', 1), /[А-Яа-яЁё]/, `${lang} ${reason}`);
        assert.doesNotMatch(whyNoLine(x, 'F2270', 1), /[А-Яа-яЁё]/, lang);
      }
    } finally { setLang('ru'); }
  }
  // An answer kept from before has no such field.
  assert.equal(company('X', { kind: 'industry', grid: GRID }).shown('F2270', 1), null);
});

test('the profit and loss arithmetic names every line it adds, the payments from profit only where there are any', () => {
  const short = labelGrid(GRID).short, say = (code, args) => dqText({ y: 6, code, args }, short, 'mn', 'млн сум').replace(/\u00a0/g, ' ');
  setLang('ru');
  assert.equal(say('net_profit', { computed: 6403.562, filed: 4691.715, other: 0 }), 'Прибыль до налога − налог = 6 404, а чистая прибыль 4 692 млн сум');
  assert.match(say('net_profit', { computed: 6000, filed: 4691.715, other: -403 }), /налог − прочие платежи из прибыли = 6 000/);
  assert.equal(say('operating_profit', { computed: 750, filed: 900 }), 'Валовая прибыль − расходы периода + прочие доходы = 750, а прибыль от основной деятельности в отчёте 900 млн сум');
});

test('the peer table keeps the margins, without the two amounts «Прибыль и убыток» already shows, and every amount follows the chosen units', () => {
  const keys = RVSETS.fin.map(([k]) => k), every = Object.values(RVSETS).flat().map(([k]) => k);
  for (const k of ['gm', 'om', 'em', 'nm', 'ebitda', 'np']) assert.ok(keys.includes(k), k);
  for (const k of ['gp', 'op', 'ep', 'cagr', 'cr']) assert.ok(!every.includes(k), `${k} is not compared`);
  for (const k of ['ic', 'at']) assert.ok(every.includes(k), `${k} is compared`);
  for (const [k, label, hint] of RVSETS.fin) assert.equal(MONEY_KEYS.includes(k), !label.endsWith('%') && /в выбранных единицах/.test(hint), k);
});

test('the last check is told on Tashkent\'s clock, whatever zone it was written in', () => {
  setLang('ru');
  assert.equal(stampText('2026-12-26T11:28:09+00:00'), '26 дек. 2026, 16:28');
  assert.equal(stampText('2026-12-26T11:28:09'), '26 дек. 2026, 16:28');
  assert.equal(stampText('2026-12-31T20:05:00Z'), '1 янв. 2027, 01:05');
  assert.deepEqual([stampText(null), stampText('soon')], [null, null]);
});

test('a missing annual report is named with its years and the last report there is', () => {
  const bngp = { unread: [], absent: ['2025'], last: 'asof:2026-09-30', old: false };
  const kscm = { unread: ['2021'], absent: ['2022', '2023', '2024', '2025'], last: 'asof:2026-09-30', old: false };
  setLang('ru');
  assert.equal(reportsText(bngp), 'Нет годового отчёта за 2025. Последний отчёт: 9 мес. 2026.');
  assert.equal(reportsText(kscm), 'Годовой отчёт за 2021 не прочитан, за 2022–2025 нет. Последний отчёт: 9 мес. 2026.');
  assert.equal(reportsText({ unread: [], absent: [], last: '2024', old: true }), 'Последний отчёт: 2024. Новее отчёта компания не публиковала.');
  assert.equal(reportsText(null), null);
  for (const lang of ['uz', 'en']) {
    setLang(lang);
    try { for (const r of [bngp, kscm]) assert.doesNotMatch(reportsText(r), /[А-Яа-яЁё{}]/, lang); } finally { setLang('ru'); }
  }
});

test('a page sent to a reader still says why a balance is not shown', () => {
  const co = company('OCBK', { kind: 'bank', grid: GRID, why: [{ row: 'bal', y: 6, code: 'bank_balance_gap', args: { pct: 7.05, equity_is_profit: true } }, { row: 'have', y: 2, code: 'no_report', args: {} }] });
  assert.equal(balanceWhy(co, 6), 'баланс не сходится: разница 7,1%, в строке капитала — прибыль периода');
  assert.equal(balanceWhy(co, 2), 'отчёта нет');
});

test('a figure on a price is today\'s in the last column alone; the year it is compared on keeps its own', () => {
  setLang('ru');
  // The nine months cannot be compared, so today's price is set against 2025 (`live`), yet 2025 has a December of its own.
  const row = (v, say = {}, marks = {}) => ({ v, say, marks, price: [] });
  const ctx = prices => ({ unit: 'bn', ccy: 'UZS', grid: { short: ['2024', '2025', '9 мес. 2026'] }, peers: { live: 1, prices, today: { eps: 70 }, entry: { ys: [0, 1, 2] },
    coef: prices ? {} : { priced: { 0: row({}, { eps: 'loss', ps: 'shares_then' }, { pe: { value: null, status: 'loss', marks: ['loss'] } }), 1: row({ eps: 60, pe: 12.5 }) } } } });
  assert.deepEqual([1, 2].map(i => coefCell(ctx(null), 'eps', i).value), [60, 70]);
  assert.equal(yearCell(ctx(null), 'pe', 1, '×').text, '12,50');
  assert.match(yearCell(ctx(null), 'pe', 0, '×').why, /За 2024 год у компании убыток/);
  assert.match(coefCell(ctx(null), 'ps', 0).why, /на конец 2024 года/);
  assert.equal(coefCell(ctx('loading'), 'eps', 1).text, '…');
  assert.equal(coefCell(ctx('failed'), 'eps', 1).why, 'цены не загрузились, обновите страницу');
});
