import React from "react";
import {
  ISSUER_FUNCTIONS, MARKET_FUNCTIONS, TAB_KEYS, commandText, functionLabel,
} from "../../../lib/terminalCommands.js";
import { reportScreenLoad } from "../../../lib/terminalJournal.js";
import { edHeadline, newsArticlePath, newsRelTime } from "../../news/index.js";
import { hasFunction, offered, useCatalogFunctions } from "../../../lib/siteSwitches.js";
import { READY_FUNCTIONS } from "./useTerminal.js";
import { terminalCopy } from "./terminalCopy.js";
import { financialsUrl } from '../../../lib/financialHistoryRequest.js';
import { useCatalogRequests } from '../../../shared/CatalogData.jsx';

const READY_MARKET = new Set(MARKET_FUNCTIONS.map(f => f.code));

// Issuer navigation uses the command registry; reconciliation is omitted
// from the tab bar.
function FunctionTabs({ terminal, lang }) {
  const copy = terminalCopy(lang);
  const tabsRef = React.useRef(null);
  React.useEffect(() => {
    const nav = tabsRef.current;
    const revealSelection = () => {
      const active = nav?.querySelector('[aria-current="page"]');
      if (!active || nav.scrollWidth <= nav.clientWidth) return;
      const tabBox = active.getBoundingClientRect(), navBox = nav.getBoundingClientRect();
      nav.scrollLeft += tabBox.left - navBox.left - (nav.clientWidth - tabBox.width) / 2;
    };
    revealSelection();
    const observer = new ResizeObserver(revealSelection);
    if (nav) observer.observe(nav);
    return () => observer.disconnect();
  }, [terminal.func, lang]);
  const access = useCatalogFunctions();
  const keyOf = Object.fromEntries(TAB_KEYS.map((t) => [t.code, t.key]));
  return (
    <div className="terminal-tabs-row">
    <nav className="terminal-tabs" aria-label={copy.tabsLabel} ref={tabsRef}>
      {offered(ISSUER_FUNCTIONS, access).filter((fn) => fn.code !== "REC").map((fn) => {
        const ready = READY_FUNCTIONS.has(fn.code);
        return (
          <button
            key={fn.code}
            data-track-control="catalog_function" data-track-value={fn.code} data-track-ticker={terminal.ticker}
            type="button"
            className={`terminal-tab ${terminal.func === fn.code ? "active" : ""} ${ready ? "" : "is-pending"}`}
            aria-current={terminal.func === fn.code ? "page" : undefined}
            title={ready ? functionLabel(fn.code, lang) : `${functionLabel(fn.code, lang)} — ${copy.soon}`}
            onClick={() => terminal.go({ func: fn.code })}
          >
            {keyOf[fn.code] && <kbd>{keyOf[fn.code]}</kbd>}
            <strong>{fn.code}</strong>
            <span>{functionLabel(fn.code, lang)}</span>
          </button>
        );
      })}
    </nav>
    {["SUM","PL","BS","RAT"].includes(terminal.func)&&<div className="fin-freq terminal-history" role="group" aria-label={copy.historyLabel}>
      {[[false, copy.historyRecent], [true, copy.historyAll]].map(([all, label]) => (
        <button key={label} type="button" className={`fin-freq-btn ${terminal.fullHistory === all ? "active" : ""}`}
          aria-pressed={terminal.fullHistory === all} onClick={() => terminal.setFullHistory(all)}>{label}</button>
      ))}
    </div>}
    </div>
  );
}

function Dialog({ title, onClose, lang, children }) {
  const copy = terminalCopy(lang);
  return (
    <section className="terminal-overlay panel" role="dialog" aria-label={title}>
      <header>
        <h3>{title}</h3>
        <button type="button" className="ghost-btn" onClick={onClose}>{copy.close} · Esc</button>
      </header>
      {children}
    </section>
  );
}

function HelpPanel({ lang, onClose, onRun }) {
  const access = useCatalogFunctions();
  const copy = terminalCopy(lang);
  const row = (fn, ready) => (
    <tr key={fn.code}>
      <td><button type="button" className="terminal-code" onClick={() => onRun(fn.code)}>{fn.code}</button></td>
      <td>{fn[lang] || fn.ru}{!ready && <em className="terminal-soon"> · {copy.soon}</em>}</td>
      <td className="num">{TAB_KEYS.find((t) => t.code === fn.code)?.key || ""}</td>
    </tr>
  );
  return (
    <Dialog title={copy.helpTitle} onClose={onClose} lang={lang}>
      <p className="muted">{copy.helpIntro}</p>
      <div className="terminal-help-grid">
        <table className="terminal-table">
          <caption>{copy.issuerFunctions}</caption>
          <tbody>{offered(ISSUER_FUNCTIONS, access).map((fn) => row(fn, READY_FUNCTIONS.has(fn.code)))}</tbody>
        </table>
        <div>
          <table className="terminal-table">
            <caption>{copy.marketFunctions}</caption>
            <tbody>{offered(MARKET_FUNCTIONS, access).map((fn) => row(fn, READY_MARKET.has(fn.code)))}</tbody>
          </table>
          <table className="terminal-table">
            <caption>{copy.keys}</caption>
            <tbody>{copy.keyRows.map(([key, text]) => <tr key={key}><td><kbd>{key}</kbd></td><td>{text}</td></tr>)}</tbody>
          </table>
          <p className="muted terminal-examples">
            {copy.examples}: <code>SQBN PL</code> · <code>AGBA BS</code> · <code>KVTS DQ</code> · {copy.aliases}
          </p>
        </div>
      </div>
    </Dialog>
  );
}

function LastPanel({ terminal, lang }) {
  const copy = terminalCopy(lang);
  // The tab may remember screens of a session that had more functions.
  const access = useCatalogFunctions();
  const last = terminal.last.filter((screen) => hasFunction(screen.market || screen.func, access));
  return (
    <Dialog title={copy.lastTitle} onClose={() => terminal.setOverlay(null)} lang={lang}>
      {last.length ? (
        <ol className="terminal-last">
          {last.map((screen) => (
            <li key={screen.text}>
              <button type="button" onClick={() => terminal.go(screen)}>
                <strong>{commandText(screen)}</strong>
                <span>{functionLabel(screen.market || screen.func, lang)}</span>
              </button>
            </li>
          ))}
        </ol>
      ) : <p className="muted">{copy.lastEmpty}</p>}
    </Dialog>
  );
}

function PendingPanel({ code, lang, onClose }) {
  const copy = terminalCopy(lang);
  return (
    <Dialog title={copy.pendingTitle(`${code} · ${functionLabel(code, lang)}`)} onClose={onClose} lang={lang}>
      <p className="muted">{copy.pendingBody}</p>
    </Dialog>
  );
}

// One request, its journal report, and the three states every screen has.
function useScreenData(url, { ticker, func, form }) {
  const {read, peek, version} = useCatalogRequests();
  const [state, setState] = React.useState(null);
  React.useEffect(() => {
    if (!url) return undefined;
    let alive = true;
    const startedAt = performance.now();
    setState({ url, version, data: peek(url), error: false });
    read(url)
      .then((d) => {
        if (!alive) return;
        setState({ url, version, data: d, error: false });
        reportScreenLoad({ ticker, func, form, startedAt });
      })
      .catch((error) => {
        if (!alive) return;
        setState({ url, version, data: null, error: true });
        reportScreenLoad({ ticker, func, form, startedAt, error: error.message, errorId: error.errorId });
      });
    return () => { alive = false; };
  }, [url, ticker, func, form, read, peek, version]);
  return state?.url === url && state.version === version ? state : {data:url ? peek(url) : null, error:false};
}

function NewsScreen({ ticker, lang }) {
  const copy = terminalCopy(lang);
  const { data, error } = useScreenData(`/api/news/ticker/${encodeURIComponent(ticker)}?limit=30&days=90`,
    { ticker, func: "CN" });
  if (error) return <p className="terminal-empty tone-error">{copy.newsError}</p>;
  if (!data) return <p className="terminal-empty">{copy.loading}</p>;
  const items = data.items || [];
  if (!items.length) return <p className="terminal-empty">{copy.newsEmpty}</p>;
  return (
    <ul className="terminal-news">
      {items.map((item) => {
        const headline = edHeadline(item, lang);
        return (
          <li key={item.id || item.url}>
            <a href={newsArticlePath(item, lang)}>{headline.text}</a>
            <span className="muted">{[newsRelTime(item.published_at || item.collected_at, lang), item.source_name || item.source_id].filter(Boolean).join(" · ")}</span>
          </li>
        );
      })}
    </ul>
  );
}

function QualityScreen({ ticker, form, scope = "separate", lang, fromYear = null }) {
  const copy = terminalCopy(lang);
  const badge = useScreenData(`/api/audit/badge/${encodeURIComponent(ticker)}`, { ticker, func: "DQ", form });
  const annual = useScreenData(financialsUrl(ticker, form, scope), { ticker, func: "DQ", form });
  const quarterly = useScreenData(financialsUrl(ticker, form, scope, true), { ticker, func: "DQ", form });
  if (badge.error || annual.error || quarterly.error) return <p className="terminal-empty tone-error">{copy.dqError}</p>;
  if (!badge.data || !annual.data || !quarterly.data) return <p className="terminal-empty">{copy.loading}</p>;
  const b = badge.data;
  const verdict = b.status === "blocking" ? copy.dqBlocking : b.status === "warning" ? copy.dqWarning : copy.dqOk;
  const gaps = [
    ...(annual.data?.data_gaps || []).map((g) => ({ ...g, freq: copy.annual })),
    ...(quarterly.data?.data_gaps || []).map((g) => ({ ...g, freq: copy.quarterly })),
  ];
  const uniqueGaps = [...new Map(gaps
    .filter((g) => !fromYear || Number(String(g.period).slice(0, 4)) >= fromYear)
    .map((g) => [`${g.freq}:${g.period}:${g.code}`, g])).values()];
  return (
    <div className="terminal-dq">
      <div className={`terminal-dq-status status-${b.status}`}>
        <strong>{verdict}</strong>
        <span>{copy.dqBlockingCount}: {b.blocking} · {copy.dqWarningsCount}: {b.warnings}</span>
        {b.last_run_at && <small>{copy.dqLastRun}: {String(b.last_run_at).slice(0, 16).replace("T", " ")}</small>}
      </div>
      {b.metrics_withheld?.length > 0 && (
        <p><strong>{copy.dqWithheld}:</strong> {b.metrics_withheld.join(", ")}</p>
      )}
      {b.reasons?.length > 0 && (
        <>
          <h4>{copy.dqReasons}</h4>
          <ul>{b.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
        </>
      )}
      <h4>{copy.dqGaps} · {form === "MSFO" ? "МСФО" : "НСБУ"}</h4>
      {annual.data || quarterly.data ? (
        uniqueGaps.length ? (
          <table className="terminal-table">
            <tbody>
              {uniqueGaps.map((g) => (
                <tr key={`${g.freq}:${g.period}:${g.code}`}>
                  <td>{g.freq}</td><td>{g.period}</td><td><code>{g.code}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted">{copy.dqNoGaps}</p>
      ) : <p className="muted">{copy.loading}</p>}
      <p className="muted">{copy.dqSource}</p>
    </div>
  );
}

export { useScreenData, FunctionTabs, HelpPanel, LastPanel, NewsScreen, PendingPanel, QualityScreen };
