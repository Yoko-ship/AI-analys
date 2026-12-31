import { chartInterval } from "../../../lib/chartIntervals.js";

const LANGS = ["ru", "uz", "en"];
/** The interval in full, for the hint; its short name is `copy.time.intervals`. */
export const intervalName = (key, lang) => chartInterval(key).name[LANGS.indexOf(lang)];
const day = (iso) => iso.split("-").reverse().join(".");
/** «3Г», or the reader's own dates. */
export const periodLabel = ({ period, range }, copy) => (range ? `${day(range.from)} — ${day(range.to)}` : copy.time.periods[period]);
/** «D · 3Г», on the button, in the saved results and in the comparison. */
export const timeLabel = ({ interval, period, range = null }, copy) => `${copy.time.intervals[interval]} · ${periodLabel({ period, range }, copy)}`;
