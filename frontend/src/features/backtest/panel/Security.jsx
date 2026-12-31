import React from "react";
import { useBacktest } from "../Context.jsx";
import { CompanyLogo } from "../../../shared/CompanyLogo.jsx";
import { LevelBars } from "../ui/Choice.jsx";
import { Icon } from "../ui/Icon.jsx";
import { percent, plain } from "../model/format.js";
import { findSecurities, matchParts } from "../model/search.js";

const tone = (value) => (value > 0 ? "is-up" : value < 0 ? "is-down" : "");

function Marked({ text, query }) {
  const [before, matched, after] = matchParts(text, query);
  return <>{before}{matched && <mark>{matched}</mark>}{after}</>;
}

function Option({ item, id, query, active, chosen, refused, onPick, onPoint, copy, lang }) {
  return (
    <li id={id} role="option" aria-selected={chosen} aria-disabled={Boolean(refused) || undefined} data-ticker={item.ticker} title={item.fullName} className={`bt-option ${active ? "is-active" : ""} ${chosen ? "is-chosen" : ""} ${refused ? "is-off" : ""}`}
      // The field keeps the focus, and with it the keyboard.
      onMouseDown={(event) => event.preventDefault()} onClick={onPick} onPointerMove={onPoint}>
      <span className="bt-logo"><CompanyLogo logo={item.logo} ticker={item.ticker} name="" /></span>
      <span className="bt-option-name"><b><Marked text={item.ticker} query={query} /> <LevelBars level={item.level} />{item.level && <span className="bt-sr">{copy.liquidity.title}: {copy.level[item.level]}</span>}</b>
        <small><Marked text={item.name} query={query} />{item.sector_label && <> · <Marked text={item.sector_label} query={query} /></>}</small>
        {refused && <small className="bt-option-why">{refused}</small>}</span>
      {/* A list given without prices, as the simulation gives it, has no column for them. */}
      {("price" in item || item.halted) && <span className="bt-option-price">{item.halted ? <small className="is-halted">{copy.search.halted}</small>
        : <><b>{plain(item.price, lang)}</b><small className={tone(item.change_pct)}>{percent(item.change_pct, lang, 2)}</small></>}</span>}
    </li>
  );
}

/** A row of the list that is no security of its own: { icon, title, text, chosen, onPick }. */
function LeadOption({ lead, id, active, onPoint }) {
  return (
    <li id={id} role="option" aria-selected={lead.chosen} data-lead="" className={`bt-option ${active ? "is-active" : ""} ${lead.chosen ? "is-chosen" : ""}`} onMouseDown={(event) => event.preventDefault()} onClick={lead.onPick} onPointerMove={onPoint}>
      <span className="bt-logo bt-lead-icon"><Icon name={lead.icon} size={19} /></span>
      <span className="bt-option-name"><b>{lead.title}</b><small>{lead.text}</small></span>
    </li>
  );
}

/** Which securities are listed: the ones easy to buy and sell, all, or an industry. */
function Filters({ items, value, onChange, copy }) {
  const sectors = React.useMemo(() => [...new Map(items.filter((item) => item.sector).map((item) => [item.sector, item.sector_label])).entries()], [items]);
  const chip = (key, label) => <button key={key} type="button" data-filter={key} aria-pressed={value === key} tabIndex={-1} onMouseDown={(event) => event.preventDefault()} onClick={() => onChange(key)}>{label}</button>;
  return <div className="bt-filters" role="group" aria-label={copy.search.filters}>{chip("easy", copy.search.easy)}{chip("all", copy.search.any)}{sectors.map(([key, label]) => chip(`sector:${key}`, label))}</div>;
}
const EASY = 3;
const passes = (filter) => (item) => filter === "all" || (filter === "easy" ? item.level === EASY && !item.halted : `sector:${item.sector}` === filter);

/**
 * The field, and while it is typed in the list under it: by the ticker, the name or the industry, from the keyboard too.
 * `lead` is a row over the securities while nothing is searched for; one that `refusalOf` has a
 * word about is shown with it and cannot be chosen.
 */
export function Security({ lead = null, refusalOf = () => null }) {
  const { state, copy, lang, securities, recent, openSecurity, searchRef } = useBacktest();
  const [query, setQuery] = React.useState(""), [filter, setFilter] = React.useState("all");
  const [active, setActive] = React.useState(0);
  const [focused, setFocused] = React.useState(false);
  const list = React.useRef(null);
  const id = React.useId();
  const items = securities.data?.items;
  const found = React.useMemo(() => findSecurities((items || []).filter(passes(filter)), query, recent), [items, query, recent, filter]);
  // The rows the arrows go through: the lead, when it is there, is the first of them.
  const above = lead && items && !query.trim() && filter === "all" ? 1 : 0, count = found.items.length + above;
  const at = Math.min(active, count - 1);

  const move = (to) => {
    const next = Math.max(0, Math.min(count - 1, to));
    setActive(next);
    // Within the list only: the page and the sheet stay where they are.
    const row = list.current?.querySelectorAll("[role=option]")[next];
    if (row) list.current.scrollTop = Math.max(row.offsetTop + row.offsetHeight - list.current.clientHeight, Math.min(list.current.scrollTop, row.offsetTop - 28));
  };
  const close = () => { setQuery(""); setActive(0); searchRef.current?.blur(); };
  const pick = (item) => { if (refusalOf(item)) return; close(); openSecurity(item.ticker); };
  const pickLead = () => { close(); lead.onPick(); };
  const onKeyDown = (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); move(at + (event.key === "ArrowDown" ? 1 : -1)); }
    if (event.key === "Enter" && at >= 0) { event.preventDefault(); if (at < above) pickLead(); else pick(found.items[at - above]); }
    // A query is put away first; the next Esc is the sheet's.
    if (event.key === "Escape") { if (query) { event.preventDefault(); event.stopPropagation(); setQuery(""); setActive(0); } else event.currentTarget.blur(); }
  };
  const heading = (index) => (query.trim() ? null : index === 0 && found.recent ? copy.search.recent : index === found.recent ? copy.search.all : null);

  return (
    <div className="bt-search">
      <div className="bt-search-field">
        <Icon name="search" size={16} />
        <input ref={searchRef} type="search" role="combobox" aria-expanded={focused} aria-controls={`${id}-list`} aria-autocomplete="list" aria-label={copy.search.label}
          aria-activedescendant={focused && at >= 0 ? `${id}-${at}` : undefined} placeholder={copy.search.placeholder} autoComplete="off" spellCheck={false} value={query}
          data-testid="bt-search" onChange={(event) => { setQuery(event.target.value); setActive(0); if (list.current) list.current.scrollTop = 0; }}
          data-own-escape={query ? "" : undefined} onKeyDownCapture={onKeyDown} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
        <kbd aria-hidden="true">/</kbd>
      </div>
      <div className="bt-search-list" hidden={!focused} onMouseDown={(event) => event.preventDefault()}>
      {items && <Filters items={items} value={filter} onChange={(next) => { setFilter(next); setActive(0); if (list.current) list.current.scrollTop = 0; }} copy={copy} />}
      {securities.failed && !items && <div className="bt-inline-note" role="alert">{copy.search.failed} <button type="button" className="bt-link is-accent" onMouseDown={(event) => event.preventDefault()} onClick={securities.retry}>{copy.retry}</button></div>}
      {items && !found.items.length && <p className="bt-hint" role="status">{query.trim() ? copy.search.none(query.trim(), items[0]?.ticker) : copy.search.empty}</p>}
      <ul className="bt-options" id={`${id}-list`} role="listbox" aria-label={copy.search.all} ref={list} hidden={!count}>
        {above > 0 && <LeadOption lead={{ ...lead, onPick: pickLead }} id={`${id}-0`} active={focused && at === 0} onPoint={() => { if (active) setActive(0); }} />}
        {found.items.map((item, index) => (
          <React.Fragment key={item.ticker}>
            {heading(index) && <li className="bt-options-head" role="presentation">{heading(index)}</li>}
            <Option item={item} id={`${id}-${index + above}`} query={query} active={focused && index + above === at} chosen={item.ticker === state.ticker} refused={refusalOf(item)}
              onPick={() => pick(item)} onPoint={() => { if (index + above !== active) setActive(index + above); }} copy={copy} lang={lang} />
          </React.Fragment>
        ))}
      </ul>
      </div>
    </div>
  );
}
