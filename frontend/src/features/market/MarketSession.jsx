import React from 'react';
import {formatRatio} from '../../shared/format.jsx';
import {marketStampTitle} from '../../shared/marketModel.jsx';
import {mt} from '../../shared/marketCopy.jsx';
import {marketSession, sessionStamp} from '../../lib/marketSession.js';
import {sessionCopy} from './marketSessionCopy.js';
import {SessionSearch} from './SessionSearch.jsx';
import {SessionCloth} from './SessionCloth.jsx';
import './marketSession.css';

/** The head of the share board: its search, the latest session's totals and its threads.
 * It always tells the whole session, whatever the table below is narrowed to. */
export function MarketSession({lang, meta, rows, isDormant, securities, loading, isAdmin, onRefresh, query, onQueryChange, onPick, picked = null, industries = null}) {
  const copy = sessionCopy(lang);
  const session = React.useMemo(() => marketSession(rows.filter(row => !isDormant(row))), [rows, isDormant]);
  const stamp = sessionStamp(session.day, meta?.refreshed_at, lang);
  const waiting = !session.day && loading;
  const typed = query.trim().toUpperCase();
  const figure = value => waiting ? '—' : value;
  const known = (value, write) => (value == null ? '—' : write(value));
  return <section className="market-session" aria-labelledby="market-session-title">
    <div className="market-session-photo" aria-hidden="true" />
    <div className="market-session-bar">
      <SessionSearch lang={lang} day={session.day} rows={rows} securities={securities} query={query} onQueryChange={onQueryChange} onPick={onPick} industries={industries} />
      {isAdmin && <button className="market-session-refresh" type="button" onClick={onRefresh} disabled={loading}>{loading ? copy.refreshing : mt(lang, 'refresh')}</button>}
    </div>
    <div className="market-session-top">
      <div>
        <h1 id="market-session-title">{copy.title}</h1>
        <p className="market-session-meta" data-testid="market-last-update" role="status" title={marketStampTitle(meta, lang)}>
          <span className="market-session-exchange">{copy.exchange}</span>
          <span className="market-session-dot" aria-hidden="true">·</span>
          <span>{stamp.date}{stamp.date && ', '}{stamp.time
            ? <>{copy.quotesAt} <time dateTime={meta.refreshed_at}>{stamp.time}</time></>
            : waiting ? mt(lang, 'loading') : mt(lang, 'quoteUpdateUnknown')}</span>
        </p>
      </div>
      {/* No quotes, no totals: zeros would describe a session that was never read. */}
      {(session.day || waiting) && <dl className="market-session-stats">
        <div><dt>{copy.turnover}</dt><dd>{figure(known(session.turnover, value => formatRatio(value / 1e9, 2, lang)))}{session.turnover != null && <small>{copy.billions}</small>}</dd></div>
        {/* During trading the count is not told yet, only after the close: say when, so the dash does not read as a fault. */}
        <div><dt>{copy.trades}</dt><dd>{figure(known(session.trades, value => formatRatio(value, 0, lang)))}{!waiting && session.trades == null && <small className="market-session-later">{copy.tradesLater}</small>}</dd></div>
        <div><dt>{copy.breadth}</dt><dd>{waiting ? '—' : <>{session.advancers == null ? '—' : <><span className="tone-good">{session.advancers}</span><i>/</i><span className="tone-danger">{session.decliners}</span></>}
          <small>{copy.of} {session.securities.length}</small></>}</dd></div>
      </dl>}
    </div>
    {(session.day || waiting) && <SessionCloth lang={lang} securities={session.securities} onPick={onPick}
      picked={picked || (session.securities.some(({ticker}) => ticker === typed) ? typed : null)} />}
  </section>;
}
