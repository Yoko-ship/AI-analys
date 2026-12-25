// What an event that changes the share count is called, in the table and under both charts.
// "bonus" is the stored name of an additional issue handed out free, from the issuer's own profit.
const NAMES = {
  bonus: { ru: "Доп. эмиссия", uz: "Qo'shimcha emissiya", en: "Additional issue" },
  split: { ru: "Сплит", uz: "Split", en: "Split" },
};

export function shareActionName(kind, lang) {
  const names = kind === "bonus" ? NAMES.bonus : NAMES.split;
  return names[lang] || names.ru;
}
