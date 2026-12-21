"""Read side of the catalogue issuer page: statements, peers, dividends.

Each response is computed once per filing state (the peer pack fingerprint:
filing versions, audit run, day) and currency, then served from memory.
"""
from __future__ import annotations

import logging
import re
import threading
from datetime import date
from typing import Any

from server.catalog import filing_checks, issuer_compare, issuer_forms, issuer_model, issuer_quarters, issuer_view, peer_pack, usd_rates

logger = logging.getLogger(__name__)
_lock = threading.Lock()
_cache: dict[tuple, Any] = {}
_CACHE_LIMIT = 256


class NotFiled(LookupError):
    """The issuer has no NSBU statements the page can read."""


def _cached(key, build):
    with _lock:
        if key in _cache:
            return _cache[key]
    value = build()
    with _lock:
        if len(_cache) >= _CACHE_LIMIT:
            _cache.clear()
        _cache[key] = value
    return value


def clear():
    with _lock:
        _cache.clear()


def _merged_lines(template, full):
    """Every line of both views on one column list: a filled template cell wins
    (it carries year-to-date income), the full view adds the lines the template
    leaves out (F1:011/021, bank 4а…8а)."""
    every = set()
    t_values, t_slots = peer_pack._values(template, {r.get('id') for r in template.get('rows') or []})
    f_values, f_slots = peer_pack._values(full, {r.get('id') for r in full.get('rows') or []})
    every.update(t_values, f_values)
    slots = sorted(set(t_slots) | set(f_slots), key=lambda k: (k.removeprefix('asof:')[:4], k.startswith('asof:')))
    lines = {}
    for line in every:
        a, b = t_values.get(line, {}), f_values.get(line, {})
        lines[line] = [a.get(k) if a.get(k) is not None else b.get(k) for k in slots]
    return slots, lines


def _refuted_lines(template, full, slots, field='value'):
    """{line: [filed amount | None per slot]} of the cells the statement layer
    refuted (`blocked`): left out of every figure, quoted by the data check.
    With field='reason', the layer's reason code instead of the amount."""
    found: dict[str, dict[str, Any]] = {}
    for table in (full, template):  # the template's cell wins, as in _merged_lines
        keys = [c['key'] for c in table.get('columns') or []
                if c.get('basis') != 'ttm' and not str(c.get('key', '')).startswith('ttm:')]
        for row in table.get('rows') or []:
            cells = row.get('cells') or {}
            for key in keys:
                cell = cells.get(key) or {}
                if cell.get('quality') != 'blocked' or peer_pack._number(cell.get('value')) is None:
                    continue
                value = peer_pack._number(cell.get('value')) if field == 'value' else cell.get(field)
                found.setdefault(row.get('id'), {})[peer_pack._slot(key)] = value
    return {line: [by_slot.get(k) for k in slots] for line, by_slot in found.items()}


def own_issuer(ticker: str) -> tuple[issuer_model.Issuer | None, str | None]:
    """(issuer, template). A bank is drawn on the bank page, every other
    template on the enterprise page (`issuer_forms`); the issuer is None when
    a template other than those two has no line the enterprise page reads."""
    read = dict(form='NSBU', scope='separate', include_sources=False, include_ratios=False, from_year=peer_pack.FROM_YEAR)
    try:
        template = peer_pack.load_columns(ticker, view='template', **read)
        full = peer_pack.load_columns(ticker, view='full', **read)
    except ValueError as exc:
        raise NotFiled(str(exc)) from exc
    kind = template.get('template')
    if not kind:
        return None, kind
    columns, lines = _merged_lines(template, full)
    refuted = _refuted_lines(template, full, columns)
    co = issuer_model.issuer(ticker.upper(), issuer_forms.drawn_kind(kind), columns, issuer_forms.as_drawn(kind, lines),
                             issuer_forms.as_drawn(kind, refuted), _refuted_lines(template, full, columns, 'reason'))
    if not co.grid['n'] or not issuer_model.avail_years(co):
        if kind not in ('industry', 'bank'):
            return None, kind
        raise NotFiled('No NSBU statements')
    return co, kind


def _rates(co, ccy):
    return usd_rates.period_rates(co.grid['keys']) if ccy == 'USD' else None


def statement(ticker: str, ccy: str = 'UZS') -> dict[str, Any]:
    ticker = ticker.upper()

    def build():
        co, kind = own_issuer(ticker)
        if co is None:
            return {'ok': True, 'kind': kind, 'supported': False}
        view = issuer_view.statement_view(co)
        # The issuer's own arithmetic, from its filings as stored (§6 of the
        # problem report): shown beside the figures, never applied to them.
        view['dq'] = view['dq'] + filing_checks.for_issuer(ticker, co.grid)
        rates = _rates(co, ccy)
        if rates:
            view = issuer_view.convert_view(view, rates)
            view['rates'] = rates
        return {'ok': True, 'supported': True, 'ccy': ccy, 'unit': 'million', 'template': kind, **view}

    return _cached(('statement', peer_pack.fingerprint(), ticker, ccy), build)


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
    """Screener rows by every ticker of the issuer."""
    out = {}
    for row in (screener or {}).get('rows') or []:
        for t in [row.get('ticker'), *(row.get('tickers') or [])]:
            if t and t not in out:
                out[t] = row
    return out


def compare(ticker: str, ccy: str = 'UZS', market: dict | None = None, market_key: str = '') -> dict[str, Any]:
    ticker = ticker.upper()

    def build():
        co, kind = own_issuer(ticker)
        if co is None:
            return {'ok': True, 'kind': kind, 'supported': False}
        pack = peer_pack.build()
        issuers = pack.get('issuers') or {}
        group, sectors, meta = {}, {}, {}
        for t, iss in issuers.items():
            group[t] = issuer_model.Issuer(t, iss['kind'], co.grid, issuer_model.series(iss['kind'], co.grid, iss['columns'], iss['lines']))
            sectors[t] = iss.get('sector')
            meta[t] = {'name': iss.get('name'), 'sector': iss.get('sector'), 'kind': iss['kind'], 'audit': iss.get('audit')}
        group[co.ticker] = co
        cbu = _bank_cbu(co, issuers) if co.kind == 'bank' else None
        sector = sectors.get(co.ticker)
        if sector is None:
            from server.terminal.service import universe
            sector = next((c.get('sector') for c in universe() if c.get('ticker') == co.ticker), None)
        view = issuer_compare.compare_view(co, sector, group, sectors, market or {}, cbu)
        rates = _rates(co, ccy)
        if rates:
            view = issuer_compare.convert_compare(view, rates)
        view['issuers'] = meta
        view['sector'] = sector
        view['registry'] = registry()
        return {'ok': True, 'supported': True, 'ccy': ccy, 'market': bool(market), **view}

    return _cached(('compare', peer_pack.fingerprint(), ticker, ccy, market_key, _cbu_stamp()), build)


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


def registry() -> list[dict]:
    """Statement checks of every issuer of the pack, each on its own grid."""
    def build():
        pack = peer_pack.build()
        group, meta = {}, {}
        for t, iss in (pack.get('issuers') or {}).items():
            if iss.get('kind'):
                group[t] = issuer_model.issuer(t, iss['kind'], iss['columns'], iss['lines'])
                meta[t] = iss
        return issuer_compare.registry(group, meta)

    return _cached(('registry', peer_pack.fingerprint()), build)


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
