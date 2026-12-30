import React from "react";
import { COLORS, EMOJI, TEXT_MAX } from "../lib/chartDrawings.js";
import { MenuItem, MenuPart } from "./ChartMenu.jsx";
import { actionName, colorName, nextStep, noDatesNote, stateHint, stateNote, toolName } from "./drawingCopy.js";
import "./chartDrawings.css";

/** Here the tools are one row over the chart instead of a column beside it. */
export const COMPACT_TOOLS = "(max-width: 760px), (max-height: 520px) and (orientation: landscape)";
export const TOOL_ROW = 48;

const GROUPS = [
  { key: "lines", tools: ["trend", "ray", "extended", "hline", "vline", "channel", "rect"] },
  { key: "fib" }, { key: "xabcd" }, { key: "position", tools: ["long", "short"] }, { key: "brush" }, { key: "text" },
  { key: "emoji", signs: EMOJI }, { key: "ruler" },
];

const dot = (x, y) => <circle cx={x} cy={y} r="1.9" fill="var(--panel)" />;
const ICONS = {
  cursor: <path d="M12 3v6M12 15v6M3 12h6M15 12h6" />,
  trend: <><path d="M5 19 19 5" />{dot(5, 19)}{dot(19, 5)}</>,
  ray: <><path d="M5 19 21 3" />{dot(5, 19)}{dot(12, 12)}</>,
  extended: <><path d="M2 22 22 2" />{dot(8, 16)}{dot(16, 8)}</>,
  hline: <><path d="M2 12h20" />{dot(12, 12)}</>,
  vline: <><path d="M12 2v20" />{dot(12, 12)}</>,
  channel: <><path d="M3 14 15 4M9 20 21 10" /><path d="M6 17 18 7" strokeDasharray="2 2.5" opacity=".6" /></>,
  rect: <><path d="M5 6h14v12H5z" />{dot(5, 6)}{dot(19, 18)}</>,
  fib: <><path d="M3 5h18M3 10h18M3 14.5h18M3 19h18" /><path d="M6 19 18 5" strokeDasharray="2 2.5" opacity=".6" /></>,
  xabcd: <><path d="M3 19 8 6l4 8 4-5 5 11" />{dot(8, 6)}{dot(12, 14)}{dot(16, 9)}</>,
  long: <><path d="M4 4h16v9H4zM4 13h16v6H4z" /><path d="M12 11V6.5M9.7 8.7 12 6.4l2.3 2.3" /></>,
  short: <><path d="M4 5h16v6H4zM4 11h16v9H4z" /><path d="M12 13v4.5M9.7 15.3l2.3 2.3 2.3-2.3" /></>,
  brush: <><path d="M20 3c-5 2-9 6-11 10l2.5 2.5C15.5 13 19 8.5 20 3z" /><path d="M8.5 13.5C6 13.5 5.5 16 5.5 17.5 5.5 19 4.5 20 3 20.5c4 1 8-.5 8-4.5" /></>,
  text: <path d="M5 7V5h14v2M12 5v14M9.5 19h5" />,
  emoji: <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 14c1.8 2.6 5.2 2.6 7 0M9 9.5v.6M15 9.5v.6" /></>,
  ruler: <><path d="M3.5 16.5 16.5 3.5l4 4-13 13z" /><path d="m7 13 1.8 1.8M10 10l2.4 2.4M13 7l1.8 1.8" /></>,
  magnet: <path d="M5 4v8a7 7 0 0 0 14 0V4h-4.5v8a2.5 2.5 0 0 1-5 0V4zM5 8.5h4.5M14.5 8.5H19" />,
  undo: <path d="M8.5 4.5 4 9l4.5 4.5M4 9h10a5.5 5.5 0 0 1 0 11h-3" />,
  redo: <path d="M15.5 4.5 20 9l-4.5 4.5M20 9H10a5.5 5.5 0 0 0 0 11h3" />,
  hide: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>,
  show: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><path d="M4 20 20 4" /></>,
  remove: <><path d="M12 12h8M4 6.5h16M4 17.5h16" opacity=".55" /><path d="m4 10 4 4M8 10l-4 4" /></>,
  clear: <path d="M4 7h16M9 7V4.5h6V7M6 7l1 13h10l1-13M10 11v5.5M14 11v5.5" />,
  open: <><path d="m4 20 1-4.5L16.5 4 20 7.5 8.5 19z" /><path d="m14 6.5 3.5 3.5" /></>,
};
export function DrawingIcon({ kind }) {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[kind]}</svg>
  );
}

// The ten tools of the specification of 25.12.2026 (§6), then what the site had besides.
const TOOLS = ["trend", "ray", "hline", "vline", "channel", "fib", "rect", "ruler", "brush", "text"];
const MORE_TOOLS = ["extended", "xabcd", "long", "short"];

/** The tools as the «Рисовать» menu of a chart lists them. */
export function DrawingMenu({ drawings, lang, onDone, onHint }) {
  const { state } = drawings;
  const say = (key) => onHint(stateHint(key, lang));
  const tool = (key) => (
    <button key={key} type="button" className={`pc-item ${state.tool === key ? "is-on" : ""}`} aria-pressed={state.tool === key} data-testid={`draw-tool-${key}`}
      onClick={() => { drawings.pick(state.tool === key ? null : key); onDone(); }}><DrawingIcon kind={key} /><span>{toolName(key, lang)}</span></button>
  );
  const action = (key, run, empty) => (
    <button type="button" className="pc-item" data-testid={`draw-${key}`} aria-disabled={empty ? true : undefined}
      onClick={() => { if (empty) say(empty); else run(); }}><DrawingIcon kind={key} /><span>{toolName(key, lang)}</span></button>
  );
  return (
    <>
      <div className="pc-grid">{TOOLS.map(tool)}</div>
      <span className="pc-menu-line" aria-hidden="true" />
      {action("undo", drawings.undo, state.past.length ? null : "undo")}
      {action("clear", () => { drawings.clear(); onDone(); }, state.items.length ? null : "clear")}
      <MenuPart title={toolName("more", lang)} data-testid="draw-more">
        <div className="pc-grid">{MORE_TOOLS.map(tool)}</div>
        <div className="pc-signs" role="group" aria-label={toolName("emoji", lang)}>
          {EMOJI.map((sign) => <button key={sign} type="button" aria-label={sign} onClick={() => { drawings.pick("emoji", sign); onDone(); }}>{sign}</button>)}
        </div>
        {action("redo", drawings.redo, state.future.length ? null : "redo")}
        <MenuItem on={drawings.magnet} data-testid="draw-magnet" onClick={drawings.toggleMagnet}>{toolName("magnet", lang)}</MenuItem>
        <MenuItem on={state.hidden} data-testid="draw-hide" onClick={drawings.hide}>{toolName("hide", lang)}</MenuItem>
      </MenuPart>
    </>
  );
}

/**
 * The tools beside a price chart, or in a row over it. `drawings` is what
 * useChartDrawings returned; both lie in the element its `rootRef` is on. `shortcuts` is
 * what the hook was given: a tool names its key.
 */
export function ChartDrawingTools({ drawings, compact, lang, shortcuts = null }) {
  const { state, menu, setMenu, off, magnet } = drawings;
  const [last, setLast] = React.useState({});           // of a group, the tool picked last
  const [top, setTop] = React.useState(0);
  const rootRef = React.useRef(null), menuRef = React.useRef(null), stripRef = React.useRef(null);

  // The list of a group opens beside its button and stays within the chart.
  React.useLayoutEffect(() => {
    const list = menuRef.current, button = menu && stripRef.current?.querySelector(`[data-group="${menu}"]`);
    if (!list || !button) return;
    setTop(Math.max(4, Math.min(button.offsetTop - stripRef.current.scrollTop, rootRef.current.clientHeight - list.offsetHeight - 6)));
    list.querySelector("button")?.focus({ preventScroll: true });
  }, [menu]);
  React.useEffect(() => {
    if (!menu) return undefined;
    const away = (event) => { if (!rootRef.current?.contains(event.target)) setMenu(null); };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [menu, setMenu]);

  const keyOf = (tool) => Object.entries(shortcuts || {}).find(([, one]) => one === tool)?.[0].replace("Key", "");
  const named = (key) => (keyOf(key) ? `${toolName(key, lang)} (${keyOf(key)})` : toolName(key, lang));
  const button = (key, { name = named(key), icon = key, idle = false, ...rest }) => (
    <button key={key} type="button" className="cdt-btn" data-testid={`draw-${key}`} aria-label={name} title={off ? noDatesNote(lang) : name}
      disabled={off} aria-disabled={idle || undefined} {...rest} onClick={idle ? undefined : rest.onClick}><DrawingIcon kind={icon} /></button>
  );
  const group = GROUPS.find((one) => one.key === menu);
  const listKeys = (event) => {
    const move = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (!move) return;
    event.preventDefault();
    const all = [...menuRef.current.querySelectorAll("button")];
    all[(all.indexOf(document.activeElement) + move + all.length) % all.length]?.focus();
  };

  return (
    <div className={`cdt ${compact ? "is-row" : ""}`} data-testid="drawing-tools" ref={rootRef}>
      <div className="cdt-strip" role="toolbar" aria-label={toolName("tools", lang)} aria-orientation={compact ? "horizontal" : "vertical"} ref={stripRef}>
        {button("cursor", { "aria-pressed": !state.tool, onClick: () => drawings.pick(null) })}
        {GROUPS.map(({ key, tools, signs }) => {
          if (!tools && !signs) return button(key, { "aria-pressed": state.tool === key, onClick: () => drawings.pick(state.tool === key ? null : key) });
          const inHand = tools ? tools.includes(state.tool) : state.tool === key;
          const shown = tools ? (inHand ? state.tool : last[key] || tools[0]) : key;
          return button(key, { icon: shown, "data-group": key, className: `cdt-btn has-list ${inHand ? "is-on" : ""}`,
            "aria-haspopup": "menu", "aria-expanded": menu === key, onClick: () => setMenu(menu === key ? null : key) });
        })}
        <i className="cdt-gap" aria-hidden="true" />
        {button("magnet", { "aria-pressed": magnet, onClick: drawings.toggleMagnet })}
        {button("undo", { idle: !state.past.length, onClick: drawings.undo })}
        {button("redo", { idle: !state.future.length, onClick: drawings.redo })}
        {button("hide", { name: toolName(state.hidden ? "show" : "hide", lang), icon: state.hidden ? "show" : "hide", className: `cdt-btn ${state.hidden ? "is-on" : ""}`,
          idle: !state.items.length && !state.hidden, onClick: drawings.hide })}
        {button("remove", { idle: !state.selected, onClick: () => { drawings.remove(); drawings.focusChart(); } })}
        {button("clear", { idle: !state.items.length, onClick: drawings.clear })}
      </div>
      {group && (
        <div className={`cdt-menu ${group.signs ? "is-signs" : ""}`} role="menu" aria-label={toolName(group.key, lang)} ref={menuRef}
          style={{ "--cdt-top": `${top}px` }} onKeyDown={listKeys}>
          {group.tools ? group.tools.map((key) => (
            <button key={key} type="button" role="menuitem" data-testid={`draw-tool-${key}`} className={state.tool === key ? "is-on" : ""}
              onClick={() => { setLast((now) => ({ ...now, [group.key]: key })); drawings.pick(key); drawings.focusChart(); }}>
              <DrawingIcon kind={key} />{named(key)}</button>
          )) : group.signs.map((sign) => (
            <button key={sign} type="button" role="menuitem" aria-label={sign} onClick={() => { drawings.pick(group.key, sign); drawings.focusChart(); }}>{sign}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** What the tool in hand waits for, what was measured, and what can be done with the drawing picked. */
export function drawingNote(drawings, lang) {
  return drawings.rulerText || (drawings.state.tool ? nextStep(drawings.state, lang) : stateNote(drawings.state, lang));
}

/** `colors`: what the drawing picked can be painted, the first being its colour at the start. */
export function DrawingActions({ drawings, lang, colors = COLORS }) {
  const { state } = drawings;
  const chosen = state.items.find((item) => item.id === state.selected);
  if (state.cleared) return <button type="button" onClick={() => { drawings.undo(); drawings.focusChart(); }}>{actionName("restore", lang)}</button>;
  if (state.tool) return <button type="button" onClick={drawings.escape}>{actionName("cancel", lang)}</button>;
  if (!chosen) return null;
  return (
    <>
      {chosen.tool !== "emoji" && (
        <span className="cdt-colors" role="group" aria-label={actionName("color", lang)}>
          {colors.map((color, i) => (
            <button key={color} type="button" className="cdt-color" data-color={color} aria-pressed={(chosen.color || colors[0]) === color}
              aria-label={colorName(i, lang)} style={{ "--cdt-color": color }} onClick={() => drawings.paint(color)} />
          ))}
        </span>
      )}
      {chosen.tool === "text" && <button type="button" onClick={() => drawings.edit(chosen.id)}>{actionName("edit", lang)}</button>}
      <button type="button" onClick={() => { drawings.remove(); drawings.focusChart(); }}>{actionName("remove", lang)}</button>
    </>
  );
}

/** The same over the chart. */
export function DrawingStatus({ drawings, lang, colors }) {
  const { state } = drawings;
  if (!(state.tool || state.selected || state.cleared || state.full)) return null;
  return (
    <div className="cdt-status" role="status" data-testid="drawing-status">
      <span>{drawingNote(drawings, lang)}</span><DrawingActions drawings={drawings} lang={lang} colors={colors} />
    </div>
  );
}

/** The field a text is typed in, where it will stand on the chart. */
export function DrawingText({ drawings, lang }) {
  const at = drawings.editor;
  return at && <TextField key={at.id || `${at.x}:${at.y}`} at={at} drawings={drawings} lang={lang} />;
}

function TextField({ at, drawings, lang }) {
  const [value, setValue] = React.useState(at.value);
  const done = React.useRef(false);
  const end = (run, back) => {
    if (done.current) return;
    done.current = true;
    run();
    if (back) drawings.focusChart();
  };
  const write = () => drawings.write(at, value);
  return (
    <input className="cdt-text" data-testid="drawing-text" autoFocus value={value} maxLength={TEXT_MAX} aria-label={actionName("text", lang)}
      placeholder={toolName("text", lang)} style={{ "--cdt-x": `${at.x}px`, "--cdt-y": `${at.y}px` }}
      onChange={(event) => setValue(event.target.value)} onBlur={() => end(write, false)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter" && !event.nativeEvent.isComposing) end(write, true);
        if (event.key !== "Escape") return;
        // Full screen waits: the key has closed the field.
        event.preventDefault();
        end(() => { drawings.setEditor(null); if (!at.id) drawings.escape(); }, true);
      }} />
  );
}
