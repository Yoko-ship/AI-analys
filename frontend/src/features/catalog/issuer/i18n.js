/**
 * Words of the catalogue issuer page in Russian, Uzbek and English.
 *
 * The Russian text is the key (it is the ТЗ's wording); DICT holds its Uzbek
 * and English forms. Server labels (statement steps, balance parts) are the
 * same Russian keys. `{name}` marks a value put in at render time.
 *
 * The page is rendered for one language at a time, so the language is set
 * once per render by IssuerPage (`setLang`) and read by every component.
 */
import { DICT } from './i18n-dict.js';

let LANG = 'ru';
export const setLang = lang => { LANG = ['ru', 'uz', 'en'].includes(lang) ? lang : 'ru'; };
export const lang = () => LANG;

const fill = (text, vars) => vars ? text.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? '')) : text;

/** t('За {y} нет отчёта', { y: '2024' }) in the page's language; unknown text stays Russian. */
export function t(text, vars) {
  if (LANG === 'ru' || text == null) return fill(text ?? '', vars);
  const entry = DICT[text];
  return fill((entry && entry[LANG === 'uz' ? 0 : 1]) || text, vars);
}

/**
 * A counted noun: tn(5, 'отчёт', 'отчёта', 'отчётов') → «отчётов» in Russian;
 * Uzbek has one form, English singular and plural ('report|reports').
 */
export function tn(n, one, few, many) {
  const k = Math.abs(n) % 100, d = k % 10;
  if (LANG === 'ru') return k > 10 && k < 20 ? many : d > 1 && d < 5 ? few : d === 1 ? one : many;
  const entry = DICT[`${one}|${few}|${many}`];
  if (!entry) return many;
  if (LANG === 'uz') return entry[0];
  const [sg, pl] = entry[1].split('|');
  return Math.abs(n) === 1 ? sg : (pl || sg);
}
