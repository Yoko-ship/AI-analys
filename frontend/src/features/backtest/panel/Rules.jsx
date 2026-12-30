import React from "react";
import { INDICATORS, INDICATOR_ORDER, MAX_RULES, OPERATORS, num, of, operandText, rulesText, ruleText } from "../../../lib/backtest/indicators.js";
import { useBacktest } from "../Context.jsx";
import { Fold } from "../ui/Choice.jsx";
import { Icon } from "../ui/Icon.jsx";
import { NumberField } from "../ui/NumberField.jsx";

export function rulesSummary({ strategy }, copy, lang) {
  if (strategy.hold) return copy.strategy.holdSummary;
  return strategy.buy.length ? rulesText(strategy.buy, strategy.buyMode, lang) : copy.strategy.notSet;
}

/** One side of a condition: an indicator with its parameters, or a number. */
function Operand({ operand, onChange, withNumber = false, label }) {
  const { copy, lang } = useBacktest();
  const params = operand.id === "num" ? [] : INDICATORS[operand.id].params;
  return (
    <span className="bt-operand">
      <select value={operand.id} aria-label={label} onChange={(event) => onChange(event.target.value === "num" ? num(50) : of(event.target.value))}>
        {withNumber && <option value="num">{copy.rules.number}</option>}
        {INDICATOR_ORDER.map((id) => <option key={id} value={id}>{INDICATORS[id].name[lang]}</option>)}
      </select>
      {operand.id === "num" && <NumberField value={operand.value} onChange={(value) => onChange(num(value))} min={-1e12} max={1e12} lang={lang} aria-label={copy.rules.number} />}
      {params.map((param) => (
        <NumberField key={param.key} value={operand.params[param.key]} min={param.min} max={param.max} whole={param.step === 1} lang={lang}
          aria-label={`${INDICATORS[operand.id].name[lang]}: ${param.name[lang]}`} title={param.name[lang]}
          onChange={(value) => onChange({ ...operand, params: { ...operand.params, [param.key]: value } })} />
      ))}
    </span>
  );
}

function RulePhrase({ rule, lang }) {
  return <span>{operandText(rule.left, lang)} <em>{OPERATORS[rule.op][lang]}</em> {operandText(rule.right, lang)}</span>;
}

function RuleRow({ side, index, rule, open, onOpen, missing }) {
  const { act, copy, lang } = useBacktest();
  const id = React.useId();
  const line = React.useRef(null);
  const set = (next) => act({ type: "rule", side, index, rule: { ...rule, ...next } });
  return (
    <div className={`bt-rule ${open ? "is-open" : ""}`} data-testid={`bt-rule-${side}-${index}`}>
      <button type="button" className="bt-rule-line" ref={line} aria-expanded={open} aria-controls={id} onClick={() => onOpen(!open)}
        aria-label={`${ruleText(rule, lang)}. ${copy.rules.edit}`}>
        <RulePhrase rule={rule} lang={lang} /><Icon name={open ? "chevron-down" : "pencil"} size={15} />
      </button>
      <Fold open={open} id={id}>
        <div className="bt-rule-fields">
          <Operand operand={rule.left} onChange={(left) => set({ left })} label={copy.rules.indicator} />
          <select value={rule.op} aria-label={copy.rules.operator} onChange={(event) => set({ op: event.target.value })}>
            {Object.entries(OPERATORS).map(([key, name]) => <option key={key} value={key}>{name[lang]}</option>)}
          </select>
          <Operand operand={rule.right} onChange={(right) => set({ right })} withNumber label={copy.rules.indicator} />
          <div className="bt-rule-foot">
            <button type="button" className="bt-link is-danger" onClick={() => { onOpen(false); act({ type: "removeRule", side, index }); }}>{copy.rules.remove}</button>
            <button type="button" className="bt-link is-accent" onClick={() => { onOpen(false); line.current?.focus(); }}>{copy.rules.done}</button>
          </div>
        </div>
      </Fold>
      {missing && <p className="bt-warn" role="status" data-testid="bt-rule-history"><Icon name="triangle-alert" size={14} />{missing.text[lang]}</p>}
    </div>
  );
}

function Side({ side, open, setOpen }) {
  const { state, act, copy, missing } = useBacktest();
  const rules = state.strategy[side], any = state.strategy[`${side}Mode`] === "any";
  const word = any ? copy.rules.or : copy.rules.and, other = any ? copy.rules.and : copy.rules.or;
  return (
    <section className={`bt-side is-${side}`} data-testid={`bt-side-${side}`}>
      <h3>{copy.rules[side]} <small>{copy.rules.when}</small></h3>
      {!rules.length && <p className="bt-hint">{side === "buy" ? copy.rules.emptyBuy : copy.rules.emptySell}</p>}
      {rules.map((rule, index) => (
        // Conditions have no name of their own; their place is what the reader edits.
        <React.Fragment key={index}>
          {index > 0 && <div className="bt-join"><button type="button" title={copy.rules.switchTo(other)} aria-label={`${word}. ${copy.rules.switchTo(other)}`}
            onClick={() => act({ type: "join", side })}>{word}</button></div>}
          <RuleRow side={side} index={index} rule={rule} open={open === `${side}${index}`} onOpen={(on) => setOpen(on ? `${side}${index}` : null)}
            missing={missing[side].find((one) => one.index === index)} />
        </React.Fragment>
      ))}
      {rules.length < MAX_RULES && <button type="button" className="bt-add" data-testid={`bt-add-${side}`}
        onClick={() => { act({ type: "addRule", side }); setOpen(`${side}${rules.length}`); }}><Icon name="plus" size={16} />{copy.rules.add}</button>}
    </section>
  );
}

export function Rules() {
  const { state, act, copy, lang, toast } = useBacktest();
  const [open, setOpen] = React.useState(null);
  const [text, setText] = React.useState(false);
  const { strategy } = state;
  const any = strategy.hold || strategy.buy.length > 0 || strategy.sell.length > 0;
  const clear = () => {
    const before = state;
    setOpen(null);
    act({ type: "clearRules" });
    toast(copy.rules.cleared, { action: copy.undo, onAction: () => act({ type: "restore", state: before }) });
  };
  const phrase = (side, lead, none) => <p><b>{lead}</b> {strategy[side].length ? rulesText(strategy[side], strategy[`${side}Mode`], lang) : none}</p>;
  return (
    <>
      {strategy.hold ? <p className="bt-hint">{copy.rules.hold}</p> : <><Side side="buy" open={open} setOpen={setOpen} /><Side side="sell" open={open} setOpen={setOpen} /></>}
      {any && (
        <div className="bt-rules-foot">
          {!strategy.hold && <button type="button" className="bt-link" aria-expanded={text} onClick={() => setText(!text)}><Icon name="text" size={15} />{copy.rules.text}</button>}
          <button type="button" className="bt-link is-danger" onClick={clear} data-testid="bt-clear-rules"><Icon name="eraser" size={15} />{copy.rules.clear}</button>
        </div>
      )}
      {text && any && !strategy.hold && (
        <div className="bt-rules-text" data-testid="bt-rules-text">
          {phrase("buy", copy.rules.buyPhrase, copy.strategy.noBuy)}{phrase("sell", copy.rules.sellPhrase, copy.strategy.noSell)}
        </div>
      )}
    </>
  );
}
