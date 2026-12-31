import React from "react";
import { NumberRow, SwitchRow } from "../panel/fields.jsx";
import { Pills } from "../ui/Choice.jsx";
import { Icon } from "../ui/Icon.jsx";
import { Popup, useLayers } from "../ui/Layers.jsx";
import { useSim } from "./Context.jsx";
import { GOAL, STARTS } from "./keep.js";
import { ACCOUNT, accountChanges } from "./useGame.js";

const accountOf = (account) => Object.fromEntries(ACCOUNT.map((key) => [key, account[key] ?? null]));

/**
 * What the game is played with. Nothing is set until the button: the goal and the pause hold at
 * once, anything else needs a game from its first day, and the button says which it is.
 */
export function Conditions() {
  const { prefs, prefer, game, account, setAddress, renew, restart, session, copy, words, lang, goalRef } = useSim(), t = words.setup;
  const { open, hide } = useLayers(), isOpen = open === "setup";
  const now = () => ({ ...accountOf(account), start: prefs.start, goalPct: prefs.goalPct, pauseOnEvents: prefs.pauseOnEvents });
  const [draft, setDraft] = React.useState(now), [wrong, setWrong] = React.useState(0), [turn, setTurn] = React.useState(0);
  const begin = React.useRef(null);
  begin.current = () => { setDraft(now()); setTurn((n) => n + 1); session.pause(); };
  React.useEffect(() => { if (isOpen) begin.current(); }, [isOpen]);
  const onWrong = React.useCallback((is) => setWrong((count) => count + (is ? 1 : -1)), []);

  const set = (key) => (value) => setDraft((all) => ({ ...all, [key]: value })), orNone = (key) => (value) => set(key)(value || null);
  const row = (key, label, name, rest) => <NumberRow key={`${key}:${turn}`} label={label} named={name} value={draft[key]} onChange={set(key)} onWrong={onWrong} lang={lang} testId={`sim-set-${key}`} {...rest} />;
  // The game keeps its own: a change made in the backtest waits here for a new start.
  const played = game ? { ...accountOf(game.sim.account), start: game.setup.start } : null;
  const anew = Boolean(played) && (draft.start !== played.start || Object.keys(accountChanges(played, draft)).length > 0);
  const apply = () => {
    // With no game on the page yet, the start chosen here is what the next one is asked for with.
    prefer({ goalPct: draft.goalPct, pauseOnEvents: draft.pauseOnEvents, ...(game ? {} : { start: draft.start }) });
    if (anew) renew(draft); else { setAddress({ account: accountChanges(account, draft) }); hide(); }
  };
  const names = t.names;
  return (
    <Popup name="setup" title={t.title} closeLabel={copy.close} className="bt-wide-popup is-conditions"
      button={<button className="bt-tool" data-testid="sim-open-setup"><Icon name="settings-2" size={17} /><span>{t.title}</span><Icon name="chevron-down" size={14} /></button>}
      footer={<div className="bt-foot">
        <div className="bt-foot-buttons">
          {!anew && game && <button type="button" className="bt-button" onClick={restart} data-testid="sim-restart"><Icon name="rotate-ccw" size={16} />{t.restart}</button>}
          <button type="button" className="bt-button is-main" disabled={wrong > 0} onClick={apply} data-testid={anew ? "sim-renew" : "sim-apply"}>{anew ? t.renew : t.apply}</button>
        </div></div>}>
      <form className="bt-section-body sim-setup" noValidate onSubmit={(event) => { event.preventDefault(); if (!wrong) apply(); }}>
        <div className="sim-field"><span className="sim-label">{t.start}</span>
          <Pills value={draft.start} label={t.start} testId="sim-start" onChange={set("start")} options={STARTS.map((key) => ({ key, label: t.starts[key] }))} /></div>
        <div>
          {row("capital", copy.account.capital, names.capital, { suffix: copy.sum, min: 1e5, max: 1e11, whole: true, grouped: true, wide: true })}
          <div ref={goalRef}>{row("goalPct", t.goal, names.goal, { suffix: "%", min: GOAL.min, max: GOAL.max, testId: "sim-goal-pct" })}</div>
          {row("feePct", copy.account.fee, names.fee, { suffix: "%", min: 0, max: 10 })}
          {row("minFee", copy.account.minFee, names.minFee, { suffix: copy.sum, min: 0, max: 1e6, optional: true, placeholder: copy.none, grouped: true, wide: true, onChange: orNone("minFee") })}
          {row("dividendTaxPct", copy.account.tax, names.tax, { suffix: "%", min: 0, max: 50, optional: true, placeholder: copy.none, onChange: orNone("dividendTaxPct") })}
          <SwitchRow label={copy.account.liquidity} on={draft.liquidity} onChange={set("liquidity")} testId="sim-liquidity" />
          {draft.liquidity && row("participationPct", copy.account.share, names.share, { suffix: "%", min: 1, max: 100, sub: true })}
          {row("slippagePct", copy.account.slippage, names.slippage, { suffix: "%", min: 0, max: 10 })}
          <SwitchRow label={t.pause} on={draft.pauseOnEvents} onChange={set("pauseOnEvents")} testId="sim-pause-on-events" />
        </div>
        <p className="bt-hint sim-keys">{t.keys}</p>
        <p className="bt-hint">{t.virtual}</p>
        <button type="submit" hidden />
      </form>
    </Popup>
  );
}
