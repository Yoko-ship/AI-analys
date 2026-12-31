// «Сравнение» (§6ж): strategies on one security, one strategy on every security,
// and on each industry with its capital shared equally.
import { barsFor, lastDayOf } from "./bars.js";
import { copy } from "./copy.js";
import { eligibility } from "./eligibility.js";
import { buyAndHold, simulate } from "./engine.js";
import { of, series } from "./indicators.js";
import { levelAt } from "./liquidity.js";
import { statistics } from "./stats.js";
import { TEMPLATES } from "./templates.js";

const RISK = ["stop", "take", "maxHold", "partPct", "partGain"];
const riskOf = (strategy) => Object.fromEntries(RISK.map((key) => [key, strategy?.[key] || 0]));

const netPct = (equity, capital) => (((equity.at(-1) ?? capital) - capital) / capital) * 100;
const curveOf = (times, equity, capital) => times.map((time, i) => ({ time, value: (equity[i] / capital - 1) * 100 }));

const outcome = (stats, buyHoldPct, curve) => ({ stats, buyHoldPct, difference: stats.netPct - buyHoldPct, curve, ineligible: null });
const without = (ineligible) => ({ stats: null, buyHoldPct: null, difference: null, curve: [], ineligible });

/** What stands beside a security: turnover a day and traded days (§4а), RSI(14) and distance to SMA(200) at the last candle. */
export function measuresOf(history, set, settings) {
  const whole = { ...set, offset: 0, full: set.all, bars: set.all };
  const last = (operand) => series(whole, operand).at(-1) ?? null;
  const { turnover, share, level } = levelAt(history, null, settings);
  const average = last(of("sma", { n: 200 }));
  return { turnover, sharePct: share, level, rsi: last(of("rsi")), trendPct: average ? (set.all.at(-1).close / average - 1) * 100 : null };
}

const UNSAVED = copy("Ваши правила (не сохранены)", "Sizning qoidalaringiz (saqlanmagan)", "Your rules (not saved)");
const same = (name) => copy(name, name, name);

/** Every template, the saved strategies (`own`: [{ id, name, strategy }]) and unsaved rules (`current`) on one security. */
export function compareStrategies({ history, intraday, interval, period, range = null, strategy, own = [], current = null, account, settings }) {
  const set = barsFor(history, intraday, interval, period, { range });
  const measures = set.all.length ? measuresOf(history, set, settings) : null;
  const ineligible = eligibility({ history, set, settings });
  const risk = riskOf(strategy);
  const contenders = [
    ...(current ? [{ id: "current", name: UNSAVED, kind: "current", strategy: current }] : []),
    ...own.map((saved) => ({ id: `my:${saved.id}`, name: same(saved.name), kind: "own", strategy: saved.strategy })),
    // Buy and hold is the column's own measure: no stop may sell it.
    ...TEMPLATES.map((template) => ({ id: template.id, name: template.name, kind: "template", strategy: { ...template.strategy, ...(template.strategy.hold ? null : risk) } })),
  ];
  if (ineligible) return { rows: contenders.map(({ id, name, kind }) => ({ id, name, kind, ...without(ineligible) })), measures, ineligible };
  const input = { set, account, history, settings };
  const { capital } = account;
  const times = set.bars.map((bar) => bar.time);
  const buyHoldPct = netPct(buyAndHold(input).equity, capital);
  const rows = contenders.map(({ strategy: tried, ...row }) => {
    const result = simulate({ ...input, strategy: tried });
    return { ...row, ...outcome(statistics(result, { capital, interval }), buyHoldPct, curveOf(times, result.equity, capital)) };
  });
  return { rows, measures, ineligible: null };
}

const latestOf = (items) => items.map(({ history }) => history.as_of || history.market_days?.at(-1) || lastDayOf(history)).sort().at(-1);

/** One security over the common period: its runs, or why it has none. */
function trial({ history, intraday }, { interval, period, range = null, settings }, until) {
  const set = barsFor(history, intraday, interval, period, { until, range });
  return { history, set, ineligible: eligibility({ history, set, settings }), measures: set.all.length ? measuresOf(history, set, settings) : null };
}

const runBoth = ({ history, set }, { strategy, settings }, account) => {
  const input = { set, account, history, settings };
  return { result: simulate({ ...input, strategy }), hold: buyAndHold(input) };
};

function securityRow({ history, set, measures, ineligible }, runs, { interval }, capital) {
  const row = { id: history.ticker, ticker: history.ticker, name: history.name, sector: history.sector, halted: history.halted, measures };
  if (ineligible) return { ...row, ...without(ineligible) };
  return { ...row, ...outcome(statistics(runs.result, { capital, interval }), netPct(runs.hold.equity, capital), curveOf(set.bars.map((bar) => bar.time), runs.result.equity, capital)) };
}

const eligibleFirst = (rows) => [...rows.filter((row) => !row.ineligible), ...rows.filter((row) => row.ineligible)];

/** The strategy on each of `items`: [{ history, intraday }], over one common period. */
export function compareSecurities({ items, ...options }) {
  const until = latestOf(items);
  return { rows: eligibleFirst(items.map((item) => {
    const tried = trial(item, options, until);
    return securityRow(tried, tried.ineligible ? null : runBoth(tried, options, options.account), options, options.account.capital);
  })) };
}

/** The sum of the members' lines on every date any of them has; before its first a member is its share of the money. */
function addLines(members, read, share) {
  const times = [...new Set(members.flatMap(({ set }) => set.bars.map((bar) => bar.time)))].sort((a, b) => a - b);
  const sum = Array(times.length).fill(0);
  for (const member of members) {
    const line = read(member);
    let at = -1;
    times.forEach((time, i) => {
      while (member.set.bars[at + 1]?.time <= time) at += 1;
      sum[i] += at < 0 ? share : line[at];
    });
  }
  return { times, sum };
}

const adding = (members, read) => members.reduce((sum, member) => sum + read(member.runs.result), 0);
const averageOf = (rows, key) => {
  const known = rows.map((row) => row.measures?.[key]).filter((value) => value != null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
};

function industryRow(sector, tried, options) {
  const { capital } = options.account;
  const tested = tried.filter((member) => !member.ineligible);
  const share = capital / tested.length;
  for (const member of tested) member.runs = runBoth(member, options, { ...options.account, capital: share });
  const members = eligibleFirst(tried.map((member) => securityRow(member, member.runs, options, share)));
  const row = { id: sector, sector, name: tried[0].history.sector_label || sector, members, count: tested.length,
    measures: { turnover: members.reduce((sum, { measures }) => sum + (measures?.turnover || 0), 0), sharePct: averageOf(members, "sharePct"), rsi: averageOf(members, "rsi"), trendPct: averageOf(members, "trendPct"), level: null } };
  if (!tested.length) return { ...row, best: null, ...without(members[0].ineligible) };
  const { times, sum } = addLines(tested, ({ runs }) => runs.result.equity, share);
  const hold = addLines(tested, ({ runs }) => runs.hold.equity, share).sum;
  const result = {
    equity: sum, trades: tested.flatMap(({ runs }) => runs.result.trades),
    costs: { fees: adding(tested, ({ costs }) => costs.fees), slippage: adding(tested, ({ costs }) => costs.slippage), dividendTax: adding(tested, ({ costs }) => costs.dividendTax) },
    dividends: { received: adding(tested, ({ dividends }) => dividends.received), accrued: adding(tested, ({ dividends }) => dividends.accrued) },
  };
  const stats = statistics(result, { capital, interval: options.interval });
  // Trades of different securities overlap: time in the market is the members' average.
  stats.exposurePct = members.reduce((total, member) => total + (member.stats?.exposurePct || 0), 0) / tested.length;
  const best = members.filter((member) => member.stats).reduce((top, member) => (member.stats.netPct > top.stats.netPct ? member : top));
  return { ...row, best: { ticker: best.ticker, netPct: best.stats.netPct }, ...outcome(stats, netPct(hold, capital), curveOf(times, sum, capital)) };
}

/** The strategy on each industry: its securities get equal shares of the capital and trade apart. */
export function compareIndustries({ items, ...options }) {
  const until = latestOf(items);
  const groups = new Map();
  for (const item of items) {
    const { sector } = item.history;
    if (!groups.has(sector)) groups.set(sector, []);
    groups.get(sector).push(trial(item, options, until));
  }
  return { rows: eligibleFirst([...groups].map(([sector, tried]) => industryRow(sector, tried, options))) };
}
