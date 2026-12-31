import React from "react";
import { BacktestProvider } from "../Context.jsx";
import { useRecent } from "../data/useRecent.js";
import { plain, percent } from "../model/format.js";
import { withShortName } from "../model/names.js";
import { Security } from "../panel/Security.jsx";
import { Current, SecurityRow } from "../panel/SecurityRow.jsx";
import { tone } from "../report/tone.js";
import { Icon } from "../ui/Icon.jsx";
import { useSlash } from "../useBacktestModel.js";
import { useSim } from "./Context.jsx";

// Today's prices would tell how the story ends.
const withoutPrices = ({ price: _price, change_pct: _change, change_year_pct: _year, ...item }) => item;

/** What is played, or that it is kept secret, with the last price the reader has seen. */
function Played() {
  const { game, securities, played, words, copy, lang } = useSim();
  const { security = null, sim = null } = game || {}, ticker = security?.ticker || (game ? null : played);
  const listed = securities.find((item) => item.ticker === ticker);
  if (!ticker) return <div className="bt-current" data-testid="bt-picked"><span className="bt-logo sim-secret"><Icon name="dices" /></span><div className="bt-chart-name"><h2>{words.hiddenName}</h2><p>{words.hiddenNote}</p></div></div>;
  const last = sim?.bars.at(-1), before = sim?.bars.at(-2), change = before ? (last.close / before.close - 1) * 100 : null;
  return (
    <Current ticker={ticker} security={listed || (security && withShortName(security))} note={listed?.sector_label}>
      {last && <p className="bt-chart-price"><b>{plain(last.close, lang, last.close < 1 ? 4 : 2)} {copy.sum}</b> {change != null && <span className={tone(change)}>{percent(change, lang, 2)}</span>}</p>}
    </Current>
  );
}

/** The first row, as in the backtest: the share played, the search with the share by lot as its first row, and the modes. */
export function Shares({ nav, searchRef }) {
  const { securities, played: ticker, choose, copy, words, lang } = useSim(), t = words.setup;
  const [recent] = useRecent();
  const items = React.useMemo(() => securities.map(withoutPrices), [securities]);
  const focus = React.useCallback(() => searchRef.current?.focus(), [searchRef]);
  useSlash(focus);
  const value = { state: { ticker }, copy, lang, securities: { data: items.length ? { items } : null, failed: false }, recent, openSecurity: choose, searchRef };
  // One that cannot be played says why.
  const refusalOf = ({ unplayable }) => unplayable && t.refused[unplayable.code]?.(unplayable);
  return (
    <BacktestProvider value={value}>
      <SecurityRow nav={nav} search={<Security lead={{ icon: "dices", title: t.lot, text: t.lotNote, chosen: !ticker, onPick: () => choose(null) }} refusalOf={refusalOf} />}><Played /></SecurityRow>
    </BacktestProvider>
  );
}
