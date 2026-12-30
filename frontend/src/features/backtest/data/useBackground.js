import React from "react";
import { inBackground } from "../../../lib/backtest/background.js";

/**
 * A task of the engine's worker, run again whenever `input` changes (null: not needed now).
 * { result, busy, failed } — one runs at a time and the newest goes next, so quick changes
 * leave no queue and an older answer never takes a newer one's place. The last result of the
 * same task stays, with `busy`, until the next is ready.
 */
export function useBackground(name, input) {
  const [state, setState] = React.useState({ name: null, input: null, result: null, failed: false });
  const wanted = React.useRef(null), running = React.useRef(false);
  React.useEffect(() => {
    wanted.current = input ? { name, input } : null;
    if (!input || running.current) return;
    running.current = true;
    (async () => {
      let asked = null;
      while (wanted.current && wanted.current !== asked) {
        asked = wanted.current;
        const answer = await inBackground(asked.name, asked.input).then((result) => ({ result, failed: false }), () => ({ result: null, failed: true }));
        if (wanted.current === asked) setState({ ...asked, ...answer });
      }
      running.current = false;
    })();
  }, [name, input]);
  React.useEffect(() => () => { wanted.current = null; }, []);
  const known = state.input === input && state.name === name;
  return { result: state.name === name ? state.result : null, failed: state.failed && known, busy: Boolean(input) && !known };
}
