import React from "react";
import { RETURN_PERIODS } from "./periodReturns.js";

// 1 день … 5 лет under the advanced chart: what the security did over each
// period, by the board's rule (periodReturns.js). A cell is also the period
// button — picking it shows that period on the chart.

function PeriodReturnsStrip({ returns, lang, activeKey, onPick, hintFor }) {
  const li = lang === "uz" ? 1 : lang === "en" ? 2 : 0;
  const locale = lang === "en" ? "en-US" : lang === "uz" ? "uz-Latn-UZ" : "ru-RU";
  // Two decimals for an ordinary move, one once it reaches three digits —
  // «181,0 %» says as much as «181,04 %» and keeps the cells one width.
  const fmt = (v) => {
    const abs = Math.abs(v);
    const d = abs >= 100 ? 1 : 2;
    return `${abs.toLocaleString(locale, { minimumFractionDigits: d, maximumFractionDigits: d })}%`;
  };
  return (
    <div className="ac-returns" data-testid="period-returns" role="group"
      aria-label={["Доходность за периоды", "Davrlar bo'yicha daromad", "Returns by period"][li]}>
      {RETURN_PERIODS.map((p) => {
        const v = returns?.[p.key];
        const has = v != null && Number.isFinite(v);
        // The arrow carries the sign, so it follows the number as printed:
        // a move that rounds to 0,00 % has no direction.
        const shown = has ? Number(v.toFixed(Math.abs(v) >= 100 ? 1 : 2)) : null;
        const dir = !has || shown === 0 ? "flat" : v > 0 ? "up" : "down";
        const label = p.label[li];
        // Greyed when the chart's interval cannot show it; its return is still a fact.
        const hint = hintFor?.(p.key);
        return (
          <button key={p.key} type="button" data-period={p.key} data-value={has ? v : ""}
            className={`ac-return ${activeKey === p.key ? "is-active" : ""}`}
            aria-pressed={activeKey === p.key}
            aria-label={`${label}: ${has ? `${v > 0 && dir !== "flat" ? "+" : dir === "down" ? "−" : ""}${fmt(v)}` : "—"}`}
            aria-disabled={hint ? true : undefined}
            title={hint || (has ? undefined : ["Бумага торгуется меньше этого срока", "Qog'oz bu muddatdan kamroq savdolanmoqda", "Traded for less than this period"][li])}
            onClick={() => onPick?.(p.key)}>
            <span className="ac-return-label">{label}</span>
            <span className={`ac-return-pill ${dir}`}>
              {has ? (
                <>
                  {dir !== "flat" && <span className="ac-return-arrow" aria-hidden="true">{dir === "up" ? "▲" : "▼"}</span>}
                  {fmt(v)}
                </>
              ) : "—"}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export { PeriodReturnsStrip };
