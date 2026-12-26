import React from 'react';
import OtherFilingValue from '../../../shared/OtherFilingValue.jsx';
import {localizedPath} from '../../../lib/languagePath.js';
import {words} from '../../../shared/TerminalTables.jsx';
import {displayReportRatio,reportRatioReason,reportRatioUnit,withoutForecast} from '../../../lib/reportRatioDisplay.js';
import {financialColumnQualityReason} from '../../company/index.js';
import {reportScopeLabel} from '../../../lib/reportingLabels.js';
import {useScreenData} from './TerminalPanels.jsx';

export function FilingScreener({lang, onClose}) {
  const [search, setSearch] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [scope, setScope] = React.useState('separate');
  const [offset, setOffset] = React.useState(0);
  const limit = 10;
  const params = new URLSearchParams({scope, search:query, offset, limit});
  const {data, error} = useScreenData('/api/terminal/filing-metrics?' + params, {func:'EQS',form:'NSBU'});
  const columns = [
    ['eps_basic','EPS'], ['issuer_pe_ttm',words(lang,'P/E TTM эмитента · ×','Emitent P/E TTM · ×','Issuer P/E TTM · ×')],
    ['eps_closing_estimate',words(lang,'EPS прибл. · UZS','Taxminiy EPS · UZS','Estimated EPS · UZS')],
    ['pe_annualized',words(lang,'P/E по годовому темпу · ×','Yillik sur’at P/E · ×','P/E at annual pace · ×')],
    ['forward_pe_fy1',words(lang,'Forward P/E FY1 · ×','Forward P/E FY1 · ×','Forward P/E FY1 · ×')],
    ['book_value_per_share','BVPS · UZS'], ['price_to_book','P/BV · ×'],
    ...(scope === 'separate' ? [['issuer_price_to_book',words(lang,'P/B эмитента · ×','Emitent P/B · ×','Issuer P/B · ×')]] : []),
    ['ebit',words(lang,'EBIT · тыс. UZS','EBIT · ming UZS','EBIT · thousand UZS')],
    ['roce','ROCE · %'],
  ].filter(([k])=>k !== 'pe_annualized' || (data?.rows||[]).some(row=>row.metrics?.[k]))
    .filter(([k])=>!k.startsWith('forward_pe_') || (data?.rows||[]).some(row=>row.metrics?.[k] && !withoutForecast({...row.metrics[k],metric_code:k})));
  const format = new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'ru-RU', {maximumFractionDigits:2});
  return <section className="panel terminal-market-screen" data-terminal-standard="NSBU" data-terminal-scope={scope} data-terminal-function="EQS" data-terminal-ticker="market">
    <header className="terminal-section-head"><h2>EPS · P/E · P/BV · EBIT · ROCE</h2><button className="ghost-btn" onClick={onClose}>{words(lang,'Все показатели','Barcha ko‘rsatkichlar','All indicators')}</button></header>
    <form className="terminal-controls" onSubmit={e=>{e.preventDefault();setOffset(0);setQuery(search.trim());}}>
      <input type="search" aria-label={words(lang,'Компания или тикер','Kompaniya yoki tiker','Company or ticker')} value={search} onChange={e=>setSearch(e.target.value)} />
      <button className="ghost-btn" type="submit">{words(lang,'Найти','Qidirish','Search')}</button>
      <select aria-label={words(lang,'Периметр','Qamrov','Scope')} value={scope} onChange={e=>{setOffset(0);setScope(e.target.value);}}>
        {['separate','consolidated'].map(s=><option key={s} value={s}>{reportScopeLabel(s,lang)}</option>)}
      </select>
    </form>
    {error ? <p role="alert">{words(lang,'Не удалось загрузить отчёты','Hisobotlar yuklanmadi','Could not load filings')}</p> : !data ? <p role="status">{words(lang,'Загрузка…','Yuklanmoqda…','Loading…')}</p> :
      <><div className="terminal-table-wrap"><table className="terminal-table"><thead><tr>
        <th>{words(lang,'Тикер','Tiker','Ticker')}</th><th>{words(lang,'Период','Davr','Period')}</th>{columns.map(([k,l])=><th key={k}>{l}</th>)}
      </tr></thead><tbody>{(data.rows||[]).map(row=><tr key={row.ticker}>
        <th><a href={localizedPath('/catalog?' + new URLSearchParams({t:row.ticker,f:'RAT',filingScope:scope}),lang)}>{row.ticker}</a></th><td>{row.period||'—'}</td>
        {columns.map(([k])=>{const r=displayReportRatio(row.metrics?.[k],lang);const reason=r?.reason_code
          ? k === 'roce' ? financialColumnQualityReason(r.reason_code,(...labels)=>words(lang,...labels)) : reportRatioReason(r,lang) : '';
          const quoteDates = [r?.first_quote_date, r?.market_as_of].filter(Boolean);
          const quoteLabel = r?.quoteLabel || (quoteDates.length ? words(lang,'Котировка','Kotirovka','Quote') + ' ' + [...new Set(quoteDates)].join(' – ') : '');
          const exportValue = r?.datedExport ?? (r?.value != null ? [r.raw_result ?? r.value, quoteLabel].filter(v=>v !== '').join(' ') : undefined);
          const valueUnit = k === 'eps_basic' && r?.value != null ? reportRatioUnit(r.unit,lang) : '';
          return <td key={k} title={reason || r?.market_as_of} data-export-value={r?.value == null ? r?.other_filing ? undefined : reason || '—' : exportValue+valueUnit}>
            {r?.other_filing && r.value == null ? <OtherFilingValue filing={r.other_filing} lang={lang}/> : r?.value == null ? '—' : format.format(r.value)+valueUnit}{r?.quality === 'warn' && <span aria-label={reason}> ⚠</span>}
            {r?.value != null && r?.calculation_status === 'approximate' && <div className="muted">{words(lang,'Приближённо','Taxminiy','Approximate')}{r.annualization_factor ? ' · × ' + r.annualization_factor : ''}</div>}
            {r?.asOfLabel && <div className="muted">{r.asOfLabel}</div>}
            {quoteLabel && <div className="muted">{quoteLabel}</div>}
          </td>;})}
      </tr>)}</tbody></table></div>
      <div className="terminal-controls"><button className="ghost-btn" disabled={!offset} onClick={()=>setOffset(offset-limit)}>←</button>
        <span>{data.total ? Math.min(offset+1,data.total) : 0}–{offset+data.rows.length} / {data.total??data.rows.length}</span>
        <button className="ghost-btn" disabled={offset+limit >= (data.total??data.rows.length)} onClick={()=>setOffset(offset+limit)}>→</button></div></>}
  </section>;
}
