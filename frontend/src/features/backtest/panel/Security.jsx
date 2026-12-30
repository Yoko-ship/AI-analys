import React from "react";
import { useBacktest } from "../Context.jsx";
import { CompanyLogo } from "../../../shared/CompanyLogo.jsx";
import { LevelBars } from "../ui/Choice.jsx";
import { Icon } from "../ui/Icon.jsx";
import { percent, plain } from "../model/format.js";
import { findSecurities, matchParts } from "../model/search.js";

export const securitySummary = ({ ticker }, security) => (security ? `${ticker} · ${security.name}` : ticker || "");

const tone = (value) => (value > 0 ? "is-up" : value < 0 ? "is-down" : "");

function Marked({ text, query }) {
  const [before, matched, after] = matchParts(text, query);
  return <>{before}{matched && <mark>{matched}</mark>}{after}</>;
}

function Option({ item, id, query, active, chosen, onPick, onPoint, copy, lang }) {
  return (
    <li id={id} role="option" aria-selected={chosen} data-ticker={item.ticker} className={`bt-option ${active ? "is-active" : ""} ${chosen ? "is-chosen" : ""}`}
      // The field keeps the focus, and with it the keyboard.
      onMouseDown={(event) => event.preventDefault()} onClick={onPick} onPointerMove={onPoint}>
      <span className="bt-logo"><CompanyLogo logo={item.logo} ticker={item.ticker} name="" /></span>
      <span className="bt-option-name"><b><Marked text={item.ticker} query={query} /> <LevelBars level={item.level} />{item.level && <span className="bt-sr">{copy.liquidity.title}: {copy.level[item.level]}</span>}</b>
        <small><Marked text={item.name} query={query} />{item.sector_label && <> · <Marked text={item.sector_label} query={query} /></>}</small></span>
      {/* A list given without prices, as the simulation gives it, has no column for them. */}
      {("price" in item || item.halted) && <span className="bt-option-price">{item.halted ? <small className="is-halted">{copy.search.halted}</small>
        : <><b>{plain(item.price, lang)}</b><small className={tone(item.change_pct)}>{percent(item.change_pct, lang, 2)}</small></>}</span>}
    </li>
  );
}

function Picked({ security, copy, lang }) {
  return (
    <div className="bt-picked" data-testid="bt-picked">
      <span className="bt-logo"><CompanyLogo logo={security.logo} ticker={security.ticker} name="" /></span>
      <span className="bt-option-name"><b>{security.ticker}</b><small>{security.name}</small></span>
      {"price" in security && <span className="bt-option-price"><b>{plain(security.price, lang)} {copy.sum}</b>
        {security.halted ? <small className="is-halted">{copy.search.halted}</small>
          : Number.isFinite(security.change_year_pct) && <small className={tone(security.change_year_pct)}>{percent(security.change_year_pct, lang)} {copy.search.year}</small>}</span>}
    </div>
  );
}

/** The field and the list under it: by the ticker, the name or the industry, from the keyboard too. */
export function Security() {
  const { state, copy, lang, securities, security, recent, openSecurity, searchRef } = useBacktest();
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  const [focused, setFocused] = React.useState(false);
  const list = React.useRef(null);
  const id = React.useId();
  const items = securities.data?.items;
  const found = React.useMemo(() => findSecurities(items || [], query, recent), [items, query, recent]);
  const at = Math.min(active, found.items.length - 1);

  const move = (to) => {
    const next = Math.max(0, Math.min(found.items.length - 1, to));
    setActive(next);
    // Within the list only: the page and the sheet stay where they are.
    const row = list.current?.querySelectorAll("[role=option]")[next];
    if (row) list.current.scrollTop = Math.max(row.offsetTop + row.offsetHeight - list.current.clientHeight, Math.min(list.current.scrollTop, row.offsetTop - 28));
  };
  const pick = (item) => { setQuery(""); setActive(0); if (list.current) list.current.scrollTop = 0; openSecurity(item.ticker); };
  const onKeyDown = (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); move(at + (event.key === "ArrowDown" ? 1 : -1)); }
    if (event.key === "Enter" && found.items[at]) { event.preventDefault(); pick(found.items[at]); }
    // A query is put away first; the next Esc is the sheet's.
    if (event.key === "Escape") { if (query) { event.preventDefault(); event.stopPropagation(); setQuery(""); setActive(0); } else event.currentTarget.blur(); }
  };
  const heading = (index) => (query.trim() ? null : index === 0 && found.recent ? copy.search.recent : index === found.recent ? copy.search.all : null);

  return (
    <div className="bt-search">
      {security && <Picked security={security} copy={copy} lang={lang} />}
      <div className="bt-search-field">
        <Icon name="search" size={16} />
        <input ref={searchRef} type="search" role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list" aria-label={copy.search.label}
          aria-activedescendant={focused && at >= 0 ? `${id}-${at}` : undefined} placeholder={copy.search.placeholder} autoComplete="off" spellCheck={false} value={query}
          data-testid="bt-search" onChange={(event) => { setQuery(event.target.value); setActive(0); if (list.current) list.current.scrollTop = 0; }}
          data-own-escape={query ? "" : undefined} onKeyDownCapture={onKeyDown} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
        <kbd aria-hidden="true">/</kbd>
      </div>
      {securities.failed && !items && <div className="bt-inline-note" role="alert">{copy.search.failed} <button type="button" className="bt-link is-accent" onClick={securities.retry}>{copy.retry}</button></div>}
      {items && !found.items.length && <p className="bt-hint" role="status">{copy.search.none(query.trim(), items[0]?.ticker)}</p>}
      <ul className="bt-options" id={`${id}-list`} role="listbox" aria-label={copy.search.all} ref={list} hidden={!found.items.length}>
        {found.items.map((item, index) => (
          <React.Fragment key={item.ticker}>
            {heading(index) && <li className="bt-options-head" role="presentation">{heading(index)}</li>}
            <Option item={item} id={`${id}-${index}`} query={query} active={focused && index === at} chosen={item.ticker === state.ticker}
              onPick={() => pick(item)} onPoint={() => { if (index !== active) setActive(index); }} copy={copy} lang={lang} />
          </React.Fragment>
        ))}
      </ul>
    </div>
  );
}
