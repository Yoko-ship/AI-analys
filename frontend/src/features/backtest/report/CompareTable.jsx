import React from "react";
import { useBacktest } from "../Context.jsx";
import { amount, percent, plain, points, share } from "../model/format.js";
import { tone } from "./tone.js";

const FIGURES = ["net", "hold", "diff", "drawdown", "cagr", "count", "won", "profitFactor", "sharpe"];
const MEASURES = ["turnover", "rsi", "trend"];
const HOT = 70, COLD = 30;

function Head({ id, label, sort, onSort }) {
  const on = sort.key === id;
  // A name is read from A; every figure from its greatest.
  const press = () => onSort(on ? { key: id, direction: -sort.direction } : { key: id, direction: id === "name" ? 1 : -1 });
  return <th scope="col" aria-sort={on ? (sort.direction > 0 ? "ascending" : "descending") : "none"}><button type="button" data-sort={id} onClick={press}>{label}{on && <i aria-hidden="true">{sort.direction > 0 ? " ↑" : " ↓"}</i>}</button></th>;
}

/** Turnover, RSI and trend of a security or of an industry. */
function MeasureCells({ measures }) {
  const { copy, lang } = useBacktest(), say = copy.compare;
  if (!measures) return <><td>—</td><td>—</td><td>—</td></>;
  const { turnover, sharePct, level, rsi, trendPct } = measures;
  return (
    <>
      <td>{amount(turnover, lang)}{level === 1 && <span className="bt-tag" title={say.fewNote}>{say.few}</span>}<small>{say.traded(plain(sharePct, lang, 0))}</small></td>
      <td className={rsi >= HOT ? "is-down" : rsi != null && rsi <= COLD ? "is-up" : ""}>{plain(rsi, lang, 0)}{rsi != null && <small>{rsi >= HOT ? say.overbought : rsi <= COLD ? say.oversold : say.neutral}</small>}</td>
      <td className={tone(trendPct)}>{trendPct == null ? "—" : `${trendPct >= 0 ? "↑" : "↓"} ${percent(trendPct, lang, 0)}`}{trendPct != null && <small>{say.toAverage}</small>}</td>
    </>
  );
}

function Figures({ row, widest }) {
  const { lang } = useBacktest(), { stats } = row;
  const part = widest ? Math.abs(row.net) / widest : 0;
  return (
    <>
      <td className={tone(row.net)}>{percent(row.net, lang)}<i className="bt-bar" aria-hidden="true" style={{ width: `${(part * 50).toFixed(1)}px` }} /></td>
      <td className={tone(row.hold)}>{percent(row.hold, lang)}</td><td className={tone(row.diff)}>{points(row.diff, lang)}</td><td className={tone(row.drawdown)}>{percent(row.drawdown, lang)}</td>
      <td className={tone(row.cagr)}>{percent(row.cagr, lang)}</td><td>{row.count}</td><td>{share(row.won, lang)}</td><td>{stats.profitFactor === Infinity ? "∞" : plain(stats.profitFactor, lang)}</td><td>{plain(row.sharpe, lang)}</td>
    </>
  );
}

function Member({ member, onOpen, measured }) {
  const { lang } = useBacktest(), { stats } = member;
  return (
    <tr className="is-member" onClick={() => onOpen(member.ticker)} data-row={member.ticker}>
      <th scope="row"><button type="button">{member.ticker}</button></th>
      {stats ? <><td className={tone(stats.netPct)}>{percent(stats.netPct, lang)}</td><td className={tone(member.buyHoldPct)}>{percent(member.buyHoldPct, lang)}</td><td className={tone(member.difference)}>{points(member.difference, lang)}</td>
        <td className={tone(stats.maxDrawdownPct)}>{percent(stats.maxDrawdownPct, lang)}</td><td className={tone(stats.cagr)}>{percent(stats.cagr, lang)}</td><td>{stats.trades}</td><td>{stats.trades ? share(stats.winRate, lang) : "—"}</td><td>{stats.profitFactor === Infinity ? "∞" : plain(stats.profitFactor, lang)}</td><td>{plain(stats.sharpe, lang)}</td></>
        : <td colSpan={FIGURES.length} className="is-text">{member.ineligible.text[lang]}</td>}
      {measured && <MeasureCells measures={member.measures} />}
    </tr>
  );
}

export function CompareTable({ mode, rows, best, isCurrent, sort, onSort, onPress, opened, onOpen, labels }) {
  const { copy, lang } = useBacktest(), say = copy.compare;
  const measured = mode !== "strategies", widest = Math.max(0, ...rows.filter((row) => row.stats).map((row) => Math.abs(row.net)));
  const head = (id) => <Head key={id} id={id} label={id === "name" ? say.head.name[mode] : say.head[id]} sort={sort} onSort={onSort} />;
  const about = (row) => {
    if (mode === "securities") return [row.halted ? copy.search.halted : null, labels.get(row.id)].filter(Boolean).join(" · ");
    if (mode === "sectors") return `${say.members(row.shares || row.members.length)}${row.best ? ` · ${say.bestMember(`${row.best.ticker} ${percent(row.best.netPct, lang, 0)}`)}` : ""}`;
    return row.kind === "current" ? say.ownNote : row.kind === "own" ? say.mine : "";
  };
  return (
    <div className="bt-scroll" tabIndex={0} role="region" aria-label={say.label}>
      <table className="bt-table is-compare" data-testid="bt-compare-table">
        <thead><tr>{head("name")}{FIGURES.map(head)}{measured && MEASURES.map(head)}</tr></thead>
        <tbody>
          {rows.map((row) => {
            const open = opened.has(row.id), note = about(row);
            return (
              <React.Fragment key={row.id}>
                <tr className={`${row === best || row.id === best?.id ? "is-best" : ""} ${isCurrent(row) ? "is-current" : ""}`} onClick={() => onPress(row)} data-row={row.id}>
                  <th scope="row"><button type="button" aria-expanded={mode === "sectors" ? open : undefined} aria-current={isCurrent(row) || undefined}><i style={{ background: row.color }} aria-hidden="true" />{row.title}</button>
                    <small>{note}{mode === "sectors" && <> · {open ? `${say.hide} ▴` : `${say.show} ▾`}</>}</small></th>
                  {row.stats ? <Figures row={row} widest={widest} /> : <td colSpan={FIGURES.length} className="is-text">{row.ineligible.text[lang]}</td>}
                  {measured && <MeasureCells measures={row.measures} />}
                </tr>
                {mode === "sectors" && open && row.members.map((member) => <Member key={member.ticker} member={member} onOpen={onOpen} measured={measured} />)}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
