/**
 * The coefficients each type of company has (server: catalog/coefficients.py):
 * their names, what they are struck on, and the words that stand where a figure
 * cannot. The server decides which a company has and calculates every one; this
 * module only words them.
 */
import { markLabel, markReasons, statusOf } from '../../../lib/metricMarks.js';
import { lang, t, tn } from './i18n.js';
import { BMX, LABEL, MX, dfmt, fmtRatio, money, nf, perShare } from './model.js';

/** How the page's own multiples of today are struck, told on a tap as a coefficient's is. */
export const HOW = {
  pe: 'Стоимость всех акций по сегодняшней цене ÷ чистая прибыль за 12 месяцев', pb: 'Стоимость всех акций по сегодняшней цене ÷ собственный капитал на дату отчёта',
  dy: 'Последний дивиденд на одну акцию, о котором решили за год ÷ сегодняшняя цена акции',
};

/** How the figures that stand on a price or a share count are struck for a past year: at its own end (server: catalog/market_years.py). */
export const YEAR_HOW = {
  pe: 'Стоимость всех акций на конец года ÷ чистая прибыль за год', pb: 'Стоимость всех акций на конец года ÷ собственный капитал на конец года',
  dy: 'Последний дивиденд на одну акцию, о котором решили в этом году ÷ цена акции на конец года',
  ps: 'Стоимость всех акций на конец года ÷ выручка за год', eve: '(Стоимость всех акций на конец года + чистый долг) ÷ EBITDA за год. EBITDA — оценка',
  eps: 'Чистая прибыль за год ÷ число всех акций на конец года, в пересчёте на сегодняшние акции', bvps: 'Собственный капитал на конец года ÷ число всех акций на конец года, в пересчёте на сегодняшние акции',
  payout: 'Дивиденды по всем акциям, о которых решили в этом году ÷ чистая прибыль за год. Больше 100% — компания выплатила больше, чем заработала',
};

/** [name, unit, what it is, how it is struck]; 'sum' is an amount, 'share' an amount per share. */
export const COEF = {
  npg: ['Рост прибыли', '%', 'чистая прибыль к тому же периоду прошлого года', 'Чистая прибыль за период ÷ за тот же период прошлого года − 1'],
  cgi: ['Рост доходов за 5 лет', '%', 'в среднем за год', 'Среднегодовой рост доходов: (последний полный год ÷ первый год) в степени 1 ÷ число лет, минус 1. У банка это процентные доходы, у страховой компании — доходы от страховых услуг'],
  cgp: ['Рост прибыли за 5 лет', '%', 'в среднем за год', 'Среднегодовой рост чистой прибыли по полным годам'],
  cga: ['Рост активов за 5 лет', '%', 'в среднем за год', 'Среднегодовой рост активов на конец года'],
  cge: ['Рост капитала за 5 лет', '%', 'в среднем за год', 'Среднегодовой рост собственного капитала на конец года'],
  cgl: ['Рост кредитов за 5 лет', '%', 'в среднем за год', 'Среднегодовой рост кредитов на конец года. Сайт берёт кредиты за вычетом резервов, как и в «Росте кредитов»'],
  eqg: ['Рост капитала с начала года', '%', 'собственный капитал к 1 января', 'Собственный капитал на дату отчёта ÷ на начало года − 1. Капитал растёт от прибыли, но и от выпуска акций и переоценки, поэтому сравните с прибылью за этот же период'],
  ret: ['Накопленная прибыль в капитале', '%', 'нераспределённая прибыль к капиталу', 'Нераспределённая прибыль ÷ собственный капитал. Показывает, сколько капитала компания заработала сама'],
  roic: ['ROIC', '%', 'прибыль на вложенный капитал', 'Операционная прибыль за 12 месяцев после налога ÷ средняя сумма капитала и кредитов. Доля налога — из самого отчёта, а если она меньше 0 или больше 100%, взято 15%'],
  pfx: ['Прибыль до налога без курсовых разниц', 'sum', 'за 12 месяцев', 'Прибыль до налога (240) − доходы от курсовых разниц (150) + убытки от курсовых разниц (200)'],
  clq: ['Текущая ликвидность', '×', 'деньги, дебиторка и запасы к краткосрочным долгам', '(Деньги 320 + краткосрочные инвестиции 370 + дебиторка 210 + запасы 140) ÷ текущие обязательства 600. Обычно ориентир — от 1 до 2 и выше'],
  qlq: ['Быстрая ликвидность', '×', 'то же без запасов', '(Деньги 320 + краткосрочные инвестиции 370 + дебиторка 210) ÷ текущие обязательства 600. Обычно ориентир — 0,8–1'],
  alq: ['Абсолютная ликвидность', '×', 'только деньги и краткосрочные инвестиции', '(Деньги 320 + краткосрочные инвестиции 370) ÷ текущие обязательства 600. Обычно ориентир — от 0,2'],
  debt: ['Кредиты и займы', 'sum', 'на дату отчёта', 'Строки 570 + 580 + 730 + 740 + 750. В строке 750 (текущая часть долгосрочных обязательств) могут быть и не кредиты, тогда сумма завышена'],
  dte: ['Кредиты к капиталу', '×', 'кредиты и займы на 1 сум капитала', 'Кредиты и займы (570 + 580 + 730 + 740 + 750) ÷ собственный капитал 480'],
  ndebt: ['Чистый долг', 'sum', 'кредиты минус деньги', 'Кредиты и займы − деньги 320 − краткосрочные инвестиции 370'],
  nde: ['Чистый долг к EBITDA', '×', 'за сколько лет EBITDA закроет долг', 'Чистый долг ÷ EBITDA за 12 месяцев. До 3 — спокойно, больше 4–5 — тяжело. EBITDA — оценка'],
  ps: ['P/S', '×', 'цена к выручке', 'Стоимость всех акций по сегодняшней цене ÷ выручка за 12 месяцев'],
  eve: ['EV/EBITDA', '×', 'стоимость компании с долгом к EBITDA', '(Стоимость всех акций по сегодняшней цене + чистый долг) ÷ EBITDA за 12 месяцев. EBITDA — оценка'],
  eps: ['Прибыль на акцию', 'share', 'за 12 месяцев', 'Чистая прибыль за 12 месяцев ÷ число всех акций сегодня. С другими компаниями не сравнивается: номинал и число акций у всех разные'],
  bvps: ['Капитал на акцию', 'share', 'на дату отчёта', 'Собственный капитал ÷ число всех акций, вместе с привилегированными. С другими компаниями не сравнивается'],
  payout: ['Доля прибыли на дивиденды', '%', 'дивиденды за 12 месяцев к прибыли', 'Дивиденды по всем акциям, о которых решили за последние 12 месяцев ÷ чистая прибыль за 12 месяцев. Больше 100% — компания выплатила больше, чем заработала. В дивидендной доходности — только последний дивиденд на одну акцию, поэтому P/E × доходность может дать другую цифру'],
  npl: ['NPL', '%', 'проблемные кредиты, данные ЦБ', 'Проблемные кредиты ÷ все кредиты банка, по таблице ЦБ'],
  msa: ['Доля по активам', '%', 'среди всех банков, данные ЦБ', 'Активы банка ÷ активы всех банков страны, по таблице ЦБ'],
  msl: ['Доля по кредитам', '%', 'среди всех банков, данные ЦБ', 'Кредиты банка ÷ кредиты всех банков страны, по таблице ЦБ'],
  msd: ['Доля по депозитам', '%', 'среди всех банков, данные ЦБ', 'Депозиты банка ÷ депозиты всех банков страны, по таблице ЦБ'],
  comb: ['Комбинированный коэффициент', '%', 'себестоимость и расходы к выручке', '(Себестоимость страховых услуг 070 + расходы периода 090) ÷ чистая выручка 060. Больше 100% — страхование само по себе убыточно'],
  cinc: ['Себестоимость к выручке', '%', 'из 100 сум выручки', 'Себестоимость страховых услуг 070 ÷ чистая выручка 060. Это не убыточность по выплатам: в себестоимости не только выплаты'],
  exr: ['Расходы к выручке', '%', 'расходы периода', 'Расходы периода 090 ÷ чистая выручка 060'],
  iyld: ['Доходность вложений', '%', 'доходы от финансов к вложениям', 'Доходы от финансовой деятельности 160 ÷ средние вложения и деньги (030 + 410 + 460). В доходах есть и курсовая разница, поэтому при росте доллара показатель выше'],
  rese: ['Резервы к капиталу', '×', 'страховые резервы на 1 сум капитала', 'Страховые резервы 720 ÷ собственный капитал 570'],
  invr: ['Вложения к резервам', '×', 'чем покрыты обязательства перед клиентами', 'Вложения и деньги (030 + 410 + 460) ÷ страховые резервы 720. Меньше 1 — вложений не хватает'],
  ince: ['Выручка к капиталу', '×', 'нагрузка на капитал', 'Чистая выручка 060 за 12 месяцев ÷ собственный капитал 570'],
  port: ['Лизинговый портфель', 'sum', 'долги клиентов по лизингу', 'Долгосрочная дебиторка 110 + дебиторка 210'],
  pgr: ['Рост портфеля', '%', 'к началу года', 'Лизинговый портфель на дату отчёта ÷ на начало года − 1'],
  pyld: ['Доходность портфеля', '%', 'выручка к среднему портфелю', 'Выручка 010 за 12 месяцев ÷ средний лизинговый портфель'],
  cod: ['Стоимость кредитов', '%', 'проценты к среднему долгу', '(Проценты 180 + проценты по финансовой аренде 190) ÷ средняя сумма кредитов и займов'],
  nlm: ['Чистая лизинговая маржа', '%', 'выручка минус проценты к портфелю', '(Выручка 010 − проценты 180 − проценты по аренде 190) ÷ средний лизинговый портфель'],
  lci: ['Расходы к доходам', '%', 'расходы периода к чистому доходу', 'Расходы периода 040 ÷ (выручка 010 − проценты 180 и 190 + прочие доходы 090)'],
  lic: ['Покрытие процентов', '×', 'прибыль до процентов к процентам', '(Прибыль до налога 240 + проценты 180 и 190) ÷ проценты 180 и 190'],
  pdb: ['Портфель к кредитам', '×', 'портфель на 1 сум долга', 'Лизинговый портфель ÷ кредиты и займы. Меньше 1 — портфеля не хватает, чтобы закрыть долг'],
};
const TODAY = new Set(['pe', 'pb', 'dy', 'ps', 'eve', 'eps', 'bvps', 'payout']);
/** What stands for a price multiple while today's prices are not here. */
export const PRICES = { loading: 'цены загружаются', failed: 'цены не загрузились, обновите страницу' };
export const isToday = k => TODAY.has(k);
export const OVER_YEARS = new Set(['cgi', 'cgp', 'cga', 'cge', 'cgl']);
const AT_DATE = new Set(['eqg', 'ret', 'clq', 'qlq', 'alq', 'debt', 'dte', 'ndebt', 'rese', 'invr', 'port', 'pgr', 'pdb', 'npl', 'msa', 'msl', 'msd']);

// Where each stands among the rows the page already has: [group, keys]; a group of a new name follows the one before it.
const PLACES = {
  bank: [['Рост', ['npg', 'eqg', 'cgi', 'cgp', 'cga', 'cge', 'cgl']], ['Качество кредитов', ['npl']], ['Фондирование и капитал', ['ret']], ['Место среди банков', ['msa', 'msl', 'msd']]],
  industry: [['Рост', ['npg', 'eqg', 'cgi', 'cgp', 'cga', 'cge']], ['Рентабельность', ['roic', 'pfx']], ['Устойчивость', ['ret']], ['Ликвидность', ['clq', 'qlq', 'alq']], ['Кредиты и займы', ['debt', 'dte', 'ndebt', 'nde', 'lic', 'pdb']],
    ['Лизинг', ['port', 'pgr', 'pyld', 'cod', 'nlm', 'lci']], ['Страхование', ['comb', 'cinc', 'exr', 'iyld', 'invr', 'rese', 'ince']]],
};
const LAST = [['Оценка рынком', ['ps', 'eve']], ['На акцию', ['eps', 'bvps', 'payout']]];
/** The rows of «Коэффициенты»: the page's own without what means nothing for this type of company, and its coefficients. */
export function ratioGroups(kind, coef) {
  const own = new Map((coef?.keys || []).map(([k, , dir]) => [k, dir])), hidden = new Set(coef?.hidden || []);
  const row = k => [k, COEF[k][0], COEF[k][1], own.get(k), COEF[k][2]], groups = (kind === 'bank' ? BMX : MX).map(([name, list]) => [name, list.filter(([k]) => !hidden.has(k))]);
  const market = groups.pop();
  for (const [name, keys] of PLACES[kind === 'bank' ? 'bank' : 'industry']) {
    const rows = keys.filter(k => own.has(k)).map(row), at = groups.find(g => g[0] === name);
    if (at) at[1].push(...rows); else groups.push([name, rows]);
  }
  groups.push([market[0], [...market[1], ...LAST[0][1].filter(k => own.has(k)).map(row)]], [LAST[1][0], LAST[1][1].filter(k => own.has(k)).map(row)]);
  return groups.filter(([, list]) => list.length);
}

/** The columns of «Аналоги»: by view, for a type of company. */
const SETS = {
  growth: ['npg', 'eqg', 'cgi', 'cgp', 'cga', 'cge', 'cgl', 'ret'], debt: ['debt', 'ndebt', 'dte', 'nde', 'clq', 'qlq', 'alq'],
  leasing: ['port', 'pgr', 'pyld', 'cod', 'nlm', 'lci', 'dte', 'lic', 'pdb'], insurance: ['comb', 'cinc', 'exr', 'iyld', 'invr', 'rese', 'ince'], share: ['msa', 'msl', 'msd'],
};
const VIEW = { fin: 'Финансы', qual: 'Доходность и долг', growth: 'Рост', debt: 'Кредиты и ликвидность', leasing: 'Лизинг', insurance: 'Страхование', mkt: 'Рынок' };
const column = k => [k, COEF[k][1] === '%' ? `${t(COEF[k][0])}, %` : COEF[k][0], COEF[k][3]];
const MORE = { qual: ['roic'], mkt: ['ps', 'eve', 'payout'] };
/** {view: columns} of an enterprise's «Аналоги» and [[view, its name]]. */
export function peerViews(sets, coef) {
  const own = new Set((coef?.keys || []).map(([k]) => k)), hidden = new Set(coef?.hidden || []), family = coef?.family, out = {};
  for (const view of ['fin', 'qual', 'growth', 'debt', 'leasing', 'insurance', 'mkt']) {
    if ((view === 'debt' && family !== 'enterprise') || (['leasing', 'insurance'].includes(view) && family !== view)) continue;
    const cols = [...(sets[view] || []).filter(([k]) => !hidden.has(k)), ...(SETS[view] || MORE[view] || []).filter(k => own.has(k)).map(column)];
    if (cols.length) out[view] = cols;
  }
  return [out, Object.keys(out).map(view => [view, t(VIEW[view])])];
}
/** The views whose every column is struck for one type of company: only such companies are listed there. */
export const ofOneType = view => view in SETS;
export const bankColumns = view => (SETS[view] || []).filter(k => COEF[k]).map(column);

/** Fewer figures than this, the company's own among them, make no median and no place (server: issuer_compare.FEWEST). */
const FEWEST = 3;
/** The groups of the types that have one: an enterprise has its industry and every enterprise. */
export const TYPE = { bank: 'Банки', insurance: 'Страховые компании', leasing: 'Лизинговые компании', finance: 'Биржа и другие финансовые компании' };
/**
 * Whom the company is compared with: its own type alone. `wide` is an enterprise,
 * which may take every enterprise in place of its industry (`own`).
 */
export function groupOf(peers, wanted) {
  const wide = (peers.coef?.family || 'enterprise') === 'enterprise', own = !wide || (!!wanted && peers.same.length + 1 >= FEWEST), list = own ? peers.same : peers.all;
  return { own, wide, name: own ? 'same' : 'all', list, enough: list.length + 1 >= FEWEST };
}
/** Why the group has no usual level of a figure. */
export const noUsual = group => t(group.enough ? 'Мало данных' : 'Не с кем сравнить');

// ------------------------------------------------------------------- words
const WORDS = { to_profit: 'вышла в плюс', now_loss: 'убыток', loss: 'убыток', start_loss: 'был убыток', no_debt: 'нет кредитов', net_cash: 'денег больше долга', no_interest: 'нет процентов', ebitda_neg: 'EBITDA отрицательная',
  negative_equity: 'капитал ниже нуля', accumulated_loss: 'накопленный убыток', over_50: '>50×', no_dividend: 'не платила', cash_above_price: 'денег больше цены', cbu_differs: 'отчёт и ЦБ расходятся' };
const WHY = {
  balance: 'Баланса за {p} в отчёте нет или он не сходится', before: 'Не с чем сравнить: таких цифр за год до этого нет', twelve: 'За последние 12 месяцев посчитать нельзя: нет отчёта за те же месяцы прошлого года или за прошлый год',
  years: 'Нужны хотя бы три полных года отчётности', zero_base: 'Не с чем сравнить: в начале периода стоит ноль', to_profit: 'Год назад был убыток, теперь прибыль. Процент от убытка ничего не говорит', now_loss: 'За этот период убыток, поэтому рост в процентах не считается',
  start_loss: 'В первом году был убыток, поэтому среднегодовой рост не посчитать', negative_equity: 'Собственный капитал ноль или ниже нуля, делить на него нельзя', no_capital: 'Вложенный капитал ноль или ниже нуля, делить на него нельзя', ebitda: 'EBITDA за этот период посчитать нельзя: нет износа на обе даты или были списания',
  ebitda_neg: 'EBITDA отрицательная: из неё долг не закрыть, и делить на неё нельзя', net_cash: 'Денег и краткосрочных инвестиций больше, чем кредитов', no_debt: 'В отчёте нет кредитов и займов', over_50: 'EBITDA очень мала по сравнению с долгом. В сравнении компаний значение не участвует',
  zero_due: 'В отчёте за {p} нет текущих обязательств', accumulated_loss: 'Убытков за все годы больше, чем прибыли', small_portfolio: 'Средний портфель меньше 1 млрд сум, показатель был бы случайным', no_interest: 'В отчёте за {p} нет процентных расходов', no_net_income: 'Чистый доход ноль или отрицательный, делить на него нельзя',
  no_income: 'Чистой выручки в отчёте нет или она отрицательная', no_investments: 'Вложений в отчёте нет', no_reserves: 'Страховых резервов в отчёте нет', no_cap: 'Стоимость компании неизвестна: нет цены или числа акций по одному из видов акций', cash_above_price: 'Денег за вычетом долга больше, чем стоят все акции, поэтому показатель не считается',
  shares: 'Нет проверенного числа акций по всем видам акций', loss: 'За 12 месяцев у компании убыток, доля прибыли не считается', no_dividend: 'За последние 12 месяцев решений о дивидендах нет', no_dividend_data: 'Данных о дивидендах нет',
  class_dividend: 'В решении нет суммы по одному из видов акций, поэтому всю выплату не посчитать', cbu: 'В таблице ЦБ на {d} этого показателя нет', cbu_differs: 'Активы в отчёте банка и в таблице ЦБ на {d} расходятся больше чем на 1 млрд сум, поэтому в сравнении доля не участвует', no_type: 'Для этого вида компаний показатель не считается',
};
const NAMES = { 'F1:110': 'Долгосрочная дебиторская задолженность', 'F1:140': 'Запасы', 'F1:210': 'Дебиторы', 'F1:320': 'Денежные средства', 'F1:370': 'Краткосрочные инвестиции', 'F1:450': 'Нераспределённая прибыль', 'F1:570': 'Долгосрочные банковские кредиты', 'F1:580': 'Долгосрочные займы', 'F1:730': 'Краткосрочные банковские кредиты', 'F1:740': 'Краткосрочные займы', 'F1:750': 'Текущая часть долгосрочных обязательств',
  'F2:010': 'Выручка', 'F2:040': 'Расходы периода', 'F2:090': 'Прочие доходы', 'F2:150': 'Доходы от курсовых разниц', 'F2:180': 'Процентные расходы', 'F2:190': 'Проценты по финансовой аренде', 'F2:200': 'Убытки от курсовых разниц', 'F2:240': 'Прибыль до налога', NP: 'Чистая прибыль', E: 'Собственный капитал', 'BANK_BS:29': 'Нераспределённая прибыль',
  'INSURANCE_BS:030': 'Долгосрочные инвестиции', 'INSURANCE_BS:410': 'Денежные средства', 'INSURANCE_BS:460': 'Краткосрочные инвестиции', 'INSURANCE_BS:540': 'Нераспределённая прибыль', 'INSURANCE_BS:720': 'Страховые резервы', 'INSURANCE_PL:010': 'Доходы от страховых услуг', 'INSURANCE_PL:060': 'Чистая выручка', 'INSURANCE_PL:070': 'Себестоимость страховых услуг', 'INSURANCE_PL:090': 'Расходы периода', 'INSURANCE_PL:160': 'Доходы от финансовой деятельности' };
/** The sentence behind a word of the server (coefficients.NoFigure). */
export function coefWhy(word, p, day) {
  const [kind, ...rest] = String(word || '').split(':'), line = rest.join(':');
  if (line) return t(kind === 'held' ? 'Строка «{line}» в отчёте за {p} не сходится с другими, поэтому показатель по ней не считается' : 'В отчёте за {p} нет строки «{line}»', { p, line: t(NAMES[line] || LABEL[line] || line) });
  return t(WHY[kind] || 'Для этого показателя в отчёте за {p} не хватает данных', { p, d: day ? dfmt(day) : p });
}

// The same words of a past year, which is no «last 12 months», and those it alone has.
const THEN = {
  price_then: 'Цены на конец {p} года нет: за 90 дней до 31 декабря сделок не было или они у нас не записаны', cap_then: 'По одному из видов акций нет цены на конец {p} года, поэтому стоимость всей компании неизвестна',
  shares_then: 'Не удалось подтвердить, сколько акций было на конец {p} года, поэтому показатель не считается', report: 'Отчёт за {p} год не сходится, поэтому показатель не считается',
  loss: 'За {p} год у компании убыток, доля прибыли не считается', no_dividend: 'В {p} году решений о дивидендах не было', no_dividend_data: 'Данных о дивидендах за {p} год у нас нет', no_year: 'Цены и числа акций на конец {p} года у нас нет',
};

/** A figure in its unit, without it for a ratio: amounts in the chosen scale. */
export const coefText = (k, v, unit) => v == null ? '—' : k === 'npg' && v > 300 ? `×${nf(v / 100 + 1, 1)}` : COEF[k][1] === 'sum' ? money(v, unit) : COEF[k][1] === 'share' ? perShare(v) : fmtRatio(v, COEF[k][1]);
/** What follows the figure in a sentence. */
export const coefUnit = (k, v, ctx) => k === 'npg' && v > 300 ? '' : COEF[k][1] === 'sum' ? ` ${ctx.UC}` : COEF[k][1] === 'share' ? ` ${ctx.ccy === 'USD' ? '$' : t('сум')}` : COEF[k][1];
/** «за 4 года»: how many years a rate is over. */
const overYears = n => t('за {n} {w}', { n, w: tn(n, 'год', 'года', 'лет') });

/** What stands of a coefficient given {v, say, n, marks}: the figure, or words; what is under it; and why. */
function told(k, { v, say, n, marks }, unit, p, day) {
  const value = v?.[k] ?? marks?.[k]?.value ?? null, word = say?.[k], mark = marks?.[k], short = word && WORDS[word] && t(WORDS[word]);
  // A reason of the site's own calculation («Старый отчёт», «Нет свежей цены») has its words already.
  const known = mark && !WORDS[mark.status] ? markLabel(mark.status, lang()) : null, why = known ? markReasons({ marks: [mark.status], ...mark }, lang()) : word ? coefWhy(word, p, day) : null;
  if (value == null) return { value: null, text: '—', words: known || short || null, notes: [], why: why || coefWhy(null, p) };
  const notes = [n?.[k] && overYears(n[k]), known && `⚠ ${known}`, word === 'cbu_differs' && `⚠ ${short}`].filter(Boolean);
  if (word === 'no_debt' || word === 'over_50') return { value, text: short, words: short, notes, why };
  return { value, text: coefText(k, value, unit), words: null, notes: word === 'net_cash' || word === 'accumulated_loss' ? [short, ...notes] : notes, why };
}

/** The company's own coefficient at period i, or today's for one that stands on a price. */
export function coefCell(ctx, k, i, label) {
  if (isPast(ctx, k, i)) return yearCell(ctx, k, i);
  const row = isToday(k) ? todayRow(ctx.peers.today) : ctx.coef?.own?.[i];
  if (isToday(k) && ctx.peers.prices && row?.v[k] == null && !row?.marks?.[k]) return awaited(ctx.peers.prices);
  const c = told(k, row || {}, ctx.unit, label ?? ctx.grid.short[i], row?.day);
  const place = k === 'msa' && row?.place ? t('{a}-е место из {b} банков по активам', { a: row.place[0], b: row.place[1] }) : null;
  return { ...c, place };
}
/** The column of today's figures: the last of the table. Any other of such a row is a past year at its own end. */
export const todayAt = ({ peers }) => Math.max(peers.live ?? -1, peers.entry.ys.at(-1) ?? -1);
export const isPast = (ctx, k, i) => isToday(k) && i !== todayAt(ctx);
/** A cell whose prices are not here yet, or did not come: nobody can say that there is no figure. */
export const awaited = prices => ({ value: null, text: prices === 'loading' ? '…' : '—', words: null, notes: [], why: t(PRICES[prices]) });
/** P/E, EPS and the like at the end of the past year i, in the shape of `coefCell`; `unit` is of a figure that is no coefficient. */
export function yearCell(ctx, k, i, unit) {
  const { peers } = ctx, p = ctx.grid.short[i], row = peers.coef?.priced?.[i], none = { value: null, text: '—', words: null, notes: [] };
  if (!row) return peers.prices ? awaited(peers.prices) : { ...none, why: t(THEN.no_year, { p }) };
  const mark = row.marks[k], word = row.say[k], value = row.v[k] ?? mark?.value ?? null, why = mark ? markReasons({ ...mark, period: { kind: 'year', year: p } }, lang()) : THEN[word] ? t(THEN[word], { p }) : word ? coefWhy(word, p) : null;
  if (value == null) return { ...none, words: mark ? markLabel(statusOf(mark), lang()) : WORDS[word] ? t(WORDS[word]) : null, why: why || coefWhy(null, p) };
  return { ...none, value, text: COEF[k] ? coefText(k, value, ctx.unit) : fmtRatio(value, unit, k), why };
}
const todayRow = r => r && { v: r, say: r.say, n: r.n, marks: r.marks };
/** A peer's coefficient, in the shape `peerCell` gives. */
export function coefPeer(row, k, format, dash) {
  if (row[k] == null && !row.say?.[k] && !row.marks?.[k]) return { text: '—', title: row.y == null ? dash : coefWhy('no_type'), note: null, words: null };
  const c = told(k, { v: { [k]: row[k] }, say: row.say, n: row.n, marks: row.marks }, 'bn', '', null), plain = c.value != null && !c.words;
  return { text: plain ? (k === 'npg' && c.value > 300 ? c.text : format(c.value)) : c.text, words: c.words, note: c.notes.join(' · ') || null, title: c.value == null || c.words || c.notes.length ? row.say?.[k]?.includes(':') ? dash : c.why || undefined : undefined };
}
/** The period a coefficient is for, in words. */
export const coefPeriod = (ctx, k, i, twelve, dated) => {
  if (isPast(ctx, k, i)) return ctx.grid.short[i];
  if (OVER_YEARS.has(k)) { const last = i === ctx.grid.ytd ? i - 1 : i, n = ctx.peers.coef?.own?.[i]?.n?.[k]; return n ? `${ctx.grid.short[last - n]}–${ctx.grid.short[last]}` : ctx.grid.short[last]; }
  return k === 'npg' ? ctx.grid.short[i] : AT_DATE.has(k) || k === 'bvps' ? dated : twelve;
};
