"""The outside opinion the backtest engine is checked against (tz-backtest.md §8, 1-2).

Trades come from backtesting.py and indicators from TA-Lib, neither of which the site
uses. The result is kept in tests/fixtures/backtest_reference.json and compared by
tests/backtest-reference.test.js; run this again only to change the cases:

    python -m venv /tmp/ref && /tmp/ref/bin/pip install backtesting==0.6.6 TA-Lib==0.8.4
    /tmp/ref/bin/python tests/reference/backtest_reference.py <folder>

The folder holds URTS.json, UZTL.json and HMKB.json: openinfo.uz's
/iuzse/conclusions/ answers for the three shares.
"""
import json
import sys
from pathlib import Path

import backtesting.backtesting as engine
import numpy as np
import pandas as pd
import talib
from backtesting import Backtest, Strategy

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from corporate_actions import adjust_history  # noqa: E402

ISINS = {"URTS": "UZ7043200003", "UZTL": "UZ7047110000", "HMKB": "UZ7011340005"}
ROWS, PERIOD = 900, 600                       # candles kept, and the last of them that are traded
CASH, FEE, SLIP = 1e8, 0.0025, 0.003
NEVER = 1e-9


def daily(folder, ticker):
    rows = json.loads((Path(folder) / f"{ticker}.json").read_text())["results"]
    rows, _ = adjust_history(sorted(rows, key=lambda r: r["date"]), ticker, ISINS[ticker])
    kept = {}
    for r in rows:
        inside = r["low"] * 0.99999 <= min(r["open"], r["close"]) and max(r["open"], r["close"]) <= r["high"] * 1.00001
        if r["low"] > 0 and inside:
            kept[r["date"]] = [r["date"], r["open"], max(r["high"], r["open"], r["close"]),
                               min(r["low"], r["open"], r["close"]), r["close"], r["trading_volume"]]
    frame = pd.DataFrame(list(kept.values())[-ROWS:], columns=["date", "Open", "High", "Low", "Close", "Volume"])
    return frame.set_index(pd.to_datetime(frame.pop("date")))


def indicators(d, reported):
    close, high, low = (d[k].to_numpy(float) for k in ("Close", "High", "Low"))
    volume = d["Volume"].to_numpy(float)
    upper, middle, lower = talib.BBANDS(close, 20, 2, 2, 0)
    macd = talib.EMA(close, 12) - talib.EMA(close, 26)
    return {
        "close": close, "vol": volume, "rsi": talib.RSI(close, 14), "bbu": upper, "bbm": middle, "bbl": lower,
        **{f"sma{n}": talib.SMA(close, n) for n in (20, 50, 200)}, "ema": talib.EMA(close, 20), "macd": macd,
        "macds": pd.Series(np.r_[np.full(25, np.nan), talib.EMA(macd[25:], 9)]).to_numpy(),
        "stk": talib.STOCHF(high, low, close, 14, 1, 0)[0], "vsma": talib.SMA(volume, 20),
        "hh40": pd.Series(talib.MAX(high, 40)).shift().to_numpy(), "hh20": pd.Series(talib.MAX(high, 20)).shift().to_numpy(),
        "ll20": pd.Series(talib.MIN(low, 20)).shift().to_numpy(),
        **reported,
    }


def reports(d):
    """Made-up filings, a quarter apart: what the engine knows of them is the test."""
    dates = [d.index[0] + pd.Timedelta(days=30 + 91 * i) for i in range(16)]
    growth = [35, -8, 24, 60, -20, 5, 28, 41, -3, 22, 19, -15, 33, 27, -40, 21]
    filed = pd.DataFrame({"filed": dates, "rnp": growth})
    known = pd.merge_asof(pd.DataFrame({"at": d.index}), filed, left_on="at", right_on="filed")
    return ([{"date": f"{a:%Y-%m-%d}", "net_income_yoy": b, "income_yoy": None} for a, b in zip(dates, growth)],
            {"rdays": (known["at"] - known["filed"]).dt.days.to_numpy(float), "rnp": known["rnp"].to_numpy(float)})


def crossed(a, b, up):
    a, b = np.asarray(a, float), np.broadcast_to(np.asarray(b, float), len(a))
    side = np.sign(a - b)
    was = np.r_[np.nan, side[:-1]]
    return (side > 0) & (was <= 0) if up else (side < 0) & (was >= 0)


def rules(v):
    return {
        "sma": (crossed(v["sma20"], v["sma50"], True), crossed(v["sma20"], v["sma50"], False)),
        "rsi": (crossed(v["rsi"], 30, False), crossed(v["rsi"], 70, True)),
        "macd": (crossed(v["macd"], v["macds"], True), crossed(v["macd"], v["macds"], False)),
        "bb": (crossed(v["close"], v["bbl"], False), crossed(v["close"], v["bbm"], True)),
        "don": (crossed(v["close"], v["hh40"], True), crossed(v["close"], v["ll20"], False)),
        "trsi": ((v["close"] > v["sma200"]) & crossed(v["rsi"], 40, False), crossed(v["rsi"], 70, True)),
        "stk": (crossed(v["stk"], 20, False), crossed(v["stk"], 80, True)),
        "vbo": (crossed(v["close"], v["hh20"], True) & (v["vol"] > v["vsma"]), crossed(v["close"], v["sma20"], False)),
        "golden": (crossed(v["sma50"], v["sma200"], True), crossed(v["sma50"], v["sma200"], False)),
        "rep": ((v["rdays"] < 5) & (v["rnp"] > 20), (v["rnp"] < 0) | crossed(v["close"], v["sma50"], False)),
    }


def cost(size, price):
    """The fee; on the way out also the slippage, which backtesting.py takes on entry only (spread)."""
    leaving = sys._getframe(1).f_code.co_name == "_close_trade"
    return abs(size) * price * (SLIP + FEE * (1 - SLIP) if leaving else FEE)


def trade(d, buy, sell, stop, take):
    # One more flat day at the last close: backtesting.py sells at an open, the site at the close.
    end = pd.DataFrame([[d["Close"].iloc[-1]] * 4 + [0]], columns=d.columns, index=[d.index[-1] + pd.Timedelta(days=1)])
    last = len(d) - 1

    class Rules(Strategy):
        def init(self):
            pass

        def next(self):
            i = len(self.data) - 1
            if i >= last or sell[i]:
                self.position.close()
            elif buy[i] and not self.position:
                self.buy(size=1 - 1e-12, sl=NEVER, tp=1 / NEVER)

    opened = engine._Broker._open_trade

    def with_exits(broker, price, size, sl, tp, *rest):
        opened(broker, price, size, price * (1 - stop / 100) if stop else sl, price * (1 + take / 100) if take else tp, *rest)

    engine._Broker._open_trade = with_exits
    try:
        got = Backtest(pd.concat([d, end]), Rules, cash=CASH, spread=SLIP, commission=cost, finalize_trades=True).run()
    finally:
        engine._Broker._open_trade = opened
    days = [f"{t:%Y-%m-%d}" for t in d.index]
    return {"final": round(got["Equity Final [$]"], 2),
            "trades": [[days[a], days[min(b, last)], int(n)] for a, b, n in
                       got["_trades"][["EntryBar", "ExitBar", "Size"]].itertuples(index=False)]}


def main(folder):
    out = {"cash": CASH, "fee_pct": FEE * 100, "slippage_pct": SLIP * 100, "period": PERIOD, "series": {}}
    for ticker in ISINS:
        d = daily(folder, ticker)
        filed, reported = reports(d)
        values = indicators(d, reported)
        sampled = [*range(0, len(d), 47), len(d) - 1]
        results = {}
        for name, (buy, sell) in rules(values).items():
            cut = slice(len(d) - PERIOD, None)
            for risk, (stop, take) in {"": (0, 0), "+risk": (8, 20)}.items():
                results[name + risk] = trade(d.iloc[cut], buy[cut], sell[cut], stop, take)
        out["series"][ticker] = {
            "candles": [[f"{t:%Y-%m-%d}", *(round(x, 6) for x in row)] for t, row in zip(d.index, d.itertuples(index=False))],
            "reports": filed, "sampled": sampled, "results": results,
            "indicators": {k: [None if np.isnan(v[i]) else round(float(v[i]), 6) for i in sampled] for k, v in values.items()},
        }
    text = json.dumps(out, separators=(",", ":"))
    (ROOT / "tests/fixtures/backtest_reference.json").write_text(text + "\n")
    print(len(text), {t: {k: (len(r["trades"]), r["final"]) for k, r in s["results"].items()} for t, s in out["series"].items()})


if __name__ == "__main__":
    main(sys.argv[1])
