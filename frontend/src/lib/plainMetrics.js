// What a multiple means, in everyday words (specification of 25.12.2026, §7):
// «P/E — цена равна прибыли за 10,6 года».
import { formatRatio } from "./numberFormat.js";
import { plural } from "./plural.js";

const say = (words, lang) => words[lang === "uz" ? 1 : lang === "en" ? 2 : 0];
const one = (value, lang) => formatRatio(value, 1, lang);
/** «10,6 года», «5 лет»: a fraction governs the genitive singular. */
const years = (value, lang) => {
  const shown = Number(value.toFixed(1));
  return say([`${one(shown, lang)} ${Number.isInteger(shown) ? plural(shown, "год", "года", "лет") : "года"}`, `${one(shown, lang)} yil`, `${one(shown, lang)} ${shown === 1 ? "year" : "years"}`], lang);
};
const times = (value, lang) => {
  const shown = Number(value.toFixed(1));
  return say([`в ${one(shown, lang)} ${Number.isInteger(shown) ? plural(shown, "раз", "раза", "раз") : "раза"}`, `${one(shown, lang)} barobar`, `${one(shown, lang)} times`], lang);
};
const percent = (value, lang) => `${formatRatio(value * 100, 0, lang)}%`;
const ofHundred = (value, lang) => `${one(Math.abs(value), lang)} ${say(["сум", "so‘m", "UZS"], lang)}`;

const WORDS = {
  pe: (v, lang) => (v > 0 && v <= 100 ? say([`цена равна прибыли за ${years(v, lang)}`, `narx ${years(v, lang)}lik foydaga teng`, `the price equals ${years(v, lang)} of profit`], lang) : null),
  pb: (v, lang) => (v <= 0 ? null : v >= 1.05 ? say([`цена ${times(v, lang)} больше собственного капитала`, `narx o‘z kapitalidan ${times(v, lang)} katta`, `the price is ${times(v, lang)} the equity`], lang)
    : say([`цена равна ${percent(v, lang)} собственного капитала`, `narx o‘z kapitalining ${percent(v, lang)}iga teng`, `the price equals ${percent(v, lang)} of the equity`], lang)),
  ps: (v, lang) => (v <= 0 ? null : v >= 0.95 ? say([`цена равна выручке за ${years(v, lang)}`, `narx ${years(v, lang)}lik tushumga teng`, `the price equals ${years(v, lang)} of revenue`], lang)
    : say([`цена равна ${percent(v, lang)} годовой выручки`, `narx yillik tushumning ${percent(v, lang)}iga teng`, `the price equals ${percent(v, lang)} of a year's revenue`], lang)),
  bvps: (_, lang) => say(["собственный капитал на одну акцию", "bir aksiyaga to‘g‘ri keladigan o‘z kapitali", "equity per share"], lang),
  roe: (v, lang) => say(v < 0 ? [`убыток ${ofHundred(v, lang)} на 100 сум капитала`, `100 so‘m kapitalga ${ofHundred(v, lang)} zarar`, `a loss of ${ofHundred(v, lang)} per 100 UZS of equity`]
    : [`${ofHundred(v, lang)} прибыли на 100 сум капитала`, `100 so‘m kapitalga ${ofHundred(v, lang)} foyda`, `${ofHundred(v, lang)} of profit per 100 UZS of equity`], lang),
  roa: (v, lang) => say(v < 0 ? [`убыток ${ofHundred(v, lang)} на 100 сум активов`, `100 so‘m aktivga ${ofHundred(v, lang)} zarar`, `a loss of ${ofHundred(v, lang)} per 100 UZS of assets`]
    : [`${ofHundred(v, lang)} прибыли на 100 сум активов`, `100 so‘m aktivga ${ofHundred(v, lang)} foyda`, `${ofHundred(v, lang)} of profit per 100 UZS of assets`], lang),
  net_margin: (v, lang) => say(v < 0 ? [`убыток ${ofHundred(v, lang)} на 100 сум выручки`, `100 so‘m tushumga ${ofHundred(v, lang)} zarar`, `a loss of ${ofHundred(v, lang)} per 100 UZS of revenue`]
    : [`${ofHundred(v, lang)} прибыли со 100 сум выручки`, `100 so‘m tushumdan ${ofHundred(v, lang)} foyda`, `${ofHundred(v, lang)} of profit from 100 UZS of revenue`], lang),
  equity_assets: (_, lang) => say(["доля собственных денег в активах", "aktivlardagi o‘z mablag‘lari ulushi", "the share of assets paid for with own money"], lang),
};

/** The words under a figure on screen; null where there is no figure to read. */
export const plainMetric = (field, value, lang) => (Number.isFinite(value) ? WORDS[field]?.(value, lang) ?? null : null);

/** «цена выше в 18,1 раза»: what the market pays against the par. */
export function plainPar(ratio, lang) {
  if (!(ratio > 0)) return null;
  if (Math.abs(ratio - 1) < 0.05) return say(["цена равна номиналу", "narx nominalga teng", "the price equals the par"], lang);
  return ratio > 1 ? say([`цена выше ${times(ratio, lang)}`, `narx ${times(ratio, lang)} yuqori`, `the price is ${times(ratio, lang)} the par`], lang)
    : say([`цена ниже ${times(1 / ratio, lang)}`, `narx ${times(1 / ratio, lang)} past`, `the par is ${times(1 / ratio, lang)} the price`], lang);
}
