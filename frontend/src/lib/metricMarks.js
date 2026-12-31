// How an indicator of the unified calculation is worded, the same on every page
// (ТЗ «единый расчёт» §5). The server decides the status; nothing here computes
// or compares a figure, and no rule code reaches a reader.
//
// A mark is {value, status, marks, period, computed?, refuted?}. «Рынок» calls
// the status `mark`; `markOf` reads either.

import { formatRatio } from './numberFormat.js';

const at = lang => (lang === 'uz' ? 1 : lang === 'en' ? 2 : 0);
const say = (words, lang) => words[at(lang)];

// The owner's switch «warnings» (siteSwitches.js): whether readers are told of a doubtful figure with ⚠.
let warnings = false;
export const showWarnings = on => { warnings = !!on; };
export const warningsOn = () => warnings;
// A figure of an earlier year in place of a refused one is served only while the switch is on.
const DOUBTFUL = new Set(['sound_year', 'one_off', 'old_report', 'old_year']);
// Doubts of the catalogue's own comparison, told whatever the switch: the figure is there only because they are (unified/status.py).
const TOLD_ALWAYS = new Set(['sound_year', 'as_filed', 'shares_differ']);
const doubtful = mark => TOLD_ALWAYS.has(mark) || (warnings && DOUBTFUL.has(mark));

/** The short words that stand in the cell instead of a figure or under it. */
const SHORT = {
  loss: ['Убыток', 'Zarar', 'Loss'],
  negative_equity: ['Отрицательный капитал', 'Manfiy kapital', 'Negative equity'],
  negative_average: ['Капитал был отрицательным', 'Kapital manfiy bo‘lgan', 'Equity was negative'],
  no_period: ['Нет данных за год', 'Yillik ma’lumot yo‘q', 'No annual figures'],
  no_shares: ['Нет числа акций', 'Aksiyalar soni yo‘q', 'No share count'],
  incomparable: ['Несопоставимо', 'Taqqoslab bo‘lmaydi', 'Not comparable'],
  one_off: ['Искажено разовой операцией', 'Bir martalik amaliyot buzgan', 'Distorted by a one-off'],
  no_price: ['Нет свежей цены', 'Yangi narx yo‘q', 'No recent price'],
  old_report: ['Старый отчёт', 'Eski hisobot', 'Old report'],
  old_year: ['За более ранний год', 'Oldingi yil uchun', 'For an earlier year'],
  other_period: ['Другой период', 'Boshqa davr', 'Different period'],
  as_filed: ['Отчёт не сходится', 'Hisobot mos kelmaydi', 'Report does not add up'],
  shares_differ: ['Число акций не сходится', 'Aksiyalar soni mos kelmaydi', 'Share count does not add up'],
};

// The words of a doubted figure while the switch is on (auditor ТЗ §5.3).
const WARNED = {
  short: { one_off: ['Разовая операция', 'Bir martalik amaliyot', 'One-off'] },
  long: { one_off: ['На показатель повлияла разовая операция. С другими банками не сравнивайте.',
    'Ko‘rsatkichga bir martalik amaliyot ta’sir qilgan. Boshqa banklar bilan taqqoslamang.',
    'A one-off affected this figure. Do not compare it with other banks.'] },
};
const NO_FIGURE = ['Нет данных', 'Ma’lumot yo‘q', 'No data'];

const LONG = {
  loss: ['За последние 12 месяцев у компании убыток, поэтому P/E не считается.',
    'So‘nggi 12 oyda kompaniya zarar ko‘rgan, shuning uchun P/E hisoblanmaydi.',
    'The company made a loss over the last 12 months, so there is no P/E.'],
  negative_equity: ['Обязательства компании больше её активов: собственный капитал ниже нуля, делить на него нельзя.',
    'Kompaniyaning majburiyatlari aktivlaridan ko‘p: o‘z kapitali noldan past, unga bo‘lib bo‘lmaydi.',
    'The company owes more than it owns: equity is below zero and cannot be a base.'],
  negative_average: ['В этом периоде компания была должна больше, чем имела: средний капитал ниже нуля, делить на него нельзя.',
    'Bu davrda kompaniyaning qarzi aktivlaridan ko‘p bo‘lgan: o‘rtacha kapital noldan past, unga bo‘lib bo‘lmaydi.',
    'In this period the company owed more than it owned: average equity is below zero and cannot be a base.'],
  no_period: ['12 месяцев собрать не из чего: цифр последнего годового отчёта компании у нас нет.',
    '12 oyni yig‘ib bo‘lmaydi: kompaniyaning so‘nggi yillik hisoboti raqamlari bizda yo‘q.',
    'Twelve months cannot be put together: we do not have the figures of the company’s latest annual report.'],
  no_shares: ['У нас нет числа выпущенных акций компании, поэтому показатель на акцию не считается.',
    'Bizda kompaniya chiqargan aksiyalar soni yo‘q, shuning uchun bir aksiyaga ko‘rsatkich hisoblanmaydi.',
    'We do not have the number of shares the company has issued, so there is no per-share figure.'],
  over_100: ['Прибыль за 12 месяцев очень мала по сравнению с ценой. В сравнении компаний значение не участвует.',
    '12 oylik foyda narxga nisbatan juda kichik. Kompaniyalarni taqqoslashda bu qiymat qatnashmaydi.',
    'Twelve-month profit is very small against the price. The figure is left out of comparisons.'],
  incomparable: ['База расчёта слишком мала, и процент получился несоразмерным: {n}%. В сравнении компаний он не участвует.',
    'Hisoblash bazasi juda kichik, foiz nomutanosib chiqqan: {n}%. Kompaniyalarni taqqoslashda qatnashmaydi.',
    'The base is too small, which makes the percentage meaningless: {n}%. It is left out of comparisons.'],
  one_off: ['В отчёте большие отчисления в резервы и почти такие же прочие доходы: похоже на разовую операцию. Значение показано как в отчёте, в сравнении банков не участвует.',
    'Hisobotda zaxiralarga katta ajratmalar va deyarli shuncha boshqa daromadlar bor: bu bir martalik amaliyotga o‘xshaydi. Qiymat hisobotdagidek ko‘rsatilgan, banklarni taqqoslashda qatnashmaydi.',
    'The report has large provisions and almost equal other income, which looks like a one-off. The figure is shown as reported and is left out of bank comparisons.'],
  no_price: ['По акции давно не было сделок. Без свежей цены P/E, P/B и P/S не считаются.',
    'Aksiya bo‘yicha anchadan beri bitim bo‘lmagan. Yangi narxsiz P/E, P/B va P/S hisoblanmaydi.',
    'The share has not traded for a long time. P/E, P/B and P/S need a recent price.'],
  old_report: ['Компания давно не публиковала отчётность. Значение посчитано по последнему отчёту, в сравнении компаний не участвует.',
    'Kompaniya anchadan beri hisobot e’lon qilmagan. Qiymat so‘nggi hisobot bo‘yicha hisoblangan, taqqoslashda qatnashmaydi.',
    'The company has not published a report for a long time. The figure uses its latest report and is left out of comparisons.'],
  old_year: ['Последний отчёт компании новее, но 12 месяцев из него не собрать, поэтому это цифра за более ранний год. В сравнении компаний она не участвует.',
    'Kompaniyaning so‘nggi hisoboti yangiroq, lekin undan 12 oyni yig‘ib bo‘lmaydi, shuning uchun bu oldingi yil raqami. Taqqoslashda qatnashmaydi.',
    'The company has a newer report, but twelve months cannot be put together from it, so this is an earlier year’s figure. It is left out of comparisons.'],
  other_period: ['Отчётность этой компании относится к другим 12 месяцам, поэтому в сравнении она не участвует.',
    'Bu kompaniyaning hisoboti boshqa 12 oyga tegishli, shuning uchun taqqoslashda qatnashmaydi.',
    'This company’s report covers a different 12 months, so it is left out of the comparison.'],
  shares_differ: ['Число акций не сходится с уставным капиталом в отчёте, поэтому показателю пока доверять нельзя. В сравнении компаний он не участвует.',
    'Aksiyalar soni hisobotdagi ustav kapitaliga mos kelmaydi, shuning uchun ko‘rsatkichga hozircha ishonib bo‘lmaydi. Taqqoslashda qatnashmaydi.',
    'The share count does not agree with the charter capital in the report, so the figure cannot be trusted yet. It is left out of comparisons.'],
  // Which of the two it is, only the page of the report itself knows (issuer/reasons.js).
  no_data: ['Для этого показателя не хватает строки отчёта: компания её не заполнила или её цифры у нас ещё не загружены.',
    'Bu ko‘rsatkich uchun hisobotning bir qatori yetishmaydi: kompaniya uni to‘ldirmagan yoki raqamlari bizda hali yuklanmagan.',
    'A line of the report is missing for this figure: the company left it out, or its figures are not loaded here yet.'],
};
// The same where the profit is a full year's, which may be long past: {y} is that year.
const LONG_YEAR = {
  loss: ['За {y} год у компании убыток, поэтому P/E не считается.',
    '{y}-yilda kompaniya zarar ko‘rgan, shuning uchun P/E hisoblanmaydi.',
    'The company made a loss in {y}, so there is no P/E.'],
  over_100: ['Прибыль за {y} год очень мала по сравнению с ценой. В сравнении компаний значение не участвует.',
    '{y}-yil foydasi narxga nisbatan juda kichik. Kompaniyalarni taqqoslashda bu qiymat qatnashmaydi.',
    'Profit for {y} is very small against the price. The figure is left out of comparisons.'],
};
const REFUTED = {
  balance: ['Баланс компании не сходится, поэтому показатель не считается.',
    'Kompaniya balansi mos kelmaydi, shuning uchun ko‘rsatkich hisoblanmaydi.',
    'The company’s balance sheet does not add up, so the figure is not calculated.'],
  line: ['Строки отчёта противоречат друг другу, поэтому показатель не считается.',
    'Hisobot qatorlari bir-biriga zid, shuning uchun ko‘rsatkich hisoblanmaydi.',
    'Lines of the report contradict each other, so the figure is not calculated.'],
  unsound: ['В одном из отчётов компании за этот период строка пустая или не сходится с другими, поэтому показатель не показан.',
    'Kompaniyaning bu davr hisobotlaridan birida qator bo‘sh yoki boshqalariga mos kelmaydi, shuning uchun ko‘rsatkich ko‘rsatilmagan.',
    'In one of the company’s filings for this period the line is empty or does not agree with the others, so the figure is not shown.'],
  filings: ['В отчётах компании за этот период разные суммы, поэтому показатель не показан.',
    'Kompaniyaning bu davr hisobotlarida summalar turlicha, shuning uchun ko‘rsatkich ko‘rsatilmagan.',
    'The company’s filings give different amounts for this period, so the figure is not shown.'],
};

export const statusOf = m => m?.mark ?? m?.status ?? null;
export const marksOf = m => (m?.marks || []).filter(x => x !== 'no_data');

/** A figure that takes part in medians, ranks, filters and sorting. */
export const isCounted = m => m?.value != null && !(m.marks || []).length;

/** «Убыток», «Старый отчёт»…; null for a figure that needs no words. */
export function markLabel(status, lang) {
  if (status === 'report_error' || status === 'no_data') return say(NO_FIGURE, lang);
  const words = (warnings && WARNED.short[status]) || SHORT[status];
  return words ? say(words, lang) : null;
}

/** The words under a figure: ⚠ before those that cast doubt on it, the year of one that is not of these months. */
export function markNote(m, mark, lang) {
  const words = mark === 'sound_year' ? periodLabel(m.period, lang) : markLabel(mark, lang);
  return words && doubtful(mark) ? `⚠ ${words}` : words;
}

/** Whether a figure is shown with ⚠. */
export const isWarned = m => m?.value != null && [statusOf(m), ...(m.marks || [])].some(doubtful);
/** Whether any of the columns `fields` of a screener row is. */
export const rowWarned = (row, fields) => fields.some(field => isWarned(row.marks?.[field]));

const percent = (n, lang) => new Intl.NumberFormat(lang === 'en' ? 'en-US' : lang === 'uz' ? 'uz-UZ' : 'ru-RU', { maximumFractionDigits: 0 }).format(n);

/** «9 месяцев 2026», «2025 год»: the report that ends on `day`. */
export function reportName(day, lang) {
  const [y, mo] = String(day).split('-'), n = Number(mo);
  return n === 12 ? say([`${y} год`, `${y}-yil`, y], lang) : say([`${n} ${n < 5 ? 'месяца' : 'месяцев'} ${y}`, `${y}-yil ${n} oyi`, `the ${n} months of ${y}`], lang);
}
/** «Это цифра за 2025 год. За 9 месяцев 2026 в отчёте не сходится капитал, …» */
function soundYear(m, lang) {
  const y = m?.period?.year, p = reportName(m?.instead, lang);
  const [ru, uz, en] = m?.refuted !== 'balance' ? ['строки отчёта не сходятся', 'hisobot qatorlari mos kelmaydi', 'the lines of the report do not add up']
    : m.about === 'equity' ? ['в отчёте не сходится капитал', 'hisobotda kapital mos kelmaydi', 'equity in the report does not add up']
      : ['в отчёте не сходится баланс', 'hisobotda balans mos kelmaydi', 'the balance sheet in the report does not add up'];
  return say([`Это цифра за ${y} год. За ${p} ${ru}, поэтому свежую посчитать нельзя. В сравнении компаний она не участвует.`,
    `Bu ${y}-yil raqami. ${p} uchun ${uz}, shuning uchun yangisini hisoblab bo‘lmaydi. Taqqoslashda qatnashmaydi.`,
    `This is the figure for ${y}. For ${p} ${en}, so a newer one cannot be calculated. It is left out of comparisons.`], lang);
}

/** The full sentence of one status of a figure. */
export function markReason(m, status, lang) {
  if (status === 'report_error') return say(REFUTED[m?.refuted] || REFUTED.line, lang);
  if (status === 'sound_year') return soundYear(m, lang);
  if (status === 'as_filed') return filedNote([{ as_filed: m }], lang)?.replace(/^≠ /, '') || '';
  const { kind, year } = m?.period || {};
  if (LONG_YEAR[status] && year && kind !== 'ttm') return say(LONG_YEAR[status], lang).replace('{y}', year);
  const words = (warnings && WARNED.long[status]) || LONG[status];
  if (!words) return '';
  const text = say(words, lang);
  return status !== 'incomparable' ? text : m?.computed != null ? text.replace('{n}', percent(m.computed, lang)) : text.replace(/: \{n\}%/, '');
}

/** Every reason a figure carries, or why there is none. */
export function markReasons(m, lang) {
  const all = [...new Set([statusOf(m), ...(m?.marks || [])])].filter(s => s && s !== 'ok');
  return all.map(s => markReason(m, s, lang)).filter(Boolean).join(' ');
}

const MONTHS = {
  ru: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'],
  uz: ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};

/** «12 мес. до сентября 2026», «2025», «за 2025 год», «на 30.09.2026». */
export function periodLabel(period, lang) {
  if (!period) return '';
  const { kind, year, end } = period;
  const [y, mo, d] = String(end || '').split('-');
  if (kind === 'year') return String(year);
  if (kind === 'last_year') return say([`за ${year} год`, `${year}-yil uchun`, `for ${year}`], lang);
  if (kind === 'date') return say([`на ${d}.${mo}.${y}`, `${d}.${mo}.${y} holatiga`, `as of ${d}.${mo}.${y}`], lang);
  const month = (MONTHS[lang] || MONTHS.ru)[Number(mo) - 1];
  return say([`12 мес. до ${month} ${y}`, `${y}-yil ${month}gacha 12 oy`, `12 mo. to ${month} ${y}`], lang);
}

/** The narrow form of a column head: «12 мес. до 09.2026». */
export function periodShort(period, lang) {
  if (period?.kind !== 'ttm') return periodLabel(period, lang);
  const [y, mo] = String(period.end).split('-');
  return say([`12 мес. до ${mo}.${y}`, `${mo}.${y} gacha 12 oy`, `12 mo. to ${mo}.${y}`], lang);
}

/** The caption under a figure: «2026Q3», as under the ratios of one report, or the year of a full one. The twelve months are in its title. */
export function periodQuarter(period, lang) {
  const [, y, day] = /^(\d{4})-(03-31|06-30|09-30|12-31)$/.exec(period?.end || '') || [];
  return y && (period.kind === 'ttm' || period.kind === 'date') ? `${y}Q${parseInt(day, 10) / 3}` : periodShort(period, lang);
}

/**
 * What a cell says about a figure of the unified calculation: {text, note,
 * period, title, missing}. `note` are the words under the figure («Старый
 * отчёт»), `missing` a cell whose text is words or a dash. Null for a figure
 * without a mark: the old calculation is on, or the metric is not part of it.
 */
export function markedDisplay(metric, digits, suffix, lang, { gap = null } = {}) {
  const status = metric?.mark;
  if (!status || status === 'not_applicable') return null;
  const period = status === 'sound_year' ? null : periodQuarter(metric.period, lang) || null; // its note is the year
  const reasons = markReasons(metric, lang);
  // A class with no share count is not short of a price: its own words stand.
  const label = status === 'no_price' && gap?.sharesOnly ? gap.label : markLabel(status, lang);
  const title = [reasons, status === 'no_price' ? gap?.title : null, periodLabel(metric.period, lang)].filter(Boolean).join(' · ') || undefined;
  if (metric.value == null) {
    const dash = status === 'report_error' || status === 'no_data';
    return { text: dash ? '—' : label, note: dash ? label : null, period: null, title, missing: true };
  }
  const notes = marksOf(metric).filter((mark) => mark !== 'over_100').map((mark) => markNote(metric, mark, lang));
  return {
    text: metric.value > 100 && marksOf(metric).includes('over_100') ? '>100×' : `${formatRatio(metric.value, digits, lang)}${suffix}`,
    note: notes.join(' · ') || null, period, title, missing: false,
  };
}

// Why the lines of a report disagree, for a figure struck on the amount it files (the catalogue's words: issuer/model.js DOUBT).
const FILED_WHY = {
  SOURCE_NET_PROFIT_MISMATCH: ['прибыль до налога минус налог не равна чистой прибыли', 'soliqqacha foyda minus soliq sof foydaga teng emas', 'profit before tax less tax does not equal net profit'],
  SOURCE_GROSS_PROFIT_MISMATCH: ['выручка минус себестоимость не равна валовой прибыли', 'tushum minus tannarx yalpi foydaga teng emas', 'revenue less cost of sales does not equal gross profit'],
};
const FILED_ODD = ['строки не сходятся между собой', 'qatorlar bir-biriga mos kelmaydi', 'the lines do not agree with each other'];

/**
 * What is written under figures struck on an amount that a check refused
 * (server.metrics.market, `as_filed`): each report once, or null.
 */
export function filedNote(metrics, lang) {
  const said = metrics.flatMap(m => m?.as_filed?.why || []).map(({ period, reason }) => {
    const p = reportName(period, lang), odd = say(FILED_WHY[reason] || FILED_ODD, lang);
    return say([`В отчёте за ${p} ${odd}.`, `${p} hisobotida ${odd}.`, `In the report for ${p}, ${odd}.`], lang);
  });
  return said.length ? `≠ ${[...new Set(said)].join(' ')} ${say(['Посчитано по сумме из отчёта, в сравнении компаний не участвует.',
    'Hisobotdagi summa bo‘yicha hisoblangan, taqqoslashda qatnashmaydi.', 'Calculated from the amount in the report and left out of comparisons.'], lang)}` : null;
}

/** Such a figure as «Компания» and «Рынок» print it beside «≠»: {text, note, period, title, missing}; null for any other. */
export function filedDisplay(metric, digits, suffix, lang) {
  const filed = metric?.as_filed;
  if (!filed) return null;
  const { text, note, period, missing } = markedDisplay({ ...filed, mark: filed.marks[0] || 'ok' }, digits, suffix, lang);
  return { text, note, period, missing, title: [filedNote([metric], lang), periodLabel(filed.period, lang)].filter(Boolean).join(' · ') };
}

/** The words that head the explanation of «≠», as in the catalogue. */
export const filedTitle = lang => say(['Как в отчёте · не сходится', 'Hisobotdagidek · mos kelmaydi', 'As reported · does not add up'], lang);

/** The figure a row is ordered by; one beyond 100× is not a number to rank, nor is one struck on a refused amount. */
export function rankedMultiple(metric) {
  if (metric?.as_filed) return null;
  const outside = metric?.mark ? marksOf(metric).includes('over_100') : metric?.status === 'out_of_range';
  return outside || (metric?.mark && isWarned(metric)) ? null : metric?.value ?? null;
}

/** The number the file of «Рынок» has for a cell: the one on screen, also beside «≠», and the one behind «>100×». */
export const exportedMultiple = metric => (metric?.as_filed || metric)?.value ?? null;

/** The latest balance itself where the site does not trust it: nothing struck on it is shown (ТЗ §5). */
export const refusedBalance = end => ({ value: null, mark: 'report_error', marks: ['report_error'], refuted: 'balance', period: end ? { kind: 'date', end } : null });

/** «Рынок»: whether the row's latest balance stands, asked of a figure struck on it (server.metrics.market). */
export const balanceStands = multipleOf => row => multipleOf(row, 'equity_assets')?.refuted !== 'balance';

/** A row of the screener, a panel or a peers' table (server.metrics.screener):
 * its figure `field` with the mark and the twelve months, null under the old calculation. */
export function rowMetric(row, field) {
  if (!row?.unified) { // a chosen year's own row carries only what is withheld from it
    const held = row?.marks?.[field];
    return held ? { value: held.value, mark: held.status, marks: [held.status], refuted: held.refuted, period: held.end ? { kind: 'date', end: held.end } : null } : null;
  }
  if (field === 'balance') return row.unified.balance_refused ? refusedBalance(row.unified.end) : null;
  const mark = row.marks?.[field];
  // P/B stands on the balance of one day, the rest on the twelve months.
  const period = field === 'pb' && row.unified.end ? { kind: 'date', end: row.unified.end } : row.unified.base;
  return mark ? { value: mark.value, mark: mark.status, marks: mark.marks || [mark.status], period: mark.period || period, ...(mark.refuted ? { refuted: mark.refuted } : {}), ...(mark.instead ? { instead: mark.instead, about: mark.about } : {}) }
    : row[field] != null ? { value: row[field], mark: 'ok', marks: [], period } : null;
}
