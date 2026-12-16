import React from 'react';
import {periodEnd} from '../lib/terminalCurrency.js';
import {num} from '../lib/format.js';
import './exchangeRateHistory.css';

// Uses the same period-end observations as the financial conversion. Missing
// observations break the line; no interpolation or current-rate substitution.
export function ExchangeRateHistory({periods, rates, loading, lang}) {
  const t=(ru,uz,en)=>lang==='uz'?uz:lang==='en'?en:ru;
  const host=React.useRef(null);
  const [width,setWidth]=React.useState(600);
  const [selected,setSelected]=React.useState(null);
  React.useEffect(()=>{
    const observer=new ResizeObserver(entries=>{
      const size=entries[0]?.contentRect.width;
      if(size>0)setWidth(size);
    });
    observer.observe(host.current);
    return()=>observer.disconnect();
  },[]);
  const points=[...new Set(periods)].map(period=>{
    const end=periodEnd(period), rate=rates[period];
    return {period,end,time:Date.parse(end),effective:rate?.effective_date,
      value:Number.isFinite(rate?.per_unit)&&rate.per_unit>0&&rate.effective_date<=end?rate.per_unit:null};
  }).filter(point=>point.end).sort((a,b)=>a.time-b.time);
  const available=points.filter(point=>point.value!==null);
  const reading=available.find(point=>point.period===selected)||available.at(-1);
  const missing=t('Курс отсутствует — суммы скрыты','Kurs yo‘q — summalar yashirildi','Rate missing — amounts unavailable');
  const title=t('Курс USD/UZS по отчётным периодам','Hisobot davrlari bo‘yicha USD/UZS kursi','USD/UZS rate by reporting period');
  const low=Math.min(...available.map(point=>point.value)), high=Math.max(...available.map(point=>point.value));
  const padding=(high-low)*.15||high*.05||1, min=low-padding, max=high+padding;
  const left=62,right=width-24,top=16,bottom=154;
  const span=points.at(-1)?.time-points[0]?.time;
  const x=point=>span?left+(point.time-points[0].time)/span*(right-left):(left+right)/2;
  const y=value=>top+(max-value)/(max-min)*(bottom-top);
  const segments=[];
  let segment=[];
  for(const point of points){
    if(point.value===null){if(segment.length)segments.push(segment);segment=[];}
    else segment.push(point);
  }
  if(segment.length)segments.push(segment);
  const labelStep=Math.max(1,Math.ceil(points.length/Math.max(2,Math.floor((right-left)/68))));
  const describe=point=>`${point.end} · ${num(point.value,lang)} UZS · ${t('Курс от','Kurs sanasi','Rate dated')} ${point.effective}`;
  return <details className="terminal-fx-rates fx-history" ref={host}>
    <summary>{t('Курсы пересчёта · ЦБ','Qayta hisoblash kurslari · MB','Conversion rates · CBU')}</summary>
    <div className="fx-history-body">
      {loading?<p role="status">{t('Загрузка курсов…','Kurslar yuklanmoqda…','Loading rates…')}</p>:<>
        {available.length>0?<>
          <div className="fx-history-heading"><span>USD / UZS</span><span>{t('На конец периода','Davr oxirida','At period end')}</span></div>
          <svg viewBox={`0 0 ${width} 188`} role="img" aria-label={title} className="fx-history-chart">
            <title>{title}</title>
            {[min,(min+max)/2,max].map(value=><g key={value}>
              <line x1={left} x2={right} y1={y(value)} y2={y(value)} className="fx-history-grid"/>
              <text x={left-10} y={y(value)+4} textAnchor="end">{num(value,lang,0)}</text>
            </g>)}
            {segments.filter(part=>part.length>1).map(part=><polyline key={part[0].period} points={part.map(point=>`${x(point)},${y(point.value)}`).join(' ')} className="fx-history-line"/>)}
            {points.map((point,i)=><g key={point.period}>
              {(i===0||i===points.length-1||(i%labelStep===0&&i<points.length-labelStep))&&<text x={x(point)} y="180" textAnchor="middle">{point.period}</text>}
              {point.value!==null&&<circle cx={x(point)} cy={y(point.value)} r="5" tabIndex="0" data-period={point.period}
                aria-label={describe(point)} className={point.period===reading?.period?'is-active':''}
                onFocus={()=>setSelected(point.period)} onPointerEnter={()=>setSelected(point.period)} onClick={()=>setSelected(point.period)}>
                <title>{describe(point)}</title>
              </circle>}
            </g>)}
          </svg>
          <p className="fx-history-reading" aria-live="polite">{reading&&describe(reading)}</p>
        </>:<p>{t('Нет доступных курсов','Kurslar mavjud emas','No rates available')}</p>}
        {points.some(point=>point.value===null)&&<p className="fx-history-missing">{missing}</p>}
        <div className="fx-history-table"><table data-own-export="true">
          <thead><tr><th>{t('Период','Davr','Period')}</th><th>{t('Курс USD/UZS','USD/UZS kursi','USD/UZS rate')}</th></tr></thead>
          <tbody>{points.map(point=><tr key={point.period} data-fx-export={`${point.period} · ${point.end} · ${point.value===null?missing:`1 USD = ${point.value} UZS (${point.effective})`}`}>
            <th scope="row">{point.end}</th><td>{num(point.value,lang)}</td>
          </tr>)}</tbody>
        </table></div>
      </>}
    </div>
  </details>;
}
