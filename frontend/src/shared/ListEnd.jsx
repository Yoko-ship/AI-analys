import { normalizeLanguage } from "./i18n.jsx";
import { still } from "./motion/arrival.js";
import "./listEnd.css";

const COPY = {
  ru: { going: (shown, total) => `Показано ${shown} из ${total}`, found: (n) => `Найдено: ${n}`, up: "Наверх",
    shares: "Это все бумаги в списке", bonds: "Это все выпуски в списке" },
  uz: { going: (shown, total) => `${total} tadan ${shown} tasi ko‘rsatildi`, found: (n) => `Topildi: ${n}`, up: "Yuqoriga",
    shares: "Ro‘yxatdagi barcha qog‘ozlar shu", bonds: "Ro‘yxatdagi barcha chiqarilishlar shu" },
  en: { going: (shown, total) => `Shown ${shown} of ${total}`, found: (n) => `Found: ${n}`, up: "Back to top",
    shares: "These are all the securities in the list", bonds: "These are all the issues in the list" },
};

/** One line under a list: whether rows are still being added, and the way back up once they are not. */
export function ListEnd({ language, kind = "shares", shown, total, filtered = false }) {
  if (!total) return null;
  const copy = COPY[normalizeLanguage(language)] || COPY.ru;
  if (shown < total) return <div className="list-end"><span>{copy.going(shown, total)}</span></div>;
  return <div className="list-end">
    <span>{filtered ? copy.found(total) : copy[kind]}</span>
    <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: still() ? "instant" : "smooth" })}>{copy.up} <span aria-hidden="true">↑</span></button>
  </div>;
}
