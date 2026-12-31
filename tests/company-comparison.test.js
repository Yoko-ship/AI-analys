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
