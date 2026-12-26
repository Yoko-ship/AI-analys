// Plain-language card view of the filing ratios. Cards show exactly what the
// report rows hold; a comparison is added only where the Central Bank (CBU)
// publishes the same measure for the bank and the whole sector on one date.
// No other sector figure or "comfortable" threshold is shown, because the
// site has no source for them.

import { rowMetric } from './metricMarks.js';
import { UNIFIED_FIELDS } from './unifiedReportRatios.js';

export const RATIO_VIEW_KEY = 'uz_stock_analyzer_ratio_view';
const VIEWS = ['cards', 'table'];

export function ratioView(storage = globalThis.localStorage) {
  try {
    const saved = storage?.getItem(RATIO_VIEW_KEY);
    return VIEWS.includes(saved) ? saved : 'cards';
  } catch {
    return 'cards';
  }
}

export function saveRatioView(view, storage = globalThis.localStorage) {
  try { storage?.setItem(RATIO_VIEW_KEY, view); } catch { /* private mode: keep it for this visit */ }
}

const finite = value => value != null && value !== '' && Number.isFinite(Number(value));
const share = (top, bottom) => finite(top) && finite(bottom) && Number(bottom) !== 0 ? Number(top) / Number(bottom) : null;

// Metric code -> how to read it from CBU "main" data, and which side is weaker.
const CBU_MEASURES = {
  equity_to_assets: {value: m => { const v = share(m?.equity_bn, m?.assets_bn); return v == null ? null : v * 100; },
    unit: 'percent', weakWhen: 'below'},
  loans_to_deposits: {value: m => share(m?.loans_bn, m?.deposits_bn), unit: 'ratio', weakWhen: 'above'},
};

function direction(bank, sector) {
  if (bank == null || sector == null) return null;
  if (Math.abs(bank - sector) <= Math.abs(sector) * 0.005) return 'equal';
  return bank > sector ? 'above' : 'below';
}

function tone(dir, weakWhen, weakTone = 'warn') {
  if (!dir) return null;
  if (dir === 'equal') return 'neutral';
  return dir === weakWhen ? weakTone : 'good';
}

export function cbuComparison(metricCode, cbu, sector) {
  const measure = CBU_MEASURES[metricCode];
  const bankData = cbu?.main, sectorData = sector?.main;
  if (!measure || !bankData?.date || bankData.date !== sectorData?.date) return null;
  const bank = measure.value(bankData), sectorValue = measure.value(sectorData);
  if (bank == null || sectorValue == null) return null;
  const dir = direction(bank, sectorValue);
  return {bank, sector: sectorValue, unit: measure.unit, date: bankData.date,
    sourceUrl: bankData.source_url || sectorData.source_url || null, direction: dir, tone: tone(dir, measure.weakWhen)};
}

export function nplCard(cbu, sector) {
  const npl = cbu?.npl;
  if (!finite(npl?.npl_pct) || !npl?.date) return null;
  const value = Number(npl.npl_pct);
  const sameDate = sector?.npl?.date === npl.date || !sector?.npl?.date;
  const sectorValue = sameDate && finite(sector?.npl?.npl_pct) ? Number(sector.npl.npl_pct) : null;
  const dir = direction(value, sectorValue);
  return {value, sector: sectorValue, date: npl.date, sourceUrl: npl.source_url || null,
    amountBn: finite(npl.npl_bn) ? Number(npl.npl_bn) : null,
    rank: finite(npl.npl_rank) ? Number(npl.npl_rank) : null,
    population: finite(npl.rank_population) ? Number(npl.rank_population) : null,
    direction: dir, tone: tone(dir, 'above', 'bad')};
}

// Filing metric -> the RV screener field that measures the same thing for
// every issuer of the same kind. `cheap` marks price multiples, where lower
// reads as cheaper rather than worse; `positive` drops loss-making or
// negative-equity rows, for which the multiple has no meaning. Only the same
// definition is compared: the screener's P/E is trailing twelve months like
// issuer_pe_ttm (not the run-rate pe_annualized), and its D/E is total
// liabilities to equity, so the loans-only ratio has none.
const PEER_MEASURES = [
  [code => code === 'issuer_pe_ttm', {key: 'pe', better: 'lower', cheap: true, positive: true, unit: 'ratio'}],
  [code => code === 'price_to_book', {key: 'pb', better: 'lower', cheap: true, positive: true, unit: 'ratio'}],
  [code => code === 'roe', {key: 'roe', better: 'higher', unit: 'percent'}],
  [code => code === 'roa', {key: 'roa', better: 'higher', unit: 'percent'}],
  [code => code === 'nim', {key: 'nim', better: 'higher', unit: 'percent'}],
  [code => code === 'cost_of_risk', {key: 'cost_of_risk', better: 'lower', unit: 'percent'}],
  [code => code === 'dividend_yield', {key: 'dy', better: 'higher', unit: 'percent'}],
  // Restated by the screener on the same statement lines as the filing ratio.
  [code => code === 'operating_margin', {key: 'operating_margin', better: 'higher', unit: 'percent'}],
  [code => code === 'P5', {key: 'gross_margin', better: 'higher', unit: 'percent'}],
  [code => code === 'P6', {key: 'gross_markup', better: 'higher', unit: 'percent'}],
  [code => code === 'equity_to_assets', {key: 'equity_to_assets', better: 'higher', unit: 'percent'}],
  [code => code === 'loans_to_deposits', {key: 'loans_to_deposits', better: 'lower', unit: 'ratio'}],
  [code => code === 'liabilities_to_equity', {key: 'de', better: 'lower', unit: 'ratio'}],
  [code => code === 'cost_to_income' || code === 'cir', {key: 'cost_to_income', better: 'lower', unit: 'percent'}],
];
export const MIN_PEERS = 3;
// Within 5% of the median a figure reads as "in line": medians of a dozen
// issuers are not precise enough for a finer verdict.
const PEER_BAND = 0.05;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Fields the unified row counts itself; D/E and the like stay on the row's own report.
const UNIFIED = new Set(Object.values(UNIFIED_FIELDS));

// The company against the median of its peers, both read from the RV screener
// rows: same issuer kind, standard, scope and period, so the comparison is
// like for like. Null when the company or fewer than MIN_PEERS peers lack it.
export function peerComparison(metricCode, rows, ticker) {
  const measure = PEER_MEASURES.find(([test]) => test(metricCode || ''))?.[1];
  const self = String(ticker || '').toUpperCase();
  const base = (rows || []).find(r => String(r?.ticker || '').toUpperCase() === self);
  if (!measure || !base) return null;
  const usable = v => finite(v) && (!measure.positive || Number(v) > 0);
  if (!usable(base[measure.key])) return null;
  const values = rows.filter(r => r !== base && String(r?.ticker || '').toUpperCase() !== self
      && ['kind', 'standard', 'scope', 'period'].every(k => r?.[k] === base[k]))
    .map(r => r[measure.key]).filter(usable).map(Number);
  if (values.length < MIN_PEERS) return null;
  const company = Number(base[measure.key]), mid = median(values);
  const dir = Math.abs(company - mid) <= Math.abs(mid) * PEER_BAND ? 'equal' : company > mid ? 'above' : 'below';
  const better = dir === 'equal' ? null : (dir === 'above') === (measure.better === 'higher');
  // Twice as far on the weak side is "bad"; a high price is never "bad", only pricier.
  const far = measure.better === 'higher' ? company < mid / 2 : company > mid * 2;
  const tone = dir === 'equal' ? 'neutral' : better ? 'good' : !measure.cheap && far ? 'bad' : 'warn';
  return {company, median: mid, count: values.length, period: base.period || null, counted: UNIFIED.has(measure.key) ? rowMetric(base, measure.key)?.period || null : null, unit: measure.unit,
    cheap: !!measure.cheap, direction: dir, better, tone};
}

const nf = (n, lang, digits = 2) => Number(n).toLocaleString(lang === 'en' ? 'en-US' : 'ru-RU', {maximumFractionDigits: digits});
const pick = (lang, ru, uz, en) => (lang === 'uz' ? uz : lang === 'en' ? en : ru);
const ruYears = n => Number.isInteger(n) ? (n % 10 === 1 && n % 100 !== 11 ? 'год'
  : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'года' : 'лет') : 'года';

// One plain sentence that restates the figure in money terms, for the ratios
// a reader meets most. It adds no fact the value does not already state.
// Null for anything else, an estimate or a missing value: the card then
// falls back to the filing's own explanation.
export function ratioSentence(r, lang) {
  if (!r || r.est) return null;
  const v = Number(r.value ?? r.raw_result);
  if ((r.value ?? r.raw_result) == null || !Number.isFinite(v)) return null;
  const code = r.metric_code || '', abs = Math.abs(v);
  if (/^(issuer_pe_|pe_)/.test(code)) {
    if (v <= 0) return null;
    return pick(lang, `Если прибыль не изменится, цена акции окупится за ${nf(v, lang)} ${ruYears(Number(v.toFixed(2)))}.`,
      `Foyda o‘zgarmasa, aksiya narxi ${nf(v, lang)} yilda qoplanadi.`,
      `If earnings stay flat, the share price is earned back in ${nf(v, lang)} years.`);
  }
  if (code === 'price_to_book' && v > 0) {
    const paid = nf(v * 100, lang, 0);
    return pick(lang, `За 100 сум собственного капитала на бирже платят ${paid} сум.`,
      `Birjada 100 so‘m xususiy kapital uchun ${paid} so‘m to‘lanadi.`,
      `The market pays UZS ${paid} for every UZS 100 of equity.`);
  }
  if (code === 'roe' || code === 'roa') {
    const base = code === 'roe'
      ? ['капитала акционеров', 'aksiyadorlar kapitaliga', 'shareholders’ equity']
      : ['активов', 'aktivlarga', 'assets'];
    const result = v < 0 ? ['убытка', 'zarar', 'loss'] : ['прибыли', 'foyda', 'profit'];
    return pick(lang, `На каждые 100 сум ${base[0]} — ${nf(abs, lang)} сум ${result[0]} в год.`,
      `Har 100 so‘m ${base[1]} yiliga ${nf(abs, lang)} so‘m ${result[1]}.`,
      `UZS ${nf(abs, lang)} of yearly ${result[2]} per UZS 100 of ${base[2]}.`);
  }
  if (code === 'interest_debt_to_equity' && v === 0) {
    return pick(lang, 'В отчёте нет ни банковских кредитов, ни займов.', 'Hisobotda bank kreditlari ham, qarzlar ham yo‘q.',
      'The filing shows no bank loans or other borrowings.');
  }
  if (code === 'interest_debt_to_equity' && v > 0) {
    const amount = v < 0.005 ? pick(lang, `меньше ${nf(0.01, lang)}`, `${nf(0.01, lang)} dan kam`, `less than ${nf(0.01, lang)}`) : nf(v, lang);
    return pick(lang, `На 1 сум капитала — ${amount} сум кредитов и займов.`,
      `Har 1 so‘m kapitalga — ${amount} so‘m kredit va qarz.`,
      `UZS ${amount} of loans and borrowings per UZS 1 of equity.`);
  }
  if (['de', 'liabilities_to_equity', 'debt_to_equity'].includes(code) && v >= 0) {
    return pick(lang, `На 1 сум собственного капитала приходится ${nf(v, lang)} сум обязательств.`,
      `Har 1 so‘m xususiy kapitalga ${nf(v, lang)} so‘m majburiyat to‘g‘ri keladi.`,
      `UZS ${nf(v, lang)} of liabilities per UZS 1 of equity.`);
  }
  if (code === 'cost_to_income' && v >= 0) {
    return pick(lang, `Из каждых 100 сум дохода ${nf(v, lang)} уходит на операционные расходы.`,
      `Har 100 so‘m daromadning ${nf(v, lang)} so‘mi operatsion xarajatlarga ketadi.`,
      `UZS ${nf(v, lang)} of every UZS 100 of income goes on operating costs.`);
  }
  return null;
}

// "Рентабельность капитала (ROE)" -> title "Рентабельность капитала", code "ROE".
// Only a short trailing code in brackets moves to the small line under the
// title; a bracketed phrase ("(на конец периода)") stays part of the name.
export function splitRatioName(name) {
  const text = String(name ?? '').trim();
  const match = /^(.+?)\s*\(([^()\s]{1,12}(?: [^()\s]{1,6})?)\)$/.exec(text);
  if (!match || !/[A-Z0-9]/.test(match[2])) return {title: text, code: null};
  return {title: match[1], code: match[2]};
}

export function latestQuoteDate(rows = []) {
  const dates = rows.flatMap(row => [row?.market_as_of, row?.estimate?.market_as_of, row?.last_verified?.market_as_of])
    .filter(date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(date)).map(date => date.slice(0, 10));
  return dates.length ? dates.sort().at(-1) : null;
}

export function dottedDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return match ? `${match[3]}.${match[2]}.${match[1]}` : iso || '';
}
