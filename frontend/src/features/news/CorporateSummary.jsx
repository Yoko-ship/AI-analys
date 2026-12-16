import React from "react";
import { categoryCounts, pickText, topIssuers } from "./corporateFeed.js";

/** Beside the list: what it consists of and who files most. */
export function CorporateSummary({ stories, categories, copy, lang, period, onCompany }) {
  const counts = categoryCounts(stories, stories), issuers = topIssuers(stories), most = issuers[0]?.[1] || 1;
  return <aside className="ce-side">
      {stories.length > 0 && <section>
          <h3>{copy.byCategory}</h3>
          <div className="ce-shares" aria-hidden="true">{counts.map(([key, count]) => <i key={key} className={`cat-${key}`} style={{ flexGrow: count }} />)}</div>
          <ul className="ce-legend">{counts.map(([key, count]) => <li key={key} className={`cat-${key}`}><i aria-hidden="true" />{pickText(categories?.[key], lang) || key}<b>{count}</b></li>)}</ul>
        </section>}
      {issuers.length > 0 && <section>
          <h3>{copy.issuers}</h3>
          <div className="ce-issuers">{issuers.map(([name, count]) => <button key={name} type="button" onClick={() => onCompany(name)}>
              <span>{name}</span><b>{count}</b><i aria-hidden="true"><i style={{ width: `${100 * count / most}%` }} /></i>
            </button>)}</div>
        </section>}
      <p>{copy.source(period)}</p>
    </aside>;
}
