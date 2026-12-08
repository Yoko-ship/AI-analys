"""Reviewed, dated earnings forecasts for forward P/E.

Forward P/E uses only a forecast that can be checked: one published by the
issuer, or a dated analyst forecast with a stated method. Each entry names its
horizon, the share class and currency, and when it was published, so that a
valuation never uses a revision published after its own date. Without such an
entry forward P/E stays empty; year-to-date profit is not a forecast.
"""
from datetime import date
from decimal import Decimal, InvalidOperation
from functools import lru_cache
import json
from pathlib import Path
from urllib.parse import urlparse

REVIEWED = Path(__file__).resolve().parents[1] / 'config' / 'reviewed_eps_forecasts.json'
HORIZONS = {'FY1', 'NTM'}
SOURCE_TYPES = {'issuer', 'analyst'}
FIELDS = {'issuer_id', 'ticker', 'isin', 'horizon', 'horizon_end', 'published_at', 'source_url', 'source_type',
          'methodology', 'currency', 'share_class', 'eps', 'net_profit_thousand', 'preferred_profit_thousand',
          'weighted_average_shares', 'source_lines'}


def _day(value, field):
    try:
        return date.fromisoformat(str(value))
    except ValueError as exc:
        raise ValueError(f'Invalid {field}') from exc


def _amount(value, field):
    try:
        amount = Decimal(str(value))
    except InvalidOperation as exc:
        raise ValueError(f'Invalid {field}') from exc
    if not amount.is_finite():
        raise ValueError(f'Invalid {field}')
    return amount


def validate(entry):
    """Return the forecast with its EPS in UZS per ordinary share, or raise."""
    if not isinstance(entry, dict) or set(entry) - FIELDS:
        raise ValueError('Unknown forecast fields')
    for field in ('issuer_id', 'ticker', 'isin', 'horizon', 'horizon_end', 'published_at', 'source_url', 'source_type'):
        if not str(entry.get(field) or '').strip():
            raise ValueError(f'{field} is required')
    if entry['horizon'] not in HORIZONS or entry['source_type'] not in SOURCE_TYPES:
        raise ValueError('Unknown horizon or source type')
    if entry['source_type'] == 'analyst' and not str(entry.get('methodology') or '').strip():
        raise ValueError('An analyst forecast needs its methodology')
    if entry.get('currency', 'UZS') != 'UZS' or entry.get('share_class', 'ordinary') != 'ordinary':
        raise ValueError('Forecasts must be for ordinary shares in UZS')
    if urlparse(entry['source_url']).scheme != 'https':
        raise ValueError('The forecast source must be an https document')
    published, end = _day(entry['published_at'], 'published_at'), _day(entry['horizon_end'], 'horizon_end')
    if end <= published:
        raise ValueError('The forecast horizon must end after publication')
    lines = entry.get('source_lines')
    if not isinstance(lines, dict) or not lines:
        raise ValueError('source_lines must cite the forecast')
    if 'eps' in entry:
        if {'net_profit_thousand', 'weighted_average_shares'} & entry.keys():
            raise ValueError('Give EPS or profit with shares, not both')
        eps = _amount(entry['eps'], 'eps')
    else:
        profit = _amount(entry.get('net_profit_thousand'), 'net_profit_thousand')
        preferred = _amount(entry.get('preferred_profit_thousand', 0), 'preferred_profit_thousand')
        shares = _amount(entry.get('weighted_average_shares'), 'weighted_average_shares')
        if shares <= 0 or preferred < 0 or shares != shares.to_integral_value():
            raise ValueError('Invalid forecast share basis')
        eps = (profit - preferred) * 1000 / shares
    return {**entry, 'issuer_id': str(entry['issuer_id']), 'ticker': entry['ticker'].upper(),
            'eps_uzs': str(eps), 'currency': 'UZS', 'share_class': 'ordinary'}


@lru_cache(maxsize=1)
def _reviewed(path=REVIEWED):
    if not path.exists():
        return ()
    return tuple(validate(entry) for entry in json.loads(path.read_text(encoding='utf-8')))


def latest(issuer_id, ticker, isin, horizon, valuation_date, entries=None):
    """The newest forecast known on the valuation date whose horizon has not ended."""
    on = str(valuation_date)[:10]
    usable = [f for f in (entries if entries is not None else _reviewed())
              if f['issuer_id'] == str(issuer_id) and f['ticker'] == str(ticker).upper()
              and f['horizon'] == horizon and (not isin or f['isin'] == isin)
              and f['published_at'] <= on < f['horizon_end']]
    if not usable:
        return None
    newest = max(f['published_at'] for f in usable)
    same_day = [f for f in usable if f['published_at'] == newest]
    # Two different forecasts published the same day cannot be ranked.
    return same_day[0] if len({f['eps_uzs'] for f in same_day}) == 1 else None
