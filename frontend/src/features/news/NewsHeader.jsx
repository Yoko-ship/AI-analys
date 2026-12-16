import React from "react";
import "./newsColors.css";
import "./newsHeader.css";
import { HEADER_COPY } from "./headerCopy.js";
import { HeaderMap } from "./HeaderMap.jsx";
import { NewsTape } from "./NewsTape.jsx";

function Tone({ tone: { positive, neutral, negative }, label, text }) {
  return <><b role="img" aria-label={label}><span className="pos">↑{positive}</span> <span className="neg">↓{negative}</span></b>
      <span>{text}</span><i className="head-tone" aria-hidden="true">{[["positive", positive], ["neutral", neutral], ["negative", negative]].map(([name, share]) => share > 0 && <i key={name} className={`is-${name}`} style={{ flexGrow: share }} />)}</i></>;
}

/** The page's name, four figures and the running line; each tab brings its own. `figures` is null while they load. */
export function NewsHeader({ tab, title, section, hint, updated, figures, lines, onPick, counts, region, language }) {
  const copy = HEADER_COPY[language] || HEADER_COPY.ru;
  return <header className="newsdesk-head">
      <HeaderMap counts={counts} region={region} />
      <div className="newsdesk-head-copy">
        {/* The tabs below name the section for the eye. */}
        <h1>{title}{section && <span className="sr-only">: {section}</span>}</h1>
        <p className={`newsdesk-updated${updated ? "" : " is-unknown"}`}><i aria-hidden="true" /><span>{copy.live[tab]}</span> {updated && <b>{updated}</b>}</p>
        <p className="newsdesk-head-hint">{hint}</p>
      </div>
      <ul className="newsdesk-figures" aria-label={copy.figures}>{(figures || [{}, {}, {}, {}]).map(({ value, label, colour, tone, words, name, more }, i) =>
        <li key={i} className={`${words ? "is-words" : ""}${name ? " is-name" : ""}${figures ? "" : " is-waiting"}`}>
          {tone ? <Tone tone={tone} label={copy.toneOf(tone.positive, tone.negative)} text={label} /> : <b>{colour && <i style={{ background: colour }} aria-hidden="true" />}<span>{figures ? value ?? "—" : " "}</span></b>}
          {!tone && <span title={more ? `${label} · ${more}` : label}>{label || " "}{more && <em> · {more}</em>}</span>}
        </li>)}</ul>
      <NewsTape label={copy.tapes[tab]} lines={lines} onPick={onPick} />
    </header>;
}
