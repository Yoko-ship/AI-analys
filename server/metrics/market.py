"""The market's multiples under the unified calculation: the same figures with
their twelve months named and their status by the one rule (`unified.status`).
"""
from __future__ import annotations

from typing import Any

from unified import status

NOT_APPLICABLE = 'not_applicable'
_NO_PRICE = frozenset({'STALE_PRICE', 'INCOMPLETE_MARKET_CAP'})
FROM_RECORD = {'roe': 'roe', 'roa': 'roa', 'net_margin': 'nm'}
PRICED = ('pe', 'pb', 'ps')
OVERLAID = (*PRICED, *FROM_RECORD)


def _judge(name: str, metric: dict, old: bool, code: str | None = None, loss: bool = False) -> dict:
    legacy, calculated = metric.get('status'), metric.get('calculation_status')
    if legacy == NOT_APPLICABLE:
        return {'value': None, 'status': NOT_APPLICABLE, 'marks': [NOT_APPLICABLE]}
    return status.judge(code or name, metric.get('value'), loss=loss or legacy == 'loss_making', negative_equity=legacy == 'negative_equity',
                        price=calculated not in _NO_PRICE and legacy != 'no_market_cap',
                        refuted='line' if calculated == 'DATA_CONFLICT' else None, old=old)


# How the old calculation got its figure: says nothing of one taken from the record.
_OLD_METHOD = frozenset({'raw_result', 'numerator_value', 'annualised_net_income', 'denominator_value', 'denominator_basis', 'denominator_period', 'opening_balance',
                         'closing_balance', 'period_months', 'annualised', 'method_id', 'formula', 'note', 'base_period', 'financial_period', 'allowed'})


# The line above and the line below, by the kind's own codes (server.catalog.issuer_twelve).
_ABOVE_BELOW = {'roe': ('NP', 'np', 'E'), 'roa': ('NP', 'np', 'A'), 'net_margin': ('NP', 'np', None)}


def _inputs(name: str, record: dict) -> dict[str, float]:
    """What the record divided, in sums; nothing for a full year, whose column shows it."""
    flows, (bank, company, under) = record.get('flows') or {}, _ABOVE_BELOW[name]
    below = (record.get('average') or {}).get(under) if under else flows.get('rev')
    found = {'net_income_12m': flows.get(bank, flows.get(company)), f"average_{'equity' if under == 'E' else 'assets'}" if under else 'revenue_12m': below}
    return {k: v * 1e6 for k, v in found.items() if v is not None}


def _shown(metric: dict, judged: dict, period: dict | None, own: bool = False) -> dict:
    out = {k: v for k, v in metric.items() if k not in ('estimate', 'computed') and not (own and k in _OLD_METHOD)}
    value = judged['value']
    out.update(value=value, display_value=value, mark=judged['status'], marks=judged['marks'], period=period)
    if value is None:
        out['display_warning'] = False
    if judged.get('computed') is not None:
        out['computed'] = judged['computed']
    return out


def overlay(multiples: dict[str, Any], record: dict | None) -> dict[str, Any]:
    """The issuer's multiples with the unified period and status."""
    if not record:
        return multiples
    flows = record.get('flows') or {}
    profit = flows.get('NP', flows.get('np'))
    loss = profit is not None and profit < 0
    out, balance = dict(multiples), {'kind': 'date', 'end': record['end']}
    for name in PRICED:
        metric = multiples.get(name)
        if isinstance(metric, dict):
            at_date = name == 'pb'
            out[name] = _shown(metric, _judge(name, metric, record['old_balance'] if at_date else record['old'], loss=loss), balance if at_date else record['base'])
    for name, code in FROM_RECORD.items():
        metric, own = multiples.get(name), record['metrics'].get(code)
        if not isinstance(metric, dict):
            continue
        if own is None:  # a bank's net margin is of its total income and only here
            out[name] = _shown(metric, _judge(name, metric, record['old'], code), record['base'])
            continue
        out[name] = {**_shown(metric, own, record['base'], own=True), 'average': own.get('average'), 'inputs': _inputs(name, record),
                     'status': 'ok' if own['value'] is not None else metric.get('status') if metric.get('value') is None else 'no_financials',
                     'calculation_status': 'CALCULATED' if own['value'] is not None else 'NO_DATA' if own['status'] == 'no_data' else 'NOT_MEANINGFUL'}
    return out


def withheld(metric: dict) -> dict:
    """A figure the auditor took off the screen: a dash and a reason."""
    return {**metric, 'withheld': True, 'mark': status.REPORT_ERROR, 'marks': [status.REPORT_ERROR], 'display_value': None, 'display_warning': False}
