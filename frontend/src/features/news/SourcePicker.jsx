import React from "react";
import "./publisher-picker.css";
import { PublisherLogo } from "./PublisherLogo.jsx";
import { HEADER_COPY } from "./headerCopy.js";
import { storyCount } from "./newsRegions.js";

/** Every source of the page; each can be switched off. Those with stories in the period come first, the most
 * productive first, then those without. `selection` is null for all. */
export function SourcePicker({ sources, selection, onSelect, language, tx }) {
  const copy = HEADER_COPY[language] || HEADER_COPY.ru;
  const { publishers, counts, days, all } = sources;
  const on = all.filter(name => selection === null || selection.includes(name));
  const listed = [...publishers].sort((a, b) => (counts[b] || 0) - (counts[a] || 0));
  const silent = all.filter(name => !publishers.includes(name));
  const total = on.reduce((sum, name) => sum + (counts[name] || 0), 0);
  const toggle = (name, checked) => {
    // Chosen names that only another period lists stay chosen.
    const chosen = selection || all;
    const next = checked ? [...chosen, name] : chosen.filter(other => other !== name);
    onSelect(all.every(other => next.includes(other)) ? null : next);
  };
  const row = name => <label key={name}>
      <input type="checkbox" checked={on.includes(name)} onChange={event => toggle(name, event.target.checked)} />
      <PublisherLogo name={name} /><span>{name}</span>{counts[name] > 0 && <b aria-hidden="true">{counts[name]}</b>}
    </label>;
  return <div className="publisher-panel" id="news-publishers" role="group" aria-label={tx.title}>
      <div className="publisher-actions">
        <strong>{tx.title}</strong>
        <span>{copy.sources(on.length, all.length, storyCount(total, undefined, language), days)}</span>
        <button type="button" onClick={() => onSelect(null)}>{tx.selectAll}</button>
        <button type="button" onClick={() => onSelect([])}>{tx.deselectAll}</button>
      </div>
      {listed.length > 0 && <div className="publisher-options">{listed.map(row)}</div>}
      {silent.length > 0 && <>
        <p className="publisher-silent" id="news-publishers-silent">{copy.silent(days)}</p>
        <div className="publisher-options is-silent" role="group" aria-labelledby="news-publishers-silent">{silent.map(row)}</div>
      </>}
    </div>;
}
