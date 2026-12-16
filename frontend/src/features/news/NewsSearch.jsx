import React from "react";
import { HEADER_COPY } from "./headerCopy.js";

const matches = query => window.matchMedia(query).matches;

/** Types example searches into the empty field, one after another, until the reader comes to it. */
function useExamples(input, { search: full, short, examples, example }) {
  React.useEffect(() => {
    // A phone has room for one word, or for the example alone.
    const el = input.current, narrow = matches("(max-width: 620px)"), search = narrow ? short : full;
    el.placeholder = search;
    if (matches("(prefers-reduced-motion: reduce)")) return undefined;
    const lines = [search, ...examples.map(word => narrow ? word : example(word))];
    let line = 0, shown = search.length, step = -1, rest = 40;
    const timer = setInterval(() => {
      if (document.hidden || el.value || document.activeElement === el) { if (el.placeholder !== search) el.placeholder = search; return; }
      if (rest > 0) { rest--; return; }
      shown += step;
      if (shown <= 0) { step = 1; line = (line + 1) % lines.length; }
      else if (step > 0 && shown >= lines[line].length) { step = -1; rest = 30; }
      el.placeholder = lines[line].slice(0, Math.max(shown, 0));
    }, 60);
    return () => clearInterval(timer);
  }, [input, full, short, examples, example]);
}

export function NewsSearch({ value, onChange, language }) {
  const copy = HEADER_COPY[language] || HEADER_COPY.ru, input = React.useRef(null);
  useExamples(input, copy);
  return <label className="newsdesk-search">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
      <input ref={input} type="search" aria-label={copy.search} aria-keyshortcuts="/" value={value} onChange={event => onChange(event.target.value)} />
      {value ? <button type="button" aria-label={copy.clear} onClick={() => { onChange(""); input.current.focus(); }}>×</button> : <kbd aria-hidden="true">/</kbd>}
    </label>;
}

const isTyping = el => el instanceof Element && Boolean(el.closest("input, textarea, select, [contenteditable=true]"));
/** «/» goes to the search of the open tab, Escape empties it and leaves. */
export function useSearchKey(page) {
  React.useEffect(() => {
    const onKey = event => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || document.querySelector("dialog[open]")) return;
      const search = page.current?.querySelector("input[type=search]");
      if (!search) return;
      if (event.key === "/" && !isTyping(event.target)) {
        event.preventDefault();
        search.focus();
      } else if (event.key === "Escape" && event.target === search) search.blur();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [page]);
}
