// What a report's, a dividend's or a split's card says.
import { amount, dayText, percent, plain } from "../model/format.js";

/** «9 мес. 2025» from «2025Q3»: reports are cumulative from January. */
export function reportPeriod(period, copy) {
  const [year, quarter] = String(period || "").split("Q");
  return `${copy.events.periods[quarter] || copy.events.periods[4]} ${year}`;
}

export const sum = (value, copy, lang) => (Number.isFinite(value) ? `${amount(value, lang, 2)} ${copy.sum}` : "—");
const incomeName = (kind, copy) => ({ total_income: copy.events.income, net_insurance_revenue: copy.events.insurance }[kind] || copy.events.revenue);
const tone = (value) => (value > 0 ? "is-up" : value < 0 ? "is-down" : "");

/** The rows of a report's, a dividend's or a split's card: [name, value, tone]. */
export function cardOf(event, { copy, lang, counted }) {
  const { events: words } = copy;
  if (event.type === "split") return { title: words.split(event.ratio), rows: [[words.date, dayText(event.date)]], note: words.splitNote };
  if (event.type === "dividend") {
    const { decision, decision_estimated: guessed, pay, pay_from: from, pay_estimated: estimated, amount: each, yield_pct: yieldPct } = event.dividend;
    return { title: words.dividend, rows: [
      [words.decision, `${dayText(decision)}${guessed ? ` · ${words.estimated}` : ""}`],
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
