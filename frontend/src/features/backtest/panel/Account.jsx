import React from "react";
import { useBacktest } from "../Context.jsx";
import { amount } from "../model/format.js";
import { numberText } from "../ui/numberText.js";
import { NumberRow, SwitchRow } from "./fields.jsx";

export const accountSummary = ({ account }, copy, lang) => copy.account.summary(amount(account.capital, lang), numberText(account.feePct, lang));

export function Account() {
  const { account, act, copy, lang } = useBacktest();
  const set = (key) => (value) => act({ type: "account", key, value });
  // An empty field is no limit and no tax, not nought.
  const orNone = (key) => (value) => act({ type: "account", key, value: value || null });
  const row = (key, label, rest) => <NumberRow label={label} value={account[key]} onChange={set(key)} lang={lang} testId={`bt-${key}`} {...rest} />;
  return (
    <>
      {row("capital", copy.account.capital, { suffix: copy.sum, min: 1000, max: 1e13, whole: true, grouped: true, wide: true })}
      {row("sizePct", copy.account.size, { suffix: "%", min: 1, max: 100 })}
      {row("feePct", copy.account.fee, { suffix: "%", min: 0, max: 20 })}
      {row("minFee", copy.account.minFee, { suffix: copy.sum, max: 1e9, optional: true, placeholder: copy.none, grouped: true, wide: true, onChange: orNone("minFee") })}
      {row("slippagePct", copy.account.slippage, { suffix: "%", min: 0, max: 20 })}
      <SwitchRow label={copy.account.liquidity} on={account.liquidity} onChange={set("liquidity")} testId="bt-liquidity" />
      {account.liquidity && row("participationPct", copy.account.share, { suffix: "%", min: 1, max: 100, sub: true })}
      <SwitchRow label={copy.account.dividends} on={account.dividends} onChange={set("dividends")} testId="bt-dividends" />
      {account.dividends && row("dividendTaxPct", copy.account.tax, { suffix: "%", max: 99, optional: true, placeholder: copy.none, sub: true, onChange: orNone("dividendTaxPct") })}
    </>
  );
}
