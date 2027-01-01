# Chart and backtest: how the work is divided

`tz-chart.md` and `tz-backtest.md` are the specifications of 25.12.2026. They are
implemented 1:1. "Этап 2" items are out of scope. Every visible text exists in
Russian (the specification's wording), Uzbek and English.

## Decisions where a specification meets the site

- The period/interval rule of `tz-chart.md` §3 replaces the one of 23.12.2026
  ("a period never changes the interval"): the two adjust to each other.
- The backtest follows the table of `tz-backtest.md` §5a instead (greyed buttons).
- The site's header, fonts, colours and components stay. The prototype shows
  behaviour, not styling.
- Signed-out visitors use both screens through the existing guest pass; what they
  save stays in the browser and moves to the profile at sign-in.
- «Капитализация эмитента» stays until the owner confirms its removal (§7).
- The SMA(20) block, its endpoint and `technical_backtest.py` go: §9 replaces them.
- Values nobody has approved are not invented. Dividend tax: empty. Settlement
  days: a setting, 0 until the exchange's rule is confirmed. Liquidity thresholds:
  the specification's preliminary ones, in settings.
- Prices are restated for splits once, by `corporate_actions.adjust_history`.

## Backend (branch `cb-engine`)

Money in сум, times ISO, prices restated onto today's share.

- `GET /api/backtest/settings` → `{ok, liquidity:{window_days, participation_pct,
  buy_days, levels:{turnover:[1e8,1e7], share:[90,60], trades:[20,5]}, slippage_pct:{high:0,
  medium:1, low:2.5}}, record_lag_days:3, pay_lag_days:60, settlement_days, dividend_tax_pct:null,
  min_traded_of_60:20, min_history_days:60, jump_pct:40}`
- `GET /api/backtest/securities` → `{ok, as_of, items:[{ticker, name, sector, sector_label, type,
  price, change_pct, change_year_pct, level:1|2|3|null, halted:bool, last_trade,
  unplayable:null|{code:"short", has, need}|{code:"thin", has, need, of}}]}`; `unplayable` is why the
  simulation refuses the share: how many days with trades it has, and how many it needs.
- `GET /api/backtest/history/{ticker}` → `{ok, ticker, name, sector, type, as_of, stale:bool,
  candles:[[date, open, high, low, close, qty, turnover, trades]], market_days:[date],
  adjustments:[], unverified_days:[date], rejected:int, halted:bool, last_trade,
  dividends:[{decision, record, record_estimated, pay, pay_estimated, amount, yield_pct}],
  reports:[{date, period, income, income_kind, net_income, income_yoy, net_income_yoy}]}`
- `GET /api/backtest/histories?tickers=A,B` → `{ok, items:{A:<history>}}`, bounded, for «Сравнение». The page
  (`data/loadAll.js`) asks again only for the batches that failed, in smaller ones, after 0.5, 1.5 and 4 s; a share
  that is not in an answer is not asked for again. While some are still missing no industry has a result.
- Within the day: the existing `GET /api/intraday/{ticker}?interval=`.
- Every name comes in the language of `?lang=ru|uz|en` (Russian without it). A history also has
  `sector_label`, and a dividend `decision_estimated`.
- `GET /api/backtest/simulation?ticker=&hidden=true&start=3y|2y|1y|random&drawn=` → `{ok, token, drawn, hidden,
  security:{ticker, name, sector, sector_label, type}|null, shown:60, past:[<day>], days_left,
  about:{halted, unverified, start:null|{why:"history", from}|{why:"halted"}}|null}`: the last of
  `past` is day 0, those before the last 60 are for the indicators. Without a ticker the share is drawn
  by lot among those of medium or high liquidity on the day the game starts: the day asked for, or the first such
  one within 60 sessions after it (20 for `1y`). The days are prepared in the
  background (`server/backtest/playing.py`). `drawn` is a sealed memo of the last five shares played, named ones
  too, always of one length; sent back with the next start it keeps them out of the lot, the oldest first let in again when
  no other is left. One that cannot be read is ignored. It does not open as a token, nor a token as it. `about` says what is unusual about an open share and why the start
  is not where it was asked for; it is null when hidden. 404; 422 `{detail:{code:"short"|"thin"}}`; 503
  `{detail:{code:"nothing"}}` when no share suits.
- `GET /api/backtest/simulation/next?token=` → `{ok, token, day:<day>, days_left, over}`; with the last
  day `over:true`, `token:null` and `security, start, end, dates` (of every day given). A day is what
  `simulation.js` takes: `turnover` is the day's own, `typical` what usually changes hands (§4а); `time` is null in the hidden mode. The token is sealed, lives 30 days and can be
  used again: the first one starts the same simulation anew. 400 `restart`; 409 `restated` (a split since).
  Nothing in an answer reveals a later day, and in hidden mode neither the security nor the dates (§6д, check 9).
- `GET|PUT /api/chart-drawings/{ticker}` → `{ok, items, revision}`; `GET|PUT /api/chart-settings`
  → `{ok, settings:{indicators:[]}}`; `GET|POST /api/backtest/strategies`,
  `PATCH|DELETE /api/backtest/strategies/{id}`, at most 50. Member accounts only. Drawings are sent
  with the `revision` they were read with; 409 when another device has changed them.

## Engine (branch `cb-engine`, `frontend/src/lib/backtest/`)

Pure ES modules, no DOM, no React, tested with `node --test`.

- `bars.js`: `barsFor(history, intraday, interval, period)` → `{bars, full, offset}`; `ALLOWED`,
  `DEFAULT_PERIOD`; a bar is `{time, open, high, low, close, volume, turnover, trades}`, time in seconds.
- `indicators.js`: `INDICATORS`, `INDICATOR_ORDER`, `OPERATORS`, `ruleText(rule, lang)`, `series(set, operand, context)`.
- `templates.js`: `TEMPLATES` (11) and `GROUPS`.
- `engine.js`: `runBacktest({set, strategy, account, history, settings})` → `{trades, equity, drawdown, buyHold,
  costs, dividends, liquidity, openPosition}`; `strategy = {buy, sell, buyMode, sellMode, hold, stop, take, maxHold,
  partPct, partGain}`; `account = {capital, sizePct, feePct, minFee, slippagePct, dividends, dividendTaxPct,
  liquidity, participationPct}`.
- `stats.js`: `statistics(result, …)`, `trust(result, …)`, `reportReaction(history)`.
- `liquidity.js`: `levelAt(history, date, settings)`, `daysToSell(…)`; `eligibility.js`: why a security has no result.
- `montecarlo.js`, `optimize.js`, `compare.js`; `worker.js` for what takes over 100 ms.
  `parameters(strategy, interval)`: no two texts alike, and the longest holding in what the interval counts.
- `simulation.js`: the order book and accounting of §6д, one `step(state, bar)` at a time.
- `simulation.js` also gives `courseOf(state)` → `{values, maxFallPct}`, the account day by day.
- Own dates of a test: `from=YYYY-MM-DD&to=YYYY-MM-DD` in the address, `{from, to}` in place of the period in
  `barsFor`, the comparison and the optimization; at least 5 trading days, inside the security's history.
- `address.js`: `readAddress(search)`, `writeAddress(state)` for §2 and §6в. `misread: true` when the address
  names a strategy or rules that are not known; with none of them read, the first template is there.

## Screens

- Branch `cb-chart`: `frontend/src/shared/` and `frontend/src/charts/` chart files, `features/charts/`,
  `features/company/{Overview,keyStats}`, the rails. Drawings gain `color`;
  `ChartDrawingTools` takes `colors` and `shortcuts`, `useChartDrawings` takes `defaultMagnet`,
  so the backtest reuses them (§6е: 8 colours, magnet on, T R H F M).
- Branch `cb-screen`: `frontend/src/features/backtest/` except `sim/`, routing `/backtest`, header and
  phone menu, server-side page route and title. `sim/` is built on `cb-engine` once the engine is done:
  `<Simulation address onAddress settings onRetrySettings securities lang signedIn apiFetch />`, outside
  `BacktestProvider`. `onAddress({played, account})` takes changes: `played` is the share of the game on the screen, null while it is hidden; `address.asked` (`{ticker, link}`) is a share brought from outside, asked about before a game on another one is replaced; `onRetrySettings` is there when the settings failed.
- The page is a terminal, one under another: the security row (`panel/SecurityRow.jsx`: the share, the search, the
  mode, in the same place in both modes), the top row, the chart, the row of the period (backtest) or of the order
  (simulation), the divider, the tabs. From 1360×960 all of it is seen without scrolling; up to 900 px it is one
  column, without the divider and with nothing pinned to the bottom. One window is open at a time (`ui/Layers.jsx`).
- The tabs of the backtest: overview, figures, trades, reliability, comparison; of the simulation: account, orders,
  trades (`ui/Tabs.jsx`). The divider's height is kept in `localStorage["uz_backtest_report_height"]` and `uz_backtest_sim_height`.
- The simulation's conditions take effect by their button: at once before the first order, with a new game after it.
  Another share in the middle of a game is asked about over the chart; the game put away can be brought back for 7 s.
- The simulation keeps its game in `localStorage["uz_backtest_sim"]` and its choices, with `drawn`, in `uz_backtest_sim_prefs`;
  a share the reader picked is never hidden, only a random one is, so there is no such choice to keep;
  its drawings are its own and go with a new game.
- Leaving the chart: `/backtest?t=UZTL&iv=D&per=1y&from=chart`. «← График» returns to the address
  kept in `sessionStorage["uz_chart_return"]`.
