"""What stands in place of a figure the site refuses, once the owner lets
readers see the auditor's doubts (switch «warnings», auditor ТЗ §5.2): the
issuer's last sound year, named and marked. A marked figure is in no median,
rank or filter (`unified.status.counted`).

Pure functions of a record and a board row, so the list the owner is shown
before turning the switch on is made by the very code that will act.
"""
from __future__ import annotations

from datetime import date
from typing import Any

import fundamentals
from server.metrics.market import AT_DATE, FROM_RECORD, PRICED
from unified import periods, status

THOUSANDS = 1000  # the checked lines are in thousands, the market's inputs in sums
# A price figure: the checked lines it reads, and what of the market stands beside them.
_READS = {'pb': (('total_equity',), 'issuer_market_cap'), 'bvps': (('total_equity',), 'total_issuer_shares_outstanding'), 'equity_assets': (('total_equity', 'total_assets'), None),
          'pe': (('net_income',), 'issuer_market_cap'), 'ps': (('revenue',), 'issuer_market_cap')}
_FLOWS = {'pe': {'NP', 'np'}, 'ps': {'rev'}}
_ON_EQUITY = frozenset({'roe', 'pb', 'bvps', 'equity_assets', 'er', 'de'})
# How a page tells the figure's words apart, beside {value, status, marks}.
TOLD = ('refuted', 'period', 'instead', 'about')
# What readers see with ⚠ (metricMarks.js draws the same four).
KINDS = (status.SOUND_YEAR, status.ONE_OFF, status.OLD, status.OLD_YEAR)
_NO_PRICE = frozenset({'STALE_PRICE', 'INCOMPLETE_MARKET_CAP'})


def is_sound_year(judged) -> bool:
    return (judged or {}).get('mark', (judged or {}).get('status')) == status.SOUND_YEAR


def told(judged: dict, *, period: bool = True) -> dict[str, Any]:
    """The keys a consumer passes on with a sound year's figure; none for any
    other. Without `period` where its own rows name the months otherwise."""
    return {k: judged[k] for k in TOLD if judged.get(k) is not None and (period or k != 'period')} if is_sound_year(judged) else {}


def _of_year(metric: str, judged: dict, year: int, rec: dict, refuted, today: date) -> dict[str, Any]:
    marks = [status.SOUND_YEAR, *judged['marks'], *([status.OLD] if periods.is_old(date(year, 12, 31), today) else [])]
    return {'value': judged['value'], 'status': status.SOUND_YEAR, 'marks': marks, 'refuted': refuted or 'line',
            'period': {'kind': 'last_year', 'year': year, 'end': f'{year}-12-31'}, 'instead': rec['end'], **({'about': 'equity'} if metric in _ON_EQUITY and refuted != 'line' else {})}


def over(rec: dict, today: date) -> dict:
    """The record with the last sound year's figure for each one refused."""
    years = rec.get('years') or {}
    earlier = sorted((y for y in years if f'{y}-12-31' < rec['end']), reverse=True)

    def one(code, own):
        if own['status'] != status.REPORT_ERROR:
            return own
        year = next((y for y in earlier if status.counted(years[y].get(code))), None)
        return own if year is None else _of_year(code, years[year][code], int(year), rec, own.get('refuted'), today)
    return {**rec, 'warned': True, 'metrics': {code: one(code, own) for code, own in rec['metrics'].items()} | _of_day(rec, earlier, today)}


def _of_day(rec: dict, years, today: date) -> dict[str, dict]:
    """The balance ratios the refused report lacks (`checked.day_ratios`), of the
    last year whose own balance is not refused: as `sound_lines` picks it, so the
    share of equity is one on every page."""
    held, refused = rec.get('day') or {}, set(rec.get('refused_ends') or ())
    out = {}
    for code, why in (held.get('refused') or {}).items():
        for year in years:
            judged = status.judge(code, held['years'].get(year, {}).get(code))
            if f'{year}-12-31' not in refused and status.counted(judged):
                out[code] = _of_year(code, judged, int(year), rec, why, today)
                break
    return out


def sound_lines(rec: dict, fields) -> tuple[int, dict[str, float]] | None:
    """(year, its checked lines) of the last full year before the report that has all of `fields`."""
    refused, lines = set(rec.get('refused_ends') or ()), rec.get('refused_lines') or {}
    for day in sorted(rec.get('checked') or {}, reverse=True):
        row = rec['checked'][day]
        if day.endswith('-12-31') and day < rec['end'] and day not in refused and all(row.get(f) is not None and f not in (lines.get(day) or ()) for f in fields):
            return int(day[:4]), row
    return None


def debt(rec: dict, today: date) -> dict[str, Any] | None:
    """The debt share on the last sound balance, percent."""
    found = sound_lines(rec, ('total_liabilities', 'total_assets'))
    if not found or found[1]['total_assets'] <= 0:
        return None
    return _of_year('debt_ratio', status.judge('debt_ratio', found[1]['total_liabilities'] / found[1]['total_assets'] * 100), found[0], rec, 'balance', today)


def _priced(name: str, metric: dict, rec: dict, today: date) -> tuple[dict, dict] | None:
    """(judged, inputs) of a price figure or an equity share on the last sound year."""
    fields, beside = _READS[name]
    if metric.get('calculation_status') in _NO_PRICE or metric.get('withheld') and not _refused(name, rec):
        return None
    given, found = (metric.get('inputs') or {}).get(beside), sound_lines(rec, fields)
    if beside and not given or not found:
        return None
    year, row = found
    line = row[fields[0]] * THOUSANDS
    if line <= 0:
        return None  # a loss or a negative equity has no multiple
    if name == 'equity_assets':
        if not 0 < row['total_equity'] <= row['total_assets']:
            return None
        value, inputs = row['total_equity'] / row['total_assets'] * 100, {'ending_equity': line, 'ending_assets': row['total_assets'] * THOUSANDS}
    else:
        value = line / given if name == 'bvps' else given / line
        inputs = {beside: given, {'pe': 'net_income', 'ps': 'revenue'}.get(name, 'ending_equity'): line}
    if name == 'pb' and fundamentals.price_to_book(value)['status'] != fundamentals.STATUS_OK:
        return None
    return _of_year(name, status.judge(name, value), year, rec, metric.get('refuted'), today), inputs


def _refused(name: str, rec: dict) -> bool:
    """Whether the record itself refuses what the figure stands on. A finding of
    the auditor alone does not say which report is wrong: it may be that very year."""
    return bool(rec.get('balance_refused')) if name in AT_DATE else bool(_FLOWS[name] & set(rec.get('refused_flows') or ()))


_GONE = ('withheld', 'note', 'limitation_reason', 'audit_metric', 'computed', 'base_period', 'financial_period', 'average', 'parts')


def _shown(metric: dict, judged: dict, inputs: dict) -> dict:
    """In the row's own form. `calculation_status` stays a refusal: whoever asks
    for a calculated figure of the latest report (the export) gets none."""
    kept = {k: v for k, v in metric.items() if k not in _GONE}
    held = metric.get('calculation_status')
    return {**kept, 'value': judged['value'], 'display_value': judged['value'], 'display_warning': True, 'status': 'ok', 'mark': judged['status'], 'marks': judged['marks'],
            'calculation_status': 'DATA_CONFLICT' if held in (None, 'CALCULATED') else held, 'inputs': inputs, **told(judged)}


def item(row: dict[str, Any], rec: dict | None, today: date) -> dict[str, Any]:
    """A board row over `over(rec)`; a figure without anything to stand on stays as it is."""
    if not rec:
        return row
    out = dict(row)
    for name, code in FROM_RECORD.items():
        own = rec['metrics'].get(code)
        if isinstance(row.get(name), dict) and is_sound_year(own):
            out[name] = _shown(row[name], own, {})
    for name in dict.fromkeys((*PRICED, *AT_DATE)):
        metric = row.get(name)
        if isinstance(metric, dict) and metric.get('mark') == status.REPORT_ERROR and (struck := _priced(name, metric, rec, today)):
            out[name] = _shown(metric, *struck)
    return out


def without(payload: dict[str, Any]) -> dict[str, Any]:
    """The board as the auditor recounts it: an earlier year's figure is not one of the latest report."""
    def plain(metric):
        if not (isinstance(metric, dict) and is_sound_year(metric)):
            return metric
        return {**{k: v for k, v in metric.items() if k not in ('instead', 'about')}, 'value': None, 'display_value': None, 'status': 'unverified',
                'mark': status.REPORT_ERROR, 'marks': [status.REPORT_ERROR]}
    return {**payload, 'items': [{k: plain(v) for k, v in row.items()} for row in payload.get('items') or []]}


def listing(payload: dict[str, Any], records: dict[str, dict], today: date) -> list[dict[str, Any]]:
    """[{ticker, figures: [{metric, kind, value, year}]}]: every figure readers
    would see with ⚠, one entry an issuer. The same with the switch on or off."""
    items = {i.get('ticker'): i for i in payload.get('items') or []}
    out = []
    for lead in sorted({rec.get('issuer') or ticker for ticker, rec in records.items()}):
        rec = records.get(lead)
        if rec is None:
            continue
        rec = over(rec, today)
        own = next((items[t] for t in (lead, *(t for t, r in records.items() if r.get('issuer') == lead)) if t in items), {})
        board = item(own, rec, today)
        found = {code: m for code, m in rec['metrics'].items()} | {name: board[name] for name in (*PRICED, 'equity_assets') if isinstance(board.get(name), dict)}
        if 'er' in found:
            found.pop('equity_assets', None)  # the same share under the board's name
        figures = []
        for name, m in found.items():
            kind = next((k for k in KINDS if k in (m.get('marks') or ())), None)
            if kind and m.get('value') is not None:
                period = m.get('period') or rec.get('base') or {}
                figures.append({'metric': name, 'kind': kind, 'value': m['value'], 'year': period.get('year') if kind == status.SOUND_YEAR else None})
        if figures:
            out.append({'ticker': lead, 'figures': figures})
    return out
