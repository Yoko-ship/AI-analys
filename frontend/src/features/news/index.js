// Public interface for this feature.
import { lazy } from "react";
import { lazyView } from "../../lib/lazyView.js";
export const NewsView = lazyView(() => import("./NewsView.jsx"), "NewsView");
export const NewsArticleView = lazy(() => import("./NewsArticleView.jsx").then(module => ({
  default: module.NewsArticleView
})));
export const AnnouncementArticleView = lazy(() => import("./AnnouncementArticleView.jsx").then(module => ({
  default: module.AnnouncementArticleView
})));
export { NEWS_TX, EDNEWS_TX, edHeadline, interceptNav, newsArticlePath, newsRelTime } from "./editorial.jsx";
export { NEWS_TABS } from "./newsRouting.js";
export { REGION_CODES, REGION_NAMES } from "./newsRegions.js";
export { addDays, tashkentToday, formatDay, eventTitle } from "./calendarEvents.js";
export { NEWSCAL_TX } from "./calendarCopy.js";

export {UpcomingEventsCard} from './EventPreview.jsx';
