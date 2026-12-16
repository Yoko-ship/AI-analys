// What an administrator reads when the news has stopped. Plain words only: the reader
// decides what to do from this, so it names what happened, since when, and who can fix it.
const TEXT = {
  news_signed_out: {
    ru: ["Новости перестали обновляться", "Вход в сервис, который готовит новости, больше не действует. Нужно войти заново."],
    uz: ["Yangiliklar yangilanmay qoldi", "Yangiliklarni tayyorlaydigan xizmatga kirish muddati tugagan. Qaytadan kirish kerak."],
    en: ["The news has stopped updating", "The sign-in to the service that prepares the news no longer works. Someone needs to sign in again."],
  },
  news_stopped: {
    ru: ["Новости не обновляются больше суток", "Новые статьи не появляются на сайте. Сообщите разработчику."],
    uz: ["Yangiliklar bir sutkadan ortiq yangilanmayapti", "Saytda yangi maqolalar chiqmayapti. Dasturchiga xabar bering."],
    en: ["No fresh news for more than a day", "New articles are not appearing on the site. Please tell the developer."],
  },
};
const LAST = { ru: "Последнее обновление", uz: "Oxirgi yangilanish", en: "Last update" };

// 2026-12-05T11:26:02+00:00 → 05.12.2026 as the Tashkent calendar has it.
function tashkentDay(stamp) {
  const time = Date.parse(stamp || "");
  if (Number.isNaN(time)) return "";
  return new Date(time + 5 * 3600 * 1000).toISOString().slice(0, 10).split("-").reverse().join(".");
}

export function newsAlertText(notification, language) {
  const copy = TEXT[notification?.kind];
  if (!copy) return null;
  const lang = copy[language] ? language : "ru";
  const day = tashkentDay(notification.detected_at);
  const [title, body] = copy[lang];
  return { title, body: day ? `${body} ${LAST[lang]}: ${day}.` : body };
}
