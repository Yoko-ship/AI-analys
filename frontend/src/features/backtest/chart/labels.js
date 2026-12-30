import { chartInterval } from "../../../lib/chartIntervals.js";

const LANGS = ["ru", "uz", "en"];
/** The interval in full, for the hint; its short name is `copy.time.intervals`. */
export const intervalName = (key, lang) => chartInterval(key).name[LANGS.indexOf(lang)];
/** «D · 3Г», on the button, in the saved results and in the comparison. */
export const timeLabel = ({ interval, period }, copy) => `${copy.time.intervals[interval]} · ${copy.time.periods[period]}`;
