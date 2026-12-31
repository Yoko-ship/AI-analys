import React from "react";
import { BacktestProvider } from "../Context.jsx";
import { useRecent } from "../data/useRecent.js";
import { NumberRow, SwitchRow } from "../panel/fields.jsx";
import { Security } from "../panel/Security.jsx";
import { Pills } from "../ui/Choice.jsx";
import { Icon } from "../ui/Icon.jsx";
import { useSim } from "./Context.jsx";
import { GOAL, STARTS } from "./keep.js";
import { Question } from "./Question.jsx";

// Today's prices would tell how the story ends.
const withoutPrices = ({ price: _price, change_pct: _change, change_year_pct: _year, ...item }) => item;

/** The share by lot, the first row of the list, and the shares; one that cannot be played says why. */
function Search() {
  const { securities, played: ticker, choose, copy, words, lang } = useSim(), t = words.setup;
  const [recent] = useRecent(), searchRef = React.useRef(null);
  const items = React.useMemo(() => securities?.map(withoutPrices), [securities]);
  const value = { state: { ticker }, copy, lang, securities: { data: items ? { items } : null, failed: false }, security: items?.find((item) => item.ticker === ticker) || null, recent, openSecurity: choose, searchRef };
  const refusalOf = ({ unplayable }) => unplayable && t.refused[unplayable.code]?.(unplayable);
  return (
    <BacktestProvider value={value}>
      {!ticker && <div className="sim-lot" data-testid="sim-lot"><Icon name="dices" /><p><b>{t.lot}</b><small>{t.lotNote}</small></p></div>}
      <Security lead={{ icon: "dices", title: t.lot, text: t.lotNote, chosen: !ticker, onPick: () => choose(null) }} refusalOf={refusalOf}><Question /></Security>
    </BacktestProvider>
  );
}

/** Which share, from when and with what account; the goal is changed here too (§6д). */
export function Setup() {
  const { prefs, prefer, setAddress, game, later, restart, copy, words, lang, goalRef, account } = useSim(), t = words.setup;
  const set = (key) => (value) => setAddress({ account: { [key]: value } });
  const orNone = (key) => (value) => set(key)(value || null);
  const row = (key, label, rest) => <NumberRow label={label} value={account[key]} onChange={set(key)} lang={lang} testId={`sim-set-${key}`} {...rest} />;
  return (
    <div className="bt-section-body sim-setup">
      <Search />
      <div className="sim-field"><span className="sim-label">{t.start}</span>
        <Pills value={prefs.start} label={t.start} testId="sim-start" onChange={(start) => prefer({ start })} options={STARTS.map((key) => ({ key, label: t.starts[key] }))} /></div>
      <div>
        {row("capital", copy.account.capital, { suffix: copy.sum, min: 1000, max: 1e13, whole: true, grouped: true, wide: true })}
        {row("feePct", copy.account.fee, { suffix: "%", min: 0, max: 20 })}
        {row("minFee", copy.account.minFee, { suffix: copy.sum, max: 1e9, optional: true, placeholder: copy.none, grouped: true, wide: true, onChange: orNone("minFee") })}
        {row("slippagePct", copy.account.slippage, { suffix: "%", min: 0, max: 20 })}
        <SwitchRow label={copy.account.liquidity} on={account.liquidity} onChange={set("liquidity")} testId="sim-liquidity" />
        {account.liquidity && row("participationPct", copy.account.share, { suffix: "%", min: 1, max: 100, sub: true })}
        {row("dividendTaxPct", copy.account.tax, { suffix: "%", max: 99, optional: true, placeholder: copy.none, onChange: orNone("dividendTaxPct") })}
        <div ref={goalRef}><NumberRow label={t.goal} value={prefs.goalPct} onChange={(goalPct) => prefer({ goalPct })} lang={lang} suffix="%" min={GOAL.min} max={GOAL.max} testId="sim-goal-pct" /></div>
        <SwitchRow label={t.pause} on={prefs.pauseOnEvents} onChange={(pauseOnEvents) => prefer({ pauseOnEvents })} testId="sim-pause-on-events" />
      </div>
      {later && <p className="bt-inline-note" role="status" data-testid="sim-later">{t.later}</p>}
      <button type="button" className="bt-button" onClick={restart} disabled={!game} data-testid="sim-restart"><Icon name="rotate-ccw" size={16} />{t.restart}</button>
      <p className="bt-hint sim-keys">{t.keys}</p>
      <p className="bt-hint">{t.virtual}</p>
    </div>
  );
}
