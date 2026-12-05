import {aggregateCompanyPricePoints} from '../../charts/aggregatePricePoints.js';
import {heikinAshi, isoDay, ohlcOk, toTime} from '../../charts/lwCore.js';
import {sma} from '../../lib/indicators.js';
import {formatMarketNumber} from '../../shared/format.jsx';
import {sectorChangeClass} from './sectorPerformance.js';

export const chartStyles = {
  candle:['Свечи','Shamlar','Candle'],
  line:['Цены закрытия','Yopilish narxlari','Line'],
  ohlc:['OHLC','OHLC','OHLC'],
  hollow:['Полые свечи','Bo‘sh shamlar','Hollow Candle'],
  heikin:['Heikin Ashi','Heikin Ashi','Heikin Ashi'],
};
export const chartIntervals = {
  hour:['Внутри дня','Kun ichida','Intraday'],
  D:['День','Kun','Daily'],
  W:['Неделя','Hafta','Weekly'],
  M:['Месяц','Oy','Monthly'],
};
const averageLengths = [20,50,200];

// Least-squares trend of observed closes over elapsed time in the visible window.
function fittedTrend(points) {
  if (points.length < 3) return [];
  const first = points[0].time;
  const last = points.at(-1).time;
  if (last <= first) return [];
  const fraction = p => (p.time-first)/(last-first);
  const meanX = points.reduce((sum,p) => sum+fraction(p),0)/points.length;
  const meanY = points.reduce((sum,p) => sum+p.close,0)/points.length;
  let covariance = 0;
  let variance = 0;
  for (const p of points) {
    const dx = fraction(p)-meanX;
    covariance += dx*(p.close-meanY);
    variance += dx*dx;
  }
  const slope = covariance/variance;
  return [{time:first, value:meanY-meanX*slope}, {time:last, value:meanY+(1-meanX)*slope}];
}

export function prepareSectorPlot(points, endDay, interval, style) {
  const hourly = interval === 'hour';
  const dayStart = Date.parse(endDay);
  const startDate = new Date(dayStart);
  if (!hourly) startDate.setUTCMonth(startDate.getUTCMonth()-6);
  const start = startDate.getTime();
  const end = dayStart + (hourly ? 86400000-1 : 0);
  const history = (points || []).map(([stamp, close, turnover, open, high, low, volume]) => {
    const date = hourly ? stamp : isoDay(stamp);
    return {date, time:toTime(date)*1000, close, turnover, open, high, low, volume};
  }).filter(p => p.close > 0 && p.time <= end);
  const visible = history.filter(p => p.time >= start);
  const candles = style !== 'line';
  const source = candles ? visible.flatMap(p => {
    if (!(p.turnover > 0 || p.volume > 0)) return [];
    if (ohlcOk(p)) return [p];
    // Some exchange highs/lows are stored as float32 alongside decimal opens/closes.
    // Extend a bound only when the two prices coincide at that precision.
    const top = Math.max(p.open, p.close), bottom = Math.min(p.open, p.close);
    const bar = {...p,
      high: Math.fround(p.high) === Math.fround(top) ? Math.max(p.high, top) : p.high,
      low: Math.fround(p.low) === Math.fround(bottom) ? Math.min(p.low, bottom) : p.low,
    };
    return ohlcOk(bar) ? [bar] : [];
  }) : visible;
  const bars = (interval === 'W' || interval === 'M' ? aggregateCompanyPricePoints(source,interval) : source)
    .map(p => ({...p, time:toTime(p.date)*1000}));
  if (!bars.length || (!candles && bars.length < 2)) return null;
  // A session can report traded shares even when its OHLC range is incomplete.
  const quantities = visible.filter(p => Number.isFinite(p.volume) && p.volume > 0);
  const volumes = interval === 'W' || interval === 'M' ? aggregateCompanyPricePoints(quantities,interval) : quantities;
  return {start, end, history, bars, candles, volumes};
}

export function SectorPricePlot({plot, interval, style, technical, lang, t}) {
  const {start, end, history, bars, candles, volumes} = plot;
  const hourly = interval === 'hour';

  const drawn = style === 'heikin' ? heikinAshi(bars) : bars;
  const averages = [];
  if (technical) {
    const closes = history.map(p => p.close);
    const index = new Map(history.map((p,i) => [p.date,i]));
    for (const n of averageLengths) {
      const values = sma(closes,n);
      const line = bars.map(p => ({time:p.time, value:values[index.get(p.date)]})).filter(p => Number.isFinite(p.value));
      if (line.length >= 2) averages.push({n,line});
    }
  }
  const trend = technical ? fittedTrend(bars) : [];
  const extra = [...averages.flatMap(a => a.line.map(p => p.value)), ...trend.map(p => p.value)];
  const min = Math.min(...drawn.map(p => candles ? p.low : p.close), ...extra);
  const max = Math.max(...drawn.map(p => candles ? p.high : p.close), ...extra);
  const x = time => 4 + (time-start)/(end-start)*292;
  const y = price => max === min ? 47 : 85-(price-min)/(max-min)*76;
  const coords = line => line.map(p => x(p.time)+','+y(p.value)).join(' ');
  const half = interval === 'W' ? 3 : interval === 'M' ? 7 : hourly ? 3 : 0.65;
  const logMaxVolume = Math.log1p(Math.max(0,...volumes.map(p => p.volume)));
  const shareCount = new Intl.NumberFormat(lang);
  const shareUnit = t('шт.', 'dona', 'shares');
  const axisLabel = time => new Intl.DateTimeFormat(lang, hourly
    ? {hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'UTC'}
    : {month:'short',timeZone:'UTC'}).format(time);
  const label = t(...chartStyles[style]);
  return <span className="sector-chart-history">
    {technical && <small className="sector-indicators">
      {averages.map(({n}) => <span key={n} className={'sma-'+n}>SMA {n}{hourly ? 'h' : 'd'}</span>)}
      {trend.length > 0 && <span className="sector-trend-key">{t('Линия тренда','Trend chizig‘i','Trend line')}</span>}
      {!averages.length && !trend.length && t('Мало данных для теханализа','Texnik tahlil uchun ma’lumot kam','Insufficient indicator history')}
    </small>}
    <span className="sector-chart-plot"><svg role="img" aria-label={label} viewBox="0 0 300 94" preserveAspectRatio="none">
      {[9,47,85].map(h => <line key={h} className="plot-grid" x1="0" x2="300" y1={h} y2={h}/>)}
      {candles ? drawn.map((p,index) => {
        const cx = x(p.time);
        const rising = p.close >= p.open;
        const up = style === 'hollow' && index ? p.close >= drawn[index-1].close : rising;
        return <g key={p.time} className={up ? 'plot-up' : 'plot-down'}>
          {style === 'ohlc' ? <path fill="none" d={`M${cx} ${y(p.high)}V${y(p.low)} M${cx-half*1.7} ${y(p.open)}H${cx} M${cx} ${y(p.close)}h${half*1.7}`}/> :
            <><line x1={cx} x2={cx} y1={y(p.high)} y2={y(p.low)}/>
              <rect x={cx-half} y={Math.min(y(p.open),y(p.close))} width={half*2} height={Math.max(1,Math.abs(y(p.open)-y(p.close)))}
                fill={style === 'hollow' && rising ? 'var(--panel)' : undefined}/></>}
        </g>;
      }) : <polyline className="plot-close" points={drawn.map(p => x(p.time)+','+y(p.close)).join(' ')}/>}
      {averages.map(({n,line}) => <polyline key={n} data-sma={n} className={'sector-overlay sma-'+n} points={coords(line)}/>)}
      {trend.length > 0 && <polyline data-trend="linear" className="sector-overlay sector-trend-key" points={coords(trend)}/>}
    </svg><small><span>{formatMarketNumber(max,lang)}</span><span>{formatMarketNumber(min,lang)}</span></small>
      {volumes.length > 0 && <>
        <svg className="sector-volume-plot" aria-hidden="true" viewBox="0 0 300 42" preserveAspectRatio="none">
          {volumes.map(p => {
            const height = 40 * Math.log1p(p.volume) / logMaxVolume;
            const direction = sectorChangeClass(p.open > 0 ? p.close - p.open : null);
            return <rect className={'plot-volume '+direction} key={p.date} x={x(toTime(p.date)*1000)-half} y={42-height} width={half*2} height={height}>
              <title>{p.date.replace('T',' ')} · {shareCount.format(p.volume)} {shareUnit}</title>
            </rect>;
          })}
        </svg>
        <span className="sector-volume-axis" title={t('Логарифмическая шкала объёма','Hajmning logarifmik shkalasi','Logarithmic volume scale')}>
          <span>{t('Объём, шт.','Hajm, dona','Vol., shares')}</span><span>{t('лог.','log.','log')}</span>
        </span>
      </>}
    </span>
    <span className="sector-chart-months" aria-hidden="true">{[start,(start+end)/2,end].map(time => <span key={time}>{axisLabel(time)}</span>)}</span>
  </span>;
}
