import React from 'react';
import {formatChangePercent, formatMarketNumber} from '../../shared/format.jsx';
import {roundedDisplayValue} from '../../lib/format.js';
import {linePath, periodPoints} from '../../lib/priceLine.js';
import {marketTone} from '../../lib/marketData.js';
import {dayMonth} from '../../lib/dayMonth.js';

const WIDTH = 400, HEIGHT = 150;

/** The closes of one period as a drawn line; the pointer reads a day off it. */
export function SecurityChart({ticker, points, period, anchor, change, lang, copy}) {
  const [at, setAt] = React.useState(null);
  const shown = React.useMemo(() => periodPoints(points, period, anchor), [points, period, anchor]);
  React.useEffect(() => setAt(null), [period, ticker]);
  const path = linePath(shown.map(point => point.close), WIDTH, HEIGHT, 8);
  if (!path) return <p className="security-chart-empty" role="status">{copy.noTrades}</p>;
  const move = change ?? (shown.at(-1).close / shown[0].close - 1) * 100;
  const point = at === null ? null : shown[Math.min(at, shown.length - 1)];
  const read = event => {
    const box = event.currentTarget.getBoundingClientRect();
    setAt(Math.max(0, Math.min(shown.length - 1, roundedDisplayValue((event.clientX - box.left) / box.width * (shown.length - 1)))));
  };
  const day = date => dayMonth(date, lang, {year: true}).replace(/\s*г\.$/, '');
  return <figure className={`security-chart tone-${marketTone(move)}`}>
    <figcaption>{point ? <><b>{formatMarketNumber(point.close, lang)}</b> <time dateTime={point.date}>{day(point.date)}</time></>
      : <><b>{formatChangePercent(move, lang)}</b> <time dateTime={shown[0].date}>{day(shown[0].date)}</time> — <time dateTime={shown.at(-1).date}>{day(shown.at(-1).date)}</time></>}</figcaption>
    <div className="security-chart-plot" onPointerMove={read} onPointerLeave={() => setAt(null)}>
      {/* The key draws the line anew for another share or period. */}
      <svg key={`${ticker}${period}`} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={copy.chart(ticker, shown[0].date, shown.at(-1).date)}>
        <path className="security-chart-area" d={`${path}V${HEIGHT}H0Z`} />
        <path className="security-chart-line" d={path} />
      </svg>
      {point && <i aria-hidden="true" style={{left: `${Math.min(at, shown.length - 1) / (shown.length - 1) * 100}%`}} />}
    </div>
  </figure>;
}
