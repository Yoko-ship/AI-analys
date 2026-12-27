/**
 * What an indicator's cell says: the figure, the words that stand in its place,
 * and why (ТЗ «единый расчёт» §5–§6: no empty cell without a reason, no codes).
 * The statuses are the server's; this module only words them.
 */
import { markLabel, markReasons, marksOf, periodLabel, periodShort, statusOf } from '../../../lib/metricMarks.js';
import { lang, t } from './i18n.js';
import { BANK_ROWS, LABEL, axisLabel, badBal, dqText, fmtRatio, history, money, unitText, whyFiled } from './model.js';

/** Whether column i holds the issuer's twelve months rather than what was filed since January. */
export const isTwelve = (co, i) => !!co.twelve && i >= 0 && i === co.grid.ytd;
/** The head of an indicator column: «12 мес. до 09.2026», else the period as everywhere. */
export const metricAxis = (co, i, narrow = false) => isTwelve(co, i) ? periodShort(co.twelve.base, lang()) || axisLabel(co.grid, i, narrow) : axisLabel(co.grid, i, narrow);
/** The period of an indicator in full: «12 мес. до сентября 2026», «за 2025 год», «2024». */
export const metricPeriod = (co, i) => isTwelve(co, i) ? periodLabel(co.twelve.base, lang()) || co.grid.short[i] : co.grid.short[i];
/** Struck on the last balance alone: they stand on its date, not on the twelve months. */
const BALANCE = new Set(['de', 'er', 'cr', 'res', 'iea', 'ldr', 'dsh', 'tdsh', 'liq']);
/** Whether the balance is newer than the issuer's profit: of its last full year, or of no year at all (no twelve months to assemble). */
export const isFallback = (co, i) => isTwelve(co, i) && co.twelve.base?.kind !== 'ttm' && co.twelve.base?.end !== co.twelve.end;
const balanceDay = co => ({ kind: 'date', end: co.twelve.end });
/** The head of a column that holds both: «12 мес. до 09.2026», or the balance date where the profit is an older year's. */
export const columnHead = (co, i, narrow = false) => isFallback(co, i) ? periodLabel(balanceDay(co), lang()) : metricAxis(co, i, narrow);
/** The period one indicator of column i is for. */
export const cellPeriod = (co, k, i) => !isTwelve(co, i) ? co.grid.short[i] : wholeYear(co, k, i) || (GROWTH[k] ? co.grid.short[i] : BALANCE.has(k) ? periodLabel(balanceDay(co), lang()) : metricPeriod(co, i));
/** The year to print under a figure whose column is headed by a balance date. */
export const cellYear = (co, k, i) => !isFallback(co, i) || BALANCE.has(k) ? null : wholeYear(co, k, i) || (GROWTH[k] ? null : periodLabel(co.twelve.base, lang()));
/** Growth and EBITDA exist for whole years only: beside twelve months, the year they are for (issuer_compare.WHOLE_YEAR). */
export const wholeYear = (co, k, i) => co.kind !== 'bank' && isTwelve(co, i) && i > 0 && ['rg', 'ebitda', 'em'].includes(k) ? co.grid.short[i - 1] : null;
export const markOf = (co, k, i) => isTwelve(co, i) ? co.twelve.metrics?.[k] || null : null;

// The filed lines an indicator is struck on, the first missing one is the reason.
const FROM = {
  industry: { rg: ['F2010'], gm: ['F2010', 'F2030'], om: ['F2010', 'F2100'], nm: ['F2010', 'F2270'], roe: ['F2270', 'F1480'], roa: ['F2270', 'F1400'],
    de: ['F1770', 'F1480'], er: ['F1480', 'F1400'], cr: ['F1390', 'F1600'], ic: ['F2100', 'F2180'], at: ['F2010', 'F1400'] },
  bank: { nim: ['II', 'IE'], yiea: ['II'], yl: ['IL', 'NL'], cof: ['IE', 'L'], spr: ['IL', 'IE'], nis: ['NI', 'II', 'IE'], cir: ['OPX', 'II', 'IE'], roe: ['NP', 'E'], roa: ['NP', 'A'],
    cor: ['PR', 'NL'], res: ['RES'], de: ['L', 'E'], iea: ['A'], ldr: ['NL', 'DEP'], dsh: ['DEP', 'L'], tdsh: ['TD', 'DEP'], er: ['E', 'A'], liq: ['CASH', 'CBU', 'IB', 'A'], lg: ['NL'], dg: ['DEP'] },
};
const GROWTH = { rg: 'F2010', lg: 'NL', dg: 'DEP' };
/** Struck on the income statement alone: a balance that does not add up is no reason for them. */
const FLOW_ONLY = new Set(['rg', 'gm', 'om', 'nm', 'ic', 'cir', 'nis']);
const NAME = Object.fromEntries([...BANK_ROWS.pl, ...BANK_ROWS.bs]);
const lineName = (co, code) => t((co.kind === 'bank' ? NAME : LABEL)[code] || code).replace(/^— /, '');

/** «Баланс за 2021 год не сходится»: why the whole of a period is under a mark, short. */
export function spoiledShort(co, i) {
  const p = co.grid.short[i], code = co.spoiled?.[i]?.code;
  if (!code) return null;
  return code === 'assets_jump' || code === 'close_shifted' ? t('В отчёте за {p} ошибка: суммы записаны не в тех единицах', { p })
    : code.endsWith('total_missing') ? t('В балансе за {p} нет итога', { p }) : t('Баланс за {p} не сходится', { p });
}

/** Why a refused line leaves nothing to draw. */
const NOTHING = {
  ZERO_GROSS_LINE: 'В отчёте за {p} здесь стоит ноль, хотя строки под этим итогом заполнены', UNFILLED_BANK_LINE: 'В отчёте за {p} здесь стоит ноль вместо суммы',
  STATEMENT_CHECKS_FAILED: 'В отчёте за {p} не сходится ни один итог, поэтому его суммы не показаны', EMPTY_BANK_BALANCE_COLUMN: 'Графа баланса за {p} в отчёте пустая',
  BANK_BALANCE_DATE_UNRESOLVED: 'В отчёте за {p} не видно, на какую дату эта графа баланса', BANK_BALANCE_TOTALS_UNRESOLVED: 'В балансе за {p} все итоги нулевые, поэтому его строки не показаны',
  UNIT_UNRESOLVED: 'В отчёте за {p} не указано, в каких единицах суммы', AMOUNT_UNRESOLVED: 'Сумму этой строки в отчёте за {p} не удалось прочитать',
  CONFLICTING_SOURCE_VALUES: 'Отчёты за {p} называют разные суммы, и какая верна, не видно', CONFLICTING_SOURCE_VERSIONS: 'Отчёты за {p} называют разные суммы, и какая верна, не видно',
  REPORTED_DERIVED_PERIOD_CONFLICT: 'Отчёты за {p} называют разные суммы, и какая верна, не видно', UNDER_REVIEW: 'Отчёт за {p} на проверке, цифры пока не показаны',
  ASSETS_REPLACED: 'Активы в отчёте за {p} расходятся со следующими отчётами, поэтому их строки не показаны', PART_REFUSED: 'Сумма считается по другим строкам, а они в отчёте за {p} не сходятся',
  RUNNING_TOTAL_FELL: 'Сумма с начала года за {p} меньше, чем в предыдущем отчёте, поэтому квартал не посчитать',
};
/** Why a refused line has no amount to draw. */
export const whyHidden = (reason, p) => t(NOTHING[reason] || 'Проверка отчёта за {p} сняла эту строку', { p });
/** A refused line ({v, reason}, server: asFiled) as a statement cell shows it: {v, why}, or null. */
export const refusedLine = (x, p) => x ? { v: x.v, why: x.v == null ? whyHidden(x.reason, p) : whyFiled(x, p) } : null;
/** The lines the site strikes from others (server: issuer_model.bank_checked), by those others. */
const STRUCK = { NII: ['II', 'IE'], FX: ['FXI', 'FXE', 'NI', 'NE'], GL: ['L7A', 'L7B', 'L7'], NL: ['NL', 'L7A', 'L7B', 'RES'], IEA: ['CBU', 'IB', 'TS', 'INVG', 'REPO', 'L7A', 'L7B', 'BILL'] };
const isFlow = (co, code) => co.kind === 'bank' ? BANK_ROWS.pl.some(([k]) => k === code) : code.startsWith('F2');
/** Whether the period has any line of the statement this code belongs to. */
const hasStatement = (co, code, i) => isFlow(co, code) ? !co.plFiled || !!co.plFiled[i]
  : Object.keys(co.d).some(k => (co.kind === 'bank' ? BANK_ROWS.bs.some(([x]) => x === k) : k.startsWith('F1')) && co.g(k, i) != null) || Object.keys(co.asFiled).some(k => !isFlow(co, k) && co.asFiled[k][i]);

/** Why a filed amount is not on the page, one sentence. */
export function whyNoLine(co, code, i) {
  const p = co.grid.short[i], has = co.dq.find(x => x.y === i && x.row === 'have');
  const held = co.asFiled[code]?.[i];
  if (held) return held.v == null ? whyHidden(held.reason, p) : t('Строка «{line}» в отчёте за {p} не сходится с другими, поэтому показатель по ней не считается', { p, line: lineName(co, code) });
  if (has) return has.code === 'report_unreadable' ? t('Отчёт за {p} есть, но цифры не прочитаны', { p }) : t('Отчёта за {p} нет', { p });
  if (co.kind === 'bank' && STRUCK[code]) {
    if (STRUCK[code].some(k => co.asFiled[k]?.[i])) return whyHidden('PART_REFUSED', p);
    return !isFlow(co, code) && !co.checked?.[i]?.bal ? t('Баланса за {p} в отчёте нет или он не сходится', { p }) : t('Сумма считается по другим строкам, а в отчёте за {p} не хватает строк для неё', { p });
  }
  const refuted = (co.pl?.[i]?.withheld || []).some(x => x.code === code && x.reason);
  if (!refuted && !hasStatement(co, code, i)) return isFlow(co, code) ? t('Отчёта о прибылях за {p} у нас нет', { p }) : t('Баланса за {p} у нас нет', { p });
  return refuted ? t('Строка «{line}» в отчёте за {p} не сходится с другими, поэтому не показана', { p, line: lineName(co, code) }) : t('В отчёте за {p} нет строки «{line}»', { p, line: lineName(co, code) });
}

/** The labels of an indicator chart's axis. */
export const metricLabels = (co, idx) => idx.map(i => ({ label: metricAxis(co, i), short: isTwelve(co, i) && co.twelve.base?.kind === 'ttm' ? t('12 мес.') : metricAxis(co, i, true) }));

/** Why an indicator has no figure for period i, one sentence. */
export function whyMissing(co, k, i) {
  const p = co.grid.short[i], has = co.dq.find(x => x.y === i && x.row === 'have');
  if (has) return has.code === 'report_unreadable' ? t('Отчёт за {p} есть, но цифры не прочитаны', { p }) : t('Отчёта за {p} нет', { p });
  const m = markOf(co, k, i);
  if (m && !['ok', 'no_data'].includes(statusOf(m))) return markReasons(m, lang());
  const flow = FLOW_ONLY.has(k);
  if (!flow) {
    if (co.spoiled?.[i]) return spoiledShort(co, i);
    if (badBal(co, i)) return t('Баланса за {p} в отчёте нет или он не сходится', { p });
  }
  const own = co.kind === 'bank' ? 'E' : 'F1480', equity = co.g(own, i), before = i > 0 && !badBal(co, i - 1) ? co.g(own, i - 1) : null;
  // ROE is struck on the average of the year, so that one below zero counts too.
  if (equity != null && (k === 'roe' || k === 'de') && equity <= 0) return markReasons({ status: 'negative_equity' }, lang());
  if (equity != null && k === 'roe' && before != null && equity + before <= 0) return markReasons({ status: 'negative_average' }, lang());
  const lines = FROM[co.kind]?.[k] || [];
  if (k === 'rg' && i === co.grid.ytd) return t('Рост выручки считается за полный год, поэтому за неполный его нет');
  if (GROWTH[k] && co.g(GROWTH[k], i) != null) {
    if (i > 0 && co.spoiled?.[i - 1] && k !== 'rg') return t('Не с чем сравнить: {why}', { why: spoiledShort(co, i - 1) });
    if (i > 0 && co.filedMark(GROWTH[k], i - 1)) return t('Не с чем сравнить: {why}', { why: co.filedMark(GROWTH[k], i - 1) });
    return t('Не с чем сравнить: за предыдущий год цифр нет');
  }
  const missing = lines.find(code => co.g(code, i) == null);
  const hidden = lines.map(code => co.g(code, i) == null ? co.asFiled[code]?.[i] : null).find(x => x && x.v == null);
  if (hidden) return whyHidden(hidden.reason, p);
  const refuted = lines.some(code => co.g(code, i) == null && co.filedMark(code, i)) || (co.pl?.[i]?.withheld || []).some(x => lines.includes(x.code));
  if (refuted) return t('Строки отчёта за {p} противоречат друг другу, поэтому показатель не считается', { p });
  if (k === 'gm' && missing === 'F2030') return t('Компания не выделяет себестоимость продаж в отчёте. Показатель посчитать нельзя.');
  if (k === 'ic' && (missing === 'F2180' || (!missing && !co.g('F2180', i)))) return t('В отчёте за {p} нет процентных расходов, поэтому покрытие процентов не считается', { p });
  if (missing) return t('В отчёте за {p} нет строки «{line}»', { p, line: lineName(co, missing) });
  const zero = lines.find(code => co.g(code, i) === 0);
  if (zero) return t('В отчёте за {p} в строке «{line}» стоит ноль', { p, line: lineName(co, zero) });
  return t('Для этого показателя в отчёте за {p} не хватает данных', { p });
}

/**
 * One indicator at period i: {value, text, words, notes, why}. `text` is the
 * figure or a dash, `words` stand instead of a figure («Убыток»), `notes` under
 * it («Старый отчёт»); `why` explains any of them, null for a sound figure.
 */
export function metricCell(co, k, i, unit) {
  const m = markOf(co, k, i), value = history(co)[i]?.[k] ?? null;
  const spoiled = co.spoiled?.[i] ? spoiledShort(co, i) : null;
  if (value == null || !Number.isFinite(value)) {
    const s = statusOf(m), said = s && !['ok', 'no_data', 'report_error'].includes(s) ? markLabel(s, lang()) : null;
    return { value: null, text: '—', words: said, notes: [], why: whyMissing(co, k, i) };
  }
  const notes = marksOf(m).map(x => markLabel(x, lang())).filter(Boolean);
  return { value, text: fmtRatio(value, unit, k), words: null, notes, why: notes.length ? markReasons(m, lang()) : spoiled };
}

/** A peer's figure: {text, words, note, title}; `marks` are the comparison's own ({value, status}). */
export function peerCell(row, k, format, dash) {
  const m = row.marks?.[k];
  if (!m) return { text: format(row[k]), title: row[k] == null ? dash : undefined, note: null, words: null };
  const label = markLabel(m.status, lang()), title = markReasons(m, lang()) || undefined;
  if (m.value == null) return ['report_error', 'no_data'].includes(m.status) ? { text: '—', title, note: null, words: null } : { text: '—', words: label, title, note: null };
  return { text: m.status === 'over_100' && m.value > 100 ? '>100×' : format(m.value), note: m.status === 'over_100' ? null : label, title, words: null };
}

export const NEXT = 'Когда компания опубликует исправленный отчёт, показатели пересчитаются сами.';
/** The neighbours of a spoiled period's equity (or assets), which show the error by themselves. */
function neighbours(co, i, unit, U) {
  for (const [code, words] of co.kind === 'bank' ? [['E', 'Собственный капитал'], ['A', 'Итог активов']] : [['F1480', 'Собственный капитал'], ['F1400', 'Итог активов']]) {
    const [b, v, a] = [i - 1, i, i + 1].map(j => j < 0 || j >= co.grid.n ? null : co.g(code, j));
    const times = [b, a].filter(x => x > 0).map(x => Math.max(v / x, x / v));
    if (v > 0 && times.length === 2 && Math.min(...times) >= 5) {
      const f = x => `${money(x, unit)} ${U}`;
      return t('{what} указан как {v}, хотя за {pb} было {b}, а за {pa} — {a}.', { what: t(words), v: f(v), pb: co.grid.short[i - 1], b: f(b), pa: co.grid.short[i + 1], a: f(a) });
    }
  }
  return null;
}
/** The explanation card of a period whose own report is wrong: the sentences in order. */
export function spoiledStory(co, i, unit, ccy) {
  const c = co.spoiled?.[i];
  if (!c) return null;
  const U = unitText(unit, ccy), p = co.grid.short[i];
  const shifted = co.dq.find(x => x.y === i && x.code === 'close_shifted');
  return [
    t('В отчёте компании за {p} есть ошибка.', { p }),
    neighbours(co, i, unit, U) || `${dqText({ ...c, y: i }, co.grid.short, unit, U)}.`,
    shifted && t(shifted.args.filed > shifted.args.agreed ? 'В других её отчётах ({n}) те же суммы в {x} раз меньше.' : 'В других её отчётах ({n}) те же суммы в {x} раз больше.', { n: shifted.args.reports, x: shifted.args.factor }),
    t('Показателям за этот период пока доверять нельзя: в сравнении с другими компаниями они не участвуют.'),
    t(NEXT),
  ].filter(Boolean);
}

/** What each check of the calculation asks, and how each outcome reads (server: audit/surfaces.told). */
export const CALC = {
  same: ['Показатели одинаковы на всех страницах', { ok: 'P/E, P/B и ROE на «Рынке», в каталоге и в скринере совпадают', error: 'На одной из страниц показатель отличается, мы разбираемся', na: 'P/E, P/B и ROE по этой компании не считаются, сверять нечего' }],
  latest: ['Взяты последние 12 месяцев', { ok: 'Показатели посчитаны за период: {p}', error: 'Показатели посчитаны не за последние 12 месяцев, мы разбираемся', na: 'Отчёта, по которому можно посчитать 12 месяцев, нет' }],
  whole: ['Год собран из целых отчётов', { ok: 'Прошлый год и месяцы этого года складываются ровно в 12 месяцев', error: 'Отчёты не складываются в 12 месяцев, мы разбираемся', na: 'Складывать отчёты не понадобилось: взят целый год' }],
  identity: ['P/E, P/B и ROE согласуются', { ok: 'P/B, делённое на P/E, даёт тот же ROE', error: 'P/E, P/B и ROE противоречат друг другу, мы разбираемся', na: 'Для сверки нужны сразу P/E, P/B и ROE, а одного из них нет' }],
  one_off: ['Нет разовых операций', { ok: 'Резервы и прочие доходы банка обычного размера', mark: 'Отчисления в резервы {r} {u} и прочие доходы {o} {u} необычно велики: стоимость риска, расходы к доходам и доля непроцентных доходов показаны с пометкой и в сравнении банков не участвуют' }],
  comparable: ['Проценты сопоставимы', { ok: 'Нет показателей больше 300%', mark: 'Больше 300% получилось у показателей: {m}. Вместо числа стоит «Несопоставимо»' }],
  fresh: ['Отчёт свежий', { ok: 'Последний отчёт — на {d}', mark: 'Последний отчёт — на {d}. Показатели помечены «Старый отчёт» и в сравнении не участвуют' }],
};
