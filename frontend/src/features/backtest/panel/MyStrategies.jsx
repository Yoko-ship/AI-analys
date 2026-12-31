import React from "react";
import { rulesText } from "../../../lib/backtest/indicators.js";
import { useBacktest } from "../Context.jsx";
import { Icon } from "../ui/Icon.jsx";
import { percent } from "../model/format.js";
import { LONGEST_NAME, named } from "../data/savedStrategies.js";
import { sameStrategy } from "../model/strategy.js";
import { useLayers } from "../ui/Layers.jsx";

export const phraseOf = (strategy, copy, lang) => (strategy.hold ? copy.strategy.hold
  : [strategy.buy.length ? `${copy.strategy.buy} ${rulesText(strategy.buy, strategy.buyMode, lang)}` : null,
    strategy.sell.length ? `${copy.strategy.sell} ${rulesText(strategy.sell, strategy.sellMode, lang)}` : null].filter(Boolean).join(". "));

function Renaming({ entry, onDone }) {
  const { copy, strategies, toast } = useBacktest();
  const [name, setName] = React.useState(entry.name);
  const field = React.useRef(null);
  React.useEffect(() => { field.current.focus(); field.current.select(); }, []);
  const save = () => {
    const next = name.trim(), taken = named(strategies.list, next);
    if (taken && taken.id !== entry.id) { toast(copy.save.taken); return; }
    onDone();
    if (next && next !== entry.name) strategies.rename(entry.id, next).catch(() => toast(copy.mine.failed));
  };
  return (
    <div className="bt-mine-row is-renaming">
      <input ref={field} value={name} maxLength={LONGEST_NAME} aria-label={copy.mine.newName} data-testid="bt-rename" data-own-escape onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") { event.preventDefault(); save(); }
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onDone(); }
        }} />
      <button type="button" className="bt-mini" aria-label={copy.mine.keepName} onClick={save}><Icon name="check" size={16} /></button>
      <button type="button" className="bt-mini" aria-label={copy.cancel} onClick={onDone}><Icon name="x" size={16} /></button>
    </div>
  );
}

/** The reader's own strategies, above the ready ones: they are needed more often. */
export function MyStrategies() {
  const { state, act, copy, lang, strategies, toast, onSignIn } = useBacktest(), { hide } = useLayers();
  const [renaming, setRenaming] = React.useState(null);
  const { list } = strategies;
  const failed = () => toast(copy.mine.failed);
  const load = (entry) => { act({ type: "load", saved: entry }); hide(); toast(copy.mine.loaded(entry.name)); };
  const remove = (entries, text) => {
    const removed = entries.map((entry) => ({ entry, index: list.indexOf(entry) }));
    const loaded = state.loaded;
    const removing = strategies.remove(entries.map((entry) => entry.id));
    // Undone before the profile answered: first it finishes deleting.
    toast(text, { action: copy.undo, onAction: () => removing.catch(() => {}).then(() => strategies.putBack(removed)).then((ids) => {
      if (ids.has(loaded)) act({ type: "loaded", id: ids.get(loaded) });
    }, failed) });
    removing.catch(failed);
  };
  return (
    <section className="bt-mine" data-testid="bt-mine">
      <div className="bt-group-head"><h3>{copy.mine.title}</h3>
        {list.length > 1 && <button type="button" className="bt-link is-danger" onClick={() => remove(list, copy.mine.cleared(list.length))}>{copy.mine.clear}</button>}</div>
      {strategies.status === "failed" && <div className="bt-inline-note" role="alert">{copy.mine.loadFailed} <button type="button" className="bt-link is-accent" onClick={strategies.retry}>{copy.retry}</button></div>}
      {strategies.status === "ready" && !list.length && <p className="bt-hint">{copy.mine.empty}</p>}
      <ul>
        {list.map((entry) => {
          const chosen = entry.id === state.loaded && sameStrategy(entry.strategy, state.strategy), phrase = phraseOf(entry.strategy, copy, lang);
          return (
            <li key={entry.id} data-strategy={entry.id}>
              {renaming === entry.id ? <Renaming entry={entry} onDone={() => setRenaming(null)} /> : (
                <div className={`bt-mine-row ${chosen ? "is-chosen" : ""}`}>
                  <button type="button" className="bt-mine-open" aria-pressed={chosen} title={phrase} onClick={() => load(entry)}
                    onKeyDown={(event) => { if (event.key === "Delete") { event.preventDefault(); remove([entry], copy.mine.removed(entry.name)); } }}>
                    <b>{entry.name}</b><small>{phrase}</small></button>
                  {Number.isFinite(entry.result?.net_pct) && <span className={`bt-mine-result ${entry.result.net_pct > 0 ? "is-up" : entry.result.net_pct < 0 ? "is-down" : ""}`}
                    title={copy.mine.result(entry.result.where)}>{percent(entry.result.net_pct, lang, 0)}</span>}
                  <button type="button" className="bt-mini" aria-label={`${copy.mine.rename}: ${entry.name}`} title={copy.mine.rename} onClick={() => setRenaming(entry.id)}><Icon name="pencil" size={15} /></button>
                  <button type="button" className="bt-mini is-danger" aria-label={`${copy.mine.remove}: ${entry.name}`} title={copy.mine.remove} onClick={() => remove([entry], copy.mine.removed(entry.name))}><Icon name="trash-2" size={15} /></button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {strategies.left > 0 && <p className="bt-hint" role="status">{copy.mine.left(strategies.left)}</p>}
      {strategies.guest && list.length > 0 && <p className="bt-hint" data-testid="bt-guest-offer">{copy.mine.guest} <button type="button" className="bt-link is-accent" onClick={onSignIn}>{copy.mine.signIn}</button></p>}
    </section>
  );
}
