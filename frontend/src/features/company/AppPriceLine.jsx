// The price line in the mobile app's company header: closes only, nine periods,
// a finger reads a day. Candles, drawings and comparison are on «История цен».
import React from "react";
import { chartTick } from "../../lib/dayMonth.js";
import { countedFrom, inPeriod, isoDay, periodCutoff } from "../../lib/periods.js";
import { formatMarketNumber } from "../../shared/format.jsx";
import { priceTicks } from "./priceTicks.js";

const say = (lang, ru, uz, en) => (lang === "en" ? en : lang === "uz" ? uz : ru);
const PERIODS = [["1w", "1Н", "1H", "1W"], ["1m", "1М", "1O", "1M"], ["3m", "3М", "3O", "3M"], ["6m", "6М", "6O", "6M"], ["ytd", "YTD", "YTD", "YTD"],
  ["1y", "1Г", "1Y", "1Y"], ["3y", "3Г", "3Y", "3Y"], ["5y", "5Л", "5Y", "5Y"], ["max", "Макс", "Maks", "Max"]];
const H = 208, TOP = 14, FOOT = 172, AXIS = 52;

export function AppPriceLine({ candles, asOf, loading, failed, onRetry, lang, onRead }) {
  const [period, setPeriod] = React.useState("1y");
  const [at, setAt] = React.useState(null);
  const [width, setWidth] = React.useState(360);
  const box = React.useRef(null);
  React.useLayoutEffect(() => {
    const observer = new ResizeObserver(() => setWidth(box.current?.clientWidth || 360));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  const points = React.useMemo(() => {
    const end = countedFrom(asOf, candles) || isoDay(candles.at(-1)?.date);
    return period === "max" ? candles : inPeriod(candles, periodCutoff(period, end), end);
  }, [candles, asOf, period]);
  const read = (index) => { setAt(index); onRead(index == null ? null : points[index]); };
  const choose = (key) => { read(null); setPeriod(key); };

  const right = width - AXIS, last = points.length - 1;
  const closes = points.map((point) => point.close);
  const low = Math.min(...closes), high = Math.max(...closes), pad = (high - low) * 0.06 || high * 0.02;
  const y = (value) => FOOT - ((value - low + pad) / (high - low + 2 * pad)) * (FOOT - TOP);
  const x = (index) => (index / Math.max(1, last)) * right;
  const drawn = points.length > 1;
  const line = drawn ? `M${points.map((point, i) => `${x(i).toFixed(1)} ${y(point.close).toFixed(1)}`).join("L")}` : "";
  const days = drawn ? (new Date(isoDay(points[last].date)) - new Date(isoDay(points[0].date))) / 864e5 : 0;
  const kind = days > 1100 ? "year" : days > 100 ? "month" : "day";
  const dates = drawn ? [...new Set([0.1, 0.37, 0.64, 0.9].map((share) => Math.floor(share * last)))]
    .map((index) => ({ index, text: chartTick(new Date(`${isoDay(points[index].date)}T00:00:00Z`), lang, kind) }))
    .filter((tick, i, all) => !i || tick.text !== all[i - 1].text) : [];
  const move = (event) => {
    if (!drawn) return;
    const { left } = event.currentTarget.getBoundingClientRect();
    read(Math.max(0, Math.min(last, Math.floor(((event.clientX - left) / right) * last + 0.5))));
  };
  const mark = at ?? last;
  return (
    <div className="app-line" ref={box}>
      {drawn ? (
        <svg role="img" width={width} height={H} viewBox={`0 0 ${width} ${H}`} data-from={isoDay(points[0].date)} data-to={isoDay(points[last].date)}
          onPointerDown={move} onPointerMove={move} onPointerLeave={() => read(null)} onPointerUp={(event) => { if (event.pointerType !== "mouse") read(null); }} onPointerCancel={() => read(null)}
          aria-label={say(lang, `Цена закрытия: от ${formatMarketNumber(closes[0], lang)} до ${formatMarketNumber(closes[last], lang)} сум`,
            `Yopilish narxi: ${formatMarketNumber(closes[0], lang)} dan ${formatMarketNumber(closes[last], lang)} so‘mgacha`,
            `Closing price: from ${formatMarketNumber(closes[0], lang)} to ${formatMarketNumber(closes[last], lang)} UZS`)}>
          {priceTicks(low, high).map((tick) => <g key={tick}><path className="app-line-grid" d={`M0 ${y(tick).toFixed(1)}H${right}`} /><text x={width - 8} y={y(tick) + 4} textAnchor="end">{formatMarketNumber(tick, lang)}</text></g>)}
          {dates.map(({ index, text }) => <text key={index} x={x(index)} y={196} textAnchor="middle">{text}</text>)}
          <path className="app-line-fill" d={`${line}V${FOOT}H0Z`} />
          <path className="app-line-path" d={line} />
          {at != null && <path className="app-line-cursor" d={`M${x(at)} ${TOP}V${FOOT}`} />}
          <circle className="app-line-dot" cx={x(mark)} cy={y(points[mark].close)} r="6.5" />
        </svg>
      ) : (
        <div className="app-line-empty" style={{ height: H }}>
          {loading ? say(lang, "Загрузка…", "Yuklanmoqda…", "Loading…")
            : failed ? <button type="button" onClick={onRetry}>{say(lang, "Не удалось загрузить цены. Повторить", "Narxlar yuklanmadi. Qayta urinish", "Prices did not load. Retry")}</button>
              : say(lang, "За этот период недостаточно сделок", "Bu davrda bitimlar yetarli emas", "Too few trades in this period")}
        </div>
      )}
      <div className="app-line-periods" role="group" aria-label={say(lang, "Период графика", "Grafik davri", "Chart period")}>
        {PERIODS.map(([key, ...names]) => <button key={key} type="button" aria-pressed={period === key} onClick={() => choose(key)}><span>{say(lang, ...names)}</span></button>)}
      </div>
    </div>
  );
}
