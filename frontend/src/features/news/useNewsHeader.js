import React from "react";
import { edHeadline, NEWS_TX } from "./editorial.jsx";
import { HEADER_COPY } from "./headerCopy.js";
import { NEWSCAL_TX } from "./calendarCopy.js";
import { eventTitle, formatDay, paymentText, tashkentToday } from "./calendarEvents.js";
import { pickText, shortDay } from "./corporateFeed.js";
import { clockTime } from "./newsFront.js";
import { REGION_NAMES } from "./newsRegions.js";
import { calendarFigures, calendarTape, corporateFigures, corporateTape, eventsAhead, generalFigures, generalTape } from "./newsHeader.js";

const NONE = { figures: null, lines: [], updated: "" };
const tashkentClock = () => new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Tashkent", hour: "2-digit", minute: "2-digit" });

/**
 * What the header says on the open tab. Corporate news and the calendar load
 * their own data and tell it here (`report`); nothing is asked of the server twice.
 */
export function useNewsHeader({ tab, language, general }) {
  const [told, setTold] = React.useState({});
  const report = React.useCallback((from, data) => setTold(was => ({ ...was, [from]: data })), []);
  const { items, newest, listed, places, days, ready } = general, data = told[tab];
  const said = React.useMemo(() => {
    const lang = HEADER_COPY[language] ? language : "ru", copy = HEADER_COPY[lang], today = tashkentToday();
    const locale = lang === "en" ? "en-GB" : lang === "uz" ? "uz" : "ru-RU";
    const moment = stamp => stamp ? [shortDay(stamp.slice(0, 10), locale, today), clockTime(stamp)].filter(Boolean).join(", ") : "";
    const last = list => moment(list.reduce((latest, item) => String(item.published_at || "") > latest ? String(item.published_at) : latest, ""));
    if (tab === "general") return !ready ? NONE : { figures: generalFigures({ places, listed, days, names: REGION_NAMES[lang], copy }), 
      // The whole feed's, like the figures: a quiet region must not make the site look days old.
      updated: newest === undefined ? last(items) : moment(newest),
      lines: generalTape(items, { locale, today, headline: item => edHeadline(item, lang).text }) };
    if (tab === "corporate") return !data ? NONE : { figures: corporateFigures({ ...data, copy }), updated: last(data.stories),
      lines: corporateTape(data.stories, { locale, today, pick: title => pickText(title, lang) }) };
    const updated = formatDay(today, locale, { day: "numeric", month: "long" });
    if (!data) return { ...NONE, updated };
    const tx = NEWSCAL_TX[lang], forms = NEWS_TX[lang]?.forms || {}, ahead = eventsAhead(data.ahead, today, tashkentClock());
    const month = data.month && formatDay(data.month, locale, { month: "long" });
    return { figures: calendarFigures({ events: data.events, month, ahead, today, locale, copy }), updated,
      lines: calendarTape(ahead, { locale, today, describe: event => event.type === "dividend" ? paymentText(event, tx, locale) : eventTitle(event, lang, tx, locale, forms) }) };
  }, [tab, language, items, newest, listed, places, days, ready, data]);
  return { ...said, report };
}
