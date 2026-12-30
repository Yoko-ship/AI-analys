/** «10 000», «0,5» and «0.5» as numbers; null for an empty field, NaN for what is not a number (yet). */
export function parseNumber(text) {
  const clean = String(text ?? "").replace(/\s/g, "").replace(",", ".");
  if (!clean) return null;
  return /^-?(\d+\.?\d*|\.\d+)$/.test(clean) ? Number(clean) : NaN;
}

export const clamp = (value, min = -Infinity, max = Infinity) => Math.min(max, Math.max(min, value));

/** How a number stands in a field nobody is typing in. */
export function numberText(value, lang, { optional = false, grouped = false } = {}) {
  if (value == null || (optional && !value)) return "";
  const [whole, part] = String(value).split(".");
  const shown = grouped ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0") : whole;
  return part ? `${shown}${lang === "en" ? "." : ","}${part}` : shown;
}
