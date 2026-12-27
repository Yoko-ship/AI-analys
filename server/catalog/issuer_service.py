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
from server.catalog import (filing_checks, issuer_compare, issuer_forms, issuer_model, issuer_quarters, issuer_twelve, issuer_view, peer_pack,
                            table_rows, usd_rates)
from server.metrics import base as unified_base

from server import parallel
from server.last_good import LastGood, Partial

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


def _merged_lines(template, full):
    """Every line of both views on one column list: a filled template cell wins
    (it carries year-to-date income), the full view adds the lines the template
    leaves out (F1:011/021, bank 4а…8а)."""
    every = set()
    t_values, t_slots = peer_pack._values(template)
    f_values, f_slots = peer_pack._values(full)
    every.update(t_values, f_values)
    slots = sorted(set(t_slots) | set(f_slots), key=lambda k: (k.removeprefix('asof:')[:4], k.startswith('asof:')))
    lines = {}
    for line in every:
        a, b = t_values.get(line, {}), f_values.get(line, {})
        lines[line] = [a.get(k) if a.get(k) is not None else b.get(k) for k in slots]
    return slots, lines


_refuted_lines = table_rows.refused


def _company_series(ticker: str) -> dict[str, dict]:
    """The company page's annual figures (catalogue.snapshots), each year-end as
    its shared rules settled it."""
    from catalogue import snapshots
    return snapshots.get_financials_series(ticker, 'NSBU')


def _asset_side(kind: str, line: str, total: str) -> bool:
    """A line of the balance's asset side, below its total: form 1's 010–390,
    a bank's lines 1–13."""
    form, _, code = line.partition(':')
    if form != total.partition(':')[0] or line == total:
        return False
    digits = re.match(r'\d+', code)
    return bool(digits) and int(digits.group()) < int(re.match(r'\d+', total.partition(':')[2]).group())


def settled_assets(ticker: str, kind: str, columns: list, lines: dict, refuted: dict, reasons: dict):
    """The year-ends whose asset total the company page settled from the next
    year's opening (catalogue.snapshots._corroborate_annual_assets, its
    ASSETS_FROM_NEXT_OPENING note), settled the same way here.

    BIOK's 2024 annual report repeats 2023's assets beside its own
    liabilities and equity; the statement layer refutes all three totals,
    and the page hid the year's balance while the company page shows
    137 386 m from the 2025 openings. Here the asset total becomes the
    settled one, the filed liabilities, equity and passive total stand again
    (they are what the opening adds up to), and the rest of the asset side,
    which gave way with its total, is left out. Lines are in thousands.

    Returns (lines, refuted, reasons, [{slot, filed, assets, periods}]).
    """
    from server.audit.periods import TOTALS

    kind = 'bank' if kind == 'bank' else 'industry'
    total, liabilities, equity = TOTALS[kind]
    notes, lines, refuted, reasons = [], dict(lines), dict(refuted), dict(reasons)
    try:
        series = _company_series(ticker)
    except Exception:  # noqa: BLE001 — the page stands without the company page's settlement
        logger.exception("settled assets unavailable for %s", ticker)
        return lines, refuted, reasons, notes
    for year, row in sorted(series.items()):
        confirmed = row.get('assets_confirmed_by')
        if not confirmed or year not in columns or row.get('total_assets') is None:
            continue
        i, assets = columns.index(year), row['total_assets']

        def filed(line):
            values = lines.get(line) or []
            held = refuted.get(line) or []
            v = values[i] if i < len(values) else None
            return v if v is not None else (held[i] if i < len(held) else None)
        if filed(liabilities) is None or filed(equity) is None or abs(filed(liabilities) + filed(equity) - assets) > 1:
            continue
        # The totals, and any other refuted line the settled total proves (a
        # passive total equal to it: form 1's line 780, a bank's line 31).
        proved = [line for line, held in refuted.items() if line not in (total, liabilities, equity)
                  and i < len(held) and held[i] is not None and abs(held[i] - assets) <= 1]
        for line in (total, liabilities, equity, *proved):
            value = assets if line == total else filed(line)
            row_values = list(lines.get(line) or [None] * len(columns))
            row_values[i] = value
            lines[line] = row_values
            for held in (refuted, reasons):
                if line in held:
                    held[line] = [None if j == i else v for j, v in enumerate(held[line])]
        if confirmed.get('filed') not in (None, 0):
            for line in [x for x in lines if _asset_side(kind, x, total)]:
                lines[line] = [None if j == i else v for j, v in enumerate(lines[line])]
        notes.append({'slot': year, 'filed': confirmed.get('filed'), 'assets': assets,
                      'periods': list(confirmed.get('periods') or [])})
    return lines, refuted, reasons, notes


def _as_filed(kind: str, columns: list, before: dict, amounts: dict, reasons: dict, settled: list[dict]):
    """(amounts, reasons) of the refused lines as the table shows them. The
    asset lines of a year whose total came from the next opening are another
    year's (`settled_assets`): no amount of theirs is this year's. A sum the
    site strikes itself names the refusal of its parts."""
    from server.audit.periods import TOTALS

    amounts, reasons = dict(amounts), dict(reasons)
    total = TOTALS['bank' if kind == 'bank' else 'industry'][0]
    for slot in [n['slot'] for n in settled if n['filed'] not in (None, 0)]:
        i = columns.index(slot)
        for line in {*before, *reasons}:
            if _asset_side(kind, line, total) and any(i < len(row) and row[i] is not None for row in (before.get(line) or [], reasons.get(line) or [])):
                amounts[line] = [None if j == i else v for j, v in enumerate(amounts.get(line) or [None] * len(columns))]
                reasons[line] = ['ASSETS_REPLACED' if j == i else v for j, v in enumerate(reasons.get(line) or [None] * len(columns))]
    return amounts, reasons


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
    drawn = issuer_forms.drawn_kind(kind)
    filed_lines = issuer_forms.as_drawn(kind, lines)
    why = issuer_forms.as_drawn(kind, _refuted_lines(template, full, columns, 'reason'))
    lines, refuted, reasons, settled = settled_assets(
        ticker.upper(), drawn, columns, filed_lines, issuer_forms.as_drawn(kind, _refuted_lines(template, full, columns)), why)
    # What the page shows of the refused lines, apart from every figure.
    shown = _as_filed(drawn, columns, filed_lines, issuer_forms.as_drawn(kind, _refuted_lines(template, full, columns, 'filed')),
                      issuer_forms.with_parts(kind, why), settled)
    co = issuer_model.issuer(ticker.upper(), drawn, columns, lines, refuted, reasons, shown)
    co.settled = settled_on_grid(co, settled)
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
    """Screener rows by every ticker of the issuer."""
    out = {}
    for row in (screener or {}).get('rows') or []:
        for t in [row.get('ticker'), *(row.get('tickers') or [])]:
            if t and t not in out:
                out[t] = row
    return out


def market_digest(market: dict[str, dict]) -> str:
    """The figures of `market_map` that the comparison draws, as a cache key."""
    used = {t: [r.get(k) for k in ('pe', 'pb', 'dy', 'ep', 'cg5', 'price', 'marks')] for t, r in sorted(market.items())}
    return hashlib.sha256(json.dumps(used, default=str).encode()).hexdigest()


def multiples_shown(ticker: str, market: dict, digest: str) -> dict[str, Any]:
    """P/E and P/B as «Коэффициенты» of the issuer's page draws them, None for an empty cell."""
    view = compare(ticker, 'UZS', market, digest)
    if not view.get('supported'):
        return {}
    own = (view['years'].get(view['live']) or {}).get('at', {}).get(ticker) or {}
    marks = own.get('marks') or {}
    return {k: marks[k]['value'] if k in marks else own.get(k) for k in ('pe', 'pb')}


def compare(ticker: str, ccy: str = 'UZS', market: dict | None = None, market_key: str = '') -> dict[str, Any]:
    ticker, key = ticker.upper(), peer_pack.fingerprint()
    pack, made_of = peer_pack.build(), unified_base.stamp()
    records = unified_base.read()

    def build():
        co, kind = _own(ticker, key)
        if co is None:
            return {'ok': True, 'kind': kind, 'supported': False}
        issuers = pack.get('issuers') or {}
        group, sectors, meta = {}, {}, {}
        for t, iss in issuers.items():
            group[t] = issuer_model.Issuer(t, iss['kind'], co.grid, issuer_model.series(iss['kind'], co.grid, iss['columns'], iss['lines']))
            group[t].twelve = records.get(t)
            sectors[t] = iss.get('sector')
            meta[t] = {'name': iss.get('name'), 'sector': iss.get('sector'), 'kind': iss['kind']}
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
        view['issuers'] = meta
        view['sector'] = sector
        return {'ok': True, 'supported': True, 'ccy': ccy, 'market': bool(market), **view}

    return _cached(('compare', key, pack.get('version'), made_of, ticker, ccy, market_key, _cbu_stamp()), build)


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
