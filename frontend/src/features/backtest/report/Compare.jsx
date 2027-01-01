import React from "react";
import LwCanvas from "../../../charts/LwCanvas.jsx";
import { customFormat } from "../../../charts/lwCore.js";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { timeLabel } from "../chart/labels.js";
import { useBacktest } from "../Context.jsx";
import { useBackground } from "../data/useBackground.js";
import { useHistories } from "../data/useHistories.js";
import { amount, percent, plain } from "../model/format.js";
import { sameStrategy } from "../model/strategy.js";
import { Segmented } from "../ui/Choice.jsx";
import { Busy, Obstacle } from "./Notes.jsx";
import { CompareTable } from "./CompareTable.jsx";
import { bestOf, ordered, tableRow } from "./compareRows.js";
import { tone } from "./tone.js";

const TASK = { strategies: "compareStrategies", securities: "compareSecurities", sectors: "compareIndustries" };

function Curves({ rows, best, isCurrent, viewKey }) {
  const { set, copy, lang, state } = useBacktest();
  const [hidden, setHidden] = React.useState(() => new Set());
  const drawn = rows.filter((row) => row.curve.length && !hidden.has(row.id));
  const spec = React.useMemo(() => {
    const format = customFormat((value) => percent(value, lang, 0));
    return { main: drawn[0]?.id, panes: [], hourly: Boolean(intervalMinutes(set?.interval || state.interval)), series: drawn.map((row) => ({
      key: row.id, kind: "line", data: row.curve,
      options: { color: row.color, lineWidth: row === best || isCurrent(row) ? 3 : 1.5, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat: format },
    })) };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `drawn` is these two
  }, [rows, hidden, best, isCurrent, lang]);
  const toggle = (id) => setHidden((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });
  return (
    <>
      <div className="bt-curves">{drawn.length > 0 && <LwCanvas spec={spec} height={280} lang={lang} viewKey={viewKey} role="img" aria-label={copy.compare.curves} data-testid="bt-curves" />}</div>
      <div className="bt-legend is-buttons" role="group" aria-label={copy.compare.legend}>
        {rows.filter((row) => row.curve.length).map((row) => <button key={row.id} type="button" aria-pressed={!hidden.has(row.id)} onClick={() => toggle(row.id)}><i style={{ background: row.color }} />{row.title}</button>)}</div>
    </>
  );
}

/** The chosen security in a line: its turnover, RSI and place to SMA(200). */
function Measures({ measures: { turnover, rsi, trendPct } }) {
  const { state, copy, lang } = useBacktest(), say = copy.compare;
  return <span>{say.now(state.ticker, amount(turnover, lang))}{rsi != null && <> · {say.rsiNow(plain(rsi, lang, 0))}</>}{trendPct != null && <> · <b className={tone(trendPct)}>{(trendPct >= 0 ? say.above : say.below)(plain(Math.abs(trendPct), lang, 0))}</b></>}</span>;
}

/** What the worker is to compare; null while something of it is missing. */
function useQuestion(mode, histories) {
  const { state: { strategy, template, interval, period, range }, history, minutes, account, settings, strategies: { list } } = useBacktest();
  const intraday = minutes.intraday;
  return React.useMemo(() => {
    if (!settings) return null;
    const common = { interval, period, range, strategy, account, settings };
    if (mode !== "strategies") return histories.items?.length ? { ...common, items: histories.items } : null;
    if (!history || (minutes.needed && !intraday)) return null;
    const saved = list.some((one) => sameStrategy(one.strategy, strategy));
    return { ...common, history, intraday, own: list.map(({ id, name, strategy: own }) => ({ id, name, strategy: own })), current: template || saved ? null : strategy };
  }, [mode, histories.items, history, intraday, minutes.needed, list, strategy, template, interval, period, range, account, settings]);
}

export function Compare() {
  const { state, act, copy, lang, toast, securities, strategies, openSecurity, compareMode: mode, setCompareMode: setMode, obstacle } = useBacktest();
  const [sort, setSort] = React.useState({ key: "net", direction: -1 });
  const [opened, setOpened] = React.useState(() => new Set());
  const items = securities.data?.items;
  const tickers = React.useMemo(() => (mode !== "strategies" && items ? items.map((item) => item.ticker) : null), [mode, items]);
  const histories = useHistories(tickers, state.interval, lang);
  const question = useQuestion(mode, histories);
  const { result, busy, failed } = useBackground(TASK[mode], question);

  const sectors = React.useMemo(() => new Map((items || []).map((item) => [item.sector, item.sector_label])), [items]);
  const labels = React.useMemo(() => new Map((items || []).map((item) => [item.ticker, item.sector_label])), [items]);
  const nameOf = React.useCallback((row) => (mode === "strategies" ? row.name[lang] : mode === "securities" ? row.id : sectors.get(row.sector) || row.name || "—"), [mode, lang, sectors]);
  // One row is what the chart shows: the saved strategy, else the ready one, else «Ваши правила».
  const shown = strategies.list.filter((one) => sameStrategy(one.strategy, state.strategy)), saved = shown.find((one) => one.id === state.loaded) || shown[0];
  const currentRow = saved ? `my:${saved.id}` : state.template || "current";
  const isCurrent = React.useCallback((row) => (mode === "securities" ? row.id === state.ticker : mode === "sectors" ? row.members.some((one) => one.ticker === state.ticker)
    : row.id === currentRow), [mode, state.ticker, currentRow]);
  const rows = React.useMemo(() => (result?.rows || []).map((row, i) => tableRow(row, i, nameOf)), [result, nameOf]);
  const sorted = React.useMemo(() => ordered(rows, sort.key, sort.direction), [rows, sort]);
  // With a part of the shares not there, nobody knows which is best, and an industry's result would be another's.
  const partly = mode !== "strategies" && histories.failed > 0;
  const best = React.useMemo(() => (partly ? null : bestOf(rows)), [rows, partly]);

  const open = (ticker) => { openSecurity(ticker); toast(copy.compare.opened(ticker)); };
  const press = (row) => {
    if (mode === "securities") open(row.id);
    else if (mode === "sectors") setOpened((now) => { const next = new Set(now); if (!next.delete(row.id)) next.add(row.id); return next; });
    else if (row.kind === "template") { act({ type: "template", id: row.id }); toast(copy.compare.applied(row.title)); }
    else if (row.kind === "own") { const saved = strategies.list.find((one) => `my:${one.id}` === row.id); if (saved) { act({ type: "load", saved }); toast(copy.mine.loaded(saved.name)); } }
  };
  const change = (next) => { setMode(next); setSort({ key: "net", direction: -1 }); };
  const time = timeLabel(state, copy), waiting = mode !== "strategies" && tickers && !histories.items;
  const nothing = mode === "strategies" ? Boolean(obstacle && obstacle.code !== "loading") : securities.failed || (histories.items && !histories.items.length);

  return (
    <>
      <Segmented value={mode} label={copy.compare.label} onChange={change} className="is-compare" options={[{ key: "strategies", label: copy.compare.strategies, icon: "route" }, { key: "securities", label: copy.compare.securities, icon: "building-2" }, { key: "sectors", label: copy.compare.sectors, icon: "layers" }]} />
      <p className="bt-hint">{mode === "strategies" ? copy.compare.leads.strategies(state.ticker, time) : copy.compare.leads[mode](time)}</p>
      {nothing ? (mode === "strategies" ? <Obstacle obstacle={obstacle} /> : <Obstacle obstacle={{ code: "failed", title: copy.compare.failed, action: { label: copy.retry, run: securities.failed ? securities.retry : histories.retry } }} />)
        : waiting ? <Busy>{copy.compare.loading(histories.done, tickers.length)}</Busy>
          : partly && mode === "sectors" ? <div className="bt-obstacle" role="alert" data-testid="bt-compare-partly"><b>{copy.compare.loaded(tickers.length - histories.failed, tickers.length)}</b><p>{copy.compare.whenAll}</p><button type="button" className="bt-button" onClick={histories.retry}>{copy.retry}</button></div>
          : failed ? <p className="bt-empty" role="alert">{copy.note.failedCalc}</p>
            : !rows.length ? <Busy /> : (
              <div aria-busy={busy} data-testid="bt-compare" data-mode={mode} className={busy ? "is-busy" : ""}>
                <p className="bt-compare-head">
                  {mode === "strategies" && result.measures && <Measures measures={result.measures} />}
                  {best && <span>{copy.compare.best} <b>{best.title}</b> <b className={tone(best.net)}>{percent(best.net, lang)}</b></span>}
                  <span>{copy.compare.press[mode]}</span></p>
                {(partly || (histories.missing > 0 && mode !== "strategies")) && <div className="bt-inline-note">{copy.compare.partly(Math.max(histories.failed, histories.missing))} <button type="button" className="bt-link is-accent" onClick={histories.retry}>{copy.retry}</button></div>}
                <Curves rows={rows} best={best} isCurrent={isCurrent} viewKey={`${mode}|${state.interval}|${state.period}|${JSON.stringify(state.range)}|${mode === "strategies" ? state.ticker : ""}`} />
                <CompareTable mode={mode} rows={sorted} best={best} isCurrent={isCurrent} sort={sort} onSort={setSort} onPress={press} opened={opened} onOpen={open} labels={labels} />
              </div>
            )}
    </>
  );
}
