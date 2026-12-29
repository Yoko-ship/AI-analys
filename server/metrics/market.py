"""The market's multiples under the unified calculation: the same figures with
their twelve months named and their status by the one rule (`unified.status`).
"""
from __future__ import annotations

import math
from datetime import date
from typing import Any

import fundamentals
from server.metrics.refused import refuses
from unified import periods, status

NOT_APPLICABLE = 'not_applicable'
_NO_PRICE = frozenset({'STALE_PRICE', 'INCOMPLETE_MARKET_CAP'})
FROM_RECORD = {'roe': 'roe', 'roa': 'roa', 'net_margin': 'nm'}
PRICED = ('pe', 'pb', 'ps')
# Struck on the balance of one day.
AT_DATE = ('pb', 'equity_assets', 'bvps')
OVERLAID = (*PRICED, *FROM_RECORD)


def _judge(name: str, metric: dict, old: bool, code: str | None = None, loss: bool = False, period: bool = True, refused: bool = False, below: bool = False) -> dict:
    legacy, calculated = metric.get('status'), metric.get('calculation_status')
    if legacy == NOT_APPLICABLE:
        return {'value': None, 'status': NOT_APPLICABLE, 'marks': [NOT_APPLICABLE]}
    if legacy == 'no_share_count' and not refused:
        return {'value': None, 'status': status.NO_SHARES, 'marks': [status.NO_SHARES]}
    return status.judge(code or name, metric.get('value'), loss=loss or legacy == 'loss_making', negative_equity=legacy == 'negative_equity' or below,
                        price=calculated not in _NO_PRICE and legacy != 'no_market_cap',
                        refuted='balance' if refused else 'line' if calculated == 'DATA_CONFLICT' else None, old=old, period=period)


# How the old calculation got its figure: says nothing of one taken from the record.
_OLD_METHOD = frozenset({'raw_result', 'numerator_value', 'annualised_net_income', 'denominator_value', 'denominator_basis', 'denominator_period', 'opening_balance',
                         'closing_balance', 'period_months', 'annualised', 'method_id', 'formula', 'note', 'base_period', 'financial_period', 'allowed'})


# The line above and the line below, by the kind's own codes (server.catalog.issuer_twelve).
_ABOVE_BELOW = {'roe': ('NP', 'np', 'E'), 'roa': ('NP', 'np', 'A'), 'net_margin': ('NP', 'np', None)}


def _inputs(name: str, flows: dict, average: dict) -> dict[str, float]:
    """What the record divided, in sums."""
    bank, company, under = _ABOVE_BELOW[name]
    below = average.get(under) if under else flows.get('rev')
    found = {'net_income_12m': flows.get(bank, flows.get(company)), f"average_{'equity' if under == 'E' else 'assets'}" if under else 'revenue_12m': below}
    return {k: v * 1e6 for k, v in found.items() if v is not None}


def _shown(metric: dict, judged: dict, period: dict | None, own: bool = False) -> dict:
    out = {k: v for k, v in metric.items() if k not in ('estimate', 'computed') and not (own and k in _OLD_METHOD)}
    value = judged['value']
    out.update(value=value, display_value=value, mark=judged['status'], marks=judged['marks'], period=period)
    if value is None:
        out['display_warning'] = False
    for key in ('computed', 'refuted'):  # why there is no figure, for the words beside it
        if judged.get(key) is not None:
            out[key] = judged[key]
    return out


def _counted_from(record: dict, fin: dict | None, today: date) -> tuple[dict | None, dict, bool, bool]:
    """(twelve months, balance day, old, old balance) of the multiples. They are
    counted from the market's own row: for the minutes when a new filing is in
    one store and not yet in the other, that row is the report they name."""
    end = periods.row_end(fin) if fin else None
    if end is None or end.isoformat() == record['end']:
        return record['base'], {'kind': 'date', 'end': record['end']}, record['old'], record['old_balance']
    base = periods.base_of(fin, fundamentals.twelve_month_flows(fin, ('net_income',))['methods'].get('net_income'))
    return base, {'kind': 'date', 'end': end.isoformat()}, periods.old(base, end, today), periods.is_old(end, today)


# A price multiple's flow: in the market's row, in the record, and by its name in the inputs.
_PRICED_ON = {'pe': ('net_income', ('NP', 'np'), 'ttm_net_income'), 'ps': ('revenue', ('rev',), 'ttm_revenue')}


def _named(base: dict) -> str:
    """The months in the arithmetic form the rows carry: «2025A + 9М2026 − 9М2025»."""
    year, month = base['year'], int(base['end'][5:7])
    return f'{year}A' if base['kind'] != 'ttm' else f'{year - 1}A + {month}М{year} − {month}М{year - 1}'


def _flows(record: dict) -> dict:
    """The issuer's twelve months, or the full year that stands for them."""
    return record.get('flows') or record.get('year_flows') or {}


def _one_twelve_months(name: str, metric: dict, record: dict, fin: dict | None) -> tuple[dict, dict | None]:
    """(the multiple, its twelve months), on the record's where the market's row
    of the same date holds others: a row without last year's interim falls back
    to the full year, and P/E of 2025 stood under «12 мес. до сентября 2026»
    beside a ROE of those months (CBSK), or another amount for the same months:
    a bank's income before expenses read as its profit (IPTB 2025). Without the record's flow the figure
    stays and names the months it was counted from."""
    base = record['base']
    if fin is None or metric.get('status') == NOT_APPLICABLE:
        return metric, base
    field, codes, said = _PRICED_ON[name]
    rows = periods.base_of(fin, fundamentals.twelve_month_flows(fin, (field,))['methods'].get(field))
    flow = next((_flows(record)[c] for c in codes if _flows(record).get(c) is not None), None)
    used = (metric.get('inputs') or {}).get(said)
    if rows == base and (flow is None or used is None or math.isclose(used, flow * 1e6, rel_tol=1e-6, abs_tol=1e3)):
        return metric, base
    cap = (metric.get('inputs') or {}).get('issuer_market_cap')
    if base is None or flow is None:
        return metric, rows if metric.get('value') is not None and rows else base
    if cap is None or metric.get('calculation_status') in (*_NO_PRICE, 'DATA_CONFLICT'):
        return metric, base
    value = cap / (flow * 1e6) if flow > 0 else None
    kept = {k: v for k, v in metric.items() if k not in ('limitation_reason', 'computed')}
    return {**kept, 'value': value, 'base_period': _named(base), 'base_months': 12, 'financial_period': _named(base), 'inputs': {'issuer_market_cap': cap, said: flow * 1e6},
            'status': 'ok' if value is not None else 'loss_making' if flow < 0 else 'no_financials',
            'calculation_status': 'CALCULATED' if value is not None else 'NOT_MEANINGFUL' if flow < 0 else 'NO_DATA'}, base


def _on_last_balance(name: str, metric: dict, record: dict, day: str) -> dict | None:
    """A figure of the balance struck on the record's own one, where the market's
    row, of an older report, has none (UTGA: the row is of 2023, the balance of
    March 2025) or holds other amounts for that very day (TNBN: one currency's
    column of a balance split in two). The record's balance has been checked."""
    equity, assets, given = record.get('equity'), record.get('assets'), metric.get('inputs') or {}
    if equity is None:
        return None
    if metric.get('value') is not None:
        pairs = ((given.get('ending_equity'), equity), (given.get('ending_assets'), assets))
        if day != record['end'] or metric.get('calculation_status') != 'CALCULATED' or all(a is None or b is None or math.isclose(a, b * 1e6, rel_tol=1e-6, abs_tol=1e3) for a, b in pairs):
            return None
    elif metric.get('calculation_status') != 'NO_DATA':
        return None
    if name == 'equity_assets':
        if not assets or assets <= 0 or equity > assets:
            return None
        judged = {'value': equity / assets * 100, 'status': fundamentals.STATUS_OK if equity >= 0 else fundamentals.STATUS_NEGATIVE_EQUITY}
        inputs = {'ending_equity': equity * 1e6, 'ending_assets': assets * 1e6}
    else:
        beside = 'issuer_market_cap' if name == 'pb' else 'total_issuer_shares_outstanding'
        if not given.get(beside):
            return None
        inputs = {beside: given[beside], 'ending_equity': equity * 1e6}
        if equity <= 0:
            judged = {'value': None, 'status': fundamentals.STATUS_NEGATIVE_EQUITY}
        elif name == 'pb':  # under the row's own rule for an improbable figure: published with its flag, never as a plain one
            judged = fundamentals.price_to_book(given[beside] / (equity * 1e6))
        else:
            judged = {'value': equity * 1e6 / given[beside], 'status': fundamentals.STATUS_OK}
    kept = {k: v for k, v in metric.items() if k not in ('limitation_reason', 'computed', 'base_period', 'note')}
    return {**kept, **judged, 'balance_source': 'record', 'calculation_status': 'CALCULATED' if judged['value'] is not None else 'NOT_MEANINGFUL',
            'financial_period': record['end'], 'inputs': inputs}


def _priced_as_filed(name: str, metric: dict, record: dict) -> dict | None:
    """P/E or P/S on the amount a refused line files (`issuer_twelve._as_filed`),
    under the rules of a published one; for the company page and «Рынок», beside a blank value."""
    flow = next((f for code in _PRICED_ON[name][1] if (f := ((record.get('as_filed') or {}).get('flows') or {}).get(code))), None)
    if flow is None or metric.get('status') == NOT_APPLICABLE:
        return None
    cap = (metric.get('inputs') or {}).get('issuer_market_cap')
    if metric.get('calculation_status') in (*_NO_PRICE, 'DATA_CONFLICT'):
        cap = None
    value = cap / (flow['value'] * 1e6) if cap and flow['value'] > 0 else None
    judged = status.judge(name, value, loss=flow['value'] < 0, old=record['old'])
    if value is None and judged['status'] != status.LOSS:
        return None
    return {'value': judged['value'], 'marks': judged['marks'], 'why': flow['why'], 'period': record['base'],
            'inputs': {'issuer_market_cap': cap, _PRICED_ON[name][2]: flow['value'] * 1e6}, **_told_parts(flow.get('parts'))}


def _loss_over_revenue(multiples: dict[str, Any]) -> bool:
    """Whether P/E was held back only because the profit is out of proportion to
    the revenue, and that profit is a loss: a company with next to no sales may
    lose many times them, and a loss has no P/E whatever its size (UZML 2025)."""
    pe = multiples.get('pe') or {}
    earned = (pe.get('inputs') or {}).get('ttm_net_income')
    if earned is None or earned >= 0 or pe.get('status') != fundamentals.STATUS_UNVERIFIED:
        return False
    findings = (multiples.get('validation') or {}).get('findings') or []
    return {f['code'] for f in findings if f['field'] in fundamentals.MULTIPLE_INPUTS['pe']} == {'net_gt_revenue'}


def overlay(multiples: dict[str, Any], record: dict | None, fin: dict | None = None, today: date | None = None) -> dict[str, Any]:
    """The issuer's multiples with the unified period and status; `fin` is the
    row they were counted from."""
    if not record:
        return multiples
    profit = _flows(record).get('NP', _flows(record).get('np'))
    loss = profit < 0 if profit is not None else _loss_over_revenue(multiples)
    out = {**multiples, 'balance_refused': bool(record.get('balance_refused'))}
    base, balance, old, old_balance = _counted_from(record, fin, today or date.today())
    below = record.get('equity_below') is True and balance['end'] == record['end']  # of the last day, not of an average
    for name in dict.fromkeys((*PRICED, *AT_DATE)):
        metric = multiples.get(name)
        if isinstance(metric, dict):
            at_date = name in AT_DATE
            struck = _on_last_balance(name, metric, record, balance['end']) if name in AT_DATE else None
            if struck:
                last = {'kind': 'date', 'end': record['end']}
                out[name] = _shown(struck, _judge(name, struck, record['old_balance'], refused=refuses(record, record['end']), below=below), last)
                continue
            # A profit or revenue the site refuses is in no multiple either, whatever the market's row holds.
            if not at_date and balance['end'] == record['end'] and set(_PRICED_ON[name][1]) & set(record.get('refused_flows') or ()):
                out[name] = _shown(metric, status.judge(name, None, refuted='line'), record['base'])
                if filed := _priced_as_filed(name, metric, record):
                    out[name]['as_filed'] = filed
                continue
            refused, months, stale = at_date and refuses(record, balance['end']), base, old
            if not at_date and balance['end'] == record['end']:
                metric, months = _one_twelve_months(name, metric, record, fin)
                if name == 'pe' and metric is not multiples['pe']:  # the row's own label is the profit's
                    out.update(base_period=metric['base_period'], base_months=12)
                stale = old if months == base else periods.old(months, date.fromisoformat(record['end']), today or date.today())
            if at_date and metric.get('value') is None and record.get('equity') is not None:
                balance = {'kind': 'date', 'end': record['end']}  # what is lacking stands beside the record's balance, not the row's (YGSY)
            out[name] = _shown(metric, _judge(name, metric, old_balance if at_date else stale, loss=loss, period=at_date or months is not None, refused=refused, below=below and at_date), balance if at_date else months)
    for name, code in FROM_RECORD.items():
        metric, own = multiples.get(name), record['metrics'].get(code)
        if not isinstance(metric, dict):
            continue
        if own is None:  # margins are for all but banks (ТЗ §4), as in the catalogue and the comparison
            out[name] = {**_shown(metric, _judge(name, {'status': NOT_APPLICABLE}, False), record['base'], own=True), 'status': NOT_APPLICABLE, 'calculation_status': 'NOT_APPLICABLE', 'inputs': {}}
            continue
        out[name] = {**_shown(metric, own, record['base'], own=True), 'average': own.get('average'), 'inputs': _inputs(name, _flows(record), record.get('average') or record.get('year_average') or {}),
                     'status': 'ok' if own['value'] is not None else metric.get('status') if metric.get('value') is None else 'no_financials',
                     'calculation_status': 'CALCULATED' if own['value'] is not None else 'NO_DATA' if own['status'] == 'no_data' else 'NOT_MEANINGFUL'}
        if filed := ((record.get('as_filed') or {}).get('metrics') or {}).get(code):
            used, parts = record['as_filed'].get('used') or {}, ((record['as_filed'].get('flows') or {}).get('np') or {}).get('parts')
            out[name]['as_filed'] = {**filed, 'period': record['base'], 'inputs': _inputs(name, used, used), **_told_parts(parts)}
    return {name: _with_parts(name, metric, fin) for name, metric in out.items()}


def _told_parts(parts: list[float] | None) -> dict:
    return {'parts': [round(part * 1e6) for part in parts]} if parts else {}


# The amounts a metric is struck on, by their names in its inputs (`warned` names a year's own differently): above, below, times.
_DIVIDED = {
    'pe': (('issuer_market_cap',), ('ttm_net_income', 'net_income'), 1), 'ps': (('issuer_market_cap',), ('ttm_revenue', 'revenue'), 1),
    'pb': (('issuer_market_cap',), ('ending_equity',), 1), 'bvps': (('ending_equity',), ('total_issuer_shares_outstanding',), 1),
    'roe': (('net_income_12m',), ('average_equity',), 100), 'roa': (('net_income_12m',), ('average_assets',), 100),
    'net_margin': (('net_income_12m',), ('revenue_12m',), 100), 'equity_assets': (('ending_equity',), ('ending_assets',), 100),
}
# The flow whose twelve months are told part by part, and its name in the inputs.
_SUMMED = {'pe': ('net_income', 'ttm_net_income'), 'ps': ('revenue', 'ttm_revenue'), **dict.fromkeys(FROM_RECORD, ('net_income', 'net_income_12m'))}
_BELOW_ZERO = frozenset({status.LOSS, status.NEGATIVE_EQUITY, status.NEGATIVE_AVERAGE})


def _with_parts(name: str, metric: Any, fin: dict | None) -> Any:
    """The metric with the year, this year's months and last year's behind its flow,
    where the market's row holds them and they make the very amount it was struck on."""
    if name not in _SUMMED or not isinstance(metric, dict) or (metric.get('period') or {}).get('kind') != 'ttm':
        return metric
    field, said = _SUMMED[name]
    parts = [(row or {}).get(field) for row in ((fin or {}).get('annual'), fin, (fin or {}).get('prior'))]
    if None in parts or fundamentals.twelve_month_flows(fin, (field,))['methods'].get(field) != 'ttm':
        return metric

    def told(shown: dict) -> dict:
        used = (shown.get('inputs') or {}).get(said)
        made = used is not None and 'parts' not in shown and math.isclose(parts[0] + parts[1] - parts[2], used, rel_tol=1e-6, abs_tol=1e3)
        return {**shown, 'parts': [round(part) for part in parts]} if made else shown
    metric = told(metric)
    return {**metric, 'as_filed': told(metric['as_filed'])} if metric.get('as_filed') else metric


def _calc(name: str, shown: dict) -> list[int] | None:
    """[above, below] in whole sums (shares under BVPS) of a figure a page shows, or
    of a loss or a negative equity it names. None where the amounts at hand do not
    give that figure back: the page then says nothing of how it was struck."""
    above, below, times = _DIVIDED[name]
    given = shown.get('inputs') or {}
    over, under = (next((given[k] for k in names if given.get(k) is not None), None) for names in (above, below))
    if over is None or under is None:
        return None
    value, marks = shown.get('value'), shown.get('marks') or ()
    if value is None and status.INCOMPARABLE in marks:
        value = shown.get('computed')
    stands = under < 0 and bool(_BELOW_ZERO & set(marks)) if value is None else bool(under) and math.isclose(over / under * times, value, rel_tol=1e-6, abs_tol=1e-9)
    return [round(over), round(under)] if stands else None


def calculated(row: dict[str, Any]) -> dict[str, Any]:
    """A row of the market with the two amounts behind each figure (`calc`), its last
    step: after the auditor and an earlier year's figure have had their say."""
    out = dict(row)
    for name in _DIVIDED:
        metric = row.get(name)
        if not isinstance(metric, dict) or not metric.get('mark'):
            continue
        if calc := _calc(name, metric):
            out[name] = metric = {**metric, 'calc': calc}
        if metric.get('as_filed') and (calc := _calc(name, metric['as_filed'])):
            out[name] = {**metric, 'as_filed': {**metric['as_filed'], 'calc': calc}}
    return out


def withheld(metric: dict, refused: bool = False) -> dict:
    """A figure the auditor took off the screen: a dash and a reason."""
    return {**metric, **({'refuted': 'balance'} if refused else {}), 'withheld': True, 'mark': status.REPORT_ERROR, 'marks': [status.REPORT_ERROR], 'display_value': None, 'display_warning': False}
