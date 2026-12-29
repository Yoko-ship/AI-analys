import { filedNote, markedDisplay, markLabel, markReasons } from "../lib/metricMarks.js";
import { incompleteIssuerCapAvailability, lossLabel, lossTitle, multipleStatusText, noSecuritiesLabel, notApplicableTitle, outlierLabel, outlierTitle } from "./valuationLabels.jsx";

const sentence = (...parts) => parts.filter(Boolean).map((part) => part.replace(/\.$/, "")).join(". ");

/**
 * What a file says beside a multiple: the words of its cell and the reason in full. Empty
 * for a figure that needs none, never for a cell without a figure.
 */
export function multipleNote(row, field, metric, issuerCap, lang) {
  if (!row.isin) return noSecuritiesLabel(lang);
  const status = metric?.status, gap = incompleteIssuerCapAvailability(metric, issuerCap, row.ticker, lang);
  if (status === "not_applicable" || metric?.mark === "not_applicable") return `${sentence(multipleStatusText("not_applicable", lang), notApplicableTitle(lang))}.`;
  const own = metric?.as_filed ? { ...metric.as_filed, mark: metric.as_filed.marks[0] || "ok" } : metric;
  const shown = markedDisplay(own, 2, "×", lang, { gap });
  if (shown) {
    const text = (shown.missing && shown.text !== "—") || shown.text.startsWith(">") ? shown.text : null;
    const said = sentence([text, shown.note].filter(Boolean).join(" · "), markReasons(own, lang), gap?.title);
    return [said && `${said}.`, filedNote([metric], lang)].filter(Boolean).join(" ");
  }
  // The old calculation has no marks: the words of its cell.
  if (metric?.value != null) return status === "out_of_range" ? sentence(outlierLabel(lang), outlierTitle(metric, 2, "×", lang)) : "";
  if (status === "loss_making" && metric.computed != null) return sentence(lossLabel(lang), lossTitle(metric, 2, "×", lang));
  return sentence(gap?.label || multipleStatusText(status, lang) || markLabel("no_data", lang), gap?.title || (metric?.reasons || []).join("; ") || metric?.note);
}
