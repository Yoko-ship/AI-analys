import {num} from './format.js';
const pick=(lang,ru,uz,en)=>({ru,uz,en}[lang]||ru);

// Forward P/E exists only where a reviewed, dated forecast does; most issuers
// publish none, so an empty row would only repeat that on every card. A
// preferred-share line has no ordinary-share forecast either.
export const withoutForecast = row => /^forward_pe_/.test(row?.metric_code || '')
  && row.value == null && ['NO_VERIFIABLE_FORECAST', 'ORDINARY_SHARES_ONLY'].includes(row.reason_code);

// The catalog ratio table shows P/BV beside book value; other views keep the
// book value row alone and show the multiple elsewhere.
export function visibleReportRatios(rows = [], {showPriceToBook = false} = {}) {
  const hasBookValue = rows.some(row => row.metric_code === 'book_value_per_share');
  const hasIssuerPE = rows.some(row => row.metric_code === 'issuer_pe_ttm'
    && row.verification_status === 'verified' && row.value != null);
  return rows.filter(row => {
    if (withoutForecast(row)) return false;
    if (!showPriceToBook && hasBookValue && row.metric_code === 'price_to_book') return false;
    if (hasIssuerPE && row.metric_code === 'eps_basic' && row.value == null
        && row.last_verified?.value == null && row.other_filing?.value == null
        && row.estimate?.value == null) return false;
    return true;
  });
}

export function displayReportRatio(item, lang) {
  const last = item?.last_verified;
  if (item?.value != null || last?.value == null || !last.period_end) return item;
  const label = last.period_start
    ? pick(lang, 'Последнее подтверждённое значение за период', 'Oxirgi tasdiqlangan davr', 'Last verified for')
    : pick(lang, 'Последнее подтверждённое значение на', 'Oxirgi tasdiqlangan qiymat sanasi', 'Last verified as of');
  const period = last.period_start ? last.period_start + ' – ' + last.period_end : last.period_end;
  const dates = [...new Set([last.first_quote_date, last.market_as_of].filter(Boolean))];
  const quoteLabel = dates.length ? pick(lang, 'Котировка', 'Kotirovka', 'Quote') + ' ' + dates.join(' – ') : '';
  return {...item, ...last, reason_code:null, market_as_of:last.market_as_of, asOfLabel:label + ' ' + period, quoteLabel,
    datedExport:String(last.raw_result ?? last.value) + ' (' + [period, quoteLabel].filter(Boolean).join(', ') + ')'};
}

// An estimate is shown only where no value is confirmed for this reporting
// date. A value confirmed for an earlier date describes another period, so the
// current estimate is shown and the older value is named beside it
// (reportRatioPrior). The estimate is computed from the period-end or exchange
// share count, so it is marked on screen and in the CSV; confirmed values
// carry no marker.
const olderThanReport = item => item?.last_verified?.value != null
  && !!item.period_end && !!item.last_verified.period_end && item.last_verified.period_end < item.period_end;
// An estimate is approximate by nature; the CSV carries it at the precision
// shown on screen: two decimals, or four significant digits below 1.
function roundedEstimate(raw){
  const n=Number(raw);
  if(!Number.isFinite(n))return raw;
  return String(Number(Math.abs(n)>=1||n===0?n.toFixed(2):n.toPrecision(4)));
}

export function reportRatioEstimate(item,lang){
  const estimate=item?.estimate;
  if(item?.value!=null||(item?.last_verified?.value!=null&&!olderThanReport(item))||estimate?.value==null)return null;
  const label=estimate.label||pick(lang,'оценка','taxminiy','estimate');
  const raw=String(estimate.raw_result??estimate.value);
  return {value:estimate.value,raw,label,note:pick(lang,estimate.note_ru,estimate.note_uz,estimate.note_en)||estimate.note_ru||'',
    exportValue:'≈'+roundedEstimate(raw)+' ('+label+')'};
}

// The older confirmed value shown under a current estimate.
export function reportRatioPrior(item,lang){
  if(item?.value!=null||!olderThanReport(item)||item?.estimate?.value==null)return '';
  const last=item.last_verified;
  const label=last.period_start
    ? pick(lang,'Последнее подтверждённое значение за период','Oxirgi tasdiqlangan davr','Last verified for')+' '+last.period_start+' – '+last.period_end
    : pick(lang,'Последнее подтверждённое значение на','Oxirgi tasdiqlangan qiymat sanasi','Last verified as of')+' '+last.period_end;
  return label+': '+num(last.value,lang);
}

// The figure with its unit. A filed zero for loans is an answer, not an empty
// ratio, so it is worded; a value too small for two decimals is not called 0.
export function reportRatioFigure(item,lang){
  // Its unit is inside the text («>100×», «Убыток»): lib/unifiedReportRatios.js.
  if(item?.unified)return {text:[item.unified.text,item.unified.note].filter(Boolean).join(' · '),unit:'',worded:item.unified.missing};
  const raw=item?.value??item?.raw_result;
  if(raw==null)return {text:'—',unit:''};
  const value=Number(raw);
  if(item.metric_code==='interest_debt_to_equity'&&value===0){
    return {text:pick(lang,'Кредитов нет','Kreditlar yo‘q','No loans'),unit:'',worded:true};
  }
  const format=n=>n.toLocaleString(lang==='en'?'en-US':'ru-RU',{maximumFractionDigits:2});
  const text=value!==0&&Math.abs(value)<0.005?(value>0?'< '+format(0.01):'> '+format(-0.01)):format(value);
  return {text,unit:reportRatioUnit(item.unit,lang)};
}

export function reportRatioUnit(unit,lang){
  if(['percent','%'].includes(unit))return '%';
  if(unit==='UZS_thousand')return pick(lang,' тыс. UZS',' ming UZS',' thousand UZS');
  if(['UZS_per_share','USD_per_share'].includes(unit)){
    return ' '+unit.slice(0,3)+pick(lang,'/акция','/aksiya','/share');
  }
  return unit==='ratio'?' ×':'';
}

// Why no trade prices an empty P/BV or P/E: none ever, a token deal, or one
// made before the share capital changed (DRBK 2019, ORFI 2021).
function tradeReason(item,lang){
  const skipped=item?.prior_trade_skipped;
  if(!skipped||!(item.missing_inputs||[]).includes('usable_quote'))return '';
  const day=String(skipped.market_as_of||'').slice(0,10).split('-').reverse().join('.');
  if(skipped.reason==='NO_TRADES')return pick(lang,'Сделок с акциями на бирже не было','Aksiyalar birjada savdo qilinmagan','The shares have never traded on the exchange');
  if(skipped.reason==='NEGLIGIBLE_TRADE'){
    const count=skipped.quantity!=null?num(Number(skipped.quantity),lang,0):null;
    const sum=skipped.turnover!=null?num(Number(skipped.turnover),lang,0):null;
    const size=[count&&pick(lang,count+' акц.',count+' ta aksiya',count+(Number(skipped.quantity)===1?' share':' shares')),
      sum&&pick(lang,'на '+sum+' сум',sum+' so‘m','for '+sum+' UZS')].filter(Boolean).join(lang==='uz'?', ':' ');
    return pick(lang,'Последняя сделка '+day+' слишком мала для оценки','Oxirgi bitim ('+day+') baholash uchun juda kichik',
      'The last trade, on '+day+', is too small to value the company')+(size?': '+size:'');
  }
  if(skipped.reason==='CAPITAL_CHANGED_SINCE_TRADE'){
    const change=skipped.capital_then_thousand!=null&&skipped.capital_now_thousand!=null
      ?' ('+num(Number(skipped.capital_then_thousand),lang,0)+' → '+num(Number(skipped.capital_now_thousand),lang,0)+pick(lang,' тыс. сум',' ming so‘m',' thousand UZS')+')':'';
    return pick(lang,'Последняя сделка '+day+': с тех пор уставный капитал изменился'+change+', её цена не подходит',
      'Oxirgi bitim '+day+': o‘shandan beri ustav kapitali o‘zgargan'+change+', uning narxi yaroqsiz',
      'The last trade, on '+day+', predates a change in share capital'+change+', so its price does not apply');
  }
  if(skipped.reason==='CAPITAL_AT_TRADE_UNVERIFIED'){
    return pick(lang,'Последняя сделка '+day+': капитал на дату сделки не подтверждён, её цена не подходит',
      'Oxirgi bitim '+day+': bitim sanasidagi kapital tasdiqlanmagan, uning narxi yaroqsiz',
      'The last trade, on '+day+': share capital at that date is unverified, so its price does not apply');
  }
  return '';
}

export function reportRatioReason(item,lang){
  if(item?.reason_text)return item.reason_text;
  const trade=tradeReason(item,lang);
  if(trade)return trade;
  const inputs={
    common_equity:['капитал обычных акционеров','oddiy aksiyadorlar kapitali','ordinary shareholders’ equity'],
    ordinary_shares:['число обычных акций на отчётную дату','hisobot sanasidagi oddiy aksiyalar soni','ordinary shares at the reporting date'],
    usable_quote:['подходящая котировка обычной акции','oddiy aksiyaning mos kotirovkasi','a usable ordinary-share quote'],
    profit_ordinary:['прибыль обычных акционеров','oddiy aksiyadorlarga tegishli foyda','profit attributable to ordinary shareholders'],
    weighted_average_shares:['средневзвешенное число обычных акций за этот период','shu davrdagi oddiy aksiyalarning o‘rtacha tortilgan soni','weighted-average ordinary shares for this period'],
    reported_eps_conflict:['согласованная опубликованная EPS','bir-biriga mos e’lon qilingan EPS','consistent reported EPS'],
    eps_basic:['базовая EPS за период','davr uchun bazaviy EPS','basic EPS for the period'],
    eps_forecast:['датированный прогноз EPS эмитента или аналитика','emitent yoki tahlilchining sanali EPS prognozi','a dated issuer or analyst EPS forecast'],
  };
  const missing=Array.isArray(item.missing_inputs)?[...new Set(item.missing_inputs)].filter(key=>inputs[key]):[];
  if(missing.length){
    const explanation=pick(lang,'Отсутствуют или не подтверждены: ','Yetishmaydi yoki tasdiqlanmagan: ','Missing or unverified: ')+missing.map(key=>pick(lang,...inputs[key])).join('; ');
    if(item.metric_code==='eps_basic'&&item.closing_share_count_verified&&missing.includes('weighted_average_shares')){
      return explanation+'. '+pick(lang,
        'Число акций на отчётную дату подтверждено, но для EPS нужен средний показатель за весь период.',
        'Hisobot sanasidagi aksiyalar soni tasdiqlangan, EPS uchun esa butun davr bo‘yicha o‘rtacha son kerak.',
        'The closing share count is verified. EPS requires a weighted average over the full period.');
    }
    return explanation;
  }
  const reasons={
    GROSS_MARGIN_NO_COST_OF_SALES:['Себестоимость продаж не выделена в отчёте','Sotish tannarxi hisobotda alohida ko‘rsatilmagan','Cost of sales is not shown separately in the filing'],
    EPS_INPUTS_MISSING:['Нет подтверждённой EPS или данных для её расчёта','Tasdiqlangan EPS yoki hisoblash ma’lumotlari yo‘q','Verified EPS or the inputs needed to calculate it are unavailable'],
    LIABILITIES_INPUTS_MISSING:['Не подтверждены обязательства или положительный капитал','Majburiyatlar yoki musbat kapital tasdiqlanmagan','Total liabilities or positive equity are unverified'],
    DEBT_INPUTS_MISSING:['Не подтверждён полный состав долга или положительный капитал','Qarz tarkibi yoki musbat kapital tasdiqlanmagan','Complete debt components or positive equity are unverified'],
    BOOK_OR_QUOTE_INPUTS_MISSING:['Нет подтверждённой базы обычных акций или актуальной котировки','Oddiy aksiyalar bazasi yoki dolzarb kotirovka tasdiqlanmagan','Verified ordinary-share inputs or a current quote are unavailable'],
    EBIT_INPUTS_MISSING:['Нужна подтверждённая строка 100 формы 2','2-shaklning 100-satri tasdiqlanishi kerak','Verified Form 2 line 100 is required'],
    FX_OTHER_FINANCE_COST_INPUTS_MISSING:['Нужны подтверждённые строки 170 и 180 формы 2','2-shaklning 170 va 180-satrlari tasdiqlanishi kerak','Verified Form 2 lines 170 and 180 are required'],
    ORDINARY_SHARES_ONLY:['Только для обычных акций','Faqat oddiy aksiyalar uchun','Applies to ordinary shares only'],
    CAPITAL_CHANGED:['После отчётной даты изменился капитал','Hisobot sanasidan keyin kapital o‘zgargan','Capital changed after the balance sheet date'],
    INPUTS_MISSING:['Компоненты отсутствуют или недопустимы','Tarkibiy qismlar yetishmaydi yoki yaroqsiz','Components are incomplete or invalid'],
    NON_POSITIVE_EARNINGS:['Неприменимо: прибыль на акцию не положительна','Qo‘llanilmaydi: aksiyaga foyda musbat emas','Not applicable: earnings per share are not positive'],
    NON_POSITIVE_EQUITY:['Не интерпретируется: капитал обычных акционеров не положителен','Talqin qilinmaydi: oddiy aksiyadorlar kapitali musbat emas','Not interpreted: ordinary equity is not positive'],
    NO_VERIFIABLE_FORECAST:['Нет проверяемого датированного прогноза','Tekshiriladigan sanali prognoz yo‘q','No verifiable dated forecast'],
    PE_ANNUALIZED_INPUTS_MISSING:['Нужны базовая EPS за период и котировка','Davr uchun bazaviy EPS va kotirovka kerak','Period basic EPS and a quote are required'],
  };
  const texts=reasons[item.reason_code];
  return texts?pick(lang,...texts):item.reason_code||pick(lang,...reasons.INPUTS_MISSING);
}

// EBIT is Form 2 line 100. Pretax plus interest (240+180) only checks it; a
// large gap means FX or one-off items sit between operating profit and pretax.
export function reportRatioNote(item,lang){
  if(item?.value==null)return '';
  // A reviewed note, e.g. when the issuer's own documents disagree on the share count.
  const reviewed=pick(lang,item.note_ru,item.note_uz,item.note_en)||item.note_ru;
  if(reviewed&&!(item.flags||[]).includes('EBIT_CONTROL_DIVERGENCE'))return reviewed;
  if(!(item.flags||[]).includes('EBIT_CONTROL_DIVERGENCE')||item.control_deviation==null)return '';
  const pct=num(item.control_deviation*100,lang,0);
  return pick(lang,
    `Расходится с 240+180 на ${pct} %: крупные курсовые или разовые статьи`,
    `240+180 dan ${pct} % farq qiladi: katta kurs farqlari yoki bir martalik moddalar`,
    `Differs from 240+180 by ${pct}%: large FX or one-off items`);
}
