// Prefer source-provided short names. Quotation marks delimit an issuer's name
// in Uzbek legal names; apostrophes within words are never delimiters.
// An unquoted legal name loses the legal form at its ends («Kvarts AJ»,
// «АО Кварц»), never the whole name and never an ordinary word such as «Bank».
const LEGAL_FORM = String.raw`(?:aksiyadorlik\s+(?:jamiyati|kompaniyasi)|AJ|XAJ|OAJ|YoAJ|ATB|AITB|ATIB|QK|MChJ|XK|АО|ОАО|ЗАО|ПАО|АЖ|АК)`;
const TRAILING_FORM = new RegExp(String.raw`(?:\s+${LEGAL_FORM})+$`, 'iu');
const LEADING_FORM = new RegExp(String.raw`^${LEGAL_FORM}\s+`, 'iu');

// A name filed all in capitals («GARANT BANK», «DORI-DARMON») reads as a name.
// Only a name with a long word is one: «АГМК» or «UZEX» alone are
// abbreviations, and words under four letters stay as filed.
function fromCapitals(name) {
  if (/\p{Ll}/u.test(name) || !/\p{Lu}{6}/u.test(name)) return name;
  return name.replace(/[\p{L}'‘’ʻ`]+/gu, word => (word.match(/\p{L}/gu) || []).length < 4 ? word
    : word.charAt(0) + word.slice(1).toLocaleLowerCase());
}

export function issuerDisplayName(issuer, ticker = '') {
  const short = issuer.short_name || issuer.shortName;
  if (short?.trim()) return short.trim();
  const name = issuer.name || issuer.company_name;
  if (!name?.trim()) return ticker;
  const quoted = name.match(/["“«]([^"”»]+)["”»]/u);
  if (quoted?.[1].trim()) return fromCapitals(quoted[1].trim());
  const bare = name.trim().replace(TRAILING_FORM, '').replace(LEADING_FORM, '').trim();
  return fromCapitals(bare || name.trim());
}
