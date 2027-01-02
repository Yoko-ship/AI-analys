// The latest exchange session as the block above the share board tells it: its
// totals, the order and colour of its threads, and the search suggestions.
// Takes the rows `prepareMarketRows` made, so every figure is the table's own.
import { roundedDisplayValue } from "./format.js";
import { uzbekDay } from "./dayMonth.js";
import { listingMatcher } from "./listingSearch.js";
import { marketTone } from "./marketData.js";
import { tickerInCyrillic } from "./nameSearch.js";
import { marketRowDay, normalizeMarketDay } from "./valuation.js";

/** Only securities with auction trades count: a row can also carry a newer day
 * because of a negotiated deal, and its turnover then belongs to another session. */
const sofar = (value) => (Number.isFinite(value) && value >= 0 ? value : null);

export function marketSession(rows) {
  const traded = rows.filter((row) => row.tradedToday && marketRowDay(row));
  const day = traded.reduce((latest, row) => {
    const own = marketRowDay(row);
    return !latest || own > latest ? own : latest;
  }, null);
  const securities = traded.filter((row) => marketRowDay(row) === day).map((row) => ({
    ticker: row.ticker, name: row.name || "", row,
    change: Number.isFinite(row.changePercent) ? row.changePercent : null,
    tone: marketTone(row.changePercent),
    // A last print (during the session) brings the day's turnover so far when
    // openinfo told it, and never a count of trades: what it lacks is unknown,
    // not zero.
    turnover: row.last_trade_only ? sofar(row.stockVolume) : row.stockVolume > 0 ? row.stockVolume : 0,
    trades: row.last_trade_only ? sofar(row.stockTradeCount) : row.stockTradeCount > 0 ? row.stockTradeCount : 0,
  })).sort((a, b) => (a.change ?? 0) - (b.change ?? 0) || (b.turnover ?? 0) - (a.turnover ?? 0));
  // With one such security in the session a total is unknown, not smaller.
  const total = (key) => (securities.every((security) => security[key] !== null)
    ? securities.reduce((sum, security) => sum + security[key], 0) : null);
  // Not one known move among traded securities: the count is unknown, not «0 / 0».
  const unknown = securities.length > 0 && securities.every((security) => security.change === null);
  const having = (tone) => (unknown ? null : securities.filter((security) => security.tone === tone).length);
  return {
    day, securities, turnover: total("turnover"), trades: total("trades"),
    advancers: having("good"), decliners: having("danger"),
  };
}

/** Whether a share's last trade is older than the latest session. Compared with the
 * session, not with today: on a day off nothing has traded «today». Unknown is not older. */
export function missedSession(row, sessionDay) {
  const own = normalizeMarketDay(row.last_trade_date) || marketRowDay(row);
  return Boolean(sessionDay && own && own < sessionDay);
}

const DOWN = [224, 128, 111], FLAT = [74, 64, 98], UP = [60, 194, 178], UNKNOWN = [78, 76, 84];
const FULL_AT = 10;

/** Red for a fall, violet at zero, teal for a rise, full strength from ±10 %. */
export function threadColor(percent) {
  if (!Number.isFinite(percent)) return UNKNOWN;
  const share = percent === 0 ? 0 : 0.25 + 0.75 * Math.min(Math.abs(percent), FULL_AT) / FULL_AT;
  const end = percent > 0 ? UP : DOWN;
  return FLAT.map((channel, i) => roundedDisplayValue(channel + (end[i] - channel) * share));
}

const DARK_INK = [8, 6, 14], LIGHT_INK = [255, 255, 255];
const luminance = (rgb) => rgb.map((v) => v / 255)
  .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);

/** The ticker's colour on a thread: whichever of the two reads better there. */
export function threadInk(rgb) {
  // Labels stand at the foot of a thread, where the weave's shading darkens it.
  const ground = luminance(rgb.map((v) => v * 0.8)) + 0.05;
  return ground / (luminance(DARK_INK) + 0.05) >= 1.05 / ground ? DARK_INK : LIGHT_INK;
}

/** Up to `limit` securities for the typed text, found by the table's own rule. */
export function suggestSecurities(query, rows, limit = 6) {
  const typed = String(query ?? "").trim().toLowerCase();
  if (!typed) return [];
  const found = listingMatcher(typed, rows.map((row) => ({ ticker: row.ticker, isin: row.isin, names: [row.name] })));
  // The ticker itself first, in either alphabet: Enter must not open ORFIP for a typed «orfi».
  const begins = (row) => {
    const ticker = row.ticker.toLowerCase();
    if (!ticker.startsWith(typed) && !tickerInCyrillic(typed, ticker)) return 0;
    return ticker.length === typed.length ? 2 : 1;
  };
  const turnover = (row) => (row.tradedToday && row.stockVolume > 0 ? row.stockVolume : 0);
  return rows.filter((row) => row.ticker && found(row.ticker))
    .sort((a, b) => begins(b) - begins(a) || turnover(b) - turnover(a)).slice(0, limit);
}

/**
 * What the opened search panel lists (Б.6): the typed securities, or before a word is
 * typed the session's largest turnovers; `sectorOf` narrows both to the chosen sectors.
 */
export function panelSecurities(query, rows, { sectors = [], sectorOf = () => null, limit = 8 } = {}) {
  const within = sectors.length ? rows.filter((row) => sectors.includes(sectorOf(row.ticker))) : rows;
  if (String(query ?? "").trim()) return suggestSecurities(query, within, limit);
  const turnover = (row) => (row.tradedToday && row.stockVolume > 0 ? row.stockVolume : 0);
  return within.filter((row) => row.ticker).sort((a, b) => turnover(b) - turnover(a) || a.ticker.localeCompare(b.ticker, "en")).slice(0, limit);
}

const TASHKENT = "Asia/Tashkent";
const localeOf = (language) => (language === "en" ? "en-US" : "ru-RU");
const isoDay = (date) => new Intl.DateTimeFormat("en-CA", { timeZone: TASHKENT }).format(date);

/** «16 декабря 2026» and «16:12» — or «17 дек., 09:05» for quotes read on another day. */
export function sessionStamp(day, refreshedAt, language) {
  const write = (date, options) => new Intl.DateTimeFormat(localeOf(language), options).format(date);
  const long = { day: "numeric", month: "long", year: "numeric" };
  const session = /^\d{8}$/.test(day || "") ? `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}` : null;
  const date = !session ? "" : language === "uz" ? uzbekDay(session, long)
    : write(new Date(`${session}T00:00:00Z`), { ...long, timeZone: "UTC" }).replace(/\s*г\.$/, "");
  const read = refreshedAt ? new Date(refreshedAt) : null;
  if (!read || Number.isNaN(read.getTime())) return { date, time: "" };
  const clock = { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TASHKENT };
  if (isoDay(read) === session) return { date, time: write(read, clock) };
  const short = { day: "numeric", month: "short" };
  return { date, time: language === "uz" ? `${uzbekDay(isoDay(read), short)}, ${write(read, clock)}` : write(read, { ...short, ...clock }) };
}
