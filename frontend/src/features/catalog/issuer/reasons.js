/**
 * What an indicator's cell says: the figure, the words that stand in its place,
 * and why (ТЗ «единый расчёт» §5–§6: no empty cell without a reason, no codes).
 * The statuses are the server's; this module only words them.
 */
import { markLabel, markNote, markReasons, marksOf, periodLabel, periodShort, statusOf } from '../../../lib/metricMarks.js';
import { COEF, coefPeer } from './coefficients.js';
import { lang, t } from './i18n.js';
import { BANK_ROWS, LABEL, axisLabel, badBal, balanceDiffers, balanceUnsound, bankValue, dqText, fmtRatio, history, money, unitText, whyFiled } from './model.js';

/** Whether column i holds the issuer's twelve months rather than what was filed since January. */
export const isTwelve = (co, i) => !!co.twelve && i >= 0 && i === co.grid.ytd;
/** The head of an indicator column: «12 мес. до 09.2026», else the period as everywhere. */
export const metricAxis = (co, i, narrow = false) => isTwelve(co, i) ? periodShort(co.twelve.base, lang()) || axisLabel(co.grid, i, narrow) : axisLabel(co.grid, i, narrow);
/** The period of an indicator in full: «12 мес. до сентября 2026», «за 2025 год», «2024». */
export const metricPeriod = (co, i) => isTwelve(co, i) ? periodLabel(co.twelve.base, lang()) || co.grid.short[i] : co.grid.short[i];
/** Struck on the last balance alone: they stand on its date, not on the twelve months. */
const BALANCE = new Set(['de', 'er', 'res', 'iea', 'ldr', 'dsh', 'tdsh', 'liq']);
/** Whether the balance is newer than the issuer's profit: of its last full year, or of no year at all (no twelve months to assemble). */
export const isFallback = (co, i) => isTwelve(co, i) && co.twelve.base?.kind !== 'ttm' && co.twelve.base?.end !== co.twelve.end;
const balanceDay = co => ({ kind: 'date', end: co.twelve.end });
/** The head of a column that holds both: «12 мес. до 09.2026», or the balance date where the profit is an older year's. */
export const columnHead = (co, i, narrow = false) => isFallback(co, i) ? periodLabel(balanceDay(co), lang()) : metricAxis(co, i, narrow);
/** Whether the figure is the last sound year's, in place of a refused one: its own note names the year. */
const soundYear = (co, k, i) => isTwelve(co, i) && statusOf(co.twelve.metrics?.[k]) === 'sound_year';
/** The period one indicator of column i is for. */
export const cellPeriod = (co, k, i) => !isTwelve(co, i) || GROWTH[k] ? co.grid.short[i] : soundYear(co, k, i) ? periodLabel(co.twelve.metrics[k].period, lang()) : BALANCE.has(k) ? periodLabel(balanceDay(co), lang()) : metricPeriod(co, i);
/** The period to print under a figure that the head of its column does not name: nine months of growth under «12 мес.», the profit of an older year under a balance date. */
export const cellYear = (co, k, i) => isPartGrowth(co, k, i) ? co.grid.short[i] : !isFallback(co, i) || BALANCE.has(k) || GROWTH[k] || soundYear(co, k, i) ? null : periodLabel(co.twelve.base, lang());
/** Revenue growth of the unfinished year: these months against the same ones of last year (server: issuer_twelve.growth). */
const isPartGrowth = (co, k, i) => k === 'rg' && co.kind !== 'bank' && isTwelve(co, i);
const monthsBefore = co => t('{m} мес. {y}', { m: co.grid.months, y: co.twelve.growth?.base_end?.slice(0, 4) || +co.twelve.end.slice(0, 4) - 1 });
/** «9 мес. 2026 к 9 мес. 2025», null for any other figure. */
export const growthSpan = (co, k, i) => isPartGrowth(co, k, i) ? t('{a} к {b}', { a: co.grid.short[i], b: monthsBefore(co) }) : null;
/** In a comparison with other companies growth of revenue is of whole years only: beside twelve months, the year it is for (issuer_compare.WHOLE_YEAR). */
export const wholeYear = (co, k, i) => co.kind !== 'bank' && isTwelve(co, i) && i > 0 && k === 'rg' ? co.grid.short[i - 1] : null;
/** «за 2025 год»: the full year a figure is compared on, where the period has no twelve months. */
export const inYear = (grid, of) => t('за {y} год', { y: grid.short[of] });
/** The full year an old record stands on: the page may open on that column itself (QZSM 2023), and the figure there is the same one. */
const isBaseYear = (co, i) => !!co.twelve?.base && co.twelve.base.kind !== 'ttm' && co.grid.keys[i] === String(co.twelve.base.year);
const isOldYear = (co, i) => !!co.twelve?.old && isBaseYear(co, i);
// ТЗ §5, as in unified/status.py: beyond this the base is too small for the figure to compare.
const PERCENT = new Set(['gm', 'om', 'nm', 'roe', 'roa', 'nim', 'yiea', 'yl', 'cof', 'spr', 'cor', 'cir', 'nis']), PERCENT_LIMIT = 300;
export const markOf = (co, k, i) => {
  if (isTwelve(co, i)) return co.twelve.metrics?.[k] || null;
  // On the profit that year's report files though its lines disagree: the year stands for the twelve months (UZML 2025).
  if (isBaseYear(co, i) && co.hist[i]?.[k] == null && marksOf(co.twelve.metrics?.[k]).includes('as_filed')) return co.twelve.metrics[k];
  const m = isOldYear(co, i) && !BALANCE.has(k) ? co.twelve.metrics?.[k] : null, v = co.hist[i]?.[k];
  if (PERCENT.has(k) && Math.abs(v) > PERCENT_LIMIT) return { value: null, status: 'incomparable', marks: ['incomparable'], computed: v };
  return m?.value != null ? m : null;
};

// The filed lines an indicator is struck on, the first missing one is the reason.
const FROM = {
  industry: { rg: ['F2010'], gm: ['F2010', 'F2030'], om: ['F2010', 'F2100'], nm: ['F2010', 'F2270'], roe: ['F2270', 'F1480'], roa: ['F2270', 'F1400'],
    de: ['F1770', 'F1480'], er: ['F1480', 'F1400'], ic: ['F2100', 'F2180'], at: ['F2010', 'F1400'] },
  bank: { nim: ['II', 'IE'], yiea: ['II'], yl: ['IL', 'NL'], cof: ['IE', 'L'], spr: ['IL', 'IE'], nis: ['NI', 'NE', 'II', 'IE'], cir: ['OPX', 'II', 'IE', 'NI', 'NE'], roe: ['NP', 'E'], roa: ['NP', 'A'],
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
  return code === 'assets_jump' || code === 'close_shifted' ? t('В отчёте за {p} суммы, похоже, записаны не в тех единицах', { p })
    : code === 'balance_filings_differ' ? t('В отчётах компании разные суммы баланса за {p}, поэтому он не показан', { p })
    : code === 'balance_filing_unsound' ? t('Баланс за {p} в одном из отчётов неполный или не сходится, поэтому он не показан', { p })
    : code.endsWith('total_missing') ? t('В балансе за {p} нет итога', { p }) : t('Баланс за {p} не сходится', { p });
}

/** Why a refused line leaves nothing to draw. */
const NOTHING = {
  ZERO_GROSS_LINE: 'В отчёте за {p} здесь стоит ноль, хотя строки под этим итогом заполнены', UNFILLED_BANK_LINE: 'В отчёте за {p} здесь стоит ноль вместо суммы',
  LINE_UNCONFIRMED: 'Эта строка в отчёте за {p} не сходится с другими, поэтому не показана',
  STATEMENT_CHECKS_FAILED: 'В отчёте за {p} не сходится ни один итог, поэтому его суммы не показаны', EMPTY_BANK_BALANCE_COLUMN: 'Графа баланса за {p} в отчёте пустая',
  BANK_BALANCE_DATE_UNRESOLVED: 'В отчёте за {p} не видно, на какую дату эта графа баланса', BANK_BALANCE_TOTALS_UNRESOLVED: 'В балансе за {p} все итоги нулевые, поэтому его строки не показаны',
  UNIT_UNRESOLVED: 'В отчёте за {p} не указано, в каких единицах суммы', AMOUNT_UNRESOLVED: 'Сумму этой строки в отчёте за {p} не удалось прочитать',
  CONFLICTING_SOURCE_VALUES: 'Отчёты за {p} называют разные суммы, и какая верна, не видно', CONFLICTING_SOURCE_VERSIONS: 'Отчёты за {p} называют разные суммы, и какая верна, не видно',
  FILING_UNSOUND: 'В одном из отчётов за {p} эта строка пустая или не сходится с другими, поэтому сумма не показана',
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
/** Whether a check of the report took the line off the page: it was filed. */
const isHeld = (co, code, i) => !!co.held[code]?.includes(i) || !!co.asFiled[code]?.[i] || (co.pl?.[i]?.withheld || []).some(x => x.code === code && x.reason);
/** Whether the period has any line of the balance. */
const hasBalance = (co, i) => Object.keys(co.d).some(k => !isFlow(co, k) && (co.kind !== 'bank' || BANK_ROWS.bs.some(([x]) => x === k)) && co.g(k, i) != null) || Object.keys(co.asFiled).some(k => !isFlow(co, k) && co.asFiled[k][i]);
/** What to say of a line that is not there: the company left it out, or the whole statement is not in the database yet. */
const absent = (co, code, i) => {
  const p = co.grid.short[i];
  return co.plFiled?.[i] === false && isFlow(co, code) ? t('Цифры отчёта о финансовых результатах за {p} у нас ещё не загружены', { p })
    : !isFlow(co, code) && !hasBalance(co, i) ? t('Баланса за {p} у нас нет', { p }) : t('В отчёте за {p} нет строки «{line}»', { p, line: lineName(co, code) });
};

/** Why a filed amount is not on the page, one sentence. */
export function whyNoLine(co, code, i) {
  const p = co.grid.short[i], has = co.dq.find(x => x.y === i && x.row === 'have');
  const held = co.asFiled[code]?.[i];
  if (held) return held.v == null ? whyHidden(held.reason, p) : t('Строка «{line}» в отчёте за {p} не сходится с другими, поэтому показатель по ней не считается', { p, line: lineName(co, code) });
  if (has) return has.code === 'report_unreadable' ? t('Отчёт за {p} есть, но цифры не прочитаны', { p }) : t('Цифр отчёта за {p} у нас нет', { p });
  if (co.kind === 'bank' && STRUCK[code]) {
    if (STRUCK[code].some(k => co.asFiled[k]?.[i])) return whyHidden('PART_REFUSED', p);
    return !isFlow(co, code) && !co.checked?.[i]?.bal ? t('Баланса за {p} в отчёте нет или он не сходится', { p }) : t('Сумма считается по другим строкам, а в отчёте за {p} не хватает строк для неё', { p });
  }
  return isHeld(co, code, i) ? t('Строка «{line}» в отчёте за {p} не сходится с другими, поэтому не показана', { p, line: lineName(co, code) }) : absent(co, code, i);
}

/** The labels of an indicator chart's axis. */
export const metricLabels = (co, idx) => idx.map(i => ({ label: metricAxis(co, i), short: isTwelve(co, i) && co.twelve.base?.kind === 'ttm' ? t('12 мес.') : metricAxis(co, i, true) }));

const nothingToCompare = why => t('Не с чем сравнить: {why}', { why: why[0].toLowerCase() + why.slice(1) });
/** What is wrong with last year's months of the revenue growth (issuer_twelve.growth). */
const NO_BASE = { zero: 'В отчёте за {p} в строке «{line}» стоит ноль', negative: 'Выручка за {p} отрицательная', tiny: 'Выручка за {p} слишком мала, рост получился бы больше чем в 100 раз',
  prior_refused: 'Выручка за {p} противоречит цифрам за год', no_prior: 'Выручки за {p} у нас нет' };

/** Why an indicator has no figure for period i, one sentence. */
export function whyMissing(co, k, i) {
  // A bank's net loans and the like are the server's checked lines, not filed ones.
  const at = (code, j) => co.kind === 'bank' ? bankValue(co, code, j) : co.g(code, j);
  const p = co.grid.short[i], has = co.dq.find(x => x.y === i && x.row === 'have');
  // The market holds that year's profit and revenue, and the margin stands on them: it is the balance that is lacking (UTGA 2023).
  if (has && !FLOW_ONLY.has(k) && !hasBalance(co, i) && String(co.twelve?.base?.year) === co.grid.keys[i] && co.twelve.metrics?.nm?.value != null) return t('Баланса за {p} у нас нет', { p });
  // Later reports give some of that year's balance, and the page shows it: the figure lacks what they disagree on (UZAL 2025).
  const unsettled = !FLOW_ONLY.has(k) && (balanceDiffers(co, i) || balanceUnsound(co, i));
  if (has && !unsettled) return has.code === 'report_unreadable' ? t('Отчёт за {p} есть, но цифры не прочитаны', { p }) : t('Цифр отчёта за {p} у нас нет', { p });
  const m = markOf(co, k, i);
  if (m && !['ok', 'no_data'].includes(statusOf(m))) return markReasons(m, lang());
  // Beside a newer balance the profit is the last full year's: it is that report that lacks the figure.
  const year = isFallback(co, i) && !BALANCE.has(k) && !GROWTH[k] ? co.grid.keys.indexOf(String(co.twelve.base?.year)) : -1;
  if (year >= 0 && year !== i) return whyMissing(co, k, year);
  const flow = FLOW_ONLY.has(k);
  if (!flow) {
    if (co.spoiled?.[i]) return spoiledShort(co, i);
    if (badBal(co, i)) return balanceDiffers(co, i) ? t('В отчётах компании разные суммы баланса за {p}, поэтому он не показан', { p })
      : balanceUnsound(co, i) ? t('Баланс за {p} в одном из отчётов неполный или не сходится, поэтому он не показан', { p }) : t('Баланса за {p} в отчёте нет или он не сходится', { p });
  }
  const own = co.kind === 'bank' ? 'E' : 'F1480', equity = co.g(own, i), before = i > 0 && !badBal(co, i - 1) ? co.g(own, i - 1) : null;
  // ROE is struck on the average of the year, so that one below zero counts too.
  if (equity != null && (k === 'roe' || k === 'de') && equity <= 0) return markReasons({ status: 'negative_equity' }, lang());
  if (equity != null && k === 'roe' && before != null && equity + before <= 0) return markReasons({ status: 'negative_average' }, lang());
  const lines = FROM[co.kind]?.[k] || [];
  if (isPartGrowth(co, k, i) && at('F2010', i) != null) return nothingToCompare(t(NO_BASE[co.twelve.growth?.reason] || NO_BASE.no_prior, { p: monthsBefore(co), line: t('Выручка') }));
  if (k === 'rg' && i === co.grid.ytd && !isTwelve(co, i)) return t('Рост выручки считается за полный год, поэтому за {p} его нет', { p });
  if (GROWTH[k] && at(GROWTH[k], i) != null) {
    if (i > 0 && k !== 'rg' && (co.spoiled?.[i - 1] || (badBal(co, i - 1) && at(GROWTH[k], i - 1) != null))) {
      const why = spoiledShort(co, i - 1) || t('Баланс за {p} не сходится', { p: co.grid.short[i - 1] });
      return nothingToCompare(why);
    }
    // The page has no column of the year before its first one: the server says what is wrong with it.
    const opening = k === 'rg' && i === 0 ? co.opening : null;
    if (opening?.reason) return nothingToCompare(NOTHING[opening.reason] ? whyHidden(opening.reason, opening.year) : t('Строка «{line}» в отчёте за {p} не сходится с другими, поэтому показатель по ней не считается', { p: opening.year, line: t('Выручка') }));
    const filed = i > 0 && co.filedMark(GROWTH[k], i - 1);
    if (filed) return nothingToCompare(filed);
    return at(GROWTH[k], i - 1) === 0 || opening?.zero ? t('Не с чем сравнить: за предыдущий год в отчёте стоит ноль') : t('Не с чем сравнить: за предыдущий год цифр нет');
  }
  const missing = lines.find(code => at(code, i) == null);
  // Twelve months are built on last year's report too: with nothing missing here, it is that one that lacks the line (UZHM).
  if (!missing && isTwelve(co, i) && co.twelve.base?.kind === 'ttm' && !BALANCE.has(k)) {
    const last = co.grid.keys.indexOf(String(co.twelve.base.year - 1));
    if (last >= 0 && lines.some(code => at(code, last) == null)) return whyMissing(co, k, last);
  }
  const hidden = lines.map(code => at(code, i) == null ? co.asFiled[code]?.[i] : null).find(x => x && x.v == null);
  if (hidden) return whyHidden(hidden.reason, p);
  if (lines.some(code => at(code, i) == null && isHeld(co, code, i))) return t('Строки отчёта за {p} противоречат друг другу, поэтому показатель не считается', { p });
  if (k === 'gm' && missing === 'F2030') return t('Компания не выделяет себестоимость продаж в отчёте. Показатель посчитать нельзя.');
  if (k === 'ic' && (missing === 'F2180' || (!missing && !co.g('F2180', i)))) return t('В отчёте за {p} нет процентных расходов, поэтому покрытие процентов не считается', { p });
  if (missing) return absent(co, missing, i);
  // A zero in the demand line breaks the split of deposits its share is taken of (GRBK 2024).
  const zero = [...lines, ...(k === 'tdsh' ? ['DD'] : [])].find(code => at(code, i) === 0);
  if (zero) return t('В отчёте за {p} в строке «{line}» стоит ноль', { p, line: lineName(co, zero) });
  return t('Для этого показателя в отчёте за {p} не хватает данных', { p });
}

/**
 * One indicator at period i: {value, text, words, notes, why}. `text` is the
 * figure or a dash, `words` stand instead of a figure («Убыток»), `notes` under
 * it («Старый отчёт»); `why` explains any of them, null for a sound figure.
 */
export function metricCell(co, k, i, unit) {
  const m = markOf(co, k, i), value = statusOf(m) === 'incomparable' ? null : ['sound_year', 'as_filed'].includes(statusOf(m)) ? m.value : history(co)[i]?.[k] ?? null;
  const spoiled = co.spoiled?.[i] ? spoiledShort(co, i) : null;
  if (value == null || !Number.isFinite(value)) {
    const s = statusOf(m), said = s && !['ok', 'no_data', 'report_error'].includes(s) ? markLabel(s, lang()) : null;
    return { value: null, text: '—', words: said, notes: [], why: whyMissing(co, k, i) };
  }
  const notes = marksOf(m).map(x => markNote(m, x, lang())).filter(Boolean);
  return { value, text: fmtRatio(value, unit, k), words: null, notes, why: notes.length ? markReasons(m, lang()) : spoiled };
}

/** A peer's figure: {text, words, note, title}; `marks` are the comparison's own ({value, status, year?}),
 * `year` the full year a figure is of where the twelve months give none (EBITDA). */
export function peerCell(row, k, format, dash) {
  if (COEF[k]) return coefPeer(row, k, format, dash);
  const m = row.marks?.[k];
  if (!m) return { text: format(row[k]), title: row[k] == null ? dash : undefined, note: null, words: null };
  if (m.year && m.value != null && m.status !== 'sound_year') return { text: format(m.value), note: periodLabel({ kind: 'last_year', year: m.year }, lang()), words: null,
    title: t('За эти 12 месяцев показатель посчитать нельзя, поэтому здесь цифра за {y} год. В медиане группы она не участвует.', { y: m.year }) };
  const label = m.value == null ? markLabel(m.status, lang()) : markNote(m, m.status, lang()), title = markReasons(m, lang()) || undefined;
  if (m.value == null) return ['report_error', 'no_data'].includes(m.status) ? { text: '—', title, note: null, words: null } : { text: '—', words: label, title, note: null };
  return { text: (m.status === 'over_100' || m.marks?.includes('over_100')) && m.value > 100 ? '>100×' : format(m.value), note: m.status === 'over_100' ? null : label, title, words: null };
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
    t('Цифры в отчёте компании за {p} не сходятся.', { p }),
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
  one_off: ['Разовые операции', { ok: 'Резервы и прочие доходы банка обычного размера', deducted: 'Разовая сумма вычтена из резервов и прочих доходов, показатели посчитаны без неё', mark: 'Отчисления в резервы {r} {u} и прочие доходы {o} {u} необычно велики: стоимость риска, расходы к доходам и доля непроцентных доходов показаны с пометкой и в сравнении банков не участвуют' }],
  comparable: ['Проценты сопоставимы', { ok: 'Нет показателей больше 300%', mark: 'Больше 300% получилось у показателей: {m}. Вместо числа стоит «Несопоставимо»' }],
  fresh: ['Отчёт свежий', { ok: 'Последний отчёт — на {d}', mark: 'Последний отчёт — на {d}. Показатели помечены «Старый отчёт» и в сравнении не участвуют' }],
};
