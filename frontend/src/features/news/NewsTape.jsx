import React from "react";

// One pace whatever the headlines' length: about 55 px a second, a letter being 7 px wide.
const seconds = lines => Math.round(lines.reduce((width, { who = "", text = "" }) => width + 150 + 7 * (who.length + text.length), 0) / 55);

function Lines({ lines, onPick, hidden }) {
  return <div className="tape-lines" aria-hidden={hidden || undefined}>{lines.map(line =>
      <button key={line.key} type="button" tabIndex={hidden ? -1 : undefined} className={line.category ? `cat-${line.category}` : line.type ? `ev-${line.type}` : undefined}
        data-track-control="news_tape" onClick={() => onPick(line)}>
        {line.when && <time>{line.when}</time>}
        {line.tone === "positive" ? <span className="pos" aria-hidden="true">▲</span> : line.tone === "negative" ? <span className="neg" aria-hidden="true">▼</span> : null}
        {(line.colour || line.category || line.type) && <i style={line.colour && { "--tag": line.colour }} aria-hidden="true" />}
        <span className="tape-text">{line.who && <b>{line.who}</b>}{line.who && " · "}{line.text}</span>
        {line.ticker && line.ticker !== line.who && <span className="tape-ticker">{line.ticker}</span>}
      </button>)}</div>;
}

/** The latest headlines running by. They stop under the mouse and while the keyboard is among them. */
export function NewsTape({ label, lines, onPick }) {
  return <div className={`tape${lines.length ? "" : " is-empty"}`} role="group" aria-label={label}>
      {/* The same lines twice: when the first set has gone by, the second stands where it began. */}
      {lines.length > 0 && <div className="tape-track" style={{ "--tape-time": `${seconds(lines)}s` }}>
          <Lines lines={lines} onPick={onPick} /><Lines lines={lines} onPick={onPick} hidden />
        </div>}
    </div>;
}
