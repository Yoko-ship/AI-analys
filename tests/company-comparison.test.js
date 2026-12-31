import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(`export async function load(url, context, next) {
  return url.endsWith('.jsx') ? next(url, { ...context, format: 'module' }) : next(url, context);
}`));
const model = () => import('../frontend/src/features/comparison/model.js');
const {pathToView, viewToPath} = await import('../frontend/src/app/routing.jsx');
const state = {tickers:['HMKB'],period:'2025',standard:'NSBU',scope:'separate',unit:'billion'};
const data = {ok:true,period:'2025',standard:'NSBU',scope:'separate',companies:[{ticker:'HMKB',family:'bank',metrics:{net_profit:{value:1704969118000,status:'reported',source:{url:'https://openinfo.uz/ru/reports/to_pdf31438/'},change:19.5}}}]};

test('comparison routes are public and localized',()=>{
 assert.equal(pathToView('/compare').view,'companyCompare');assert.equal(pathToView('/uz/compare').view,'companyCompare');
 assert.equal(viewToPath('companyCompare',null,null,null,'uz'),'/uz/compare');
});
test('URLs accept the real issuer universe and arbitrary valid historical periods',async()=>{
 const {readComparison,comparisonQuery}=await model();
 const s=readComparison('?companies=UZMK,HMKB,UZMK,IPKY,SQBN,TRSB&period=2023Q1');
 assert.deepEqual(s.tickers,['UZMK','HMKB','IPKY','SQBN']);assert.equal(s.period,'2023Q1');
 assert.deepEqual(readComparison(comparisonQuery(s)),s);
 assert.equal(readComparison('').period,'latest');assert.deepEqual(readComparison('?companies=').tickers,[]);
});
test('only a matching backend response supplies figures; fixtures never fill a gap',async()=>{
 const {comparisonValue}=await model();
 assert.equal(comparisonValue('HMKB','net_profit',state,data).value,1704969118000);
 assert.equal(comparisonValue('HMKB','net_profit',state,null).value,null);
 assert.equal(comparisonValue('HMKB','net_profit',{...state,period:'2024'},data).value,null);
 assert.equal(comparisonValue('HMKB','net_profit',{...state,standard:'IFRS'},data).value,null);
 assert.equal(comparisonValue('HMKB','net_profit',{...state,scope:'consolidated'},data).value,null);
});
test('EPS, BVPS and D/E are rows for every kind of company, in three languages and in the CSV',async()=>{
 const {METRICS,profileMatches,comparisonCsv,formatComparisonValue}=await model();
 const names={eps:['Прибыль на акцию · EPS','Aksiyaga foyda · EPS','Earnings per share · EPS'],
  debt_to_equity:['Долг / капитал · D/E','Qarz / kapital · D/E','Debt / equity · D/E'],
  bvps:['Балансовая стоимость акции','Aksiyaning balans qiymati','Book value per share']};
 const filled=structuredClone(data);
 Object.assign(filled.companies[0].metrics,{eps:{value:13.1831},debt_to_equity:{value:4.3562}});
 for(const [key,label] of Object.entries(names)){
  const metric=METRICS.find(m=>m.key===key);
  assert.deepEqual(metric.label,label);assert.equal(metric.group,'ratios');if(key!=='bvps')assert.equal(metric.hint.length,3);
  for(const company of [{family:'bank'},{family:'corporate',industry_comparison:true},{family:'corporate'}])
   for(const standard of ['NSBU','IFRS'])assert.ok(profileMatches(metric,company,{...state,standard}),key);
  assert.ok(comparisonCsv(state,'ru',filled).includes(label[0]));
 }
 assert.match(comparisonCsv(state,'en',filled),/EPS,13\.18\r\n/);assert.match(comparisonCsv(state,'en',filled),/D\/E,4\.36×/);
 const eps=METRICS.find(m=>m.key==='eps');
 // A share of a few sum earns fractions of one: it must not print as nought.
 assert.equal(formatComparisonValue(0.0042,eps,state,'en'),'0.0042');assert.equal(formatComparisonValue(0,eps,state,'en'),'0');
});
test('export uses backend values and source evidence, with one display-unit conversion',async()=>{
 const {comparisonCsv,formatComparisonValue,METRICS}=await model();
 assert.equal(formatComparisonValue(1704969118000,METRICS.find(m=>m.key==='net_profit'),state,'en'),'1,704.969');
 const csv=comparisonCsv(state,'en',data);
 assert.match(csv,/HMKB/);assert.match(csv,/openinfo\.uz/);assert.match(csv,/2025/);
 assert.doesNotMatch(csv,/Sample|undefined|NaN|Infinity/);
 assert.equal(comparisonCsv(state,'en',null),'');
 // In Russian the file has the separators a Russian Excel splits by.
 assert.match(comparisonCsv(state,'ru',data),/Показатель;HMKB\r\n/);
});

test('a figure of the unified calculation carries its words and its twelve months', async () => {
  const { comparisonMark } = await model();
  const base = { kind: 'ttm', year: 2026, end: '2026-09-30' }, roe = { type: 'percent' }, pe = { type: 'multiple' };
  assert.deepEqual([comparisonMark({ value: 13.65, mark: 'ok', marks: [], twelve: base }, roe, 'ru')].map(x => [x.text, x.period, x.note]), [['13,65%', '2026Q3', null]]);
  assert.equal(comparisonMark({ value: null, mark: 'loss', marks: ['loss'], twelve: base }, pe, 'ru').text, 'Убыток');
  assert.equal(comparisonMark({ value: 15, mark: 'one_off', marks: ['one_off'], twelve: base }, roe, 'ru').note, 'Искажено разовой операцией');
  assert.equal(comparisonMark({ value: 15 }, roe, 'ru'), null);
});
test('a report beside a figure is named by its year, not by a code',async()=>{
 const {basisLabel}=await model();
 assert.equal(basisLabel('2025A'),'2025');assert.equal(basisLabel('2025A + 9М2026 − 9М2025'),'2025 + 9М2026 − 9М2025');
});

// ---- the Catalogue's coefficients
const { readFileSync } = await import('node:fs');
const server = readFileSync(new URL('../server/comparison/coefficients.py', import.meta.url), 'utf8');
const CODES = Object.fromEntries([...server.matchAll(/^ {4}'(\w+)': \('(\w+)', /gm)].map(m => [m[2], m[1]]));
const has = (family, ...keys) => ({ ticker: family, family: family === 'bank' ? 'bank' : 'corporate', coefficients: { family, keys } });

test('each coefficient of the server has one row, worded as in the Catalogue in three languages', async () => {
  const { METRICS } = await model();
  const { COEF, coefWhy } = await import('../frontend/src/features/catalog/issuer/coefficients.js');
  const { setLang, t } = await import('../frontend/src/features/catalog/issuer/i18n.js');
  const { WHY, coefficientRows } = await import('../frontend/src/features/comparison/coefficients.js');
  const plain = text => text.replace(/[‘’]/g, "'");
  assert.equal(Object.keys(CODES).length, 37);
  assert.deepEqual([...new Set(METRICS.map(m => m.key))].length, METRICS.length, 'no row twice');
  for (const [name, code] of Object.entries(CODES)) {
    const metric = METRICS.find(m => m.key === name);
    assert.ok(metric, name);
    ['ru', 'uz', 'en'].forEach((lang, i) => {
      setLang(lang);
      // A sum of twelve months says so in its hint: the Catalogue prints it under the row.
      assert.equal(plain(metric.hint[i]), name === 'profit_before_fx' ? `${t(COEF[code][3])}, ${t(COEF[code][2])}` : t(COEF[code][3]), `${name} ${lang}`);
      if (coefficientRows.includes(metric)) assert.equal(plain(metric.label[i]), t(COEF[code][0]), `${name} ${lang}`);
    });
  }
  for (const [word, texts] of Object.entries(WHY)) if (!['period', 'today'].includes(word)) ['ru', 'uz', 'en'].forEach((lang, i) => { setLang(lang); assert.equal(plain(texts[i]), coefWhy(word, '{p}').replace('ЦБ на {p}', 'ЦБ на {d}').replace('bankning {p}', 'bankning {d}').replace('as of {p}', 'as of {d}'), `${word} ${lang}`); });
  setLang('ru');
});
test('a type of company has its own rows only, and none without a statutory record', async () => {
  const { METRICS, profileMatches } = await model();
  const rows = company => METRICS.filter(m => m.coef && profileMatches(m, company, state)).map(m => m.key);
  assert.deepEqual(rows(has('enterprise', 'net_debt', 'roic', 'current_ratio', 'bvps')), ['roic', 'net_debt']);
  assert.deepEqual(rows(has('bank', 'assets_share')), ['assets_share']);
  assert.deepEqual(rows({ family: 'corporate', coefficients: null }), []);
  for (const key of ['current_ratio', 'bvps']) assert.ok(profileMatches(METRICS.find(m => m.key === key), has('enterprise', key), state), key);
});
test('a coefficient is a figure in the chosen unit or the reason there is none', async () => {
  const { METRICS, comparisonOwn, comparisonCsv } = await model();
  const row = key => METRICS.find(m => m.key === key), of = (key, cell, language = 'ru') => comparisonOwn({ period: '2025', coef: CODES[key], ...cell }, row(key), state, language);
  assert.equal(of('net_debt', { value: 7289248739e3 }).text, '7 289,249'.replace(' ', of('net_debt', { value: 7289248739e3 }).text[1]));
  assert.equal(of('borrowings', { value: 0, say: 'no_debt' }).text, 'нет кредитов');
  assert.deepEqual([of('net_debt', { value: -5e10, say: 'net_cash' })].map(x => [x.text, x.note]), [['-50', 'денег больше долга']]);
  assert.equal(of('net_debt_to_ebitda', { value: 90, say: 'over_50' }).text, '>50×');
  assert.equal(of('profit_growth', { value: 1319.4 }).text, '×14,2');
  assert.deepEqual(['ru', 'uz', 'en'].map(l => of('income_cagr', { value: 12, years: 3 }, l).note), ['за 3 года', '3 yil uchun', 'over 3 years']);
  assert.equal(of('income_cagr', { value: 12, years: 5 }).note, 'за 5 лет');
  assert.equal(of('roic', { value: 12.5, twelve: { kind: 'ttm', year: 2026, end: '2026-09-30' } }).period, '2026Q3');
  const line = of('net_debt', { value: null, say: 'line:F1:370' });
  assert.deepEqual([line.text, line.note, line.title, line.missing], ['—', 'нет строки в отчёте', 'В отчёте за 2025 год нет строки «Краткосрочные инвестиции»', true]);
  assert.equal(of('ev_ebitda', { value: null, mark: 'no_price', marks: ['no_price'] }).text, 'Нет свежей цены');
  assert.equal(of('ev_ebitda', { value: null, say: 'today' }).note, 'только для последнего отчёта');
  // Every word the server can say has words here.
  const { shortWord } = await import('../frontend/src/features/comparison/coefficients.js');
  const words = [...server.slice(server.indexOf('_WORDS = {'), server.indexOf('def words')).matchAll(/'(\w+)': ["'a-z]/g)].map(m => m[1]).filter(w => !['no_price', 'old_report', 'old_year', 'no_data', 'as_filed', 'shares_differ'].includes(w));
  assert.ok(words.length > 30);
  for (const word of words) assert.ok(shortWord(word, 'en'), word);
  const filled = structuredClone(data);
  filled.companies[0].coefficients = { family: 'bank', keys: ['equity_growth', 'assets_share'] };
  Object.assign(filled.companies[0].metrics, { equity_growth: { coef: 'eqg', value: 22.11, period: '2025' }, assets_share: { coef: 'msa', value: null, say: 'cbu', as_of: '2026-01-01' } });
  const csv = comparisonCsv(state, 'en', filled);
  assert.match(csv, /Equity growth since January,22\.11%\r\n/); assert.match(csv, /Share of assets,not in the CBU table\r\n/);
});
test('a sum of twelve months names them beside the figure, in its hint and in the CSV', async () => {
  const { METRICS, comparisonOwn, comparisonCsv } = await model();
  const metric = METRICS.find(m => m.key === 'profit_before_fx'), now = { ...state, period: '2026Q3' };
  const ttm = { coef: 'pfx', value: 1740629000000, period: '2026Q3', twelve: { kind: 'ttm', year: 2026, end: '2026-09-30' } };
  assert.deepEqual(['ru', 'uz', 'en'].map(lang => comparisonOwn(ttm, metric, now, lang).period), ['12 мес. до 09.2026', '09.2026 gacha 12 oy', '12 mo. to 09.2026']);
  assert.equal(comparisonOwn({ ...ttm, twelve: { kind: 'last_year', year: 2025, end: '2025-12-31' } }, metric, now, 'ru').period, 'за 2025 год');
  assert.equal(comparisonOwn({ ...ttm, twelve: undefined }, metric, state, 'ru').period, null, 'a full year is the period of the table');
  const filled = { ...structuredClone(data), period: '2026Q3' };
  filled.companies[0].coefficients = { family: 'bank', keys: ['profit_before_fx', 'roic'] };
  Object.assign(filled.companies[0].metrics, { profit_before_fx: ttm, roic: { coef: 'roic', value: 12.5, period: '2026Q3', twelve: ttm.twelve } });
  const csv = comparisonCsv(now, 'en', filled);
  assert.match(csv, /Pre-tax profit without currency differences,"?1,740\.629 · 12 mo\. to 09\.2026"?\r\n/);
  assert.match(csv, /ROIC,12\.5\d?%\r\n/);
});
test('a doubted figure stands with its sign and the reason, as in the Catalogue', async () => {
  const { METRICS, comparisonOwn, comparisonCsv } = await model();
  const { markReasons } = await import('../frontend/src/lib/metricMarks.js');
  const row = key => METRICS.find(m => m.key === key), why = [{ period: '2025-12-31', reason: 'SOURCE_NET_PROFIT_MISMATCH' }];
  const filed = { coef: 'pfx', value: 80e9, period: '2025', mark: 'as_filed', marks: ['as_filed'], why };
  const shown = comparisonOwn(filed, row('profit_before_fx'), state, 'ru');
  assert.deepEqual([shown.text, shown.note, shown.missing], ['80', '⚠ Отчёт не сходится', false]);
  assert.equal(shown.title, markReasons({ status: 'as_filed', marks: ['as_filed'], why }, 'ru'));
  assert.match(shown.title, /В отчёте за 2025 год .+ Посчитано по сумме из отчёта/);
  const off = comparisonOwn({ coef: 'payout', value: 40, period: '2025', mark: 'shares_differ', marks: ['shares_differ'] }, row('payout'), state, 'ru');
  assert.deepEqual([off.text, off.note], ['40%', '⚠ Число акций не сходится']); assert.match(off.title, /не сходится с уставным капиталом/);
  const filled = structuredClone(data);
  filled.companies[0].coefficients = { family: 'bank', keys: ['profit_before_fx'] };
  filled.companies[0].metrics.profit_before_fx = filed;
  assert.match(comparisonCsv(state, 'en', filled), /80 · ⚠ Report does not add up/);
});
