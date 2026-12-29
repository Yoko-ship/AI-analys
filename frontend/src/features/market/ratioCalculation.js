import { markedDisplay, markLabel, markReasons, periodLabel } from '../../lib/metricMarks.js';

const LABELS = {
  current_ratio: ['Текущая ликвидность', 'Joriy likvidlik', 'Current ratio'],
  quick_ratio: ['Быстрая ликвидность', 'Tez likvidlik', 'Quick ratio'],
  debt_ratio: ['Долг/Активы', 'Qarz/Aktivlar', 'Debt/Assets'],
  total_asset_turnover: ['Оборачиваемость активов', 'Aktivlar aylanmasi', 'Asset turnover'],
  return_to_capital_employed: ['ROCE', 'ROCE', 'ROCE'],
  current_assets: ['Текущие активы', 'Joriy aktivlar', 'Current assets'],
  current_liabilities: ['Текущие обязательства', 'Joriy majburiyatlar', 'Current liabilities'],
  inventories: ['Запасы', 'Zaxiralar', 'Inventories'],
  total_assets: ['Активы', 'Aktivlar', 'Assets'],
  average_assets: ['Активы в среднем', 'O‘rtacha aktivlar', 'Average assets'],
  total_liabilities: ['Обязательства', 'Majburiyatlar', 'Liabilities'],
  revenue: ['Выручка', 'Tushum', 'Revenue'],
  operating_income: ['Операционная прибыль', 'Operatsion foyda', 'Operating profit'],
};
const languageIndex = lang => lang === 'en' ? 2 : lang === 'uz' ? 1 : 0;
export const ratioCalculationLabel = (field, lang) => LABELS[field]?.[languageIndex(lang)] || field;

export function ratioUnavailableLabel(calculation, lang) {
  if (calculation?.reason_code === 'NON_POSITIVE_CAPITAL_EMPLOYED') {
    return ['Капитал ≤ 0', 'Kapital ≤ 0', 'Capital ≤ 0'][languageIndex(lang)];
  }
  if (calculation?.status === 'not_applicable') return ['не применяется', 'qo‘llanmaydi', 'not applicable'][languageIndex(lang)];
  return '';
}

export function ratioCalculationDescription(field, calculation, lang) {
  if (!calculation) return '';
  const i = languageIndex(lang);
  const pick = (ru, uz, en) => [ru, uz, en][i];
  if (calculation.reason_code === 'NON_POSITIVE_CAPITAL_EMPLOYED') {
    return [calculation.period, ratioUnavailableLabel(calculation, lang), pick(
      'ROCE не рассчитывается: активы за вычетом текущих обязательств равны нулю или отрицательны.',
      'ROCE hisoblanmaydi: aktivlardan joriy majburiyatlar ayirilganda nol yoki manfiy qiymat chiqadi.',
      'ROCE is unavailable: assets minus current liabilities are zero or negative.',
    )].join(' · ');
  }
  if (calculation.reason_code === 'BANK') return pick(
    'Для банков этот показатель не считается: их баланс и доходы устроены иначе.',
    'Banklar uchun bu ko‘rsatkich hisoblanmaydi: ularning balansi va daromadlari boshqacha tuzilgan.',
    'Not calculated for banks: their balance sheet and income are structured differently.');
  if (!calculation.formula) return '';
  const number = value => new Intl.NumberFormat(lang === 'en' ? 'en-US' : lang === 'uz' ? 'uz-UZ' : 'ru-RU', {
    maximumFractionDigits: 6,
  }).format(value);
  const formula = calculation.formula.replace(/\b[a-z_]+\b/g, key => ratioCalculationLabel(key, lang)).replaceAll('*', '×');
  const known = Object.keys(calculation.operands || {}).length > 0;
  const amounts = !known ? '' : calculation.formula.replace(/\b[a-z_]+\b/g, key => number(calculation.operands[key])).replaceAll('*', '×');
  const basis = calculation.mark ? periodLabel(calculation.twelve, lang) + '.' : calculation.annualized
    ? pick(`За ${calculation.period_months} мес., приведено к году; это не прогноз.`,
      `${calculation.period_months} oylik natija yillikka keltirilgan; bu prognoz emas.`,
      `${calculation.period_months} months, annualized; this is not a forecast.`)
    : pick('Без приведения к году.', 'Yillikka keltirilmagan.', 'No annualization.');
  const coefficient = field === 'return_to_capital_employed'
    ? pick('ROCE показан коэффициентом: 0,18 = 18%.', 'ROCE koeffitsiyentda: 0,18 = 18%.', 'ROCE is a coefficient: 0.18 = 18%.') : '';
  return [pick('Расчёт UZStock', 'UZStock hisob-kitobi', 'UZStock calculation'), calculation.mark ? null : calculation.period,
    `${formula}.`, known && `${amounts} = ${number(calculation.value)}${calculation.unit === 'percent' ? '%' : ''}.`,
    !known ? null : calculation.balance_basis === 'average' ? pick('Суммы — тыс. сум, активы в среднем за период.', 'Summalar — ming so‘m, aktivlar davr bo‘yicha o‘rtacha.',
      'Amounts in thousand UZS; assets averaged over the period.') : pick('Суммы — тыс. сум, баланс на конец периода.', 'Summalar — ming so‘m, davr oxiridagi balans.',
      'Amounts in thousand UZS; closing balance.'), basis, coefficient,
  ].filter(Boolean).join(' ');
}

const LIQUIDITY = new Set(['current_ratio', 'quick_ratio']);
/** Why a bank has no liquidity ratio; empty for any other coefficient. */
export const bankLiquidityReason = (field, form, lang) => !LIQUIDITY.has(field) || form !== 'bank' ? '' : [
  'Банковский баланс не делится на текущие и долгосрочные активы — коэффициент ликвидности на нём не определён',
  "Bank balansi joriy va uzoq muddatli aktivlarga bo'linmaydi — likvidlik koeffitsiyenti aniqlanmaydi",
  'The bank balance is not split into current and non-current assets — no liquidity ratio is defined on it'][languageIndex(lang)];

/** The coefficient as the unified calculation marks it, null where it does not. */
export const markedRatio = (calculation, digits, suffix, lang) =>
  markedDisplay(calculation?.mark ? { ...calculation, period: calculation.twelve } : null, digits, suffix, lang);

/** What the file says beside a coefficient: why the cell is empty, or what is wrong with its figure. */
export function ratioNote(field, value, calculation, form, lang) {
  const own = markedRatio(calculation, 2, '', lang);
  if (own) return [own.note || (own.missing && own.text), markReasons(calculation, lang)].filter(Boolean).join('. ');
  if (Number.isFinite(value)) return '';
  return (ratioUnavailableLabel(calculation, lang) && ratioCalculationDescription(field, calculation, lang))
    || bankLiquidityReason(field, form, lang) || markLabel('no_data', lang);
}
