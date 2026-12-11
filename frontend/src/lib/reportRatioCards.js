// Plain-language card view of the filing ratios. Cards show exactly what the
// report rows hold; a comparison is added only where the Central Bank (CBU)
// publishes the same measure for the bank and the whole sector on one date.
// No other sector figure or "comfortable" threshold is shown, because the
// site has no source for them.

export const RATIO_VIEW_KEY = 'uz_stock_analyzer_ratio_view';
const VIEWS = ['cards', 'table'];

export function ratioView(storage = globalThis.localStorage) {
  try {
    const saved = storage?.getItem(RATIO_VIEW_KEY);
    return VIEWS.includes(saved) ? saved : 'cards';
  } catch {
    return 'cards';
  }
}

export function saveRatioView(view, storage = globalThis.localStorage) {
  try { storage?.setItem(RATIO_VIEW_KEY, view); } catch { /* private mode: keep it for this visit */ }
}

const finite = value => value != null && value !== '' && Number.isFinite(Number(value));
const share = (top, bottom) => finite(top) && finite(bottom) && Number(bottom) !== 0 ? Number(top) / Number(bottom) : null;

// Metric code -> how to read it from CBU "main" data, and which side is weaker.
const CBU_MEASURES = {
  equity_to_assets: {value: m => { const v = share(m?.equity_bn, m?.assets_bn); return v == null ? null : v * 100; },
    unit: 'percent', weakWhen: 'below'},
  loans_to_deposits: {value: m => share(m?.loans_bn, m?.deposits_bn), unit: 'ratio', weakWhen: 'above'},
};

function direction(bank, sector) {
  if (bank == null || sector == null) return null;
  if (Math.abs(bank - sector) <= Math.abs(sector) * 0.005) return 'equal';
  return bank > sector ? 'above' : 'below';
}

function tone(dir, weakWhen, weakTone = 'warn') {
  if (!dir) return null;
  if (dir === 'equal') return 'neutral';
  return dir === weakWhen ? weakTone : 'good';
}

export function cbuComparison(metricCode, cbu, sector) {
  const measure = CBU_MEASURES[metricCode];
  const bankData = cbu?.main, sectorData = sector?.main;
  if (!measure || !bankData?.date || bankData.date !== sectorData?.date) return null;
  const bank = measure.value(bankData), sectorValue = measure.value(sectorData);
  if (bank == null || sectorValue == null) return null;
  const dir = direction(bank, sectorValue);
  return {bank, sector: sectorValue, unit: measure.unit, date: bankData.date,
    sourceUrl: bankData.source_url || sectorData.source_url || null, direction: dir, tone: tone(dir, measure.weakWhen)};
}

export function nplCard(cbu, sector) {
  const npl = cbu?.npl;
  if (!finite(npl?.npl_pct) || !npl?.date) return null;
  const value = Number(npl.npl_pct);
  const sameDate = sector?.npl?.date === npl.date || !sector?.npl?.date;
  const sectorValue = sameDate && finite(sector?.npl?.npl_pct) ? Number(sector.npl.npl_pct) : null;
  const dir = direction(value, sectorValue);
  return {value, sector: sectorValue, date: npl.date, sourceUrl: npl.source_url || null,
    amountBn: finite(npl.npl_bn) ? Number(npl.npl_bn) : null,
    rank: finite(npl.npl_rank) ? Number(npl.npl_rank) : null,
    population: finite(npl.rank_population) ? Number(npl.rank_population) : null,
    direction: dir, tone: tone(dir, 'above', 'bad')};
}

// "Рентабельность капитала (ROE)" -> title "Рентабельность капитала", code "ROE".
// Only a short trailing code in brackets moves to the small line under the
// title; a bracketed phrase ("(на конец периода)") stays part of the name.
export function splitRatioName(name) {
  const text = String(name ?? '').trim();
  const match = /^(.+?)\s*\(([^()\s]{1,12}(?: [^()\s]{1,6})?)\)$/.exec(text);
  if (!match || !/[A-Z0-9]/.test(match[2])) return {title: text, code: null};
  return {title: match[1], code: match[2]};
}

export function latestQuoteDate(rows = []) {
  const dates = rows.flatMap(row => [row?.market_as_of, row?.estimate?.market_as_of, row?.last_verified?.market_as_of])
    .filter(date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(date)).map(date => date.slice(0, 10));
  return dates.length ? dates.sort().at(-1) : null;
}

export function dottedDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return match ? `${match[3]}.${match[2]}.${match[1]}` : iso || '';
}
