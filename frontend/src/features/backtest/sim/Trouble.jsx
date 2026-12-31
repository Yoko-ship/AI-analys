import React from "react";
import { Icon } from "../ui/Icon.jsx";
import { useSim } from "./Context.jsx";
import { isDead } from "./session.js";

const NOT_PLAYED = ["short", "thin", "unknown", "nothing"];

/** What did not come and the way on; `alone` when there is no game on the page under it. */
export function Trouble({ alone = false }) {
  const { state: { trouble }, session, restart, chooseShare, takeLot, words } = useSim(), t = words.trouble;
  if (!trouble) return null;
  const { code, during } = trouble, named = isDead(trouble) || NOT_PLAYED.includes(code);
  const [title, text] = named ? t[code] : [t[during], code === "offline" && during === "start" ? t.offlineStart : t[code]];
  const button = (label, run, icon, id) => <button type="button" className="bt-button" onClick={run} data-testid={id}><Icon name={icon} size={16} />{label}</button>;
  return (
    <div className={alone ? "bt-obstacle" : "sim-trouble"} role="alert" data-testid="sim-trouble" data-code={code}>
      <b>{title}</b><p>{text}</p>
      <div className="sim-trouble-buttons">
        {isDead(trouble) ? button(words.setup.restart, restart, "rotate-ccw", "sim-trouble-restart")
          : named ? <>{button(t.choose, chooseShare, "search", "sim-trouble-choose")}{code !== "nothing" && button(t.lot, takeLot, "dices", "sim-trouble-lot")}</>
            : button(words.end.again, session.retry, "refresh-cw", "sim-trouble-retry")}
      </div>
    </div>
  );
}
