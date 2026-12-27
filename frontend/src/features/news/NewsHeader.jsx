import React from "react";
import "./newsColors.css";
import "./newsHeader.css";
import { HEADER_COPY } from "./headerCopy.js";
import { CountUp } from "../../shared/motion/CountUp.jsx";
import { useArrival } from "../../shared/motion/arrival.js";
import { HeaderMap } from "./HeaderMap.jsx";
import { NewsTape } from "./NewsTape.jsx";

function Tone({ tone: { positive, neutral, negative }, label, text, language }) {
  return <><b role="img" aria-label={label}><span className="pos">↑<CountUp text={positive} language={language} /></span> <span className="neg">↓<CountUp text={negative} language={language} /></span></b>
      <span>{text}</span><i className="head-tone" aria-hidden="true">{[["positive", positive], ["neutral", neutral], ["negative", negative]].map(([name, share]) => share > 0 && <i key={name} className={`is-${name}`} style={{ flexGrow: share }} />)}</i></>;
}

/** The page's name, four figures and the running line; each tab brings its own. `figures` is null while they load. */
export function NewsHeader({ tab, title, section, hint, updated, figures, lines, onPick, counts, region, language }) {
  const copy = HEADER_COPY[language] || HEADER_COPY.ru;
  // The four tiles rise in turn and count up when their figures come (В.2).
  const arrival = useArrival();
  return <header className="newsdesk-head">
      <HeaderMap counts={counts} region={region} />
      <div className="newsdesk-head-copy">
        {/* The tabs below name the section for the eye. */}
        <h1>{title}{section && <span className="sr-only">: {section}</span>}</h1>
        <p className={`newsdesk-updated${updated ? "" : " is-unknown"}`}><i aria-hidden="true" /><span>{copy.live[tab]}</span> {updated && <b>{updated}</b>}</p>
        <p className="newsdesk-head-hint">{hint}</p>
      </div>
      <ul className="newsdesk-figures" key={figures ? tab : "waiting"} ref={figures ? arrival : undefined} aria-label={copy.figures}>{(figures || [{}, {}, {}, {}]).map(({ value, label, colour, tone, words, name, more }, i) =>
        <li key={i} style={{ "--i": i }} className={`${figures ? "rise-tile " : ""}${words ? "is-words" : ""}${name ? " is-name" : ""}${figures ? "" : " is-waiting"}`}>
          {tone ? <Tone tone={tone} label={copy.toneOf(tone.positive, tone.negative)} text={label} language={language} /> : <b>{colour && <i style={{ background: colour }} aria-hidden="true" />}<span>{figures ? value == null ? "—" : words || name ? value : <CountUp text={value} language={language} /> : " "}</span></b>}
          {!tone && <span title={more ? `${label} · ${more}` : label}>{label || " "}{more && <em> · {more}</em>}</span>}
        </li>)}</ul>
      <NewsTape label={copy.tapes[tab]} lines={lines} onPick={onPick} />
    </header>;
}
