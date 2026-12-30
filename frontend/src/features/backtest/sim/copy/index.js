import { COPY } from "../../model/strategy.js";
import { en } from "./en.js";
import { ru } from "./ru.js";
import { uz } from "./uz.js";

/** The backtest's words, and under `sim` those of the simulation. */
export const SIM_COPY = { ru: { ...COPY.ru, sim: ru }, uz: { ...COPY.uz, sim: uz }, en: { ...COPY.en, sim: en } };
