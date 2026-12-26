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


def _shown(metric: dict, judged: dict, period: dict | None) -> dict:
    out = {k: v for k, v in metric.items() if k not in ('estimate', 'computed')}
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
        out[name] = {**_shown(metric, own, record['base']), 'average': own.get('average'),
                     'status': 'ok' if own['value'] is not None else metric.get('status') if metric.get('value') is None else 'no_financials',
                     'calculation_status': 'CALCULATED' if own['value'] is not None else 'NO_DATA' if own['status'] == 'no_data' else 'NOT_MEANINGFUL'}
    return out


def withheld(metric: dict) -> dict:
    """A figure the auditor took off the screen: a dash and a reason."""
    return {**metric, 'withheld': True, 'mark': status.REPORT_ERROR, 'marks': [status.REPORT_ERROR], 'display_value': None, 'display_warning': False}
