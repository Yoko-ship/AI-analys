import React from "react";
import { useEscape } from "../ui/escape.js";
import { Icon } from "../ui/Icon.jsx";
import { useLayers } from "../ui/Layers.jsx";
import { still } from "../ui/motion.js";
import { cardsOf } from "./cards.js";
import { useSim } from "./Context.jsx";

const SHOWN_MS = 7000;

/** What came out on the day, over the chart: it waits for the reader while time stands still, or goes by itself. */
export function DayCard() {
  const { state: { card, phase }, game, session, calendar, copy, words, lang } = useSim(), { phone } = useLayers();
  const cards = React.useMemo(() => (card ? card.days.flatMap((day) => cardsOf({ game, day, calendar, copy, lang })) : []), [card, game, calendar, copy, lang]);
  useEscape(cards.length > 0, session.closeCard);
  React.useEffect(() => {
    if (!card || card.held) return undefined;
    const timer = setTimeout(session.closeCard, SHOWN_MS);
    return () => clearTimeout(timer);
  }, [card, session]);
  // On a phone the chart may be under the bar when the time stops.
  const box = React.useRef(null), stopped = Boolean(phone && card?.held && cards.length);
  React.useEffect(() => { if (stopped) box.current?.scrollIntoView({ block: "nearest", behavior: still() ? "auto" : "smooth" }); }, [stopped, card]);
  if (!cards.length) return null;
  return (
    <aside ref={box} className="sim-card bt-event-card" role="status" data-testid="sim-card" data-held={card.held}>
      <button type="button" className="bt-mini" aria-label={copy.close} onClick={session.closeCard}><Icon name="x" size={16} /></button>
      {cards.map(({ type, letter, title, rows, foot }, i) => (
        <section key={i}>
          <b><i className={`is-${type}`} aria-hidden="true">{letter}</i>{title}</b>
          <dl>{rows.map(([name, value, tone]) => <React.Fragment key={name}><dt>{name}</dt><dd className={tone}>{value}</dd></React.Fragment>)}</dl>
          {foot && <p>{foot}</p>}
        </section>
      ))}
      {card.held && phase === "ready" && <div className="sim-card-buttons">
        <button type="button" className="bt-button is-main" onClick={session.play} data-testid="sim-go"><Icon name="play" size={15} />{words.card.go}</button>
        <button type="button" className="bt-button" onClick={session.closeCard}>{copy.close}</button>
      </div>}
    </aside>
  );
}
