import React from "react";

// One pace whatever the headlines' length: about 55 px a second, a letter being 7 px wide.
const seconds = lines => (lines.reduce((width, { who = "", text = "" }) => width + 150 + 7 * (who.length + text.length), 0) / 55).toFixed(0);

function Lines({ lines, onPick, onReach, hidden, box }) {
  return <div className="tape-lines" ref={box} aria-hidden={hidden || undefined}>{lines.map(line =>
      <button key={line.key} type="button" tabIndex={hidden ? -1 : undefined} className={line.category ? `cat-${line.category}` : line.type ? `ev-${line.type}` : undefined}
        data-track-control="news_tape" onClick={() => onPick(line)} onFocus={onReach}>
        {line.when && <time>{line.when}</time>}
        {line.tone === "positive" ? <span className="pos" aria-hidden="true">▲</span> : line.tone === "negative" ? <span className="neg" aria-hidden="true">▼</span> : null}
        {(line.colour || line.category || line.type) && <i style={line.colour && { "--tag": line.colour }} aria-hidden="true" />}
        <span className="tape-text">{line.who && <b>{line.who}</b>}{line.who && " · "}{line.text}</span>
        {line.ticker && line.ticker !== line.who && <span className="tape-ticker">{line.ticker}</span>}
      </button>)}</div>;
}

/** The latest headlines running by. They stop under the mouse and while the keyboard is among them; a few that fit stand still. */
export function NewsTape({ label, lines, onPick }) {
  const tape = React.useRef(null), track = React.useRef(null), first = React.useRef(null), [fits, setFits] = React.useState(false);
  React.useLayoutEffect(() => {
    if (!lines.length) return undefined;
    const measure = () => setFits(first.current.offsetWidth <= tape.current.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const size = new ResizeObserver(measure);
    size.observe(tape.current);
    size.observe(first.current);
    return () => size.disconnect();
  }, [lines]);
  // The line the keyboard has come to is wound to the left edge, to be read before it is opened.
  const reach = ({ currentTarget: line }) => {
    const [run] = track.current.getAnimations?.() || [];
    if (!run || !line.matches(":focus-visible")) return;
    tape.current.scrollLeft = 0;
    const left = Math.max(0, line.offsetLeft - first.current.offsetLeft - 48);
    run.currentTime = left / first.current.offsetWidth * run.effect.getComputedTiming().duration;
  };
  return <div className={`tape${fits ? " is-still" : ""}`} role="group" aria-label={label} ref={tape}>
      {/* The same lines twice: when the first set has gone by, the second stands where it began. */}
      {lines.length > 0 && <div className="tape-track" ref={track} style={{ "--tape-time": `${seconds(lines)}s` }}>
          <Lines lines={lines} onPick={onPick} onReach={reach} box={first} />{!fits && <Lines lines={lines} onPick={onPick} hidden />}
        </div>}
    </div>;
}
