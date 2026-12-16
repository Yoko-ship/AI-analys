import React from "react";
import "./publisher-picker.css";
import { PublisherLogo } from "./PublisherLogo.jsx";
import { HEADER_COPY } from "./headerCopy.js";
import { storyCount } from "./newsRegions.js";

/** The publishers of the period, the most productive first; each can be switched off. `selection` is null for all. */
export function SourcePicker({ publishers, counts, selection, onSelect, language, tx }) {
  const copy = HEADER_COPY[language] || HEADER_COPY.ru;
  const on = publishers.filter(name => selection === null || selection.includes(name));
  const listed = [...publishers].sort((a, b) => (counts[b] || 0) - (counts[a] || 0));
  const total = on.reduce((sum, name) => sum + (counts[name] || 0), 0);
  const toggle = (name, checked) => {
    const next = checked ? [...on, name] : on.filter(other => other !== name);
    onSelect(next.length === publishers.length ? null : next);
  };
  return <div className="publisher-panel" id="news-publishers" role="group" aria-label={tx.title}>
      <div className="publisher-actions">
        <strong>{tx.title}</strong>
        <span>{copy.sources(on.length, publishers.length, storyCount(total, undefined, language))}</span>
        <button type="button" onClick={() => onSelect(null)}>{tx.selectAll}</button>
        <button type="button" onClick={() => onSelect([])}>{tx.deselectAll}</button>
      </div>
      <div className="publisher-options">{listed.map(name => <label key={name}>
          <input type="checkbox" checked={on.includes(name)} onChange={event => toggle(name, event.target.checked)} />
          <PublisherLogo name={name} /><span>{name}</span>{counts[name] > 0 && <b aria-hidden="true">{counts[name]}</b>}
        </label>)}</div>
    </div>;
}
