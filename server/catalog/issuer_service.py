"""Read side of the catalogue issuer page: statements, peers, dividends.

Each response is computed once per filing state (the peer pack fingerprint:
filing versions, pushed and reviewed figures, day) and currency, then served
from memory.
"""
from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import time
from datetime import date
from typing import Any

import fundamentals
from catalogue import switches
from server.catalog import (coefficients, filing_checks, issuer_compare, issuer_forms, issuer_lines, issuer_model, issuer_quarters, issuer_twelve, issuer_view, peer_pack, table_rows,
                            usd_rates)
from server.metrics import base as unified_base

from server import parallel
from server.last_good import LastGood, Partial
from unified import status

logger = logging.getLogger(__name__)
_lock = threading.Lock()
_cache: dict[tuple, Any] = {}
_CACHE_LIMIT = 256
# A page drawn while one of its checks could not be read is drawn again.
_CACHE_AGE_S = 15 * 60
# Every issuer's page as the quality list last drew it: (filing state, {ticker:
# (view, own_issuer's answer)}). A page of an earlier state is never served.
_ready: tuple[str | None, dict[str, tuple]] = (None, {})
# A page drawn ready while one of its checks could not be read is drawn again too.
_READY_AGE_S = 60 * 60


class NotFiled(LookupError):
    """The issuer has no NSBU statements the page can read."""


def _cached(key, build):
    with _lock:
        built, value = _cache.get(key, (None, None))
    if built is not None and time.monotonic() - built <= _CACHE_AGE_S:
        return value
    value = build()
    with _lock:
        if key not in _cache and len(_cache) >= _CACHE_LIMIT:
            _cache.pop(next(iter(_cache)))  # the oldest: an earlier filing state's first
        _cache.pop(key, None)
        _cache[key] = (time.monotonic(), value)
    return value


def clear():
    global _ready
    with _lock:
        _cache.clear()
    _ready = (None, {})
    _registry.clear()


def settled_on_grid(co: issuer_model.Issuer, notes: list[dict]) -> list[dict]:
    """The settled year-ends in the page's columns, amounts in millions."""
    return [{'y': co.grid['index'][n['slot']], 'filed': None if n['filed'] is None else n['filed'] / 1000,
             'assets': n['assets'] / 1000, 'periods': n['periods']}
            for n in notes if n['slot'] in co.grid['index']]


def _market_row(ticker: str) -> dict | None:
    """The statement row «Рынок» counts the issuer by."""
    from catalogue import snapshots
    from server.terminal.service import universe
    card = next((c for c in universe(all_filings=True) if ticker.upper() in {c['ticker'], *(c.get('tickers') or ())}), {})
    return unified_base.fin_of(snapshots.get_all_financials(), [ticker.upper(), *(card.get('tickers') or ())])


def own_issuer(ticker: str) -> tuple[issuer_model.Issuer | None, str | None]:
    """(issuer, template). A bank is drawn on the bank page, every other
    template on the enterprise page (`issuer_forms`); the issuer is None when
    a template other than those two has no line the enterprise page reads."""
    read = dict(form='NSBU', scope='separate', include_sources=False, include_ratios=False, from_year=peer_pack.OPENING_YEAR)
    try:
        template = peer_pack.load_columns(ticker, view='template', **read)
        full = peer_pack.load_columns(ticker, view='full', **read)
    except ValueError as exc:
        raise NotFiled(str(exc)) from exc
    kind = template.get('template')
    if not kind:
        return None, kind
    drawn = issuer_forms.drawn_kind(kind)
    opening = issuer_lines.opening(kind, template, full, peer_pack.OPENING_YEAR)
    template, full = (issuer_lines.since(table, peer_pack.FROM_YEAR) for table in (template, full))
    columns, lines, refuted, reasons, settled = issuer_lines.read(ticker.upper(), kind, template, full)
    co = issuer_model.issuer(ticker.upper(), drawn, columns, lines, refuted, reasons, issuer_lines.shown(kind, template, full, settled), opening)
    co.settled, co.template = settled_on_grid(co, settled), kind
    co.corrected = issuer_model.corrected(drawn, co.grid, co.d, columns, issuer_forms.as_drawn(kind, table_rows.corrected(template, full, columns)))
    if switches.unified():
        co.twelve = unified_base.record_of(co, issuer_twelve.read(ticker, kind, full, peer_pack.load_columns), _market_row(ticker))
    if not co.grid['n'] or not issuer_model.avail_years(co):
        if kind not in ('industry', 'bank'):
            return None, kind
        raise NotFiled('No NSBU statements')
    return co, kind


def _ready_page(ticker: str, key: str) -> tuple | None:
    state, pages = _ready
    return pages.get(ticker) if state == key else None


def _own(ticker: str, key: str) -> tuple[issuer_model.Issuer | None, str | None]:
    """`own_issuer`, read once per filing state for the page and its comparisons."""
    page = _ready_page(ticker, key)
    return page[1] if page else _cached(('own', key, ticker), lambda: own_issuer(ticker))


def _rates(co, ccy):
    return usd_rates.period_rates(co.grid['keys']) if ccy == 'USD' else None


def _issuer_classes() -> dict[str, list[dict]]:
    """Every share class of each ticker's issuer, with its registered share count."""
    from catalogue import market_store
    from securities_catalog import get_securities_map
    listings = market_store.get_all_listings()
    rows = [{**security, **(listings.get(t) or {}), 'ticker': t} for t, security in get_securities_map().items()]
    return {row['ticker']: members for members in fundamentals.group_by_issuer(rows).values() for row in members}


def share_classes(ticker: str) -> list[dict]:
    try:
        return _cached(('shares',), _issuer_classes).get(ticker.upper()) or []
    except Exception:  # noqa: BLE001 — without the registry the page only lacks EPS
        logger.exception('share counts unavailable for %s', ticker)
        return []


def with_eps(view: dict[str, Any], classes: list[dict]) -> dict[str, Any]:
    """The view with EPS per period, in its own currency: the period's net
    profit on today's count of every share class. A bank's period whose income
    statement the page does not show has none."""
    bank = view['kind'] == 'bank'
    profit = view['lines'].get('NP' if bank else 'F2270') or [None] * len(view['grid']['keys'])
    shown = view['plOk'] if bank else [True] * len(profit)
    return {**view, 'eps': [fundamentals.eps_issuer(classes, v * 1e6 if v is not None and ok else None)['value']
                            for v, ok in zip(profit, shown)]}


def statement(ticker: str, ccy: str = 'UZS') -> dict[str, Any]:
    ticker, key = ticker.upper(), peer_pack.fingerprint()

    def build():
        co, kind = _own(ticker, key)
        if co is None:
            return {'ok': True, 'kind': kind, 'supported': False}
        view = issuer_view.statement_view(co)
        # The issuer's own arithmetic, from its filings as stored (§6 of the
        # problem report): shown beside the figures, never applied to them.
        view['dq'] = issuer_view.joined_checks(view['dq'], filing_checks.for_issuer(ticker, co.grid))
        view['reports'] = issuer_view.reports_told(view['grid'], view['dq'], view['auditIssuer'])
        view['bad'] = {str(y): why for y, why in issuer_model.bad_periods(co, view['dq']).items()}
        rates = _rates(co, ccy)
        if rates:
            view = issuer_view.convert_view(view, rates)
            view['rates'] = rates
        return {'ok': True, 'supported': True, 'ccy': ccy, 'unit': 'million', 'template': kind, **view}

    page = _ready_page(ticker, key) if ccy == 'UZS' else None
    view = page[0] if page else _cached(('statement', key, ticker, ccy), build)
    # The share count changes without a new filing, so EPS stays out of that cache.
    return with_eps(view, share_classes(ticker)) if view['supported'] else view


def quarters(ticker: str, ccy: str = 'UZS') -> dict[str, Any]:
    """«Кварталы» of the statement tables: every quarter at once, read only when asked."""
    ticker = ticker.upper()

    def build():
        read = dict(form='NSBU', scope='separate', include_sources=False, include_ratios=False, from_year=issuer_model.FIRST_YEAR)
        try:
            template = peer_pack.load_columns(ticker, view='template', freq='quarter', **read)
        except ValueError as exc:
            raise NotFiled(str(exc)) from exc
        kind = template.get('template')
        if not kind:
            return {'ok': True, 'kind': kind, 'supported': False}
        view = issuer_quarters.quarter_view(
            kind, template, peer_pack.load_columns(ticker, view='full', freq='quarter', **read),
            peer_pack.load_columns(ticker, view='template', freq='interim', **read),
            peer_pack.load_columns(ticker, view='template', freq='annual', **read))
        if ccy == 'USD' and view['keys']:
            view = issuer_quarters.convert(view, usd_rates.period_rates([f'q:{k}' for k in view['keys']]))
        return {'ok': True, 'supported': True, 'ccy': ccy, 'unit': 'million', **view}

    return _cached(('quarters', peer_pack.fingerprint(), ticker, ccy), build)


def market_map(screener: dict | None) -> dict[str, dict]:
    """Screener rows by every ticker of the issuer, with its past years (market_years) beside today."""
    out, past = {}, (screener or {}).get('market_years') or {}
    for row in (screener or {}).get('rows') or []:
        if row.get('ticker') in past:
            row = {**row, 'market_years': past[row['ticker']]}
        for t in [row.get('ticker'), *(row.get('tickers') or [])]:
            if t and t not in out:
                out[t] = row
    return out


def market_digest(market: dict[str, dict]) -> str:
    """The figures of `market_map` that the comparison draws, as a cache key."""
    used = {t: [r.get(k) for k in ('pe', 'pb', 'ps', 'dy', 'price', 'marks', 'market_cap', 'market_cap_reason', 'issuer_shares', 'issuer_par', 'dividends_12m', 'market_years')] + [(r.get('unified') or {}).get('pe_end'), {k: (r.get('metric_reasons') or {}).get(k) for k in ('pe', 'pb', 'ps')}] for t, r in sorted(market.items())}
    return hashlib.sha256(json.dumps(used, default=str).encode()).hexdigest()


def multiples_shown(ticker: str, market: dict, digest: str) -> dict[str, Any]:
    """P/E and P/B as «Коэффициенты» of the issuer's page draws them, None for an empty cell."""
    view = compare(ticker, 'UZS', market, digest)
    if not view.get('supported'):
        return {}
    own = (view['years'].get(view['live']) or {}).get('at', {}).get(ticker) or {}
    marks = own.get('marks') or {}
    # One struck on a refused amount is no figure of the calculation: «Рынок» keeps it apart from its value too.
    return {k: (None if status.AS_FILED in (marks[k].get('marks') or ()) else marks[k]['value']) if k in marks else own.get(k) for k in ('pe', 'pb')}


def compare(ticker: str, ccy: str = 'UZS', market: dict | None = None, market_key: str = '') -> dict[str, Any]:
    """The comparison of these very figures and prices: the auditor's. Readers
    are served by `compare_ready`."""
    ticker, key = ticker.upper(), peer_pack.fingerprint()
    pack, made_of = peer_pack.build(), unified_base.stamp()
    records = unified_base.read()
    return _cached(('compare', key, pack.get('version'), made_of, ticker, ccy, market_key, _cbu_stamp()),
                   lambda: _compared(ticker, ccy, market, key, pack, records))


def compared(ticker: str, ccy: str = 'UZS', market: dict | None = None) -> dict[str, Any]:
    """`compare` for a caller that keeps the answer itself."""
    return _compared(ticker.upper(), ccy, market, peer_pack.fingerprint(), peer_pack.build(), unified_base.read())


def peer_issuer(ticker: str, packed: dict, grid: dict) -> issuer_model.Issuer:
    """An issuer of the peer pack on the page's grid."""
    co = issuer_model.Issuer(ticker, packed['kind'], grid, issuer_model.series(packed['kind'], grid, packed['columns'], packed['lines']))
    co.opening, co.template, co.sector = issuer_model.opened(packed.get('opening')), packed.get('template'), packed.get('sector')
    return co


def _compared(ticker: str, ccy: str, market: dict | None, key: str, pack: dict, records: dict) -> dict[str, Any]:
    co, kind = _own(ticker, key)
    if co is None:
        return {'ok': True, 'kind': kind, 'supported': False}
    issuers = pack.get('issuers') or {}
    group, sectors, meta = {}, {}, {}
    for t, iss in issuers.items():
        group[t] = peer_issuer(t, iss, co.grid)
        group[t].twelve = records.get(t)
        sectors[t] = iss.get('sector')
        meta[t] = {'name': iss.get('name'), 'sector': iss.get('sector'), 'kind': iss['kind'], 'family': coefficients.family(iss.get('template') or iss['kind'], iss.get('sector'))}
    group[co.ticker] = co
    cbu = _bank_cbu(co, issuers) if co.kind == 'bank' else None
    sector = sectors.get(co.ticker)
    if sector is None:
        from server.terminal.service import universe
        sector = next((c.get('sector') for c in universe() if c.get('ticker') == co.ticker), None)
    view = issuer_compare.compare_view(co, sector, group, sectors, market or {}, cbu)
    rates = _rates(co, ccy)
    if rates and co.twelve and co.grid['ytd'] >= 0:
        [over] = usd_rates.period_rates([f"ttm:{co.grid['ytdDate']}"])
        rates = [{**r, 'flow12': over['flow']} if i == co.grid['ytd'] else r for i, r in enumerate(rates)]
    if rates:
        view = issuer_compare.convert_compare(view, rates)
    view = issuer_compare.light(view)
    view['issuers'] = meta
    view['sector'] = sector
    return {'ok': True, 'supported': True, 'ccy': ccy, 'market': bool(market), **view}


def _cbu_stamp():
    from server.terminal import cbu
    try:
        return cbu.stamp(issuer_compare.CBU_KINDS)
    except Exception:
        logger.exception('CBU tables unavailable for the issuer page')
        return None


def _bank_cbu(co, issuers) -> dict:
    """Every bank's CBU figures at each period end of the issuer's grid."""
    from server.terminal import cbu
    days = {issuer_compare.cbu_day(co.grid, i) for i in range(co.grid['n'])}
    aliases = {t: iss.get('tickers') or [t] for t, iss in issuers.items() if iss.get('kind') == 'bank'}
    aliases.setdefault(co.ticker, [co.ticker])
    try:
        stored = cbu.tables(issuer_compare.CBU_KINDS, days)
    except Exception:
        logger.exception('CBU tables unavailable for %s', co.ticker)
        return {}
    return issuer_compare.cbu_at(co.grid, stored, aliases)


def _registry_row(ticker: str) -> dict | None:
    try:
        view = statement(ticker)
    except NotFiled:
        return None
    return issuer_compare.registry_row(ticker, view) if view.get('supported') else None


def _draw(ticker: str) -> tuple[dict | None, tuple] | None:
    """(the issuer's line of the list, its page to keep ready)."""
    key = peer_pack.fingerprint()
    row = _registry_row(ticker)
    try:
        return row, (statement(ticker), _own(ticker, key))
    except NotFiled:
        return None


def _registry_rows() -> list[dict] | Partial:
    global _ready
    key, pages = peer_pack.fingerprint(), {}
    tickers = [t for t, iss in (peer_pack.build().get('issuers') or {}).items() if iss.get('kind')]
    out, failed = [], None
    for ticker, (drawn, error) in zip(tickers, parallel.each(_draw, tickers)):
        if error:  # one broken issuer must not empty the registry
            logger.error('registry: %s unavailable: %s', ticker, error)
            failed = error
        elif drawn:
            row, pages[ticker] = drawn
            if row:
                out.append(row)
    if failed and not out:
        raise RuntimeError(f'no issuer could be read: {failed}')
    # The state before the first page was read: had a filing arrived since, no
    # reader asks for this state any more.
    _ready = (key, pages)
    return Partial(out) if failed else out


_registry = LastGood(_registry_rows, max_age=_READY_AGE_S)


def registry() -> list[dict]:
    """Every issuer of the pack, each line read off its own Quality tab's view.
    It draws every issuer's page, and leaves them ready for their readers."""
    return _registry.get(_of(peer_pack.build()))


async def aregistry() -> list[dict]:
    """`registry` for a request: waits without holding a thread."""
    return await _registry.aget(_of(await peer_pack.abuild()))


def _of(pack):
    """The list names the issuers of one pack, so it follows the pack and not the
    fingerprint, which moves a minute before the pack does."""
    return pack.get('version'), tuple(pack.get('issuers') or ())


def dividends(ticker: str, items: list[dict], market_row: dict | None, deposit, today: date | None = None) -> dict[str, Any]:
    """«Дивиденды»: decisions newest first, the last ordinary dividend, its yield
    on today's price (only when paid within a year), totals by decision year
    and the gap to the CBU deposit rate. `deposit` is the CBU series point
    {'value', 'period': 'YYYY-MM'} (a bare rate is accepted too)."""
    today = today or date.today()
    deposit_rate = deposit.get('value') if isinstance(deposit, dict) else deposit
    month = re.fullmatch(r'(\d{4})-M?(\d{2})', str(deposit.get('period') or '')) if isinstance(deposit, dict) else None
    deposit_period = f'{month[1]}-{month[2]}' if month else None

    def num(v):
        try:
            return None if v in (None, '') else float(v)
        except (TypeError, ValueError):
            return None

    rows = sorted(({'d': str(d['decision_date'])[:10], 'o': num(d.get('ordinary_amount')), 'op': num(d.get('ordinary_percent')),
                    'p': num(d.get('preferred_amount')), 'pp': num(d.get('preferred_percent')),
                    's': d.get('ordinary_start'), 'e': d.get('ordinary_end')} for d in items if d.get('decision_date')),
                  key=lambda r: r['d'], reverse=True)
    mk = market_row or {}
    price, ep = num(mk.get('price')), num(mk.get('ep'))
    last = next((r for r in rows if (r['o'] or 0) > 0), None)
    recent = last if last and (today - date.fromisoformat(last['d'])).days <= 366 else None
    yld = recent['o'] / price * 100 if recent and price else None
    note = 'no_recent' if not recent else 'no_price' if not price else 'last_to_price'
    paid = sum((r['o'] or 0) > 0 for r in rows)
    since = int(rows[-1]['d'][:4]) if rows else None
    totals = {}
    for r in rows:
        y = int(r['d'][:4])
        totals[y] = totals.get(y, 0) + (r['o'] or 0)
    years = [{'y': y, 'v': totals.get(y, 0)} for y in range(since, today.year + 1)] if since else []
    gap = yld - deposit_rate if yld is not None and deposit_rate is not None else None
    return {'ok': True, 'ticker': ticker, 'rows': rows, 'last': last, 'yield': yld, 'yieldNote': note, 'ep': ep if ep and ep > 0 else None,
            'deposit': deposit_rate, 'depositPeriod': deposit_period, 'gap': gap, 'paid': paid, 'total': len(rows), 'since': since, 'years': years}
