import React from "react";
import { barsFor } from "../../lib/backtest/bars.js";
import { timeLabel } from "./chart/labels.js";
import { useHistory } from "./data/useMarket.js";
import { useMinutes } from "./data/useMinutes.js";
import { useRecent } from "./data/useRecent.js";
import { result } from "./model/format.js";
import { missingOf, outcomeOf, tradedLately } from "./model/run.js";
import { accountOf } from "./model/state.js";
import { useLayers } from "./ui/Layers.jsx";

/** The data of the chosen security and what the strategy made on it. */
export function useCalculation({ state, settings, lang }) {
  const { ticker, interval, period, strategy } = state;
  const read = useHistory(ticker, lang);
  const { history } = read;
  const minutes = useMinutes(ticker, interval, period, history?.as_of || history?.last_trade || null);
  const { needed, intraday } = minutes;
  const set = React.useMemo(() => (history && (!needed || intraday) ? barsFor(history, intraday, interval, period) : null), [history, needed, intraday, interval, period]);
  const account = React.useMemo(() => (settings ? accountOf(state, settings) : state.account), [state.account, settings]); // eslint-disable-line react-hooks/exhaustive-deps -- of the state only the account is read
  const outcome = React.useMemo(() => outcomeOf({ set: settings ? set : null, strategy, account, history, settings }), [set, strategy, account, history, settings]);
  const missing = React.useMemo(() => missingOf(set, strategy), [set, strategy]);
  return { history, set, minutes, account, outcome, missing, status: read.status, savedOn: read.savedOn, retryHistory: read.retry };
}

/** Why there is no result, in the reader's words and with the way on (§4в). */
export function useObstacle({ state, act, copy, settings, securities, calculation, showSection }) {
  const { status, minutes, outcome, history, set, retryHistory } = calculation;
  const choose = { label: copy.note.choose, run: () => showSection("security") };
  const again = (run) => ({ label: copy.retry, run });
  const { note } = copy;
  if (settings.failed && !settings.data) return { code: "failed", title: note.settingsFailed, text: note.failedMore, action: again(settings.retry) };
  if (!state.ticker) return securities.failed ? { code: "failed", title: copy.search.failed, text: note.failedMore, action: again(securities.retry) } : { code: "loading" };
  if (status === "unknown") return { code: "unknown", title: note.unknown(state.ticker), text: note.unknownMore, action: choose };
  if (status === "failed") return { code: "failed", title: note.failed, text: note.failedMore, action: again(retryHistory) };
  if (minutes.failed) return { code: "failed", title: note.minutes, text: note.failedMore, action: again(minutes.retry) };
  const { obstacle } = outcome;
  if (!obstacle || obstacle.code === "loading") return obstacle;
  if (obstacle.code === "short") return { code: "short", title: note.little, text: note.littleMore(history.candles.length, settings.data.min_history_days), action: choose };
  if (obstacle.code === "thin") {
    const { traded, of } = tradedLately(history, settings.data.liquidity.window_days, set.until);
    return { code: "thin", title: note.few, text: note.fewMore(traded, of), action: choose };
  }
  if (obstacle.code === "empty") {
    return minutes.needed ? { code: "empty", title: note.minutesEmpty, text: note.emptyMore, action: { label: note.longer, run: () => { act({ type: "interval", interval: "D" }); act({ type: "period", period: "max" }); } } }
      : { code: "empty", title: note.empty, text: note.emptyMore, action: state.period === "max" ? choose : { label: note.longer, run: () => act({ type: "period", period: "max" }) } };
  }
  return { code: "error", title: note.failedCalc, text: note.failedMore, action: choose };
}

const typing = (element) => element instanceof Element && Boolean(element.closest("input, textarea, select, [contenteditable='true']"));

/** The parts of the screen the reader moves between, and the «/» key of the search. */
export function usePlaces({ act }) {
  const { phone, show, hide } = useLayers();
  const [section, setSection] = React.useState("strategy");
  const [tab, setTab] = React.useState("overview");
  const [check, setCheck] = React.useState("mc");
  const [compareMode, setCompareMode] = React.useState("strategies");
  const [drawing, setDrawing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [recent, remember] = useRecent();
  const searchRef = React.useRef(null), reportRef = React.useRef(null);
  const showSection = React.useCallback((id) => {
    if (phone) show("settings");
    setSection(id);
    // The field can be typed in once its section has opened.
    if (id === "security") requestAnimationFrame(() => requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: phone })));
  }, [phone, show]);
  const openSecurity = React.useCallback((ticker) => { remember(ticker); act({ type: "ticker", ticker }); }, [act, remember]);
  const showReport = React.useCallback(() => {
    hide();
    // After the sheet has let the page go.
    requestAnimationFrame(() => requestAnimationFrame(() => reportRef.current?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })));
  }, [hide]);
  React.useEffect(() => {
    const onKey = (event) => {
      if (!(event.key === "/" || (event.code === "Slash" && !event.shiftKey)) || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || typing(event.target)) return;
      if (document.body.classList.contains("bt-touring")) return;
      event.preventDefault();
      showSection("security");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showSection]);
  return { section, setSection, showSection, tab, setTab, check, setCheck, compareMode, setCompareMode, drawing, setDrawing, saving, setSaving, recent, remember, openSecurity, searchRef, reportRef, showReport };
}

export function resultOf({ stats }, state, copy, lang) {
  if (!stats) return { resultText: "—", resultTone: "", savedResult: null };
  return {
    resultText: result(stats.netPct, lang), resultTone: stats.net > 0 ? "is-up" : stats.net < 0 ? "is-down" : "",
    savedResult: { net_pct: Number(stats.netPct.toFixed(2)), where: `${state.ticker}, ${timeLabel(state, copy)}` },
  };
}
