import React from "react";
import { useBacktest } from "../Context.jsx";
import { Icon } from "../ui/Icon.jsx";
import { fly } from "../ui/motion.js";
import { LONGEST_NAME, MOST_SAVED, named } from "../data/savedStrategies.js";
import { suggestedName } from "../model/strategy.js";

const middle = (element) => { const { left, top, width, height } = element.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; };
// The section opens before the plaque sets off, so that it has a row to fly to.
const OPENS_MS = 340;

/** The field for a name, over the button that asked for it. */
export function SaveForm({ onDone, buttonRef }) {
  const { state, act, copy, lang, strategies, savedResult, showSection, toast } = useBacktest();
  const [name, setName] = React.useState(() => suggestedName(state, strategies.list, lang));
  const [busy, setBusy] = React.useState(false);
  const field = React.useRef(null);
  React.useEffect(() => { field.current.focus({ preventScroll: true }); field.current.select(); }, []);
  const trimmed = name.trim();
  const exists = Boolean(trimmed && named(strategies.list, trimmed));
  const save = async (event) => {
    event.preventDefault();
    if (!trimmed || busy) return;
    if (!exists && strategies.list.length >= MOST_SAVED) { toast(copy.save.full(MOST_SAVED)); return; }
    setBusy(true);
    const from = middle(buttonRef.current);
    try {
      const { entry, replaced } = await strategies.save({ name: trimmed, strategy: state.strategy, result: savedResult });
      act({ type: "loaded", id: entry.id });
      onDone();
      showSection("strategy");
      setTimeout(() => {
        const row = document.querySelector(`[data-strategy="${CSS.escape(entry.id)}"]`);
        row?.scrollIntoView({ block: "nearest" });
        fly({ text: entry.name, from, target: row, onArrive: () => row?.animate([{ background: "var(--accent-light)" }, { background: "transparent" }], { duration: 600 }) });
      }, OPENS_MS);
      toast(replaced ? copy.save.updated(entry.name) : copy.save.saved(entry.name));
    } catch (error) {
      setBusy(false);
      // Saved under this name on another device meanwhile: the list is read again.
      if (error.status === 409) strategies.retry();
      // The form itself now says that it will be replaced.
      if (error.taken) return;
      toast(error.status === 409 ? copy.save.taken : error.status === 422 ? copy.save.full(MOST_SAVED) : copy.mine.failed);
    }
  };
  return (
    <form className="bt-save" onSubmit={save} data-testid="bt-save-form">
      <label htmlFor="bt-save-name">{copy.save.label}</label>
      <div className="bt-save-line">
        <input id="bt-save-name" ref={field} value={name} maxLength={LONGEST_NAME} placeholder={copy.save.placeholder} autoComplete="off" data-own-escape onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onDone(); } }} />
        <button type="submit" className="bt-button is-main" disabled={!trimmed || busy}><Icon name="check" size={16} />{copy.save.open}</button>
      </div>
      <p className={exists ? "bt-warn" : "bt-hint"} role="status">{exists ? copy.save.exists : copy.save.hint}</p>
    </form>
  );
}
