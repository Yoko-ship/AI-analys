import {reportRatioSections} from '../../../lib/reportRatioSections.js';
import { MonitorControls, IssuerTiles } from './IssuerMonitor.jsx';
import { FilingScreener } from './FilingScreener.jsx';
import { BankComparison, BankSectorBenchmarks } from './BankComparison.jsx';
import { periodLabel, periodShort, refusedBalance, rowMetric, rowWarned } from '../../../lib/metricMarks.js';
import { unifiedReportRatios } from '../../../lib/unifiedReportRatios.js';
import { MetricValue } from './MetricValue.jsx';
import { filingIssues } from '../../../lib/filingIssues.js';
import { visibleReportRatios } from '../../../lib/reportRatioDisplay.js';
import { ratioView, saveRatioView } from '../../../lib/reportRatioCards.js';
import { RatioValue, RatioHelp, prepareRatio, ratioName, ratioMeaning, ratioExportValue } from './RatioValue.jsx';
import { ReportRatioCards } from './ReportRatioCards.jsx';
import { reportScopeLabel } from '../../../lib/reportingLabels.js';
import { WorkspacePanel } from './WorkspacePanel.jsx';
import React from "react";
import { CATALOG_STANDARDS, filterRows, metricApplies, normalizeLayout, PANEL_FUNCTIONS } from "../../../lib/terminalWorkspace.js";
import { functionLabel } from "../../../lib/terminalCommands.js";
import { offered, openedFunction, useCatalogFunctions, useSiteSwitches } from "../../../lib/siteSwitches.js";
import { reportScreenLoad } from "../../../lib/terminalJournal.js";
import { safeHref } from "../../../lib/safeHref.js";
import { IssuerFinancials, IssuerDividends, FinancialColumns, InvestorView } from "../../company/index.js";
import { NewsScreen, QualityScreen, useScreenData } from "./TerminalPanels.jsx";
import { words } from "../../../shared/TerminalTables.jsx";
import { SummaryScreen } from "./SummaryScreen.jsx";
import { RatioOverview } from './RatioOverview.jsx';
import { QuarterlyMetrics } from './QuarterlyMetrics.jsx';
import { PeerComparisonTable } from './PeerComparisonTable.jsx';
import { TerminalValuation } from "../../../shared/TerminalValuation.jsx";
import "../../../shared/terminalWorkspace.css";
import './reportRatios.css';

const fmt = (n, lang, key) => n == null ? "—" : key === "pe" && n > 100 ? ">100" : Number(n).toLocaleString(lang === "en" ? "en-US" : "ru-RU",{maximumFractionDigits:2});
const labels = {net_profit:["Чистая прибыль","Sof foyda","Net profit"],net_revenue:["Выручка","Tushum","Revenue"],total_assets:["Активы","Aktivlar","Assets"],total_equity:["Капитал / NAV","Kapital / NAV","Equity / NAV"],total_liabilities:["Обязательства","Majburiyatlar","Liabilities"]};
const label = (key,lang) => words(lang,...(labels[key] || [key,key,key]));
const KIND_LABELS = {
  bank:['Банки','Banklar','Banks'], industry:['Предприятия','Korxonalar','Enterprises'],
  financial:['Финансовые компании','Moliya kompaniyalari','Financial companies'],
  insurance:['Страховые компании','Sug‘urta kompaniyalari','Insurers'],
  leasing:['Лизинговые компании','Lizing kompaniyalari','Leasing companies'],
  fund:['Инвестиционные фонды','Investitsiya fondlari','Investment funds'],
};
const kindLabel = (kind,lang) => KIND_LABELS[kind] ? words(lang,...KIND_LABELS[kind]) : kind;
function State({data,error,lang,children}) {
  if(error)return <p role="alert" className="terminal-empty">{words(lang,"Не удалось загрузить данные. Обновите экран.","Ma’lumotlar yuklanmadi. Yangilang.","Could not load data. Refresh this screen.")}</p>;
  if(!data)return <p role="status" className="terminal-empty">{words(lang,"Загрузка…","Yuklanmoqda…","Loading…")}</p>;
  return children;
}

export function ContextControls({form,scope,onForm,onScope,lang,tabs=false}) {
  if(tabs)return <div className="terminal-context-tabs">
    <div role="group" aria-label={words(lang,'Стандарт отчётности','Hisobot standarti','Accounting standard')}>
      {CATALOG_STANDARDS.map(code=><button key={code} type="button" aria-pressed={form===code} className={form===code?'active':''} onClick={()=>onForm(code)}>{code}</button>)}
    </div>
    {form==='MSFO'&&<div role="group" aria-label={words(lang,'Периметр отчётности','Hisobot qamrovi','Accounting scope')}>
      {[['separate',words(lang,'Отдельная','Alohida','Separate')],['consolidated',words(lang,'Консолидированная','Konsolidatsiyalangan','Consolidated')]].map(([code,name])=><button type="button" key={code} aria-pressed={scope===code} className={scope===code?'active':''} onClick={()=>onScope(code)}>{name}</button>)}
    </div>}
  </div>;
  return <div className="terminal-controls">
    <label>{words(lang,"Стандарт","Standart","Standard")}<select value={form} onChange={e=>onForm(e.target.value)}>{CATALOG_STANDARDS.map(code=><option key={code}>{code}</option>)}</select></label>
    {form==="MSFO"&&<label>{words(lang,"Периметр","Qamrov","Scope")}<select value={scope} onChange={e=>onScope(e.target.value)}><option value="separate">{words(lang,"Отдельная","Alohida","Separate")}</option><option value="consolidated">{words(lang,"Консолидированная","Konsolidatsiyalangan","Consolidated")}</option></select></label>}
  </div>;
}

const METRICS=[['roe','ROE, %'],['roa','ROA, %'],['pe','P/E'],['ep','E/P, %'],['pb','P/B'],['de','D/E'],['dy','DVD¹, %'],['cg5','CAGR 5Y, %'],['npl','NPL, %'],['nim','NIM, %'],['cost_of_risk','CoR, %']];
const metricsForRows=rows=>METRICS.filter(([key])=>metricApplies({},key)||rows.some(row=>metricApplies(row,key)));
export function MarketScreen({mode,terminal,lang,user,apiFetch,embedded=false}) {
  const [filings,setFilings]=React.useState(false);
  const [year,setYear]=React.useState("");
  const [filters,setFilters]=React.useState({});
  const [sort,setSort]=React.useState({key:"roe",desc:true});
  const [metric,setMetric]=React.useState("roe");
  const [name,setName]=React.useState("");
  const [saved,setSaved]=React.useState(()=>{try{return JSON.parse(localStorage.getItem("uz_terminal_screens")||"{}");}catch{return {};}});
  const [notice,setNotice]=React.useState("");
  const {form,scope}=terminal;
  const {data,error}=useScreenData(`/api/terminal/screener?form=${form}&scope=${scope}${year?`&year=${year}`:""}`,{func:mode,form});
  const {valuation:valuationShown,warnings}=useSiteSwitches();
  const valued=!!user?.is_admin&&valuationShown&&mode==='EQS'; // the calculated price is the owner's to show
  const valuationKey=valued&&!year?`${form}:${scope}`:null;
  const [valuation,setValuation]=React.useState(null);
  React.useEffect(()=>{
    if(!valuationKey||!apiFetch)return undefined;
    let alive=true;
    const startedAt=performance.now();
    apiFetch(`/api/admin/terminal/valuations?${new URLSearchParams({form,scope})}`)
      .then(async response=>{if(!response.ok)throw new Error(`HTTP ${response.status}`);return response.json();})
      .then(result=>{if(alive){setValuation({key:valuationKey,rows:result.rows||[],configuration:result.configuration});reportScreenLoad({func:'EQS',form,startedAt});}})
      .catch(error=>{if(alive){setValuation({key:valuationKey,error:true});reportScreenLoad({func:'EQS',form,startedAt,error:error.message});}});
    return()=>{alive=false;};
  },[valuationKey,apiFetch,form,scope]);
  const currentValuation=valuationKey&&valuation?.key===valuationKey?valuation:null;
  const contextRows=filterRows(data?.rows||[],{kind:filters.kind,query:filters.query});
  const filterMetrics=metricsForRows(contextRows);
  const valuedRows=(data?.rows||[]).map(row=>{
    if (mode === 'MON' && !row.unified && row.roe == null && row.metric_reasons?.roe?.code === 'NON_POSITIVE_EQUITY'
        && Number.isFinite(row.return_basis?.roe?.signed_value)) {
      return {...row, roe:row.return_basis.roe.signed_value, negativeAverageEquity:true};
    }
    const model=currentValuation?.rows?.find(model=>['ticker','period','standard','scope'].every(key=>model[key]===row[key]));
    return {...row,price_to_value_pct:model?.price_to_value_pct??null,metric_reasons:{...row.metric_reasons,
      ...(model?.price_to_value_pct==null?{price_to_value_pct:{code:year?'HISTORICAL_MARKET_UNAVAILABLE':currentValuation?.error?'SOURCE_UNAVAILABLE':!currentValuation?'SOURCE_PENDING':'MISSING_VALUATION'}}:{})}};
  });
  const activeFilters=Object.fromEntries(Object.entries(filters).filter(([key])=>
    (valuationKey||key!=='price_to_value_pct_max')&&
    (!['npl_max','nim_min','cost_of_risk_max'].includes(key)||filterMetrics.some(([metric])=>key===`${metric}_min`||key===`${metric}_max`))));
  const isMonitor=mode==='MON';
  const order=isMonitor ? {key:metric,desc:true} : sort;
  const kinds=[...new Set((data?.rows||[]).map(row=>row.kind).filter(Boolean))].map(key=>[key,kindLabel(key,lang)]);
  const hideWarned=warnings&&mode==='EQS'&&!!filters.hide_warned;
  const rows=filterRows(valuedRows,activeFilters,data?.deposit_rate).filter(row=>!hideWarned||!rowWarned(row,filterMetrics.map(([key])=>key))).sort((a,b)=>{
    if(a[order.key]==null)return b[order.key]==null?0:1;if(b[order.key]==null)return -1;
    return (typeof a[order.key]==="number" ? a[order.key]-b[order.key] : String(a[order.key]).localeCompare(String(b[order.key])))*(order.desc?-1:1);
  });
  const visibleMetrics=metricsForRows(rows);
  const metrics=valued?[...visibleMetrics,['price_to_value_pct',words(lang,'Цена к оценке, %','Narx / baho, %','Price / valuation, %')]]:visibleMetrics;
  const update=(k,v)=>setFilters(f=>({...f,[k]:v}));
  if(mode==='EQS' && filings)return <FilingScreener lang={lang} onClose={()=>setFilings(false)}/>;
  const filterControls=<>
    <div className="terminal-controls terminal-market-filters" role="group" aria-label={words(lang,'Фильтры списка','Ro‘yxat filtrlari','List filters')}>
      <ContextControls form={form} scope={scope} onForm={terminal.setForm} onScope={terminal.setScope} lang={lang}/>
      <label>{words(lang,"Год","Yil","Year")}<select value={year} onChange={e=>setYear(e.target.value)}><option value="">{words(lang,"Последний","Oxirgi","Latest")}</option>{(data?.years||[]).map(y=><option key={y}>{y}</option>)}</select></label>
      <label className="terminal-market-search">{words(lang,"Поиск","Qidiruv","Search")}<input type="search" placeholder={words(lang,'Компания или тикер','Kompaniya yoki tiker','Company or ticker')} value={filters.query||""} onChange={e=>update("query",e.target.value)}/></label>
      {!isMonitor&&<label>{words(lang,"Тип","Tur","Type")}<select value={filters.kind||""} onChange={e=>update("kind",e.target.value)}><option value="">{words(lang,"Все","Barchasi","All")}</option>{kinds.map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>}
    </div>
    {isMonitor&&<MonitorControls lang={lang} metric={metric} setMetric={setMetric}
      kind={filters.kind||''} setKind={kind=>update('kind',kind)} kindOptions={kinds}/>}
  </>;
  return <section className={'panel terminal-market-screen'+(isMonitor?' issuer-monitor':'')}>
    <header className="terminal-section-head"><h2>{isMonitor?<><code>MON</code> {words(lang,"Монитор эмитентов","Emitentlar monitori","Issuer monitor")}</>:mode+" · "+functionLabel(mode,lang)}</h2><span className="muted">{rows.length} / {data?.rows?.length||0}</span></header>
    {mode==='EQS'&&form==='NSBU'&&<button className="ghost-btn" onClick={()=>setFilings(true)}>EPS · P/BV · EBIT · ROCE</button>}
    {!isMonitor&&<><p className="muted">{(data?.rows||[]).some(r=>r.unified)?words(lang,"Прибыль, ROE, ROA, NIM и CoR — за последние 12 месяцев; P/E и P/B — по текущей цене. D/E и CAGR — по годовой отчётности. Показатели с пометкой в фильтрах и сортировке не участвуют.","Foyda, ROE, ROA, NIM va CoR — so‘nggi 12 oy uchun; P/E va P/B — joriy narx bo‘yicha. D/E va CAGR — yillik hisobot bo‘yicha. Belgili ko‘rsatkichlar filtr va saralashda qatnashmaydi.","Profit, ROE, ROA, NIM and CoR cover the last 12 months; P/E and P/B use the current price. D/E and CAGR come from annual statements. Marked figures are left out of filters and sorting."):words(lang,"Годовая отчётность; P/E и P/B — текущая капитализация к последнему годовому отчёту. Пропуски не заменяются нулём.","Yillik hisobotlar; P/E va P/B oxirgi yil bo‘yicha. Bo‘sh qiymatlar nol emas.","Annual statements; P/E and P/B use current capitalisation and the latest annual. Missing values are not zero.")}</p>
    <p className="muted">{words(lang,"¹ Последнее положительное дивидендное решение за 366 дней / текущая цена. Это не сумма выплат за год. NPL — отдельная месячная дата ЦБ.","¹ Oxirgi 366 kundagi dividend qarori / joriy narx. NPL — MB oylik sanasi.","¹ Latest positive dividend decision within 366 days / current price; not annual payouts. NPL has its own monthly CBU date.")}</p></>}
    {embedded?<details className="panel-monitor-filters"><summary>{words(lang,'Фильтры монитора','Monitor filtrlari','Monitor filters')}</summary>{filterControls}</details>:filterControls}
    {mode==="EQS"&&<>
      {currentValuation?.configuration&&<div className="terminal-valuation-basis">
        <div className="terminal-valuation-meta"><time dateTime={currentValuation.configuration.as_of}>{currentValuation.configuration.as_of}</time><code>{currentValuation.configuration.version}</code></div>
        <p>{currentValuation.configuration.reference_only?words(lang,'Датированные справочные допущения; не текущая макрооценка.','Sanali namunaviy taxminlar; joriy makro baho emas.','Dated reference assumptions; not a current macro estimate.'):words(lang,'Параметры модели: ADM → Шаблоны.','Model parametrlari: ADM → Andozalar.','Model parameters: ADM → Templates.')}</p>
      </div>}
      {valued&&<div className="terminal-controls"><label>{words(lang,'Цена к оценке ≤, %','Narx / baho ≤, %','Price / valuation ≤, %')}<input type="number" step="any" value={filters.price_to_value_pct_max??''} onChange={e=>update('price_to_value_pct_max',e.target.value)} disabled={!!year}/></label>
        <span className="muted">{year?words(lang,'Оценка доступна только для последнего годового отчёта.','Baho faqat oxirgi yillik hisobot uchun.','Valuation is available only for the latest annual filing.'):currentValuation?.error?words(lang,'Оценка не загружена; сравнение недоступно.','Baho yuklanmadi; taqqoslash mavjud emas.','Valuation could not be loaded; comparison is unavailable.'):!currentValuation?words(lang,'Загрузка оценки…','Baho yuklanmoqda…','Loading valuations…'):words(lang,'100% — цена равна оценке. Расчёт по модели, не рекомендация.','100% — narx bahoga teng. Model hisobi, tavsiya emas.','100% means price equals valuation. Model calculation, not a recommendation.')}</span>
      </div>}
      <div className="terminal-controls terminal-numeric-filters">{[["cbu_assets_share_pct_min",words(lang,"Доля активов ЦБ ≥","MB aktivlar ulushi ≥","CBU asset share ≥")],["roe_min","ROE ≥"],["pb_max","P/B ≤"],["pe_max","P/E ≤"],["dy_min","DVD ≥"],["de_max","D/E ≤"],["cg5_min","CAGR 5Y ≥"],["npl_max","NPL ≤"],["nim_min","NIM ≥"],["cost_of_risk_max","CoR ≤"]].filter(([key])=>!["npl_max","nim_min","cost_of_risk_max"].includes(key)||filterMetrics.some(([metric])=>key===`${metric}_min`||key===`${metric}_max`)).map(([k,l])=><label key={k}>{l}<input type="number" step="any" value={filters[k]??""} onChange={e=>update(k,e.target.value)}/></label>)}</div>
      <div className="terminal-controls"><label className="terminal-check"><input type="checkbox" checked={!!filters.above_deposit} onChange={e=>update("above_deposit",e.target.checked)}/>{words(lang,"Дивиденд выше депозита","Dividend depozitdan yuqori","Dividend above deposit")}</label>
        {warnings&&<label className="terminal-check"><input type="checkbox" checked={!!filters.hide_warned} onChange={e=>update("hide_warned",e.target.checked)}/>{words(lang,"Скрыть с предупреждениями","Ogohlantirishlilarni yashirish","Hide those with warnings")}</label>}
        <span className="muted">{data?.deposit_rate==null?words(lang,"Ставка ЦБ не загружена — сравнение недоступно.","Markaziy bank stavkasi yo‘q.","CBU deposit rate unavailable; no comparison can be made."):`${fmt(data.deposit_rate,lang)}% · ${data.deposit?.period||""}`}</span></div>
      <div className="terminal-controls terminal-filter-templates"><label>{words(lang,"Шаблон","Andoza","Template")}<input placeholder={words(lang,"Название шаблона","Andoza nomi","Template name")} maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label>
        <button className="ghost-btn" disabled={!name.trim()} onClick={()=>{const next={...saved,[name.trim()]:filters};try{localStorage.setItem("uz_terminal_screens",JSON.stringify(next));setSaved(next);setNotice(words(lang,"Сохранено в этом браузере","Shu brauzerda saqlandi","Saved in this browser"));}catch{setNotice(words(lang,"Не удалось сохранить","Saqlanmadi","Save failed"));}}}>{words(lang,"Сохранить фильтры","Filtrlarni saqlash","Save filters")}</button>
        <label>{words(lang,"Сохранённые фильтры","Saqlangan filtrlar","Saved filters")}<select aria-label={words(lang,"Сохранённые фильтры","Saqlangan filtrlar","Saved filters")} value="" onChange={e=>{setFilters(saved[e.target.value]||{});setName(e.target.value);}}><option value="">{words(lang,"Выбрать шаблон","Andozani tanlang","Load template")}</option>{Object.keys(saved).map(k=><option key={k} value={k}>{kindLabel(k,lang)}</option>)}</select></label>
        <button className="ghost-btn" onClick={()=>setFilters({})}>{words(lang,"Сбросить","Tozalash","Reset")}</button>{notice&&<span role="status">{notice}</span>}
      </div>
    </>}
    <State data={data} error={error} lang={lang}>{isMonitor?<IssuerTiles rows={rows} metric={metric} lang={lang} fmt={fmt} onOpen={ticker=>terminal.go({ticker,func:'SUM'})}/>:
      <div className="terminal-table-wrap"><table className="terminal-table terminal-screener"><thead><tr>{[["ticker",words(lang,"Эмитент","Emitent","Issuer")],["period",words(lang,"Период","Davr","Period")],...metrics].map(([k,l])=><th key={k} aria-sort={sort.key===k?(sort.desc?"descending":"ascending"):"none"}><button onClick={()=>setSort({key:k,desc:sort.key===k?!sort.desc:true})}>{l} {sort.key===k?(sort.desc?"↓":"↑"):""}</button></th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.ticker}><td><button className="terminal-code" onClick={()=>terminal.go({ticker:r.ticker,func:"SUM"})}>{r.ticker}</button><small>{r.name}</small>{r.issues?.length>0&&<span title={filingIssues(r.issues,lang)}> ⚑</span>}</td><td>{r.unified?<>{periodShort(r.unified.base||r.marks?.pe?.period,lang)||"—"}{r.period&&String((r.unified.base||r.marks?.pe?.period)?.year)!==String(r.period)&&<small className="terminal-period-note">{words(lang,`D/E, CAGR — ${r.period}`,`D/E, CAGR — ${r.period}`,`D/E, CAGR — ${r.period}`)}</small>}</>:r.period||"—"}</td>{metrics.map(([k,l])=><td key={k} title={k==="npl"&&metricApplies(r,k)?r.cbu?.npl?.date:k==="dy"?r.dividend?.decision?.decision_date:undefined}>{<MetricValue row={r} metric={k} label={l} lang={lang} text={fmt(r[k],lang,k)}/>}{k==="npl"&&metricApplies(r,k)&&r.cbu?.npl?.npl_flag?" ⚑":""}</td>)}</tr>)}</tbody></table></div>}
      {mode==="EQS"&&<BankComparison rows={rows} lang={lang} sectorSeries={data?.sector_series}/>}
      {!rows.length&&<p className="terminal-empty">{words(lang,"Нет эмитентов по этим фильтрам","Mos emitentlar yo‘q","No issuers match these filters")}</p>}
    </State>
  </section>;
}

export function Reconciliation({ticker,scope,lang}) {
  const {data,error}=useScreenData(`/api/terminal/issuer/${encodeURIComponent(ticker)}/reconciliation?scope=${scope}`,{ticker,func:"REC"});
  return <section className="terminal-reconciliation"><h3>REC · {functionLabel("REC",lang)}</h3><State data={data} error={error} lang={lang}>
    {data&&!data.same_scope&&<p className="terminal-warning">{words(lang,"Периметры различаются: разница не является ростом прибыли или ошибкой отчёта.","Qamrovlar turlicha: farq o‘sish yoki xato emas.","Reporting scopes differ: this difference is neither profit growth nor a filing error.")}</p>}
    <p className="muted">NSBU · {reportScopeLabel(data?.nsbu_scope,lang)} ↔ MSFO · {reportScopeLabel(data?.ifrs_scope,lang)} · UZS</p>
    <div className="terminal-table-wrap"><table className="terminal-table"><thead><tr>{[words(lang,"Показатель","Ko‘rsatkich","Metric"),words(lang,"Год","Yil","Year"),"NSBU, UZS","MSFO, UZS","Δ, UZS"].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{(data?.rows||[]).map(r=><tr key={`${r.field}:${r.period}`}><td>{label(r.field,lang)}</td><td>{r.period}</td>{[r.nsbu,r.ifrs,r.difference].map((n,i)=><td key={i}>{fmt(n,lang)}</td>)}</tr>)}</tbody></table></div>
    {!data?.rows?.length&&<p className="terminal-empty">{words(lang,"Нет сопоставимых опубликованных данных","Taqqoslanadigan ma’lumotlar yo‘q","No published figures to reconcile")}</p>}
  </State></section>;
}

export const AnalyticsScreen = React.memo(function AnalyticsScreen({ticker,form,scope,lang,summary=false,fromYear=2020}) {
  const {data,error}=useScreenData(`/api/terminal/issuer/${encodeURIComponent(ticker)}/analytics?form=${form}&scope=${scope}`,{ticker,form,func:summary?"SUM":"RAT"});
  const snap=data?.snapshot||{};
  const content = <div className="terminal-analytics">
    {!summary&&<p className="terminal-context">{snap.period||"—"} · {form} · {reportScopeLabel(scope,lang)} · UZS</p>}
    {summary?<>
      {error && <p role="alert" className="terminal-empty">{words(lang,'Не удалось загрузить показатели.','Ko‘rsatkichlar yuklanmadi.','Could not load metrics.')}</p>}
      <SummaryScreen ticker={ticker} form={form} scope={scope} lang={lang} snapshot={snap} loading={!data} failed={!!error} fromYear={fromYear} bankData={data?.cbu} bankHistory={data?.cbu_history}/>
    </>:<>
      <SectorMetrics key={ticker+form+scope} ticker={ticker} form={form} scope={scope} lang={lang} bank={data?{cbu:data.cbu,sector:data.sector}:null} snapshot={snap} loading={!data} failed={!!error}/>
      <State data={data} error={error} lang={lang}>
      <RatioOverview snapshot={snap} form={form} scope={scope} lang={lang}
        metrics={metricsForRows([snap]).filter(([key])=>!["dy","npl"].includes(key)&&(key!=='de'||['industry','non_financial'].includes(snap.kind)))}
        growth={(data?.growth||[]).map(row=>({...row,label:row[`label_${lang}`]||label(row.field,lang)}))}/>
      </State>
    </>}
    {!summary&&data&&<>
      <BankContext data={data?.cbu} sector={data?.sector} lang={lang}/>
      <QuarterlyMetrics quarters={data?.quarters||{}} lang={lang}/>
    </>}
  </div>;
  return content;
});

export function PeersScreen({ticker,form,scope,lang,onOpen}) {
  const [year,setYear]=React.useState("");
  const {data,error}=useScreenData(`/api/terminal/screener?form=${form}&scope=${scope}&peer_ticker=${encodeURIComponent(ticker)}${year?`&year=${year}`:"&rv=true"}`,{ticker,form,func:"RV"});
  const years=[...new Set([...(data?.years||[]).map(String),...(year?[year]:[])])].sort().reverse();
  const base=(data?.rows||[]).find(r=>r.ticker===ticker);
  const peers=base?(data?.rows||[]).filter(r=>r.ticker!==ticker&&["kind","standard","scope","period"].every(k=>r[k]===base[k])):[];
  const rows=base?[base,...peers]:[];
  const metrics=metricsForRows(base?[base]:[]);
  const quarter=/^(\d{4})Q([1-4])$/.exec(base?.period||"");
  const period=quarter?`${quarter[1]} Q${quarter[2]} · ${3*Number(quarter[2])}M YTD`:base?.period;
  const missingCurrentYear=data?.reporting_year!=null&&!data.period;
  const isBank=base?.kind==='bank'||data?.reporting_year!=null;
  return <section className="terminal-peers-screen"><h3>RV · {functionLabel("RV",lang)}</h3>
    <div className="terminal-controls"><label>{words(lang,"Год отчётности","Hisobot yili","Reporting year")}<select value={year} onChange={e=>setYear(e.target.value)}>
      <option value="">{words(lang,"Последний","Oxirgi","Latest")}</option>{years.map(y=><option key={y} value={y}>{y}</option>)}
    </select></label></div>
    <State data={data} error={error} lang={lang}>
      {base&&<p className="muted">{period} · {kindLabel(base.kind,lang)} · {form} · {reportScopeLabel(scope,lang)}</p>}
      {quarter&&<p className="muted">{base?.unified?words(lang,
        `ROE, ROA, NIM, CoR, P/E и E/P — ${periodLabel(base.unified.base,lang)}. CAGR сравнивает одинаковые периоды.`,
        `ROE, ROA, NIM, CoR, P/E va E/P — ${periodLabel(base.unified.base,lang)}. CAGR bir xil davrlarni taqqoslaydi.`,
        `ROE, ROA, NIM, CoR, P/E and E/P: ${periodLabel(base.unified.base,lang)}. CAGR compares matching periods.`):words(lang,
        "ROE, ROA, NIM и CoR приведены к годовому темпу. P/E и E/P используют прибыль за последние 12 месяцев. CAGR сравнивает одинаковые периоды.",
        "ROE, ROA, NIM va CoR yillik stavkaga keltirilgan. P/E va E/P oxirgi 12 oylik foydaga asoslanadi. CAGR bir xil davrlarni taqqoslaydi.",
        "ROE, ROA, NIM and CoR are annualized. P/E and E/P use trailing 12-month earnings. CAGR compares matching periods.")}</p>}
      {year&&<p className="muted">{words(lang,
        "Исторические рыночные коэффициенты без котировок недоступны.",
        "Tarixiy kotirovkalarsiz bozor koeffitsiyentlari mavjud emas.",
        "Historical market ratios require historical quotes.")}</p>}
      {missingCurrentYear&&<p className="terminal-empty" role="status">{words(lang,
        data.reporting_status==='SOURCE_UNAVAILABLE'?'Не удалось загрузить текущую отчётность.':`За ${data.reporting_year} год пока нет сопоставимой отчётности. В списке можно выбрать прошлый год.`,
        data.reporting_status==='SOURCE_UNAVAILABLE'?'Joriy hisobotni yuklab bo‘lmadi.':`${data.reporting_year}-yil uchun taqqoslanadigan hisobot hali yo‘q. Ro‘yxatdan oldingi yilni tanlash mumkin.`,
        data.reporting_status==='SOURCE_UNAVAILABLE'?'Could not load current statements.':`No comparable statements are available for ${data.reporting_year} yet. Select a prior year to see historical figures.`)}</p>}
      {isBank&&<BankSectorBenchmarks lang={lang} sectorSeries={data?.sector_series} showObservationDates/>}
      {!missingCurrentYear&&<>
        <PeerComparisonTable rows={rows} metrics={metrics} ticker={ticker} lang={lang} onOpen={onOpen} formatValue={(value,key)=>fmt(value,lang,key)}/>
        <BankComparison rows={rows} lang={lang}/>
        {!peers.length&&<p className="terminal-empty">{words(lang,"Сопоставимые эмитенты не найдены","Mos emitentlar topilmadi","No comparable issuers found")}</p>}
      </>}
  </State></section>;
}

function FilingsScreen({ticker,lang}) {
  const {data,error}=useScreenData(`/api/catalog/index/${encodeURIComponent(ticker)}`,{ticker,func:"CF"});
  const reports=Object.entries(data?.availability||{}).flatMap(([form,groups])=>Object.values(groups||{}).flat().map(r=>({...r,form})));
  return <State data={data} error={error} lang={lang}><table className="terminal-table"><thead><tr><th>{words(lang,"Период","Davr","Period")}</th><th>{words(lang,"Стандарт","Standart","Standard")}</th><th>{words(lang,"Источник","Manba","Source")}</th></tr></thead><tbody>{reports.map((r,i)=><tr key={i}><td>{r.year||words(lang,"Год не указан","Yil yo‘q","Year missing")}{r.quarter?` Q${r.quarter}`:""}</td><td>{r.form}</td><td>{[r.excel_url,r.pdf_url].filter(Boolean).map((url,i)=><a key={url} href={safeHref(url)} target="_blank" rel="noreferrer">{i?"PDF":"Источник"} </a>)}</td></tr>)}</tbody></table></State>;
}

export function PanelScreen({panel,onChange,lang,onOpen,user,apiFetch}) {
  const {ticker,form,scope}=panel;
  const access=useCatalogFunctions();
  const func=openedFunction(panel.func,access);
  if(func==="MON")return <MarketScreen mode="MON" embedded lang={lang} user={user} apiFetch={apiFetch}
    terminal={{form,scope,setForm:v=>onChange({...panel,form:v,scope:'separate'}),setScope:v=>onChange({...panel,scope:v}),go:onChange}}/>;
  if(form==="MSFO"&&["SUM","PL","BS","RAT","DQ"].includes(func))return <InvestorView ticker={ticker} lang={lang} scope={scope} onScopeChange={scope=>onChange({...panel,scope})} initialTab={({SUM:"overview",PL:"pl",BS:"bs",RAT:"rat",DQ:"quality"})[func]} onLoad={load=>reportScreenLoad({ticker,func,form,...load})}/>;
  if(func==="FV"&&user?.is_admin)return <TerminalValuation {...panel} apiFetch={apiFetch} lang={lang}/>;
  if(["SUM","PL","BS"].includes(func))return <>{func==="SUM"&&<AnalyticsScreen {...panel} lang={lang} summary/>}<FinancialColumns compactControls={func!=="SUM"} initialRepresentation={func==="PL"?"chart":"table"} showIncomeFlow={func==="PL"} isAdmin={Boolean(user?.is_admin || user?.admin_role === "administrator")} apiFetch={apiFetch} statement={func === "BS" ? "balance" : "income"} showContextControls={false} ticker={ticker} lang={lang} standard={form} scope={scope} onScopeChange={v=>onChange({...panel,scope:v})} onStandardChange={v=>onChange({...panel,form:v,scope:"separate"})} fromYear={2020} onLoad={load=>reportScreenLoad({ticker,func,form,...load})} fallback={func!=="SUM"&&<IssuerFinancials isAdmin={Boolean(user?.is_admin || user?.admin_role === "administrator")} showContextControls={false} ticker={ticker} lang={lang} standard={form} scope={scope} section={func==="PL"?"income":"balance"} fromYear={2020}/>}/></>;
  if(func==="RAT")return <AnalyticsScreen {...panel} lang={lang}/>;
  if(func==="REC")return <Reconciliation {...panel} lang={lang}/>;
  if(func==="RV")return <PeersScreen {...panel} lang={lang} onOpen={onOpen}/>;
  if(func==="DVD")return <DividendsScreen {...panel} lang={lang}/>;
  if(func==="CN")return <NewsScreen ticker={ticker} lang={lang}/>;
  if(func==="DQ")return <QualityScreen ticker={ticker} form={form} scope={scope} lang={lang} fromYear={2020}/>;
  if(func==="CF")return <FilingsScreen ticker={ticker} lang={lang}/>;
  return <p className="terminal-warning">{words(lang,"Оценка доступна администраторам до проверки моделей на 10 эмитентах.","Baholash tekshiruvgacha administratorlar uchun.","Valuation is restricted to administrators pending validation on ten issuers.")}</p>;
}

export function PanelWorkspace({companies,terminal,lang,user,apiFetch}) {
  const access=useCatalogFunctions();
  const [panels,setPanels]=React.useState([]);
  const [loading,setLoading]=React.useState(true);
  const [error,setError]=React.useState("");
  const [dirty,setDirty]=React.useState(false);
  const [saving,setSaving]=React.useState(false);
  const owner=React.useRef(user?.id);owner.current=user?.id;
  const initial=React.useRef(null);
  initial.current={ticker:terminal.index.get(terminal.ticker)||companies[0]?.ticker,func:"SUM",form:"NSBU",scope:"separate"};
  const ready=!!initial.current.ticker;
  const defaults=React.useRef([]);
  const otherTickers=companies.map(c=>c.ticker).filter(t=>t!==initial.current.ticker);
  defaults.current=['SUM','PL','MON','BS'].map((func,i)=>({...initial.current,func,
    ticker: (i===1?otherTickers[0]:i===3?otherTickers[1]:null)||initial.current.ticker}));
  const grid=React.useRef(null);
  const nextSlot=React.useRef(0);
  React.useLayoutEffect(()=>{
    const node=grid.current;
    if(!node)return;
    const measure=()=>{
      const top=Math.ceil(node.getBoundingClientRect().top+window.scrollY);
      node.style.setProperty('--grid-top',top+'px');
    };
    measure();
    const observer=new ResizeObserver(measure);
    for(let child=node; child && child!==document.body; child=child.parentElement) {
      for(let before=child.previousElementSibling;before;before=before.previousElementSibling)observer.observe(before);
    }
    window.addEventListener('resize',measure);
    return ()=>{observer.disconnect();window.removeEventListener('resize',measure);};
  },[loading,error]);
  React.useEffect(()=>{
    if(!ready)return undefined;
    let alive=true;setLoading(true);setPanels([]);setError("");setDirty(false);
    const load=async()=>{
      try{
        let layout;
        if(user?.id){const response=await apiFetch("/api/profile");if(!response.ok)throw new Error();const profile=await response.json();layout=profile.preferences?.terminal_layout;}
        else layout=JSON.parse(localStorage.getItem("uz_terminal_layout")||"[]");
        if(alive){const restored=normalizeLayout(layout);setPanels((restored.length?restored:normalizeLayout(defaults.current)).map(p=>({...p,slot:nextSlot.current++})));}
      }catch{if(alive)setError(words(lang,"Не удалось загрузить раскладку. Обновите страницу.","Panellar yuklanmadi.","Could not load layout. Reload the page."));}
      finally{if(alive)setLoading(false);}
    };load();return()=>{alive=false;};
  },[user?.id,apiFetch,lang,ready]);
  const change=next=>{
    const clean=normalizeLayout(next);setPanels(clean.map((p,i)=>({...p,slot:next[i].slot??nextSlot.current++})));setDirty(true);
    if(!user?.id){try{localStorage.setItem("uz_terminal_layout",JSON.stringify(clean));setError("");setDirty(false);}catch{setError(words(lang,"Не удалось сохранить раскладку","Saqlash xatosi","Could not save layout"));}}
  };
  const save=async()=>{const id=owner.current;setSaving(true);try{const r=await apiFetch("/api/profile/preferences",{method:"PATCH",body:JSON.stringify({terminal_layout:normalizeLayout(panels)})});if(!r.ok)throw new Error();if(owner.current===id){setDirty(false);setError("");}}catch{if(owner.current===id)setError(words(lang,"Не удалось сохранить. Повторите попытку.","Saqlanmadi. Qayta urinib ko‘ring.","Save failed. Please retry."));}finally{if(owner.current===id)setSaving(false);}};
  const updatePanel=(index,patch)=>change(panels.map((p,n)=>n===index?{...p,...patch}:p));
  const t=(...labels)=>words(lang,...labels);
  return <section className="terminal-panel-workspace"><header className="terminal-section-head">
    <h2><code>PNL</code> {functionLabel("PNL",lang)}</h2><div className="terminal-controls">
    {panels.length<4&&<>
      <button className="ghost-btn" disabled={loading||!!error||saving} onClick={()=>change([...panels,initial.current])}>{t("Добавить панель","Panel qo‘shish","Add panel")}</button>
      {panels.length<3&&<button className="ghost-btn" disabled={loading||!!error||saving} onClick={()=>change([...panels,...defaults.current.slice(panels.length)])}>{t('4 экрана','4 ekran','4 screens')}</button>}
    </>}
    {user?.id&&<button className="primary-btn" disabled={!dirty||saving} onClick={save}>{t("Сохранить раскладку","Panellarni saqlash","Save layout")}</button>}</div></header>
    {error&&<p role="alert">{error}</p>}{loading&&<p role="status">{t("Загрузка…","Yuklanmoqda…","Loading…")}</p>}
    <div className="terminal-panel-grid" ref={grid}>{panels.map((panel,i)=><WorkspacePanel key={panel.slot} number={i+1} panel={panel} lang={lang} saving={saving}
      onRemove={()=>change(panels.filter((_,n)=>n!==i))}
      controls={<>
        <select className="panel-issuer-select" aria-label={t("Эмитент","Emitent","Issuer")} disabled={saving||panel.func==='MON'} value={panel.func==='MON'?'':panel.ticker}
          onChange={e=>updatePanel(i,{ticker:e.target.value})}>
          {panel.func==='MON'&&<option value="">{t('Рынок','Bozor','Market')}</option>}
          {companies.map(c=><option key={c.ticker} title={c.company_name} value={c.ticker}>{c.ticker}</option>)}
        </select>
        <select className="panel-function-select" aria-label={t("Функция","Funksiya","Function")} disabled={saving} value={openedFunction(panel.func,access)} title={functionLabel(openedFunction(panel.func,access),lang)}
          onChange={e=>updatePanel(i,{func:e.target.value})}>{offered(PANEL_FUNCTIONS,access).map(f=><option key={f.code} value={f.code}>{f.code} · {functionLabel(f.code,lang)}</option>)}
        </select>
        <ContextControls {...panel} lang={lang} onForm={form=>updatePanel(i,{form,scope:"separate"})} onScope={scope=>updatePanel(i,{scope})}/>
      </>}>
      <PanelScreen key={panel.ticker+':'+panel.func} panel={panel} lang={lang} user={user} apiFetch={apiFetch}
        onChange={patch=>updatePanel(i,patch)} onOpen={ticker=>updatePanel(i,{ticker,func:"SUM"})}/>
    </WorkspacePanel>)}</div>
  </section>;
}

function SectorMetrics({ticker,form,scope,lang,summary,bank,snapshot,loading,failed}) {
  const switches = useSiteSwitches();
  const initial = new URLSearchParams(window.location.search);
  const [filingScope,setScope] = React.useState(initial.get('filingScope')==='consolidated'?'consolidated':scope);
  const [period,setPeriod] = React.useState(/^\d{4}(Q[1-4])?$/.test(initial.get('filing')||'')?initial.get('filing'):'');
  const [view,setView] = React.useState(()=>ratioView());
  const chooseView=next=>{setView(next);saveRatioView(next);};
  const {data,error}=useScreenData(`/api/v1/issuers/${encodeURIComponent(ticker)}/ai-report?standard=${form==='MSFO'?'ifrs':'nsbu'}&scope=${filingScope}&lang=${lang}${period?'&period='+period:''}`,{ticker,form,func:summary?'SUM':'RAT'});
  const table=groups=><div className="terminal-table-wrap"><table className="terminal-table"><thead><tr><th scope="col">{words(lang,'Показатель','Ko‘rsatkich','Metric')}</th><th scope="col">{data?.period||'—'}</th></tr></thead>{groups.map(group=><tbody key={group.id} className={group.label?'terminal-ratio-section':undefined} aria-label={group.label?words(lang,...group.label):undefined}>{group.rows.map(r=>prepareRatio(r,lang)).map((r,i)=><tr key={r.metric_code||i}>
    <th scope="row" data-export-value={ratioName(r,lang)}>{group.label&&i===0&&<div className="terminal-ratio-section-head" aria-hidden="true">{words(lang,...group.label)}{group.hint&&<span>{words(lang,...group.hint)}</span>}</div>}<span className="terminal-ratio-label"><span>{ratioName(r,lang)}</span><RatioHelp r={r} lang={lang}/></span>
      {ratioMeaning(r,lang)&&<div className="terminal-ratio-meaning">{ratioMeaning(r,lang)}</div>}</th>
    <td data-export-value={ratioExportValue(r,lang)} className={(r.value??r.raw_result)==null?'is-missing':undefined}><RatioValue r={r} lang={lang}/></td>
  </tr>)}</tbody>)}</table></div>;
  // The latest report of the company stands beside the figures every page shows; an earlier or a group report has only its own.
  // The latest report by itself or picked by name; until the site's figures are here a picked one may be it.
  const latest=form==='NSBU'&&filingScope==='separate'&&(!period||!snapshot?.unified||data?.financial_as_of===snapshot.unified.end);
  const own=latest&&snapshot?.unified?field=>rowMetric(snapshot,field):undefined;
  const untrusted=form==='NSBU'&&filingScope==='separate'&&snapshot?.unified?.refused_ends?.includes(data?.financial_as_of);
  const unify=items=>unifiedReportRatios(items,{on:switches.metrics==='new',own,refused:untrusted?refusedBalance(data.financial_as_of):null,awaited:latest&&(failed?'failed':loading&&'loading'),period:data?.period,lang});
  const rows=visibleReportRatios(unify(data?.ratios),{showPriceToBook:true});
  // The cards' peer benchmarks come from the same rows as the RV screen. A
  // failed or slow request only leaves the cards without chips and bars.
  const {data:peers}=useScreenData(!summary&&view==='cards'&&!period
    ?`/api/terminal/screener?form=${form}&scope=${form==='MSFO'?filingScope:'separate'}&peer_ticker=${encodeURIComponent(ticker)}&rv=true`:null,{ticker,form,func:'RV'});
  return <section data-terminal-ticker={ticker} data-terminal-function={summary?'SUM':'RAT'} data-terminal-standard={form} data-terminal-scope={filingScope} data-ratio-view={summary?undefined:view} className={`terminal-sector-metrics${summary?'':' terminal-report-ratios'}`}><State data={data} error={error} lang={lang}>
    <header className="terminal-report-ratios-head">
      <div className="terminal-report-ratios-title">
        {!summary&&<h3>{words(lang,'Коэффициенты отчёта','Hisobot koeffitsiyentlari','Filing ratios')}</h3>}
        <p className="terminal-context">{summary
          ?<>{words(lang,'Последний разобранный отчёт','Oxirgi tahlil qilingan hisobot','Latest analysed filing')}: {data?.period||'—'} · {reportScopeLabel(data?.scope||filingScope,lang)}</>
          :[data?.issuer?.name,data?.issuer?.ticker||ticker,
            `${period?words(lang,'разобранный отчёт','tahlil qilingan hisobot','analysed filing'):words(lang,'последний разобранный отчёт','oxirgi tahlil qilingan hisobot','latest analysed filing')} ${data?.period||'—'}`,
            reportScopeLabel(data?.scope||filingScope,lang)].filter(Boolean).join(' · ')}</p>
        {/* Which filing is shown sits with the line that names it; the view switch keeps the corner. */}
        {!summary&&form==='NSBU'&&<div className="terminal-controls">
          <select aria-label={words(lang,'Периметр отчёта','Hisobot qamrovi','Filing scope')} value={filingScope} onChange={e=>{setScope(e.target.value);setPeriod('');}}>
            {['separate','consolidated'].map(s=><option key={s} value={s}>{reportScopeLabel(s,lang)}</option>)}
          </select><select aria-label={words(lang,'Период отчёта','Hisobot davri','Filing period')} value={period} onChange={e=>setPeriod(e.target.value)}>
            <option value="">{words(lang,'Последний отчёт','Oxirgi hisobot','Latest filing')}</option>
            {[...new Set([...(data?.available_periods||[]),...(period?[period]:[])])].map(p=><option key={p}>{p}</option>)}
          </select>
        </div>}
      </div>
      {!summary&&<div className="report-ratio-view" role="group" aria-label={words(lang,'Вид','Ko‘rinish','View')}>
        {[['cards',words(lang,'Понятный вид','Tushunarli ko‘rinish','Plain view')],['table',words(lang,'Таблица','Jadval','Table')]].map(([code,name])=>
          <button key={code} type="button" aria-pressed={view===code} onClick={()=>chooseView(code)}>{name}</button>)}
      </div>}
    </header>
    {summary?<><p>{data?.headline}</p><p>{data?.verdict_line}</p>{data?.risks?.length>0&&<ul>{data.risks.map((r,i)=><li key={i}>{r.text||r.message||r.code}</li>)}</ul>}</>:<>
      {view==='cards'
        ?<ReportRatioCards rows={rows} kind={data?.issuer?.organization_type} bank={bank} peers={peers?.rows} ticker={ticker} lang={lang}/>
        :table(reportRatioSections(rows,data?.issuer?.organization_type))}
      {data?.additional_ratios?.length>0&&<details className="verified-block"><summary>{words(lang,'Дополнительные показатели','Qo‘shimcha ko‘rsatkichlar','Additional indicators')}</summary>{table([{id:'additional',rows:unify(data.additional_ratios)}])}</details>}
    </>}
    {data?.status&& !['available','stale'].includes(data.status)&&<p className="terminal-warning">{data.availability?.reason_text||words(lang,'Отчёт не прошёл проверку данных. Показатели недоступны.','Hisobot tekshiruvdan o‘tmadi.','The filing did not pass data checks. Metrics unavailable.')}</p>}
    {data?.sources?.length>0&&<footer className="terminal-report-ratios-sources">{data.sources.map((source,i)=>source.url&&<a key={i} href={safeHref(source.url)} target="_blank" rel="noreferrer">{words(lang,'Источник отчёта','Hisobot manbasi','Filing source')} ↗ </a>)}</footer>}
  </State></section>;
}

const CBU_LABELS={npl_pct:'NPL, %',loans_bn:'Кредиты, млрд UZS',npl_bn:'Проблемные кредиты, млрд UZS',assets_bn:'Активы, млрд UZS',equity_bn:'Капитал, млрд UZS',deposits_bn:'Депозиты, млрд UZS',assets_share_pct:'Доля активов, %',loans_share_pct:'Доля кредитов, %',equity_share_pct:'Доля капитала, %',deposits_share_pct:'Доля депозитов, %',household_loans_bn:'Кредиты физлиц, млрд UZS',company_loans_bn:'Кредиты юрлиц, млрд UZS',household_deposits_bn:'Депозиты физлиц, млрд UZS',company_deposits_bn:'Депозиты юрлиц, млрд UZS'};
function BankContext({data={},sector={},lang}) {
  if(!Object.keys(data||{}).length)return null;
  return <section className="terminal-cbu"><h3>{words(lang,'Банк и сектор · ЦБ','Bank va sektor · MB','Bank and sector · CBU')}</h3>
    {Object.entries(data).map(([kind,row])=><div className="terminal-table-wrap" key={kind}><p><a href={safeHref(row.source_url)} target="_blank" rel="noreferrer">CBU · {row.date} ↗</a>{row.npl_flag&&' · ⚑ NPL > 5%'}</p><table className="terminal-table"><thead><tr><th>{words(lang,'Показатель','Ko‘rsatkich','Metric')}</th><th>{row.ticker}</th><th>{words(lang,'Сектор','Sektor','Sector')}</th></tr></thead><tbody>{Object.entries(row).filter(([key])=>CBU_LABELS[key]).map(([key,value])=><tr key={key}><th>{lang==='ru'?CBU_LABELS[key]:key.replaceAll('_',' ')}</th><td>{fmt(value,lang)}</td><td>{fmt(sector?.[kind]?.[key],lang)}</td></tr>)}</tbody></table></div>)}
  </section>;
}
export function DividendsScreen({ticker,form="NSBU",scope="separate",lang}) {
  const {data,error}=useScreenData(`/api/terminal/issuer/${encodeURIComponent(ticker)}/analytics?form=${form}&scope=${scope}`,{ticker,form,func:'DVD'});
  return <><section className="terminal-dividend-comparison"><h2 className="terminal-screen-title">{functionLabel("DVD",lang)}</h2><State data={data} error={error} lang={lang}>
    <p>{words(lang,'Депозиты в UZS · ЦБ','UZS depozitlari · MB','UZS deposits · CBU')}: {fmt(data?.deposit?.value,lang)}% · {data?.deposit?.period||'—'} {data?.deposit?.source_url&&<a href={safeHref(data.deposit.source_url)} target="_blank" rel="noreferrer">CBU ↗</a>}</p>
    <table className="terminal-table"><thead><tr><th>{words(lang,'Показатель','Ko‘rsatkich','Metric')}</th><th>%</th><th>{words(lang,'Разница с депозитом, п.п.','Depozitdan farq, f.p.','Spread to deposits, pp')}</th></tr></thead><tbody>{[['dy',words(lang,'Последний дивиденд / цена','Oxirgi dividend / narx','Latest dividend / price')],['ep','E/P']].map(([key,name])=>{const v=data?.snapshot?.[key],rate=data?.deposit?.value;return <tr key={key}><th>{name}</th><td>{fmt(v,lang)}</td><td>{fmt(v!=null&&rate!=null?v-rate:null,lang)}</td></tr>;})}</tbody></table>
    <p className="muted">{words(lang,'Дивидендное решение за последние 366 дней; годовая прибыль / текущая капитализация. Даты оснований различаются.','Oxirgi 366 kundagi dividend qarori; yillik foyda / joriy kapitalizatsiya.','Dividend decision within 366 days; annual profit / current capitalisation. Observation dates differ.')} {data?.dividend?.decision?.decision_date} · {data?.snapshot?.period} · {data?.snapshot?.market_date}</p>
  </State></section><IssuerDividends ticker={ticker} lang={lang} lastPrice={data?.snapshot?.price}/></>;
}
