/**
 * The ratio rows of one analysed report beside the unified calculation (ТЗ
 * «единый расчёт» §1, §3). A report counts its own filing, so nine months were
 * scaled up to a year and its P/E, P/B and ROE differed from every other page.
 *
 * Under the latest report a row the site counts takes the site's figure, words
 * and period. What is left keeps the filing's figure, except a part of a year
 * scaled to a whole one: that is withheld with a reason.
 */
import { markedDisplay, markReasons } from './metricMarks.js';
import { reportPeriodLabel } from './reportingLabels.js';

/** A report's row → the field of the unified row (server.metrics.screener, server.metrics.market). */
export const UNIFIED_FIELDS = { issuer_pe_ttm: 'pe', price_to_book: 'pb', roe: 'roe', roa: 'roa', nim: 'nim', cost_of_risk: 'cost_of_risk',
  cost_to_income: 'cost_to_income', operating_margin: 'operating_margin', P5: 'gross_margin' };
const MULTIPLES = new Set(['pe', 'pb']);
const SCALED = /\s*\*\s*12\s*\/\s*period_months/;
// Counted on the same equity as ROE and P/B.
const ON_EQUITY = new Set(['book_value_per_share', 'liabilities_to_equity', 'interest_debt_to_equity', 'equity_to_assets']);
// A line of the balance sheet in a formula, whatever the ratio is called: one that does not add up refutes them all (auditor §5).
const BALANCE_LINE = /form1:|total_(assets|equity|liabilities)|common_equity|_balance\b|loan_portfolio|loan_reserves|customer_funds|insurance_reserves|borrowings|\bcash\b/;
const onBalance = row => ON_EQUITY.has(row.metric_code) || BALANCE_LINE.test(row.formula || '');
// The same for a balance known to be refused, whether or not the row states its formula.
const struck = row => onBalance(row) || ['pb', 'roe', 'roa', 'nim', 'cost_of_risk'].includes(UNIFIED_FIELDS[row.metric_code]);
// Of those, the ones that keep the filing's figure when the site's do not load: debt is no multiple.
const DEBT = new Set(['liabilities_to_equity', 'interest_debt_to_equity']);
// The filing does not name the line the figure stands on: a margin of 100% would be counted from a cost nobody disclosed.
const undisclosed = row => row.value == null && row.reason_code === 'GROSS_MARGIN_NO_COST_OF_SALES';
const words = (lang, ru, uz, en) => ({ uz, en }[lang] || ru);
const PE_ROW = { metric: 'issuer_pe_ttm', metric_code: 'issuer_pe_ttm', unit: 'ratio', name_ru: 'P/E TTM эмитента', name_uz: 'Emitent P/E TTM', name_en: 'Issuer P/E TTM',
  meaning_ru: 'Общая капитализация / чистая прибыль за последние 12 месяцев.', meaning_uz: 'Emitentning jami bozor kapitallashuvi / oxirgi 12 oydagi sof foyda.',
  meaning_en: 'Total issuer market capitalization / net income for the trailing 12 months.', formula: 'issuer_market_cap / ttm_net_income', verification_status: 'verified' };
const interim = period => /^\d{4}Q[1-3]$/.test(period || '');
const settled = { raw_result: null, estimate: null, last_verified: null, other_filing: null, prior_trade_skipped: null, missing_inputs: [], reason_code: null,
  components: [], addends: null, numerator_value: null, denominator_value: null, note_ru: null, note_uz: null, note_en: null, flags: [] };

/** A row's own explanation speaks of a part of a year scaled to a whole one. */
function meaning(field, lang) {
  const text = field === 'roe' ? words(lang, 'Чистая прибыль за 12 месяцев на каждые 100 сум среднего собственного капитала.', 'Har 100 so‘m o‘rtacha o‘z kapitaliga 12 oylik sof foyda.', 'Net profit over 12 months per UZS 100 of average equity.')
    : field === 'roa' ? words(lang, 'Чистая прибыль за 12 месяцев на каждые 100 сум средних активов.', 'Har 100 so‘m o‘rtacha aktivlarga 12 oylik sof foyda.', 'Net profit over 12 months per UZS 100 of average assets.') : null;
  return text ? { [`meaning_${lang}`]: text } : {};
}

function taken(row, metric, field, lang) {
  const shown = markedDisplay(metric, 2, MULTIPLES.has(field) ? '×' : '%', lang);
  return { ...row, ...settled, value: metric.value ?? null, unified: shown || { text: '—', missing: true }, formula: (row.formula || '').replace(SCALED, ''),
    reason_text: metric.value == null ? markReasons(metric, lang) : null, periodNote: shown?.period || null,
    ...meaning(field, lang) };
}

const withheld = (row, reason, lang) => ({ ...row, ...settled, ...meaning(row.metric_code, lang), value: null, unified: { text: '—', missing: true }, reason_text: reason });

/** Why a figure is not here yet: `awaited` is 'loading' or 'failed'. */
export const awaitedText = (awaited, lang) => awaited === 'loading' ? words(lang, 'Загрузка…', 'Yuklanmoqda…', 'Loading…') : words(lang, 'Не удалось загрузить показатель. Обновите экран.', 'Ko‘rsatkich yuklanmadi. Ekranni yangilang.', 'Could not load this figure. Refresh the screen.');

/** The site's figure withheld because the balance does not add up, or null. ROE says so when P/B has no price to stand on. */
export function refutedBalance(own) {
  const roe = own?.('roe'), pb = own?.('pb'), balance = own?.('balance');
  return balance ? balance : roe?.refuted === 'balance' && roe.value == null ? roe : pb?.mark === 'report_error' ? pb : null;
}

/**
 * `own(field)` gives the site's figure in the shape of `rowMetric`, null where
 * it has none, undefined where it does not count this field; leave it out for an
 * earlier report, another standard or another scope. `on` is the owner's switch.
 * `awaited` is 'loading' or 'failed' while the site's figures are not here: a
 * multiple of the filing's own must not stand in for them meanwhile, nor a
 * figure struck on the balance, which the site may be withholding. `refused` is
 * the mark of an earlier report whose own balance the site does not trust.
 */
export function unifiedReportRatios(rows, { on, own, awaited, refused, period, lang }) {
  if (!on || !rows) return rows;
  const book = refused || refutedBalance(own);
  // A report without a P/E of its own still stands beside one on every other page.
  const pe = own && !rows.some(row => row.metric_code === 'issuer_pe_ttm') && own('pe');
  const after = pe ? rows.findIndex(row => row.metric_code === 'price_to_book') + 1 || rows.length : 0;
  return (pe ? [...rows.slice(0, after), PE_ROW, ...rows.slice(after)] : rows).map(row => {
    const field = UNIFIED_FIELDS[row.metric_code], metric = own && field ? own(field) : undefined;
    if (metric !== undefined && !undisclosed(row)) return taken(row, metric || { value: null, mark: 'no_data', marks: ['no_data'] }, field, lang);
    if (book && struck(row)) return taken(row, { ...book, value: null }, 'pb', lang);
    const scaled = SCALED.test(row.formula || '') && interim(row.period || period);
    if (awaited && (scaled || MULTIPLES.has(field) || (onBalance(row) && (awaited === 'loading' || !DEBT.has(row.metric_code))))) return withheld(row, awaitedText(awaited, lang), lang);
    if (scaled) return withheld(row, words(lang, 'Отчёт не за полный год. Этот показатель считается только за 12 месяцев.',
        'Hisobot to‘liq yil uchun emas. Bu ko‘rsatkich faqat 12 oy uchun hisoblanadi.', 'The report does not cover a full year. This figure is only counted over 12 months.'), lang);
    const estimate = row.estimate && { ...row.estimate, label: words(lang, 'по текущему числу акций', 'joriy aksiyalar soni bo‘yicha', 'on current shares'),
      ...Object.fromEntries(['note_ru', 'note_uz', 'note_en'].map(k => [k, row.estimate[k]?.replace(/^(Оценка|Taxminiy|Baho|Estimate):\s*/i, '').replace(/^./, c => c.toUpperCase())])) };
    return { ...row, ...(estimate ? { estimate } : {}), periodNote: reportPeriodLabel(row.period || period, lang) };
  });
}
