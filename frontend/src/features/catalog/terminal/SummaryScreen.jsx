import React from 'react';
import {words} from '../../../shared/TerminalTables.jsx';
import {safeHref} from '../../../lib/safeHref.js';
import {summaryKpis} from '../../../lib/terminalSummary.js';
import {reportPeriodLabel} from '../../../lib/reportingLabels.js';
import {useScreenData} from './TerminalPanels.jsx';
import {SummaryHistory} from './SummaryHistory.jsx';
import {BankOverview} from './BankOverview.jsx';
import {markedDisplay,periodLabel} from '../../../lib/metricMarks.js';
import {awaitedText,unifiedReportRatios} from '../../../lib/unifiedReportRatios.js';
import {useSiteSwitches} from '../../../lib/siteSwitches.js';
import './summaryScreen.css';

const LABELS={revenue:['Выручка','Tushum','Revenue'],interest_income:['Процентные доходы','Foiz daromadi','Interest income'],
  nav:['Чистые активы / NAV','Sof aktivlar / NAV','Net assets / NAV'],nav_per_share:['NAV на акцию','Bir aksiya uchun NAV','NAV per share'],price_to_nav:['Цена / NAV','Narx / NAV','Price / NAV'],premium_to_nav:['Премия / дисконт к NAV','NAVga ustama / chegirma','Premium / discount to NAV'],portfolio_to_assets:['Портфель / активы','Portfel / aktivlar','Portfolio / assets'],
  net_profit:['Чистая прибыль','Sof foyda','Net profit'],assets:['Активы','Aktivlar','Assets'],equity:['Капитал / NAV','Kapital / NAV','Equity / NAV'],
  gross_margin:['Валовая маржа','Yalpi marja','Gross margin'],net_margin:['Чистая маржа','Sof marja','Net margin'],
  earned_premiums:['Заработанные премии','Ishlab topilgan mukofotlar','Earned premiums'],combined_ratio:['Комбинированный коэффициент','Kombinatsiyalangan koeffitsient','Combined ratio'],loss_ratio:['Убыточность','Zararlilik','Loss ratio'],
  roe:['ROE · годовая','ROE · yillik','ROE · annualised'],roa:['ROA · годовая','ROA · yillik','ROA · annualised'],
  equity_to_assets:['Капитал / активы','Kapital / aktivlar','Equity / assets'],loans_to_deposits:['Кредиты / депозиты','Kreditlar / depozitlar','Loans / deposits'],
  cost_to_income:['Операционные расходы / чистый доход','Operatsion xarajatlar / sof daromad','Operating costs / net income before costs']};

export function SummaryScreen({ticker,form,scope,lang,snapshot={},loading,failed,fromYear=2020,bankData,bankHistory}) {
  const switches=useSiteSwitches();
  const {data:filed,error}=useScreenData(`/api/v1/issuers/${encodeURIComponent(ticker)}/ai-report?standard=${form==='MSFO'?'ifrs':'nsbu'}&scope=${scope}&lang=${lang}`,{ticker,form,func:'SUM'});
  // The cards state the filing's own period, so its margins stay; ROE comes from the unified row (summaryKpis), and a scaled one is withheld.
  const report=filed&&{...filed,ratios:unifiedReportRatios(filed.ratios,{on:switches.metrics==='new',period:filed.period,lang})};
  const t=(ru,uz,en)=>words(lang,ru,uz,en);
  const fmt=n=>n==null?'—':Number(n).toLocaleString(lang==='en'?'en-US':'ru-RU',{maximumFractionDigits:2});
  const kpis=summaryKpis(report,snapshot);
  // Both stand on an equity the site may be withholding: until it says so, neither is shown.
  const awaited=switches.metrics==='new'&&form==='NSBU'&&scope==='separate'&&(failed?'failed':loading&&'loading');
  const waits=card=>awaited&&(['roe','equity_to_assets','loans_to_deposits'].includes(card.key)||(awaited==='loading'&&['assets','equity','nav'].includes(card.key)));
  const available=['available','stale'].includes(report?.status);
  const hasFigures=kpis.cards.some(card=>card.value!=null);
  if(report&&!available&&!hasFigures&&!error)return <section className="terminal-summary">
    <SummaryHistory ticker={ticker} form={form} scope={scope} lang={lang} kind={kpis.kind} fromYear={fromYear}/>
    <div className="terminal-summary-empty" role="status">
      <h3>{t('Нет показателей для выбранной отчётности','Tanlangan hisobot uchun ko‘rsatkichlar yo‘q','No figures for the selected financial statements')}</h3>
      <p>{report.availability?.reason_text||t('Выберите другой стандарт или откройте отчёт эмитента.','Boshqa standartni tanlang yoki emitent hisobotini oching.','Choose another standard or open an issuer filing.')}</p>
    </div>
    {kpis.kind==='bank'&&<BankOverview data={bankData} history={bankHistory} lang={lang}/>}
  </section>;
  return <section className="terminal-summary">
    <SummaryHistory ticker={ticker} form={form} scope={scope} lang={lang} kind={kpis.kind} fromYear={fromYear}/>
    {hasFigures&&<dl className="terminal-summary-kpis">{kpis.cards.map(card=>{
      const own=card.metric?markedDisplay(card.metric,2,'%',lang):null;
      return <div key={card.key} title={own?.note||own?.missing?own.title:undefined}>
      <dt>{card.key==='roe'&&own?'ROE':words(lang,...LABELS[card.key])}</dt><dd>{waits(card)?'—':own?own.text:<>{fmt(card.unit==='UZS'&&card.value!=null?card.value/1e9:card.value)}{card.value!=null&&card.unit==='%'?'%':''}</>}</dd>
      <small>{waits(card)?awaitedText(awaited,lang):own?[own.note,periodLabel(card.metric.period,lang)].filter(Boolean).join(' · '):<>{reportPeriodLabel(card.period,lang)} · {card.unit==='UZS'?t('млрд сумов','mlrd so‘m','billion som'):card.unit==='ratio'?'×':card.unit==='UZS/share'?t('сумов на акцию','so‘m/aksiya','som per share'):card.unit}</>}</small>
    </div>;})}</dl>}
    {kpis.kind==='fund'&&report?.valuation?.blocked_reason&&<p className="terminal-warning">{report.valuation.blocked_reason==='SHARE_BASIS_NOT_RECONCILED'?t('Нужна сверка количества и номинала акций. NAV на акцию и цена/NAV недоступны.','Aksiyalar soni va nominalini tekshirish kerak. Bir aksiya NAVi va narx/NAV mavjud emas.','Share count and nominal value must be reconciled. NAV per share and price/NAV are unavailable.'):t('Цена/NAV недоступна: нет подходящей проверенной котировки на дату оценки.','Narx/NAV mavjud emas: baholash sanasiga mos tekshirilgan narx yo‘q.','Price/NAV is unavailable: no suitable verified quote for the valuation date.')}</p>}
    <div className="terminal-summary-narrative">
      <section className="terminal-summary-card"><h3>{t('Вывод','Xulosa','Conclusion')}</h3>
        {report?.period&&<p className="terminal-report-context">{t('Анализ отчёта','Hisobot tahlili','Report analysis')}: {reportPeriodLabel(report.period,lang)}</p>}
        {error?<p role="alert">{t('Не удалось загрузить анализ.','Tahlil yuklanmadi.','Could not load the analysis.')}</p>:!report?<p role="status">{t('Загрузка анализа…','Tahlil yuklanmoqda…','Loading analysis…')}</p>:
          available?<><p className="terminal-summary-headline">{report.headline}</p><p className={`terminal-verdict ${report.verdict?.code||''}`}>{report.verdict_line}</p>
            {(report.sections||[]).filter(s=>['key_points','results','strength'].includes(s.id)).map(s=><p key={s.id}><strong>{s.title}. </strong>{s.text}</p>)}</>:
            <p className="terminal-warning">{report.availability?.reason_text||t('Проверенный анализ пока недоступен. Карточки показывают последний годовой отчёт.','Tekshirilgan tahlil hozircha yo‘q. Kartalar oxirgi yillik hisobotni ko‘rsatadi.','Verified analysis is unavailable. Cards show the latest annual filing.')}</p>}
        {(report?.sources||[]).filter(source=>source.url).map((source,i)=><a key={i} href={safeHref(source.url)} target="_blank" rel="noreferrer">{t('Источник отчёта','Hisobot manbasi','Filing source')} ↗ </a>)}
      </section>
      <section className="terminal-summary-card"><h3>{t('Риски и что смотреть','Xatarlar va kuzatuv','Risks and monitoring')}</h3>
        {available?(report.risks?.length?report.risks.map((risk,i)=><div className="terminal-risk" key={risk.code||i}><span className={`terminal-risk-level ${risk.severity}`}>{risk.severity==='high'?t('высокий','yuqori','high'):risk.severity==='medium'?t('средний','o‘rta','medium'):t('низкий','past','low')}</span><div><strong>{risk.title||risk.text||risk.message||risk.code}</strong><p>{risk.consequence||risk.description}</p></div></div>):<p className="muted">{t('Риски не отмечены в анализе.','Tahlilda xatarlar qayd etilmagan.','No risks flagged by the analysis.')}</p>):<p className="muted">{t('Нет проверенного анализа рисков.','Tekshirilgan xatar tahlili yo‘q.','Verified risk analysis is unavailable.')}</p>}
        {available&&report.monitoring_points?.length>0&&<><h4>{t('Контрольные точки','Kuzatuv nuqtalari','Monitoring points')}</h4>{report.monitoring_points.map((point,i)=><p key={point.id||i}><strong>{point.label||point.metric_code}</strong><br/>{point.risk_signal||point.required_disclosure}</p>)}</>}
      </section>
    </div>
    {kpis.kind==='bank'&&<BankOverview data={bankData} history={bankHistory} lang={lang}/>}
  </section>;
}
