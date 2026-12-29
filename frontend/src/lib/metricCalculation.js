// The arithmetic behind a multiple, told the same way on «Компания», in «Рынок» and in its file.
//
// The server sends the two amounts a figure was divided from (`calc`, server.metrics.market)
// and, on the company page, the months behind its profit or revenue (`parts`). Without them
// nothing is said of the calculation: no amount is worked out here.

import { formatRatio } from './numberFormat.js';
import { filedNote, markReasons, periodLabel, reportName, statusOf } from './metricMarks.js';

const say = (words, lang) => words[lang === 'uz' ? 1 : lang === 'en' ? 2 : 0];

const CAP = () => ['капитализация эмитента', 'emitent kapitalizatsiyasi', 'issuer market cap'];
// A flow of twelve months, or of the full year that stands for them.
const flow = (ru, uz, en) => period => period?.kind === 'ttm' || !period?.year
  ? [`${ru} за 12 мес.`, `12 oylik ${uz}`, `12-month ${en}`] : [`${ru} за ${period.year} год`, `${period.year}-yil uchun ${uz}`, `${period.year} ${en}`];
const PROFIT = flow('чистая прибыль', 'sof foyda', 'net profit'), REVENUE = flow('выручка', 'tushum', 'revenue');
const EQUITY = () => ['собственный капитал', 'o‘z kapitali', 'equity'], ASSETS = () => ['активы', 'aktivlar', 'assets'];
const mean = (own, ru) => (period, average) => average === 'closing' ? own() : [ru, `o‘rtacha ${own()[1]}`, `average ${own()[2]}`];

/** Above the line, below it, and what the quotient is said in. */
const METRICS = {
  pe: { name: 'P/E', of: [CAP, PROFIT], suffix: '×', sum: PROFIT },
  pb: { name: 'P/B', of: [CAP, EQUITY], suffix: '×' },
  ps: { name: 'P/S', of: [CAP, REVENUE], suffix: '×', sum: REVENUE },
  bvps: { name: 'BVPS', of: [EQUITY, () => ['число акций', 'aksiyalar soni', 'number of shares']], money: true },
  roe: { name: 'ROE', of: [PROFIT, mean(EQUITY, 'средний собственный капитал')], percent: true, sum: PROFIT },
  roa: { name: 'ROA', of: [PROFIT, mean(ASSETS, 'средние активы')], percent: true, sum: PROFIT },
  net_margin: { name: ['Чистая маржа', 'Sof marja', 'Net margin'], of: [PROFIT, REVENUE], percent: true, sum: PROFIT },
  equity_assets: { name: ['Капитал/Активы', 'Kapital/Aktivlar', 'Equity/Assets'], of: [EQUITY, ASSETS], percent: true },
};
const UNITS = [[1e9, ['млрд', 'mlrd', 'bn']], [1e6, ['млн', 'mln', 'mn']], [1e3, ['тыс.', 'ming', 'thousand']], [1, ['', '', '']]];
const MOST = 6;
const rounded = (n, digits) => Number(n.toFixed(digits));

/** «P/E», «Чистая маржа»: the name a figure is told under. */
export const metricName = (field, lang) => { const { name } = METRICS[field]; return typeof name === 'string' ? name : say(name, lang); };
/** The figure on screen: the one struck on a refused amount stands before what is behind it (`filedDisplay`). */
const shownOf = metric => metric?.as_filed ? { ...metric.as_filed, average: metric.average } : metric;

/** Both amounts in one unit, with as many digits as it takes to divide to the printed figure. */
function written([over, under], lang, gives) {
  const least = Math.min(...[over, under].filter(Boolean).map(Math.abs));
  const [size, unit] = UNITS.find(([n]) => least >= n) || UNITS.at(-1);
  let digits = 1;
  while (digits < MOST && gives && !gives(rounded(over / size, digits), rounded(under / size, digits))) digits += 1;
  return [over, under].map(n => [formatRatio(n / size, digits, lang), say(unit, lang)].filter(Boolean).join(' '));
}

/** «P/E = капитализация эмитента 5 131,8 млрд / чистая прибыль за 12 мес. 687,1 млрд = 7,47×»; null without the amounts. */
function formula(field, metric, lang) {
  const { of, percent, suffix, money } = METRICS[field], shown = shownOf(metric), value = shown?.value ?? shown?.computed;
  if (!shown?.calc || value == null) return null;
  const names = of.map(name => say(name(shown.period, shown.average), lang));
  const [over, under] = written(shown.calc, lang, (a, b) => b && rounded(a / b * (percent ? 100 : 1), 2) === rounded(value, 2));
  const result = `${formatRatio(value, 2, lang)}${percent ? '%' : money ? ` ${say(['сум', 'so‘m', 'UZS'], lang)}` : suffix}`;
  return `${metricName(field, lang)} = ${names[0]} ${over} / ${names[1]} ${under}${percent ? ' × 100%' : ''} = ${result}${metric.as_filed ? ' ≠' : ''}`;
}

/** The two amounts of a loss or a negative equity, which has no quotient. */
function amounts(field, metric, lang) {
  const shown = shownOf(metric);
  if (!shown?.calc) return null;
  const names = METRICS[field].of.map(name => say(name(shown.period, shown.average), lang)), [over, under] = written(shown.calc, lang);
  const text = `${names[0]} ${over}, ${names[1]} ${under}`;
  return text[0].toUpperCase() + text.slice(1);
}

/** «Чистая прибыль за 12 мес.: 284 061,3 (2025 год) + 591 932,5 (9 месяцев 2026) − 188 850,4 (9 месяцев 2025) = 687 143,4 млн сум». */
function months(field, metric, lang) {
  const shown = shownOf(metric), { parts, period, calc } = shown || {}, name = METRICS[field].sum;
  if (!parts || !calc || !name || period?.kind !== 'ttm') return null;
  const all = parts.map(n => n / 1e6), sum = all[0] + all[1] - all[2];
  let digits = 1;  // the filings are in thousands: three always add up
  while (digits < 3 && rounded(rounded(all[0], digits) + rounded(all[1], digits) - rounded(all[2], digits), digits) !== rounded(sum, digits)) digits += 1;
  const before = `${period.year - 1}${period.end.slice(4)}`;
  const [year, now, last] = [`${period.year - 1}-12-31`, period.end, before].map((end, i) => {
    const text = formatRatio(all[i], digits, lang);
    return `${i && all[i] < 0 ? `(${text})` : text} (${reportName(end, lang)})`;
  });
  const what = say(name(period), lang);
  return `${what[0].toUpperCase()}${what.slice(1)}: ${year} + ${now} − ${last} = ${formatRatio(sum, digits, lang)} ${say(['млн сум', 'mln so‘m', 'mn UZS'], lang)}`;
}

/** The calculation on one line, for a cell of the file; null where the figure has none. */
export function calculationLine(field, metric, lang) {
  const text = formula(field, metric, lang), period = periodLabel(shownOf(metric)?.period, lang);
  return text && period ? `${text} (${period})` : text;
}

/** Whether a press on the figure has anything to tell. A metric the form has not says so in words of its own. */
export function hasExplanation(metric) {
  const status = statusOf(metric);
  return Boolean(metric?.mark) && status !== 'not_applicable' && Boolean(metric.as_filed || metric.calc || status !== 'ok' || metric.marks?.length);
}

/** All there is to tell of a figure, a line for each: how it was struck, from which months, for which period, and what is wrong with it. */
export function explainMetric(field, metric, lang, { gap = null } = {}) {
  const period = periodLabel(shownOf(metric)?.period, lang);
  const marked = metric.as_filed ? { ...metric.as_filed, mark: metric.as_filed.marks[0] || 'ok' } : metric;
  return [
    formula(field, metric, lang) || amounts(field, metric, lang),
    months(field, metric, lang),
    period && `${say(['Период', 'Davr', 'Period'], lang)}: ${period}`,
    [markReasons(marked, lang), gap?.title].filter(Boolean).join(' '),
    filedNote([metric], lang),
  ].filter(Boolean).join('\n');
}
