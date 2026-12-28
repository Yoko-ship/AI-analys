/**
 * issuer/model.js — what the catalogue issuer page needs to show the server's figures.
 *
 * Every indicator, rank and check is computed by the server
 * (/api/catalog/issuer/{T}/view and /compare, server/catalog/issuer_*.py);
 * this module only formats numbers and dates, names the metrics, and picks
 * which period to show (ТЗ §10.7: a component formats, it never computes).
 * Pure functions only: no React, no fetch.
 */
import { tashkentParts } from '../../../lib/tashkentTime.js';
import { localeOf, roundedDisplayValue } from '../../../lib/format.js';
import { lang, t, tn } from './i18n.js';

// ---------------------------------------------------------------- formatting
const NBSP = '\u00a0';
const loc = () => localeOf(lang());
const minus = s => s.replace(/^-/, '−').replace(/\s/g, NBSP);
/** Up to `d` decimals, none forced: «19,91», «7,5», «12» (the prototype's peer tables). */
export const nfMax = (v, d = 2) => minus(Number(v).toLocaleString(loc(), { maximumFractionDigits: d })).replace(/\s/g, NBSP);
export const nf = (v, d = 1) => minus(Number(v).toLocaleString(loc(), { minimumFractionDigits: d, maximumFractionDigits: d }));
export const pct = v => v == null || !Number.isFinite(v) ? '—' : nf(v, 2) + '%';
export const whole = v => minus(roundedDisplayValue(v).toLocaleString(loc()));
export const UNIT_FACTOR = { bn: 1e-3, mn: 1, th: 1e3 };
export const UNIT_LABEL = { bn: 'млрд', mn: 'млн', th: 'тыс.' };
/** A change with its sign, taken from what is printed: a change that rounds to zero is «0», never «+0» or «−0». */
export const signed = (v, text) => (!/[1-9]/.test(text) || !v ? '' : v > 0 ? '+' : '−') + text.replace(/^[−-]/, '');
const SCALES = ['bn', 'mn', 'th'];
/** The scale an amount opens in: a dollar is ≈12 000 sum, so dollars start one step lower. */
export const defaultScale = ccy => ccy === 'USD' ? 'mn' : 'bn';
/** A dollar is ≈12 000 sum: switching currency moves the scale one step so amounts keep their size. */
export const scaleForCurrency = (unit, from, to) => from === to ? unit
  : SCALES[Math.max(0, Math.min(2, SCALES.indexOf(unit) + (to === 'USD' ? 1 : -1)))];
/** «млрд сум», «млн $»: the amount unit of the chosen scale and currency. */
export const unitText = (unit, ccy) => `${t(UNIT_LABEL[unit])} ${ccy === 'USD' ? '$' : t('сум')}`;
/** A period as an address or a file name holds it: '2025', '2026-09-30'. */
export const paramFromKey = k => k ? k.replace(/^asof:/, '') : null;
/** An amount (in millions) as a number of the chosen scale, for a file; the figures are filed to the thousand. */
export const amountIn = (v, unit) => v == null || !Number.isFinite(v) ? null : Number((v * UNIT_FACTOR[unit]).toFixed(6));
/** ТЗ: от 100 — целое, от 10 — один знак, меньше 10 — до двух знаков; «−» минус. */
export function money(v, unit = 'bn') {
  if (v == null || !Number.isFinite(v)) return '—';
  const x = v * UNIT_FACTOR[unit], a = Math.abs(x);
  const body = a >= 100 ? roundedDisplayValue(a).toLocaleString(loc())
    : a.toLocaleString(loc(), { minimumFractionDigits: a >= 10 ? 1 : 0, maximumFractionDigits: a >= 10 ? 1 : 2 });
  // An amount that rounds to zero carries no sign: «0», never «−0».
  return (x < 0 && /[1-9]/.test(body) ? '−' : '') + body.replace(/\s/g, NBSP);
}
/** KPI digit size by length (20 / 16.5 / 14 px). */
export const kpiSize = text => text.length > 12 ? 'xl' : text.length > 8 ? 'lng' : '';
const MON = ['янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июн.', 'июл.', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'];
export const dfmt = (s, y = true) => { if (!s) return '—'; const [Y, M, D] = String(s).slice(0, 10).split('-'); return `${+D} ${t(MON[+M - 1])}${y ? ' ' + Y : ''}`; };
/** A moment the server names in UTC, on Tashkent's clock: «18 дек. 2026, 16:28». */
export const stampText = iso => { const at = tashkentParts(iso); return at && `${dfmt(at.day)}, ${at.time}`; };
/** An amount per share: whole from 1000, two decimals, and below a tenth its first two digits rather than «0». */
export const perShare = v => v == null ? '—' : Math.abs(v) >= 1000 ? whole(v)
  : minus(v.toLocaleString(loc(), Math.abs(v) < 0.1 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 2 }));
/** A ratio: «>100» for a tiny-profit P/E (ТЗ §5 names no other), whole from 100, else one or two decimals. */
export const fmtRatio = (v, u, k) => v == null ? '—' : k === 'pe' && v > 100 ? '>100' : Math.abs(v) >= 100 ? whole(v) : nf(v, u === '×' ? 2 : 1);
/** A percentile as the page says it: «70%». */
export const share = v => v == null ? '' : `${roundedDisplayValue(v)}%`;

// --------------------------------------------------------------- period grid
/** The server's grid with labels in the page's language: '2024', «9 мес. 2026». */
export function labelGrid(g) {
  const short = g.keys.map((k, i) => i === g.ytd ? t('{m} мес. {y}', { m: g.months, y: k.slice(5, 9) }) : k);
  const index = Object.fromEntries(g.keys.map((k, i) => [k, i]));
  return { ...g, short, index, n: g.keys.length, all: g.keys.map((_, i) => i) };
}
/** The quarter columns of «Кварталы»: '2025-12-31' → «4 кв. 2025». */
export function quarterGrid(keys) {
  const short = keys.map(k => t('{q} кв. {y}', { q: Math.ceil(+k.slice(5, 7) / 3), y: k.slice(0, 4) }));
  return { keys, short, ytd: -1, n: keys.length, all: keys.map((_, i) => i) };
}
/** «9 мес. 2026» → «9м 2026» (axis), «9м» when a year has less than 56 px. */
export const axisLabel = (grid, i, narrow = false) => i === grid.ytd ? (narrow ? t('{m}м', { m: grid.months }) : t('{m}м {y}', { m: grid.months, y: grid.keys[i].slice(5, 9) })) : grid.short[i];

// ------------------------------------------------------------------ issuer
/** One issuer as the tabs read it, from /api/catalog/issuer/{T}/view. */
export function company(ticker, view) {
  const grid = labelGrid(view.grid);
  const co = { ticker, kind: view.kind, grid, d: view.lines || {}, hist: view.hist || [], checked: view.checked || null, plOk: view.plOk || null, eps: view.eps || [], de: view.de || [], plFiled: view.plFiled || null, held: view.held || {},
    bad: view.badBal || [], avail: view.avail || [], auto: view.auto ?? 0, dq: view.dq || view.why || [], reports: view.reports || null, audit: view.audit || [], auditIssuer: view.auditIssuer || [], pl: view.pl || [], bs: view.bs || { periods: [] }, rates: view.rates || null,
    // The unified calculation: the last column's twelve months with their marks, and the periods whose own report is wrong.
    twelve: view.twelve || null, spoiled: view.twelve ? view.bad || {} : {}, // the old calculation has no marks
    // Lines a check refused, where the page has no figure: {line: [null | {v, reason}]}, `v` as filed or null where none may be shown (server: issuer_view.lines_as_filed).
    asFiled: view.asFiled || {},
    // What the filing says where a line of it was corrected: {line: [null | {filed, reason, calc?}]} (server: issuer_model.corrected).
    corrected: view.corrected || {},
    // What is wrong with the revenue of the year before the first one, where growth lacks it (server: issuer_view.opening_gap).
    opening: view.opening || null };
  co.g = (k, i) => (co.d[k] ? co.d[k][i] : null) ?? null;
  /** The amount the page shows: the usable one, else the one the report files though its lines do not add up. */
  co.shown = (k, i) => co.g(k, i) ?? co.asFiled[k]?.[i]?.v ?? null;
  /** Why the shown amount carries a mark, null for a sound one. */
  co.filedMark = (k, i) => { const x = co.asFiled[k]?.[i]; return x?.v != null ? whyFiled(x, grid.short[i]) : null; };
  return co;
}
/** Why the filing's own lines disagree about an amount that is shown as filed (financial_columns.as_filed). */
export const DOUBT = {
  SOURCE_BALANCE_MISMATCH: 'активы не равны обязательствам и капиталу', SOURCE_ASSET_SUBTOTAL_MISMATCH: 'итог активов не равен сумме разделов',
  SOURCE_PASSIVE_TOTAL_MISMATCH: 'итог пассива не равен сумме разделов', SOURCE_RESERVE_MISMATCH: 'страховые резервы за вычетом доли перестраховщиков не равны чистым резервам',
  SOURCE_INSURANCE_BALANCE_MISMATCH: 'активы не равны капиталу, страховым резервам и обязательствам',
  SOURCE_GROSS_PROFIT_MISMATCH: 'выручка минус себестоимость не равна валовой прибыли',
  SOURCE_OPERATING_PROFIT_MISMATCH: 'валовая прибыль минус расходы периода плюс прочие доходы не равна прибыли от основной деятельности',
  SOURCE_NET_PROFIT_MISMATCH: 'прибыль до налога минус налог не равна чистой прибыли',
  LINE_CHECK_FAILED: 'строка не равна сумме своих строк', LINES_COPIED: 'та же сумма стоит в другой строке или в прошлом отчёте', BALANCE_NOT_SOUND: 'баланс за этот период не сходится',
};
/** What an amount shown as filed says of itself; `calc` is a quarter struck from two filed running totals. */
export const whyFiled = (x, p) => t(x.calc ? 'Разница двух отчётов, {p}, но строки отчёта не сходятся: {why}' : 'Сумма как в отчёте за {p}, но строки отчёта не сходятся: {why}',
  { p, why: t(DOUBT[x.reason] || 'строки отчёта противоречат друг другу') });
/** What is said of a corrected amount; `filed` is the report's own one, printed with its unit. */
export const whyCorrected = (x, filed) => x.reason === 'PRIOR_YEAR_COST'
  ? t(x.calc ? 'Исправлено: по суммам из отчётов вышло бы {v}, но в один из них попала сумма за прошлый год'
    : 'Исправлено: в отчёте указано {v}, это сумма за прошлый год. Новая сумма сходится с выручкой и валовой прибылью того же отчёта', { v: filed })
  : t(x.calc ? 'Исправлено: по суммам из отчётов вышло бы {v}' : 'Исправлено: в отчёте указано {v}', { v: filed });
export const history = co => co.hist;
export const bankChecked = co => co.checked || [];
export const bankPlOk = (co, i) => !!co.plOk?.[i];
export const badBal = (co, i) => i < 0 || i >= co.grid.n || co.bad[i] !== false;
/** Whether a total of the balance is missing because the company's filings give different amounts. */
export const balanceDiffers = (co, i, reason = 'CONFLICTING_SOURCE_VALUES') => (co.kind === 'bank' ? ['A', 'L', 'E'] : ['F1400', 'F1770', 'F1480']).some(k => co.asFiled[k]?.[i]?.reason === reason);
/** Whether it is missing because one of the filings that give it is empty there or fails its own sums. */
export const balanceUnsound = (co, i) => balanceDiffers(co, i, 'FILING_UNSOUND');
export const availYears = co => co.avail;
export const autoYear = co => co.auto;
export function selYear(co, wanted) {
  return wanted != null && co.avail.includes(wanted) ? wanted : co.auto;
}
/** The wanted period if it has the data, else the nearest one (the later on a tie). */
export function nearIdx(co, want, ok) {
  if (ok(want)) return want;
  let best = null;
  for (let i = 0; i < co.grid.n; i++) if (ok(i) && (best == null || Math.abs(i - want) < Math.abs(best - want) || (Math.abs(i - want) === Math.abs(best - want) && i > best))) best = i;
  return best == null ? want : best;
}
/** Whether the period's report has an income statement (server: issuer_view.pl_filed). */
export const plReported = (co, i) => i >= 0 && i < co.grid.n
  && (co.plFiled ? !!co.plFiled[i] : Object.keys(co.d).some(k => (co.kind === 'bank' ? k === 'NP' : k.startsWith('F2')) && co.g(k, i) != null));
/** Whether the page shows it: a period whose starting total is withheld has one, and says which line is missing. */
export const plShown = (co, i) => plReported(co, i)
  && (co.kind !== 'bank' || bankPlOk(co, i));
/** The period every profit and loss view shows: the wanted one if it has an income statement, else the nearest. */
export const plIdx = (co, want) => nearIdx(co, want, i => plShown(co, i));
export function perIdx(co, want, need) {
  return nearIdx(co, want, i => need.every(k => co.g(k, i) != null) && !(need.includes('F1400') && badBal(co, i)));
}

// ------------------------------------------------------------ metric sets
export const MX = [
  ['Рост', [['rg', 'Рост выручки', '%', 1, 'к прошлому году']]],
  ['Рентабельность', [['gm', 'Валовая маржа', '%', 1, 'выручка минус себестоимость'], ['om', 'Операционная маржа', '%', 1, 'прибыль от основной деятельности'], ['nm', 'Чистая маржа', '%', 1, 'чистая прибыль к выручке'], ['roe', 'ROE', '%', 1, 'прибыль за 12 месяцев на капитал'], ['roa', 'ROA', '%', 1, 'прибыль за 12 месяцев на активы']]],
  ['Устойчивость', [['de', 'Долг / капитал', '×', -1, 'обязательства на 1 сум капитала'], ['er', 'Капитал / активы', '%', 1, 'доля своих денег'], ['cr', 'Текущая ликвидность', '×', 1, 'оборотные активы к краткосрочным долгам'], ['ic', 'Покрытие процентов', '×', 1, 'операционная прибыль к процентам']]],
  ['Эффективность', [['at', 'Оборачиваемость активов', '×', 1, 'выручка за 12 месяцев на 1 сум активов']]],
  ['Оценка рынком', [['pe', 'P/E', '×', -1, 'цена к прибыли'], ['pb', 'P/B', '×', -1, 'цена к капиталу'], ['dy', 'Див. доходность', '%', 1, 'последний дивиденд к цене']]],
];
export const SM = [['rg', 'Рост выручки', 1], ['gm', 'Валовая маржа', 1], ['om', 'Опер. маржа', 1], ['nm', 'Чистая маржа', 1], ['roe', 'ROE', 1], ['roa', 'ROA', 1], ['de', 'Долг/капитал', -1], ['er', 'Капитал/активы', 1], ['cr', 'Ликвидность', 1], ['ic', 'Покрытие %', 1], ['at', 'Оборачиваемость', 1]];
export const BMX = [
  ['Рост', [['lg', 'Рост кредитов', '%', 1, 'кредитный портфель к концу прошлого года'], ['dg', 'Рост депозитов', '%', 1, 'депозиты клиентов к концу прошлого года']]],
  ['Доходность', [['nim', 'NIM — чистая процентная маржа', '%', 1, 'ЧПД к средним процентным активам (стр. 2+3+4а+5а+6+7+8а формы №1)'], ['yiea', 'Доходность процентных активов', '%', 1, 'процентные доходы к средним процентным активам'], ['yl', 'Доходность кредитов', '%', 1, 'процентный доход по кредитам к портфелю'], ['cof', 'Стоимость фондирования', '%', -1, 'процентные расходы к обязательствам'], ['spr', 'Процентный спред', 'п.п.', 1, 'доходность кредитов минус стоимость фондирования'], ['nis', 'Доля непроцентных доходов', '%', 1, 'комиссии, валюта и прочее в операционном доходе']]],
  ['Эффективность', [['cir', 'Расходы к доходам', '%', -1, 'операционные расходы к операционному доходу'], ['roe', 'ROE', '%', 1, 'прибыль за 12 месяцев на капитал'], ['roa', 'ROA', '%', 1, 'прибыль за 12 месяцев на активы']]],
  ['Качество кредитов', [['cor', 'Стоимость риска', '%', -1, 'новые резервы к кредитному портфелю, без учёта возвратов'], ['res', 'Резервы к кредитам', '%', -1, 'накопленные резервы к портфелю']]],
  ['Структура активов', [['iea', 'Процентные активы', '%', 1, 'доля активов, которые приносят процентный доход']]],
  ['Фондирование и капитал', [['ldr', 'Кредиты к депозитам', '%', -1, 'кредиты на 100 сум депозитов клиентов'], ['dsh', 'Депозиты в фондировании', '%', 1, 'доля депозитов клиентов в обязательствах'], ['tdsh', 'Срочные депозиты', '%', 1, 'доля срочных в депозитах клиентов — чем больше, тем стабильнее'], ['er', 'Капитал к активам', '%', 1, 'доля собственного капитала'], ['liq', 'Ликвидные активы', '%', 1, 'касса, ЦБ и банки к активам']]],
  ['Оценка рынком', [['pe', 'P/E', '×', -1, 'цена к прибыли'], ['pb', 'P/B', '×', -1, 'цена к капиталу'], ['dy', 'Див. доходность', '%', 1, 'последний дивиденд к цене']]],
];
export const BSM = [['lg', 'Рост кредитов', 1], ['dg', 'Рост депозитов', 1], ['nim', 'NIM', 1], ['iea', 'Процентные активы', 1], ['spr', 'Спред', 1], ['nis', 'Непроц. доходы', 1], ['cir', 'Расходы/доходы', -1], ['roe', 'ROE', 1], ['roa', 'ROA', 1], ['cor', 'Стоимость риска', -1], ['res', 'Резервы', -1], ['ldr', 'Кредиты/депозиты', -1], ['er', 'Капитал/активы', 1], ['liq', 'Ликвидность', 1]];
/** Short name of a metric of either kind (the industrial name wins for shared keys). */
export const metricName = (bank, k) => (bank ? BSM : SM).find(m => m[0] === k)?.[1] || ([...MX, ...BMX].flatMap(g => g[1]).find(m => m[0] === k)?.[1]) || k;
/** Unit of a metric key in a kind's table. */
export const metricUnit = (bank, k) => (bank ? BMX : MX).flatMap(g => g[1]).find(m => m[0] === k)?.[2] || '%';

// ------------------------------------------------------------ data quality
export const DQROWS = [['have', 'Отчёт есть', 'годовой или за 9 месяцев'], ['bal', 'Баланс сходится', 'активы = капитал + обязательства'], ['part', 'Цифры сайта: итоги = сумма частей', 'строки разделов, как их показывает сайт'], ['pl', 'Арифметика ОПУ', 'выручка → прибыль'], ['next', 'Сверка соседних отчётов', 'конец года = начало следующего'], ['zero', 'Нет нулей вместо пропусков', 'пустое значение записано как 0'], ['jump', 'Нет скачков в разы', 'ошибка в тысячах / миллионах'], ['filing', 'Отчёт эмитента без ошибок', 'итоги = сумма строк в самом отчёте']];
/** A report's period key as the page names it: '2018', «6 мес. 2025». */
export const periodName = k => /^(asof:)?\d{4}-\d{2}-\d{2}$/.test(k || '') ? t('{m} мес. {y}', { m: +k.slice(-5, -3), y: k.slice(-10, -6) }) : (k || '');
/** The auditor's balance period: '2025A' → 2025, '2026Q3' → «9 мес. 2026». */
export const auditPeriodName = p => {
  const m = /^(\d{4})(?:Q([1-4])|A)?$/.exec(p || '');
  return !m ? (p || '') : m[2] && m[2] !== '4' ? t('{m} мес. {y}', { m: m[2] * 3, y: m[1] }) : m[1];
};
/** The grid key a balance period of the auditor names: '2025A' ↔ '2025', '2026Q3' ↔ 'asof:2026-09-30'. */
const auditKey = k => /^\d{4}$/.test(k) ? `${k}A` : /^asof:(\d{4})-(\d{2})/.test(k) ? `${k.slice(5, 9)}Q${Math.ceil(+k.slice(10, 12) / 3)}` : k;
/** The statement layer's reason for refuting a balance total, in words. */
const REFUTED = {
  SOURCE_BALANCE_MISMATCH: 'активы не равны обязательствам и капиталу', SOURCE_ASSET_SUBTOTAL_MISMATCH: 'итог активов не равен сумме разделов',
  SOURCE_PASSIVE_TOTAL_MISMATCH: 'итог пассива не равен сумме разделов', EMPTY_BANK_BALANCE_COLUMN: 'графа баланса в отчёте пуста',
};
/** «итог стр. 400 снят: итог активов не равен сумме разделов» for the refuted lines of a check. */
const refutedText = a => {
  const why = [...new Set((a.refuted || []).map(l => a.reasons?.[l]).filter(r => REFUTED[r]).map(r => t(REFUTED[r])))];
  const r = (a.refuted || []).join(', ');
  return why.length ? t('итог стр. {r} снят: {why}', { r, why: why.join('; ') }) : t('итог стр. {r} снят проверкой отчёта', { r });
};
/** Why a period's balance is not on the page, in a few words (the tabs' «показан …» line). */
export function balanceWhy(co, i) {
  const c = co.dq.find(x => x.y === i && x.row === 'bal' && (!x.lvl || x.lvl === 'block' || ['balance_not_shown', 'balance_filings_differ', 'balance_filing_unsound'].includes(x.code))), a = c?.args || {};
  if (!c) return co.dq.some(x => x.y === i && x.code === 'report_unreadable') ? t('отчёт есть, но цифры не прочитаны') : co.dq.some(x => x.y === i && x.row === 'have') ? t('отчёта нет')
    : co.bs?.periods?.[i] ? t('отчёт о прибылях за период не используется') : t('баланса нет или он не сходится');
  if (c.code === 'balance_not_shown') return t('баланс из отчёта не прочитан');
  if (c.code === 'balance_filings_differ') return t('в отчётах компании разные суммы баланса');
  if (c.code === 'balance_filing_unsound') return t('баланс в одном из отчётов неполный или не сходится');
  if (c.code.endsWith('total_missing')) return t('в балансе нет итога обязательств или капитала');
  if (c.code === 'noncurrent_above_total') return t('внеоборотные активы больше итога баланса');
  if (c.code === 'balance_refuted' && a.pct != null && a.pct <= 1) return refutedText(a);
  if (a.equity_is_profit) return t('баланс не сходится: разница {p}%, в строке капитала — прибыль периода', { p: nf(a.pct, 1) });
  return a.pct == null ? t('баланс не сходится: активы равны нулю') : t('баланс не сходится: разница {p}%', { p: nf(a.pct, 1) });
}
/** The auditor's warnings the page can word, each in its own terms (server: issuer_view.audit_findings). */
const AUDIT_TEXT = {
  'FIN-03': (a, money) => {
    const [f, u] = money(a.scaled, a.annual_revenue);
    return t('выручка за {m} мес. в пересчёте на год {s} {u} расходится с годовой {a} {u} больше чем в {x} раз', { m: a.months, s: f(a.scaled), a: f(a.annual_revenue), u, x: a.limit });
  },
  'FIN-04': (a, money) => {
    const [f, u] = money(a.gross_profit, a.revenue);
    return t('валовая прибыль {g} {u} больше выручки {r} {u}', { g: f(a.gross_profit), r: f(a.revenue), u });
  },
  'FIN-07': (a, money) => {
    const [f, u] = money(a.revenue, a.annual_revenue);
    return t('выручка с начала года {r} {u} больше годовой {a} {u}', { r: f(a.revenue), a: f(a.annual_revenue), u });
  },
  'FIN-20': (a, money) => {
    const [f, u] = money(a.revenue);
    return t('выручка отрицательна: {r} {u}', { r: f(a.revenue), u });
  },
  'FIN-05': (a, money) => {
    const [f, u] = money(a.net_income, a.gross_profit);
    return t('чистая прибыль {n} {u} больше валовой прибыли {g} {u}', { n: f(a.net_income), g: f(a.gross_profit), u });
  },
};
/**
 * What the auditor says of the issuer as a whole (server issuer_view.
 * issuer_findings): a stale latest report, no annual report at all. Not an
 * error of a column, so said on its own line and never counted in one.
 */
const ISSUER_TEXT = {
  'FIN-08': a => t('последний отчёт — за {p}: с конца периода прошло {a} мес., допустимо {m}; новее отчёта нет', { p: auditPeriodName(a.period), a: a.age_months, m: a.limit }),
  'FIN-09': a => a.first ? t('годового отчёта нет ни за один год с {y} — только промежуточные', { y: auditPeriodName(a.first) })
    : t('годового отчёта нет ни за один год — только промежуточные'),
};
/** Years in a row as one: «2022–2025», «2019, 2021». */
const yearsText = list => list.map(Number).reduce((runs, y) => { const r = runs.at(-1); if (r && r[1] === y - 1) r[1] = y; else runs.push([y, y]); return runs; }, [])
  .map(([a, b]) => a === b ? `${a}` : `${a}–${b}`).join(', ');
/** Which annual reports are missing and which report is the last (server: issuer_view.reports_told); null when nothing is. */
export function reportsText(r) {
  if (!r) return null;
  const u = yearsText(r.unread || []), a = yearsText(r.absent || []);
  const missing = u && a ? t('Годовой отчёт за {u} не прочитан, за {a} нет.', { u, a }) : u ? t('Годовой отчёт за {u} не прочитан.', { u }) : a ? t('Нет годового отчёта за {a}.', { a }) : null;
  return [missing, r.last && t('Последний отчёт: {p}.', { p: periodName(r.last) }), r.old && t('Новее отчёта компания не публиковала.')].filter(Boolean).join(' ') || null;
}
export const issuerText = w => ISSUER_TEXT[w.rule]?.(w.args || {}) ?? null;
/** An auditor's warning in the page's language; the period is the table's column, said beside it. */
export const auditText = (w, unit = 'mn', ccy = 'UZS') => AUDIT_TEXT[w.rule]?.(w.args || {}, (...v) => {
  // The page's unit, or a finer one where it would show an amount the rule compares as 0
  // (a 4 mn gross profit on a page in billions).
  const fine = ['bn', 'mn', 'th'].slice(Math.max(['bn', 'mn', 'th'].indexOf(unit), 0))
    .find(u => v.every(x => x == null || !x || Math.abs(x * UNIT_FACTOR[u]) >= 0.1)) || 'th';
  return [x => money(x, fine), unitText(fine, ccy)];
}) ?? null;
/**
 * The Quality tab's summary: what the site auditor finds on the page's own
 * lines (`co.audit`, server issuer_view.audit_findings), each placed in a
 * column of the table and worded per rule — a balance the table marks ✕
 * (FIN-01, said as the tabs say it), the statement rules run when the page was
 * built. What it says of the issuer as a whole (`issuer`: a stale report) is
 * listed apart and not counted. The stored run's findings (SRC-03, MKT-11, FIN-12 …) read data the
 * table does not show and name none of its periods, so they are neither
 * counted nor listed, whatever run the badge comes from.
 */
export function qualitySummary(badge, co, grid, unit = 'mn', ccy = 'UZS') {
  const keys = co.grid.keys;
  const placed = (co.audit || []).filter(w => w.y >= 0 && w.y < keys.length && (w.rule === 'FIN-01' || AUDIT_TEXT[w.rule]));
  const item = w => ({ rule: w.rule, y: w.y, p: grid.short[w.y], text: w.rule === 'FIN-01' ? balanceWhy(co, w.y) : auditText(w, unit, ccy) });
  const blockList = placed.filter(w => w.lvl === 'block').map(item);
  const warnList = placed.filter(w => w.lvl === 'warn').map(item);
  // What the page withholds: every reported period the «Баланс» tab leaves out, and the board's fields.
  const reported = grid.all.filter(j => !co.dq.some(x => x.y === j && x.row === 'have'));
  const last = reported[reported.length - 1];
  const hiddenBal = reported.filter(j => !co.bs.periods[j]).map(j => {
    const shown = nearIdx(co, j, k => !!co.bs.periods[k]);
    return j === last && co.bs.periods[shown] && shown !== j ? t('баланс за {p} (показан {q})', { p: grid.short[j], q: grid.short[shown] }) : t('баланс за {p}', { p: grid.short[j] });
  });
  // A balance shown from the next year's opening, as the company page shows it.
  const settled = co.dq.filter(c => c.code === 'balance_from_next_opening' && c.y >= 0)
    .map(c => t('баланс за {p} — по входящему остатку отчётов за {q}', { p: grid.short[c.y], q: (c.args?.periods || []).map(auditPeriodName).join(', ') }));
  const issuer = (co.auditIssuer || []).map(issuerText).filter(Boolean);
  return { blocking: blockList.length, warnings: warnList.length, blockList, warnList, issuer, hiddenBal, settled, fields: badge?.metrics_withheld || [] };
}
/** The income statement lines of a catch-all note: the «прочие» line and the total it is measured on. */
const CATCH_NAME = {
  other_operating_expense: 'Прочие операционные расходы', other_operating_income: 'Прочие доходы от основной деятельности',
  other_finance_income: 'Прочие доходы от финансовой деятельности', other_finance_cost: 'Прочие расходы по финансовой деятельности',
  other_insurance_income: 'Другие доходы от оказания страховых услуг', operating_expenses: 'Расходы периода',
  revenue: 'Выручка', net_insurance_revenue: 'Выручка', finance_income: 'Доходы от финансовой деятельности', finance_cost: 'Расходы по финансовой деятельности',
  // The bank form's own names (BANK_PL 4д, 4е, 5д, 5е; 1к, 1л, 2и, 2к).
  other_noninterest_income: 'Другие беспроцентные доходы', noninterest_income: 'Итого беспроцентных доходов',
  other_noninterest_expense: 'Другие беспроцентные расходы', noninterest_expense: 'Итого беспроцентных расходов',
  other_interest_income: 'Другие процентные доходы', interest_income: 'Итого процентных доходов',
  other_interest_expense: 'Другие процентные расходы', interest_borrowings_total: 'Итого процентных расходов по займам',
};
export const FORM_NAME = { BANK_BS: 'Баланс банка', BANK_PL: 'Отчёт о прибылях банка', F1: 'Форма 1 (баланс)', F2: 'Форма 2 (финансовые результаты)', INSURANCE_BS: 'Баланс страховщика', INSURANCE_PL: 'Отчёт о прибылях страховщика' };
/** A line of the page by its key: a bank's row or an enterprise's form line. */
const lineName = k => t(BANK_ROWS.bs.find(r => r[0] === k)?.[1] || LABEL[k] || k);
/** «14. Итого активов\t», «Всего по активу баланса (стр.130+стр.390)» → the words alone. */
const lineTitle = (s, line) => LABEL[`F1${line}`] ? lineName(`F1${line}`) : t(String(s || "").replace(/^\s*\d+[а-я]?\.\s*/i, "").replace(/\s*\(стр[^)]*\)\s*$/i, "").trim());
/** A bank form's line number in the page's script: 4а in Russian, 4a in Uzbek and English. */
const LAT = 'abvgdejziykl'; // U+0430 … U+043B
const lineNo = n => lang() === 'ru' ? String(n ?? '') : String(n ?? '').replace(/[\u0430-\u043b]/g, ch => LAT[ch.charCodeAt(0) - 0x430]);
/** Lines of a total, a leading minus for one taken off: 1 + 2 − 3а. */
const formula = parts => (Array.isArray(parts) ? parts : []).map((p, i) => p.startsWith('-') ? `− ${lineNo(p.slice(1))}` : i ? `+ ${lineNo(p)}` : lineNo(p)).join(' ');
/** The server's structured check in words; amounts in the chosen unit. */
export function dqText(c, short, unit, U) {
  const f = v => money(v, unit), a = c.args || {}, y = short[c.y];
  const form = t(FORM_NAME[a.form] || a.form || '');
  const opening = s => a.col === 'previous' ? t('{s} (графа «на начало периода»)', { s }) : s;
  const T = {
    no_report: () => t('Нет отчёта за {y}', { y }),
    report_unreadable: () => t('Отчёт за {y} есть, но цифры не прочитаны', { y }),
    pretax_below_net: () => t('Прибыль до налога в отчёте {p}, а чистая прибыль {n} {u}: строка прибыли до налога, похоже, не заполнена', { p: f(a.pretax), n: f(a.net), u: U }),
    // One period in two reports: the year's own close and what the later reports open with.
    close_shifted: () => t('{name}: в отчёте за {y} {f} {u}, а в других отчётах ({n}) — {g} {u}: суммы расходятся в {x} раз', { name: lineTitle(a.name, a.line), y, f: f(a.filed), g: f(a.agreed), u: U, n: a.reports, x: a.factor }),
    close_restated: () => t('{name}: на конец {y} в отчёте {f} {u}, а в следующих отчётах на ту же дату — {g} {u}', { name: lineTitle(a.name, a.line), y, f: f(a.filed), g: f(a.agreed), u: U }),
    no_annual_report: () => t('Нет цифр годового отчёта за {y}', { y }),
    // Zero assets beside filed liabilities have no percentage (pct is null).
    bank_balance_gap: () => a.pct == null ? t('Активы {a}, обязательства + капитал {s} {u}', { a: f(a.assets), s: f(a.sides), u: U })
      : t('Активы {a}, обязательства + капитал {s} {u} — разница {p}%', { a: f(a.assets), s: f(a.sides), u: U, p: nf(a.pct, 1) }),
    balance_gap: () => a.pct == null ? t('Активы {a}, капитал + обязательства {s} {u}', { a: f(a.assets), s: f(a.sides), u: U })
      : t('Активы {a}, капитал + обязательства {s} {u} — разница {p}%', { a: f(a.assets), s: f(a.sides), u: U, p: nf(a.pct, 1) }),
    balance_drift: () => t('Активы и пассивы расходятся на {p}%', { p: nf(a.pct, 1) }),
    // Totals the statement layer refuted, quoted as filed (the tabs leave the period out).
    balance_refuted: () => {
      const [la, ll, le] = a.lines || [], s = { a: f(a.assets), la, l: f(a.liabilities), ll, e: f(a.equity), le, sum: f(a.sides), u: U };
      const base = a.pct != null && a.pct > 1 ? t('Баланс не показан: в отчёте активы {a} (стр. {la}), обязательства {l} (стр. {ll}) + капитал {e} (стр. {le}) = {sum} {u} — разница {p}%', { ...s, p: nf(a.pct, 1) })
        : a.pct == null ? t('Баланс не показан: в отчёте активы {a} (стр. {la}), обязательства {l} (стр. {ll}) + капитал {e} (стр. {le}) = {sum} {u}', s)
          // Assets equal liabilities and equity here: the sentence names the total that disagrees, not these.
          : a.passive != null ? t('Баланс не показан: итог пассива (стр. 780) в отчёте {p}, а активы (стр. {la}) — {a} {u}', { ...s, p: f(a.passive) })
            : t('Баланс не показан: {why}. Активы в отчёте — {a} {u} (стр. {la})', { ...s, why: refutedText(a) });
      return a.equity_is_profit ? `${base}. ${t('В строке капитала записана чистая прибыль периода.')}` : base;
    },
    bank_balance_total_missing: () => t('В балансе нет итога обязательств или капитала'),
    balance_total_missing: () => t('В балансе нет итога капитала или обязательств'),
    loans_unfilled: () => t('Чистые кредиты не определить: строка 7г пустая или мала, а строк 7а и 7в, чтобы её проверить, нет'),
    deposits_split: () => t('Депозиты по видам ({p}) не сходятся с итогом депозитов ({s} {u})', { p: f(a.parts), s: f(a.total), u: U }),
    earning_assets_range: () => t('Процентные активы вне 30–105% активов — строки 2–8а, похоже, заполнены с ошибкой'),
    interest_income_nonpositive: () => t('Процентные доходы нулевые или отрицательные'),
    interest_income_units: () => t('Процентные доходы в разы меньше соседних лет — похоже на ошибку в единицах; отчёт о прибылях за этот период не используется'),
    profit_above_pretax: () => t('Чистая прибыль больше прибыли до налога'),
    zero_for_empty: () => t('Ноль вместо пустого значения'),
    assets_jump: () => t('Активы изменились в {n} раз за год — похоже на ошибку в единицах', { n: nf(a.times, 0) }),
    noncurrent_above_total: () => t('Внеоборотные активы ({n}) больше итога баланса ({a} {u})', { n: f(a.noncurrent), a: f(a.assets), u: U }),
    asset_sections: () => t('Внеоборотные + оборотные ({s}) не равны итогу активов ({a} {u})', { s: f(a.sections), a: f(a.assets), u: U }),
    gross_profit: () => t('Выручка − себестоимость = {c}, а валовая прибыль в отчёте {g} {u}', { c: f(a.computed), g: f(a.filed), u: U }),
    operating_profit: () => t('Валовая прибыль − расходы периода + прочие доходы = {c}, а прибыль от основной деятельности в отчёте {g} {u}', { c: f(a.computed), g: f(a.filed), u: U }),
    net_profit: () => t(a.other ? 'Прибыль до налога − налог − прочие платежи из прибыли = {c}, а чистая прибыль {g} {u}' : 'Прибыль до налога − налог = {c}, а чистая прибыль {g} {u}', { c: f(a.computed), g: f(a.filed), u: U }),
    revenue_zero: () => t('Выручка = 0 при ненулевых соседних годах — вероятно, ноль вместо пропуска'),
    assets_zero: () => t('Активы = 0 при ненулевых соседних годах — вероятно, ноль вместо пропуска'),
    revenue_jump: () => t('Выручка изменилась в {n} раз за год', { n: nf(a.times, 0) }),
    line_zero_gap: () => a.before == null || a.after == null
      ? t('{line}: 0, а в соседнем отчёте {v} {u} — сумма, похоже, записана в другую строку', { line: lineName(a.line), v: f(a.before ?? a.after), u: U })
      : t('{line}: 0 между {b} и {a} {u} в соседних периодах — сумма, похоже, записана в другую строку', { line: lineName(a.line), b: f(a.before), a: f(a.after), u: U }),
    balance_from_next_opening: () => t('Итог активов за {p} взят из входящего остатка отчётов за {q}: {a} {u} — столько же, сколько обязательства и капитал; в отчёте за {p} записано {f} {u}',
      { p: y, q: (a.periods || []).map(auditPeriodName).join(', '), a: f(a.assets), f: f(a.filed), u: U }),
    balance_filings_differ: () => t('В отчётах компании разные суммы баланса на эту дату, поэтому он не показан'),
    balance_filing_unsound: () => t('Баланс на эту дату в одном из отчётов неполный или не сходится, поэтому он не показан'),
    balance_not_shown: () => t('Отчёт за период загружен, но баланс из него не прочитан — на вкладке «Баланс» этого периода нет'),
    // Errors in the issuer's own report, shown as filed (src: 'issuer').
    filing_sum: () => opening(t('{form}, стр. {l}: в отчёте {g}, а сумма строк {parts} — {c} {u} (разница {d})', { form, l: lineNo(a.line), g: f(a.filed), parts: formula(a.parts), c: f(a.computed), u: U, d: f(a.diff) })),
    filing_net: () => opening(t('{form}, стр. {l}: в отчёте {g}, а брутто (стр. {gross}) минус резерв (стр. {r}) — {c} {u} (разница {d})', { d: f(a.diff), form, l: lineNo(a.line), g: f(a.filed), gross: (a.gross_lines || []).map(lineNo).join(' + '), r: lineNo(a.reserve_line), c: f(a.computed), u: U })),
    filing_reserve_added: () => opening(t('{form}, стр. {l}: резерв {r} прибавлен к брутто, а не вычтен — в отчёте {g}, должно быть {c} {u}', { form, l: lineNo(a.line), r: f(a.reserve), g: f(a.filed), c: f(a.computed), u: U })),
    filing_gross_in_header: () => opening(t('{form}, стр. {l} (брутто) = 0, а сумма {h} {u} записана в заголовочную стр. {hl}', { form, l: lineNo(a.line), h: f(a.header_value), u: U, hl: lineNo(a.header) })),
    filing_opening_empty: () => t('{form}: графа «на начало периода» заполнена нулями во всех строках', { form }),
    // A catch-all line of the issuer's income statement that holds most of its total (a note, not an error).
    filing_catch_all: () => /revenue$/.test(a.total_metric || '') ? (a.pct >= 200
      ? t('{form}, стр. {l} «{name}»: {v} {u} — в {n} {x} больше выручки (стр. {tl}), без расшифровки', { form, l: lineNo(a.line), name: t(CATCH_NAME[a.metric] || a.metric || ''), v: f(a.filed == null ? null : Math.abs(a.filed)), u: U, n: nf(a.pct / 100, 0), x: tn(roundedDisplayValue(a.pct / 100, 0), 'раз', 'раза', 'раз'), tl: lineNo(a.total) })
      : t('{form}, стр. {l} «{name}»: {v} {u} — {p}% выручки (стр. {tl}), без расшифровки', { form, l: lineNo(a.line), name: t(CATCH_NAME[a.metric] || a.metric || ''), v: f(a.filed == null ? null : Math.abs(a.filed)), u: U, p: nf(a.pct, 0), tl: lineNo(a.total) }))
      : t('{form}, стр. {l} «{name}»: {v} {u} — {p}% строки {tl} «{total}», без расшифровки',
      { form, l: lineNo(a.line), name: t(CATCH_NAME[a.metric] || a.metric || ''), v: f(a.filed == null ? null : Math.abs(a.filed)), u: U, p: nf(a.pct, 0), tl: lineNo(a.total), total: t(CATCH_NAME[a.total_metric] || a.total_metric || '') }),
  };
  return (T[c.code] || (() => c.code))();
}

// ------------------------------------------------------- withheld P&L base
/** The total a period's «Мост» and «Поток» start from, by the line that is missing (server: issuer_view._withheld). */
const WITHHELD_NAME = {
  NI: 'Непроцентные доходы (стр. {l}) не показаны', II: 'Процентные доходы (стр. {l}) не показаны', F2010: 'Выручка (стр. {l}) не показана',
};
/** The same total where the page does show it, as filed and marked. */
const SHOWN_NAME = {
  NI: 'Непроцентные доходы (стр. {l}) показаны как в отчёте', II: 'Процентные доходы (стр. {l}) показаны как в отчёте', F2010: 'Выручка (стр. {l}) показана как в отчёте',
};
const isShown = (co, x, i) => !!DOUBT[x.reason] && (x.filed ?? co.asFiled?.[x.code]?.[i]?.v) != null;
/** Why the statement layer refuted a profit and loss line, in words. */
const WITHHELD_WHY = {
  LINE_CHECK_FAILED: 'строка не равна сумме своих строк', LINES_COPIED: 'строки скопированы из другой графы', LINE_UNCONFIRMED: 'строка не сходится с другими строками отчёта',
  INCONSISTENT_CUMULATIVE_INCOME: 'не сходится с отчётами за другие кварталы года',
};
/** One sentence per line a period's bridge lacks: «Непроцентные доходы (стр. 4е) не показаны: в отчёте эмитента 226, по его строкам 843 млрд сум»,
 * «Выручка (стр. 010) показана как в отчёте: 5 430 млрд сум — выручка минус себестоимость не равна валовой прибыли». */
export function withheldText(co, i, unit, U) {
  const f = v => money(v, unit);
  return (co.pl?.[i]?.withheld || []).map(x => {
    const name = t((isShown(co, x, i) ? SHOWN_NAME : WITHHELD_NAME)[x.code] || '{l}', { l: lineNo(x.line) });
    const filed = x.filed ?? co.asFiled?.[x.code]?.[i]?.v;
    const sum = (co.dq || []).find(c => c.y === i && c.code === 'filing_sum' && c.args?.form === x.form && c.args?.line === x.line && c.args?.col === 'current');
    if (isShown(co, x, i)) return t('{name}: {g} {u} — {why}', { name, g: f(filed), u: U, why: sum ? t('по его строкам {c} {u}', { c: f(sum.args.computed), u: U }) : t(DOUBT[x.reason]) });
    if (sum) return t('{name}: в отчёте эмитента {g}, по его строкам {c} {u}', { name, g: f(sum.args.filed), c: f(sum.args.computed), u: U });
    const why = WITHHELD_WHY[x.reason] ? t(WITHHELD_WHY[x.reason]) : x.reason ? t('строка снята проверкой отчёта') : null;
    if (x.filed != null) return why ? t('{name}: в отчёте эмитента {g} {u} — {why}', { name, g: f(x.filed), u: U, why }) : t('{name}: в отчёте эмитента {g} {u}', { name, g: f(x.filed), u: U });
    return why ? t('{name}: {why}', { name, why }) : t('{name}: в отчёте эмитента строки нет', { name });
  });
}
/** What the withheld line means for the two views. */
export const withheldNote = (co, i) => (co.pl?.[i]?.withheld || []).some(x => isShown(co, x, i)) ? t('«Мост» и «Поток» начинаются с этой суммы: пока строки отчёта не сходятся, они не строятся.')
  : t('«Мост» и «Поток» начинаются с этой суммы: без неё они не сходятся и не строятся.');

// ------------------------------------------------------------ statement rows
export const LABEL = {
  F2010: 'Чистая выручка от реализации', F2020: 'Себестоимость реализованной продукции', F2030: 'Валовая прибыль', F2040: 'Расходы периода',
  F2050: '— расходы по реализации', F2060: '— административные расходы', F2070: '— прочие операционные расходы', F2090: 'Прочие доходы основной деятельности',
  F2100: 'Прибыль от основной деятельности', F2110: 'Доходы от финансовой деятельности', F2130: '— в т.ч. проценты', F2180: 'Расходы в виде процентов',
  F2240: 'Прибыль до налогообложения', F2250: 'Налог на прибыль', F2270: 'Чистая прибыль',
  F1012: 'Основные средства', F1022: 'Нематериальные активы', F1030: 'Долгосрочные инвестиции', F1100: 'Капитальные вложения', F1130: 'Итого внеоборотные активы',
  F1140: 'Запасы', F1210: 'Дебиторская задолженность', F1320: 'Денежные средства', F1370: 'Краткосрочные инвестиции', F1390: 'Итого оборотные активы',
  F1400: 'Всего активов', F1410: 'Уставный капитал', F1420: 'Добавочный капитал', F1430: 'Резервный капитал', F1450: 'Нераспределённая прибыль',
  F1480: 'Всего собственный капитал', F1490: 'Долгосрочные обязательства', F1570: '— долгосрочные кредиты банков', F1580: '— прочие долгосрочные займы',
  F1600: 'Краткосрочные обязательства', F1730: '— краткосрочные кредиты банков', F1740: '— прочие краткосрочные займы', F1770: 'Всего обязательств',
};
export const PL_ROWS = ['F2010', 'F2020', 'F2030', 'F2040', 'F2050', 'F2060', 'F2070', 'F2090', 'F2100', 'F2110', 'F2130', 'F2180', 'F2240', 'F2250', 'F2270'];
export const BS_ROWS = ['F1012', 'F1022', 'F1030', 'F1100', 'F1130', 'F1140', 'F1210', 'F1320', 'F1370', 'F1390', 'F1400', 'F1410', 'F1420', 'F1430', 'F1450', 'F1480', 'F1490', 'F1570', 'F1580', 'F1600', 'F1730', 'F1740', 'F1770'];
export const TOTALS = new Set(['F2030', 'F2100', 'F2240', 'F2270', 'F1130', 'F1390', 'F1400', 'F1480', 'F1770']);
/** Colours of the server's balance parts, by their (Russian) name. */
export const PART_COLOR = {
  'Основные средства': '#a39ae6', 'Нематериальные': '#8e86d6', 'Инвестиции': '#70b2de', 'Капвложения': '#7f9cdc', 'Запасы': '#d6a35e', 'Дебиторка': '#df9a7e', 'Деньги': '#52bd92', 'Прочее': '#5c6070',
  'Собственный капитал': '#52bd92', 'Долгосрочные обязательства': '#7f9cdc', 'Краткосрочные обязательства': '#e2807a',
  'Кредиты': '#a39ae6', 'Касса': '#52bd92', 'Средства в ЦБ': '#66c4a0', 'Другие банки': '#70b2de', 'Ценные бумаги': '#d6a35e', 'РЕПО': '#c98dc0', 'Прочее и непрочитанные строки': '#5c6070',
  'Депозиты до востребования': '#70b2de', 'Сберегательные депозиты': '#95c0dd', 'Срочные депозиты': '#539dcc', 'Депозиты клиентов': '#70b2de',
  'Привлечённые кредиты': '#d6a35e', 'Субординированный долг': '#c98dc0', 'Прочие обязательства': '#5c6070',
};
export const BANK_ROWS = {
  pl: [['II', 'Процентные доходы'], ['IL', '— по кредитам'], ['IE', 'Процентные расходы'], ['NII', 'Чистый процентный доход', 1], ['PR', 'Резервы на возможные потери'], ['NI', 'Непроцентные доходы'], ['NE', 'Непроцентные расходы'], ['FX', 'Валютные операции, нетто (стр. 4б − 5б)'], ['OPX', 'Операционные расходы'], ['PBT', 'Прибыль до налога', 1], ['NP', 'Чистая прибыль', 1]],
  bs: [['CASH', 'Касса'], ['CBU', 'Средства в ЦБ (стр. 2)'], ['IB', 'Средства в других банках (стр. 3)'], ['TS', 'Ценные бумаги (стр. 4а)'], ['INVG', 'Инвестиции до резервов (стр. 5а)'], ['REPO', 'Обратное РЕПО (стр. 6)'], ['GL', 'Кредиты и лизинг, брутто (стр. 7)'], ['RES', '— резервы по кредитам'], ['NL', 'Кредиты, чистые', 1], ['IEA', 'Процентные активы, оценка', 1], ['A', 'Всего активов', 1], ['DD', 'Депозиты до востребования'], ['SD', 'Сберегательные депозиты'], ['TD', 'Срочные депозиты'], ['DEP', 'Депозиты клиентов, всего', 1], ['DUE', 'Средства других банков'], ['BOR', 'Привлечённые кредиты'], ['SUB', 'Субординированный долг'], ['L', 'Всего обязательств', 1], ['E', 'Собственный капитал', 1]],
};
/** A bank statement cell: derived lines come from the server's checked lines,
 * FX being the net result of the currency dealing inside NI and NE (issuer_model.bank_nonint). */
export const bankValue = (co, k, i) => ['NII', 'GL', 'IEA', 'NL', 'NI', 'NE', 'FX'].includes(k) ? bankChecked(co)[i]?.[k] ?? null : co.g(k, i);
export const RVSETS = {
  fin: [['rev', 'Выручка', 'Выручка за последний годовой отчёт, в выбранных единицах'], ['gp', 'Валовая прибыль', 'Выручка минус себестоимость за год, в выбранных единицах'], ['op', 'Операционная прибыль', 'Прибыль от основной деятельности за год, в выбранных единицах'], ['ebitda', 'EBITDA', 'Операционная прибыль плюс износ и амортизация за год, в выбранных единицах. Износ взят как прирост накопленного износа в балансе — это оценка'], ['np', 'Чистая прибыль', 'Чистая прибыль за год, в выбранных единицах'], ['gm', 'Валовая маржа, %', 'Выручка минус себестоимость, к выручке'], ['om', 'Опер. маржа, %', 'Прибыль от основной деятельности к выручке'], ['em', 'EBITDA-маржа, %', 'EBITDA к выручке'], ['nm', 'Чистая маржа, %', 'Чистая прибыль к выручке'], ['rg', 'Рост выручки, %', 'Выручка к прошлому году'], ['eq', 'Капитал', 'Собственный капитал на конец года, в выбранных единицах'], ['as', 'Активы', 'Всего активов на конец года, в выбранных единицах']],
  qual: [['roe', 'ROE, %', 'Прибыль на капитал'], ['roa', 'ROA, %', 'Прибыль на активы'], ['gm', 'Валовая маржа, %', 'Выручка минус себестоимость, к выручке'], ['om', 'Опер. маржа, %', 'Прибыль от основной деятельности к выручке'], ['de', 'Долг / капитал', 'Обязательства на 1 сум капитала'], ['cr', 'Ликвидность', 'Оборотные активы к краткосрочным долгам']],
  mkt: [['pe', 'P/E', 'Цена к прибыли'], ['pb', 'P/B', 'Цена к капиталу'], ['ep', 'E/P, %', 'Прибыль к цене'], ['dy', 'Див. доходность, %', 'Последний дивиденд к цене'], ['cagr', 'Рост за 5 лет, %', 'Среднегодовой рост выручки за 5 лет']],
};
export const MONEY_KEYS = ['rev', 'gp', 'op', 'np', 'eq', 'as', 'ebitda', 'NL', 'DEP', 'E', 'NP', 'HL', 'CL', 'HD', 'CD'];
export const BANK_RVSETS = {
  fin: [['as', 'Активы'], ['NL', 'Кредиты'], ['DEP', 'Депозиты'], ['E', 'Капитал'], ['NP', 'Прибыль'], ['lg', 'Рост кредитов, %']],
  prof: [['roe', 'ROE, %'], ['roa', 'ROA, %'], ['nim', 'NIM, %'], ['yiea', 'Доходность проц. активов, %'], ['spr', 'Спред, п.п.'], ['cir', 'Расходы к доходам, %'], ['nis', 'Непроц. доходы, %']],
  risk: [['cor', 'Стоимость риска, %'], ['res', 'Резервы к кредитам, %'], ['npl', 'NPL (ЦБ), %'], ['ldr', 'Кредиты к депозитам, %'], ['dsh', 'Депозиты в фондировании, %'], ['tdsh', 'Срочные депозиты, %'], ['iea', 'Процентные активы, %'], ['er', 'Капитал к активам, %'], ['liq', 'Ликвидные активы, %']],
  cbu: [['HL', 'Кредиты физлиц'], ['CL', 'Кредиты юрлиц'], ['hls', 'Физлица в кредитах, %'], ['HD', 'Депозиты физлиц'], ['CD', 'Депозиты юрлиц'], ['hds', 'Физлица в депозитах, %']],
  mkt: [['pe', 'P/E'], ['pb', 'P/B'], ['dy', 'Див. доходность, %']],
};
/** Waterfall position on the 0–100 track of the server's {lo, hi}. */
export const bridgeX = (b, v) => (v - b.lo) / (b.hi - b.lo) * 100;
