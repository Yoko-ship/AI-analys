import React from 'react';
import {CompanyLogo} from '../../shared/CompanyLogo.jsx';
import {formatChangePercent, formatMarketNumber} from '../../shared/format.jsx';
import {marketDisplayPrice} from '../../shared/marketModel.jsx';
import {sectorLabel} from '../../shared/marketCopy.jsx';
import {marketTone} from '../../lib/marketData.js';
import {marketRowDay} from '../../lib/valuation.js';
import {panelSecurities, suggestSecurities} from '../../lib/marketSession.js';
import {sessionCopy} from './marketSessionCopy.js';

const isTyping = el => el instanceof Element && Boolean(el.closest('input, textarea, select, [contenteditable=true]'));

/** «/» anywhere on the page puts the cursor into the search. */
function useSlashKey(input) {
  React.useEffect(() => {
    const onKey = event => {
      // On a Russian layout the key marked «/» types a dot.
      if (!(event.key === '/' || (event.code === 'Slash' && !event.shiftKey)) || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTyping(event.target) || document.querySelector('dialog[open], [aria-modal="true"]')) return;
      event.preventDefault();
      input.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [input]);
}

const prettyDay = day => `${day.slice(6)}.${day.slice(4, 6)}.${day.slice(0, 4)}`;

/** The table's one search: the text is the table's own filter, the list is a shortcut to a security. */
export function SessionSearch({lang, day, rows, securities, query, onQueryChange, onPick, industries = null}) {
  const copy = sessionCopy(lang), id = React.useId();
  const input = React.useRef(null);
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);
  useSlashKey(input);
  const typed = query.trim();
  // Beside a table the field opens a whole panel (Б.6): the sectors and up to eight
  // companies, before anything is typed too. A phone keeps the short list of hits.
  const panel = Boolean(industries);
  const [sectors, setSectors] = React.useState([]);
  // A sector is pressed in the panel and seen only there, so it goes when the panel does.
  React.useEffect(() => { if (!open) setSectors([]); }, [open]);
  const sectorOf = React.useMemo(() => {
    const of = new Map((industries || []).flatMap(({sector, groups}) => groups.flatMap(group => group.rows.map(row => [row.ticker, sector]))));
    return ticker => of.get(ticker);
  }, [industries]);
  const found = React.useMemo(() => !open ? [] : panel ? panelSecurities(typed, rows, {sectors, sectorOf}) : suggestSecurities(typed, rows),
    [open, panel, typed, rows, sectors, sectorOf]);
  // Until a word or an arrow says otherwise nothing is chosen: Enter must not open a company nobody named.
  const first = typed ? 0 : -1;
  const chosen = Math.min(Math.max(active, first), found.length - 1);
  const shown = open && (panel || Boolean(typed));
  const start = () => { setOpen(true); setActive(-1); };
  // The card gives the focus back when it closes; that is not a wish to search again.
  const returned = event => { if (!event.relatedTarget?.closest?.('.security-drawer')) start(); };
  const pick = ticker => { setOpen(false); onPick(ticker); };
  const options = React.useMemo(() => found.map(row => {
    // A move from another session keeps its own date and takes no colour of today's.
    const own = row.latestTradeChange?.day || marketRowDay(row), past = own && own !== day ? prettyDay(own) : null;
    return {ticker: row.ticker, name: row.name || securities[row.ticker]?.name || '', logo: securities[row.ticker]?.logo_url,
    price: formatMarketNumber(marketDisplayPrice(row), lang),
    change: formatChangePercent(row.latestTradeChange?.percent, lang), past,
    tone: past ? 'neutral' : marketTone(row.latestTradeChange?.percent)};
  }), [found, securities, lang, day]);

  const onKeyDown = event => {
    if (event.nativeEvent.isComposing) return;
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && (panel || typed)) {
      event.preventDefault();
      if (!open) start();
      else if (found.length) setActive(event.key === 'ArrowDown' ? (chosen + 1) % found.length : (Math.max(chosen, 0) - 1 + found.length) % found.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (shown && found[chosen]) pick(found[chosen].ticker);
    } else if (event.key === 'Escape') {
      // The browser would empty a search field at once; the first press only closes the list.
      event.preventDefault();
      if (shown) setOpen(false);
      else onQueryChange('');
    }
  };

  return <div className="market-session-finder" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <label className="market-session-search market-hero-search">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input ref={input} type="search" role="combobox" autoComplete="off" spellCheck={false} placeholder={copy.search} aria-label={copy.search}
        aria-keyshortcuts="/" aria-autocomplete="list" aria-expanded={shown} aria-controls={`${id}list`}
        aria-activedescendant={shown && chosen >= 0 ? `${id}${chosen}` : undefined}
        value={query} onKeyDown={onKeyDown} onFocus={returned} onClick={() => { if (!open) start(); }}
        onChange={event => { start(); onQueryChange(event.target.value); }} />
      {query ? <button type="button" className="market-session-clear" aria-label={copy.clear}
        onClick={() => { onQueryChange(''); input.current?.focus(); }}>×</button> : <kbd aria-hidden="true">/</kbd>}
    </label>
    {/* A press on the list must not take the focus, or the list would close under the pointer. */}
    <div className={`market-session-suggestions${panel ? ' is-panel' : ''}`} hidden={!shown} onPointerDown={event => event.preventDefault()} onMouseDown={event => event.preventDefault()}>
      {shown && panel && <div className="market-session-sectors" data-uzt-skip role="group" aria-label={copy.sectors}>
        {industries.map(({sector}) => <button type="button" key={sector} aria-pressed={sectors.includes(sector)}
          onClick={() => { setActive(-1); setSectors(now => now.includes(sector) ? now.filter(item => item !== sector) : [...now, sector]); }}>{sectorLabel(lang, sector)}</button>)}
      </div>}
      {shown && panel && !typed && found.length > 0 && <p className="market-session-lead">{copy.traded}</p>}
      <div id={`${id}list`} role="listbox" aria-label={copy.suggestions}>
        {shown && options.map((option, i) => <div key={option.ticker} id={`${id}${i}`} role="option" aria-selected={i === chosen}
          className="market-session-option" data-ticker={option.ticker} onClick={() => pick(option.ticker)}>
          <span className="market-session-logo" aria-hidden="true"><CompanyLogo logo={option.logo} name="" ticker={option.ticker} /></span>
          <span className="market-session-who"><b>{option.ticker}</b><span>{option.name}</span></span>
          <span className="market-session-price">{option.price}</span>
          <span className={`market-session-move tone-${option.tone}`}>{option.change}{option.past && <small>{option.past}</small>}</span>
        </div>)}
      </div>
      {shown && (found.length
        ? <p className="market-session-keys" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd>{copy.choose}</span><span><kbd>Enter</kbd>{panel ? copy.openCard : copy.show}</span><span><kbd>Esc</kbd>{copy.close}</span></p>
        : <p className="market-session-nothing" role="status">{panel ? copy.nothingInPanel : copy.nothing(typed)}</p>)}
    </div>
  </div>;
}
