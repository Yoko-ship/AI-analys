// Chrome has no Uzbek month names and prints «M11 16», so Uzbek is written out here.
const UZ_MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];

/** A «YYYY-MM-DD» day as a reader says it: 16 ноября, 16 November, 16-noyabr. */
export function dayMonth(day, language, { year = false } = {}) {
  if (language === "uz") {
    const [y, m, d] = day.split("-");
    return `${year ? `${y}-yil ` : ""}${Number(d)}-${UZ_MONTHS[m - 1]}`;
  }
  return new Date(`${day}T12:00:00`).toLocaleDateString(language === "en" ? "en-GB" : "ru-RU",
    { day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}) });
}
