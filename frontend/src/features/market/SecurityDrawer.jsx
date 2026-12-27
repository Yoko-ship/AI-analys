import React from 'react';
import {createPortal} from 'react-dom';
import {CompanyLogo} from '../../shared/CompanyLogo.jsx';
import {MarketChangeBadge} from '../../shared/MarketChangeBadge.jsx';
import {marketDisplayPrice} from '../../shared/marketModel.jsx';
import {CHANGE_PERIODS, changePeriodLabel} from '../../shared/marketPeriods.jsx';
import {formatMarketNumber} from '../../shared/format.jsx';
import {still} from '../../shared/motion/arrival.js';
import {dayMonth} from '../../lib/dayMonth.js';
import {isoDay} from '../../lib/periods.js';
import {seriesPoints} from '../../lib/priceLine.js';
import {usePreviewResource} from './companyPreviewData.js';
import {SecurityChart} from './SecurityChart.jsx';
import {drawerCopy} from './securityDrawerCopy.js';
import './securityDrawer.css';

// The windows whose change the board itself counts (/api/market/changes).
const PERIODS = CHANGE_PERIODS.map(period => period.code).filter(code => code !== '1d' && code !== 'ytd');
// A little over a year of sessions: the longest period with the close it starts from.
const SESSIONS = 270;
/** The board's own columns, shown here with the board's own cells. */
export const DRAWER_FIGURES = ['mktCap', 'pe', 'pb', 'ps', 'roe', 'netMargin', 'volume', 'open', 'high', 'low'];

const Star = ({on}) => <svg viewBox="0 0 24 24" aria-hidden="true" className={on ? 'is-on' : undefined}><path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" /></svg>;
export const Bell = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9a6 6 0 0 1 12 0c0 6 3 7 3 7H3s3-1 3-7M10 20h4" /></svg>;
export const Plus = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;
const Arrow = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9" /></svg>;

/** «Карточка бумаги сбоку» (Б.7): slides in from the right and leaves the board in use. */
export function SecurityDrawer({row, security, lang, anchor, isFavorite, changeOver, CELL_OF, LABEL_OF,
  onToggleFavorite, onAlert, onTrade, onOpenCompany, onClose}) {
  const copy = drawerCopy(lang), ticker = row.ticker;
  const panel = React.useRef(null), heading = React.useRef(null), leaving = React.useRef(null);
  const [period, setPeriod] = React.useState('3m');
  const [attempt, setAttempt] = React.useState(0);
  const cache = React.useRef(new Map());
  const id = React.useId();
  const history = usePreviewResource(`/api/quotes/series?tickers=${encodeURIComponent(ticker)}&days=${SESSIONS}`, cache.current, attempt);
  const points = React.useMemo(() => seriesPoints(history.data?.series?.[ticker]), [history.data, ticker]);

  const close = React.useCallback(() => {
    const element = panel.current;
    if (!element || element.dataset.leaving) return;
    if (still()) { onClose(); return; }
    element.dataset.leaving = '';
    leaving.current = element.animate([{transform: 'none'}, {transform: 'translateX(105%)'}], {duration: 300, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both'});
    leaving.current.finished.then(onClose, () => {});
  }, [onClose]);

  // Esc closes the card only when nothing above it, such as a dialog, has taken the key.
  React.useEffect(() => {
    const onKey = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (event.target.closest?.('input, select, textarea') && !panel.current?.contains(event.target)) return;
      event.preventDefault();
      close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [close]);

  // The reader's place moves into the card, also when another row replaces its share.
  React.useEffect(() => {
    // Another row chosen while the card was leaving brings it back.
    leaving.current?.cancel();
    delete panel.current.dataset.leaving;
    heading.current?.focus({preventScroll: true});
    panel.current.scrollTo(0, 0);
  }, [ticker]);

  const move = row.latestTradeChange;
  const day = isoDay(move?.day || row.last_trade_date);
  return createPortal(<aside ref={panel} className="security-drawer" role="dialog" aria-modal="false" aria-labelledby={`${id}title`} data-ticker={ticker}>
    <header className="security-drawer-head">
      <CompanyLogo logo={security.logo_url} name="" ticker={ticker} />
      <div><h2 id={`${id}title`} ref={heading} tabIndex={-1} aria-label={copy.card(ticker)}>{ticker}</h2><p>{row.name || security.name || ''}</p></div>
      <button type="button" className="security-drawer-close" aria-label={copy.close} onClick={close}>✕</button>
    </header>
    <div className="security-drawer-price">
      <strong>{formatMarketNumber(marketDisplayPrice(row), lang)}</strong> <small>UZS</small>
      {move && <MarketChangeBadge percent={move.percent} value={move.value} language={lang} />}
      {day && <time dateTime={day}>{dayMonth(day, lang)}</time>}
    </div>
    {history.status === 'loading' ? <div className="security-chart-empty" role="status">{copy.loading}</div>
      : history.status === 'error' ? <div className="security-chart-empty" role="alert">{copy.failed} <button type="button" onClick={() => setAttempt(n => n + 1)}>{copy.retry}</button></div>
      : <SecurityChart ticker={ticker} points={points} period={period} anchor={anchor} lang={lang} copy={copy} change={changeOver(ticker, period)?.pct} />}
    <div className="security-drawer-periods" role="group" aria-label={copy.periods}>
      {PERIODS.map(code => <button type="button" key={code} aria-pressed={code === period} title={changePeriodLabel(code, lang, 'performance')} onClick={() => setPeriod(code)}>{changePeriodLabel(code, lang)}</button>)}
    </div>
    <div className="security-drawer-actions" data-uzt-skip>
      <button type="button" aria-pressed={isFavorite} onClick={() => onToggleFavorite(ticker, row.name)}><Star on={isFavorite} />{isFavorite ? copy.unfavorite : copy.favorite}</button>
      <button type="button" onClick={() => onAlert(ticker)}><Bell />{copy.alert}</button>
      <button type="button" onClick={() => onTrade(ticker)}><Plus />{copy.trade}</button>
      <button type="button" onClick={() => onOpenCompany(ticker)}><Arrow />{copy.open}</button>
    </div>
    <h3>{copy.figures}</h3>
    <dl className="security-drawer-figures">
      {DRAWER_FIGURES.map(key => {
        // The cell of the board itself, so a figure and its note cannot differ from the row's.
        const cell = CELL_OF[key](row).props;
        return <div key={key} title={cell.title}><dt>{copy.money[key] || LABEL_OF[key]}</dt><dd>{cell.children}</dd></div>;
      })}
    </dl>
  </aside>, document.body);
}
