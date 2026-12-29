import {markedDisplay,periodQuarter,rowMetric} from '../../../lib/metricMarks.js';
import React from 'react';
import { profitSparkline } from '../../../lib/terminalWorkspace.js';
import { words } from '../../../shared/TerminalTables.jsx';
import './issuerMonitor.css';

const metrics = {
  roe: ['ROE','По ROE','ROE bo‘yicha','By ROE'],
  dy: ['DVD','По дивидендам','Dividend bo‘yicha','By dividend yield'],
  cg5: ['CAGR 5Y','По росту прибыли','Foyda o‘sishi bo‘yicha','By profit growth'],
};
const kinds = {
  bank: ['Банк','Bank','Bank'],
  industry: ['Компания','Kompaniya','Company'],
  financial: ['Финкомпания','Moliya kompaniyasi','Financial company'],
  insurance: ['Страхование','Sug‘urta','Insurer'],
  leasing: ['Лизинг','Lizing','Leasing'],
  fund: ['Фонд','Fond','Fund'],
};

export function MonitorControls({lang, metric, setMetric, kind, setKind, kindOptions}) {
  const t=(...labels)=>words(lang,...labels);
  return <>
    <div className="monitor-switches">
      <div role="group" aria-label={t('Тип эмитента','Emitent turi','Issuer type')}>
        {[[ '',t('Все','Barchasi','All')],...kindOptions].map(([key,label])=>
          <button type="button" key={key} aria-pressed={key===kind} onClick={()=>setKind(key)}>{label}</button>)}
      </div>
      <div role="group" aria-label={t('Показатель','Ko‘rsatkich','Metric')}>
        {Object.entries(metrics).map(([key,[, ...labels]])=>
          <button type="button" key={key} aria-pressed={key===metric} onClick={()=>setMetric(key)}>{t(...labels)}</button>)}
      </div>
    </div>
    <div className="monitor-key">
      <span className="monitor-chart-key">{t('Линия — годовая чистая прибыль','Chiziq — yillik sof foyda','Line shows annual net profit')}</span>
      <span data-band="high">≥ 10%</span><span data-band="middle">0–&lt;10%</span><span data-band="low">&lt; 0%</span>
      <span data-band="neutral">{metric==='roe'
        ? t('Нет данных / средний капитал ≤ 0','Ma’lumot yo‘q / o‘rtacha kapital ≤ 0','Missing / average equity ≤ 0')
        : t('Нет данных','Ma’lumot yo‘q','Missing')}</span>
    </div>
    {metric==='dy'&&<p className="monitor-definition">{t('DVD — последнее положительное дивидендное решение за 366 дней / текущая цена.','DVD — oxirgi 366 kundagi so‘nggi ijobiy dividend qarori / joriy narx.','DVD uses the latest positive dividend decision in 366 days divided by the current price.')}</p>}
  </>;
}

function ProfitSparkline({values,lang}) {
  const chart=profitSparkline(values||{});
  if(!chart.segments.length)return null;
  const title=words(lang,'Чистая прибыль, UZS','Sof foyda, UZS','Net profit, UZS');
  const label=chart.first===chart.last ? title+' · '+chart.first : title+' · '+chart.first+'–'+chart.last;
  return <svg viewBox="0 0 100 36" preserveAspectRatio="none" role="img" aria-label={label}>
    <title>{label}</title>
    {chart.segments.map((points,i)=><g key={i}>
      {points.length>1&&<polyline points={points.map(p=>p.x+','+p.y).join(' ')} />}
      {points.map(p=><circle key={p.x} cx={p.x} cy={p.y} r="1.15"/>)}
    </g>)}
  </svg>;
}

export function IssuerTiles({rows,metric,lang,fmt,onOpen}) {
  return <div className="terminal-monitor">{rows.map(row=>{
    const own=rowMetric(row,metric),marked=row.marks?.[metric]?markedDisplay(own,2,'%',lang):null;
    const value=row[metric];
    const qualified=metric==='roe' && row.negativeAverageEquity;
    const band=qualified || value==null ? 'neutral' : value<0 ? 'low' : value>=10 ? 'high' : 'middle';
    return <button type="button" key={row.ticker} className="terminal-monitor-tile" data-band={band}
      title={row.name} onClick={()=>onOpen(row.ticker)}>
      <span className="monitor-tile-head"><strong>{row.ticker}</strong>
        <span>{kinds[row.kind] ? words(lang,...kinds[row.kind]) : row.kind}</span></span>
      <span className="monitor-issuer-name">{row.name}</span>
      <b className={marked?.missing?'is-words':undefined}>{marked?marked.text:<>{fmt(value,lang)}{value!=null&&'%'}</>}</b>
      {marked?.note&&<small className="monitor-basis">{marked.note}</small>}
      <span className="monitor-context">{metrics[metric][0]} · P/B {row.marks?.pb?markedDisplay(rowMetric(row,'pb'),2,'',lang).text:fmt(row.pb,lang)}</span>
      <small>{row.unified&&metric==='roe'?periodQuarter(row.unified.base,lang)||'—':row.period||'—'} · {row.standard}</small>
      {qualified&&<small className="monitor-basis">{words(lang,'Отрицательный средний капитал','O‘rtacha kapital manfiy','Negative average equity')}</small>}
      <span className="monitor-trend"><ProfitSparkline values={row.profit_history} lang={lang}/></span>
    </button>;
  })}</div>;
}
