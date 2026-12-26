// A shown figure on its way from zero (acceptance of 25.12.2026, В.1 and В.2). It works
// on the text as the page prints it, so a figure counts up in the page's own format:
// «−1 234,5%» passes through «−617,2%», with the same sign, spaces and digits after the comma.

/** Splits a printed figure into what stands around the number and the number itself; null without one. */
export function figureParts(text, language) {
  const point = language === "en" ? "." : ",";
  const found = /\d(?:[\d.,\s]*\d)?/.exec(String(text ?? ""));
  if (!found) return null;
  const [whole, fraction = ""] = found[0].split(point);
  const value = Number(`${whole.replace(/\D/g, "")}.${fraction.replace(/\D/g, "") || 0}`);
  if (!Number.isFinite(value) || value === 0) return null;
  return {
    before: text.slice(0, found.index), after: text.slice(found.index + found[0].length), value, point,
    digits: fraction.length, gap: /\d(\D)\d{3}(?!\d)/.exec(whole)?.[1] || "\u00a0",
  };
}

export function figureAt(parts, share) {
  const [whole, fraction] = (parts.value * share).toFixed(parts.digits).split(".");
  return parts.before + whole.replace(/\B(?=(\d{3})+(?!\d))/g, parts.gap) + (fraction ? parts.point + fraction : "") + parts.after;
}

export const COUNT_MS = 900;
export const countShare = elapsed => { const k = Math.min(1, Math.max(0, elapsed / COUNT_MS)); return 1 - (1 - k) ** 3; };
