import { saveFile } from "./saveFile.js";

const pageLanguage = () => globalThis.document?.documentElement.lang || "ru";
// "-12,3%" and "+1 204,5" are figures; "-1+2" is a formula.
const SIGNED_FIGURE = /^\s*[+-]\s?\d[\d\s.,]*%?\s*$/;

/**
 * Rows as the CSV that Excel opens in columns. Excel splits by the separators
 * of the reader's system: with a decimal comma (Russian, Uzbek) the list
 * separator is «;», and a comma-separated file lands in column A as text.
 * Pass figures as numbers, so they get the reader's decimal mark. Do not use
 * Excel's sep= line: it turns off the BOM's UTF-8.
 */
export function csvText(rows, lang = pageLanguage()) {
  const decimalComma = lang !== "en", separator = decimalComma ? ";" : ",";
  const cell = value => {
    if (value == null || Number.isNaN(value)) return "";
    if (typeof value === "number") return decimalComma ? String(value).replace(".", ",") : String(value);
    let text = String(value);
    if (/^\s*[=+@-]/.test(text) && !SIGNED_FIGURE.test(text)) text = `'${text}`;
    return text.includes(separator) || /["\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return "\uFEFF" + rows.map(row => row.map(cell).join(separator)).join("\r\n");
}

export const saveCsv = (name, text) => saveFile(`${name}.csv`, "text/csv;charset=utf-8", text);
