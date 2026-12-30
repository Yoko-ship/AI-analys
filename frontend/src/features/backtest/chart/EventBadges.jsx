import React from "react";
import { useBacktest } from "../Context.jsx";
import { useEscape } from "../ui/escape.js";
import { amount, dayText, percent, plain } from "../model/format.js";
import { mergeEvents } from "../model/events.js";

const CARD = 268, EDGE = 6;
const LETTER = { report: "reportLetter", dividend: "dividendLetter", split: "splitLetter" };

/** «9 мес. 2025» from «2025Q3»: reports are cumulative from January. */
export function reportPeriod(period, copy) {
  const [year, quarter] = String(period || "").split("Q");
  return `${copy.events.periods[quarter] || copy.events.periods[4]} ${year}`;
}

const sum = (value, copy, lang) => (Number.isFinite(value) ? `${amount(value, lang, 2)} ${copy.sum}` : "—");
const incomeName = (kind, copy) => ({ total_income: copy.events.income, net_insurance_revenue: copy.events.insurance }[kind] || copy.events.revenue);
const tone = (value) => (value > 0 ? "is-up" : value < 0 ? "is-down" : "");

/** The rows of a report's, a dividend's or a split's card: [name, value, tone]. */
export function cardOf(event, { copy, lang, counted }) {
  const { events: words } = copy;
  if (event.type === "split") return { title: words.split(event.ratio), rows: [[words.date, dayText(event.date)]], note: words.splitNote };
  if (event.type === "dividend") {
    const { decision, pay, pay_from: from, pay_estimated: estimated, amount: each, yield_pct: yieldPct } = event.dividend;
    return { title: words.dividend, rows: [
      [words.decision, dayText(decision)],
      [words.pay, `${from && !estimated ? `${dayText(from)} – ` : ""}${dayText(pay)}${estimated ? ` · ${words.estimated}` : ""}`],
      [words.amount, `${plain(each, lang, 4)} ${copy.sum}`], [words.yield, Number.isFinite(yieldPct) ? `${plain(yieldPct, lang, 1)}%` : "—"],
      [words.inTest, counted ? words.counted : words.ignored],
    ] };
  }
  const { report } = event;
  return { title: words.report, rows: [
    [words.published, dayText(report.date)], [words.period, reportPeriod(report.period, copy)],
    [incomeName(report.income_kind, copy), sum(report.income, copy, lang)], [words.net, sum(report.net_income, copy, lang)],
    [words.netYoy, percent(report.net_income_yoy, lang), tone(report.net_income_yoy)], [words.incomeYoy, percent(report.income_yoy, lang), tone(report.income_yoy)],
  ] };
}

export function EventCard({ event, ...say }) {
  const { title, rows, note } = cardOf(event, say);
  return (
    <div className="bt-event-card"><b>{title}</b>
      <dl>{rows.map(([name, value, color]) => <React.Fragment key={name}><dt>{name}</dt><dd className={color}>{value}</dd></React.Fragment>)}</dl>
      {note && <small>{note}</small>}
    </div>
  );
}

function SeveralCard({ events, ...say }) {
  const { copy, lang } = say;
  const short = (event) => (event.type === "report" ? [`${copy.events.report}, ${reportPeriod(event.report.period, copy)}`, sum(event.report.net_income, copy, lang)]
    : event.type === "dividend" ? [copy.events.dividend, `${plain(event.dividend.amount, lang, 4)} ${copy.sum}`] : [copy.events.split(event.ratio), ""]);
  return (
    <div className="bt-event-card"><b>{copy.events.several}</b>
      <ul>{events.map((event) => { const [name, value] = short(event); return <li key={event.key}><i className={`is-${event.type}`}>{copy.events[LETTER[event.type]]}</i><span>{dayText(event.date)} · {name}</span><b>{value}</b></li>; })}</ul>
      <small>{copy.events.severalNote}</small>
    </div>
  );
}

/** The badges along the bottom of the price pane; close ones are one with a number. */
export function EventBadges({ events, layout }) {
  const { copy, lang, account } = useBacktest();
  const [open, setOpen] = React.useState(null);      // { key, held }: `held` by a press, not only pointed at
  const root = React.useRef(null);
  const close = () => setOpen(null);
  useEscape(Boolean(open), close);
  React.useEffect(() => {
    if (!open?.held) return undefined;
    const away = (event) => { if (!root.current?.contains(event.target)) close(); };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open?.held]);
  const placed = events.map((event) => ({ event, x: layout.x(event.time) })).filter(({ x }) => x != null && x >= 0 && x <= layout.width);
  const say = { copy, lang, counted: account.dividends };
  return (
    <div className="bt-events" role="group" aria-label={copy.chart.events} ref={root} style={{ top: `${layout.height - 28}px` }}>
      {mergeEvents(placed).map(({ x, events: together }) => {
        const [first] = together, key = first.key, isOpen = open?.key === key;
        const label = together.length > 1 ? `${copy.events.several}: ${together.length}` : `${cardOf(first, say).title}, ${dayText(first.date)}`;
        const left = Math.max(EDGE, Math.min(layout.width - CARD - EDGE, x - CARD / 2));
        return (
          <div className="bt-event" key={key} onPointerEnter={(event) => { if (event.pointerType === "mouse" && !open?.held) setOpen({ key, held: false }); }}
            onPointerLeave={(event) => { if (event.pointerType === "mouse" && !open?.held) close(); }}>
            <button type="button" className={`bt-event-badge ${together.length > 1 ? "is-many" : `is-${first.type}`}`} style={{ left: `${x}px` }} aria-label={label} aria-expanded={isOpen}
              data-events={together.length} onClick={() => setOpen(isOpen && open.held ? null : { key, held: true })}>{together.length > 1 ? together.length : copy.events[LETTER[first.type]]}</button>
            {isOpen && <div className="bt-event-pop" role="dialog" aria-label={label} style={{ left: `${left}px`, width: `${CARD}px` }}>
              {together.length > 1 ? <SeveralCard events={together} {...say} /> : <EventCard event={first} {...say} />}</div>}
          </div>
        );
      })}
    </div>
  );
}
