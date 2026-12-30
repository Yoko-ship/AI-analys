// The cards of a day: a report that came out, a dividend decided, a dividend paid.
import { reportPeriod, sum } from "../chart/cards.js";
import { dividendOf } from "../../../lib/backtest/simulation.js";
import { dayText, percent, plain } from "../model/format.js";
import { paidOn } from "./session.js";

const incomeName = (kind, { events }) => ({ total_income: events.income, net_insurance_revenue: events.insurance }[kind] || events.revenue);
const tone = (value) => (value > 0 ? "is-up" : value < 0 ? "is-down" : "");
/** «6 мес.» and «год» from the hidden «Q2» and «FY», «6 мес. 2026» from «2026Q2». */
const periodOf = (period, copy) => reportPeriod(/^\d/.test(period) ? period : ` ${period}`.replace(" FY", ""), copy).trim();

function reportCard(event, when, { sim, copy, lang, today }) {
  const { events } = copy, words = copy.sim.card;
  return {
    type: "report", letter: events.reportLetter, title: words.report, rows: [
      [events.published, when], [events.period, periodOf(event.period, copy)],
      [incomeName(event.income_kind, copy), sum(event.income, copy, lang)], [events.net, sum(event.net_income, copy, lang)],
      [events.netYoy, percent(event.net_income_yoy, lang), tone(event.net_income_yoy)], [events.incomeYoy, percent(event.income_yoy, lang), tone(event.income_yoy)],
    ].filter(([, value]) => value !== "—"),
    // On a day gone by there is nothing left to decide.
    foot: !today ? null : sim.quantity ? words.held(plain(sim.quantity, lang, 0)) : words.none,
  };
}

function dividendCard(event, when, { sim, copy, lang }) {
  const { events } = copy, words = copy.sim.card, got = dividendOf(sim, event);
  const say = got?.paid || sim.over ? words.credited : words.coming;
  return {
    type: "dividend", letter: events.dividendLetter, title: words.dividend, rows: [
      [words.decided, when], [events.amount, `${plain(event.amount, lang, 4)} ${copy.sum}`], [events.yield, Number.isFinite(event.yield) ? `${plain(event.yield, lang, 1)}%` : "—"],
    ],
    foot: got ? say(plain(got.net, lang, 0), plain(got.quantity, lang, 0)) : words.missed(sim.quantity > 0),
  };
}

/** [{ type, letter, title, rows: [name, value, tone], foot }] for a day counted from the start. */
export function cardsOf({ game: { sim, hidden, dates }, day, calendar, copy, lang }) {
  const index = sim.start + day, bar = sim.bars[index], say = { sim, copy, lang, today: day === sim.day && !sim.over };
  if (!bar) return [];
  const when = (event) => (event.date && !(hidden && !dates) ? dayText(event.date) : calendar.name(index));
  return [
    ...(bar.events || []).flatMap((event) => (event.kind === "report" ? [reportCard(event, when(event), say)] : event.kind === "dividend" ? [dividendCard(event, when(event), say)] : [])),
    ...paidOn(sim, bar).map(({ event, net, quantity }) => ({ type: "dividend", letter: copy.events.dividendLetter, title: copy.sim.card.paid,
      rows: [[copy.events.amount, `${plain(event.amount, lang, 4)} ${copy.sum}`]], foot: copy.sim.card.credited(plain(net, lang, 0), plain(quantity, lang, 0)) })),
  ];
}
