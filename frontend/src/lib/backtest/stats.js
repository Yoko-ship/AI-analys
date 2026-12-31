// The report on a run: its figures, how far to trust them, and how the price met reports.
import { barsPerYear, isoOf } from "./bars.js";
import { copy, countText, numberText } from "./copy.js";
import { lowerBound } from "./liquidity.js";

const total = (items, read) => items.reduce((sum, item) => sum + read(item), 0);
const mean = (items, read) => (items.length ? total(items, read) / items.length : 0);
const over = (value, by) => (by ? value / by : 0);

function deepestFall(equity, capital) {
  let peak = capital;
  let money = 0;
  let percent = 0;
  for (const value of equity) {
    peak = Math.max(peak, value);
    money = Math.min(money, value - peak);
    percent = Math.min(percent, (value / peak - 1) * 100);
  }
  return { money, percent };
}

/** Candles with a position, each counted once though a sold part has a row of its own. */
function heldCandles(trades) {
  let held = 0;
  let until = -1;
  for (const { entryIndex, exitIndex } of [...trades].sort((a, b) => a.entryIndex - b.entryIndex || a.exitIndex - b.exitIndex)) {
    held += Math.max(0, exitIndex - Math.max(until + 1, entryIndex) + 1);
    until = Math.max(until, exitIndex);
  }
  return held;
}

function losingStreak(trades) {
  let longest = 0;
  let now = 0;
  for (const { pnl } of trades) {
    now = pnl <= 0 ? now + 1 : 0;
    longest = Math.max(longest, now);
  }
  return longest;
}

/** Sharpe and Sortino, scaled to a year of `perYear` candles. */
function ratios(equity, perYear) {
  const returns = equity.slice(1).map((value, i) => value / equity[i] - 1);
  const average = mean(returns, (value) => value);
  const spread = Math.sqrt(mean(returns, (value) => (value - average) ** 2));
  const fall = Math.sqrt(mean(returns, (value) => Math.min(value, 0) ** 2));
  return { sharpe: over(average, spread) * Math.sqrt(perYear), sortino: over(average, fall) * Math.sqrt(perYear) };
}

/** Every figure of «Все показатели». Percentages are in percent, falls are negative. */
export function statistics(result, { capital, interval }) {
  const { trades, equity, costs, dividends } = result;
  const perYear = barsPerYear(interval);
  const final = equity.at(-1) ?? capital;
  const net = final - capital;
  const won = trades.filter((trade) => trade.pnl > 0);
  const lost = trades.filter((trade) => trade.pnl <= 0);
  const grossProfit = total(won, (trade) => trade.pnl);
  const grossLoss = -total(lost, (trade) => trade.pnl);
  const fall = deepestFall(equity, capital);
  const cagr = equity.length ? ((Math.max(final, 1) / capital) ** (perYear / equity.length) - 1) * 100 : 0;
  const averageWin = mean(won, (trade) => trade.pnl);
  const averageLoss = mean(lost, (trade) => trade.pnl);
  const results = trades.map((trade) => trade.pnlPct);
  return {
    capital, final, net, netPct: (net / capital) * 100, cagr,
    grossProfit, grossLoss, profitFactor: grossLoss ? grossProfit / grossLoss : grossProfit ? Infinity : 0,
    maxDrawdown: fall.money, maxDrawdownPct: fall.percent, recovery: over(net, -fall.money), calmar: over(cagr, -fall.percent),
    ...ratios(equity, perYear),
    trades: trades.length, wins: won.length, winRate: over(won.length, trades.length) * 100,
    average: mean(trades, (trade) => trade.pnl), averagePct: mean(trades, (trade) => trade.pnlPct),
    averageWin, averageLoss, payoff: over(averageWin, -averageLoss),
    best: results.length ? Math.max(...results) : 0, worst: results.length ? Math.min(...results) : 0,
    losingStreak: losingStreak(trades), averageSeconds: mean(trades, (trade) => trade.seconds),
    exposurePct: over(heldCandles(trades), equity.length) * 100,
    fees: costs.fees, slippage: costs.slippage, dividendTax: costs.dividendTax, dividends: dividends.received, dividendsAccrued: dividends.accrued,
  };
}

const LOW = 1;
const MEDIUM = 2;
const HIGH = 3;
export const TRUST_LEVELS = { 1: copy("низкое", "past", "low"), 2: copy("среднее", "o‘rta", "medium"), 3: copy("высокое", "yuqori", "high") };
const LEAST_DAYS = 60;

const tradedDays = (history, bars) => (bars.length
  ? lowerBound(history.candles, `${isoOf(bars.at(-1).time)}~`, ([date]) => date) - lowerBound(history.candles, isoOf(bars[0].start ?? bars[0].time), ([date]) => date) : 0);

const LEVELS = { [MEDIUM]: ["средняя", "o‘rtacha", "medium"], [HIGH]: ["высокая", "yuqori", "high"] };

function* doubts({ trades, liquidity, openPosition }, days, levelNow) {
  const { level, enabled, wanted, tooDear, filledPct, longestSellDays, unsold } = liquidity;
  if (days < LEAST_DAYS) {
    const count = countText(days);
    yield [LOW, "few_days", copy(`в периоде всего ${count.ru} с торгами`, `davrda atigi ${count.uz} savdo bo‘lgan`, `only ${count.en} with trades in the period`)];
  }
  // The level beside the ticker is today's: where they differ, the reason says both.
  const [ru, uz, en] = levelNow > level && LEVELS[levelNow] || [];
  if (level === 1) yield [LOW, "low_liquidity", ru ? copy(`на даты сделок бумагу торговали редко, сейчас ликвидность ${ru}`, `bitimlar kunlarida qog‘oz kam savdo qilingan, hozir likvidlik ${uz}`, `the security traded rarely on the dates of the trades, liquidity is ${en} now`)
    : copy("бумагу редко торгуют", "qog‘oz kam savdo qilinadi", "the security trades rarely")];
  if (level === 2) yield [MEDIUM, "medium_liquidity", ru ? copy(`на даты сделок ликвидность была средняя, сейчас ${ru}`, `bitimlar kunlarida likvidlik o‘rtacha bo‘lgan, hozir ${uz}`, `liquidity was medium on the dates of the trades, it is ${en} now`)
    : copy("ликвидность средняя", "likvidlik o‘rtacha", "liquidity is medium")];
  if (!enabled && level < 3) yield [LOW, "liquidity_off", copy("учёт ликвидности выключен", "likvidlik hisobga olinmayapti", "liquidity is not taken into account")];
  if (wanted > 0 && !tooDear && filledPct < 95) {
    const short = filledPct < 70;
    const share = numberText(filledPct, "ru", 0);
    yield [short ? LOW : MEDIUM, "bought", copy(`купить удавалось ${short ? "только " : ""}на ${share}% нужной суммы`,
      `kerakli summaning ${short ? "atigi " : ""}${share}% ini sotib olish mumkin bo‘ldi`, `${short ? "only " : ""}${share}% of the intended amount could be bought`)];
  }
  if (longestSellDays > 4) {
    const long = longestSellDays > 14;
    const count = countText(Math.ceil(longestSellDays));
    yield [long ? LOW : MEDIUM, "slow_sale", copy(`одна из продаж ${long ? "растянулась на" : "заняла"} ${count.ru}`, `sotuvlardan biri ${count.uz} davom etdi`, `one of the sales took ${count.en}`)];
  }
  if (unsold > 0) yield [LOW, "unsold", copy("к концу периода продать всё не успели", "davr oxirigacha hammasini sotib ulgurilmadi", "not everything was sold by the end of the period")];
  if (openPosition?.halted) yield [LOW, "halted", copy("торги прекращены, продать могло не получиться", "savdolar to‘xtatilgan, sotib bo‘lmasligi mumkin edi", "trading has stopped, selling might not have been possible")];
  if (trades.length < 10) yield [MEDIUM, "few_trades", copy(`мало сделок: ${trades.length}`, `bitimlar kam: ${trades.length}`, `few trades: ${trades.length}`)];
}

/**
 * How far to trust a result (§4а): { level: 1 low | 2 medium | 3 high, reasons:
 * [{ level, code, text }] the gravest first, days, muted }. `muted`: too few traded
 * days for the figures to be coloured. `levelNow`: the liquidity of today.
 */
export function trust(result, { set, history, levelNow = null }) {
  const days = tradedDays(history, set.bars);
  const reasons = [...doubts(result, days, levelNow)].map(([level, code, text]) => ({ level, code, text })).sort((a, b) => a.level - b.level);
  return { level: reasons[0]?.level ?? HIGH, reasons, days, muted: days < LEAST_DAYS };
}

const REACTION_DAYS = 5;

/** How the close moved over five traded days after each report, against the close before it: { count, average (%), positive }. */
export function reportReaction({ candles, reports }) {
  const moves = (reports || []).flatMap(({ date }) => {
    const at = lowerBound(candles, date, (candle) => candle[0]);
    return at > 0 && candles[at + REACTION_DAYS] ? [(candles[at + REACTION_DAYS][4] / candles[at - 1][4] - 1) * 100] : [];
  });
  return { count: moves.length, average: moves.length ? mean(moves, (move) => move) : null, positive: moves.filter((move) => move > 0).length };
}
