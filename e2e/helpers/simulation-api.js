// The simulation's two endpoints as the server gives them (docs/chart-backtest/contract.md):
// a start with the days before it, then one day for each token. The token is the day's number.
import { SETTINGS, historyOf, walk, weekdays } from "../../tests/backtest-history.js";
import { backtestApi } from "./backtest-api.js";

const WARM = 59;
export const SHARE = { ticker: "HMKB", name: "Hamkorbank" };
const DATES = weekdays(700, "2024-01-02");
const WALK = historyOf(walk(700, 11), { days: DATES, quantity: 2e5 }).candles;

/** The day `n` of the game (0: the last before the first move), made of a random walk unless `days[n]` says otherwise. */
function dayOf(n, { days = {}, hidden, base = 200 }) {
  const [date, open, high, low, close, volume] = WALK[base + n];
  const day = { time: hidden ? null : Date.parse(`${date}T00:00:00Z`) / 1000, open, high, low, close, volume, level: 3, turnover: volume * close, typical: volume * close, events: [], ...days[n] };
  return { ...day, events: day.events.map(({ date: _date, ...event }) => (hidden ? { ...event, ...(event.period ? { period: event.period.slice(4).replace("Q4", "FY") } : null) } : { ...event, date })) };
}

export const flat = (price, rest = {}) => ({ open: price, high: price, low: price, close: price, volume: 1e6, turnover: 1e6 * price, typical: 1e6 * price, ...rest });
export const flatDays = (count, price = 100) => Object.fromEntries(Array.from({ length: count + WARM + 1 }, (_, i) => [i - WARM, flat(price)]));

/**
 * backtestApi with a simulation of `length` days. `sim` may be changed as the test goes:
 * { refuse: { start | next: { status, code } | "offline" }, delay, days: { [n]: part of a day } };
 * `about` is what an open share is said to have unusual about it. `asked` lists the days asked for, `most` is how many requests for a day were on their way at once.
 */
export async function simulationApi(page, { length = 40, days = {}, sim: given = {}, ...options } = {}) {
  const sim = { refuse: {}, delay: 0, about: { halted: false, unverified: false, start: null }, days, length, ...given }, asked = [], starts = [];
  const seen = { now: 0, most: 0 };
  const api = await backtestApi(page, { settings: SETTINGS, never: true, ...options });
  const refused = async (route, kind) => {
    const no = sim.refuse[kind];
    if (!no) return false;
    if (no === "offline") await route.abort("internetdisconnected");
    else await route.fulfill({ status: no.status, json: { ok: false, detail: no.code ? { code: no.code } : "no" } });
    return true;
  };
  await page.route("**/api/backtest/simulation?**", async (route) => {
    const query = new URL(route.request().url()).searchParams, hidden = query.get("hidden") === "true";
    starts.push(Object.fromEntries(query));
    if (await refused(route, "start")) return;
    const past = Array.from({ length: WARM + 1 }, (_, i) => dayOf(i - WARM, { ...sim, hidden }));
    await route.fulfill({ headers: { "Cache-Control": "no-store" }, json: { ok: true, token: `${hidden}.0`, hidden, security: hidden ? null : { ...SHARE, ticker: query.get("ticker") || SHARE.ticker }, shown: 60, drawn: `memo-${starts.length}`, about: hidden ? null : sim.about, past, days_left: sim.length } });
  });
  await page.route("**/api/backtest/simulation/next?**", async (route) => {
    const [hidden, before] = new URL(route.request().url()).searchParams.get("token").split("."), n = Number(before) + 1, over = n === sim.length;
    asked.push(n);
    seen.now += 1;
    seen.most = Math.max(seen.most, seen.now);
    try {
      if (await refused(route, "next")) return;
      if (sim.delay) await new Promise((resolve) => { setTimeout(resolve, sim.delay); });
      await route.fulfill({ headers: { "Cache-Control": "no-store" }, json: { ok: true, token: over ? null : `${hidden}.${n}`, day: dayOf(n, { ...sim, hidden: hidden === "true" }), days_left: sim.length - n, over,
        ...(over ? { security: SHARE, start: DATES[200], end: DATES[200 + n], dates: DATES.slice(200 - WARM, 201 + n) } : null) } });
    } catch { /* the page has left */ } finally { seen.now -= 1; }
  });
  return { ...api, sim, asked, starts, seen, closeOf: (n) => dayOf(n, sim).close, dates: DATES.slice(200) };
}

export async function openSimulation(page, search = "?mode=sim") {
  await page.goto(`/backtest${search}`);
  await page.getByTestId("sim-chart").waitFor();
}
export const dayNow = async (page) => Number(await page.getByTestId("bt-sim").getAttribute("data-day"));
/** One day on, and it has come. */
export async function nextDay(page, times = 1) {
  for (let i = 0; i < times; i += 1) {
    const before = await dayNow(page);
    await page.getByTestId("sim-next").click();
    await page.locator(`[data-testid=bt-sim][data-day="${before + 1}"]`).waitFor();
  }
}
