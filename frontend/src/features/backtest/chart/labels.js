import { chartInterval } from "../../../lib/chartIntervals.js";

const LANGS = ["ru", "uz", "en"];
export const intervalLabel = (key, lang) => chartInterval(key).label[LANGS.indexOf(lang)];
export const intervalName = (key, lang) => chartInterval(key).name[LANGS.indexOf(lang)];
/** «D · 3Г», on the button, in the saved results and in the comparison. */
export const timeLabel = ({ interval, period }, copy, lang) => `${intervalLabel(interval, lang)} · ${copy.time.periods[period]}`;
