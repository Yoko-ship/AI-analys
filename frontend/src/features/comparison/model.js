import { num } from '../../lib/format.js';
import { HINTS, coefficientDisplay, coefficientRows } from './coefficients.js';
import { csvText } from '../../lib/csv.js';
import { markedDisplay } from '../../lib/metricMarks.js';
import { comparisonText, translatedLabel } from './copy.js';

export const MAX_COMPANIES = 4;
export const SAVED_KEY = 'uzstock_comparisons_v1'; // Public localStorage name. gitleaks:allow
const DEFAULT_TICKERS = ['HMKB', 'IPKY', 'SQBN'];

const bankRows = [
  ['earning_assets', 'balance', 'amount', 'Процентные активы', 'Foiz keltiruvchi aktivlar', 'Interest-earning assets'],
  ['investments_net', 'balance', 'amount', 'Инвестиции, нетто', 'Sof investitsiyalar', 'Net investments'],
  ['average_equity', 'balance', 'amount', 'Средний капитал', 'O‘rtacha kapital', 'Average equity'],
  ['interest_expense', 'income', 'amount', 'Процентные расходы', 'Foizli xarajatlar', 'Interest expense'],
  ['net_interest_before_ecl', 'income', 'amount', 'Чистый процентный доход до резервов', 'Zaxiralargacha sof foizli daromad', 'Net interest income before provisions'],
  ['fee_income', 'income', 'amount', 'Комиссионные доходы', 'Komissiya daromadlari', 'Fee income'],
  ['fee_expense', 'income', 'amount', 'Комиссионные расходы', 'Komissiya xarajatlari', 'Fee expense'],
  ['operating_expenses', 'income', 'amount', 'Операционные расходы', 'Operatsion xarajatlar', 'Operating expenses'],
  ['credit_loss_expense', 'income', 'amount', 'Отчисления в резервы под убытки (ECL)', 'Kredit zararlari uchun ajratmalar (ECL)', 'Credit loss charge (ECL)'],
  ['income_tax', 'income', 'amount', 'Налог на прибыль', 'Foyda solig‘i', 'Income tax'],
  ['period_price', 'market', 'price', 'Последняя цена к концу периода', 'Davr oxirigacha so‘nggi narx', 'Last close by period end'],
  ['shares', 'market', 'shares', 'Акции в обращении по классу', 'Muomaladagi aksiyalar, aksiya turi bo‘yicha', 'Outstanding shares of selected class'],
  ['cbu_loans', 'banking', 'amount', 'Объём кредитного портфеля · ЦБ', 'Kredit portfeli · MB', 'Loan portfolio · CBU'],
  ['loan_cagr', 'banking', 'percent', 'CAGR кредитного портфеля за 3 года', 'Kredit portfelining 3 yillik CAGR', 'Loan portfolio CAGR · 3 years'],
  ['npl', 'banking', 'percent', 'Доля проблемных кредитов · NPL', 'Muammoli kreditlar ulushi · NPL', 'Non-performing loans · NPL'],
  ['cbu_deposits', 'banking', 'amount', 'Объём депозитов · ЦБ', 'Depozitlar hajmi · MB', 'Deposits · CBU'],
  ['company_deposits', 'banking', 'amount', 'Депозиты юрлиц', 'Yuridik shaxslar depozitlari', 'Corporate deposits'],
  ['household_deposits', 'banking', 'amount', 'Депозиты физлиц', 'Jismoniy shaxslar depozitlari', 'Household deposits'],
  ['company_loans', 'banking', 'amount', 'Кредиты юрлицам', 'Yuridik shaxslarga kreditlar', 'Corporate loans'],
  ['household_loans', 'banking', 'amount', 'Кредиты физлицам', 'Jismoniy shaxslarga kreditlar', 'Household loans'],
  ['dividend_dps', 'dividends', 'price', 'Объявленные дивиденды на акцию', 'Aksiyaga e’lon qilingan dividendlar', 'Declared dividends per share'],
  ['dividend_yield', 'dividends', 'percent', 'Дивидендная доходность за период', 'Davr uchun dividend daromadliligi', 'Dividend yield for the period'],
].map(([key, group, type, ...label]) => ({key, group, type, label, profile: 'bank'}));

const technicalRows = [
  ['rsi14', 'technical', 'points', 'RSI (14)', 'RSI (14)', 'RSI (14)'],
  ...[20, 50, 200].map(n => [`sma${n}`, 'technical', 'percent', `Отклонение цены от SMA ${n}`,
    `Narxning SMA ${n} dan farqi`, `Price vs SMA ${n}`]),
].map(([key, group, type, ...label]) => ({key, group, type, label, profile: 'bankOrIndustry'}));

function industryAmount(key, group, ...label) {
  return {key, group, type: 'amount', label, profile: 'industry'};
}

export const depositDetails = ['company_deposits', 'household_deposits', 'company_loans', 'household_loans'];

export const METRICS = [
  { key: 'interest_income', group: 'income', type: 'amount', family: 'bank', label: ['Процентные доходы', 'Foizli daromadlar', 'Interest income'] },
  { key: 'revenue', group: 'income', type: 'amount', family: 'corporate', label: ['Чистая выручка', 'Sof tushum', 'Net revenue'] },
  industryAmount('cost_of_sales', 'income', 'Себестоимость', 'Sotish tannarxi', 'Cost of sales'),
  industryAmount('gross_profit', 'income', 'Валовая прибыль', 'Yalpi foyda', 'Gross profit'),
  industryAmount('period_expenses', 'income', 'Расходы периода', 'Davr xarajatlari', 'Period expenses'),
  industryAmount('finance_income', 'income', 'Доходы от финансовой деятельности', 'Moliyaviy faoliyatdan daromadlar', 'Finance income'),
  industryAmount('interest_received', 'income', 'Доходы в виде процентов', 'Foiz ko‘rinishidagi daromadlar', 'Interest revenue'),
  industryAmount('finance_cost', 'income', 'Расходы по финансовой деятельности', 'Moliyaviy faoliyat bo‘yicha xarajatlar', 'Finance costs'),
  industryAmount('interest_paid', 'income', 'Расходы в виде процентов', 'Foiz ko‘rinishidagi xarajatlar', 'Interest costs'),
  industryAmount('profit_before_tax', 'income', 'Прибыль до налогов', 'Soliq to‘lashdan oldingi foyda', 'Profit before tax'),
  { key: 'net_profit', group: 'income', type: 'amount', label: ['Чистая прибыль', 'Sof foyda', 'Net profit'], change: 'net_profit_yoy' },
  { key: 'assets', group: 'balance', type: 'amount', label: ['Активы', 'Aktivlar', 'Total assets'] },
  industryAmount('long_term_investments', 'balance', 'Долгосрочные инвестиции', 'Uzoq muddatli investitsiyalar', 'Long-term investments'),
  industryAmount('receivables', 'balance', 'Дебиторы', 'Debitorlik qarzlari', 'Receivables'),
  industryAmount('cash', 'balance', 'Денежные средства', 'Pul mablag‘lari', 'Cash'),
  { key: 'equity', group: 'balance', type: 'amount', label: ['Собственный капитал', 'O‘z kapitali', 'Total equity'] },
  industryAmount('share_capital', 'balance', 'Уставный капитал', 'Ustav kapitali', 'Share capital'),
  industryAmount('retained_earnings', 'balance', 'Нераспределённая прибыль', 'Taqsimlanmagan foyda', 'Retained earnings'),
  { key: 'total_liabilities', group: 'balance', type: 'amount', profile: 'bankOrIndustry', label: ['Обязательства всего', 'Jami majburiyatlar', 'Total liabilities'] },
  industryAmount('bank_borrowings_long', 'balance', 'Долгосрочные кредиты', 'Uzoq muddatli bank kreditlari', 'Long-term bank loans'),
  industryAmount('other_borrowings_long', 'balance', 'Долгосрочные займы', 'Uzoq muddatli qarzlar', 'Long-term loans'),
  industryAmount('bank_borrowings_short', 'balance', 'Краткосрочные кредиты', 'Qisqa muddatli bank kreditlari', 'Short-term bank loans'),
  industryAmount('other_borrowings_short', 'balance', 'Краткосрочные займы', 'Qisqa muddatli qarzlar', 'Short-term loans'),
  { key: 'loan_book', group: 'balance', type: 'amount', family: 'bank', label: ['Кредитный портфель', 'Kredit portfeli', 'Loan portfolio'] },
  { key: 'customer_funds', group: 'balance', type: 'amount', family: 'bank', label: ['Средства клиентов', 'Mijozlar mablag‘lari', 'Customer funds'] },
  { key: 'roe', group: 'ratios', type: 'percent', label: ['Рентабельность капитала · ROE', 'Kapital rentabelligi · ROE', 'Return on equity · ROE'] },
  { key: 'roa', group: 'ratios', type: 'percent', label: ['Рентабельность активов · ROA', 'Aktivlar rentabelligi · ROA', 'Return on assets · ROA'] },
  { key: 'cost_income', group: 'ratios', type: 'percent', family: 'bank', label: ['Расходы / доходы · CIR', 'Xarajatlar / daromadlar · CIR', 'Cost / income · CIR'] },
  { key: 'pe', group: 'ratios', type: 'multiple', label: ['Цена / прибыль · P/E', 'Narx / foyda · P/E', 'Price / earnings · P/E'] },
  { key: 'pb', group: 'ratios', type: 'multiple', label: ['Цена / капитал · P/B', 'Narx / kapital · P/B', 'Price / book · P/B'] },
  { key: 'eps', group: 'ratios', type: 'price', label: ['Прибыль на акцию · EPS', 'Aksiyaga foyda · EPS', 'Earnings per share · EPS'],
    hint: ['Чистая прибыль за выбранный период, без пересчёта на год / текущее число акций всех типов', 'Tanlangan davr sof foydasi, yillik hisobga keltirilmagan / barcha turdagi aksiyalarning hozirgi soni', 'Net profit of the selected period, not annualised / current number of shares of all classes'] },
  { key: 'bvps', group: 'ratios', type: 'price', label: ['Балансовая стоимость акции', 'Aksiyaning balans qiymati', 'Book value per share'] },
  { key: 'debt_to_equity', group: 'ratios', type: 'multiple', label: ['Долг / капитал · D/E', 'Qarz / kapital · D/E', 'Debt / equity · D/E'],
    hint: ['Все обязательства / собственный капитал. У банков в обязательства входят депозиты', 'Barcha majburiyatlar / o‘z kapitali. Banklarda majburiyatlarga depozitlar ham kiradi', 'All liabilities / total equity. For banks, liabilities include deposits'] },
  { key: 'ps', group: 'multiples', type: 'multiple', profile: 'industry', label: ['Цена / выручка · P/S', 'Narx / tushum · P/S', 'Price / sales · P/S'] },
  { key: 'net_margin', group: 'ratios', type: 'percent', profile: 'nonbank', label: ['Рентабельность чистой прибыли', 'Sof foyda marjasi', 'Net profit margin'] },
  { key: 'current_ratio', group: 'ratios', type: 'multiple', profile: 'industry', label: ['Текущая ликвидность', 'Joriy likvidlik', 'Current ratio'], hint: HINTS.current_ratio },
  ...coefficientRows,
  { key: 'price', group: 'market', type: 'price', label: ['Цена акции', 'Aksiya narxi', 'Share price'] },
  { key: 'market_cap', group: 'market', type: 'amount', label: ['Капитализация', 'Kapitallashuv', 'Market capitalization'] },
  ...bankRows, ...technicalRows,
  { key: 'turnover', group: 'market', type: 'amount', label: ['Оборот за сессию', 'Sessiya aylanmasi', 'Session turnover'] },
];

export function profileMatches(metric, company, state) {
  if (company.coefficients?.keys.includes(metric.key)) return true;
  if (metric.coef) return false;
  const bank = company.family === 'bank' && state.standard === 'NSBU' && state.scope === 'separate';
  if (metric.profile === 'bank') return bank;
  if (metric.profile === 'nonbank') return company.industry_comparison || (company.family !== 'bank' && state.standard === 'NSBU' && state.scope === 'separate');
  if (metric.profile === 'industry') return company.industry_comparison;
  if (metric.profile === 'bankOrIndustry') return bank || company.industry_comparison;
  return !metric.family || metric.family === company.family;
}

export function readComparison(search = '') {
  const params = new URLSearchParams(search);
  const tickers = params.has('companies') ? params.get('companies').split(',') : DEFAULT_TICKERS;
  const period = params.get('period') || '';
  return {
    tickers: [...new Set(tickers.map(t => t.trim().toUpperCase()).filter(t => /^[A-Z0-9]{2,16}$/.test(t)))].slice(0, MAX_COMPANIES),
    period: /^20\d{2}(Q[1-4])?$/.test(period) ? period : 'latest',
    standard: params.get('standard') === 'IFRS' ? 'IFRS' : 'NSBU',
    scope: params.get('scope') === 'consolidated' ? 'consolidated' : 'separate',
    unit: params.get('unit') === 'million' ? 'million' : 'billion',
  };
}

export function comparisonQuery(state) {
  return '?' + new URLSearchParams({companies:state.tickers.join(','),period:state.period,standard:state.standard,scope:state.scope,unit:state.unit}).toString();
}

export function apiQuery(state) {
  return '?' + new URLSearchParams({tickers:state.tickers.join(','),period:state.period,standard:state.standard,scope:state.scope}).toString();
}

export function periodLabel(period, language) {
  if (!period || period === 'latest') return comparisonText(language, 'latest');
  const year = period.slice(0,4);
  if (!period.includes('Q')) return year + (language==='en' ? ' · FY' : language==='uz' ? ' · yillik' : ' · годовой');
  const months = Number(period.slice(-1))*3;
  return language==='en' ? months + 'M ' + year : language==='uz' ? year + ', ' + months + ' oy' : months + ' месяцев ' + year;
}

export function comparisonMatches(data, state) {
  return Boolean(data?.ok && data.standard===state.standard && data.scope===state.scope
    && (state.period==='latest' || data.period===state.period)
    && Array.isArray(data.companies) && data.companies.map(c=>c.ticker).join(',')===state.tickers.join(','));
}

export function comparisonValue(ticker,key,state,data) {
  if (!comparisonMatches(data,state)) return {value:null,status:'unavailable',change:null};
  const cell=data.companies.find(c=>c.ticker===ticker)?.metrics?.[key];
  return { ...cell, value:Number.isFinite(cell?.value)?cell.value:null, status:cell?.status||'unavailable', change:Number.isFinite(cell?.change)?cell.change:null };
}

/** A figure of the unified calculation with its words and its twelve months; null for any other cell. */
export const comparisonMark = (cell, metric, language) => cell?.mark
  ? markedDisplay({value:cell.value,mark:cell.mark,marks:cell.marks,period:cell.twelve,computed:cell.computed,refuted:cell.refuted,instead:cell.instead,about:cell.about},2,metric.type==='percent'?'%':'×',language) : null;

/** The cell's own words, whichever calculation it is of; null for a plain figure. */
export const comparisonOwn = (cell, metric, state, language) => cell?.coef
  ? coefficientDisplay(cell, language, value => formatComparisonValue(value, metric, state, language), metric.type === 'amount') : comparisonMark(cell, metric, language);

/** The report a figure is of: «2025», «2025 + 9М2026 − 9М2025»; the A of «2025A» is the calculation's own code. */
export const basisLabel = basis => String(basis).replace(/\b(\d{4})A\b/g,'$1');

export function formatComparisonValue(value,metric,state,language) {
  if (!Number.isFinite(value)) return '—';
  const display=metric.type==='shares'?value/1e9:metric.type==='amount'?value/(state.unit==='million'?1e6:1e9):value;
  // A share of a few sum earns fractions of one: two decimals would print nought.
  const digits=['shares','amount'].includes(metric.type)?3:metric.type==='price'&&Math.abs(value)<0.1?5:2;
  return num(display,language,digits)+(metric.type==='percent'?'%':metric.type==='multiple'?'×':'');
}

export function comparisonCsv(state,language,data) {
  if (!comparisonMatches(data,state)) return '';
  const rows=[
    [comparisonText(language,'reported')],
    [comparisonText(language,'period'),data.period||''],
    [comparisonText(language,'standard'),data.standard],
    [comparisonText(language,'scope'),comparisonText(language,data.scope)],
    [comparisonText(language,'unit'),comparisonText(language,state.unit)],
    [comparisonText(language,'exportNote')],[],
    [comparisonText(language,'metric'),...state.tickers],
    ...METRICS.filter(metric => data.companies.some(c => profileMatches(metric, c, state))).map(metric=>[translatedLabel(metric.label,language),...state.tickers.map(ticker=>{
      const cell=comparisonValue(ticker,metric.key,state,data),{value}=cell,own=profileMatches(metric,data.companies.find(c=>c.ticker===ticker)||{},state)?comparisonOwn(cell,metric,state,language):comparisonMark(cell,metric,language);
      const months=metric.type==='amount'&&own?.period; // the file is headed with the period of the table
      if (own&&(own.missing||own.note||months||cell.marks?.includes('over_100'))) return [own.text,own.note,months].filter(x=>x&&x!=='—').join(' · ');
      return value===null?'':formatComparisonValue(value,metric,state,language);
    })]),[],['Ticker','Metric','Status','Source','Period','Market date','Valuation basis'],
    ...data.companies.flatMap(c=>Object.entries(c.metrics||{}).map(([key,cell])=>[
      c.ticker,key,cell.status||'',cell.source?.url||'',cell.period||'',cell.as_of||c.market_as_of||'',cell.base_period||'',
    ])),
  ];
  return csvText(rows,language);
}

export function readSavedComparisons() {
  try {
    const raw=JSON.parse(localStorage.getItem(SAVED_KEY)||'[]');
    return Array.isArray(raw)?raw.filter(item=>typeof item?.id==='string'&&typeof item.name==='string'&&typeof item.query==='string')
      .slice(0,10).map(item=>({id:item.id,name:item.name.slice(0,80),query:comparisonQuery(readComparison(item.query))})):[];
  }catch{return [];}
}
