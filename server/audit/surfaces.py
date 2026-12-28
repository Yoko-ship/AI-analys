"""What each page shows of an issuer's indicators, for the auditor's checks of
the unified calculation (audit.calculations) and the «Проверка расчётов» block.

Read the way the pages read it: «Рынок» from the multiples payload, the
screener from its table, «Каталог» from the issuer model's last column and the
prices its page takes from the table. All three on one payload, so a price that
moved between two reads is not a disagreement.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any

from audit import calculations
from server.catalog import issuer_model, issuer_service, peer_pack
from server.metrics import base as unified_base
from server.metrics.warned import is_sound_year
from server.terminal import market_table

logger = logging.getLogger(__name__)

_CATALOG_OWN = ('roe', 'roa')
# What stands on the balance.
RATIOS = {'bank': ('roe', 'roa', 'nim', 'ldr', 'er', 'liq'), 'industry': ('roe', 'roa', 'de', 'er', 'cr', 'at')}


def _of_table(row: dict[str, Any], metric: str) -> Any:
    """A screener figure, or the marked one kept beside the row's fields."""
    marked = (row.get('marks') or {}).get(metric)
    return marked['value'] if marked else row.get(metric)


def _catalog(ticker: str, issuer: dict, record: dict, row: dict | None, drawn: dict[str, Any]) -> dict[str, dict]:
    """`drawn` is what the page's own table shows: a figure the screener has and
    the page lost is a difference too."""
    co = issuer_model.issuer(ticker, issuer['kind'], issuer['columns'], issuer['lines'], issuer.get('refuted'), issuer.get('reasons'))
    co.twelve = record
    hist = issuer_model.history(co)
    last = co.grid['ytd'] if co.grid['ytd'] >= 0 else len(hist) - 1
    base = record.get('base') or {}
    unfinished = co.grid['ytd'] >= 0 and record['end'] == co.grid['ytdDate']
    end = base.get('end') if unfinished else co.grid['ytdDate'] if co.grid['ytd'] >= 0 else f"{co.grid['keys'][last]}-12-31"
    out = {k: {'value': hist[last].get(k), 'end': end} for k in _CATALOG_OWN} if hist else {}
    unified = (row or {}).get('unified') or {}
    for k in ('pe', 'pb'):
        if row is not None and k in row:
            out[k] = {'value': drawn.get(k), 'end': unified.get('end') if k == 'pb' else (unified.get('base') or {}).get('end')}
    return out


def _pages(tickers) -> dict[str, dict[str, Any]]:
    """{ticker: {'bad': periods the page marks, 'shown': periods with a ratio}}
    in the auditor's period names (FIN-17)."""
    from server.audit.periods import period_of

    out = {}
    for ticker in tickers:
        try:
            view = issuer_service.statement(ticker)
        except Exception:  # noqa: BLE001 — an issuer without a page has nothing to mark
            continue
        if not view.get('supported'):
            continue
        name = [period_of(k)[0] for k in view['grid']['keys']]
        ratios = RATIOS['bank' if view['kind'] == 'bank' else 'industry']
        out[ticker] = {'bad': sorted(name[int(y)] for y in view.get('bad') or {}),
                       'shown': sorted(p for p, row in zip(name, view['hist']) if any(row.get(k) is not None for k in ratios))}
    return out


def collect(payload: dict[str, Any], financials: dict[str, Any], table: dict[str, Any] | None = None, pages: bool = False) -> dict[str, Any]:
    """{'surfaces', 'records', 'financials', 'caps', 'tickers'} by the issuer's
    lead ticker; empty under the old calculation. Blocking."""
    records = unified_base.read()
    if not records:
        return {'surfaces': {}, 'records': {}, 'financials': {}, 'caps': {}, 'tickers': {}, 'pages': {}}
    table = table or market_table.on(payload)
    rows, issuers = issuer_service.market_map(table), peer_pack.build().get('issuers') or {}
    digest = issuer_service.market_digest(rows)
    surfaces: dict[str, dict] = {page: {} for page in calculations.PAGES}
    held, fins, caps, tickers = {}, {}, {}, {}
    for item in payload.get('items') or []:
        record = records.get(item['ticker'])
        if record is None or record['issuer'] in held:
            continue
        lead = record['issuer']
        held[lead] = record
        tickers[lead] = list(item.get('issuer_classes') or [item['ticker']])
        fins[lead] = unified_base.fin_of(financials, [item['ticker'], *tickers[lead]])
        caps[lead] = ((item.get('pe') or {}).get('inputs') or {}).get('issuer_market_cap')
        surfaces['market'][lead] = {k: {'value': item[k].get('value'), 'end': (item[k].get('period') or {}).get('end')}
                                    for k in calculations.METRICS if isinstance(item.get(k), dict) and item[k].get('mark') != 'not_applicable'
                                    # What the last audit took off is its decision, judged anew by this one.
                                    # An earlier year's figure in place of a refused one is no figure of these months.
                                    and not item[k].get('withheld') and not is_sound_year(item[k])}
        row = rows.get(lead) or rows.get(item['ticker'])
        if row is not None:
            unified = row.get('unified') or {}
            surfaces['screener'][lead] = {k: {'value': _of_table(row, k), 'end': unified.get('end') if k == 'pb' else (unified.get('base') or {}).get('end')}
                                          for k in calculations.METRICS if k in row and k in surfaces['market'][lead]}
        if lead in issuers:
            try:
                surfaces['catalog'][lead] = _catalog(lead, issuers[lead], record, row, issuer_service.multiples_shown(lead, rows, digest) if row is not None else {})
            except Exception:  # noqa: BLE001 — one issuer's page must not end the audit
                logger.exception('catalogue figures unavailable for %s', lead)
    return {'surfaces': surfaces, 'records': held, 'financials': fins, 'caps': caps, 'tickers': tickers,
            'pages': _pages(issuers) if pages else {}}


def check(found: dict[str, Any], ticker: str) -> dict[str, list[dict]] | None:
    """`audit.calculations.every` of one issuer, by any of its tickers."""
    lead = next((t for t, names in found['tickers'].items() if ticker.upper() in {t, *names}), None)
    if lead is None:
        return None
    return calculations.every(found['surfaces'], lead, found['records'][lead], found['financials'].get(lead), found['caps'].get(lead))


# The checks as the issuer page names them: an investor sees no rule codes (ТЗ §6).
_TOLD = {'same': 'CALC-01', 'latest': 'CALC-02', 'whole': 'CALC-03', 'identity': 'MUL-06'}


def told(ticker: str) -> dict[str, Any]:
    """«Проверка расчётов» of the issuer page: each check of the unified
    calculation with how it came out. The four that compare pages are the last
    audit's own findings, so the page and the owner's registry say the same;
    the three marks are read off the record the page is drawn from.

    state: ok, error, mark (shown with a mark), na (nothing to check),
    pending (no audit has run yet). Blocking."""
    from audit import store
    from server.market import multiples

    record = unified_base.read().get(ticker.upper())
    if record is None:
        return {'supported': False}
    lead, run = record['issuer'], store.latest_run()
    found = {f['rule_code'] for f in store.find_findings(ticker=lead, limit=2000)}
    item = next((i for i in asyncio.run(multiples.aread()).get('items') or [] if i['ticker'] == ticker.upper()), {})
    figures = {k: None if is_sound_year(item.get(k)) else (item.get(k) or {}).get('value') for k in ('pe', 'pb', 'roe')}
    whole = (record.get('base') or {}).get('kind') == 'ttm'
    applies = {'same': any(v is not None for v in figures.values()), 'latest': record.get('base') is not None, 'whole': whole,
               'identity': all(v is not None and v > 0 for v in figures.values()) and bool((record.get('average') or {}).get('E'))}
    checks = [{'check': name, 'state': 'error' if rule in found else 'na' if not applies[name] else 'ok' if run else 'pending'}
              for name, rule in _TOLD.items()]
    unusual, wide = calculations.one_off(record), calculations.incomparable(record)
    if record['kind'] == 'bank':
        checks.append({'check': 'one_off', 'state': 'mark' if unusual and not unusual['deducted'] else 'ok', 'args': unusual})
    checks.append({'check': 'comparable', 'state': 'mark' if wide else 'ok', 'args': {'metrics': [x['metric'] for x in wide]}})
    old = bool(record.get('old_balance'))
    checks.append({'check': 'fresh', 'state': 'mark' if old else 'ok', 'args': {'end': record['end']}})
    return {'supported': True, 'checked_at': (run or {}).get('finished_at'), 'base': record.get('base'), 'checks': checks}
