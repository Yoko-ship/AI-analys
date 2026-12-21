import React from 'react';
import {createPortal} from 'react-dom';
import {formatChangePercent, formatCompactNumber, formatMarketNumber} from '../../shared/format.jsx';
import {marketDisplayPrice} from '../../shared/marketModel.jsx';
import {threadColor, threadInk} from '../../lib/marketSession.js';
import {sessionCopy} from './marketSessionCopy.js';

const rgb = channels => `rgb(${channels.join(',')})`;
const TIP_WIDTH = 220;

/** «Ткань рынка»: one thread per traded security, √turnover wide, coloured by its move. */
export const SessionCloth = React.memo(function SessionCloth({lang, securities, picked, onPick}) {
  const copy = sessionCopy(lang);
  const weave = React.useRef(null);
  const [tip, setTip] = React.useState(null);
  const [current, setCurrent] = React.useState(null);
  const hide = () => setTip(null);
  // The tooltip is fixed to the screen, so it must not outlive the place it points at.
  React.useEffect(() => {
    if (!tip) return undefined;
    window.addEventListener('scroll', hide, {passive: true});
    return () => window.removeEventListener('scroll', hide);
  }, [tip]);
  const threads = React.useMemo(() => securities.map(({ticker, change, turnover}) => {
    const color = threadColor(change);
    const move = change === null ? copy.unknown : formatChangePercent(change, lang);
    return {ticker, label: turnover === null ? `${ticker}, ${move}` : `${ticker}, ${move}, ${copy.turnover} ${formatCompactNumber(turnover, lang)} ${copy.sum}`,
      style: {flexGrow: Math.max(1, Math.sqrt(turnover ?? 0)), backgroundColor: rgb(color), color: rgb(threadInk(color))}};
  }), [securities, lang, copy]);
  // One Tab stop for the whole cloth; the arrows walk along it.
  const stop = securities.some(({ticker}) => ticker === current) ? current : securities[0]?.ticker;

  const point = event => {
    // A finger keeps its events on the thread it landed on, so ask what is under it now.
    const ticker = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('.market-session-thread')?.dataset.ticker;
    setTip(ticker ? {ticker, x: event.clientX + 14, y: event.clientY + 18} : null);
  };
  const focusThread = event => {
    const {ticker} = event.currentTarget.dataset;
    setCurrent(ticker);
    if (!event.currentTarget.matches(':focus-visible')) return;
    const box = event.currentTarget.getBoundingClientRect();
    setTip({ticker, x: box.left, y: box.bottom + 8});
  };
  const onKeyDown = event => {
    const all = [...weave.current.children], at = all.indexOf(event.target);
    const to = {ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1}[event.key];
    if (to === undefined) return;
    event.preventDefault();
    all[Math.max(0, Math.min(all.length - 1, to))].focus();
  };
  const told = tip && securities.find(({ticker}) => ticker === tip.ticker);

  return <div className="market-session-cloth">
    <div className="market-session-cloth-head"><h2>{copy.cloth}</h2><p>{securities.some(({turnover}) => turnover === null) ? copy.legendLive : copy.legend}</p></div>
    <div ref={weave} className="market-session-weave" role="group" aria-label={copy.threads} onKeyDown={onKeyDown}
      onPointerDown={point} onPointerMove={point} onPointerLeave={hide} onPointerCancel={hide} onBlur={hide}>
      {threads.map(({ticker, label, style}) => <button key={ticker} type="button" className="market-session-thread" data-ticker={ticker} style={style}
        aria-label={label} aria-pressed={ticker === picked} tabIndex={ticker === stop ? 0 : -1} onFocus={focusThread}
        onClick={() => { hide(); onPick(ticker); }}><span aria-hidden="true">{ticker}</span></button>)}
    </div>
    <div className="market-session-axis" aria-hidden="true"><span className="down"><b>←</b> {copy.falling}</span><span className="up">{copy.rising} <b>→</b></span></div>
    {told && createPortal(<div className="market-session-tip" role="tooltip"
      style={{left: Math.max(8, Math.min(tip.x, window.innerWidth - TIP_WIDTH - 8)), top: tip.y, maxWidth: TIP_WIDTH}}>
      <b>{told.ticker}</b>
      <p>{told.name}</p>
      <dl>
        <div><dt>{copy.change}</dt><dd className={`tone-${told.tone}`}>{told.change === null ? copy.unknown : formatChangePercent(told.change, lang)}</dd></div>
        <div><dt>{copy.price}</dt><dd>{formatMarketNumber(marketDisplayPrice(told.row), lang)}</dd></div>
        {told.turnover !== null && <div><dt>{copy.turnover}</dt><dd>{formatCompactNumber(told.turnover, lang)} {copy.sum}</dd></div>}
      </dl>
    </div>, document.body)}
  </div>;
});
